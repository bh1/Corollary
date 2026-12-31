import React, { useMemo } from 'react'
import type { TabProps } from '../types/index'
import { calcProjection, planCoastFIRE, retirementRow } from '../calc/engine'
import { fmtApprox, fmtK, fmtPct, fmtWholePct } from '../format/index'
import { KPI } from '../components/KPI'
import { CardTitle } from '../components/CardTitle'
import { ChartCanvas, chartDefaults, getCC } from '../components/ChartCanvas'
import type { ChartType, TooltipItem } from 'chart.js'
import { inputsPath } from './inputs/sections'
import { TabDescription } from '../components/TabDescription'
import { dollarYear } from '../state/defaults'
import { BEFORE_SS, FIRE_TARGET } from '../utils/terms'

function realRetFisher(nominal: number, inflation: number): number {
  return (1 + nominal) / (1 + inflation) - 1
}

const RATES = [0.02, 0.025, 0.03, 0.035, 0.04, 0.05]

export function InflationSensitivity({ inputs: I }: TabProps): React.JSX.Element {
  const proj  = useMemo(() => calcProjection(I), [I])
  const rates = RATES
  const now   = proj[0]

  // Full projection per inflation scenario (honors contributions, salary growth, etc.)
  const infScenarios = useMemo(() =>
    rates.map(inf => {
      const p = calcProjection({ ...I, inflation: inf })
      const retRow = retirementRow(p, I.p1RetireAge)
      const coastTarget = planCoastFIRE({ ...I, inflation: inf }, p)
      return { inf, portfolio: retRow.combined, target: retRow.fireTarget, pct: retRow.pctFunded, coast: coastTarget }
    }),
  [I, rates])

  function infConfig() {
    const d = chartDefaults()
    const cc = getCC()
    const dim = cc.accent + '40'
    d.plugins!.tooltip!.callbacks = { label: (c: TooltipItem<ChartType>) => ' ' + fmtK(c.raw as number) }
    return {
      type: 'bar',
      data: {
        labels: rates.map(r => fmtPct(r)),
        datasets: [
          { label: 'Portfolio at retirement', data: infScenarios.map(s => s.portfolio), backgroundColor: infScenarios.map(s => Math.abs(s.inf - I.inflation) < 0.001 ? cc.accent : dim), borderRadius: 4 },
          { label: `${FIRE_TARGET} at retirement, ${BEFORE_SS}`, data: infScenarios.map(s => s.target), type: 'line', borderColor: cc.amber, borderDash: [4, 3], fill: false, pointRadius: 0, borderWidth: 1.5 },
        ],
      },
      options: d,
    }
  }

  return (
    <div>
      <TabDescription tab="inflation" />
      <div className="sec g3">
        <KPI label="Current assumption"   value={fmtPct(I.inflation)}                                                      color="accent" sub="long-run inflation" />
        <KPI label="Growth after inflation, while working" value={fmtPct(realRetFisher(I.returnAccum, I.inflation))}  sub={`${fmtPct(I.returnAccum)} before inflation`} />
        <KPI label="Growth after inflation, once retired" value={fmtPct(realRetFisher(I.returnRetire, I.inflation))} sub={`${fmtPct(I.returnRetire)} before inflation`} />
      </div>
      <div className="card sec">
        <CardTitle tip="Each bar is the projected portfolio at your retirement age if inflation ran at that rate for the whole plan. The bright bar is your current assumption. The dashed line is that year's FIRE target before Social Security under the same rate. Higher inflation lowers real returns, so the portfolio shrinks in today's dollars.">Your plan at other inflation rates ({dollarYear(I)} $)</CardTitle>
        <ChartCanvas buildConfig={infConfig} deps={[infScenarios, I.inflation]} height={220} ariaLabel="Portfolio projection under multiple inflation rate scenarios" />
        <div tabIndex={0} role="region" aria-label="Inflation scenario comparison table" className="tw" style={{ marginTop: 14 }}>
          <table>
            <thead><tr>
              <th>Inflation</th><th>Growth, working</th><th>Growth, retired</th>
              <th>FIRE target, before SS</th><th>Portfolio at retirement</th><th>Funded, before SS</th><th>CoastFIRE today?</th>
            </tr></thead>
            <tbody>
              {infScenarios.map(({ inf, portfolio, target, pct, coast }) => {
                const isCur = Math.abs(inf - I.inflation) < 0.001
                return (
                  <tr key={inf} className={isCur ? 'hl' : ''}>
                    <td>{isCur ? '★ ' : ''}{fmtPct(inf)}</td>
                    <td>{fmtPct(realRetFisher(I.returnAccum, inf))}</td>
                    <td>{fmtPct(realRetFisher(I.returnRetire, inf))}</td>
                    <td>{fmtApprox(target)}</td>
                    <td style={{ color: pct >= 1 ? 'var(--green)' : 'var(--amber)' }}>{fmtApprox(portfolio)}</td>
                    <td style={{ color: pct >= 1 ? 'var(--green)' : 'var(--amber)' }}>{fmtWholePct(pct)}</td>
                    <td><span className={`badge ${now.combined >= coast ? 'green' : 'red'}`}>{now.combined >= coast ? 'Yes' : 'No'}</span></td>
                  </tr>
                )
              })}
            </tbody>
          </table>
        </div>
        <div className="note">Growth columns are after inflation. The starred row is your assumption, set in {inputsPath('assumptions')}.</div>
      </div>
    </div>
  )
}
