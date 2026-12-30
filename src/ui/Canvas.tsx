import { useEffect, useLayoutEffect, useMemo, useRef, useState, type PointerEvent as RPE, type RefObject } from 'react'
import { layoutBounds, quadsOverlap, worldPorts, type Piece, type Pt, type Quad } from '../core/geometry'
import { connectedIds, samePort, shapeOf, snap, tableStuds, type Connections, type PortRef, type Table } from '../core/layout'
import { TABLE_MAX, TABLE_MIN } from '../core/storage'
import type { Dict } from '../i18n'
import type { Section } from '../core/sections'
import { JointLines, PieceShape } from './PieceShape'
import { SectionMarks } from './SectionMarks'

export interface View { x: number; y: number; s: number } // screen = world * s + (x, y)
export const SNAP_RADIUS = 6

export function fitView(el: Element, pieces: Piece[], table: Table): View {
  const r = el.getBoundingClientRect(), size = tableStuds(table)
  const b = layoutBounds(pieces) ?? { x0: 0, y0: 0, x1: size.w, y1: size.h }
  if (table.enabled) { b.x0 = Math.min(b.x0, 0); b.y0 = Math.min(b.y0, 0); b.x1 = Math.max(b.x1, size.w); b.y1 = Math.max(b.y1, size.h) }
  const s = Math.min(12, Math.max(0.3, Math.min((r.width - 60) / (b.x1 - b.x0), (r.height - 130) / (b.y1 - b.y0))))
  return { s, x: r.width / 2 - ((b.x0 + b.x1) / 2) * s, y: r.height / 2 - ((b.y0 + b.y1) / 2) * s }
}
export const zoomAt = (v: View, p: Pt, k: number): View => {
  const s = Math.min(24, Math.max(0.3, v.s * k)), q = s / v.s
  return { s, x: p.x - (p.x - v.x) * q, y: p.y - (p.y - v.y) * q }
}

/** Sides of the table that a handle moves. */
type Edge = 'n' | 'e' | 's' | 'w' | 'nw' | 'ne' | 'sw' | 'se'
const EDGES: Edge[] = ['n', 'e', 's', 'w', 'nw', 'ne', 'sw', 'se']

type Gesture =
  | { kind: 'pan'; sx: number; sy: number; v: View; moved: boolean }
  | { kind: 'box'; from: Pt; to: Pt; sx: number; sy: number; moved: boolean; /** Selected before, and kept (Shift). */ keep: string[] }
  | { kind: 'table'; edge: Edge; w: number; h: number }
  | { kind: 'move'; from: Pt; ids: string[]; base: Piece[]; ghost: Piece[]; at: Pt | null; moved: boolean; sx: number; sy: number }

interface Props {
  svgRef: RefObject<SVGSVGElement | null>
  view: View; setView: (f: (v: View) => View) => void
  pieces: Piece[]; table: Table; conn: Connections; active: PortRef | null; selection: string[]
  overlaps: Set<string>; outside: Set<string>; tolerance: number
  ghost: { piece: Piece; at: Pt | null } | null; sections: Section[] | null; counts: boolean
  onSelect: (ids: string[]) => void; onActive: (p: PortRef) => void
  onMove: (pieces: Piece[]) => void; /** The table grew by `shift` studs on the left and at the top. */
  onTable: (t: Table, shift: Pt) => void
  t: Dict
}

