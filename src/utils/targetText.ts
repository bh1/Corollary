import type { FireInputs, ProjectionRow } from '../types/index'
import { calcBridgeAdjustedFireTarget, fireNumParts, fireTargetParts, healthcareGrowthAt, p1HasRetired } from '../calc/engine'
import { fmtK, fmtRate } from '../format/index'
import { AFTER_SS, BEFORE_SS, FIRE_TARGET } from './terms'

/** "at a 4% withdrawal rate": every funded figure names the rate its target rests on. */
export const atRate = (I: Pick<FireInputs, 'swr'>): string => `at a ${fmtRate(I.swr)} withdrawal rate`

/** The target after Social Security belongs to the planned retirement age, or to today once retired. */
export const targetLabel = (I: FireInputs, name = FIRE_TARGET): string =>
  p1HasRetired(I) || !I.p1RetireAge ? name : `${name} at ${I.p1RetireAge}`

/** Person 1's age in the first projected year that holds `target`. */
export const ageReaching = (proj: readonly ProjectionRow[], target: number): number | undefined =>
  proj.find(r => r.combined >= target)?.p1age

/** The same for the target before Social Security, which each year works out from its own healthcare cost. */
export const ageReachingBeforeSS = (proj: readonly ProjectionRow[]): number | undefined =>
  proj.find(r => r.pctFunded >= 1)?.p1age

/** The FIRE target in one projected year: that year's own spending and healthcare, with no Social Security. */
export function buildTargetTip(I: FireInputs, row: ProjectionRow): string {
  const years = Math.max(0, row.p1age - (I.p1Age || 0))
  const { spend, p1hc, p2hc } = fireTargetParts(I, row.p1age, row.p2age, healthcareGrowthAt(I, years))
  return [
    `The portfolio needed ${years === 0 ? 'today' : `when ${I.p1Name || 'Person 1'} is ${row.p1age}`}, ${BEFORE_SS}.`,
    `${fmtK(spend)} of spending and ${fmtK(p1hc + p2hc)} of healthcare a year, ${atRate(I)}, is ${fmtK(row.fireTarget)}.`,
    'It counts no Social Security, pension or other income, and leaves out swings in returns, most taxes and home costs. The success rate counts all of those.',
  ].join(' ')
}

/** What the target comes to once Social Security is counted, a line of its own on FIRE Summary. */
export function buildAfterSSTargetTip(I: FireInputs): string {
  const { spend, p1Medicare, p2Medicare, ssIncome, ssTaxCost, target: steady } = fireNumParts(I)
  const { target, bridgePremium, bridgeYears } = calcBridgeAdjustedFireTarget(I)
  const need = Math.max(0, spend + p1Medicare + p2Medicare - ssIncome + ssTaxCost)
  return [
    `The portfolio needed ${p1HasRetired(I) ? 'today' : `when ${I.p1Name || 'Person 1'} retires at ${I.p1RetireAge}`}, ${AFTER_SS}.`,
    need > 0
      ? `Once Social Security and Medicare have started, the plan needs ${fmtK(need)} a year. That is ${fmtK(steady)} ${atRate(I)}.`
      : 'Once Social Security and Medicare have started, Social Security covers the whole need.',
    bridgePremium > 0
      ? `The ${bridgeYears === 1 ? 'year' : `${bridgeYears} years`} before that ${bridgeYears === 1 ? 'adds' : 'add'} ${fmtK(bridgePremium)}, for a target of ${fmtK(target)}.`
      : 'Nothing is added for the years before that.',
    'It leaves out swings in returns, most taxes, healthcare growing faster than inflation, home costs and plan length. The success rate counts those.',
  ].join(' ')
}
