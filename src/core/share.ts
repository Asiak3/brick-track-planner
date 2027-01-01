// A layout inside a link. It travels after the "#", which browsers never send to a server.
import { PIECE_TYPES } from './catalog'
import { parseDoc, type Doc } from './storage'

type Shared = Pick<Doc, 'name' | 'pieces' | 'table' | 'room' | 'inRoom'>
const MARK = '#d='
/** Far more than any layout needs; stops a small link from unpacking into something huge. */
const MAX_BYTES = 2e6
const THINGS = [undefined, 'box', 'round'] as const

/** Differences between neighbours are small numbers, which compress well. Steps of 1/1000 stud. */
const pack = (list: number[]) => { let was = 0; return list.map(v => { const n = Math.round(v * 1000), d = n - was; was = n; return d }) }
const unpack = (list: unknown) => { let sum = 0; return (Array.isArray(list) ? list : []).map(d => (sum += Number(d)) / 1000) }

/** Version 1. Piece types are stored by their place in PIECE_TYPES: only ever add new ones at its end. */
export function toCompact({ name, pieces, table, room, inRoom }: Shared): string {
  return JSON.stringify([1, name, [table.enabled ? 1 : 0, table.w, table.h, inRoom ? 1 : 0],
    pieces.map(p => PIECE_TYPES.indexOf(p.type)), pack(pieces.map(p => p.x)), pack(pieces.map(p => p.y)), pack(pieces.map(p => p.a)), pieces.filter(p => p.type === 'flex').map(p => Math.round((p.bend ?? 0) * 1000) / 1000),
    room.map(w => [w.closed ? 1 : 0, pack(w.points.map(p => p.x)), pack(w.points.map(p => p.y)), ...(w.thing ? [THINGS.indexOf(w.thing), w.name ?? ''] : [])])])
}
export function fromCompact(text: string): Doc | null {
  let raw: unknown
  try { raw = JSON.parse(text) } catch { return null }
  if (!Array.isArray(raw) || raw[0] !== 1 || ![raw[2], raw[3], raw[7], raw[8]].every(Array.isArray)) return null
  const [, name, [enabled, w, h, inRoom], types, , , , bends, room] = raw, [xs, ys, as] = raw.slice(4, 7).map(unpack)
  let flex = 0
  return parseDoc({
    name, table: { enabled: !!enabled, w, h }, inRoom: !!inRoom,
    pieces: types.map((n: number, i: number) => { const type = PIECE_TYPES[n]; return { type, x: xs[i], y: ys[i], a: as[i], ...(type === 'flex' ? { bend: bends[flex++] } : {}) } }),
    room: room.map((v: unknown) => { const q = Array.isArray(v) ? v : [], x = unpack(q[1]), y = unpack(q[2]); return { closed: !!q[0], points: x.map((n, i) => ({ x: n, y: y[i] })), thing: THINGS[q[3]], name: q[4] } }),
  })
}

async function through(bytes: Uint8Array<ArrayBuffer>, by: CompressionStream | DecompressionStream): Promise<Uint8Array<ArrayBuffer>> {
  const reader = new Blob([bytes]).stream().pipeThrough(by).getReader(), parts: Uint8Array<ArrayBuffer>[] = []
  let size = 0
  for (;;) {
    const { done, value } = await reader.read()
    if (done) break
    if ((size += value.length) > MAX_BYTES) { void reader.cancel(); throw new Error('too large') }
    parts.push(value as Uint8Array<ArrayBuffer>)
  }
  return new Uint8Array(await new Blob(parts).arrayBuffer())
}

/** The part of the link that holds the layout. */
export async function toHash(doc: Shared): Promise<string> {
  const bytes = await through(new TextEncoder().encode(toCompact(doc)), new CompressionStream('deflate-raw'))
  let s = ''
  for (const b of bytes) s += String.fromCharCode(b)
  return MARK + btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
}
export const isShared = (hash: string) => hash.startsWith(MARK)
/** Null when the link is damaged. */
export async function fromHash(hash: string): Promise<Doc | null> {
  try {
    const s = atob(hash.slice(MARK.length).replace(/-/g, '+').replace(/_/g, '/'))
    return fromCompact(new TextDecoder().decode(await through(Uint8Array.from(s, c => c.charCodeAt(0)), new DecompressionStream('deflate-raw'))))
  } catch { return null }
}
