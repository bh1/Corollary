import React, { useId } from 'react'
import { Switch } from './Switch'
import { TipIcon } from './Tooltip'

export interface ToggleRowProps {
  label: string
  checked: boolean
  onChange: (next: boolean) => void
  onLabel?: string
  offLabel?: string
  tip?: string
}

export function ToggleRow({ label, checked, onChange, onLabel, offLabel, tip }: ToggleRowProps): React.JSX.Element {
  const labelId = useId()

  return (
    <div className="fr" style={{ alignItems: 'center' }}>
      <label id={labelId} style={{ cursor: 'default' }}>{label}{tip && <TipIcon text={tip} inField />}</label>
      <Switch checked={checked} onChange={onChange} labelledBy={labelId} onLabel={onLabel} offLabel={offLabel} tip={tip} />
    </div>
  )
}
