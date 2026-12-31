// One random, connected circuit that uses up as many of the available pieces as possible.
//
// A loop is a list of steps. It starts as a circle, and every change keeps it closed exactly:
// whatever is inserted at some heading is balanced by something equally long at the opposite
// heading. A change is kept only if nothing overlaps and the layout still fits the table.
import { CURVE_ANGLE, PIECE_TYPES, emptyCounts, type Counts, type PieceType } from './catalog'
import { add, total } from './budget'
import { hit, laid, pieceOf, type Laid } from './fast'
import { layoutBounds, norm, transform, type Piece, type Pose } from './geometry'
import { TYPICAL, appeal, type Taste, type Traits } from './taste'
import type { Style, Theme } from './themes'
import { Heap, dubins } from './close'
import { centreOn, placeBox, portsMeet, type Table } from './layout'
import { circlesOf, fieldOf, findSpot, type Spot } from './room'

type Step =
  | { t: 'S' | 'L' | 'R' | 'F' | 'C' }
  /** One curve's worth of turning (dir -1 left, 1 right) made of n flex segments. */
  | { t: 'T'; dir: 1 | -1; n: number }
  /** Passing loop on one side, optionally with a double crossover between its tracks. */
  | { t: 'Q'; side: 1 | -1; k: number; d: boolean }
  /**
   * Switch with a branch. With `out`, the branch is a shortcut that must end at the switch whose
   * `into` has the same number; otherwise it is a dead end.
   */
  | { t: 'P'; hand: 1 | -1; fwd: boolean; tail: Step[]; ramp: boolean; out?: number; into?: number }
  /** 90° crossing with a ramp on each side. */
  | { t: 'X' }

interface Strand { steps: Step[]; start: Pose; closed: boolean; root?: number }
interface Plan { root: 'cross' | 'dcross' | null; strands: Strand[]; /** Started from the outline asked for. */ outlined?: boolean }

export type { Style, Theme }
export interface GenerateInput { /** What the user has liked so far. */ taste: Taste | null; style: Style; theme: Theme; have: Counts; table: Table; flexLimit: number; ms: number; seed: number }
export interface GenerateResult {
  pieces: Piece[]
  used: Counts
  closed: boolean
  /** What the circuit is like, for learning from the user's rating. */
  traits: Traits | null
  /** Whether the circuit has the outline of the theme asked for. */
  themed: boolean
  /** Higher is better; for choosing between runs with different seeds. */
  score: number
  /** Why no closed circuit was possible. */
  reason: 'curves' | 'table' | null
  /** Curves short of a full circle, when reason is 'curves'. */
  short: number
}

const S: Step = { t: 'S' }, F: Step = { t: 'F' }, L: Step = { t: 'L' }, R: Step = { t: 'R' }
const times = (n: number, s: Step): Step[] => Array.from({ length: n }, () => s)

const turnOf = (s: Step) => (s.t === 'L' ? -1 : s.t === 'R' ? 1 : s.t === 'T' ? s.dir : 0)
/** Length in studs of a step that goes straight on. */
const lengthOf = (s: Step) => (s.t === 'F' ? 4 : s.t === 'P' ? 32 : s.t === 'Q' ? 96 + 16 * s.k : 16)

function partsOf(s: Step, into: Counts, sign = 1): Counts {
  const put = (p: Partial<Counts>) => add(into, p, sign)
  switch (s.t) {
    // Written out because these are counted all the time.
    case 'S': into.straight += sign; return into
    case 'L': case 'R': into.curve += sign; return into
    case 'F': into.flex += sign; return into
    case 'C': return put({ crossing: 1, straight: 1 })
    case 'T': into.flex += sign * s.n; return into
    case 'X': return put({ cross: 1, ramp: 2 })
    case 'Q': return put({ switchL: 1, switchR: 1, curve: 2, dcross: s.d ? 1 : 0, straight: 2 + 2 * s.k - (s.d ? 6 : 0) })
    case 'P':
      put({ [s.hand < 0 ? 'switchL' : 'switchR']: 1, ramp: s.ramp ? 1 : 0 })
      for (const x of s.tail) partsOf(x, into, sign)
      return into
  }
}
const costOf = (steps: Step[]) => steps.reduce((c, s) => partsOf(s, c), emptyCounts())
const covers = (have: Counts, cost: Counts) => PIECE_TYPES.every(k => have[k] >= cost[k])

// ---- Turning a plan into pieces ------------------------------------------

