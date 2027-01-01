import { useCallback, useEffect, useMemo, useRef, useState, type PointerEvent as RPE } from 'react'
import { CM_PER_STUD, CONSUMES, PIECE_TYPES, TOOLS, type PieceType, type Tool } from './core/catalog'
import { missing, owned, total, used } from './core/budget'
import { compareClosed, graceFor, isGood, joinableEnds } from './core/close'
import { closeWithFlex } from './core/flex'
import { ASPECTS, MAX_RATINGS, explain, type Aspect, type Marks, learn, pickTheme } from './core/taste'
import type { GenerateResult } from './core/generate'
import type { Jobs } from './core/jobs.worker'
import { attach, centreLines, dist, layoutBounds, localPorts, transform, worldPorts, type Piece, type Pt } from './core/geometry'
import {
  centreOn, connect, findOutside, findOverlaps, findTooBent, flip, newId, place, placeBox, remove, samePort, setBend, snap, tableStuds, template, validActive,
  TEMPLATES, type Edit, type PortRef, type Table,
} from './core/layout'
import { freeSpot } from './core/paste'
import { findSections, type SectionKind } from './core/sections'
import { outlineOf } from './core/room'
import { fromHash, isShared, toCompact, toHash } from './core/share'
import { MODES, SHAPES, load, newDoc, parseDoc, save, type Doc, type Generated, type Saved } from './core/storage'
import { DICTS, LANGS, DEFAULT_LANG, fill, type Lang } from './i18n'
import { Canvas, SNAP_RADIUS, fitView, zoomAt, type View } from './ui/Canvas'
import { PieceShape } from './ui/PieceShape'
import { PrintDialog } from './ui/PrintDialog'
import { SECTION_COLOR, SectionMarks } from './ui/SectionMarks'
import { RoomPanel } from './ui/RoomPanel'
import { useRoomEditor } from './ui/roomEditor'
import { SidePanel, type Tab } from './ui/SidePanel'
import { noteUse } from './visits'
import { download, exportImage, fileName } from './ui/exportImage'

/** An undo step also remembers whether the circuit was a generated one. */
type Snapshot = Edit & { generated?: Generated }
interface History { past: Snapshot[]; future: Snapshot[] }
/** Two open ends this close (studs) are joined by bending the flex between them. */
const AUTO_FLEX_REACH = 8

const NO_HISTORY: History = { past: [], future: [] }

/** A tool's piece, oriented so that travel goes to the right. */
const toolPiece = (tool: Tool, at: Pt = { x: 0, y: 0 }): Piece =>
  attach({ id: 'tool', type: tool.type, x: 0, y: 0, a: 0, ...(tool.type === 'flex' ? { bend: 0 } : {}) }, tool.entry, { ...at, h: 0 })

const toolPieceAt = (tool: Tool, after: Piece): Piece => attach(toolPiece(tool), tool.entry, worldPorts(after)[tool.exit!])

function ToolIcon({ tool }: { tool: Tool }) {
  const piece = toolPiece(tool)
  // One curve hardly bends: two in a row show clearly which way they go.
  const pieces = tool.type === 'curve' ? [piece, toolPieceAt(tool, piece)] : [piece], b = layoutBounds(pieces)!
  const w = Math.max(b.x1 - b.x0, 16) + 2, h = b.y1 - b.y0 + 2
  return <svg viewBox={`${(b.x0 + b.x1 - w) / 2} ${b.y0 - 1} ${w} ${h}`} aria-hidden>
    {pieces.map((p, i) => <PieceShape key={i} piece={p} />)}
    {tool.id in SECTION_COLOR && <SectionMarks labels={false} size={0} sections={[{ kind: tool.id as SectionKind, pieces, at: { x: 0, y: 0, h: 0 }, ends: [] }]} />}
  </svg>
}

/** Time for one circuit; more brings little. */
const GENERATE_MS = 2500

