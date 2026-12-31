import React, { useState } from 'react'
import { FieldControl, LedgerRow, SelectControl } from '../tabs/inputs/ledger/LedgerRow'
import { withPersonNames } from '../tabs/inputs/shared'
import { acaStateCodeOf } from '../calc/engine'
import { isMedicaidExpansionState } from '../constants/acaMedicaidExpansion'
import { STATE_INCOME_TAX_TABLE, STATE_TAX_TABLE_YEAR } from '../constants/stateIncomeTax'
import { isStateTaxSnapshot, materializeStateSnapshot, needsDiscardConfirm, planStateTaxChange, selectedStateCode, settlePendingStateTaxChange, type StateTaxChangeDecision } from '../state/stateTaxSnapshot'
import { STATE_MOVE_AGE_FIELD, STATE_MOVE_SELECTION_FIELD, STATE_TAX_RATE_FIELD, STATE_TAX_SELECTION_FIELD, type FieldDef } from '../tabs/inputFields'
import type { FireInputs, FireStore, StateCode } from '../types/index'

interface StateTaxSelectProps {
  inputs: FireInputs
  update: FireStore['update']
}

const STATE_OPTIONS = (Object.entries(STATE_INCOME_TAX_TABLE) as [StateCode, (typeof STATE_INCOME_TAX_TABLE)[StateCode]][])
  .map(([code, row]) => ({ code, name: row.name }))
  .sort((a, b) => a.name.localeCompare(b.name))

export function StateTaxSelect({ inputs, update }: StateTaxSelectProps): React.JSX.Element {
  const selection = inputs.stateTaxSelection
  const code = selectedStateCode(selection)
  const row = code ? STATE_INCOME_TAX_TABLE[code] : null
  const value = code ?? (selection === 'custom' ? 'custom' : '')

  const [pending, setPending] = useState<string | null>(null)
  const confirming = pending !== null && row !== null && needsDiscardConfirm(selection)

  function pick(chosen: NonNullable<FireInputs['stateTaxSelection']>) {
    update('stateTaxSelection', chosen)
    const next = acaStateCodeOf({ ...inputs, stateTaxSelection: chosen })
    if (next && next !== acaStateCodeOf(inputs)) update('acaStateExpanded', isMedicaidExpansionState(next) ? 1 : 0)
  }

  function onChange(next: string) {
    const plan = planStateTaxChange(selection, next)
    if (!plan) return
    if (plan.confirm) setPending(next)
    else pick(plan.selection)
  }

  function settle(decision: StateTaxChangeDecision) {
    const chosen = pending === null ? null : settlePendingStateTaxChange(selection, pending, decision)
    setPending(null)
    if (chosen) pick(chosen)
  }

  return (
    <>
      <LedgerRow label={STATE_TAX_SELECTION_FIELD.label} tip={STATE_TAX_SELECTION_FIELD.tip} inputs={inputs} cells={[{
        at: 'all',
        field: 'stateTaxSelection',
        node: (
          <>
            <SelectControl id="state-tax-select" value={value} ariaLabel={STATE_TAX_SELECTION_FIELD.label} tip={STATE_TAX_SELECTION_FIELD.tip} onChange={onChange}>
              <option value="" disabled>Choose your state…</option>
              {STATE_OPTIONS.map(o => <option key={o.code} value={o.code}>{o.name}</option>)}
              <option value="custom">Custom flat rate</option>
            </SelectControl>
            {confirming && row && <StateTaxDiscardNotice stateName={row.name} target={pending === 'custom' ? 'a custom flat rate' : STATE_INCOME_TAX_TABLE[pending as StateCode].name} onSettle={settle} />}
            {row?.unverified && (
              <div className="lg-cell-note">{`Unverified: at least one ${row.name} figure couldn't be confirmed against a source. Check it against the state's revenue department.`}</div>
            )}
            {row && row.taxYear !== STATE_TAX_TABLE_YEAR && (
              <div className="lg-cell-note">{`${row.name}'s figures in the bundled table are ${row.taxYear} figures — its ${STATE_TAX_TABLE_YEAR} update isn't published in the source table yet.`}</div>
            )}
          </>
        ),
      }]} />
      {!isStateTaxSnapshot(selection) && <FieldLedgerRow def={STATE_TAX_RATE_FIELD} fieldKey="stateTaxRate" inputs={inputs} update={update} />}
    </>
  )
}

/** One of the picker's own number fields, as a household row under it. */
function FieldLedgerRow({ def, fieldKey, inputs, update }: { def: FieldDef; fieldKey: 'stateTaxRate' | 'stateMoveAge' } & StateTaxSelectProps): React.JSX.Element {
  const label = withPersonNames(def.label, inputs)
  const tip = withPersonNames(def.tip ?? '', inputs)
  return (
    <LedgerRow label={label} tip={tip} level="sub" inputs={inputs} cells={[{
      at: 'all', field: fieldKey, node: <FieldControl fieldKey={fieldKey} type={def.type} tip={tip} ariaLabel={label} inputs={inputs} update={update} />,
    }]} />
  )
}

/** The planned move: a state (or none) and the primary's age in the first moved year. */
export function StateMoveSelect({ inputs, update }: StateTaxSelectProps): React.JSX.Element {
  const code = selectedStateCode(inputs.stateMoveSelection)
  return (
    <>
      <LedgerRow label={STATE_MOVE_SELECTION_FIELD.label} tip={STATE_MOVE_SELECTION_FIELD.tip} inputs={inputs} cells={[{
        at: 'all',
        field: 'stateMoveSelection',
        node: (
          <SelectControl id="state-move-select" value={code ?? ''} ariaLabel={STATE_MOVE_SELECTION_FIELD.label} tip={STATE_MOVE_SELECTION_FIELD.tip}
            onChange={next => update('stateMoveSelection', next ? materializeStateSnapshot(next as StateCode) : null)}>
            <option value="">No move</option>
            {STATE_OPTIONS.map(o => <option key={o.code} value={o.code}>{o.name}</option>)}
          </SelectControl>
        ),
      }]} />
      <FieldLedgerRow def={STATE_MOVE_AGE_FIELD} fieldKey="stateMoveAge" inputs={inputs} update={update} />
    </>
  )
}

export function StateTaxDiscardNotice({ stateName, target, onSettle }: {
  stateName: string
  target: string
  onSettle: (decision: StateTaxChangeDecision) => void
}): React.JSX.Element {
  return (
    <div className="note" role="alert">
      <div>{`Discard your edits to ${stateName}? Switching to ${target} replaces them, and they can't be recovered.`}</div>
      <div style={{ display: 'flex', gap: 8, marginTop: 6 }}>
        <button type="button" className="btn sm" onClick={() => onSettle('discard')}>Discard</button>
        <button type="button" className="btn sm primary" onClick={() => onSettle('keep')}>Keep</button>
      </div>
    </div>
  )
}
