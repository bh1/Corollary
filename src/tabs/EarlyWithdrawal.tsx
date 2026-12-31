import React, { useMemo } from 'react'
import { useNumberSelection } from '@corollary/ui'
import { useStickyState } from '../hooks/useStickyState'
import type { TabProps } from '../types/index'
import { calcProjection } from '../calc/engine'
import { fmtK, fmt$, fmtPct } from '../format/index'
import { KPI } from '../components/KPI'
import { CardTitle } from '../components/CardTitle'
import { personColumn } from './inputs/shared'
import { TabDescription } from '../components/TabDescription'
import { EARLY_WITHDRAWAL_AGE, EARLY_WITHDRAWAL_PENALTY, ROTH_SEASONING_YEARS } from '../constants/financial'
import { singleLifeExpectancy } from '../calc/rmd'
import { calcSEPPAmortization, calcSEPPRMD, seppPaymentYears } from '../calc/sepp'
import { resolveSeppSourceKind } from '../calc/accounts'
import { seppIsOn, taggedPerson } from '../calc/tax'
import { dollarYear } from '../state/defaults'

/** The last whole age that is still under 59½, when a 72(t) series can start. */
const LAST_SEPP_AGE = Math.floor(EARLY_WITHDRAWAL_AGE)

/** The strategy table's sentences wrap, so its last column fits beside the others. */
const PROSE_CELL: React.CSSProperties = { padding: '6px 8px', textAlign: 'left', verticalAlign: 'top', whiteSpace: 'normal', fontFamily: 'var(--font)' }

const ageOfOwner = (owner: 'p1' | 'p2', r: { p1age: number; p2age: number }): number => (owner === 'p2' ? r.p2age : r.p1age)

