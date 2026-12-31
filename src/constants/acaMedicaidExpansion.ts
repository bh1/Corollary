import type { StateCode } from '../types/index'

export const ACA_MEDICAID_EXPANSION_YEAR = 2026

/** States that have not adopted the ACA Medicaid expansion (KFF tracker, 2026). Everywhere else,
 *  including DC, adults under 138% FPL are on Medicaid instead of the marketplace. */
const NON_EXPANSION_STATES: ReadonlySet<StateCode> = new Set<StateCode>(['AL', 'FL', 'GA', 'KS', 'MS', 'SC', 'TN', 'TX', 'WI', 'WY'])

/** States where marketplace premiums do not vary by age (community rating), so a quote is the
 *  same at every age. Every other state uses the federal curve or its own variant. */
const COMMUNITY_RATED_STATES: ReadonlySet<StateCode> = new Set<StateCode>(['NY', 'VT'])

export const isMedicaidExpansionState = (code: StateCode): boolean => !NON_EXPANSION_STATES.has(code)
export const isCommunityRatedState = (code: StateCode): boolean => COMMUNITY_RATED_STATES.has(code)
