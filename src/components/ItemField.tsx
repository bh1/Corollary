import React, { useState } from 'react'
import { FieldRow as UIFieldRow, ToggleRow as UIToggleRow } from '@corollary/ui'
import type { FieldUnit } from '@corollary/ui'
import { NOT_A_NUMBER, displayValue, tryParseValue } from '../format/index'
import { MAX_LABEL_CHARS } from '../constants/financial'
import { describeShareCheck, holdShare } from '../state/sanitize'
import type { FieldType, BoolNum } from '../types/index'

const UNIT: Record<FieldType, FieldUnit> = {
  num: 'none',
  text: 'none',
  dollar: 'dollar',
  pct: 'percent',
}

/** The input props and the note of a value that does not live at a `FireInputs` key. Every percentage among them is a
 *  share, held to 0–100%. */
export function useItemInput(value: string | number, type: FieldType, onChange: (next: string | number) => void) {
  const [note, setNote] = useState<string | null>(null)
  return {
    note,
    input: {
      value: String(displayValue(value, type)),
      unit: UNIT[type],
      inputMode: type === 'num' ? 'numeric' as const : type === 'dollar' || type === 'pct' ? 'decimal' as const : undefined,
      maxLength: type === 'text' ? MAX_LABEL_CHARS : undefined,
      onCommit: (s: string) => {
        const parsed = tryParseValue(s, type)
        const share = type === 'pct' && typeof parsed === 'number'
        setNote(parsed === null ? NOT_A_NUMBER : share ? describeShareCheck(parsed) : null)
        if (parsed !== null) onChange(share ? holdShare(parsed) : parsed)
      },
    },
  }
}

/** A field row for a value held by a window rather than at a `FireInputs` key. */
export function ItemField({ label, value, type, onChange, tip }: {
  label: string
  value: string | number
  type: FieldType
  onChange: (next: string | number) => void
  tip?: string
}): React.JSX.Element {
  const { note, input } = useItemInput(value, type, onChange)
  return <UIFieldRow label={label} tip={tip} note={note ?? undefined} {...input} />
}

/** The same for a yes-or-no value. */
export function ItemToggle({ label, checked, onChange, onLabel, offLabel }: {
  label: string
  checked: BoolNum
  onChange: (next: BoolNum) => void
  onLabel?: string
  offLabel?: string
}): React.JSX.Element {
  return (
    <UIToggleRow
      label={label}
      checked={checked === 1}
      onChange={next => onChange(next ? 1 : 0)}
      onLabel={onLabel}
      offLabel={offLabel}
    />
  )
}
