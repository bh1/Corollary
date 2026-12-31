import { ACCOUNT_KINDS } from '../calc/accounts'
import { isStateTaxSnapshot } from '../calc/tax'
import { MAX_BRACKETS, MAX_LABEL_CHARS, MAX_LIST_ENTRIES, MAX_MORTGAGE_TERM_YEARS, MAX_PROJECTION_AGE, SOLO_401K_PROFIT_SHARING_RATE } from '../constants/financial'
import { STATE_INCOME_TAX_TABLE } from '../constants/stateIncomeTax'
import type { InputChange } from '../types/index'
import { calendarYear } from '../utils/calendar'
import { lookupFieldDef } from '../tabs/inputFields'
import { DEF } from './defaults'

// The heaviest plan a real user can build is ~0.75 MB pretty-printed, so this leaves headroom for the app's own export and active.json.
export const MAX_IMPORT_CHARS = 5_000_000
export const MAX_SCENARIO_FILE_CHARS = 20_000_000
export const MAX_JSON_DEPTH = 16
export const MAX_JSON_NODES = 50_000

export interface SanitizeResult {
  inputs: Record<string, unknown>
  changes: InputChange[]
}

type ElementField = 'number' | 'string' | 'boolNum' | readonly string[]

const PERSON = ['p1', 'p2'] as const

/** What each list input's entries hold. A field the schema doesn't name is kept untouched. */
const LIST_SCHEMAS: Record<string, Record<string, ElementField>> = {
  p1RsuGrants: { label: 'string', annualVestValue: 'number', startAge: 'number', endAge: 'number' },
  p2RsuGrants: { label: 'string', annualVestValue: 'number', startAge: 'number', endAge: 'number' },
  spendPhases: { label: 'string', amount: 'number', startAge: 'number', endAge: 'number' },
  longTermCareEvents: { label: 'string', person: PERSON, onsetAge: 'number', durationYears: 'number', monthlyCost: 'number', insuranceMonthlyBenefit: 'number' },
  lifeExpenses: { label: 'string', amount: 'number', person: PERSON, age: 'number' },
  windfalls: { label: 'string', amount: 'number', person: PERSON, age: 'number', taxable: 'boolNum' },
  pensions: { label: 'string', person: PERSON, monthlyAmount: 'number', startAge: 'number', colaPct: 'number', survivorContinuationPct: 'number' },
  p1RothConversions: { amount: 'number', year: 'number', taxable: 'boolNum' },
  p2RothConversions: { amount: 'number', year: 'number', taxable: 'boolNum' },
  p1NqdcDeferrals: { label: 'string', amount: 'number', payoutYear: 'number' },
  p2NqdcDeferrals: { label: 'string', amount: 'number', payoutYear: 'number' },
  p1InheritedIraEntries: { label: 'string', balance: 'number', decedentDeathYear: 'number', sourceType: ['traditional', 'roth'], rule: ['10-year', 'stretch'], hadBegunRMDs: 'boolNum' },
  p2InheritedIraEntries: { label: 'string', balance: 'number', decedentDeathYear: 'number', sourceType: ['traditional', 'roth'], rule: ['10-year', 'stretch'], hadBegunRMDs: 'boolNum' },
}

/** String inputs that only mean something as one of a fixed set of values. */
const ENUM_FIELDS: Record<string, readonly string[]> = {
  filingStatus: ['mfj', 'single', 'hoh'],
  hsaCoverageType: ['self', 'family'],
  rothMode: ['fixed', 'fill'],
  spendRule: ['guytonKlinger', 'abw', 'vanguard'],
  p1BridgeType: ['selfEmployed', 'wage'],
  p2BridgeType: ['selfEmployed', 'wage'],
  sepp72tPerson: PERSON,
  sepp72tSourceKind: Object.keys(ACCOUNT_KINDS),
}

const AGE_KEYS = ['p1Age', 'p2Age', 'p1LifeExp', 'p2LifeExp', 'p1RetireAge', 'p2RetireAge', 'stateMoveAge', 'p1LifeInsEndAge', 'p2LifeInsEndAge']
const LOAN_TERM_KEYS = ['homeMortgageTerm', 'homeYearsLeft']
const SE_EMPLOYER_KEYS = ['p1SEEmployerRate', 'p2SEEmployerRate']
const BIRTH_YEAR_KEYS = ['p1BirthYear', 'p2BirthYear']

const isMoneyKey = (key: string): boolean => lookupFieldDef(key)?.type === 'dollar'

const ELEMENT_MONEY_KEYS: ReadonlySet<string> = new Set(['amount', 'balance', 'monthlyAmount', 'annualVestValue', 'monthlyCost', 'insuranceMonthlyBenefit'])

