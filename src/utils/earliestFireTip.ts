import { fmt$ } from '../format/index'
import { p1HasRetired, p2HasRetired } from '../calc/engine'
import { MC_DEFAULT_ITERATIONS, MC_OK_THRESHOLD } from '../constants/financial'
import { PLAN_SUCCESS_RATE } from './terms'
import type { EarliestFireResult, FireInputs } from '../types/index'

const pct = (r: number | null | undefined): string | null => (r === null || r === undefined ? null : `${Math.round(r * 100)}%`)

/** Tooltip copy for the earliest-FIRE age, shared by the FIRE Summary card and the Dashboard
 *  hero so the two explanations cannot drift. `earliestFire` is null while the search runs. */
export function buildEarliestFireTip(I: FireInputs, earliestFire: EarliestFireResult | null | undefined): string {
  const bar = Math.round((earliestFire?.threshold ?? MC_OK_THRESHOLD) * 100)
  const age = earliestFire?.age ?? null
  if (p1HasRetired(I)) {
    return [
      `You have retired, so this is your plan as it stands: the share of ${(earliestFire?.iterations ?? MC_DEFAULT_ITERATIONS).toLocaleString('en-US')} simulated markets that fund every year at today's spending, against the ${bar}% bar.`,
      earliestFire?.plannedRate != null ? `It succeeds ${pct(earliestFire.plannedRate)}.` : null,
      I.p2Enabled !== 0 && !p2HasRetired(I) ? `Your partner retires at ${I.p2RetireAge} as planned.` : null,
      'Working again is not modelled.',
    ].filter(Boolean).join('\n')
  }
  return [
    `Earliest retirement age where at least ${bar}% of ${(earliestFire?.iterations ?? MC_DEFAULT_ITERATIONS).toLocaleString('en-US')} random market sequences leave you ${(I.bequestTarget || 0) > 0 ? `at or above ${fmt$(I.bequestTarget)} (your bequest target)` : 'with money left'} at life expectancy — the same assumptions and definition of success as the ${PLAN_SUCCESS_RATE.toLowerCase()} on the Dashboard${I.p2Enabled === 0 ? '' : p2HasRetired(I) ? ', with your partner staying retired' : ', with both partners retiring on the same calendar date'}.`,
    earliestFire && age !== null
      ? `At ${age} it succeeds ${pct(earliestFire.successRate)}${earliestFire.rateBefore !== null ? `; at ${age - 1} it drops to ${pct(earliestFire.rateBefore)}` : ''}.${earliestFire.plannedRate !== null ? ` Your planned age ${I.p1RetireAge} succeeds ${pct(earliestFire.plannedRate)}.` : ''}`
      : null,
    `Found by testing candidate ages, starting from the youngest age where an average-return projection still ends above zero. That older test assumes steady returns and ignores bad-sequence risk, so it is only the lower bound.`,
  ].filter(Boolean).join('\n')
}
