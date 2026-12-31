import type { FireInputs } from '../../../types/index'
import { displayValue } from '../../../format/index'
import type { LastChange } from '../../../state/store'
import { stateMoveLabel, stateTaxSelectionLabel } from '../../../state/stateTaxSnapshot'
import { lookupFieldDef } from '../../inputFields'
import { SPEND_RULE_NAMES } from '../../../calc/spending'
import { findKeyRenderer } from '../keyRenderers'
import { PERSON_PREFIXES, type PersonPrefix } from '../sections'

const LIST_NOUN: Record<string, string> = {
  pensions: 'Pension',
  spendPhases: 'Spending phase',
  lifeExpenses: 'Expense',
  windfalls: 'Windfall',
  longTermCareEvents: 'Long-term care stay',
  RsuGrants: 'RSU grant',
  RothConversions: 'Past conversion',
  InheritedIraEntries: 'Inherited IRA',
  NqdcDeferrals: 'Deferral',
}

const personOf = (key: string): PersonPrefix | undefined => PERSON_PREFIXES.find(p => key.startsWith(p))

const stripPrefix = (key: string): string => (/^(p[12]|v[12])/.test(key) ? key.slice(2) : key)

function shown(value: unknown, type: string | undefined): string {
  if (typeof value === 'string') return value === '' ? 'blank' : value
  const n = Number(value) || 0
  if (type === 'dollar') return n.toLocaleString('en-US')
  if (type === 'pct') return `${displayValue(n, 'pct')}%`
  return String(n)
}

function itemName(item: unknown): string {
  const label = (item as { label?: unknown } | undefined)?.label
  return typeof label === 'string' && label.trim() !== '' ? `“${label.trim()}”` : ''
}

const labelOf = (key: keyof FireInputs): string => lookupFieldDef(key)?.label ?? findKeyRenderer(key)?.label ?? stripPrefix(key)

/** One step of the history in words, for the rail, the message after Undo and the command palette. */
export const changeText = (change: LastChange, after: FireInputs): string =>
  // A balance typed again as it was still counts: its year moved.
  change.summary ?? describeChange(change.previous, after, change.key) ?? `${labelOf(change.key)} entered again`

/** The last edit in words ("Salary, Morgan: 75,000 → 90,000", "Assisted living removed"), or
 *  null when the field is back at the value it had before the edit. */
export function describeChange(previous: FireInputs, current: FireInputs, key: keyof FireInputs): string | null {
  const before = previous[key]
  const after = current[key]
  const who = personOf(key)
  const name = who ? String(current[`${who}Name`] || (who === 'p1' ? 'Person 1' : 'Person 2')) : ''
  const bare = stripPrefix(key)
  const def = lookupFieldDef(key)
  const label = labelOf(key)

  if (Array.isArray(before) || Array.isArray(after)) {
    const was = (before as unknown[] | undefined) ?? []
    const now = (after as unknown[] | undefined) ?? []
    if (JSON.stringify(was) === JSON.stringify(now)) return null
    const noun = LIST_NOUN[bare] ?? label
    const suffix = who ? `, ${name}` : ''
    if (now.length > was.length) return `${noun} added${suffix}`
    if (now.length < was.length) {
      const gone = was.find(w => !now.some(n => JSON.stringify(n) === JSON.stringify(w)))
      return `${itemName(gone) || noun} removed${suffix}`
    }
    return `${noun} edited${suffix}`
  }

  if (key === 'stateTaxSelection') {
    const was = stateTaxSelectionLabel(previous.stateTaxSelection, previous.stateTaxRate)
    const now = stateTaxSelectionLabel(current.stateTaxSelection, current.stateTaxRate)
    return was === now ? null : `${label}: ${was} → ${now}`
  }
  if (key === 'stateMoveSelection') {
    const was = stateMoveLabel(previous)
    const now = stateMoveLabel(current)
    return was === now ? null : `${label}: ${was} → ${now}`
  }
  if (key === 'spendRule') {
    return previous.spendRule === current.spendRule ? null : `${label}: ${SPEND_RULE_NAMES[previous.spendRule]?.name ?? previous.spendRule} → ${SPEND_RULE_NAMES[current.spendRule]?.name ?? current.spendRule}`
  }
  if (before === after) return null
  const place = who ? `${label}, ${name}` : label
  if (!def && (before === 0 || before === 1) && (after === 0 || after === 1)) {
    return `${place} ${after === 1 ? 'on' : 'off'}`
  }
  if ((before !== null && typeof before === 'object') || (after !== null && typeof after === 'object')) return `${place} changed`
  const line = `${place}: ${shown(before, def?.type)} → ${shown(after, def?.type)}`
  if (who && bare === 'SSAge' && previous[`${who}SS`] !== current[`${who}SS`]) {
    return `${line}; annual benefit ${shown(previous[`${who}SS`], 'dollar')} → ${shown(current[`${who}SS`], 'dollar')} to match`
  }
  return line
}
