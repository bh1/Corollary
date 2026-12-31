import React from 'react'
import type { OnNav } from '../../types/index'
import { compareCheckIn } from '../../calc/checkIns'
import { CHECK_INS_TARGET, baselineFor } from '../../state/checkInHistory'
import { useCheckInHistory } from '../../hooks/useCheckInHistory'
import { isTabEnabled } from '../../tabsManifest'
import { fmtMonthYear, fmtDate, onProjection } from './fields'

/** Dashboard's "Last check-in": one line under the hero saying how the latest check-in compares with its baseline.
 *  Not a warning, so never in Needs attention; shown only once a check-in exists. */
export function LastCheckInCard({ onNav }: { onNav: OnNav }): React.JSX.Element | null {
  const { history } = useCheckInHistory()
  const last = history?.checkIns[history.checkIns.length - 1]
  const baseline = history && last ? baselineFor(history, last.date) : null
  if (!last || !baseline) return null
  const { aheadPct } = compareCheckIn(baseline, last)
  if (aheadPct === null) return null
  const even = onProjection(aheadPct)
  const place = even ? 'on' : aheadPct > 0 ? 'ahead of' : 'behind'
  return (
    <div className="sec">
      <div className="ci-line" data-tour="dash-checkin">
        <span className="ci-line-label">Last check-in</span>
        <span className={`ci-line-val${even ? '' : aheadPct > 0 ? ' green' : ' red'}`}>{`${even ? '' : aheadPct > 0 ? '+' : '−'}${Math.abs(aheadPct * 100).toFixed(1)}%`}</span>
        <span className="ci-line-sub">{`${place} the ${fmtMonthYear(baseline.createdAt)} baseline · ${fmtDate(last.date)}`}</span>
        {isTabEnabled('networth') && <button type="button" className="btn-link ci-line-link" onClick={() => onNav('networth', CHECK_INS_TARGET)}>Open check-ins →</button>}
      </div>
    </div>
  )
}
