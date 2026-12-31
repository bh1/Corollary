import { DEF, DEFAULTS_BY_YEAR } from '../../../state/defaults.js'
import { STATE_INCOME_TAX_TABLE } from '../../../constants/stateIncomeTax.js'
import {
  calcFederalIncomeTax, calcLTCGTax, calcNIIT, calcStateIncomeTax, calcTaxableSocialSecurity,
  seniorDeductionAmount, usesSingleThresholds, withAgedDeductions,
} from '../../tax.js'
import type { FireInputs, StateCode } from '../../../types/index.js'

/** One tax-oracle household, in nominal dollars of `year`. Shared by scripts/oracle/generate_cases.ts (which places
 *  cases on edges with it) and tax.oracle.test.ts. */
export interface OracleCase {
  id: string
  year: number
  status: 'mfj' | 'single' | 'hoh'
  state: StateCode | null
  p1Age: number
  /** Joint returns only */
  p2Age: number | null
  wages: number
  pension: number
  ira: number
  rothConversion: number
  ss: number
  ltcg: number
  tags: string[]
}

export interface OracleTaxes {
  agi: number
  taxableSS: number
  /** AGI less the standard, 65+ and senior deductions (senior phase-out on AGI), floored at 0 */
  taxableIncome: number
  seniorDeduction: number
  /** Regular federal income tax (ordinary + LTCG), before credits */
  incomeTax: number
  niit: number
  stateTax: number
}

/** The year's shipped figures on top of the defaults, the way a plan whose current year is `year` sees them. */
export function oracleInputs(c: Pick<OracleCase, 'year' | 'status'>): FireInputs {
  return { ...DEF, ...DEFAULTS_BY_YEAR[c.year], currentYear: c.year, filingStatus: c.status, p2Enabled: c.status === 'mfj' ? 1 : 0 } as FireInputs
}

/**
 * Corollary's taxes for a case, composed the way projection.ts's step7bSettleYear composes them for a retired year:
 * MAGI = ordinary income (with taxable SS) + gains; SS provisional income counts the gains; federal tax =
 * calcFederalIncomeTax(ordinary) + calcLTCGTax(gain over ordinary) on the withAgedDeductions overlay; NIIT on the gain
 * against MAGI; state tax on MAGI less SS the state exempts, with pension and IRA income offered to the state's
 * retirement exclusion and conversions not. Year 0 of a plan whose current year is `year`, so every unindexed factor is 1.
 */
export function corollaryTaxes(c: OracleCase): OracleTaxes {
  const I = oracleInputs(c)
  const p2Age = c.p2Age ?? 0
  const fedI = withAgedDeductions(I, c.p1Age, p2Age, { year: c.year, unindexedThresholdFactor: 1 })
  const other = c.wages + c.pension + c.ira + c.rothConversion
  const taxableSS = calcTaxableSocialSecurity(c.ss, other + c.ltcg, c.status, 1)
  const ordinary = other + taxableSS
  const agi = ordinary + c.ltcg
  const isSingle = usesSingleThresholds(c.status)
  const std = c.status === 'hoh' ? fedI.stdDeductionHoH : isSingle ? fedI.stdDeductionSingle : fedI.stdDeductionMFJ
  const seniorDeduction = seniorDeductionAmount(fedI.seniorDeduction, agi, isSingle)
  const incomeTax = calcFederalIncomeTax(ordinary, c.status, 1, fedI, agi) + calcLTCGTax(c.ltcg, ordinary, c.status, 1, fedI)
  const niit = calcNIIT(c.ltcg, agi, c.status, 1)
  let stateTax = 0
  if (c.state) {
    const figures = STATE_INCOME_TAX_TABLE[c.state].figures
    const ssExempt = figures.taxesSocialSecurity ? 0 : taxableSS
    stateTax = calcStateIncomeTax(Math.max(0, agi - ssExempt), c.status, figures, I, {
      income: c.pension + c.ira + (figures.taxesSocialSecurity ? taxableSS : 0),
      ages: [c.p1Age, p2Age],
      socialSecurity: figures.taxesSocialSecurity ? taxableSS : 0,
    })
  }
  return { agi, taxableSS, taxableIncome: Math.max(0, agi - std - seniorDeduction), seniorDeduction, incomeTax, niit, stateTax }
}
