import { TOOLS, type PieceType, type Tool, type ToolId } from './catalog'
import {
  attach, centreLines, dist, exitFor, footprint, layoutBounds, localPorts, norm, quadsOverlap, toWorld, transform, worldPorts,
  type Box, type Piece, type Pose, type Pt, type Quad,
} from './geometry'
import { barriers, circlesOf, fieldOf, findSpot, onFloor, roomBox, type Wall } from './room'

export interface PortRef { id: string; port: number }
export interface Joint { a: PortRef; b: PortRef; gap: number; angle: number; at: Pt }
export interface OpenPort extends PortRef { pose: Pose }
export interface Connections {
  joints: Joint[]
  open: OpenPort[]
  /** Neighbour of each connected port, keyed by portKey(). */
  mate: Map<string, PortRef>
}
export interface Edit { pieces: Piece[]; active: PortRef | null }
/** The place for the track. With `room`, its walls set the limits instead of `w` and `h` (centimetres). */
export interface Table { enabled: boolean; w: number; h: number; room?: Wall[] }

export const portKey = (r: PortRef) => `${r.id}:${r.port}`
export const samePort = (a: PortRef | null, b: PortRef | null) => !!a && !!b && a.id === b.id && a.port === b.port
export const newId = () => crypto.randomUUID().slice(0, 8)

/** Largest heading error accepted at a joint. */
const ANGLE_TOLERANCE = 4

/** Connections are never stored: they follow from which ports meet within `tolerance` studs. */
export function connect(pieces: Piece[], tolerance: number): Connections {
  const ports: OpenPort[] = pieces.flatMap(p => worldPorts(p).map((pose, port) => ({ id: p.id, port, pose })))
  const candidates: Joint[] = []
  const reach = Math.max(tolerance, 0.01)
  const sorted = [...ports].sort((a, b) => a.pose.x - b.pose.x)
  for (let i = 0; i < sorted.length; i++) {
    const a = sorted[i]
    for (let j = i + 1; j < sorted.length && sorted[j].pose.x - a.pose.x <= reach; j++) {
      const b = sorted[j]
      if (a.id === b.id) continue
      const gap = dist(a.pose, b.pose)
      const angle = Math.abs(norm(a.pose.h - b.pose.h + 180))
      if (gap <= reach && angle <= ANGLE_TOLERANCE)
        candidates.push({ a, b, gap, angle, at: { x: (a.pose.x + b.pose.x) / 2, y: (a.pose.y + b.pose.y) / 2 } })
    }
  }
  candidates.sort((p, q) => p.gap - q.gap)
  const mate = new Map<string, PortRef>()
  const joints = candidates.filter(({ a, b }) => {
    if (mate.has(portKey(a)) || mate.has(portKey(b))) return false
    mate.set(portKey(a), { id: b.id, port: b.port })
    mate.set(portKey(b), { id: a.id, port: a.port })
    return true
  })
  return { joints, mate, open: ports.filter(p => !mate.has(portKey(p))) }
}

/** Ids reachable from `start` without passing through `blocked`. */
export function connectedIds(pieces: Piece[], conn: Connections, start: string, blocked?: string): Set<string> {
  const byId = new Map(pieces.map(p => [p.id, p]))
  const seen = new Set([start]), queue = [start]
  while (queue.length) {
    const p = byId.get(queue.pop()!)!
    localPorts(p).forEach((_, port) => {
      const m = conn.mate.get(portKey({ id: p.id, port }))
      if (m && m.id !== blocked && !seen.has(m.id)) { seen.add(m.id); queue.push(m.id) }
    })
  }
  return seen
}

/** Keep the active end if it is still open, otherwise fall back to the most recent open end. */
export function validActive(active: PortRef | null, conn: Connections): PortRef | null {
  if (active && conn.open.some(o => samePort(o, active))) return { id: active.id, port: active.port }
  const last = conn.open.at(-1)
  return last ? { id: last.id, port: last.port } : null
}

export function toolById(id: ToolId): Tool { return TOOLS.find(t => t.id === id)! }

