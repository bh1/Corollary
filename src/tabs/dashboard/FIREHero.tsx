import React from 'react'
import { fmtK, fmtSuccess, fmtWholePct } from '../../format/index'
import { successTone } from '../../utils/successTone'
import { TipIcon } from '../../components/Tooltip'
import { TraceValue } from '../../trace/TraceValue'
import type { MonteCarloResult, EarliestFireResult, FireInputs } from '../../types/index'
import type { ReturnModel } from '../../state/returnModel'
import { SHILLER_END_YEAR, assumedSwings, fmtSuccessRange, historicalSwings } from '../returnModelFacts'
import { SHILLER_START_YEAR } from '../../data/shillerAnnualRealReturns'
import { calcCashFlow, everyoneRetired, p1HasRetired, p2HasRetired } from '../../calc/engine'
import { PLAN_SUCCESS_RATE, canRetireAt, noAgeReaches } from '../../utils/terms'
import { MC_OK_THRESHOLD, SAVINGS_GAP_MIN } from '../../constants/financial'

interface FIREHeroProps {
  /** The active plan, for the numbers that can explain themselves. */
  inputs: FireInputs
  mc: MonteCarloResult | null
  earliestFire: EarliestFireResult | null
  currentAge: number
  p1RetireAge: number
  savingsRate: number | null
  netWorth: number
  tipYearsToFire: string
  tipPlanSuccess: string
  /** The Returns switch. `mc` and `earliestFire` are always the assumed run; the historical run arrives beside them. */
  model?: ReturnModel
  histMc?: MonteCarloResult | null
  /** The simulation behind the shown success rate is still running. */
  mcLoading?: boolean
  histEarliestFire?: EarliestFireResult | null
}

const yrsText = (y: number) => (y <= 0 ? 'Now' : `${y} yr${y === 1 ? '' : 's'}`)

