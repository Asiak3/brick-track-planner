import { Fragment, useState, type ReactNode } from 'react'
import { PIECE_TYPES, SETS, type Counts } from '../core/catalog'
import { RETIRED, suggestOldPacks, suggestPacks, total, type Inventory } from '../core/budget'
import type { Table } from '../core/layout'
import { TABLE_MAX, TABLE_MIN, type Settings } from '../core/storage'
import { fill, type Dict } from '../i18n'

function Num({ label, value, onChange, max = 999, min = 0, unit }: { label: string; value: number; onChange: (n: number) => void; max?: number; min?: number; unit?: string }) {
  // Keep the raw text while typing so that clearing the box does not snap to a limit.
  const [text, setText] = useState<string | null>(null)
  const clamp = (n: number) => Math.min(max, Math.max(min, Math.round(n)))
  const step = unit ? 5 : 1
  return (
    <span className="num">
      <button type="button" aria-label={`${label} −`} disabled={value <= min} onClick={() => onChange(clamp(value - step))}>−</button>
      <input inputMode="numeric" aria-label={label} value={text ?? value}
        onChange={e => {
          const v = e.target.value.replace(/\D/g, '')
          setText(v)
          if (v && Number(v) >= min && Number(v) <= max) onChange(Number(v))
        }}
        onBlur={() => { if (text !== null) onChange(clamp(Number(text || min))); setText(null) }} />
      {unit && <i>{unit}</i>}
      <button type="button" aria-label={`${label} +`} disabled={value >= max} onClick={() => onChange(clamp(value + step))}>+</button>
    </span>
  )
}

interface Props {
  t: Dict; need: Counts; have: Counts; miss: Counts
  inventory: Inventory; setInventory: (i: Inventory) => void
  ratings: number; onForget: () => void
  settings: Settings; setSettings: (s: Settings) => void
  table: Table; setTable: (t: Table) => void; onCentre: () => void
  onCopy: (text: string) => void
  tab: Tab; setTab: (t: Tab) => void
  inRoom: boolean; setInRoom: (on: boolean) => void; /** Tools for the walls. */ room: ReactNode
}
export type Tab = 'count' | 'inventory' | 'room' | 'settings'

export function SidePanel(p: Props) {
  const { t, settings, inventory, tab, setTab } = p
  const place = p.inRoom ? 'room' : p.table.enabled ? 'table' : 'none'
  const tabs: [Tab, string][] = [['count', t.tabCount], ['inventory', t.tabInventory], ['room', t.tabRoom], ['settings', t.tabSettings]]
  return (
    <aside className="side">
      <div className="tabs" role="tablist">
        {tabs.map(([id, label]) => <button key={id} role="tab" aria-selected={tab === id} onClick={() => setTab(id)}>{label}</button>)}
      </div>
      <div className="side-body" role="tabpanel">
        {tab === 'count' && <Count {...p} />}
        {tab === 'inventory' && <>
          <h2>{t.sets}</h2><p className="hint">{t.setsHint}</p>
          {[SETS.filter(s => !s.theme), SETS.filter(s => s.theme)].map((list, i) => <Fragment key={i}>{i > 0 && <h2>{t.otherSets}</h2>}<ul className="rows">
            {list.map(s => <li key={s.id}>
              <div><b>{s.id}</b> {s.name} <small>{s.theme && `${s.theme} · `}{s.year}</small>
                <small className="contents">{PIECE_TYPES.filter(k => s.parts[k]).map(k => `${s.parts[k]} ${t.pieces[k]}`).join(' · ')}</small></div>
              <Num label={`${s.id} ${s.name}`} value={inventory.sets[s.id] ?? 0} onChange={n => p.setInventory({ ...inventory, sets: { ...inventory.sets, [s.id]: n } })} />
            </li>)}
          </ul></Fragment>)}
          <h2>{t.loose}</h2>
          <ul className="rows">
            {PIECE_TYPES.map(k => <li key={k}><div>{t.pieces[k]}</div>
              <Num label={t.pieces[k]} max={9999} value={inventory.loose[k]} onChange={n => p.setInventory({ ...inventory, loose: { ...inventory.loose, [k]: n } })} /></li>)}
          </ul>
        </>}
        {tab === 'room' && <>
          <div className="mode place" role="group" aria-label={t.placeLabel}>
            {([['table', t.table], ['room', t.room], ['none', t.placeNone]] as const).map(([id, label]) => <button key={id} aria-pressed={place === id}
              onClick={() => { p.setInRoom(id === 'room'); if (id !== 'room') p.setTable({ ...p.table, enabled: id === 'table' }) }}>{label}</button>)}
          </div>
          {place === 'none' && <p className="hint">{t.placeNoneHint}</p>}
          {place === 'room' && p.room}
          {place === 'table' && <>
            <ul className="rows">
              <li><div>{t.width}</div><Num unit="cm" label={t.width} min={TABLE_MIN} max={TABLE_MAX} value={p.table.w} onChange={w => p.setTable({ ...p.table, w })} /></li>
              <li><div>{t.depth}</div><Num unit="cm" label={t.depth} min={TABLE_MIN} max={TABLE_MAX} value={p.table.h} onChange={h => p.setTable({ ...p.table, h })} /></li>
            </ul>
            <p className="hint">{t.tableHint}</p>
            <button className="btn" onClick={p.onCentre}>{t.centre}</button>
          </>}
        </>}
        {tab === 'settings' && <>
          <h2>{t.tolerance}</h2>
          <label className="slider"><input type="range" aria-label={t.tolerance} min={0.1} max={2} step={0.1} value={settings.tolerance} onChange={e => p.setSettings({ ...settings, tolerance: +e.target.value })} />
            <output>{(settings.tolerance * 8).toFixed(1)} mm</output></label>
          <p className="hint">{t.toleranceHint}</p>
          <h2>{t.pieces.flex}</h2>
          <label className="check"><input type="checkbox" checked={settings.autoFlex} onChange={e => p.setSettings({ ...settings, autoFlex: e.target.checked })} />{t.autoFlex}</label>
          <p className="hint">{t.autoFlexHint}</p>
          <label className="check"><input type="checkbox" checked={settings.counts} onChange={e => p.setSettings({ ...settings, counts: e.target.checked })} />{t.counts}</label>
          <p className="hint">{t.countsHint}</p>
          <h2>{t.flexLimit}</h2>
          <label className="slider"><input type="range" aria-label={t.flexLimit} min={0} max={20} step={0.1} value={settings.flexLimit} onChange={e => p.setSettings({ ...settings, flexLimit: +e.target.value })} />
            <output>{settings.flexLimit}°</output></label>
          <p className="hint">{t.flexHint}</p>
          <h2>{t.ratings}</h2>
          <p>{p.ratings ? fill(t.learned, { n: p.ratings }) : t.noRatings}</p>
          <button className="btn" disabled={!p.ratings} onClick={p.onForget}>{t.forget}</button>
        </>}
      </div>
      <p className="legal">{t.legal} {t.visits} (<a href="https://www.goatcounter.com/help/privacy" target="_blank" rel="noreferrer">GoatCounter</a>).<br /><b>Made by AC for NC</b></p>
    </aside>
  )
}