export function App() {
  const [data, setData] = useState<Saved>(() => load(DICTS[DEFAULT_LANG].untitled))
  const [active, setActive] = useState<PortRef | null>(null)
  const [selection, setSelection] = useState<string[]>([])
  const [history, setHistory] = useState<History>(NO_HISTORY)
  const [view, setView] = useState<View>({ x: 0, y: 0, s: 3 })
  const [ghost, setGhost] = useState<{ piece: Piece; at: Pt | null } | null>(null)
  const [toast, setToast] = useState<{ text: string; n: number } | null>(null)
  const [help, setHelp] = useState(false)
  const [printing, setPrinting] = useState(false)
  const svgRef = useRef<SVGSVGElement>(null), fileRef = useRef<HTMLInputElement>(null)
  const drag = useRef<{ tool: Tool; sx: number; sy: number; moved: boolean } | null>(null)
  const suppressClick = useRef(false)
  const [tab, setTab] = useState<Tab>('count')
  const typedRef = useRef<HTMLInputElement>(null)
  /** Copied pieces; kept when another layout is opened. */
  const [clip, setClip] = useState<Piece[]>([])
  const mouse = useRef<{ clientX: number; clientY: number } | null>(null)
  const [busy, setBusy] = useState<keyof Jobs | null>(null)
  const [report, setReport] = useState<GenerateResult | null>(null)
  const workers = useRef<Worker[]>([])

  const lang: Lang = LANGS.find(l => l === data.lang) ?? DEFAULT_LANG
  const t = DICTS[lang]
  const nf = useMemo(() => new Intl.NumberFormat(lang, { maximumFractionDigits: 1 }), [lang])
  const doc = data.docs.find(d => d.id === data.current)!
  const { pieces } = doc
  const table = useMemo<Table>(() => (doc.inRoom ? { ...doc.table, enabled: !!outlineOf(doc.room), room: doc.room } : doc.table), [doc.inRoom, doc.room, doc.table])
  const { tolerance, flexLimit, mode, autoFlex } = data.settings

  const conn = useMemo(() => connect(pieces, tolerance), [pieces, tolerance])
  const act = validActive(active, conn)
  const overlaps = useMemo(() => findOverlaps(pieces, conn), [pieces, conn])
  const outside = useMemo(() => findOutside(pieces, table), [pieces, table])
  const tooBent = useMemo(() => findTooBent(pieces, flexLimit), [pieces, flexLimit])
  const wrong = useMemo(() => new Set([...outside, ...tooBent]), [outside, tooBent])
  const need = useMemo(() => used(pieces), [pieces])
  const sections = useMemo(() => findSections(pieces, conn), [pieces, conn])
  const inSections = (k: SectionKind) => sections.reduce((n, s) => n + (s.kind === k ? s.pieces.length : 0), 0)
  const have = useMemo(() => owned(data.inventory), [data.inventory])
  const taste = useMemo(() => learn(data.ratings), [data.ratings])
  const learned = useMemo(() => taste && explain(taste), [taste])
  const miss = useMemo(() => missing(need, have), [need, have])
  const say = useCallback((text: string) => setToast(o => ({ text, n: (o?.n ?? 0) + 1 })), [])

  const stopJob = () => { workers.current.forEach(w => w.terminate()); workers.current = []; setBusy(null) }
  /**
   * Run searches in the background, one worker per set of arguments, and hand over all results.
   * Any edit cancels them, so results never land on a changed layout.
   */
  const runJob = <K extends keyof Jobs>(job: K, runs: Jobs[K]['args'][], done: (r: Jobs[K]['result'][]) => void, /** How long (ms) to wait for the others after this result. */ wait: (r: Jobs[K]['result']) => number = () => Infinity) => {
    stopJob()
    setBusy(job)
    const results: Jobs[K]['result'][] = []
    const mine: Worker[] = workers.current = runs.map(args => {
      const w = new Worker(new URL('./core/jobs.worker.ts', import.meta.url), { type: 'module' })
      w.onmessage = (e: MessageEvent<Jobs[K]['result']>) => {
        // Stale if this search was cancelled or has already been answered.
        const finish = () => { if (workers.current === mine) { stopJob(); done(results) } }
        const left = results.push(e.data) === runs.length ? 0 : wait(e.data)
        if (!left) finish()
        else if (Number.isFinite(left)) setTimeout(finish, left)
      }
      w.onerror = () => { stopJob(); say(t.jobError) }
      w.postMessage({ job, args })
      return w
    })
  }

  const setDoc = (patch: Partial<Doc>) =>
    setData(d => ({ ...d, docs: d.docs.map(x => (x.id === d.current ? { ...x, ...patch } : x)) }))
  const commit = (e: Snapshot, select: string[] = []) => {
    stopJob(); setReport(null)
    setHistory(h => ({ past: [...h.past.slice(-199), { pieces, active: act, generated: doc.generated }], future: [] }))
    setDoc({ pieces: e.pieces, generated: e.generated }); setActive(e.active); setSelection(select)
  }
  const travel = (back: boolean) => {
    const from = back ? history.past : history.future, e = from.at(-1)
    if (!e) return
    stopJob(); setReport(null)
    const now: Snapshot = { pieces, active: act, generated: doc.generated }
    setHistory(back
      ? { past: history.past.slice(0, -1), future: [...history.future, now] }
      : { past: [...history.past, now], future: history.future.slice(0, -1) })
    setDoc({ pieces: e.pieces, generated: e.generated }); setActive(e.active); setSelection([])
  }
  const editing = tab === 'room' && doc.inRoom
  const format = useCallback((n: number) => nf.format(n), [nf])
  const ed = useRoomEditor({
    walls: doc.room, onChange: room => { stopJob(); if (!outlineOf(doc.room) && outlineOf(room)) noteUse('room-created'); setDoc({ room }) }, scale: view.s, format, t, input: () => typedRef.current,
    settings: data.settings.room, setSettings: room => setData(d => ({ ...d, settings: { ...d.settings, room } })),
  })
  const fit = (ps = pieces, tb = table) => { if (svgRef.current) setView(fitView(svgRef.current, ps, tb)) }

  const fitRef = useRef(fit)
  fitRef.current = fit

  // ---- Editing ----
  const viewCentre = (): Pt => {
    const r = svgRef.current!.getBoundingClientRect()
    return { x: (r.width / 2 - view.x) / view.s, y: (r.height / 2 - view.y) / view.s }
  }
  const bendShut = (e: Edit) =>
    autoFlex ? closeWithFlex(e, { limit: flexLimit, tolerance, within: AUTO_FLEX_REACH, table }) : null
  const selectAll = () => setSelection(pieces.map(p => p.id))
  /** The table always starts at 0,0: growing it to the left or upwards moves everything on it instead. */
  const resizeTable = (tb: Table, shift: Pt) => {
    if (!shift.x && !shift.y) return setDoc({ table: tb })
    const by = (ps: Piece[]) => transform(ps, { x: 0, y: 0 }, shift, 0)
    // A running search still has the old positions, and undo steps must land in the right place.
    stopJob()
    setHistory(h => ({ past: h.past.map(e => ({ ...e, pieces: by(e.pieces) })), future: h.future.map(e => ({ ...e, pieces: by(e.pieces) })) }))
    setDoc({ table: tb, pieces: by(pieces) })
    setView(v => ({ ...v, x: v.x - shift.x * v.s, y: v.y - shift.y * v.s }))
  }
  const ends = useMemo(() => joinableEnds(pieces, conn), [pieces, conn])
  /** Several searches at once, leaving some processor cores free. */
  const searches = () => Math.max(1, Math.min(4, Math.floor((navigator.hardwareConcurrency || 2) / 2)))
  const closeCircuit = (all: boolean) => {
    if (busy) return
    if (ends.length < 2) return say(t.closeNone)
    noteUse('close-circuit')
    const stock = missing(have, need), options = { limit: flexLimit, tolerance, table, stock }
    if (all && ends.length > 2) {
      const n = searches()
      return runJob('closeAll', Array.from({ length: n }, (_, i) => [{ pieces, active: act }, options, i, n]), all => {
        const r = all.filter(x => x !== null).sort(compareClosed)[0]
        if (!r) return say(t.closeFail)
        commit({ pieces: r.pieces, active: r.active })
        say([fill(t.closeAllDone, { j: r.joined, n: r.added }), r.left > 0 && fill(t.closeLeft, { n: r.left }), r.apart > 0 && t.closeApart, !r.withinStock && mode !== 'budget' && t.closeStock, !r.withinTable && t.closeTable].filter(Boolean).join(' '))
      }, r => (!r ? Infinity : r.final ? 0 : isGood(r) ? graceFor(r) : Infinity))
    }
    runJob('close', [[{ pieces, active: act }, options, 5000]], ([r]) => {
      if (!r) return say(t.closeFail)
      commit({ pieces: r.pieces, active: r.active })
      say([r.added ? fill(t.closeDone, { n: r.added }) : t.closeBent, !r.withinStock && mode !== 'budget' && t.closeStock, !r.withinTable && t.closeTable].filter(Boolean).join(' '))
    })
  }
  const openPrint = () => { noteUse('print'); setPrinting(true) }
  const closing = busy === 'close' || busy === 'closeAll'
  const marks: Marks = data.ratings.find(x => x.id === doc.generated?.id)?.marks ?? {}
  /** Aspect that the number keys rate next. */
  const [turnOf, setTurnOf] = useState<{ id?: string; i: number }>({ i: 0 })
  const next = turnOf.id === doc.generated?.id ? turnOf.i : Math.max(0, ASPECTS.findIndex(a => !marks[a]))
  /** Rate the circuit on the table; giving the same rating again takes it back. */
  const rateCircuit = (aspect: Aspect, n: number) => {
    const g = doc.generated
    if (!g) return
    setData(d => {
      const rest = d.ratings.filter(x => x.id !== g.id)
      const now = { ...d.ratings.find(x => x.id === g.id)?.marks }
      if (now[aspect] === n) delete now[aspect]; else now[aspect] = n
      return { ...d, ratings: Object.keys(now).length ? [...rest, { ...g, marks: now }].slice(-MAX_RATINGS) : rest }
    })
    setTurnOf({ id: g.id, i: (ASPECTS.indexOf(aspect) + 1) % ASPECTS.length })
  }
  const generateCircuit = () => {
    if (busy) return
    if (!total(have)) return say(t.nothing)
    noteUse('generate')
    const seeds = [...crypto.getRandomValues(new Uint32Array(searches()))] // the best one wins
    // Drawn once per press, so that the searches compete within one kind of shape and results vary.
    const { shape, useTaste, style } = data.settings, liked = useTaste ? taste : null
    const theme = shape !== 'any' ? shape : pickTheme(liked, Math.random())
    runJob('generate', seeds.map(seed => [{ taste: liked, style, theme, have, table, flexLimit, ms: GENERATE_MS, seed }]), all => {
      const r = all.reduce((a, b) => (Number(b.closed) - Number(a.closed) || b.score - a.score) > 0 ? b : a)
      const c = connect(r.pieces, tolerance)
      const generated = r.traits ? { id: newId(), theme: r.themed ? theme : 'free' as const, traits: r.traits } : undefined
      commit({ pieces: r.pieces, active: validActive(null, c), generated })
      setReport(r); fit(r.pieces)
    })
  }
  const addTool = (tool: Tool) => {
    const size = tableStuds(table)
    // In a room, the first piece goes wherever a straight fits near the middle.
    const spot = table.room && placeBox(table) ? centreOn([{ id: '', type: 'straight', x: 0, y: 0, a: 0 }], table)[0] : null
    const start = spot ? { x: spot.x, y: spot.y } : table.enabled && !table.room ? { x: size.w / 2 - 8, y: size.h / 2 + 40 > size.h - 6 ? size.h / 2 : size.h / 2 + 40 } : viewCentre()
    const r = place({ pieces, active: act }, tool, tolerance, start)
    if (!r) return say(t.noEnd)
    const bent = r.closedGap === null && bendShut(r)
    if (bent) { commit(bent); return say(t.closeBent) }
    commit(r)
    if (r.closedGap !== null) say(r.closedGap < 0.05 ? t.loopClosed : `${t.loopGap} ${nf.format(r.closedGap * 8)} mm.`)
  }
  // Without a selection, R / S / bend act on the piece placed last, wherever the active end is.
  const movePieces = (ps: Piece[]) => {
    // Moving everything together changes nothing about the circuit itself.
    if (selection.length === pieces.length) return commit({ pieces: ps, active: act, generated: doc.generated }, selection)
    // A dragged line may stop just short of another end: let its flex reach over.
    const moved = new Set(selection), c = connect(ps, tolerance)
    for (const o of autoFlex ? c.open.filter(x => moved.has(x.id)).slice(0, 6) : []) {
      const bent = bendShut({ pieces: ps, active: { id: o.id, port: o.port } })
      if (bent) { commit(bent, selection); return say(t.closeBent) }
    }
    commit({ pieces: ps, active: act }, selection)
  }
  const target = selection.length === 1 ? selection[0] : selection.length ? null : pieces.at(-1)?.id ?? null
  const turn = () => {
    if (selection.length > 1 || !target) return
    const r = flip({ pieces, active: act }, target, tolerance)
    if (r) commit(r, selection); else say(t.held)
  }
  const bend = (d: number) => {
    const p = pieces.find(q => q.id === target)
    if (p?.type === 'flex') commit(setBend({ pieces, active: act }, p.id, (p.bend ?? 0) + d, flexLimit, tolerance), selection)
  }
  const stepBack = () => {
    const id = pieces.at(-1)?.id
    if (id) commit(remove({ pieces, active: null }, [id], tolerance))
  }
  const deleteSelection = () => { if (selection.length) commit(remove({ pieces, active: act }, selection, tolerance)) }
  const copy = () => {
    if (!selection.length) return
    setClip(pieces.filter(p => selection.includes(p.id)))
    say(fill(t.copied, { n: selection.length }))
  }
  const paste = (atMouse: boolean) => {
    if (!clip.length) return
    const r = svgRef.current!.getBoundingClientRect(), m = atMouse ? mouse.current : null
    const at = m ? { x: (m.clientX - r.left - view.x) / view.s, y: (m.clientY - r.top - view.y) / view.s } : viewCentre()
    const added = freeSpot(clip, pieces, table, at), next = [...pieces, ...added]
    commit({ pieces: next, active: validActive(act, connect(next, tolerance)) }, added.map(p => p.id))
  }
  const nextEnd = (d: number) => {
    if (!conn.open.length) return
    const i = conn.open.findIndex(o => samePort(o, act)), n = conn.open.length
    setActive(conn.open[(i + d + n) % n]); setSelection([])
  }

  // ---- Keyboard ----
  const onKey = useRef<(e: KeyboardEvent) => void>(() => {})
  onKey.current = e => {
    const el = e.target as HTMLElement
    if (printing || link) return
    if (el.closest?.('input:not([type=checkbox]):not([type=range]), select, textarea') || e.altKey) return
    // e.key, not e.code: German keyboards swap Y and Z.
    const k = e.key.toLowerCase()
    if (editing) {
      if (ed.key(e)) return e.preventDefault()
      // What is typed while drawing goes into the measure box; track shortcuts rest.
      if (ed.drafting || !(k === '0' || (k === 'p' && (e.ctrlKey || e.metaKey)))) return
    }
    const done = () => e.preventDefault()
    if (e.ctrlKey || e.metaKey) {
      if (k === 'z') { done(); travel(!e.shiftKey) }
      else if (k === 'y') { done(); travel(false) }
      else if (k === 'p') { done(); if (pieces.length) openPrint() }
      else if (k === 'a') { done(); selectAll() }
      else if (k === 'c' && selection.length) { done(); copy() }
      else if (k === 'v' && clip.length) { done(); if (!e.repeat) paste(true) }
      return
    }
    const tool = TOOLS.find(x => x.key === k)
    if (tool) { done(); addTool(tool) }
    else if (k === 's') { done(); stepBack() }
    else if (k === 'delete' || k === 'backspace') { done(); if (selection.length) deleteSelection(); else stepBack() }
    else if (k === 'r') { done(); turn() }
    // Tab keeps its normal job once focus is on a control.
    else if (k === 'tab' && (el === document.body || el.closest?.('.canvas'))) { done(); nextEnd(e.shiftKey ? -1 : 1) }
    else if (k === ',') { done(); bend(-1) }
    else if (k === '.') { done(); bend(1) }
    else if (k === '0') { done(); fit() }
    else if (k === 'g') { done(); if (!e.repeat) closeCircuit(!e.shiftKey) }
    else if (/^[1-5]$/.test(k) && mode === 'consume' && doc.generated) { done(); rateCircuit(ASPECTS[next], Number(k)) }
    else if (k === 'n' && mode === 'consume') { done(); if (!e.repeat) generateCircuit() }
    else if (k === 'escape') { setSelection([]); setHelp(false) }
  }
  useEffect(() => {
    const f = (e: KeyboardEvent) => onKey.current(e)
    window.addEventListener('keydown', f)
    return () => window.removeEventListener('keydown', f)
  }, [])

  // ---- Side effects ----
  useEffect(() => { if (!save(data)) say(DICTS[lang].saveError) }, [data, lang, say])
  useEffect(() => { document.documentElement.lang = lang }, [lang])
  // Only when another layout is opened, not on every edit.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(() => { fit(); ed.reset() }, [data.current])
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(() => { fit(); ed.rest() }, [editing, doc.inRoom])
  useEffect(() => {
    if (!toast) return
    const id = setTimeout(() => setToast(null), 4000)
    return () => clearTimeout(id)
  }, [toast])
  useEffect(() => () => workers.current.forEach(w => w.terminate()), [])
  // Keep the active end on screen while building with the keyboard.
  const actPose = act && worldPorts(pieces.find(p => p.id === act.id)!)[act.port]
  const actKey = actPose && `${actPose.x.toFixed(1)},${actPose.y.toFixed(1)}`
  useEffect(() => {
    if (!actPose || !svgRef.current) return
    const r = svgRef.current.getBoundingClientRect(), m = Math.min(70, r.width / 4, r.height / 4)
    setView(v => {
      const x = actPose.x * v.s + v.x, y = actPose.y * v.s + v.y
      const inside = x > m && y > m && x < r.width - m && y < r.height - m
      return inside ? v : { ...v, x: r.width / 2 - actPose.x * v.s, y: r.height / 2 - actPose.y * v.s }
    })
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [actKey])

  // ---- Dragging from the palette ----
  const dropGhost = (e: RPE, tool: Tool) => {
    const r = svgRef.current!.getBoundingClientRect()
    if (e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom) return null
    const p = toolPiece(tool), b = layoutBounds([p])!
    const w = { x: (e.clientX - r.left - view.x) / view.s, y: (e.clientY - r.top - view.y) / view.s }
    const free = { ...p, x: p.x + w.x - (b.x0 + b.x1) / 2, y: p.y + w.y - (b.y0 + b.y1) / 2 }
    // Left/right tools always join by their own entry, so the curve bends the way the icon shows.
    const from = worldPorts(free)[tool.entry]
    const near = conn.open.map(o => ({ o, d: Math.min(dist(o.pose, from), dist(o.pose, w)) })).sort((a, z) => a.d - z.d)[0]
    if (near && near.d <= SNAP_RADIUS * 1.5) return { piece: attach(free, tool.entry, near.o.pose), at: near.o.pose as Pt }
    const s = snap([free], pieces, tolerance, SNAP_RADIUS)
    return { piece: s.pieces[0], at: s.at }
  }
  const toolMove = (e: RPE) => {
    const d = drag.current
    if (!d) return
    if (!d.moved && Math.hypot(e.clientX - d.sx, e.clientY - d.sy) < 6) return
    d.moved = true
    setGhost(dropGhost(e, d.tool))
  }
  const toolUp = (e: RPE) => {
    const d = drag.current
    drag.current = null
    setGhost(null)
    if (!d?.moved) return
    suppressClick.current = true
    setTimeout(() => { suppressClick.current = false })
    const g = dropGhost(e, d.tool)
    if (!g) return
    const piece = { ...g.piece, id: newId() }, next = [...pieces, piece], c = connect(next, tolerance)
    const open = c.open.filter(o => o.id === piece.id)
    const exit = open.find(o => o.port === d.tool.exit) ?? open[0]
    const dropped: Edit = { pieces: next, active: validActive(exit ?? null, c) }, bent = exit && bendShut(dropped)
    commit(bent || dropped)
    if (bent) say(t.closeBent)
  }

  // ---- Documents ----
  const openDoc = (d: Doc) => {
    stopJob(); setReport(null)
    setData(s => ({ ...s, docs: [...s.docs, d], current: d.id }))
    setHistory(NO_HISTORY); setSelection([]); setActive(null)
  }
  const switchDoc = (id: string) => { stopJob(); setReport(null); setData(s => ({ ...s, current: id })); setHistory(NO_HISTORY); setSelection([]); setActive(null) }
  const deleteDoc = () => {
    if (!confirm(t.confirmDelete)) return
    stopJob(); setReport(null)
    const rest = data.docs.filter(d => d.id !== doc.id), docs = rest.length ? rest : [newDoc(t.untitled)]
    setData(s => ({ ...s, docs, current: docs[0].id }))
    setHistory(NO_HISTORY); setSelection([]); setActive(null)
  }
  const importFile = async (f: File | undefined) => {
    if (!f) return
    let d: Doc | null = null
    try { d = f.size < 5e6 ? parseDoc(JSON.parse(await f.text())) : null } catch { /* reported below */ }
    if (d) openDoc({ ...d, name: d.name || t.untitled }); else say(t.importError)
  }

  const [link, setLink] = useState<string | null>(null)
  const copyText = async (text: string, done: string) => {
    try { await navigator.clipboard.writeText(text); say(done) } catch { setLink(text) } // not allowed: show it, to copy by hand
  }
  const share = async () => {
    try { await copyText(location.href.split('#')[0] + await toHash(doc), t.linkCopied) } catch { say(t.linkFail) }
  }
  /** A link with a layout opens it next to the user's own ones. */
  const openLink = useRef(() => {})
  openLink.current = () => {
    const { hash } = location
    if (!isShared(hash)) return
    // At once, so that reloading the page does not add it again.
    window.history.replaceState(null, '', location.pathname + location.search)
    void fromHash(hash).then(d => {
      if (!d) return say(t.linkBad)
      setTab('count')
      const same = latest.current.docs.find(x => toCompact(x) === toCompact(d))
      if (same) switchDoc(same.id); else openDoc({ ...d, name: d.name || t.untitled })
      say(t.linkOpened)
    })
  }
  const latest = useRef(data)
  latest.current = data
  useEffect(() => {
    const f = () => openLink.current()
    f()
    window.addEventListener('hashchange', f)
    return () => window.removeEventListener('hashchange', f)
  }, [])

  // ---- Status ----
  const b = layoutBounds(pieces)
  const metres = useMemo(() => pieces.reduce((n, p) =>
    n + centreLines(p).reduce((s, l) => s + l.slice(1).reduce((q, a, i) => q + dist(a, l[i]), 0), 0), 0) * CM_PER_STUD / 100, [pieces])
  const leftover = missing(have, need)
  const targetPiece = pieces.find(p => p.id === target)
  const remaining = (type: PieceType) =>
    Math.min(...(Object.keys(CONSUMES[type]) as PieceType[]).map(k => have[k] - need[k]))
  const zoom = (k: number) => {
    const r = svgRef.current!.getBoundingClientRect()
    setView(v => zoomAt(v, { x: r.width / 2, y: r.height / 2 }, k))
  }

  return (
    <div className="app">
      <header>
        <h1><span aria-hidden className="logo" />Brick Track Planner</h1>
        <div className="group">
          <select aria-label={t.layout} value={doc.id} onChange={e => { switchDoc(e.target.value); e.target.blur() }}>
            {data.docs.map(d => <option key={d.id} value={d.id}>{d.name || t.untitled}</option>)}
          </select>
          <input className="name" aria-label={t.name} value={doc.name} maxLength={80} onChange={e => setDoc({ name: e.target.value })} />
          <button className="btn" onClick={() => openDoc(newDoc(`${t.untitled} ${data.docs.length + 1}`))}>{t.newLayout}</button>
          <button className="btn" onClick={() => openDoc({ ...structuredClone(doc), id: newId(), name: `${doc.name} (${t.copy})` })}>{t.duplicate}</button>
          <button className="btn" onClick={deleteDoc}>{t.deleteLayout}</button>
        </div>
        <div className="group end">
          <button className="btn" onClick={() => fileRef.current!.click()}>{t.import}</button>
          <button className="btn" onClick={() => download(new Blob([JSON.stringify({ name: doc.name, table: doc.table, room: doc.room, inRoom: doc.inRoom, pieces }, null, 1)], { type: 'application/json' }), fileName(doc.name) + '.json')}>{t.export}</button>
          <button className="btn" disabled={!pieces.length && !doc.room.length} title={t.shareHint} onClick={() => void share()}>{t.share}</button>
          <button className="btn" disabled={!pieces.length} onClick={() => exportImage({ ...doc, table }, need, t, data.settings.sections ? sections : null, data.settings.counts, format).catch(() => say(t.imageError))}>{t.image}</button>
          <button className="btn" disabled={!pieces.length} onClick={openPrint}>{t.print}</button>
          <input ref={fileRef} type="file" accept=".json,application/json" hidden onChange={e => { void importFile(e.target.files?.[0]); e.target.value = '' }} />
          <select aria-label={t.language} value={lang} onChange={e => { const v = e.target.value; setData(d => ({ ...d, lang: v })); e.target.blur() }}>
            <option value="en">English</option><option value="es">Español</option><option value="de">Deutsch</option>
          </select>
        </div>
      </header>

      <nav className="palette" aria-label={t.tools} inert={editing}>
        <div className="mode" role="group">
          {MODES.map(m => <button key={m} aria-pressed={mode === m}
            onClick={() => setData(d => ({ ...d, settings: { ...d.settings, mode: m } }))}>{m === 'stock' ? t.stockMode : m === 'budget' ? t.budgetMode : t.consumeMode}</button>)}
        </div>
        {mode === 'consume' && <section className="consume">
          <div className="mode" role="group" aria-label={t.style}>
            {(['pretty', 'most'] as const).map(x => <button key={x} aria-pressed={data.settings.style === x}
              onClick={() => setData(d => ({ ...d, settings: { ...d.settings, style: x } }))}>{x === 'pretty' ? t.stylePretty : t.styleMost}</button>)}
          </div>
          {data.settings.style === 'pretty' && <div className="mode" role="group" aria-label={t.shape}>
            {SHAPES.map(x => <button key={x} aria-pressed={data.settings.shape === x} title={t.shapeHints[x]}
              onClick={() => setData(d => ({ ...d, settings: { ...d.settings, shape: x } }))}>{t.shapes[x]}</button>)}
          </div>}
          <button className="btn primary" disabled={busy === 'close'} onClick={() => (busy ? stopJob() : generateCircuit())}>
            {busy === 'generate' ? <>{t.generating} {t.cancel}</> : <>{t.generate} <kbd>N</kbd></>}</button>
          <p className="hint">{t.generateHint}</p>
          {report && <div className="report">
            {report.reason && <p>{report.reason === 'table' ? t.smallTable : fill(t.shortCurves, { n: report.short })}</p>}
            {!report.reason && !report.themed && data.settings.style === 'pretty' && ['s', 'c', 'corner'].includes(data.settings.shape) && <p>{t.noShape}</p>}
            <p>{total(leftover) ? <>{fill(t.usedSome, { u: total(report.used), n: total(have) })} {PIECE_TYPES.filter(k => leftover[k]).map(k => `${leftover[k]} ${t.pieces[k]}`).join(' · ')}</> : fill(t.usedAll, { n: total(have) })}</p>
            {total(leftover) > 0 && <p>{t.tryAgain}{data.settings.style === 'pretty' && ` ${t.tryMost}`}</p>}
          </div>}
          {doc.generated && <div className="rate">
            <b>{t.rate}</b>
            {ASPECTS.map((a, i) => <div key={a} className={`aspect ${i === next ? 'next' : ''}`} title={t.aspectHints[a]}>
              <span>{t.aspects[a]}</span>
              <div className="stars" role="group" aria-label={t.aspects[a]}>
                {[1, 2, 3, 4, 5].map(n => <button key={n} className={n <= (marks[a] ?? 0) ? 'on' : ''} aria-pressed={n === marks[a]} aria-label={`${t.aspects[a]}: ${fill(t.starsLabel, { n })}`} title={`${t.aspectHints[a]} · ${t.starTitles[n - 1]}`}
                  onClick={() => rateCircuit(a, n)}>★</button>)}
              </div>
            </div>)}
          </div>}
          {data.ratings.length > 0 ? <details className="learned">
            <summary>{fill(t.learned, { n: data.ratings.length })}</summary>
            {learned && learned.likes.length > 0 && <p><b>{t.likes}</b> {learned.likes.map(k => t.traits[k]).join(', ')}</p>}
            {learned && learned.dislikes.length > 0 && <p><b>{t.dislikes}</b> {learned.dislikes.map(k => t.traits[k]).join(', ')}</p>}
            {learned && !learned.likes.length && !learned.dislikes.length && <p>{t.learnedLittle}</p>}
            <label className="check"><input type="checkbox" checked={data.settings.useTaste} onChange={e => { const on = e.target.checked; setData(d => ({ ...d, settings: { ...d.settings, useTaste: on } })) }} />{t.useTaste}</label>
          </details> : doc.generated && <p className="hint">{t.rateHint}</p>}
        </section>}
        <div className="tools">
          {TOOLS.map(tool => {
            const left = remaining(tool.type), stock = mode !== 'budget'
            return <button key={tool.id} className="tool" data-tool={tool.id}
              onPointerDown={e => { if (e.button === 0) { drag.current = { tool, sx: e.clientX, sy: e.clientY, moved: false }; e.currentTarget.setPointerCapture(e.pointerId) } }}
              onPointerMove={toolMove} onPointerUp={toolUp} onPointerCancel={() => { drag.current = null; setGhost(null) }}
              onClick={e => { if (!suppressClick.current) { addTool(tool); if (e.detail) e.currentTarget.blur() } }}>
              <ToolIcon tool={tool} />
              <span className="tool-name" style={{ color: SECTION_COLOR[tool.id as SectionKind] }}>{t.toolNames[tool.id]}</span>
              <kbd>{tool.key.toUpperCase()}</kbd>
              <span className={`count ${stock && left < 0 ? 'bad' : ''}`}>{stock ? `${left} ${t.left}` : `× ${tool.type === 'curve' ? inSections(tool.id as SectionKind) : need[tool.type]}`}</span>
            </button>
          })}
        </div>
        <p className="hint">{t.toolsHint}</p>
        <h2>{t.templates}</h2>
        <div className="templates" title={t.templatesReplace}>
          {TEMPLATES.map(id => <button key={id} className="btn" onClick={() => { const e = template(id, table); commit(e); fit(e.pieces) }}>{t.templateNames[id]}</button>)}
        </div>
        <p className="hint">{t.templatesReplace}</p>
      </nav>

      <main onPointerMove={e => { mouse.current = { clientX: e.clientX, clientY: e.clientY } }} onPointerLeave={() => { mouse.current = null }}>
        <Canvas svgRef={svgRef} view={view} setView={setView} pieces={pieces} table={table} conn={conn} active={act} selection={selection}
          overlaps={overlaps} wrong={wrong} tolerance={tolerance} ghost={ghost} sections={data.settings.sections ? sections : null} counts={data.settings.counts} t={t}
          onSelect={setSelection} onActive={a => { setActive(a); setSelection([]) }}
          onMove={movePieces} onTable={resizeTable} editor={editing ? ed : null} format={format} />
        {!pieces.length && !ghost && !editing && <div className="empty"><b>{t.emptyTitle}</b><span>{t.emptyText}</span></div>}
        {editing && <form className="bar command" onSubmit={e => { e.preventDefault(); ed.enter(); typedRef.current?.blur() }}>
          <span>{ed.prompt}</span>
          {ed.drafting && <>
            <input ref={typedRef} aria-label={t.measure} placeholder={ed.tool === 'rect' ? '400x300' : '350<90'} value={ed.typed} onChange={e => ed.setTyped(e.target.value)}
              onKeyDown={e => { if (e.key === 'Escape') { if (ed.typed) ed.setTyped(''); else ed.cancel(); e.currentTarget.blur() } }} />
            {ed.canClose && <button type="button" className="btn primary" onClick={() => ed.finish(true)}>{t.closeLine} <kbd>C</kbd></button>}
            {ed.tool === 'line' && <button type="button" className="btn" onClick={() => ed.finish()}>{t.finishLine} <kbd>↵</kbd></button>}
            <button type="button" className="btn" onClick={ed.cancel}>{t.cancel}</button>
          </>}
        </form>}
        {!editing && <div className="bar top">
          <button className="btn" disabled={!history.past.length} onClick={() => travel(true)}>{t.undo}</button>
          <button className="btn" disabled={!history.future.length} onClick={() => travel(false)}>{t.redo}</button>
          <button className="btn" disabled={!pieces.length} onClick={selectAll}>{t.selectAll}</button>
          <button className="btn primary" disabled={ends.length < 2 && !busy} onClick={() => (closing ? stopJob() : closeCircuit(true))}>{closing ? <>{t.closing} {t.cancel}</> : <>{ends.length > 3 ? t.closeEvery : t.closeLoop} <kbd>G</kbd></>}</button>
          {ends.length > 2 && !busy && <button className="btn" title={t.closeOneHint} onClick={() => closeCircuit(false)}>{t.closeOne}</button>}
          {targetPiece && localPorts(targetPiece).length > 1 && <button className="btn" onClick={turn}>{t.turn} <kbd>R</kbd></button>}
          {targetPiece?.type === 'flex' && <>
            <button className="btn" onClick={() => bend(-1)} aria-label={`${t.bend} −`}>↶ <kbd>,</kbd></button>
            <output>{nf.format(targetPiece.bend ?? 0)}°</output>
            <button className="btn" onClick={() => bend(1)} aria-label={`${t.bend} +`}>↷ <kbd>.</kbd></button>
          </>}
          {selection.length > 0 && <><span>{selection.length} {t.selected}</span><button className="btn" title="Ctrl+C" onClick={copy}>{t.copyPieces}</button><button className="btn" onClick={deleteSelection}>{t.del}</button></>}
          {clip.length > 0 && <button className="btn" title="Ctrl+V" onClick={() => paste(false)}>{t.paste}</button>}
        </div>}
        <div className="bar zoom">
          <button className="btn" aria-label={t.zoomIn} onClick={() => zoom(1.3)}>+</button>
          <button className="btn" aria-label={t.zoomOut} onClick={() => zoom(1 / 1.3)}>−</button>
          <button className="btn" onClick={() => fit()}>{t.fit}</button>
          <button className="btn toggle" aria-pressed={data.settings.sections} title={t.sectionsHint} onClick={() => setData(d => ({ ...d, settings: { ...d.settings, sections: !d.settings.sections } }))}>{t.sections}</button>
          <button className="btn" aria-expanded={help} onClick={() => setHelp(!help)}>{t.shortcuts}</button>
        </div>
        {help && <div className="help">
          <dl>
            {TOOLS.map(x => <div key={x.id}><dt><kbd>{x.key.toUpperCase()}</kbd></dt><dd>{t.toolNames[x.id]}</dd></div>)}
            <div><dt><kbd>G</kbd></dt><dd>{t.closeEvery}</dd></div>
            <div><dt><kbd>⇧ G</kbd></dt><dd>{t.closeOne}</dd></div>
            <div><dt><kbd>Ctrl A</kbd></dt><dd>{t.selectAll}</dd></div>
            <div><dt><kbd>Ctrl C</kbd></dt><dd>{t.copyPieces}</dd></div>
            <div><dt><kbd>Ctrl V</kbd></dt><dd>{t.kPaste}</dd></div>
            {mode === 'consume' && <div><dt><kbd>N</kbd></dt><dd>{t.generate}</dd></div>}
            {mode === 'consume' && <div><dt><kbd>1</kbd>–<kbd>5</kbd></dt><dd>{t.rate}</dd></div>}
            <div><dt><kbd>S</kbd></dt><dd>{t.kBack}</dd></div>
            <div><dt><kbd>Tab</kbd></dt><dd>{t.kNext}</dd></div>
            <div><dt><kbd>R</kbd></dt><dd>{t.kTurn}</dd></div>
            <div><dt><kbd>,</kbd> <kbd>.</kbd></dt><dd>{t.kBend}</dd></div>
            <div><dt><kbd>Ctrl Z</kbd></dt><dd>{t.undo}</dd></div>
            <div><dt><kbd>Ctrl P</kbd></dt><dd>{t.print}</dd></div>
            <div><dt><kbd>0</kbd></dt><dd>{t.fit}</dd></div>
          </dl>
          <p>{t.kPan}</p><p>{t.kDouble}</p><p>{t.kRoom}</p>
        </div>}
        <div aria-live="polite">{toast && <div className="toast" key={toast.n}>{toast.text}</div>}</div>
        {pieces.length > 0 && !editing && <div className="bar status">
          <span className={conn.open.length ? '' : 'good'}>{conn.open.length ? `${t.openEnds}: ${conn.open.length}` : t.closed}</span>
          {overlaps.size > 0 && <span className="bad">{t.overlaps}: {overlaps.size}</span>}
          {outside.size > 0 && <span className="bad">{doc.inRoom ? (doc.room.some(w => w.thing) ? t.outsideOrThing : t.outsideRoom) : t.outside}: {outside.size}</span>}
          {tooBent.length > 0 && <span className="bad" title={t.tooBentHint}>{t.tooBent}: {tooBent.length}</span>}
          {b && <span>{t.size}: {nf.format((b.x1 - b.x0) * CM_PER_STUD)} × {nf.format((b.y1 - b.y0) * CM_PER_STUD)} cm</span>}
          <span>{t.track}: {nf.format(metres)} m</span>
        </div>}
      </main>

      <SidePanel t={t} need={need} have={have} miss={miss} inventory={data.inventory} settings={data.settings} table={doc.table} tab={tab} setTab={setTab}
        inRoom={doc.inRoom} setInRoom={on => { if (on !== doc.inRoom) { stopJob(); setDoc({ inRoom: on }) } }}
        room={<RoomPanel ed={ed} walls={doc.room} settings={data.settings.room} setSettings={room => setData(d => ({ ...d, settings: { ...d.settings, room } }))} format={format} t={t}
          onFit={() => setTimeout(() => fitRef.current())} onCentre={() => { const ps = centreOn(pieces, table); if (ps.length) commit({ pieces: ps, active: act, generated: doc.generated }) }} />}
        setInventory={inventory => setData(d => ({ ...d, inventory }))} setSettings={settings => setData(d => ({ ...d, settings }))}
        ratings={data.ratings.length} onForget={() => { if (confirm(t.confirmForget)) setData(d => ({ ...d, ratings: [] })) }}
        setTable={tb => setDoc({ table: tb })} onCopy={text => void copyText(text, t.listCopied)}
        onCentre={() => { const ps = centreOn(pieces, table); if (ps.length) commit({ pieces: ps, active: act, generated: doc.generated }); fit(ps) }} />
      {link && <div className="link-box" role="dialog" aria-label={t.copyByHand} onKeyDown={e => { if (e.key === 'Escape') setLink(null) }}>
        <p>{t.copyByHand}</p><textarea readOnly autoFocus value={link} rows={6} onFocus={e => e.target.select()} /><button className="btn" onClick={() => setLink(null)}>{t.close}</button>
      </div>}
      {printing && <PrintDialog sections={sections} counts={data.settings.counts} doc={{ ...doc, table }} need={need} t={t} lang={lang} onClose={() => setPrinting(false)} onError={() => say(t.imageError)} />}
    </div>
  )
}
