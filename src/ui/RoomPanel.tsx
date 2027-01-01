import { useState } from 'react'
import { dist } from '../core/geometry'
import { angleOf, cm, cornerAngle, crossesItself, edgesOf, makeThing, outlineOf, placeForThing, readThing, rectangle, setAngle, setLength, signedArea, studs, type Wall } from '../core/room'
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

function NameBox({ label, value, placeholder, onChange }: { label: string; value: string; placeholder: string; onChange: (s: string) => void }) {
  const [text, setText] = useState<string | null>(null)
  return <label className="exact thing-name">{label}<input maxLength={40} placeholder={placeholder} value={text ?? value} onChange={e => setText(e.target.value)} onBlur={() => { if (text !== null && text.trim() !== value) onChange(text.trim()); setText(null) }}
    onKeyDown={e => { if (e.key === 'Enter') e.currentTarget.blur(); if (e.key === 'Escape') setText(null) }} /></label>
}

const ANGLES = [90, 45, 30, 22.5, 15, 5, 0], GRIDS = [50, 10, 5, 1, 0]

export function RoomPanel({ ed, walls, settings, setSettings, format, t, onFit, onCentre }: { ed: RoomEditor; walls: Wall[]; settings: RoomSettings; setSettings: (s: RoomSettings) => void; format: (n: number) => string; t: Dict; onFit: () => void; onCentre: () => void }) {
  const tools: [RoomTool, string, string][] = [['line', t.toolLine, 'L'], ['rect', t.toolRect, 'R'], ['edit', t.toolEdit, 'V']]
  const v = ed.picked, wall = v && walls[v.w], n = wall?.points.length ?? 0, outline = outlineOf(walls)
  const [w, setW] = useState(400), [h, setH] = useState(300)
  const holes = walls.filter(x => x.closed && !x.thing && x !== outline).reduce((s, x) => s + Math.abs(signedArea(x.points)), 0)
  const things = walls.flatMap((x, i) => (x.thing ? [{ i, ...readThing(x) }] : []))
  const addThing = (kind: 'box' | 'round', w: number, h: number) => { const a = studs(w), b = studs(h); ed.change([...walls, makeThing({ kind, at: placeForThing(walls, a, b), w: a, h: b, angle: 0 })]); ed.select({ w: walls.length, kind: 'all', i: 0 }) }
  const size = (x: number) => studs(Math.min(2000, Math.max(1, x)))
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
      <h2>{v.kind === 'point' ? t.corner : v.kind === 'edge' ? t.wall : wall.thing ? t.thing : t.wholeLine}</h2>
      {v.kind === 'edge' && (() => {
        const a = wall.points[v.i], b = wall.points[(v.i + 1) % n]
        return <>
          <Exact key={`l${v.w}-${v.i}`} className="wall-length" label={t.length} unit="cm" value={cm(dist(a, b))} onChange={x => x > 0 && ed.change(setLength(walls, v.w, v.i, studs(x)))} />
          <Exact key={`a${v.w}-${v.i}`} className="wall-angle" label={t.angle} unit="°" value={angleOf(a, b)} onChange={x => ed.change(setAngle(walls, v.w, v.i, x))} />
        </>
      })()}
      {v.kind === 'point' && (wall.closed || (v.i > 0 && v.i < n - 1)) && <p>{t.cornerAngle}: <b>{format(cornerAngle(wall.points[(v.i - 1 + n) % n], wall.points[v.i], wall.points[(v.i + 1) % n]))}°</b></p>}
      {wall.thing && (() => {
        const th = readThing(wall), put = (patch: Partial<typeof th>) => ed.change(walls.map((x, k) => (k === v.w ? makeThing({ ...th, ...patch }) : x)))
        return <>
          <NameBox key={`n${v.w}`} label={t.name} value={th.name ?? ''} placeholder={t.thingExample} onChange={name => put({ name })} />
          <Exact key={`w${v.w}`} className="thing-w" label={t.width} unit="cm" value={cm(th.w)} onChange={x => put({ w: size(x) })} />
          <Exact key={`h${v.w}`} className="thing-h" label={t.depth} unit="cm" value={cm(th.h)} onChange={x => put({ h: size(x) })} />
          <Exact key={`t${v.w}`} className="thing-angle" label={t.angle} unit="°" value={th.angle} onChange={angle => put({ angle })} />
          <button className="btn" onClick={() => put({ angle: (th.angle + 90) % 360 })}>{t.turn} 90°</button>{' '}
          <button className="btn" onClick={() => { ed.change([...walls, makeThing({ ...th, at: placeForThing(walls, th.w, th.h) })]); ed.select({ w: walls.length, kind: 'all', i: 0 }) }}>{t.duplicate}</button>{' '}
        </>
      })()}
      <button className="btn" onClick={ed.erase}>{t.del}</button>
    </section>}
    {!walls.length && !ed.drafting && <section className="quick-room">
      <h2>{t.quickRoom}</h2>
      <Exact label={t.width} unit="cm" value={w} onChange={x => setW(Math.min(5000, Math.max(20, x)))} />
      <Exact label={t.depth} unit="cm" value={h} onChange={x => setH(Math.min(5000, Math.max(20, x)))} />
      <button className="btn primary" onClick={() => { ed.setTool('edit'); ed.change([rectangle({ x: 0, y: 0 }, { x: studs(w), y: studs(h) })]); onFit() }}>{t.create}</button>
    </section>}
    {walls.length > 0 && <section className="things">
      <h2>{t.things}</h2>
      <p className="hint">{outline ? t.thingsHint : t.thingsNeedRoom}</p>
      <div className="group">
        <button className="btn" disabled={!outline} onClick={() => addThing('box', 80, 40)}>+ {t.thingBox}</button>
        <button className="btn" disabled={!outline} onClick={() => addThing('round', 60, 60)}>+ {t.thingRound}</button>
      </div>
      {things.length > 0 && <ul className="rows">{things.map(x => <li key={x.i}><button className="link" aria-pressed={v?.w === x.i} onClick={() => ed.select({ w: x.i, kind: 'all', i: 0 })}>{x.name || t.thing}</button><small>{format(cm(x.w))} × {format(cm(x.h))} cm</small></li>)}</ul>}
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
