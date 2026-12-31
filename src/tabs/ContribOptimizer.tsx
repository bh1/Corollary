import React, { useMemo } from 'react'
import type { TabProps } from '../types/index'
import { calcCashFlow, calcProjection, eff401kLimit, openRetireAges, p1HasRetired, retirementRow } from '../calc/engine'
import { fmtK, fmtPct, fmt$ } from '../format/index'
import { KPI } from '../components/KPI'
import { CardTitle } from '../components/CardTitle'
import { ChartCanvas, chartDefaults, getCC } from '../components/ChartCanvas'
import type { ChartType, TooltipItem } from 'chart.js'
import { TabDescription } from '../components/TabDescription'
import { DEFAULTS_VINTAGE, dollarYear } from '../state/defaults'

const RATES = [0.02, 0.05, 0.08, 0.10, 0.12, 0.15, 0.18, 0.20]

const sameRate = (a: number, b: number): boolean => Math.abs(a - b) < 0.001

export function ContribOptimizer({ inputs: I }: TabProps): React.JSX.Element {
  const p2on     = I.p2Enabled !== 0
  const retired  = p1HasRetired(I)
  const current  = I.p1ContribRate || 0
  const rates    = useMemo(() => (RATES.some(r => sameRate(r, current)) ? RATES : [...RATES, current].sort((a, b) => a - b)), [current])
  const paid     = useMemo(() => calcCashFlow(I), [I])
  const limits   = [eff401kLimit(I.p1Age, I), ...(p2on ? [eff401kLimit(I.p2Age, I)] : [])]
  const catchUp  = limits.map(l => l > eff401kLimit(0, I))
  const irs      = `IRS ${DEFAULTS_VINTAGE}${catchUp.every(Boolean) ? ', with catch-up' : ''}`
  const twoLimits = limits.length > 1 && limits[0] !== limits[1]
  const named    = (name: string, i: number): string => (catchUp[i] && !catchUp.every(Boolean) ? `${name} (with catch-up)` : name)
  const { p1Age, p1RetireAge } = I
  const retAges  = useMemo(() => openRetireAges({ p1Age, p1RetireAge }, [-5, 0, 5]), [p1Age, p1RetireAge])

  const table = useMemo(() => rates.map(rate => {
    const row: { rate: number; [key: string]: number } = { rate }
    retAges.forEach(age => {
      const proj = calcProjection({ ...I, p1ContribRate: rate }, age, null)
      const r    = retirementRow(proj, age)
      row['a' + age] = r.combined
    })
    return row
  }), [I, rates, retAges])

  function contribConfig() {
    const d = chartDefaults()
    const cc = getCC()
    d.plugins!.tooltip!.callbacks = { label: (c: TooltipItem<ChartType>) => ' ' + fmtK(c.raw as number) }
    const cols = [cc.blue, cc.accent2, cc.green]
    return {
      type: 'line',
      data: {
        labels: rates.map(r => fmtPct(r)),
        datasets: retAges.map((age, idx) => ({
          label: `Retire ${age}`,
          data: table.map(row => row['a' + age]),
          borderColor: cols[idx],
          fill: false, pointRadius: 3, borderWidth: 2, tension: 0.2,
        })),
      },
      options: d,
    }
  }

  const allValues = table.flatMap(row => retAges.map(a => row['a' + a]))
  const gridMin   = Math.min(...allValues)
  const gridMax   = Math.max(...allValues)

  function heatColor(val: number): string {
    const t = gridMax > gridMin ? (val - gridMin) / (gridMax - gridMin) : 0
    // transparent → teal/green: higher value = more saturated and opaque. The 0.65 keeps the cell text
    // at 4.5:1 or better in both themes (light text on the darkest cell in dark, dark text in light).
    const r = Math.round(52  * 0.65 * t)
    const g = Math.round(211 * 0.65 * t)
    const b = Math.round(153 * 0.65 * t)
    const a = 0.15 + t * 0.65
    return `rgba(${r},${g},${b},${a.toFixed(2)})`
  }

  const p1Paid = (I.p1Salary || 0) > 0
  if (!p1Paid && !(p2on && (I.p2Salary || 0) > 0)) return (
    <div>
      <TabDescription tab="contrib" />
      <div className="note sec">This tab doesn&apos;t apply to your plan: no one has a salary, so there are no 401(k) contributions to compare.</div>
    </div>
  )

  return (
    <div>
      <TabDescription tab="contrib" />
      <div className="sec g3">
        <KPI label={p2on ? `Current ${I.p1Name} rate` : 'Current rate'} value={fmtPct(I.p1ContribRate)} color="accent"
          sub={`${fmt$(paid.p1Parts.k401)}/yr`} />
        {p2on && <KPI label={`Current ${I.p2Name} rate`} value={fmtPct(I.p2ContribRate)} color="accent"
          sub={`${fmt$(paid.p2Parts.k401)}/yr`} />}
        <KPI label="401k limit"      value={(twoLimits ? limits : limits.slice(0, 1)).map(fmt$).join(' / ')}
          sub={twoLimits ? `${named(I.p1Name, 0)} / ${named(I.p2Name, 1)}, ${irs}` : irs} />
      </div>
      {retired ? (
        <div className="card sec"><div className="note" style={{ margin: 0 }}>{I.p1Name} has retired, so there are no 401(k) contributions left to compare.</div></div>
      ) : !p1Paid ? (
        <div className="card sec"><div className="note" style={{ margin: 0 }}>{I.p1Name || 'Person 1'} has no salary, so there is no contribution rate to compare.</div></div>
      ) : (
      <div className="card sec">
        <CardTitle tip="Your portfolio at your planned retirement age and five years either side (never earlier than today) as this partner's 401(k) contribution rate rises. Contributions stop adding anything once they hit the IRS 401(k) limit, so the lines flatten at high rates for high earners. Hover a point for its value.">How {I.p1Name}&apos;s contribution rate changes the portfolio ({dollarYear(I)} $)</CardTitle>
        <ChartCanvas buildConfig={contribConfig} deps={[table]} height={220} ariaLabel="Portfolio value at retirement by contribution rate" />
        <div style={{ marginTop: 20 }}>
          <CardTitle level={3} style={{ marginBottom: 10, fontSize: '0.9rem' }} tip="The same numbers as the chart above in a grid. Rows are contribution rates, columns are retirement ages. A greener cell means a larger portfolio. The ★ row is your current rate.">Heatmap — greener = larger portfolio</CardTitle>
          <div style={{
            display: 'grid',
            gridTemplateColumns: `80px repeat(${retAges.length}, 1fr)`,
            gap: 4,
            fontSize: '0.875rem',
          }}>
            <div style={{ color: 'var(--text3)', textAlign: 'right', paddingRight: 8, alignSelf: 'end', paddingBottom: 4 }}>Rate</div>
            {retAges.map(a => (
              <div key={a} style={{ color: 'var(--text3)', textAlign: 'center', paddingBottom: 4, fontFamily: 'var(--mono)' }}>
                Retire {a}
              </div>
            ))}
            {table.map(row => {
              const isCur = sameRate(row.rate, current)
              return (
                <React.Fragment key={row.rate}>
                  <div style={{
                    textAlign: 'right', paddingRight: 8,
                    color: isCur ? 'var(--accent)' : 'var(--text2)',
                    fontWeight: isCur ? 600 : undefined,
                    fontFamily: 'var(--mono)',
                    display: 'flex', alignItems: 'center', justifyContent: 'flex-end', gap: 4,
                  }}>
                    {isCur && <span style={{ color: 'var(--accent)', fontSize: '0.875rem' }}>★</span>}
                    {fmtPct(row.rate)}
                  </div>
                  {retAges.map(a => {
                    const val = row['a' + a]
                    const isHighlight = isCur
                    return (
                      <div key={a} style={{
                        background: heatColor(val),
                        border: isHighlight ? '1px solid var(--accent)' : '1px solid transparent',
                        borderRadius: 4,
                        padding: '6px 4px',
                        textAlign: 'center',
                        fontFamily: 'var(--mono)',
                        color: 'var(--text)',
                        fontWeight: isHighlight ? 600 : undefined,
                      }}>
                        {fmtK(val)}
                      </div>
                    )
                  })}
                </React.Fragment>
              )
            })}
          </div>
          <div className="note" style={{ marginTop: 8 }}>★ = your current rate. Cell color scales from low (faint) to high (solid green). Values in {dollarYear(I)} dollars.</div>
        </div>
      </div>
      )}
    </div>
  )
}
