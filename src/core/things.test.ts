import { describe, expect, it } from 'vitest'
import { emptyCounts } from './catalog'
import { closeAll } from './close'
import { generate } from './generate'
import { connect, findOutside, findOverlaps, template, type Table } from './layout'
import { transform } from './geometry'
import { joinWalls, makeThing, onFloor, outlineOf, placeForThing, readThing, rectangle, snapThing, studs } from './room'
import { parseDoc } from './storage'

const floor = rectangle({ x: 0, y: 0 }, { x: studs(300), y: studs(240) }), mid = { x: studs(150), y: studs(120) }
const column = makeThing({ kind: 'round', at: mid, w: studs(40), h: studs(40), angle: 0 })
const room = (...walls: Table['room'] & {}): Table => ({ enabled: true, w: 200, h: 160, room: walls })

describe('things on the floor', () => {
  it('read back as they were made', () => {
    for (const kind of ['box', 'round'] as const) {
      const r = readThing(makeThing({ kind, at: { x: 7, y: 9 }, w: 50, h: 30, angle: 30, name: 'Sofa' }))
      expect(r).toMatchObject({ kind, name: 'Sofa' })
      for (const [a, b] of [[r.at.x, 7], [r.at.y, 9], [r.w, 50], [r.h, 30], [r.angle, 30]]) expect(a).toBeCloseTo(b, 5)
    }
  })
  it('never become the floor, and block it', () => {
    const big = makeThing({ kind: 'box', at: mid, w: 900, h: 900, angle: 0 })
    expect(outlineOf([big, floor])).toBe(floor)
    expect(onFloor(mid, [floor, column])).toBe(false)
    expect(onFloor({ x: 10, y: 10 }, [floor, column])).toBe(true)
  })
  it('survive saving and joining walls', () => {
    const named = { ...column, name: 'Säule' }
    expect(joinWalls([floor, named])[1]).toEqual(named)
    expect(parseDoc({ pieces: [], room: [floor, named] })!.room).toEqual([floor, named])
    // A damaged one is a plain wall, not a thing of unknown form.
    expect(parseDoc({ pieces: [], room: [{ ...named, points: named.points.slice(5) }] })!.room[0].thing).toBeUndefined()
  })
  it('are put on free floor and against walls', () => {
    const at = placeForThing([floor, column], 100, 50)
    expect(findOutside([{ id: 'a', type: 'straight', x: at.x - 8, y: at.y, a: 0 }], room(floor, column)).size).toBe(0)
    const b = makeThing({ kind: 'box', at: { x: 60, y: 60 }, w: 100, h: 50, angle: 0 })
    expect(snapThing([floor, b], 1, { x: -12, y: 20.2 }, { grid: 6.25, objects: true, reach: 5 })).toEqual({ x: -10, y: 18.75 })
  })
  it('track on one is reported', () => {
    const oval = template('oval', { enabled: true, w: 300, h: 240 }).pieces, p = oval[0]
    expect(findOutside(oval, room(floor, column)).size).toBe(0)
    expect([...findOutside(oval, room(floor, makeThing({ kind: 'box', at: { x: p.x, y: p.y }, w: 2, h: 2, angle: 0 })))]).toContain(p.id)
  })
})

describe('circuits avoid things', () => {
  const have = { ...emptyCounts(), straight: 32, curve: 36, flex: 8, switchL: 2, switchR: 2 }
  const couch = makeThing({ kind: 'box', at: { x: studs(150), y: studs(110) }, w: studs(140), h: studs(60), angle: 0 })
  it.each([['a column', [column]], ['a large couch', [couch]], ['two things', [column, makeThing({ kind: 'box', at: { x: studs(40), y: studs(40) }, w: studs(80), h: studs(80), angle: 0 })]]])('generated round %s', (_, things) => {
    for (const seed of [1, 2]) {
      const table = room(floor, ...things), r = generate({ taste: null, style: 'pretty', theme: 'free', have, table, flexLimit: 5.7, ms: 1200, seed }), c = connect(r.pieces, 0.25)
      expect(r.closed).toBe(true)
      expect(r.pieces.length).toBeGreaterThan(20)
      expect(findOutside(r.pieces, table).size + findOverlaps(r.pieces, c).size).toBe(0)
    }
  }, 20000)
  it('closed round them', () => {
    const line = (x: number, y: number) => [0, 1, 2, 3].map(i => ({ id: `${y}-${i}`, type: 'straight' as const, x: x + 16 * i, y, a: 0 }))
    const pieces = [...line(150, 100), ...line(150, 180)], stock = { ...emptyCounts(), straight: 60, curve: 60, flex: 40 }
    const table = room(floor, makeThing({ kind: 'box', at: { x: 262, y: 140 }, w: 30, h: 30, angle: 0 })), r = closeAll({ pieces, active: null }, { limit: 5.7, tolerance: 1, table, stock })!
    expect(r).toMatchObject({ left: 0, lines: 1, apart: 0, withinTable: true })
    expect(findOutside(r.pieces, table).size).toBe(0)
  }, 20000)
})

it('a circuit that was closed before does not count as a failure to join', () => {
  const line = (y: number) => [0, 1, 2, 3].map(i => ({ id: `${y}-${i}`, type: 'straight' as const, x: 150 + 16 * i, y, a: 0 })), t = { enabled: true, w: 400, h: 600 }
  const pieces = [...line(100), ...line(180), ...transform(template('oval', t).pieces, { x: 0, y: 0 }, { x: 0, y: 200 }, 0)], t0 = performance.now()
  const r = closeAll({ pieces, active: null }, { limit: 5.7, tolerance: 1, table: t, stock: { ...emptyCounts(), straight: 60, curve: 60, flex: 40 } })!
  expect(r).toMatchObject({ left: 0, lines: 2, apart: 0 })
  expect(performance.now() - t0).toBeLessThan(4000)
}, 20000)
