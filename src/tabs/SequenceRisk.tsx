import React, { useMemo, useState } from 'react'
import type { TabProps, FireInputs, MonteCarloResult, ProjectionRow } from '../types/index'
import { calcProjection, realRet, nominalReturn, inflationRate, withSpendRule, SPEND_RULE_NAMES } from '../calc/engine'
import { monteCarloSetupFrom } from '../calc/montecarlo'
import { potAt, potTotal, walkPot } from '../calc/pot'
import { useReturnModel, modesFor } from '../state/returnModel'
import { useMonteCarloWorker } from '../hooks/useMonteCarloWorker'
import { TraceValue } from '../trace/TraceValue'
import { MC_DEFAULT_ITERATIONS, MC_BOOTSTRAP_BLOCK_LENGTH, BAD_SEQUENCE_RETURN, DEFAULT_STD_DEV, CONSERVATIVE_SCENARIO_RETURN, OPTIMISTIC_SCENARIO_RETURN } from '../constants/financial'
import { SHILLER_START_YEAR } from '../data/shillerAnnualRealReturns'
import { SHILLER_END_YEAR, assumedFacts, assumedReturnText, historicalFacts, historicalReturnText } from './returnModelFacts'
import { fmtK, fmtPct, fmtWholePct } from '../format/index'
import { successTone } from '../utils/successTone'
import { KPI } from '../components/KPI'
import { CardTitle } from '../components/CardTitle'
import { ChartCanvas, chartDefaults, getCC } from '../components/ChartCanvas'
import type { ChartType, TooltipItem, LegendItem } from 'chart.js'
import { TabDescription } from '../components/TabDescription'
import { GlossaryLink } from '../components/GlossaryLink'
import { FLAGS } from '../flags'
import { dollarYear } from '../state/defaults'
import { PLAN_SUCCESS_RATE } from '../utils/terms'

// The chart axis runs on person 1's age, so a year only the partner is alive in is named by the partner's own age.
const ageIn = (I: FireInputs, r: ProjectionRow | undefined): string => {
  if (!r) return ''
  if (I.p2Enabled === 0) return `age ${r.p1age}`
  return r.p1age <= (I.p1LifeExp || 90) ? `${I.p1Name || 'P1'} age ${r.p1age}` : `${I.p2Name || 'P2'} age ${r.p2age}`
}

