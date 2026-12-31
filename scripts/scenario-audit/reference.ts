import type { FireInputs, StateSchedule, StateTaxFigures } from '../../src/types/index.ts'

/**
 * A second, deliberately plain implementation of the tax arithmetic, written from the statute's
 * shape (progressive brackets, payroll tax with a wage base, 0.9% surtax, SS provisional income)
 * and fed only the figures a household's inputs carry. It shares no code with src/calc/tax.ts,
 * so a disagreement means one of the two is wrong, not that both inherited the same slip.
 */

export const ORDINARY_RATES = [0.10, 0.12, 0.22, 0.24, 0.32, 0.35, 0.37] as const

const single = (status: string): boolean => status === 'single' || status === 'hoh'

export function refBracketTax(taxable: number, tops: readonly number[]): number {
  let tax = 0, lower = 0
  for (let i = 0; i < ORDINARY_RATES.length; i++) {
    const upper = i < tops.length ? tops[i] : Infinity
    if (taxable > lower) tax += (Math.min(taxable, upper) - lower) * ORDINARY_RATES[i]
    lower = upper
  }
  return tax
}

export function refFederalTax(I: FireInputs, agi: number): number {
  const status = I.filingStatus || 'mfj'
  const deduction = status === 'hoh' ? I.stdDeductionHoH : single(status) ? I.stdDeductionSingle : I.stdDeductionMFJ
  const tops = status === 'hoh' ? I.taxBracketsHoH : single(status) ? I.taxBracketsSingle : I.taxBracketsMFJ
  return refBracketTax(Math.max(0, agi - deduction), tops)
}

function refSchedule(s: StateSchedule, taxable: number): number {
  const b = s.brackets
  let tax = 0
  for (let i = 0; i < b.length; i++) {
    const upper = i + 1 < b.length ? b[i + 1].over : Infinity
    if (taxable > b[i].over) tax += (Math.min(taxable, upper) - b[i].over) * b[i].rate
  }
  return tax
}

export function refStateTax(I: FireInputs, agi: number): number {
  const sel = I.stateTaxSelection
  if (!sel || sel === 'custom') return agi * (I.stateTaxRate || 0)
  const f: StateTaxFigures = sel.figures
  const status = I.filingStatus || 'mfj'
  const sched = single(status) ? f.single : f.mfj
  const fedDeduction = status === 'hoh' ? I.stdDeductionHoH : single(status) ? I.stdDeductionSingle : I.stdDeductionMFJ
  const po = sched.deductionPhaseOut
  const phased = po ? Math.max(po.floor ?? 0, sched.deduction - po.rate * Math.max(0, agi - po.over)) : sched.deduction
  const deduction = f.usesFederalStdDeduction ? fedDeduction : phased
  let credit = sched.credit ?? 0
  if (sched.creditAgiCap !== undefined && agi > sched.creditAgiCap) credit = 0
  if (credit > 0 && sched.creditPhaseOut) credit = Math.max(0, credit - sched.creditPhaseOut.rate * Math.max(0, agi - sched.creditPhaseOut.over))
  return Math.max(0, refSchedule(sched, Math.max(0, agi - deduction)) - credit)
}

export function refFica(I: FireInputs, w1: number, w2: number): number {
  const base = I.ssWageBase
  const status = I.filingStatus || 'mfj'
  const ss = (Math.min(w1, base) + Math.min(w2, base)) * 0.062
  const medicare = (w1 + w2) * 0.0145
  const surtax = single(status)
    ? (Math.max(0, w1 - 200_000) + Math.max(0, w2 - 200_000)) * 0.009
    : Math.max(0, w1 + w2 - 250_000) * 0.009
  return ss + medicare + surtax
}

/** Taxable Social Security under the 50% / 85% provisional-income rules (IRC §86). */
export function refTaxableSS(benefit: number, otherIncome: number, status: string): number {
  if (benefit <= 0) return 0
  const [t1, t2] = single(status) ? [25_000, 34_000] : [32_000, 44_000]
  const provisional = otherIncome + benefit / 2
  if (provisional <= t1) return 0
  const half = Math.min(provisional - t1, t2 - t1) * 0.5
  const tier1 = Math.min(benefit / 2, half)
  if (provisional <= t2) return tier1
  const top = Math.min(0.85 * benefit, 0.85 * (provisional - t2) + Math.min(benefit / 2, (t2 - t1) / 2))
  return Math.min(0.85 * benefit, top)
}

/** Age-based multiplier on a worker's primary insurance amount (SSA: 5/9 of 1% a month for the
 *  first 36 months early, 5/12 of 1% beyond; 2/3 of 1% a month of delayed credit to 70). */
export function refOwnBenefitFactor(claimAge: number, fra: number): number {
  const months = Math.round((claimAge - fra) * 12)
  if (months >= 0) return 1 + Math.min(months, Math.round((70 - fra) * 12)) * (2 / 3 / 100)
  const early = -months
  return 1 - Math.min(early, 36) * (5 / 9 / 100) - Math.max(0, early - 36) * (5 / 12 / 100)
}

/** What the household deducts for its own HSA contributions (IRC §223(b)): employer money uses up the limit first
 *  (§223(b)(4)(B)). Family coverage is one limit for the couple, self-only one each, plus the 55+ catch-up per person. */
export function refHsaDeduction(I: FireInputs): number {
  const people = [
    { age: I.p1Age, own: I.p1Salary > 0 ? I.p1HSAEmployee : 0, employer: I.p1Salary > 0 ? I.p1HSAEmployer : 0 },
    ...(I.p2Enabled ? [{ age: I.p2Age, own: I.p2Salary > 0 ? I.p2HSAEmployee : 0, employer: I.p2Salary > 0 ? I.p2HSAEmployer : 0 }] : []),
  ]
  const deduct = (own: number, employer: number, limit: number): number => Math.max(0, Math.min(own, limit - employer))
  const catchup = (age: number): number => (age >= 55 ? I.irsHsaCatchupLimit : 0)
  if (I.hsaCoverageType !== 'family') return people.reduce((t, p) => t + deduct(p.own, p.employer, I.irsHsaSelfLimit + catchup(p.age)), 0)
  const sum = (f: (p: typeof people[number]) => number): number => people.reduce((t, p) => t + f(p), 0)
  return deduct(sum(p => p.own), sum(p => p.employer), I.irsHsaFamilyLimit + sum(p => catchup(p.age)))
}
