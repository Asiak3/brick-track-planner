// Geometry for the searches, which try many thousands of pieces a second. A piece of one type at
// one heading always looks the same, so its outline and ports are worked out once and then only moved.
import { PIECE_TYPES, type PieceType } from './catalog'
import { attach, worldPorts, type Piece, type Pose, type Quad } from './geometry'
import { shapeOf, type Shape } from './layout'

/** A piece entered at port `entry` at the origin; everything is relative to that point. */
export interface Laid { type: PieceType; a: number; x: number; y: number; bend?: number; ports: Pose[]; shape: Shape }
/** A shape somewhere on the table. */
export interface Body { x: number; y: number; shape: Shape }

const TYPE = Object.fromEntries(PIECE_TYPES.map((t, i) => [t, i])) as Record<PieceType, number>
const cache = new Map<number, Laid>()

/** `h` is the heading of travel into the piece. Headings are told apart to 0.0001°, bends to 0.001°. */
export function laid(type: PieceType, entry: number, h: number, bend?: number): Laid {
  const turn = Math.round((((h % 360) + 360) % 360) * 1e4) % 3600000
  const key = ((TYPE[type] * 4 + entry) * 100000 + (bend === undefined ? 0 : Math.round(bend * 1000) + 50000)) * 3600000 + turn
  let l = cache.get(key)
  if (!l) {
    const p = attach({ id: '', type, x: 0, y: 0, a: 0, ...(bend === undefined ? {} : { bend }) }, entry, { x: 0, y: 0, h: turn / 1e4 })
    l = { type, a: p.a, x: p.x, y: p.y, bend, ports: worldPorts(p), shape: shapeOf(p) }
    if (cache.size > 20000) cache.clear()
    cache.set(key, l)
  }
  return l
}
export const pieceOf = (l: Laid, x: number, y: number, id: string): Piece =>
  ({ id, type: l.type, x: x + l.x, y: y + l.y, a: l.a, ...(l.bend === undefined ? {} : { bend: l.bend }) })
export const bodyOf = (p: Piece): Body => ({ x: 0, y: 0, shape: shapeOf(p) })

/** Separating-axis test with `q` moved by (dx, dy). */
function overlap(p: Quad, q: Quad, dx: number, dy: number): boolean {
  for (let side = 0; side < 2; side++) {
    const poly = side ? q : p
    for (let i = 0; i < 4; i++) {
      const a = poly[i], b = poly[(i + 1) & 3], nx = b.y - a.y, ny = a.x - b.x, d = dx * nx + dy * ny
      let p0 = Infinity, p1 = -Infinity, q0 = Infinity, q1 = -Infinity
      for (let k = 0; k < 4; k++) {
        const u = p[k].x * nx + p[k].y * ny, v = q[k].x * nx + q[k].y * ny + d
        if (u < p0) p0 = u
        if (u > p1) p1 = u
        if (v < q0) q0 = v
        if (v > q1) q1 = v
      }
      if (p1 <= q0 || q1 <= p0) return false
    }
  }
  return true
}

export function hit(a: Shape, ax: number, ay: number, b: Shape, bx: number, by: number): boolean {
  const dx = bx - ax, dy = by - ay
  if (a.x1 <= b.x0 + dx || b.x1 + dx <= a.x0 || a.y1 <= b.y0 + dy || b.y1 + dy <= a.y0) return false
  for (const p of a.quads) for (const q of b.quads) if (overlap(p, q, dx, dy)) return true
  return false
}