export function Canvas(p: Props) {
  const { svgRef, view, setView, pieces, table, conn, active, selection, tolerance, t } = p
  const [g, draw] = useState<Gesture | null>(null)
  // The gesture lives in a ref: a quick drag can end before React has drawn its first step.
  const live = useRef<{ g: Gesture; pointer: number } | null>(null)
  const setG = (next: Gesture | null, pointer = live.current?.pointer ?? -1) => { live.current = next && { g: next, pointer }; draw(next) }
  const pinch = useRef(new Map<number, Pt>())
  const lastDown = useRef({ id: '', time: 0 })
  const local = (e: { clientX: number; clientY: number }): Pt => {
    const r = svgRef.current!.getBoundingClientRect()
    return { x: e.clientX - r.left, y: e.clientY - r.top }
  }
  const world = (e: { clientX: number; clientY: number }): Pt => {
    const q = local(e)
    return { x: (q.x - view.x) / view.s, y: (q.y - view.y) / view.s }
  }

  useEffect(() => {
    const el = svgRef.current!
    // React's wheel listener is passive, and zooming must stop the page from scrolling.
    const wheel = (e: WheelEvent) => {
      e.preventDefault()
      const r = el.getBoundingClientRect(), dy = e.deltaMode === 1 ? e.deltaY * 30 : e.deltaY
      setView(v => zoomAt(v, { x: e.clientX - r.left, y: e.clientY - r.top }, Math.exp(-dy * 0.0015)))
    }
    el.addEventListener('wheel', wheel, { passive: false })
    return () => el.removeEventListener('wheel', wheel)
  }, [svgRef, setView])

  const down = (e: RPE, target: 'bg' | { edge: Edge } | Piece) => {
    e.stopPropagation()
    ;(document.activeElement as HTMLElement | null)?.blur?.()
    try { svgRef.current!.setPointerCapture(e.pointerId) } catch { /* The window listeners below still follow the pointer. */ }
    pinch.current.set(e.pointerId, local(e))
    if (typeof target !== 'object' || 'edge' in target) lastDown.current.id = ''
    if (pinch.current.size > 1) return setG(null)
    // Right or middle button moves the view, also from on top of a piece. Touch has no such button.
    if (e.button === 2 || e.button === 1 || (target === 'bg' && e.pointerType === 'touch'))
      return setG({ kind: 'pan', sx: e.clientX, sy: e.clientY, v: view, moved: false }, e.pointerId)
    if (e.button !== 0) return
    if (typeof target === 'object' && 'edge' in target) return setG({ kind: 'table', edge: target.edge, w: table.w, h: table.h }, e.pointerId)
    if (target === 'bg')
      return setG({ kind: 'box', from: world(e), to: world(e), sx: e.clientX, sy: e.clientY, moved: false, keep: e.shiftKey ? selection : [] }, e.pointerId)
    if (e.shiftKey)
      return p.onSelect(selection.includes(target.id) ? selection.filter(i => i !== target.id) : [...selection, target.id])
    // Pointer capture sends 'dblclick' to the canvas instead of the piece, so detect it here.
    const twice = lastDown.current.id === target.id && e.timeStamp - lastDown.current.time < 400
    lastDown.current = { id: target.id, time: e.timeStamp }
    if (twice) return p.onSelect([...connectedIds(pieces, conn, target.id)])
    const ids = selection.includes(target.id) ? selection : [target.id]
    p.onSelect(ids)
    const base = pieces.filter(q => ids.includes(q.id))
    setG({ kind: 'move', from: world(e), ids, base, ghost: base, at: null, moved: false, sx: e.clientX, sy: e.clientY }, e.pointerId)
  }

  const move = (e: PointerEvent) => {
    const touch = pinch.current
    if (touch.has(e.pointerId)) {
      if (touch.size === 2) {
        const [a, b] = [...touch.values()], now = local(e)
        const other = a === touch.get(e.pointerId) ? b : a, was = touch.get(e.pointerId)!
        const k = Math.hypot(now.x - other.x, now.y - other.y) / Math.max(1, Math.hypot(was.x - other.x, was.y - other.y))
        touch.set(e.pointerId, now)
        return setView(v => zoomAt(v, other, k))
      }
      touch.set(e.pointerId, local(e))
    }
    if (!live.current || live.current.pointer !== e.pointerId) return
    // No button is down any more: the release never reached us, so end the gesture where it was.
    if (e.pointerType === 'mouse' && e.buttons === 0) return finish(live.current.g, e)
    const next = step(live.current.g, e)
    if (next !== live.current.g) setG(next)
  }

  /** The gesture after the pointer has moved to `e`. */
  const step = (g: Gesture, e: PointerEvent): Gesture => {
    const far = Math.hypot(e.clientX - ('sx' in g ? g.sx : 0), e.clientY - ('sy' in g ? g.sy : 0))
    if (g.kind === 'pan') {
      setView(() => ({ ...g.v, x: g.v.x + e.clientX - g.sx, y: g.v.y + e.clientY - g.sy }))
      return far > 3 && !g.moved ? { ...g, moved: true } : g
    }
    if (g.kind === 'box') return { ...g, to: world(e), moved: g.moved || far > 3 }
    if (g.kind === 'table') {
      const q = world(e), cm = (v: number) => Math.min(TABLE_MAX, Math.max(TABLE_MIN, Math.round((v * 0.8) / 5) * 5))
      const old = tableStuds(table), { edge } = g
      return {
        ...g, w: edge.includes('e') ? cm(q.x) : edge.includes('w') ? cm(old.w - q.x) : g.w,
        h: edge.includes('s') ? cm(q.y) : edge.includes('n') ? cm(old.h - q.y) : g.h,
      }
    }
    if (!g.moved && far < 5) return g
    lastDown.current.id = '' // a drag is not the first half of a double click
    const q = world(e), dx = q.x - g.from.x, dy = q.y - g.from.y
    const free = g.base.map(b => ({ ...b, x: b.x + dx, y: b.y + dy }))
    const s = snap(free, pieces.filter(b => !g.ids.includes(b.id)), tolerance, SNAP_RADIUS)
    return { ...g, ghost: s.pieces, at: s.at, moved: true }
  }

  // While dragging the left or top side, the opposite side stays put.
  const resized = (g: Gesture | null) => {
    const was = tableStuds(table), size = g?.kind === 'table' ? tableStuds({ ...table, w: g.w, h: g.h }) : was
    return { size, origin: { x: g?.kind === 'table' && g.edge.includes('w') ? was.w - size.w : 0, y: g?.kind === 'table' && g.edge.includes('n') ? was.h - size.h : 0 } }
  }
  const { size, origin } = resized(g)

  /** Pieces that the selection box touches, plus those kept. */
  const inBox = (g: Gesture | null) => {
    if (g?.kind !== 'box' || !g.moved) return null
    const [x0, x1] = [g.from.x, g.to.x].sort((a, b) => a - b), [y0, y1] = [g.from.y, g.to.y].sort((a, b) => a - b)
    const box = [{ x: x0, y: y0 }, { x: x1, y: y0 }, { x: x1, y: y1 }, { x: x0, y: y1 }] as Quad
    return pieces.filter(q => g.keep.includes(q.id) || shapeOf(q).quads.some(s => quadsOverlap(s, box))).map(q => q.id)
  }
  const boxed = inBox(g)

  /** Ends the gesture and applies what it did. */
  const finish = (g: Gesture, e: PointerEvent) => {
    setG(null)
    // A plain click or tap on the background clears the selection; a right click does not.
    if ((g.kind === 'pan' && !g.moved && e.pointerType === 'touch') || (g.kind === 'box' && !g.moved && !e.shiftKey)) p.onSelect([])
    const ids = inBox(g)
    if (ids) p.onSelect(ids)
    if (g.kind === 'table' && (g.w !== table.w || g.h !== table.h)) {
      const o = resized(g).origin
      p.onTable({ ...table, w: g.w, h: g.h }, { x: -o.x, y: -o.y })
    }
    if (g.kind === 'move' && g.moved) {
      const by = new Map(g.ghost.map(q => [q.id, q]))
      p.onMove(pieces.map(q => by.get(q.id) ?? q))
    }
  }
  const up = (e: PointerEvent) => {
    pinch.current.delete(e.pointerId)
    if (live.current?.pointer === e.pointerId) finish(step(live.current.g, e), e)
  }
  const cancel = (e: PointerEvent) => {
    pinch.current.delete(e.pointerId)
    if (live.current?.pointer !== e.pointerId) return
    const { g } = live.current
    if (g.kind === 'box' && g.moved) finish(g, e)
    else setG(null)
  }

  // On the window, so that a release anywhere ends the gesture even if pointer capture fails.
  const handlers = useRef({ move, up, cancel })
  useLayoutEffect(() => { handlers.current = { move, up, cancel } })
  useEffect(() => {
    const el = svgRef.current!, off = new AbortController(), o = { capture: true, signal: off.signal }
    window.addEventListener('pointermove', e => handlers.current.move(e), o)
    window.addEventListener('pointerup', e => handlers.current.up(e), o)
    window.addEventListener('pointercancel', e => handlers.current.cancel(e), o)
    // Otherwise the browser may start its own drag (of selected text) and take the pointer away.
    el.addEventListener('mousedown', e => { e.preventDefault(); getSelection()?.removeAllRanges() }, { signal: off.signal })
    el.addEventListener('dragstart', e => e.preventDefault(), { signal: off.signal })
    return () => off.abort()
  }, [svgRef])

  const moving = g?.kind === 'move' && g.moved ? g : null
  const at = moving?.at ?? p.ghost?.at
  const byId = useMemo(() => new Map(pieces.map(q => [q.id, q])), [pieces])
  const activePose = active && byId.has(active.id) ? worldPorts(byId.get(active.id)!)[active.port] : null
  const sel = new Set(boxed ?? selection)
  const shown = moving ? pieces.map(q => moving.ghost.find(m => m.id === q.id) ?? q) : pieces
  const u = 1 / view.s // one screen pixel in studs

  return (
    <svg ref={svgRef} className={`canvas ${g?.kind === 'pan' ? 'panning' : ''}`} aria-label={t.layout} onContextMenu={e => e.preventDefault()}
      onPointerDown={e => down(e, 'bg')}>
      <defs>
        <pattern id="studs" width={16} height={16} patternUnits="userSpaceOnUse">
          <path d="M16 0H0V16" fill="none" stroke="#2d4a34" strokeOpacity={0.16} strokeWidth={Math.max(0.12, u * 0.8)} />
          {view.s > 3.5 && Array.from({ length: 16 }, (_, i) =>
            <circle key={i} cx={2 + (i % 4) * 4} cy={2 + Math.floor(i / 4) * 4} r={0.6} fill="#2d4a34" fillOpacity={0.12} />)}
        </pattern>
      </defs>
      <g transform={`translate(${view.x} ${view.y}) scale(${view.s})`}>
        {table.enabled
          ? <g transform={`translate(${origin.x} ${origin.y})`}>
            <rect x={-1.5} y={-1.5} width={size.w + 3} height={size.h + 3} rx={2} fill="#8a6b48" />
            <rect width={size.w} height={size.h} fill="#c5dabd" /><rect width={size.w} height={size.h} fill="url(#studs)" />
          </g>
          : <>
            <rect x={-4000} y={-4000} width={8000} height={8000} fill="#c5dabd" />
            <rect x={-4000} y={-4000} width={8000} height={8000} fill="url(#studs)" />
          </>}
        {shown.map(q => (
          <g key={q.id} className="piece" data-piece={q.type} opacity={moving?.ids.includes(q.id) ? 0.75 : 1}
            onPointerDown={e => down(e, q)}>
            <PieceShape piece={q} tint={sel.has(q.id) ? '#1769e0' : !moving && (p.overlaps.has(q.id) || p.outside.has(q.id)) ? '#e02d1b' : undefined} />
          </g>
        ))}
        <JointLines pieces={shown} />
        {!moving && p.sections && <SectionMarks labels={p.counts} sections={p.sections} size={Math.min(9, 17 * u)} />}
        {p.ghost && <g opacity={0.65} pointerEvents="none"><PieceShape piece={p.ghost.piece} tint="#1769e0" /></g>}
        {!moving && conn.joints.filter(j => j.gap > 0.25).map((j, i) =>
          <circle key={i} cx={j.at.x} cy={j.at.y} r={Math.max(2, 6 * u)} fill="none" stroke="#e07b00" strokeWidth={2 * u} pointerEvents="none" />)}
        {!moving && conn.open.map(o => {
          const on = samePort(o, active)
          return on ? null : <circle key={`${o.id}:${o.port}`} className="port" cx={o.pose.x} cy={o.pose.y} r={Math.max(1.3, 6 * u)}
            fill="#fff" stroke="#222b33" strokeWidth={2 * u}
            onPointerDown={e => { e.stopPropagation(); p.onActive({ id: o.id, port: o.port }) }} />
        })}
        {!moving && activePose && <g className="active-port" pointerEvents="none"
          transform={`translate(${activePose.x} ${activePose.y}) rotate(${activePose.h}) scale(${Math.max(1, 5.5 * u)})`}>
          <path d="M0.4 -2L4 0L0.4 2Z" fill="#f5c518" stroke="#222b33" strokeWidth={0.4} strokeLinejoin="round" />
        </g>}
        {at && <circle cx={at.x} cy={at.y} r={Math.max(3, 9 * u)} fill="none" stroke="#1769e0" strokeWidth={3 * u} pointerEvents="none" />}
        {g?.kind === 'box' && g.moved && <rect className="select-box" pointerEvents="none" x={Math.min(g.from.x, g.to.x)} y={Math.min(g.from.y, g.to.y)} width={Math.abs(g.to.x - g.from.x)} height={Math.abs(g.to.y - g.from.y)}
          fill="#1769e0" fillOpacity={0.12} stroke="#1769e0" strokeWidth={1.5 * u} strokeDasharray={`${6 * u} ${4 * u}`} />}
        {table.enabled && <g transform={`translate(${origin.x} ${origin.y})`}>
          {EDGES.map(edge => {
            // Sides get a long grip, corners a square one; both sit on the frame, clear of the track.
            const across = edge.length === 2 ? 16 : edge === 'n' || edge === 's' ? 40 : 11, tall = edge.length === 2 ? 16 : edge === 'n' || edge === 's' ? 11 : 40
            const x = edge.includes('w') ? -5 * u - across * u / 2 : edge.includes('e') ? size.w + 5 * u - across * u / 2 : (size.w - across * u) / 2
            const y = edge.includes('n') ? -5 * u - tall * u / 2 : edge.includes('s') ? size.h + 5 * u - tall * u / 2 : (size.h - tall * u) / 2
            return <rect key={edge} className="table-handle" data-edge={edge} x={x} y={y} width={across * u} height={tall * u} rx={3 * u}
              fill="#f5c518" stroke="#222b33" strokeWidth={1.5 * u} onPointerDown={e => down(e, { edge })} />
          })}
          {g?.kind === 'table' && <text x={size.w / 2} y={size.h - 14 * u} textAnchor="middle" fontSize={15 * u} fontWeight={700} fill="#222b33">{g.w} × {g.h} cm</text>}
        </g>}
      </g>
    </svg>
  )
}
