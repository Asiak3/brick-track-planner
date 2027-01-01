// Rooms: walls drawn as polylines. The largest closed one is the outline of the floor, other closed
// ones are columns or holes in it, and open ones are partitions. All in studs, like the track.
import { CM_PER_STUD } from './catalog'
import { boundsOf, centreLines, dist, toWorld, type Box, type Piece, type Pt, type Quad } from './geometry'

/** With `thing` it is no wall but something standing on the floor, which keeps its simple form. */
export interface Wall { points: Pt[]; closed: boolean; thing?: 'box' | 'round'; name?: string }
export interface Edge { a: Pt; b: Pt; w: number; i: number }
const RAD = Math.PI / 180
export const cm = (studs: number) => studs * CM_PER_STUD
export const studs = (cms: number) => cms / CM_PER_STUD

// ---- Reading -------------------------------------------------------------

export const edgeCount = (w: Wall) => (w.closed ? w.points.length : w.points.length - 1)
export const edgesOf = (walls: Wall[]): Edge[] =>
  walls.flatMap((wall, w) => Array.from({ length: Math.max(0, edgeCount(wall)) }, (_, i) => ({ a: wall.points[i], b: wall.points[(i + 1) % wall.points.length], w, i })))
export const signedArea = (p: Pt[]) => p.reduce((s, a, i) => { const b = p[(i + 1) % p.length]; return s + a.x * b.y - b.x * a.y }, 0) / 2
/** Heading of a line as in CAD: 0° to the right, counting anticlockwise, 0-360. */
export const angleOf = (a: Pt, b: Pt) => { const v = Math.atan2(a.y - b.y, b.x - a.x) / RAD; return Math.round((v < 0 ? v + 360 : v) * 1e6) / 1e6 % 360 }
export const polar = (from: Pt, length: number, angle: number): Pt => ({ x: from.x + length * Math.cos(angle * RAD), y: from.y - length * Math.sin(angle * RAD) })
/** Angle between two walls at a corner, 0-180. */
export const cornerAngle = (a: Pt, corner: Pt, b: Pt) => { const d = Math.abs(angleOf(corner, a) - angleOf(corner, b)); return Math.min(d, 360 - d) }

export function outlineOf(walls: Wall[]): Wall | null {
  let best: Wall | null = null
  for (const w of walls) if (w.closed && !w.thing && w.points.length > 2 && (!best || Math.abs(signedArea(w.points)) > Math.abs(signedArea(best.points)))) best = w
  return best
}
export const within = (p: Pt, poly: Pt[]) => {
  let inside = false
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const a = poly[i], b = poly[j]
    if (a.y > p.y !== b.y > p.y && p.x < ((b.x - a.x) * (p.y - a.y)) / (b.y - a.y) + a.x) inside = !inside
  }
  return inside
}
/** Whether a point lies on the floor: inside the outline and not in a column. */
export function onFloor(p: Pt, walls: Wall[]): boolean {
  const outline = outlineOf(walls)
  return !!outline && within(p, outline.points) && !walls.some(w => w !== outline && w.closed && within(p, w.points))
}
export const roomBox = (walls: Wall[]): Box | null => { const o = outlineOf(walls); return o && boundsOf(o.points) }

const cross = (a: Pt, b: Pt, c: Pt) => (b.x - a.x) * (c.y - a.y) - (b.y - a.y) * (c.x - a.x)
/** Whether a wall crosses itself, which leaves no clear inside. */
export function crossesItself(w: Wall): boolean {
  const e = edgesOf([w])
  return e.some((p, i) => e.some((q, j) => j > i + 1 && !(w.closed && i === 0 && j === e.length - 1) &&
    cross(p.a, p.b, q.a) * cross(p.a, p.b, q.b) < -1e-6 && cross(q.a, q.b, p.a) * cross(q.a, q.b, p.b) < -1e-6))
}

/** Walls as very thin quads, for overlap tests. Track may touch them. */
export const barriers = (walls: Wall[]): Quad[] => edgesOf(walls).flatMap(({ a, b }) => {
  const l = dist(a, b)
  if (l < 1e-6) return []
  const x = ((b.y - a.y) / l) * 0.005, y = ((a.x - b.x) / l) * 0.005
  return [[{ x: a.x + x, y: a.y + y }, { x: b.x + x, y: b.y + y }, { x: b.x - x, y: b.y - y }, { x: a.x - x, y: a.y - y }]]
})

