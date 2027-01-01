import { describe, expect, it } from 'vitest'
import { TOOLS } from './catalog'
import { closeWithFlex } from './flex'
import { transform } from './geometry'
import { connect, findOutside, findOverlaps, place, type Edit } from './layout'

const T = 1 // the app's default
const run = (keys: string, edit: Edit = { pieces: [], active: null }) => {
  for (const k of keys) edit = place(edit, TOOLS.find(t => t.key === k)!, T, { x: 0, y: 0 })!
  return edit
}
const o = { limit: 5.7, tolerance: T }
const closed = (e: Edit | null) => {
  expect(e).not.toBeNull()
  const c = connect(e!.pieces, T)
  expect(Math.max(...c.joints.map(j => j.gap))).toBeLessThanOrEqual(T)
  for (const p of e!.pieces) expect(Math.abs(p.bend ?? 0)).toBeLessThanOrEqual(5.701)
  return c.open.length
}

describe('closing with flex', () => {
  it('bends straight flex into the missing part of a circle', () => {
    // 12 curves leave a quarter turn: 63 studs of arc, so 16 segments.
    expect(closed(closeWithFlex(run('a'.repeat(12) + 'f'.repeat(16)), o))).toBe(0)
  })
  it('uses the joint slack only when there is no good fit', () => {
    const gap = (e: Edit | null) => Math.max(...connect(e!.pieces, T).joints.map(j => j.gap))
    expect(gap(closeWithFlex(run('a'.repeat(6) + 'f'.repeat(16) + 'a'.repeat(6)), o))).toBeLessThanOrEqual(0.5)
    expect(closeWithFlex(run('a'.repeat(12) + 'f'.repeat(16)), { ...o, tolerance: 0.5 })).toBeNull()
  })
  it('works when the flex is in the middle, carrying the track behind it', () => {
    expect(closed(closeWithFlex(run('a'.repeat(6) + 'f'.repeat(16) + 'a'.repeat(6)), o))).toBe(0)
  })
  it('adds spare flex when there is none to bend', () => {
    const r = closeWithFlex(run('a'.repeat(14)), { ...o, spare: 12 })
    expect(closed(r)).toBe(0)
    expect(r!.added).toBeLessThanOrEqual(9)
  })
  it('joins a separate, slightly misaligned line', () => {
    const a = run('wffffffff'), b = transform(run('w').pieces, { x: 0, y: 0 }, { x: 47.8, y: 3 }, 5)
    expect(closed(closeWithFlex({ ...a, pieces: [...a.pieces, ...b] }, o))).toBe(2)
  })
  it('bends the other line when only that one has flex', () => {
    const a = run('w'), b = transform(run('ffffffffw').pieces, { x: 0, y: 0 }, { x: 15.8, y: 2 }, 0)
    expect(closed(closeWithFlex({ ...a, pieces: [...a.pieces, ...b] }, o))).toBe(2)
  })
  it('does not bend flex onto other track or off the table', () => {
    const e = run('a'.repeat(12) + 'f'.repeat(16)), shut = closeWithFlex(e, o)!
    const spot = shut.pieces[24]
    const wall = { id: 'wall', type: 'straight' as const, x: spot.x - 8, y: spot.y, a: 45 }
    expect(findOverlaps([...shut.pieces, wall], connect([...shut.pieces, wall], T)).size).toBeGreaterThan(0)
    expect(findOverlaps([...e.pieces, wall], connect([...e.pieces, wall], T)).size).toBe(0)
    expect(closeWithFlex({ ...e, pieces: [...e.pieces, wall] }, o)).toBeNull()
    // Slide everything so that only the closed shape crosses the table's left edge.
    const table = { enabled: true, w: 400, h: 400 }
    const x0 = Math.min(...shut.pieces.map(p => p.x)), left = transform(e.pieces, { x: 0, y: 0 }, { x: -x0 - 1, y: 200 }, 0)
    const moved = { ...e, pieces: left }
    expect(closeWithFlex(moved, o)).not.toBeNull()
    const before = findOutside(left, table), r = closeWithFlex(moved, { ...o, table })
    if (r) expect([...findOutside(r.pieces, table)].every(id => before.has(id))).toBe(true)
  })
  it('refuses the impossible and never opens a closed loop', () => {
    expect(closeWithFlex(run('wwwfffw'), o)).toBeNull()
    expect(closeWithFlex(run('a'.repeat(12)), o)).toBeNull()
  })
})
