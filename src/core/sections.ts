// Sections: runs of equal pieces along the track, so that a layout can be read as
// "4 straights, 8 curves to the left, ..." when building it.
import { centreLines, exitFor, toWorld, worldPorts, type Piece, type Pose } from './geometry'
import { portKey, type Connections } from './layout'

export type SectionKind = 'straight' | 'curveL' | 'curveR' | 'flex'
export interface Section { kind: SectionKind; pieces: Piece[]; /** Middle of the run, for its label. */ at: Pose; /** Both ends of the run. */ ends: Pose[] }
/** A piece as it is travelled through. */
interface Leg { piece: Piece; entry: number; exit: number }

const kindOf = (l: Leg): SectionKind | null => {
  const { type } = l.piece
  // A curve is the same part either way: the side depends on the end it is entered by.
  return type === 'curve' ? (l.entry === 1 ? 'curveL' : 'curveR') : type === 'straight' || type === 'flex' ? type : null
}

/** Left and right follow the direction in which the track was laid. */
export function findSections(pieces: Piece[], conn: Connections): Section[] {
  const byId = new Map(pieces.map(p => [p.id, p])), order = new Map(pieces.map((p, i) => [p.id, i]))
  const seen = new Set<string>(), out: Section[] = []
  const mate = (id: string, port: number) => conn.mate.get(portKey({ id, port }))

  const split = (legs: Leg[]) => {
    const groups: Leg[][] = []
    for (const l of legs) {
      const last = groups.at(-1)
      if (last && kindOf(last[0]) === kindOf(l)) last.push(l); else groups.push([l])
    }
    // On a loop the first and last run may be one.
    const a = legs[0], z = legs.at(-1)!, back = mate(z.piece.id, z.exit)
    if (groups.length > 1 && back?.id === a.piece.id && back.port === a.entry && kindOf(a) === kindOf(z)) groups[0].unshift(...groups.pop()!)
    for (const g of groups) {
      const kind = kindOf(g[0])
      if (!kind) continue
      const mid = g[g.length >> 1], line = centreLines(mid.piece)[0], half = (line.length - 1) / 2
      const [p, q] = [line[Math.floor(half)], line[Math.ceil(half)]]
      const at = g.length % 2 ? toWorld(mid.piece, { x: (p.x + q.x) / 2, y: (p.y + q.y) / 2, h: (p.h + q.h) / 2 }) : worldPorts(mid.piece)[mid.entry]
      out.push({ kind, pieces: g.map(l => l.piece), at, ends: [worldPorts(g[0].piece)[g[0].entry], worldPorts(g.at(-1)!.piece)[g.at(-1)!.exit]] })
    }
  }

  for (const first of pieces) {
    if (seen.has(first.id)) continue
    const branches: { id: string; port: number }[] = []
    const visit = (piece: Piece, entry: number, exit: number): Leg => {
      seen.add(piece.id)
      worldPorts(piece).forEach((_, port) => { if (port !== entry && port !== exit) { const m = mate(piece.id, port); if (m) branches.push(m) } })
      return { piece, entry, exit }
    }
    const forward = (l: Leg): Leg[] => {
      const legs = [l]
      for (let m = mate(l.piece.id, l.exit); m && !seen.has(m.id); m = mate(m.id, legs.at(-1)!.exit)) legs.push(visit(byId.get(m.id)!, m.port, exitFor(byId.get(m.id)!.type, m.port)))
      return legs
    }
    // Travel towards the neighbour that was laid first.
    const rank = (port: number) => { const m = mate(first.id, port); return m ? order.get(m.id)! : Infinity }
    const exit = rank(0) < rank(1) ? 0 : 1
    const legs = forward(visit(first, 1 - exit, exit))
    for (let m = mate(first.id, 1 - exit); m && !seen.has(m.id); m = mate(m.id, legs[0].entry)) legs.unshift(visit(byId.get(m.id)!, exitFor(byId.get(m.id)!.type, m.port), m.port))
    split(legs)
    for (let b; (b = branches.shift());) {
      const p = byId.get(b.id)!
      if (!seen.has(p.id)) split(forward(visit(p, b.port, exitFor(p.type, b.port))))
    }
  }
  return out
}
