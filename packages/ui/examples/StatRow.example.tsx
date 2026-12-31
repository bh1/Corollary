import React from 'react'
import { StatRow, Divider } from '../src/components/StatRow'

/** A panel of stat rows showing color, trend, sub, and tip variants. */
export function StatRowList(): React.JSX.Element {
  return (
    <div className="card" style={{ maxWidth: 420 }}>
      <div className="ct">Retirement summary</div>
      <StatRow label="Gross income" value="$148,200" />
      <StatRow label="Federal tax" value="−$21,540" color="red" />
      <StatRow label="ACA subsidy" value="$6,120" color="green" trend="up" tip="Premium tax credit based on MAGI." />
      <Divider />
      <StatRow label="Effective rate" value="14.5%" sub="blended federal + state" />
      <StatRow label="Surplus" value="$12,800" color="accent" trend="up" />
    </div>
  )
}
