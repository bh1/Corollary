import { afterEach, describe, expect, it } from 'vitest'
import { calcProjection, projectionProbe } from './projection'
import { featurePlan, PLAN_FEATURES, type PlanFeature } from './__fixtures__/featurePlan'
import { BASE } from './__fixtures__/baseInputs'
import { calcFederalIncomeTax, withAgedDeductions } from './tax'
import { DEFAULT_INFLATION } from '../constants/financial'
import type { AccountBalances } from './accounts'
import type { FireInputs } from '../types'

type Year = Parameters<NonNullable<typeof projectionProbe.onYear>>[0]
const total = (b: AccountBalances): number => Object.entries(b).reduce((s, [k, v]) => s + (k === 'taxableGain' ? 0 : v ?? 0), 0)

function yearsOf(I: FireInputs): Year[] {
  const years: Year[] = []
  projectionProbe.onYear = y => years.push(y)
  calcProjection(I)
  projectionProbe.onYear = undefined
  return years.filter(y => y.i > 0)
}

/** What the accounts gained this year beyond what came in less what went out: above 0 is money from nowhere, below it vanished. */
function residual(y: Year): number {
  const { yf, gi, ei, cs, rc, tc, dh, sg, rn, acc, salaries, taxRate } = y
  const works1 = !yf.p1ret
  const works2 = !yf.p2ret
  const nobodyRetired = works1 && works2
  const invested = ei.p1bonusAmt + ei.p2bonusAmt + ei.p1RSUAmt + ei.p2RSUAmt
  const pay = (works1 ? salaries.p1 + cs.p1NetSE : 0) + (works2 ? salaries.p2 + cs.p2NetSE : 0) + invested
  const employer = cs.p1match + cs.p2match + cs.p1hsaC + cs.p2hsaC - cs.p1HsaDeductible - cs.p2HsaDeductible
  const ira = cs.p1rothC + cs.p2rothC + cs.p1TradIraSplit.contributed + cs.p2TradIraSplit.contributed
  const own = cs.p1c401 + cs.p2c401 + cs.p1c457b + cs.p2c457b + cs.p1HsaDeductible + cs.p2HsaDeductible + cs.p1SelfEmployedContrib + cs.p2SelfEmployedContrib
    + ira + cs.p1MegaBackdoor + cs.p2MegaBackdoor
  const living = (nobodyRetired ? sg.workingLiving : sg.retirementSpend + dh.annualHousingCost + acc.rowTotalHC) + sg.ltcCostThisYear
  const debts = dh.p1debtPmt + dh.p2debtPmt + dh.v1debtPmt + dh.v2debtPmt
  // Before anyone retires, pay the plan does not say to save is taken as spent.
  // Outside a career break, a working year's living costs are assumed to be met from the pay even when it falls short.
  const leftOver = pay * (1 - taxRate) - own - invested * (1 - taxRate) + gi.bridgeAmt - gi.bridgePayrollTax - gi.bridgeTaxable * rn.retTaxRate - debts - living
  const onBreak = ei.p1InBreak || ei.p2InBreak
  const spentPay = !nobodyRetired ? 0 : onBreak ? Math.max(0, leftOver) : leftOver + sg.ltcCostThisYear + Math.max(0, own - ira - (pay - invested) * (1 - taxRate))
  const inflow = pay + employer + gi.p1ss + gi.p2ss + gi.pensionIncome + gi.nqdcIncome + gi.inheritedIraDist + gi.bridgeAmt
    + rc.windfallAmt + (dh.homeSelling ? Math.max(0, dh.saleEquity) : 0) + acc.rowUnfunded
  const taxes = pay * taxRate + gi.bridgePayrollTax + (rn.bridgeIsPay ? gi.bridgeTaxable * rn.retTaxRate : 0) + acc.rowOrdinaryTax + acc.rowSsTaxCost + acc.rowLtcgTax + acc.rowNiit + acc.rowAddlStateTax
    + acc.rowEarlyPenalty + acc.rowConvTaxCost + tc.p1TradIraConvTaxCost + tc.p2TradIraConvTaxCost
  const outflow = living + debts + spentPay + taxes + sg.expThisYear + dh.downPayment
  return total(y.beforeGrowth.p1) + total(y.beforeGrowth.p2) - total(y.start.p1) - total(y.start.p2) - (inflow - outflow)
}

const SEEDS = Array.from({ length: 12 }, (_, i) => i + 1)
const others = (seed: number, f: PlanFeature): PlanFeature[] => PLAN_FEATURES.filter((g, k) => g !== f && g !== 'single' && (seed * 7 + k * 5) % 6 === 0)

