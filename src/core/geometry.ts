import { CURVE_ANGLE, CURVE_RADIUS, FLEX_LENGTH, HALF_WIDTH, type PieceType } from './catalog'

export interface Pt { x: number; y: number }
/** A position plus a heading in degrees. For ports, the heading points OUT of the piece. */
export interface Pose extends Pt { h: number }

export interface Piece extends Pt {
  id: string
  type: PieceType
  /** Rotation in degrees. */
  a: number
  /** Flex only: bend in degrees over the 4-stud segment. */
  bend?: number
}

const RAD = Math.PI / 180
export const norm = (a: number) => {
  const n = ((((a + 180) % 360) + 360) % 360) - 180
  return n === -180 ? 180 : n
}
export const dist = (a: Pt, b: Pt) => Math.hypot(a.x - b.x, a.y - b.y)

export function rotate(p: Pt, deg: number): Pt {
  const c = Math.cos(deg * RAD), s = Math.sin(deg * RAD)
  return { x: p.x * c - p.y * s, y: p.x * s + p.y * c }
}

export function toWorld(piece: Piece, p: Pose): Pose {
  const r = rotate(p, piece.a)
  return { x: piece.x + r.x, y: piece.y + r.y, h: norm(piece.a + p.h) }
}

/** Point on an arc that starts at the origin heading +x and has turned `deg`. */
const arc = (radius: number, deg: number): Pose =>
  ({ x: radius * Math.sin(deg * RAD), y: radius * (1 - Math.cos(deg * RAD)), h: deg })

export const flexAt = (bend: number, t: number): Pose =>
  Math.abs(bend) < 1e-6 ? { x: FLEX_LENGTH * t, y: 0, h: 0 } : arc(FLEX_LENGTH / (bend * RAD), bend * t)

// The switch's diverging end sits where one standard curve brings it back parallel at a
// 16-stud pitch and on the 16-stud grid (same numbers as BlueBrick's part 2859/2861).
const curveEnd = arc(CURVE_RADIUS, CURVE_ANGLE)
export const SWITCH_BRANCH: Pose = { x: 48 - curveEnd.x, y: 16 - curveEnd.y, h: CURVE_ANGLE }

const LENGTH: Partial<Record<PieceType, number>> = { straight: 16, crossing: 16, ramp: 12, switchL: 32, switchR: 32 }

export function localPorts(piece: Pick<Piece, 'type' | 'bend'>): Pose[] {
  const start: Pose = { x: 0, y: 0, h: 180 }
  switch (piece.type) {
    case 'straight':
    case 'crossing': return [start, { x: 16, y: 0, h: 0 }]
    case 'ramp': return [start]
    case 'cross': return [start, { x: 16, y: 0, h: 0 }, { x: 8, y: -8, h: -90 }, { x: 8, y: 8, h: 90 }]
    case 'dcross': return [start, { x: 48, y: 0, h: 0 }, { x: 0, y: 16, h: 180 }, { x: 48, y: 16, h: 0 }]
    case 'curve': return [start, curveEnd]
    case 'flex': return [start, flexAt(piece.bend ?? 0, 1)]
    case 'switchR': return [start, { x: 32, y: 0, h: 0 }, SWITCH_BRANCH]
    case 'switchL': return [start, { x: 32, y: 0, h: 0 }, { x: SWITCH_BRANCH.x, y: -SWITCH_BRANCH.y, h: -CURVE_ANGLE }]
  }
}

export const worldPorts = (piece: Piece): Pose[] => localPorts(piece).map(p => toWorld(piece, p))

/** Centre lines in local coordinates, sampled finely enough to draw and to test overlaps. */
export function centreLines(piece: Pick<Piece, 'type' | 'bend'>): Pose[][] {
  const steps = (n: number, f: (t: number) => Pose) => Array.from({ length: n + 1 }, (_, i) => f(i / n))
  if (piece.type === 'curve') return [steps(8, t => arc(CURVE_RADIUS, CURVE_ANGLE * t))]
  if (piece.type === 'flex') return [steps(4, t => flexAt(piece.bend ?? 0, t))]
  if (piece.type === 'cross') return [
    steps(1, t => ({ x: 16 * t, y: 0, h: 0 })), steps(1, t => ({ x: 8, y: -8 + 16 * t, h: 90 }))]
  if (piece.type === 'dcross') return [
    steps(1, t => ({ x: 48 * t, y: 0, h: 0 })), steps(1, t => ({ x: 48 * t, y: 16, h: 0 })),
    steps(16, t => sCurve(t, 0, 16)), steps(16, t => sCurve(t, 16, -16))]
  const main = steps(1, t => ({ x: LENGTH[piece.type]! * t, y: 0, h: 0 }))
  if (piece.type === 'switchL' || piece.type === 'switchR') {
    const sign = piece.type === 'switchL' ? -1 : 1
    return [main, steps(16, t => switchBranchAt(t, sign))]
  }
  return [main]
}

