import React, { useEffect, useId, useState } from 'react'
import { flushSync } from 'react-dom'
import { registerDraft } from '../drafts'
import { useFieldTip } from './useFieldTip'
import { useNumberSelection } from './useNumberSelection'
import type { FieldUnit } from './FieldRow'

export interface FieldInputProps {
  /** Display string shown in the input (already formatted by the caller). */
  value: string
  /** Called with the raw string on blur or Enter; the caller parses/stores it. */
  onCommit: (raw: string) => void
  unit?: FieldUnit
  error?: boolean
  inputMode?: React.HTMLAttributes<HTMLInputElement>['inputMode']
  maxLength?: number
  id?: string
  ariaLabel?: string
  /** Text shown while the input is empty. */
  placeholder?: string
  /** A unit shown after the input, e.g. "/yr". */
  suffix?: string
  /** What the info icon beside the field says. Describes the input, and F1 or Alt+Down shows it. */
  tip?: string
}

/**
 * The label-less editable input behind FieldRow: draft text while typing, commit on blur or Enter, or when the window
 * goes away. Escape drops the draft. A number (told by its inputMode) is selected whole on focus and after Enter.
 */
export function FieldInput({ value, onCommit, unit = 'none', error, inputMode, maxLength, id, ariaLabel, placeholder, suffix, tip }: FieldInputProps): React.JSX.Element {
  const [draft, setDraft] = useState<string | null>(null)
  const autoId = useId()
  const isNumber = inputMode === 'numeric' || inputMode === 'decimal'
  const selection = useNumberSelection(isNumber)
  const fieldTip = useFieldTip(tip)
  const edited = draft !== null && draft !== value

  function commit() {
    if (edited) onCommit(draft)
    setDraft(null)
  }

  useEffect(() => { if (edited) return registerDraft(commit) })

  function onKeyDown(e: React.KeyboardEvent<HTMLInputElement>) {
    if (e.nativeEvent.isComposing) return
    fieldTip.control.onKeyDown(e)
    if (e.isDefaultPrevented()) return
    const el = e.currentTarget
    if (e.key === 'Enter') {
      flushSync(commit)
      if (isNumber) el.select()
    } else if (e.key === 'Escape' && edited) {
      // The dialog around the field also closes on Escape; while an edit is open the key belongs to the edit.
      e.preventDefault()
      e.stopPropagation()
      flushSync(() => setDraft(null))
      if (isNumber) el.select()
    }
  }

  const inputEl = (
    <input
      id={id ?? autoId}
      aria-label={ariaLabel}
      aria-describedby={fieldTip.control['aria-describedby']}
      data-confirms=""
      className={`editable${error ? ' fr-error' : ''}`}
      type="text"
      inputMode={inputMode}
      maxLength={maxLength}
      placeholder={placeholder}
      value={draft !== null ? draft : value}
      onChange={e => setDraft(e.target.value)}
      {...selection}
      onBlur={() => { fieldTip.control.onBlur(); commit() }}
      onKeyDown={onKeyDown}
    />
  )

  if (unit === 'percent') {
    return (
      <div className="fr-unit-wrap">
        {inputEl}
        <span className="fr-unit fr-unit-suffix">%</span>
        {fieldTip.node}
      </div>
    )
  }
  if (unit === 'dollar') {
    return (
      <div className="fr-unit-wrap">
        <span className="fr-unit fr-unit-prefix">$</span>
        {inputEl}
        {suffix && <span className="fr-unit fr-unit-suffix">{suffix}</span>}
        {fieldTip.node}
      </div>
    )
  }
  return <>{inputEl}{fieldTip.node}</>
}
