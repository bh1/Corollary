import { materializeStateSnapshot } from '../../src/state/stateTaxSnapshot.ts'
import type { FireInputs } from '../../src/types/index.ts'
import { tierOf, type ScenarioDef } from './scenarios.ts'

type Spec = ScenarioDef['spec']

/** A plain 40/40 couple, $120k combined, moderate savings, NC. Edge scenarios patch this. */
export const baseCouple = (): Spec => ({
  _p1Age: 40, _p2Age: 40, p2Enabled: 1, filingStatus: 'mfj',
  stateTaxSelection: materializeStateSnapshot('NC'),
  p1Salary: 60000, p2Salary: 60000, p1SalaryGrowth: 0.01, p2SalaryGrowth: 0.01,
  p1RetireAge: 65, p2RetireAge: 65,
  p1Trad401kBalance: 90000, p2Trad401kBalance: 70000, p1RothIraBalance: 20000, p2RothIraBalance: 15000,
  p1TaxableBalance: 20000, p2TaxableBalance: 10000, p1CashBalance: 12000, p2CashBalance: 8000,
  p1ContribRate: 0.07, p2ContribRate: 0.07, p1Match: 0.03, p2Match: 0.03,
  currentAnnualSpend: 84000, annualSpend: 72000,
  p1HCCost: 8500, p2HCCost: 8500, p1MedicareCost: 2400, p2MedicareCost: 2400,
  p1SS: 24000, p2SS: 24000, p1SSAge: 67, p2SSAge: 67, acaHouseholdSize: 2,
})

const E = (id: string, label: string, patch: Partial<FireInputs> & { _p1Age?: number; _p2Age?: number }, tags: string[] = []): ScenarioDef => {
  const spec = { ...baseCouple(), ...patch } as Spec
  const income = (Number(spec.p1Salary) || 0) + (Number(spec.p2Salary) || 0)
  return { id, label, kind: 'edge', tier: tierOf(income), tags: ['edge', ...tags], spec }
}

const single = { p2Enabled: 0 as const, filingStatus: 'single' as const, p2Salary: 0, p2RetireAge: 0, p2Trad401kBalance: 0, p2RothIraBalance: 0, p2TaxableBalance: 0, p2CashBalance: 0, p2ContribRate: 0, p2Match: 0, p2SS: 0, p2HCCost: 0, p2MedicareCost: 0, acaHouseholdSize: 1, _p2Age: 0 }

