import { renderToStaticMarkup } from 'react-dom/server'
import { PIECE_TYPES, type Counts } from '../core/catalog'
import { layoutBounds } from '../core/geometry'
import { placeBox, tableStuds } from '../core/layout'
import type { Doc } from '../core/storage'
import type { Dict } from '../i18n'
import type { Section } from '../core/sections'
import { JointLines, PieceShape } from './PieceShape'
import { SectionMarks } from './SectionMarks'
import { RoomMeasures, RoomShape } from './RoomShape'

export function download(blob: Blob, name: string) {
  const a = document.createElement('a')
  a.href = URL.createObjectURL(blob)
  a.download = name
  a.click()
  setTimeout(() => URL.revokeObjectURL(a.href), 5000)
}
export const fileName = (name: string) => (name.trim().replace(/[\\/:*?"<>|]+/g, '-') || 'layout')

export async function exportImage(doc: Doc, need: Counts, t: Dict, sections: Section[] | null, counts: boolean, format: (n: number) => string) {
  const b = layoutBounds(doc.pieces) ?? { x0: 0, y0: 0, x1: 100, y1: 60 }
  const size = tableStuds(doc.table), m = 6
  const place = placeBox(doc.table), { room } = doc.table, edge = room && place ? 26 : 0
  if (place) { b.x0 = Math.min(b.x0, place.x0 - edge); b.y0 = Math.min(b.y0, place.y0 - edge); b.x1 = Math.max(b.x1, place.x1 + edge); b.y1 = Math.max(b.y1, place.y1 + edge) }
  const rows = PIECE_TYPES.filter(k => need[k] > 0)
  const drawW = b.x1 - b.x0, drawH = b.y1 - b.y0
  // The parts list goes to the right, with text sized relative to the drawing.
  const f = Math.max(4, Math.max(drawW, drawH) / 45), side = f * 15
  const w = drawW + side + 3 * m, h = Math.max(drawH, f * 1.7 * (rows.length + 4)) + 2 * m
  const px = Math.min(16, 4000 / Math.max(w, h)), tx = drawW + 2 * m
  const svg = renderToStaticMarkup(
    <svg xmlns="http://www.w3.org/2000/svg" viewBox={`0 0 ${w} ${h}`} width={w * px} height={h * px} fontFamily="Segoe UI, Arial, sans-serif">
      <rect width={w} height={h} fill="#fff" />
      <g transform={`translate(${m - b.x0} ${m - b.y0})`}>
        {room && <><RoomShape walls={room} floor="#cfe0c8" /><RoomMeasures walls={room} size={12} format={format} /></>}
        {doc.table.enabled && !room && <rect width={size.w} height={size.h} fill="#cfe0c8" />}
        {doc.pieces.map(p => <PieceShape key={p.id} piece={p} />)}
        <JointLines pieces={doc.pieces} />
        {sections && <SectionMarks labels={counts} sections={sections} size={6} />}
      </g>
      <text x={tx} y={m + f} fontSize={f} fontWeight="700" fill="#222b33">{doc.name}</text>
      {doc.table.enabled && !room && <text x={tx} y={m + f * 2.5} fontSize={f * 0.75} fill="#5b666f">{doc.table.w} × {doc.table.h} cm</text>}
      {rows.map((k, i) => <text key={k} x={tx} y={m + f * (4.4 + i * 1.6)} fontSize={f * 0.85} fill="#222b33">{need[k]} × {t.pieces[k]}</text>)}
    </svg>,
  )
  const canvas = await rasterise(svg, Math.round(w * px), Math.round(h * px))
  const blob = await new Promise<Blob | null>(r => canvas.toBlob(r, 'image/png'))
  if (!blob) throw new Error('toBlob failed')
  download(blob, fileName(doc.name) + '.png')
}

/** Draw SVG markup onto a canvas of the given size in pixels. */
export async function rasterise(svg: string, w: number, h: number): Promise<HTMLCanvasElement> {
  const url = URL.createObjectURL(new Blob([svg], { type: 'image/svg+xml' }))
  try {
    const img = new Image()
    img.src = url
    await img.decode()
    const canvas = document.createElement('canvas')
    canvas.width = w; canvas.height = h
    canvas.getContext('2d')!.drawImage(img, 0, 0, w, h)
    return canvas
  } finally { URL.revokeObjectURL(url) }
}
