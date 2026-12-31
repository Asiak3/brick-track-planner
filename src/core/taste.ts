// Learns what the user likes from star ratings. A small ridge regression over a few traits of each
// circuit: it works from the first ratings, never overreacts to one, and can be explained.
import { THEMES, type Theme } from './themes'

export const TRAITS = ['loops', 'deadEnds', 'inward', 'crossings', 'flex', 'straights', 'zigzag', 'spacing'] as const
export type Trait = (typeof TRAITS)[number]
/** Each trait is scaled to roughly 0-1. */
export type Traits = Record<Trait, number>
/** What is rated separately, and the traits that each rating teaches about. The shape also covers the theme. */
export const ASPECTS = ['shape', 'routes'] as const
export type Aspect = (typeof ASPECTS)[number]
const TEACHES: Record<Aspect, readonly Trait[]> = { shape: ['inward', 'straights', 'zigzag', 'flex'], routes: ['loops', 'deadEnds', 'crossings', 'spacing'] }
/** 1 to 5 stars for each aspect that was rated. */
export type Marks = Partial<Record<Aspect, number>>
export interface Rating { id: string; traits: Traits; theme: Theme; marks: Marks }
/** How much each trait and theme moves the expected rating (which runs from -1 to 1). */
export interface Taste { traits: Traits; themes: Record<Theme, number> }

/** What an average generated circuit looks like, so that ratings count for what sets a circuit apart. */
export const TYPICAL: Traits = { loops: 0.4, deadEnds: 0.4, inward: 0.3, crossings: 0.2, flex: 0.7, straights: 0.4, zigzag: 0.3, spacing: 0.7 }
/** Larger means more ratings are needed before the taste gets strong. */
const CAUTION = 0.6
export const MAX_RATINGS = 300

export function learn(ratings: Rating[]): Taste | null {
  if (!ratings.length) return null
  const taste: Taste = { traits: Object.fromEntries(TRAITS.map(k => [k, 0])) as Traits, themes: Object.fromEntries(THEMES.map(k => [k, 0])) as Record<Theme, number> }
  for (const aspect of ASPECTS) learnAspect(taste, aspect, ratings.filter(r => r.marks[aspect] !== undefined))
  return taste
}

function learnAspect(taste: Taste, aspect: Aspect, ratings: Rating[]) {
  if (!ratings.length) return
  const traits = TEACHES[aspect], themes = aspect === 'shape' ? THEMES : []
  const value = (r: Rating) => (r.marks[aspect]! - 3) / 2
  // Some people rate everything high: judge each rating against their own average.
  const usual = ratings.reduce((s, r) => s + value(r), 0) / (ratings.length + 3)
  const rows = ratings.map(r => [...traits.map(k => r.traits[k] - TYPICAL[k]), ...themes.map(k => (r.theme === k ? 0.75 : -0.25))])
  const n = traits.length + themes.length
  const A = Array.from({ length: n }, (_, i) => Array.from({ length: n + 1 }, (_, j) =>
    j === n ? rows.reduce((s, x, k) => s + x[i] * (value(ratings[k]) - usual), 0)
      : rows.reduce((s, x) => s + x[i] * x[j], i === j ? CAUTION : 0)))
  // Gauss-Jordan; the ridge term keeps every pivot positive.
  for (let i = 0; i < n; i++) {
    const p = A[i][i]
    for (let j = i; j <= n; j++) A[i][j] /= p
    for (let r = 0; r < n; r++) if (r !== i && A[r][i]) { const f = A[r][i]; for (let j = i; j <= n; j++) A[r][j] -= f * A[i][j] }
  }
  traits.forEach((k, i) => { taste.traits[k] = A[i][n] })
  themes.forEach((k, i) => { taste.themes[k] = A[traits.length + i][n] })
}

export const appeal = (taste: Taste, traits: Traits) => TRAITS.reduce((s, k) => s + taste.traits[k] * traits[k], 0)

const USUAL_THEMES: Record<Theme, number> = { s: 0.35, c: 0.3, corner: 0.1, free: 0.25 }
/** Chance of each theme when the shape is left open. Disliked ones stay possible, so that tastes can change. */
export function themeOdds(taste: Taste | null): Record<Theme, number> {
  const raw = THEMES.map(k => USUAL_THEMES[k] * Math.exp(4 * (taste?.themes[k] ?? 0))), sum = raw.reduce((a, b) => a + b, 0)
  return Object.fromEntries(THEMES.map((k, i) => [k, 0.04 + (1 - 0.04 * THEMES.length) * (raw[i] / sum)])) as Record<Theme, number>
}
export function pickTheme(taste: Taste | null, random: number): Theme {
  const odds = themeOdds(taste)
  for (const k of THEMES) { random -= odds[k]; if (random < 0) return k }
  return 'free'
}

/** The clearest likes and dislikes, strongest first. */
export function explain(taste: Taste): { likes: (Trait | Theme)[]; dislikes: (Trait | Theme)[] } {
  const all = [...TRAITS.map(k => [k, taste.traits[k]] as const), ...THEMES.map(k => [k, taste.themes[k]] as const)]
    .filter(([, v]) => Math.abs(v) >= 0.12).sort((a, b) => Math.abs(b[1]) - Math.abs(a[1])).slice(0, 5)
  return { likes: all.filter(([, v]) => v > 0).map(([k]) => k), dislikes: all.filter(([, v]) => v < 0).map(([k]) => k) }
}
