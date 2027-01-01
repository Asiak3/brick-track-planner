import { FLEX_BEND, PIECE_TYPES, SETS, emptyCounts } from './catalog'
import type { Inventory } from './budget'
import { ASPECTS, MAX_RATINGS, TRAITS, TYPICAL, type Marks, type Rating, type Traits } from './taste'
import { THEMES, type Style, type Theme } from './themes'
import type { Piece } from './geometry'
import { newId, template, type Table } from './layout'
import { THING_POINTS, type Wall } from './room'

/** Kept with an unedited generated circuit, so that it can be rated. */
export interface Generated { id: string; theme: Theme; traits: Traits }
export interface Doc { id: string; name: string; pieces: Piece[]; table: Table; /** Walls of the room; used instead of the table when `inRoom`. */ room: Wall[]; inRoom: boolean; generated?: Generated }
/** Magnets while drawing walls: angle step in degrees and length step in cm (0 is free), and corners and middles of walls. */
export interface RoomSettings { angle: number; grid: number; objects: boolean }
/** Outline for generated circuits; 'any' draws one each time. */
export const SHAPES = ['any', ...THEMES] as const
export type Shape = (typeof SHAPES)[number]
export const MODES = ['stock', 'budget', 'consume'] as const
export type Mode = (typeof MODES)[number]
export interface Settings { tolerance: number; flexLimit: number; /** The default bend that these settings were saved with. */ flexDefault: number; mode: Mode; deduct: boolean; autoFlex: boolean; style: Style; shape: Shape; useTaste: boolean; /** Show runs of equal pieces with their count. */ sections: boolean; /** Number of pieces on each run. */ counts: boolean; /** Also suggest older track packs, second-hand. */ oldPacks: boolean; room: RoomSettings }
export interface Saved { docs: Doc[]; current: string; inventory: Inventory; settings: Settings; lang: string | null; ratings: Rating[] }

const KEY = 'brick-track-planner:v1'
export const TABLE_MIN = 40, TABLE_MAX = 2000
const DEFAULT_TABLE: Table = { enabled: true, w: 200, h: 160 }

const num = (v: unknown, fallback: number, min: number, max: number) =>
  typeof v === 'number' && Number.isFinite(v) ? Math.min(max, Math.max(min, v)) : fallback
const rec = (v: unknown): Record<string, unknown> => (v && typeof v === 'object' ? (v as Record<string, unknown>) : {})

export const newDoc = (name: string): Doc => ({ id: newId(), name, pieces: [], table: { ...DEFAULT_TABLE }, room: [], inRoom: false })

function parseRoom(raw: unknown): Wall[] {
  if (!Array.isArray(raw)) return []
  let left = 2000
  return raw.slice(0, 500).flatMap(item => {
    const w = rec(item), list = Array.isArray(w.points) ? w.points : []
    const points = list.slice(0, left).map(rec).filter(p => [p.x, p.y].every(v => typeof v === 'number' && Number.isFinite(v) && Math.abs(v) < 1e5)).map(p => ({ x: p.x as number, y: p.y as number }))
    left -= points.length
    const thing = (['box', 'round'] as const).find(k => k === w.thing && points.length === THING_POINTS[k])
    if (thing) return [{ points, closed: true, thing, ...(typeof w.name === 'string' && w.name ? { name: w.name.slice(0, 40) } : {}) }]
    return points.length > 1 ? [{ points, closed: w.closed === true && points.length > 2 }] : []
  })
}

function parseGenerated(raw: unknown): Generated | undefined {
  const g = rec(raw), t = rec(g.traits), theme = THEMES.find(x => x === g.theme)
  if (typeof g.id !== 'string' || !theme || !TRAITS.some(k => typeof t[k] === 'number')) return undefined
  // A trait added later is unknown for older circuits: take the usual value, which teaches nothing.
  return { id: g.id.slice(0, 40), theme, traits: Object.fromEntries(TRAITS.map(k => [k, num(t[k], TYPICAL[k], 0, 2)])) as Traits }
}

