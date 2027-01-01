import { expect, it } from 'vitest'
import { add } from './budget'
import { SETS, emptyCounts } from './catalog'
import { generate } from './generate'
import { connect } from './layout'

it('leaves room for a train between switches', () => {
  const sets: Record<string, number> = { '60337': 2, '60336': 1, '60238': 2, '60205': 2 }
  const have = SETS.reduce((c, s) => add(c, s.parts, sets[s.id] ?? 0), emptyCounts()), runs: number[] = []
  for (const seed of [1, 2, 3]) {
    const { pieces } = generate({ taste: null, style: 'pretty', theme: 'free', have, table: { enabled: true, w: 240, h: 180 }, flexLimit: 5.7, ms: 1500, seed })
    const { mate } = connect(pieces, 0.25), by = new Map(pieces.map(p => [p.id, p])), isSwitch = (id: string) => by.get(id)!.type.startsWith('switch')
    for (const p of pieces.filter(x => isSwitch(x.id))) for (const port of [0, 1, 2]) {
      let at = mate.get(`${p.id}:${port}`), n = 0
      while (at && !isSwitch(at.id)) {
        const { type } = by.get(at.id)!
        n += type === 'flex' ? 0.25 : 1
        at = mate.get(`${at.id}:${type === 'cross' || type === 'dcross' ? at.port ^ 1 : 1 - at.port}`)
      }
      if (at) runs.push(n)
    }
  }
  expect(runs.length).toBeGreaterThan(0)
  expect(runs.filter(n => n < 4).length / runs.length).toBeLessThan(0.25)
}, 20000)