const clamp = (v: number, lo: number, hi: number): number => Math.min(Math.max(v, lo), hi)

type Range = readonly [min: number, max: number]

/** A percentage of something: pay contributed, balance withdrawn, price put down, interest and tax rates. */
const SHARE: Range = [0, 1]
/** A yearly rate of change, which can be negative. Wide enough for any stress test; past it the entry is a typo. */
const GROWTH: Range = [-0.5, 1]

/** Percentages whose range is not 0–100%. Every other `pct` field is held to SHARE. */
const PCT_RANGES: Record<string, Range> = {
  returnAccum: GROWTH, returnRetire: GROWTH, abwReturn: GROWTH, inflation: GROWTH,
  healthcareInflationExcess: GROWTH, housingInflationExcess: GROWTH, homeAppreciation: GROWTH, acaIndexingIncomeGrowth: GROWTH,
  p1SalaryGrowth: GROWTH, p2SalaryGrowth: GROWTH,
  p1Bonus: [0, 10], p2Bonus: [0, 10],
  guardCeiling: [0, 10],
  survivorSpendPct: [0, 2],
  p1SEEmployerRate: [0, SOLO_401K_PROFIT_SHARING_RATE], p2SEEmployerRate: [0, SOLO_401K_PROFIT_SHARING_RATE],
  // A negative cap is kept so the spending-rule warning can explain it; the calc uses the default for it.
  vanguardRaiseCap: [-1, 1], vanguardCutCap: [-1, 1],
}

const pctRange = (key: string): Range | null => (has(PCT_RANGES, key) ? PCT_RANGES[key]! : lookupFieldDef(key)?.type === 'pct' ? SHARE : null)

/** List entries' percentages, all of them shares (what a pension keeps of inflation, or pays a survivor). */
const ELEMENT_SHARE_KEYS: ReadonlySet<string> = new Set(['colaPct', 'survivorContinuationPct'])

/** A list entry's share as it will be stored. */
export const holdShare = (v: number): number => clamp(v, SHARE[0], SHARE[1])

const pctText = (v: number): string => `${Math.round(v * 100)}%`.replace('-', '−')
const heldToRange = (v: number, [min, max]: Range): string => `Held to ${pctText(clamp(v, min, max))} — this field takes ${pctText(min)} to ${pctText(max)}.`

/** The line shown beside a list entry's percentage that was held to its limit; null when it was taken as typed. */
export const describeShareCheck = (v: number): string | null => (holdShare(v) === v ? null : heldToRange(v, SHARE))

const has = (obj: object, key: string): boolean => Object.prototype.hasOwnProperty.call(obj, key)
const isPlainObject = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v)

/** True when parsed JSON is deeper or wider than any real plan. Iterative: a hostile file
 *  must not be able to overflow the stack here either. */
export function exceedsJsonLimits(root: unknown): boolean {
  let nodes = 0
  const stack: [unknown, number][] = [[root, 0]]
  while (stack.length > 0) {
    const [value, depth] = stack.pop()!
    if (++nodes > MAX_JSON_NODES) return true
    if (typeof value === 'object' && value !== null) {
      if (depth >= MAX_JSON_DEPTH) return true
      for (const child of Array.isArray(value) ? value : Object.values(value)) stack.push([child, depth + 1])
    }
  }
  return false
}

// Plain decimal text only: Number() would also read '0x10', '1e3' and the like, which no one types as an amount.
const DECIMAL = /^-?(\d+\.?\d*|\.\d+)$/

const toNumber = (value: unknown): number | null => {
  if (typeof value === 'number') return Number.isFinite(value) ? value : null
  if (typeof value === 'string' && DECIMAL.test(value.trim()) && Number.isFinite(Number(value))) return Number(value)
  return null
}

/** The years a birth year may be (0 means blank). A year outside this is a typo, not a value to adjust. */
export function birthYearBounds(): { min: number; max: number } {
  const max = calendarYear()
  return { min: Math.max(1900, max - MAX_PROJECTION_AGE), max }
}

export type InputCheck = { outcome: 'ok' | 'clamped'; value: number } | { outcome: 'rejected' }

/**
 * What the calc and the next load will accept for a number input (amounts have no upper limit). Ages, life
 * expectancy, mortgage term and percentages past their limit are held to it; a birth year outside the plausible
 * years is rejected rather than moved, since '85' typed for 1985 has no sensible nearest year.
 */
