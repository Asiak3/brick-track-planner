// "Close circuit": find the shortest run of track from the active end to another open end.
import { CURVE_ANGLE, CURVE_RADIUS, emptyCounts, type Counts } from './catalog'
import { bendBetween, closeWithFlex } from './flex'
import { bodyOf, hit, laid, pieceOf, type Laid } from './fast'
import { barriers } from './room'
import { attach, boundsOf, dist, norm, worldPorts, type Piece, type Pose } from './geometry'
import { connect, connectedIds, findOutside, findOverlaps, newId, portKey, samePort, shapeOf, shapesHit, placeBox, type Connections, type Edit, type OpenPort, type PortRef, type Shape, type Table } from './layout'

export interface AutoCloseOptions { limit: number; tolerance: number; table: Table; stock: Counts; /** Join this end, not the nearest. */ target?: PortRef; /** Space to leave free. */ clear?: Shape[] }
export interface AutoCloseResult extends Edit { added: number; withinStock: boolean; withinTable: boolean }

interface Node { pose: Pose; /** How the piece lies; it starts where its parent ends. */ laid: Laid | null; parent: Node | null; n: number; straight: number; curve: number; flex: number; /** Track laid so far, in pieces. */ g: number; f: number }

const STEPS = [
  { type: 'straight', entry: 0, exit: 1 }, { type: 'curve', entry: 1, exit: 0 }, { type: 'curve', entry: 0, exit: 1 },
  // Laid straight, one flex segment fine-tunes the length.
  { type: 'flex', entry: 0, exit: 1 },
] as const
const MAX_PIECES = 60
/** Whole pieces only: give up once the way is this many pieces longer than the direct one; flex does better. */
const MAX_DETOUR = 12

/** Binary heap ordered by f. */
export class Heap<T extends { f: number }> {
  private a: T[] = []
  push(n: T) {
    const a = this.a
    let i = a.push(n) - 1
    while (i) { const p = (i - 1) >> 1; if (a[p].f <= n.f) break; a[i] = a[p]; i = p }
    a[i] = n
  }
  pop(): T | undefined {
    const a = this.a, top = a[0], last = a.pop()
    if (!a.length || !last) return top
    let i = 0
    for (;;) {
      let c = 2 * i + 1
      if (c >= a.length) break
      if (c + 1 < a.length && a[c + 1].f < a[c].f) c++
      if (a[c].f >= last.f) break
      a[i] = a[c]; i = c
    }
    a[i] = last
    return top
  }
}

/** Length of a curve piece along its centre; a straight is 16, nearly the same. */
const PIECE = (CURVE_RADIUS * CURVE_ANGLE * Math.PI) / 180

