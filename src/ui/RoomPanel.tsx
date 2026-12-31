import { useState } from 'react'
import { dist } from '../core/geometry'
import { angleOf, cm, cornerAngle, crossesItself, edgesOf, outlineOf, rectangle, setAngle, setLength, signedArea, studs, type Wall } from '../core/room'
import type { RoomSettings } from '../core/storage'
import type { Dict } from '../i18n'
import type { RoomEditor, RoomTool } from './roomEditor'

/** A measure that changes on Enter or when leaving the box. */
function Exact({ label, value, unit, onChange, className }: { label: string; value: number; unit: string; onChange: (n: number) => void; className?: string }) {
  const [text, setText] = useState<string | null>(null), shown = String(Math.round(value * 100) / 100)
  const apply = () => { const n = Number((text ?? '').replace(',', '.')); if (text !== null && text.trim() && Number.isFinite(n) && Math.abs(n - value) > 1e-3) onChange(n); setText(null) }
  return <label className={`exact ${className ?? ''}`}>{label}<span><input inputMode="decimal" value={text ?? shown} onFocus={e => e.target.select()} onChange={e => setText(e.target.value)} onBlur={apply}
    onKeyDown={e => { if (e.key === 'Enter') e.currentTarget.blur(); if (e.key === 'Escape') setText(null) }} /><i>{unit}</i></span></label>
}

const ANGLES = [90, 45, 30, 22.5, 15, 5, 0], GRIDS = [50, 10, 5, 1, 0]

export function RoomPanel({ ed, walls, settings, setSettings, format, t, onFit, onCentre }: { ed: RoomEditor; walls: Wall[]; settings: RoomSettings; setSettings: (s: RoomSettings) => void; format: (n: number) => string; t: Dict; onFit: () => void; onCentre: () => void }) {
  const tools: [RoomTool, string, string][] = [['line', t.toolLine, 'L'], ['rect', t.toolRect, 'R'], ['edit', t.toolEdit, 'V']]
  const v = ed.picked, wall = v && walls[v.w], n = wall?.points.length ?? 0, outline = outlineOf(walls)
  const [w, setW] = useState(400), [h, setH] = useState(300)
  const holes = walls.filter(x => x.closed && x !== outline).reduce((s, x) => s + Math.abs(signedArea(x.points)), 0)
  return <>
    <div className="mode room-tools" role="group" aria-label={t.roomTools}>
      {tools.map(([id, label, k]) => <button key={id} aria-pressed={ed.tool === id} onClick={() => ed.setTool(id)}>{label} <kbd>{k}</kbd></button>)}
    </div>
    <p className="hint">{ed.tool === 'edit' ? t.editHint : ed.tool === 'rect' ? t.rectHint : t.lineHint}</p>
    <div className="group">
      <button className="btn" disabled={!ed.canUndo} onClick={ed.undo}>{t.undo}</button>
      <button className="btn" disabled={!ed.canRedo} onClick={ed.redo}>{t.redo}</button>
      <button className="btn" disabled={!walls.length} onClick={() => { ed.setTool('line'); ed.change([]) }}>{t.clearRoom}</button>
    </div>
    {v && wall && <section className="picked">
      <h2>{v.kind === 'point' ? t.corner : v.kind === 'edge' ? t.wall : t.wholeLine}</h2>
      {v.kind === 'edge' && (() => {
        const a = wall.points[v.i], b = wall.points[(v.i + 1) % n]
        return <>
          <Exact key={`l${v.w}-${v.i}`} className="wall-length" label={t.length} unit="cm" value={cm(dist(a, b))} onChange={x => x > 0 && ed.change(setLength(walls, v.w, v.i, studs(x)))} />
          <Exact key={`a${v.w}-${v.i}`} className="wall-angle" label={t.angle} unit="°" value={angleOf(a, b)} onChange={x => ed.change(setAngle(walls, v.w, v.i, x))} />
        </>
      })()}
      {v.kind === 'point' && (wall.closed || (v.i > 0 && v.i < n - 1)) && <p>{t.cornerAngle}: <b>{format(cornerAngle(wall.points[(v.i - 1 + n) % n], wall.points[v.i], wall.points[(v.i + 1) % n]))}°</b></p>}
      <button className="btn" onClick={ed.erase}>{t.del}</button>
    </section>}
    {!walls.length && !ed.drafting && <section className="quick-room">
      <h2>{t.quickRoom}</h2>
      <Exact label={t.width} unit="cm" value={w} onChange={x => setW(Math.min(5000, Math.max(20, x)))} />
      <Exact label={t.depth} unit="cm" value={h} onChange={x => setH(Math.min(5000, Math.max(20, x)))} />
      <button className="btn primary" onClick={() => { ed.setTool('edit'); ed.change([rectangle({ x: 0, y: 0 }, { x: studs(w), y: studs(h) })]); onFit() }}>{t.create}</button>
    </section>}
    <h2>{t.snapping}</h2>
    <label className="exact">{t.angleStep}<select value={settings.angle} onChange={e => { setSettings({ ...settings, angle: +e.target.value }); e.target.blur() }}>{ANGLES.map(x => <option key={x} value={x}>{x ? `${format(x)}°` : t.freeStep}</option>)}</select></label>
    <label className="exact">{t.lengthStep}<select value={settings.grid} onChange={e => { setSettings({ ...settings, grid: +e.target.value }); e.target.blur() }}>{GRIDS.map(x => <option key={x} value={x}>{x ? `${x} cm` : t.freeStep}</option>)}</select></label>
    <label className="check"><input type="checkbox" checked={settings.objects} onChange={e => setSettings({ ...settings, objects: e.target.checked })} />{t.objectSnap}</label>
    <p className="hint">{t.snapHint}</p>
    {outline ? <p className="facts">{t.floorArea}: <b>{format((Math.abs(signedArea(outline.points)) - holes) * 0.64 / 1e4)} m²</b><br />{t.perimeter}: <b>{format(edgesOf([outline]).reduce((s, e) => s + cm(dist(e.a, e.b)), 0) / 100)} m</b></p>
      : walls.length > 0 && <p className="warn">{t.roomOpen}</p>}
    {outline && crossesItself(outline) && <p className="warn">{t.roomCrosses}</p>}
    {outline && <button className="btn" onClick={onCentre}>{t.centreRoom}</button>}
  </>
}
