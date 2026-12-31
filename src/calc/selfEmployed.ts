import {
  EARLY_WITHDRAWAL_PENALTY,
  FALLBACK_401K_CATCHUP,
  FALLBACK_401K_SUPER_CATCHUP,
  FALLBACK_415C_LIMIT,
  FALLBACK_401A17_LIMIT,
  FALLBACK_SIMPLE_LIMIT,
  FALLBACK_SIMPLE_CATCHUP,
  FALLBACK_SIMPLE_SUPER_CATCHUP,
  SOLO_401K_PROFIT_SHARING_RATE,
  SEP_PLAN_RATE,
  SIMPLE_DEFAULT_MATCH_RATE,
  SIMPLE_EARLY_WITHDRAWAL_PENALTY,
} from '../constants/financial.js'
import type { CalcInputs } from '../types/index.js'

export interface Solo401kResult {
  electiveDeferral: number
  profitSharing: number
  /** electiveDeferral + profitSharing, before the §415(c)+catch-up clamp. */
  uncapped: number
  /** The final contribution — uncapped, clamped by §415(c) plus catch-up headroom. */
  contribution: number
}

/** The share of net earnings a person's own business puts into their Solo 401(k) or SEP-IRA: what they
 *  entered, 0 included, up to the 20% legal maximum. A plan with nothing stored uses the maximum. */
export function seEmployerRate(person: 'p1' | 'p2', I: Pick<CalcInputs, 'p1SEEmployerRate' | 'p2SEEmployerRate'>): number {
  return Math.min(SOLO_401K_PROFIT_SHARING_RATE, Math.max(0, I[`${person}SEEmployerRate`] ?? SOLO_401K_PROFIT_SHARING_RATE))
}

/** Pub. 560 worksheet steps 5-7: the chosen share of net earnings (20%, the reduced rate, at most), limited to the
 *  §401(a)(17) compensation limit at the 25% plan rate (not at 20%, which would clip earnings
 *  before applying the rate). The §415(c) dollar limit is applied by the callers. */
function employerContributionBeforeDollarCap(earnings: number, I: CalcInputs, rate: number): number {
  return Math.min(rate * earnings, SEP_PLAN_RATE * (I.irs401aSeventeenLimit || FALLBACK_401A17_LIMIT))
}

/** Solo 401(k) two-part contribution: an
 *  employee elective deferral — capped by the standard 401k base limit plus age-based
 *  catch-up, since a Solo 401(k)'s employee side is statutorily identical to any other
 *  401(k) — plus an employer profit-sharing contribution of `employerRate` (20% at most) of
 *  net self-employment earnings, limited by §401(a)(17) at the 25% plan rate the same way
 *  sepIraContribution is (SOLO_401K_PROFIT_SHARING_RATE — see its own comment for the
 *  citation; this is *not* the 25% figure often quoted for a corporate plan). The
 *  combined total is then clamped by §415(c) plus whatever catch-up headroom was *actually
 *  used* by the elective deferral: per IRC §414(v)(3)(A)(i), catch-up dollars are exempt
 *  from §415(c) counting only to the extent they were actually deferred beyond the base
 *  limit — a low deferral rate that never touches the base limit uses none of that
 *  headroom, even though the person is old enough to be catch-up-eligible. Worked example:
 *  a 52-year-old with $300,000 of net SE earnings and a 100% deferral rate gets $24,500
 *  deferral + $8,000 catch-up (all of it used, since the deferral hits the full $32,500
 *  ceiling) + $60,000 (20% × $300,000) profit-sharing = $92,500 uncapped, clamped to
 *  $80,000 ($72,000 + the full $8,000 catch-up headroom) by §415(c) plus catch-up.
 *  Contrast a 52-year-old with $400,000 of net SE earnings and a 1% deferral rate: only
 *  $4,000 is deferred, none of the $24,500 base limit (let alone the catch-up above it) is
 *  used, so the §415(c) clamp gets $0 of extra catch-up headroom — and the profit-sharing
 *  figure (comp-capped at $360,000 per §401(a)(17)) clamps the total to $72,000, not
 *  $80,000.
 *
 *  `alreadyDeferredElsewhere` (default 0): IRC §402(g) caps a person's COMBINED elective
 *  deferral across every 401(k)-type plan they hold in the same year — a W-2 job's 401(k)
 *  deferral and this Solo 401(k)'s own elective-deferral piece share one ceiling, not two
 *  independent ones. The caller (projection.ts/cashflow.ts) passes the person's already-
 *  computed W-2 401(k) deferral here so this function's own electiveDeferral — and
 *  therefore its own catch-up-used figure for the §415(c) clamp above — reflects only the
 *  §402(g) room actually left over, not the full standalone limit a person with no other
 *  401(k) would get. */
