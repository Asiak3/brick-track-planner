import { FLEX_LENGTH, type PieceType } from './catalog'
import { attach, dist, flexAt, norm, rotate, worldPorts, localPorts, type Piece, type Pose } from './geometry'
import { connect, connectedIds, findOutside, findOverlaps, newId, portKey, type Table, type Connections, type Edit, type OpenPort, type PortRef } from './layout'

const RAD = Math.PI / 180
/** Widest gap (studs) that counts as a good fit. */
const TIGHT = 0.5
/** Studs of error that one radian of heading error is worth while solving. */
const HEADING_WEIGHT = 12

/** A flex segment on the way from the fixed end to the end being closed. */
interface Link { id: string; entry: 0 | 1; from: Pose; to: Pose; bend: number }
interface Move { from: Pose; to: Pose }

const apply = (m: Move, p: Pose): Pose => {
  const da = m.to.h - m.from.h, r = rotate({ x: p.x - m.from.x, y: p.y - m.from.y }, da)
  return { x: m.to.x + r.x, y: m.to.y + r.y, h: p.h + da }
}

/** Where everything behind each link ends up when the links take the given bends. */
function moves(links: Link[], bends: number[]): Move[] {
  let current: Move | null = null
  return links.map((l, i) => {
    const start = current ? apply(current, l.from) : l.from
    // Travelling a segment backwards turns the other way.
    const rel = flexAt(l.entry === 0 ? bends[i] : -bends[i], 1), r = rotate(rel, start.h)
    current = { from: l.to, to: { x: start.x + r.x, y: start.y + r.y, h: start.h + rel.h } }
    return current
  })
}

interface Bent { bends: number[]; /** Whether the fit is good, not just within the slack. */ tight: boolean }

