import React, { useMemo } from 'react'
import type { TabProps, CalcInputs, FireInputs, ProjectionRow } from '../types/index'
import { calcProjection, p1HasRetired, healthcareGrowthAt, retirementIndex, retirementRow, withSpendRule, SPEND_RULE_NAMES } from '../calc/engine'
import { useMonteCarloWorker } from '../hooks/useMonteCarloWorker'
import { useReturnModel, modesFor } from '../state/returnModel'
import { assumedSwings, fmtSuccessRange, historicalSwings } from './returnModelFacts'
import { atRate } from '../utils/targetText'
import { BEFORE_SS, PLAN_SUCCESS_RATE, PORTFOLIO_TODAY } from '../utils/terms'
import { ALL_ACCOUNT_KINDS, balanceFieldKey } from '../calc/accounts'
import { MC_DEFAULT_ITERATIONS, MEDICARE_ELIGIBLE_AGE } from '../constants/financial'
import { fmtK, fmtSuccess, fmtWholePct } from '../format/index'
import { fundedTone } from '../utils/fundedTone'
import { successTone } from '../utils/successTone'
import { TraceValue } from '../trace/TraceValue'
import { KPI } from '../components/KPI'
import { TabDescription } from '../components/TabDescription'
import { ScenarioPanel } from './dashboard/ScenarioPanel'

import {
  BEAR_HAIRCUT, BEAR_RETURN_ACCUM, BEAR_RETURN_RETIRE, BEAR_STD_DEV,
  BULL_BOOST, BULL_RETURN_ACCUM, BULL_RETURN_RETIRE, BULL_STD_DEV,
} from './bullBearAssumptions'

// Every investable balance kind, shocked by the same multiplier — derived from the
// registry rather than hand-listed, so a new account kind is shocked automatically.
// Cash is deliberately excluded (real value doesn't move with the market).
function shockedBalances(I: FireInputs, multiplier: number): Partial<FireInputs> {
  const out: Record<string, number> = {}
  for (const kind of ALL_ACCOUNT_KINDS) {
    if (kind === 'cash') continue
    for (const person of ['p1', 'p2'] as const) {
      const key = balanceFieldKey(kind, person)
      if (!key) continue
      out[key] = (Number(I[key]) || 0) * multiplier
    }
  }
  return out
}

export interface FundedMetrics {
  nowPct: number
  retPct: number
  /** Today's target and the one at retirement, before Social Security. */
  nowTarget: number
  retTarget: number
  yearsToFIRE: number | null
  retP1HC: number
  retP2HC: number
  p1OnMedicare: boolean
  p2OnMedicare: boolean
}

// Funded figures for one projection, against the projection's own target for each year, the one the Dashboard uses.
// `yearsToFIRE` is when the projection first covers that year's target.
// The healthcare split is that retirement year's cost, grown above inflation.
export function fundedMetrics(proj: readonly ProjectionRow[], I: CalcInputs): FundedMetrics {
  const retRow = retirementRow(proj, I.p1RetireAge)
  const retIdx = retirementIndex(proj, I.p1RetireAge)
  const growth = healthcareGrowthAt(I, Math.max(0, retIdx < 0 ? proj.length - 1 : retIdx))
  const p2on = I.p2Enabled !== 0
  const p1OnMedicare = retRow.p1age >= MEDICARE_ELIGIBLE_AGE
  const p2OnMedicare = p2on ? retRow.p2age >= MEDICARE_ELIGIBLE_AGE : p1OnMedicare
  const reached = proj.find(r => r.pctFunded >= 1)
  return {
    nowPct: proj[0].pctFunded,
    retPct: retRow.pctFunded,
    nowTarget: proj[0].fireTarget,
    retTarget: retRow.fireTarget,
    yearsToFIRE: reached ? reached.p1age - (I.p1Age || 0) : null,
    retP1HC: (p1OnMedicare ? (I.p1MedicareCost || 0) : (I.p1HCCost || 0)) * growth,
    retP2HC: p2on ? (p2OnMedicare ? (I.p2MedicareCost || 0) : (I.p2HCCost || 0)) * growth : 0,
    p1OnMedicare,
    p2OnMedicare,
  }
}