export function checkInputValue(key: string, v: number): InputCheck {
  if (!Number.isFinite(v)) return { outcome: 'rejected' }
  if (BIRTH_YEAR_KEYS.includes(key)) {
    const { min, max } = birthYearBounds()
    return v === 0 || (v >= min && v <= max) ? { outcome: 'ok', value: v } : { outcome: 'rejected' }
  }
  if (v < 0 && isMoneyKey(key)) return { outcome: 'clamped', value: 0 }
  const pct = pctRange(key)
  const held = pct ? clamp(v, pct[0], pct[1])
    : AGE_KEYS.includes(key) ? clamp(v, 0, MAX_PROJECTION_AGE)
      : LOAN_TERM_KEYS.includes(key) ? clamp(v, 0, MAX_MORTGAGE_TERM_YEARS) : v
  return { outcome: held === v ? 'ok' : 'clamped', value: held }
}

/** The line shown beside a field when what was typed was held to a limit or refused; null when it was taken as typed. */
export function describeInputCheck(key: string, v: number): string | null {
  const check = checkInputValue(key, v)
  if (check.outcome === 'ok') return null
  if (check.outcome === 'rejected') {
    const { min, max } = birthYearBounds()
    return `Not a plausible birth year — enter a four-digit year from ${min} to ${max}, or 0 to leave it blank.`
  }
  if (SE_EMPLOYER_KEYS.includes(key)) return `Held to ${Math.round(check.value * 100)}% — the share must be from 0% to ${Math.round(SOLO_401K_PROFIT_SHARING_RATE * 100)}%, the legal limit for a self-employed plan.`
  const pct = pctRange(key)
  if (pct) return heldToRange(v, pct)
  if (check.value === 0 && v < 0) return "Held to $0 — this amount can't be negative."
  return LOAN_TERM_KEYS.includes(key)
    ? `Held to ${check.value} years, the longest mortgage the model uses.`
    : `Held to ${check.value} — the projection covers ages 0 to ${MAX_PROJECTION_AGE}.`
}

type Touched = { truncated: boolean; repaired: boolean }

function sanitizeElement(el: unknown, schema: Record<string, ElementField>, touched: Touched): Record<string, unknown> | null {
  if (!isPlainObject(el)) return null
  const out: Record<string, unknown> = {}
  for (const [key, value] of Object.entries(el)) {
    if (key === '__proto__') {
      touched.repaired = true
      continue
    }
    const kind = has(schema, key) ? schema[key] : undefined
    if (kind === undefined) {
      out[key] = value
    } else if (kind === 'number') {
      const n = toNumber(value)
      const kept = n === null || (n < 0 && ELEMENT_MONEY_KEYS.has(key)) ? 0 : ELEMENT_SHARE_KEYS.has(key) ? holdShare(n) : n
      if (kept !== n) touched.repaired = true
      out[key] = kept
    } else if (kind === 'string') {
      if (typeof value !== 'string') {
        touched.repaired = true
        out[key] = ''
      } else if (value.length > MAX_LABEL_CHARS) {
        touched.truncated = true
        out[key] = value.slice(0, MAX_LABEL_CHARS)
      } else {
        out[key] = value
      }
    } else if (kind === 'boolNum') {
      const b = value === 1 || value === true ? 1 : 0
      if (value !== 0 && value !== 1) touched.repaired = true
      out[key] = b
    } else {
      if (typeof value === 'string' && kind.includes(value)) out[key] = value
      else {
        touched.repaired = true
        out[key] = kind[0]
      }
    }
  }
  return out
}

const ASCENDING_KEYS: ReadonlySet<string> = new Set([
  'taxBracketsMFJ', 'taxBracketsSingle', 'taxBracketsHoH',
  'ltcgBracketsMFJ', 'ltcgBracketsSingle', 'ltcgBracketsHoH',
  'irmaaMFJThresholds', 'irmaaSingleThresholds',
])

const isAscending = (v: number[]): boolean => v.every((n, i) => i === 0 || n > v[i - 1])

const isNumberArray = (v: unknown[]): boolean => v.every((n) => typeof n === 'number' && Number.isFinite(n))

const withinBracketCap = (figures: { mfj: { brackets: unknown[] }; single: { brackets: unknown[] } }): boolean =>
  figures.mfj.brackets.length <= MAX_BRACKETS && figures.single.brackets.length <= MAX_BRACKETS

/**
 * Brings every known input to a shape the calc can read, naming what it changed. Pure.
 *
 * Only keys present in `raw` appear in the result, so the caller decides how absent ones
 * default (an import merges over DEF; a load must not, or a missing `lastAnnualUpdateYear`
 * would be handed the current vintage and skip the figure migration). An unusable value
 * becomes the default's value, except `lastAnnualUpdateYear`, which is left out.
 *
 * - 'import': keys DEF doesn't know are dropped and reported.
 * - 'load': they are kept, so a file written by a newer build isn't stripped.
 */
