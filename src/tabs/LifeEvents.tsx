import React, { useMemo } from 'react'
import type { TabProps } from '../types/index'
import { eventYear, ownerName } from '../utils/lifeEvents'
import { calcProjection, getLifeExpenses, getWindfalls, getLongTermCareEvents, longTermCareCostIn, debtPayoffYears, totalInterestCost } from '../calc/engine'
import { debtPaymentsNode, debtTotalNode } from '../calc/trace/dashboardParts'
import { fmtApprox, fmtK, fmt$, fmtPct, r2 } from '../format/index'
import { KPI } from '../components/KPI'
import { CardTitle } from '../components/CardTitle'
import { inputsPath } from './inputs/sections'
import { personColumn } from './inputs/shared'
import { isTabEnabled } from '../tabsManifest'
import { TabDescription } from '../components/TabDescription'

interface EventRow {
  name: string
  detail?: string
  year: number
  when: string
  amount: React.ReactNode
  color: string
  portfolioThen?: number
  share?: number
}

const LEFT: React.CSSProperties = { textAlign: 'left' }
const SUB: React.CSSProperties = { fontSize: 'var(--fs-sm)', color: 'var(--text3)', fontWeight: 400, whiteSpace: 'normal' }

export function LifeEvents({ inputs: I, onNav }: TabProps): React.JSX.Element {
  const proj  = useMemo(() => calcProjection(I), [I])
  const exps  = useMemo(() => getLifeExpenses(I), [I])
  const windfalls = useMemo(() => getWindfalls(I), [I])
  const ltc   = useMemo(() => getLongTermCareEvents(I), [I])
  const p2on        = I.p2Enabled !== 0
  const totalExp    = exps.reduce((s, e) => s + e.amount, 0)
  const totalWindfalls = windfalls.reduce((s, w) => s + w.amount, 0)
  // Lifetime total in the dollars each year actually costs, so healthcare-inflation
  // growth is reflected — not just monthlyCost x 12 x duration in today's dollars.
  const totalLtc    = proj.reduce((s, r) => s + r.ltcCost, 0)
  const totalDebt   = debtTotalNode(I).value

  const debts = [
    { name: I.p1Name || 'Person 1', column: personColumn('P1 Debt', I), balance: I.p1DebtBalance, payment: I.p1DebtMonthlyPayment, rate: I.p1DebtRate, age: I.p1Age || 0, owed: (r: (typeof proj)[number]) => r.p1debt },
    ...(p2on ? [{ name: I.p2Name || 'Person 2', column: personColumn('P2 Debt', I), balance: I.p2DebtBalance, payment: I.p2DebtMonthlyPayment, rate: I.p2DebtRate, age: I.p2Age || 0, owed: (r: (typeof proj)[number]) => r.p2debt }] : []),
    { name: I.v1Label || 'Vehicle 1', column: I.v1Label || 'Vehicle 1', balance: I.v1LoanBalance, payment: I.v1MonthlyPayment, rate: I.v1LoanRate, age: null, owed: (r: (typeof proj)[number]) => r.v1debt },
    { name: I.v2Label || 'Vehicle 2', column: I.v2Label || 'Vehicle 2', balance: I.v2LoanBalance, payment: I.v2MonthlyPayment, rate: I.v2LoanRate, age: null, owed: (r: (typeof proj)[number]) => r.v2debt },
  ].filter(d => (d.balance || 0) > 0)
    .map(d => ({ ...d, years: debtPayoffYears(d.balance, d.payment, d.rate), interest: r2(totalInterestCost(d.balance, d.payment, d.rate)) }))
  const totalInterest = debts.reduce((s, d) => s + d.interest, 0)
  const hasVehicles = (I.v1LoanBalance || 0) + (I.v2LoanBalance || 0) > 0

  const events: EventRow[] = [
    ...exps.map((e): EventRow => {
      const row = proj.find(r => (e.person === 'p2' ? r.p2age : r.p1age) === e.age)
      return {
        name: e.label, year: eventYear(I, e), when: `${eventYear(I, e)} · ${ownerName(I, e.person)} ${e.age}`,
        amount: `−${fmtK(e.amount)}`, color: 'var(--text)', portfolioThen: row?.combined, share: row && row.combined > 0 ? e.amount / row.combined : undefined,
      }
    }),
    ...windfalls.map((w): EventRow => ({
      name: w.label, detail: w.taxable === 1 ? 'Taxed as ordinary income' : 'Tax-free',
      year: eventYear(I, w), when: `${eventYear(I, w)} · ${ownerName(I, w.person)} ${w.age}`, amount: `+${fmtK(w.amount)}`, color: 'var(--green)',
    })),
    ...ltc.map((e, i): EventRow => {
      const year = eventYear(I, { person: e.person, age: e.onsetAge })
      const last = Math.max(0, Math.ceil(e.durationYears) - 1)
      const span = (from: number): string => (last > 0 ? `${from}–${from + last}` : `${from}`)
      const cost = proj.reduce((s, r) => s + longTermCareCostIn(I, e, r), 0)
      const offset = e.insuranceMonthlyBenefit > 0 ? `, less ${fmt$(e.insuranceMonthlyBenefit)} from insurance` : ''
      return {
        name: e.label || `Long-term care ${i + 1}`, detail: `${fmt$(e.monthlyCost)} a month${offset}`,
        year, when: `${span(year)} · ${ownerName(I, e.person)} ${span(e.onsetAge)}`,
        amount: cost > 0 ? `−${fmtK(cost)}` : fmtK(0), color: cost > 0 ? 'var(--red)' : 'var(--text3)',
      }
    }),
  ].sort((a, b) => a.year - b.year)

  const yearRows = proj.filter(r => r.totalDebt > 0 || r.totalVehicleDebt > 0 || r.expThisYear > 0 || r.ltcCost > 0 || r.totalDebtPmt > 0 || r.totalVehiclePmt > 0).slice(0, 30)

  return (
    <div>
      <TabDescription tab="lifeevents" />
      <div className="sec kpis">
        <KPI label="Total debt" value={fmtK(totalDebt)} color={totalDebt > 0 ? 'amber' : 'green'}
          sub={totalDebt > 0 ? `${fmtK(debtPaymentsNode(I).value)}/yr in payments` : 'nothing owed'} tip={`Everything owed today except the mortgage: personal debts${hasVehicles ? ' and vehicle loans' : ''}.`} />
        <KPI label="Interest still to pay" value={fmtK(totalInterest)} color={totalInterest > 0 ? 'red' : ''}
          sub="over full payoff" />
        <KPI label="Planned costs" value={fmtK(totalExp + totalLtc)} color={totalExp + totalLtc > 0 ? 'amber' : ''}
          sub={ltc.length > 0
            ? `${fmtK(totalExp)} life expenses + ${fmtK(totalLtc)} long-term care`
            : `${exps.length} life expense${exps.length !== 1 ? 's' : ''}`}
          tip={ltc.length > 0 ? 'Long-term care is its lifetime cost, including healthcare inflation. Life expenses are the amounts you entered.' : undefined} />
        <KPI label="Debts and planned costs" value={fmtK(totalDebt + totalExp + totalLtc)} color={totalDebt + totalExp + totalLtc > 0 ? 'red' : ''}
          sub="total debt + planned costs" tip="Total debt and planned costs added together. Interest and windfalls are not included." />
        {windfalls.length > 0 && <KPI label="Windfalls" value={fmtK(totalWindfalls)} color="green"
          sub={`${windfalls.length} inflow${windfalls.length !== 1 ? 's' : ''} planned, today's dollars`} />}
      </div>

      <div className="card sec">
        <CardTitle className="ct-action" tip="Every one-time cost, windfall and long-term care episode in the plan, in date order. A windfall goes into the owner's taxable account that year, at any age. Long-term care is its total over all its years, after insurance and with healthcare inflation. It is part of your retirement need while it lasts, so it raises your FIRE target and is in every simulated market. The last two columns set a one-time cost against the projected portfolio that year. Amber is more than 20% of it."
          extra={isTabEnabled('inputs') && <button type="button" className="btn sm" onClick={() => onNav('inputs', 'life-expenses', 'lifeExpenses')}>Edit events</button>}>Costs, windfalls and care</CardTitle>
        {events.length === 0 ? <div className="note" style={{ marginTop: 0 }}>None in the plan.</div> : (
          <div tabIndex={0} role="region" aria-label="Costs, windfalls and care table" className="tw">
            <table className="wrap-head">
              <thead><tr><th style={LEFT}>Event</th><th>When</th><th>Amount</th><th>Portfolio then</th><th>Share of portfolio</th></tr></thead>
              <tbody>
                {events.map((e, i) => (
                  <tr key={i}>
                    <td style={{ ...LEFT, whiteSpace: 'normal' }}>{e.name}{e.detail && <div style={SUB}>{e.detail}</div>}</td>
                    <td>{e.when}</td>
                    <td style={{ color: e.color }}>{e.amount}</td>
                    <td>{e.portfolioThen === undefined ? '—' : fmtApprox(e.portfolioThen)}</td>
                    <td style={{ color: (e.share ?? 0) > 0.2 ? 'var(--amber)' : undefined }}>{e.share === undefined ? '—' : fmtPct(e.share)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        <p style={{ ...SUB, margin: '12px 0 0' }}>Edit in <strong>{inputsPath('life-expenses')}</strong>, <strong>{inputsPath('windfalls')}</strong> and <strong>{inputsPath('long-term-care')}</strong>.</p>
      </div>

      {debts.length > 0 && (
        <div className="card sec">
          <CardTitle>Debts</CardTitle>
          <div tabIndex={0} role="region" aria-label="Debts table" className="tw">
            <table className="wrap-head">
              <thead><tr><th style={LEFT}>Debt</th><th>Balance</th><th>Monthly payment</th><th>Rate</th><th>Paid off</th><th>Interest still to pay</th></tr></thead>
              <tbody>
                {debts.map((d, i) => (
                  <tr key={i}>
                    <td style={LEFT}>{d.name}</td>
                    <td>{fmtK(d.balance)}</td>
                    <td>{fmt$(d.payment || 0)}</td>
                    <td>{fmtPct(d.rate || 0)}</td>
                    <td style={{ color: d.years ? undefined : 'var(--amber)' }}>{d.years ? `${d.years} yr${d.years === 1 ? '' : 's'}${d.age === null ? '' : ` (age ${d.age + d.years})`}` : 'Enter payment'}</td>
                    <td style={{ color: 'var(--red)' }}>{fmtK(d.interest)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {yearRows.length > 0 && (
        <div className="card sec">
          <CardTitle>{debts.length > 0 ? 'Debt paydown timeline' : 'Costs by year'}</CardTitle>
          <div tabIndex={0} role="region" aria-label="Debt paydown timeline table" className="tw" style={{ maxHeight: '35vh', overflowY: 'auto' }}>
            <table className="wrap-head">
              <thead>
                <tr>
                  <th>Year</th><th>{p2on ? 'Ages' : 'Age'}</th>
                  {debts.length > 0 && <>{debts.map((d, i) => <th key={i}>{d.column}</th>)}<th>Payments</th><th>Total debt</th></>}
                  {exps.length > 0 && <th>Life expense</th>}{ltc.length > 0 && <th>Long-term care</th>}
                </tr>
              </thead>
              <tbody>
                {yearRows.map(r => {
                  const owed = r.totalDebt + r.totalVehicleDebt
                  const paid = r.totalDebtPmt + r.totalVehiclePmt
                  return (
                    <tr key={r.year} className={r.expThisYear > 0 ? 'hl' : ''}>
                      <td>{r.year}</td><td>{r.p1age}{p2on ? ` / ${r.p2age}` : ''}</td>
                      {debts.length > 0 && <>
                        {debts.map((d, i) => <td key={i}>{d.owed(r) > 0 ? fmtK(d.owed(r)) : '—'}</td>)}
                        <td>{paid > 0 ? fmtK(paid) : '—'}</td>
                        <td style={{ color: owed > 0 ? 'var(--amber)' : 'var(--green)' }}>{owed > 0 ? fmtK(owed) : '✓ Paid off'}</td>
                      </>}
                      {exps.length > 0 && <td style={{ color: 'var(--red)', whiteSpace: 'normal' }}>{r.expThisYear > 0 ? `${fmtK(r.expThisYear)} (${r.expLabels})` : '—'}</td>}
                      {ltc.length > 0 && <td style={{ color: 'var(--red)', whiteSpace: 'normal' }}>{r.ltcCost > 0 ? `${fmtK(r.ltcCost)} (${r.ltcLabels})` : '—'}</td>}
                    </tr>
                  )
                })}
              </tbody>
            </table>
          </div>
          {exps.length > 0 && <div className="note">Amber rows = life expense years.</div>}
        </div>
      )}
    </div>
  )
}
