import React from 'react'
import { ChartCanvas, getCC, prefersReducedMotion } from '../../components/ChartCanvas'
import { Tooltip } from '../../components/Tooltip'
import { fundedTone, type FundedTone } from '../../utils/fundedTone'

interface Metric {
  label: string
  value: React.ReactNode
  color?: string
  tip?: string
}

export const GAUGE_HEIGHT = 110

interface SemiGaugeProps {
  pct: number
  mainVal: React.ReactNode
  /** The line under the number: what it is a share of. */
  sub: React.ReactNode
  /** A second, quieter line under `sub`. */
  basis?: string
  /** The figure in words, for a screen reader. */
  label: string
  metrics: Metric[]
  /** Replaces the funded scale, for a gauge that is not a share of a target. */
  tone?: FundedTone
}

/** A share of a target, coloured on the funded scale. */
export function SemiGauge({ pct, mainVal, sub, basis, label, metrics, tone = fundedTone(pct) }: SemiGaugeProps): React.JSX.Element {
  const clamped = Math.min(Math.max(0, pct), 1)

  function buildConfig() {
    const cc = getCC()

    return {
      type: 'doughnut' as const,
      data: {
        datasets: [{
          data: [clamped * 100, 100 - clamped * 100],
          backgroundColor: [cc[tone], cc.grid],
          borderWidth: 0,
          borderRadius: [6, 0] as number[],
        }],
      },
      options: {
        rotation: -90,
        circumference: 180,
        cutout: '72%',
        responsive: true,
        maintainAspectRatio: false,
        animation: prefersReducedMotion() ? false : { duration: 500 },
        plugins: { legend: { display: false }, tooltip: { enabled: false } },
      },
    }
  }

  return (
    <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center' }}>
      <div style={{ position: 'relative', width: '100%' }}>
        {/* The canvas is only as tall as the half circle it shows: a taller one centres the arc and hides its lower ends, where low percentages are drawn. */}
        <ChartCanvas buildConfig={buildConfig} deps={[pct, tone]} height={GAUGE_HEIGHT} ariaLabel={label} dataTable={false} />
        <div style={{ textAlign: 'center', marginTop: 2 }}>
          <div style={{ fontSize: 32, fontWeight: 700, color: `var(--${tone})`, lineHeight: 1, fontFamily: 'var(--mono)' }}>
            {mainVal}
          </div>
          <div style={{ fontSize: 13, color: 'var(--text2)', fontWeight: 600, marginTop: 8 }}>{sub}</div>
          {basis && <div style={{ fontSize: 13, color: 'var(--text3)' }}>{basis}</div>}
        </div>
      </div>
      <div style={{ width: '100%', marginTop: 12, display: 'grid', gridTemplateColumns: '1fr 1fr 1fr', gap: 8, textAlign: 'center', borderTop: '1px solid var(--border)', paddingTop: 12 }}>
        {metrics.map((m, i) => (
          <div key={i}>
            <div style={{ fontSize: 15, fontWeight: 700, color: m.color || 'var(--text)', fontFamily: 'var(--mono)' }}>{m.value}</div>
            <div style={{ fontSize: 12, color: 'var(--text3)', marginTop: 3, lineHeight: 1.3 }}>{m.tip ? <Tooltip text={m.tip}><span style={{ cursor: 'help' }}>{m.label}</span></Tooltip> : m.label}</div>
          </div>
        ))}
      </div>
    </div>
  )
}
