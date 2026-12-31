import React, { useMemo } from 'react'
import type { TabProps } from '../types/index'
import { calcScenarios, p1HasRetired } from '../calc/engine'
import { fmtApprox, fmtK, fmtSuccess, fmtWholePct } from '../format/index'
import { CardTitle } from '../components/CardTitle'
import { ChartCanvas, chartDefaults, getCC } from '../components/ChartCanvas'
import type { ChartType, TooltipItem } from 'chart.js'
import { TabDescription } from '../components/TabDescription'
import { FLAGS } from '../flags'
import { atRate } from '../utils/targetText'
import { BEFORE_SS, FIRE_TARGET, PLAN_SUCCESS_RATE } from '../utils/terms'
import { fundedTone } from '../utils/fundedTone'
import { successTone } from '../utils/successTone'
import { modesFor, useReturnModel } from '../state/returnModel'
import { useRetireAgeRatesWorker } from '../hooks/useRetireAgeRatesWorker'
import { SensitivityTornado } from './scenarios/SensitivityTornado'

export function Scenarios({ inputs: I, onNav }: TabProps): React.JSX.Element {
  const p2on = I.p2Enabled !== 0
  const n1 = I.p1Name || 'Person 1'
  const n2 = I.p2Name || 'Person 2'
  const sc = useMemo(() => calcScenarios(I), [I])
  const retired = p1HasRetired(I)
  const [returnModel] = useReturnModel()
  const [modeA, modeB] = modesFor(returnModel)
  const ages = useMemo(() => sc.map(s => s.p1Age), [sc])
  const ratesA = useRetireAgeRatesWorker(I, ages, !retired, modeA)
  const ratesB = useRetireAgeRatesWorker(I, ages, !retired && modeB !== undefined, modeB)
  const successColumns = modeB
    ? [{ label: `${PLAN_SUCCESS_RATE}, assumed`, ...ratesA }, { label: `${PLAN_SUCCESS_RATE}, historical`, ...ratesB }]
    : [{ label: PLAN_SUCCESS_RATE, ...ratesA }]

  function scenarioChartConfig() {
    const d = chartDefaults()
    const cc = getCC()
    const dim = cc.accent + '40'
    d.plugins!.tooltip!.callbacks = { label: (c: TooltipItem<ChartType>) => ' ' + fmtK(c.raw as number) }
    return {
      type: 'bar',
      data: {
        labels: sc.map(s => p2on ? `${n1}:${s.p1Age}` : `Age ${s.p1Age}`),
        datasets: [
          { label: 'Portfolio at retirement', data: sc.map(s => s.portfolio), backgroundColor: sc.map(s => s.isCurrent ? cc.accent : dim), borderRadius: 4 },
          { label: `${FIRE_TARGET}, ${BEFORE_SS}`, data: sc.map(s => s.portfolio - s.surplusOverFire), type: 'line', borderColor: cc.amber, borderDash: [4, 3], fill: false, pointRadius: 0, borderWidth: 1.5 },
        ],
      },
      options: d,
    }
  }

  return (
    <div>
      <TabDescription tab="scenarios" />
      {retired ? (
        <div className="card sec"><div className="note" style={{ margin: 0 }}>{n1} has retired, so there is no retirement age left to compare. What moves your plan most is below.</div></div>
      ) : (<>
      <div className="card sec">
        <CardTitle tip={`Projected portfolio at retirement for retirement ages up to five years earlier and later, never before today. The bright bar is your plan. The dashed line is the FIRE target at that age before Social Security, the same one the Dashboard uses. A bar above the line covers it. Funded is the portfolio as a share of that target, ${atRate(I)}. The plan success rate is worked out like the Dashboard's, once per age.${p2on ? ` Every row keeps ${n2} retiring at ${I.p2RetireAge}, while "Can retire at" on the Dashboard moves you both.` : ''}`}>{p2on ? `Scenario comparison (${n1}'s retirement age ±5 years)` : 'Scenario comparison (retirement age ±5 years)'}</CardTitle>
        <div style={{ marginBottom: 14 }}>
          <ChartCanvas buildConfig={scenarioChartConfig} deps={[sc]} height={220} ariaLabel="Scenario comparison — portfolio value by retirement age" />
        </div>
        <div tabIndex={0} role="region" aria-label="Scenario comparison table" className="tw">
          <table className="wrap-head">
            <thead><tr>
              <th>{p2on ? `${n1} / ${n2} age` : 'Age'}</th>{successColumns.map(c => <th key={c.label}>{c.label}</th>)}<th>Portfolio at retirement</th><th>Funded, before SS</th><th>Over or under target, before SS</th>
              <th>CoastFIRE today?</th><th>Need before SS</th><th>Draw after SS</th><th>Portfolio at {sc[0]?.at90Age ?? 90}</th>
            </tr></thead>
            <tbody>
              {sc.map((s, i) => (
                <tr key={s.p1Age} className={s.isCurrent ? 'hl' : ''}>
                  <td>{s.isCurrent ? '★ ' : ''}{p2on ? `${s.p1Age} / ${s.p2Age}` : s.p1Age}</td>
                  {successColumns.map(c => {
                    const rate = c.rates?.[i]
                    return rate === undefined || rate === null
                      ? <td key={c.label}>{c.loading ? 'Calculating…' : '—'}</td>
                      : <td key={c.label} style={{ color: `var(--${successTone(rate)})` }}>{fmtSuccess(rate)}</td>
                  })}
                  <td>{fmtApprox(s.portfolio)}</td>
                  <td style={{ color: `var(--${fundedTone(s.pctFunded)})` }}>{fmtWholePct(s.pctFunded)}</td>
                  <td style={{ color: s.surplusOverFire >= 0 ? 'var(--green)' : 'var(--red)' }}>{fmtApprox(s.surplusOverFire)}</td>
                  <td><span className={`badge ${s.coastToday ? 'green' : 'red'}`}>{s.coastToday ? 'Yes' : 'No'}</span></td>
                  <td>{fmtApprox(s.netDrawPreSS)}</td>
                  <td>{fmtApprox(s.netDrawPostSS)}</td>
                  <td>{fmtApprox(s.portfolioAt90)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
      </>)}

      {FLAGS.scenariosTornado && <SensitivityTornado inputs={I} onNav={onNav} />}

    </div>
  )
}
