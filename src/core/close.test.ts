import { describe, expect, it } from 'vitest'
import { TOOLS, emptyCounts } from './catalog'
import { autoClose, closeAll, dubins, joinableEnds } from './close'
import { transform, worldPorts } from './geometry'
import { connect, connectedIds, findOutside, findOverlaps, place, template, type Edit } from './layout'

const T = 1, table = { enabled: true, w: 240, h: 200 }
const run = (keys: string) => {
  let edit: Edit = { pieces: [], active: null }
  for (const k of keys) edit = place(edit, TOOLS.find(t => t.key === k)!, 0.1, { x: 150, y: 170 })!
  return edit
}
const plenty = { ...emptyCounts(), straight: 50, curve: 50, flex: 40 }
const close = (e: Edit, stock = plenty) => {
  const t0 = performance.now(), r = autoClose(e, { limit: 5.7, tolerance: T, table, stock })
  expect(performance.now() - t0).toBeLessThan(4000)
  if (r) {
    const c = connect(r.pieces, T)
    expect(findOverlaps(r.pieces, c).size).toBe(0)
    return { ...r, open: c.open.length }
  }
  return r
}

describe('close circuit', () => {
  it.each(['a', 'w', 'waaaa', 'wwaaaaaaaa', 'wwaaaawaaaaww', 'wdda', 'waaaadddwaaa'])('closes %s', keys => {
    const r = close(run(keys))!
    expect(r).not.toBeNull()
    expect(r.open).toBe(0)
    expect(findOutside(r.pieces, table).size).toBe(0)
  })
  it('finds the shortest completion of a circle', () => expect(close(run('a'.repeat(9)))!.added).toBe(7))
  it('stays inside the stock when it can, and says so when it cannot', () => {
    expect(close(run('a'.repeat(12)), { ...emptyCounts(), curve: 4 })).toMatchObject({ withinStock: true, added: 4 })
    expect(close(run('a'.repeat(12)), { ...emptyCounts(), curve: 1 })).toMatchObject({ withinStock: false })
  })
  it('uses flex when the ends are off the grid', () => {
    const e = run('wwaaaaaaaaww'), half = e.pieces.length - 1
    const pieces = [...e.pieces.slice(0, half), ...transform(e.pieces.slice(half), { x: 0, y: 0 }, { x: -50, y: 3 }, 0)]
    const c = connect(pieces, T), last = c.open.find(o => o.id === pieces[half].id && o.port === 0)!
    const r = close({ pieces, active: { id: last.id, port: last.port } })!
    expect(r.open).toBe(c.open.length - 2)
  })
  it('goes round an obstacle that blocks the flex', () => {
    const e = run('a'.repeat(12) + 'f'.repeat(16)), shut = close(e)!
    const spot = shut.pieces[24], wall = { id: 'wall', type: 'straight' as const, x: spot.x - 8, y: spot.y, a: 45 }
    const r = close({ ...e, pieces: [...e.pieces, wall] })
    if (r) expect(r.withinTable).toBe(findOutside(r.pieces, table).size === 0)
  })
  it('reports the table truthfully', () => {
    const e = run('a'.repeat(12) + 'f'.repeat(16)), pieces = transform(e.pieces, { x: 0, y: 0 }, { x: -108, y: 0 }, 0)
    const r = close({ ...e, pieces })
    expect(r).not.toBeNull()
    expect(r!.withinTable).toBe(findOutside(r!.pieces, table).size === 0)
  })
  it('has nothing to do on a closed layout', () => expect(close(template('oval', table))).toBeNull())
})

