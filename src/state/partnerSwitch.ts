import { acaBenchmarkShare, acaStateCodeOf, acaSuggest } from '../calc/engine'
import { isCommunityRatedState } from '../constants/acaMedicaidExpansion'
import type { FireInputs } from '../types/index'

function guidedBenchmark(inputs: FireInputs): number {
  const state = acaStateCodeOf(inputs)
  return acaSuggest(inputs, 0, !(state && isCommunityRatedState(state))).benchmarkPremium
}

/** The household's benchmark premium once the partner is in or out of it. One worked out from the quotes is worked out again;
 *  a typed one is split the way the projection splits it for a year only Person 1 is enrolled. */
function benchmarkAfter(before: FireInputs, after: FireInputs): number {
  const premium = before.benchmarkPremium || 0
  if ((before.acaQuoteP1 > 0 || before.acaQuoteP2 > 0) && premium === guidedBenchmark(before)) return guidedBenchmark(after)
  const share = acaBenchmarkShare({ ...before, p2Enabled: 1 }, true, false)
  if (!(share > 0)) return premium
  return Math.round(after.p2Enabled !== 0 ? premium / share : premium * share)
}

/** What the partner switch changes: filing status, and the two ACA inputs that count everyone in the household. The
 *  partner's own values stay stored, and the plan leaves them out while the partner is off. */
export function partnerSwitchUpdates(inputs: FireInputs, on: boolean, soloStatus: FireInputs['filingStatus']): Partial<FireInputs> {
  const after: FireInputs = { ...inputs, p2Enabled: on ? 1 : 0, filingStatus: on ? 'mfj' : soloStatus }
  // A blank size already follows the switch.
  const size = inputs.acaHouseholdSize || 0
  return {
    p2Enabled: after.p2Enabled,
    filingStatus: after.filingStatus,
    ...(size > 0 && { acaHouseholdSize: Math.max(1, size + (on ? 1 : -1)) }),
    ...(inputs.benchmarkPremium > 0 && { benchmarkPremium: benchmarkAfter(inputs, after) }),
  }
}
