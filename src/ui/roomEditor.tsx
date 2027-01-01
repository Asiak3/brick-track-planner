import { useReducer, useRef, type ReactNode } from 'react'
import { boundsOf, dist, type Pt } from '../core/geometry'
import {
  across, angleOf, cm, cornerAngle, edgeCount, edgesOf, insertPoint, joinWalls, moveEdge, moveWall, nearestOn, parseTyped, rectangle, removeEdge, removePoint, setPoint, snapCorner, snapPoint, snapShift, snapThing, studs, within,
  type Snap, type SnapOptions, type Wall,
} from '../core/room'
import type { RoomSettings } from '../core/storage'
import type { Dict } from '../i18n'
import { Measure, RoomMeasures } from './RoomShape'

export type RoomTool = 'line' | 'rect' | 'edit'
export interface Picked { w: number; kind: 'point' | 'edge' | 'all'; i: number }
interface Pointer { shiftKey: boolean; altKey: boolean; ctrlKey: boolean; metaKey: boolean; pointerType: string; buttons: number; timeStamp: number }
interface Drag { picked: Picked; from: Pt; base: Wall[]; /** Offset between the pointer and what it holds. */ grip: Pt; moved: boolean }
interface State {
  tool: RoomTool; draft: Pt[]; cursor: Snap | null; raw: Pt | null; keys: Pointer | null; typed: string
  picked: Picked | null; hover: Picked | null; drag: Drag | null; preview: Wall[] | null; guides: [Pt, Pt][]
  past: Wall[][]; future: Wall[][]; last: { time: number; p: Pt } | null
}
const fresh = (tool: RoomTool): State => ({ tool, draft: [], cursor: null, raw: null, keys: null, typed: '', picked: null, hover: null, drag: null, preview: null, guides: [], past: [], future: [], last: null })

export interface RoomEditor {
  tool: RoomTool; setTool: (t: RoomTool) => void
  /** Walls as shown now, including a change being dragged. */
  shown: Wall[]; picked: Picked | null; drafting: boolean; canClose: boolean; canUndo: boolean; canRedo: boolean
  typed: string; setTyped: (s: string) => void; enter: () => void; prompt: string
  finish: (closed?: boolean) => void; cancel: () => void; undo: () => void; redo: () => void; erase: () => void
  change: (walls: Wall[]) => void; select: (p: Picked) => void; reset: () => void; /** Drop what is unfinished; ready to draw in an empty room, else to edit. */ rest: () => void
  /** What the canvas passes on. */
  down: (p: Pt, e: Pointer) => void; move: (p: Pt, e: Pointer) => void; up: (p: Pt, e: Pointer) => void; right: () => void; drop: () => void
  key: (e: KeyboardEvent) => boolean
  overlay: ReactNode
}

const AMBER = '#d97700', BLUE = '#1769e0'