describe('close several ends at once', () => {
  const at = (e: Edit, x: number, y: number, a = 0) => transform(e.pieces, { x: 0, y: 0 }, { x, y }, a)
  const all = (pieces: Edit['pieces'], stock = plenty, big = { enabled: true, w: 400, h: 300 }) => {
    const r = closeAll({ pieces, active: null }, { limit: 5.7, tolerance: T, table: big, stock })
    if (!r) return r
    const c = connect(r.pieces, T)
    expect(findOverlaps(r.pieces, c).size).toBe(0)
    expect(r.withinTable).toBe(findOutside(r.pieces, big).size === 0)
    expect(r.left).toBe(joinableEnds(r.pieces, c).length)
    return { ...r, lines: connectedIds(r.pieces, c, r.pieces[0].id).size === r.pieces.length ? 1 : 2 }
  }
  it('joins two separate lines into one circuit', () => {
    const r = all([...at(run('wwww'), 0, 0), ...at(run('wwww'), 0, -80)])!
    expect(r).toMatchObject({ joined: 2, left: 0, lines: 1, withinStock: true, withinTable: true })
    // 80 studs is two curve radii: no flex needed.
    expect(r.pieces.some(p => p.type === 'flex')).toBe(false)
  })
  it('adjusts the length with single flex segments, not with whole flex curves', () => {
    const r = all([...at(run('wwww'), 0, 0), ...at(run('wwww'), 0, -100)])!
    expect(r).toMatchObject({ joined: 2, lines: 1 })
    expect(r.pieces.filter(p => p.type === 'flex').length).toBeLessThanOrEqual(4)
  })
  it('prefers one circuit over two separate ones', () => {
    const r = all([...at(run('wwww'), 0, 0), ...at(run('wwwa'), 13, -93)])!
    expect(r.left).toBe(0)
    expect(r.lines).toBe(1)
  })
  it('leaves one end open when their number is odd', () => {
    const r = all(run('wwqwaaaaaaaaww').pieces)!
    expect(r).toMatchObject({ joined: 1, left: 1 })
  })
  it('shares the stock between the joins', () => {
    const pieces = [...at(run('wwww'), 0, 0), ...at(run('wwww'), 0, -80)]
    expect(all(pieces, { ...plenty, curve: 16 })!.withinStock).toBe(true)
    expect(all(pieces, { ...emptyCounts(), curve: 9 })!.withinStock).toBe(false)
  })
  it('has nothing to do without two free ends', () => expect(all(template('oval', table).pieces)).toBeNull())
})

it('uses few flex segments: curves and straights do the rest', () => {
  const e = run('wwaaaaaaaa'), moved = transform(e.pieces.slice(5), { x: 0, y: 0 }, { x: 18, y: -30 }, 0)
  const pieces = [...e.pieces.slice(0, 5), ...moved], end = { id: pieces[4].id, port: 0 }
  const c = connect(pieces, T), from = c.open.find(o => o.id === end.id)!, to = c.open.filter(o => o.id === moved[0].id)[0]
  // A tight S: one curve and a few segments, if they may bend 8°.
  const shut = (limit: number) => autoClose({ pieces, active: from }, { limit, tolerance: T, table, stock: plenty, target: to })!
  // Real flex needs the whole length for it, and some of the joint slack.
  expect(connect(shut(5.7).pieces, T).open.length).toBe(c.open.length - 2)
  const r = shut(8)
  const added = r.pieces.slice(pieces.length)
  expect(connect(r.pieces, T).open.length).toBe(c.open.length - 2)
  expect(added.filter(p => p.type === 'flex').length).toBeLessThanOrEqual(5)
  expect(added.some(p => p.type === 'curve')).toBe(true)
})

it('estimates the rest of a run correctly from every piece on it', () => {
  for (const keys of ['aaaawfaaaa', 'ddddwwdddd', 'aaddwaad']) {
    const pieces = run(keys).pieces, goal = worldPorts(pieces.at(-1)!)[keys.at(-1) === 'd' ? 1 : 0]
    pieces.forEach((p, i) => {
      const out = worldPorts(p)[keys[i] === 'a' ? 0 : 1], rest = [...keys.slice(i + 1)].reduce((s, k) => s + (k === 'w' ? 16 : k === 'f' ? 4 : 15.71), 0)
      expect(dubins(out, goal)).toBeLessThanOrEqual(rest + 0.1)
    })
  }
})