/** Files and saved data are untrusted: rebuild a clean document or return null. */
export function parseDoc(raw: unknown): Doc | null {
  const d = rec(raw)
  if (!Array.isArray(d.pieces) || d.pieces.length > 5000) return null
  const pieces: Piece[] = []
  for (const item of d.pieces) {
    const p = rec(item)
    const type = PIECE_TYPES.find(t => t === p.type)
    if (!type || ![p.x, p.y, p.a].every(v => typeof v === 'number' && Number.isFinite(v) && Math.abs(v) < 1e5)) return null
    const piece: Piece = { id: newId(), type, x: p.x as number, y: p.y as number, a: p.a as number }
    if (type === 'flex') piece.bend = num(p.bend, 0, -20, 20)
    pieces.push(piece)
  }
  const t = rec(d.table)
  return {
    id: newId(), name: typeof d.name === 'string' ? d.name.slice(0, 80) : '', pieces,
    table: { enabled: t.enabled !== false, w: num(t.w, 200, TABLE_MIN, TABLE_MAX), h: num(t.h, 160, TABLE_MIN, TABLE_MAX) },
    room: parseRoom(d.room), inRoom: d.inRoom === true,
  }
}

export function load(untitled: string): Saved {
  let raw: Record<string, unknown> = {}, text: string | null = null
  try { text = localStorage.getItem(KEY); raw = rec(JSON.parse(text ?? '{}')) } catch { /* unreadable: start fresh */ }
  const list = Array.isArray(raw.docs) ? raw.docs : []
  const docs = list.flatMap((d): Doc[] => { const p = parseDoc(d); return p ? [{ ...p, id: String(rec(d).id), generated: parseGenerated(rec(d).generated) }] : [] })
  // The very first visit starts with an example instead of an empty table.
  if (!docs.length) docs.push(text === null ? { ...newDoc(untitled), pieces: template('oval', DEFAULT_TABLE).pieces } : newDoc(untitled))
  const inv = rec(raw.inventory), sets = rec(inv.sets), loose = rec(inv.loose), s = rec(raw.settings)
  const inventory: Inventory = { sets: {}, loose: emptyCounts() }
  if (raw.inventory) {
    for (const x of SETS) inventory.sets[x.id] = Math.floor(num(sets[x.id], 0, 0, 999))
    for (const k of PIECE_TYPES) inventory.loose[k] = Math.floor(num(loose[k], 0, 0, 9999))
  } else inventory.sets = { '60205': 1, '60238': 1, '60335': 1, '60337': 1 }
  return {
    docs, current: docs.some(d => d.id === raw.current) ? String(raw.current) : docs[0].id, inventory,
    settings: {
      tolerance: num(s.tolerance, 1, 0.1, 2), // 8° was the default at first, which real flex track cannot do. Chosen later on, it stays.
      flexLimit: s.flexLimit === 8 && s.flexDefault === undefined ? FLEX_BEND : num(s.flexLimit, FLEX_BEND, 0, 20), flexDefault: FLEX_BEND,
      mode: MODES.find(m => m === s.mode) ?? 'stock', deduct: s.deduct !== false, autoFlex: s.autoFlex !== false, style: s.style === 'most' ? 'most' : 'pretty', shape: SHAPES.find(x => x === s.shape) ?? 'any', useTaste: s.useTaste !== false, sections: s.sections !== false, counts: s.counts !== false, oldPacks: s.oldPacks === true,
      room: { angle: num(rec(s.room).angle, 45, 0, 90), grid: num(rec(s.room).grid, 5, 0, 100), objects: rec(s.room).objects !== false },
    },
    ratings: (Array.isArray(raw.ratings) ? raw.ratings : []).flatMap(x => {
      // Older ratings had one mark for everything.
      const g = parseGenerated(x), old = rec(x).stars, raw = rec(rec(x).marks), marks: Marks = {}
      for (const k of ASPECTS) { const v = raw[k] ?? old; if (typeof v === 'number' && v >= 1 && v <= 5) marks[k] = Math.round(v) }
      return g && Object.keys(marks).length ? [{ ...g, marks }] : []
    }).slice(-MAX_RATINGS),
    lang: typeof raw.lang === 'string' ? raw.lang : null,
  }
}

export function save(data: Saved): boolean {
  try { localStorage.setItem(KEY, JSON.stringify(data)); return true } catch { return false }
}