// ---- Fitting track into a room -------------------------------------------

/** Free distance around each spot on the floor, rounded down; negative off the floor. */
export interface Field { box: Box; step: number; nx: number; ny: number; free: Float32Array }
const fields = new WeakMap<Wall[], Field>()
export function fieldOf(walls: Wall[]): Field | null {
  const box = roomBox(walls), known = fields.get(walls)
  if (known || !box) return known ?? null
  const step = Math.max(2, Math.sqrt(((box.x1 - box.x0) * (box.y1 - box.y0)) / 40000)), nx = Math.ceil((box.x1 - box.x0) / step), ny = Math.ceil((box.y1 - box.y0) / step)
  const free = new Float32Array(nx * ny), edges = edgesOf(walls)
  for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) {
    const p = { x: box.x0 + (i + 0.5) * step, y: box.y0 + (j + 0.5) * step }
    free[j * nx + i] = onFloor(p, walls) ? Math.min(...edges.map(e => dist(p, nearestOn(e, p)))) - step * Math.SQRT1_2 : -1
  }
  const f = { box, step, nx, ny, free }
  fields.set(walls, f)
  return f
}

/** Turn by `k` quarter turns about the origin, then move. */
export interface Spot { k: number; dx: number; dy: number }
/** Circles that cover the given track: x, y, radius, one after the other. */
export function circlesOf(piece: Piece): number[] {
  const r = piece.type === 'crossing' ? 8.5 : 4.5, out: number[] = []
  for (const line of centreLines(piece)) {
    const pts = line.map(p => toWorld(piece, p))
    for (let i = 1; i < pts.length; i++) {
      const a = pts[i - 1], b = pts[i], n = Math.max(1, Math.ceil(dist(a, b) / 4))
      for (let k = 0; k < n; k++) { const t = (k + 0.5) / n; out.push(a.x + (b.x - a.x) * t, a.y + (b.y - a.y) * t, r) }
    }
  }
  return out
}
const TRIES = 7
/** Offsets from the middle, nearest first. */
const AROUND = Array.from({ length: (2 * TRIES + 1) ** 2 }, (_, i) => ({ x: (i % (2 * TRIES + 1)) - TRIES, y: Math.floor(i / (2 * TRIES + 1)) - TRIES })).sort((a, b) => Math.hypot(a.x, a.y) - Math.hypot(b.x, b.y))

/** A place in the room where all circles lie free: `last` if it still works, else as central as possible. */
export function findSpot(circles: number[], f: Field, last: Spot | null): Spot | null {
  const works = (k: number, dx: number, dy: number) => {
    for (let i = 0; i < circles.length; i += 3) {
      const x = circles[i], y = circles[i + 1]
      const cx = Math.floor(((k === 0 ? x : k === 1 ? -y : k === 2 ? -x : y) + dx - f.box.x0) / f.step), cy = Math.floor(((k === 0 ? y : k === 1 ? x : k === 2 ? -y : -x) + dy - f.box.y0) / f.step)
      if (cx < 0 || cy < 0 || cx >= f.nx || cy >= f.ny || f.free[cy * f.nx + cx] < circles[i + 2]) return false
    }
    return true
  }
  if (last && works(last.k, last.dx, last.dy)) return last
  let x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity
  for (let i = 0; i < circles.length; i += 3) { x0 = Math.min(x0, circles[i]); x1 = Math.max(x1, circles[i]); y0 = Math.min(y0, circles[i + 1]); y1 = Math.max(y1, circles[i + 1]) }
  for (let k = 0; k < 4; k++) {
    const [bx0, bx1, by0, by1] = k === 0 ? [x0, x1, y0, y1] : k === 1 ? [-y1, -y0, x0, x1] : k === 2 ? [-x1, -x0, -y1, -y0] : [y0, y1, -x1, -x0]
    const rx = (f.box.x1 - f.box.x0 - (bx1 - bx0)) / 2, ry = (f.box.y1 - f.box.y0 - (by1 - by0)) / 2
    if (rx < 0 || ry < 0) continue
    const mx = (f.box.x0 + f.box.x1 - bx0 - bx1) / 2, my = (f.box.y0 + f.box.y1 - by0 - by1) / 2
    for (const o of AROUND) { const dx = mx + (o.x / TRIES) * rx, dy = my + (o.y / TRIES) * ry; if (works(k, dx, dy)) return { k, dx, dy } }
  }
  return null
}

