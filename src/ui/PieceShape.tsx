import { memo } from 'react'
import { centreLines, footprint, offset, worldPorts, type Piece, type Pose, type Pt } from '../core/geometry'
import type { PieceType } from '../core/catalog'

// Colours are inline attributes, not CSS, so that the exported image looks the same.
const SLEEPER = '#6d757b', RAIL = '#2b3238'
const path = (pts: Pt[]) => 'M' + pts.map(p => `${p.x.toFixed(3)} ${p.y.toFixed(3)}`).join('L')

/** Poses every ~4 studs along a centre line, for the sleepers. */
function sleepers(line: Pose[], count: number): Pose[] {
  return Array.from({ length: count }, (_, i) => {
    const t = ((i + 0.5) / count) * (line.length - 1), k = Math.min(Math.floor(t), line.length - 2), f = t - k
    const a = line[k], b = line[k + 1]
    return { x: a.x + (b.x - a.x) * f, y: a.y + (b.y - a.y) * f, h: a.h + (b.h - a.h) * f }
  })
}
const SLEEPERS: Record<PieceType, number> = { straight: 4, curve: 4, flex: 1, switchL: 8, switchR: 8, crossing: 4, ramp: 3, cross: 4, dcross: 12 }

export const PieceShape = memo(function PieceShape({ piece, tint }: { piece: Piece; tint?: string }) {
  const lines = centreLines(piece)
  const local: Piece = { ...piece, x: 0, y: 0, a: 0 }
  const isSwitch = piece.type === 'switchL' || piece.type === 'switchR'
  return (
    <g transform={`translate(${piece.x} ${piece.y}) rotate(${piece.a})`}>
      {footprint(local).map((q, i) => <path key={i} d={path(q) + 'Z'} fill={tint ?? '#000'} fillOpacity={tint ? 0.5 : 0.001} />)}
      {piece.type === 'crossing' && <>
        <rect x={0.4} y={-8} width={15.2} height={16} rx={0.6} fill="#8d9499" />
        <path d="M8 -7.5V-4.6M8 4.6V7.5" stroke="#fff" strokeWidth={0.7} />
      </>}
      {lines.map((line, i) => sleepers(line, SLEEPERS[piece.type]).map((s, j) =>
        <path key={`${i}-${j}`} d={path([offset(s, 4), offset(s, -4)])} stroke={piece.type === 'flex' ? '#8a9298' : SLEEPER} strokeWidth={2} />))}
      {piece.type === 'crossing' && <rect x={1} y={-1.9} width={14} height={3.8} fill="#a7adb1" />}
      {piece.type === 'ramp' && <path d="M5 -4H12V4H5Z" fill="#a7adb1" />}
      {lines.map((line, i) => [2.5, -2.5].map(d =>
        <path key={`${i}${d}`} d={path(line.map(p => offset(p, d)))} fill="none" stroke={RAIL} strokeWidth={0.85} />))}
      {isSwitch && <g transform={`translate(5 ${piece.type === 'switchL' ? 5.6 : -5.6})`}>
        <rect x={-2} y={-1.4} width={4} height={2.8} rx={0.5} fill={RAIL} /><circle r={0.8} fill="#f5c518" />
      </g>}
    </g>
  )
})

/** A light line across every end, drawn above the track so that each piece can be told apart. */
export const JointLines = memo(function JointLines({ pieces }: { pieces: Piece[] }) {
  const d = pieces.flatMap(p => worldPorts(p).map(q => path([offset(q, 4.4), offset(q, -4.4)]))).join('')
  return d ? <path d={d} fill="none" stroke="#fffdf2" strokeWidth={0.55} strokeLinecap="round" pointerEvents="none" /> : null
})
