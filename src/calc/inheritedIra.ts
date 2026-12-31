import { r2 } from '../format/index.js'
import { singleLifeExpectancy } from './rmd.js'
import { computeRmdAmount } from './accounts.js'
import { capList } from './bounds.js'
import type { CalcInputs, InheritedIraEntry } from '../types/index.js'

/** An entry only takes effect once it has a positive balance and a decedent's death year —
 *  the same usable-entry shape as nqdcIsUsable/pensionIsUsable (projection.ts). */
const inheritedIraIsUsable = (e: InheritedIraEntry): boolean => e.balance > 0 && e.decedentDeathYear > 0

export function getP1InheritedIraEntries(I: CalcInputs): InheritedIraEntry[] {
  return Array.isArray(I.p1InheritedIraEntries) ? capList(I.p1InheritedIraEntries).filter(inheritedIraIsUsable) : []
}

export function getP2InheritedIraEntries(I: CalcInputs): InheritedIraEntry[] {
  return Array.isArray(I.p2InheritedIraEntries) ? capList(I.p2InheritedIraEntries).filter(inheritedIraIsUsable) : []
}

/**
 * The single-life-expectancy divisor an entry's annual required distribution is fixed
 * against for its entire remaining life — anchored to the BENEFICIARY's own age in the
 * first distribution year (the calendar year after the year of death: decedentDeathYear +
 * 1, so died 2024, first distribution 2025).
 *
 * Real §401(a)(9) final regulations (2024) use the *longer* of the decedent's or the
 * beneficiary's remaining single life expectancy for the "hybrid" 10-year-rule-with-RMDs
 * case (a decedent who had already begun their own RMDs before death). This codebase has
 * no decedent-age data anywhere in FireInputs — only the beneficiary's own age/birth year
 * — so a decedent-based expectancy can't be computed at all here. Using the beneficiary's
 * own single life expectancy (the existing SEPP_SINGLE_LIFE_TABLE/singleLifeExpectancy in
 * rmd.ts — the same table real inherited-IRA stretch RMDs use) is the defensible
 * approximation for that hybrid case, and is not an approximation at all for the stretch
 * (EDB) case below, where the beneficiary's own expectancy is always the correct
 * real-world basis. This is a documented simplification.
 */
export function inheritedIraInitialDivisor(entry: InheritedIraEntry, beneficiaryCurrentAge: number, currentYear: number): number {
  const firstDistributionYear = entry.decedentDeathYear + 1
  const ageAtFirstDistribution = beneficiaryCurrentAge + (firstDistributionYear - currentYear)
  return singleLifeExpectancy(ageAtFirstDistribution)
}

export interface InheritedIraYearResult {
  /** Total amount distributed this year, regardless of source type — what actually leaves
   *  the tracked balance and what the household actually receives. */
  distribution: number
  /** The portion of `distribution` that feeds ordinary income (and therefore all 5
   *  ordinary-income/ACA-MAGI/IRMAA-MAGI/SS-provisional-income/NIIT-MAGI bases) — equal to
   *  `distribution` for a traditional entry, always 0 for a Roth entry. A Roth-sourced
   *  distribution is tax-free but still leaves the balance on exactly the same forced
   *  schedule — the legal distribution requirement applies regardless of tax character. */
  taxableIncome: number
}

export const ZERO_INHERITED_IRA_RESULT: InheritedIraYearResult = { distribution: 0, taxableIncome: 0 }