/** A laid piece at a place, with its ends. */
interface Item { l: Laid; x: number; y: number; ports: Pose[] }
interface Built { items: Item[]; ends: Map<number, Pose>; goals: Map<number, Pose> }
function build(plan: Plan): Built {
  const out: Item[] = []
  const ends = new Map<number, Pose>(), goals = new Map<number, Pose>()
  const put = (type: PieceType, entry: number, at: Pose, bend?: number): Pose[] => {
    const l = laid(type, entry, at.h, bend), { x, y } = at, ports = l.ports.map(p => ({ x: x + p.x, y: y + p.y, h: p.h }))
    out.push({ l, x, y, ports })
    return ports
  }
  const turn = (dir: number, at: Pose) => (dir < 0 ? put('curve', 1, at)[0] : put('curve', 0, at)[1])
  const straights = (n: number, at: Pose) => { for (let i = 0; i < n; i++) at = put('straight', 0, at)[1]; return at }

  const walk = (steps: Step[], at: Pose): Pose => {
    for (const s of steps) switch (s.t) {
      case 'S': at = put('straight', 0, at)[1]; break
      case 'C': at = put('crossing', 0, at)[1]; break
      case 'F': at = put('flex', 0, at, 0)[1]; break
      case 'L': case 'R': at = turn(turnOf(s), at); break
      case 'T': for (let i = 0; i < s.n; i++) at = put('flex', 0, at, (s.dir * CURVE_ANGLE) / s.n)[1]; break
      case 'X': {
        const ports = put('cross', 0, at)
        put('ramp', 0, ports[2]); put('ramp', 0, ports[3]); at = ports[1]
        break
      }
      case 'P': {
        const ports = put(s.hand < 0 ? 'switchL' : 'switchR', s.fwd ? 0 : 1, at)
        const end = walk(s.tail, ports[2])
        if (s.out !== undefined) ends.set(s.out, end)
        if (s.into !== undefined) goals.set(s.into, ports[2])
        if (s.ramp) put('ramp', 0, end)
        at = ports[s.fwd ? 1 : 0]
        break
      }
      case 'Q': {
        const left = s.side < 0
        const first = put(left ? 'switchL' : 'switchR', 0, at)
        let main = straights(1, first[1]), side = turn(-s.side, first[2])
        if (s.d) {
          const x = put('dcross', left ? 2 : 0, main)
          main = x[left ? 3 : 1]; side = x[left ? 1 : 3]
        }
        const rest = s.k - (s.d ? 3 : 0)
        main = straights(rest + 1, main)
        turn(-s.side, straights(rest, side))
        at = put(left ? 'switchR' : 'switchL', 1, main)[0]
        break
      }
    }
    return at
  }
  const ports = plan.root ? put(plan.root, 0, { x: 0, y: 0, h: 0 }) : []
  for (const s of plan.strands) {
    const from = s.root === undefined ? s.start : ports[s.root]
    const end = walk(s.steps, from)
    if (!s.closed) {
      // An open line gets ramps on its ends if there are any (see openLine).
      if (s.start.h === 0 && plan.root === null && rampsOn(s) > 0) put('ramp', 0, end)
      if (rampsOn(s) > 1) put('ramp', 0, { ...from, h: from.h + 180 })
    }
  }
  return { items: out, ends, goals }
}
const rampCount = new WeakMap<Strand, number>()
const rampsOn = (s: Strand) => rampCount.get(s) ?? 0

/** Largest gap (studs) allowed where a shortcut meets its switch: 1.6 mm, well within real track's play. */
const LINK_GAP = 0.2
/** Whether every shortcut still ends exactly at its switch. */
const linked = ({ ends, goals }: Built) => [...ends].every(([k, e]) => {
  const g = goals.get(k)
  return !!g && Math.hypot(e.x - g.x, e.y - g.y) <= LINK_GAP && Math.abs(norm(e.h - g.h + 180)) < 0.5
})

// ---- Checks --------------------------------------------------------------

const piecesOf = (items: Item[]): Piece[] => items.map((v, i) => pieceOf(v.l, v.x, v.y, String(i)))
/** Shapes are inset by 0.3 on each side. */
function boundsOfItems(items: Item[]) {
  let x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity
  for (const { l: { shape: s }, x, y } of items) {
    if (x + s.x0 < x0) x0 = x + s.x0
    if (x + s.x1 > x1) x1 = x + s.x1
    if (y + s.y0 < y0) y0 = y + s.y0
    if (y + s.y1 > y1) y1 = y + s.y1
  }
  return { x0: x0 - 0.3, y0: y0 - 0.3, x1: x1 + 0.3, y1: y1 + 0.3 }
}

// Bounding boxes of the plan being checked, side by side in memory: most pairs are ruled out here.
let X0 = new Float64Array(256), X1 = new Float64Array(256), Y0 = new Float64Array(256), Y1 = new Float64Array(256)

function fits(items: Item[], w: number, h: number): boolean {
  const { x0, y0, x1, y1 } = boundsOfItems(items), bw = x1 - x0, bh = y1 - y0
  if (!((bw <= w && bh <= h) || (bw <= h && bh <= w))) return false
  const n = items.length
  if (n > X0.length) { X0 = new Float64Array(2 * n); X1 = new Float64Array(2 * n); Y0 = new Float64Array(2 * n); Y1 = new Float64Array(2 * n) }
  for (let i = 0; i < n; i++) {
    const a = items[i], s = a.l.shape
    const ax0 = X0[i] = a.x + s.x0, ax1 = X1[i] = a.x + s.x1, ay0 = Y0[i] = a.y + s.y0, ay1 = Y1[i] = a.y + s.y1
    for (let j = 0; j < i; j++) {
      if (ax1 <= X0[j] || X1[j] <= ax0 || ay1 <= Y0[j] || Y1[j] <= ay0) continue
      const b = items[j]
      if (hit(a.l.shape, a.x, a.y, b.l.shape, b.x, b.y) && !portsMeet(a.ports, b.ports)) return false
    }
  }
  return true
}

const circles = new WeakMap<Laid, number[]>()
function circlesOfItems(items: Item[]): number[] {
  const out: number[] = []
  for (const { l, x, y } of items) {
    let c = circles.get(l)
    if (!c) circles.set(l, c = circlesOf(pieceOf(l, 0, 0, '')))
    for (let i = 0; i < c.length; i += 3) out.push(c[i] + x, c[i + 1] + y, c[i + 2])
  }
  return out
}

/** Fresh starts per run. */
const SPLIT = 3

/** Lengths of the arcs that bend the same way; on a loop, the first and last may be one arc. */
function arcsOf(steps: Step[], closed: boolean): { arcs: { dir: number; n: number }[]; main: number } {
  const arcs: { dir: number; n: number }[] = []
  let main = 0
  for (const s of steps) {
    const dir = turnOf(s), last = arcs.at(-1)
    if (!dir) continue
    main += dir
    if (last?.dir === dir) last.n++; else arcs.push({ dir, n: 1 })
  }
  if (closed && arcs.length > 1 && arcs[0].dir === arcs.at(-1)!.dir) arcs[0].n += arcs.pop()!.n
  return { arcs, main: Math.sign(main) }
}

