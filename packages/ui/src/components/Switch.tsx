import React from 'react'
import { useFieldTip } from './useFieldTip'

export interface SwitchProps {
  checked: boolean
  onChange: (next: boolean) => void
  /** The accessible name, when no visible label is pointed at with `labelledBy`. */
  ariaLabel?: string
  labelledBy?: string
  onLabel?: string
  offLabel?: string
  /** What the info icon beside the label says. Describes the switch, and F1 or Alt+Down shows it. */
  tip?: string
}

/** The label-less switch behind ToggleRow, with its state written beside it. */
export function Switch({ checked, onChange, ariaLabel, labelledBy, onLabel = 'Yes', offLabel = 'No', tip }: SwitchProps): React.JSX.Element {
  const fieldTip = useFieldTip(tip)
  function toggle() {
    onChange(!checked)
  }

  return (
    <>
      <div
        role="switch"
        aria-label={ariaLabel}
        aria-labelledby={labelledBy}
        aria-checked={checked}
        tabIndex={0}
        onClick={toggle}
        {...fieldTip.control}
        onKeyDown={e => {
          fieldTip.control.onKeyDown(e)
          if (e.key === ' ' || e.key === 'Enter') toggle()
        }}
        style={{ display: 'flex', alignItems: 'center', gap: 8, justifyContent: 'flex-end', cursor: 'pointer' }}
      >
        <span style={{ fontSize: '0.8rem', color: 'var(--text3)', minWidth: 24, textAlign: 'right' }}>
          {checked ? onLabel : offLabel}
        </span>
        <div style={{
          width: 36,
          height: 20,
          borderRadius: 10,
          background: checked ? 'var(--accent, #e8a53f)' : 'var(--border, #333)',
          position: 'relative',
          transition: 'background 0.15s',
          flexShrink: 0,
        }}>
          <div style={{
            position: 'absolute',
            top: 2,
            left: checked ? 18 : 2,
            width: 16,
            height: 16,
            borderRadius: '50%',
            background: '#fff',
            transition: 'left 0.15s',
          }} />
        </div>
      </div>
      {fieldTip.node}
    </>
  )
}