export function edgeScenarios(): ScenarioDef[] {
  return [
    E('E01', 'retire at 54 (pre-Rule-55, no bridge)', { p1RetireAge: 54, p2RetireAge: 54, _p1Age: 50, _p2Age: 50 }),
    E('E02', 'retire at 55 with Rule 55 (p1)', { p1RetireAge: 55, p2RetireAge: 55, p1Rule55: 1, _p1Age: 50, _p2Age: 50 }),
    E('E03', 'retire at 59 (just under 59.5)', { p1RetireAge: 59, p2RetireAge: 59, _p1Age: 55, _p2Age: 55 }),
    E('E04', 'retire at 60', { p1RetireAge: 60, p2RetireAge: 60, _p1Age: 55, _p2Age: 55 }),
    E('E05', 'retire at 62 with claim at 62', { p1RetireAge: 62, p2RetireAge: 62, p1SSAge: 62, p2SSAge: 62, _p1Age: 55, _p2Age: 55 }),
    E('E06', 'retire at 65, claim at 70', { p1RetireAge: 65, p2RetireAge: 65, p1SSAge: 70, p2SSAge: 70, _p1Age: 58, _p2Age: 58 }),
    E('E07', 'already retired at 66, both claiming', { _p1Age: 66, _p2Age: 66, p1RetireAge: 66, p2RetireAge: 66, p1Salary: 0, p2Salary: 0, p1ContribRate: 0, p2ContribRate: 0, p1Match: 0, p2Match: 0, p1Trad401kBalance: 420000, p2Trad401kBalance: 260000, p1SSAge: 66, p2SSAge: 66 }),
    E('E08', 'already retired at 52, ACA bridge', { _p1Age: 52, _p2Age: 52, p1RetireAge: 52, p2RetireAge: 52, p1Salary: 0, p2Salary: 0, p1ContribRate: 0, p2ContribRate: 0, p1Match: 0, p2Match: 0, p1Trad401kBalance: 500000, p2Trad401kBalance: 300000, p1TaxableBalance: 250000 }),
    E('E09', 'partner 12 years older', { _p1Age: 40, _p2Age: 52, p2RetireAge: 65 }),
    E('E10', 'partner 12 years younger', { _p1Age: 52, _p2Age: 40, p1RetireAge: 65, p2RetireAge: 65 }),
    E('E11', 'p1 retired, p2 still working', { _p1Age: 63, _p2Age: 55, p1RetireAge: 63, p1Salary: 0, p2Salary: 90000, p1ContribRate: 0, p1Match: 0, p1Trad401kBalance: 380000 }),
    E('E12', 'zero balances', { p1Trad401kBalance: 0, p2Trad401kBalance: 0, p1RothIraBalance: 0, p2RothIraBalance: 0, p1TaxableBalance: 0, p2TaxableBalance: 0, p1CashBalance: 0, p2CashBalance: 0 }),
    E('E13', 'zero salary, balances only', { p1Salary: 0, p2Salary: 0, p1ContribRate: 0, p2ContribRate: 0, p1Match: 0, p2Match: 0 }, ['zero-income']),
    E('E14', 'savings rate 0%', { p1ContribRate: 0, p2ContribRate: 0, p1Match: 0, p2Match: 0 }),
    E('E15', 'savings rate ~60%', { p1ContribRate: 0.5, p2ContribRate: 0.5, p1RothContrib: 7000, p2RothContrib: 7000, currentAnnualSpend: 40000, annualSpend: 40000 }),
    E('E16', 'spending exceeds income', { currentAnnualSpend: 150000, annualSpend: 110000 }),
    E('E17', 'SWR 2%', { swr: 0.02 }),
    E('E18', 'SWR 8%', { swr: 0.08 }),
    E('E19', 'life expectancy 100', { p1LifeExp: 100, p2LifeExp: 100 }),
    E('E20', 'life expectancy 70 (retire 65)', { p1LifeExp: 70, p2LifeExp: 70 }),
    E('E21', 'single filer $60k', { ...single, p1Salary: 60000, currentAnnualSpend: 45000, annualSpend: 40000, p1SS: 24000 }),
    E('E22', 'head of household, 2 kids, $70k', { ...single, filingStatus: 'hoh', p1Salary: 70000, acaHouseholdSize: 3, currentAnnualSpend: 62000, annualSpend: 44000 }),
    E('E23', 'CA vs TX: same $190k couple (CA)', { p1Salary: 110000, p2Salary: 80000, stateTaxSelection: materializeStateSnapshot('CA') }),
    E('E24', 'CA vs TX: same $190k couple (TX)', { p1Salary: 110000, p2Salary: 80000, stateTaxSelection: materializeStateSnapshot('TX') }),
    E('E25', 'income above SS wage base, one earner $190k', { p1Salary: 190000, p2Salary: 0, p2RetireAge: 65, p2SS: 0 }),
    E('E26', 'ACA cliff: retired 57, taxable-heavy', { _p1Age: 57, _p2Age: 57, p1RetireAge: 57, p2RetireAge: 57, p1Salary: 0, p2Salary: 0, p1ContribRate: 0, p2ContribRate: 0, p1Match: 0, p2Match: 0, p1Trad401kBalance: 290000, p2Trad401kBalance: 150000, p1TaxableBalance: 400000, p1CashBalance: 60000, annualSpend: 88000, currentAnnualSpend: 88000 }),
    E('E27', 'IRMAA zone: retired 66, big pretax', { _p1Age: 66, _p2Age: 66, p1RetireAge: 66, p2RetireAge: 66, p1Salary: 0, p2Salary: 0, p1ContribRate: 0, p2ContribRate: 0, p1Match: 0, p2Match: 0, p1Trad401kBalance: 1600000, p2Trad401kBalance: 900000, p1SSAge: 66, p2SSAge: 66, p1SS: 36000, p2SS: 30000, annualSpend: 120000, currentAnnualSpend: 120000 }),
    E('E28', 'Roth phase-out MAGI band, $200k couple', { p1Salary: 110000, p2Salary: 90000, p1RothContrib: 7000, p2RothContrib: 7000 }),
    E('E29', 'young high saver, early retire 45', { _p1Age: 30, _p2Age: 30, p1RetireAge: 45, p2RetireAge: 45, p1Salary: 95000, p2Salary: 85000, p1ContribRate: 0.25, p2ContribRate: 0.25, currentAnnualSpend: 70000, annualSpend: 60000 }),
    E('E31', 'deductible traditional IRA inside the covered-by-plan phase-out band', { p1Salary: 100000, p2Salary: 40000, p1TradIraContrib: 7000, p2TradIraContrib: 7000, p1CoveredByWorkplacePlan: 1, p2CoveredByWorkplacePlan: 1 }),
    E('E32', 'deductible traditional IRA, spouse covered but not the contributor', { p1Salary: 150000, p2Salary: 100000, p1TradIraContrib: 7000, p1CoveredByWorkplacePlan: 0, p2CoveredByWorkplacePlan: 1 }),
    E('E33', 'single filer in the IRA phase-out band', { ...single, p1Salary: 85000, p1TradIraContrib: 7000, p1CoveredByWorkplacePlan: 1, currentAnnualSpend: 62000, annualSpend: 52000 }),
    E('E34', 'family HSA, requested over the limit', { hsaCoverageType: 'family', p1HSAEmployee: 6000, p2HSAEmployee: 6000, p1HSAEmployer: 2200, p2HSAEmployer: 900, p1HSAQualifiedMedicalSpend: 3100 }),
    E('E35', 'self-only HSA at and over the catch-up age', { _p1Age: 56, _p2Age: 55, p1Salary: 90000, p2Salary: 55000, hsaCoverageType: 'self', p1HSAEmployee: 9000, p2HSAEmployee: 9000, p1RetireAge: 65, p2RetireAge: 65 }),
    E('E36', 'high earner: 401(a)(17), 415(c) and mega backdoor', { p1Salary: 420000, p2Salary: 0, p2RetireAge: 65, p1ContribRate: 0.2, p1Match: 0.06, p1MegaBackdoorContrib: 40000, currentAnnualSpend: 160000, annualSpend: 120000, acaHouseholdSize: 2 }, ['high-income']),
    E('E37', 'SIMPLE IRA at the deferral limit, self-employed couple', { p1Salary: 0, p2Salary: 40000, p1NetSEEarnings: 90000, p1SimpleContrib: 40000, p1ContribRate: 0, p1Match: 0, p1SimpleFirstContribYear: 2021, p1SS: 14000, p2SS: 14000 }),
    E('E39', 'SIMPLE IRA with the age-50 catch-up', { _p1Age: 53, _p2Age: 51, p1Salary: 0, p2Salary: 40000, p1NetSEEarnings: 110000, p1SimpleContrib: 40000, p1ContribRate: 0, p1Match: 0, p1SimpleFirstContribYear: 2018, p1SS: 14000, p2SS: 14000 }),
    E('E40', 'SIMPLE IRA with the age 60-63 super catch-up', { _p1Age: 61, _p2Age: 59, p1Salary: 0, p2Salary: 40000, p1NetSEEarnings: 120000, p1SimpleContrib: 40000, p1ContribRate: 0, p1Match: 0, p1SimpleFirstContribYear: 2015, p1SS: 14000, p2SS: 14000 }),
    E('E38', 'age 60-63 super catch-up on SIMPLE and 401(k)', { _p1Age: 61, _p2Age: 60, p1Salary: 95000, p2Salary: 50000, p1ContribRate: 0.3, p2ContribRate: 0.3, p1RetireAge: 66, p2RetireAge: 66 }),
    E('E30', 'self-employed single $75k, no plan', { ...single, p1Salary: 0, p1NetSEEarnings: 75000, p1ContribRate: 0, p1Match: 0, p1CoveredByWorkplacePlan: 0, currentAnnualSpend: 52000, annualSpend: 48000 }),
  ]
}
