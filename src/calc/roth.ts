import { r2 } from '../format/index'
import type { CalcInputs, ProjectionRow } from '../types/index.js'
import { calcTaxableSocialSecurity } from './tax.js'
import { calcFPL } from './aca.js'
import { ACA_FPL_CLIFF } from '../constants/financial.js'

/**
 * Solves for the largest Roth conversion that keeps this year's ordinary income at or
 * under a target ceiling, optionally also capped by the ACA subsidy cliff — instead of
 * converting a fixed dollar amount every year regardless of how it interacts with either.
 *
 * `otherIncomeExclConv` is every component calcProjection already folds into its
 * provisional-income base for the year (salary if still working, bonus, RSU, pension,
 * taxable windfall, prior-year RMD) — everything except the conversion itself. Total
 * ordinary income is not simply `otherIncomeExclConv + conversion`, because a larger
 * conversion can push more of Social Security into the taxable tiers (IRS Pub. 915) —
 * that feedback is why this needs a search rather than one line of algebra.
 *
 * The ACA constraint has no such feedback (ACA MAGI adds SS directly, not through the
 * provisional-income test), so it is solved in closed form and combined with the search
 * result by taking the smaller of the two.
 *
 * The base leaves out the year's own withdrawals, which only exist once the year has run, so
 * calcProjection uses this answer for row 0 only and re-sizes later rows against the settled
 * year (sizeConversionAgainstYear in projection.ts).
 */
export function solveRothConversionFill(
  I: CalcInputs,
  targetIncome: number,
  otherIncomeExclConv: number,
  ssBenefitTotal: number,
  maxConversion: number,
  acaMagiExclConv?: number,
  // IRC §86's provisional-income thresholds are unindexed (see calcTaxableSocialSecurity's
  // own doc comment) — the caller passes this same year's real-dollar decay factor so the
  // fill-target search sees the same shrunken thresholds the row's own SS taxation does,
  // rather than silently reverting to today's (year-0) thresholds mid-projection.
  unindexedThresholdFactor = 1,
  // The 400% cliff only prices anything in a year someone is on a marketplace plan — while
  // everyone is still working or already on Medicare it must not cap the conversion.
  acaApplies = true,
): number {
  const filingStatus = I.filingStatus || 'mfj'
  if (targetIncome <= 0 || maxConversion <= 0) return 0

  const totalIncomeAt = (conv: number): number =>
    otherIncomeExclConv + conv + calcTaxableSocialSecurity(ssBenefitTotal, otherIncomeExclConv + conv, filingStatus, unindexedThresholdFactor)

  // Bracket-fill constraint: binary search, since totalIncomeAt is monotonic non-decreasing
  // in conv (more conversion income never taxes less of Social Security) but not linear.
  let lo = 0
  let hi = Math.min(maxConversion, targetIncome)
  if (totalIncomeAt(0) >= targetIncome) {
    hi = 0 // already at or over target with no conversion at all
  } else {
    for (let i = 0; i < 40; i++) {
      const mid = (lo + hi) / 2
      if (totalIncomeAt(mid) <= targetIncome) lo = mid
      else hi = mid
    }
  }
  const bracketFillAmount = lo

  // ACA cliff constraint (only when the caller has ACA pricing configured): stop before
  // MAGI crosses 400% of FPL, since acaNetPremiumForMagi charges full retail past that
  // point regardless of how far over. No SS-taxability feedback here — ACA MAGI adds SS
  // directly rather than through the provisional-income test — so this is closed-form.
  let acaCliffAmount = Infinity
  if (acaApplies && (I.benchmarkPremium || 0) > 0 && acaMagiExclConv !== undefined) {
    const cliffMagi = calcFPL(I) * (ACA_FPL_CLIFF / 100)
    acaCliffAmount = Math.max(0, cliffMagi - acaMagiExclConv)
  }

  return Math.max(0, Math.min(bracketFillAmount, acaCliffAmount, maxConversion))
}