/** Diagonal of the double crossover. Like the switch branch, only its ends are exact. */
const sCurve = (t: number, y0: number, dy: number): Pose =>
  ({ x: 48 * t, y: y0 + dy * t * t * (3 - 2 * t), h: Math.atan2(dy * 6 * t * (1 - t), 48) / RAD })

/** Drawn as a Bézier: only the end ports are dimensionally exact, not the path between them. */
function switchBranchAt(t: number, sign: number): Pose {
  const e = SWITCH_BRANCH, k = 13
  const c = { x: e.x - k * Math.cos(e.h * RAD), y: e.y - k * Math.sin(e.h * RAD) }
  const u = 1 - t
  const x = 3 * u * u * t * k + 3 * u * t * t * c.x + t ** 3 * e.x
  const y = 3 * u * t * t * c.y + t ** 3 * e.y
  const dx = 3 * u * u * k + 6 * u * t * (c.x - k) + 3 * t * t * (e.x - c.x)
  const dy = 6 * u * t * c.y + 3 * t * t * (e.y - c.y)
  return { x, y: y * sign, h: (Math.atan2(dy, dx) / RAD) * sign }
}

export const offset = (p: Pose, d: number): Pt =>
  ({ x: p.x - d * Math.sin(p.h * RAD), y: p.y + d * Math.cos(p.h * RAD) })

/** The port a train leaves by after entering at `port` (the straight-through way for switches). */
export function exitFor(type: PieceType, port: number): number {
  if (type === 'cross' || type === 'dcross') return port ^ 1
  return port === 0 ? 1 : 0
}

/** Position `piece` so that its port `port` meets `target` head-on. */
export function attach(piece: Piece, port: number, target: Pose): Piece {
  const local = localPorts(piece)[port]
  const a = norm(target.h + 180 - local.h)
  const r = rotate(local, a)
  return { ...piece, a, x: target.x - r.x, y: target.y - r.y }
}

/** Rigidly move pieces so that `from` lands on `to`, turning them by `da`. */
export function transform(pieces: Piece[], from: Pt, to: Pt, da: number): Piece[] {
  return pieces.map(p => {
    const r = rotate({ x: p.x - from.x, y: p.y - from.y }, da)
    return { ...p, x: to.x + r.x, y: to.y + r.y, a: norm(p.a + da) }
  })
}

export type Quad = Pt[]
/** Footprint as convex quads, shrunk by `inset` so that touching tracks do not count. */
export function footprint(piece: Piece, inset = 0): Quad[] {
  const w = (piece.type === 'crossing' ? 8 : HALF_WIDTH) - inset
  return centreLines(piece).flatMap(line => {
    const pts = line.map(p => toWorld(piece, p))
    return pts.slice(1).map((b, i) => {
      const a = pts[i]
      return [offset(a, w), offset(b, w), offset(b, -w), offset(a, -w)]
    })
  })
}

/** Separating-axis test. Written without allocations: the circuit generator calls it constantly. */
export function quadsOverlap(p: Quad, q: Quad): boolean {
  for (let side = 0; side < 2; side++) {
    const poly = side ? q : p
    for (let i = 0; i < 4; i++) {
      const a = poly[i], b = poly[(i + 1) % 4], nx = b.y - a.y, ny = a.x - b.x
      let p0 = Infinity, p1 = -Infinity, q0 = Infinity, q1 = -Infinity
      for (let k = 0; k < 4; k++) {
        const u = p[k].x * nx + p[k].y * ny, v = q[k].x * nx + q[k].y * ny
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

export interface Box { x0: number; y0: number; x1: number; y1: number }
export function boundsOf(points: Pt[]): Box | null {
  if (!points.length) return null
  const b = { x0: Infinity, y0: Infinity, x1: -Infinity, y1: -Infinity }
  for (const p of points) {
    b.x0 = Math.min(b.x0, p.x); b.x1 = Math.max(b.x1, p.x)
    b.y0 = Math.min(b.y0, p.y); b.y1 = Math.max(b.y1, p.y)
  }
  return b
}
export const layoutBounds = (pieces: Piece[]) => boundsOf(pieces.flatMap(p => footprint(p).flat()))
