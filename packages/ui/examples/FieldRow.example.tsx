import React, { useState } from 'react'
import { FieldRow } from '../src/components/FieldRow'

/** Form fields covering the plain / dollar / percent units, with an error state. */
export function FieldRowForm(): React.JSX.Element {
  const [age, setAge] = useState('42')
  const [spend, setSpend] = useState('72,000')
  const [swr, setSwr] = useState('4.00')

  return (
    <div className="card" style={{ maxWidth: 420 }}>
      <div className="ct">Plan inputs</div>
      <FieldRow label="Current age" value={age} onCommit={setAge} inputMode="numeric" />
      <FieldRow
        label="Annual spend in retirement"
        value={spend}
        unit="dollar"
        inputMode="decimal"
        onCommit={setSpend}
        tip="What you plan to spend per year in retirement, in today's dollars."
      />
      <FieldRow label="Safe withdrawal rate" value={swr} unit="percent" inputMode="decimal" onCommit={setSwr} />
      <FieldRow label="Life expectancy" value="68" onCommit={() => {}} error="Must exceed retirement age" />
    </div>
  )
}