export function solo401kContribution(age: number, netSEEarnings: number, contribRate: number, I: CalcInputs, alreadyDeferredElsewhere = 0, employerRate = SOLO_401K_PROFIT_SHARING_RATE): Solo401kResult {
  const earnings = Math.max(0, netSEEarnings)
  // IRC §414(v)(2)(E): the ages-60–63 super catch-up replaces the standard age-50+
  // catch-up, it does not stack on top of it.
  const catchup = age >= 60 && age <= 63
    ? (I.irs401kSuperCatchupLimit || FALLBACK_401K_SUPER_CATCHUP)
    : age >= 50 ? (I.irs401kCatchupLimit || FALLBACK_401K_CATCHUP) : 0
  const usedElsewhere = Math.max(0, alreadyDeferredElsewhere)
  const combinedDeferralRoom = Math.max(0, I.irs401kLimit + catchup - usedElsewhere)
  const electiveDeferral = Math.min(earnings * Math.max(0, contribRate), combinedDeferralRoom)
  // §415(c)(1)(B) caps total additions at 100% of compensation, and the employer piece is
  // itself part of what is deducted from earned income (Pub. 560 worksheet), so with D already
  // deferred the employer piece can be at most (earnings − D) / 2. `netSEEarnings` here is plan
  // compensation: net profit less the deductible half of SE tax (seCompensation, tax.ts).
  const profitSharing = Math.min(employerContributionBeforeDollarCap(earnings, I, employerRate), Math.max(0, (earnings - electiveDeferral) / 2))
  const uncapped = electiveDeferral + profitSharing
  // Only the portion of catch-up actually deferred beyond the base limit widens the
  // §415(c) ceiling — see the function comment's worked contrast above. The base-limit
  // room this plan's own deferral can fill before touching catch-up is itself reduced by
  // whatever base-limit room the other plan already consumed (usedElsewhere).
  const remainingBaseRoom = Math.max(0, I.irs401kLimit - usedElsewhere)
  const catchupUsed = Math.max(0, Math.min(catchup, electiveDeferral - remainingBaseRoom))
  const cap = (I.irs415cLimit || FALLBACK_415C_LIMIT) + catchupUsed
  return { electiveDeferral, profitSharing, uncapped, contribution: Math.min(uncapped, cap, earnings) }
}

/** Employer match on a 401(k): a dollar-for-dollar match of the employee's deferral up to
 *  `matchRate` of compensation, with compensation capped at the §401(a)(17) limit. No deferral, no match. */
export function employerMatchDollars(
  salary: number, deferral: number, matchRate: number,
  I: Pick<CalcInputs, 'irs401aSeventeenLimit'>,
): number {
  const compensation = Math.min(Math.max(0, salary), I.irs401aSeventeenLimit || FALLBACK_401A17_LIMIT)
  return Math.max(0, Math.min(deferral, matchRate * compensation))
}

/** SEP-IRA employer-only contribution: the
 *  same rate (20% at most) Solo 401(k)'s profit-sharing component uses, applied to net
 *  self-employment earnings (see solo401kContribution's own comment for why 20%, not 25%,
 *  is the correct sole-proprietor figure), limited to the §401(a)(17) compensation limit at
 *  the 25% plan rate (Pub. 560 worksheet step 6) and then to §415(c). No employee-deferral
 *  component exists for this kind at all. Worked example: $400,000 of net SE earnings →
 *  20% × $400,000 = $80,000, under the $90,000 (25% × $360,000) comp-limit figure, then
 *  capped by §415(c) to $72,000 — not 25% of $400,000 ($100,000, wrong). */
export function sepIraContribution(netSEEarnings: number, I: CalcInputs, employerRate = SOLO_401K_PROFIT_SHARING_RATE): number {
  const earnings = Math.max(0, netSEEarnings)
  return Math.min(employerContributionBeforeDollarCap(earnings, I, employerRate), I.irs415cLimit || FALLBACK_415C_LIMIT)
}

/** SIMPLE IRA elective-deferral ceiling.
 *  Unlike eff401kLimit, the ages-60–63 super catch-up REPLACES the standard age-50+
 *  catch-up rather than stacking with it (a 61-year-old is
 *  capped at $17,000 + $5,250 = $22,250, not a further +$4,000 on top), so this function deliberately does not reuse eff401kLimit's additive convention
 *  for that age band. */
