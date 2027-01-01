import { expect, it } from 'vitest'
import { PIECE_TYPES, SETS, emptyCounts, type Counts } from './catalog'
import { suggestOldPacks, suggestPacks, total } from './budget'

const boxes = (p: Record<string, number>) => Object.values(p).reduce((a, b) => a + b, 0)
/** Fewest boxes by trying everything. */
function fewest(miss: Counts, ids: string[]): number {
  const sets = ids.map(id => SETS.find(s => s.id === id)!)
  const go = (i: number, left: Counts, n: number): boolean => {
    if (!total(left)) return true
    if (!n || i === sets.length) return false
    const next = emptyCounts()
    for (const k of PIECE_TYPES) next[k] = Math.max(0, left[k] - (sets[i].parts[k] ?? 0))
    return go(i, next, n - 1) || go(i + 1, left, n)
  }
  for (let n = 0; ; n++) if (go(0, miss, n)) return n
}
it('the list covers what is missing with as few boxes as possible', () => {
  let seed = 7
  const int = (n: number) => (seed = (seed * 48271) % 2147483647) % n
  for (let i = 0; i < 60; i++) {
    const miss: Counts = { ...emptyCounts(), straight: int(30), curve: int(30), flex: int(3) ? int(20) : 0, switchL: int(3), switchR: int(2), crossing: int(2), ramp: int(3) }
    const all = suggestOldPacks(miss), now = suggestPacks(miss)
    for (const r of [all, now]) for (const k of PIECE_TYPES) expect(r.spare[k]).toBeGreaterThanOrEqual(0)
    expect(boxes(all.packs)).toBeLessThanOrEqual(boxes(now.packs))
    expect(boxes(all.packs)).toBe(fewest(miss, ['8867', '7499', '7896', '60205', '60238', '60335', '7936']))
  }
})