// ---- Editing -------------------------------------------------------------

export function nearestOn(e: { a: Pt; b: Pt }, p: Pt): Pt {
  const dx = e.b.x - e.a.x, dy = e.b.y - e.a.y, l = dx * dx + dy * dy
  const t = l ? Math.min(1, Math.max(0, ((p.x - e.a.x) * dx + (p.y - e.a.y) * dy) / l)) : 0
  return { x: e.a.x + dx * t, y: e.a.y + dy * t }
}
const with_ = (walls: Wall[], w: number, wall: Wall | null) => walls.flatMap((x, k) => (k === w ? (wall ? [wall] : []) : [x]))
const at = (w: Wall, i: number) => w.points[((i % w.points.length) + w.points.length) % w.points.length]
export const setPoint = (walls: Wall[], w: number, i: number, p: Pt) => with_(walls, w, { ...walls[w], points: walls[w].points.map((q, k) => (k === i ? p : q)) })
export const insertPoint = (walls: Wall[], w: number, edge: number, p: Pt) => with_(walls, w, { ...walls[w], points: [...walls[w].points.slice(0, edge + 1), p, ...walls[w].points.slice(edge + 1)] })
export function removePoint(walls: Wall[], w: number, i: number): Wall[] {
  const points = walls[w].points.filter((_, k) => k !== i)
  return with_(walls, w, points.length < 2 ? null : { points, closed: walls[w].closed && points.length > 2 })
}
/** Take one wall out: a closed line opens there, an open one falls apart. */
export function removeEdge(walls: Wall[], w: number, i: number): Wall[] {
  const { points, closed } = walls[w]
  const parts = closed ? [[...points.slice(i + 1), ...points.slice(0, i + 1)]] : [points.slice(0, i + 1), points.slice(i + 1)]
  return walls.flatMap((x, k) => (k === w ? parts.filter(p => p.length > 1).map(p => ({ points: p, closed: false })) : [x]))
}

/** Where the line through `p` along `d` meets the one through `q` along `e`; null when nearly parallel. */
function meet(p: Pt, d: Pt, q: Pt, e: Pt): Pt | null {
  const den = d.x * e.y - d.y * e.x
  if (Math.abs(den) < 0.02 * Math.hypot(d.x, d.y) * Math.hypot(e.x, e.y)) return null
  const t = ((q.x - p.x) * e.y - (q.y - p.y) * e.x) / den
  return { x: p.x + d.x * t, y: p.y + d.y * t }
}
const minus = (a: Pt, b: Pt): Pt => ({ x: a.x - b.x, y: a.y - b.y })
/** Unit vector across an edge. */
export const across = (a: Pt, b: Pt): Pt => { const l = dist(a, b) || 1; return { x: -(b.y - a.y) / l, y: (b.x - a.x) / l } }

