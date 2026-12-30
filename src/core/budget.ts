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
  const spare = emptyCounts()
  for (const s of SETS) add(spare, s.parts, packs[s.id] ?? 0)
  for (const k of PIECE_TYPES) spare[k] -= miss[k]
  return { packs, spare }
}
