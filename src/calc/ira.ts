import { r2 } from '../format/index.js'
import type { RothConversionEntry } from '../types/index.js'

/**
 * Splits the combined Traditional + Roth IRA limit between the two once the Roth-eligible
 * share (`rothRoom`, from the existing `rothEligible` phase-out function) is known. Whatever
 * room the phase-out excludes from Roth remains available as a Traditional (possibly
 * nondeductible) contribution — the mechanism that makes backdoor Roth work. A high earner
 * with `rothRoom === 0` gets the full combined limit back here; someone fully under the
 * phase-out floor gets `0` — nothing is *forced* into Traditional, but the room is not
 * double-counted across both kinds either.
 */
export function traditionalIraRoom(limit: number, rothRoom: number): number {
  return Math.max(0, limit - rothRoom)
}

export interface IraDeductionBand {
  lo: number
  hi: number
}

export interface IraDeductionBands {
  /** Band that applies when the owner is themself covered by a workplace plan. */
  covered: IraDeductionBand
  /** Band that applies when the owner is NOT covered but their spouse is — a separate,
   *  higher Pub 590-A band. Ignored for a single filer (no spouse). */
  spousalNotCovered: IraDeductionBand
}

/**
 * The shared §219(g) phase-out arithmetic, also applied to the Roth limit by §408A(c)(3)(A):
 * the limit is reduced pro rata across the band, the reduction is rounded down to the next
 * $10 (§219(g)(2)(C)), and a limit that is reduced but not to zero is never below $200
 * (§219(g)(2)(B)).
 */
export function applyIraPhaseout(limit: number, income: number, lo: number, hi: number): number {
  if (income <= lo) return limit
  if (income >= hi) return 0
  const reduction = Math.floor(limit * (income - lo) / (hi - lo) / 10) * 10
  return Math.max(200, limit - reduction)
}

/**
 * Dollar ceiling of a Traditional IRA contribution that is deductible, per the Pub 590-A
 * income-based phase-out — a separate rule from the Roth contribution phase-out above.
 * Three cases: covered by a workplace plan uses `bands.covered`; not covered but the
 * spouse is uses `bands.spousalNotCovered` (a separate, higher MFJ-only band); neither
 * spouse covered is fully deductible regardless of income.
 */
export function tradIraDeductionRoom(
  limit: number,
  income: number,
  ownCoveredByWorkplacePlan: boolean,
  spouseCoveredByWorkplacePlan: boolean,
  bands: IraDeductionBands,
): number {
  const band = ownCoveredByWorkplacePlan
    ? bands.covered
    : (spouseCoveredByWorkplacePlan ? bands.spousalNotCovered : null)
  if (!band) return limit
  return applyIraPhaseout(limit, income, band.lo, band.hi)
}

export interface TradIraContributionSplit {
  /** Actual amount contributed to the Traditional IRA this year, after the combined-limit
   *  cap (independent of whatever was separately contributed to Roth). */
  contributed: number
  /** The portion of `contributed` that is deductible, per the Pub 590-A deduction
   *  phase-out (tradIraDeductionRoom) — does not add to basis. */
  deductible: number
  /** The portion of `contributed` that is nondeductible (Form 8606 basis) — whatever the
   *  deduction phase-out excludes. */
  nondeductible: number
}

/**
 * How much of a requested Traditional IRA contribution actually fits under the combined
 * limit, and how much of it is deductible vs. nondeductible (Form 8606 basis). Deductibility
 * is governed entirely by `deductionRoom` (the Pub 590-A phase-out, independent of whether
 * Roth room went unused) — not by how much Roth-eligible room the person's own Roth
 * contribution left on the table, which is a different IRS rule.
 *
 * `rothRoomUsedByRothContrib` is whatever the person's own Roth contribution actually
 * consumed of their Roth-eligible room this year — only the combined-limit room-availability
 * split (`traditionalIraRoom`) depends on it.
 */
