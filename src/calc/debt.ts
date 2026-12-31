import { r2 } from '../format/index'
import { MAX_MORTGAGE_TERM_YEARS, MORTGAGE_RATE_SUSPECT, PMI_CANCEL_LTV } from '../constants/financial.js'
import { isRetiredAt } from './tax.js'
import type { CalcInputs } from '../types/index.js'

const boundTerm = (termYears: number): number => Math.min(termYears, MAX_MORTGAGE_TERM_YEARS)

export function annualDebtPayment(balance: number, monthly: number): number {
  if (!balance || balance <= 0 || !monthly) return 0
  return Math.min(balance, monthly * 12)
}

/** Balance after one year of monthly payments with monthly compounding, the way debtPayoffYears
 *  and the Debts tab step it. Payments stop once the balance is cleared. */
export function debtBalanceAfterYear(balance: number, annualRate: number, monthly: number): number {
  if (!balance || balance <= 0) return 0
  const r = annualRate / 12
  let b = balance
  for (let m = 0; m < 12 && b > 0; m++) b = Math.max(0, b * (1 + r) - (monthly || 0))
  return b
}

export function debtPayoffYears(balance: number, monthly: number, rate: number): number | null {
  if (!balance || !monthly || monthly <= 0) return null
  const r = rate / 12
  let b = balance, m = 0
  while (b > 0 && m < 600) { b = b * (1 + r) - monthly; m++ }
  return m >= 600 ? null : Math.ceil(m / 12)
}

export function totalInterestCost(balance: number, monthly: number, rate: number): number {
  if (!balance || !monthly || monthly <= 0) return 0
  const r = rate / 12
  let b = balance, total = 0, m = 0
  while (b > 0 && m < 600) { const int = b * r; b = b * (1 + r) - monthly; total += int; m++ }
  return Math.max(0, total)
}

export function monthlyMortgagePayment(principal: number, rate: number, termYears: number): number {
  if (!principal || !termYears) return 0
  const r = (rate || 0) / 12
  const n = boundTerm(termYears) * 12
  if (r === 0) return principal / n
  return principal * (r * Math.pow(1 + r, n)) / (Math.pow(1 + r, n) - 1)
}

// Returns actual months to payoff accounting for extra principal payments.
export function mortgagePayoffMonths(principal: number, rate: number, termYears: number, extraMonthly = 0): number {
  if (!principal || !termYears) return 0
  const r = (rate || 0) / 12
  const pmt = monthlyMortgagePayment(principal, rate, termYears) + extraMonthly
  const maxM = boundTerm(termYears) * 12
  let b = principal, m = 0
  while (b > 0 && m < maxM) { b = b * (1 + r) - pmt; m++ }
  return m
}

/** Monthly PMI payments owed before the balance is down to the share of the price where PMI can be
 *  cancelled. 0 when the loan starts there. The $1 slack absorbs a down payment rounded to the dollar. */
export function pmiPaymentCount(price: number, principal: number, rate: number, termYears: number, extraMonthly = 0): number {
  const target = price * PMI_CANCEL_LTV + 1
  if (!(principal > target) || !termYears) return 0
  const r = (rate || 0) / 12
  const pmt = monthlyMortgagePayment(principal, rate, termYears) + extraMonthly
  const maxM = boundTerm(termYears) * 12
  let b = principal, m = 0
  while (b > target && m < maxM) { b = b * (1 + r) - pmt; m++ }
  return m
}

/** PMI charged in one year of ownership, counting only the months before it is cancelled. */
export function pmiInYear(monthly: number, paymentCount: number, yearsOwned: number): number {
  return monthly * Math.min(12, Math.max(0, paymentCount - yearsOwned * 12))
}

