import { expect, it } from 'vitest'
import { appeal, explain, learn, themeOdds, type Rating, type Traits } from './taste'
import type { Theme } from './themes'

const plain: Traits = { loops: 0.33, deadEnds: 0.33, inward: 0.2, crossings: 0, flex: 1, straights: 0.4, zigzag: 0.2, usage: 0.8 }
const rate = (stars: number, theme: Theme, t: Partial<Traits> = {}): Rating => ({ id: String(Math.random()), stars, theme, traits: { ...plain, ...t } })

it('knows nothing without ratings', () => {
  expect(learn([])).toBeNull()
  expect(themeOdds(null).s).toBeGreaterThan(themeOdds(null).corner)
})
it('learns likes and dislikes from a handful of ratings', () => {
  const taste = learn([rate(5, 's', { loops: 1, deadEnds: 0 }), rate(5, 's', { loops: 0.67, deadEnds: 0 }), rate(1, 'c', { loops: 0, deadEnds: 1 }), rate(2, 'free', { loops: 0, deadEnds: 0.67 })])!
  expect(taste.traits.loops).toBeGreaterThan(0.1)
  expect(taste.traits.deadEnds).toBeLessThan(-0.1)
  expect(themeOdds(taste).s).toBeGreaterThan(themeOdds(null).s)
  expect(themeOdds(taste).c).toBeLessThan(themeOdds(null).c)
  expect(appeal(taste, { ...plain, loops: 1 })).toBeGreaterThan(appeal(taste, plain))
  expect(explain(taste).likes).toContain('loops')
  expect(explain(taste).dislikes).toContain('deadEnds')
})
it('one rating nudges, many convince, and no theme ever disappears', () => {
  const one = learn([rate(1, 'c')])!, many = learn([...Array(20)].flatMap(() => [rate(1, 'c'), rate(5, 's')]))!
  expect(Math.abs(one.themes.c)).toBeLessThan(Math.abs(many.themes.c))
  expect(themeOdds(many).c).toBeGreaterThanOrEqual(0.04)
  expect(Object.values(themeOdds(many)).reduce((a, b) => a + b)).toBeCloseTo(1)
})
it('rating everything the same teaches almost nothing', () => {
  const t = learn([...Array(12)].map((_, i) => rate(5, i % 2 ? 's' : 'c')))!
  expect(Math.abs(t.themes.s - t.themes.c)).toBeLessThan(0.05)
})
