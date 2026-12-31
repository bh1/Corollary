import { LastCheckInCard } from './checkins/LastCheckInCard'
import React, { useMemo } from 'react'
import { eventP1Age, ownerName } from '../utils/lifeEvents'
import { calcProjection, p1HasRetired, realRet, coastCrossing, getLifeExpenses, steadyStateNetDraw, calcCashFlow, calcNetWorth, retirementRow, annualNeedPreSS, retirementDrawPreSS, emergencyFund } from '../calc/engine'
import { useMonteCarloWorker } from '../hooks/useMonteCarloWorker'
import { useEarliestFireWorker } from '../hooks/useEarliestFireWorker'
import { useReturnModel } from '../state/returnModel'
import { fmtK, fmt$, fmtPct, fmtApprox, fmtWholePct } from '../format/index'
import { DEFAULT_STD_DEV, MC_DEFAULT_ITERATIONS } from '../constants/financial'
import { CardTitle } from '../components/CardTitle'
import { StatRow } from '../components/StatRow'
import { ChartCanvas, chartDefaults, makeGradient, getCC } from '../components/ChartCanvas'
import { TabDescription } from '../components/TabDescription'
import { getPlanAlerts, type AlertCommand } from '../utils/planWarnings'
import { CHECK_FOR_UPDATES } from '../utils/updateCheck'
import { calendarYear } from '../utils/calendar'
import { useCheckInHistory } from '../hooks/useCheckInHistory'
import { useInputsStore } from '../state/store'
import { FIREHero } from './dashboard/FIREHero'
import { PlanAlerts } from './dashboard/PlanAlerts'
import { FigureUpdateBanner } from './dashboard/FigureUpdateBanner'
import { SePlanNotice } from './dashboard/SePlanNotice'
import { SemiGauge } from './dashboard/SemiGauge'
import { withPersonNames } from './inputs/shared'
import { debtPaymentsNode, debtTotalNode } from '../calc/trace/dashboardParts'
import { BalancesCard } from './dashboard/BalancesCard'
import { FIRETimeline } from './dashboard/FIRETimeline'
import { buildEarliestFireTip } from '../utils/earliestFireTip'
import { atRate, buildTargetTip } from '../utils/targetText'
import { BEFORE_SS, FIRE_TARGET, YEARLY_DRAW, YEARLY_NEED } from '../utils/terms'
import { FUNDED_TONE_TIP } from '../utils/fundedTone'
import { netDrawTone, netDrawToneTip } from '../utils/netDrawTone'
import { TraceValue } from '../trace/TraceValue'
import type { TabProps, ProjectionRow, FireInputs, EarliestFireResult } from '../types/index'
import { FLAGS } from '../flags'
import { isTabEnabled } from '../tabsManifest'
import { dollarYear } from '../state/defaults'

// Hoisted to module scope (out of the Dashboard component) so the hero tooltip copy is
// unit-testable against a fixture without rendering the tree — the TipIcon tooltip itself
// only ever mounts into document.body via a portal on hover/focus, so its text never
// appears in a renderToString smoke test.
export function buildFireHeroTips(I: FireInputs, p2on: boolean, earliestFire?: EarliestFireResult | null): { tipYearsToFire: string; tipPlanSuccess: string } {
  const realRetire = realRet(I, 'retire')
  const tipPlanSuccess = `Monte Carlo: ${MC_DEFAULT_ITERATIONS.toLocaleString('en-US')} random return sequences (mean ${fmtPct(realRetire)} real, std ${fmtPct(I.returnStdDev ?? DEFAULT_STD_DEV)}), run from retirement to life expectancy — ${I.p1Name} to age ${I.p1LifeExp}${p2on ? `, ${I.p2Name || 'P2'} to age ${I.p2LifeExp}` : ''}. Success = covering every year's spending and finishing ${(I.bequestTarget || 0) > 0 ? `at or above ${fmt$(I.bequestTarget)} (your bequest target)` : 'with any money left'}.${earliestFire && earliestFire.age !== null ? ` The age you can retire at, on this card and FIRE Summary, is the earliest where this same simulation reaches ${Math.round(earliestFire.threshold * 100)}%: ${earliestFire.age}.` : ''}`
  const tipYearsToFire = `${buildEarliestFireTip(I, earliestFire)} This asks whether your plan survives, not when your portfolio reaches a FIRE target.`
  return { tipYearsToFire, tipPlanSuccess }
}