/** Lengths of the runs from one switch to the next, in straights. */
function stretchesOf(plan: Plan): number[] {
  const out: number[] = []
  const scan = (steps: Step[], closed: boolean, between: boolean) => {
    // `first` is what lies before the first switch: on a loop it belongs to the last run.
    let run = 0, first: number | null = null
    const at = () => { if (first === null && !between) first = run; else out.push(run); first ??= run; run = 0 }
    for (const s of steps) {
      if (s.t === 'P') { at(); if (s.tail.length) scan(s.tail, false, s.out !== undefined) }
      else if (s.t === 'Q') { at(); out.push(s.k + 2, s.k + 2) }
      else run += s.t === 'T' ? s.n / 4 : lengthOf(s) / 16
    }
    if (between) out.push(run)
    else if (closed && first !== null) out.push(run + first)
  }
  for (const s of plan.strands) scan(s.steps, s.closed, false)
  return out
}
/** A run between switches should hold a short train: about this many straights (77 cm). */
const GOOD_STRETCH = 6
/** Below this a run looks like a mistake, whatever it adds in pieces. */
const MIN_STRETCH = 4
const SHORT_STRETCH = 4

/** Traits of a plan, each scaled to roughly 0-1. */
function traitsOf(plan: Plan, count: Counts): Traits {
  let loops = 0, dead = 0, inward = 0, kinks = 0, bent = 0
  const scan = (steps: Step[], closed: boolean) => {
    const { arcs, main } = arcsOf(steps, closed)
    for (const { dir, n } of arcs) {
      if (closed && dir === -main && n >= 3) inward += n
      if (arcs.length > 1 && n < 3) kinks++
    }
    for (const s of steps) {
      if (s.t === 'Q') loops++
      if (s.t === 'T') bent += s.n
      if (s.t !== 'P') continue
      if (s.out !== undefined) loops++; else if (s.into === undefined) dead++
      if (s.tail.length) scan(s.tail, false)
    }
  }
  for (const s of plan.strands) scan(s.steps, s.closed)
  const cap = (v: number) => Math.min(1.5, v), runs = stretchesOf(plan)
  return {
    loops: cap(loops / 3), deadEnds: cap(dead / 3), inward: cap(inward / 12), crossings: cap(count.cross + count.dcross),
    flex: count.flex ? bent / count.flex : 0, straights: count.straight / Math.max(1, count.straight + count.curve),
    zigzag: cap(kinks / 8),
    spacing: runs.length ? runs.reduce((s, v) => s + Math.min(1.5, v / GOOD_STRETCH), 0) / runs.length : TYPICAL.spacing,
  }
}

/** Cost of a flex turn while a curve lies unused: enough to prefer the curve and still use the flex elsewhere. */
const WASTED_FLEX = 10
/**
 * How good a plan is. Using pieces comes first; special pieces count extra, shortcuts are rewarded,
 * and dead ends, zigzags and stray single bends are marked down.
 */
function quality(plan: Plan, count: Counts, style: Style, curvesLeft: number): number {
  let flexTurns = 0
  let q = (style === 'most' ? 5 : 1.6) * total(count) + 5 * (count.cross + count.dcross) + 2 * (count.switchL + count.switchR) + count.crossing
  const judge = (steps: Step[], closed: boolean) => {
    const { arcs, main } = arcsOf(steps, closed)
    let shaped = 0
    for (const { dir, n } of arcs) {
      // A bend of one or two curves looks like a kink; a long one that turns inwards makes an S or a C.
      if (arcs.length > 1) q -= n === 1 ? 1.2 : 0.6
      if (style === 'pretty' && closed && dir === -main && n >= 3) shaped += n >= 6 ? 16 : 9
    }
    q += Math.min(shaped, 32)
    // Flex shows best in a curve.
    for (const s of steps) if (s.t === 'T') { q += 1.5 * s.n; flexTurns++ }
    for (const s of steps) if (s.t === 'P') {
      if (s.out !== undefined) { q += 14; judge(s.tail, false) }
      else if (s.into === undefined) q -= 6 + 0.7 * s.tail.filter(x => turnOf(x) !== 0).length
    }
  }
  for (const s of plan.strands) judge(s.steps, s.closed)
  for (const v of stretchesOf(plan)) q -= SHORT_STRETCH * (Math.max(0, GOOD_STRETCH - v) + 3 * Math.max(0, MIN_STRETCH - v))
  // Flex is for turns that no curve is left for.
  return q - WASTED_FLEX * Math.min(flexTurns, curvesLeft)
}

// ---- Search --------------------------------------------------------------