export function SequenceRisk({ inputs: I, onNav }: TabProps): React.JSX.Element {
  const [hoverIdx, setHoverIdx] = useState<number | null>(null)
  const [returnModel] = useReturnModel()
  const [modeA, modeB] = modesFor(returnModel)
  const both = returnModel === 'both'
  const proj = useMemo(() => calcProjection(I), [I])
  const rr   = realRet(I, 'retire')

  const { rows, bA, dA, cA, oA } = useMemo(() => {
    const setup = monteCarloSetupFrom(I, proj)
    if (!setup) return { rows: [], bA: [], dA: [], cA: [], oA: [] }
    const { rows, draws, rowRr, cashFirst } = setup
    const path = (returnIn: (i: number) => number): number[] => {
      const pot = potAt(rows[0])
      return rows.map((_, i) => {
        if (i > 0) walkPot(pot, draws[i].total, 1 + returnIn(i), cashFirst[i])
        return potTotal(pot)
      })
    }
    return {
      rows,
      bA: path(i => rowRr[i]),
      dA: path(i => (i <= 3 ? BAD_SEQUENCE_RETURN : rowRr[i])),
      cA: path(() => CONSERVATIVE_SCENARIO_RETURN),
      oA: path(() => OPTIMISTIC_SCENARIO_RETURN),
    }
  }, [I, proj])

  const { result: mc, loading: loadingA, error: errorA } = useMonteCarloWorker(I, MC_DEFAULT_ITERATIONS, undefined, modeA)
  const { result: mcHist, loading: loadingB, error: errorB } = useMonteCarloWorker(I, MC_DEFAULT_ITERATIONS, undefined, modeB ?? modeA)
  const mcLoading = loadingA || (both && loadingB)
  const mcError = errorA ?? (both ? errorB : null)

  function seqConfig() {
    const d = chartDefaults()
    const cc = getCC()
    d.plugins!.tooltip!.callbacks = { label: (c: TooltipItem<ChartType>) => ' ' + fmtK(c.raw as number) }
    return {
      type: 'line',
      data: {
        labels: rows.map(r => r.p1age),
        datasets: [
          { label: 'Base',         data: bA, borderColor: cc.accent2, pointRadius: 0, borderWidth: 2,   fill: false, tension: 0.2 },
          { label: 'Bad sequence', data: dA, borderColor: cc.red,     pointRadius: 0, borderWidth: 2,   fill: false, tension: 0.2, borderDash: [3, 2] },
          { label: 'Conservative', data: cA, borderColor: cc.amber,   pointRadius: 0, borderWidth: 1.5, fill: false, tension: 0.2 },
          { label: 'Optimistic',   data: oA, borderColor: cc.green,   pointRadius: 0, borderWidth: 1.5, fill: false, tension: 0.2 },
        ],
      },
      options: d,
    }
  }

  function mcConfigFor(res: MonteCarloResult | null, tint?: string, yMax?: number) {
    if (!res) return null
    const { bands, rows: mcRows } = res
    const d = chartDefaults()
    const cc = getCC()
    const line = tint ?? cc.accent
    if (yMax !== undefined) { d.scales!['y']!.min = 0; d.scales!['y']!.max = yMax }
    d.plugins!.tooltip!.callbacks = {
      label: (c: TooltipItem<ChartType>) => {
        if ((c.dataset as unknown as Record<string, unknown>).hidden_band) return undefined
        return ` ${c.dataset.label}: ${fmtK(c.raw as number)}`
      },
    }
    d.plugins!.legend = {
      ...d.plugins!.legend,
      labels: {
        ...d.plugins!.legend!.labels,
        filter: (item: LegendItem) => !item.text!.startsWith('_'),
      },
    }
    return {
      type: 'line',
      data: {
        labels: mcRows.map(r => r.p1age),
        datasets: [
          // p10 boundary (bottom of outer band) — hidden from legend
          { label: '_p10', data: bands.p10, borderColor: 'transparent', backgroundColor: 'transparent', pointRadius: 0, fill: false, tension: 0.3 },
          // p90 fills down to p10 → outer 80% CI band
          { label: '_p90', data: bands.p90, borderColor: 'transparent', backgroundColor: line + '14', pointRadius: 0, fill: '-1', tension: 0.3 },
          // p25 boundary (bottom of inner band) — hidden from legend
          { label: '_p25', data: bands.p25, borderColor: 'transparent', backgroundColor: 'transparent', pointRadius: 0, fill: false, tension: 0.3 },
          // p75 fills down to p25 → inner 50% CI band
          { label: '_p75', data: bands.p75, borderColor: 'transparent', backgroundColor: line + '24', pointRadius: 0, fill: '-1', tension: 0.3 },
          // p50 median
          { label: 'Middle result', data: bands.p50, borderColor: line, borderWidth: 2.5, pointRadius: 0, fill: false, tension: 0.3 },
          // p10 and p90 visible thin lines
          { label: '1 in 10 ends lower / higher', data: bands.p10, borderColor: cc.red + '8c', borderWidth: 1, borderDash: [3,3], pointRadius: 0, fill: false, tension: 0.3 },
          { label: '_p90line', data: bands.p90, borderColor: cc.green + '8c', borderWidth: 1, borderDash: [3,3], pointRadius: 0, fill: false, tension: 0.3 },
        ],
      },
      options: d,
    }
  }

  const histColor = getComputedStyle(document.documentElement).getPropertyValue('--hist').trim() || '#d985c0'
  const sharedMax = mc && mcHist ? Math.max(...mc.bands.p90, ...mcHist.bands.p90) : undefined

  // Values at year 10 and at the end of the window
  const baseAt10   = bA[10] || 0,  baseAtEnd   = bA[bA.length - 1] || 0
  const badAt10    = dA[10] || 0,  badAtEnd    = dA[dA.length - 1] || 0
  const startVal   = bA[0] || 1
  const endAge = ({ rows }: Pick<MonteCarloResult, 'rows'>): string => ageIn(I, rows[rows.length - 1])

  const mcConfig_ = mc ? mcConfigFor(mc) : null
  const tipBaseReturn = `Fisher equation: (1 + ${fmtPct(nominalReturn(I, 'retire'))} nominal) ÷ (1 + ${fmtPct(inflationRate(I))} inflation) − 1 = ${fmtPct(rr)} real return per year`
  const tipBadSeq     = `Years 1–3 of retirement return −10% real, then ${fmtPct(rr)} resumes. Models a market crash at the worst possible time — early in retirement when the portfolio is largest relative to your draws.`
  const bequestTarget = I.bequestTarget || 0
  const tipSuccessFor = (mc: MonteCarloResult | null): string => mc ? `${Math.round(mc.successRate * MC_DEFAULT_ITERATIONS)} of ${MC_DEFAULT_ITERATIONS.toLocaleString()} simulations finished at life expectancy ${bequestTarget > 0 ? `with at least ${fmtK(bequestTarget)} left (your bequest target)` : 'with any money left'}, spending exactly what the plan says every year and never running short in between. ${mc.mode === 'historicalBlock' ? `Each sim resamples ${MC_BOOTSTRAP_BLOCK_LENGTH}-year blocks from real S&P 500 real-return history (${SHILLER_START_YEAR}–${SHILLER_END_YEAR}) instead of a random distribution, preserving real multi-year sequences like the Depression or 2008.` : `Each sim draws a random annual return from a normal distribution (mean ${fmtPct(rr)} real, σ ${fmtPct(I.returnStdDev ?? DEFAULT_STD_DEV)}).`} Running the same paths with ${mc.spendRule === 'guytonKlinger' ? 'Guyton-Klinger guardrails' : `the ${SPEND_RULE_NAMES[mc.spendRule].name} spending rule`} changes survival to ${fmtPct(mc.flexSuccessRate)} at a cost of ${mc.medianCutYears} cut year${mc.medianCutYears === 1 ? '' : 's'} on a median path — see the Variable Spending tab.` : ''
  const tipSuccessRate = tipSuccessFor(mc)
  const tipSuccessHist = tipSuccessFor(mcHist)
  const tipMedian     = mc ? `The median (50th percentile) portfolio value through retirement to life expectancy across ${MC_DEFAULT_ITERATIONS.toLocaleString('en-US')} simulated return sequences. Half of simulations finish above this, half below.` : ''
  const tipP10        = mc ? `Only 10% of simulations finish below this value — the pessimistic tail. If this is near zero, a bad-luck sequence could still exhaust the portfolio.` : ''
  const tipP90        = mc ? `90% of simulations finish below this value — the optimistic ceiling. Strong return sequences could leave considerably more than your base plan assumes.` : ''

  const aFacts = assumedFacts(I)
  const hFacts = historicalFacts()

  function renderPanel(kind: 'assumed' | 'historical', res: MonteCarloResult, successTip: string) {
    const hist = kind === 'historical'
    const last = (a: number[]) => a[a.length - 1]
    const cfg = mcConfigFor(res, hist ? histColor : undefined, sharedMax)
    const p10 = last(res.bands.p10)
    return (
      <div className={`card rm-panel${hist ? ' hist' : ''}`}>
        <div className="rm-panel-head">
          <CardTitle style={{ margin: 0 }}>{hist ? `Historical ${SHILLER_START_YEAR}–${SHILLER_END_YEAR}` : 'Your assumptions'}</CardTitle>
          <span className={`rm-chip${hist ? ' hist' : ''}`}>{hist ? 'US S&P 500' : 'random draws'}</span>
        </div>
        <div className="rm-panel-desc">
          {hist
            ? `${fmtPct(hFacts.geometricMean)} a year after inflation, typical yearly swing ${fmtPct(hFacts.stdDev)}. Replays ${MC_BOOTSTRAP_BLOCK_LENGTH}-year stretches of real history, so the Depression and 1970s are in.`
            : `${fmtPct(aFacts.realReturn)} a year after inflation, typical yearly swing ${fmtPct(aFacts.stdDev)}. Each year is drawn at random. The bands hold the middle 50% and 80% of outcomes.`}
        </div>
        {cfg && <ChartCanvas buildConfig={() => cfg} deps={[res, sharedMax]} height={240} ariaLabel={`Simulated markets using ${hist ? 'historical returns' : 'your return assumptions'}`} />}
        <div className="g3">
          <KPI label={PLAN_SUCCESS_RATE} value={<TraceValue id="planSuccess" inputs={I} displayed={mc ? mc.successRate : res.successRate} extras={{ startMode: res.mode }}>{fmtPct(res.successRate)}</TraceValue>} color={successTone(res.successRate)} sub={`${fmtPct(res.flexSuccessRate)} ${withSpendRule(res.spendRule)}`} tip={successTip} />
          <KPI label={`Middle result, ${endAge(res)}`} value={fmtK(last(res.bands.p50))} color="green" sub="half end higher" tip={tipMedian} />
          <KPI label={`Bad markets, ${endAge(res)}`} value={fmtK(p10)} color={p10 > 0 ? 'amber' : 'red'} sub="1 in 10 ends lower" tip={tipP10} />
        </div>
      </div>
    )
  }

  return (
    <div>
      <TabDescription tab="sequence" />
      {/* ── Monte Carlo section ──────────────────────────────────────────── */}
      {FLAGS.sequenceMonteCarlo && (
      <>
      {mcLoading ? (
        <div className="card sec" style={{ fontSize: 13, padding: '20px 16px', color: 'var(--text3)' }}>
          <CardTitle>Simulated markets — computing {both ? '2 × ' : ''}{MC_DEFAULT_ITERATIONS.toLocaleString('en-US')} simulations…</CardTitle>
          <div style={{ height: 300, display: 'flex', alignItems: 'center', justifyContent: 'center', opacity: 0.5 }}>
            Running simulation
          </div>
        </div>
      ) : mcError ? (
        <div className="card sec" role="alert" style={{ fontSize: 13, padding: '20px 16px', color: 'var(--red)' }}>
          <CardTitle>Simulated markets — the simulation failed</CardTitle>
          <div>The simulation could not run ({mcError}). The projection and sequence-risk figures below are unaffected; try changing the Returns setting or restarting the app.</div>
        </div>
      ) : both && mc && mcHist ? (
        <>
          <div className="rm-panels sec">
            {renderPanel('assumed', mc, tipSuccessRate)}
            {renderPanel('historical', mcHist, tipSuccessHist)}
          </div>
          <div className="card sec rm-why">
            <div className="rm-why-head">
              <CardTitle style={{ margin: 0 }}>Why the two disagree</CardTitle>
              <div className="rm-gap">{(Math.abs(mcHist.successRate - mc.successRate) * 100).toFixed(1)} pts gap</div>
            </div>
            <div className="rm-why-row rm-why-cols"><span /><span>Your assumptions</span><span>Historical</span></div>
            <div className="rm-why-row"><span className="k">Average return after inflation</span><span>{assumedReturnText(aFacts)}</span><span>{historicalReturnText(hFacts)}</span></div>
            <div className="rm-why-row"><span className="k">Typical yearly swing</span><span>{fmtPct(aFacts.stdDev)}</span><span>{fmtPct(hFacts.stdDev)}</span></div>
            <div className="rm-why-row"><span className="k">What it holds</span><span>A blend, implied by your return input</span><span>100% US large-cap stocks, no bonds</span></div>
            <div className="rm-why-row"><span className="k">Sample</span><span>Random years from a bell curve</span><span>{hFacts.years} real years, one country, {MC_BOOTSTRAP_BLOCK_LENGTH}-year blocks</span></div>
            <div className="rm-why-foot">Historical is an optimistic ceiling: US stocks only, and no cost for bonds. Source: Robert Shiller dataset (shillerdata.com), not a forecast.</div>
          </div>
        </>
      ) : mc && mcConfig_ ? (
        <>
          <div className="sec kpis">
            <KPI
              label={PLAN_SUCCESS_RATE}
              value={<TraceValue id="planSuccess" inputs={I} displayed={mc.successRate}>{fmtPct(mc.successRate)}</TraceValue>}
              color={successTone(mc.successRate)}
              sub={bequestTarget > 0 ? `finishing ≥ ${fmtK(bequestTarget)} · ${fmtPct(mc.flexSuccessRate)} ${withSpendRule(mc.spendRule)}` : `${fmtPct(mc.flexSuccessRate)} ${withSpendRule(mc.spendRule)}`}
              tip={tipSuccessRate}
            />
            <KPI
              label={`Middle result, ${endAge(mc)}`}
              value={fmtK(mc.bands.p50[mc.bands.p50.length - 1])}
              color="green"
              sub="half of the runs end higher"
              tip={tipMedian}
            />
            <KPI
              label={`Bad markets, ${endAge(mc)}`}
              value={fmtK(mc.bands.p10[mc.bands.p10.length - 1])}
              color={mc.bands.p10[mc.bands.p10.length - 1] > 0 ? 'amber' : 'red'}
              sub="1 run in 10 ends lower"
              tip={tipP10}
            />
            <KPI
              label={`Good markets, ${endAge(mc)}`}
              value={fmtK(mc.bands.p90[mc.bands.p90.length - 1])}
              color="green"
              sub="1 run in 10 ends higher"
              tip={tipP90}
            />
          </div>
          <div className="card sec">
            <CardTitle>
              {MC_DEFAULT_ITERATIONS.toLocaleString('en-US')} simulated markets ·{' '}
              {mc.mode === 'historicalBlock'
                ? `${MC_BOOTSTRAP_BLOCK_LENGTH}-year stretches of S&P 500 history, ${SHILLER_START_YEAR}–${SHILLER_END_YEAR}`
                : `random markets, typical yearly swing ${fmtPct(I.returnStdDev ?? DEFAULT_STD_DEV)}`}
            </CardTitle>
            <div style={{ fontSize: 13, color: 'var(--text3)', marginBottom: 10 }}>
              The darker band is the middle half of outcomes. The lighter band is the middle 80%.
              One run in ten ends below the lower dashed line, and one in ten above the upper one. All in {dollarYear(I)} dollars.
              {mc.mode === 'historicalBlock' && ' Source: Robert Shiller’s "Irrational Exuberance" dataset (shillerdata.com), not an official forecast.'}
            </div>
            <ChartCanvas buildConfig={() => mcConfig_} deps={[mc]} height={300} ariaLabel="Range of portfolio outcomes across simulated markets" />
          </div>
        </>
      ) : (
        <div className="card sec" style={{ opacity: 0.6, fontSize: 13, padding: '20px 16px' }}>
          The simulation needs a retirement age and a portfolio above $0.
        </div>
      )}
      </>
      )}

      <div className="card sec">
        <CardTitle tip={`${tipBaseReturn}. ${tipBadSeq} Conservative and Optimistic earn the same return every year, close to a portfolio of mostly bonds and one of mostly stocks.`} extra={hoverIdx !== null && rows[hoverIdx] && <span className="hover-chip">{ageIn(I, rows[hoverIdx]).replace(/^a/, 'A')}</span>}>Your portfolio from retirement in four markets ({dollarYear(I)} $)</CardTitle>
        <div style={{ fontSize: 13, color: 'var(--text3)', marginBottom: 10 }}>
          Base {fmtPct(rr)} a year after inflation · Bad sequence {fmtWholePct(BAD_SEQUENCE_RETURN)} for 3 years, then the base return · Conservative +{fmtWholePct(CONSERVATIVE_SCENARIO_RETURN)}, mostly bonds · Optimistic +{fmtWholePct(OPTIMISTIC_SCENARIO_RETURN)}, mostly stocks
        </div>
        <ChartCanvas buildConfig={seqConfig} deps={[rows, bA, dA, cA, oA]} height={280} onHoverIndex={setHoverIdx} ariaLabel="Portfolio trajectory under four sequence-of-returns scenarios" />
        <div className="note"><GlossaryLink id="sequence" onNav={onNav}>Why the order of returns matters once you are withdrawing</GlossaryLink></div>
      </div>

      {/* Year 10 / end-of-window comparison — updates on hover */}
      {rows.length > 0 && (
        <div className="sec kpis">
          {hoverIdx !== null && rows[hoverIdx] ? (
            <>
              <KPI label="Base" value={fmtK(bA[hoverIdx] || 0)} color="green" sub={ageIn(I, rows[hoverIdx])} />
              <KPI label="Bad sequence" value={fmtK(dA[hoverIdx] || 0)} color="red" sub={`${fmtPct((dA[hoverIdx] || 0) / (bA[hoverIdx] || 1))} of base`} />
              <KPI label="Conservative" value={fmtK(cA[hoverIdx] || 0)} color="amber" sub={ageIn(I, rows[hoverIdx])} />
              <KPI label="Optimistic"   value={fmtK(oA[hoverIdx] || 0)} color="green" sub={ageIn(I, rows[hoverIdx])} />
            </>
          ) : (
            <>
              {rows.length > 10 && (
                <>
                  <KPI label="Base, year 10" value={fmtK(baseAt10)} color="green" sub={`${fmtK(startVal)} after year 1`} />
                  <KPI label="Bad sequence, year 10" value={fmtK(badAt10)}  color="red"   sub={`${fmtPct(badAt10 / (baseAt10 || 1))} of base`} />
                </>
              )}
              <KPI label={`Base, ${endAge({ rows })}`} value={fmtK(baseAtEnd)} color="green" sub="end of window" />
              <KPI label={`Bad sequence, ${endAge({ rows })}`} value={fmtK(badAtEnd)}  color="red"   sub={badAtEnd === 0 ? 'Portfolio depleted' : `${fmtPct(badAtEnd / (baseAtEnd || 1))} of base`} />
            </>
          )}
        </div>
      )}

    </div>
  )
}
