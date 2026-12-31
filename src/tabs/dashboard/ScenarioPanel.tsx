import React from 'react'
import { fmtK, fmt$, fmtPts, fmtSuccess, fmtWholePct, successPercent } from '../../format/index'
import { TipIcon } from '../../components/Tooltip'
import { successTone } from '../../utils/successTone'
import { BEFORE_SS, PLAN_SUCCESS_RATE } from '../../utils/terms'
import { fundedTone } from '../../utils/fundedTone'
import { fmtSuccessRange } from '../returnModelFacts'
import { TraceValue } from '../../trace/TraceValue'
import type { FireInputs } from '../../types/index'

// Gaps between the whole percents on screen, so a gap always matches the two figures beside it.
const wholeGap = (a: number, b: number): number => (Math.round(a * 100) - Math.round(b * 100)) / 100
const gapColor = (d: number): string => (d > 0 ? 'var(--green)' : d < 0 ? 'var(--red)' : 'var(--text)')
const successGap = (a: number, b: number): number => (successPercent(a) - successPercent(b)) / 100

interface ScenarioPanelProps {
  theme:                   'bull' | 'bear'
  scenarioLabel:           string
  returnAssumptionsLabel:  string
  scenarioNW:              number
  scenarioYearsToFIRE:     number | null
  scenarioYearsDelta:      number | null
  scenarioFundedPct:       number
  scenarioRetFundedPct:    number
  scenarioMcSuccess:       number | null
  /** Today's target and the one at retirement, before Social Security. */
  scenarioNowTarget:       number
  scenarioRetTarget:       number
  /** Person 1 has retired, so today and retirement are the same figure. */
  retired:                 boolean
  baseRetFundedPct:        number
  baseFundedPct:           number
  baseMcSuccess:           number | null
  scenarioMcSuccessAlt?:   number | null
  baseMcSuccessAlt?:       number | null
  /** The simulations behind the success rates are still running. */
  mcLoading?:              boolean
  historicalMc?:           boolean
  /** The scenario's shocked plan, so the MC success rate can open its trace. */
  traceInputs?:            FireInputs
  traceNote?:              string
  baseNW:                  number
  p1RetireAge:             number
  /** Calendar year the healthcare figures are for. */
  retYear:                 number
  p1RetireOnMedicare:      boolean
  p2RetireOnMedicare:      boolean
  retP1HC:                 number
  retP2HC:                 number
  p2on:                    boolean
}