/** Bends (within ±limit) that bring `end` onto `goal`: damped least squares with a pull towards straight. */
function solve(links: Link[], end: Pose, goal: Pose, limit: number, gap: number): Bent | null {
  const n = links.length
  // What lies between one link and the next is rigid: its extent, seen along the way out of the link.
  const gaps = links.map((l, i) => {
    const to = i + 1 < n ? links[i + 1].from : end, r = rotate({ x: to.x - l.to.x, y: to.y - l.to.y }, -l.to.h)
    return { x: r.x, y: r.y, h: to.h - l.to.h }
  })
  const sx = new Float64Array(n), sy = new Float64Array(n), sh = new Float64Array(n), ex = new Float64Array(n), ey = new Float64Array(n)
  let lx = 0, ly = 0
  /** End of a segment bent by `deg`, in its own frame. */
  const tip = (deg: number) => {
    if (Math.abs(deg) < 1e-6) { lx = FLEX_LENGTH; ly = 0; return }
    const a = deg * RAD, r = FLEX_LENGTH / a
    lx = r * Math.sin(a); ly = r * (1 - Math.cos(a))
  }
  let endX = 0, endY = 0
  const error = (b: number[]) => {
    let { x, y, h } = links[0].from
    for (let i = 0; i < n; i++) {
      sx[i] = x; sy[i] = y; sh[i] = h
      const turn = links[i].entry === 0 ? b[i] : -b[i]
      tip(turn)
      let c = Math.cos(h * RAD), s = Math.sin(h * RAD)
      x += lx * c - ly * s; y += lx * s + ly * c; h += turn
      ex[i] = x; ey[i] = y
      const g = gaps[i]
      c = Math.cos(h * RAD); s = Math.sin(h * RAD)
      x += g.x * c - g.y * s; y += g.x * s + g.y * c; h += g.h
    }
    endX = x; endY = y
    return [x - goal.x, y - goal.y, norm(h - goal.h) * RAD * HEADING_WEIGHT]
  }
  /** How the error changes per degree of each bend: the segment's own end moves, and all behind it turns. */
  const slopes = (b: number[]) => {
    error(b)
    return links.map((l, i) => {
      const sign = l.entry === 0 ? 1 : -1, turn = sign * b[i]
      tip(turn + 0.001)
      const ax = lx, ay = ly
      tip(turn - 0.001)
      const u = (ax - lx) / 0.002, v = (ay - ly) / 0.002, c = Math.cos(sh[i] * RAD), s = Math.sin(sh[i] * RAD)
      return [sign * (u * c - v * s - (endY - ey[i]) * RAD), sign * (u * s + v * c + (endX - ex[i]) * RAD), sign * RAD * HEADING_WEIGHT]
    })
  }
  const size = (e: number[]) => Math.hypot(e[0], e[1], e[2])
  const half = limit / 2, clamp = (v: number) => Math.max(-limit, Math.min(limit, v))
  const starts = [
    links.map(l => clamp(l.bend)), links.map(() => 0.01),
    // One bow, an S, and a wave that uses up spare length.
    ...[1, -1].flatMap(s => [
      links.map(() => s * half),
      links.map((_, i) => (i < n / 2 ? s : -s) * half),
      links.map((_, i) => (i < n / 4 || i >= (3 * n) / 4 ? s : -s) * half),
    ]),
  ]
  let best: (Bent & { peak: number }) | null = null
  for (const start of starts) {
    let b = start, e = error(b), damp = 1e-3
    for (let it = 0; it < 80; it++) {
      const J = slopes(b)
      // First reach the goal; once there, straighten out without leaving it.
      const arrived = size(e) < 0.05
      let free = links.map((_, i) => i), step = b.map(() => 0)
      // Segments pushed against the limit drop out and the rest take over.
      for (let pass = 0; pass < 5 && free.length; pass++) {
        const pull = b.map(v => (arrived ? -0.1 * v : 0))
        const rhs = [0, 1, 2].map(k => -e[k] - free.reduce((s, i) => s + J[i][k] * pull[i], 0))
        const A = [0, 1, 2].map(r => [0, 1, 2].map(c => free.reduce((s, i) => s + J[i][r] * J[i][c], r === c ? damp : 0)))
        const y = solve3(A, rhs)
        if (!y) break
        step = b.map((_, i) => free.includes(i) ? pull[i] + J[i][0] * y[0] + J[i][1] * y[1] + J[i][2] * y[2] : 0)
        const inside = free.filter(i => Math.abs(b[i] + step[i]) <= limit)
        if (inside.length === free.length || !inside.length) break
        free = inside
      }
      // Short steps: a nearly straight chain is close to singular lengthwise.
      const longest = Math.max(...step.map(Math.abs)), scale = Math.min(1, 1.5 / (longest || 1))
      const next = b.map((v, i) => clamp(v + step[i] * scale)), f = error(next)
      if (arrived ? size(f) > 0.05 : size(f) >= size(e)) { if (arrived || (damp *= 6) > 1e5) break; continue }
      damp = Math.max(1e-6, damp / 4)
      b = next; e = f
      if (longest < 1e-3) break
    }
    if (Math.hypot(e[0], e[1]) > gap || Math.abs(e[2]) > 1 * RAD * HEADING_WEIGHT) continue
    const peak = Math.max(...b.map(Math.abs))
    const tight = Math.hypot(e[0], e[1]) <= TIGHT
    if (!best || (tight === best.tight ? peak < best.peak - 0.01 : tight)) best = { bends: b, peak, tight }
  }
  return best
}

function solve3(A: number[][], y: number[]): number[] | null {
  const det = (m: number[][]) => m[0][0] * (m[1][1] * m[2][2] - m[1][2] * m[2][1]) - m[0][1] * (m[1][0] * m[2][2] - m[1][2] * m[2][0]) + m[0][2] * (m[1][0] * m[2][1] - m[1][1] * m[2][0])
  const d = det(A)
  if (Math.abs(d) < 1e-12) return null
  return [0, 1, 2].map(c => det(A.map((row, r) => row.map((v, k) => (k === c ? y[r] : v)))) / d)
}

