import React from 'react'
import type { ReportBands, ReportTrajectory } from './buildPlanReport'

const W = 700
const H = 220
const PAD = { l: 52, r: 12, t: 12, b: 26 }
const INK = '#0f1923'
const MUTED = '#5a7189'
const GRID = '#d5dbe2'

const axisFmt = (v: number): string => {
  const a = Math.abs(v)
  if (a >= 1e6) return `$${+(v / 1e6).toFixed(1)}M`
  if (a >= 1e3) return `$${Math.round(v / 1e3)}k`
  return `$${Math.round(v)}`
}

function niceMax(v: number): number {
  if (v <= 0) return 1
  const pow = Math.pow(10, Math.floor(Math.log10(v)))
  const n = v / pow
  return (n <= 1 ? 1 : n <= 2 ? 2 : n <= 2.5 ? 2.5 : n <= 5 ? 5 : 10) * pow
}

interface Frame {
  x: (age: number) => number
  y: (v: number) => number
  yMax: number
  x0: number
  x1: number
}

function frame(ages: number[], maxVal: number): Frame {
  const x0 = ages[0]
  const x1 = ages[ages.length - 1]
  const yMax = niceMax(maxVal)
  const iw = W - PAD.l - PAD.r
  const ih = H - PAD.t - PAD.b
  return {
    x: a => PAD.l + (x1 === x0 ? 0 : ((a - x0) / (x1 - x0)) * iw),
    y: v => PAD.t + ih - (Math.min(Math.max(0, v), yMax) / yMax) * ih,
    yMax, x0, x1,
  }
}

const path = (ages: number[], vals: number[], f: Frame): string =>
  ages.map((a, i) => `${i === 0 ? 'M' : 'L'}${f.x(a).toFixed(1)},${f.y(vals[i] ?? 0).toFixed(1)}`).join(' ')

function Axes({ f }: { f: Frame }): React.JSX.Element {
  const yTicks = [0, 0.25, 0.5, 0.75, 1].map(t => t * f.yMax)
  const step = f.x1 - f.x0 > 40 ? 10 : 5
  const xTicks: number[] = []
  for (let a = Math.ceil(f.x0 / step) * step; a <= f.x1 && xTicks.length < 100; a += step) xTicks.push(a)
  return (
    <g fontSize="9" fill={MUTED}>
      {yTicks.map(v => (
        <g key={v}>
          <line x1={PAD.l} x2={W - PAD.r} y1={f.y(v)} y2={f.y(v)} stroke={GRID} strokeWidth="0.6" />
          <text x={PAD.l - 6} y={f.y(v) + 3} textAnchor="end">{axisFmt(v)}</text>
        </g>
      ))}
      {xTicks.map(a => (
        <text key={a} x={f.x(a)} y={H - 8} textAnchor="middle">{a}</text>
      ))}
    </g>
  )
}

function Legend({ items }: { items: { color: string; label: string; dash?: boolean; swatch?: boolean }[] }): React.JSX.Element {
  return (
    <div className="report-legend">
      {items.map(i => (
        <span key={i.label}>
          <svg width="18" height="8" aria-hidden="true">
            {i.swatch
              ? <rect x="0" y="0" width="18" height="8" fill={i.color} />
              : <line x1="0" x2="18" y1="4" y2="4" stroke={i.color} strokeWidth="2" strokeDasharray={i.dash ? '4 3' : undefined} />}
          </svg>
          {i.label}
        </span>
      ))}
    </div>
  )
}