export function ScenarioPanel({
  theme,
  scenarioLabel,
  returnAssumptionsLabel,
  scenarioNW,
  scenarioYearsToFIRE,
  scenarioYearsDelta,
  scenarioFundedPct,
  scenarioRetFundedPct,
  scenarioMcSuccess,
  scenarioNowTarget,
  scenarioRetTarget,
  retired,
  baseRetFundedPct,
  baseFundedPct,
  baseMcSuccess,
  scenarioMcSuccessAlt = null,
  baseMcSuccessAlt = null,
  mcLoading = false,
  historicalMc = false,
  traceInputs,
  traceNote,
  baseNW,
  p1RetireAge,
  retYear,
  p1RetireOnMedicare,
  p2RetireOnMedicare,
  retP1HC,
  retP2HC,
  p2on,
}: ScenarioPanelProps): React.JSX.Element {
  const isBull = theme === 'bull'

  const severe      = !isBull && scenarioRetFundedPct < 0.5
  const bgColor     = isBull ? 'var(--green-bg)' : severe ? 'var(--red-bg)' : 'var(--amber-bg)'
  const borderColor = isBull ? 'var(--green-border)' : severe ? 'var(--red-border)' : 'var(--amber-border)'
  const headerColor = isBull ? 'var(--green)' : severe ? 'var(--red)' : 'var(--amber)'

  const nwDelta        = scenarioNW - baseNW
  const fundedDelta    = wholeGap(scenarioFundedPct, baseFundedPct)
  const retFundedDelta = wholeGap(scenarioRetFundedPct, baseRetFundedPct)
  const mcDelta        = scenarioMcSuccess !== null && baseMcSuccess !== null ? successGap(scenarioMcSuccess, baseMcSuccess) : null
  const hasAlt         = mcDelta !== null && scenarioMcSuccessAlt !== null && baseMcSuccessAlt !== null
  const shownWorst     = scenarioMcSuccess === null ? null : hasAlt ? Math.min(scenarioMcSuccess, scenarioMcSuccessAlt!) : scenarioMcSuccess
  const mcText = (text: string): React.ReactNode => (traceInputs && scenarioMcSuccess !== null ? <TraceValue id="planSuccess" inputs={traceInputs} displayed={scenarioMcSuccess} extras={{ note: traceNote }}>{text}</TraceValue> : text)
  const mcDeltaAlt     = hasAlt ? successGap(scenarioMcSuccessAlt!, baseMcSuccessAlt!) : null

  let deltaLabel: string
  let deltaColor: string
  if (isBull) {
    deltaLabel = scenarioYearsDelta === null
      ? scenarioYearsToFIRE === null ? 'Not reached' : '—'
      : scenarioYearsDelta === 0 ? 'No change' : scenarioYearsDelta < 0 ? `${Math.abs(scenarioYearsDelta)} yr${Math.abs(scenarioYearsDelta) === 1 ? '' : 's'} earlier` : `+${scenarioYearsDelta} yr${scenarioYearsDelta === 1 ? '' : 's'}`
    deltaColor = (scenarioYearsDelta !== null && scenarioYearsDelta <= 0) ? 'var(--green)' : 'var(--red)'
  } else {
    deltaLabel = scenarioYearsDelta === null
      ? scenarioYearsToFIRE === null ? 'Not reached' : '—'
      : scenarioYearsDelta <= 0 ? 'No delay' : `+${scenarioYearsDelta} yr${scenarioYearsDelta === 1 ? '' : 's'}`
    deltaColor = (scenarioYearsDelta !== null && scenarioYearsDelta > 0) || scenarioYearsToFIRE === null
      ? 'var(--red)' : 'var(--green)'
  }

  const totalRetHC = retP1HC + retP2HC
  const hcNote = !p2on
    ? (p1RetireOnMedicare ? `On Medicare (${fmt$(totalRetHC)} in ${retYear})` : `ACA bridge healthcare (${fmt$(totalRetHC)} in ${retYear})`)
    : p1RetireOnMedicare && p2RetireOnMedicare
    ? `Both on Medicare (${fmt$(totalRetHC)} in ${retYear})`
    : p1RetireOnMedicare || p2RetireOnMedicare
      ? `One partner on Medicare (${fmt$(totalRetHC)} combined in ${retYear})`
      : `ACA bridge healthcare (${fmt$(totalRetHC)} in ${retYear})`

  const nwDeltaColor   = isBull ? 'var(--green)' : 'var(--red)'
  const portfolioColor = isBull ? 'var(--green)' : 'var(--red)'
  const scenarioAdjective = isBull ? 'bull' : 'bear'

  return (
    <div className="card" style={{ background: bgColor, borderColor, marginBottom: 4 }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'baseline', marginBottom: 14 }}>
        <h2 style={{ fontSize: 12, fontWeight: 700, textTransform: 'uppercase', letterSpacing: '.07em', color: headerColor }}>
          {scenarioLabel}
        </h2>
        <div style={{ fontSize: 11, color: 'var(--text3)', display: 'flex', alignItems: 'center', gap: 4 }}>
          {returnAssumptionsLabel} · {hcNote}
          <TipIcon text={`The healthcare the portfolio has to pay for in ${retYear}, ${p1RetireOnMedicare && p2RetireOnMedicare ? 'at the Medicare cost' : p1RetireOnMedicare || p2RetireOnMedicare ? 'at the Medicare cost for the partner over 65 and the marketplace cost for the other' : 'at the marketplace cost, since nobody is 65 yet'}. It is grown above inflation by the healthcare inflation excess.`} />
        </div>
      </div>

      <div style={{ display: 'grid', gridTemplateColumns: '1fr 1px 1fr', gap: 0 }}>

        {/* Left: scenario absolutes */}
        <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '12px 20px', paddingRight: 20 }}>
          <Metric
            label={isBull ? 'Portfolio after boost' : 'Portfolio after correction'}
            value={fmtK(scenarioNW)}
            color={portfolioColor}
            tip={isBull
              ? `Your pre-tax (401k + Traditional IRA), Roth, taxable, and HSA balances each increased by 10% to simulate a bull market run-up. Cash is excluded — it doesn't appreciate in a market rally. Forward returns are then assumed at 9% (accumulation) / 6% (retirement), higher than your own assumptions.`
              : `Your pre-tax (401k + Traditional IRA), Roth, taxable, and HSA balances each reduced by 20% to simulate a market correction. Cash is excluded — it doesn't drop in a market crash. Forward returns are then assumed at 5% (accumulation) / 4% (retirement), lower than your own assumptions.`}
          />
          {!retired && <Metric
            label={`Funded at ${p1RetireAge}, ${BEFORE_SS}`}
            value={fmtWholePct(scenarioRetFundedPct)}
            color={`var(--${fundedTone(scenarioRetFundedPct)})`}
            tip={`${isBull ? 'Bull' : 'Bear'}-case portfolio projected to retirement age ${p1RetireAge}, divided by the target at that age before Social Security (${fmtK(scenarioRetTarget)}), the same target the Dashboard uses.`}
          />}
          <Metric
            label={`Funded today (${scenarioAdjective}), ${BEFORE_SS}`}
            value={fmtWholePct(scenarioFundedPct)}
            color={`var(--${fundedTone(scenarioFundedPct)})`}
            tip={`${isBull ? 'Bull' : 'Bear'}-case portfolio today (after ${isBull ? '10% boost' : '20% haircut'}) ÷ today's target before Social Security (${fmtK(scenarioNowTarget)}).`}
          />
          <Metric
            label={`${PLAN_SUCCESS_RATE} (${scenarioAdjective})`}
            value={scenarioMcSuccess !== null ? mcText(hasAlt ? fmtSuccessRange(scenarioMcSuccess, scenarioMcSuccessAlt!) : fmtSuccess(scenarioMcSuccess)) : mcLoading ? 'Calculating' : '—'}
            color={scenarioMcSuccess !== null ? `var(--${successTone(shownWorst!)})` : 'var(--text3)'}
            tip={`${PLAN_SUCCESS_RATE} using the ${scenarioAdjective}-case starting portfolio and return assumptions (10,000 simulated retirement paths, ${isBull ? '12%' : '18%'} annual volatility, ${isBull ? '6%' : '4%'} expected retirement return). ${historicalMc ? 'Each trial resamples 5-year blocks of real S&P 500 history, so the volatility figure is not used and the return assumptions only drive growth until retirement.' : 'Each trial randomizes year-by-year returns around those assumptions.'}${hasAlt ? ' The range runs from this assumed run to the same case on resampled US stock history.' : ''} The % shown is how many trials end with money still remaining at life expectancy. The bar is 85%.`}
          />
        </div>

        {/* Divider */}
        <div style={{ background: 'var(--border)' }} />

        {/* Right: deltas vs base */}
        <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '12px 20px', paddingLeft: 20 }}>
          <Metric
            label="Change in portfolio"
            value={<span style={{ whiteSpace: 'nowrap' }}>{fmtK(nwDelta)}</span>}
            color={nwDeltaColor}
            tip={`Dollar difference between the ${scenarioAdjective}-case portfolio and your plan's portfolio today (${isBull ? '+10%' : '−20%'} applied to all invested accounts). ${isBull ? 'This is the estimated dollar gain if a bull run occurred at your current balances.' : 'This is the estimated dollar loss if a market correction occurred at your current balances.'} Cash is excluded from both.`}
          />
          {!retired && <Metric
            label={`When the target is reached, ${BEFORE_SS}`}
            value={deltaLabel}
            color={deltaColor}
            tip={isBull
              ? `How many years sooner the bull-case portfolio reaches its FIRE target before Social Security than in your plan. The bull case uses 9% returns before retirement and 6% after.`
              : `How many years later the bear-case portfolio reaches its FIRE target before Social Security than in your plan. "Not reached" means it never does within your life expectancy, at 5% returns before retirement and 4% after. The plan success rate is a separate test.`}
          />}
          <Metric
            label="Change in % funded today"
            value={fmtPts(fundedDelta)}
            color={gapColor(fundedDelta)}
            tip={`Difference in funded today between the ${scenarioAdjective} case and your plan, in percentage points. Both are measured against today's target before Social Security.`}
          />
          {!retired && <Metric
            label={`Change in % funded at ${p1RetireAge}`}
            value={fmtPts(retFundedDelta)}
            color={gapColor(retFundedDelta)}
            tip={`Difference in funded at retirement age ${p1RetireAge} between the ${scenarioAdjective} case and your plan, in percentage points. A negative number means the ${scenarioAdjective} case leaves you less funded than your plan.`}
          />}
        </div>

      </div>

      {mcLoading && <div style={{ marginTop: 14, paddingTop: 10, borderTop: '1px solid var(--border)', fontSize: 11, color: 'var(--text3)' }}>Change in {PLAN_SUCCESS_RATE.toLowerCase()}: Calculating</div>}
      {mcDelta !== null && (
        <div style={{ marginTop: 14, paddingTop: 10, borderTop: '1px solid var(--border)', fontSize: 11, color: 'var(--text3)' }}>
          Change in {PLAN_SUCCESS_RATE.toLowerCase()}: <TipIcon text={`The ${scenarioAdjective} case's ${PLAN_SUCCESS_RATE.toLowerCase()} less your plan's, in percentage points.`} /> <span style={{ color: mcDelta < 0 ? 'var(--red)' : 'var(--green)', fontWeight: 600 }}>{hasAlt && fmtPts(mcDelta) !== fmtPts(mcDeltaAlt!) ? `${fmtPts(mcDelta)} to ${fmtPts(mcDeltaAlt!)}` : fmtPts(mcDelta)}</span>
          <span style={{ marginLeft: 8 }}>({hasAlt ? fmtSuccessRange(baseMcSuccess!, baseMcSuccessAlt!) : fmtSuccess(baseMcSuccess!)} your plan → {hasAlt ? fmtSuccessRange(scenarioMcSuccess!, scenarioMcSuccessAlt!) : fmtSuccess(scenarioMcSuccess!)} {scenarioAdjective})</span>
        </div>
      )}
    </div>
  )
}

function Metric({ label, value, color = 'var(--text)', tip }: { label: string; value: React.ReactNode; color?: string; tip: string }): React.JSX.Element {
  return (
    <div>
      <div style={{ display: 'flex', alignItems: 'center', gap: 4 }}>
        <div style={{ fontSize: 18, fontWeight: 700, fontFamily: 'var(--mono)', color }}>{value}</div>
        <TipIcon text={tip} />
      </div>
      <div style={{ fontSize: 11, color: 'var(--text3)', marginTop: 2, lineHeight: 1.3 }}>{label}</div>
    </div>
  )
}

