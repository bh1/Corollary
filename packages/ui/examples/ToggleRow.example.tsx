import React, { useState } from 'react'
import { ToggleRow } from '../src/components/ToggleRow'

/** Toggle switches with default and custom on/off labels. */
export function ToggleRowForm(): React.JSX.Element {
  const [invest, setInvest] = useState(true)
  const [expanded, setExpanded] = useState(false)

  return (
    <div className="card" style={{ maxWidth: 420 }}>
      <div className="ct">Account options</div>
      <ToggleRow label="Invest HSA balance long-term?" checked={invest} onChange={setInvest} onLabel="Invest" offLabel="Spend" />
      <ToggleRow label="State with expanded Medicaid?" checked={expanded} onChange={setExpanded} />
    </div>
  )
}