describe('household ledger: every dollar in or out of a year is accounted for', () => {
  afterEach(() => { projectionProbe.onYear = undefined })

  it.each(PLAN_FEATURES)('%s: opening balance + money in − money out = closing balance, alone and mixed with other features', (feature) => {
    const misses: string[] = []
    for (const seed of SEEDS) for (const features of [[feature], [feature, ...others(seed, feature)]]) {
      for (const y of yearsOf(featurePlan(seed, features))) {
        const miss = residual(y)
        if (Math.abs(miss) > 1) misses.push(`seed ${seed} [${features.join(', ')}] year ${y.i} ${y.yf.phase}: ${miss.toFixed(2)}`)
      }
    }
    expect(misses.slice(0, 5), `${misses.length} years`).toEqual([])
  })

  it.each(PLAN_FEATURES)('%s: cash never grows, no account goes negative, and a partner who has died holds nothing', (feature) => {
    const problems: string[] = []
    for (const seed of SEEDS) for (const y of yearsOf(featurePlan(seed, [feature, ...others(seed, feature)]))) for (const who of ['p1', 'p2'] as const) {
      const at = `seed ${seed} year ${y.i} ${who}`
      for (const [kind, v] of [...Object.entries(y.beforeGrowth[who]), ...Object.entries(y.end[who])]) if (kind !== 'taxableGain' && (v ?? 0) < -0.01) problems.push(`${at} ${kind} ${v}`)
      if (Math.abs((y.end[who].cash ?? 0) - (y.beforeGrowth[who].cash ?? 0)) > 0.01) problems.push(`${at} cash grew`)
      if (y.yf[`${who}Dead`] && total(y.end[who]) > 1) problems.push(`${at} holds ${total(y.end[who]).toFixed(0)} after death`)
    }
    expect(problems.slice(0, 5), `${problems.length} problems`).toEqual([])
  })
})

/** Two people with nothing but cash, no growth after inflation and no other costs, so each year's balance is plain arithmetic. */
const cashOnly = (over: Partial<FireInputs> = {}): FireInputs => {
  const zero = Object.fromEntries(Object.keys(BASE).filter(k => /(Balance|Contrib|ContribRate|Match|HSAEmployee|SS|HCCost|MedicareCost|SalaryGrowth)$/.test(k)).map(k => [k, 0]))
  return {
    ...BASE, ...zero, currentYear: 2027, p1Age: 45, p2Age: 45, p1BirthYear: 1982, p2BirthYear: 1982, p1RetireAge: 60, p2RetireAge: 60, p1LifeExp: 90, p2LifeExp: 90,
    p1Salary: 0, p2Salary: 0, returnAccum: DEFAULT_INFLATION, returnRetire: DEFAULT_INFLATION, stateTaxRate: 0, stateTaxSelection: null, benchmarkPremium: 0,
    p1CashBalance: 3_000_000, currentAnnualSpend: 50_000, annualSpend: 50_000, ...over,
  }
}
const RETIRED = { p1Age: 66, p2Age: 66, p1BirthYear: 1961, p2BirthYear: 1961, p1RetireAge: 62, p2RetireAge: 62 } as const
const PAID_OFF_HOME = {
  homeEnabled: 1, homePurchasePrice: 400_000, homeDownPct: 1, homePurchaseP1Age: 40, homePropertyTaxPct: 0.01, homeInsuranceMaint: 5_000, homeAppreciation: 0,
} as const
const rowsOf = (over: Partial<FireInputs>) => calcProjection(cashOnly(over))
const fed = (income: number, status: string, I: FireInputs): number => calcFederalIncomeTax(income, status, 1, I)