/** The Roth Ladder tab's rows and totals: the first 25 years from two before the window opens (or from retirement), whole-dollar total tax, the blended rate and the headline conversion. */
export function rothLadder(I: CalcInputs, proj: readonly ProjectionRow[]) {
  const converters = rothConverters(I)
  const list = converters.length > 0 ? converters : [{ person: 'p1' as const, startAge: 0, endAge: 0, amount: 0 }]
  const owner = list[0].person
  const window = { start: Math.min(...list.map(c => c.startAge)), end: Math.max(...list.map(c => c.endAge)) }
  const retired = (r: ProjectionRow, p: 'p1' | 'p2'): boolean => (p === 'p2' ? r.p2ret : r.p1ret)
  const ageOf = (r: ProjectionRow, p: 'p1' | 'p2'): number => (p === 'p2' ? r.p2age : r.p1age)
  const rows = proj.filter(r => r.rothConvAmt > 0 || list.some(c => retired(r, c.person) || ageOf(r, c.person) >= c.startAge - 2)).slice(0, 25)
  const cost = (r: ProjectionRow): number => r.convTaxCost + r.convStateTax
  const totalConv = rows.reduce((s, r) => s + r.rothConvAmt, 0)
  const totalTax = r2(rows.reduce((s, r) => s + cost(r), 0))
  const effRate = totalConv > 0 ? totalTax / totalConv : 0
  const fillTargetActive = rothFillTarget(I) > 0
  const convertingYears = rows.filter(r => r.rothConvAmt > 0).length
  const avgConv = convertingYears > 0 ? totalConv / convertingYears : 0
  const headlineConvAmt = fillTargetActive ? avgConv : list.reduce((s, c) => s + c.amount, 0)
  const fixedTotal = list.reduce((s, c) => s + c.amount * Math.max(0, c.endAge - c.startAge), 0)
  return { owner, fixedTotal, converters, window, rows, cost, totalConv, totalTax, effRate, fillTargetActive, convertingYears, avgConv, headlineConvAmt }
}

/** The fill-to-target ceiling in effect: 0 unless the plan is in 'fill' mode. */
export const rothFillTarget = (I: Pick<CalcInputs, 'rothMode' | 'rothConvertFillTarget'>): number =>
  I.rothMode === 'fill' ? I.rothConvertFillTarget || 0 : 0

export interface RothConverter {
  person: 'p1' | 'p2'
  startAge: number
  endAge: number
  amount: number
}

type ConverterInputs = Pick<CalcInputs,
  'p2Enabled' | 'p1RothConvertOn' | 'p1RothConvertStartAge' | 'p1RothConvertEndAge' | 'p1RothConvertAmt' | 'p2RothConvertOn' | 'p2RothConvertStartAge' | 'p2RothConvertEndAge' | 'p2RothConvertAmt'>

/** Who has conversions switched on (the second person only on a plan with a partner), with their own window and amount. */
export function rothConverters(I: ConverterInputs): RothConverter[] {
  return (['p1', 'p2'] as const)
    .filter(p => (p === 'p1' || Number(I.p2Enabled) !== 0) && Number(I[`${p}RothConvertOn`]) === 1)
    .map(person => ({
      person,
      startAge: Number(I[`${person}RothConvertStartAge`]) || 0,
      endAge: Number(I[`${person}RothConvertEndAge`]) || 0,
      amount: Number(I[`${person}RothConvertAmt`]) || 0,
    }))
}

/** Splits one year's joint conversion between the active converters. A fill is the household's
 *  single solve, so the person with the larger pre-tax 401(k) converts first, up to their balance,
 *  and the other takes the remainder. A fixed year keeps each person's own amount, scaled down
 *  together if the total was trimmed. */
export function allocateRothConversion(
  total: number,
  mode: 'fill' | 'fixed',
  active: readonly { person: 'p1' | 'p2'; balance: number; amount: number }[],
): { p1: number; p2: number } {
  const out = { p1: 0, p2: 0 }
  if (total <= 0) return out
  if (mode === 'fill') {
    let left = total
    for (const a of [...active].sort((x, y) => y.balance - x.balance)) {
      const take = Math.min(left, Math.max(0, a.balance))
      out[a.person] += take
      left -= take
    }
    return out
  }
  const asked = active.map(a => ({ person: a.person, want: Math.min(Math.max(0, a.amount), Math.max(0, a.balance)) }))
  const wanted = asked.reduce((s, a) => s + a.want, 0)
  if (wanted <= 0) return out
  for (const a of asked) out[a.person] += total * (a.want / wanted)
  return out
}

/** The ages that convert, in words. The stop age itself does not convert, so 62 to 67 reads "ages 62–66". */
export function conversionAges(c: Pick<RothConverter, 'startAge' | 'endAge'>): string {
  if (c.endAge <= c.startAge) return 'no ages'
  return c.endAge - c.startAge === 1 ? `age ${c.startAge}` : `ages ${c.startAge}–${c.endAge - 1}`
}

/** The conversion windows in words: "Morgan ages 62–66, Casey ages 60–64", or "none set" with nobody converting. */
export function rothWindowText(I: ConverterInputs & Pick<CalcInputs, 'p1Name' | 'p2Name'>): string {
  const converters = rothConverters(I)
  if (converters.length === 0) return 'none set'
  const name = (p: 'p1' | 'p2'): string => String(I[`${p}Name`] || (p === 'p1' ? 'Person 1' : 'Person 2'))
  return converters.map(c => `${name(c.person)} ${conversionAges(c)}`).join(', ')
}