/** Shortest path between two poses for a vehicle with the curve's turning radius (Dubins). */
export function dubins(from: Pose, to: Pose, radius = CURVE_RADIUS): number {
  const TAU = 2 * Math.PI, rad = Math.PI / 180
  // Tiny negative angles from rounding must not become a full turn.
  const mod = (v: number) => { const m = ((v % TAU) + TAU) % TAU; return m > TAU - 1e-3 ? 0 : m }
  const dx = (to.x - from.x) / radius, dy = (to.y - from.y) / radius
  const d = Math.hypot(dx, dy), t = d > 1e-9 ? Math.atan2(dy, dx) : 0
  const a = mod(from.h * rad - t), b = mod(to.h * rad - t)
  const sa = Math.sin(a), sb = Math.sin(b), ca = Math.cos(a), cb = Math.cos(b), cab = Math.cos(a - b)
  let best = Infinity
  const take = (x: number, p: number, y: number) => { best = Math.min(best, mod(x) + p + mod(y)) }
  let p2 = 2 + d * d - 2 * cab + 2 * d * (sa - sb)
  // Without a straight part its direction is only rounding noise, and could add a full turn.
  if (Math.abs(p2) < 1e-6) best = mod(b - a)
  else if (p2 > 0) { const v = Math.atan2(cb - ca, d + sa - sb); take(v - a, Math.sqrt(Math.max(0, p2)), b - v) }
  p2 = 2 + d * d - 2 * cab + 2 * d * (sb - sa)
  if (Math.abs(p2) < 1e-6) best = Math.min(best, mod(a - b))
  else if (p2 > 0) { const v = Math.atan2(ca - cb, d - sa + sb); take(a - v, Math.sqrt(Math.max(0, p2)), v - b) }
  p2 = d * d - 2 + 2 * cab + 2 * d * (sa + sb)
  if (p2 > -1e-9) { const p = Math.sqrt(Math.max(0, p2)), v = Math.atan2(-ca - cb, d + sa + sb) - Math.atan2(-2, p); take(v - a, p, v - b) }
  p2 = d * d - 2 + 2 * cab - 2 * d * (sa + sb)
  if (p2 > -1e-9) { const p = Math.sqrt(Math.max(0, p2)), v = Math.atan2(ca + cb, d - sa - sb) - Math.atan2(2, p); take(a - v, p, b - v) }
  let c = (6 - d * d + 2 * cab + 2 * d * (sa - sb)) / 8
  if (Math.abs(c) <= 1) { const p = mod(TAU - Math.acos(c)), v = mod(a - Math.atan2(ca - cb, d - sa + sb) + p / 2); take(v, p, a - b - v + p) }
  c = (6 - d * d + 2 * cab + 2 * d * (sb - sa)) / 8
  if (Math.abs(c) <= 1) { const p = mod(TAU - Math.acos(c)), v = mod(-a - Math.atan2(ca - cb, d + sa - sb) + p / 2); take(v, p, mod(b) - a - v + p) }
  return best * radius
}

/** Flex costs more than the rigid track it replaces, so it only covers what curves and straights cannot. */
const FLEX_COST = 0.6
const MAX_FLEX = 12
/** Pieces that a fit which needs the joint slack is worth less than a good one. */
const LOOSE_COST = 4

interface Found { pieces: Piece[]; added: number; cost: number }
/**
 * How flex may be used: not at all, laid straight to fine-tune the length (quick to search), or bent
 * at the end of the run (slow, so it comes last and only has to beat `best`).
 */
type FlexUse = 'none' | 'straight' | 'bent'

