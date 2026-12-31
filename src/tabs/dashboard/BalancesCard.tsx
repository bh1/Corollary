import React from 'react'
import { p1HasRetired, realRet } from '../../calc/engine'
import { CardTitle } from '../../components/CardTitle'
import { fmtAge, fmtApprox, fmtK, fmtPct } from '../../format/index'
import { TraceValue } from '../../trace/TraceValue'
import type { FireInputs, ProjectionRow } from '../../types/index'

type Person = 'p1' | 'p2'

// "Pre-tax" is the six pre-tax account kinds together, the same group Net Worth's chart uses.
const preTax = (r: ProjectionRow, p: Person): number =>
  r[`${p}k401`] + (r[`${p}TradIra`] || 0) + (r[`${p}457b`] || 0) + (r[`${p}Solo401k`] || 0) + (r[`${p}SepIra`] || 0) + (r[`${p}SimpleIra`] || 0)

const ACCOUNTS = [
  { name: 'Pre-tax', color: 'pretax', trace: 'PreTax', of: preTax },
  { name: 'Roth', color: 'roth', trace: 'Roth', of: (r: ProjectionRow, p: Person) => r[`${p}Roth`] || 0 },
  { name: 'Taxable', color: 'taxable', trace: 'Taxable', of: (r: ProjectionRow, p: Person) => r[`${p}Taxable`] || 0 },
  { name: 'HSA', color: 'hsa', trace: null, of: (r: ProjectionRow, p: Person) => r[`${p}HSA`] || 0 },
  { name: 'Cash', color: 'cash', trace: null, of: (r: ProjectionRow, p: Person) => r[`${p}Cash`] || 0 },
] as const

export function BalancesCard({ inputs: I, now, atRetirement }: { inputs: FireInputs; now: ProjectionRow; atRetirement: ProjectionRow }): React.JSX.Element {
  const retired = p1HasRetired(I)
  const people: { id: Person; name: string; then: number }[] = [
    { id: 'p1', name: I.p1Name || 'Person 1', then: I.p1RetireAge },
    ...(I.p2Enabled !== 0 ? [{ id: 'p2' as const, name: I.p2Name || 'Person 2', then: atRetirement.p2age }] : []),
  ]
  const rows = ACCOUNTS.filter(a => people.some(p => a.of(now, p.id) > 0 || (!retired && a.of(atRetirement, p.id) > 0)))
  const slices = people.flatMap(p => ACCOUNTS.map(a => ({ key: `${p.id}-${a.color}`, label: `${p.name} ${a.name}`, value: a.of(now, p.id) }))).filter(s => s.value > 0)
  const tip = `Each account group today${retired ? '' : `, and what the plan projects for the day ${people[0].name} retires at ${fmtAge(I.p1RetireAge)}, before that year's withdrawals. Growth assumes ${fmtPct(realRet(I, 'accum'))} a year after inflation`}. Pre-tax combines 401(k)/403(b), Traditional IRA, 457(b), Solo 401(k), SEP-IRA and SIMPLE IRA. Roth combines Roth IRA and Roth 401(k). The bar is today's split. Account type matters because it sets how withdrawals are taxed.`

  return (
    <div className="card">
      <CardTitle tip={tip}>{retired ? 'Balances today' : `Balances, today and at ${fmtAge(I.p1RetireAge)}`}</CardTitle>
      {rows.length === 0 ? <div className="note">No account balances entered.</div> : (
        <>
          {slices.length > 0 && (
            <div className="alloc-bar" role="img" aria-label={`Share of today's portfolio: ${slices.map(s => `${s.label} ${fmtPct(s.value / now.combined)}`).join(', ')}`}>
              {slices.map(s => <span key={s.key} title={`${s.label}: ${fmtK(s.value)} (${fmtPct(s.value / now.combined)})`} style={{ flexGrow: s.value, background: `var(--acct-${s.key})` }} />)}
            </div>
          )}
          <div className="tw" tabIndex={0} role="region" aria-label="Balances table">
            <table>
              <thead><tr>
                <th style={{ textAlign: 'left' }}>Account</th>
                {people.map(p => <React.Fragment key={p.id}><th>{p.name}</th>{!retired && <th>At {fmtAge(p.then)}</th>}</React.Fragment>)}
              </tr></thead>
              <tbody>
                {rows.map(a => (
                  <tr key={a.name}>
                    <td style={{ textAlign: 'left', fontFamily: 'var(--font)' }}>{a.name}</td>
                    {people.map(p => {
                      const today = a.of(now, p.id), then = a.of(atRetirement, p.id)
                      return (
                        <React.Fragment key={p.id}>
                          <td><span className="alloc-legend-dot" aria-hidden="true" style={{ display: 'inline-block', marginRight: 7, background: `var(--acct-${p.id}-${a.color})` }} />{a.trace ? <TraceValue id={`${p.id}${a.trace}Now`} inputs={I} displayed={today}>{fmtK(today)}</TraceValue> : fmtK(today)}</td>
                          {!retired && <td>{a.trace ? <TraceValue id={`${p.id}${a.trace}Ret`} inputs={I} displayed={then}>{fmtApprox(then)}</TraceValue> : fmtApprox(then)}</td>}
                        </React.Fragment>
                      )
                    })}
                  </tr>
                ))}
                <tr className="total">
                  <td style={{ textAlign: 'left', fontFamily: 'var(--font)' }}>Total</td>
                  {people.map(p => (
                    <React.Fragment key={p.id}>
                      <td><TraceValue id={`${p.id}PortfolioNow`} inputs={I} displayed={now[`${p.id}Total`]}>{fmtK(now[`${p.id}Total`])}</TraceValue></td>
                      {!retired && <td>{fmtApprox(atRetirement[`${p.id}Total`])}</td>}
                    </React.Fragment>
                  ))}
                </tr>
              </tbody>
            </table>
          </div>
        </>
      )}
    </div>
  )
}
