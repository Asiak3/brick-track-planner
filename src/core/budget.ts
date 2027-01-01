import { CONSUMES, PIECE_TYPES, SETS, emptyCounts, type Counts } from './catalog'
import type { Piece } from './geometry'

export interface Inventory { sets: Record<string, number>; loose: Counts }

export function add(into: Counts, parts: Partial<Counts>, times = 1): Counts {
  for (const k of PIECE_TYPES) into[k] += (parts[k] ?? 0) * times
  return into
}

export const used = (pieces: Pick<Piece, 'type'>[]): Counts =>
  pieces.reduce((c, p) => add(c, CONSUMES[p.type]), emptyCounts())

export const owned = (inv: Inventory): Counts =>
  SETS.reduce((c, s) => add(c, s.parts, inv.sets[s.id] ?? 0), add(emptyCounts(), inv.loose))

export function missing(need: Counts, have: Counts): Counts {
  const m = emptyCounts()
  for (const k of PIECE_TYPES) m[k] = Math.max(0, need[k] - have[k])
  return m
}

export const total = (c: Counts) => PIECE_TYPES.reduce((n, k) => n + c[k], 0)

/** Packs on the list that LEGO no longer sells (looked up in January 2027). */
export const RETIRED = ['60335', '4519', '7996', '7936', '7499', '7896', '8867']

const within = (miss: Counts, packs: Record<string, number>) => {
  const spare = emptyCounts()
  for (const s of SETS) add(spare, s.parts, packs[s.id] ?? 0)
  for (const k of PIECE_TYPES) spare[k] -= miss[k]
  return { packs, spare }
}

/** Like suggestPacks, with older track packs as well: fewest boxes, then least left over. */
export function suggestOldPacks(miss: Counts): { packs: Record<string, number>; spare: Counts } {
  const stations = Math.ceil(miss.ramp / 2), roads = Math.max(0, miss.crossing - stations), switches = Math.max(miss.switchL, miss.switchR)
  const straight = Math.max(0, miss.straight - 4 * (stations + roads)), curve = Math.max(0, miss.curve - 4 * switches), up = (n: number, per: number) => Math.max(0, Math.ceil(n / per))
  let best: { n: number; spare: number; packs: Record<string, number> } | null = null
  for (let flexes = 0; flexes <= up(miss.flex, 64); flexes++) for (let mixed = 0; mixed <= up(miss.flex - 64 * flexes, 16); mixed++) {
    const fixed = up(miss.flex - 64 * flexes - 16 * mixed, 8)
    // More of 60205 than the flex needs never beats 7896, which has the same straights and more curves.
    const rails = Math.max(up(straight - 8 * (mixed + fixed), 8), up(curve - 4 * fixed, 8))
    const packs = { '60205': fixed, '60238': switches, '60335': stations, '7936': roads, '7499': mixed, '7896': rails, '8867': flexes, '4519': miss.cross, '7996': miss.dcross }
    const n = Object.values(packs).reduce((a, b) => a + b, 0), spare = total(within(miss, packs).spare)
    if (!best || n < best.n || (n === best.n && spare < best.spare)) best = { n, spare, packs }
  }
  return within(miss, best!.packs)
}

/** Fewest packs of 60205 / 60238 / 60335 that cover what is missing. Crossings only came in retired sets. */
export function suggestPacks(miss: Counts): { packs: Record<string, number>; spare: Counts } {
  const stations = Math.max(miss.crossing, Math.ceil(miss.ramp / 2))
  const straight = Math.max(0, miss.straight - 4 * stations)
  const minSwitch = Math.max(miss.switchL, miss.switchR)
  let best = { tracks: Infinity, switches: 0 }
  for (let switches = minSwitch; switches <= minSwitch + Math.ceil(miss.curve / 4); switches++) {
    const curve = Math.max(0, miss.curve - 4 * switches)
    const tracks = Math.max(Math.ceil(straight / 8), Math.ceil(curve / 4), Math.ceil(miss.flex / 8))
    if (tracks + switches < best.tracks + best.switches) best = { tracks, switches }
  }
  const packs: Record<string, number> = { '60205': best.tracks, '60238': best.switches, '60335': stations, '4519': miss.cross, '7996': miss.dcross }
  return within(miss, packs)
}
