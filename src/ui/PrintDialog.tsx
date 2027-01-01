import { useEffect, useMemo, useRef, useState } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { CM_PER_STUD, PIECE_TYPES, type Counts } from '../core/catalog'
import { total } from '../core/budget'
import { layoutBounds } from '../core/geometry'
import { tableStuds } from '../core/layout'
import { jpegToPdf } from '../core/pdf'
import { MEASURE, layOut, type Turn } from '../core/sheet'
import type { Doc } from '../core/storage'
import type { Dict, Lang } from '../i18n'
import type { Section } from '../core/sections'
import { JointLines, PieceShape } from './PieceShape'
import { SectionMarks } from './SectionMarks'
import { RoomMeasures, RoomShape } from './RoomShape'
import { download, fileName, rasterise } from './exportImage'

interface Options { turn: Turn; list: boolean; table: boolean; sections: boolean }
interface Source { doc: Doc; need: Counts; t: Dict; lang: Lang; sections: Section[]; counts: boolean }

const FONT = 'Segoe UI, Arial, sans-serif', TITLE = 4.6, SMALL = 2.9, ROW = 3.3, PAD = 2.6
let pen: CanvasRenderingContext2D | null | undefined
/** Width of a text in mm. */
function wide(text: string, size: number, bold = false): number {
  pen ??= document.createElement('canvas').getContext('2d')
  if (!pen) return text.length * size * 0.6
  pen.font = `${bold ? 700 : 400} 100px ${FONT}`
  return (pen.measureText(text).width * size) / 100
}
/** Break a name into lines no wider than `max`; three at most. */
function wrap(text: string, max: number): string[] {
  const lines: string[] = []
  for (const word of text.split(/\s+/).filter(Boolean).flatMap(w => (wide(w, TITLE, true) > max ? w.match(/.{1,12}/gu)! : [w]))) {
    const joined = lines.length ? `${lines.at(-1)} ${word}` : word
    if (lines.length && wide(joined, TITLE, true) <= max) lines[lines.length - 1] = joined
    else lines.push(word)
  }
  return lines.length > 3 ? [...lines.slice(0, 2), `${lines[2]}…`] : lines
}

/** One framed block of text: some of title with facts, parts list, and scale. */
interface Block { w: number; h: number; title: string[]; facts: string[]; rows: [number, string][]; cols: number; colW: number; scale: boolean }
const SCALE_H = 4.6
function block(name: string, facts: string[], rows: [number, string][], cols: number, scale: boolean): Block {
  const colW = Math.max(0, ...rows.map(([n, text]) => wide(`${n} × `, ROW, true) + wide(text, ROW))) + 4
  const inner = Math.max(rows.length ? cols * colW - 4 : 0, name ? 34 : 0, scale ? 27 + 12 + wide('Brick Track Planner', 1.9) : 0, ...facts.map(f => wide(f, SMALL)))
  const title = wrap(name, inner)
  const w = Math.max(inner, ...title.map(l => wide(l, TITLE, true))) + 2 * PAD
  const h = 2 * PAD + title.length * TITLE * 1.15 + facts.length * SMALL * 1.4 + (rows.length ? 1 + Math.ceil(rows.length / cols) * ROW * 1.35 : 0) + (scale ? SCALE_H : 0)
  return { w, h, title, facts, rows, cols, colW, scale }
}

function plan({ doc, need, t, lang }: Source, o: Options) {
  const nf = new Intl.NumberFormat(lang, { maximumFractionDigits: 0 }), size = layoutBounds(doc.pieces)!, cm = (v: number) => nf.format(v * CM_PER_STUD)
  const facts = [`${cm(size.x1 - size.x0)} × ${cm(size.y1 - size.y0)} cm · ${t.partsList}: ${total(need)}`,
    ...(o.table && doc.table.enabled && !doc.table.room ? [`${t.table}: ${doc.table.w} × ${doc.table.h} cm`] : [])]
  const rows = o.list ? PIECE_TYPES.filter(k => need[k] > 0).map(k => [need[k], t.pieces[k]] as [number, string]) : []
  const cols = [...new Set([1, 2, 3, 4, rows.length].filter(n => n <= Math.max(1, rows.length)))]
  // All text together in several shapes; or the list apart from the title, for narrow gaps.
  const sets = [...cols.map(n => [block(doc.name, facts, rows, n, true)]), ...(rows.length ? cols.map(n => [block('', [], rows, n, false), block(doc.name, facts, [], 1, true)]) : [])]
  const sheet = layOut(doc.pieces, doc.table, o.table, sets, o.turn)
  return { sheet, blocks: sets[sheet.set] }
}
type Plan = ReturnType<typeof plan>

function TextBlock({ v, x, y, s }: { v: Block; x: number; y: number; /** mm per stud. */ s: number }) {
  // A bar of 10 to 100 cm shows the scale.
  const mm = s / CM_PER_STUD, bar = [100, 50, 20, 10].find(n => n * mm <= 27) ?? 10
  const factsY = PAD + v.title.length * TITLE * 1.15, rowsY = factsY + v.facts.length * SMALL * 1.4 + (v.title.length ? 1 : 0), foot = v.h - PAD
  return <g className="print-box" transform={`translate(${x} ${y})`}>
    <rect width={v.w} height={v.h} rx={1.2} fill="#fff" stroke="#59636b" strokeWidth={0.3} />
    {v.title.map((l, i) => <text key={i} x={PAD} y={PAD + TITLE * (0.85 + 1.15 * i)} fontSize={TITLE} fontWeight="700">{l}</text>)}
    {v.facts.map((l, i) => <text key={i} x={PAD} y={factsY + SMALL * (1 + 1.4 * i)} fontSize={SMALL} fill="#5b666f">{l}</text>)}
    {v.rows.map(([n, text], i) => <text key={text} x={PAD + (i % v.cols) * v.colW} y={rowsY + ROW * (1 + 1.35 * Math.floor(i / v.cols))} fontSize={ROW}><tspan fontWeight="700">{n} ×</tspan> {text}</text>)}
    {v.scale && <>
      <path d={`M${PAD} ${foot - 1.2}v1.2h${bar * mm}v-1.2`} fill="none" stroke="#222b33" strokeWidth={0.35} />
      <text x={PAD + bar * mm + 1.5} y={foot} fontSize={2.6}>{bar} cm</text>
      <text x={v.w - PAD} y={foot} fontSize={1.9} textAnchor="end" fill="#7b868e">Brick Track Planner</text>
    </>}
  </g>
}

