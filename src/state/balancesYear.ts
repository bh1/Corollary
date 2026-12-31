// The year the plan's account balances were last entered or confirmed (`FireInputs.balancesYear`; 0 = not known yet).
// It travels with the plan but is not an input: no calculation reads it and it never counts as a difference between plans.
import type { FireInputs } from '../types/index'
import { calendarYear } from '../utils/calendar'
import { balancesFromPlan, CHECK_IN_BALANCE_KEYS } from './checkInHistory'

const INHERITED_KEYS = ['p1InheritedIraEntries', 'p2InheritedIraEntries'] as const
const EARLIEST_YEAR = 2000

const inheritedBalances = (inputs: FireInputs): number[][] => INHERITED_KEYS.map(k => (inputs[k] ?? []).map(e => e.balance))

export function hasBalances(inputs: FireInputs): boolean {
  const [p1, p2] = inheritedBalances(inputs).map(list => list.some(b => b > 0))
  return Object.keys(balancesFromPlan(inputs)).length > 0 || !!p1 || (!!p2 && inputs.p2Enabled !== 0)
}

/** A year balances can be from: a fraction, a typo or a year still to come (a clock that was wrong) is not one. */
const isYear = (v: unknown): v is number => typeof v === 'number' && Number.isInteger(v) && v >= EARLIEST_YEAR && v <= calendarYear()

/** The first of `years` that balances can be from, else this year. */
export const balancesYearFrom = (...years: unknown[]): number => years.find(isYear) ?? calendarYear()

/** `next` stamped with this year when an account balance differs from `prev`. */
export function stampChangedBalances(prev: FireInputs, next: FireInputs): FireInputs {
  const same = CHECK_IN_BALANCE_KEYS.every(k => prev[k] === next[k])
    && JSON.stringify(inheritedBalances(prev)) === JSON.stringify(inheritedBalances(next))
  return same ? next : { ...next, balancesYear: calendarYear() }
}

/** Fills in the year for a plan that has balances and no usable one: the first known year in `evidence`, else this year.
 *  A blank plan stays unstamped until a balance is entered. */
export function withBalancesYear(inputs: FireInputs, ...evidence: unknown[]): FireInputs {
  if (isYear(inputs.balancesYear) || !hasBalances(inputs)) return inputs
  return { ...inputs, balancesYear: balancesYearFrom(...evidence) }
}

/** What decides whether a plan differs from the scenario it came from: everything but the balances' year. */
export const planText = (inputs: FireInputs): string => JSON.stringify({ ...inputs, balancesYear: undefined })
