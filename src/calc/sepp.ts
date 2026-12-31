// 72(t) Substantially Equal Periodic Payments (Rev. Rul. 2002-62). Three IRS-approved
// methods exist; this build models the two this app's calculator (EarlyWithdrawal.tsx)
// exposes — Fixed Amortization and Fixed Annuitization, which share the same standard
// level-payment annuity formula and, once set, are fixed in nominal dollars for the life
// of the series (see calcSEPPAmortization below) — plus the RMD method (calcSEPPRMD),
// which recalculates every year off the account's own balance.

import { EARLY_WITHDRAWAL_AGE } from '../constants/financial.js'

/** Yearly payments in a series that starts at `startAge`: the projection pays once a year while
 *  age < max(59½, start + 5), so a start at 45 makes 15 payments (ages 45–59), not 14.5. */
export function seppPaymentYears(startAge: number): number {
  if (startAge <= 0) return 0
  return Math.ceil(Math.max(EARLY_WITHDRAWAL_AGE, startAge + 5) - startAge)
}

/**
 * Fixed Amortization / Fixed Annuitization method: the balance amortized over the
 * participant's IRS Single Life Expectancy divisor (singleLifeExpectancy, rmd.ts) at a
 * chosen interest rate — the standard level-payment annuity PMT formula.
 *
 * `afr` is capped by Notice 2022-6 at the greater of 5% or 120% of the federal mid-term
 * rate for either of the two months before distributions begin — a rate that changes
 * monthly and isn't tracked as an app constant, so this function takes `afr` as given
 * rather than validating it; SEPP_AFR_SAFE_HARBOR (financial.ts) is the safe-regardless
 * floor the SEPP input check (utils/planWarnings.ts) warns against exceeding.
 */
export function calcSEPPAmortization(balance: number, afr: number, lifeExpYears: number): number {
  if (balance <= 0 || afr <= 0 || lifeExpYears <= 0) return 0
  return (balance * afr) / (1 - Math.pow(1 + afr, -lifeExpYears))
}

/**
 * RMD method: balance ÷ that year's IRS Single Life Expectancy divisor — the only one of
 * the three approved methods that recalculates annually (the account balance moves with
 * market performance; the other two fix the payment for the life of the series instead).
 */
export function calcSEPPRMD(balance: number, lifeExpYears: number): number {
  if (balance <= 0 || lifeExpYears <= 0) return 0
  return balance / lifeExpYears
}