/**
 * One entry's required distribution for calendar `year`, given its already-fixed initial
 * divisor (inheritedIraInitialDivisor) and its balance as of the end of the prior year —
 * the same "prior year-end balance" basis every other RMD-applicable kind in this engine
 * already uses (computeRmdAmount, accounts.ts; requiredRmdByKind's own prevP1RmdBal in
 * projection.ts). Returns $0 for both fields before the first distribution year or once
 * the balance is exhausted.
 *
 * First distribution year = decedentDeathYear + 1 (real law: distributions begin the
 * calendar year after death), so `yearsSinceDeath = year - decedentDeathYear` is 1 in that
 * first year (died 2024 -> first distribution
 * 2025 -> yearsSinceDeath 1).
 *
 * Two distribution regimes (InheritedIraEntry.rule):
 *
 * - 'stretch' (eligible designated beneficiary): a standard single-life-expectancy RMD
 *   every year, indefinitely — no forced final-year emptying. The divisor is fixed once
 *   (inheritedIraInitialDivisor) and decremented by exactly 1.0 per subsequent year — the
 *   standard, and since 2022 the IRS-mandated, method for inherited accounts (a fresh
 *   table lookup at the beneficiary's *current* age every year is the "recalculating"
 *   method the IRS discontinued for most beneficiaries). Floored at 1.0 — once the
 *   decrementing count reaches 1.0, the remaining balance must be fully distributed — so a
 *   long-lived entry never divides by zero or a negative number. This floor is specific to
 *   the decrementing single-life-expectancy method used here (SEPP_SINGLE_LIFE_TABLE /
 *   singleLifeExpectancy, rmd.ts) and is independent of RMD_TABLE (the Uniform Lifetime
 *   Table), which has its own real, non-clamped values through age 120.
 *
 * - '10-year' (SECURE Act, most non-spouse beneficiaries): the entire remaining balance is
 *   distributed in year 10 (decedentDeathYear + 10) — this call itself *satisfies* year
 *   10's RMD by construction (the whole remaining balance is, by definition, >= any
 *   divisor-based amount), not an additional distribution on top of one. Years 1-9 depend
 *   on hadBegunRMDs:
 *     - true: the decedent had already begun their own RMDs, so the §401(a)(9) 2024 final
 *       regulations require annual RMDs during the window too (not just a year-10 lump
 *       sum) — computed with the same fixed-then-decremented divisor as the stretch case
 *       above (see inheritedIraInitialDivisor's own doc comment for why beneficiary-based,
 *       not decedent-based).
 *     - false: the decedent had not yet begun RMDs, so no annual minimum is legally
 *       required in years 1-9 ("free-form by year 10"). A real beneficiary optimizing
 *       taxes might voluntarily spread withdrawals across the window, but this app has no
 *       discretionary-withdrawal mechanism for a kind that deliberately bypasses the
 *       withdrawal waterfall entirely (see the architecture note in projection.ts) — so
 *       this is modeled as $0 in years 1-9 and the full remaining balance in year 10. A
 *       documented simplification: it understates years 1-9 tax exposure and concentrates
 *       it into year 10 relative to a real beneficiary's own voluntary spread.
 */
export function inheritedIraDistributionForYear(
  entry: InheritedIraEntry,
  year: number,
  initialDivisor: number,
  priorYearEndBalance: number,
): InheritedIraYearResult {
  if (priorYearEndBalance <= 0) return ZERO_INHERITED_IRA_RESULT
  const yearsSinceDeath = year - entry.decedentDeathYear
  if (yearsSinceDeath < 1) return ZERO_INHERITED_IRA_RESULT

  const decrementingDivisor = () => Math.max(1.0, initialDivisor - (yearsSinceDeath - 1))

  let distribution: number
  if (entry.rule === '10-year') {
    if (yearsSinceDeath >= 10) {
      distribution = priorYearEndBalance
    } else if (entry.hadBegunRMDs !== 0 && entry.sourceType !== 'roth') {
      // Strictly `!== 0` rather than `=== 1`: hadBegunRMDs is a narrow 0|1 union at the
      // TypeScript level, so only a hand-edited/migrated active.json or scenarios.json (or
      // a future non-TypeScript caller) could ever hold anything else — but on that path, a
      // malformed value defaults to the annual-RMD-required branch, not the $0-until-year-10
      // one, matching this file's own "overstate exposure, never understate" convention
      // rather than silently zeroing years 1-9's income.
      distribution = computeRmdAmount(priorYearEndBalance, decrementingDivisor())
    } else {
      // Also every inherited Roth: Reg. §1.408A-6 A-14(b) treats the Roth owner as having died
      // before the required beginning date, whatever their actual age.
      distribution = 0
    }
  } else {
    // 'stretch' — no forced final-year emptying, ever.
    distribution = computeRmdAmount(priorYearEndBalance, decrementingDivisor())
  }
  // Paid in whole dollars, except that a payout leaving under $1 takes the balance with it: stranded cents would
  // otherwise compound and come back years later as a $1 distribution.
  const rounded = r2(Math.min(distribution, priorYearEndBalance))
  distribution = distribution > 0 && priorYearEndBalance - rounded < 1 ? priorYearEndBalance : rounded
  // Strictly `!== 'roth'` rather than `=== 'traditional'`, for the same reason as
  // hadBegunRMDs above: sourceType is a narrow 'traditional'|'roth' union, so a malformed
  // value can only reach here via corrupted/hand-edited data — and defaults to taxable
  // rather than silently treating an unrecognized source as tax-free.
  const taxableIncome = entry.sourceType !== 'roth' ? distribution : 0
  return { distribution, taxableIncome }
}