export function EarlyWithdrawal({ inputs: I, update }: TabProps): React.JSX.Element {
  const proj = useMemo(() => calcProjection(I), [I])

  const seppEnabled    = seppIsOn(I)
  const seppStartAge   = I.sepp72tStartAge || 0
  const seppEndAge     = seppStartAge > 0 ? Math.max(EARLY_WITHDRAWAL_AGE, seppStartAge + 5) : 0
  const seppDuration   = seppPaymentYears(seppStartAge)
  const seppLastAge    = seppStartAge + seppDuration - 1
  const seppAnnual     = I.sepp72tAnnualAmount || 0
  const seppBalance    = I.sepp72tAccountBalance || 0
  const seppAFR        = I.sepp72tAFR || 0.05

  // Calculator-derived amount (Fixed Amortization) — sourced from whichever pre-tax
  // account sepp72tSourceKind actually designates, not always the 401k.
  const seppKind = resolveSeppSourceKind(I)
  const owner = taggedPerson(I.p2Enabled !== 0, I.sepp72tPerson)
  const seppKindField = `${owner}${seppKind === 'tradIra' ? 'TradIra' : 'k401'}` as 'p1TradIra' | 'p1k401' | 'p2TradIra' | 'p2k401'
  const ownerAge = Math.floor(Number(I[`${owner}Age`]) || 0)
  const retireAge = Math.floor(Number(I[`${owner}RetireAge`]) || 0)
  // The series bridges retirement to 59½, so someone retiring later has no natural start age.
  const firstSeppAge = retireAge <= LAST_SEPP_AGE ? Math.max(ownerAge, retireAge) : ownerAge
  const people = I.p2Enabled !== 0 ? (['p1', 'p2'] as const) : (['p1'] as const)
  const nameOf = (p: 'p1' | 'p2') => I[`${p}Name`] || (p === 'p1' ? 'Person 1' : 'Person 2')
  const under = people.filter(p => Math.floor(Number(I[`${p}Age`]) || 0) <= LAST_SEPP_AGE)
  const ageSelection = useNumberSelection()
  const [calcAge, setCalcAge] = useStickyState(`sepp.calcAge.${owner}`, seppStartAge || Math.min(LAST_SEPP_AGE, Math.max(18, firstSeppAge)), { perPlan: true })
  const lifeExp = singleLifeExpectancy(calcAge)
  // The balance going into calcAge: last year's row, since a row already has that year's SEPP draw taken out.
  // sepp72tAccountBalance is the plan's applied figure, so the calculator never reads it.
  const priorRow = proj.find(r => ageOfOwner(owner, r) === calcAge - 1)
  const todayBalance = Number(I[`${owner}${seppKind === 'tradIra' ? 'TradIraBalance' : 'Trad401kBalance'}`]) || 0
  const calcBal = priorRow ? priorRow[seppKindField] || 0 : proj[0] && ageOfOwner(owner, proj[0]) === calcAge ? todayBalance : 0
  const showApplied = seppEnabled && seppBalance > 0 && Math.round(seppBalance) !== Math.round(calcBal)
  const derivedSEPP = calcSEPPAmortization(calcBal, seppAFR, lifeExp)
  const derivedYrs  = seppPaymentYears(calcAge)
  const derivedLast = calcAge + derivedYrs - 1
  const totalSEPPPaid      = derivedSEPP * derivedYrs
  const derivedRMD         = calcSEPPRMD(calcBal, lifeExp)
  const derivedAnnuitization = calcSEPPAmortization(calcBal, seppAFR, lifeExp)
  const totalRMDPaid       = derivedRMD * derivedYrs
  const totalAnnuitPaid    = derivedAnnuitization * derivedYrs

  // Projection rows showing penalty / SEPP impact
  const earlyRows = proj.filter(r => ageOfOwner(owner, r) < EARLY_WITHDRAWAL_AGE && (r.earlyWithdrawalPenalty > 0 || (seppEnabled && ageOfOwner(owner, r) >= seppStartAge)))

  // KPI: total penalty without SEPP (counter-factual using same rows, penalty field)
  const totalPenalty = useMemo(() => proj.reduce((s, r) => s + r.earlyWithdrawalPenalty, 0), [proj])
  const totalSEPPRows = earlyRows.filter(r => seppEnabled && ageOfOwner(owner, r) >= seppStartAge && ageOfOwner(owner, r) < seppEndAge)
  const penaltySaved  = totalSEPPRows.length * seppAnnual * EARLY_WITHDRAWAL_PENALTY

  // Strategy comparison rows
  const strategies = [
    {
      name: 'Pay 10% penalty',
      description: 'Withdraw pre-tax funds and pay 10% penalty + ordinary income tax',
      annualCost: seppAnnual * EARLY_WITHDRAWAL_PENALTY,
      totalCost:  seppDuration * seppAnnual * EARLY_WITHDRAWAL_PENALTY,
      flexibility: 'Full — withdraw any amount any time',
      risk: 'Immediate cash drain; penalty is non-deductible',
    },
    {
      name: '72(t) SEPP',
      description: 'Fixed Amortization — penalty-free but locked in for 5 yrs or until 59½',
      annualCost: 0,
      totalCost:  0,
      flexibility: 'None — amount is fixed; modification triggers retroactive penalty',
      risk: 'Must continue exact payments; life changes can be costly',
    },
    {
      name: 'Roth conversion ladder',
      description: `Convert pre-tax to Roth; withdraw each converted amount ${ROTH_SEASONING_YEARS} years later`,
      annualCost: 0,
      totalCost:  0,
      flexibility: 'Moderate — converted amounts (not growth) withdraw penalty-free after 5 yrs',
      risk: `Requires ${ROTH_SEASONING_YEARS} years of planning ahead; conversion taxed as ordinary income`,
    },
  ]

  return (
    <div>
      <TabDescription tab="earlywithdrawal" />

      {/* KPIs */}
      <div className="sec kpis">
        <KPI
          label="SEPP status"
          value={seppEnabled ? 'Active' : 'Off'}
          color={seppEnabled ? 'green' : ''}
          sub={seppEnabled ? `Ages ${seppStartAge}–${seppLastAge}` : 'Configure in Inputs'}
        />
        <KPI
          label="Annual SEPP payment"
          value={seppEnabled && seppAnnual > 0 ? fmt$(seppAnnual) : '—'}
          sub={seppEnabled ? `${seppDuration} yr window` : 'Set in Inputs'}
        />
        <KPI
          label="Penalty saved vs 10%"
          value={penaltySaved > 0 ? fmtK(penaltySaved) : '—'}
          color={penaltySaved > 0 ? 'green' : ''}
          sub={penaltySaved > 0 ? 'vs taking taxable withdrawals' : 'No SEPP active'}
          tip="Estimated 10% penalty avoided by using SEPP instead of unqualified distributions. Does not include tax differences."
        />
        <KPI
          label="Early withdrawal penalties"
          value={totalPenalty > 0 ? fmtK(totalPenalty) : '$0'}
          color={totalPenalty > 0 ? 'red' : 'green'}
          sub="in current projection"
          tip="Total 10% early withdrawal penalties across all projection years before age 59½. Enable SEPP to eliminate these."
        />
      </div>

      {/* SEPP Calculator */}
      {ownerAge > LAST_SEPP_AGE ? (
        <div className="note sec">
          {under.length > 0
            ? `${nameOf(owner)} is past 59½, so withdrawals from ${nameOf(owner)}'s accounts carry no 10% penalty and there is no 72(t) payment to work out for them.`
            : `${people.map(nameOf).join(' and ')} ${people.length > 1 ? 'are' : 'is'} past 59½, so withdrawals carry no 10% penalty and there is no 72(t) payment to work out.`}
        </div>
      ) : (
      <div className="card sec">
        <CardTitle>72(t) SEPP method calculator</CardTitle>
        <div style={{ fontSize: 13, color: 'var(--text3)', marginBottom: 12 }}>
          All three IRS-approved methods shown side-by-side. Fixed Amortization produces the highest payment; RMD the lowest. Enter a start age and the calculator uses your projected 401(k) balance at that age.
        </div>
        <div style={{ display: 'flex', gap: 16, alignItems: 'flex-end', flexWrap: 'wrap', marginBottom: 12 }}>
          <div>
            <div style={{ fontSize: 12, color: 'var(--text3)', marginBottom: 4 }}>Start age</div>
            <input type="number" aria-label="SEPP start age" value={calcAge} min={18} max={LAST_SEPP_AGE}
              onChange={e => setCalcAge(Number(e.target.value))}
              {...ageSelection}
              style={{ width: 70, background: 'var(--bg3)', border: '1px solid var(--border)', borderRadius: 4, color: 'var(--text)', padding: '4px 8px' }}
            />
          </div>
          <div>
            <div style={{ fontSize: 12, color: 'var(--text3)', marginBottom: 4 }}>Account balance</div>
            <div style={{ fontSize: 13, color: 'var(--text2)' }}>{fmtK(calcBal)} <span style={{ color: 'var(--text3)' }}>(projected going into age {calcAge})</span></div>
            {showApplied && (
              <div style={{ fontSize: 12, color: 'var(--text3)', marginTop: 2 }}>The plan's series uses {fmtK(seppBalance)}, applied at age {seppStartAge}.</div>
            )}
          </div>
          <div>
            <div style={{ fontSize: 12, color: 'var(--text3)', marginBottom: 4 }}>AFR</div>
            <div style={{ fontSize: 13, color: 'var(--text2)' }}>{fmtPct(seppAFR)}</div>
          </div>
          <div>
            <div style={{ fontSize: 12, color: 'var(--text3)', marginBottom: 4 }}>Life expectancy remaining</div>
            <div style={{ fontSize: 13, color: 'var(--text2)' }}>{lifeExp} yrs <span style={{ color: 'var(--text3)' }}>(IRS Single Life Table)</span></div>
          </div>
          <div>
            <div style={{ fontSize: 12, color: 'var(--text3)', marginBottom: 4 }}>SEPP window</div>
            <div style={{ fontSize: 13, color: 'var(--text2)' }}>ages {calcAge}–{derivedLast} ({derivedYrs} yrs)</div>
          </div>
        </div>
        <div tabIndex={0} role="region" aria-label="SEPP methods table" style={{ overflowX: 'auto', marginBottom: 12 }}>
          <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 13 }}>
            <thead>
              <tr style={{ borderBottom: '1px solid var(--border)', color: 'var(--text3)' }}>
                <th style={{ textAlign: 'left', padding: '4px 8px' }}>Method</th>
                <th style={{ textAlign: 'right', padding: '4px 8px' }}>Annual payment (yr 1)</th>
                <th style={{ textAlign: 'right', padding: '4px 8px' }}>Total over window</th>
                <th style={{ textAlign: 'left', padding: '4px 8px' }}>Notes</th>
              </tr>
            </thead>
            <tbody>
              <tr style={{ borderBottom: '1px solid var(--border)' }}>
                <td style={{ padding: '6px 8px', fontWeight: 600 }}>Fixed Amortization</td>
                <td style={{ padding: '6px 8px', textAlign: 'right', color: 'var(--green)', fontWeight: 600 }}>
                  {derivedSEPP > 0 ? fmt$(Math.round(derivedSEPP)) : '—'}
                </td>
                <td style={{ padding: '6px 8px', textAlign: 'right' }}>
                  {derivedSEPP > 0 ? fmtK(totalSEPPPaid) : '—'}
                </td>
                <td style={{ padding: '6px 8px', fontSize: 12, color: 'var(--text3)' }}>Highest — fixed for entire window</td>
              </tr>
              <tr style={{ borderBottom: '1px solid var(--border)' }}>
                <td style={{ padding: '6px 8px', fontWeight: 600 }}>Annuitization</td>
                <td style={{ padding: '6px 8px', textAlign: 'right', color: 'var(--green)', fontWeight: 600 }}>
                  {derivedAnnuitization > 0 ? fmt$(Math.round(derivedAnnuitization)) : '—'}
                </td>
                <td style={{ padding: '6px 8px', textAlign: 'right' }}>
                  {derivedAnnuitization > 0 ? fmtK(totalAnnuitPaid) : '—'}
                </td>
                <td style={{ padding: '6px 8px', fontSize: 12, color: 'var(--text3)' }}>Same PMT formula — IRS treats as a distinct method</td>
              </tr>
              <tr>
                <td style={{ padding: '6px 8px', fontWeight: 600 }}>RMD Method</td>
                <td style={{ padding: '6px 8px', textAlign: 'right' }}>
                  {derivedRMD > 0 ? fmt$(Math.round(derivedRMD)) : '—'}
                </td>
                <td style={{ padding: '6px 8px', textAlign: 'right' }}>
                  {derivedRMD > 0 ? `~${fmtK(totalRMDPaid)}` : '—'}
                </td>
                <td style={{ padding: '6px 8px', fontSize: 12, color: 'var(--text3)' }}>Lowest — recalculates each year; total is yr-1 estimate</td>
              </tr>
            </tbody>
          </table>
        </div>
        {derivedSEPP > 0 && (
          <button
            className="btn sm"
            onClick={() => {
              update('sepp72tAnnualAmount', Math.round(derivedSEPP))
              update('sepp72tStartAge', calcAge)
              update('sepp72tAccountBalance', calcBal)
              update('sepp72tPerson', owner)
              update('sepp72tEnabled', 1)
            }}
          >
            Apply Fixed Amortization to plan ↑
          </button>
        )}
        <div className="note" style={{ marginTop: 8 }}>
          Amortization &amp; Annuitization: Balance × AFR ÷ (1 − (1+AFR)^(−n)).
          RMD Method: Balance ÷ n. n = IRS Single Life Expectancy at start age.
          RMD total is an estimate — actual yearly amounts use prior year-end balance.
          IRS requires the 120% mid-term AFR — check irs.gov for the current monthly rate.
        </div>
      </div>
      )}

      {/* Strategy comparison: only for someone the penalty can still reach, once there is a payment to compare */}
      {under.length > 0 && seppAnnual > 0 && (
      <div className="card sec">
        <CardTitle>Strategy comparison{under.length < people.length ? ` (for ${nameOf(under[0])}, under 59½)` : ''}</CardTitle>
        <div tabIndex={0} role="region" aria-label="Strategy comparison table" style={{ overflowX: 'auto' }}>
          <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 13 }}>
            <thead>
              <tr style={{ borderBottom: '1px solid var(--border)', color: 'var(--text3)' }}>
                <th style={{ textAlign: 'left', padding: '4px 8px' }}>Strategy</th>
                <th style={{ textAlign: 'left', padding: '4px 8px' }}>Annual penalty cost</th>
                <th style={{ textAlign: 'left', padding: '4px 8px' }}>Flexibility</th>
                <th style={{ textAlign: 'left', padding: '4px 8px' }}>Key risk</th>
              </tr>
            </thead>
            <tbody>
              {strategies.map(s => (
                <tr key={s.name} style={{ borderBottom: '1px solid var(--border)' }}>
                  <td style={{ ...PROSE_CELL, fontWeight: 600 }}>
                    {s.name}
                    <div style={{ fontWeight: 400, color: 'var(--text3)', fontSize: 12, marginTop: 2 }}>{s.description}</div>
                  </td>
                  <td style={{ padding: '6px 8px', textAlign: 'left', verticalAlign: 'top', color: s.annualCost > 0 ? 'var(--red)' : 'var(--green)' }}>
                    {s.annualCost > 0 ? fmt$(s.annualCost) : '$0'}
                    {s.totalCost > 0 && <div style={{ fontSize: 11, color: 'var(--text3)' }}>{fmtK(s.totalCost)} total</div>}
                  </td>
                  <td style={{ ...PROSE_CELL, color: 'var(--text2)' }}>{s.flexibility}</td>
                  <td style={{ ...PROSE_CELL, color: 'var(--text3)' }}>{s.risk}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <div className="note" style={{ marginTop: 8 }}>
          Annual penalty cost for "Pay 10% penalty" assumes {fmt$(seppAnnual)}/yr, the SEPP amount, as the comparison withdrawal.
          Ordinary income tax applies to all pre-tax withdrawals regardless of method.
        </div>
      </div>
      )}

      {/* SEPP schedule / penalty rows */}
      {(earlyRows.length > 0 || seppEnabled) && (
        <div className="card sec">
          <CardTitle>Pre-59½ withdrawal schedule ({dollarYear(I)} $)</CardTitle>
          {earlyRows.length === 0 ? (
            <div style={{ fontSize: 13, color: 'var(--text3)', padding: '12px 0' }}>
              No pre-59½ withdrawals in current projection. Set a retirement age before 59 to see this schedule.
            </div>
          ) : (
            <div tabIndex={0} role="region" aria-label="Pre-59½ withdrawal schedule table" className="tw" style={{ maxHeight: '45vh', overflowY: 'auto' }}>
              <table>
                <thead><tr>
                  <th>Year</th><th>{personColumn(owner === 'p2' ? 'P2 Age' : 'P1 Age', I)}</th><th>SEPP?</th>
                  <th>Portfolio</th><th>Yearly draw</th>
                  <th>10% penalty</th><th>Penalty saved</th>
                </tr></thead>
                <tbody>
                  {earlyRows.map(r => {
                    const inSepp = seppEnabled && ageOfOwner(owner, r) >= seppStartAge && ageOfOwner(owner, r) < seppEndAge
                    const saved  = inSepp ? seppAnnual * EARLY_WITHDRAWAL_PENALTY : 0
                    return (
                      <tr key={r.year} className={inSepp ? 'hl' : ''}>
                        <td>{r.year}</td>
                        <td>{ageOfOwner(owner, r)}</td>
                        <td>{inSepp ? <span className="badge accent">SEPP</span> : '—'}</td>
                        <td>{fmtK(r.combined)}</td>
                        <td>{fmtK(r.netDraw)}</td>
                        <td style={{ color: r.earlyWithdrawalPenalty > 0 ? 'var(--red)' : undefined }}>
                          {r.earlyWithdrawalPenalty > 0 ? fmt$(r.earlyWithdrawalPenalty) : '—'}
                        </td>
                        <td style={{ color: saved > 0 ? 'var(--green)' : undefined }}>
                          {saved > 0 ? fmt$(saved) : '—'}
                        </td>
                      </tr>
                    )
                  })}
                </tbody>
              </table>
            </div>
          )}
          {seppEnabled && seppAnnual > 0 && seppDuration > 0 && (
            <div className="note" style={{ marginTop: 8 }}>
              SEPP active ages {seppStartAge}–{seppLastAge} ({seppDuration} yrs). {fmt$(seppAnnual)}/yr × {seppDuration} = {fmtK(seppAnnual * seppDuration)} total.
              Estimated 10% penalty avoided: {fmtK(penaltySaved)}.
            </div>
          )}
        </div>
      )}

    </div>
  )
}
