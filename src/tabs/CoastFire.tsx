import React, { useMemo, useState } from 'react'
import type { TabProps } from '../types/index'
import { calcProjection, realRet, p1HasRetired, nominalReturn, inflationRate, planCoastFIRE, coastCrossing, coastTargetAt } from '../calc/engine'
import { fmtApprox, fmtK, fmt$, fmtPct, fmtWholePct, r2 } from '../format/index'
import { KPI } from '../components/KPI'
import { CardTitle } from '../components/CardTitle'
import { StatRow } from '../components/StatRow'
import { ChartCanvas, chartDefaults, getCC } from '../components/ChartCanvas'
import type { ChartType, TooltipItem } from 'chart.js'
import { TabDescription } from '../components/TabDescription'
import { buildCoastTip, yearsToRetire } from '../utils/coastTip'
import { ageReachingBeforeSS, atRate } from '../utils/targetText'
import { BEFORE_SS, COAST_NUMBER, FIRE_TARGET, PORTFOLIO_TODAY, reachedAt } from '../utils/terms'
import { MEDICARE_ELIGIBLE_AGE } from '../constants/financial'
import { FUNDED_TONE_TIP } from '../utils/fundedTone'
import { TraceValue } from '../trace/TraceValue'
import { SemiGauge } from './dashboard/SemiGauge'

