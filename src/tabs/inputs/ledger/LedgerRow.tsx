import React, { useState } from 'react'
import { FieldInput, Switch } from '@corollary/ui'
import type { FieldUnit } from '@corollary/ui'
import { TipIcon, useFieldTip } from '../../../components/Tooltip'
import { NOT_A_NUMBER, displayValue, tryParseValue } from '../../../format/index'
import { seppIsOn, taggedPerson } from '../../../calc/tax'
import { MAX_LABEL_CHARS } from '../../../constants/financial'
import { describeInputCheck } from '../../../state/sanitize'
import type { FieldType, FireInputs, FireStore } from '../../../types/index'
import { enabledPersons, type InputKey, type PersonPrefix } from '../sections'
import { personName } from '../shared'
import { toAnnual, toMonthly } from '../../../utils/monthly'

const UNIT: Record<FieldType, FieldUnit> = { num: 'none', text: 'none', dollar: 'dollar', pct: 'percent' }

/** Whose column a cell sits in: one person's, or the household's across every column. */
export type Column = PersonPrefix | 'all'

/** `head` names a group of rows and `sub` belongs to the row or switch above it; `calc` is worked out by the app, so it holds text and no control. */
export type RowLevel = 'head' | 'sub' | 'calc'

export interface LedgerCell {
  at: Column
  /** The input the cell edits, which is how `flashInputsField` finds it. */
  field?: InputKey
  /** Which entry of the list at `field`, when the cell holds one. */
  entry?: number
  node: React.ReactNode
}

export const planPersons = (inputs: FireInputs): readonly PersonPrefix[] => enabledPersons(Number(inputs.p2Enabled) !== 0)

/** The accessible name of a control: the row's label alone doesn't say whose column it is in. */
export const cellName = (label: string, at: Column, inputs: FireInputs): string => (at === 'all' ? label : `${label}, ${personName(inputs, at)}`)

export interface FieldCellProps {
  fieldKey: InputKey
  /** Accessible name; the row label alone doesn't say whose cell this is. */
  ariaLabel: string
  error?: string
  /** The yearly input, shown and typed by the month. */
  monthly?: boolean
  type: FieldType
  per?: 'yr' | 'mo'
  empty?: string
  tip?: string
  inputs: FireInputs
  update: FireStore['update']
}

/** One input bound to a FireInputs key: parses on blur like FieldRow and shows the held-to-limit note. */
export function FieldControl({ fieldKey, type, inputs, update, ariaLabel, error, monthly, per, empty, tip }: FieldCellProps): React.JSX.Element {
  const [note, setNote] = useState<string | null>(null)
  return (
    <>
      <FieldInput
        ariaLabel={ariaLabel}
        tip={tip}
        value={empty && !inputs[fieldKey] ? '' : String(displayValue(monthly ? toMonthly(inputs[fieldKey] as number) : inputs[fieldKey] as number, type))}
        placeholder={empty}
        suffix={per && `/${per}`}
        unit={UNIT[type]}
        error={!!error}
        inputMode={type === 'num' ? 'numeric' : type === 'text' ? undefined : 'decimal'}
        maxLength={type === 'text' ? MAX_LABEL_CHARS : undefined}
        onCommit={s => {
          const typed = tryParseValue(s, type)
          const parsed = monthly && typeof typed === 'number' ? toAnnual(typed) : typed
          if (parsed === null) {
            setNote(NOT_A_NUMBER)
            return
          }
          setNote(typeof parsed === 'number' ? describeInputCheck(fieldKey, parsed) : null)
          update(fieldKey, parsed as FireInputs[typeof fieldKey])
        }}
      />
      {error && <span className="lg-cell-error">{error}</span>}
      {note && <div className="fr-note" role="status">{note}</div>}
    </>
  )
}

/** The same input in a cell of its own, for a layout that isn't the ledger's grid. */
export function FieldCell(props: FieldCellProps): React.JSX.Element {
  return <div className="lg-cell" data-field={props.fieldKey}><FieldControl {...props} /></div>
}

