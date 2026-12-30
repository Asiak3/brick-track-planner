import { expect, it } from 'vitest'
import { TOOLS } from './catalog'
import { connect, findOverlaps, place, template, type Edit } from './layout'
import { findSections } from './sections'
import { freeSpot } from './paste'

const run = (keys: string) => {
  let e: Edit = { pieces: [], active: null }
  for (const k of keys) e = place(e, TOOLS.find(t => t.key === k)!, 0.1, { x: 100, y: 100 })!
  return e.pieces
}
const read = (pieces: Edit['pieces']) => findSections(pieces, connect(pieces, 0.1)).map(s => `${s.kind} ${s.pieces.length}`)

it('counts runs and tells left from right', () => {
  expect(read(run('wwaaadddf'))).toEqual(['straight 2', 'curveL 3', 'curveR 3', 'flex 1'])
  expect(read(run('ddda'))).toEqual(['curveR 3', 'curveL 1'])
  expect(read(run('wwcw'))).toEqual(['straight 2', 'straight 1'])
})
it('joins the first and last run of a loop', () => {
  expect(read(template('circle', { enabled: true, w: 200, h: 160 }).pieces)).toEqual(['curveL 16'])
  expect(read(run('wwaaaaaaaawwwwaaaaaaaaww')).sort()).toEqual(['curveL 8', 'curveL 8', 'straight 4', 'straight 4'])
})
it('covers every branch once', () => {
  for (const id of ['siding', 'eight'] as const) {
    const { pieces } = template(id, { enabled: true, w: 200, h: 160 }), list = findSections(pieces, connect(pieces, 0.1)).flatMap(s => s.pieces.map(p => p.id))
    expect(new Set(list).size).toBe(list.length)
    expect(list.length).toBe(pieces.filter(p => ['straight', 'curve', 'flex'].includes(p.type)).length)
  }
})
it('pastes onto free space when there is some', () => {
  const pieces = run('wwaa'), table = { enabled: true, w: 200, h: 160 }
  const copy = freeSpot(pieces, pieces, table, { x: 116, y: 100 })
  expect(copy.map(p => p.id)).not.toEqual(pieces.map(p => p.id))
  const all = [...pieces, ...copy]
  expect(findOverlaps(all, connect(all, 1)).size).toBe(0)
})
