import { describe, expect, it } from 'vitest'
import { emptyCounts } from './catalog'
import { closeAll } from './close'
import { dist, type Pt } from './geometry'
import { generate } from './generate'
import { centreOn, connect, findOutside, findOverlaps, template, type Table } from './layout'
import { freeSpot } from './paste'
import { angleOf, cm, cornerAngle, crossesItself, edgesOf, joinWalls, moveEdge, onFloor, outlineOf, parseTyped, rectangle, removeEdge, removePoint, setAngle, setLength, signedArea, snapCorner, snapPoint, studs, type SnapOptions, type Wall } from './room'

const pt = (x: number, y: number): Pt => ({ x: studs(x), y: studs(y) })
const lengths = (w: Wall) => edgesOf([w]).map(e => Math.round(cm(dist(e.a, e.b)) * 10) / 10)
const L: Wall = { closed: true, points: [pt(0, 0), pt(500, 0), pt(500, 200), pt(250, 200), pt(250, 400), pt(0, 400)] }
const inRoom = (...walls: Wall[]): Table => ({ enabled: true, w: 200, h: 160, room: walls })

describe('editing walls', () => {
  it('moving a wall keeps every angle', () => {
    const [w] = moveEdge([L], 0, 1, studs(-50))
    expect(lengths(w)).toEqual([550, 200, 300, 200, 250, 400])
  })
  it('an exact length moves the next wall along', () => {
    const [w] = setLength([L], 0, 0, studs(620))
    expect(lengths(w)).toEqual([620, 200, 370, 200, 250, 400])
    const tri: Wall = { closed: true, points: [pt(0, 0), pt(300, 0), pt(300, 400)] }, [t] = setLength([tri], 0, 0, studs(150))
    expect(lengths(t)).toEqual([150, 200, 250])
  })
  it('lengths and angles of an open line carry the rest along', () => {
    const open: Wall = { closed: false, points: [pt(0, 0), pt(100, 0), pt(100, 100)] }
    expect(lengths(setLength([open], 0, 0, studs(180))[0])).toEqual([180, 100])
    const [w] = setAngle([open], 0, 0, 45)
    expect(angleOf(w.points[0], w.points[1])).toBeCloseTo(45)
    expect(cornerAngle(w.points[0], w.points[1], w.points[2])).toBeCloseTo(90)
  })
  it('removing opens or splits', () => {
    expect(removeEdge([L], 0, 0)).toMatchObject([{ closed: false }])
    expect(removeEdge([L], 0, 0)[0].points).toHaveLength(6)
    expect(removeEdge([{ closed: false, points: [pt(0, 0), pt(1, 0), pt(2, 0), pt(3, 0)] }], 0, 1)).toHaveLength(2)
    expect(removePoint([L], 0, 2)[0].points).toHaveLength(5)
  })
  it('joins lines whose ends meet and closes them', () => {
    const [w, ...rest] = joinWalls([{ closed: false, points: [pt(0, 0), pt(300, 0), pt(300, 200)] }, { closed: false, points: [pt(0, 0), pt(0, 200), pt(300, 200)] }])
    expect(rest).toHaveLength(0)
    expect(w).toMatchObject({ closed: true })
    expect(Math.abs(signedArea(w.points))).toBeCloseTo(studs(300) * studs(200))
  })
  it('sees a line that crosses itself', () => {
    expect(crossesItself(L)).toBe(false)
    expect(crossesItself({ closed: true, points: [pt(0, 0), pt(100, 100), pt(100, 0), pt(0, 100)] })).toBe(true)
  })
})

