import { corollaryBenefits, type BenefitCase, type BenefitResults } from './benefitHousehold.js'
import { acaSubsidyEligible } from '../../aca.js'

export type BenefitField = keyof BenefitResults
export type BenefitExpected = Record<BenefitField | 'fplFraction' | 'medicaidFpl', number>
export interface BenefitFixtureCase extends BenefitCase { expected: BenefitExpected }
export interface BenefitFixture { oracle: string; generated: string; seed: number; cases: BenefitFixtureCase[] }

export const BENEFIT_FIELDS: BenefitField[] = ['agi', 'taxableSS', 'acaMagi', 'fpl', 'medicaid', 'applicablePct', 'ptc']
const ACA_ONLY: BenefitField[] = ['acaMagi', 'fpl', 'medicaid', 'applicablePct', 'ptc']
/** $1 on dollar figures; half a hundredth of a percent on the applicable percentage (both round to 0.01%); exact on Medicaid. */
export const benefitTolerance = (f: BenefitField): number => f === 'applicablePct' ? 0.00005 : f === 'medicaid' ? 0 : 1

export interface BenefitMismatch { c: BenefitFixtureCase; field: BenefitField; ours: number; oracle: number; diff: number; results: BenefitResults }

/**
 * A disagreement already explained. Same discipline as oracleCompare.ts's KNOWN_DIFFERENCES: `modelling` = a
 * documented simplification, `oracle` = the oracle is wrong or models something Corollary deliberately does not,
 * `bug` = a confirmed Corollary bug not yet fixed, `suspect` = read against the statute or IRS instructions and
 * Corollary looks wrong, awaiting a decision (fix, or document as a simplification), `untriaged` = found by a run and
 * not yet read (a test fails while one remains). Never fix toward the oracle without reading the statute.
 */
export interface BenefitKnownDifference {
  id: string
  kind: 'modelling' | 'oracle' | 'bug' | 'suspect' | 'untriaged'
  reason: string
  link: string
  matches: (m: BenefitMismatch) => boolean
}

export const BENEFIT_KNOWN_DIFFERENCES: BenefitKnownDifference[] = [
]

/** Whether both models allow a credit, so the applicable percentage means something to both. */
function bothEligible(c: BenefitFixtureCase, r: BenefitResults): boolean {
  return acaSubsidyEligible(r.acaMagi / r.fpl) && !r.medicaid && !c.expected.medicaid && c.expected.applicablePct > 0
}

export function benefitMismatchesOf(cases: BenefitFixtureCase[]): BenefitMismatch[] {
  const out: BenefitMismatch[] = []
  for (const c of cases) {
    const results = corollaryBenefits(c)
    for (const field of BENEFIT_FIELDS) {
      if (c.kind !== 'aca' && ACA_ONLY.includes(field)) continue
      if (field === 'applicablePct' && !bothEligible(c, results)) continue
      const ours = results[field]
      const oracle = c.expected[field]
      const diff = ours - oracle
      if (Math.abs(diff) > benefitTolerance(field)) out.push({ c, field, ours, oracle, diff, results })
    }
  }
  return out
}

export const explainBenefit = (m: BenefitMismatch): BenefitKnownDifference | undefined =>
  BENEFIT_KNOWN_DIFFERENCES.find(k => k.matches(m))
