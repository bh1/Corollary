import React from 'react'
import type { Baseline, CheckIn } from '../../types/index'
import { compareCheckIn, yearsSinceBaseline } from '../../calc/checkIns'
import { fmtK } from '../../format/index'
import { fmtMonthYear } from './fields'

const W = 560
const H = 230
const L = 56
const R = 28
const T = 12
const B = 28

/** The baseline's projected path (dashed), its 10th–90th band where the Monte Carlo covers it, and each
 *  check-in as a dot, all in the baseline year's dollars, over the years since tracking started plus a little. */
export function CheckInFan({ baseline, checkIns }: { baseline: Baseline; checkIns: readonly CheckIn[] }): React.JSX.Element {
  const lastT = checkIns.reduce((m, c) => Math.max(m, yearsSinceBaseline(baseline, c.date)), 0)
  const span = Math.min(Math.max(3, Math.ceil(lastT) + 2), Math.max(1, baseline.projectedPath.length - 1))
  const path = baseline.projectedPath.slice(0, span + 1)
  const y0 = baseline.baselineYear
  const band = baseline.mcBands.filter(p => p.year >= y0 && p.year <= y0 + span)
  const dots = checkIns.map(c => ({ c, t: yearsSinceBaseline(baseline, c.date), v: compareCheckIn(baseline, c).actual })).filter(d => d.t <= span)

  const values = [...path.map(p => p.combined), ...band.flatMap(p => [p.p10, p.p90]), ...dots.map(d => d.v)]
  const lo = Math.min(...values) * 0.95
  const hi = Math.max(...values) * 1.05
  const x = (t: number) => L + (t / span) * (W - L - R)
  const y = (v: number) => T + (1 - (v - lo) / Math.max(1, hi - lo)) * (H - T - B)
  const ticks = [0, 1, 2, 3].map(i => lo + ((hi - lo) * i) / 3)
  const since = fmtMonthYear(baseline.createdAt)
  const labelEvery = Math.ceil(span / 6)
  const line = path.map((p, i) => `${i ? 'L' : 'M'}${x(i).toFixed(1)} ${y(p.combined).toFixed(1)}`).join(' ')
  const bandPath = band.length > 1
    ? `M${band.map(p => `${x(p.year - y0).toFixed(1)} ${y(p.p90).toFixed(1)}`).join(' L')} L${[...band].reverse().map(p => `${x(p.year - y0).toFixed(1)} ${y(p.p10).toFixed(1)}`).join(' L')} Z`
    : null

  return (
    <figure className="ci-fan">
      <svg viewBox={`0 0 ${W} ${H}`} width="100%" role="img" aria-label={`Projected investments from ${since} with ${dots.length} check-in${dots.length === 1 ? '' : 's'}`}>
        {ticks.map(v => (
          <g key={v}>
            <line x1={L} x2={W - R} y1={y(v)} y2={y(v)} className="ci-grid-line" />
            <text x={4} y={y(v) + 3} className="ci-axis">{fmtK(Math.round(v / 1000) * 1000)}</text>
          </g>
        ))}
        {Array.from({ length: span + 1 }, (_, i) => i).filter(i => i % labelEvery === 0).map(i => <text key={i} x={x(i)} y={H - 8} className="ci-axis" textAnchor="middle">{fmtMonthYear(baseline.createdAt, i)}</text>)}
        {bandPath && <path d={bandPath} className="ci-band" />}
        <path d={line} className="ci-median" />
        {dots.map(d => (
          <g key={d.c.id}>
            <circle cx={x(d.t)} cy={y(d.v)} r={5} className="ci-dot" />
            <title>{`${d.c.date}: ${fmtK(d.v)}`}</title>
          </g>
        ))}
      </svg>
      <figcaption className="ci-legend">
        {bandPath && <span><span className="ci-sw ci-sw-band" />10th–90th percentile at baseline</span>}
        <span><span className="ci-sw ci-sw-median" />Projected path</span>
        <span><span className="ci-sw ci-sw-dot" />Your check-ins ({since} $)</span>
      </figcaption>
    </figure>
  )
}