/** Add a piece at the active end (or at `start` on an empty table). Null when nothing is open. */
export function place(edit: Edit, tool: Tool, tolerance: number, start: Pt): (Edit & { closedGap: number | null }) | null {
  const conn = connect(edit.pieces, tolerance)
  const active = validActive(edit.active, conn)
  if (!active && edit.pieces.length) return null
  const from = active && edit.pieces.find(p => p.id === active.id)!
  let piece: Piece = { id: newId(), type: tool.type, x: start.x, y: start.y, a: 0 }
  // Consecutive flex segments keep bending the same way.
  if (tool.type === 'flex') piece.bend = from?.type === 'flex' ? (active!.port === 1 ? 1 : -1) * (from.bend ?? 0) : 0
  const target: Pose = from ? worldPorts(from)[active!.port] : { ...start, h: 0 }
  piece = attach(piece, tool.entry, target)
  const pieces = [...edit.pieces, piece]
  const after = connect(pieces, tolerance)
  const exit = tool.exit === null ? null : { id: piece.id, port: tool.exit }
  const closing = exit && after.joints.find(j => samePort(j.a, exit) || samePort(j.b, exit))
  return { pieces, active: validActive(exit, after), closedGap: closing ? closing.gap : null }
}

export function remove(edit: Edit, ids: string[], tolerance: number): Edit {
  const gone = new Set(ids)
  const before = connect(edit.pieces, tolerance)
  // Step back to the end that the removed piece was attached to.
  let back: PortRef | null = edit.active && !gone.has(edit.active.id) ? edit.active : null
  if (!back) {
    // In a closed loop there are two neighbours: go back to the one placed just before.
    const order = new Map(edit.pieces.map((p, i) => [p.id, i]))
    const last = Math.max(...ids.map(id => order.get(id) ?? -1))
    const rank = (r: PortRef) => { const i = order.get(r.id)!; return i < last ? i : -1 }
    for (const id of gone) for (let port = 0; port < 4; port++) {
      const m = before.mate.get(portKey({ id, port }))
      if (m && !gone.has(m.id) && (!back || rank(m) > rank(back))) back = m
    }
  }
  const pieces = edit.pieces.filter(p => !gone.has(p.id))
  return { pieces, active: validActive(back, connect(pieces, tolerance)) }
}

/** Turn a lone piece by 22.5°, or re-attach an end piece by its next port. Null if held at both ends. */
export function flip(edit: Edit, id: string, tolerance: number): Edit | null {
  const piece = edit.pieces.find(p => p.id === id)
  if (!piece) return null
  const conn = connect(edit.pieces, tolerance)
  const count = localPorts(piece).length
  const joined = Array.from({ length: count }, (_, port) => port).filter(port => conn.mate.has(portKey({ id, port })))
  if (joined.length > 1) return null
  let next: Piece, exit: PortRef
  if (!joined.length) {
    next = { ...piece, a: norm(piece.a + 22.5) }
    exit = edit.active ?? { id, port: 0 }
  } else {
    const m = conn.mate.get(portKey({ id, port: joined[0] }))!
    const entry = (joined[0] + 1) % count
    next = attach(piece, entry, worldPorts(edit.pieces.find(p => p.id === m.id)!)[m.port])
    exit = { id, port: exitFor(piece.type, entry) }
  }
  const pieces = edit.pieces.map(p => (p.id === id ? next : p))
  return { pieces, active: validActive(exit, connect(pieces, tolerance)) }
}

/** Bend a flex segment, carrying along whatever hangs from its far end. */
export function setBend(edit: Edit, id: string, bend: number, limit: number, tolerance: number): Edit {
  const piece = edit.pieces.find(p => p.id === id)
  if (piece?.type !== 'flex') return edit
  const conn = connect(edit.pieces, tolerance)
  const near = conn.mate.get(portKey({ id, port: 0 })), far = conn.mate.get(portKey({ id, port: 1 }))
  const bent: Piece = { ...piece, bend: Math.max(-limit, Math.min(limit, bend)) }
  const old = worldPorts(piece)[1], now = worldPorts(bent)[1]
  let moved: Piece[] = []
  let next = bent
  if (far && !near) next = attach(bent, 1, { ...old, h: old.h + 180 })
  else if (far && near) {
    const ids = connectedIds(edit.pieces, conn, far.id, id)
    if (!ids.has(near.id)) moved = transform(edit.pieces.filter(p => ids.has(p.id)), old, now, norm(now.h - old.h))
  }
  const byId = new Map(moved.map(p => [p.id, p]))
  const pieces = edit.pieces.map(p => (p.id === id ? next : byId.get(p.id) ?? p))
  return { pieces, active: validActive(edit.active, connect(pieces, tolerance)) }
}