/** LEGO's own page while a set is sold, else the second-hand market. */
const shopLink = (id: string) => (RETIRED.includes(id) ? `https://www.bricklink.com/v2/catalog/catalogitem.page?S=${id}-1` : `https://www.lego.com/product/${id}`)

function Count({ t, need, have, miss, settings, setSettings, onCopy }: Props) {
  const showOwned = settings.mode !== 'budget' || settings.deduct
  const toBuy = showOwned ? miss : need
  const { packs, spare } = (settings.oldPacks ? suggestOldPacks : suggestPacks)(toBuy)
  const list = Object.entries(packs).filter(([, n]) => n > 0)
  const extra = PIECE_TYPES.filter(k => spare[k] > 0)
  const name = (id: string) => SETS.find(s => s.id === id)!.name
  const asText = () => [`${t.packs}:`, ...list.map(([id, n]) => `☐ ${n} × ${id} ${name(id)}${RETIRED.includes(id) ? ` (${t.retired})` : ''} ${shopLink(id)}`), '', `${t.loosePieces}:`, ...PIECE_TYPES.filter(k => toBuy[k]).map(k => `☐ ${toBuy[k]} × ${t.pieces[k]}`)].join('\n')
  return <>
    <p className="hint">{settings.mode === 'stock' ? t.stockHint : settings.mode === 'budget' ? t.budgetHint : t.consumeHint}</p>
    {settings.mode === 'budget' &&
      <label className="check"><input type="checkbox" checked={settings.deduct} onChange={e => setSettings({ ...settings, deduct: e.target.checked })} />{t.deduct}</label>}
    <table>
      <thead><tr><th>{t.piece}</th><th>{t.need}</th>{showOwned && <><th>{t.have}</th><th>{t.miss}</th></>}</tr></thead>
      <tbody>{PIECE_TYPES.map(k => <tr key={k} className={need[k] ? '' : 'zero'}>
        <th scope="row">{t.pieces[k]}</th><td>{need[k]}</td>
        {showOwned && <><td>{have[k]}</td><td>{miss[k] ? <b className="bad">{miss[k]}</b> : '–'}</td></>}
      </tr>)}</tbody>
      <tfoot><tr><th scope="row">{t.sum}</th><td>{total(need)}</td>{showOwned && <><td>{total(have)}</td><td>{total(miss) || '–'}</td></>}</tr></tfoot>
    </table>
    <h2>{t.packs}</h2>
    {list.length ? <>
      <ul className="packs">{list.map(([id, n]) => <li key={id}><b>{n} ×</b> <a href={shopLink(id)} target="_blank" rel="noreferrer">{id}</a> <span>{name(id)}</span>{RETIRED.includes(id) && <em>{t.retired}</em>}</li>)}</ul>
      {extra.length > 0 && <p className="hint">{t.spare}: {extra.map(k => `${spare[k]} ${t.pieces[k]}`).join(' · ')}</p>}
      <label className="check"><input type="checkbox" checked={settings.oldPacks} onChange={e => setSettings({ ...settings, oldPacks: e.target.checked })} />{t.oldPacks}</label>
      <button className="btn" onClick={() => onCopy(asText())}>{t.copyList}</button>
      <p className="hint">{settings.oldPacks ? t.packsNoteOld : t.packsNote}{list.some(([id]) => RETIRED.includes(id)) && ` ${t.packsRetired}`}</p>
    </> : <p className="hint">{total(need) ? t.packsNone : t.packsBudgetNone}</p>}
  </>
}
