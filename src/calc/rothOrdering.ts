import { EARLY_WITHDRAWAL_AGE, EARLY_WITHDRAWAL_PENALTY } from '../constants/financial.js'
import type { RothConversionEntry } from '../types/index.js'

/**
 * Roth IRA's real withdrawal-ordering rule (IRS Pub 590-B): a non-qualified distribution
 * draws contribution basis first (always tax- and penalty-free), then conversions
 * oldest-year-first — each carrying its own independent 5-year recapture clock — then
 * earnings (taxable as ordinary income, plus a 10% penalty if under 59½). This is a genuine
 * FIFO/threshold rule, not a pro-rata fraction the way Traditional IRA basis (ira.ts) or
 * HSA's medical/non-medical split (hsa.ts) are — the tax-free share of a $10 withdrawal and
 * a $10,000 withdrawal from the same account are not the same fraction, so this module
 * cannot be reduced to a single ratio the way those two are. roth401k (below) has no such
 * ordering — every distribution is pro-rata, so it *is* a ratio, same shape as tradIra's.
 *
 * roth401k's own qualified-distribution clock: in-plan Roth 401(k) mechanics have their own age-59½-plus-5-years test
 * (§402A(d)(2)), anchored to the plan's first Roth 401(k) contribution, a distinct clock from the IRA's. Entered Roth
 * 401(k) balances exist now, so a distribution is qualified on the same test as the person's Roth IRA (the
 * RothFirstContributionYear anchor); there is no separate Roth 401(k) first-contribution-year input. A non-qualified
 * distribution splits pro rata, with an entered balance counted as all earnings.
 */

/** Roth IRA is qualified — fully tax- and penalty-free, no ordering applied at all — once
 *  the owner is 59½ AND the account itself (not any one conversion) has been open 5 years.
 *  Distinct from EARLY_WITHDRAWAL_AGE's usual role (the standard 10%-penalty age gate): the
 *  same 59½ figure is the correct statutory age for this test too (Pub 590-B uses the same
 *  age both rules key off), so this reuses the existing constant rather than introducing a
 *  second one that happens to hold the same number — but the two clocks (this account-level
 *  one, and each conversion's own 5-year clock below) are genuinely different tests and are
 *  never conflated in code. */
export function isRothIraQualified(age: number, firstContributionYear: number, currentYear: number): boolean {
  return age >= EARLY_WITHDRAWAL_AGE && (currentYear - firstContributionYear) >= 5
}

export interface RothIraWithdrawalResult {
  /** Contribution basis consumed — always tax- and penalty-free. */
  basisWithdrawn: number
  /** Total conversion principal consumed, oldest-year-first, across as many ledger entries
   *  as the withdrawal reaches. */
  conversionPrincipalWithdrawn: number
  /** 10% recapture penalty on whatever share of conversionPrincipalWithdrawn came from a
   *  taxable (taxable: 1) entry whose own 5-year clock had not yet run. A taxable: 0 entry
   *  (backdoor Roth — nondeductible basis converted) never carries this penalty, regardless
   *  of its clock, since those dollars were never taxable to begin with. */
  conversionRecapturePenalty: number
  /** Remainder attributed to earnings — ordinary income, plus a 10% penalty pre-59½, when
   *  this whole withdrawal is non-qualified (the caller's job to gate; this function always
   *  assumes non-qualified, since isRothIraQualified is checked by the caller first). */
  earningsWithdrawn: number
  /** Contribution basis running total after this withdrawal. */
  remainingBasis: number
  /** Ledger after FIFO consumption — fully drained entries dropped, partially drained
   *  entries reduced, untouched entries carried forward unchanged. */
  remainingLedger: RothConversionEntry[]
}

/**
 * Applies a non-qualified rothIra withdrawal of `distributed` dollars against the running
 * contribution-basis total and conversion ledger, oldest-year-first. The caller is
 * responsible for the qualified-distribution gate (isRothIraQualified) — this function
 * always applies ordering, so it should only be called for a withdrawal already known to be
 * non-qualified.
 */