function search(edit: Edit, conn: Connections, from: OpenPort, to: OpenPort, o: AutoCloseOptions, stock: Counts, inTable: boolean, use: FlexUse, until: number, best: Found | null = null): Found | null {
  const goal = { ...to.pose, h: to.pose.h + 180 }, box = inTable ? placeBox(o.table) : null
  // Curves turn by 22.5°, so ends at another angle can only be joined by bending.
  const off = Math.abs(norm(goal.h - from.pose.h)) % CURVE_ANGLE
  if (use !== 'bent' && Math.min(off, CURVE_ANGLE - off) >= 1) return null
  const longest = use === 'none' ? dubins(from.pose, goal) / PIECE + MAX_DETOUR : Infinity
  const obstacles = [...edit.pieces.map(p => ({ id: p.id, ...bodyOf(p) })), ...(o.clear ?? []).map(shape => ({ id: '', x: 0, y: 0, shape })), ...(box && o.table.room ? barriers(o.table.room).map(q => ({ id: '', x: 0, y: 0, shape: { quads: [q], ...boundsOf(q)! } })) : [])]
  const flexRadius = 4 / (o.limit * Math.PI / 180), before = use === 'bent' ? findOverlaps(edit.pieces, conn) : null
  const exact = Math.min(o.tolerance * 0.5, 0.5)
  const heap = new Heap<Node>(), seen = new Map<number, number>()
  heap.push({ pose: { ...from.pose }, laid: null, parent: null, n: 0, straight: 0, curve: 0, flex: 0, g: 0, f: 0 })
  const chain = (n: Node) => { const out: Piece[] = []; for (let c: Node | null = n; c?.laid; c = c.parent) out.unshift(pieceOf(c.laid, c.parent!.pose.x, c.parent!.pose.y, newId())); return out }
  // A fit that needs the joint slack: kept in reserve, so that it does not cut short the search for a good one.
  let loose: Found | null = null
  for (let i = 0; ; i++) {
    if (i % 64 === 0 && performance.now() > until) return best ?? loose
    const node = heap.pop()
    // Nothing left that could beat the best mix of curves, straights and flex.
    if (!node || node.f > longest || (best && node.f >= best.cost)) return best ?? loose
    const d = dist(node.pose, goal)
    if (node.n && d <= exact && Math.abs(norm(node.pose.h - goal.h)) < 1) {
      const added = chain(node), pieces = [...edit.pieces, ...added]
      if (connect(pieces, o.tolerance).open.length === conn.open.length - 2) {
        if (!best || node.g < best.cost) best = { pieces, added: added.length, cost: node.g }
        // Nodes come cheapest first, so without bending nothing better follows.
        if (use !== 'bent') return best
        continue
      }
    }
    // Near the end but off the grid: try the fewest flex segments that can take up the difference.
    if (use === 'bent' && o.limit > 0 && d < 4 * MAX_FLEX) {
      const least = Math.max(3, Math.ceil((dubins(node.pose, goal, flexRadius) - 0.5) / 4)), most = Math.min(stock.flex - node.flex, MAX_FLEX, least + 2)
      for (let n = least; n <= most && node.g + FLEX_COST * n < (best?.cost ?? Infinity) && performance.now() < until; n++) {
        const fit = bendBetween(node.pose, goal, n, o.limit, o.tolerance)
        if (!fit) continue
        const { bends } = fit
        const added = chain(node)
        let at = node.pose
        for (const bend of bends) { const p = attach({ id: newId(), type: 'flex', x: 0, y: 0, a: 0, bend }, 0, at); added.push(p); at = worldPorts(p)[1] }
        const cost = node.g + FLEX_COST * n + Math.max(...bends.map(Math.abs)) / o.limit + (fit.tight ? 0 : LOOSE_COST)
        const rival: Found | null = fit.tight ? best : best ?? loose
        if (rival && cost >= rival.cost) continue
        const pieces = [...edit.pieces, ...added], after = connect(pieces, o.tolerance)
        if (after.open.length !== conn.open.length - 2 || [...findOverlaps(pieces, after)].some(id => !before!.has(id))) continue
        if (inTable && findOutside(added, o.table).size) continue
        if (o.clear?.length) { const own = added.map(shapeOf); if (own.some(x => o.clear!.some(y => shapesHit(x, y)))) continue }
        if (fit.tight) best = { pieces, added: added.length, cost }; else loose = { pieces, added: added.length, cost }
      }
    }
    if (node.n >= MAX_PIECES) continue
    for (const s of STEPS) {
      const straight = node.straight + (s.type === 'straight' ? 1 : 0), curve = node.curve + (s.type === 'curve' ? 1 : 0), flex = node.flex + (s.type === 'flex' ? 1 : 0)
      if (flex > (use === 'none' ? 0 : Math.min(stock.flex, 6))) continue
      if (straight > stock.straight || curve > stock.curve) continue
      const { x, y } = node.pose, l = laid(s.type, s.entry, node.pose.h, s.type === 'flex' ? 0 : undefined), end = l.ports[s.exit], shape = l.shape
      const pose = { x: x + end.x, y: y + end.y, h: end.h }
      const key = ((Math.round(pose.x * 2) + 50000) * 100000 + Math.round(pose.y * 2) + 50000) * 400 + Math.round(norm(pose.h)) + 180, n = node.n + 1, g = node.g + (s.type === 'flex' ? FLEX_COST : 1)
      if ((seen.get(key) ?? Infinity) <= g) continue
      if (box && (x + shape.x0 < box.x0 + 0.29 || y + shape.y0 < box.y0 + 0.29 || x + shape.x1 > box.x1 - 0.29 || y + shape.y1 > box.y1 - 0.29)) continue
      const arrives = dist(pose, goal) <= exact
      if (obstacles.some(b => hit(shape, x, y, b.shape, b.x, b.y) && !(node.n === 0 && b.id === from.id) && !(arrives && b.id === to.id))) continue
      let self = false
      for (let c = node.parent; c?.laid && !self; c = c.parent) self = hit(shape, x, y, c.laid.shape, c.parent!.pose.x, c.parent!.pose.y)
      if (self) continue
      seen.set(key, g)
      heap.push({ pose, laid: l, parent: node, n, straight, curve, flex, g, f: g + 1.02 * dubins(pose, goal) / PIECE })
    }
  }
}

