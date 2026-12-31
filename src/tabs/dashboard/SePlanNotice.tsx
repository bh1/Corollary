import React from 'react'
import { useInputsStore } from '../../state/store'
import { inputsPath } from '../inputs/sections'

const TITLE = 'Self-employment contributions changed'

export function SePlanNotice(): React.JSX.Element | null {
  const show = useInputsStore(s => s.sePlanNotice)
  const dismiss = useInputsStore(s => s.dismissSePlanNotice)
  if (!show) return null
  return (
    <div className="figure-update" role="region" aria-label={TITLE}>
      <div className="figure-update-head">
        <div className="figure-update-title">{TITLE}</div>
        <button type="button" className="figure-update-dismiss" onClick={dismiss}>Dismiss</button>
      </div>
      <div className="figure-update-state">
        Your plan has self-employment earnings but no retirement plan for them. Earlier versions added about 20% of those earnings to a Solo 401(k) every year. That contribution is gone from this plan and your saved scenarios. If you do contribute, enter the plan&rsquo;s deferral in {inputsPath('self-employed-plans')} or its balance in {inputsPath('balances')}.
      </div>
    </div>
  )
}
