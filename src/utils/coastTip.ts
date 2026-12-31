import { fmtK, fmtPct, fmtRate } from '../format/index'
import { realRet } from '../calc/engine'
import type { FireInputs } from '../types/index'

/** Years to person 1's planned retirement on the engine's own terms: 0 when the age is blank or already passed. */
export const yearsToRetire = (I: FireInputs): number => Math.max(0, I.p1RetireAge - (I.p1Age || 0))

/** Tooltip copy for the CoastFIRE number, shared by the Dashboard, FIRE Summary and CoastFIRE tabs
 *  so the three explanations cannot drift. `target` is `coastTargetAt`, `coast` is `planCoastFIRE`.
 *  Years use the planned age as the engine does, so a blank or past retirement age reads as
 *  "not ahead" instead of describing a discount that is never applied. */
export function buildCoastTip(I: FireInputs, target: number, coast: number): string {
  const yrs = yearsToRetire(I)
  const targetBasis = `That target is spend plus that year's healthcare ÷ your ${fmtRate(I.swr)} withdrawal rate, before Social Security. Healthcare grows above inflation and switches to the Medicare cost at 65, so retiring at 65 or later lowers it.`
  if (yrs === 0) {
    return `Retirement is not ahead, so there is nothing to grow and the CoastFIRE number is the ${fmtK(coast)} FIRE target itself. ${targetBasis}`
  }
  return `${fmtK(target)} FIRE target at age ${I.p1RetireAge} ÷ (1 + ${fmtPct(realRet(I, 'accum'))} real return)^${yrs} yrs = ${fmtK(coast)}. ${targetBasis} The number rises each year as retirement nears.`
}