/** Bends for `n` new flex segments in a row that lead from one pose to another, or null. */
export function bendBetween(from: Pose, to: Pose, n: number, limit: number, tolerance: number): Bent | null {
  const links: Link[] = Array.from({ length: n }, (_, i) => {
    const at = (k: number): Pose => { const r = rotate({ x: 4 * k, y: 0 }, from.h); return { x: from.x + r.x, y: from.y + r.y, h: from.h } }
    return { id: '', entry: 0, from: at(i), to: at(i + 1), bend: 0 }
  })
  return solve(links, links[n - 1].to, to, limit, tolerance)
}

/** Pieces from `b` to `a`, each with the port that leads towards `a`. Null when they are not connected. */
function route(pieces: Piece[], conn: Connections, a: PortRef, b: PortRef): PortRef[] | null {
  const byId = new Map(pieces.map(p => [p.id, p]))
  const towards = new Map<string, PortRef>([[a.id, { id: a.id, port: a.port }]]), after = new Map<string, string>()
  const queue = [a.id]
  for (let i = 0; i < queue.length && !towards.has(b.id); i++) {
    localPorts(byId.get(queue[i])!).forEach((_, port) => {
      const m = conn.mate.get(portKey({ id: queue[i], port }))
      if (m && !towards.has(m.id)) { towards.set(m.id, m); after.set(m.id, queue[i]); queue.push(m.id) }
    })
  }
  if (!towards.has(b.id)) return null
  const out: PortRef[] = []
  for (let id: string | undefined = b.id; id; id = after.get(id)) out.push(towards.get(id)!)
  return out
}

/** The run of flex segments that ends at open port `a`, for joining a separate line. */
function flexTail(pieces: Piece[], conn: Connections, a: PortRef): PortRef[] {
  const byId = new Map(pieces.map(p => [p.id, p])), out: PortRef[] = []
  for (let at: PortRef | undefined = a; at && byId.get(at.id)!.type === 'flex' && !out.some(o => o.id === at!.id);) {
    out.unshift({ id: at.id, port: at.port })
    at = conn.mate.get(portKey({ id: at.id, port: 1 - at.port }))
  }
  return out
}

/** Bend existing flex so that open end `a` meets open end `b`. */
function closeEnds(pieces: Piece[], conn: Connections, a: OpenPort, b: OpenPort, limit: number, tolerance: number, gap: number): Piece[] | null {
  const byId = new Map(pieces.map(p => [p.id, p]))
  const links: Link[] = [], behind: Set<string>[] = []
  for (const r of route(pieces, conn, a, b) ?? flexTail(pieces, conn, a)) {
    const p = byId.get(r.id)!
    if (p.type !== 'flex') continue
    const exit = r.port as 0 | 1, entry = (1 - exit) as 0 | 1
    const next = conn.mate.get(portKey({ id: p.id, port: exit })), prev = conn.mate.get(portKey({ id: p.id, port: entry }))
    const ids = next ? connectedIds(pieces, conn, next.id, p.id) : new Set<string>()
    // Bending a segment that belongs to an already closed loop would open that loop.
    if (prev && ids.has(prev.id)) continue
    if (ids.has(b.id) && p.id !== b.id) continue
    const ports = worldPorts(p)
    links.push({ id: p.id, entry, from: { ...ports[entry], h: ports[entry].h + 180 }, to: ports[exit], bend: p.bend ?? 0 })
    behind.push(ids)
  }
  // Three unknowns (x, y, heading) need three segments.
  if (links.length < 3) return null
  const bends = solve(links, a.pose, { ...b.pose, h: b.pose.h + 180 }, limit, gap)?.bends
  if (!bends) return null
  const ms = moves(links, bends), index = new Map(links.map((l, i) => [l.id, i]))
  const out = pieces.map(p => {
    let last = -1
    behind.forEach((ids, i) => { if (ids.has(p.id)) last = i })
    const own = index.get(p.id)
    const m = last >= 0 ? ms[last] : null
    if (own === undefined) {
      if (!m) return p
      const q = apply(m, { x: p.x, y: p.y, h: p.a })
      return { ...p, x: q.x, y: q.y, a: norm(q.h) }
    }
    const l = links[own], start = m ? apply(m, l.from) : l.from
    return attach({ ...p, bend: bends[own] }, l.entry, start)
  })
  // Trust the result only if it really joined and nothing else came apart.
  return connect(out, tolerance).joints.length === conn.joints.length + 1 ? out : null
}