export function generate({ taste, style, theme, have, table, flexLimit, ms, seed }: GenerateInput): GenerateResult {
  // mulberry32: a small seeded generator, so that a result can be reproduced.
  let state = seed >>> 0
  const rnd = () => {
    state = (state + 0x6d2b79f5) >>> 0
    let t = state
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
  const int = (n: number) => Math.floor(rnd() * n)
  const pick = <T,>(a: T[]): T => a[int(a.length)]
  const side = (): 1 | -1 => (rnd() < 0.5 ? 1 : -1)

  const box = placeBox(table), w = box ? box.x1 - box.x0 : 1e6, h = box ? box.y1 - box.y0 : 1e6
  // In a room that is not a rectangle, a plan must also find a free place between the walls.
  const field = table.room && fieldOf(table.room)
  let spot: Spot | null = null
  const fitsIn = (items: Item[]) => {
    if (!fits(items, w, h)) return false
    if (!field) return true
    const found = findSpot(circlesOfItems(items), field, spot)
    if (found) spot = found
    return !!found
  }
  /** General quality plus personal taste. The factor makes a clear preference worth about two shortcuts. */
  const rate = (plan: Plan, count: Counts) =>
    quality(plan, count, style, have.curve - count.curve) + (taste ? 45 * appeal(taste, traitsOf(plan, count)) : 0)
  const perTurn = flexLimit > 0 ? Math.max(2, Math.ceil(22.5 / flexLimit)) : Infinity
  const deadline = performance.now() + ms
  let best: { plan: Plan; pieces: Piece[]; score: number; spot: Spot | null } | null = null
  /** This attempt keeps its two halves alike. */
  let symmetric = true, links = 0
  /** While laying the base line, switches and spare curves are kept back for shortcuts. */
  let laying = false

  /** Straight run of exactly `length` studs from what is available, or null. */
  const compose = (length: number, avail: Counts): Step[] | null => {
    const straights = Math.min(Math.floor(length / 16), avail.straight), flex = (length - 16 * straights) / 4
    return flex <= avail.flex ? [...times(straights, S), ...times(flex, F)] : null
  }
  const minus = (a: Counts, b: Counts) => add({ ...a }, b, -1)

  /** A full circle's 16 turns; flex stands in for missing curves, in opposite pairs so that it still closes. */
  const circle = (dir: 1 | -1, avail: Counts): Step[] | null => {
    const steps = times(16, dir < 0 ? L : R)
    for (let i = int(8), n = 0; costOf(steps).curve > avail.curve; i = (i + 1) % 8, n++) {
      if (n >= 8) return null
      steps[i] = steps[i + 8] = { t: 'T', dir, n: perTurn }
    }
    return covers(avail, costOf(steps)) ? steps : null
  }

  /** Flex segments for one turn, chosen so that few are left over: more segments make a wider curve. */
  const flexTurn = (flex: number) => {
    const sizes = [perTurn, perTurn + 1, perTurn + 2].filter(n => 2 * n <= flex)
    const neat = sizes.filter(n => flex - 2 * n === 0 || flex - 2 * n >= 2 * perTurn)
    return neat.length ? pick(neat) : sizes.at(-1) ?? 0
  }
  /** Make two curves that face opposite ways out of flex; being alike, they still balance. */
  const bendFlex = (steps: Step[], avail: Counts, closed: boolean): Step[] | null => {
    const n = flexTurn(avail.flex), curves = steps.flatMap((s, i) => (s.t === 'L' || s.t === 'R' ? [i] : []))
    if (!n || !curves.length) return null
    const i = pick(curves), s = steps[i], flex: Step = { t: 'T', dir: s.t === 'L' ? -1 : 1, n }
    if (!closed) return swap(steps, i, 1, [flex])
    const hs = headings(steps), other = curves.filter(j => steps[j].t === s.t && hs[j] === (hs[i] + 8) % 16)
    return other.length ? swap(swap(steps, i, 1, [flex]), pick(other), 1, [flex]) : null
  }

  const unbendFlex = (steps: Step[], closed: boolean): Step[] | null => {
    const bent = steps.flatMap((s, i) => (s.t === 'T' ? [i] : []))
    if (!bent.length) return null
    const i = pick(bent), s = steps[i] as Extract<Step, { t: 'T' }>, curve = s.dir < 0 ? L : R
    if (!closed) return swap(steps, i, 1, [curve])
    const hs = headings(steps), other = bent.filter(j => { const x = steps[j]; return x.t === 'T' && x.dir === s.dir && x.n === s.n && hs[j] === (hs[i] + 8) % 16 })
    return other.length ? swap(swap(steps, i, 1, [curve]), pick(other), 1, [curve]) : null
  }

  /**
   * Closed outlines with S-bends and bays. They close exactly because two quarter turns cover the
   * same distance as five straights. `null` when there are not enough pieces.
   */
  const outline = (avail: Counts): Step[] | null => {
    const [A, B] = rnd() < 0.5 ? [L, R] : [R, L], k = int(3)
    const forms: Record<Theme, (() => (Step | number)[])[]> = { free: [], s: [
      // S: an oval whose long sides both swing across (45°, 67.5° or a full 90°).
      () => [...times(2, B), ...times(10, A), ...times(2, B), ...times(10, A)],
      () => [...times(3, B), ...times(11, A), ...times(3, B), ...times(11, A)],
      () => [...times(4, B), ...times(4, A), 5, ...times(8, A), ...times(4, B), ...times(4, A), 5, ...times(8, A)],
      ], c: [
      // C: two round ends with a bay between them.
      () => [10, ...times(4, A), 1 + k, ...times(8, A), k, ...times(8, B), k, ...times(8, A), 1 + k, ...times(4, A)],
      ], corner: [
      // Corner shape with one rounded notch.
      () => [5, ...times(8, A), ...times(4, B), ...times(8, A), 5, ...times(4, A)],
    ] }
    if (!forms[theme].length) return null
    const raw = pick(forms[theme])()
    let out: Step[] = []
    // Flex can stand in for missing curves, so allow those here and swap them below.
    let left = { ...avail, curve: avail.curve + 2 * Math.floor(avail.flex / (2 * perTurn)) }
    for (const x of raw) {
      const part = typeof x === 'number' ? compose(16 * x, left) : [x]
      if (!part) return null
      left = minus(left, costOf(part))
      if (!covers(left, emptyCounts())) return null
      out.push(...part)
    }
    for (let tries = 0; tries < 40; tries++) {
      const cost = costOf(out)
      if (cost.curve <= avail.curve) return covers(avail, cost) ? out : null
      out = bendFlex(out, minus(avail, { ...cost, curve: 0 }), true) ?? out
    }
    return null
  }

  const seedPlan = (): Plan | null => {
    if (style === 'pretty' && theme !== 'free') {
      for (let tries = 0; tries < 24; tries++) {
        const steps = outline(have)
        if (!steps) continue
        // Large outlines only fit square to the table.
        const start: Pose = { x: 0, y: 0, h: 22.5 * (tries % 2 ? int(16) : 4 * int(4)) }
        const plan: Plan = { root: null, strands: [{ steps, start, closed: true }], outlined: true }
        if (fitsIn(build(plan).items)) return plan
      }
    }
    const kinds: Plan['root'][] = [null]
    if (have.cross && have.curve >= 24) kinds.push('cross')
    if (have.dcross && have.curve >= 32) kinds.push('dcross')
    // Using everything needs the crossings more often than a plain loop does.
    if (style === 'most') kinds.push(...kinds.slice(1))
    const root = pick(kinds), start: Pose = { x: 0, y: 0, h: 22.5 * int(16) }
    if (root === 'cross') {
      // Figure of eight: each lobe turns 270° and comes back at a right angle.
      const strands: Strand[] = []
      let avail = minus(have, { ...emptyCounts(), cross: 1 })
      for (const [port, turn] of [[1, L], [3, R]] as const) {
        const a = compose(32, avail)
        if (!a) return null
        avail = minus(avail, costOf(a))
        const b = compose(32, avail)
        if (!b) return null
        avail = minus(avail, costOf(b))
        strands.push({ steps: [...a, ...times(12, turn), ...b], start, closed: true, root: port })
      }
      return { root, strands }
    }
    if (root === 'dcross') {
      // Two ovals side by side, joined by the double crossover.
      const strands: Strand[] = []
      let avail = minus(have, { ...emptyCounts(), dcross: 1 })
      for (const port of [1, 2]) {
        const a = compose(48, avail)
        if (!a) return null
        avail = minus(avail, costOf(a))
        strands.push({ steps: [...times(8, L), ...a, ...times(8, L)], start, closed: true, root: port })
      }
      return { root, strands }
    }
    // One loop only: everything else is added to it, so the result is always a single network.
    const steps = circle(side(), have)
    return steps && { root, strands: [{ steps, start, closed: true }] }
  }

  /** Heading index (0-15, relative) before each step, plus the final one. */
  const headings = (steps: Step[]) => {
    const out = [0]
    for (const s of steps) out.push(out[out.length - 1] + turnOf(s))
    return out.map(v => ((v % 16) + 16) % 16)
  }
  const insert = (steps: Step[], what: Step[], at: number) => [...steps.slice(0, at), ...what, ...steps.slice(at)]
  const slots = (steps: Step[], heading: number) => headings(steps).flatMap((v, i) => (v === heading ? [i] : []))

  /** Insert `a` somewhere and, on a closed strand, `b` at the opposite heading. */
  const insertPair = (st: Strand, a: Step[], b: Step[]): Step[] | null => {
    const i = int(st.steps.length + 1)
    if (!st.closed) return insert(st.steps, a, i)
    const opposite = slots(st.steps, (headings(st.steps)[i] + 8) % 16)
    if (!opposite.length) return null
    const n = st.steps.length, across = (k: number) => Math.abs(((k - i + n) % n) - n / 2)
    const j = symmetric ? opposite.reduce((p, k) => (across(k) < across(p) ? k : p)) : pick(opposite)
    return j >= i ? insert(insert(st.steps, b, j), a, i) : insert(insert(st.steps, a, i), b, j)
  }

  const spur = (avail: Counts): Step | null => {
    const hands = ([-1, 1] as const).filter(d => avail[d < 0 ? 'switchL' : 'switchR'] > 0)
    return hands.length ? { t: 'P', hand: pick([...hands]), fwd: rnd() < 0.5, tail: [], ramp: avail.ramp > 0 } : null
  }
  const siding = (avail: Counts, k: number): Step => ({ t: 'Q', side: side(), k, d: k >= 3 && avail.dcross > 0 })

  /** Indices where `n` plain straights follow each other. */
  const runs = (steps: Step[], n: number) =>
    steps.flatMap((_, i) => (i + n <= steps.length && steps.slice(i, i + n).every(s => s.t === 'S') ? [i] : []))
  const swap = (steps: Step[], i: number, n: number, by: Step[]) => [...steps.slice(0, i), ...by, ...steps.slice(i + n)]

  const propose = (st: Strand, avail: Counts, stuck: boolean): Step[] | null => {
    const steps = st.steps
    switch (laying ? pick([0, 1, 9, 10]) : int(stuck ? 13 : 11)) {
      case 0: case 1: {
        // More length: whole straights, or a few flex segments.
        const length = avail.straight >= 2 || rnd() < 0.3 ? 16 * (1 + int(3)) : 4 * (1 + int(3))
        const a = compose(length, avail)
        if (!a) return null
        if (!st.closed) return insertPair(st, a, a)
        const b = compose(length, minus(avail, costOf(a)))
        return b && insertPair(st, a, b)
      }
      case 2: {
        // Sweeping S-bends and lobes; single wiggles only to use up the last few curves.
        const n = avail.curve >= 8 ? Math.max(style === 'pretty' ? 2 : 1, 1 + int(Math.min(4, Math.floor(avail.curve / 4)))) : 1
        const [a, b] = rnd() < 0.5 ? [L, R] : [R, L]
        const bend = avail.curve >= 8 * n && rnd() < 0.5 ? [...times(n, a), ...times(2 * n, b), ...times(n, a)] : [...times(n, a), ...times(n, b)]
        return insertPair(st, bend, bend)
      }
      case 3: {
        // Lengthen a passing loop that is there: one straight on each side, one opposite.
        const loops = steps.flatMap((s, i) => (s.t === 'Q' ? [i] : []))
        if (loops.length && (rnd() < 0.5 || !avail.switchL || !avail.switchR)) {
          const i = pick(loops), q = steps[i] as Extract<Step, { t: 'Q' }>, longer = swap(steps, i, 1, [{ ...q, k: q.k + 1 }])
          if (!st.closed) return longer
          const at = slots(steps, (headings(steps)[i] + 8) % 16)
          return at.length ? insert(longer, [S], pick(at)) : null
        }
        if (!avail.switchL || !avail.switchR) return null
        const k = avail.dcross ? 3 + int(4) : 2 + int(5), q = siding(avail, k)
        if (!st.closed) return insertPair(st, [q], [])
        const b = compose(lengthOf(q), minus(avail, costOf([q])))
        return b && insertPair(st, [q], b)
      }
      case 4: {
        const p = spur(avail)
        const b = p && compose(32, minus(avail, costOf([p])))
        return p && (st.closed ? b && insertPair(st, [p], b) : insertPair(st, [p], []))
      }
      case 5: {
        const at = runs(steps, 1)
        if (!at.length) return null
        if (avail.crossing) return swap(steps, pick(at), 1, [{ t: 'C' }])
        if (avail.cross && avail.ramp >= 2) return swap(steps, pick(at), 1, [{ t: 'X' }])
        return avail.flex >= 4 && !avail.straight ? swap(steps, pick(at), 1, times(4, F)) : null
      }
      case 6: {
        const p = spur(avail), at = runs(steps, 2)
        return p && at.length ? swap(steps, pick(at), 2, [p]) : null
      }
      case 7: {
        if (!avail.switchL || !avail.switchR) return null
        const k = avail.dcross ? 3 + int(3) : 2 + int(4), at = runs(steps, 6 + k)
        return at.length ? swap(steps, pick(at), 6 + k, [siding(avail, k)]) : null
      }
      case 8: {
        // Curves to spare: put them where flex was, so that the flex can serve elsewhere.
        const unbent = avail.curve >= 2 && rnd() < 0.5 ? unbendFlex(steps, st.closed) : null
        if (unbent) return unbent
        return bendFlex(steps, avail, st.closed)
      }
      case 9: case 10: {
        // Shuffle: move something that keeps the heading to another place with that heading.
        const i = int(steps.length)
        if (!steps[i]) return null
        // Any stretch that ends on the heading it began with can move as a whole.
        let n = 1, turned = turnOf(steps[i])
        while (turned !== 0 && i + n < steps.length && n < 16) turned += turnOf(steps[i + n++])
        if (turned !== 0) n = 0
        if (!n) return null
        const rest = swap(steps, i, n, [])
        if (!st.closed) return insert(rest, steps.slice(i, i + n), int(rest.length + 1))
        const at = slots(rest, headings(steps)[i])
        return at.length ? insert(rest, steps.slice(i, i + n), pick(at)) : null
      }
      default: {
        // Last resort for odd leftovers: lengthen a dead-end branch, which needs no balancing.
        if (!st.closed) return insertPair(st, [pick([S, L, R, F])], [])
        const at = steps.flatMap((s, i) => (s.t === 'P' ? [i] : []))
        if (!at.length) return null
        const i = pick(at), p = steps[i] as Extract<Step, { t: 'P' }>
        if (p.out !== undefined || p.into !== undefined) return null
        // Neat yard track: come back parallel, then go straight. Other bends only when curves are left over.
        const back = p.hand < 0 ? R : L
        const add = !p.tail.length && avail.curve ? back : rnd() < (style === 'most' ? 0.5 : 0.8) ? pick([S, F]) : pick([L, R])
        const where = style === 'most' ? int(p.tail.length + 1) : p.tail.length
        return swap(steps, i, 1, [{ ...p, tail: insert(p.tail, [add], where) }])
      }
    }
  }

  /** Take out something and its balancing counterpart, to make room for a better arrangement. */
  const shrink = (st: Strand): Step[] | null => {
    const steps = st.steps, i = int(steps.length), s = steps[i]
    if (!s) return null
    const cancels = (j: number) => !!steps[j + 1] && Math.abs(turnOf(steps[j])) === 1 && turnOf(steps[j]) + turnOf(steps[j + 1]) === 0 && steps[j].t !== 'T' && steps[j + 1].t !== 'T'
    const n = s.t === 'S' || s.t === 'F' ? 1 : cancels(i) ? 2 : 0
    if (!n) return null
    if (!st.closed) return swap(steps, i, n, [])
    const hs = headings(steps), opposite = (hs[i] + 8) % 16
    const other = steps.flatMap((x, j) => (x.t === s.t && hs[j] === opposite && (n === 1 || cancels(j)) ? [j] : []))
    if (!other.length) return null
    const j = pick(other)
    return swap(swap(steps, Math.max(i, j), n, []), Math.min(i, j), n, [])
  }

  const used = (plan: Plan) => {
    const c = emptyCounts()
    if (plan.root) c[plan.root]++
    for (const s of plan.strands) { for (const x of s.steps) partsOf(x, c); c.ramp += rampsOn(s) }
    return c
  }

  /** Shortest run of track from `from` to `goal` around what is already there. */
  const findShortcut = (built: Built, from: Pose, goal: Pose, avail: Counts, until: number): Step[] | null => {
    const { items } = built, into = { ...goal, h: goal.h + 180 }
    const b = boundsOfItems(items), tall = b.x1 - b.x0 > w || b.y1 - b.y0 > h
    const cx = (b.x0 + b.x1) / 2, cy = (b.y0 + b.y1) / 2, rx = (tall ? h : w) / 2, ry = (tall ? w : h) / 2
    const near = (p: Pose) => items.findIndex(q => q.ports.some(v => Math.hypot(v.x - p.x, v.y - p.y) < 0.01))
    const first = near(from), last = near(goal)
    interface Node { pose: Pose; laid: Laid | null; step: Step | null; parent: Node | null; g: number; n: Counts; f: number }
    const heap = new Heap<Node>(), seen = new Map<number, number>()
    heap.push({ pose: from, laid: null, step: null, parent: null, g: 0, n: emptyCounts(), f: 0 })
    for (let i = 0; ; i++) {
      if (i % 32 === 0 && performance.now() > until) return null
      const node = heap.pop()
      if (!node) return null
      if (node.step && Math.hypot(node.pose.x - into.x, node.pose.y - into.y) <= LINK_GAP && Math.abs(norm(node.pose.h - into.h)) < 0.5) {
        const steps: Step[] = []
        for (let c: Node | null = node; c?.step; c = c.parent) steps.unshift(c.step)
        return steps
      }
      for (const step of [S, L, R, F]) {
        const n = partsOf(step, { ...node.n })
        if (!covers(avail, n)) continue
        const type = step.t === 'S' ? 'straight' : step.t === 'F' ? 'flex' : 'curve', entry = step.t === 'L' ? 1 : 0
        const { x, y } = node.pose, l = laid(type, entry, node.pose.h, type === 'flex' ? 0 : undefined), to = l.ports[1 - entry]
        const pose = { x: x + to.x, y: y + to.y, h: to.h }
        if (Math.abs(pose.x - cx) > rx || Math.abs(pose.y - cy) > ry) continue
        // Flex is dear here: it only fine-tunes the length.
        const g = node.g + (step.t === 'F' ? 6 : 16)
        const key = ((Math.round(pose.x * 4) + 50000) * 100000 + Math.round(pose.y * 4) + 50000) * 400 + Math.round(norm(pose.h)) + 180
        if ((seen.get(key) ?? Infinity) <= g) continue
        const shape = l.shape, arrives = Math.hypot(pose.x - into.x, pose.y - into.y) < 4.5
        if (items.some((v, k) => hit(shape, x, y, v.l.shape, v.x, v.y) && !(k === first && node.g < 16) && !(k === last && arrives))) continue
        let self = false
        for (let c = node.parent; c?.laid && !self; c = c.parent) self = hit(shape, x, y, c.laid.shape, c.parent!.pose.x, c.parent!.pose.y)
        if (self) continue
        seen.set(key, g)
        heap.push({ pose, laid: l, step, parent: node, g, n, f: g + dubins(pose, into) })
      }
    }
  }

  /** Put two switches into the circuit and join their branches with a shortcut. */
  const addShortcut = (plan: Plan, until: number): Plan | null => {
    const avail = minus(have, used(plan)), id = links
    const place = (from: Plan, extra: { out?: number; into?: number }): Plan | null => {
      const left = minus(have, used(from)), p = spur(left)
      if (!p || p.t !== 'P') return null
      const step: Step = { ...p, ramp: false, ...extra }, i = int(from.strands.length), st = from.strands[i]
      const at = runs(st.steps, 2)
      let steps: Step[] | null = null
      if (at.length && rnd() < 0.7) steps = swap(st.steps, pick(at), 2, [step])
      else { const b = compose(32, minus(left, costOf([step]))); steps = b && insertPair(st, [step], b) }
      return steps && { ...from, strands: from.strands.map((x, k) => (k === i ? { ...x, steps } : x)) }
    }
    if (avail.switchL + avail.switchR < 2) return null
    // Of the shortcuts found in the time given, keep the one that makes the best circuit.
    let found: { plan: Plan; score: number } | null = null
    while (performance.now() < until) {
      const one = place(plan, { out: id }), two = one && place(one, { into: id })
      if (!two || !covers(have, used(two))) continue
      const built = build(two), from = built.ends.get(id)!, goal = built.goals.get(id)!
      const others = new Map(built.ends)
      others.delete(id)
      if (!linked({ ...built, ends: others }) || !fitsIn(built.items)) continue
      if (dubins(from, { ...goal, h: goal.h + 180 }) > 260) continue
      const tail = findShortcut(built, from, goal, minus(have, used(two)), Math.min(until, performance.now() + ms / 140))
      // A shortcut of two or three pieces is just a kink beside the main line.
      if (!tail || tail.length < 5) continue
      const fill = (steps: Step[]): Step[] => steps.map(s => (s.t !== 'P' ? s : s.out === id ? { ...s, tail } : { ...s, tail: fill(s.tail) }))
      const done: Plan = { ...two, strands: two.strands.map(x => ({ ...x, steps: fill(x.steps) })) }, final = build(done)
      const score = rate(done, used(done)) + tail.length
      if ((!found || score > found.score) && linked(final) && fitsIn(final.items)) found = { plan: done, score }
    }
    if (found) links++
    return (found as { plan: Plan } | null)?.plan ?? null
  }

  /** Replace two dead ends by one shortcut between them. */
  const joinDeadEnds = (plan: Plan, until: number): Plan | null => {
    const dead: Step[] = []
    const scan = (steps: Step[]) => { for (const s of steps) if (s.t === 'P') { if (s.out === undefined && s.into === undefined) dead.push(s); scan(s.tail) } }
    for (const st of plan.strands) scan(st.steps)
    if (dead.length < 2) return null
    const a = pick(dead), others = dead.filter(d => d !== a), b = pick(others), id = links
    const redo = (steps: Step[], tail: Step[]): Step[] => steps.map(s => {
      if (s.t !== 'P') return s
      if (s === a) return { ...s, ramp: false, out: id, tail }
      if (s === b) return { ...s, ramp: false, into: id, tail: [] }
      return s.tail.length ? { ...s, tail: redo(s.tail, tail) } : s
    })
    const make = (tail: Step[]): Plan => {
      const strands = plan.strands.map(x => {
        const next = { ...x, steps: redo(x.steps, tail) }
        rampCount.set(next, rampsOn(x))
        return next
      })
      return { ...plan, strands }
    }
    const bare = make([]), built = build(bare), from = built.ends.get(id), goal = built.goals.get(id)
    // One of them sat on the branch of the other.
    if (!from || !goal || dubins(from, { ...goal, h: goal.h + 180 }) > 300) return null
    const tail = findShortcut(built, from, goal, minus(have, used(bare)), until)
    if (!tail || tail.length < 5) return null
    links++
    return make(tail)
  }

  const improve = (plan: Plan, until: number, partial = Infinity): Plan => {
    let built = build(plan)
    if (!linked(built) || !fitsIn(built.items)) return plan
    let count = used(plan), score = rate(plan, count), since = 0, top = score, topPlan = plan
    const keep = () => {
      if (score > top) { top = score; topPlan = plan; since = 0 }
      if (!best || score > best.score) best = { plan, pieces: piecesOf(built.items), score, spot }
    }
    keep()
    while (performance.now() < until && total(count) < partial) {
      since++
      // Wandered for long without beating the best arrangement: go back to it.
      if (since > 2500) { plan = topPlan; built = build(plan); count = used(plan); score = top; since = 0; continue }
      if (!laying && rnd() < 0.004) {
        const joined = joinDeadEnds(plan, Math.min(until, performance.now() + ms / 200)), b = joined && build(joined)
        if (joined && b && (style === 'pretty' || total(used(joined)) >= total(count) - 3) && linked(b) && fitsIn(b.items)) {
          plan = joined; built = b; count = used(joined); score = rate(joined, count)
          keep()
        }
        continue
      }
      const i = int(plan.strands.length), st = plan.strands[i]
      // Work on the line itself or on one of its shortcuts, which balance on their own.
      const cuts = st.steps.flatMap((s, k) => (s.t === 'P' && s.out !== undefined ? [k] : []))
      const at = cuts.length && rnd() < 0.35 ? pick(cuts) : -1
      const cut = at < 0 ? null : st.steps[at] as Extract<Step, { t: 'P' }>
      const work: Strand = cut ? { steps: cut.tail, start: st.start, closed: true } : st
      const back = !laying && since > 200 && rnd() < 0.05
      let steps = back ? shrink(work) : propose(work, minus(have, count), since > 400)
      if (!steps) continue
      if (cut) steps = swap(st.steps, at, 1, [{ ...cut, tail: steps }])
      const next: Strand = { ...st, steps }
      rampCount.set(next, rampsOn(st))
      const strands = [...plan.strands]
      strands[i] = next
      const candidate: Plan = { ...plan, strands }, cost = used(candidate)
      if (!covers(have, cost)) continue
      const q = rate(candidate, cost)
      // 'most' roams freely within a few pieces of the best; 'pretty' is choosier about each step.
      if (style === 'most' ? q < top - 45 : q < top - 14 || (q < score && rnd() > Math.exp((q - score) / 3))) continue
      const b = build(candidate)
      if (!linked(b) || !fitsIn(b.items)) continue
      plan = candidate; built = b; count = cost; score = q
      keep()
    }
    return Number.isFinite(partial) ? plan : topPlan
  }

  const possible = circle(1, have) !== null || (have.cross > 0 && have.curve >= 24)
  if (possible) {
    // Several attempts with different starting shapes beat one long one. Each lays part of the
    // circuit, connects switches with shortcuts, and then fills up with what is left.
    for (let first = true; first || performance.now() < deadline; first = false) {
      const seeded = seedPlan()
      if (!seeded) continue
      symmetric = rnd() < 0.7
      const now = performance.now(), end = Math.min(deadline, now + ms / SPLIT), step = (end - now) / 10
      const shortcuts = have.switchL + have.switchR >= 2 && (style === 'pretty' || rnd() < 0.25)
      const base = total(used(seeded)) + Math.floor((have.straight + have.flex) * (0.1 + 0.4 * rnd()))
      laying = true
      let plan = shortcuts ? improve(seeded, now + step, base) : seeded
      laying = false
      for (let k = 0; shortcuts && k < 3; k++) {
        const more = addShortcut(plan, performance.now() + step * (k ? 1.2 : 2))
        if (!more) break
        plan = more
      }
      improve(plan, end)
    }
  }
  const closed = best !== null
  if (!best) {
    for (let first = true; first || performance.now() < deadline + ms / 2; first = false) {
      const line: Strand = { steps: [], start: { x: 0, y: 0, h: 0 }, closed: false }
      const base = compose(16, have) ?? (have.curve ? [L] : null)
      if (!base) break
      line.steps = base
      rampCount.set(line, Math.min(2, have.ramp))
      symmetric = false
      improve({ root: null, strands: [line] }, Math.min(deadline + ms / 2, performance.now() + ms / 3))
    }
  }
  const pairs = Number.isFinite(perTurn) ? Math.floor(have.flex / (2 * perTurn)) * 2 : 0
  const found = best as { plan: Plan; pieces: Piece[]; spot: Spot | null } | null
  const info = { traits: closed && best ? traitsOf((best as { plan: Plan }).plan, used((best as { plan: Plan }).plan)) : null, score: best ? (best as { score: number }).score : 0, themed: !!best && !!(best as { plan: Plan }).plan.outlined, closed, reason: closed ? null : possible ? 'table' as const : 'curves' as const, short: Math.max(0, 16 - 2 * Math.floor(have.curve / 2) - pairs) }
  if (!found) return { pieces: [], used: emptyCounts(), ...info }

  let pieces = found.pieces.map(p => ({ ...p, id: crypto.randomUUID().slice(0, 8) }))
  if (found.spot) return { pieces: transform(pieces, { x: 0, y: 0 }, { x: found.spot.dx, y: found.spot.dy }, 90 * found.spot.k), used: used(found.plan), ...info }
  const b = layoutBounds(pieces)!
  if (b.x1 - b.x0 > w + 0.01 || b.y1 - b.y0 > h + 0.01) pieces = transform(pieces, { x: 0, y: 0 }, { x: 0, y: 0 }, 90)
  return { pieces: centreOn(pieces, table), used: used(found.plan), ...info }
}
