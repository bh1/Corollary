import type { FireInputs, StateCode, StateSchedule, StateTaxFigures, StateTaxSnapshot } from '../types/index'
import { STATE_INCOME_TAX_TABLE, STATE_TAX_TABLE_YEAR, type StateTaxRow } from '../constants/stateIncomeTax'
import { isStateTaxSnapshot } from '../calc/tax'
import { fmtPct } from '../format/index'

export { isStateTaxSnapshot }

type StateTaxSelection = StateTaxSnapshot | 'custom' | null | undefined

type StateTaxTable = Record<StateCode, Pick<StateTaxRow, 'figures'>>

const cloneSchedule = (s: StateSchedule): StateSchedule => ({
  ...s,
  brackets: s.brackets.map(b => ({ ...b })),
  ...(s.deductionPhaseOut && { deductionPhaseOut: { ...s.deductionPhaseOut } }),
  ...(s.creditPhaseOut && { creditPhaseOut: { ...s.creditPhaseOut } }),
  ...(s.federalTaxSubtraction && { federalTaxSubtraction: { ...s.federalTaxSubtraction } }),
  ...(s.socialSecurityCredit && { socialSecurityCredit: { ...s.socialSecurityCredit } }),
})

const cloneFigures = (f: StateTaxFigures): StateTaxFigures => ({
  mfj: cloneSchedule(f.mfj),
  single: cloneSchedule(f.single),
  usesFederalStdDeduction: f.usesFederalStdDeduction,
  taxesSocialSecurity: f.taxesSocialSecurity,
  ...(f.retirementExclusion && { retirementExclusion: { ...f.retirementExclusion } }),
})

// undefined reaches callers on the first launch after upgrade (persisted inputs predate the field).
// A code the bundled table doesn't know (a hand-edited file) reads as no state, so no caller indexes the table with it.
export function selectedStateCode(sel: StateTaxSelection): StateCode | null {
  return isStateTaxSnapshot(sel) && Object.prototype.hasOwnProperty.call(STATE_INCOME_TAX_TABLE, sel.state) ? sel.state : null
}

export function materializeStateSnapshot(
  code: StateCode,
  table: StateTaxTable = STATE_INCOME_TAX_TABLE,
  tableYear: number = STATE_TAX_TABLE_YEAR,
): StateTaxSnapshot {
  const figures = table[code].figures
  return { state: code, tableYear, figures: cloneFigures(figures), base: cloneFigures(figures) }
}

export function selectState(
  current: StateTaxSelection,
  code: StateCode,
  table: StateTaxTable = STATE_INCOME_TAX_TABLE,
  tableYear: number = STATE_TAX_TABLE_YEAR,
): StateTaxSnapshot {
  if (isStateTaxSnapshot(current) && current.state === code) return current
  return materializeStateSnapshot(code, table, tableYear)
}

// Loose on purpose: a strict `=== null` would let `undefined` (first launch after upgrade) through.
export function isStateTaxChosen(sel: StateTaxSelection): boolean {
  return isStateTaxSnapshot(sel) || sel === 'custom'
}

export function selectCustom(): 'custom' {
  return 'custom'
}

export function needsDiscardConfirm(current: StateTaxSelection): boolean {
  return isStateTaxEdited(current)
}

export type StateTaxChangeDecision = 'discard' | 'keep'

/** `next` is the selector's raw value: a state code or 'custom'. Anything else (the disabled placeholder) is no change. */
export function planStateTaxChange(
  current: StateTaxSelection,
  next: string,
  table: StateTaxTable = STATE_INCOME_TAX_TABLE,
  tableYear: number = STATE_TAX_TABLE_YEAR,
): { selection: StateTaxSnapshot | 'custom'; confirm: boolean } | null {
  if (next === 'custom') return { selection: selectCustom(), confirm: needsDiscardConfirm(current) }
  if (!(next in table)) return null
  const code = next as StateCode
  const selection = selectState(current, code, table, tableYear)
  return { selection, confirm: selection !== current && needsDiscardConfirm(current) }
}

/** Returns the selection to write, or null when the user kept their edits and nothing should change. */
export function settlePendingStateTaxChange(
  current: StateTaxSelection,
  next: string,
  decision: StateTaxChangeDecision,
  table: StateTaxTable = STATE_INCOME_TAX_TABLE,
  tableYear: number = STATE_TAX_TABLE_YEAR,
): StateTaxSnapshot | 'custom' | null {
  if (decision === 'keep') return null
  return planStateTaxChange(current, next, table, tableYear)?.selection ?? null
}

export type StateTaxFilingStatus = 'mfj' | 'single'

export type StateTaxFigureTarget =
  | { kind: 'rate'; index: number }
  | { kind: 'over'; index: number }
  | { kind: 'deduction' }

// undefined is a real runtime value, so callers pass whatever the store holds and always get
// back something safe to write.
const asSelection = (sel: StateTaxSelection): StateTaxSnapshot | 'custom' | null => sel ?? null

export function restoreBundledState(
  current: StateTaxSelection,
  table: StateTaxTable = STATE_INCOME_TAX_TABLE,
  tableYear: number = STATE_TAX_TABLE_YEAR,
): StateTaxSnapshot | 'custom' | null {
  if (!isStateTaxSnapshot(current) || !Object.prototype.hasOwnProperty.call(table, current.state)) return asSelection(current)
  return materializeStateSnapshot(current.state, table, tableYear)
}

