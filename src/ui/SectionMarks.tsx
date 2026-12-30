import { memo } from 'react'
import { centreLines, offset, toWorld } from '../core/geometry'
import type { Section, SectionKind } from '../core/sections'

export const SECTION_COLOR: Record<SectionKind, string> = { straight: '#44525d', curveL: '#00857a', curveR: '#d9480f', flex: '#7048c6' }
const EDGE = '#c2188b'

/** A coloured stripe along each run of equal pieces, a line where it ends, and how many pieces it has. */
export const SectionMarks = memo(function SectionMarks({ sections, size, labels = true }: { sections: Section[]; labels?: boolean; /** Label height in studs. */ size: number }) {
  return (
    <g className="sections" pointerEvents="none" fontFamily="Segoe UI, Arial, sans-serif">
      {sections.map((s, i) => <path key={i} fill="none" stroke={SECTION_COLOR[s.kind]} strokeWidth={1.8} d={s.pieces.map(p => 'M' + centreLines(p)[0].map(q => { const w = toWorld(p, q); return `${w.x.toFixed(2)} ${w.y.toFixed(2)}` }).join('L')).join('')} />)}
      <path fill="none" stroke={EDGE} strokeWidth={1.3} strokeLinecap="round" d={sections.flatMap(s => s.ends).map(e => { const a = offset(e, 6), b = offset(e, -6); return `M${a.x.toFixed(2)} ${a.y.toFixed(2)}L${b.x.toFixed(2)} ${b.y.toFixed(2)}` }).join('')} />
      {labels && sections.map((s, i) => {
        const text = `${s.kind === 'curveL' ? '↰ ' : s.kind === 'curveR' ? '↱ ' : ''}${s.pieces.length}`, w = size * (0.55 + 0.52 * text.length)
        return <g key={i} className="section-label" data-kind={s.kind} transform={`translate(${s.at.x} ${s.at.y})`}>
          <rect x={-w / 2} y={-size / 2} width={w} height={size} rx={size / 2} fill={SECTION_COLOR[s.kind]} stroke="#fff" strokeWidth={size * 0.08} />
          <text y={size * 0.26} textAnchor="middle" fontSize={size * 0.74} fontWeight={700} fill="#fff">{text}</text>
        </g>
      })}
    </g>
  )
})
