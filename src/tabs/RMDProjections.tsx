import React, { useMemo } from 'react'
import type { TabProps } from '../types/index'
import { calcProjection, rmdDivisor, rmdStartAge, retirementRow } from '../calc/engine'
import { fmtK, fmtPct, fmt$ } from '../format/index'
import { KPI } from '../components/KPI'
import { CardTitle } from '../components/CardTitle'
import { personColumn } from './inputs/shared'
import { TabDescription } from '../components/TabDescription'
import { GlossaryLink } from '../components/GlossaryLink'
import { yearOf } from '../utils/calendar'
import { TipIcon } from '../components/Tooltip'
import { dollarYear } from '../state/defaults'

export function RMDProjections({ inputs: I, onNav }: TabProps): React.JSX.Element {
  const p2on      = I.p2Enabled !== 0
  const proj      = useMemo(() => calcProjection(I), [I])
  const retRow    = retirementRow(proj, I.p1RetireAge)
  const p1RmdAge  = rmdStartAge(I.p1BirthYear)
  const p2RmdAge  = rmdStartAge(I.p2BirthYear)
  const rmdRows   = proj.filter(r => r.p1age >= p1RmdAge || (p2on && r.p2age >= p2RmdAge)).slice(0, 20)

  const tipP1Rmd = `${I.p1Name} born ${I.p1BirthYear}: SECURE 2.0 sets RMD start at age ${p1RmdAge} (year ${yearOf(I) + (p1RmdAge - (I.p1Age || 0))})`
  const tipP2Rmd = `${I.p2Name || 'P2'} born ${I.p2BirthYear}: SECURE 2.0 sets RMD start at age ${p2RmdAge} (year ${yearOf(I) + (p2RmdAge - (I.p2Age || 0))})`
  const tipP1Pretax = `${I.p1Name} 401k + 457(b) + Solo 401(k) + Traditional IRA + SEP-IRA + SIMPLE IRA today ${fmtK((I.p1Trad401kBalance || 0) + (I.p1457bBalance || 0) + (I.p1Solo401kBalance || 0) + (I.p1TradIraBalance || 0) + (I.p1SepIraBalance || 0) + (I.p1SimpleIraBalance || 0))} → projected ${fmtK(retRow.p1k401 + (retRow.p1457b || 0) + (retRow.p1Solo401k || 0) + (retRow.p1TradIra || 0) + (retRow.p1SepIra || 0) + (retRow.p1SimpleIra || 0))} by age ${I.p1RetireAge}. All pre-tax withdrawals taxed as ordinary income. The employer-plan family (401k, 457(b), Solo 401(k)) each get their own independent RMD; the IRA family (Traditional IRA, SEP-IRA, SIMPLE IRA) pools into one combined RMD, satisfiable from any member.`
  const tipP2Pretax   = `${I.p2Name || 'P2'} 401k + 457(b) + Solo 401(k) + Traditional IRA + SEP-IRA + SIMPLE IRA today ${fmtK((I.p2Trad401kBalance || 0) + (I.p2457bBalance || 0) + (I.p2Solo401kBalance || 0) + (I.p2TradIraBalance || 0) + (I.p2SepIraBalance || 0) + (I.p2SimpleIraBalance || 0))} → projected ${fmtK(retRow.p2k401 + (retRow.p2457b || 0) + (retRow.p2Solo401k || 0) + (retRow.p2TradIra || 0) + (retRow.p2SepIra || 0) + (retRow.p2SimpleIra || 0))} by age ${I.p2RetireAge}. All pre-tax withdrawals taxed as ordinary income. The employer-plan family (401k, 457(b), Solo 401(k)) each get their own independent RMD; the IRA family (Traditional IRA, SEP-IRA, SIMPLE IRA) pools into one combined RMD, satisfiable from any member.`
  const tipTotalRMD   = `Total RMD = the employer-plan family's independent RMDs (401k, 457(b), Solo 401(k) — each its own IRS Uniform Lifetime divisor, never satisfiable from a sibling) + the IRA family's one pooled RMD (Traditional IRA, SEP-IRA, SIMPLE IRA combined, satisfiable from any member)${p2on ? ' + the same for P2' : ''}. RMDs are forced taxable distributions — you must take them regardless of whether you need the money.`
  const tipEstTax     = `Estimated federal and state income tax on the year's RMD, at that year's blended retirement tax rate — the same rate the projection charges the RMD. No payroll tax: RMDs are not wages. RMDs are taxed as ordinary income. They can push you into a higher bracket, raise Medicare IRMAA surcharges and affect ACA subsidy eligibility.`
  const tipWithdrawal = `RMD as % of your annual retirement spend (${fmt$(I.annualSpend)}). When RMDs exceed your spending needs, the excess becomes investable in taxable accounts — but you've already paid the tax.`

  return (
    <div>
      <TabDescription tab="rmd" />
      <div className="sec kpis">
        <KPI label={`${I.p1Name} RMD starts`} value={`Age ${p1RmdAge}`} sub={`year ${yearOf(I) + (p1RmdAge - (I.p1Age || 0))}`} tip={tipP1Rmd} />
        {p2on && <KPI label={`${I.p2Name || 'P2'} RMD starts`} value={`Age ${p2RmdAge}`} sub={`year ${yearOf(I) + (p2RmdAge - (I.p2Age || 0))}`} tip={tipP2Rmd} />}
        <KPI label={`${I.p1Name} pre-tax at retire`} value={fmtK(retRow.p1k401 + (retRow.p1457b || 0) + (retRow.p1Solo401k || 0) + (retRow.p1TradIra || 0) + (retRow.p1SepIra || 0) + (retRow.p1SimpleIra || 0))} color="sm" sub="will generate RMDs" tip={tipP1Pretax} />
        {p2on && <KPI label={`${I.p2Name || 'P2'} pre-tax at retire`} value={fmtK(retRow.p2k401 + (retRow.p2457b || 0) + (retRow.p2Solo401k || 0) + (retRow.p2TradIra || 0) + (retRow.p2SepIra || 0) + (retRow.p2SimpleIra || 0))} color="sm" sub="will generate RMDs" tip={tipP2Pretax} />}
      </div>
      <div className="card">
        <CardTitle>RMD projections — IRS Uniform Lifetime Table ({dollarYear(I)} $)</CardTitle>
        <div tabIndex={0} role="region" aria-label="RMD projections table" className="tw" style={{ maxHeight: '55vh', overflowY: 'auto' }}>
          <table>
            <thead><tr>
              <th>Year</th><th>{personColumn('P1 Age', I)}</th>{p2on && <th>{personColumn('P2 Age', I)}</th>}
              <th>{personColumn('P1 Pre-tax', I)}</th><th>{personColumn('P1 Div.', I)}</th><th>{personColumn('P1 RMD', I)}</th>
              {p2on && <><th>{personColumn('P2 Pre-tax', I)}</th><th>{personColumn('P2 Div.', I)}</th><th>{personColumn('P2 RMD', I)}</th></>}
              <th>Total RMD <TipIcon text={tipTotalRMD} /></th><th>Est. Tax <TipIcon text={tipEstTax} /></th><th>IRMAA <TipIcon text="Annual Medicare IRMAA surcharge — income-based Part B + Part D premium add-on. Based on projected MAGI including RMDs, SS, and Roth conversions." /></th><th>RMD vs spend <TipIcon text={tipWithdrawal} /></th>
            </tr></thead>
            <tbody>
              {rmdRows.map(r => {
                const p1d   = r.p1age >= p1RmdAge ? rmdDivisor(r.p1age) : 0
                const p2d   = p2on && r.p2age >= p2RmdAge ? rmdDivisor(r.p2age) : 0
                const p1rmd = r.p1Rmd || 0
                const p2rmd = p2on ? (r.p2Rmd || 0) : 0
                const total = p1rmd + p2rmd
                const tax   = total * r.retTaxRate
                const pct   = I.annualSpend > 0 ? (total / I.annualSpend * 100).toFixed(1) + '%' : '—'
                return (
                  <tr key={r.year}>
                    <td>{r.year}</td><td>{r.p1age}</td>{p2on && <td>{r.p2age}</td>}
                    <td>{fmtK(r.p1k401 + (r.p1457b || 0) + (r.p1Solo401k || 0) + (r.p1TradIra || 0) + (r.p1SepIra || 0) + (r.p1SimpleIra || 0))}</td><td>{p1d || '—'}</td><td>{p1rmd ? fmtK(p1rmd) : '—'}</td>
                    {p2on && <><td>{fmtK(r.p2k401 + (r.p2457b || 0) + (r.p2Solo401k || 0) + (r.p2TradIra || 0) + (r.p2SepIra || 0) + (r.p2SimpleIra || 0))}</td><td>{p2d || '—'}</td><td>{p2rmd ? fmtK(p2rmd) : '—'}</td></>}
                    <td style={{ color: 'var(--amber)' }}>{total ? fmtK(total) : '—'}</td>
                    <td title={tax ? `${fmtPct(r.retTaxRate)} of the RMD` : undefined}>{tax ? fmtK(tax) : '—'}</td>
                    <td style={{ color: r.irmaaSurcharge > 0 ? 'var(--red)' : undefined }}>{r.irmaaSurcharge > 0 ? fmt$(r.irmaaSurcharge) : '—'}</td>
                    <td>{pct}</td>
                  </tr>
                )
              })}
            </tbody>
          </table>
        </div>
        <div className="note">RMDs are forced taxable income (SECURE 2.0: age {p1RmdAge} for {I.p1Name}{p2on ? `, age ${p2RmdAge} for ${I.p2Name || 'P2'}` : ''}).  Tax shown at each year's blended federal and state retirement rate, with no payroll tax. <GlossaryLink id="rmd" onNav={onNav}>What sets the size of an RMD</GlossaryLink></div>
      </div>
    </div>
  )
}
