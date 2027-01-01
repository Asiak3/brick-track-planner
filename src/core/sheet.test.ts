import { describe, expect, it } from 'vitest'
import { layoutBounds, quadsOverlap, type Piece, type Quad } from './geometry'
import { shapeOf, template, type Table } from './layout'
import { studs } from './room'
import { A4, layOut } from './sheet'

const pt = (x: number, y: number) => ({ x: studs(x), y: studs(y) })
const line = (x: number, y: number, a: number, n: number): Piece[] => Array.from({ length: n }, (_, i) => ({ id: `${x}.${y}.${i}`, type: 'straight', x: x + 16 * i * Math.cos((a * Math.PI) / 180), y: y + 16 * i * Math.sin((a * Math.PI) / 180), a }))
const room = [{ closed: true, points: [pt(0, 0), pt(185, 0), pt(185, 100), pt(300, 100), pt(300, 220), pt(215, 300), pt(100, 300), pt(100, 220), pt(0, 220)] }]
const t: Table = { enabled: true, w: 200, h: 160 }, none = { ...t, enabled: false }
const sets = [[{ w: 50, h: 40 }], [{ w: 130, h: 22 }], [{ w: 40, h: 28 }, { w: 55, h: 14 }]]
const cases: [string, Piece[], Table][] = [
  ['oval on a table', template('oval', t).pieces, t], ['room', [...line(20, 20, 0, 12), ...line(20, 30, 90, 13), ...line(140, 260, 45, 7)], { ...t, room }],
  ['full table', [20, 50, 80, 110, 140, 170].flatMap(y => line(6, y, 0, 15)), t], ['long line', line(0, 0, 0, 30), none], ['one piece', line(0, 0, 0, 1), none],
]
describe('the printed page', () => {
  it.each(cases)('%s: text on the page and clear of the track', (_, pieces, table) => {
    for (const turn of ['auto', 'landscape', 'portrait'] as const) {
      const t0 = performance.now(), r = layOut(pieces, table, true, sets, turn), b = layoutBounds(pieces)!
      expect(performance.now() - t0).toBeLessThan(1500)
      expect([r.w, r.h].sort((a, c) => a - c)).toEqual([A4.short, A4.long])
      if (turn !== 'auto') expect(r.w > r.h).toBe(turn === 'landscape')
      for (const [v, max] of [[b.x0 * r.s + r.dx, r.w], [b.x1 * r.s + r.dx, r.w], [b.y0 * r.s + r.dy, r.h], [b.y1 * r.s + r.dy, r.h]]) { expect(v).toBeGreaterThan(5.9); expect(v).toBeLessThan(max - 5.9) }
      const boxes = r.boxes.map((p, i) => ({ ...p, ...sets[r.set][i] }))
      boxes.forEach(({ x, y, w, h }) => {
        expect(Math.min(x, y)).toBeGreaterThanOrEqual(5.9); expect(x + w).toBeLessThan(r.w - 4); expect(y + h).toBeLessThan(r.h - 4)
        const q = [{ x, y }, { x: x + w, y }, { x: x + w, y: y + h }, { x, y: y + h }].map(p => ({ x: (p.x - r.dx) / r.s, y: (p.y - r.dy) / r.s })) as Quad
        expect(pieces.some(p => shapeOf(p).quads.some(s => quadsOverlap(s, q)))).toBe(false)
      })
    }
  })
  it('uses the whole page when the track leaves room for the text', () => {
    const r = layOut(cases[1][1], cases[1][2], true, sets, 'auto')
    // The walls, drawn 300 cm each way, reach across most of the short side of the page.
    expect(studs(300) * r.s).toBeGreaterThan(165)
  })
})