export function effSimpleLimit(age: number, I: CalcInputs): number {
  const base = I.irsSimpleLimit || FALLBACK_SIMPLE_LIMIT
  if (age >= 60 && age <= 63) return base + (I.irsSimpleSuperCatchupLimit || FALLBACK_SIMPLE_SUPER_CATCHUP)
  if (age >= 50) return base + (I.irsSimpleCatchupLimit || FALLBACK_SIMPLE_CATCHUP)
  return base
}

/** SIMPLE IRA's time-windowed early-withdrawal penalty: 25% within the account's first two years of
 *  participation, the standard 10% after — layered on top of (not a replacement for) the
 *  existing age-59½ exemption, which the caller (projection.ts) checks separately before
 *  calling this. The static ACCOUNT_KINDS.earlyWithdrawalPenaltyRate('simpleIra') field
 *  describes the post-window 10% rate only; this dedicated function is the one place the
 *  25% figure lives, mirroring eff457bLimit's own precedent for a kind whose real rule
 *  doesn't fit the generic static-rate table. "First two years" is measured from the
 *  account's first contribution year to the current projection year — a difference of 0 or
 *  1 (this year or the year immediately after the first contribution) is inside the
 *  window; 2 or more is not. Worked example: a $10,000 withdrawal produces $2,500 (25%)
 *  inside the first two years, $1,000 (10%) after. */
export function simpleIraPenaltyRate(currentYear: number, firstContribYear: number): number {
  return (currentYear - firstContribYear) < 2 ? SIMPLE_EARLY_WITHDRAWAL_PENALTY : EARLY_WITHDRAWAL_PENALTY
}

export type SelfEmployedPlan = 'solo401k' | 'sep' | 'simple' | 'none'

/** The one retirement plan a person's self-employment earnings fund. The rules allow one
 *  employer contribution across a person's plans (IRC §404(a)(7)-(8), Pub. 560 about 20% in
 *  total) and a SIMPLE IRA can't sit beside another plan of the same business (§408(p)(2)(D)),
 *  so the plans are exclusive. Election comes from the inputs already on screen: a SIMPLE
 *  deferral, else a Solo 401(k) deferral rate or balance, else a SEP-IRA balance, else a
 *  SIMPLE balance. With none of those entered there is no plan, so nothing is contributed. */
export function selfEmployedPlan(person: 'p1' | 'p2', I: CalcInputs): SelfEmployedPlan {
  if ((I[`${person}SimpleContrib`] || 0) > 0) return 'simple'
  if ((I[`${person}Solo401kContribRate`] || 0) > 0 || (I[`${person}Solo401kBalance`] || 0) > 0) return 'solo401k'
  if ((I[`${person}SepIraBalance`] || 0) > 0) return 'sep'
  if ((I[`${person}SimpleIraBalance`] || 0) > 0) return 'simple'
  return 'none'
}

/** Self-employment earnings and no plan entered: older versions put about 20% of them in a Solo 401(k) anyway. */
export function earnsWithNoSelfEmployedPlan(person: 'p1' | 'p2', I: CalcInputs): boolean {
  return (I[`${person}NetSEEarnings`] || 0) > 0 && (person === 'p1' || I.p2Enabled !== 0) && selfEmployedPlan(person, I) === 'none'
}

const NO_SOLO_401K: Solo401kResult = { electiveDeferral: 0, profitSharing: 0, uncapped: 0, contribution: 0 }

export function soloIfElected(person: 'p1' | 'p2', age: number, netSEEarnings: number, I: CalcInputs, alreadyDeferredElsewhere = 0): Solo401kResult {
  return selfEmployedPlan(person, I) === 'solo401k'
    ? solo401kContribution(age, netSEEarnings, I[`${person}Solo401kContribRate`] || 0, I, alreadyDeferredElsewhere, seEmployerRate(person, I))
    : NO_SOLO_401K
}

export function sepIfElected(person: 'p1' | 'p2', netSEEarnings: number, I: CalcInputs): number {
  return selfEmployedPlan(person, I) === 'sep' ? sepIraContribution(netSEEarnings, I, seEmployerRate(person, I)) : 0
}

/** SIMPLE IRA employer contribution on a self-employed person: the 3% match is paid on the
 *  deferral actually made (§408(p)(2)(A)(iii)), up to the match rate of net earnings. */
export function simpleEmployerIfElected(person: 'p1' | 'p2', netSEEarnings: number, simpleDeferral: number, I: CalcInputs): number {
  if (selfEmployedPlan(person, I) !== 'simple') return 0
  const rate = I[`${person}SimpleMatchRate`] ?? SIMPLE_DEFAULT_MATCH_RATE
  return Math.max(0, Math.min(simpleDeferral, rate * Math.max(0, netSEEarnings)))
}