/** Shift a wall sideways by `d`. The walls next to it grow or shrink, so every angle stays. */
export function moveEdge(walls: Wall[], w: number, i: number, d: number): Wall[] {
  const wall = walls[w], n = wall.points.length, j = (i + 1) % n, a = at(wall, i), b = at(wall, j), m = across(a, b), dir = minus(b, a)
  const to = (p: Pt) => ({ x: p.x + m.x * d, y: p.y + m.y * d })
  const before = wall.closed || i > 0 ? at(wall, i - 1) : null, after = wall.closed || i + 2 < n ? at(wall, i + 2) : null
  const A = (before && meet(to(a), dir, a, minus(a, before))) ?? to(a), B = (after && meet(to(a), dir, b, minus(after, b))) ?? to(b)
  return with_(walls, w, { ...wall, points: wall.points.map((p, k) => (k === i ? A : k === j ? B : p)) })
}
/** Give a wall an exact length. In a closed room the next wall moves along, so that angles stay. */
export function setLength(walls: Wall[], w: number, i: number, length: number): Wall[] {
  const wall = walls[w], n = wall.points.length, j = (i + 1) % n, a = at(wall, i), b = at(wall, j), l = dist(a, b)
  if (l < 1e-9 || length <= 0) return walls
  const end = { x: a.x + ((b.x - a.x) * length) / l, y: a.y + ((b.y - a.y) * length) / l }, by = minus(end, b)
  if (!wall.closed) return with_(walls, w, { ...wall, points: wall.points.map((p, k) => (k > i ? { x: p.x + by.x, y: p.y + by.y } : p)) })
  const m = across(b, at(wall, j + 1)), next = moveEdge(walls, w, j, by.x * m.x + by.y * m.y)
  return Math.abs(dist(next[w].points[i], next[w].points[j]) - length) < 0.01 ? next : setPoint(walls, w, j, end)
}
/** Turn a wall about its first end. An open line turns with everything after it. */
export function setAngle(walls: Wall[], w: number, i: number, angle: number): Wall[] {
  const wall = walls[w], n = wall.points.length, j = (i + 1) % n, a = at(wall, i), b = at(wall, j)
  if (wall.closed) return setPoint(walls, w, j, polar(a, dist(a, b), angle))
  const turn = angle - angleOf(a, b)
  return with_(walls, w, { ...wall, points: wall.points.map((p, k) => (k > i ? polar(a, dist(a, p), angleOf(a, p) + turn) : p)) })
}
export const moveWall = (walls: Wall[], w: number, d: Pt) => with_(walls, w, { ...walls[w], points: walls[w].points.map(p => ({ x: p.x + d.x, y: p.y + d.y })) })

/** Open lines whose ends meet become one, and close when they come full circle. */
export function joinWalls(walls: Wall[], reach = 0.05): Wall[] {
  const list = walls.map(w => ({ ...w, points: w.points.filter((p, i) => !i || dist(p, w.points[i - 1]) > 1e-6) })).filter(w => w.points.length > 1)
  for (let again = true; again;) {
    again = false
    for (let i = 0; i < list.length && !again; i++) {
      const a = list[i]
      if (a.closed) continue
      if (a.points.length > 3 && dist(a.points[0], a.points.at(-1)!) <= reach) { list[i] = { points: a.points.slice(0, -1), closed: true }; again = true; break }
      for (let j = i + 1; j < list.length && !again; j++) {
        const b = list[j]
        if (b.closed) continue
        const r = (p: Pt[]) => [...p].reverse(), ways = [[a.points, b.points], [a.points, r(b.points)], [r(a.points), b.points], [r(a.points), r(b.points)]]
        const fit = ways.find(([p, q]) => dist(p.at(-1)!, q[0]) <= reach)
        if (fit) { list[i] = { points: [...fit[0], ...fit[1].slice(1)], closed: false }; list.splice(j, 1); again = true }
      }
    }
  }
  return list
}
export const rectangle = (a: Pt, b: Pt): Wall => ({ points: [a, { x: b.x, y: a.y }, b, { x: a.x, y: b.y }], closed: true })

/** Middle of the measure beside each wall, for text of the given height: on the side away from the floor. */
export function measureSpots(walls: Wall[], size: number): (Pt & { side: number; edge: Edge })[] {
  const outline = outlineOf(walls)
  return edgesOf(walls).filter(e => !walls[e.w].thing).map(edge => {
    const { a, b, w } = edge, m = across(a, b), x = (a.x + b.x) / 2, y = (a.y + b.y) / 2
    const side = (onFloor({ x: x + m.x, y: y + m.y }, walls) ? -1 : 1) * ((walls[w] === outline ? 8 : 2) + size)
    return { x: x + m.x * side, y: y + m.y * side, side, edge }
  })
}

// ---- Things on the floor -------------------------------------------------

