import React from 'react'
import { TipIcon } from './Tooltip'

const TREND_SYMBOL = { up: '↑', down: '↓', neutral: '~' }

export interface KPIProps {
  label: string
  value: React.ReactNode
  sub?: React.ReactNode
  color?: string
  progress?: number | null
  tip?: string | null
  trend?: keyof typeof TREND_SYMBOL
}

export function KPI({ label, value, sub, color = '', progress = null, tip = null, trend }: KPIProps): React.JSX.Element {
  return (
    <div className="kpi">
      <div className="kl">{label}{tip && <TipIcon text={tip} />}</div>
      <div className={`kv ${color}`}>
        {trend && <span className="trend-ic">{TREND_SYMBOL[trend]}</span>}{value}
      </div>
      {sub && <div className="ks">{sub}</div>}
      {progress != null && (
        <div className="pb">
          <div className="pf" style={{ width: `${Math.min(progress, 100)}%` }} />
        </div>
      )}
    </div>
  )
}
