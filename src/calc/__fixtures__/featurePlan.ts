import { randomPlan, rng } from './randomPlan'
import { withDerivedTaxRates } from '../tax'
import type { FireInputs } from '../../types'

export const PLAN_FEATURES = [
  'contributions', 'working', 'mixed', 'break', 'bridge', 'selfEmployed', 'homeKept', 'homeSold', 'windfall', 'taxableWindfall',
  'inheritedIra', 'nqdc', 'pension', 'rsu', 'debt', 'vehicle', 'longTermCare', 'conversion', 'backdoor', 'sepp', 'rmd', 'death',
  'stateMove', 'headOfHousehold', 'single', 'outOfMoney', 'expense',
] as const
export type PlanFeature = typeof PLAN_FEATURES[number]

/** An invented plan holding the named features. The same seed and features always give the same plan. */
export function featurePlan(seed: number, features: readonly PlanFeature[]): FireInputs {
  const base = randomPlan(seed)
  const r = rng(seed * 104729 + 7)
  const between = (a: number, b: number): number => Math.round(a + (b - a) * r())
  const pick = <T,>(xs: readonly T[]): T => xs[Math.floor(r() * xs.length)] as T
  const has = (f: PlanFeature): boolean => features.includes(f)
  const year = 2027
  const p: FireInputs = {
    ...base,
    currentYear: year, p1BirthYear: year - base.p1Age, p2BirthYear: year - base.p2Age,
    p2Enabled: has('single') || (has('headOfHousehold') && r() < 0.5) ? 0 : 1,
    filingStatus: has('headOfHousehold') ? 'hoh' : has('single') ? 'single' : 'mfj',
    p1Salary: between(30000, 220000), p2Salary: between(30000, 220000), p1SalaryGrowth: 0.01, p2SalaryGrowth: 0.01,
    p1TradIraBalance: between(0, 300000), p2TradIraBalance: between(0, 300000),
    annualSpend: between(45000, 140000), currentAnnualSpend: between(45000, 140000),
    pensions: [], windfalls: [], lifeExpenses: [], longTermCareEvents: [], spendPhases: [],
    p1NqdcDeferrals: [], p2NqdcDeferrals: [], p1InheritedIraEntries: [], p2InheritedIraEntries: [], p1RsuGrants: [], p2RsuGrants: [],
    p1BreakEnabled: 0, p2BreakEnabled: 0, p1BridgeEnabled: 0, p2BridgeEnabled: 0, homeEnabled: 0,
    p1DebtBalance: 0, p2DebtBalance: 0, v1LoanBalance: 0, v2LoanBalance: 0, p1NetSEEarnings: 0, p2NetSEEarnings: 0,
    p1RothConvertAmt: 0, p2RothConvertAmt: 0, rothConvertFillTarget: 0, p1RothConvertOn: 0, p2RothConvertOn: 0,
    p1TradIraConvertAmt: 0, p2TradIraConvertAmt: 0, sepp72tEnabled: 0, stateMoveAge: 0, stateMoveSelection: null,
    p1ContribRate: 0, p2ContribRate: 0, p1Match: 0, p2Match: 0, p1RothContrib: 0, p2RothContrib: 0, p1TradIraContrib: 0, p2TradIraContrib: 0,
    p1HSAEmployee: 0, p2HSAEmployee: 0, p1HSAEmployer: 0, p2HSAEmployer: 0, p1457bContribRate: 0, p2457bContribRate: 0,
    p1Bonus: 0, p2Bonus: 0, p1MegaBackdoorContrib: 0, p2MegaBackdoorContrib: 0,
  }
  const now = p.p1Age
  const now2 = p.p2Age
  const retireIn = (y1: number, y2 = y1): void => { p.p1RetireAge = now + y1; p.p2RetireAge = now2 + y2 }
  retireIn(between(0, 8))
  if (has('working')) retireIn(between(8, 20))
  if (has('mixed')) {
    const first = between(0, 5)
    const second = first + between(2, 10)
    if (r() < 0.5) retireIn(first, second)
    else retireIn(second, first)
  }
  if (has('contributions')) Object.assign(p, {
    p1ContribRate: 0.1, p2ContribRate: 0.08, p1Match: 0.04, p1Bonus: 0.1, p2Bonus: 0.05, p1457bContribRate: r() < 0.3 ? 0.05 : 0,
    p1RothContrib: between(0, 7000), p2RothContrib: between(0, 7000), p1TradIraContrib: between(0, 3000),
    p1HSAEmployee: between(0, 4000), p2HSAEmployee: between(0, 4000), p1HSAEmployer: between(500, 3000), p2HSAEmployer: between(500, 3000),
    p1MegaBackdoorContrib: between(0, 20000),
  })
  if (has('break')) {
    p.p1BreakEnabled = 1
    p.p1BreakStartAge = now + between(0, 3)
    p.p1BreakEndAge = p.p1BreakStartAge + between(1, 4)
    p.p1BreakIncome = r() < 0.5 ? 0 : 20000
    p.p1BreakReturnSalary = r() < 0.5 ? 0 : 80000
    p.p1RetireAge = Math.max(p.p1RetireAge, p.p1BreakEndAge + 3)
  }
  if (has('bridge')) for (const q of r() < 0.5 ? ['p1'] as const : ['p1', 'p2'] as const) Object.assign(p, {
    [`${q}BridgeEnabled`]: 1, [`${q}BridgeIncome`]: between(5000, 90000), [`${q}BridgeType`]: pick(['wage', 'selfEmployed']),
    [`${q}BridgeStartAge`]: p[`${q}RetireAge`], [`${q}BridgeEndAge`]: p[`${q}RetireAge`] + between(1, 8),
  })
  if (has('selfEmployed')) {
    const q = pick(['p1', 'p2'] as const)
    p[`${q}NetSEEarnings`] = between(10000, 250000)
    if (r() < 0.5) p[`${q}Salary`] = 0
    if (r() < 0.5) p[`${q}SimpleContrib`] = 5000
    else p[`${q}SepIraBalance`] = 20000
  }
  if (has('homeKept') || has('homeSold')) {
    Object.assign(p, {
      homeEnabled: 1, homePurchasePrice: between(200000, 1200000), homeDownPct: pick([0, 0.05, 0.1, 0.2, 0.4, 1]), homeMortgageRate: pick([0, 0.03, 0.065]),
      homeMortgageTerm: pick([10, 15, 30]), homePmiPct: pick([0, 0.006]), homePurchaseP1Age: now + between(-10, 6), homePropertyTaxPct: 0.012,
      homeInsuranceMaint: between(2000, 12000), homeAppreciation: pick([0, 0.01, 0.03]), homeExtraMonthlyPayment: pick([0, 0, 300]),
      homeKeepAtRetire: has('homeKept') ? 1 : 0, currentAnnualRent: between(0, 30000),
    })
  }
  if (has('windfall') || has('taxableWindfall')) p.windfalls = [1, 2].map(i => ({
    label: `Windfall ${i}`, amount: between(5000, 600000), person: pick(['p1', 'p2'] as const), age: Math.max(now, now2) + between(1, 20), taxable: has('taxableWindfall') ? 1 as const : 0 as const,
  }))
  if (has('inheritedIra')) p.p1InheritedIraEntries = [{
    label: 'Inherited', balance: between(20000, 800000), decedentDeathYear: year - between(0, 6), sourceType: pick(['traditional', 'roth'] as const),
    rule: pick(['10-year', 'stretch'] as const), hadBegunRMDs: pick([0, 1] as const),
  }]
  if (has('nqdc')) p.p1NqdcDeferrals = [1, 2, 3].map(i => ({ label: `Deferral ${i}`, amount: between(10000, 300000), payoutYear: year + between(1, 15) }))
  if (has('pension')) p.pensions = (['p1', 'p2'] as const).map(person => ({
    label: person, person, monthlyAmount: between(300, 7000), startAge: between(55, 67), colaPct: r(), survivorContinuationPct: pick([0, 0.5, 1]),
  }))
  if (has('rsu')) p.p1RsuGrants = [{ label: 'Grant', annualVestValue: between(5000, 80000), startAge: now, endAge: now + between(1, 15) }]
  if (has('debt')) Object.assign(p, {
    p1DebtBalance: between(1000, 60000), p1DebtMonthlyPayment: between(100, 900), p1DebtRate: pick([0, 0.06, 0.22]),
    p2DebtBalance: between(1000, 60000), p2DebtMonthlyPayment: between(100, 900), p2DebtRate: pick([0, 0.06, 0.22]),
  })
  if (has('vehicle')) Object.assign(p, {
    v1LoanBalance: between(1000, 50000), v1MonthlyPayment: between(200, 900), v1LoanRate: pick([0, 0.07]),
    v2LoanBalance: between(0, 30000), v2MonthlyPayment: between(200, 600), v2LoanRate: 0.07,
  })
  if (has('longTermCare')) p.longTermCareEvents = [{
    label: 'Care', person: pick(['p1', 'p2'] as const), onsetAge: Math.max(now + 1, between(60, 88)), durationYears: between(1, 6),
    monthlyCost: between(2000, 12000), insuranceMonthlyBenefit: pick([0, 2000]),
  }]
  if (has('conversion')) {
    const start = now + between(0, 5)
    const fill = r() < 0.5
    Object.assign(p, {
      rothMode: fill ? 'fill' : 'fixed', p1RothConvertOn: 1, p1RothConvertStartAge: start, p1RothConvertEndAge: start + between(2, 15),
      p1RothConvertAmt: between(5000, 200000), rothConvertFillTarget: fill ? between(40000, 300000) : 0,
    })
  }
  if (has('backdoor')) Object.assign(p, { p1TradIraConvertAmt: between(1000, 60000), p2TradIraConvertAmt: between(1000, 30000), p1TradIraBasis: between(0, Math.min(50000, p.p1TradIraBalance)) })
  if (has('sepp')) {
    const age = between(48, 57)
    Object.assign(p, {
      p1Age: age, p1BirthYear: year - age, p1RetireAge: age, sepp72tEnabled: 1, sepp72tPerson: 'p1', sepp72tAnnualAmount: between(5000, 60000),
      sepp72tStartAge: age, sepp72tSourceKind: pick(['trad401k', 'tradIra']),
    })
  }
  if (has('rmd')) {
    const a1 = between(70, 80)
    const a2 = between(65, 80)
    Object.assign(p, { p1Age: a1, p2Age: a2, p1BirthYear: year - a1, p2BirthYear: year - a2, p1RetireAge: a1 + between(-5, 3), p2RetireAge: a2 + between(-5, 5) })
  }
  const horizon = Math.max(92 - p.p1Age, 92 - p.p2Age, 5)
  p.p1LifeExp = has('death') ? between(p.p1Age + 1, 85) : p.p1Age + horizon
  p.p2LifeExp = has('death') ? between(p.p2Age + 1, 95) : p.p2Age + horizon
  if (has('stateMove')) {
    p.stateMoveAge = p.p1Age + between(1, 10)
    const to = randomPlan(seed + 5000).stateTaxSelection
    p.stateMoveSelection = to && to !== 'custom' ? to : null
  }
  if (has('outOfMoney')) {
    for (const k of ['p1Trad401kBalance', 'p2Trad401kBalance', 'p1RothIraBalance', 'p2RothIraBalance', 'p1TaxableBalance', 'p2TaxableBalance', 'p1TradIraBalance', 'p2TradIraBalance'] as const) p[k] *= 0.05
    p.annualSpend *= 1.5
  }
  if (has('expense')) p.lifeExpenses = [1, 2].map(i => ({ label: `Expense ${i}`, amount: between(5000, 200000), person: pick(['p1', 'p2'] as const), age: Math.max(now, now2) + between(1, 20) }))
  return withDerivedTaxRates(p)
}
