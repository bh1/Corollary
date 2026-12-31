import type { AccountKind, CheckIn, CheckInBalances, FieldType, FireInputs, ProjectionRow } from '../../types/index'
import { ACCOUNT_KINDS, ALL_ACCOUNT_KINDS, balanceFieldKey } from '../../calc/accounts'
import { p1HasRetired, p2HasRetired } from '../../calc/analysis'
import { hasHome } from '../../calc/debt'
import { calcProjection } from '../../calc/projection'
import { balancesFromPlan } from '../../state/checkInHistory'
import { lookupFieldDef } from '../inputFields'
import { personName } from '../inputs/shared'
import { enabledPersons, type PersonPrefix } from '../inputs/sections'

/** Today as YYYY-MM-DD in local time (a check-in is a calendar date, not an instant). */
export function localToday(now = new Date()): string {
  const p = (n: number) => String(n).padStart(2, '0')
  return `${now.getFullYear()}-${p(now.getMonth() + 1)}-${p(now.getDate())}`
}

export const fmtDate = (iso: string): string =>
  new Date(`${iso.slice(0, 10)}T12:00:00`).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' })

/** "Dec 2026": the baseline's dollars and the chart's yearly marks, which fall on its anniversaries and not on 1 January. */
export const fmtMonthYear = (iso: string, yearsOn = 0): string =>
  new Date(Number(iso.slice(0, 4)) + yearsOn, Number(iso.slice(5, 7)) - 1, 1).toLocaleDateString('en-US', { month: 'short', year: 'numeric' })

/** Too close to the projection to call ahead or behind: it would read 0.0%. */
export const onProjection = (aheadPct: number): boolean => Math.abs(aheadPct) < 0.0005

export const someoneRetired = (inputs: FireInputs): boolean => p1HasRetired(inputs) || p2HasRetired(inputs)

export interface BalanceField { key: keyof FireInputs; label: string; person: PersonPrefix }

// The order a statement pile usually comes in: workplace plans, IRAs, then taxable, HSA and cash.
const FORM_ORDER: readonly AccountKind[] = ['trad401k', 'roth401k', '457b', 'solo401k', 'sepIra', 'simpleIra', 'tradIra', 'rothIra', 'taxable', 'hsa', 'cash']

// Projection columns that hold one account kind each; Roth IRA and Roth 401(k) share one, so those two are told apart below.
const COLUMN_KINDS = {
  k401: 'trad401k', TradIra: 'tradIra', Taxable: 'taxable', HSA: 'hsa', Cash: 'cash', '457b': '457b',
  Solo401k: 'solo401k', SepIra: 'sepIra', SimpleIra: 'simpleIra',
} as const satisfies Record<string, AccountKind>

const planPersons = (inputs: FireInputs): readonly PersonPrefix[] => enabledPersons(Number(inputs.p2Enabled) !== 0)

/** Accounts the plan pays into over the next two years, empty today or not. The baseline counts that money, so a check-in
 *  has to be able to record it. */
export function fundedSoon(inputs: FireInputs): string[] {
  const [today, ...soon] = calcProjection(inputs).slice(0, 3)
  return (['p1', 'p2'] as const).flatMap(p => {
    const holds = (column: string): boolean => soon.some(r => Number(r[`${p}${column}` as keyof ProjectionRow]) > 0)
    const kinds: AccountKind[] = Object.entries(COLUMN_KINDS).filter(([column]) => holds(column)).map(([, kind]) => kind)
    const toRoth401k = inputs[`${p}MegaBackdoorContrib`] > 0
    if (holds('Roth') && today && !today[`${p}ret`]) {
      if (toRoth401k) kinds.push('roth401k')
      if (inputs[`${p}RothContrib`] > 0 || (today[`${p}Roth`] === 0 && !toRoth401k)) kinds.push('rothIra')
    }
    return kinds.map(kind => String(balanceFieldKey(kind, p)))
  })
}

/** The balance fields a check-in form offers, named as on Inputs: the plan's accounts, any the last check-in recorded, and `extra`. */
export function checkInFields(inputs: FireInputs, last: CheckIn | undefined, extra: readonly string[] = []): BalanceField[] {
  const used = new Set<string>([...Object.keys(balancesFromPlan(inputs)), ...Object.keys(last?.balances ?? {}), ...extra])
  const out: BalanceField[] = []
  for (const person of planPersons(inputs)) {
    for (const kind of [...FORM_ORDER, ...ALL_ACCOUNT_KINDS.filter(k => !FORM_ORDER.includes(k))]) {
      const key = balanceFieldKey(kind, person)
      if (key && used.has(key)) out.push({ key, label: lookupFieldDef(key)?.label ?? ACCOUNT_KINDS[kind].label, person })
    }
  }
  return out
}

/** The check-in's balances in whole dollars, for the people in the plan today. */
export function balancesForPlan(inputs: FireInputs, balances: CheckInBalances): Partial<FireInputs> {
  const persons = planPersons(inputs)
  return Object.fromEntries(Object.entries(balances)
    .filter(([k]) => persons.some(p => k.startsWith(p)))
    .map(([k, v]) => [k, Math.round(v)]))
}

export interface PlanField { key: keyof FireInputs; label: string; type: FieldType; empty?: string; tip?: string }

/** What else in the plan is "as of today" and goes stale with the balances: pay, the spending the plan uses now, the unrealized gain, debts and a home owned now.
 *  Only what the plan already holds; these go into the plan and are not kept with the check-in. */
export function planUpdateFields(inputs: FireInputs, balanceFields: readonly BalanceField[]): PlanField[] {
  const persons = planPersons(inputs)
  const out: PlanField[] = []
  const add = (key: keyof FireInputs, whose?: string) => {
    const def = lookupFieldDef(key)!
    out.push({ key, label: whose ? `${def.label}, ${whose}` : def.label, type: def.type, empty: def.empty, tip: def.tip })
  }
  const nameOf = (p: PersonPrefix) => (persons.length > 1 ? personName(inputs, p) : undefined)
  for (const p of persons) if (!(p === 'p1' ? p1HasRetired : p2HasRetired)(inputs)) add(`${p}Salary`, nameOf(p))
  const spend = someoneRetired(inputs) ? 'annualSpend' : 'currentAnnualSpend'
  if (inputs[spend] > 0) add(spend)
  if (balanceFields.some(f => String(f.key).endsWith('TaxableBalance'))) add('taxableGainFraction')
  for (const p of persons) if (inputs[`${p}DebtBalance`] > 0) add(`${p}DebtBalance`, nameOf(p))
  for (const v of ['v1', 'v2'] as const) if (inputs[`${v}LoanBalance`] > 0) add(`${v}LoanBalance`, inputs[`${v}Label`] || (v === 'v1' ? 'Vehicle 1' : 'Vehicle 2'))
  if (hasHome(inputs) && inputs.homeOwnedNow) {
    add('homeValueToday')
    if (inputs.homeBalanceOwed > 0) {
      add('homeBalanceOwed')
      add('homeYearsLeft')
    }
  }
  return out
}