export function SelectControl({ id, value, ariaLabel, tip, onChange, children }: {
  id?: string
  value: string
  ariaLabel: string
  tip?: string
  onChange: (next: string) => void
  children: React.ReactNode
}): React.JSX.Element {
  const fieldTip = useFieldTip(tip)
  return (
    <>
      <select id={id} className="lg-select" value={value} aria-label={ariaLabel} onChange={e => onChange(e.target.value)} {...fieldTip.control}>{children}</select>
      {fieldTip.node}
    </>
  )
}

export function SwitchControl({ fieldKey, inputs, update, ariaLabel, tip }: {
  fieldKey: InputKey
  inputs: FireInputs
  update: FireStore['update']
  ariaLabel: string
  tip?: string
}): React.JSX.Element {
  const sepp = fieldKey === 'sepp72tEnabled'
  return <Switch checked={sepp ? seppIsOn(inputs) : Number(inputs[fieldKey]) === 1} ariaLabel={ariaLabel} tip={tip} onChange={next => {
    // On a solo plan the stored owner can still be the partner, whose series does not run.
    if (sepp && next) update('sepp72tPerson', taggedPerson(inputs.p2Enabled !== 0, inputs.sepp72tPerson))
    update(fieldKey, (next ? 1 : 0) as FireInputs[typeof fieldKey])
  }} />
}

// The only place the columns get their widths, so every row of every section lines up.
export const gridColumns = (columns: number): React.CSSProperties => ({ gridTemplateColumns: `minmax(0, 1fr) repeat(${columns}, clamp(136px, 26%, 200px))` })

/**
 * One row of the inputs table: its label once, then a cell in each person's column, or the household's one cell across
 * them all. A person the row has no cell for gets a dash, so the other's value never changes column.
 */
export function LedgerRow({ label, tip, level, inputs, cells, row, add }: {
  label: string
  tip?: string
  level?: RowLevel
  inputs: FireInputs
  cells: LedgerCell[]
  /** The place in its list of the entry this row starts. */
  row?: number
  /** Marks the row that adds to a list. */
  add?: boolean
}): React.JSX.Element {
  const persons = planPersons(inputs)
  const shared = cells.find(c => c.at === 'all')
  return (
    <div className={`lg-row${level ? ` lg-row-${level}` : ''}`} style={gridColumns(persons.length)} data-row={row} data-add={add ? '' : undefined}>
      <div className="lg-label">{label}{tip && <TipIcon text={tip} inField />}</div>
      {shared
        ? <div className={`lg-cell${persons.length > 1 ? ' lg-cell-all' : ''}`} data-column="all" data-field={shared.field} data-entry={shared.entry}>{shared.node}</div>
        : persons.map(p => {
          const cell = cells.find(c => c.at === p)
          return cell
            ? <div key={p} className="lg-cell" data-column={p} data-field={cell.field} data-entry={cell.entry}>{cell.node}</div>
            : <div key={p} className="lg-cell" data-column={p} aria-hidden="true"><span className="lg-dash">—</span></div>
        })}
    </div>
  )
}

/** A row of figures the app works out, in the same columns as the inputs they come from. */
export function LedgerTextRow({ label, tip, inputs, cells }: {
  label: string
  tip?: string
  inputs: FireInputs
  cells: { at: Column; text: React.ReactNode }[]
}): React.JSX.Element {
  return <LedgerRow label={label} tip={tip} level="calc" inputs={inputs} cells={cells.map(c => ({ at: c.at, node: <span className="lg-text">{c.text}</span> }))} />
}

/** Each person's name over their column, with an optional heading for the labels. */
export function LedgerNames({ inputs, children }: { inputs: FireInputs; children?: React.ReactNode }): React.JSX.Element {
  const persons = planPersons(inputs)
  return (
    <div className="lg-names" style={gridColumns(persons.length)}>
      <div className="lg-names-item">{children}</div>
      {persons.map(p => <span key={p} className="lg-name"><span className={`lg-dot ${p}`} aria-hidden="true" />{personName(inputs, p)}</span>)}
    </div>
  )
}