/** Corners of each form; a round one is close enough to a circle with 24. */
export const THING_POINTS = { box: 4, round: 24 } as const
export interface Thing { kind: 'box' | 'round'; /** Middle. */ at: Pt; /** Studs. */ w: number; h: number; /** Degrees, anticlockwise. */ angle: number; name?: string }
export function makeThing({ kind, at, w, h, angle, name }: Thing): Wall {
  const c = Math.cos(angle * RAD), s = Math.sin(angle * RAD), n = THING_POINTS.round
  const local = kind === 'box' ? [[-w, -h], [w, -h], [w, h], [-w, h]] : Array.from({ length: n }, (_, i) => [w * Math.cos((2 * Math.PI * i) / n), h * Math.sin((2 * Math.PI * i) / n)])
  return { points: local.map(([x, y]) => ({ x: at.x + (x * c + y * s) / 2, y: at.y + (y * c - x * s) / 2 })), closed: true, thing: kind, ...(name ? { name } : {}) }
}
export function readThing({ points: p, thing, name }: Wall): Thing {
  const kind = thing ?? 'box', n = p.length, at = { x: p.reduce((s, q) => s + q.x, 0) / n, y: p.reduce((s, q) => s + q.y, 0) / n }
  return kind === 'box' ? { kind, at, w: dist(p[0], p[1]), h: dist(p[1], p[2]), angle: angleOf(p[0], p[1]), name } : { kind, at, w: dist(p[12], p[0]), h: dist(p[18], p[6]), angle: angleOf(p[12], p[0]), name }
}
/** A free place for a new thing, as central as possible; else the middle of the room. */
export function placeForThing(walls: Wall[], w: number, h: number): Pt {
  const f = fieldOf(walls), spot = f && findSpot([0, 0, Math.hypot(w, h) / 2], f, null)
  if (spot) return { x: spot.dx, y: spot.dy }
  const b = f?.box
  return b ? { x: (b.x0 + b.x1) / 2, y: (b.y0 + b.y1) / 2 } : { x: 0, y: 0 }
}
/** Dragging a thing: put its sides against walls and in line with other corners, else move in neat steps. */
export function snapThing(walls: Wall[], w: number, by: Pt, o: Pick<SnapOptions, 'grid' | 'objects' | 'reach'>): Pt {
  const b = boundsOf(walls[w].points)!, others = walls.filter((_, k) => k !== w).flatMap(x => x.points)
  const axis = (sides: number[], to: number[], d: number) => {
    const near = o.objects ? to.flatMap(v => sides.map(s => v - s)).reduce<number | null>((m, v) => (Math.abs(v - d) <= o.reach && (m === null || Math.abs(v - d) < Math.abs(m - d)) ? v : m), null) : null
    return near ?? roundTo(d, o.grid)
  }
  return { x: axis([b.x0, b.x1], others.map(p => p.x), by.x), y: axis([b.y0, b.y1], others.map(p => p.y), by.y) }
}

// ---- Typed measures ------------------------------------------------------

/** "350" length · "<45" angle · "350<45" both · "400x300" (or "400,300") across and up. Centimetres; "3.5m" works too. */
export interface Typed { length?: number; angle?: number; pair?: Pt }
export function parseTyped(text: string): Typed | null {
  const s = text.replace(/\s+/g, '').toLowerCase(), num = String.raw`(-?\d+(?:\.\d+)?|-?\.\d+)(cm|m)?`
  const size = (v: string, unit?: string) => studs(Number(v) * (unit === 'm' ? 100 : 1))
  let m = s.match(new RegExp(`^${num}[x,;]${num}$`))
  if (m) return { pair: { x: size(m[1], m[2]), y: size(m[3], m[4]) } }
  m = s.match(new RegExp(`^(?:${num})?(?:<(-?\\d+(?:\\.\\d+)?)°?)?$`))
  if (!m || (m[1] === undefined && m[3] === undefined)) return null
  const out: Typed = {}
  if (m[1] !== undefined) out.length = size(m[1], m[2])
  if (m[3] !== undefined) out.angle = Number(m[3])
  return out.length !== undefined && out.length <= 0 ? null : out
}

// ---- Snapping ------------------------------------------------------------

