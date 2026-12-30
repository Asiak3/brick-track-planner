import { portsMeet } from './layout'
import { describe, expect, it } from 'vitest'
import { TOOLS, emptyCounts } from './catalog'
import { missing, owned, suggestPacks, used } from './budget'
import { layoutBounds, worldPorts, type Piece } from './geometry'
import { connect, findOutside, findOverlaps, flip, place, remove, setBend, snap, template, TEMPLATES, type Edit } from './layout'

const T = 0.1
const run = (keys: string, edit: Edit = { pieces: [], active: null }) => {
  for (const k of keys) {
    const r = place(edit, TOOLS.find(t => t.key === k)!, T, { x: 0, y: 0 })
    if (!r) throw new Error('no open end')
    edit = r
  }
  return edit
}
const table = { enabled: true, w: 200, h: 160 }
const end = (e: Edit) => worldPorts(e.pieces.find(p => p.id === e.active!.id)!)[e.active!.port]

describe('geometry', () => {
  it('16 curves close a circle 88 studs across, either way round', () => {
    for (const k of ['a', 'd']) {
      const e = run(k.repeat(16))
      expect(connect(e.pieces, 0.01).open).toHaveLength(0)
      const b = layoutBounds(e.pieces)!
      expect(b.x1 - b.x0).toBeCloseTo(88, 0)
    }
  })
  it('A turns left (up on screen) and D turns right', () => {
    expect(end(run('a')).y).toBeLessThan(0)
    expect(end(run('d')).y).toBeGreaterThan(0)
  })
  it('a switch plus one curve gives a parallel track 16 studs away, on the grid', () => {
    for (const [sw, back, y] of [['q', 'd', -16], ['e', 'a', 16]] as const) {
      const e = run(sw)
      const p = end(run(back, { ...e, active: { id: e.pieces[0].id, port: 2 } }))
      expect(p.x).toBeCloseTo(48); expect(p.y).toBeCloseTo(y); expect(p.h).toBeCloseTo(0)
    }
  })
  it('4 flex segments equal one straight', () => expect(end(run('ffff')).x).toBeCloseTo(16))
})

describe('editing', () => {
  it.each(TEMPLATES)('template %s is closed, with no overlaps, and fits the default table', id => {
    const { pieces } = template(id, table)
    const c = connect(pieces, 0.05)
    expect(c.open).toHaveLength(0)
    expect(findOverlaps(pieces, c).size).toBe(0)
    expect(findOutside(pieces, table).size).toBe(0)
  })
  it('reports closing a loop and then has nowhere to place', () => {
    const e = run('a'.repeat(15))
    const r = place(e, TOOLS[1], T, { x: 0, y: 0 })!
    expect(r.closedGap).toBeCloseTo(0)
    expect(place(r, TOOLS[0], T, { x: 0, y: 0 })).toBeNull()
  })
  it('removing the last piece steps back', () => {
    const e = run('wa')
    const r = remove(e, [e.active!.id], T)
    expect(r.pieces).toHaveLength(1)
    expect(end(r)).toMatchObject({ x: 16, y: 0 })
  })
  it('undoing the piece that closed a loop goes back to the end of the line, not its start', () => {
    for (const k of ['a', 'd']) {
      const e = run(k.repeat(16))
      expect(remove({ ...e, active: null }, [e.pieces[15].id], T).active!.id).toBe(e.pieces[14].id)
    }
  })
  it('flip turns a left curve into a right curve, and refuses held pieces', () => {
    const e = run('wa')
    expect(end(flip(e, e.pieces[1].id, T)!).y).toBeCloseTo(end(run('wd')).y)
    const held = run('waw')
    expect(flip(held, held.pieces[1].id, T)).toBeNull()
  })
  it('flip cycles a switch through all three entries while staying attached', () => {
    let e: Edit = run('wq')
    for (let i = 0; i < 3; i++) {
      e = flip(e, e.pieces[1].id, T)!
      expect(connect(e.pieces, T).joints).toHaveLength(1)
    }
    expect(e.pieces[1].x).toBeCloseTo(16)
  })
  it('bending flex carries the track behind it and respects the limit', () => {
    const e = run('wfww')
    const r = setBend(e, e.pieces[1].id, 90, 8, T)
    expect(r.pieces[1].bend).toBe(8)
    expect(connect(r.pieces, T).joints).toHaveLength(3)
    expect(end(r).h).toBeCloseTo(8)
  })
  it('magnet joins a dragged piece to a nearby end only', () => {
    const base = run('w').pieces
    const at = (x: number): Piece[] => [{ id: 'm', type: 'curve', x, y: 2, a: 70 }]
    const near = snap(at(18), base, T, 5)
    expect(connect([...base, ...near.pieces], T).joints).toHaveLength(1)
    expect(snap(at(40), base, T, 5).at).toBeNull()
  })
  it('detects crossing tracks but not parallel ones', () => {
    const s = (id: string, x: number, y: number, a: number): Piece => ({ id, type: 'straight', x, y, a })
    const n = (ps: Piece[]) => findOverlaps(ps, connect(ps, T)).size
    expect(n([s('1', 0, 0, 0), s('2', 8, -8, 90)])).toBe(2)
    expect(n([s('1', 0, 0, 0), s('2', 0, 8, 0)])).toBe(0)
  })
})

describe('budget', () => {
  const c = (o: object) => ({ ...emptyCounts(), ...o })
  it('counts the straight under a level crossing', () =>
    expect(used([{ type: 'crossing' }, { type: 'straight' }])).toEqual(c({ crossing: 1, straight: 2 })))
  it('adds sets and loose pieces', () => {
    const have = owned({ sets: { '60205': 2, '60238': 1 }, loose: c({ curve: 3 }) })
    expect(have).toEqual(c({ straight: 16, curve: 15, flex: 16, switchL: 1, switchR: 1 }))
    expect(missing(c({ curve: 16 }), have)).toEqual(c({ curve: 1 }))
  })
  it('suggested packs always cover what is missing', () => {
    expect(suggestPacks(emptyCounts()).packs).toEqual({ '60205': 0, '60238': 0, '60335': 0, '4519': 0, '7996': 0 })
    expect(suggestPacks(c({ curve: 16 })).packs).toMatchObject({ '60205': 4, '60238': 0, '60335': 0 })
    expect(suggestPacks(c({ curve: 8, switchL: 2 })).packs).toMatchObject({ '60205': 0, '60238': 2, '60335': 0 })
    const s = suggestPacks(c({ curve: 9, straight: 21, switchR: 1, crossing: 1, flex: 3, ramp: 1, cross: 2, dcross: 1 }))
    expect(Math.min(...Object.values(s.spare))).toBeGreaterThanOrEqual(0)
  })
})

it('tracks that cross at their joints are not joined', () => {
  const at = (a: number) => ({ id: String(a), type: 'straight' as const, x: 0, y: 0, a })
  expect(portsMeet(worldPorts(at(0)), worldPorts(at(180)))).toBe(true)
  expect(portsMeet(worldPorts(at(0)), worldPorts(at(90)))).toBe(false)
})