describe('snapping', () => {
  const o: SnapOptions = { walls: [], angle: 45, grid: studs(5), objects: true, reach: 5 }
  const near = (p: Pt, x: number, y: number) => { expect(cm(p.x)).toBeCloseTo(x, 4); expect(cm(p.y)).toBeCloseTo(y, 4) }
  it('keeps to angle steps and round lengths', () => {
    near(snapPoint(pt(203, 9), { ...o, from: pt(0, 0) }).p, 205, 0)
    const d = snapPoint(pt(101, -96), { ...o, from: pt(0, 0) }).p
    expect(angleOf(pt(0, 0), d)).toBeCloseTo(45)
    expect(cm(dist(pt(0, 0), d)) % 5).toBeCloseTo(0)
  })
  it('counts angles from the previous wall too', () => {
    const before = pt(0, 0), from = { x: Math.cos(0.3) * 100, y: -Math.sin(0.3) * 100 }, p = snapPoint({ x: from.x - 60 * Math.sin(0.3), y: from.y - 60 * Math.cos(0.3) + 2 }, { ...o, angle: 90, from, before }).p
    expect(cornerAngle(before, from, p)).toBeCloseTo(90)
  })
  it('lines up with the start, so that the last corner is exact', () => {
    const s = snapPoint(pt(2, 303), { ...o, from: pt(400, 300), before: pt(400, 0), extra: [pt(0, 0), pt(400, 0)] })
    expect(s.kind).toBe('align')
    near(s.p, 0, 300)
  })
  it('catches corners, middles and the start', () => {
    expect(snapPoint(pt(498, 2), { ...o, walls: [L] })).toMatchObject({ kind: 'end', p: pt(500, 0) })
    expect(snapPoint(pt(251, -2), { ...o, walls: [L] }).kind).toBe('mid')
    expect(snapPoint(pt(1, 1), { ...o, from: pt(0, 90), first: pt(0, 0) }).kind).toBe('close')
  })
  it('typed measures win', () => {
    near(snapPoint(pt(90, 3), { ...o, from: pt(0, 0), typed: parseTyped('312.5') }).p, 312.5, 0)
    near(snapPoint(pt(90, 3), { ...o, from: pt(0, 0), typed: parseTyped('200<90') }).p, 0, -200)
    near(snapPoint(pt(90, 3), { ...o, from: pt(0, 0), typed: parseTyped('120x50') }).p, 120, -50)
  })
  it('reads what is typed', () => {
    expect(parseTyped('3.5m')!.length).toBeCloseTo(studs(350))
    expect(parseTyped('<30')).toEqual({ angle: 30 })
    for (const s of ['', 'abc', '0', '-5', '4x', '<']) expect(parseTyped(s)).toBeNull()
  })
  it('a dragged corner finds the right angle to both neighbours', () => {
    const s = snapCorner(pt(303, 197), [{ p: pt(300, 0) }, { p: pt(0, 200) }], { ...o, objects: false })
    near(s.p, 300, 200)
  })
})

describe('track in a room', () => {
  const room = inRoom(L)
  it('knows the floor', () => {
    expect(onFloor(pt(100, 300), [L])).toBe(true)
    expect(onFloor(pt(400, 300), [L])).toBe(false)
    const column = rectangle(pt(80, 280), pt(120, 320))
    expect(outlineOf([column, L])).toBe(L)
    expect(onFloor(pt(100, 300), [L, column])).toBe(false)
  })
  it('reports track in the wrong place, also across a partition', () => {
    const [p] = template('oval', inRoom()).pieces, straight = { ...p, type: 'straight' as const, a: 0 }
    const put = (x: number, y: number) => findOutside([{ ...straight, ...pt(x, y) }], room).size
    expect(put(100, 100)).toBe(0)
    expect(put(400, 300)).toBe(1)
    expect(put(245, 300)).toBe(1)
    expect(findOutside([{ ...straight, ...pt(100, 100) }], inRoom(L, { closed: false, points: [pt(106, 0), pt(106, 200)] })).size).toBe(1)
    // Right against the wall is fine.
    expect(put(0, 3.2)).toBe(0)
  })
  it('has no limits until the outline is closed', () => expect(findOutside(template('oval', room).pieces, inRoom({ closed: false, points: [pt(0, 0), pt(9, 9)] })).size).toBe(0))
  it('puts templates and copies where they fit', () => {
    const e = template('oval', room)
    expect(findOutside(e.pieces, room).size).toBe(0)
    const copy = freeSpot(e.pieces.slice(0, 6), e.pieces, room, pt(400, 350))
    expect(findOutside(copy, room).size).toBe(0)
    const back = centreOn(e.pieces.map(p => ({ ...p, x: p.x + 900 })), room)
    expect(findOutside(back, room).size).toBe(0)
  })
  it('generates and closes circuits inside any shape', () => {
    const have = { ...emptyCounts(), straight: 24, curve: 24, switchL: 1, switchR: 1, flex: 8 }
    for (const [style, seed] of [['pretty', 1], ['most', 2]] as const) {
      const r = generate({ taste: null, style, theme: 'free', have, table: room, flexLimit: 5.7, ms: 1200, seed })
      expect(r.closed).toBe(true)
      expect(findOutside(r.pieces, room).size).toBe(0)
      expect(findOverlaps(r.pieces, connect(r.pieces, 0.25)).size).toBe(0)
    }
    // The gap must be closed around the inner corner of the L.
    const oval = template('oval', room).pieces, open = oval.filter((_, i) => i > 3), r = closeAll({ pieces: open, active: null }, { limit: 5.7, tolerance: 1, table: room, stock: { ...emptyCounts(), straight: 50, curve: 50, flex: 20 } })!
    expect(r).toMatchObject({ left: 0, withinTable: true })
    expect(findOutside(r.pieces, room).size).toBe(0)
  })
})
