import { bodyOf, hit } from './fast'
import { layoutBounds, transform, type Piece, type Pt } from './geometry'
import { newId, tableStuds, type Table } from './layout'

/** Copies with new ids, centred on `at` or on the nearest spot where they lie free, on the table if possible. */
export function freeSpot(clip: Piece[], pieces: Piece[], table: Table, at: Pt): Piece[] {
  const b = layoutBounds(clip)!, size = tableStuds(table), base = { x: at.x - (b.x0 + b.x1) / 2, y: at.y - (b.y0 + b.y1) / 2 }
  const mine = clip.map(bodyOf), theirs = pieces.map(bodyOf)
  const free = (d: Pt) => !mine.some(m => theirs.some(t => hit(m.shape, d.x, d.y, t.shape, 0, 0)))
  const inside = (d: Pt) => !table.enabled || (b.x0 + d.x >= 0 && b.y0 + d.y >= 0 && b.x1 + d.x <= size.w && b.y1 + d.y <= size.h)
  // Half a straight at a time, nearest first.
  const steps = Array.from({ length: 61 * 61 }, (_, i) => ({ x: ((i % 61) - 30) * 8, y: (Math.floor(i / 61) - 30) * 8 })).sort((p, q) => Math.hypot(p.x, p.y) - Math.hypot(q.x, q.y))
    .map(s => ({ x: base.x + s.x, y: base.y + s.y }))
  const to = steps.find(d => inside(d) && free(d)) ?? steps.find(free) ?? base
  return transform(clip, { x: 0, y: 0 }, to, 0).map(p => ({ ...p, id: newId() }))
}
