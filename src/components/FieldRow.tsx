import React, { useState } from 'react'
import { FieldRow as UIFieldRow } from '@corollary/ui'
import type { FieldUnit } from '@corollary/ui'
import { NOT_A_NUMBER, displayValue, tryParseValue } from '../format/index'
import { lookupFieldTip } from '../tabs/inputFields'
import { MAX_LABEL_CHARS } from '../constants/financial'
import { describeInputCheck } from '../state/sanitize'
import type { FireInputs, FireStore, FieldType } from '../types/index'

interface FieldRowProps {
  fieldKey: keyof FireInputs
  inputs: FireInputs
  update: FireStore['update']
  label: string
  type?: FieldType
  tip?: string
  /** Suppress the tooltip, including the FieldDef's own — for a repeat of a field whose tip already shows above. */
  hideTip?: boolean
  error?: string
  per?: 'yr' | 'mo'
  /** Placeholder shown in place of 0, e.g. "No cap". */
  empty?: string
  ariaLabel?: string
}

const UNIT: Record<FieldType, FieldUnit> = {
  num: 'none',
  text: 'none',
  dollar: 'dollar',
  pct: 'percent',
}

export function FieldRow({ label, tip, hideTip, fieldKey, type, inputs, update, error, per, empty, ariaLabel }: FieldRowProps): React.JSX.Element {
  const fieldType: FieldType = type ?? 'num'
  const [note, setNote] = useState<string | null>(null)
  const raw = inputs[fieldKey]
  const displayed = empty && !raw ? '' : String(displayValue(raw as number, fieldType))
  const resolvedTip = hideTip ? undefined : tip ?? lookupFieldTip(fieldKey)

  return (
    <UIFieldRow
      label={label}
      tip={resolvedTip}
      error={error}
      value={displayed}
      unit={UNIT[fieldType]}
      suffix={per && `/${per}`}
      placeholder={empty}
      ariaLabel={ariaLabel}
      inputMode={fieldType === 'num' ? 'numeric' : fieldType === 'dollar' || fieldType === 'pct' ? 'decimal' : undefined}
      maxLength={fieldType === 'text' ? MAX_LABEL_CHARS : undefined}
      note={note ?? undefined}
      onCommit={s => {
        const parsed = tryParseValue(s, fieldType)
        if (parsed === null) {
          setNote(NOT_A_NUMBER)
          return
        }
        setNote(typeof parsed === 'number' ? describeInputCheck(fieldKey, parsed) : null)
        update(fieldKey, parsed as FireInputs[typeof fieldKey])
      }}
    />
  )
}
