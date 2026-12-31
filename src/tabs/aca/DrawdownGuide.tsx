import React from 'react'
import { fmt$ } from '../../format/index'
import { inputsPath } from '../inputs/sections'
import type { FireInputs, FireStore, ProjectionRow } from '../../types/index'
import { buildDrawdownGuide, type DrawOption, type DrawPhase } from './drawdownPlan'
import { CardTitle } from '../../components/CardTitle'

const ORDER_LABEL: Record<DrawPhase['order'], string> = {
  normal: 'Normal order',
  'roth-first': 'Roth first',
  'taxable-then-roth': 'Taxable, then Roth',
  'not-applied': 'Normal order (setting not applied)',
}

const PILL: React.CSSProperties = { fontSize: 11, padding: '1px 8px', borderRadius: 99, border: '1px solid var(--border2)', color: 'var(--text2)', background: 'var(--bg4)' }

const years = (p: DrawPhase): string => (p.startYear === p.endYear ? `${p.startYear}` : `${p.startYear}–${p.endYear}`)
const ages = (a: [number, number]): string => (a[0] === a[1] ? `${a[0]}` : `${a[0]}–${a[1]}`)

const ORDER_VALUE: Partial<Record<DrawOption['id'], FireInputs['acaTaxFreeFirst']>> = { normal: 0, 'roth-first': 1, 'taxable-then-roth': 2 }

export function DrawdownGuide({ inputs: I, update, proj }: { inputs: FireInputs; update: FireStore['update']; proj: ProjectionRow[] }): React.JSX.Element | null {
  const guide = React.useMemo(() => buildDrawdownGuide(I, proj), [I, proj])
  if (guide.phases.length === 0) return null
  const p2on = I.p2Enabled !== 0

  return (
    <div className="card sec">
      <CardTitle>How your withdrawals are set up, and why</CardTitle>
      <div className="note" style={{ marginTop: 0 }}>
        ACA income counts wages, 100% of Social Security, conversions, gains and 401(k) withdrawals. Roth withdrawals and cash count for nothing. A taxable sale counts only its gain share. The order money is spent in therefore decides how much income the ACA sees. The {fmt$(guide.cliff)} cliff is 400% of the poverty line for your household, in today's dollars.
      </div>

      <div style={{ marginTop: 14, display: 'flex', flexDirection: 'column', gap: 12 }}>
        {guide.phases.map(p => (
          <div key={`${p.startYear}-${p.order}`} style={{ borderLeft: `3px solid ${p.kind === 'covered' ? 'var(--border2)' : p.overCliffYears > 0 ? 'var(--red)' : 'var(--accent)'}`, padding: '4px 0 4px 12px' }}>
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, alignItems: 'baseline', marginBottom: 4 }}>
              <strong style={{ fontSize: 14 }}>{years(p)}</strong>
              <span style={{ fontSize: 12, color: 'var(--text3)' }}>
                {I.p1Name} {ages(p.p1Ages)}{p2on ? ` · ${I.p2Name} ${ages(p.p2Ages)}` : ''}
              </span>
              <span style={PILL}>{p.kind === 'covered' ? "On a partner's plan" : `${p.who.join(' + ')} on ACA`}</span>
              <span style={PILL}>{ORDER_LABEL[p.order]}</span>
            </div>
            <div style={{ fontSize: 13, color: 'var(--text2)', lineHeight: 1.6 }}>{p.summary}</div>
            {p.kind === 'aca' && (
              <div style={{ fontSize: 12, color: 'var(--text3)', marginTop: 4 }}>
                Net premium {fmt$(p.netPremium)} over {p.years} year{p.years === 1 ? '' : 's'} · taxable {fmt$(p.taxable[0])} → {fmt$(p.taxable[1])} · Roth {fmt$(p.roth[0])} → {fmt$(p.roth[1])} · 401(k) {fmt$(p.k401[0])} → {fmt$(p.k401[1])}
              </div>
            )}
          </div>
        ))}
      </div>

      <details style={{ marginTop: 18 }}>
      <summary className="ct" style={{ cursor: 'pointer' }}>The options, and what each one is for</summary>
      <div style={{ display: 'grid', marginTop: 8, gridTemplateColumns: 'repeat(auto-fit, minmax(240px, 1fr))', gap: 12 }}>
        {guide.options.map(o => (
          <div key={o.id} style={{ border: `1px solid ${o.active ? 'var(--accent)' : 'var(--border)'}`, borderRadius: 6, padding: '10px 12px' }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'baseline', marginBottom: 4 }}>
              <strong style={{ fontSize: 13 }}>{o.label}</strong>
              {o.active ? <span style={PILL}>In use</span> : o.id === 'covered-roth-first'
                ? <button type="button" className="btn sm" onClick={() => update('coveredYearsRothFirst', 1)}>Use this</button>
                : <button type="button" className="btn sm" onClick={() => update('acaTaxFreeFirst', ORDER_VALUE[o.id]!)}>Use this</button>}
            </div>
            <div style={{ fontSize: 12, color: 'var(--text3)', marginBottom: 6 }}>{o.order}</div>
            <div style={{ fontSize: 13, color: 'var(--text2)', lineHeight: 1.55 }}><strong>Why:</strong> {o.why}</div>
            <div style={{ fontSize: 13, color: 'var(--text2)', lineHeight: 1.55, marginTop: 4 }}><strong>Watch:</strong> {o.watch}</div>
          </div>
        ))}
      </div>
      </details>

      <div className="note">
        {guide.gateNote} Pick an order under the options above; the partner-plan settings are in {inputsPath('healthcare')}.
      </div>
    </div>
  )
}
