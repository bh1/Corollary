import React, { useMemo, useState } from 'react'
import type { LegendItem } from 'chart.js'
import type { TabProps } from '../types/index'
import { calcProjection, guardrailBands, guardrailStep, openingRow, clampSpendMultiplier, realRet, spendRulePath, SPEND_RULE_NAMES, selectedSpendRuleId, vanguardCap, type SpendRuleId } from '../calc/engine'
import { GUARD_FLOOR_DEFAULT, GUARD_CEILING_DEFAULT, MC_DEFAULT_ITERATIONS, GK_MIN_SPEND_MULTIPLE, GK_MAX_SPEND_MULTIPLE, VANGUARD_RAISE_CAP_DEFAULT, VANGUARD_CUT_CAP_DEFAULT } from '../constants/financial'
import { useMonteCarloWorker } from '../hooks/useMonteCarloWorker'
import { useReturnModel, modesFor } from '../state/returnModel'
import { fmtPctRange, fmtPtsRange, fmtCutRange } from './returnModelFacts'
import { fmtK, fmtPct, fmtRate, fmtTimes, r2 } from '../format/index'
import { successTone } from '../utils/successTone'
import { KPI } from '../components/KPI'
import { CardTitle } from '../components/CardTitle'
import { TraceValue } from '../trace/TraceValue'
import { ChartCanvas, chartDefaults, getCC } from '../components/ChartCanvas'
import { personColumn } from './inputs/shared'
import { TabDescription } from '../components/TabDescription'
import { inputsPath } from './inputs/sections'
import { PLAN_SUCCESS_RATE } from '../utils/terms'

const RULE_IDS: SpendRuleId[] = ['guytonKlinger', 'abw', 'vanguard']
const RULE_SUBS: Record<SpendRuleId, { pick: string; flex: string }> = {
  guytonKlinger: { pick: 'Guyton-Klinger: ±10% at the bands', flex: 'cutting when the rate runs hot' },
  abw: { pick: 're-solve the spend-down each year', flex: 're-solving the spend-down each year' },
  vanguard: { pick: '% of portfolio, capped raises and cuts', flex: 'spending follows the portfolio' },
}
const fellText = (rule: SpendRuleId, n: number): string =>
  rule === 'guytonKlinger' ? `${n} cut year${n === 1 ? '' : 's'} on a typical path` : `spending falls in ${n} year${n === 1 ? '' : 's'} of a typical path`

