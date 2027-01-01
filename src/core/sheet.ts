// Fills one A4 page: the map as large as possible, with the text in framed boxes on whatever part of
// the page the track leaves free. Boxes may cover walls, never track. Lengths are mm unless noted.
import { boundsOf, layoutBounds, type Box, type Piece } from './geometry'
import { placeBox, type Table } from './layout'
import { circlesOf, edgesOf, measureSpots, rectangle } from './room'

export const A4 = { short: 210, long: 297 }
export const MARGIN = 6
/** Height of the wall measures, which stay the same size on paper whatever the scale. */
export const MEASURE = 3
/** Space that the measures take outside the walls, and half the thickness of the walls in studs. */
const OUTSIDE = 1.7 * MEASURE, WALL = 8
/** Free space kept between text and track. */
const CLEAR = 1.2
/** Cell size of the map of free places. */
const CELL = 1.5
/** Largest scale: real size of a stud would be 8, and a tiny layout need not fill the page. */
const MAX_SCALE = 1.6

export type Turn = 'auto' | 'landscape' | 'portrait'
export interface Size { w: number; h: number }
export interface Sheet { w: number; h: number; /** mm per stud. */ s: number; /** Where the origin of the layout goes. */ dx: number; dy: number; /** Which of the offered sets of boxes was used, and where each box goes. */ set: number; boxes: { x: number; y: number }[] }

/** Adds up any rectangle of cells at once. */
class Cells {
  private sum: Float64Array | null = null
  readonly v: Float32Array
  constructor(readonly nx: number, readonly ny: number) { this.v = new Float32Array(nx * ny) }
  /** Raise every cell that the rectangle touches to at least `n`. */
  fill(x0: number, y0: number, x1: number, y1: number, n: number) {
    for (let j = Math.max(0, Math.floor(y0 / CELL)); j < Math.min(this.ny, Math.ceil(y1 / CELL)); j++) for (let i = Math.max(0, Math.floor(x0 / CELL)); i < Math.min(this.nx, Math.ceil(x1 / CELL)); i++) this.v[j * this.nx + i] = Math.max(this.v[j * this.nx + i], n)
    this.sum = null
  }
  total(i: number, j: number, w: number, h: number) {
    const n = this.nx + 1
    if (!this.sum) {
      this.sum = new Float64Array(n * (this.ny + 1))
      for (let y = 0; y < this.ny; y++) for (let x = 0, row = 0; x < this.nx; x++) { row += this.v[y * this.nx + x]; this.sum[(y + 1) * n + x + 1] = this.sum[y * n + x + 1] + row }
    }
    const s = this.sum
    return s[(j + h) * n + i + w] - s[j * n + i + w] - s[(j + h) * n + i] + s[j * n + i]
  }
}