export function FIREHero({ inputs, mc, earliestFire, currentAge, p1RetireAge, savingsRate, netWorth, tipYearsToFire, tipPlanSuccess, model = 'assumed', histMc = null, mcLoading = false, histEarliestFire = null }: FIREHeroProps): React.JSX.Element {
  // null earliestFire = the search is still running; an age of null = no age reaches the bar.
  const assumedEarliest = earliestFire
  const shownEarliest = model === 'historical' ? histEarliestFire : earliestFire
  const calculating = shownEarliest === null || (model === 'both' && histEarliestFire === null)
  const fireAge     = shownEarliest?.age ?? null
  const yearsToFIRE = fireAge !== null ? fireAge - currentAge : null
  const fireAhead   = fireAge !== null && fireAge <= p1RetireAge
  const bar         = Math.round((shownEarliest?.threshold ?? 0.85) * 100)

  // Once P1 has retired nothing is searched: the plan clears the bar as it stands or it does not (working again is never
  // modelled). With Show both, it clears only if both models do.
  const retired     = p1HasRetired(inputs)
  const retiredRate = model === 'both' && histEarliestFire?.plannedRate != null && earliestFire?.plannedRate != null
    ? Math.min(earliestFire.plannedRate, histEarliestFire.plannedRate)
    : shownEarliest?.plannedRate ?? null
  const clears      = retiredRate !== null && retiredRate >= (shownEarliest?.threshold ?? 0.85)
  const tone        = calculating ? null : retired ? (retiredRate === null ? null : clears ? 'green' : successTone(retiredRate))
    : fireAhead ? 'green' : fireAge !== null ? 'amber' : 'red'

  const bgColor     = tone ? `var(--${tone}-bg)` : 'var(--bg2)'
  const borderColor = tone ? `var(--${tone}-border)` : 'var(--border)'

  const fireColor = tone ? `var(--${tone})` : 'var(--text3)'
  const assumedYears = assumedEarliest?.age != null ? assumedEarliest.age - currentAge : null
  const histYears = histEarliestFire?.age != null ? histEarliestFire.age - currentAge : null
  const tracedYears = model === 'historical' ? histYears : assumedYears
  const bothYears = model === 'both' && !calculating && assumedYears !== null && histYears !== null
  const fireStat  = calculating ? '…' : bothYears
    ? (Math.min(assumedYears, histYears) === Math.max(assumedYears, histYears) ? yrsText(assumedYears) : `${Math.max(0, Math.min(assumedYears, histYears))}–${Math.max(0, Math.max(assumedYears, histYears))} yrs`)
    : yearsToFIRE !== null ? yrsText(yearsToFIRE) : '—'
  const fireSub   = calculating
    ? 'Calculating'
    : fireAge === null
      ? noAgeReaches(bar / 100)
      : canRetireAt(bothYears && assumedYears !== histYears ? `${currentAge + Math.min(assumedYears, histYears)}–${currentAge + Math.max(assumedYears, histYears)}` : fireAge, bar / 100)

  const shownMc = mcLoading ? null : model === 'historical' ? histMc : mc
  const bothRate = model === 'both' && !mcLoading && mc && histMc
  const lo = bothRate ? Math.min(mc.successRate, histMc.successRate) : 0
  const hi = bothRate ? Math.max(mc.successRate, histMc.successRate) : 0
  const mcText = bothRate ? fmtSuccessRange(lo, hi) : shownMc ? fmtSuccess(shownMc.successRate) : mcLoading ? '…' : '—'
  const rangeMin = bothRate ? Math.min(0.7, Math.floor(lo * 10) / 10) : 0
  const rangePos = (v: number) => `${((v - rangeMin) / (1 - rangeMin)) * 100}%`
  const colorRate = bothRate ? lo : shownMc?.successRate
  const mcColor = colorRate === undefined ? 'var(--text3)' : `var(--${successTone(colorRate)})`
  const mcBar   = `the ${Math.round(MC_OK_THRESHOLD * 100)}% bar`
  const mcSub   = mcLoading ? 'Calculating' : colorRate === undefined ? 'No data' : colorRate >= MC_OK_THRESHOLD ? `Clears ${mcBar}`
    : bothRate && hi >= MC_OK_THRESHOLD ? `Below ${mcBar} on ${mc.successRate < histMc.successRate ? 'assumed' : 'historical'} returns` : `Below ${mcBar}`

  const overPay = calcCashFlow(inputs).savingsGap >= SAVINGS_GAP_MIN
  // With one partner retired the portfolio may be paying part of the year, so the rate is stated without a verdict.
  const partRetired = p1HasRetired(inputs) || p2HasRetired(inputs)
  const srColor = savingsRate === null ? 'var(--text3)' : partRetired ? 'var(--text)' : overPay ? 'var(--amber)' : savingsRate >= 0.20 ? 'var(--green)' : savingsRate >= 0.10 ? 'var(--amber)' : 'var(--red)'
  const allRetired = everyoneRetired(inputs)
  const srSub   = savingsRate === null ? (allRetired ? 'Retired · no earned income' : 'Enter income & contributions') : overPay && !partRetired ? 'More than your pay covers' : 'Of pay from work'

  return (
    <div className="card fire-hero" data-tour="dash-hero" style={{ background: bgColor, borderColor, marginBottom: 4 }}>
      {retired ? (
        <div className="fire-hero-col">
          <div className="fire-hero-stat" style={{ color: fireColor }}>{calculating ? '…' : mc && shownMc ? <TraceValue id="planSuccess" inputs={inputs} displayed={shownMc.successRate}>Retired</TraceValue> : 'Retired'}</div>
          <div className="fire-hero-label">Since age {p1RetireAge} <TipIcon text={tipYearsToFire} /></div>
          <div className="fire-hero-sub">{calculating ? 'Calculating' : retiredRate === null ? 'Nothing to simulate' : clears ? `Clears the ${bar}% bar` : `Below the ${bar}% bar`}</div>
        </div>
      ) : (
        <div className="fire-hero-col">
          <div className="fire-hero-stat" style={{ color: fireColor }}>{tracedYears !== null && !calculating ? <TraceValue id="earliestFire" inputs={inputs} displayed={tracedYears}>{fireStat}</TraceValue> : fireStat}</div>
          <div className="fire-hero-label">Years until you can retire <TipIcon text={tipYearsToFire} /></div>
          <div className="fire-hero-sub wrap">{fireSub}</div>
          {fireAge !== null && <div className="fire-hero-sub">Planned: {p1RetireAge}</div>}
          {model === 'historical' && !calculating && assumedYears !== null && <span className="hero-alt-chip">assumed: {yrsText(assumedYears)}</span>}
        </div>
      )}
      <div className="fire-hero-divider" />
      <div className="fire-hero-col">
        <div className="fire-hero-stat" style={{ color: mcColor }}>{mc && shownMc ? <TraceValue id="planSuccess" inputs={inputs} displayed={shownMc.successRate}>{mcText}</TraceValue> : mcText}</div>
        <div className="fire-hero-label">{PLAN_SUCCESS_RATE} <TipIcon text={tipPlanSuccess} /></div>
        <div className="fire-hero-sub wrap">{mcSub}</div>
        {shownMc && !bothRate && <div className="fire-hero-sub wrap">{model === 'historical' ? <>US stock history, {SHILLER_START_YEAR}–{SHILLER_END_YEAR}:<br />{historicalSwings}</> : `Assumes ${assumedSwings(inputs)}`}</div>}
        {model === 'historical' && mc && shownMc && <span className="hero-alt-chip">assumed: {fmtSuccess(mc.successRate)}</span>}
        {bothRate && (
          <div className="hero-range">
            <div className="hero-range-track"><div className="hero-range-fill" style={{ left: rangePos(lo), width: `${((hi - lo) / (1 - rangeMin)) * 100}%` }} /></div>
            <div className="hero-range-ends"><span>{Math.round(rangeMin * 100)}%</span><span>100%</span></div>
            </div>
        )}
        {bothRate && <div className="hero-range-legend"><span className="a">● assumed {fmtSuccess(mc.successRate)}: {assumedSwings(inputs)}</span><span className="h">● historical {fmtSuccess(histMc.successRate)}: {historicalSwings}</span></div>}
      </div>
      <div className="fire-hero-divider" />
      <div className="fire-hero-col">
        <div className="fire-hero-stat" style={{ color: srColor }}>{savingsRate !== null ? <TraceValue id="savingsRate" inputs={inputs} displayed={savingsRate}>{fmtWholePct(savingsRate)}</TraceValue> : '—'}</div>
        <div className="fire-hero-label">Retirement Savings Rate <TipIcon text="Annual retirement-account contributions ÷ gross household income: 401k/457(b) (pre-tax, capped at IRS limits), Roth (post-tax), the deductible portion of HSA, and self-employed plan contributions, for both partners. Excludes any saving into a regular taxable brokerage account — a large brokerage saver can show a low rate here despite saving plenty overall." /></div>
        <div className="fire-hero-sub">{srSub}</div>
      </div>
      <div className="fire-hero-divider" />
      <div className="fire-hero-col">
        <div className="fire-hero-stat" style={{ color: 'var(--accent)' }}><TraceValue id="netWorth" inputs={inputs} displayed={netWorth}>{fmtK(netWorth)}</TraceValue></div>
        <div className="fire-hero-label">Net Worth <TipIcon text="Invested accounts (401k, IRA, taxable, HSA, cash) + home equity, minus vehicle loans and other debt (credit cards, personal/student loans). Mortgage debt is already netted into home equity, not subtracted again here. See the Net Worth tab for the full account-by-account breakdown." /></div>
        <div className="fire-hero-sub">Investments + home equity − debt</div>
      </div>
    </div>
  )
}