export function VariableSpend({ inputs: I, update }: TabProps): React.JSX.Element {
  const proj  = useMemo(() => calcProjection(I), [I])
  const rule = selectedSpendRuleId(I)
  const ruleName = SPEND_RULE_NAMES[rule].name
  const gk = rule === 'guytonKlinger'
  const { rows: path, startRate } = useMemo(() => (gk ? { rows: [], startRate: 0 } : spendRulePath(I, rule)), [I, rule, gk])
  const base  = I.annualSpend
  // Each retired year with the portfolio it opens with: a withdrawal rate is the year's spending over what it is drawn from.
  const retRows = useMemo(() => proj.flatMap((r, i) => (r.p1ret || r.p2ret ? [openingRow(proj, i)] : [])).slice(0, 30), [proj])

  // Guyton-Klinger against the deterministic path. Shares guardrailStep with the Monte
  // Carlo so the rule cannot drift between the table below and the survival rates above it.
  const bands = useMemo(
    () => guardrailBands(base, retRows[0]?.combined ?? 0, I),
    [retRows, base, I],
  )

  const gkRows = useMemo(() => {
    if (!retRows.length) return []
    let adjSpend = base
    return retRows.map(r => {
      const currentRate = r.combined > 0 ? adjSpend / r.combined : null
      const step = guardrailStep(adjSpend, r.combined, bands)
      const before = adjSpend
      adjSpend = base > 0 ? r2(base * clampSpendMultiplier(step.spend / base)) : r2(step.spend)
      // Labelled by what happened to spending: near the limits a step is cut short, and at them nothing moves.
      const change = before > 0 ? adjSpend / before - 1 : 0
      const acts = Math.abs(change) > 0.0005
      const size = Math.abs(Math.abs(change) - 0.1) < 0.0005 ? '10%' : fmtPct(Math.abs(change))
      const signal = currentRate === null ? 'Portfolio is empty'
        : step.signal === 'hold' ? 'No change'
        : !acts ? (step.signal === 'raise' ? `At the ${Math.round(GK_MAX_SPEND_MULTIPLE * 100)}% cap` : `At the ${Math.round(GK_MIN_SPEND_MULTIPLE * 100)}% floor`)
        : step.signal === 'cut' ? `CUT −${size}` : `RAISE +${size}`
      const cls = currentRate !== null && step.signal === 'hold' ? {} : !acts ? { color: 'var(--text3)' } : step.signal === 'cut' ? { color: 'var(--red)' } : { color: 'var(--green)' }
      return { ...r, adjSpend, signal, cls, currentRate, acts }
    })
  }, [retRows, base, bands])

  const [allYears, setAllYears] = useState(false)
  const gkActs = gkRows.filter(r => r.acts)
  const pathActs = path.filter(r => Math.abs(r.change) > 0.0005)
  const yearsToggle = (acts: number, total: number): React.JSX.Element | null => acts === total ? null : (
    <div style={{ display: 'flex', alignItems: 'center', gap: 12, margin: '14px 0 8px', fontSize: 13, color: 'var(--text3)' }}>
      <span>{allYears ? `All ${total} years.` : acts === 0 ? 'The rule never changes spending on this path.' : `The ${acts} of ${total} years the rule changes spending.`}</span>
      <button type="button" className="btn sm" onClick={() => setAllYears(!allYears)}>{allYears ? 'Only years it changes' : `Show all ${total} years`}</button>
    </div>
  )

  const initialRate = bands.initialRate
  const upperLine = bands.upper
  const lowerLine = bands.lower

  const [returnModel] = useReturnModel()
  const [modeA, modeB] = modesFor(returnModel)
  const both = returnModel === 'both'
  const runA = useMonteCarloWorker(I, MC_DEFAULT_ITERATIONS, undefined, modeA)
  const runB = useMonteCarloWorker(I, MC_DEFAULT_ITERATIONS, undefined, modeB ?? modeA)
  // With Show both, one model finishing first must not pass for the whole answer.
  const mcLoading = runA.loading || runB.loading
  const mc = mcLoading ? null : runA.result
  const mcB = mcLoading ? null : runB.result
  const ruleInputs = useMemo(() => RULE_IDS.map(id => ({ ...I, spendRule: id })), [I])
  const gkRun = useMonteCarloWorker(ruleInputs[0], MC_DEFAULT_ITERATIONS, undefined, modeA)
  const abwRun = useMonteCarloWorker(ruleInputs[1], MC_DEFAULT_ITERATIONS, undefined, modeA)
  const vgRun = useMonteCarloWorker(ruleInputs[2], MC_DEFAULT_ITERATIONS, undefined, modeA)
  const compared = [gkRun, abwRun, vgRun]
  const mcGk = gkRun.result
  const blank = mcLoading ? '…' : '—'
  const flexGain = mc ? mc.flexSuccessRate - mc.successRate : null
  const range = both && mc && mcB ? {
    rigid: fmtPctRange(mc.successRate, mcB.successRate),
    flex: fmtPctRange(mc.flexSuccessRate, mcB.flexSuccessRate),
    gain: fmtPtsRange(flexGain!, mcB.flexSuccessRate - mcB.successRate),
    cuts: fmtCutRange(mc.medianCutYears, mcB.medianCutYears),
    worstRigid: Math.min(mc.successRate, mcB.successRate),
    worstFlex: Math.min(mc.flexSuccessRate, mcB.flexSuccessRate),
  } : null
  const histNote = returnModel === 'assumed' ? null
    : gk
      ? `Guardrails matter little on this history: US stocks rarely run the plan hot, so there is little to cut.${both && mc ? ` On your assumptions it cuts spending in about ${mc.medianCutYears} year${mc.medianCutYears === 1 ? '' : 's'} of a typical path.` : ''}`
      : both ? 'Shown as assumed to historical because Returns is set to Show both; the rule comparison runs on assumed returns.' : null

  function varConfig() {
    const d = chartDefaults()
    const cc = getCC()
    d.scales!['y']!.ticks!.callback = (v: string | number) => fmtPct(Number(v))
    return {
      type: 'line',
      data: {
        labels: gkRows.map(r => r.p1age),
        datasets: [
          { label: 'Withdrawal rate', data: gkRows.map(r => r.currentRate === null ? null : parseFloat(r.currentRate.toFixed(4))), borderColor: cc.accent2, fill: false, pointRadius: 0, borderWidth: 2, tension: 0.3 },
          { label: `Raise spending below (${fmtPct(lowerLine)})`, data: gkRows.map(() => parseFloat(lowerLine.toFixed(4))), borderColor: cc.green, fill: false, pointRadius: 0, borderWidth: 1, borderDash: [4, 3] },
          { label: `Cut spending above (${fmtPct(upperLine)})`,   data: gkRows.map(() => parseFloat(upperLine.toFixed(4))), borderColor: cc.red,   fill: false, pointRadius: 0, borderWidth: 1, borderDash: [4, 3] },
        ],
      },
      options: d,
    }
  }

  const tipBaseSpend  = `Your annual retirement spending target in today's dollars. This is the starting point for the guardrail system — every year's adjusted spend carries forward from here.`
  const tipInitialSWR = retRows[0]?.combined > 0
    ? `${fmtK(base)} base spend ÷ ${fmtK(retRows[0].combined)} portfolio at retirement = ${fmtPct(initialRate)} initial withdrawal rate. Guardrail thresholds are set as multiples of this rate.`
    : `Base spend ÷ portfolio at retirement. Guardrail thresholds are set as multiples of this rate.`
  const tipUpperGuard = `If your current withdrawal rate exceeds ${fmtPct(upperLine)} (${fmtTimes(I.guardCeiling || 1.20)} initial ${fmtPct(initialRate)}), spending is cut by 10% that year. Protects the portfolio when markets are down and you're drawing too large a share.`
  const tipLowerGuard = `If your current withdrawal rate falls below ${fmtPct(lowerLine)} (${fmtTimes(I.guardFloor || 0.80)} initial ${fmtPct(initialRate)}), spending is raised by 10% that year. Locks in gains when the portfolio is outperforming.`
  const tipModel = returnModel === 'both' ? ' Shown as assumed to historical because Returns is set to Show both; this explanation quotes the assumed run.' : returnModel === 'historical' ? ' Return paths resample real S&P 500 history (1872–2025) instead of your return assumptions.' : ''
  const tipRigid = `Share of ${MC_DEFAULT_ITERATIONS.toLocaleString()} simulated return paths where the portfolio lasts to life expectancy while you spend exactly what the plan says, every year, regardless of what markets do. This is the conservative bound and the number quoted elsewhere in the app.${tipModel}`
  const flexBound = `Only lifestyle spending flexes, within ${Math.round(GK_MIN_SPEND_MULTIPLE * 100)}%–${Math.round(GK_MAX_SPEND_MULTIPLE * 100)}% of the plan's; healthcare, home carrying costs and taxes stay rigid. A cut lowers the draw but not the taxes already computed for the year.`
  const tipFlex = gk
    ? `The same paths, with these guardrails applied: when the withdrawal rate runs above ${fmtPct(upperLine)} spending is cut 10%, below ${fmtPct(lowerLine)} it is raised 10%, and the adjustment carries forward. Only lifestyle spending flexes — healthcare, home carrying costs and taxes stay rigid.${tipModel}`
    : rule === 'abw'
      ? `The same paths, with amortization: each year spending is re-solved so the portfolio would reach your bequest target by the plan's end at the expected return, counting later income and fixed costs. ${flexBound}${tipModel}`
      : `The same paths, with Vanguard dynamic spending: each year's draw aims at the share of the portfolio the plan draws once everyone has retired, but real lifestyle spending rises at most ${fmtPct(vanguardCap(I.vanguardRaiseCap, VANGUARD_RAISE_CAP_DEFAULT))} and falls at most ${fmtPct(vanguardCap(I.vanguardCutCap, VANGUARD_CUT_CAP_DEFAULT))} a year. ${flexBound}${tipModel}`
  const tipGain = mc
    ? `Being willing to adjust spending moves the plan success rate from ${fmtPct(mc.successRate)} to ${fmtPct(mc.flexSuccessRate)}. The price is ${mc.medianCutYears} year${mc.medianCutYears === 1 ? '' : 's'} of ${gk ? 'reduced' : 'falling'} spending on a median path — more on a bad one. If the gap is small, your plan does not depend on flexibility; if it is large, a spending rule is doing real work.${tipModel}`
    : 'Runs the plan with and without the rule down the same simulated markets.'

  function fanConfig() {
    const d = chartDefaults()
    const cc = getCC()
    d.scales!['y']!.min = 0
    d.plugins!.legend = {
      ...d.plugins!.legend,
      labels: { ...d.plugins!.legend!.labels, filter: (item: LegendItem) => !item.text!.startsWith('_') },
    }
    const b = mc!.spendBands
    return {
      type: 'line',
      data: {
        labels: mc!.rows.map(r => r.p1age),
        datasets: [
          { label: '_p10', data: b.p10, borderColor: 'transparent', backgroundColor: 'transparent', pointRadius: 0, fill: false, tension: 0.2 },
          { label: 'Middle 80% of markets', data: b.p90, borderColor: 'transparent', backgroundColor: cc.accent2 + '2e', pointRadius: 0, fill: '-1', tension: 0.2 },
          { label: 'Typical path', data: b.p50, borderColor: cc.accent2, pointRadius: 0, borderWidth: 2, fill: false, tension: 0.2 },
        ],
      },
      options: d,
    }
  }

  const first = path[0]
  const ruleKpis = rule === 'abw' ? (
    <div className="sec kpis">
      <KPI label="Base spending" value={fmtK(base)} sub="per year at retirement" tip={tipBaseSpend} />
      <KPI label="Assumed return" value={fmtPct(I.abwReturn || realRet(I, 'retire'))} sub={I.abwReturn ? 'real, as entered' : 'real, the plan’s'}
        tip="The real return amortization assumes when it re-solves spending each year. Set it under Strategies → Spending rule; 0 uses the plan's own expected return." />
      <KPI label="First-year spending" value={first ? fmtK(first.lifestyle) : '—'} sub={first ? (first.mult >= GK_MAX_SPEND_MULTIPLE ? `capped at ${Math.round(GK_MAX_SPEND_MULTIPLE * 100)}% of plan` : `${fmtPct(first.mult)} of plan`) : ''}
        tip="Lifestyle spending in the first retirement year on the average-return path: the amount that would run the portfolio down to your bequest target by the plan's end, within 75%–150% of the plan's." />
      <KPI label="Spends down to" value={fmtK(I.bequestTarget || 0)} sub={`by age ${mc?.rows[mc.rows.length - 1]?.p1age ?? I.p1LifeExp} · your bequest target`}
        tip="Amortization aims to finish at your bequest target, so it spends more than a rule that keeps a margin and fails more often when markets disappoint." />
    </div>
  ) : (
    <div className="sec kpis">
      <KPI label="Base spending" value={fmtK(base)} sub="per year at retirement" tip={tipBaseSpend} />
      <KPI label="Target withdrawal rate" value={startRate > 0 ? fmtPct(startRate) : '—'} sub="of the portfolio each year"
        tip="The share of the portfolio Vanguard dynamic aims each year's draw at: what the plan draws in its first year with everyone retired, over the portfolio before it." />
      <KPI label="Largest yearly raise" value={`+${fmtPct(vanguardCap(I.vanguardRaiseCap, VANGUARD_RAISE_CAP_DEFAULT))}`} color="green" sub="of real lifestyle spending"
        tip="The most real lifestyle spending can rise from one year to the next. Vanguard's illustration uses 5% (Vanguard Research, 2020)." />
      <KPI label="Largest yearly cut" value={`−${fmtPct(vanguardCap(I.vanguardCutCap, VANGUARD_CUT_CAP_DEFAULT))}`} color="red" sub="of real lifestyle spending"
        tip="The most real lifestyle spending can fall from one year to the next. Vanguard's illustration uses 2.5%." />
    </div>
  )

  return (
    <div>
      <TabDescription tab="variable" />
      <div className="card sec">
        <CardTitle>Spending rule</CardTitle>
        <div className="vs-rules" role="radiogroup" aria-label="Spending rule">
          {RULE_IDS.map(id => (
            <button key={id} type="button" role="radio" aria-checked={rule === id} className={`btn pill${rule === id ? ' active' : ''}`} onClick={() => update('spendRule', id)}>
              {SPEND_RULE_NAMES[id].name}<small>{RULE_SUBS[id].pick}</small>
            </button>
          ))}
        </div>
        <div className="note">The same choice as {inputsPath('spend-rule')}. Every rule flexes lifestyle spending only, between {Math.round(GK_MIN_SPEND_MULTIPLE * 100)}% and {Math.round(GK_MAX_SPEND_MULTIPLE * 100)}% of the plan&apos;s.</div>
      </div>
      {gk ? <div className="sec kpis">
        <KPI label="Base spending"       value={fmtK(base)}        sub="per year at retirement"                    tip={tipBaseSpend} />
        <KPI label="Starting withdrawal rate" value={fmtPct(initialRate)} sub={`${fmtK(base)} ÷ ${fmtK(retRows[0]?.combined || 0)}`} tip={tipInitialSWR} />
        <KPI label="Cut spending above" value={fmtPct(upperLine)} color="red"   sub={`cut 10% · ${fmtRate(I.guardCeiling || GUARD_CEILING_DEFAULT)} of the starting rate`} tip={tipUpperGuard} />
        <KPI label="Raise spending below" value={fmtPct(lowerLine)} color="green" sub={`raise 10% · ${fmtRate(I.guardFloor || GUARD_FLOOR_DEFAULT)} of the starting rate`} tip={tipLowerGuard} />
      </div> : ruleKpis}

      <div className="card sec">
        <CardTitle>What flexibility is worth</CardTitle>
        <div className="g3">
          <KPI label={PLAN_SUCCESS_RATE} value={mc ? <TraceValue id="planSuccess" inputs={I} displayed={mc.successRate}>{range ? range.rigid : fmtPct(mc.successRate)}</TraceValue> : blank}
            color={!mc ? '' : successTone(range?.worstRigid ?? mc.successRate)}
            sub={mcLoading ? 'Calculating' : 'spending never adjusts'} tip={tipRigid} />
          <KPI label={gk ? 'With guardrails' : `With ${ruleName}`} value={mc ? <TraceValue id="flexSuccess" inputs={I} displayed={mc.flexSuccessRate}>{range ? range.flex : fmtPct(mc.flexSuccessRate)}</TraceValue> : blank}
            color={!mc ? '' : successTone(range?.worstFlex ?? mc.flexSuccessRate)}
            sub={mcLoading ? 'Calculating' : RULE_SUBS[rule].flex} tip={tipFlex} />
          <KPI label="Flexibility is worth"   value={mc && flexGain !== null ? <TraceValue id="flexGain" inputs={I} displayed={flexGain}>{range ? range.gain : `${flexGain >= 0 ? '+' : ''}${(flexGain * 100).toFixed(1)} pts`}</TraceValue> : blank}
            color={flexGain !== null && flexGain > 0 ? 'green' : flexGain !== null && flexGain < 0 ? 'amber' : ''}
            sub={range ? `${range.cuts} on a typical path` : mc ? fellText(rule, mc.medianCutYears) : mcLoading ? 'Calculating' : ''} tip={tipGain} />
        </div>
        {histNote && <div className="rm-note">{histNote}</div>}
        <div className="note">
          Both figures run down the <em>same</em> simulated return paths, so the gap is the spending rule alone rather than
          two different draws. {gk ? 'Guardrails flex' : 'Rules flex'} lifestyle spending only — healthcare, home carrying costs and taxes are held rigid.
        </div>
      </div>
      <div className="card sec">
        <CardTitle tip="Every rule runs down the same simulated return paths as the rigid plan, so the differences come from the rule alone. Lifetime spending sums lifestyle spending over retirement in today's dollars. A bad path is the 10th percentile. The worst year is the lowest year's lifestyle spending as a share of the plan's for that year. A year spending falls is any drop, so a rule that adjusts a little every year counts more of them.">Spending rules compared · same {MC_DEFAULT_ITERATIONS.toLocaleString()} markets</CardTitle>
        <div tabIndex={0} role="region" aria-label="Spending rules comparison table" className="tw">
          <table>
            <thead><tr><th style={{ textAlign: 'left' }}>Rule</th><th>{PLAN_SUCCESS_RATE}</th><th>Lifetime, typical path</th><th>Lifetime, bad path</th><th>Worst year, typical path</th><th>Years it falls</th></tr></thead>
            <tbody>
              {RULE_IDS.map((id, k) => {
                const { result: r, loading } = compared[k]
                const none = loading ? '…' : '—'
                return (
                  <tr key={id} className={id === rule ? 'vs-sel' : undefined}>
                    <td style={{ textAlign: 'left' }}>{SPEND_RULE_NAMES[id].name}</td>
                    <td>{r ? fmtPct(r.flexSuccessRate) : loading ? 'Calculating' : '—'}</td>
                    <td>{r ? fmtK(r.medianLifetimeSpend) : none}</td>
                    <td>{r ? fmtK(r.p10LifetimeSpend) : none}</td>
                    <td>{r ? `${Math.round(r.medianWorstYearMult * 100)}%` : none}</td>
                    <td>{r ? r.medianCutYears : none}</td>
                  </tr>
                )
              })}
            </tbody>
          </table>
        </div>
        <div className="note">With no rule the rate is {mcGk ? fmtPct(mcGk.successRate) : gkRun.loading ? '…' : '—'}, whichever rule you pick.{both ? ' Assumed returns, as Show both runs the comparison on Assumed.' : ''} Amortization spends down to your bequest target by the plan&apos;s end at the expected return, so it spends more and keeps less margin for bad markets. A model result for comparison, not advice.</div>
      </div>
      {(mc || mcLoading) && (
        <div className="card sec">
          <CardTitle tip="Lifestyle spending each retirement year in today's dollars under the selected rule. The line is the typical (median) path; the band runs from the 10th to the 90th percentile of simulated markets. Steps that every path shares come from the plan's own spending phases and survivor years, not the rule.">Lifestyle spending across markets · {ruleName}</CardTitle>
          {mc
            ? <ChartCanvas buildConfig={fanConfig} deps={[mc]} height={220} ariaLabel={`Lifestyle spending across simulated markets with ${ruleName}`} />
            : <div className="note" style={{ height: 220, marginTop: 0 }}>Calculating</div>}
        </div>
      )}
      {gk ? (
        <div className="card sec">
        <CardTitle tip="Your withdrawal rate each year on a Guyton-Klinger path, between an upper and a lower guardrail. If the rate rises above the upper guardrail you cut spending by 10%. If it falls below the lower guardrail you raise spending by 10%. The table below shows the signal and adjusted spend for each year.">Guyton-Klinger — withdrawal rate vs guardrail bands</CardTitle>
        <ChartCanvas buildConfig={varConfig} deps={[gkRows, upperLine, lowerLine]} height={220} ariaLabel="Guyton-Klinger withdrawal rate vs guardrail bands over time" />
        {yearsToggle(gkActs.length, gkRows.length)}
        {(allYears || gkActs.length > 0) && (
        <div tabIndex={0} role="region" aria-label="Guardrail bands table" className="tw" style={{ maxHeight: '35vh', overflowY: 'auto', marginTop: 14 }}>
          <table>
            <thead><tr><th>Year</th><th>{personColumn('P1 Age', I)}</th><th>Portfolio, start of year</th><th>Withdrawal rate</th><th>Signal</th><th>Adjusted spend</th></tr></thead>
            <tbody>
              {(allYears ? gkRows : gkActs).map(r => (
                <tr key={r.year}>
                  <td>{r.year}</td><td>{r.p1age}</td>
                  <td>{fmtK(r.combined)}</td>
                  <td>{r.currentRate === null ? '—' : fmtPct(r.currentRate)}</td>
                  <td style={r.cls}>{r.signal}</td>
                  <td>{fmtK(r.adjSpend)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        )}
        <div className="note">Spending is cut 10% if the withdrawal rate is &gt; {fmtPct(upperLine)} ({fmtRate(I.guardCeiling || GUARD_CEILING_DEFAULT)} of the starting rate); it is raised 10% if the rate is &lt; {fmtPct(lowerLine)} ({fmtRate(I.guardFloor || GUARD_FLOOR_DEFAULT)} of the starting rate). Adjustments carry forward each year.</div>
      </div>
      ) : (
        <div className="card sec">
          <CardTitle tip="The selected rule walked down the average-return projection: each year's change in real lifestyle spending, the spending it settles on, and that as a share of the plan's.">{ruleName} — on the average-return path</CardTitle>
          {yearsToggle(pathActs.length, path.length)}
          {(allYears || pathActs.length > 0) && (
          <div tabIndex={0} role="region" aria-label="Selected spending rule by year table" className="tw" style={{ maxHeight: '35vh', overflowY: 'auto' }}>
            <table>
              <thead><tr><th>Year</th><th>{personColumn('P1 Age', I)}</th><th>Portfolio</th><th>Change</th><th>Lifestyle spend</th><th>% of plan</th></tr></thead>
              <tbody>
                {(allYears ? path : pathActs).map(r => (
                  <tr key={r.year}>
                    <td>{r.year}</td><td>{r.p1age}</td>
                    <td>{fmtK(r.portfolio)}</td>
                    <td style={r.change < -0.0005 ? { color: 'var(--red)' } : r.change > 0.0005 ? { color: 'var(--green)' } : {}}>{r.change >= 0 ? '+' : '−'}{fmtPct(Math.abs(r.change))}</td>
                    <td>{fmtK(r.lifestyle)}</td>
                    <td>{Math.round(r.mult * 100)}%</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          )}
        </div>
      )}
    </div>
  )
}