export interface CloseOptions {
  limit: number
  tolerance: number
  /** Flex segments that may be added at the active end when the existing ones are not enough. */
  spare?: number
  /** Only try ends that are this close (studs). */
  within?: number
  /** Reject results that push track off this table. */
  table?: Table
  /** Only try this end. */
  target?: PortRef
}

/** Whether `after` has overlaps (or track off the table) that `before` did not have. */
function worse(before: Piece[], after: Piece[], tolerance: number, table?: Table): boolean {
  const old = findOverlaps(before, connect(before, tolerance))
  if ([...findOverlaps(after, connect(after, tolerance))].some(id => !old.has(id))) return true
  if (!table) return false
  const out = findOutside(before, table)
  return [...findOutside(after, table)].some(id => !out.has(id))
}

/**
 * Close the active end by bending flex track. Null when no solution exists. A good fit comes first;
 * failing that, the joint slack is used: 16 segments for a quarter circle are 1 stud too long.
 */
export function closeWithFlex(edit: Edit, o: CloseOptions): (Edit & { added: number }) | null {
  return bendShut(edit, o, Math.min(o.tolerance, TIGHT)) ?? (o.tolerance > TIGHT ? bendShut(edit, o, o.tolerance) : null)
}

function bendShut(edit: Edit, o: CloseOptions, gap: number): (Edit & { added: number }) | null {
  let pieces = edit.pieces, active = edit.active
  if (!active || o.limit <= 0) return null
  const within = o.within ?? Infinity
  for (let added = 0; added <= (o.spare ?? 0); added++) {
    if (added) {
      const p = pieces.find(q => q.id === active!.id)!
      const piece: Piece = { id: newId(), type: 'flex' as PieceType, x: 0, y: 0, a: 0, bend: 0 }
      pieces = [...pieces, attach(piece, 0, worldPorts(p)[active!.port])]
      active = { id: piece.id, port: 1 }
    }
    const conn = connect(pieces, o.tolerance)
    const a = conn.open.find(p => p.id === active!.id && p.port === active!.port)
    // The added segment already met another end.
    if (!a) return added && !worse(edit.pieces, pieces, o.tolerance, o.table) ? { pieces, active: null, added } : null
    const isRamp = new Set(pieces.filter(p => p.type === 'ramp').map(p => p.id))
    const near = conn.open
      .filter(p => p.id !== a.id && !isRamp.has(p.id) && (!o.target || (p.id === o.target.id && p.port === o.target.port))).map(p => ({ p, d: dist(p.pose, a.pose) }))
      .filter(({ d }) => d <= Math.max(within, 0)).sort((p, q) => p.d - q.d).slice(0, 4)
    for (const { p } of near) {
      // Two separate lines: either one may have the flex that does the bending.
      const done = [[a, p], ...(route(pieces, conn, a, p) ? [] : [[p, a]])]
        .map(([x, y]) => closeEnds(pieces, conn, x, y, o.limit, o.tolerance, gap))
        .find(r => r && !worse(edit.pieces, r, o.tolerance, o.table))
      if (done) return { pieces: done, active: null, added }
    }
  }
  return null
}