export function mortgageBalance(principal: number, rate: number, termYears: number, paymentsMade: number, extraMonthly = 0): number {
  if (!principal || !termYears) return 0
  termYears = boundTerm(termYears)
  if (extraMonthly > 0) {
    const r = (rate || 0) / 12
    const pmt = monthlyMortgagePayment(principal, rate, termYears) + extraMonthly
    let b = principal
    const lastPayment = Math.min(paymentsMade, termYears * 12)
    for (let m = 0; m < lastPayment && b > 0; m++) b = b * (1 + r) - pmt
    return Math.max(0, b)
  }
  const r = (rate || 0) / 12
  const n = termYears * 12
  const pmt = monthlyMortgagePayment(principal, rate, termYears)
  if (paymentsMade >= n) return 0
  if (r === 0) return Math.max(0, principal - pmt * paymentsMade)
  return principal * Math.pow(1 + r, paymentsMade) - pmt * (Math.pow(1 + r, paymentsMade) - 1) / r
}

export function totalMortgageInterest(principal: number, rate: number, termYears: number, extraMonthly = 0): number {
  if (!principal || !(rate > 0) || !termYears) return 0
  termYears = boundTerm(termYears)
  if (extraMonthly > 0) {
    const r = rate / 12
    const pmt = monthlyMortgagePayment(principal, rate, termYears) + extraMonthly
    let b = principal, total = 0
    const maxM = termYears * 12
    for (let m = 0; m < maxM && b > 0; m++) {
      total += b * r
      b = b * (1 + r) - pmt
    }
    return Math.max(0, total)
  }
  return monthlyMortgagePayment(principal, rate, termYears) * termYears * 12 - principal
}

// 0% is a real down payment, tax rate or loan rate, so only a missing or non-numeric value
// falls back. A 0-year term has no meaning, so it falls back to 30.
const finiteOr = (value: number | undefined, fallback: number): number =>
  Number.isFinite(value) ? (value as number) : fallback

/**
 * The loan on a home already owned, from what a mortgage statement shows: balance, principal and interest payment, and
 * years left. Those three fix the interest rate, so it is worked out rather than asked for. The payment is always charged
 * as entered: when no rate from 0% to MORTGAGE_RATE_SUSPECT fits the three, the rate stops there and the payoff date
 * moves instead (`termYrs` then differs from `yearsLeft`, which the home warning reports). A blank payment is an equal
 * share of the balance with no interest, and blank years are 30.
 */
export function ownedHomeLoan(I: Pick<CalcInputs, 'homeBalanceOwed' | 'homeMonthlyPI' | 'homeYearsLeft'>): {
  principal: number; rate: number; termYrs: number; yearsLeft: number
} {
  const principal = Math.max(0, I.homeBalanceOwed || 0)
  const payment = I.homeMonthlyPI || 0
  const yearsLeft = I.homeYearsLeft > 0 ? boundTerm(I.homeYearsLeft) : 30
  if (!principal) return { principal: 0, rate: 0, termYrs: 0, yearsLeft }
  if (!(payment > 0)) return { principal, rate: 0, termYrs: yearsLeft, yearsLeft }

  const monthsAtNoInterest = principal / payment
  // Within one payment is a 0% loan whose payment was rounded, not a loan that runs over.
  if (monthsAtNoInterest >= yearsLeft * 12) {
    return { principal, rate: 0, termYrs: monthsAtNoInterest < yearsLeft * 12 + 1 ? yearsLeft : boundTerm(monthsAtNoInterest / 12), yearsLeft }
  }
  if (payment >= monthlyMortgagePayment(principal, MORTGAGE_RATE_SUSPECT, yearsLeft)) {
    const r = MORTGAGE_RATE_SUSPECT / 12
    return { principal, rate: MORTGAGE_RATE_SUSPECT, termYrs: -Math.log(1 - principal * r / payment) / Math.log(1 + r) / 12, yearsLeft }
  }
  let low = 0, high = MORTGAGE_RATE_SUSPECT
  for (let i = 0; i < 50; i++) {
    const mid = (low + high) / 2
    if (monthlyMortgagePayment(principal, mid, yearsLeft) < payment) low = mid
    else high = mid
  }
  return { principal, rate: (low + high) / 2, termYrs: yearsLeft, yearsLeft }
}