/** Drawing and editing walls the way CAD programs do: click by click, with magnets and typed measures. */
export function useRoomEditor({ walls, onChange, scale, settings, setSettings, format, t, input }: {
  walls: Wall[]; onChange: (w: Wall[]) => void; scale: number; settings: RoomSettings; setSettings: (s: RoomSettings) => void
  format: (n: number) => string; t: Dict; input: () => HTMLInputElement | null
}): RoomEditor {
  // Kept in a ref: clicks can come faster than React draws.
  const S = useRef<State>(null as unknown as State), [, draw] = useReducer((n: number) => n + 1, 0)
  if (!S.current) S.current = fresh(walls.length ? 'edit' : 'line')
  const s = S.current, now = useRef(walls)
  now.current = walls
  const u = 1 / scale

  const change = (next: Wall[]) => {
    s.past = [...s.past.slice(-99), now.current]; s.future = []
    now.current = next; onChange(next); draw()
  }
  const travel = (back: boolean) => {
    const from = back ? s.past : s.future, to = from.pop()
    if (!to) return
    ;(back ? s.future : s.past).push(now.current)
    now.current = to; s.picked = null; s.drag = null; s.preview = null
    onChange(to); draw()
  }
  const options = (e: Pointer | null): SnapOptions => {
    const off = !!e && (e.altKey || e.ctrlKey || e.metaKey), right = !!e?.shiftKey
    return { walls: now.current, angle: off ? 0 : right ? 90 : settings.angle, grid: off ? 0 : studs(settings.grid), objects: settings.objects && !off, reach: 10 * u }
  }
  const aim = () => {
    if (!s.raw || s.tool === 'edit') { s.cursor = null; return }
    const o = options(s.keys), typed = parseTyped(s.typed), from = s.draft.at(-1)
    if (s.tool === 'rect') {
      if (from && typed?.pair) { const sx = s.raw.x < from.x ? -1 : 1, sy = s.raw.y < from.y ? -1 : 1; s.cursor = { p: { x: from.x + sx * Math.abs(typed.pair.x), y: from.y + sy * Math.abs(typed.pair.y) }, kind: 'free', guides: [] }; return }
      const c = snapPoint(s.raw, { ...o, extra: s.draft })
      // Sizes, not positions, should come out round.
      if (from && (c.kind === 'grid' || c.kind === 'free') && o.grid) c.p = { x: from.x + Math.round((s.raw.x - from.x) / o.grid) * o.grid, y: from.y + Math.round((s.raw.y - from.y) / o.grid) * o.grid }
      s.cursor = c
      return
    }
    s.cursor = snapPoint(s.raw, { ...o, from, before: s.draft.at(-2), first: s.draft.length > 2 ? s.draft[0] : undefined, extra: s.draft, typed })
  }
  const leave = () => { s.draft = []; s.typed = ''; s.cursor = null }
  const finish = (closed = false) => {
    if (s.tool !== 'line' || s.draft.length < (closed ? 3 : 2)) { leave(); return draw() }
    const next = joinWalls([...now.current, { points: s.draft, closed }])
    const shut = next.filter(w => w.closed).length > now.current.filter(w => w.closed).length
    leave()
    if (shut) s.tool = 'edit'
    change(next)
  }
  const place = () => {
    const c = s.cursor
    if (!c) return
    if (s.tool === 'rect') {
      const a = s.draft[0]
      if (!a) s.draft = [c.p]
      else if (Math.abs(c.p.x - a.x) > 0.5 && Math.abs(c.p.y - a.y) > 0.5) { leave(); s.tool = 'edit'; return change([...now.current, rectangle(a, c.p)]) }
    } else {
      if (c.kind === 'close') return finish(true)
      const last = s.draft.at(-1)
      if (last && dist(last, c.p) < 1e-3) return
      s.draft = [...s.draft, c.p]
      // Reaching the end of another open line joins it, which may close the room.
      if (s.draft.length > 1 && c.kind === 'end' && now.current.some(w => !w.closed && [w.points[0], w.points.at(-1)!].some(p => dist(p, c.p) < 1e-3))) return finish()
    }
    s.typed = ''; aim(); draw()
  }
  const enter = () => {
    if (!s.draft.length || !parseTyped(s.typed)) { if (!s.typed) finish(); return }
    // Typed without having moved the pointer: head right.
    s.raw ??= { x: s.draft.at(-1)!.x + 1, y: s.draft.at(-1)!.y }
    // An angle alone only fixes the direction.
    const only = parseTyped(s.typed)!
    if (s.tool === 'line' && only.length === undefined && !only.pair) { aim(); draw(); return }
    aim(); place()
  }

  const pick = (p: Pt): Picked | null => {
    const list = now.current, reach = 9 * u
    // Things are only taken whole.
    for (let k = list.length - 1; k >= 0; k--) if (list[k].thing && within(p, list[k].points)) return { w: k, kind: 'all', i: 0 }
    let best: { v: Picked; d: number } | null = null
    list.forEach((w, k) => !w.thing && w.points.forEach((q, i) => { const d = dist(p, q); if (d <= reach && (!best || d < best.d)) best = { v: { w: k, kind: 'point', i }, d } }))
    if (!best) for (const e of edgesOf(list)) { const d = dist(p, nearestOn(e, p)); if (d <= reach && (!best || d < (best as { d: number }).d)) best = { v: list[e.w].thing ? { w: e.w, kind: 'all', i: 0 } : { w: e.w, kind: 'edge', i: e.i }, d } }
    return (best as { v: Picked } | null)?.v ?? null
  }
  const edgeOf = (list: Wall[], v: Picked) => { const w = list[v.w]; return { a: w.points[v.i], b: w.points[(v.i + 1) % w.points.length] } }
  /** The small handle in the middle of the chosen wall, which adds a corner. */
  const onMiddle = (p: Pt) => {
    if (s.picked?.kind !== 'edge' || !now.current[s.picked.w]) return false
    const { a, b } = edgeOf(now.current, s.picked)
    return dist(p, { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 }) <= 9 * u && dist(a, b) > 40 * u
  }

  const down = (p: Pt, e: Pointer) => {
    s.raw = p; s.keys = e
    if (s.tool !== 'edit') {
      aim()
      // A finger needs to see where the point goes, so it is placed on release.
      if (e.pointerType !== 'touch') place(); else draw()
      return
    }
    const twice = s.last && e.timeStamp - s.last.time < 400 && dist(s.last.p, p) < 6 * u
    s.last = { time: e.timeStamp, p }
    if (onMiddle(p)) {
      const v = s.picked!, base = insertPoint(now.current, v.w, v.i, p)
      s.picked = { w: v.w, kind: 'point', i: v.i + 1 }
      s.drag = { picked: s.picked, from: p, base, grip: { x: 0, y: 0 }, moved: false }
      return draw()
    }
    let v = pick(p)
    if (v && twice) v = { ...v, kind: 'all' }
    else if (v && s.picked?.kind === 'all' && s.picked.w === v.w) v = s.picked
    s.picked = v
    const q = v?.kind === 'point' ? now.current[v.w].points[v.i] : p
    s.drag = v && { picked: v, from: p, base: now.current, grip: { x: q.x - p.x, y: q.y - p.y }, moved: false }
    draw()
  }
  const move = (p: Pt, e: Pointer) => {
    s.raw = p; s.keys = e
    if (s.tool !== 'edit') { aim(); return draw() }
    const d = s.drag
    if (!d) { const h = pick(p); if (h?.w !== s.hover?.w || h?.i !== s.hover?.i || h?.kind !== s.hover?.kind) { s.hover = h; draw() } return }
    // The button was let go outside the window.
    if (e.pointerType === 'mouse' && !e.buttons) return up(p, e)
    if (!d.moved && dist(p, d.from) < 4 * u) return
    d.moved = true
    const { w, i, kind } = d.picked, wall = d.base[w], n = wall.points.length, o = options(e)
    if (kind === 'point') {
      const rest = d.base.map((x, k) => (k === w ? { ...x, points: x.points } : x)), at = (k: number) => wall.points[((k % n) + n) % n]
      const near = [...(wall.closed || i > 0 ? [{ p: at(i - 1), before: wall.closed || i > 1 ? at(i - 2) : undefined }] : []), ...(wall.closed || i < n - 1 ? [{ p: at(i + 1), before: wall.closed || i < n - 2 ? at(i + 2) : undefined }] : [])]
      // The corner itself and its two walls move, so they are no targets.
      const others = [...rest.filter((_, k) => k !== w), ...edgesOf([wall]).filter(x => x.i !== i && (x.i + 1) % n !== i).map(x => ({ points: [x.a, x.b], closed: false }))]
      const c = snapCorner({ x: p.x + d.grip.x, y: p.y + d.grip.y }, near, { ...o, walls: others, extra: near.map(v => v.p) })
      s.preview = setPoint(d.base, w, i, c.p); s.cursor = c; s.guides = c.guides
    } else if (kind === 'edge') {
      const a = wall.points[i], b = wall.points[(i + 1) % n], m = across(a, b), c = snapShift(a, b, (p.x - d.from.x) * m.x + (p.y - d.from.y) * m.y, { ...o, walls: d.base })
      s.preview = moveEdge(d.base, w, i, c.d); s.guides = c.guide ? [c.guide] : []
    } else if (wall.thing) {
      s.preview = moveWall(d.base, w, snapThing(d.base, w, { x: p.x - d.from.x, y: p.y - d.from.y }, o))
    } else {
      const g = o.grid, r = (v: number) => (g ? Math.round(v / g) * g : v)
      s.preview = moveWall(d.base, w, { x: r(p.x - d.from.x), y: r(p.y - d.from.y) })
    }
    draw()
  }
  const drop = () => { s.drag = null; s.preview = null; s.guides = []; if (s.tool === 'edit') s.cursor = null; draw() }
  const up = (p: Pt, e: Pointer) => {
    if (s.tool !== 'edit') { if (e.pointerType === 'touch') { s.raw = p; s.keys = e; aim(); place() } return }
    const next = s.drag?.moved ? s.preview : null
    drop()
    if (next) {
      const joined = joinWalls(next)
      if (joined.length !== next.length || joined.some((w, i) => w.points.length !== next[i].points.length)) s.picked = null
      change(joined)
    }
  }
  const setTool = (tool: RoomTool) => { leave(); s.tool = tool; s.picked = s.hover = null; draw() }
  const erase = () => {
    const v = s.picked
    if (!v || !now.current[v.w]) return
    s.picked = s.hover = null
    change(v.kind === 'point' ? removePoint(now.current, v.w, v.i) : v.kind === 'edge' ? removeEdge(now.current, v.w, v.i) : now.current.filter((_, k) => k !== v.w))
  }
  const undo = () => { if (s.draft.length) { s.draft = s.draft.slice(0, -1); aim(); draw() } else travel(true) }
  const cancel = () => { if (s.drag) drop(); else if (s.draft.length || s.typed) { leave(); draw() } else if (s.picked) { s.picked = null; draw() } else setTool('edit') }

  /** True when the key was used here. */
  const key = (e: KeyboardEvent): boolean => {
    const k = e.key.toLowerCase()
    if (e.ctrlKey || e.metaKey) {
      if (k === 'z') { if (e.shiftKey) travel(false); else undo(); return true }
      if (k === 'y') { travel(false); return true }
      return false
    }
    if (e.altKey) return false
    if (s.draft.length && /^[\d.<-]$/.test(e.key)) { input()?.focus(); return false } // the character goes into the box
    if (k === 'enter') { if (s.draft.length) { enter(); return true } return false }
    if (k === 'escape') { cancel(); return true }
    if (k === 'backspace' && s.draft.length) { undo(); return true }
    if (k === 'delete' || k === 'backspace') { erase(); return true }
    if (k === 'l') { setTool('line'); return true }
    if (k === 'r') { setTool('rect'); return true }
    if (k === 'v') { setTool('edit'); return true }
    if (k === 'c' && s.draft.length > 2) { finish(true); return true }
    if (k === 'o') { setSettings({ ...settings, angle: settings.angle === 90 ? 0 : 90 }); return true }
    const step = { arrowleft: [-1, 0], arrowright: [1, 0], arrowup: [0, -1], arrowdown: [0, 1] }[k]
    if (step && s.picked) {
      const v = s.picked, g = studs(settings.grid || 1), d = { x: step[0] * g, y: step[1] * g }, list = now.current
      if (v.kind === 'all') change(moveWall(list, v.w, d))
      else if (v.kind === 'point') { const q = list[v.w].points[v.i]; change(setPoint(list, v.w, v.i, { x: q.x + d.x, y: q.y + d.y })) }
      else { const { a, b } = edgeOf(list, v), m = across(a, b), by = d.x * m.x + d.y * m.y; if (Math.abs(by) > 1e-6) change(moveEdge(list, v.w, v.i, by)) }
      return true
    }
    return false
  }

  const shown = s.preview ?? walls, picked = s.picked && shown[s.picked.w] && (s.picked.kind === 'all' || s.picked.i < (s.picked.kind === 'edge' ? edgeCount(shown[s.picked.w]) : shown[s.picked.w].points.length)) ? s.picked : null
  const from = s.draft.at(-1), c = s.cursor, name = c && t.snaps[c.kind]
  const line = (a: Pt, b: Pt, k: string | number, color: string, width: number, dash?: string) => <line key={k} x1={a.x} y1={a.y} x2={b.x} y2={b.y} stroke={color} strokeWidth={width * u} strokeDasharray={dash} strokeLinecap="round" />
  const dash = `${6 * u} ${5 * u}`
  const target = picked ?? null
  const overlay = <g className="room-editor">
    <RoomMeasures walls={shown} size={12 * u} format={format} picked={target?.kind === 'edge' ? target : null}
      onPick={s.tool === 'edit' ? (w, i) => { s.picked = { w, kind: 'edge', i }; draw(); setTimeout(() => document.querySelector<HTMLInputElement>('.wall-length input')?.select()) } : undefined} />
    <g pointerEvents="none">
      {s.tool === 'edit' && s.hover && !s.drag && shown[s.hover.w] && s.hover.kind === 'edge' && s.hover.i < edgeCount(shown[s.hover.w]) && line(edgeOf(shown, s.hover).a, edgeOf(shown, s.hover).b, 'h', '#7fb0f5', 4)}
      {target && edgesOf(shown).filter(e => e.w === target.w && (target.kind === 'all' || (target.kind === 'edge' && e.i === target.i))).map(e => line(e.a, e.b, `p${e.i}`, BLUE, 4))}
      {s.guides.concat(s.tool === 'edit' ? [] : c?.guides ?? []).map(([a, b], i) => line(a, b, `g${i}`, AMBER, 1.5, dash))}
      {s.tool === 'edit' && !s.drag && s.hover?.kind === 'all' && shown[s.hover.w] && edgesOf([shown[s.hover.w]]).map(e => line(e.a, e.b, `o${e.i}`, '#7fb0f5', 4))}
      {shown.flatMap((w, k) => w.thing ? [] : w.points.map((q, i) => {
        const on = target?.w === k && target.kind === 'point' && target.i === i, hot = s.hover?.w === k && s.hover.kind === 'point' && s.hover.i === i, r = (on || hot ? 6 : 4) * u
        return <rect key={`${k}-${i}`} className="corner" x={q.x - r} y={q.y - r} width={2 * r} height={2 * r} fill={on ? BLUE : '#fff'} stroke={BLUE} strokeWidth={1.8 * u} />
      }))}
      {target?.kind === 'edge' && !s.drag && (() => { const { a, b } = edgeOf(shown, target), x = (a.x + b.x) / 2, y = (a.y + b.y) / 2, r = 7 * u; return dist(a, b) > 40 * u && <g className="add-corner"><circle cx={x} cy={y} r={r} fill={BLUE} stroke="#fff" strokeWidth={1.5 * u} /><path d={`M${x - r / 2} ${y}h${r}M${x} ${y - r / 2}v${r}`} stroke="#fff" strokeWidth={1.8 * u} /></g> })()}
      {target?.kind === 'point' && (() => { const w = shown[target.w], n = w.points.length, i = target.i; if (!w.closed && (!i || i === n - 1)) return null; const q = w.points[i], text = `${format(cornerAngle(w.points[(i - 1 + n) % n], q, w.points[(i + 1) % n]))}°`; return <Tag x={q.x + 14 * u} y={q.y - 18 * u} u={u} text={text} /> })()}
      {s.draft.length > 1 && <path className="draft" d={'M' + s.draft.map(q => `${q.x} ${q.y}`).join('L')} fill="none" stroke={BLUE} strokeWidth={3 * u} />}
      {s.draft.map((q, i) => <circle key={`d${i}`} cx={q.x} cy={q.y} r={4 * u} fill="#fff" stroke={BLUE} strokeWidth={2 * u} />)}
      {s.tool === 'line' && s.draft.slice(1).map((q, i) => <Measure key={`m${i}`} a={s.draft[i]} b={q} text={format(cm(dist(s.draft[i], q)))} size={12 * u} side={16 * u} />)}
      {s.tool === 'line' && from && c && dist(from, c.p) > 1e-6 && <>
        {line(from, c.p, 'n', BLUE, 3, dash)}
        <Measure a={from} b={c.p} text={`${format(cm(dist(from, c.p)))} < ${format(angleOf(from, c.p))}°`} size={13 * u} side={18 * u} on />
        {s.draft.length > 1 && <Tag x={from.x + 14 * u} y={from.y - 18 * u} u={u} text={`${format(cornerAngle(s.draft.at(-2)!, from, c.p))}°`} />}
      </>}
      {s.tool === 'rect' && from && c && (() => { const b = boundsOf([from, c.p])!; return <><rect x={b.x0} y={b.y0} width={b.x1 - b.x0} height={b.y1 - b.y0} fill={BLUE} fillOpacity={0.1} stroke={BLUE} strokeWidth={3 * u} strokeDasharray={dash} />
        <Tag x={(b.x0 + b.x1) / 2} y={(b.y0 + b.y1) / 2} u={u} text={`${format(cm(b.x1 - b.x0))} × ${format(cm(b.y1 - b.y0))} cm`} /></> })()}
      {c && <g className="snap" data-kind={c.kind} transform={`translate(${c.p.x} ${c.p.y}) scale(${u})`} fill="none" stroke={AMBER} strokeWidth={2.2}>
        {c.kind === 'end' ? <rect x={-7} y={-7} width={14} height={14} /> : c.kind === 'mid' ? <path d="M0 -8L8 6H-8Z" /> : c.kind === 'cross' ? <path d="M-7 -7L7 7M7 -7L-7 7" /> : c.kind === 'close' ? <circle r={10} fill={AMBER} fillOpacity={0.3} /> : c.kind === 'on' ? <path d="M-7 -7H7L-7 7H7Z" /> : <path d="M-8 0H8M0 -8V8" stroke={BLUE} strokeWidth={1.6} />}
        {name && <text x={12} y={22} fontSize={12} fontWeight={600} fill="#8a4b00" stroke="#fff" strokeWidth={3} paintOrder="stroke" fontFamily="Segoe UI, Arial, sans-serif">{name}</text>}
      </g>}
    </g>
  </g>

  return {
    tool: s.tool, setTool, shown, picked, drafting: s.draft.length > 0, canClose: s.tool === 'line' && s.draft.length > 2, canUndo: s.draft.length > 0 || s.past.length > 0, canRedo: s.future.length > 0,
    typed: s.typed, setTyped: v => { s.typed = v; aim(); draw() }, enter, finish, cancel, undo, redo: () => travel(false), erase, change, select: v => { leave(); s.tool = 'edit'; s.picked = v; s.hover = null; draw() },
    prompt: s.tool === 'edit' ? t.askEdit : s.tool === 'rect' ? (s.draft.length ? t.askRect2 : t.askRect1) : s.draft.length ? t.askNext : t.askFirst,
    reset: () => { S.current = fresh(walls.length ? 'edit' : 'line'); draw() },
    rest: () => { drop(); setTool(now.current.length ? 'edit' : 'line') },
    down, move, up, drop, key, right: () => { if (s.draft.length) finish() }, overlay,
  }
}

function Tag({ x, y, u, text }: { x: number; y: number; u: number; text: string }) {
  const w = 7.4 * text.length + 10
  return <g transform={`translate(${x} ${y}) scale(${u})`} fontFamily="Segoe UI, Arial, sans-serif"><rect x={-w / 2} y={-10} width={w} height={20} rx={4} fill="#222b33" fillOpacity={0.9} /><text y={4.5} textAnchor="middle" fontSize={12.5} fontWeight={600} fill="#fff">{text}</text></g>
}