export function withdrawFromRothIra(
  distributed: number,
  contribBasis: number,
  ledger: readonly RothConversionEntry[],
  currentYear: number,
): RothIraWithdrawalResult {
  let remaining = Math.max(0, distributed)

  const basisWithdrawn = Math.min(remaining, Math.max(0, contribBasis))
  remaining -= basisWithdrawn
  const remainingBasis = contribBasis - basisWithdrawn

  // Oldest-year-first — a fresh sort rather than assuming the caller's ledger is already
  // ordered (contributions/conversions can be appended out of chronological order across
  // the two conversion pathways in the same loop year, projection.ts). Within one year the
  // taxable portion comes out first (Reg. §1.408A-6 A-8(b)), so a conversion split into a
  // nontaxable and a taxable entry is ordered by the rule, not by push order.
  const sorted = [...ledger].sort((a, b) => a.year - b.year || b.taxable - a.taxable)
  let conversionPrincipalWithdrawn = 0
  let conversionRecapturePenalty = 0
  const remainingLedger: RothConversionEntry[] = []
  for (const entry of sorted) {
    if (remaining <= 0) {
      remainingLedger.push(entry)
      continue
    }
    const consumed = Math.min(remaining, entry.amount)
    remaining -= consumed
    conversionPrincipalWithdrawn += consumed
    const clockRun = currentYear - entry.year >= 5
    if (entry.taxable === 1 && !clockRun) {
      conversionRecapturePenalty += consumed * EARLY_WITHDRAWAL_PENALTY
    }
    const leftover = entry.amount - consumed
    if (leftover > 0) remainingLedger.push({ ...entry, amount: leftover })
  }

  const earningsWithdrawn = Math.max(0, remaining)
  return { basisWithdrawn, conversionPrincipalWithdrawn, conversionRecapturePenalty, earningsWithdrawn, remainingBasis, remainingLedger }
}

export interface Roth401kWithdrawalResult {
  /** Tax/penalty-free contribution-equivalent share (Mega Backdoor deposits) of this
   *  withdrawal. */
  contribWithdrawn: number
  /** Taxable/penalized-if-non-qualified earnings share. */
  earningsWithdrawn: number
  /** Running contribution-equivalent total after this withdrawal. */
  remainingContribBasis: number
}

/**
 * roth401k's real rule: pro-rata between its own contribution-equivalent running total
 * (Mega Backdoor deposits — the only source, since this kind has no employee-elective-Roth
 * input of its own in this build) and earnings, on *every* distribution — no
 * contributions-first ordering, no FIFO. Unlike rothIra's ordering above, this genuinely is
 * a constant ratio for a given pre-draw balance/basis snapshot, so (like tradIra's own basis
 * fraction) it can be computed once and reapplied to however much actually gets drawn.
 * A qualified distribution (§402A(d)(2): 59½ and five years since the first Roth contribution) is tax- and
 * penalty-free in full, so `qualified` treats the whole draw as non-taxable; basis is still reduced pro rata.
 */
export function withdrawFromRoth401k(distributed: number, contribBasis: number, balanceBeforeDraw: number, qualified = false): Roth401kWithdrawalResult {
  const d = Math.max(0, distributed)
  if (d <= 0 || balanceBeforeDraw <= 0) {
    return { contribWithdrawn: qualified ? d : 0, earningsWithdrawn: qualified ? 0 : d, remainingContribBasis: contribBasis }
  }
  const fraction = Math.min(1, Math.max(0, contribBasis) / balanceBeforeDraw)
  const basisShare = d * fraction
  const remainingContribBasis = Math.max(0, contribBasis - basisShare)
  if (qualified) return { contribWithdrawn: d, earningsWithdrawn: 0, remainingContribBasis }
  return { contribWithdrawn: basisShare, earningsWithdrawn: d - basisShare, remainingContribBasis }
}
