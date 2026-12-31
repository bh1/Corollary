import React, { useId } from 'react'
import { TipIcon } from './Tooltip'
import { FieldInput } from './FieldInput'

export type FieldUnit = 'none' | 'dollar' | 'percent'

export interface FieldRowProps {
  label: string
  /** Display string shown in the input (already formatted by the caller). */
  value: string
  /** Called with the raw string on blur or Enter; the caller parses/stores it. */
  onCommit: (raw: string) => void
  /** Adds a $ prefix or % suffix and the matching styling. */
  unit?: FieldUnit
  tip?: string
  error?: string
  inputMode?: React.HTMLAttributes<HTMLInputElement>['inputMode']
  /** Longest text the input accepts. */
  maxLength?: number
  /** A short line shown under the row, e.g. that a typed value was held to a limit. */
  note?: string
  placeholder?: string
  /** A unit shown after a dollar input, e.g. "/yr". */
  suffix?: string
  /** Names the input for assistive tech when the visible label alone is ambiguous, e.g. one column per person. */
  ariaLabel?: string
}

export function FieldRow({ label, value, onCommit, unit = 'none', tip, error, inputMode, maxLength, note, placeholder, suffix, ariaLabel }: FieldRowProps): React.JSX.Element {
  const inputId = useId()
  return (
    <>
      <div className="fr">
        <label htmlFor={inputId}>{label}{tip && <TipIcon text={tip} inField />}</label>
        <FieldInput id={inputId} value={value} onCommit={onCommit} unit={unit} error={!!error} inputMode={inputMode} maxLength={maxLength} placeholder={placeholder} suffix={suffix} ariaLabel={ariaLabel} tip={tip} />
      </div>
      {note && <div className="fr-note" role="status">{note}</div>}
    </>
  )
}