/** Whether the plan holds a home: one bought at a price, or one owned now with a value today. */
export const hasHome = (I: Pick<CalcInputs, 'homeEnabled' | 'homeOwnedNow' | 'homeValueToday' | 'homePurchasePrice'>): boolean =>
  !!I.homeEnabled && (I.homeOwnedNow ? I.homeValueToday : I.homePurchasePrice) > 0

/** Person 1's age when the home's schedule starts: today for a home entered as owned now, else the purchase age. */
export const homeStartAge = (I: Pick<CalcInputs, 'homeOwnedNow' | 'homePurchaseP1Age' | 'p1Age'>): number =>
  (I.homeOwnedNow ? 0 : I.homePurchaseP1Age) || I.p1Age || 0

/**
 * The home inputs every caller reads, with one set of fallbacks. Unrounded. A home owned now is a schedule that starts
 * today: `price` is its value today (what appreciation and property tax run on), nothing is put down, and `basis` is the
 * price paid, or today's value when that is blank.
 */
export function homeLoanTerms(I: CalcInputs) {
  const carrying = {
    propTaxPct: finiteOr(I.homePropertyTaxPct, 0.012),
    insMaint: I.homeInsuranceMaint || 0,
  }
  if (I.homeOwnedNow) {
    const { principal, rate, termYrs } = ownedHomeLoan(I)
    const price = I.homeValueToday || 0
    const basis = I.homePurchasePrice || price
    const extra = principal > 0 ? I.homeExtraMonthlyPayment || 0 : 0
    const pmiMonthly = principal > 0 ? I.homePmiMonthly || 0 : 0
    return {
      price, basis, downPct: 0, principal, rate, termYrs, extra, pmiMonthly,
      pmiPayments: pmiMonthly > 0 ? pmiPaymentCount(basis, principal, rate, termYrs, extra) : 0,
      ...carrying,
    }
  }
  const price = I.homePurchasePrice || 0
  const downPct = finiteOr(I.homeDownPct, 0.20)
  const principal = price - price * downPct
  const rate = finiteOr(I.homeMortgageRate, 0)
  const termYrs = I.homeMortgageTerm > 0 ? boundTerm(I.homeMortgageTerm) : 30
  const pmiPct = Math.max(0, I.homePmiPct || 0)
  return {
    price,
    basis: price,
    downPct,
    principal,
    rate,
    termYrs,
    pmiMonthly: principal * pmiPct / 12,
    pmiPayments: pmiPct > 0 ? pmiPaymentCount(price, principal, rate, termYrs, I.homeExtraMonthlyPayment || 0) : 0,
    extra: I.homeExtraMonthlyPayment || 0,
    ...carrying,
  }
}

/** The home's loan and carrying costs as the Real Estate tab shows them (down payment, tax and payment rounded to the cent). */
export function homeParts(I: CalcInputs) {
  const { price, downPct, principal: loan, rate, termYrs, propTaxPct, insMaint, extra, pmiMonthly: pmiRate, pmiPayments } = homeLoanTerms(I)
  const downAmt = r2(price * downPct)
  const principal = I.homeOwnedNow ? loan : price - downAmt
  const rawPayment = monthlyMortgagePayment(principal, rate, termYrs)
  const baseMonthly = r2(rawPayment)
  const totalMonthly = baseMonthly + extra
  const annualPnI = totalMonthly * 12
  const annualPropTax = r2(price * propTaxPct)
  const yearsOwned = Math.max(0, (I.p1Age || 0) - homeStartAge(I))
  const pmiMonthly = pmiPayments > yearsOwned * 12 ? r2(pmiRate) : 0
  const totalPmi = r2(pmiRate * pmiPayments)
  const annualCarry = annualPnI + annualPropTax + insMaint + pmiMonthly * 12
  const annualInsurance = Math.min(Math.max(0, I.homeInsurance || 0), insMaint)
  const annualMaintenance = insMaint - annualInsurance
  const monthlyPayment = totalMonthly + (annualPropTax + annualInsurance) / 12 + pmiMonthly
  const monthlyHold = monthlyPayment + annualMaintenance / 12
  const stdInterest = r2(totalMortgageInterest(principal, rate, termYrs))
  const accelInterest = extra > 0 ? r2(totalMortgageInterest(principal, rate, termYrs, extra)) : stdInterest
  const payoffMonths = mortgagePayoffMonths(principal, rate, termYrs, extra)
  return {
    price, downPct, downAmt, principal, rate, termYrs, extra, rawPayment, baseMonthly, totalMonthly, annualPnI,
    propTaxPct, annualPropTax, insMaint, annualCarry, annualInsurance, annualMaintenance,
    pmiMonthly, pmiPayments, totalPmi, monthlyPayment, monthlyHold, stdInterest, accelInterest, payoffMonths,
  }
}

