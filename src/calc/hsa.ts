import { r2 } from '../format/index.js'

/** IRC §223(b)(3): the age-55+ HSA catch-up eligibility age — distinct from the 401k/IRA
 *  catch-up age (50, effIraLimit/eff401kLimit in projection.ts) and from
 *  MEDICARE_ELIGIBLE_AGE (65), the age the non-medical-withdrawal penalty exemption keys
 *  off instead (see the HSA branch of the penalty check in projection.ts). */
const HSA_CATCHUP_AGE = 55

export interface HsaContributionRequest {
  coverageType: 'self' | 'family'
  p1Age: number
  p2Age: number
  p2Enabled: boolean
  p1Requested: number
  p2Requested: number
  selfLimit: number
  familyLimit: number
  catchupLimit: number
}

export interface HsaContributionSplit {
  p1Contributed: number
  p2Contributed: number
}

/**
 * Clamps each spouse's requested HSA contribution (employee + employer) to the real IRS
 * ceiling — mirrors ira.ts's tradIraContributionSplit in shape. Each spouse's age-55+
 * catch-up is always their own, non-transferable addition (0 if under 55, or if p2 is
 * disabled): a $1,000 catch-up contributed to the wrong spouse's HSA is rejected.
 *
 * The two coverage types are NOT the same shape with a different number plugged in:
 * self-only HDHP coverage is never shared between spouses under real IRS rules — a spouse
 * who carries their own self-only coverage gets their own independent limit, not a share
 * of a pooled amount — while family coverage genuinely is one shared pool split however the
 * couple chooses (e.g. $8,750 + $1,000 + $1,000 = $10,750 combined for a 55+/55+ family
 * couple, not $17,500 — but two spouses each on their own self-only plan get up to $4,400
 * each, $8,800 combined, independently).
 */
export function hsaContributionSplit(req: HsaContributionRequest): HsaContributionSplit {
  const { coverageType, p1Age, p2Age, p2Enabled, selfLimit, familyLimit, catchupLimit } = req
  const p1Requested = Math.max(0, req.p1Requested)
  const p2Requested = Math.max(0, req.p2Requested)
  const p1Catchup = p1Age >= HSA_CATCHUP_AGE ? catchupLimit : 0
  const p2Catchup = (p2Enabled && p2Age >= HSA_CATCHUP_AGE) ? catchupLimit : 0

  if (coverageType === 'self') {
    return {
      p1Contributed: r2(Math.min(p1Requested, selfLimit + p1Catchup)),
      p2Contributed: r2(Math.min(p2Requested, selfLimit + p2Catchup)),
    }
  }

  // Family: one shared pool (familyLimit), plus each spouse's own catch-up. Two-stage
  // clamp: (1) each spouse is capped at their own hard ceiling — familyLimit + their own
  // catch-up — which by itself is what prevents a spouse from "borrowing" the other's
  // catch-up (their own ceiling never includes it); (2) if the two individually-capped
  // requests still together exceed the combined ceiling (familyLimit + both catch-ups),
  // the excess is trimmed from each spouse's *pool* usage only, proportionally — never
  // from their own catch-up usage, which stays protected by (1).
  const poolBase = familyLimit
  const p1Individual = Math.min(p1Requested, poolBase + p1Catchup)
  const p2Individual = Math.min(p2Requested, poolBase + p2Catchup)
  const combinedCeiling = poolBase + p1Catchup + p2Catchup
  if (p1Individual + p2Individual <= combinedCeiling) {
    return { p1Contributed: r2(p1Individual), p2Contributed: r2(p2Individual) }
  }

  // Pool is over-subscribed (both spouses' individually-capped requests together exceed
  // poolBase + catchups) — trim only the pool-derived share of each, proportionally,
  // leaving each spouse's own protected catch-up usage untouched.
  const p1CatchupUsed = Math.min(p1Catchup, p1Individual)
  const p2CatchupUsed = Math.min(p2Catchup, p2Individual)
  const p1PoolUsed = p1Individual - p1CatchupUsed
  const p2PoolUsed = p2Individual - p2CatchupUsed
  const totalPoolUsed = p1PoolUsed + p2PoolUsed
  const scale = totalPoolUsed > 0 ? poolBase / totalPoolUsed : 1
  return {
    p1Contributed: r2(p1PoolUsed * scale + p1CatchupUsed),
    p2Contributed: r2(p2PoolUsed * scale + p2CatchupUsed),
  }
}

/**
 * How much of a spouse's *actual* (post-clamp) HSA contribution is attributable to their
 * own employee payroll election, for AGI purposes — employer HSA money is never part of
 * gross wages to begin with, so only the employee portion reduces taxable income.
 * hsaContributionSplit clamps the combined employee+employer total without distinguishing
 * the two, so this treats employer money as funding first (it's non-elective, unlike the
 * employee's own election) and attributes whatever of `contributed` remains, up to what was
 * actually requested, to the employee.
 */
export function hsaEmployeeDeductible(employeeRequested: number, employerRequested: number, contributed: number): number {
  const employerActual = Math.min(Math.max(0, employerRequested), contributed)
  return Math.max(0, Math.min(employeeRequested, contributed - employerActual))
}

export interface HsaWithdrawalSplit {
  /** Portion of `distributed` covered by this year's qualified-medical-spend input —
   *  always tax- and penalty-free, at any age. */
  medical: number
  /** Portion beyond the qualified-medical-spend input — ordinary income always; also a
   *  20% penalty before age 65 (see the dedicated HSA branch in projection.ts's
   *  penalty-check block — this function only computes the dollar split, not the tax). */
  nonMedical: number
}

/**
 * A threshold split, not a pro-rata fraction like tradIra's basis (ira.ts) — the first
 * `qualifiedMedicalSpend` dollars of `distributed` are 100% medical, everything beyond it
 * is 100% non-medical. A household drawing less than its qualified-medical input shows $0
 * non-medical, not a scaled-down fraction of the input.
 */
export function hsaWithdrawalSplit(distributed: number, qualifiedMedicalSpend: number): HsaWithdrawalSplit {
  const d = Math.max(0, distributed)
  const q = Math.max(0, qualifiedMedicalSpend)
  const medical = Math.min(d, q)
  return { medical, nonMedical: d - medical }
}
