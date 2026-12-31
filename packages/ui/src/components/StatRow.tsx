import React from 'react'
import { TipIcon } from './Tooltip'

const TREND_SYMBOL = { up: '↑', down: '↓', neutral: '~' }

export interface StatRowProps {
  label: React.ReactNode
  value: React.ReactNode
  color?: string
  sub?: React.ReactNode
  tip?: string | null
  trend?: keyof typeof TREND_SYMBOL
}

export function StatRow({ label, value, color = '', sub, tip = null, trend }: StatRowProps): React.JSX.Element {
  return (
    <div className="sr" style={sub ? { alignItems: 'flex-start' } : undefined}>
      <span className="sl">
        {label}{tip && <TipIcon text={tip} />}
        {sub && <div style={{ fontSize: 12, color: 'var(--text3)', fontWeight: 400, marginTop: 1 }}>{sub}</div>}
      </span>
      <span className={`sv ${color}`}>
        {trend && <span className="trend-ic">{TREND_SYMBOL[trend]}</span>}{value}
      </span>
    </div>
  )
}

export function Divider(): React.JSX.Element {
  return <hr className="d" />
}