/** `sets` are ways to arrange the text, each a list of boxes. */
export function layOut(pieces: Piece[], table: Table, showPlace: boolean, sets: Size[][], turn: Turn): Sheet {
  const track = layoutBounds(pieces)!, place = showPlace ? placeBox(table) : null, room = place ? table.room : undefined
  const walls = room ? boundsOf(room.flatMap(r => r.points))! : place, grow = room ? WALL : 0
  const b: Box = walls ? { x0: Math.min(track.x0, walls.x0 - grow), y0: Math.min(track.y0, walls.y0 - grow), x1: Math.max(track.x1, walls.x1 + grow), y1: Math.max(track.y1, walls.y1 + grow) } : track
  // Lines of the walls or the table edge, as points a little apart.
  const border = (room ? edgesOf(room.filter(r => !r.thing)) : place ? edgesOf([rectangle({ x: place.x0, y: place.y0 }, { x: place.x1, y: place.y1 })]) : [])
    .flatMap(({ a, b }) => { const n = Math.ceil(Math.hypot(b.x - a.x, b.y - a.y) / 2); return Array.from({ length: n + 1 }, (_, i) => ({ x: a.x + ((b.x - a.x) * i) / n, y: a.y + ((b.y - a.y) * i) / n })) })
  const edge = MARGIN + (room ? OUTSIDE : 0), circles = pieces.flatMap(circlesOf)
  const tries = (['landscape', 'portrait'] as const).filter(x => turn === 'auto' || turn === x).map(x => (x === 'landscape' ? { w: A4.long, h: A4.short } : { w: A4.short, h: A4.long }))
  const most = tries.map(p => Math.min(MAX_SCALE, (p.w - 2 * edge) / (b.x1 - b.x0), (p.h - 2 * edge) / (b.y1 - b.y0)))

  const at = (page: Size, s: number): { sheet: Sheet; cost: number } | null => {
    const freeX = page.w - 2 * edge - (b.x1 - b.x0) * s, freeY = page.h - 2 * edge - (b.y1 - b.y0) * s
    const steps = (free: number) => (free < 2 ? [free / 2] : [0.5, 0, 1, 0.25, 0.75].map(k => k * free))
    let best: { sheet: Sheet; cost: number } | null = null
    for (const ox of steps(freeX)) for (const oy of steps(freeY)) {
      const dx = edge + ox - b.x0 * s, dy = edge + oy - b.y0 * s, nx = Math.floor(page.w / CELL), ny = Math.floor(page.h / CELL)
      const taken = new Cells(nx, ny), shame = new Cells(nx, ny)
      // The marks between sections stick out a little further than the track.
      for (let i = 0; i < circles.length; i += 3) { const x = circles[i] * s + dx, y = circles[i + 1] * s + dy, r = Math.max(circles[i + 2], 7) * s + CLEAR; taken.fill(x - r, y - r, x + r, y + r, 1) }
      // Better not to hide walls or things on the floor, and least of all a measure.
      for (const q of border) { const x = q.x * s + dx, y = q.y * s + dy; shame.fill(x, y, x + 0.01, y + 0.01, 0.7) }
      if (room) {
        for (const q of room) if (q.thing) { const t = boundsOf(q.points)!; shame.fill(t.x0 * s + dx, t.y0 * s + dy, t.x1 * s + dx, t.y1 * s + dy, 0.3) }
        for (const q of measureSpots(room, MEASURE / s)) { const x = q.x * s + dx, y = q.y * s + dy; shame.fill(x - MEASURE, y - MEASURE, x + MEASURE, y + MEASURE, 6) }
      }
      sets.forEach((set, k) => {
        const mine = new Cells(nx, ny)
        mine.v.set(taken.v)
        let cost = k * 2
        const boxes: { x: number; y: number }[] = []
        for (const box of set) {
          const w = Math.ceil(box.w / CELL), h = Math.ceil(box.h / CELL), m = Math.ceil(MARGIN / CELL)
          let spot: { i: number; j: number; c: number } | null = null
          for (let j = m; j + h <= ny - m; j++) for (let i = m; i + w <= nx - m; i++) {
            if (mine.total(i, j, w, h) > 0) continue
            // Near the edge of the page the text is out of the way.
            const c = shame.total(i, j, w, h) + 0.1 * (Math.min(i - m, nx - m - i - w) + Math.min(j - m, ny - m - j - h))
            if (!spot || c < spot.c) spot = { i, j, c }
          }
          if (!spot) return
          cost += spot.c
          boxes.push({ x: spot.i * CELL, y: spot.j * CELL })
          mine.fill(spot.i * CELL - CLEAR, spot.j * CELL - CLEAR, (spot.i + w) * CELL + CLEAR, (spot.j + h) * CELL + CLEAR, 1)
        }
        if (!best || cost < best.cost) best = { sheet: { ...page, s, dx, dy, set: k, boxes }, cost }
      })
    }
    return best
  }

  const found: { sheet: Sheet; cost: number }[] = []
  // From the largest scale down; once the text fits, a slightly smaller map may still place it much better.
  for (let s = Math.max(...most); s > 0.02 && (!found.length || s > found[0].sheet.s * 0.96); s *= 0.985) tries.forEach((page, i) => {
    if (s > most[i] * 1.0001) return
    const r = at(page, s)
    if (r) found.push({ sheet: r.sheet, cost: r.cost + 400 * (1 - s / Math.max(...most)) })
  })
  if (found.length) return found.reduce((a, b) => (b.cost < a.cost ? b : a)).sheet
  // Text too large for any place: leave the map alone and put it in the corner.
  const page = tries[0], s = most[0]
  return { ...page, s, dx: edge - b.x0 * s, dy: edge - b.y0 * s, set: 0, boxes: sets[0].map(() => ({ x: MARGIN, y: MARGIN })) }
}
