import type { CalcInputs } from '../types/index.js'
import { MEDICARE_ELIGIBLE_AGE } from '../constants/financial.js'
import { usesSingleThresholds } from './tax.js'

/**
 * Returns the total annual IRMAA surcharge for the household.
 * magi: the MAGI the surcharge is priced from (SS taxable + RMDs + Roth conversions + other
 *   ordinary income). Medicare uses MAGI from two years prior; the caller (calcProjection)
 *   supplies that earlier year's figure, or the projection year's own where no earlier
 *   figure exists or the SSA-44 appeal applies.
 * p1age / p2age: current ages in the projection year
 * lookbackSingle: the ranges follow the filing status of the year the MAGI comes from (20 CFR 418.1115), so a
 *   survivor priced on a joint lookback year uses the joint ranges
 */
export function calcIRMAASurcharge(
  magi: number,
  p1age: number,
  p2age: number,
  I: CalcInputs,
  /** Whether the MAGI's own tax year filed single; defaults to this year's filing status. */
  lookbackSingle?: boolean
): number {
  const p1Medicare = p1age >= MEDICARE_ELIGIBLE_AGE
  const p2Medicare = I.p2Enabled !== 0 && p2age >= MEDICARE_ELIGIBLE_AGE
  const eligibleCount = (p1Medicare ? 1 : 0) + (p2Medicare ? 1 : 0)
  if (eligibleCount === 0) return 0

  const thresholds = (lookbackSingle ?? usesSingleThresholds(I.filingStatus))
    ? I.irmaaSingleThresholds
    : I.irmaaMFJThresholds

  // Determine tier: 0 = base (no surcharge), 1–5 = surcharge tiers. Tiers 1–4 start at MAGI
  // "more than" their threshold; the top tier starts at "at least" its threshold
  // (42 USC 1395r(i)(3)(C)).
  let tier = 0
  const top = thresholds.length - 1
  for (let t = 0; t < thresholds.length; t++) {
    if (t === top ? magi >= thresholds[t] : magi > thresholds[t]) tier = t + 1
  }

  const monthlyPerPerson = I.irmaaPartBSurcharges[tier] + I.irmaaPartDSurcharges[tier]
  return monthlyPerPerson * 12 * eligibleCount
}