export function TrajectoryChart({ data }: { data: ReportTrajectory }): React.JSX.Element {
  const { ages, portfolio, target, retireAge, earliestAge } = data
  if (ages.length < 2) return <div className="report-note">Not enough projection years to chart.</div>
  const f = frame(ages, Math.max(...portfolio, ...target))
  const retireInRange = retireAge >= f.x0 && retireAge <= f.x1
  const earliestInRange = earliestAge !== null && earliestAge !== retireAge && earliestAge >= f.x0 && earliestAge <= f.x1
  return (
    <figure className="report-chart">
      <svg viewBox={`0 0 ${W} ${H}`} role="img" aria-label="Projected portfolio versus FIRE target before Social Security, by age">
        <Axes f={f} />
        {retireInRange && (
          <g>
            <line x1={f.x(retireAge)} x2={f.x(retireAge)} y1={PAD.t} y2={H - PAD.b} stroke={MUTED} strokeWidth="0.8" strokeDasharray="3 3" />
            <text x={f.x(retireAge) + 4} y={PAD.t + 9} fontSize="9" fill={MUTED}>Retire {retireAge}</text>
          </g>
        )}
        {earliestInRange && earliestAge !== null && (
          <g>
            <line x1={f.x(earliestAge)} x2={f.x(earliestAge)} y1={PAD.t} y2={H - PAD.b} stroke="#a8671f" strokeWidth="0.8" strokeDasharray="1 3" />
            <text
              x={f.x(earliestAge) + (earliestAge > retireAge ? 4 : -4)}
              y={PAD.t + (earliestAge > retireAge ? 21 : 9)}
              textAnchor={earliestAge > retireAge ? 'start' : 'end'}
              fontSize="9"
              fill="#a8671f"
            >
              Can retire {earliestAge}
            </text>
          </g>
        )}
        <path d={path(ages, target, f)} fill="none" stroke="#a8671f" strokeWidth="1.6" strokeDasharray="5 3" />
        <path d={path(ages, portfolio, f)} fill="none" stroke="#15803d" strokeWidth="2" />
        <line x1={PAD.l} x2={W - PAD.r} y1={H - PAD.b} y2={H - PAD.b} stroke={INK} strokeWidth="0.8" />
      </svg>
      <Legend items={[{ color: '#15803d', label: 'Projected portfolio' }, { color: '#a8671f', label: 'FIRE target, before Social Security', dash: true }]} />
    </figure>
  )
}

function band(ages: number[], hi: number[], lo: number[], f: Frame): string {
  const top = ages.map((a, i) => `${i === 0 ? 'M' : 'L'}${f.x(a).toFixed(1)},${f.y(hi[i] ?? 0).toFixed(1)}`)
  const bottom = ages.map((a, i) => `L${f.x(a).toFixed(1)},${f.y(lo[i] ?? 0).toFixed(1)}`).reverse()
  return `${top.join(' ')} ${bottom.join(' ')} Z`
}

export function BandsChart({ data }: { data: ReportBands }): React.JSX.Element {
  const { ages } = data
  if (ages.length < 2) return <div className="report-note">Not enough retirement years to chart.</div>
  const f = frame(ages, 1.25 * Math.max(...data.p75))
  const clipped = Math.max(...data.p90) > f.yMax
  return (
    <figure className="report-chart">
      <svg viewBox={`0 0 ${W} ${H}`} role="img" aria-label="Portfolio range across simulated markets, by age">
        <Axes f={f} />
        {clipped && <text x={W - PAD.r} y={PAD.t + 9} textAnchor="end" fontSize="9" fill={MUTED}>Upper band continues above {axisFmt(f.yMax)}</text>}
        <path d={band(ages, data.p90, data.p10, f)} fill="#15803d" fillOpacity="0.12" />
        <path d={band(ages, data.p75, data.p25, f)} fill="#15803d" fillOpacity="0.2" />
        <path d={path(ages, data.p50, f)} fill="none" stroke="#15803d" strokeWidth="2" />
        <line x1={PAD.l} x2={W - PAD.r} y1={H - PAD.b} y2={H - PAD.b} stroke={INK} strokeWidth="0.8" />
      </svg>
      <Legend items={[{ color: '#15803d', label: 'Median' }, { color: '#b9d9c6', label: '25th–75th percentile', swatch: true }, { color: '#dcebe2', label: '10th–90th percentile', swatch: true }]} />
    </figure>
  )
}