/** The printed page, drawn in millimetres. White background, to save ink. */
function Page({ doc, lang, sections, counts, o, plan: { sheet, blocks } }: Source & { o: Options; plan: Plan }) {
  const { w, h, s, dx, dy } = sheet, table = tableStuds(doc.table), nf = new Intl.NumberFormat(lang, { maximumFractionDigits: 1 })
  return (
    <svg xmlns="http://www.w3.org/2000/svg" viewBox={`0 0 ${w} ${h}`} width={`${w}mm`} height={`${h}mm`} fontFamily={FONT} fill="#222b33">
      <rect width={w} height={h} fill="#fff" />
      <g transform={`translate(${dx} ${dy}) scale(${s})`}>
        {o.table && doc.table.room && <><RoomShape walls={doc.table.room} floor="#f4f7f2" /><RoomMeasures walls={doc.table.room} size={MEASURE / s} format={v => nf.format(v)} /></>}
        {o.table && doc.table.enabled && !doc.table.room && <rect width={table.w} height={table.h} fill="#f4f7f2" stroke="#8a6b48" strokeWidth={0.5 / s} />}
        {doc.pieces.map(p => <PieceShape key={p.id} piece={p} />)}
        <JointLines pieces={doc.pieces} />
        {o.sections && <SectionMarks labels={counts} sections={sections} size={Math.min(8, 4 / s)} />}
      </g>
      {blocks.map((v, i) => <TextBlock key={i} v={v} s={s} {...sheet.boxes[i]} />)}
    </svg>
  )
}

/** Print through a hidden frame, so that only the page is printed and at the right paper size. */
function printPage(svg: string, w: number, h: number) {
  const frame = document.createElement('iframe')
  frame.className = 'print-frame'
  frame.srcdoc = `<!doctype html><title>${document.title}</title><style>@page{size:${w}mm ${h}mm;margin:0}html,body{margin:0}svg{display:block;width:${w}mm;height:${h - 0.5}mm}*{print-color-adjust:exact;-webkit-print-color-adjust:exact}</style>${svg}`
  document.querySelectorAll('.print-frame').forEach(f => f.remove())
  frame.onload = () => { frame.contentWindow!.focus(); frame.contentWindow!.print() }
  document.body.append(frame)
}

export function PrintDialog({ onClose, onError, ...src }: Source & { onClose: () => void; onError: () => void }) {
  const { t, doc } = src
  const [o, setO] = useState<Options>({ turn: 'auto', list: true, table: true, sections: true })
  const [busy, setBusy] = useState(false)
  const ref = useRef<HTMLDialogElement>(null)
  useEffect(() => { ref.current!.showModal() }, [])
  const { need, lang } = src
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const fitted = useMemo(() => plan(src, o), [doc.pieces, doc.table, doc.name, need, t, lang, o]), page = fitted.sheet, markup = () => renderToStaticMarkup(<Page {...src} o={o} plan={fitted} />)
  const pdf = async () => {
    setBusy(true)
    try {
      const scale = 300 / 25.4 // 300 dpi
      const canvas = await rasterise(markup(), Math.round(page.w * scale), Math.round(page.h * scale))
      const blob = await new Promise<Blob | null>(r => canvas.toBlob(r, 'image/jpeg', 0.93))
      if (!blob) throw new Error('toBlob failed')
      download(jpegToPdf(new Uint8Array(await blob.arrayBuffer()), { w: canvas.width, h: canvas.height }, page), fileName(doc.name) + '.pdf')
    } catch { onError() }
    setBusy(false)
  }
  return (
    <dialog ref={ref} className="print-dialog" aria-label={t.print} onClose={onClose}>
      <div className="print-preview"><Page {...src} o={o} plan={fitted} /></div>
      <form method="dialog">
        <h2>{t.print}</h2>
        <label>{t.orientation}<select value={o.turn} onChange={e => setO({ ...o, turn: e.target.value as Options['turn'] })}>
          <option value="auto">{t.auto}</option><option value="landscape">{t.landscape}</option><option value="portrait">{t.portrait}</option></select></label>
        <label className="check"><input type="checkbox" checked={o.list} onChange={e => setO({ ...o, list: e.target.checked })} />{t.printList}</label>
        <label className="check"><input type="checkbox" checked={o.sections} onChange={e => setO({ ...o, sections: e.target.checked })} />{t.sections}</label>
        {doc.table.enabled && <label className="check"><input type="checkbox" checked={o.table} onChange={e => setO({ ...o, table: e.target.checked })} />{doc.table.room ? t.printRoom : t.printTable}</label>}
        <button type="button" className="btn primary" onClick={() => printPage(markup(), page.w, page.h)}>{t.print}</button>
        <button type="button" className="btn" disabled={busy} onClick={pdf}>{t.exportPdf}</button>
        <button className="btn">{t.close}</button>
      </form>
    </dialog>
  )
}
