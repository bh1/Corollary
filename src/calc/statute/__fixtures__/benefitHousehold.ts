import { acaContribCapPct, acaNetPremiumForMagi, acaSubsidyEligible, calcFPL, form8962FplPct, medicaidEligibleAt } from '../../aca.js'
import { calcTaxableSocialSecurity } from '../../tax.js'
import { oracleInputs } from './oracleHousehold.js'
import type { CalcInputs, StateCode } from '../../../types/index.js'

/** One benefits-oracle household, in nominal dollars of `year`. Shared by scripts/oracle/generate_benefit_cases.ts and
 *  benefits.oracle.test.ts. `kind` picks what is compared: `ss` = the IRC §86 taxable portion of Social Security,
 *  `aca` = the IRC §36B premium tax credit against a benchmark premium both models are given. */
export interface BenefitCase {
  id: string
  year: number
  kind: 'ss' | 'aca'
  status: 'mfj' | 'single' | 'hoh'
  /** The household's state: TX (no Medicaid expansion) or PA (expansion), ACA cases only. */
  state: StateCode | null
  p1Age: number
  /** Joint returns only */
  p2Age: number | null
  wages: number
  pension: number
  ira: number
  ltcg: number
  /** Household Social Security benefit */
  ss: number
  /** Share of `ss` that belongs to spouse 2 (joint returns); the household total is what both models tax. */
  ssP2Share: number
  /** Annual benchmark (second-lowest-cost silver) premium for everyone on the return, ACA cases only. */
  benchmark: number
  tags: string[]
}

export interface BenefitResults {
  /** Federal AGI: other income + gains + taxable SS */
  agi: number
  taxableSS: number
  /** IRC §36B(d)(2) household income: AGI + the nontaxable part of SS, i.e. every benefit dollar */
  acaMagi: number
  /** The prior year's poverty guideline for the household size */
  fpl: number
  /** Applicable percentage at the household's income (only compared where both models allow a credit) */
  applicablePct: number
  /** Premium tax credit; 0 when ineligible or covered by Medicaid */
  ptc: number
  /** 1 when the household is Medicaid-eligible (expansion state, under 138% of FPL) */
  medicaid: number
}

export function benefitInputs(c: Pick<BenefitCase, 'year' | 'status' | 'state' | 'benchmark'>): CalcInputs {
  return {
    ...oracleInputs(c),
    acaHouseholdSize: c.status === 'mfj' ? 2 : 1,
    acaStateExpanded: c.state === 'PA' ? 1 : 0,
    benchmarkPremium: c.benchmark,
  } as CalcInputs
}

/**
 * Corollary's figures for a case, composed as projection.ts composes them for a retired year (year 0, every unindexed
 * factor 1): provisional income counts gains and half the benefit; ACA MAGI is other income + gains + the full benefit
 * (`acaMagiExclConv`); the credit is the benchmark less `acaNetPremiumForMagi` unless the household is on Medicaid.
 */
export function corollaryBenefits(c: BenefitCase): BenefitResults {
  const I = benefitInputs(c)
  const other = c.wages + c.pension + c.ira
  const taxableSS = calcTaxableSocialSecurity(c.ss, other + c.ltcg, c.status, 1)
  const agi = other + c.ltcg + taxableSS
  const acaMagi = other + c.ltcg + c.ss
  const fpl = calcFPL(I)
  const fplPct = acaMagi / fpl
  const medicaid = medicaidEligibleAt(acaMagi, I) ? 1 : 0
  const eligible = acaSubsidyEligible(fplPct)
  const applicablePct = eligible ? acaContribCapPct(form8962FplPct(fplPct), I.acaCapPcts) : 0
  const ptc = medicaid || c.benchmark <= 0 ? 0 : c.benchmark - acaNetPremiumForMagi(acaMagi, I)
  return { agi, taxableSS, acaMagi, fpl, applicablePct, ptc, medicaid }
}
