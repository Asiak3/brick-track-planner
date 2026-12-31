import { expect, it } from 'vitest'
import { TYPICAL } from './taste'
import * as storage from './storage'

it('old ratings with a single mark and no stretch length are kept', () => {
  const { spacing: _, ...traits } = { ...TYPICAL, loops: 0.9 }
  const store = new Map([['brick-track-planner:v1', JSON.stringify({ ratings: [{ id: 'a', theme: 's', traits, stars: 4 }, { id: 'b', theme: 's', traits, marks: { routes: 2 } }, { id: 'c', theme: 's', traits, marks: { routes: 9 } }] })]])
  Object.assign(globalThis, { localStorage: { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => void store.set(k, v) } })
  const { ratings } = storage.load('x')
  expect(ratings.map(r => r.marks)).toEqual([{ shape: 4, routes: 4 }, { routes: 2 }])
  expect(ratings[0].traits).toEqual({ ...traits, spacing: TYPICAL.spacing })
})
