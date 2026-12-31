import React, { useMemo } from 'react'
import type { ProjectionRow, TabProps } from '../types/index'
import { calcProjection, calcNetWorth, hasHome } from '../calc/engine'
import { fmtK } from '../format/index'
import { KPI } from '../components/KPI'
import { CardTitle } from '../components/CardTitle'
import { ChartCanvas, chartDefaults, getCC } from '../components/ChartCanvas'
import type { ChartType, TooltipItem } from 'chart.js'
import { personColumn } from './inputs/shared'
import { TabDescription } from '../components/TabDescription'
import { TraceValue } from '../trace/TraceValue'
import { dollarYear } from '../state/defaults'
import { isTabEnabled } from '../tabsManifest'
import { CheckInsCard } from './checkins/CheckInsCard'

export function NetWorthWaterfall({ inputs: I, onNav }: TabProps): React.JSX.Element {
  const p2on = I.p2Enabled !== 0
  const proj = useMemo(() => calcProjection(I), [I])
  const now  = proj[0]
  const homeEnabled = hasHome(I)
  const totalVehicleDebt = now.totalVehicleDebt || 0
  const totalDebt = now.totalDebt || 0
  const total = calcNetWorth(now)
  const ev   = proj.filter((_, i) => i % 2 === 0)
  const otherOrderYears = proj.some(r => r.acaTaxFreeFirst)
  const preTax = (r: ProjectionRow, p: 'p1' | 'p2'): number =>
    r[`${p}k401`] + (r[`${p}TradIra`] || 0) + (r[`${p}457b`] || 0) + (r[`${p}Solo401k`] || 0) + (r[`${p}SepIra`] || 0) + (r[`${p}SimpleIra`] || 0)
  const accountColumns = [
    ...(p2on ? (['p1', 'p2'] as const) : (['p1'] as const)).flatMap(p => [
      { head: personColumn(`${p.toUpperCase()} Pre-tax`, I), of: (r: ProjectionRow) => preTax(r, p) },
      { head: personColumn(`${p.toUpperCase()} Roth`, I), of: (r: ProjectionRow) => r[`${p}Roth`] },
      { head: personColumn(`${p.toUpperCase()} HSA`, I), of: (r: ProjectionRow) => r[`${p}HSA`] },
    ]),
    { head: 'HH Taxable', of: (r: ProjectionRow) => r.p1Taxable + r.p2Taxable },
  ].filter(c => proj.some(r => c.of(r) > 0))
  const hasCash = proj.some(r => (r.p1Cash || 0) + (r.p2Cash || 0) > 0)
  const hasInherited = proj.some(r => (r.p1InheritedIraBalance || 0) + (r.p2InheritedIraBalance || 0) > 0)

  function nwConfig() {
    const d = chartDefaults()
    const cc = getCC()
    ;(d.scales!['x'] as { stacked?: boolean }).stacked = true
    ;(d.scales!['y'] as { stacked?: boolean }).stacked = true
    d.plugins!.tooltip!.callbacks = { label: (c: TooltipItem<ChartType>) => ` ${c.dataset.label}: ${fmtK(c.raw as number)}` }
    const a = (hex: string, alpha: number) => hex + Math.round(alpha * 255).toString(16).padStart(2, '0')
    const datasets = [
      // "Pre-tax" aggregates 401k/403b, Traditional IRA, 457(b), Solo 401(k), SEP-IRA, and
      // SIMPLE IRA — the aggregated-grouping default for a new kind's chart display,
      // rather than a slice per account kind.
      { label: `${I.p1Name} Pre-tax`, data: ev.map(r => r.p1k401 + (r.p1TradIra || 0) + (r.p1457b || 0) + (r.p1Solo401k || 0) + (r.p1SepIra || 0) + (r.p1SimpleIra || 0)), backgroundColor: cc['acct-p1-pretax'], stack: 's' },
      { label: `${I.p1Name} Roth`,   data: ev.map(r => r.p1Roth),    backgroundColor: cc['acct-p1-roth'], stack: 's' },
      { label: `${I.p1Name} Taxable`,data: ev.map(r => r.p1Taxable), backgroundColor: cc['acct-p1-taxable'], stack: 's' },
      ...(p2on ? [
        { label: `${I.p2Name} Pre-tax`,data: ev.map(r => r.p2k401 + (r.p2TradIra || 0) + (r.p2457b || 0) + (r.p2Solo401k || 0) + (r.p2SepIra || 0) + (r.p2SimpleIra || 0)), backgroundColor: cc['acct-p2-pretax'], stack: 's' },
        { label: `${I.p2Name} Roth`,   data: ev.map(r => r.p2Roth),    backgroundColor: cc['acct-p2-roth'], stack: 's' },
        { label: `${I.p2Name} Taxable`,data: ev.map(r => r.p2Taxable), backgroundColor: cc['acct-p2-taxable'], stack: 's' },
      ] : []),
    ]
    if (ev.some(r => (r.p1HSA || 0) + (r.p2HSA || 0) > 0)) {
      datasets.push({ label: 'HSA', data: ev.map(r => (r.p1HSA || 0) + (r.p2HSA || 0)), backgroundColor: cc['acct-p1-hsa'], stack: 's' })
    }
    if (ev.some(r => (r.p1Cash || 0) + (r.p2Cash || 0) > 0)) {
      datasets.push({ label: 'Cash', data: ev.map(r => (r.p1Cash || 0) + (r.p2Cash || 0)), backgroundColor: cc['acct-p1-cash'], stack: 's' })
    }
    if (ev.some(r => (r.p1InheritedIraBalance || 0) + (r.p2InheritedIraBalance || 0) > 0)) {
      datasets.push({ label: 'Inherited IRAs', data: ev.map(r => (r.p1InheritedIraBalance || 0) + (r.p2InheritedIraBalance || 0)), backgroundColor: cc['acct-inherited'], stack: 's' })
    }
    if (homeEnabled) {
      datasets.push({ label: 'Home Equity', data: ev.map(r => r.homeEquity || 0), backgroundColor: cc['acct-home'], stack: 's' })
    }
    if (ev.some(r => (r.totalVehicleDebt || 0) > 0)) {
      datasets.push({ label: 'Vehicle Loans', data: ev.map(r => -(r.totalVehicleDebt || 0)), backgroundColor: a(cc['acct-debt'], 0.55), stack: 's' })
    }
    if (ev.some(r => (r.totalDebt || 0) > 0)) {
      datasets.push({ label: 'Other debts', data: ev.map(r => -(r.totalDebt || 0)), backgroundColor: cc['acct-debt'], stack: 's' })
    }
    return { type: 'bar', data: { labels: ev.map(r => r.p1age), datasets: datasets.map(s => ({ ...s, borderColor: cc.bg2, borderWidth: { top: 1 } })) }, options: d }
  }

  return (
    <div>
      <TabDescription tab="networth" />
      <div className="sec kpis">
        <KPI label="Total net worth today"  value={<TraceValue id="netWorth" inputs={I} displayed={total}>{fmtK(total)}</TraceValue>}       color="accent" sub={['accounts + cash', homeEnabled && '+ home equity', totalVehicleDebt > 0 && '− vehicle loans', totalDebt > 0 && '− debt'].filter(Boolean).join(' ')} />
        <KPI label={`${I.p1Name} accounts`} value={fmtK(now.p1Total)} sub="Pre-tax + Roth + Taxable + HSA + Cash" />
        {p2on && <KPI label={`${I.p2Name} accounts`} value={fmtK(now.p2Total)} sub="Pre-tax + Roth + Taxable + HSA + Cash" />}
        {homeEnabled && <KPI label="Home equity today" value={fmtK(now.homeEquity || 0)} color="green" sub={`${I.homeOwnedNow ? 'value today' : 'purchase price'} − mortgage balance`} />}
        <KPI label="Cash reserve today" value={fmtK((now.p1Cash || 0) + (now.p2Cash || 0))} sub="held flat in real terms, not invested" />
      </div>
      <CheckInsCard inputs={I} onNav={onNav} />
      <div className="card sec">
        <CardTitle tip="Stacked bars of your accounts at each age, in today's dollars, shown every second year. Pre-tax combines 401(k)/403(b), Traditional IRA, 457(b), Solo 401(k), SEP-IRA and SIMPLE IRA. HSA combines both partners' accounts. HSA, cash, inherited IRAs, home equity, vehicle loans and other debts appear only if you have them. Vehicle loans and other debts plot below zero, so each bar adds up to that year's net worth. Hover a bar for each group's value.">Net worth over time — account breakdown ({dollarYear(I)} $)</CardTitle>
        <ChartCanvas buildConfig={nwConfig} deps={[ev]} height={260} ariaLabel="Net worth over time broken down by account type" />
      </div>
      <div className="card">
        <CardTitle>Year-by-year net worth detail</CardTitle>
        <div tabIndex={0} role="region" aria-label="Year-by-year net worth table" className="tw" style={{ maxHeight: '40vh', overflowY: 'auto' }}>
          <table>
            <thead><tr>
              <th>Year</th><th>{personColumn('P1 Age', I)}</th><th style={{ textAlign: 'left' }}>Phase</th>
              {accountColumns.map(c => <th key={c.head}>{c.head}</th>)}
              {hasCash && <th>HH Cash</th>}
              {hasInherited && <th>Inherited IRAs</th>}
              {homeEnabled && <th>Home Equity</th>}
              {totalVehicleDebt > 0 && <th>Vehicle Debt</th>}
              {totalDebt > 0 && <th>Other Debts</th>}
              <th>Net worth</th><th>YoY Change</th>
            </tr></thead>
            <tbody>
              {proj.map((r, i) => {
                const rowNet = calcNetWorth(r)
                const prevNet = i > 0 ? calcNetWorth(proj[i - 1]) : rowNet
                const chg  = rowNet - prevNet
                return (
                  <tr key={r.year}>
                    <td>{r.year}</td><td>{r.p1age}</td>
                    <td style={{ textAlign: 'left', fontFamily: 'var(--font)', color: 'var(--text3)', fontSize: 12 }}>{personColumn(r.phase, I)}</td>
                    {accountColumns.map(c => <td key={c.head}>{fmtK(c.of(r))}</td>)}
                    {hasCash && <td>{fmtK((r.p1Cash || 0) + (r.p2Cash || 0))}</td>}
                    {hasInherited && <td>{fmtK((r.p1InheritedIraBalance || 0) + (r.p2InheritedIraBalance || 0))}</td>}
                    {homeEnabled && <td style={{ color: 'var(--acct-home)' }}>{r.homeEquity > 0 ? fmtK(r.homeEquity) : '—'}</td>}
                    {totalVehicleDebt > 0 && <td style={{ color: 'var(--red)' }}>{(r.totalVehicleDebt || 0) > 0 ? `−${fmtK(r.totalVehicleDebt)}` : '—'}</td>}
                    {totalDebt > 0 && <td style={{ color: 'var(--red)' }}>{(r.totalDebt || 0) > 0 ? `−${fmtK(r.totalDebt)}` : '—'}</td>}
                    <td style={{ color: 'var(--accent2)' }}>{fmtK(rowNet)}</td>
                    <td style={{ color: chg >= 0 ? 'var(--green)' : 'var(--red)' }}>{i === 0 ? '—' : (chg >= 0 ? '+' : '') + fmtK(chg)}</td>
                  </tr>
                )
              })}
            </tbody>
          </table>
        </div>
      </div>
      <div className="note sec">
        Retirement draws and life-event lump sums come from {I.retirementPretaxFirst === 1 ? 'pre-tax accounts first, then taxable, then Roth, then HSA' : 'taxable first, then pre-tax accounts, then Roth, then HSA'}, and from cash last.{otherOrderYears ? ' Some years before 65 use a different order because of an ACA or partner-plan setting.' : ''}{homeEnabled ? ' While everyone is working, mortgage and housing costs are paid from pay. Once someone has retired they are added to retirement spending, so the portfolio covers what income does not. The down payment comes out of savings, cash first.' : ''}{p2on ? " HH Taxable combines both partners' taxable balances." : ''}{isTabEnabled('tax') && <> <button type="button" className="btn-link" style={{ fontSize: 'inherit' }} onClick={() => onNav('tax')}>Change the draw order in Withdrawal Sequencing →</button></>}
      </div>
    </div>
  )
}