const gapColor = (gap: number): string => (gap >= 0 ? 'var(--green)' : 'var(--amber)')

const GAUGE_TIPS = {
  current: "Your portfolio today across all invested accounts, in today's dollars. Home equity is not included.",
  gap: 'How far your portfolio is from this target today. Amber is what you still need. Green is how far past the target you are.',
  atRetire: "Your projected portfolio the day Person 1 retires, before that year's withdrawals.",
  retGap: 'The difference between that projected portfolio and the target. Above the target is green, short of it is amber.',
} as const

export function buildAtRetirementTip(I: FireInputs, p2on: boolean, retRow: ProjectionRow): string {
  return `Portfolio projected for the day ${I.p1Name} retires at ${I.p1RetireAge}, before that year's withdrawals: ${I.p1Name} ${fmtK(retRow.p1Total)}${p2on ? ` + ${I.p2Name || 'P2'} ${fmtK(retRow.p2Total)}` : ''} = ${fmtK(retRow.combined)}.`
}

export function Dashboard({ inputs: I, onNav, earliestFire }: TabProps): React.JSX.Element {
  const proj          = useMemo(() => calcProjection(I), [I])
  const earliestFIRE  = earliestFire?.retired ? null : earliestFire?.age ?? null
  // Once P1 has retired there is nothing left to build toward: a gauge says only whether the portfolio meets its target.
  const retiredNow = p1HasRetired(I)
  const exps          = useMemo(() => getLifeExpenses(I),
    [I.lifeExpenses]) // eslint-disable-line react-hooks/exhaustive-deps
  const [returnModel] = useReturnModel()
  const wantsHist = returnModel !== 'assumed'
  // Assumed results always run: alerts and the traces read them. A repeated (inputs, mode) shares the cached run, so the historical calls cost nothing while the model is assumed.
  const { result: mc, loading: mcLoading } = useMonteCarloWorker(I, MC_DEFAULT_ITERATIONS)
  const { result: histMc, loading: histMcLoading } = useMonteCarloWorker(I, MC_DEFAULT_ITERATIONS, undefined, wantsHist ? 'historicalBlock' : 'normal')
  const { result: histEarliest, loading: histEarliestLoading } = useEarliestFireWorker(I, wantsHist, 'historicalBlock')

  const now     = proj[0]
  const retRow  = retirementRow(proj, I.p1RetireAge)
  const target    = now.fireTarget
  const retTarget = retRow.fireTarget
  const fundedNow = now.pctFunded
  const retFunded = retRow.pctFunded

  const ev       = useMemo(() => proj.filter((_, i) => i % 2 === 0), [proj])
  const p2on     = I.p2Enabled !== 0

  const { totalCash, annualSpend: annualHHSpend, months: emergencyMonths } = emergencyFund(I)
  const emergencyTarget = annualHHSpend / 2
  const emergencyTone = emergencyMonths !== null && emergencyMonths >= 6 ? 'green' : emergencyMonths !== null && emergencyMonths >= 3 ? 'amber' : 'red'

  const cf = useMemo(() => calcCashFlow(I), [I])
  const totalIncome = cf.householdGross
  const savingsRate = totalIncome > 0 ? cf.savingsRate : null

  const totalDebt = debtTotalNode(I).value
  const totalExp  = exps.reduce((s, e) => s + e.amount, 0)
  const nextExp   = exps.filter(e => eventP1Age(I, e) >= (I.p1Age || 0)).sort((a, b) => eventP1Age(I, a) - eventP1Age(I, b))[0]

  const { tipYearsToFire, tipPlanSuccess: tipMC } = buildFireHeroTips(I, p2on, earliestFire)
  const tipTarget               = buildTargetTip(I, now)
  const tipRetTarget            = buildTargetTip(I, retRow)
  const tipCombinedAtRetirement = buildAtRetirementTip(I, p2on, retRow)
  const tipFundedNow            = `Your portfolio today, ${fmtK(now.combined)}, as a share of the target. ${FUNDED_TONE_TIP} ${tipTarget}`
  const tipFundedAtRetirement   = `${tipCombinedAtRetirement} The gauge is that as a share of the target at that age. ${FUNDED_TONE_TIP} ${tipRetTarget}`
  const tipNetDrawPreSS         = `Annual spend + healthcare before Social Security begins: ${fmt$(I.annualSpend)} spend + ${fmt$(I.p1HCCost || 0)} ${I.p1Name} HC${p2on ? ` + ${fmt$(I.p2HCCost || 0)} ${I.p2Name || 'P2'} HC` : ''} = ${fmt$(I.annualSpend + (I.p1HCCost || 0) + (p2on ? (I.p2HCCost || 0) : 0))}. Healthcare is the pre-Medicare cost you entered${(I.benchmarkPremium || 0) > 0 ? '; the projection prices ACA years from each year\'s income instead' : ''}. A simplified figure — it excludes home carrying costs, debt payments, pensions, and bridge income, which the year-by-year Projection and Cash Flow tabs do account for.`
  const netDrawPostSS           = steadyStateNetDraw(proj, I)
  const tipNetDrawPostSS        = `Portfolio draw in the first projected year ${p2on ? `both partners have claimed SS (${I.p1Name} at ${I.p1SSAge}, ${I.p2Name} at ${I.p2SSAge})` : `${I.p1Name} has claimed SS (at ${I.p1SSAge})`} = ${fmt$(netDrawPostSS)}. Taken from the projection so it reflects your actual claiming ages, not an assumption that SS starts at retirement. ${netDrawToneTip(I)}`

  const mcIdx = ev.map(r => mc?.rows.findIndex(m => m.year === r.year) ?? -1)
  const mcBandP25 = mc && mcIdx.map(i => mc.bands.p25[i] ?? null)
  const mcBandP75 = mc && mcIdx.map(i => mc.bands.p75[i] ?? null)

  function growthConfig(canvas: HTMLCanvasElement) {
    const d  = chartDefaults()
    const cc = getCC()
    d.interaction = { mode: 'index', intersect: false }
    ;(d.plugins!.tooltip as Record<string, unknown>).callbacks = { label: (c: { raw: number; dataset: { label?: string } }) => ` ${c.dataset.label}: ${fmtK(c.raw)}` }
    const fill    = makeGradient(canvas, cc.accent2)
    const bandFill = cc.accent + '20'

    const datasets: object[] = [
      { label: 'Portfolio',    data: ev.map(r => r.combined),    borderColor: cc.accent2, backgroundColor: fill, fill: true, tension: 0.3, pointRadius: 0, borderWidth: 2.5 },
      { label: I.p1Name,       data: ev.map(r => r.p1Total),     borderColor: cc['person-1'],    fill: false, tension: 0.3, pointRadius: 0, borderWidth: 1.5, borderDash: [4, 3] },
      ...(p2on ? [{ label: I.p2Name || 'P2', data: ev.map(r => r.p2Total), borderColor: cc['person-2'], fill: false, tension: 0.3, pointRadius: 0, borderWidth: 1.5, borderDash: [2, 3] }] : []),
      { label: `FIRE target, ${BEFORE_SS}`, data: ev.map(r => r.fireTarget), borderColor: cc.amber, fill: false, pointRadius: 0, borderWidth: 1.5, borderDash: [6, 4] },
    ]

    if (mcBandP75) {
      datasets.push({ label: 'Simulated, 75th percentile', data: mcBandP75, borderColor: 'transparent', backgroundColor: bandFill, fill: '+1', tension: 0.3, pointRadius: 0, borderWidth: 0 })
    }
    if (mcBandP25) {
      datasets.push({ label: 'Simulated, 25th percentile', data: mcBandP25, borderColor: cc.accent + '60', backgroundColor: 'transparent', fill: false, tension: 0.3, pointRadius: 0, borderWidth: 1, borderDash: [3, 3] })
    }

    return { type: 'line', data: { labels: ev.map(r => r.p1age), datasets }, options: d }
  }

  const ssDismissed = useInputsStore(s => s.ssDismissed)
  const applyMany = useInputsStore(s => s.applyMany)
  const { history } = useCheckInHistory()
  const hasCheckIns = (history?.checkIns.length ?? 0) > 0
  const alerts = useMemo(
    () => getPlanAlerts(I, { mc, mcPending: mcLoading, ssDismissed, earliestFire, hasCheckIns }),
    [I, mc, mcLoading, ssDismissed, earliestFire, hasCheckIns],
  )
  const runAlertCommand = (command: AlertCommand) => {
    if (command === 'checkForUpdates') window.dispatchEvent(new Event(CHECK_FOR_UPDATES))
    else {
      applyMany({ balancesYear: calendarYear() }, `Balances confirmed as still correct in ${calendarYear()}`)
      // The button goes with its warning, so focus would fall back to the top of the page.
      document.getElementById('main-content')?.focus({ preventScroll: true })
    }
  }

  return (
    <div>
      <TabDescription tab="dashboard" />

      <FigureUpdateBanner />
      <SePlanNotice />

      <PlanAlerts alerts={alerts} onNav={onNav} onCommand={runAlertCommand} />

      <div className="sec" style={{ marginBottom: 0 }}>
        <FIREHero inputs={I} mc={mc} earliestFire={earliestFire ?? null} currentAge={I.p1Age || 0} p1RetireAge={I.p1RetireAge} savingsRate={savingsRate} netWorth={calcNetWorth(now)} tipYearsToFire={tipYearsToFire} tipPlanSuccess={tipMC} model={returnModel} histMc={wantsHist ? histMc : null} mcLoading={(returnModel !== 'historical' && mcLoading) || (wantsHist && histMcLoading)} histEarliestFire={wantsHist && !histEarliestLoading ? histEarliest : null} />
      </div>

      <LastCheckInCard onNav={onNav} />

      <div className={retiredNow ? 'sec g2' : 'sec g3 gauges'}>

        <div className="card">
          <CardTitle tip={tipFundedNow}>Funded today</CardTitle>
          <SemiGauge
            pct={fundedNow}
            label={`Funded today: ${fmtWholePct(fundedNow)} of the target, ${BEFORE_SS}`}
            mainVal={<TraceValue id="fundedNow" inputs={I} displayed={fundedNow}>{fmtWholePct(fundedNow)}</TraceValue>}
            sub={atRate(I)}
            basis={BEFORE_SS}
            metrics={[
              { value: <TraceValue id="portfolioNow" inputs={I} displayed={now.combined}>{fmtK(now.combined)}</TraceValue>, label: 'Today', tip: GAUGE_TIPS.current },
              { value: <TraceValue id="surplusNow" inputs={I} displayed={now.combined - target}>{fmtApprox(Math.abs(now.combined - target))}</TraceValue>, label: now.combined >= target ? 'Above target' : 'Still needed', tip: GAUGE_TIPS.gap, color: gapColor(now.combined - target) },
              { value: <TraceValue id="fireTarget" inputs={I} displayed={target}>{fmtApprox(target)}</TraceValue>, label: `${FIRE_TARGET} today`, tip: tipTarget },
            ]}
          />
        </div>

        {!retiredNow && (
        <div className="card">
          <CardTitle tip={tipFundedAtRetirement}>Funded at retirement</CardTitle>
          <SemiGauge
            pct={retFunded}
            label={`Funded at retirement: ${fmtWholePct(retFunded)} of the target, ${BEFORE_SS}`}
            mainVal={<TraceValue id="retFunded" inputs={I} displayed={retFunded}>{fmtWholePct(retFunded)}</TraceValue>}
            sub={atRate(I)}
            basis={BEFORE_SS}
            metrics={[
              { value: <TraceValue id="portfolioAtRetirement" inputs={I} displayed={retRow.combined}>{fmtApprox(retRow.combined)}</TraceValue>, label: `At ${I.p1RetireAge}`, tip: withPersonNames(GAUGE_TIPS.atRetire, I) },
              { value: <TraceValue id="retSurplus" inputs={I} displayed={retRow.combined - retTarget}>{fmtApprox(Math.abs(retRow.combined - retTarget))}</TraceValue>, label: retRow.combined >= retTarget ? 'Above target' : 'Still needed', tip: GAUGE_TIPS.retGap, color: gapColor(retRow.combined - retTarget) },
              { value: <TraceValue id="retTargetGross" inputs={I} displayed={retTarget}>{fmtApprox(retTarget)}</TraceValue>, label: `${FIRE_TARGET} at ${retRow.p1age}`, tip: tipRetTarget },
            ]}
          />
        </div>
        )}

        <div className="card">
          <CardTitle tip="Cash on hand divided by your monthly spending, as months of cover. The goal is six months. Green at 6 or more, amber from 3 to 6, red under 3. Enter cash balances and annual spend to see it.">Emergency Fund</CardTitle>
          <SemiGauge
            pct={emergencyMonths !== null ? Math.min(emergencyMonths / 6, 1) : 0}
            tone={emergencyTone}
            label={emergencyMonths !== null ? `Emergency fund: ${emergencyMonths.toFixed(1)} months of a 6-month goal` : 'Emergency fund: no data'}
            mainVal={emergencyMonths !== null ? <TraceValue id="emergencyMonths" inputs={I} displayed={emergencyMonths}>{`${emergencyMonths.toFixed(1)} mo`}</TraceValue> : '—'}
            sub={emergencyMonths === null ? 'No data' : 'of a 6-month goal'}
            metrics={[
              { value: <TraceValue id="emergencyCash" inputs={I} displayed={totalCash}>{fmt$(totalCash)}</TraceValue>, label: 'Cash', tip: 'Cash balances across both partners, held flat in real terms.' },
              { value: '6 mo', label: 'Goal', tip: 'Six months of expenses is the usual cushion.' },
              { value: emergencyTarget > 0 ? <TraceValue id="emergencyTarget" inputs={I} displayed={emergencyTarget}>{fmt$(emergencyTarget)}</TraceValue> : '6 mo', label: 'Target', tip: 'Six months of your annual spend, which is half a year of spending in cash.' },
            ]}
          />
        </div>
      </div>

      {FLAGS.dashboardPortfolioChart && (
        <div className="card sec">
          <CardTitle tip="Your portfolio over time in today's dollars (filled line), with each partner dashed and the amber dashed line each year's FIRE target before Social Security (spend plus healthcare, divided by your withdrawal rate). Once the simulation finishes, the shaded band after retirement holds the middle half of simulated markets, from the 25th to the 75th percentile, with a dotted line at the 25th. Hover to read year-by-year values." extra={mcBandP25 && <span style={{ fontSize: 12, color: 'var(--text3)', marginLeft: 10 }}>· Shaded: middle half of markets</span>}>Portfolio growth ({dollarYear(I)} $)</CardTitle>
          <ChartCanvas buildConfig={canvas => growthConfig(canvas)} deps={[proj, mc]} height={210} ariaLabel="Portfolio growth over time, with each year's FIRE target before Social Security" />
          <div className="chart-hint">Hover to explore year-by-year values</div>
        </div>
      )}

      {FLAGS.dashboardTimeline && (
      <div className="sec">
        <FIRETimeline
          p1Age={I.p1Age || 0}
          p1RetireAge={I.p1RetireAge}
          p2RetireAge={p2on ? I.p2RetireAge : undefined}
          p2Age={p2on ? (I.p2Age || 0) : undefined}
          p1Name={I.p1Name}
          p2Name={I.p2Name}
          earliestFIRE={earliestFIRE}
          coastAge={coastCrossing(I, proj, true)?.p1age ?? null}
          onViewFullTimeline={isTabEnabled('timeline') ? () => onNav('timeline') : undefined}
        />
      </div>
      )}

      <div className="sec g2 dash-details">
        <BalancesCard inputs={I} now={now} atRetirement={retRow} />
        <div className="card">
          <CardTitle tip="What the plan spends each year in retirement, then what you owe and the one-time costs still ahead.">Spending, debts and events</CardTitle>
          <StatRow label={`Annual spend (${dollarYear(I)} $)`} value={fmt$(I.annualSpend)} />
          <StatRow label={YEARLY_NEED} value={<TraceValue id="annualNeed" inputs={I} displayed={annualNeedPreSS(I).total}>{fmt$(annualNeedPreSS(I).total)}</TraceValue>} color="amber" tip={tipNetDrawPreSS} sub={retirementDrawPreSS(I).total !== annualNeedPreSS(I).total ? 'With health insurance before Medicare' : undefined} />
          <StatRow label={YEARLY_DRAW} value={<TraceValue id="netDrawPostSS" inputs={I} displayed={netDrawPostSS}>{fmtApprox(netDrawPostSS)}</TraceValue>} color={netDrawTone(proj, I)} tip={tipNetDrawPostSS} />
          {totalDebt > 0 && <StatRow label="Total debt" value={<TraceValue id="debtTotal" inputs={I} displayed={totalDebt}>{fmtK(totalDebt)}</TraceValue>} color="amber" sub={`${fmtK(debtPaymentsNode(I).value)} a year in payments`} />}
          {totalExp > 0 && <StatRow label={`Life expenses (${exps.length})`} value={<TraceValue id="lifeExpTotal" inputs={I} displayed={totalExp}>{fmtK(totalExp)}</TraceValue>} color="amber" />}
          {nextExp && <StatRow label={`Next: ${nextExp.label}`} value={fmtK(nextExp.amount)} sub={`${ownerName(I, nextExp.person)} age ${nextExp.age}`} />}
        </div>
      </div>

    </div>
  )
}