/**
 * Person 1's age when the home sells, or Infinity when it is kept. It sells the year Person 1 reaches retirement age, even if
 * they have died by then, unless it is set to be kept or was bought at or after that age. Someone already retired who still
 * owns a home has kept it, so it stays, with its costs.
 */
export function homeSaleAge(
  I: Pick<CalcInputs, 'homeEnabled' | 'homeOwnedNow' | 'homeKeepAtRetire' | 'homePurchaseP1Age' | 'p1Age' | 'p1RetireAge'>,
  retireAge = I.p1RetireAge,
): number {
  const now = I.p1Age || 0
  return I.homeEnabled && !I.homeKeepAtRetire && !isRetiredAt(now, retireAge) && homeStartAge(I) < retireAge ? retireAge : Infinity
}

export interface RetirementHousingStage {
  /** Person 1's age when this stage begins. */
  p1Age: number
  kind: 'none' | 'mortgagePmi' | 'mortgage' | 'paidOff' | 'sold'
  annual: number
}

/** What the projection charges for housing from the first retirement on, one entry per change.
 *  Rent is never charged in retirement, so 'none' and 'sold' cost 0. */
export function retirementHousing(I: CalcInputs): RetirementHousingStage[] {
  const now = I.p1Age || 0
  const p2Retires = I.p2Enabled !== 0 ? now + (I.p2RetireAge - I.p2Age) : Infinity
  const start = Math.max(now, Math.min(I.p1RetireAge, p2Retires))
  if (!I.homeEnabled || (I.homeOwnedNow && !hasHome(I))) return [{ p1Age: start, kind: 'none', annual: 0 }]

  const home = homeParts(I)
  const annualPnI = (home.rawPayment + home.extra) * 12
  const bought = homeStartAge(I)
  const paidOff = bought + Math.ceil(home.payoffMonths / 12)
  const { pmiMonthly, pmiPayments } = homeLoanTerms(I)
  const pmiEnds = bought + Math.ceil(pmiPayments / 12)
  const sold = homeSaleAge(I)
  const stageAt = (age: number): RetirementHousingStage => {
    if (age >= sold) return { p1Age: age, kind: 'sold', annual: 0 }
    if (age < bought) return { p1Age: age, kind: 'none', annual: 0 }
    const upkeep = home.price * home.propTaxPct + home.insMaint * Math.pow(1 + (I.housingInflationExcess || 0), age - now)
    const pmi = pmiInYear(pmiMonthly, pmiPayments, age - bought)
    return age < paidOff
      ? { p1Age: age, kind: pmi > 0 ? 'mortgagePmi' : 'mortgage', annual: r2(annualPnI + upkeep + pmi) }
      : { p1Age: age, kind: 'paidOff', annual: r2(upkeep) }
  }
  return [...new Set([start, bought, pmiEnds, paidOff, sold])]
    .filter(age => age >= start && Number.isFinite(age))
    .sort((a, b) => a - b)
    .map(stageAt)
    .filter((s, i, all) => i === 0 || s.kind !== all[i - 1].kind)
}