export function CoastFire({ inputs: I }: TabProps): React.JSX.Element {
  const p2on = I.p2Enabled !== 0
  const [hoverIdx, setHoverIdx] = useState<number | null>(null)
  const proj   = useMemo(() => calcProjection(I), [I])
  const coast  = useMemo(() => planCoastFIRE(I, proj), [I, proj])
  const coastTarget = useMemo(() => coastTargetAt(I, proj), [I, proj])
  const now    = proj[0]
  const fn     = now.fireTarget
  const hhAch  = now.combined >= coast
  const coastPct = coast > 0 ? now.combined / coast : 0
  const coastRow = useMemo(() => coastCrossing(I, proj), [I, proj])
  const yrsToCoast = coastRow ? coastRow.p1age - (I.p1Age || 0) : null
  const timing = !(coast > 0) ? 'No CoastFIRE number yet'
    : hhAch ? 'CoastFIRE reached'
      : yrsToCoast === null ? 'Not reached before retirement'
        : `About ${yrsToCoast} year${yrsToCoast === 1 ? '' : 's'} to CoastFIRE`

  const ev = useMemo(() => proj.filter((_, i) => i % 2 === 0), [proj])
  const hoverRow = hoverIdx !== null && hoverIdx < ev.length ? ev[hoverIdx] : null
  const display = hoverRow || now

  const realAccum  = realRet(I, 'accum')
  const yrsToRetire = yearsToRetire(I)

  const tipCoastNum    = buildCoastTip(I, coastTarget, coast)
  const tipProgress    = `Your portfolio today as a share of the CoastFIRE number. The years run to the first age before retirement at which your projected portfolio meets that age's own CoastFIRE number, with contributions carrying on until then. The number rises each year, so it is a moving mark. ${FUNDED_TONE_TIP}`
  const p1Medicare = now.p1age >= MEDICARE_ELIGIBLE_AGE
  const p2Medicare = now.p2age >= MEDICARE_ELIGIBLE_AGE
  const p1Hc = `${fmt$((p1Medicare ? I.p1MedicareCost : I.p1HCCost) || 0)} ${I.p1Name} ${p1Medicare ? 'Medicare' : 'HC'}`
  const p2Hc = `${fmt$((p2Medicare ? I.p2MedicareCost : I.p2HCCost) || 0)} ${I.p2Name} ${p2Medicare ? 'Medicare' : 'HC'}`
  const tipFireNum     = `(${fmt$(I.annualSpend)} spend + ${p1Hc}${p2on ? ` + ${p2Hc}` : ''}) ÷ your ${fmtPct(I.swr)} withdrawal rate = ${fmtK(fn)}. Healthcare switches to the Medicare cost at ${MEDICARE_ELIGIBLE_AGE}.`
  const tipToday       = p2on ? `${I.p1Name} ${fmtK(now.p1Total)} + ${I.p2Name} ${fmtK(now.p2Total)} = ${fmtK(now.combined)}` : `${I.p1Name} ${fmtK(now.p1Total)} = ${fmtK(now.combined)}`
  const tipPortfolio   = hoverRow
    ? (p2on ? `${I.p1Name} ${fmtK(hoverRow.p1Total)} + ${I.p2Name} ${fmtK(hoverRow.p2Total)} at age ${hoverRow.p1age}` : `${I.p1Name} ${fmtK(hoverRow.p1Total)} at age ${hoverRow.p1age}`)
    : tipToday

  function coastChartConfig() {
    const coastLine = ev.map(r => r2(planCoastFIRE(I, proj, r.p1age)))
    const d = chartDefaults()
    const cc = getCC()
    d.plugins!.tooltip!.callbacks = { label: (c: TooltipItem<ChartType>) => ' ' + fmtK(c.raw as number) }
    return {
      type: 'line',
      data: {
        labels: ev.map(r => r.p1age),
        datasets: [
          { label: 'Portfolio', data: ev.map(r => r.combined), borderColor: cc.accent2, fill: false, pointRadius: 0, borderWidth: 2, tension: 0.3 },
          { label: COAST_NUMBER, data: coastLine, borderColor: cc.amber, fill: false, pointRadius: 0, borderWidth: 1.5, borderDash: [4, 3], tension: 0.3 },
        ],
      },
      options: d,
    }
  }

  if (p1HasRetired(I)) return (
    <div>
      <TabDescription tab="coast" />
      <div className="note sec">{I.p1Name || 'Person 1'} has already retired, so there is no saving left to stop and no CoastFIRE number. FIRE Summary compares today's portfolio with your target.</div>
    </div>
  )

  return (
    <div>
      <TabDescription tab="coast" />
      <div className="sec g3">
        <KPI label={COAST_NUMBER} value={<TraceValue id="coastFire" inputs={I} displayed={coast}>{fmtApprox(coast)}</TraceValue>} color={hhAch ? 'green' : 'amber'} sub={`${hhAch ? 'reached' : 'needed to coast'}, ${BEFORE_SS}`} tip={tipCoastNum} />
        <KPI label={hoverRow ? `Portfolio at age ${hoverRow.p1age}` : PORTFOLIO_TODAY}
          value={hoverRow ? fmtApprox(display.combined) : <TraceValue id="portfolioNow" inputs={I} displayed={now.combined}>{fmtK(display.combined)}</TraceValue>}
          sub={hoverRow ? `${fmtWholePct(coast > 0 ? display.combined / coast : 0)} of the CoastFIRE number` : (hhAch ? `${fmtApprox(now.combined - coast)} above the CoastFIRE number` : `Still needed: ${fmtApprox(coast - now.combined)}`)}
          tip={tipPortfolio} />
        <KPI label={`${FIRE_TARGET} today`} value={<TraceValue id="fireTarget" inputs={I} displayed={fn}>{fmtApprox(fn)}</TraceValue>} color="accent" sub={`${BEFORE_SS}, ${atRate(I)} · ${reachedAt(ageReachingBeforeSS(proj), I.p1Age || 0)}`} tip={tipFireNum} />
      </div>
      <div className="g2 sec">
        <div className="card">
          <CardTitle tip={tipProgress}>Progress to CoastFIRE</CardTitle>
          <SemiGauge
            pct={coastPct}
            label={`${fmtWholePct(coastPct)} of the ${COAST_NUMBER}. ${timing}`}
            mainVal={coast > 0 ? <TraceValue id="coastProgress" inputs={I} displayed={coastPct}>{fmtWholePct(coastPct)}</TraceValue> : '—'}
            sub={timing}
            basis={!hhAch && coastRow ? `at age ${coastRow.p1age}, if you keep saving as planned` : undefined}
            metrics={[
              { value: <TraceValue id="portfolioNow" inputs={I} displayed={now.combined}>{fmtK(now.combined)}</TraceValue>, label: 'Today', tip: tipToday },
              { value: <TraceValue id="coastSurplus" inputs={I} displayed={now.combined - coast}>{fmtApprox(Math.abs(now.combined - coast))}</TraceValue>, label: hhAch ? 'Above it' : 'Still needed', tip: 'Your portfolio today less the CoastFIRE number.', color: hhAch ? 'var(--green)' : 'var(--amber)' },
              { value: <TraceValue id="coastFire" inputs={I} displayed={coast}>{fmtApprox(coast)}</TraceValue>, label: COAST_NUMBER, tip: tipCoastNum },
            ]}
          />
        </div>
        <div className="card">
          <CardTitle>How the number is worked out</CardTitle>
          <StatRow label={`${FIRE_TARGET} at ${I.p1RetireAge}`} sub={BEFORE_SS} value={<TraceValue id="retTargetGross" inputs={I} displayed={coastTarget}>{fmtApprox(coastTarget)}</TraceValue>} tip={`The FIRE target for your retirement year: spend plus that year's healthcare ÷ your ${fmtPct(I.swr)} withdrawal rate, with healthcare grown above inflation. Today's is ${fmtK(fn)}.`} />
          <StatRow label="Growth after inflation, while working"  value={<TraceValue id="realReturn" inputs={I} displayed={realAccum}>{fmtPct(realAccum)}</TraceValue>} tip={`(1 + ${fmtPct(nominalReturn(I, 'accum'))}) ÷ (1 + ${fmtPct(inflationRate(I))} inflation) − 1 = ${fmtPct(realAccum)}`} />
          <StatRow label={`Years until ${I.p1Name || 'Person 1'} retires`} value={yrsToRetire} />
          <StatRow label={COAST_NUMBER}  value={<TraceValue id="coastFire" inputs={I} displayed={coast}>{fmtApprox(coast)}</TraceValue>} color="accent" tip={tipCoastNum} />
          <StatRow label={PORTFOLIO_TODAY}  value={<TraceValue id="portfolioNow" inputs={I} displayed={now.combined}>{fmtK(now.combined)}</TraceValue>} tip={tipPortfolio} />
          <StatRow label="Status"                   value={hhAch ? 'Coasting' : 'Still accumulating'} color={hhAch ? 'green' : 'amber'} />
        </div>
      </div>
      <div className="card sec">
        <CardTitle tip="Your portfolio (solid) against the CoastFIRE number at each age (dashed). The CoastFIRE number is what you would need invested at that age for growth alone to reach your FIRE target, before Social Security, at your planned retirement age. Where the solid line rises above the dashed one, growth alone would reach it. Hover to see an age's values in the cards above." extra={hoverRow && <span className="hover-chip">Age {hoverRow.p1age}</span>}>CoastFIRE over time</CardTitle>
        <ChartCanvas buildConfig={coastChartConfig} deps={[proj, I.p1RetireAge]} height={200} onHoverIndex={setHoverIdx} ariaLabel="CoastFIRE — portfolio vs coast target over time" />
      </div>
    </div>
  )
}