/**
 * Tries, in order: bending flex that is already laid, track from stock on the table, any track on
 * the table, and finally any track anywhere. Null when there is no second open end or no way through.
 */
export function autoClose(edit: Edit, o: AutoCloseOptions, ms = 2400): AutoCloseResult | null {
  const conn = connect(edit.pieces, o.tolerance)
  const from = conn.open.find(p => p.id === edit.active?.id && p.port === edit.active.port)
  const ramps = new Set(edit.pieces.filter(p => p.type === 'ramp').map(p => p.id))
  const targets = conn.open.filter(p => !samePort(p, from ?? null) && (o.target ? samePort(p, o.target) : !ramps.has(p.id)))
  if (!from || !targets.length) return null
  const bent = closeWithFlex(edit, { limit: o.limit, tolerance: o.tolerance, table: o.table, target: o.target })
  if (bent) return { ...bent, withinStock: true, withinTable: findOutside(bent.pieces, o.table).size === 0 }
  targets.sort((a, b) => dist(a.pose, from.pose) - dist(b.pose, from.pose))
  const any: Counts = { ...emptyCounts(), straight: 1e4, curve: 1e4, flex: 40 }
  const stock = { ...o.stock }
  for (const k of ['straight', 'curve', 'flex'] as const) stock[k] = Math.max(0, stock[k])
  const limited = !!placeBox(o.table)
  const passes = [{ stock, inTable: limited, own: true }, { stock: any, inTable: limited, own: false }, ...(limited ? [{ stock: any, inTable: false, own: false }] : [])]
  const near = targets.slice(0, 3), share = ms / passes.length / near.length / 3
  // Whole pieces that fit exactly are better than flex, so look for those first.
  for (const pass of passes) for (const useFlex of [false, true]) for (const to of near) {
    // With an answer in hand, only a short look for a better one.
    const run = (use: FlexUse, best: Found | null = null) => search(edit, conn, from, to, o, pass.stock, pass.inTable, use, performance.now() + (best ? share / 4 : share), best)
    const r = useFlex ? run('bent', run('straight')) : run('none')
    if (r) return { pieces: r.pieces, added: r.added, active: null, withinStock: pass.own, withinTable: findOutside(r.pieces, o.table).size === 0 }
  }
  // Last resort: bending alone works, but part of the track leaves the table.
  const off = closeWithFlex(edit, { limit: o.limit, tolerance: o.tolerance, target: o.target })
  return off && { ...off, withinStock: true, withinTable: findOutside(off.pieces, o.table).size === 0 }
}

// ---- Several ends at once ------------------------------------------------

export interface CloseAllResult extends AutoCloseResult { /** Pairs of ends joined. */ joined: number; /** Ends still open. */ left: number; cost: number; /** Separate circuits; one is best. */ lines: number; /** More circuits than joining the open ends could make. */ apart: number; /** Pieces more than the theoretical shortest way. */ over: number; /** Nothing noticeably better exists. */ final: boolean }
type Pair = [OpenPort, OpenPort]
interface Pairing { pairs: Pair[]; cost: number; /** Separate circuits among those that had open ends. */ groups: number }

/** Open ends that can be joined: a ramp is an end on purpose. */
export function joinableEnds(pieces: Piece[], conn: Connections): OpenPort[] {
  const ramps = new Set(pieces.filter(p => p.type === 'ramp').map(p => p.id))
  return conn.open.filter(p => !ramps.has(p.id))
}