export function BullBear({ inputs: I }: TabProps): React.JSX.Element {
  const proj = useMemo(() => calcProjection(I), [I])
  const [returnModel] = useReturnModel()
  const [modeA, modeB] = modesFor(returnModel)
  const both = returnModel === 'both'
  const baseRun = useMonteCarloWorker(I, MC_DEFAULT_ITERATIONS, undefined, modeA)
  const baseAltRun = useMonteCarloWorker(I, MC_DEFAULT_ITERATIONS, undefined, modeB ?? modeA)

  const bearI = useMemo<CalcInputs>(() => ({
    ...I,
    ...shockedBalances(I, BEAR_HAIRCUT),
    returnAccum:  BEAR_RETURN_ACCUM,
    returnRetire: BEAR_RETURN_RETIRE,
    returnStdDev: BEAR_STD_DEV,
  }), [I])

  const bullI = useMemo<CalcInputs>(() => ({
    ...I,
    ...shockedBalances(I, BULL_BOOST),
    returnAccum:  BULL_RETURN_ACCUM,
    returnRetire: BULL_RETURN_RETIRE,
    returnStdDev: BULL_STD_DEV,
  }), [I])

  const bearProj = useMemo(() => calcProjection(bearI), [bearI])
  const bullProj = useMemo(() => calcProjection(bullI), [bullI])
  const bearRun = useMonteCarloWorker(bearI, MC_DEFAULT_ITERATIONS, undefined, modeA)
  const bearAltRun = useMonteCarloWorker(bearI, MC_DEFAULT_ITERATIONS, undefined, modeB ?? modeA)
  const bullRun = useMonteCarloWorker(bullI, MC_DEFAULT_ITERATIONS, undefined, modeA)
  const bullAltRun = useMonteCarloWorker(bullI, MC_DEFAULT_ITERATIONS, undefined, modeB ?? modeA)

  // The three plans finish at different moments. Every rate here is read against another, so they appear together.
  const mcLoading = [baseRun, baseAltRun, bearRun, bearAltRun, bullRun, bullAltRun].some(r => r.loading)
  const settled = (run: typeof baseRun) => (mcLoading ? null : run.result)
  const mc = settled(baseRun), mcAlt = settled(baseAltRun)
  const bearMc = settled(bearRun), bearMcAlt = settled(bearAltRun)
  const bullMc = settled(bullRun), bullMcAlt = settled(bullAltRun)

  const now    = proj[0]
  const base   = useMemo(() => fundedMetrics(proj, I), [proj, I])
  const bear   = useMemo(() => fundedMetrics(bearProj, bearI), [bearProj, bearI])
  const bull   = useMemo(() => fundedMetrics(bullProj, bullI), [bullProj, bullI])
  const p2on   = I.p2Enabled !== 0
  const retired = p1HasRetired(I)
  const swings = returnModel === 'assumed' ? `assumes ${assumedSwings(I)}` : returnModel === 'historical' ? `US stock history, ${historicalSwings}` : `assumed ${assumedSwings(I)}; history ${historicalSwings}`
  const retYear = retirementRow(proj, I.p1RetireAge).year

  const bearNow         = bearProj[0]
  const bearYearsDelta  = base.yearsToFIRE !== null && bear.yearsToFIRE !== null ? bear.yearsToFIRE - base.yearsToFIRE : null

  const bullNow         = bullProj[0]
  const bullYearsDelta  = base.yearsToFIRE !== null && bull.yearsToFIRE !== null ? bull.yearsToFIRE - base.yearsToFIRE : null

  return (
    <div>
      <TabDescription tab="bullbear" />

      {/* Base reference strip */}
      <div className="sec g3">
        <KPI
          label={PORTFOLIO_TODAY}
          value={<TraceValue id="portfolioNow" inputs={I} displayed={now.combined}>{fmtK(now.combined)}</TraceValue>}
          sub="your plan, before either case"
          tip="Your invested accounts today: pre-tax (401k + Traditional IRA), Roth, taxable, and HSA balances at current market values. Both cases start from this number."
        />
        <KPI
          label={PLAN_SUCCESS_RATE}
          color={mc ? successTone(both && mcAlt ? Math.min(mc.successRate, mcAlt.successRate) : mc.successRate) : ''}
          value={mc ? <TraceValue id="planSuccess" inputs={I} displayed={mc.successRate}>{both && mcAlt ? fmtSuccessRange(mc.successRate, mcAlt.successRate) : fmtSuccess(mc.successRate)}</TraceValue> : mcLoading ? '…' : '—'}
          sub={mc ? `${swings} · ${both && mcAlt ? fmtSuccessRange(mc.flexSuccessRate, mcAlt.flexSuccessRate) : fmtSuccess(mc.flexSuccessRate)} ${withSpendRule(mc.spendRule)}` : mcLoading ? 'Calculating' : undefined}
          tip={`The share of 10,000 simulated markets, from retirement to life expectancy, that fund your plan as it stands, spending exactly what the plan says every year. The ${mc && mc.spendRule !== 'guytonKlinger' ? SPEND_RULE_NAMES[mc.spendRule].name : 'guardrails'} figure runs the same paths with ${!mc || mc.spendRule === 'guytonKlinger' ? 'Guyton-Klinger spending adjustments' : 'that spending rule'} — see the Variable Spending tab.`}
        />
        <KPI
          label="Funded today"
          color={fundedTone(base.nowPct)}
          value={<TraceValue id="fundedNow" inputs={I} displayed={base.nowPct}>{fmtWholePct(base.nowPct)}</TraceValue>}
          sub={`${BEFORE_SS}, ${atRate(I)}`}
          tip={`${PORTFOLIO_TODAY} ÷ today's FIRE target before Social Security (${fmtK(base.nowTarget)}). Same figure as Funded today on the Dashboard.`}
        />
      </div>

      {returnModel !== 'assumed' && (
        <div className="rm-note" style={{ marginTop: 0, marginBottom: 14 }}>
          Your return and volatility inputs only drive growth until you retire in this model. After that, history is resampled, so each case differs mainly by its starting balance shock.
        </div>
      )}

      <div className="sec g2 market-cases">
        <ScenarioPanel
          theme="bull"
          scenarioLabel="Bull Case — 10% Portfolio Boost"
          returnAssumptionsLabel="9% / 6% forward returns · 12% volatility"
          scenarioNW={bullNow.combined}
          scenarioYearsToFIRE={bull.yearsToFIRE}
          scenarioYearsDelta={bullYearsDelta}
          scenarioFundedPct={bull.nowPct}
          scenarioRetFundedPct={bull.retPct}
          scenarioNowTarget={bull.nowTarget}
          scenarioRetTarget={bull.retTarget}
          retired={retired}
          scenarioMcSuccess={bullMc?.successRate ?? null}
          traceInputs={bullI}
          traceNote={`Bull case: invested balances +${Math.round((BULL_BOOST - 1) * 100)}%, with the bull return assumptions`}
          scenarioMcSuccessAlt={both ? bullMcAlt?.successRate ?? null : null}
          baseMcSuccessAlt={both ? mcAlt?.successRate ?? null : null}
          historicalMc={returnModel === 'historical'}
          mcLoading={mcLoading}
          baseRetFundedPct={base.retPct}
          baseFundedPct={base.nowPct}
          baseMcSuccess={mc?.successRate ?? null}
          baseNW={now.combined}
          p1RetireAge={I.p1RetireAge}
          retYear={retYear}
          p1RetireOnMedicare={base.p1OnMedicare}
          p2RetireOnMedicare={base.p2OnMedicare}
          retP1HC={base.retP1HC}
          retP2HC={base.retP2HC}
          p2on={p2on}
        />
        <ScenarioPanel
          theme="bear"
          scenarioLabel="Bear Case — 20% Correction"
          returnAssumptionsLabel="5% / 4% forward returns · 18% volatility"
          scenarioNW={bearNow.combined}
          scenarioYearsToFIRE={bear.yearsToFIRE}
          scenarioYearsDelta={bearYearsDelta}
          scenarioFundedPct={bear.nowPct}
          scenarioRetFundedPct={bear.retPct}
          scenarioNowTarget={bear.nowTarget}
          scenarioRetTarget={bear.retTarget}
          retired={retired}
          scenarioMcSuccess={bearMc?.successRate ?? null}
          traceInputs={bearI}
          traceNote={`Bear case: invested balances −${Math.round((1 - BEAR_HAIRCUT) * 100)}%, with the bear return assumptions`}
          scenarioMcSuccessAlt={both ? bearMcAlt?.successRate ?? null : null}
          baseMcSuccessAlt={both ? mcAlt?.successRate ?? null : null}
          historicalMc={returnModel === 'historical'}
          mcLoading={mcLoading}
          baseRetFundedPct={base.retPct}
          baseFundedPct={base.nowPct}
          baseMcSuccess={mc?.successRate ?? null}
          baseNW={now.combined}
          p1RetireAge={I.p1RetireAge}
          retYear={retYear}
          p1RetireOnMedicare={base.p1OnMedicare}
          p2RetireOnMedicare={base.p2OnMedicare}
          retP1HC={base.retP1HC}
          retP2HC={base.retP2HC}
          p2on={p2on}
        />
      </div>

    </div>
  )
}
