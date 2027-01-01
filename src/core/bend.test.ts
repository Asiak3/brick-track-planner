import { expect, it } from 'vitest'
import { CURVE_RADIUS, FLEX_BEND, FLEX_LENGTH, SETS, emptyCounts } from './catalog'
import { add } from './budget'
import { generate } from './generate'
import { findTooBent } from './layout'
import * as storage from './storage'

const limitFrom = (settings: object) => {
  const store = new Map([['brick-track-planner:v1', JSON.stringify({ settings })]])
  Object.assign(globalThis, { localStorage: { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => void store.set(k, v) } })
  const first = storage.load('x')
  storage.save(first)
  return [first.settings.flexLimit, storage.load('x').settings.flexLimit]
}
it('flex bends as tight as a curve, and no tighter', () => {
  const degrees = (FLEX_LENGTH / CURVE_RADIUS) * (180 / Math.PI)
  expect(FLEX_BEND).toBeLessThanOrEqual(degrees)
  expect(FLEX_BEND).toBeGreaterThan(degrees - 0.1)
})
it('replaces the old default once, but keeps what somebody chose', () => {
  expect(limitFrom({})).toEqual([FLEX_BEND, FLEX_BEND])
  expect(limitFrom({ flexLimit: 8 })).toEqual([FLEX_BEND, FLEX_BEND])
  expect(limitFrom({ flexLimit: 10 })).toEqual([10, 10])
  expect(limitFrom({ flexLimit: 8, flexDefault: FLEX_BEND })).toEqual([8, 8])
})
it('finds flex that is bent too far, and never generates any', () => {
  const flex = (id: string, bend: number) => ({ id, type: 'flex' as const, x: 0, y: 0, a: 0, bend })
  expect(findTooBent([flex('a', 5.7), flex('b', -8), flex('c', 0)], FLEX_BEND)).toEqual(['b'])
  const have = SETS.reduce((c, s) => add(c, s.parts, ({ '60337': 1, '60205': 3 } as Record<string, number>)[s.id] ?? 0), emptyCounts())
  const r = generate({ taste: null, style: 'most', theme: 'free', have, table: { enabled: true, w: 240, h: 180 }, flexLimit: FLEX_BEND, ms: 1200, seed: 3 })
  expect(r.used.flex).toBeGreaterThan(0)
  expect(findTooBent(r.pieces, FLEX_BEND)).toEqual([])
}, 15000)