export type SnapKind = 'end' | 'close' | 'mid' | 'cross' | 'on' | 'align' | 'angle' | 'grid' | 'free'
export interface Snap { p: Pt; kind: SnapKind; /** Helper lines to show. */ guides: [Pt, Pt][] }
export interface SnapOptions {
  walls: Wall[]
  /** Last point drawn, and the one before it. */
  from?: Pt; before?: Pt
  /** First point of the line being drawn, once it can be closed. */
  first?: Pt
  /** More points to line up with. */
  extra?: Pt[]
  /** Angle step in degrees and length step in studs; 0 is free. */
  angle: number; grid: number; objects: boolean
  /** Reach of the magnets in studs. */
  reach: number
  typed?: Typed | null
}

const roundTo = (v: number, step: number) => (step > 0 ? Math.round(v / step) * step : v)
/** Nearest allowed heading: multiples of `step`, counted from the screen or from the previous wall. */
function headingNear(angle: number, step: number, base: number | null): number {
  const near = (from: number) => from + roundTo(angle - from, step), a = near(0)
  if (base === null) return a
  const b = near(base)
  return Math.abs(b - angle) < Math.abs(a - angle) - 1e-6 ? b : a
}

export function snapPoint(raw: Pt, o: SnapOptions): Snap {
  const edges = edgesOf(o.walls), corners = [...o.walls.flatMap(w => w.points), ...(o.extra ?? [])], { from, typed } = o
  if (typed?.pair && from) return { p: { x: from.x + typed.pair.x, y: from.y - typed.pair.y }, kind: 'free', guides: [] }
  const locked = typed && (typed.length !== undefined || typed.angle !== undefined)
  if (o.objects && !locked) {
    const nearest = (list: Pt[]) => list.reduce<Pt | null>((b, p) => (dist(p, raw) <= o.reach && (!b || dist(p, raw) < dist(b, raw)) ? p : b), null)
    if (o.first && dist(o.first, raw) <= o.reach) return { p: o.first, kind: 'close', guides: [] }
    const end = nearest(corners.filter(p => !from || dist(p, from) > 1e-6))
    if (end) return { p: end, kind: 'end', guides: [] }
    const close = edges.filter(e => dist(nearestOn(e, raw), raw) <= 2 * o.reach)
    const x = nearest(close.flatMap((e, i) => close.slice(i + 1).flatMap(f => { const m = meet(e.a, minus(e.b, e.a), f.a, minus(f.b, f.a)); return m && dist(nearestOn(e, m), m) < 0.01 && dist(nearestOn(f, m), m) < 0.01 ? [m] : [] })))
    if (x) return { p: x, kind: 'cross', guides: [] }
    const mid = nearest(edges.map(e => ({ x: (e.a.x + e.b.x) / 2, y: (e.a.y + e.b.y) / 2 })))
    if (mid) return { p: mid, kind: 'mid', guides: [] }
  }
  if (from) {
    const free = angleOf(from, raw), base = o.before ? angleOf(o.before, from) : null
    const heading = typed?.angle ?? (o.angle > 0 ? headingNear(free, o.angle, base) : free)
    if (typed?.length !== undefined) return { p: polar(from, typed.length, heading), kind: 'angle', guides: [] }
    const u = minus(polar(from, 1, heading), from), along = (raw.x - from.x) * u.x + (raw.y - from.y) * u.y
    let best: { t: number; kind: SnapKind; guides: [Pt, Pt][] } | null = null
    const take = (t: number, kind: SnapKind, guides: [Pt, Pt][] = []) => { if (t > 1e-6 && Math.abs(t - along) <= o.reach && (!best || Math.abs(t - along) < Math.abs(best.t - along))) best = { t, kind, guides } }
    const point = (t: number) => ({ x: from.x + u.x * t, y: from.y + u.y * t })
    if (o.objects) {
      for (const e of edges) { const m = meet(from, u, e.a, minus(e.b, e.a)); if (m && dist(nearestOn(e, m), m) < 0.01) take((m.x - from.x) * u.x + (m.y - from.y) * u.y, 'on') }
      for (const v of corners) {
        if (Math.abs(u.x) > 0.02) { const t = (v.x - from.x) / u.x; take(t, 'align', [[v, point(t)]]) }
        if (Math.abs(u.y) > 0.02) { const t = (v.y - from.y) / u.y; take(t, 'align', [[v, point(t)]]) }
      }
    }
    const b = best as { t: number; kind: SnapKind; guides: [Pt, Pt][] } | null
    if (b) return { p: point(b.t), kind: b.kind, guides: b.guides }
    const t = Math.max(0, roundTo(along, o.grid))
    return { p: point(t), kind: o.angle > 0 || typed?.angle !== undefined ? 'angle' : o.grid > 0 ? 'grid' : 'free', guides: [] }
  }
  if (o.objects) {
    const on = edges.map(e => nearestOn(e, raw)).filter(p => dist(p, raw) <= o.reach).sort((a, b) => dist(a, raw) - dist(b, raw))[0]
    if (on) return { p: on, kind: 'on', guides: [] }
    const v = nearestBy(corners, c => Math.abs(c.x - raw.x), o.reach), h = nearestBy(corners, c => Math.abs(c.y - raw.y), o.reach)
    if (v || h) { const p = { x: v ? v.x : roundTo(raw.x, o.grid), y: h ? h.y : roundTo(raw.y, o.grid) }; return { p, kind: 'align', guides: [v, h].flatMap(c => (c ? [[c, p] as [Pt, Pt]] : [])) } }
  }
  return { p: { x: roundTo(raw.x, o.grid), y: roundTo(raw.y, o.grid) }, kind: o.grid > 0 ? 'grid' : 'free', guides: [] }
}
const nearestBy = (list: Pt[], d: (p: Pt) => number, reach: number) => list.reduce<Pt | null>((b, p) => (d(p) <= reach && (!b || d(p) < d(b)) ? p : b), null)