describe('household ledger: named cases', () => {
  afterEach(() => { projectionProbe.onYear = undefined })

  it('keeps the home of someone already retired, with its costs, whether or not the plan says to sell at retirement', () => {
    const none = rowsOf(RETIRED)
    const sell = rowsOf({ ...RETIRED, ...PAID_OFF_HOME, homeKeepAtRetire: 0 })
    expect(sell).toEqual(rowsOf({ ...RETIRED, ...PAID_OFF_HOME, homeKeepAtRetire: 1 }))
    expect(sell[1]!.homeEquity).toBe(400_000)
    expect(none[5]!.combined - sell[5]!.combined).toBeCloseTo(5 * 9_000, 0)
  })

  it('treats retiring today and retiring next year alike apart from the sale, in a retirement-age search too', () => {
    const I = cashOnly({ ...PAID_OFF_HOME, p1Age: 55, p2Age: 55, p1BirthYear: 1972, p2BirthYear: 1972 })
    const now = calcProjection(I, 55, 55)[3]!
    const next = calcProjection(I, 56, 56)[3]!
    expect(now.homeEquity).toBe(400_000)
    expect(next.homeEquity).toBe(0)
    expect(next.combined).toBeGreaterThan(now.combined + 390_000)
  })

  it('credits a windfall due to a partner who has died to the survivor, once', () => {
    const dying = { ...RETIRED, p2LifeExp: 70 }
    const windfalls = [{ label: 'Estate', amount: 200_000, person: 'p2' as const, age: 75, taxable: 0 as const }]
    const [without, with_] = [rowsOf(dying), rowsOf({ ...dying, windfalls })]
    expect(with_[10]!.combined - without[10]!.combined).toBeCloseTo(200_000, 0)
  })

  it('sends the proceeds of a home sold after Person 1 has died to Person 2', () => {
    const I = { ...PAID_OFF_HOME, homeKeepAtRetire: 0 as const, p1LifeExp: 50, p1RetireAge: 55, p2RetireAge: 65, p2Salary: 80_000 }
    const rows = rowsOf(I)
    const sold = rows.findIndex(r => (r.homeSaleProceeds ?? 0) > 0)
    expect(sold).toBeGreaterThan(0)
    expect(rows[sold]!.p1Total).toBe(0)
    expect(rows[sold]!.p2Total - rows[sold - 1]!.p2Total).toBeGreaterThan(350_000)
  })

  it('charges the working partner\'s loan and both car loans while only one has retired', () => {
    const loans = { p2DebtBalance: 30_000, p2DebtMonthlyPayment: 400, v1LoanBalance: 30_000, v1MonthlyPayment: 300, v2LoanBalance: 30_000, v2MonthlyPayment: 200 }
    const oneWorks = { ...RETIRED, p2RetireAge: 72, p2Salary: 40_000 }
    const [clear, owing] = [rowsOf(oneWorks), rowsOf({ ...oneWorks, ...loans })]
    expect(clear[1]!.combined - owing[1]!.combined).toBeCloseTo(900 * 12, 0)
  })

  it('saves what one partner earns beyond the household\'s costs once the other has retired', () => {
    const rows = rowsOf({ ...RETIRED, p2RetireAge: 72, p2Salary: 200_000 })
    const I = cashOnly()
    const net = 200_000 - fed(200_000, 'mfj', withAgedDeductions(I, 67, 67, { year: 2028 })) - 50_000
    expect(rows[1]!.combined - rows[0]!.combined).toBeGreaterThan(net - 16_000)
    expect(rows[1]!.combined - rows[0]!.combined).toBeLessThan(net)
  })

  it('charges no Medicare surcharge until someone has retired', () => {
    const rows = rowsOf({ p1Age: 66, p2Age: 66, p1BirthYear: 1961, p2BirthYear: 1961, p1RetireAge: 69, p2RetireAge: 69, p1Salary: 400_000, irmaaLifeChangeAppeal: 0 })
    expect(rows.filter(r => !r.p1ret).map(r => r.irmaaSurcharge)).toEqual([0, 0, 0])
    expect(rows[3]!.irmaaSurcharge).toBeGreaterThan(0)
  })

  it('draws living costs from savings during a career break, and only then', () => {
    const rows = rowsOf({ p2Enabled: 0, filingStatus: 'single', p1Salary: 90_000, p1BreakEnabled: 1, p1BreakStartAge: 47, p1BreakEndAge: 49, p1BreakIncome: 0 })
    expect(rows.slice(0, 5).map(r => r.combined)).toEqual([3_000_000, 3_000_000, 2_950_000, 2_900_000, 2_900_000])
  })

  it('pays the down payment on a home bought this year, and counts it as equity only once paid', () => {
    const home = { homeEnabled: 1, homePurchasePrice: 500_000, homeDownPct: 0.2, homeMortgageRate: 0.05, homeMortgageTerm: 30, homePurchaseP1Age: 45, homeKeepAtRetire: 1 } as const
    const rows = rowsOf(home)
    expect(rows[0]!.combined).toBe(3_000_000)
    expect(rows[0]!.homeEquity).toBeCloseTo(0, 0)
    expect(rows[1]!.combined).toBe(2_900_000)
    expect(rows[1]!.homeEquity).toBeGreaterThan(100_000)
  })

  it('takes what person 1 cannot cover of a down payment from person 2, and only then leaves it unpaid', () => {
    const home = { homeEnabled: 1, homePurchasePrice: 500_000, homeDownPct: 1, homePurchaseP1Age: 46, homeKeepAtRetire: 1 } as const
    const split = { p1CashBalance: 0, p1TaxableBalance: 100_000, taxableGainFraction: 0 }
    const enough = rowsOf({ ...home, ...split, p2TaxableBalance: 600_000 })[1]!
    expect(enough.unfunded).toBe(0)
    expect(enough.combined).toBeCloseTo(200_000, 0)
    expect(rowsOf({ ...home, ...split, p2TaxableBalance: 300_000 })[1]!.unfunded).toBeCloseTo(100_000, 0)
  })

  it('leaves the year\'s required distribution out of a Roth conversion', () => {
    const I = cashOnly({
      p2Enabled: 0, filingStatus: 'single', p1Age: 78, p1BirthYear: 1949, p1RetireAge: 60, annualSpend: 0, p1Trad401kBalance: 200_000,
      p1RothConvertOn: 1, p1RothConvertStartAge: 78, p1RothConvertEndAge: 80, p1RothConvertAmt: 300_000,
    })
    const row = calcProjection(I)[1]!
    expect(row.p1Rmd).toBeGreaterThan(5_000)
    expect(row.rothConvAmt).toBeCloseTo(200_000 - row.p1Rmd, 0)
  })

  // In these plans the 401(k) conversion's tax takes from the IRA that is about to be converted.
  it.each([[14, ['debt', 'conversion', 'backdoor']], [58, ['vehicle', 'conversion', 'backdoor']], [79, ['homeKept', 'conversion', 'backdoor']]] as [number, PlanFeature[]][])(
    'never converts more than the IRA still holds after another conversion\'s tax (seed %i)', (seed, features) => {
      const years = yearsOf(featurePlan(seed, features))
      expect(years.some(y => (y.tc.p1TradIraConv?.converted ?? 0) > 0 || (y.tc.p2TradIraConv?.converted ?? 0) > 0)).toBe(true)
      for (const y of years) {
        expect(Math.abs(residual(y)), `year ${y.i}`).toBeLessThan(1)
        for (const who of ['p1', 'p2'] as const) expect(y.beforeGrowth[who].tradIra ?? 0, `year ${y.i}`).toBeGreaterThanOrEqual(-0.01)
      }
    })

  it.each([[74, ['headOfHousehold', 'conversion']], [23, ['backdoor', 'conversion']], [10, ['outOfMoney', 'conversion', 'selfEmployed']]] as [number, PlanFeature[]][])(
    'gives back conversion tax the year\'s return turns out not to owe (seed %i)', (seed, features) => {
      const years = yearsOf(featurePlan(seed, features))
      expect(years.some(y => y.rc.convTaxCost - y.acc.rowConvTaxCost > 1_000)).toBe(true)
      for (const y of years) expect(Math.abs(residual(y)), `year ${y.i}`).toBeLessThan(1)
    })

  it('takes only the return\'s own tax out of a taxable windfall, giving back what was held for it', () => {
    const windfalls = [{ label: 'Severance', amount: 60_000, person: 'p1' as const, age: 61, taxable: 1 as const }]
    const single = { p2Enabled: 0, filingStatus: 'single', p1Age: 60, p1BirthYear: 1967, p1RetireAge: 60, p2CashBalance: 0 } as const
    const rows = rowsOf({ ...single, windfalls })
    const tax = fed(60_000, 'single', cashOnly(single))
    expect(tax).toBeGreaterThan(1_000)
    expect(rows[1]!.combined).toBeCloseTo(3_000_000 - 50_000 + 60_000 - tax, 0)
  })

  it('banks a pension beyond the year\'s costs, less the tax the return charges on it', () => {
    const pensions = [{ label: 'Pension', person: 'p1' as const, monthlyAmount: 10_000, startAge: 60, colaPct: DEFAULT_INFLATION, survivorContinuationPct: 0 }]
    const single = { p2Enabled: 0, filingStatus: 'single', p1Age: 60, p1BirthYear: 1967, p1RetireAge: 60 } as const
    const row = rowsOf({ ...single, pensions })[1]!
    expect(row.pensionIncome).toBeGreaterThan(110_000)
    expect(row.combined).toBeCloseTo(3_000_000 - 50_000 + row.pensionIncome - fed(row.pensionIncome, 'single', cashOnly(single)), 0)
  })

  it('taxes deferred pay received while working at the rates above the salary', () => {
    const single = { p2Enabled: 0, filingStatus: 'single', p1Salary: 150_000 } as const
    const row = rowsOf({ ...single, p1NqdcDeferrals: [{ label: 'Deferred', amount: 50_000, payoutYear: 2028 }] })[1]!
    const I = cashOnly(single)
    const paid = row.nqdcIncome
    expect(paid).toBeGreaterThan(45_000)
    // `paid` is rounded to a dollar, so its tax can be a dollar out too.
    expect(Math.abs(row.ordinaryTax - (fed(150_000 + paid, 'single', I) - fed(150_000, 'single', I)))).toBeLessThan(1)
    expect(Math.abs(row.combined - (3_000_000 + paid - row.ordinaryTax))).toBeLessThan(2)
  })

  it('takes only the employee\'s own HSA money out of pay', () => {
    const paid = { p1Salary: 120_000, p1HSAEmployee: 2_000 }
    expect(rowsOf({ ...paid, p1HSAEmployer: 1_000 })[1]!.availableForRoth).toBeCloseTo(rowsOf(paid)[1]!.availableForRoth, 0)
  })
})