export function sanitizeInputs(raw: Record<string, unknown>, mode: 'import' | 'load'): SanitizeResult {
  const defaults = DEF as unknown as Record<string, unknown>
  const inputs: Record<string, unknown> = {}
  const changes: InputChange[] = []
  const note = (key: string, reason: InputChange['reason']): void => {
    if (!changes.some((c) => c.key === key && c.reason === reason)) changes.push({ key, reason })
  }

  for (const [key, value] of Object.entries(raw)) {
    if (key === '__proto__') {
      if (mode === 'import') note(key, 'unrecognized')
      continue
    }
    if (mode === 'import' && key === 'schemaVersion') continue
    if (!has(defaults, key)) {
      if (mode === 'import') note(key, 'unrecognized')
      else inputs[key] = value
      continue
    }
    const def = defaults[key]
    const reset = (): void => {
      note(key, 'dropped')
      if (key !== 'lastAnnualUpdateYear') inputs[key] = Array.isArray(def) ? [...def] : def
    }

    if (def === null) {
      if (value === null || value === 'custom') inputs[key] = value
      else if (isStateTaxSnapshot(value) && has(STATE_INCOME_TAX_TABLE, value.state) && withinBracketCap(value.figures) && withinBracketCap(value.base)) inputs[key] = value
      else reset()
    } else if (typeof def === 'number') {
      const n = toNumber(value)
      if (n === null) {
        reset()
      } else {
        const check = checkInputValue(key, n)
        if (check.outcome === 'rejected') {
          reset()
        } else {
          if (check.outcome === 'clamped') note(key, 'clamped')
          inputs[key] = check.value
        }
      }
    } else if (typeof def === 'string') {
      if (typeof value !== 'string') reset()
      else if (has(ENUM_FIELDS, key) && !ENUM_FIELDS[key].includes(value)) reset()
      else if (value.length > MAX_LABEL_CHARS) {
        note(key, 'truncated')
        inputs[key] = value.slice(0, MAX_LABEL_CHARS)
      } else inputs[key] = value
    } else if (Array.isArray(def)) {
      if (!Array.isArray(value)) {
        reset()
      } else if (def.length > 0 && typeof def[0] === 'number') {
        if (!isNumberArray(value) || (ASCENDING_KEYS.has(key) && !isAscending(value as number[]))) {
          reset()
        } else if (value.length > MAX_BRACKETS) {
          note(key, 'truncated')
          inputs[key] = value.slice(0, MAX_BRACKETS)
        } else inputs[key] = value
      } else {
        const schema = has(LIST_SCHEMAS, key) ? LIST_SCHEMAS[key] : null
        const entries = value.length > MAX_LIST_ENTRIES ? value.slice(0, MAX_LIST_ENTRIES) : value
        if (entries !== value) note(key, 'truncated')
        const touched: Touched = { truncated: false, repaired: false }
        const kept: unknown[] = []
        for (const el of entries) {
          const clean = schema ? sanitizeElement(el, schema, touched) : el
          if (clean === null) touched.repaired = true
          else kept.push(clean)
        }
        if (touched.truncated) note(key, 'truncated')
        if (touched.repaired) note(key, 'repaired')
        inputs[key] = kept
      }
    } else if (typeof value === typeof def) {
      inputs[key] = value
    } else {
      reset()
    }
  }
  return { inputs, changes }
}

const MAX_NAME_CHARS = 40

/** What the Inputs tab calls a stored field. A key it has no label for (a list, a field from another version) reads as
 *  its own words, and one from a damaged file is cut short. */
function fieldName(key: string): string {
  const owner = /^([pv])([12])(?=[A-Z0-9])/.exec(key)
  const label = lookupFieldDef(key)?.label.replace(/\s*\((\$|%)[^)]*\)\s*$/, '')
  const words = (owner ? key.slice(2) : key).replace(/([a-z0-9])([A-Z])(?=[a-z])/g, (_, end: string, start: string) => `${end} ${start.toLowerCase()}`)
  const base = !label || label.includes('{') ? (words.length > MAX_NAME_CHARS ? `${words.slice(0, MAX_NAME_CHARS)}…` : words) : label
  return owner && !base.startsWith('Person ') ? `${owner[1] === 'p' ? 'Person' : 'Vehicle'} ${owner[2]}: ${base}` : base
}

/** "a, b, c and 2 more" for a list of field names, each cut short: names come from a file the user may not have written. */
export function describeFields(keys: string[], max = 3): string {
  const names = [...new Set(keys)].map(fieldName)
  const shown = names.slice(0, max).join(', ')
  return names.length > max ? `${shown} and ${names.length - max} more` : shown
}

/** The fields the old `dropped` list named: ignored outright, as opposed to adjusted. */
export const ignoredFields = (changes: InputChange[]): string[] =>
  [...new Set(changes.filter((c) => c.reason === 'unrecognized' || c.reason === 'dropped').map((c) => c.key))]
