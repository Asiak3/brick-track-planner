import { expect, it } from 'vitest'
import { PIECE_TYPES } from './catalog'
import { connect, findOutside, findOverlaps, placeBox, template } from './layout'
import { makeThing, rectangle } from './room'
import { fromCompact, fromHash, isShared, toCompact, toHash } from './share'
import { newDoc, type Doc } from './storage'

const facts = (d: Doc) => { const c = connect(d.pieces, 1), table = d.inRoom ? { ...d.table, room: d.room } : d.table; return [c.open.length, c.joints.length, findOverlaps(d.pieces, c).size, findOutside(d.pieces, table).size, placeBox(table) && d.pieces.length] }
const room = [rectangle({ x: 0, y: 0 }, { x: 500, y: 400 }), makeThing({ kind: 'round', at: { x: 90, y: 300 }, w: 60, h: 60, angle: 0, name: 'Säule ☂' }), makeThing({ kind: 'box', at: { x: 400, y: 90 }, w: 100, h: 50, angle: 30 }), { points: [{ x: 1, y: 2 }, { x: 30.1234, y: 2 }], closed: false }]

it('a link brings back the same layout', async () => {
  for (const inRoom of [false, true]) {
    const base = newDoc('Prueba ñ'), flex = [0, 1, 2].map(i => ({ id: `f${i}`, type: 'flex' as const, x: 10 + 4 * i, y: 10, a: 0, bend: i - 1.5 }))
    const doc: Doc = { ...base, pieces: [...template('siding', base.table).pieces, ...flex], room, inRoom }, hash = await toHash(doc), back = (await fromHash(hash))!
    expect(isShared(hash)).toBe(true)
    expect(hash).toMatch(/^#d=[\w-]+$/)
    expect(hash.length).toBeLessThan(1200)
    expect(facts(back)).toEqual(facts(doc))
    expect(back).toMatchObject({ name: doc.name, table: doc.table, inRoom })
    expect(back.pieces.map(p => [p.type, p.bend])).toEqual(doc.pieces.map(p => [p.type, p.bend]))
    expect(back.room.map(w => [w.points.length, w.closed, w.thing, w.name])).toEqual(room.map(w => [w.points.length, w.closed, 'thing' in w ? w.thing : undefined, 'name' in w ? w.name : undefined]))
    // Sharing it again gives the same link, which is how a layout opened before is recognised.
    expect(toCompact(back)).toBe(toCompact(doc))
  }
})
it('links made today must stay readable: the order of the pieces is part of them', () =>
  expect(PIECE_TYPES.slice(0, 9)).toEqual(['straight', 'curve', 'flex', 'switchL', 'switchR', 'crossing', 'ramp', 'cross', 'dcross']))
it('refuses damaged links', async () => {
  const hash = await toHash(newDoc('x'))
  for (const bad of ['#d=', '#d=!!!', '#d=AAAA', hash.slice(0, -6)]) expect(await fromHash(bad)).toBeNull()
  for (const bad of ['', '{}', '[1]', '[2,"",[],[],[],[],[],[],[]]', '[1,"",[1,200,160,0],[99],[0],[0],[0],[],[]]', '[1,"",[1,200,160,0],[0],["x"],[0],[0],[],[]]']) expect(fromCompact(bad)).toBeNull()
})
it('refuses a small link that unpacks into something huge', async () => {
  const big = await toHash({ ...newDoc('x'.repeat(3e6)) })
  expect(big.length).toBeLessThan(10000)
  expect(await fromHash(big)).toBeNull()
})