/** Magnet: pull `moving` onto the nearest open end of `fixed` within `radius` studs. */
export function snap(moving: Piece[], fixed: Piece[], tolerance: number, radius: number): { pieces: Piece[]; at: Pt | null } {
  const mine = connect(moving, tolerance).open, theirs = connect(fixed, tolerance).open
  const maxTurn = moving.length > 1 ? 45 : 180
  let best: { d: number; from: Pose; to: Pose; da: number } | null = null
  for (const m of mine) for (const t of theirs) {
    const d = dist(m.pose, t.pose), da = norm(t.pose.h + 180 - m.pose.h)
    if (d <= radius && Math.abs(da) <= maxTurn && (!best || d < best.d)) best = { d, from: m.pose, to: t.pose, da }
  }
  return best ? { pieces: transform(moving, best.from, best.to, best.da), at: best.to } : { pieces: moving, at: null }
}

export interface Shape { quads: Quad[]; x0: number; x1: number; y0: number; y1: number }
/** Inset footprints in local coordinates; every piece of a type has the same one. */
const localShapes = new Map<PieceType, Quad[]>()

/** A slightly inset footprint with its bounding box, for overlap tests. */
export function shapeOf(p: Piece): Shape {
  let local = p.type === 'flex' ? undefined : localShapes.get(p.type)
  if (!local) {
    local = footprint({ ...p, x: 0, y: 0, a: 0 }, 0.3)
    if (p.type !== 'flex') localShapes.set(p.type, local)
  }
  const c = Math.cos((p.a * Math.PI) / 180), s = Math.sin((p.a * Math.PI) / 180)
  let x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity
  const quads = local.map(q => q.map(v => {
    const x = p.x + v.x * c - v.y * s, y = p.y + v.x * s + v.y * c
    if (x < x0) x0 = x
    if (x > x1) x1 = x
    if (y < y0) y0 = y
    if (y > y1) y1 = y
    return { x, y }
  }))
  return { quads, x0, x1, y0, y1 }
}
/** Whether two pieces share a joint: ends at the same place that also face each other. */
export const portsMeet = (a: Pose[], b: Pose[]) =>
  a.some(u => b.some(v => Math.abs(u.x - v.x) < 0.25 && Math.abs(u.y - v.y) < 0.25 && Math.abs(norm(u.h - v.h + 180)) <= ANGLE_TOLERANCE))
export const shapesHit = (a: Shape, b: Shape) =>
  a.x1 > b.x0 && b.x1 > a.x0 && a.y1 > b.y0 && b.y1 > a.y0 && a.quads.some(p => b.quads.some(q => quadsOverlap(p, q)))

export function findOverlaps(pieces: Piece[], conn: Connections): Set<string> {
  const shapes = pieces.map(shapeOf)
  const joined = new Set(conn.joints.flatMap(j => [`${j.a.id}|${j.b.id}`, `${j.b.id}|${j.a.id}`]))
  const bad = new Set<string>()
  for (let i = 0; i < shapes.length; i++) for (let j = i + 1; j < shapes.length; j++) {
    const p = pieces[i].id, q = pieces[j].id
    if (shapesHit(shapes[i], shapes[j]) && !joined.has(`${p}|${q}`)) { bad.add(p); bad.add(q) }
  }
  return bad
}

/** Flex that is bent further than the real track allows. */
export const findTooBent = (pieces: Piece[], limit: number) => pieces.filter(p => p.type === 'flex' && Math.abs(p.bend ?? 0) > limit + 0.05).map(p => p.id)

