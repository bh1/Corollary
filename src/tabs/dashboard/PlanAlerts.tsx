import React from 'react'
import type { OnNav } from '../../types/index'
import type { AlertCommand, PlanWarning } from '../../utils/planWarnings'

export function PlanAlerts({ alerts, onNav, onCommand, title = 'Needs attention' }: {
  alerts: PlanWarning[]
  onNav: OnNav
  onCommand?: (command: AlertCommand) => void
  title?: string
}): React.JSX.Element | null {
  if (alerts.length === 0) return null
  return (
    <div className="plan-alerts" role="region" aria-label={title}>
      <div className="plan-alerts-title">{title}</div>
      {alerts.map((a, i) => (
        <div key={i} className="plan-alert">
          <span className="plan-alert-icon" aria-hidden="true">⚠</span>
          <div className="plan-alert-body">
            <div className="plan-alert-msg">{a.message}</div>
            {a.action && (
              <button className="plan-alert-action" onClick={() => a.action!.tab && onNav(a.action!.tab, a.action!.section, a.action!.field)}>
                {a.action.label}
              </button>
            )}
            {a.command && onCommand && (
              <button className="plan-alert-action" onClick={() => onCommand(a.command!.run)}>
                {a.command.label}
              </button>
            )}
          </div>
        </div>
      ))}
    </div>
  )
}
