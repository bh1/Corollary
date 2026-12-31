import React from 'react'
import { KPI } from '../src/components/KPI'

/** A row of KPI tiles covering the color and trend variants. */
export function KPIShowcase(): React.JSX.Element {
  return (
    <div className="g4" style={{ maxWidth: 760 }}>
      <KPI label="Net worth" value="$1.42M" sub="across all accounts" />
      <KPI label="FIRE number" value="$2.10M" color="accent" tip="Target portfolio to retire at your safe withdrawal rate." />
      <KPI label="Years to FI" value="8.4" color="green" trend="down" sub="−0.6 vs last year" />
      <KPI label="Coverage" value="68%" color="amber" progress={68} sub="of FIRE number" />
    </div>
  )
}

/** Single tile with a progress bar. */
export function KPIProgress(): React.JSX.Element {
  return (
    <div style={{ width: 220 }}>
      <KPI label="Roth conversion runway" value="$184k" color="green" progress={84} sub="84% of headroom used" />
    </div>
  )
}
