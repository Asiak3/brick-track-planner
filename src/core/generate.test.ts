import { describe, expect, it } from 'vitest'
import { emptyCounts, SETS, type Counts } from './catalog'
import { add, missing, total, used } from './budget'
import { generate, type Style, type Theme } from './generate'
import { connect, connectedIds, findOutside, findOverlaps } from './layout'

const sets = (o: Record<string, number>) => SETS.reduce((c, s) => add(c, s.parts, o[s.id] ?? 0), emptyCounts())
const table = { enabled: true, w: 240, h: 180 }
const check = (have: Counts, seed: number, tb = table, ms = 1500, style: Style = 'most', theme: Theme = 'free') => {
  const r = generate({ taste: null, style, theme, have, table: tb, flexLimit: 5.7, ms, seed })
  const conn = connect(r.pieces, 0.25)
  expect(findOverlaps(r.pieces, conn).size).toBe(0)
  expect(findOutside(r.pieces, tb).size).toBe(0)
  // Always one network, never separate circuits.
  if (r.pieces.length) expect(connectedIds(r.pieces, conn, r.pieces[0].id).size).toBe(r.pieces.length)
  expect(used(r.pieces)).toEqual(r.used)
  expect(total(missing(r.used, have))).toBe(0)
  const label = `${total(r.used)}/${total(have)} left ${JSON.stringify(Object.fromEntries(Object.entries(have).map(([k, v]) => [k, v - r.used[k as keyof Counts]]).filter(([, v]) => v)))}`
  return { r, conn, label }
}

describe('generate', () => {
  const cases: [string, Record<string, number>, number][] = [
    ['60337', { '60337': 1 }, 1],
    ['60336', { '60336': 1 }, 0.95],
    ['60337+60205+60238', { '60337': 1, '60205': 1, '60238': 1 }, 0.85],
    ['60205x3+60238', { '60205': 3, '60238': 1 }, 0.85],
    ['60337+60336+60238+cross', { '60337': 1, '60336': 1, '60238': 1, '4519': 1 }, 0.8],
    ['60337x2+dcross', { '60337': 2, '7996': 1 }, 0.85],
    ['60337+60205+60238x2+60335+dcross', { '60337': 1, '60205': 1, '60238': 2, '60335': 1, '7996': 1 }, 0.8],
  ]
  it.each(cases)('%s: closed, valid and mostly used', (name, o, share) => {
    const { r, conn, label } = check(sets(o), 7)
    console.log(name, label)
    expect(r.closed).toBe(true)
    // Only dead-end branches may stay open, at most one per switch.
    expect(conn.open.length).toBeLessThanOrEqual(r.used.switchL + r.used.switchR)
    expect(total(r.used) / total(sets(o))).toBeGreaterThanOrEqual(share)
  })
  it.each(['s', 'c', 'corner'] as const)('pretty %s outline bends inwards and is closed and valid', theme => {
    const { r } = check(sets({ '60337': 2, '60205': 1 }), 11, table, 1500, 'pretty', theme)
    expect(r.closed).toBe(true)
    // A plain oval needs 16 curves; an inward arc of three needs at least three more on each side.
    expect(r.used.curve).toBeGreaterThanOrEqual(22)
  })
  it('falls back to a plain loop when there are too few curves for the shape', () =>
    expect(check(sets({ '60337': 1 }), 2, table, 800, 'pretty', 'c').r.closed).toBe(true))
  it('says how many curves are short and lays an open line instead', () => {
    const have = sets({ '60205': 1, '60238': 1, '60335': 1 }), { r, label } = check(have, 3)
    console.log('starter', label)
    expect(r).toMatchObject({ closed: false, reason: 'curves', short: 6 })
    expect(total(r.used) / total(have)).toBeGreaterThan(0.95)
  })
  it('explains when the table is too small', () =>
    expect(check(sets({ '60337': 1 }), 3, { enabled: true, w: 60, h: 60 }).r).toMatchObject({ closed: false, reason: 'table' }))
  it('gives different circuits for different seeds', () => {
    const a = check(sets({ '60337': 1 }), 1).r, b = check(sets({ '60337': 1 }), 2).r
    expect(a.pieces.map(p => p.x)).not.toEqual(b.pieces.map(p => p.x))
  })
  it('copes with an empty inventory', () => expect(check(emptyCounts(), 1, table, 50).r.pieces).toEqual([]))
})
