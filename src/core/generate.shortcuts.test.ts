import { expect, it } from 'vitest'
import { emptyCounts } from './catalog'
import { generate } from './generate'
import { connect, findOverlaps } from './layout'

// In its own file so that it runs alongside the other generator tests.
it('the pretty style joins switches with a shortcut', () => {
  const have = { ...emptyCounts(), straight: 16, curve: 28, flex: 8, switchL: 2, switchR: 2 }
  // A single search misses now and then, so the app runs up to four and keeps the best; do the same.
  const runs = [1, 2, 3, 4].map(seed =>
    generate({ taste: null, style: 'pretty', theme: 'free', have, table: { enabled: true, w: 240, h: 180 }, flexLimit: 5.7, ms: 3000, seed }))
  const best = runs.reduce((a, b) => (b.score > a.score ? b : a)), conn = connect(best.pieces, 0.25)
  expect(best.closed).toBe(true)
  expect(findOverlaps(best.pieces, conn).size).toBe(0)
  // One loop has as many joints as pieces (dead ends do not change that); each shortcut adds one.
  expect(conn.joints.length - best.pieces.length).toBeGreaterThanOrEqual(1)
}, 30000)

it('flex stands in for missing curves, so a C is possible with 24 of them', () => {
  const have = { ...emptyCounts(), straight: 24, curve: 24, flex: 32 }
  const r = generate({ taste: null, style: 'pretty', theme: 'c', have, table: { enabled: true, w: 240, h: 180 }, flexLimit: 5.7, ms: 2000, seed: 1 })
  expect(r.themed).toBe(true)
  expect(r.pieces.filter(p => p.type === 'flex' && Math.abs(p.bend ?? 0) > 1).length).toBeGreaterThanOrEqual(16)
  expect(connect(r.pieces, 0.25).open).toHaveLength(0)
  // Without flex the same curves cannot make one, and the result says so.
  expect(generate({ taste: null, style: 'pretty', theme: 'c', have: { ...have, flex: 0 }, table: { enabled: true, w: 240, h: 180 }, flexLimit: 5.7, ms: 500, seed: 1 }).themed).toBe(false)
}, 15000)
