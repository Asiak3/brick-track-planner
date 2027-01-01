import { memo } from 'react'
import { boundsOf, dist, type Pt } from '../core/geometry'
import { across, angleOf, cm, edgesOf, onFloor, outlineOf, readThing, type Wall } from '../core/room'

const path = (w: Wall) => 'M' + w.points.map(p => `${p.x.toFixed(3)} ${p.y.toFixed(3)}`).join('L') + (w.closed ? 'Z' : '')
const WALL = '#59636b'

/** Floor and walls. The outline is drawn outside its line, because that line is the inner face, as measured. */
export const RoomShape = memo(function RoomShape({ walls, floor = '#c5dabd', pattern }: { walls: Wall[]; floor?: string; pattern?: string }) {
  const outline = outlineOf(walls)
  return (
    <g className="room" strokeLinejoin="miter" strokeMiterlimit={6}>
      {outline && <>
        <path d={path(outline)} fill="none" stroke={WALL} strokeWidth={16} />
        <path d={path(outline)} fill={floor} fillRule="evenodd" />
        {pattern && <path d={path(outline)} fill={pattern} fillRule="evenodd" />}
      </>}
      {walls.map((w, i) => w !== outline && <path key={i} className="wall" d={path(w)} data-thing={w.thing} fill={w.thing ? '#d9bd94' : w.closed ? '#a9b2b8' : 'none'} stroke={w.thing ? '#8a6b48' : WALL} strokeWidth={w.closed ? 1.5 : 4} />)}
      {walls.map((w, i) => w.thing && <ThingName key={`n${i}`} wall={w} />)}
    </g>
  )
})

/** Name, or size in cm without one, written along the longer side. */
function ThingName({ wall }: { wall: Wall }) {
  const { w, h, name } = readThing(wall), text = name || `${Math.round(cm(w))} × ${Math.round(cm(h))}`
  const b = boundsOf(wall.points)!, x = b.x1 - b.x0, y = b.y1 - b.y0, size = Math.min(12, Math.min(x, y) * 0.4, (Math.max(x, y) * 0.9) / (0.56 * text.length))
  return <text transform={`translate(${(b.x0 + b.x1) / 2} ${(b.y0 + b.y1) / 2}) rotate(${y > x * 1.2 ? -90 : 0})`} y={size * 0.35} textAnchor="middle" fontSize={size} fontWeight={600} fill="#4d3a22" fontFamily="Segoe UI, Arial, sans-serif" pointerEvents="none">{text}</text>
}

/** Text along a line, never upside down, on the side of the wall away from the floor. */
export function Measure({ a, b, text, size, side, on, onPick }: { a: Pt; b: Pt; text: string; size: number; side: number; on?: boolean; onPick?: () => void }) {
  let turn = -angleOf(a, b)
  while (turn <= -90) turn += 180
  while (turn > 90) turn -= 180
  const m = across(a, b), x = (a.x + b.x) / 2 + m.x * side, y = (a.y + b.y) / 2 + m.y * side, w = size * (0.6 + 0.56 * text.length)
  return <g className="measure" transform={`translate(${x} ${y}) rotate(${turn})`} style={onPick && { cursor: 'pointer' }} pointerEvents={onPick ? undefined : 'none'}
    onPointerDown={onPick && (e => { if (e.button === 0) { e.stopPropagation(); onPick() } })}>
    <rect x={-w / 2} y={-size * 0.7} width={w} height={size * 1.4} rx={size * 0.3} fill={on ? '#1769e0' : '#fff'} fillOpacity={0.92} stroke="#59636b" strokeWidth={size * 0.06} />
    <text y={size * 0.35} textAnchor="middle" fontSize={size} fontWeight={600} fill={on ? '#fff' : '#222b33'}>{text}</text>
  </g>
}

export function RoomMeasures({ walls, size, format, picked, onPick }: { walls: Wall[]; size: number; format: (cm: number) => string; picked?: { w: number; i: number } | null; onPick?: (w: number, i: number) => void }) {
  return <g fontFamily="Segoe UI, Arial, sans-serif">{edgesOf(walls).filter(e => !walls[e.w].thing).map(({ a, b, w, i }) => {
    const l = dist(a, b), text = format(cm(l)), on = picked?.w === w && picked.i === i
    if (!on && l < size * 0.56 * text.length) return null
    const m = across(a, b), mid = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 }, outer = walls[w] === outlineOf(walls)
    const side = onFloor({ x: mid.x + m.x, y: mid.y + m.y }, walls) ? -1 : 1
    return <Measure key={`${w}-${i}`} a={a} b={b} text={text} size={size} side={side * ((outer ? 8 : 2) + size)} on={on} onPick={onPick && (() => onPick(w, i))} />
  })}</g>
}
