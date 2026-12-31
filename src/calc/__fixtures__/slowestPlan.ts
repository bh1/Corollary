import type { FireInputs } from '../../types/index.js'
import { materializeStateSnapshot } from '../../state/stateTaxSnapshot.js'
import { BASE } from './baseInputs.js'

// The bench's worst case: every costly engine path at once (fill-to-target Roth, SEPP, a first death
// mid-plan so the survivor layer runs, a home, a real state, and every list populated). Years are
// literal so the fixture never drifts with the calendar.
export const SLOWEST_PLAN: FireInputs = {
  ...BASE,
  p1Age: 45, p2Age: 43, p1BirthYear: 1981, p2BirthYear: 1983,
  p1RetireAge: 50, p2RetireAge: 52,
  p1LifeExp: 84, p2LifeExp: 97,
  stateTaxSelection: materializeStateSnapshot('CA'),
  p1RsuGrants: [{ label: 'RSU refresh', annualVestValue: 30000, startAge: 45, endAge: 50 }],
  p2RsuGrants: [{ label: 'RSU refresh', annualVestValue: 15000, startAge: 43, endAge: 52 }],
  p1RothConversions: [{ amount: 8000, year: 2022, taxable: 1 }],
  p2RothConversions: [{ amount: 5000, year: 2024, taxable: 1 }],
  p1NqdcDeferrals: [{ label: 'NQDC', amount: 40000, payoutYear: 2033 }],
  p2NqdcDeferrals: [{ label: 'NQDC', amount: 20000, payoutYear: 2035 }],
  p1InheritedIraEntries: [
    { label: 'Parent IRA', balance: 180000, decedentDeathYear: 2024, sourceType: 'traditional', rule: '10-year', hadBegunRMDs: 1 },
  ],
  p2InheritedIraEntries: [
    { label: 'Aunt Roth', balance: 60000, decedentDeathYear: 2025, sourceType: 'roth', rule: '10-year', hadBegunRMDs: 0 },
  ],
  pensions: [
    { label: 'Pension', person: 'p2', monthlyAmount: 1500, startAge: 60, colaPct: 0, survivorContinuationPct: 0.5 },
  ],
  longTermCareEvents: [
    { label: 'Assisted living', person: 'p2', onsetAge: 90, durationYears: 4, monthlyCost: 8000, insuranceMonthlyBenefit: 2000 },
  ],
  spendPhases: [
    { label: 'Go-go', amount: 120000, startAge: 50, endAge: 65 },
    { label: 'Slow-go', amount: 95000, startAge: 65, endAge: 80 },
    { label: 'No-go', amount: 80000, startAge: 80, endAge: 97 },
  ],
  lifeExpenses: [
    { label: 'Car', amount: 45000, person: 'p1', age: 55 },
    { label: 'Wedding', amount: 30000, person: 'p1', age: 60 },
    { label: 'Roof', amount: 25000, person: 'p2', age: 70 },
  ],
  windfalls: [
    { label: 'Inheritance', amount: 150000, person: 'p1', age: 58, taxable: 0 },
    { label: 'Land sale', amount: 60000, person: 'p2', age: 66, taxable: 1 },
  ],
  homeEnabled: 1, homePurchasePrice: 650000, homeDownPct: 0.2, homeMortgageRate: 0.06, homeMortgageTerm: 30,
  homePurchaseP1Age: 46, homePropertyTaxPct: 0.011, homeInsuranceMaint: 6000, homeAppreciation: 0.01, homeKeepAtRetire: 1,
  sepp72tEnabled: 1, sepp72tPerson: 'p1', sepp72tStartAge: 51, sepp72tAnnualAmount: 30000, sepp72tAccountBalance: 500000,
  sepp72tSourceKind: 'trad401k',
  p1Trad401kBalance: 1400000, p2Trad401kBalance: 800000, p1TaxableBalance: 900000, p1RothIraBalance: 300000,
  rothMode: 'fill', rothConvertFillTarget: 206000, rothConvertIrmaaCap: 1,
  p1RothConvertOn: 1, p1RothConvertStartAge: 52, p1RothConvertEndAge: 72,
  p2RothConvertOn: 1, p2RothConvertStartAge: 52, p2RothConvertEndAge: 72,
  ssCutEnabled: 1, ssCutYear: 2034, ssCutPayablePct: 0.79,
}