export function tradIraContributionSplit(
  requestedContrib: number,
  limit: number,
  rothRoomUsedByRothContrib: number,
  deductionRoom: number,
): TradIraContributionSplit {
  const combinedRoomLeft = traditionalIraRoom(limit, rothRoomUsedByRothContrib)
  const contributed = Math.max(0, Math.min(requestedContrib, combinedRoomLeft))
  const deductible = Math.min(contributed, Math.max(0, deductionRoom))
  const nondeductible = contributed - deductible
  return { contributed, deductible, nondeductible }
}

/**
 * Total of a person's IRA-specific early-withdrawal-penalty exception amounts for the year
 * (Pub 590-B), capped so the exemption can never exceed the actual taxable distribution.
 * `firstHomeBuyerAmt` is expected to already be capped against the $10,000 *lifetime*
 * allowance by the caller (projection.ts tracks a running per-person remaining balance
 * across loop years) — this function only applies the per-year taxable-distribution cap,
 * the same as every other exception amount here.
 */
export function iraEarlyWithdrawalExemptAmount(
  taxableDistributed: number,
  firstHomeBuyerAmt: number,
  higherEdAmt: number,
  medicalAmt: number,
  healthInsUnemployedAmt: number,
): number {
  const exempt = Math.max(0, firstHomeBuyerAmt)
    + Math.max(0, higherEdAmt) + Math.max(0, medicalAmt) + Math.max(0, healthInsUnemployedAmt)
  return Math.min(Math.max(0, taxableDistributed), exempt)
}

export interface TradIraConversionResult {
  /** Actual dollars moved from Traditional IRA to Roth IRA — capped by the pre-conversion
   *  balance, since you cannot convert money that isn't there. */
  converted: number
  /** Pro-rata tax-free share of `converted`, per Form 8606 (basis / pre-conversion balance). */
  taxFree: number
  /** Pro-rata taxable share of `converted` — ordinary income in the conversion year. */
  taxable: number
  /** Remaining nondeductible basis after this conversion. */
  remainingBasis: number
  /** One entry per nonzero share — a backdoor (100% basis) conversion produces exactly one
   *  `taxable: 0` entry; a fully pre-tax conversion produces exactly one `taxable: 1` entry;
   *  a mixed pro-rata conversion produces both, so a per-conversion 5-year recapture penalty
   *  can apply only to the taxable share, matching real Form 8606 mechanics rather than
   *  forcing one flag to describe a partially-taxable dollar amount. */
  ledgerEntries: RothConversionEntry[]
}

/**
 * Form 8606 pro-rata: every dollar converted carries the same basis fraction as the account
 * as a whole at the moment of conversion — not "convert basis first." Traditional IRA basis
 * is one cumulative aggregate figure (not per-contribution lots), so the fraction is simply
 * basis / balance just before this conversion. The balance in that fraction is every IRA the
 * owner holds (IRC §408(d)(2)(A)): `otherIraBalance` is the SEP and SIMPLE IRA balances,
 * which dilute the basis fraction but are not themselves converted.
 */
export function applyTradIraConversion(
  balanceBeforeConversion: number,
  basisBeforeConversion: number,
  requestedConvertAmount: number,
  year: number,
  otherIraBalance = 0,
): TradIraConversionResult {
  const converted = Math.max(0, Math.min(requestedConvertAmount, balanceBeforeConversion))
  const aggregateBalance = balanceBeforeConversion + Math.max(0, otherIraBalance)
  const basisFraction = aggregateBalance > 0
    ? Math.min(1, basisBeforeConversion / aggregateBalance)
    : 0
  const taxFree = r2(converted * basisFraction)
  const taxable = converted - taxFree
  const remainingBasis = Math.max(0, basisBeforeConversion - taxFree)

  const ledgerEntries: RothConversionEntry[] = []
  if (taxFree > 0) ledgerEntries.push({ amount: taxFree, year, taxable: 0 })
  if (taxable > 0) ledgerEntries.push({ amount: taxable, year, taxable: 1 })

  return { converted, taxFree, taxable, remainingBasis, ledgerEntries }
}
