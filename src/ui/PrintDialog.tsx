import { useEffect, useRef, useState } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { CM_PER_STUD, PIECE_TYPES, type Counts } from '../core/catalog'
import { total } from '../core/budget'
import { layoutBounds } from '../core/geometry'
import { placeBox, tableStuds } from '../core/layout'
import { jpegToPdf } from '../core/pdf'
import type { Doc } from '../core/storage'
import type { Dict, Lang } from '../i18n'
import type { Section } from '../core/sections'
import { JointLines, PieceShape } from './PieceShape'
import { SectionMarks } from './SectionMarks'
import { RoomMeasures, RoomShape } from './RoomShape'
import { download, fileName, rasterise } from './exportImage'

const PAPERS = { A4: [210, 297], A3: [297, 420], Letter: [215.9, 279.4] } as const
type Paper = keyof typeof PAPERS
interface Options { paper: Paper; turn: 'auto' | 'landscape' | 'portrait'; list: boolean; table: boolean; sections: boolean }
interface Source { doc: Doc; need: Counts; t: Dict; lang: Lang; sections: Section[]; counts: boolean }

/** Page size in mm. 'auto' follows the shape of the drawing. */
function pageSize(o: Options, doc: Doc) {
  const [short, long] = PAPERS[o.paper], b = area(o, doc)
  const wide = o.turn === 'auto' ? b.x1 - b.x0 >= b.y1 - b.y0 : o.turn === 'landscape'
  return wide ? { w: long, h: short } : { w: short, h: long }
}
function area(o: Options, doc: Doc) {
  const b = layoutBounds(doc.pieces)!, s = placeBox(doc.table), e = doc.table.room ? 28 : 0
  return o.table && s ? { x0: Math.min(b.x0, s.x0 - e), y0: Math.min(b.y0, s.y0 - e), x1: Math.max(b.x1, s.x1 + e), y1: Math.max(b.y1, s.y1 + e) } : b
}

/** The printed page, drawn in millimetres. White background, to save ink. */
function Page({ doc, need, t, lang, sections, counts, o }: Source & { o: Options }) {
  const { w, h } = pageSize(o, doc), m = 12, b = area(o, doc), table = tableStuds(doc.table)
  const nf = new Intl.NumberFormat(lang, { maximumFractionDigits: 1 })
  const rows = PIECE_TYPES.filter(k => need[k] > 0), size = layoutBounds(doc.pieces)!
  const cols = w > h ? 4 : 3, lines = Math.ceil(rows.length / cols), listH = o.list ? 9 + lines * 6 : 0
  const top = m + 15, boxW = w - 2 * m, boxH = h - top - m - 6 - listH
  const s = Math.min(boxW / (b.x1 - b.x0), boxH / (b.y1 - b.y0))
  const dx = m + (boxW - (b.x1 - b.x0) * s) / 2 - b.x0 * s, dy = top + (boxH - (b.y1 - b.y0) * s) / 2 - b.y0 * s
  const facts = [
    `${t.size}: ${nf.format((size.x1 - size.x0) * CM_PER_STUD)} × ${nf.format((size.y1 - size.y0) * CM_PER_STUD)} cm`,
    ...(o.table && doc.table.enabled && !doc.table.room ? [`${t.table}: ${doc.table.w} × ${doc.table.h} cm`] : []),
    `${t.partsList}: ${total(need)}`,
  ]
  // A bar of 10 or 50 cm shows the scale whatever the paper.
  const bar = 50 * (s / CM_PER_STUD) > boxW / 3 ? 10 : 50, barW = bar * (s / CM_PER_STUD), listY = h - m - 6 - listH + 7
  const name = doc.name.length > 48 ? `${doc.name.slice(0, 47)}…` : doc.name
  return (
    <svg xmlns="http://www.w3.org/2000/svg" viewBox={`0 0 ${w} ${h}`} width={`${w}mm`} height={`${h}mm`} fontFamily="Segoe UI, Arial, sans-serif" fill="#222b33">
      <rect width={w} height={h} fill="#fff" />
      <text x={m} y={m + 5} fontSize={6.5} fontWeight="700">{name}</text>
      <text x={m} y={m + 11} fontSize={3.6} fill="#5b666f">{facts.join('   ·   ')}</text>
      <g transform={`translate(${dx} ${dy}) scale(${s})`}>
        {o.table && doc.table.room && <><RoomShape walls={doc.table.room} floor="#f4f7f2" /><RoomMeasures walls={doc.table.room} size={Math.min(14, 3.4 / s)} format={v => nf.format(v)} /></>}
        {o.table && doc.table.enabled && !doc.table.room && <rect width={table.w} height={table.h} fill="#f4f7f2" stroke="#8a6b48" strokeWidth={0.5 / s} />}
        {doc.pieces.map(p => <PieceShape key={p.id} piece={p} />)}
        <JointLines pieces={doc.pieces} />
        {o.sections && <SectionMarks labels={counts} sections={sections} size={Math.min(8, 4 / s)} />}
      </g>
      {o.list && <g>
        <path d={`M${m} ${listY - 5}H${w - m}`} stroke="#c6cdd2" strokeWidth={0.3} />
        {rows.map((k, i) => <text key={k} x={m + (i % cols) * (boxW / cols)} y={listY + 2 + Math.floor(i / cols) * 6} fontSize={3.9}>
          <tspan fontWeight="700">{need[k]} ×</tspan> {t.pieces[k]}</text>)}
      </g>}
      <path d={`M${m} ${h - m - 1.5}v1.5h${barW}v-1.5`} fill="none" stroke="#222b33" strokeWidth={0.4} />
      <text x={m + barW + 2} y={h - m} fontSize={3.2}>{bar} cm</text>
      <text x={w - m} y={h - m} fontSize={2.4} textAnchor="end" fill="#7b868e">Brick Track Planner</text>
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
  const [o, setO] = useState<Options>({ paper: 'A4', turn: 'auto', list: true, table: true, sections: true })
  const [busy, setBusy] = useState(false)
  const ref = useRef<HTMLDialogElement>(null)
  useEffect(() => { ref.current!.showModal() }, [])
  const page = pageSize(o, doc), markup = () => renderToStaticMarkup(<Page {...src} o={o} />)
  const pdf = async () => {
    setBusy(true)
    try {
      // 300 dpi, or a little less on large paper.
      const scale = Math.min(300 / 25.4, 5000 / Math.max(page.w, page.h))
      const canvas = await rasterise(markup(), Math.round(page.w * scale), Math.round(page.h * scale))
      const blob = await new Promise<Blob | null>(r => canvas.toBlob(r, 'image/jpeg', 0.93))
      if (!blob) throw new Error('toBlob failed')
      download(jpegToPdf(new Uint8Array(await blob.arrayBuffer()), { w: canvas.width, h: canvas.height }, page), fileName(doc.name) + '.pdf')
    } catch { onError() }
    setBusy(false)
  }
  return (
    <dialog ref={ref} className="print-dialog" aria-label={t.print} onClose={onClose}>
      <div className="print-preview"><Page {...src} o={o} /></div>
      <form method="dialog">
        <h2>{t.print}</h2>
        <label>{t.paper}<select value={o.paper} onChange={e => setO({ ...o, paper: e.target.value as Paper })}>
          {(Object.keys(PAPERS) as Paper[]).map(p => <option key={p}>{p}</option>)}</select></label>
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
