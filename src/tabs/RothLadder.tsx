import React, { useMemo } from 'react'
import type { TabProps } from '../types/index'
import { calcProjection, conversionAges, rothLadder, rothWindowText } from '../calc/engine'
import { fmtK, fmtPct } from '../format/index'
import { KPI } from '../components/KPI'
import { CardTitle } from '../components/CardTitle'
import { inputsPath } from './inputs/sections'
import { personColumn } from './inputs/shared'
import { TabDescription } from '../components/TabDescription'
import { GlossaryLink } from '../components/GlossaryLink'
import { TraceValue } from '../trace/TraceValue'
import { dollarYear } from '../state/defaults'
import { StrategyCompare } from './roth/StrategyCompare'

const convCost = (r: { convTaxCost: number, convStateTax: number }): number => r.convTaxCost + r.convStateTax

export function RothLadder({ inputs: I, onNav }: TabProps): React.JSX.Element {
  const proj  = useMemo(() => calcProjection(I), [I])
  const ladder = useMemo(() => rothLadder(I, proj), [I, proj])
  const { owner, converters, rows, totalConv, totalTax, effRate, fillTargetActive, convertingYears, avgConv, headlineConvAmt } = ladder
  // Real per-row tax cost from the projection (real federal brackets stacked on that year's
  // other income, plus the state's marginal share once a state is selected), not a flat rate
  // recomputed here — see convTaxCost and convStateTax in projection.ts.
  const cumulative = useMemo(() => {
    const out: { conv: number; tax: number }[] = []
    let conv = 0, tax = 0
    for (const r of rows) {
      if (r.rothConvAmt) { conv += r.rothConvAmt; tax += convCost(r) }
      out.push({ conv, tax })
    }
    return out
  }, [rows])
  const convertsIra      = proj.some(r => (r.iraConvTaxable ?? 0) > 0 || r.p1TradIraConversions.length + r.p2TradIraConversions.length > 0)
  const iraNote          = convertsIra
    ? <div className="note sec">This tab covers conversions from the 401(k). Your plan also converts Traditional IRA money each year ({inputsPath('iras')}). The taxable part counts toward ACA income, and its tax is in the Withdrawal Sequencing chart and lifetime taxes, not in the figures here.</div>
    : null
  const avgTax           = convertingYears > 0 ? totalTax / convertingYears : 0

  if (converters.length === 0 && totalConv === 0) return (
    <div>
      <TabDescription tab="roth" />
      {iraNote}
      <StrategyCompare inputs={I} />
    </div>
  )

  const both        = converters.length > 1
  const convYears   = Math.max(0, ladder.window.end - ladder.window.start)
  const perPerson   = converters.map(c => `${I[`${c.person}Name`] || (c.person === 'p1' ? 'P1' : 'P2')} ${fmtK(c.amount)} × ${Math.max(0, c.endAge - c.startAge)} yrs`).join(' + ')
  const tipConvAmt  = fillTargetActive
    ? `Fill-to-target mode: converts just enough each year to bring ordinary income up to ${fmtK(I.rothConvertFillTarget)}, solved fresh against that year's actual income. ${fmtK(avgConv)}/yr shown here is the average over the ${convertingYears} year${convertingYears === 1 ? '' : 's'} that converted something.`
    : both
      ? `${perPerson} = ${fmtK(ladder.fixedTotal)} total converted`
      : convYears > 0
      ? `${fmtK(headlineConvAmt)}/yr × ${convYears} yrs = ${fmtK(headlineConvAmt * convYears)} total converted`
      : `${fmtK(headlineConvAmt)}/yr during conversion window`
  const tipEffRate  = `${fmtK(totalTax)} total tax ÷ ${fmtK(totalConv)} total converted = ${fmtPct(effRate)} blended rate. Computed from real federal tax brackets stacked on that year's other income (plus your state's brackets once you pick a state in ${inputsPath('filing')}), not a flat guessed rate — it varies year to year as other income (salary, pension, RMDs) changes, see the Rate column below. ~${fmtK(avgTax)}/yr on average while converting.`
  const tipTotalTax = `${fmtK(totalConv)} total converted, ${fmtPct(effRate)} blended rate = ${fmtK(totalTax)} total federal + state tax over the ladder.`

  return (
    <div>
      <TabDescription tab="roth" />
      {iraNote}
      <div className="sec kpis">
        <KPI label="Annual conversion"  value={<TraceValue id="rothAnnualConversion" inputs={I} displayed={headlineConvAmt}>{fmtK(headlineConvAmt)}</TraceValue>}        sub={fillTargetActive ? 'avg/yr — fill to target' : 'per year during window'} tip={tipConvAmt} />
        <KPI label="Effective tax rate" value={<TraceValue id="rothEffectiveTax" inputs={I} displayed={effRate}>{fmtPct(effRate)}</TraceValue>}  sub="federal and state, all years" tip={tipEffRate} />
        <KPI label="Conversion window"  value={both ? converters.map(c => `${Math.max(0, c.endAge - c.startAge)}`).join(' / ') + ' yrs' : `${convYears > 0 ? convYears : '—'} yrs`} sub={both ? rothWindowText(I) : conversionAges({ startAge: ladder.window.start, endAge: ladder.window.end })} />
        <KPI label="Total tax cost"     value={<TraceValue id="rothTotalTax" inputs={I} displayed={totalTax}>{fmtK(totalTax)}</TraceValue>} color="amber"  sub={`on ${fmtK(totalConv)} converted`} tip={tipTotalTax} />
      </div>
      <div className="card">
        <CardTitle>Roth conversion schedule ({dollarYear(I)} $)</CardTitle>
        <div tabIndex={0} role="region" aria-label="Roth conversion schedule table" className="tw" style={{ maxHeight: '55vh', overflowY: 'auto' }}>
          <table>
            <thead><tr>
              <th>Year</th>{both ? <><th>{personColumn('P1 Age', I)}</th><th>{personColumn('P2 Age', I)}</th></> : <th>{personColumn(owner === 'p2' ? 'P2 Age' : 'P1 Age', I)}</th>}<th>Convert?</th>
              <th>Amount</th><th>Tax cost</th><th>Rate</th>
              {both ? <><th>{personColumn('P1 401(k)', I)}</th><th>{personColumn('P2 401(k)', I)}</th><th>{personColumn('P1 Roth', I)}</th><th>{personColumn('P2 Roth', I)}</th></> : <><th>Pre-tax 401(k)</th><th>Roth</th></>}<th>Cumul. conv.</th><th>Cumul. tax</th>
            </tr></thead>
            <tbody>
              {rows.map((r, i) => {
                const { conv: cumConv, tax: cumTax } = cumulative[i]
                const rowRate = r.rothConvAmt > 0 ? convCost(r) / r.rothConvAmt : 0
                return (
                  <tr key={r.year} className={r.rothConvAmt ? 'hl' : ''}>
                    <td>{r.year}</td>{both ? <><td>{r.p1age}</td><td>{r.p2age}</td></> : <td>{owner === 'p2' ? r.p2age : r.p1age}</td>}
                    <td>{r.rothConvAmt ? <span className="badge accent">Yes</span> : '—'}</td>
                    <td>{r.rothConvAmt ? fmtK(r.rothConvAmt) : '—'}</td>
                    <td>{r.rothConvAmt ? fmtK(convCost(r)) : '—'}</td>
                    <td>{r.rothConvAmt ? fmtPct(rowRate) : '—'}</td>
                    {both ? <><td>{fmtK(r.p1k401)}</td><td>{fmtK(r.p2k401)}</td><td>{fmtK(r.p1Roth)}</td><td>{fmtK(r.p2Roth)}</td></> : <><td>{fmtK(owner === 'p2' ? r.p2k401 : r.p1k401)}</td><td>{fmtK(owner === 'p2' ? r.p2Roth : r.p1Roth)}</td></>}
                    <td>{cumConv ? fmtK(cumConv) : '—'}</td>
                    <td>{cumTax ? fmtK(cumTax) : '—'}</td>
                  </tr>
                )
              })}
            </tbody>
          </table>
        </div>
        <div className="note">The tax on each conversion is taken that year from the taxable account first, then from pre-tax accounts if that runs out.{fillTargetActive ? ' Fill-to-target mode is on, so the fixed yearly amount is ignored.' : ''} <GlossaryLink id="roth" onNav={onNav}>What a conversion changes later</GlossaryLink></div>
      </div>
      <StrategyCompare inputs={I} />
    </div>
  )
}