export function isStateTaxStale(sel: StateTaxSelection, tableYear: number = STATE_TAX_TABLE_YEAR): boolean {
  return isStateTaxSnapshot(sel) && sel.tableYear < tableYear
}

const schedulesEqual = (a: StateSchedule, b: StateSchedule): boolean =>
  a.deduction === b.deduction &&
  a.deductionPhaseOut?.over === b.deductionPhaseOut?.over &&
  a.deductionPhaseOut?.rate === b.deductionPhaseOut?.rate &&
  a.deductionPhaseOut?.floor === b.deductionPhaseOut?.floor &&
  (a.credit ?? 0) === (b.credit ?? 0) &&
  a.creditAgiCap === b.creditAgiCap &&
  a.creditPhaseOut?.over === b.creditPhaseOut?.over &&
  a.creditPhaseOut?.rate === b.creditPhaseOut?.rate &&
  a.federalTaxSubtraction?.cap === b.federalTaxSubtraction?.cap &&
  a.federalTaxSubtraction?.phaseOutOver === b.federalTaxSubtraction?.phaseOutOver &&
  a.federalTaxSubtraction?.stepWidth === b.federalTaxSubtraction?.stepWidth &&
  a.socialSecurityCredit?.phaseOutOver === b.socialSecurityCredit?.phaseOutOver &&
  a.socialSecurityCredit?.phaseOutRate === b.socialSecurityCredit?.phaseOutRate &&
  a.brackets.length === b.brackets.length &&
  a.brackets.every((br, i) => br.over === b.brackets[i]!.over && br.rate === b.brackets[i]!.rate)

const figuresEqual = (a: StateTaxFigures, b: StateTaxFigures): boolean =>
  a.usesFederalStdDeduction === b.usesFederalStdDeduction &&
  a.taxesSocialSecurity === b.taxesSocialSecurity &&
  a.retirementExclusion?.minAge === b.retirementExclusion?.minAge &&
  a.retirementExclusion?.perPerson === b.retirementExclusion?.perPerson &&
  schedulesEqual(a.mfj, b.mfj) &&
  schedulesEqual(a.single, b.single)

export function isStateTaxEdited(sel: StateTaxSelection): boolean {
  return isStateTaxSnapshot(sel) && !figuresEqual(sel.figures, sel.base)
}

// A stale snapshot is only ever advanced here: an edited one keeps its figures but is re-stamped
// and re-based on the current bundle, so it stays "edited" against the new bundled numbers.
export function adoptBundledYear(
  current: StateTaxSelection,
  table: StateTaxTable = STATE_INCOME_TAX_TABLE,
  tableYear: number = STATE_TAX_TABLE_YEAR,
): StateTaxSnapshot | 'custom' | null {
  if (!isStateTaxSnapshot(current) || !Object.prototype.hasOwnProperty.call(table, current.state)) return asSelection(current)
  if (!isStateTaxStale(current, tableYear)) return current
  if (!isStateTaxEdited(current)) return materializeStateSnapshot(current.state, table, tableYear)
  return { ...current, tableYear, base: cloneFigures(table[current.state].figures) }
}

const toFiniteNumber = (raw: number | string | null | undefined): number | null => {
  if (typeof raw === 'string') {
    if (raw.trim() === '') return null
    raw = Number(raw)
  }
  return typeof raw === 'number' && Number.isFinite(raw) ? raw : null
}

/**
 * Rates are fractions (0.093, not 9.3). A rejected edit returns `current` itself, so callers
 * can skip the write with a reference check and show their own reason next to the input.
 */
export function editStateTaxFigure(
  current: StateTaxSelection,
  status: StateTaxFilingStatus,
  target: StateTaxFigureTarget,
  raw: number | string | null | undefined,
): StateTaxSnapshot | 'custom' | null {
  if (!isStateTaxSnapshot(current)) return asSelection(current)
  const value = toFiniteNumber(raw)
  if (value === null) return current
  const schedule = current.figures[status]

  let next: StateTaxFigures[typeof status]
  if (target.kind === 'deduction') {
    if (value < 0) return current
    if (value === schedule.deduction) return current
    next = { ...schedule, deduction: value }
  } else {
    const bracket = schedule.brackets[target.index]
    if (!bracket) return current
    if (target.kind === 'rate') {
      if (value < 0 || value >= 1) return current
      if (value === bracket.rate) return current
    } else {
      if (value < 0) return current
      const prev = schedule.brackets[target.index - 1]
      const following = schedule.brackets[target.index + 1]
      if (prev && value <= prev.over) return current
      if (following && value >= following.over) return current
      if (value === bracket.over) return current
    }
    next = {
      ...schedule,
      brackets: schedule.brackets.map((b, i) => (i === target.index ? { ...b, [target.kind]: value } : b)),
    }
  }
  return { ...current, figures: { ...current.figures, [status]: next } }
}

export function stateTaxSelectionLabel(sel: StateTaxSelection, stateTaxRate: number): string {
  const code = selectedStateCode(sel)
  if (code) return STATE_INCOME_TAX_TABLE[code].name
  if (sel === 'custom') return `Custom flat rate ${fmtPct(stateTaxRate)}`
  return 'Not set'
}

/** One line for a planned move: "No move", or the state and the primary's age in the first moved year. */
export function stateMoveLabel(I: Pick<FireInputs, 'stateMoveSelection' | 'stateMoveAge'>): string {
  const sel = I.stateMoveSelection
  return isStateTaxSnapshot(sel) && (I.stateMoveAge || 0) > 0 ? `${sel.state} at ${I.stateMoveAge}` : 'No move'
}