/** Dragging a corner: magnets of the other walls, then neat angles to both neighbours, then neat lengths. */
export function snapCorner(raw: Pt, neighbours: { p: Pt; before?: Pt }[], o: SnapOptions): Snap {
  const fixed = snapPoint(raw, { ...o, from: undefined, typed: null })
  if (fixed.kind === 'end' || fixed.kind === 'cross' || fixed.kind === 'mid') return fixed
  if (o.angle > 0) {
    const rays = neighbours.flatMap(n => {
      const a = angleOf(n.p, raw)
      return [...new Set([headingNear(a, o.angle, null), headingNear(a, o.angle, n.before ? angleOf(n.before, n.p) : null)])].map(h => {
        const u = minus(polar(n.p, 1, h), n.p), t = (raw.x - n.p.x) * u.x + (raw.y - n.p.y) * u.y
        return { n: n.p, u, t, off: dist(raw, { x: n.p.x + u.x * t, y: n.p.y + u.y * t }) }
      })
    }).filter(r => r.off <= o.reach).sort((a, b) => a.off - b.off)
    for (const r of rays) for (const q of rays) {
      if (r.n === q.n) continue
      const m = meet(r.n, r.u, q.n, q.u)
      if (m && dist(m, raw) <= 1.5 * o.reach) return { p: m, kind: 'angle', guides: [[r.n, m], [q.n, m]] }
    }
    if (rays[0] && fixed.kind !== 'on') { const { n, u, t } = rays[0], l = roundTo(t, o.grid), p = { x: n.x + u.x * l, y: n.y + u.y * l }; return { p, kind: 'angle', guides: [[n, p]] } }
  }
  return fixed
}
/** Sideways distance for a dragged wall: in line with another corner, or a neat distance. */
export function snapShift(a: Pt, b: Pt, d: number, o: Pick<SnapOptions, 'walls' | 'grid' | 'objects' | 'reach'>): { d: number; guide: [Pt, Pt] | null } {
  const m = across(a, b)
  if (o.objects) {
    const c = nearestBy(o.walls.flatMap(w => w.points).filter(p => p !== a && p !== b), p => Math.abs((p.x - a.x) * m.x + (p.y - a.y) * m.y - d), o.reach)
    if (c) { const v = (c.x - a.x) * m.x + (c.y - a.y) * m.y; if (Math.abs(v) > 1e-6) return { d: v, guide: [c, { x: a.x + m.x * v, y: a.y + m.y * v }] } }
  }
  return { d: roundTo(d, o.grid), guide: null }
}