/** Ways to pair up the ends: those that leave the fewest separate circuits first, then the least track. With an odd number, one end stays open. */
function pairings(edit: Edit, conn: Connections, ends: OpenPort[]): Pairing[] {
  const n = ends.length
  const cost = ends.map(a => ends.map(b => dubins(a.pose, { ...b.pose, h: b.pose.h + 180 }) / PIECE))
  const line = ends.map(e => { const ids = connectedIds(edit.pieces, conn, e.id); return ends.findIndex(x => ids.has(x.id)) })
  const out = new Map<string, Pairing>()
  const take = (list: [number, number][]) => {
    const group = [...line], join = (a: number, b: number) => { const [x, y] = [group[a], group[b]]; group.forEach((g, i) => { if (g === y) group[i] = x }) }
    list.forEach(([a, b]) => join(a, b))
    const total = list.reduce((s, [a, b]) => s + cost[a][b], 0)
    out.set(list.map(p => p.join('-')).sort().join(), { pairs: [...list].sort((p, q) => cost[p[0]][p[1]] - cost[q[0]][q[1]]).map(([a, b]) => [ends[a], ends[b]]), cost: total, groups: new Set(group).size })
  }
  if (n <= 8) {
    const walk = (free: number[], list: [number, number][], skipped: boolean) => {
      if (!free.length) return take(list)
      const [a, ...rest] = free
      for (const b of rest) walk(rest.filter(x => x !== b), [...list, [a, b]], skipped)
      if (n % 2 && !skipped) walk(rest, list, true)
    }
    walk(ends.map((_, i) => i), [], false)
  } else {
    // Too many to list: cheapest pair first, with some variation.
    const all = ends.flatMap((_, a) => ends.slice(a + 1).map((_, k) => [a, a + 1 + k] as [number, number]))
    let seed = 1
    const rnd = () => (seed = (seed * 48271) % 2147483647) / 2147483647
    for (let i = 0; i < 300; i++) {
      const busy = new Set<number>(), list: [number, number][] = []
      for (const { p } of all.map(p => ({ p, c: cost[p[0]][p[1]] * (i ? 0.5 + rnd() : 1) })).sort((x, y) => x.c - y.c))
        if (!busy.has(p[0]) && !busy.has(p[1])) { busy.add(p[0]); busy.add(p[1]); list.push(p) }
      take(list)
    }
  }
  return [...out.values()].sort((a, b) => a.groups - b.groups || a.cost - b.cost)
}

/** Number of separate circuits. */
function linesOf(pieces: Piece[], conn: Connections): number {
  const seen = new Set<string>()
  let n = 0
  for (const p of pieces) if (!seen.has(p.id)) { n++; connectedIds(pieces, conn, p.id).forEach(id => seen.add(id)) }
  return n
}

/** Negative when `a` is the better result. */
export const compareClosed = (a: CloseAllResult, b: CloseAllResult) =>
  a.left - b.left || Number(b.withinTable) - Number(a.withinTable) || Number(b.withinStock) - Number(a.withinStock) || a.lines - b.lines || a.cost - b.cost

/** Pieces per join that a result may be above the theoretical shortest and still end the search. */
const NEAR_BEST = 0.5
/** A way this many pieces longer than it could be is worth a longer search. */
const LONG_WAY = 10
/** With one good answer in, how long (ms) to wait for the other workers. */
export const graceFor = (r: CloseAllResult) => (r.over > LONG_WAY ? 2500 : 700)
export const isGood = (r: CloseAllResult) => r.left < 2 && !r.apart && r.withinStock && r.withinTable

/**
 * Join all open ends in pairs. Several workers can share the work: number `turn` of `turns` tries
 * every so-many-th pairing. Joins as many as it can; null when none.
 */