export const tableStuds = (t: Table) => ({ w: t.w / 0.8, h: t.h / 0.8 })

/** Extent of the table or room in studs; null when there is no limit. */
export function placeBox(t: Table): Box | null {
  if (t.room) return roomBox(t.room)
  const { w, h } = tableStuds(t)
  return t.enabled ? { x0: 0, y0: 0, x1: w, y1: h } : null
}

export function findOutside(pieces: Piece[], table: Table): Set<string> {
  if (!placeBox(table)) return new Set()
  const { room } = table
  if (room) {
    const walls = barriers(room)
    return new Set(pieces.filter(p => {
      const line = centreLines(p)[0]
      // Slightly smaller, so that track right against a wall is fine.
      const quads = footprint(p).map(q => { const x = (q[0].x + q[2].x) / 2, y = (q[0].y + q[2].y) / 2; return q.map(v => ({ x: x + (v.x - x) * 0.99, y: y + (v.y - y) * 0.99 })) })
      return !onFloor(toWorld(p, line[line.length >> 1]), room) || quads.some(q => walls.some(w => quadsOverlap(q, w)))
    }).map(p => p.id))
  }
  const { w, h } = tableStuds(table)
  const out = (p: Pt) => p.x < -0.01 || p.y < -0.01 || p.x > w + 0.01 || p.y > h + 0.01
  return new Set(pieces.filter(p => footprint(p).flat().some(out)).map(p => p.id))
}

export function centreOn(pieces: Piece[], table: Table): Piece[] {
  const b = layoutBounds(pieces)
  if (!b) return pieces
  const field = table.room && fieldOf(table.room), spot = field ? findSpot(pieces.flatMap(circlesOf), field, null) : null
  if (spot) return transform(pieces, { x: 0, y: 0 }, { x: spot.dx, y: spot.dy }, 90 * spot.k)
  const box = placeBox(table), size = tableStuds(table), w = box ? box.x0 + box.x1 : size.w, h = box ? box.y0 + box.y1 : size.h
  return transform(pieces, { x: (b.x0 + b.x1) / 2, y: (b.y0 + b.y1) / 2 }, { x: w / 2, y: h / 2 }, 0)
}

// ---- Templates -----------------------------------------------------------

export type TemplateId = 'circle' | 'oval' | 'siding' | 'lshape' | 'eight'
export const TEMPLATES: TemplateId[] = ['circle', 'oval', 'siding', 'lshape', 'eight']

export function template(id: TemplateId, table: Table): Edit {
  const run = (edit: Edit, steps: string) => {
    for (const [, key, n] of steps.matchAll(/([a-z])(\d*)/g))
      for (let i = 0; i < Number(n || 1); i++) edit = place(edit, TOOLS.find(t => t.key === key)!, 0.1, { x: 0, y: 0 }) ?? edit
    return edit
  }
  let edit: Edit = { pieces: [], active: null }
  if (id === 'circle') edit = run(edit, 'a16')
  if (id === 'oval') edit = run(edit, 'w4a8w4a8')
  if (id === 'lshape') edit = run(edit, 'w5a8d4a8w5a4')
  if (id === 'eight') {
    edit = run(edit, 'tw2a12w2')
    edit = run({ ...edit, active: { id: edit.pieces[0].id, port: 3 } }, 'w2d12w2')
  }
  if (id === 'siding') {
    edit = run(edit, 'qw4')
    // The far switch is entered through its straight-through end, so it faces back.
    const far = attach({ id: newId(), type: 'switchR', x: 0, y: 0, a: 0 }, 1, endOf(edit))
    edit = run({ pieces: [...edit.pieces, far], active: { id: far.id, port: 0 } }, 'a8w8a8')
    edit = run({ ...edit, active: { id: edit.pieces[0].id, port: 2 } }, 'dw2d')
  }
  return { ...edit, pieces: centreOn(edit.pieces, table) }
}
function endOf(edit: Edit): Pose {
  const p = edit.pieces.find(q => q.id === edit.active!.id)!
  return toWorld(p, localPorts(p)[edit.active!.port])
}
