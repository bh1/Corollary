import React, { useMemo } from 'react'
import type { TabProps } from '../types/index'
import type { RSUGrant } from '../types/index'
import { calcProjection, getP1RSUGrants, getP2RSUGrants, currentRSUIncome, activeRSU, breakStartOf } from '../calc/engine'
import { fmtK, fmt$ } from '../format/index'
import { KPI } from '../components/KPI'
import { CardTitle } from '../components/CardTitle'
import { ChartCanvas, chartDefaults, getCC } from '../components/ChartCanvas'
import type { ChartType, TooltipItem } from 'chart.js'
import { inputsPath } from './inputs/sections'
import { isTabEnabled } from '../tabsManifest'
import { TabDescription } from '../components/TabDescription'
import { dollarYear } from '../state/defaults'

interface GrantRow extends RSUGrant {
  person: string
  age: number
}

export function RSU({ inputs: I, onNav }: TabProps): React.JSX.Element {
  const p2on = I.p2Enabled !== 0
  const proj = useMemo(() => calcProjection(I), [I])
  const p1Grants = useMemo(() => getP1RSUGrants(I), [I])
  const p2Grants = useMemo(() => (p2on ? getP2RSUGrants(I) : []), [I, p2on])
  const hasGrants = p1Grants.length > 0 || p2Grants.length > 0

  // Includes years where vesting is temporarily gated to $0 by a career break or
  // retirement mid-window — that's the discriminating info this chart exists to surface.
  const rows = useMemo(() => {
    const p1Window = p1Grants.length
      ? [Math.min(...p1Grants.map(g => g.startAge)), Math.max(...p1Grants.map(g => g.endAge))]
      : null
    const p2Window = p2Grants.length
      ? [Math.min(...p2Grants.map(g => g.startAge)), Math.max(...p2Grants.map(g => g.endAge))]
      : null
    return proj.filter(r =>
      (p1Window !== null && r.p1age >= p1Window[0] && r.p1age < p1Window[1]) ||
      (p2on && p2Window !== null && r.p2age >= p2Window[0] && r.p2age < p2Window[1])
    )
  }, [proj, p1Grants, p2Grants, p2on])

  const cur = currentRSUIncome(I)
  const totalGrantCount = p1Grants.length + p2Grants.length
  const lifetimeValue = [...p1Grants, ...p2Grants].reduce((s, g) => s + g.annualVestValue * (g.endAge - g.startAge), 0)
  const lastVestYear = Math.max(
    0,
    ...p1Grants.map(g => (I.currentYear || 0) + (g.endAge - 1 - (I.p1Age || 0))),
    ...(p2on ? p2Grants.map(g => (I.currentYear || 0) + (g.endAge - 1 - (I.p2Age || 0))) : []),
  )

  const grantRows: GrantRow[] = [
    ...p1Grants.map(g => ({ ...g, person: I.p1Name, age: I.p1Age || 0 })),
    ...p2Grants.map(g => ({ ...g, person: I.p2Name || 'P2', age: I.p2Age || 0 })),
  ]

  function rsuChartConfig() {
    const d = chartDefaults()
    const cc = getCC()
    ;(d.scales!['x'] as { stacked?: boolean }).stacked = true
    ;(d.scales!['y'] as { stacked?: boolean }).stacked = true
    d.plugins!.tooltip!.callbacks = { label: (c: TooltipItem<ChartType>) => ` ${c.dataset.label}: ${fmtK(c.raw as number)}` }
    const palette = [cc.accent, cc.blue, cc.purple, cc.amber, cc.green, cc.red]
    let i = 0
    const datasets = [
      ...p1Grants.map(g => ({
        label: `${I.p1Name}: ${g.label || 'RSU'}`,
        data: rows.map(r => activeRSU([g], r.p1age, I.p1RetireAge, breakStartOf(I, 'p1'), I.p1BreakEndAge)),
        backgroundColor: palette[i++ % palette.length],
        stack: 's',
      })),
      ...(p2on ? p2Grants.map(g => ({
        label: `${I.p2Name || 'P2'}: ${g.label || 'RSU'}`,
        data: rows.map(r => activeRSU([g], r.p2age, I.p2RetireAge, breakStartOf(I, 'p2'), I.p2BreakEndAge)),
        backgroundColor: palette[i++ % palette.length],
        stack: 's',
      })) : []),
    ]
    return { type: 'bar', data: { labels: rows.map(r => r.year), datasets }, options: d }
  }

  const edit = isTabEnabled('inputs') && (
    <button type="button" className="btn sm" onClick={() => onNav('inputs', 'rsu-grants', p1Grants.length === 0 && p2Grants.length > 0 ? 'p2RsuGrants' : 'p1RsuGrants')}>
      {hasGrants ? 'Edit grants' : 'Add a grant'}
    </button>
  )

  return (
    <div>
      <TabDescription tab="rsu" />
      {!hasGrants ? (
        <div className="card">
          <CardTitle className="ct-action" extra={edit}>No RSU grants modeled</CardTitle>
          <div className="note">Add one or more RSU grants in {inputsPath('rsu-grants')} (Show more fields), under each person's name — label, annual vest value, and the age window it's active.</div>
        </div>
      ) : (
        <>
          <div className="sec kpis">
            <KPI label="This year's RSU income" value={fmtK(cur.p1 + cur.p2)} color="accent" sub={`${I.currentYear} · currently active grants`} />
            <KPI label="Total grants modeled" value={String(totalGrantCount)} sub={p2on ? `${p1Grants.length} ${I.p1Name} · ${p2Grants.length} ${I.p2Name || 'P2'}` : undefined} />
            <KPI label="Lifetime modeled value" value={fmtK(lifetimeValue)} sub="sum of annual vest × years active, undiscounted" />
            <KPI label="Last vest year" value={lastVestYear > 0 ? String(lastVestYear) : '—'} sub="across all grants" />
          </div>
          <div className="card sec">
            <CardTitle className="ct-action" extra={edit}>Grant summary</CardTitle>
            <div tabIndex={0} role="region" aria-label="Grant summary table" className="tw" style={{ maxHeight: '30vh', overflowY: 'auto' }}>
              <table>
                <thead><tr>
                  {p2on && <th>Person</th>}<th>Label</th><th>Annual vest</th><th>Age window</th><th>Status</th><th>Lifetime value</th>
                </tr></thead>
                <tbody>
                  {grantRows.map((g, idx) => {
                    const status = g.age < g.startAge ? 'Upcoming' : g.age >= g.endAge ? 'Ended' : 'Active'
                    return (
                      <tr key={idx}>
                        {p2on && <td>{g.person}</td>}
                        <td style={{ textAlign: 'left' }}>{g.label || '—'}</td>
                        <td>{fmt$(g.annualVestValue)}</td>
                        <td>{g.startAge}–{g.endAge}</td>
                        <td style={{ color: status === 'Active' ? 'var(--green)' : status === 'Upcoming' ? 'var(--amber)' : 'var(--text3)' }}>{status}</td>
                        <td>{fmtK(g.annualVestValue * (g.endAge - g.startAge))}</td>
                      </tr>
                    )
                  })}
                </tbody>
              </table>
            </div>
          </div>
          <div className="card sec">
            <CardTitle tip="Stacked bars of RSU vesting income by year, one color per grant, in today's dollars. Vesting counts only while you are working, so it stops at retirement and during a career break. Hover a bar for each grant's amount.">Vesting schedule by grant ({dollarYear(I)} $)</CardTitle>
            <ChartCanvas buildConfig={rsuChartConfig} deps={[rows, p1Grants, p2Grants]} height={260} ariaLabel="RSU vesting schedule stacked by grant" />
            <div className="note">Vesting stops at retirement and during a career break, so a gap inside a grant's window usually means one of those. Edit grants in {inputsPath('rsu-grants')}.</div>
          </div>
        </>
      )}
    </div>
  )
}