export function closeAll(edit: Edit, o: AutoCloseOptions, turn = 0, turns = 1, ms = 8000): CloseAllResult | null {
  const conn = connect(edit.pieces, o.tolerance), ends = joinableEnds(edit.pieces, conn)
  if (ends.length < 2) return null
  const start = performance.now(), pairsWanted = Math.floor(ends.length / 2), options = pairings(edit, conn, ends)
  let until = start + ms, share = Math.max(200, 1500 / pairsWanted)
  const fewest = options[0].groups, shortest = Math.min(...options.filter(x => x.groups === fewest).map(x => x.cost))
  /** Circuits without an end to join stay as they are. */
  const reached = new Set(ends.flatMap(e => [...connectedIds(edit.pieces, conn, e.id)]))
  const closedLines = linesOf(edit.pieces.filter(p => !reached.has(p.id)), conn)
  const outBefore = findOutside(edit.pieces, o.table).size
  let best: CloseAllResult | null = null
  /** Joins already looked for: many pairings begin with the same ones. */
  const known = new Map<string, AutoCloseResult | null>()

  const attempt = (pairs: Pair[], keepClear: boolean): Pair[] => {
    let pieces = edit.pieces, withinStock = true, joined = 0, path = `${share}`
    const stock = { ...o.stock }, failed: Pair[] = []
    pairs.forEach((pair, i) => {
      const left = until - performance.now(), now = connect(pieces, o.tolerance)
      // Earlier joins may have moved an end by bending flex, so look it up again.
      const [a, b] = pair.map(e => now.open.find(x => samePort(x, e)))
      if (!a || !b || left < 20) { failed.push(pair); return }
      const others = [...pairs.slice(i + 1), ...failed].flat().flatMap(e => now.open.find(x => samePort(x, e)) ?? [])
      const clear = keepClear ? others.map(e => shapeOf(attach({ id: '', type: 'straight', x: 0, y: 0, a: 0 }, 0, e.pose))) : []
      const key = `${path}|${portKey(a)}-${portKey(b)}|${keepClear ? others.map(portKey).sort().join() : ''}`
      let r = known.get(key)
      if (r === undefined) {
        r = autoClose({ pieces, active: a }, { ...o, stock, target: b, clear }, Math.min(left, share))
        // A search cut short by the deadline says nothing about the next one.
        if (r || left >= share) known.set(key, r)
      }
      if (!r) { failed.push(pair); return }
      const count = (ps: Piece[], k: string) => ps.filter(p => p.type === k).length
      for (const k of ['straight', 'curve', 'flex'] as const) stock[k] -= count(r.pieces, k) - count(pieces, k)
      path = key; pieces = r.pieces; withinStock &&= r.withinStock; joined++
    })
    if (joined) {
      const after = connect(pieces, o.tolerance), added = pieces.length - edit.pieces.length
      const lines = linesOf(pieces, after)
      const flex = pieces.slice(edit.pieces.length).filter(p => p.type === 'flex').length
      const result = { pieces, active: null, added, joined, withinStock, withinTable: findOutside(pieces, o.table).size <= outBefore, left: joinableEnds(pieces, after).length, lines, apart: Math.max(0, lines - closedLines - fewest), cost: added - flex + FLEX_COST * flex, over: added - flex + FLEX_COST * flex - shortest, final: false }
      if (!best || compareClosed(result, best) < 0) best = result
    }
    return failed
  }
  // A quick round over the pairings first, then slower ones that look for neater track.
  // With more workers than pairings, the spare ones join in the opposite order.
  const spare = turn >= options.length
  for (let round = 0; round < 4; round++, share *= 3) {
    for (let i = spare ? turn % options.length : turn; i < options.length && performance.now() < until; i += turns) {
      const b = best as CloseAllResult | null, joinedUp = b && b.left === ends.length % 2 && b.withinTable && !b.apart, complete = joinedUp && b.withinStock
      // Only the stock falls short, which a longer search seldom changes.
      if (joinedUp) until = Math.min(until, start + 3000)
      if (complete && (options[i].groups > fewest || options[i].cost >= b.cost)) break
      if (complete) {
        // As short as any way of joining these ends can be, but for rounding to whole pieces.
        if (b.cost <= shortest + NEAR_BEST * pairsWanted) return { ...b, final: true }
        until = Math.min(until, performance.now() + Math.max(400, performance.now() - start), start + (b.over > LONG_WAY ? 4500 : 1800))
      }
      const pairs = spare ? [...options[i].pairs].reverse() : options[i].pairs, failed = attempt(pairs, true)
      // What was laid first may have blocked the rest: give the others the first choice.
      if (failed.length && performance.now() < until) attempt([...failed, ...pairs.filter(p => !failed.includes(p))], false)
    }
  }
  return best
}
