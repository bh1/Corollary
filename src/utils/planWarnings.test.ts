import { describe, it, expect, vi, beforeAll, afterAll } from 'vitest'
import {
  contributionWarning,
  getInputWarnings, getPlanAlerts, getSetupWarning, getSetupMissing, gapItemText, gapItemImplication,
  hsaOverContributionWarning, hsaQualifiedMedicalSpendWarning, salaryGrowthWarning,
  assumptionsWarning, spendPhasesWarning, homeInputsWarning, debtWithoutPaymentWarning,
  longTermCareWithoutTimingWarning, windfallWithoutAgeWarning, inertWindowWarnings, rothNothingToConvertWarnings, iraNothingToConvertWarnings, seppBreakWarning, payShortfallWarning, staleBalancesWarning,
} from './planWarnings'
import { DEF, DEFAULTS_VINTAGE } from '../state/defaults'
import { fmtK } from '../format/index'
import { calcProjection } from '../calc/engine'
import { getSection, fieldHome } from '../tabs/inputs/sections'
import { materializeStateSnapshot } from '../state/stateTaxSnapshot'
import { STATE_TAX_TABLE_YEAR } from '../constants/stateIncomeTax'
import { isTabEnabled } from '../tabsManifest'
import { calendarYear } from './calendar'
import type { FireInputs, MonteCarloResult, EarliestFireResult } from '../types/index'

// The vintage-trails-calendar alert is always on once the calendar passes DEFAULTS_VINTAGE, so
// the clock is pinned to the vintage year; the vintage-alert tests move it themselves.
const cy = DEFAULTS_VINTAGE
const pinToVintage = () => vi.setSystemTime(new Date(cy, 5, 1, 12))

beforeAll(() => {
  vi.useFakeTimers({ toFake: ['Date'] })
  pinToVintage()
})

afterAll(() => {
  vi.useRealTimers()
})

const BASE: FireInputs = {
  ...DEF,
  currentYear: cy,
  lastAnnualUpdateYear: cy,
  p1Name: 'Alex',
  p1BirthYear: cy - 40,
  p1Age: 40,
  p1RetireAge: 65,
  p1LifeExp: 90,
  p1Salary: 120000,
  p1ContribRate: 0.15,
  p1Match: 0.04,
  p1RothContrib: 7000,
  p1Trad401kBalance: 400000,
  p1RothIraBalance: 150000,
  p1TaxableBalance: 200000,
  p1HsaBalance: 40000,
  p1SS: 30000,
  p1SSAge: 67,
  p1HCCost: 12000,
  annualSpend: 70000,
  currentAnnualSpend: 70000,
  swr: 0.035,
  returnAccum: 0.07,
  returnRetire: 0.055,
  inflation: 0.03,
  returnStdDev: 0.14,
  guardFloor: 0.85,
  guardCeiling: 1.2,
}

const SOLO: FireInputs = { ...BASE, p2Enabled: 0 }
const SOLO_FILLED: FireInputs = { ...SOLO, p1MedicareCost: 4000, stateTaxSelection: materializeStateSnapshot('CA') }

const mcAt = (successRate: number): MonteCarloResult => ({ successRate } as MonteCarloResult)
const earliest = (over: Partial<EarliestFireResult>): EarliestFireResult =>
  ({ age: 70, successRate: 0.9, threshold: 0.85, plannedRate: 0.6, ...over }) as EarliestFireResult

const sectionsOf = (I: FireInputs) => getInputWarnings(I).map((w) => w.section)
const find = (I: FireInputs, text: string) => getInputWarnings(I).find((w) => w.message.includes(text))

describe('getSetupWarning — setup validation', () => {
  it('about-you: being retired already is not a mistake, but a young retiree is asked to confirm it', () => {
    const retired: FireInputs = { ...BASE, p1Age: 40, p1BirthYear: 1986, p1RetireAge: 38 }
    expect(getSetupWarning('about-you', retired)).toBeNull()
    expect(getSetupMissing('about-you', { ...retired, p2Enabled: 0 })).toContain('already retired')
    expect(getSetupMissing('about-you', { ...retired, p2Enabled: 0, p1Age: 70, p1BirthYear: 1956, p1RetireAge: 65 })).toBeNull()
    expect(getSetupWarning('about-you', BASE)).toBeNull()
  })

  it('about-you: a birth year that makes you over 100', () => {
    expect(getSetupWarning('about-you', { ...BASE, p1Age: 101 })).toContain('double-check')
  })

  it('about-you: life expectancy must exceed retirement age', () => {
    expect(getSetupWarning('about-you', { ...BASE, p1LifeExp: 60 })).toContain('beyond your retirement age')
  })

  it('returns null for keys the Core wizard does not use', () => {
    const tripsOldChecks: FireInputs = {
      ...BASE, p1SalaryGrowth: 0.15, p1ContribRate: 0, p1SS: 0, p1RetireAge: 55, p1HCCost: 0, returnAccum: 0.15,
    }
    for (const key of ['income', 'balances', 'contributions', 'assumptions', 'ss-healthcare', 'debt']) {
      expect(getSetupWarning(key, tripsOldChecks)).toBeNull()
    }
  })

  it('savings: nudges when Person 1 has a salary and every balance is zero', () => {
    const zero = { ...BASE, p1Trad401kBalance: 0, p1RothIraBalance: 0, p1TaxableBalance: 0, p1HsaBalance: 0, p1CashBalance: 0 }
    expect(getSetupWarning('savings', zero)).toContain('ballpark')
    expect(getSetupWarning('savings', BASE)).toBeNull()
  })

  it('savings: zero rate and unclaimed match', () => {
    expect(getSetupWarning('savings', { ...BASE, p1ContribRate: 0 })).toContain('0% contribution rate')
    expect(getSetupWarning('savings', { ...BASE, p1ContribRate: 0.025, p1Match: 0.04 }))
      .toBe('Alex contributes 2.5% of salary and the employer matches up to 4%. The projection adds a 2.5% match and leaves the other 1.5% unclaimed.')
  })

  it('savings: the match and zero-rate warnings read the same for both people and give no advice', () => {
    const couple: FireInputs = { ...BASE, p2Enabled: 1, p1Name: 'Alex', p2Name: 'Jordan', p1Salary: 90000, p2Salary: 90000, p1Match: 0.04, p2Match: 0.04 }
    for (const rate of [0, 0.02]) {
      const I = { ...couple, p1ContribRate: rate, p2ContribRate: rate }
      const p1 = contributionWarning(I, 'p1')!
      expect(contributionWarning(I, 'p2')).toBe(p1.replace('Alex', 'Jordan'))
      expect(p1).not.toMatch(/free money|raise|raising|at least|even \d/i)
    }
    expect(contributionWarning({ ...couple, p1ContribRate: 0, p1Match: 0 }, 'p1')).not.toContain('match')
  })

  it('savings: savings rate denominator reflects bonus/RSU income, not salary alone', () => {
    const noRSU: FireInputs = {
      ...SOLO, p1Salary: 200000, p1ContribRate: 0.02, p1Match: 0,
      p1RothContrib: 0, p1HSAEmployee: 0, p1Bonus: 0, p1RsuGrants: [],
    }
    const withRSU: FireInputs = {
      ...noRSU, p1RsuGrants: [{ label: 'RSU', annualVestValue: 100000, startAge: 35, endAge: 45 }],
    }
    const msgWithout = getSetupWarning('savings', noRSU)
    const msgWith = getSetupWarning('savings', withRSU)
    expect(msgWithout).toContain('savings rate')
    expect(msgWith).toContain('savings rate')
    expect(Number(msgWith!.match(/(\d+)%/)![1])).toBeLessThan(Number(msgWithout!.match(/(\d+)%/)![1]))
  })

  it('savings: an already-retired household is not warned about its savings rate', () => {
    expect(getSetupWarning('savings', { ...SOLO, p1Age: 70, p1RetireAge: 65 })).toBeNull()
    expect(getSetupWarning('savings', { ...SOLO, p1Age: 70, p1RetireAge: 65, p1NetSEEarnings: 20000 })).toBeNull()
  })

  it('savings: employer match still lifts savings rate above the low-savings threshold', () => {
    expect(getSetupWarning('savings', { ...SOLO, p1ContribRate: 0.06, p1Match: 0.05 })).toBeNull()
  })

  it("savings: covers Person 2's 0% rate and below-match rate, by name; a disabled partner is silent", () => {
    const partner: FireInputs = { ...BASE, p2Enabled: 1, p2Name: 'Jordan', p2Salary: 90000, p2ContribRate: 0, p2Match: 0.04 }
    expect(getSetupWarning('savings', partner)).toContain('Jordan')
    expect(getSetupWarning('savings', { ...partner, p2ContribRate: 0.02 })).toContain('unclaimed')
    expect(getSetupWarning('savings', { ...partner, p2ContribRate: 0.06 })).toBeNull()
    expect(getSetupWarning('savings', { ...SOLO, p2Salary: 90000, p2ContribRate: 0 })).toBeNull()
  })

  it('fire-target: flags swr above 5%', () => {
    expect(getSetupWarning('fire-target', { ...BASE, swr: 0.06 })).toContain('4% rule')
    expect(getSetupWarning('fire-target', BASE)).toBeNull()
  })
})

describe('field-level warnings', () => {
  it('salary growth: names the partner, silent when P2 is off', () => {
    const partner: FireInputs = { ...SOLO_FILLED, p2Enabled: 1, p2Name: 'Jordan', p2SalaryGrowth: 0.15 }
    expect(salaryGrowthWarning(partner, 'p2')).toContain("Jordan's")
    expect(salaryGrowthWarning(SOLO_FILLED, 'p1')).toBeNull()
    expect(find({ ...SOLO_FILLED, p1SalaryGrowth: 0.15 }, 'aggressive')?.section).toBe('wages')
    expect(find({ ...partner, p2Enabled: 0 }, 'aggressive')).toBeUndefined()
  })

  it('HSA over the IRS limit: one household warning, self-only and family', () => {
    const over: FireInputs = { ...SOLO_FILLED, p1HSAEmployee: 6000, p1HSAEmployer: 0 }
    expect(hsaOverContributionWarning(over)).toContain('self-only limit')
    expect(find(over, 'self-only limit')?.section).toBe('hsa')
    expect(hsaOverContributionWarning({ ...over, p1HSAEmployee: 3000 })).toBeNull()
    const family: FireInputs = {
      ...BASE, p2Enabled: 1, p2Age: 38, p2Salary: 100000, p2ContribRate: 0.1, p2Match: 0.04,
      hsaCoverageType: 'family', p1HSAEmployee: 5000, p1HSAEmployer: 0, p2HSAEmployee: 5000, p2HSAEmployer: 0,
    }
    expect(hsaOverContributionWarning(family)).toContain('family limit')
    expect(hsaOverContributionWarning({ ...family, p1HSAEmployee: 3000, p2HSAEmployee: 3000 })).toBeNull()
  })

  it('HSA qualified-medical spend far above modeled healthcare cost is flagged, and only when a cost is entered', () => {
    const over: FireInputs = { ...BASE, p1HSAQualifiedMedicalSpend: 50000 }
    expect(hsaQualifiedMedicalSpendWarning(over, 'p1', over.p1Age)).toContain('well above')
    expect(hsaQualifiedMedicalSpendWarning({ ...BASE, p1HSAQualifiedMedicalSpend: 15000 }, 'p1', BASE.p1Age)).toBeNull()
    expect(hsaQualifiedMedicalSpendWarning({ ...BASE, p1HCCost: 0, p1HSAQualifiedMedicalSpend: 50000 }, 'p1', BASE.p1Age)).toBeNull()
    expect(find(over, 'well above')?.section).toBe('hsa')
  })

  it('HSA spend check uses p1MedicareCost once 65+, and names the partner', () => {
    const over: FireInputs = { ...BASE, p1Age: 66, p1RetireAge: 70, p1HCCost: 12000, p1MedicareCost: 4000, p1HSAQualifiedMedicalSpend: 9000 }
    expect(hsaQualifiedMedicalSpendWarning(over, 'p1', 66)).toContain('well above')
    const partner: FireInputs = { ...BASE, p2Enabled: 1, p2Name: 'Jordan', p2Age: 38, p2HCCost: 10000, p2HSAQualifiedMedicalSpend: 40000 }
    const msg = hsaQualifiedMedicalSpendWarning(partner, 'p2', 38)
    expect(msg).toContain('Jordan')
    expect(msg).toContain('their')
  })

  it('assumptions: high return, odd inflation, return below inflation, inverted phase returns', () => {
    expect(assumptionsWarning({ ...BASE, returnAccum: 0.15 })).toContain('nominal return')
    expect(assumptionsWarning({ ...BASE, inflation: 0.08 })).toContain('inflation')
    expect(assumptionsWarning({ ...BASE, returnAccum: 0.02 })).toContain('below your inflation')
    expect(assumptionsWarning({ ...BASE, returnRetire: 0.09 })).toContain('de-risk')
    expect(assumptionsWarning(BASE)).toBeNull()
    expect(find({ ...SOLO_FILLED, returnAccum: 0.15 }, 'nominal return')?.section).toBe('assumptions')
  })

  it('spend phases: missing ages, inverted range, and overlap', () => {
    expect(spendPhasesWarning({ ...BASE, spendPhases: [{ label: 'A', amount: 50000, startAge: 0, endAge: 0 }] })).toContain('no age range')
    expect(spendPhasesWarning({ ...BASE, spendPhases: [{ label: 'A', amount: 50000, startAge: 70, endAge: 65 }] })).toContain("isn't after")
    const overlap: FireInputs = {
      ...SOLO_FILLED,
      spendPhases: [
        { label: 'A', amount: 50000, startAge: 60, endAge: 70 },
        { label: 'B', amount: 40000, startAge: 65, endAge: 75 },
      ],
    }
    expect(spendPhasesWarning(overlap)).toContain('overlap')
    expect(find(overlap, 'overlap')?.section).toBe('spending')
    expect(spendPhasesWarning(BASE)).toBeNull()
  })

  it('a state selection that is malformed or names an unknown state never throws in the warning engine', () => {
    const snap = materializeStateSnapshot('CA')
    const unknown = { ...snap, state: 'ZZ' } as never
    const noBase = { state: 'CA', tableYear: 2026, figures: snap.figures } as never
    for (const sel of [unknown, noBase]) {
      expect(() => getInputWarnings({ ...BASE, stateTaxSelection: sel, acaStateExpanded: 1 })).not.toThrow()
      expect(() => getPlanAlerts({ ...BASE, stateTaxSelection: sel, acaStateExpanded: 1 })).not.toThrow()
    }
  })

  it('spending: a huge list is read only up to the entry cap', () => {
    const many = Array.from({ length: 5000 }, (_, i) => ({ label: 'p', amount: 1000, startAge: 60 + i, endAge: 61 + i }))
    expect(spendPhasesWarning({ ...BASE, spendPhases: many })).toBeNull()
  })

  it('home: suspect mortgage rate', () => {
    expect(homeInputsWarning({ ...BASE, homeEnabled: 1, homeMortgageRate: 6.5 })).toContain('whole number')
    expect(homeInputsWarning({ ...BASE, homeEnabled: 0, homeMortgageRate: 6.5 })).toBeNull()
  })

  it('home: a home bought years ago is not a mistake', () => {
    expect(homeInputsWarning({ ...SOLO_FILLED, homeEnabled: 1, homePurchasePrice: 400000, homeDownPct: 0.2, homeMortgageRate: 0.065, homePurchaseP1Age: 30 })).toBeNull()
  })

  it('home: a 0% mortgage rate is flagged as an interest-free loan', () => {
    const zero: FireInputs = { ...SOLO_FILLED, homeEnabled: 1, homePurchasePrice: 400000, homeDownPct: 0.2, homeMortgageRate: 0, homePurchaseP1Age: 0 }
    expect(homeInputsWarning(zero)).toContain('interest-free')
    expect(find(zero, 'interest-free')?.section).toBe('home')
    expect(homeInputsWarning({ ...zero, homeDownPct: 1 })).toBeNull()
    expect(homeInputsWarning({ ...zero, homePurchasePrice: 0 })).toBeNull()
    expect(homeInputsWarning({ ...zero, homeMortgageRate: 0.05 })).toBeNull()
  })

  it('home: PMI that a 20% down payment rules out is flagged', () => {
    const inert: FireInputs = { ...SOLO_FILLED, homeEnabled: 1, homePurchasePrice: 400000, homeDownPct: 0.2, homeMortgageRate: 0.05, homePurchaseP1Age: 0, homePmiPct: 0.005 }
    expect(find(inert, 'PMI')?.section).toBe('home')
    expect(homeInputsWarning({ ...inert, homeDownPct: 0.1 })).toBeNull()
  })

  it('home: insurance above the total it is part of is flagged', () => {
    const over: FireInputs = { ...SOLO_FILLED, homeEnabled: 1, homePurchasePrice: 400000, homeMortgageRate: 0.05, homePurchaseP1Age: 0, homeInsuranceMaint: 1000, homeInsurance: 2000 }
    expect(find(over, 'home insurance is more')?.section).toBe('home')
    expect(homeInputsWarning({ ...over, homeInsuranceMaint: 2000 })).toBeNull()
  })

  describe('home owned now', () => {
    const owned: FireInputs = {
      ...SOLO_FILLED, homeEnabled: 1, homeOwnedNow: 1, homeValueToday: 420000, homeBalanceOwed: 180000, homeMonthlyPI: 1300, homeYearsLeft: 17, homeKeepAtRetire: 1,
      homePurchasePrice: 0, homeMortgageRate: 0, homePmiPct: 0.01, homeDownPct: 0.2,
    }
    const cause = (I: FireInputs) => getInputWarnings(I).find(w => w.section === 'home')?.action?.field

    it('says nothing about figures that fit, or about the unused purchase terms', () => {
      expect(homeInputsWarning(owned)).toBeNull()
      expect(homeInputsWarning({ ...owned, homeBalanceOwed: 0, homeMonthlyPI: 0, homeYearsLeft: 0 })).toBeNull()
      expect(homeInputsWarning({ ...owned, homeEnabled: 0, homeValueToday: 0 })).toBeNull()
    })

    it('names the figure that is missing', () => {
      expect(homeInputsWarning({ ...owned, homeValueToday: 0 })).toContain('leaves out the home')
      expect(homeInputsWarning({ ...owned, homeMonthlyPI: 0 })).toContain('no payment is entered')
      expect(homeInputsWarning({ ...owned, homeYearsLeft: 0 })).toContain('so the plan uses 30')
      expect(cause({ ...owned, homeYearsLeft: 0 })).toBe('homeYearsLeft')
    })

    it('says what the plan does when the balance, payment and years left cannot all be right', () => {
      expect(homeInputsWarning({ ...owned, homeMonthlyPI: 750 })).toContain("can't pay the mortgage off in that time. The plan keeps charging it for about 20 years")
      expect(homeInputsWarning({ ...owned, homeMonthlyPI: 3500 })).toContain('a mortgage rate above 12%')
      // A last year or so of payments rounds too coarsely to call a mistake.
      expect(homeInputsWarning({ ...owned, homeBalanceOwed: 9000, homeYearsLeft: 1 })).toBeNull()
    })

    it('flags a loan above the value, and PMI that is no longer charged', () => {
      expect(homeInputsWarning({ ...owned, homeValueToday: 150000 })).toContain('more on your home than it is worth')
      expect(homeInputsWarning({ ...owned, homePmiMonthly: 90 })).toContain('80% or less of what your home is worth')
      expect(homeInputsWarning({ ...owned, homePmiMonthly: 90, homePurchasePrice: 200000 })).toBeNull()
    })

    it('flags a blank purchase price only when a sale could be taxed on it', () => {
      const sold: FireInputs = { ...owned, homeKeepAtRetire: 0, homeValueToday: 900000, homeBalanceOwed: 0 }
      expect(homeInputsWarning(sold)).toContain('may understate the tax')
      expect(cause(sold)).toBe('homePurchasePrice')
      expect(homeInputsWarning({ ...sold, homePurchasePrice: 500000 })).toBeNull()
      expect(homeInputsWarning({ ...sold, homeKeepAtRetire: 1 })).toBeNull()
      expect(homeInputsWarning({ ...sold, homeValueToday: 60000 })).toBeNull()
    })
  })

  it('debt and vehicle loans: a balance without a payment never amortizes', () => {
    const noPayment: FireInputs = { ...SOLO_FILLED, p1DebtBalance: 20000, p1DebtMonthlyPayment: 0 }
    expect(find(noPayment, 'never amortize')?.section).toBe('debts')
    expect(debtWithoutPaymentWarning({ ...BASE, p2Name: 'Jordan', p2DebtBalance: 5000, p2DebtMonthlyPayment: 0 }, 'p2')).toContain('Jordan')
    expect(debtWithoutPaymentWarning(BASE, 'p1')).toBeNull()
    const car: FireInputs = { ...SOLO_FILLED, v1Label: 'Truck', v1LoanBalance: 18000, v1MonthlyPayment: 0 }
    expect(find(car, 'Truck')?.section).toBe('vehicles')
  })

  it('a long-term care episode with a cost but no age never applies', () => {
    const half: FireInputs = {
      ...SOLO_FILLED,
      longTermCareEvents: [{ label: 'Memory care', person: 'p1' as const, onsetAge: 0, durationYears: 0, monthlyCost: 6000, insuranceMonthlyBenefit: 0 }],
    }
    expect(longTermCareWithoutTimingWarning(half)).toContain("won't apply")
    expect(find(half, 'Memory care')?.section).toBe('long-term-care')
    expect(longTermCareWithoutTimingWarning({ ...BASE, longTermCareEvents: [] })).toBeNull()
  })

  it('a windfall with an amount but no age never applies', () => {
    const half: FireInputs = { ...SOLO_FILLED, windfalls: [{ label: 'Inheritance', amount: 50000, person: 'p1' as const, age: 0, taxable: 0 as const }] }
    expect(windfallWithoutAgeWarning(half)).toContain("won't apply")
    expect(find(half, 'Inheritance')?.section).toBe('windfalls')
    expect(windfallWithoutAgeWarning({ ...BASE, windfalls: [] })).toBeNull()
  })

  it('a life expense with no age, or one in the past', () => {
    const noAge: FireInputs = { ...SOLO_FILLED, lifeExpenses: [{ label: 'Roof', amount: 20000, person: 'p1' as const, age: 0 }] }
    expect(find(noAge, '"Roof" has an amount')?.section).toBe('life-expenses')
    const past: FireInputs = { ...SOLO_FILLED, lifeExpenses: [{ label: 'Roof', amount: 20000, person: 'p1' as const, age: 30 }] }
    expect(find(past, 'in the past')?.section).toBe('life-expenses')
    expect(find({ ...SOLO_FILLED, lifeExpenses: [{ label: 'Roof', amount: 20000, person: 'p1' as const, age: 50 }] }, 'Roof')).toBeUndefined()
  })

  it('a pension with an amount but no start age never applies', () => {
    const half = {
      ...BASE,
      pensions: [{ label: "Casey's pension", person: 'p1' as const, monthlyAmount: 900, startAge: 0, colaPct: 0, survivorContinuationPct: 0 }],
    }
    expect(find(half, "Casey's pension")?.section).toBe('pensions')
    expect(find({ ...BASE, pensions: [] }, 'start age')).toBeUndefined()
  })

  it('inert Roth, bridge and career-break windows', () => {
    const roth = inertWindowWarnings({ ...BASE, p1RothConvertAmt: 20000, p1RothConvertOn: 1 as const, p1RothConvertStartAge: 0, p1RothConvertEndAge: 0 }, 40)
    expect(roth.map((w) => w.section)).toEqual(['roth-strategy'])
    const bridge = inertWindowWarnings({ ...BASE, p1BridgeEnabled: 1 as const, p1BridgeIncome: 30000, p1BridgeStartAge: 0, p1BridgeEndAge: 0 }, 40)
    expect(bridge.map((w) => w.section)).toEqual(['bridge'])
    expect(inertWindowWarnings({ ...BASE, p1BreakEnabled: 1 as const, p1BreakStartAge: 50, p1BreakEndAge: 0 }, 40).map((w) => w.section)).toEqual(['career-break'])
    expect(inertWindowWarnings({ ...BASE, p1RothConvertAmt: 20000, p1RothConvertOn: 1 as const, p1RothConvertStartAge: 45, p1RothConvertEndAge: 55 }, 40)).toEqual([])
  })

  describe('a 72(t) series the plan breaks', () => {
    // Single, retired at 50 on a 401(k) alone: a $20,000 series under $40,000 of spending is drawn beyond in its first year.
    const sepp = (amount: number) => ({
      ...BASE, p2Enabled: 0 as const, filingStatus: 'single' as const, p1Age: 50, p1BirthYear: 0, p1RetireAge: 50, p1Salary: 0,
      p1Trad401kBalance: 1_500_000, p1TradIraBalance: 0, p1RothIraBalance: 0, p1TaxableBalance: 0, p1HsaBalance: 0, p1CashBalance: 0,
      annualSpend: 40000, sepp72tEnabled: 1 as const, sepp72tPerson: 'p1' as const, sepp72tStartAge: 50, sepp72tAnnualAmount: amount,
      sepp72tAccountBalance: 1_500_000, sepp72tSourceKind: 'trad401k' as const, returnRetire: 0, returnAccum: 0, inflation: 0,
    })

    it('says when, by how much, and what is recaptured, under the 72(t) section', () => {
      const msg = seppBreakWarning(sepp(20000))
      expect(msg).toMatch(/At age 51 the plan takes \$[\d,]+ more from 72\(t\) account/)
      expect(msg).toContain('$2,000')
      expect(getInputWarnings(sepp(20000)).some((w) => w.section === 'sepp' && w.message === msg)).toBe(true)
    })

    it('stays quiet for a series that covers the year, and with the series off', () => {
      expect(seppBreakWarning(sepp(90000))).toBeNull()
      expect(seppBreakWarning({ ...sepp(20000), sepp72tEnabled: 0 as const })).toBeNull()
    })
  })

  describe('Roth conversions with nothing to convert', () => {
    const converting = { ...BASE, p2Enabled: 0 as const, p1Trad401kBalance: 0, p1RothConvertOn: 1 as const, p1RothConvertAmt: 40000, p1RothConvertStartAge: 55, p1RothConvertEndAge: 60 }
    const empty = { ...converting, p1ContribRate: 0, p1Match: 0 }
    const rothWarnings = (I: FireInputs) => getInputWarnings(I).filter((w) => w.section === 'roth-strategy').map((w) => w.message)

    it('stays quiet when today\'s empty 401(k) fills from contributions before the window', () => {
      expect(rothNothingToConvertWarnings(converting, 40, 0)).toEqual([])
    })

    it('stays quiet when conversions are off, even with an amount left in', () => {
      expect(rothNothingToConvertWarnings({ ...empty, p1RothConvertOn: 0 }, 40, 0)).toEqual([])
    })

    it('ignores a switched-off partner', () => {
      const partner = { ...BASE, p2Enabled: 0 as const, p2Trad401kBalance: 0, p2ContribRate: 0, p2Match: 0, p2RothConvertOn: 1 as const, p2RothConvertAmt: 40000, p2RothConvertStartAge: 55, p2RothConvertEndAge: 60 }
      expect(rothNothingToConvertWarnings(partner, 40, 38)).toEqual([])
    })

    it('warns when the 401(k) is empty and nothing fills it before or during the window', () => {
      expect(rothWarnings(empty)).toEqual([expect.stringMatching(/pre-tax 401\(k\) they convert from is empty in every year of ages 55–59/)])
    })

    it('leaves an inert window to the inert-window warning alone', () => {
      const msgs = rothWarnings({ ...empty, p1RothConvertStartAge: 30, p1RothConvertEndAge: 35 })
      expect(msgs).toHaveLength(1)
      expect(msgs[0]).toMatch(/don't include any year from now on/)
    })
  })

  describe('a yearly IRA conversion with nothing to convert', () => {
    const empty = { ...BASE, p2Enabled: 0 as const, p1TradIraBalance: 0, p1TradIraContrib: 0, p1TradIraConvertAmt: 7000 }

    it('warns in the IRAs section when the IRA is empty in every year', () => {
      const w = getInputWarnings(empty).filter((x) => x.section === 'iras').map((x) => x.message)
      expect(w).toEqual([expect.stringMatching(/Traditional IRA it converts from is empty in every year/)])
    })

    it('stays quiet when a balance or a yearly contribution funds it, or nothing is set', () => {
      expect(iraNothingToConvertWarnings({ ...empty, p1TradIraBalance: 1000 })).toEqual([])
      expect(iraNothingToConvertWarnings({ ...empty, p1TradIraContrib: 7000 })).toEqual([])
      expect(iraNothingToConvertWarnings({ ...empty, p1TradIraConvertAmt: 0 })).toEqual([])
    })
  })

  it('flags a switched-on bridge income with no amount, and ignores one that is off', () => {
    const on = { ...BASE, p1BridgeEnabled: 1 as const, p1BridgeIncome: 0 }
    expect(inertWindowWarnings(on, 40).map((w) => w.section)).toEqual(['bridge'])
    expect(inertWindowWarnings({ ...on, p1BridgeIncome: 30000, p1BridgeStartAge: 60, p1BridgeEndAge: 67 }, 40)).toEqual([])
    expect(inertWindowWarnings({ ...on, p1BridgeEnabled: 0, p1BridgeStartAge: 0, p1BridgeEndAge: 0, p1BridgeIncome: 30000 }, 40)).toEqual([])
  })

  it('flags a bridge window that ends before the person retires', () => {
    const I = { ...BASE, p1RetireAge: 60, p1BridgeEnabled: 1 as const, p1BridgeIncome: 30000, p1BridgeStartAge: 45, p1BridgeEndAge: 55 }
    const w = inertWindowWarnings(I, 40)
    expect(w.map((x) => x.section)).toEqual(['bridge'])
    expect(w[0].message).toMatch(/end before .* at 60, so it never applies/)
    expect(inertWindowWarnings({ ...I, p1BridgeEndAge: 65 }, 40)).toEqual([])
  })

  it('flags a switched-on Social Security cut with no start year', () => {
    expect(inertWindowWarnings({ ...BASE, ssCutEnabled: 1, ssCutYear: 0 }, 40).map((w) => w.section)).toEqual(['social-security'])
    expect(inertWindowWarnings({ ...BASE, ssCutEnabled: 1, ssCutYear: 2034 }, 40)).toEqual([])
    expect(inertWindowWarnings({ ...BASE, ssCutEnabled: 0, ssCutYear: 0 }, 40)).toEqual([])
  })

  it('judges each person\'s bridge window against their own age, and the Roth window against the tagged person\'s', () => {
    const win = { BridgeIncome: 30000, BridgeStartAge: 40, BridgeEndAge: 50 }
    const onP1 = { ...BASE, p1BridgeEnabled: 1 as const, p1BridgeIncome: win.BridgeIncome, p1BridgeStartAge: win.BridgeStartAge, p1BridgeEndAge: win.BridgeEndAge }
    const onP2 = { ...BASE, p2BridgeEnabled: 1 as const, p2BridgeIncome: win.BridgeIncome, p2BridgeStartAge: win.BridgeStartAge, p2BridgeEndAge: win.BridgeEndAge }
    expect(inertWindowWarnings(onP1, 55, 45)).toHaveLength(1)
    expect(inertWindowWarnings(onP2, 55, 45)).toEqual([])
    const rothP2 = { ...BASE, p2RothConvertAmt: 20000, p2RothConvertOn: 1 as const, p2RothConvertStartAge: 40, p2RothConvertEndAge: 50 }
    expect(inertWindowWarnings(rothP2, 40, 55).map((w) => w.section)).toEqual(['roth-strategy'])
    expect(inertWindowWarnings({ ...rothP2, p2Enabled: 0 }, 40, 55)).toEqual([])
  })

  it('SEPP setup problems land on the SEPP section, one at a time', () => {
    const on = { ...SOLO_FILLED, sepp72tEnabled: 1 as const, p1RetireAge: 50 }
    expect(find({ ...on, sepp72tAnnualAmount: 0 }, 'no annual payment')?.section).toBe('sepp')
    expect(find({ ...on, sepp72tAnnualAmount: 30000, sepp72tStartAge: 0 }, 'no start age')?.section).toBe('sepp')
    expect(find({ ...on, sepp72tAnnualAmount: 30000, sepp72tStartAge: 60 }, 'at or after 59½')?.section).toBe('sepp')
    expect(find({ ...on, sepp72tAnnualAmount: 30000, sepp72tStartAge: 55 }, "doesn't start until")?.section).toBe('sepp')
    expect(find({ ...on, sepp72tAnnualAmount: 30000, sepp72tStartAge: 50, sepp72tAFR: 0.08 }, 'Notice 2022-6')?.section).toBe('sepp')
    // A valid setup raises no setup problem (whether the plan then breaks the series is its own warning).
    expect(getInputWarnings({ ...on, sepp72tAnnualAmount: 30000, sepp72tStartAge: 50 }).some((w) => w.section === 'sepp' && !w.message.includes('breaks the series'))).toBe(false)
    expect(getInputWarnings({ ...SOLO_FILLED, sepp72tAnnualAmount: 0 }).some((w) => w.section === 'sepp')).toBe(false)
  })

  it('a SEPP that starts before its owner retires', () => {
    const early = 'before retirement'
    const on: FireInputs = { ...SOLO_FILLED, p1Age: 40, p1RetireAge: 52, sepp72tEnabled: 1, sepp72tPerson: 'p1', sepp72tAnnualAmount: 12000, sepp72tStartAge: 41 }
    const w = find(on, early)
    expect(w).toMatchObject({ section: 'sepp', action: { field: 'sepp72tStartAge' } })
    expect(w!.message).toContain('for 11 years before retirement. Start it at 52.')
    expect(find({ ...on, p1RetireAge: 63 }, early)!.message).toContain('turn SEPP off')
    // The series ends at 59½, before this retirement: ages 41 to 59.
    expect(find({ ...on, p1RetireAge: 63 }, early)!.message).toContain('for 19 years before retirement')
    expect(find({ ...on, sepp72tStartAge: 52 }, early)).toBeUndefined()
    // A series begun before a retirement that has already happened can't be moved.
    expect(find({ ...on, p1Age: 54 }, early)).toBeUndefined()
    const partner: FireInputs = { ...on, p2Enabled: 1, filingStatus: 'mfj', p2Name: 'Jordan', p2Age: 40, p2RetireAge: 50, sepp72tPerson: 'p2' }
    expect(find(partner, early)!.message).toContain('Jordan retires at 50 but SEPP starts at 41')
    expect(find({ ...partner, sepp72tStartAge: 50 }, early)).toBeUndefined()
  })

  it('contribution rate: 0% or below the match, for each enabled partner only', () => {
    const partner: FireInputs = { ...BASE, p2Enabled: 1, p2Name: 'Jordan', p2Salary: 90000, p2ContribRate: 0, p2Match: 0.04 }
    const w = find(partner, 'Jordan')
    expect(w?.section).toBe('workplace')
    expect(find({ ...partner, p2Enabled: 0 }, 'Jordan')).toBeUndefined()
  })

  it('a Solo 401(k) or SIMPLE IRA with no self-employment earnings, and a missing salary', () => {
    expect(find({ ...SOLO_FILLED, p1Solo401kContribRate: 0.1, p1NetSEEarnings: 0 }, 'self-employment earnings')?.section).toBe('self-employed-plans')
    expect(find({ ...SOLO_FILLED, p1Salary: 0 }, 'No salary is entered')?.section).toBe('wages')
    expect(find({ ...SOLO_FILLED, p1Salary: 0, p1Age: 70, p1RetireAge: 65 }, 'No salary is entered')).toBeUndefined()
  })
})

describe('getInputWarnings', () => {
  it('is quiet for a filled-in, ordinary plan', () => {
    expect(getInputWarnings(SOLO_FILLED)).toEqual([])
  })

  it('every warning names a real Inputs section and links to it', () => {
    const noisy: FireInputs = {
      ...SOLO_FILLED, p1ContribRate: 0, homeEnabled: 1, homeMortgageRate: 6.5, p1DebtBalance: 9000, p1DebtMonthlyPayment: 0,
      p1RothConvertAmt: 20000, p1BridgeEnabled: 1 as const, p1BridgeIncome: 30000, returnAccum: 0.15, p1HSAEmployee: 9000,
      spendPhases: [{ label: 'A', amount: 5000, startAge: 0, endAge: 0 }],
    }
    const out = getInputWarnings(noisy)
    expect(out.length).toBeGreaterThanOrEqual(7)
    for (const w of out) {
      expect(getSection(w.section), w.section).toBeDefined()
      expect(w.action).toMatchObject({ tab: 'inputs', section: w.section })
      if (w.action!.field) expect(fieldHome(w.action!.field), w.action!.field).toBeDefined()
      expect(w.action!.label).toMatch(w.action!.field ? /^Change .+ →$/ : /^Open Inputs →$/)
    }
    expect(new Set(sectionsOf(noisy)).size).toBeGreaterThan(5)
  })

  it('names the one field behind a warning, and only the section when several could be', () => {
    const actionFor = (I: FireInputs, text: string) => getInputWarnings(I).find(w => w.message.includes(text))!.action
    expect(actionFor({ ...SOLO_FILLED, returnAccum: 0.14 }, 'nominal return')).toEqual({ label: 'Change return before retirement →', tab: 'inputs', section: 'assumptions', field: 'returnAccum' })
    expect(actionFor({ ...SOLO_FILLED, returnRetire: 0.09, returnAccum: 0.07 }, 'de-risk')).toEqual({ label: 'Open Inputs →', tab: 'inputs', section: 'assumptions' })
    expect(actionFor({ ...SOLO_FILLED, v1LoanBalance: 0, v2LoanBalance: 9000, v2MonthlyPayment: 0 }, '$0 monthly payment')?.field).toBe('v2MonthlyPayment')
    expect(getPlanAlerts({ ...SOLO_FILLED, swr: 0.09 }).find(w => w.message.startsWith('Your withdrawal rate'))!.action)
      .toEqual({ label: 'Change withdrawal rate →', tab: 'inputs', section: 'spending', field: 'swr' })
  })

  it('flags the ACA capital gains estimate as unused once a taxable yield is set', () => {
    const msg = (i: FireInputs) => getInputWarnings(i).filter(w => w.message.includes("dividend estimate isn't used"))
    expect(msg({ ...SOLO_FILLED, acaCapitalGains: 5000, taxableQualifiedYield: 0.015 })).toHaveLength(1)
    expect(msg({ ...SOLO_FILLED, acaCapitalGains: 5000 })).toHaveLength(0)
    expect(msg({ ...SOLO_FILLED, acaCapitalGains: 0, taxableQualifiedYield: 0.015 })).toHaveLength(0)
  })

  describe('earnings test', () => {
    const early: FireInputs = { ...SOLO_FILLED, p1SS: 28_000, p1SSAge: 62, p1RetireAge: 64 }
    const ssWarnings = (I: FireInputs) => getInputWarnings(I).filter((w) => w.section === 'social-security')

    it('says how much is withheld when someone claims before full retirement age while still earning', () => {
      const [w] = ssWarnings(early)
      expect(w.message).toMatch(/Claiming Social Security at 62, before full retirement age \(67\)/)
      expect(w.message).toContain('withheld')
      expect(w.action).toEqual({ label: 'Open Inputs →', tab: 'inputs', section: 'social-security' })
    })
    it('is quiet when the claim is at full retirement age or after retiring', () => {
      expect(ssWarnings({ ...early, p1SSAge: 67 })).toEqual([])
      expect(ssWarnings({ ...early, p1RetireAge: 62 })).toEqual([])
    })
    it('is quiet with no benefit entered', () => {
      expect(ssWarnings({ ...early, p1SS: 0 })).toEqual([])
    })
  })

  describe('claiming age outside 62-70', () => {
    const at = (p1SSAge: number, over: Partial<FireInputs> = {}): FireInputs => ({ ...SOLO_FILLED, p1SS: 28_000, p1SSAge, ...over })
    const claim = (I: FireInputs) => getInputWarnings(I).filter((w) => w.message.includes('claiming age is'))

    it('says a claim before 62 is counted too early', () => {
      const [w] = claim(at(55))
      expect(w.message).toBe("Alex's claiming age is 55. Social Security retirement benefits can't start before 62, so the plan counts them too early.")
      expect(w.section).toBe('social-security')
      expect(w.action).toMatchObject({ tab: 'inputs', section: 'social-security', field: 'p1SSAge' })
    })
    it('says a claim after 70 leaves years of benefits out', () => {
      expect(claim(at(75))[0].message).toBe("Alex's claiming age is 75. Benefits stop growing at 70, so the plan leaves out 5 years of them.")
      expect(claim(at(71))[0].message).toContain('leaves out 1 year of them')
      expect(claim(at(75, { p1Age: 73, p1BirthYear: cy - 73 }))[0].message).toContain('leaves out 2 years of them')
    })
    it('is quiet from 62 to 70, for a blank age, and with no benefit', () => {
      for (const age of [62, 67, 70, 0]) expect(claim(at(age))).toEqual([])
      expect(claim(at(55, { p1SS: 0 }))).toEqual([])
    })
    it('is quiet once the person is past it, and for a partner who is switched off', () => {
      expect(claim(at(55, { p1Age: 64, p1BirthYear: cy - 64 }))).toEqual([])
      expect(claim(at(75, { p1Age: 76, p1BirthYear: cy - 76 }))).toEqual([])
      const partner: Partial<FireInputs> = { p2Enabled: 1, p2Name: 'Jordan', p2BirthYear: cy - 40, p2Age: 40, p2SS: 20_000, p2SSAge: 55 }
      expect(claim(at(67, partner))[0].action?.field).toBe('p2SSAge')
      expect(claim(at(67, { ...partner, p2Enabled: 0 }))).toEqual([])
    })
    it('reads the same in the wizard', () => {
      for (const age of [55, 75]) expect(getSetupWarning('benefits', at(age))).toBe(claim(at(age))[0].message)
      expect(getSetupWarning('benefits', at(67))).toBeNull()
    })
  })

  it('a disabled partner contributes nothing', () => {
    const leaky: FireInputs = {
      ...SOLO_FILLED, p2Name: 'Zed', p2Salary: 77777, p2ContribRate: 0, p2DebtBalance: 5000, p2DebtMonthlyPayment: 0,
      p2SalaryGrowth: 0.2, p2HSAQualifiedMedicalSpend: 90000,
    }
    expect(getInputWarnings(leaky)).toEqual([])
  })
})

describe('getPlanAlerts', () => {
  it('does not move with the Returns switch, so Historical can never silence a warning', () => {
    const args = { mc: mcAt(0.6) }
    const assumed = getPlanAlerts(SOLO_FILLED, args)
    for (const model of ['historical', 'both']) {
      localStorage.setItem('corollary_return_model', model)
      expect(getPlanAlerts(SOLO_FILLED, args)).toEqual(assumed)
    }
    localStorage.removeItem('corollary_return_model')
    expect(assumed.length).toBeGreaterThan(0)
  })

  it('is empty for a funded, filled-in plan', () => {
    expect(getPlanAlerts(SOLO_FILLED, { mc: mcAt(0.95) })).toEqual([])
  })

  it('missing spend or withdrawal rate leads with one Inputs link', () => {
    const out = getPlanAlerts({ ...SOLO_FILLED, annualSpend: 0 })
    expect(out.some((a) => a.message.includes('Set your retirement spend') && a.action?.section === 'spending')).toBe(true)
  })

  it('names an under-1% success rate instead of rounding it to 0', () => {
    const a = getPlanAlerts(SOLO_FILLED, { mc: mcAt(0.001) }).find((x) => x.message.includes('plan success rate'))
    expect(a?.message).toContain('plan success rate is under 1%')
    expect(a?.message).toContain('over 99% of simulated markets')
  })

  it('shows one success-rate alert, not two, when the earliest-passing-age alert applies', () => {
    const out = getPlanAlerts(SOLO_FILLED, { mc: mcAt(0.5), earliestFire: earliest({ age: SOLO_FILLED.p1RetireAge + 3, plannedRate: 0.5 }) })
    expect(out.some((x) => x.message.includes('Your plan success rate'))).toBe(false)
    expect(out.some((x) => x.message.includes('of simulated markets'))).toBe(true)
  })

  it('plan success rate under the caution line', () => {
    const out = getPlanAlerts(SOLO_FILLED, { mc: mcAt(0.5) })
    const a = out.find((x) => x.message.includes('plan success rate is 50%'))
    expect(a?.action?.tab).toBe('sequence')
    expect(getPlanAlerts(SOLO_FILLED, { mc: mcAt(0.8) }).some((x) => x.message.includes('plan success rate'))).toBe(false)
    expect(getPlanAlerts(SOLO_FILLED, { mc: null }).some((x) => x.message.includes('plan success rate'))).toBe(false)
  })

  it('says nothing about a later age when the planned retirement already clears the bar', () => {
    const out = getPlanAlerts(SOLO_FILLED, { earliestFire: earliest({ age: 70, plannedRate: 1 }) })
    expect(out.some((x) => x.message.includes('You can retire at'))).toBe(false)
    expect(getPlanAlerts(SOLO_FILLED, { earliestFire: earliest({ age: 70, plannedRate: 0.5 }) }).some((x) => x.message.includes('You can retire at'))).toBe(true)
  })

  it('carries no advice wording in any alert', () => {
    const out = getPlanAlerts({ ...SOLO_FILLED, p1RetireAge: 50, swr: 0.06 }, { mc: mcAt(0.5), earliestFire: earliest({ age: 70 }) })
    expect(out.length).toBeGreaterThan(2)
    for (const w of out) expect(w.message, w.message).not.toMatch(/\b(Options:|Consider|Raise your|lower (planned )?spend|push (your )?retire|most durable fix)/i)
  })

  it('a retired household is told its plan is below the bar, never an age to go back to work until', () => {
    const retired = { ...SOLO_FILLED, p1RetireAge: SOLO_FILLED.p1Age - 1 }
    const out = getPlanAlerts(retired, { mc: mcAt(0.5), earliestFire: earliest({ age: null, successRate: null, plannedRate: 0.5, retired: true }) })
    const a = out.find((x) => x.message.startsWith('You have retired'))
    expect(a?.message).toContain('50% of simulated markets')
    expect(a?.message).toContain('below the 85% bar')
    expect(a?.action).toMatchObject({ tab: 'inputs', section: 'spending' })
    expect(out.some((x) => x.message.includes('You can retire at') || x.message.includes('Your plan success rate'))).toBe(false)
    expect(getPlanAlerts(retired, { mc: mcAt(0.9), earliestFire: earliest({ age: retired.p1Age, plannedRate: 0.9, retired: true }) }).some((x) => x.message.startsWith('You have retired'))).toBe(false)
  })

  it('the age you can retire at is later than the planned retirement age', () => {
    const out = getPlanAlerts(SOLO_FILLED, { earliestFire: earliest({ age: 70 }) })
    expect(out.find((x) => x.message.includes('You can retire at 70'))?.action).toEqual({ label: 'See What-If Scenarios →', tab: 'scenarios' })
    expect(getPlanAlerts(SOLO_FILLED, { earliestFire: earliest({ age: 60 }) }).some((x) => x.message.includes('You can retire at'))).toBe(false)
    expect(getPlanAlerts(SOLO_FILLED, { earliestFire: earliest({ age: null }) }).some((x) => x.message.includes('You can retire at'))).toBe(false)
  })

  it('underfunded at retirement', () => {
    const out = getPlanAlerts({ ...SOLO_FILLED, annualSpend: 250000, currentAnnualSpend: 90000 })
    const a = out.find((x) => x.message.startsWith('Your projected portfolio at retirement'))
    expect(a?.message).toMatch(/That is \d+% of the \$[\d.,]+M? FIRE target before Social Security, at a 3\.5% withdrawal rate\.$/)
    expect(a?.action?.tab).toBe('fire')
  })

  it('underfunded shows only when the plan is below the 85% success bar', () => {
    const short: FireInputs = { ...SOLO_FILLED, annualSpend: 250000, currentAnnualSpend: 90000 }
    const shows = (extra: Parameters<typeof getPlanAlerts>[1]) => getPlanAlerts(short, extra).some((x) => x.message.startsWith('Your projected portfolio at retirement'))
    expect(shows({ mc: mcAt(0.849) })).toBe(true)
    expect(shows({ mc: mcAt(0.85) })).toBe(false)
    expect(shows({ earliestFire: earliest({ plannedRate: 0.5 }) })).toBe(true)
    expect(shows({ earliestFire: earliest({ plannedRate: 0.9 }) })).toBe(false)
  })

  it('underfunded waits for a running simulation, and stands when there is no rate to wait for', () => {
    const short: FireInputs = { ...SOLO_FILLED, annualSpend: 250000, currentAnnualSpend: 90000 }
    const shows = (extra: Parameters<typeof getPlanAlerts>[1]) => getPlanAlerts(short, extra).some((x) => x.message.startsWith('Your projected portfolio at retirement'))
    expect(shows({ mc: null, mcPending: true })).toBe(false)
    expect(shows({ mc: null, mcPending: false })).toBe(true)
    // The earliest-age search has already priced the planned age, so there is nothing to wait for.
    expect(shows({ mc: null, mcPending: true, earliestFire: earliest({ plannedRate: 0.5 }) })).toBe(true)
  })

  it('tells someone already retired how short today’s balance is, not that they are heading into retirement', () => {
    const out = getPlanAlerts({ ...SOLO_FILLED, p1Age: 66, p1BirthYear: cy - 66, p1RetireAge: 62, annualSpend: 250000 })
    const short = out.find((x) => x.action?.tab === 'fire')
    expect(short?.message).toMatch(/^Your portfolio today is .*% of the .* target before Social Security/)
    expect(out.some((x) => /heading into|at retirement/.test(x.message))).toBe(false)
  })

  it('an already-retired household is judged on today\'s balance, not its ending one', () => {
    const retired: FireInputs = {
      ...SOLO_FILLED, p1Age: 66, p1BirthYear: cy - 66, p1RetireAge: 62, p1LifeExp: 95, p1Salary: 0,
      p1Trad401kBalance: 6_500_000, p1TaxableBalance: 500_000, annualSpend: 400000, currentAnnualSpend: 400000,
      returnRetire: DEF.inflation, swr: 0.05,
    }
    const proj = calcProjection(retired)
    const fn = proj[0].fireTarget
    expect(proj[0].p1age).toBeGreaterThan(retired.p1RetireAge)
    expect(proj[0].combined / fn).toBeGreaterThanOrEqual(0.85)
    expect(proj[proj.length - 1].combined / fn).toBeLessThan(0.85)
    expect(getPlanAlerts(retired).some((x) => x.message.startsWith('Your portfolio today is'))).toBe(false)
  })

  it('withdrawal rate above the caution level', () => {
    expect(getPlanAlerts({ ...SOLO_FILLED, swr: 0.06 }).some((x) => x.message.includes('withdrawal rate is 6.0%'))).toBe(true)
    expect(getPlanAlerts(SOLO_FILLED).some((x) => x.message.includes('withdrawal rate'))).toBe(false)
  })

  it('missing Social Security and healthcare lead, respect the dismissal', () => {
    const blank: FireInputs = { ...SOLO, p1SS: 0, p1HCCost: 0 }
    const out = getPlanAlerts(blank)
    expect(out[0].message).toContain('Still blank')
    expect(getPlanAlerts({ ...SOLO_FILLED, p1SS: 0 }, { ssDismissed: { p1: true, p2: false } }).some((x) => x.message.includes('Still blank'))).toBe(false)
  })

  it('early-withdrawal penalties: the amount the projection pays, and nothing when it pays none', () => {
    const early: FireInputs = { ...SOLO_FILLED, p1RetireAge: 50, p1TaxableBalance: 0 }
    const alert = (I: FireInputs) => getPlanAlerts(I).find((x) => x.message.includes('early-withdrawal penalties'))
    const paid = calcProjection(early).reduce((s, r) => s + r.earlyWithdrawalPenalty, 0)
    expect(paid).toBeGreaterThan(1_000)
    expect(alert(early)?.message).toContain(`about ${fmtK(paid)} in`)
    expect(alert(early)?.action?.tab).toBe('earlywithdrawal')
    expect(alert({ ...early, sepp72tEnabled: 1 as const })).toBeUndefined()
    // Enough brokerage money to reach 59½ without touching the 401(k): retiring early is not itself a problem.
    expect(alert({ ...early, p1TaxableBalance: 5_000_000 })).toBeUndefined()
  })

  it('life insurance whose cover is already over', () => {
    const couple: FireInputs = { ...SOLO_FILLED, p2Enabled: 1, filingStatus: 'mfj', p2Name: 'Sam', p2BirthYear: calendarYear() - 58, p2RetireAge: 55, p2LifeInsEnabled: 1, p2LifeInsuranceBenefit: 200_000 }
    const ended = (over: Partial<FireInputs>) => getInputWarnings({ ...couple, ...over }).filter((x) => x.section === 'life-insurance')
    expect(ended({})[0].message).toContain("Sam's life insurance cover ended at 55, the retirement age, so the plan never pays")
    expect(ended({ p2LifeInsEndAge: 57 })[0].message).toContain('ended at 57, so')
    expect(ended({ p2LifeInsEndAge: 58 })).toEqual([])
    expect(ended({ p2RetireAge: 65 })).toEqual([])
    expect(ended({ p2LifeInsEnabled: 0 })).toEqual([])
    expect(ended({ p2Enabled: 0, filingStatus: 'single' })).toEqual([])
  })

  it('a debt or vehicle rate that reads as a typo', () => {
    const rates = (I: Partial<FireInputs>) => getInputWarnings({ ...SOLO_FILLED, ...I }).filter((x) => x.message.includes('interest rate of'))
    const debt = { p1DebtBalance: 10_000, p1DebtMonthlyPayment: 300 }
    expect(rates({ ...debt, p1DebtRate: 0.36 })).toEqual([])
    expect(rates({ ...debt, p1DebtRate: 6.5 })[0]).toMatchObject({ section: 'debts' })
    expect(rates({ p1DebtBalance: 0, p1DebtRate: 6.5 })).toEqual([])
    const car = { v1Label: 'Truck', v1LoanBalance: 20_000, v1MonthlyPayment: 400 }
    expect(rates({ ...car, v1LoanRate: 0.25 })).toEqual([])
    expect(rates({ ...car, v1LoanRate: 5.9 })[0].message).toContain('"Truck" has an interest rate of 590%')
  })

  it('spending that eats most of gross income, and an all-pre-tax portfolio', () => {
    expect(getPlanAlerts({ ...SOLO_FILLED, currentAnnualSpend: 110000 }).some((x) => x.message.includes('of gross income'))).toBe(true)
    const couple: FireInputs = { ...SOLO_FILLED, p2Enabled: 1, p2Salary: SOLO_FILLED.p1Salary, p2ContribRate: SOLO_FILLED.p1ContribRate }
    expect(getPlanAlerts({ ...couple, currentAnnualSpend: 110000 }).some((x) => x.message.includes('of gross income'))).toBe(false)
    const allPre: FireInputs = { ...SOLO_FILLED, p1RothIraBalance: 0, p1TaxableBalance: 0, p1HsaBalance: 0, p1CashBalance: 0 }
    expect(getPlanAlerts(allPre).some((x) => x.message.includes('pre-tax accounts'))).toBe(true)
    expect(getPlanAlerts(SOLO_FILLED).some((x) => x.message.includes('pre-tax accounts'))).toBe(false)
  })

  it('carries every input warning, so a bad entry in a collapsed section still shows', () => {
    const out = getPlanAlerts({ ...SOLO_FILLED, homeEnabled: 1, homeMortgageRate: 6.5 })
    expect(out.some((x) => x.message.includes('whole number') && x.action?.section === 'home')).toBe(true)
  })

  it('never links to a disabled tab', () => {
    const out = getPlanAlerts({ ...SOLO_FILLED, p1RetireAge: 50, swr: 0.06 }, { mc: mcAt(0.5), earliestFire: earliest({ age: 70 }) })
    expect(out.length).toBeGreaterThan(3)
    for (const a of out) if (a.action?.tab) expect(isTabEnabled(a.action.tab), a.action.tab).toBe(true)
  })
})

describe('data freshness and state tax alerts', () => {
  it('raises no annual-update reminder for a stale stamp', () => {
    const out = getPlanAlerts({ ...SOLO_FILLED, lastAnnualUpdateYear: cy - 1 })
    expect(out.some((x) => x.message.includes('New limits apply'))).toBe(false)
  })

  it('raises no alert for an unedited state snapshot older than the bundled table', () => {
    const old = { ...SOLO_FILLED, stateTaxSelection: { ...materializeStateSnapshot('CA'), tableYear: STATE_TAX_TABLE_YEAR - 1 } }
    for (const I of [old, { ...old, lastAnnualUpdateYear: cy - 1 }]) {
      const out = getPlanAlerts(I)
      expect(out.some((x) => x.message.includes('CA state tax figures'))).toBe(false)
    }
  })

  describe('when the calendar passes the vintage', () => {
    afterAll(pinToVintage)

    it('warns that the figures trail the calendar, offers the update check, and shows no other update alert', () => {
      vi.setSystemTime(new Date(DEFAULTS_VINTAGE + 1, 0, 2, 12))
      const stale = {
        ...SOLO_FILLED,
        lastAnnualUpdateYear: DEFAULTS_VINTAGE - 1,
        stateTaxSelection: { ...materializeStateSnapshot('CA'), tableYear: STATE_TAX_TABLE_YEAR - 1 },
      }
      for (const I of [SOLO_FILLED, stale]) {
        const out = getPlanAlerts(I)
        const a = out.find((x) => x.message.includes(`carries ${DEFAULTS_VINTAGE} tax figures`))
        expect(a?.message).toContain(`It's ${DEFAULTS_VINTAGE + 1}`)
        expect(a?.action).toBeUndefined()
        expect(a?.command).toEqual({ label: 'Check for updates', run: 'checkForUpdates' })
        expect(out.some((x) => x.message.includes('New limits apply'))).toBe(false)
        expect(out.some((x) => x.message.includes('CA state tax figures'))).toBe(false)
      }
    })

    it('is absent in the vintage year', () => {
      pinToVintage()
      expect(getPlanAlerts(SOLO_FILLED).some((x) => x.message.includes('tax figures'))).toBe(false)
      expect(getPlanAlerts(SOLO_FILLED, { mc: mcAt(0.95) })).toEqual([])
    })
  })

  it('warns when head of household has no dependent, and stays quiet with one, as single, or with a partner', () => {
    const hoh = { ...SOLO_FILLED, p2Enabled: 0 as const, filingStatus: 'hoh', acaHouseholdSize: 0 }
    expect(find(hoh, 'qualifying dependent')?.section).toBe('filing')
    expect(getPlanAlerts(hoh).some((x) => x.message.includes('qualifying dependent'))).toBe(true)
    expect(find({ ...hoh, acaHouseholdSize: 2 }, 'qualifying dependent')).toBeUndefined()
    expect(find({ ...hoh, filingStatus: 'single' }, 'qualifying dependent')).toBeUndefined()
    expect(find({ ...hoh, p2Enabled: 1 as const, p2BirthYear: 1990 }, 'qualifying dependent')).toBeUndefined()
  })

  it('asks for a state while none is chosen, and accepts Custom', () => {
    const none = { ...SOLO_FILLED, stateTaxSelection: null }
    expect(find(none, "haven't picked a state")?.section).toBe('filing')
    expect(find(none, 'Social Security, Roth conversions and gains at a flat')).toBeDefined()
    expect(getPlanAlerts(none).some((x) => x.message.includes("haven't picked a state"))).toBe(true)
    expect(find({ ...SOLO_FILLED, stateTaxSelection: 'custom' }, "haven't picked a state")).toBeUndefined()
  })

  it('flags a planned move whose age is not after today or past the plan end', () => {
    const at = (age: number): FireInputs => ({ ...SOLO_FILLED, stateMoveSelection: materializeStateSnapshot('FL'), stateMoveAge: age })
    const p1 = SOLO_FILLED.p1Age || 0
    const early = find(at(p1), 'The move to Florida')
    const late = find(at(150), 'The move to Florida')
    expect(early?.section).toBe('filing')
    expect(late?.message).toContain('after the plan ends')
    expect(find(at(p1 + 10), 'The move to Florida')).toBeUndefined()
    expect(find({ ...SOLO_FILLED, stateMoveAge: p1 }, 'The move to')).toBeUndefined()
  })
})

describe('gap wording', () => {
  it('names the blank item and what it implies', () => {
    expect(gapItemText({ sectionId: 'social-security', claimingAgeOnly: false })).toBe('Social Security')
    expect(gapItemText({ sectionId: 'social-security', claimingAgeOnly: true })).toBe('a Social Security claiming age')
    expect(gapItemText({ sectionId: 'healthcare', acaMissing: true, medicareMissing: true })).toContain('ACA premium before 65, Medicare')
    expect(gapItemImplication({ sectionId: 'healthcare', acaMissing: true, medicareMissing: false })).toContain('healthcare')
    expect(gapItemImplication({ sectionId: 'social-security', claimingAgeOnly: true })).toContain('claiming age')
  })
})

describe('getInputWarnings — ACA entries', () => {
  const EARLY: FireInputs = { ...BASE, p2Enabled: 1, p2Name: 'Sam', p2Age: 38, p2RetireAge: 55, p1RetireAge: 55, acaHouseholdSize: 2, benchmarkPremium: 22000 }
  const acaWarnings = (I: FireInputs) => getInputWarnings(I).filter((w) => w.section === 'aca').map((w) => w.message)

  it('is quiet for a consistent couple', () => {
    expect(acaWarnings(EARLY)).toEqual([])
  })

  it('notes a missing marketplace quote for a pre-65 household, and clears with a quote', () => {
    const noQuote = { ...EARLY, benchmarkPremium: 0, acaQuoteP1: 0, acaQuoteP2: 0 }
    expect(acaWarnings(noQuote).some((m) => m.includes('benchmark quote'))).toBe(true)
    expect(acaWarnings({ ...noQuote, acaQuoteP1: 9000 }).some((m) => m.includes('benchmark quote'))).toBe(false)
    expect(acaWarnings({ ...noQuote, p1RetireAge: 67, p2RetireAge: 67 }).some((m) => m.includes('benchmark quote'))).toBe(false)
  })

  it('points its action at the ACA tab, not the Inputs tab', () => {
    const w = getInputWarnings({ ...EARLY, acaHouseholdSize: 1 }).find((x) => x.section === 'aca')!
    expect(w.action).toEqual({ label: 'Change household size →', tab: 'aca', field: 'acaHouseholdSize' })
    expect(w.message).not.toContain('Inputs →')
  })

  it('warns when a couple has household size 1', () => {
    expect(acaWarnings({ ...EARLY, acaHouseholdSize: 1 }).some((m) => m.includes('household size is 1'))).toBe(true)
  })

  it('does not warn when a single filer leaves household size blank (it counts as one)', () => {
    expect(acaWarnings({ ...EARLY, p2Enabled: 0, acaHouseholdSize: 0 })).toEqual([])
    expect(acaWarnings({ ...EARLY, p2Enabled: 0, acaHouseholdSize: 1 })).toEqual([])
  })

  it('ignores household size when nobody is on a marketplace plan', () => {
    expect(acaWarnings({ ...BASE, p2Enabled: 0, acaHouseholdSize: 0 })).toEqual([])
  })

  it('warns when the Medicaid flag contradicts the chosen state', () => {
    const tx = { ...EARLY, stateTaxSelection: materializeStateSnapshot('TX'), acaStateExpanded: 1 as const }
    expect(acaWarnings(tx).some((m) => m.includes('did not expand'))).toBe(true)
    expect(acaWarnings({ ...tx, acaStateExpanded: 0 })).toEqual([])
    const ca = { ...EARLY, stateTaxSelection: materializeStateSnapshot('CA'), acaStateExpanded: 0 as const }
    expect(acaWarnings(ca).some((m) => m.includes('expanded Medicaid'))).toBe(true)
  })

  it('checks the Medicaid flag against the state after a move made before the first ACA year', () => {
    const first = EARLY.p1RetireAge
    const moving = { ...EARLY, stateTaxSelection: materializeStateSnapshot('CA'), stateMoveSelection: materializeStateSnapshot('TX'), stateMoveAge: first }
    expect(acaWarnings({ ...moving, acaStateExpanded: 0 })).toEqual([])
    expect(acaWarnings({ ...moving, acaStateExpanded: 1 }).some((m) => m.includes('Texas, your state by the first ACA year, did not expand'))).toBe(true)
    expect(acaWarnings({ ...moving, stateMoveAge: first + 5, acaStateExpanded: 1 })).toEqual([])
  })

  it('does not second-guess the flag with no state chosen', () => {
    expect(acaWarnings({ ...EARLY, acaStateExpanded: 1 })).toEqual([])
  })

  it('warns when a quote is entered for someone who retires on Medicare', () => {
    const I = { ...EARLY, p1RetireAge: 66, p2RetireAge: 55, acaQuoteP1: 9000 }
    expect(acaWarnings(I).some((m) => m.includes("isn't used"))).toBe(true)
  })
  it('stays quiet about an unused quote when the partner-plan setting is what keeps them off the marketplace', () => {
    const I = { ...EARLY, p1Age: 47, p1RetireAge: 58, p2Age: 40, p2RetireAge: 59, p1CoveredByPartnerPlan: 1 as const, acaQuoteP1: 9000 }
    expect(acaWarnings(I).some((m) => m.includes("isn't used"))).toBe(false);
  });
})

describe('getInputWarnings — covered by a partner\'s plan', () => {
  const COUPLE: FireInputs = { ...BASE, p2Enabled: 1, p2Name: 'Sam', p1Age: 40, p2Age: 38, p1RetireAge: 55, p2RetireAge: 58 }
  const warnings = (I: FireInputs) => getInputWarnings(I).filter((w) => w.section === 'healthcare').map((w) => w.message)

  it('is quiet when it can apply', () => {
    expect(warnings({ ...COUPLE, p1CoveredByPartnerPlan: 1 })).toEqual([])
  })

  it('is quiet when the partner is switched off, which hides the switch and makes it do nothing', () => {
    expect(warnings({ ...COUPLE, p2Enabled: 0, p1CoveredByPartnerPlan: 1 })).toEqual([])
  })

  it('warns when the partner stops working before this person does', () => {
    const I = { ...COUPLE, p1RetireAge: 62, p2RetireAge: 50, p1CoveredByPartnerPlan: 1 as const }
    expect(warnings(I).some((m) => m.includes('never a year it applies'))).toBe(true)
  })

  it('stays quiet when the flag is off', () => {
    expect(warnings({ ...COUPLE, p2Enabled: 0 })).toEqual([])
  })
})

describe('switching the partner off leaves no warning about what was entered for them', () => {
  const SOLO: FireInputs = { ...SOLO_FILLED, p1Age: 45, p1RetireAge: 56, benchmarkPremium: 0, acaQuoteP1: 0, acaQuoteP2: 0 }
  const messages = (I: FireInputs) => getPlanAlerts(I).map((a) => a.message)
  const LEFTOVERS: [string, Partial<FireInputs>][] = [
    ['partner-plan switches', { p1CoveredByPartnerPlan: 1, p2CoveredByPartnerPlan: 1 }],
    ['deferred comp', { p2NqdcDeferrals: [{ label: 'Plan', amount: 5000, payoutYear: 0 }] }],
    ['inherited IRA', { p2InheritedIraEntries: [{ label: 'Aunt', balance: 5000, decedentDeathYear: 0, sourceType: 'traditional', rule: '10-year', hadBegunRMDs: 1 }] }],
    ['pension', { pensions: [{ label: 'Plan', person: 'p2', monthlyAmount: 900, startAge: 0, colaPct: 0, survivorContinuationPct: 0 }] }],
    ['windfall', { windfalls: [{ label: 'Gift', person: 'p2', amount: 900, age: 0, taxable: 0 }] }],
    ['care episode', { longTermCareEvents: [{ label: 'Care', person: 'p2', onsetAge: 0, durationYears: 0, monthlyCost: 900, insuranceMonthlyBenefit: 0 }] }],
    ['life expense', { lifeExpenses: [{ label: 'Trip', person: 'p2', amount: 900, age: 0 }] }],
    ['ACA quote, which must not hide that yours is missing', { acaQuoteP2: 9000 }],
  ]

  it.each(LEFTOVERS)('%s', (_, left) => {
    expect(messages(SOLO).some((m) => m.includes('No marketplace benchmark quote'))).toBe(true)
    expect(messages({ ...SOLO, ...left })).toEqual(messages(SOLO))
  })

  it.each(LEFTOVERS.slice(1, 7))('%s: still warned about with the partner on', (_, left) => {
    const couple: FireInputs = { ...SOLO, p2Enabled: 1, filingStatus: 'mfj' }
    expect(getInputWarnings({ ...couple, ...left }).length).toBe(getInputWarnings(couple).length + 1)
  })
})

describe('Rule of 55 and the early-retirement warning', () => {
  const base = { ...DEF, p2Enabled: 0 as const, p1Age: 54, p1BirthYear: DEF.currentYear - 54, p1LifeExp: 90, annualSpend: 40_000, p1RetireAge: 56, p1Trad401kBalance: 900_000, p1TradIraBalance: 0, p1TaxableBalance: 0 };
  const text = (I: typeof DEF) => getPlanAlerts(I).map(a => a.message).join(' ');
  it('charges a 401(k) the penalty by default and not once the Rule of 55 covers it', () => {
    expect(text(base)).toContain('early-withdrawal penalties');
    expect(text({ ...base, p1Rule55: 1 })).not.toContain('early-withdrawal penalties');
  });
});

describe('payShortfallWarning: pay that does not cover the plan', () => {
  const tight: FireInputs = { ...SOLO_FILLED, p1Salary: 60000, annualSpend: 70000, currentAnnualSpend: 70000, p1ContribRate: 0.15 }

  it('is quiet when pay covers everything', () => {
    expect(payShortfallWarning({ ...SOLO_FILLED, p1Salary: 200000, annualSpend: 50000, currentAnnualSpend: 50000 })).toBeNull()
  })

  it('names this year’s shortfall and says the projection ignores it', () => {
    const w = payShortfallWarning(tight)
    expect(w?.message).toContain("This year's pay falls")
    expect(w?.message).toContain('does not take the shortfall out of your savings')
    expect(w?.action?.tab).toBe('cashflow')
    expect(getPlanAlerts(tight).some((a) => a.message === w?.message)).toBe(true)
  })

  it('is quiet for someone already retired, whose spending does come out of savings', () => {
    expect(payShortfallWarning({ ...tight, p1Age: 66, p1BirthYear: cy - 66, p1RetireAge: 60 })).toBeNull()
  })

  it('is quiet once one partner has retired, and counts their income in the spending alert', () => {
    const couple: FireInputs = {
      ...BASE, p1Age: 68, p1BirthYear: cy - 68, p1RetireAge: 63, p1Salary: 0, p1SS: 26000, p1SSAge: 67,
      p2Age: 58, p2BirthYear: cy - 58, p2RetireAge: 65, p2Salary: 52000, currentAnnualSpend: 58000, annualSpend: 58000,
    }
    const consuming = (I: FireInputs) => getPlanAlerts(I).some((a) => a.message.includes('consuming over'))
    expect(payShortfallWarning(couple)).toBeNull()
    expect(consuming(couple)).toBe(false)
    expect(consuming({ ...couple, p1SS: 0 })).toBe(true)
  })

  it('does not count break years, which the projection does take out of savings', () => {
    const paid: FireInputs = { ...SOLO_FILLED, p1Salary: 200000, annualSpend: 50000, currentAnnualSpend: 50000 }
    expect(payShortfallWarning({ ...paid, p1BreakStartAge: 45, p1BreakEndAge: 48 })).toBeNull()
  })
})

describe('balances from an earlier year', () => {
  const I: FireInputs = { ...DEF, currentYear: 2027, balancesYear: 2026, p2Enabled: 0, p1BirthYear: 1985, p1Age: 42, p1RetireAge: 60, p1CashBalance: 5_000, p1RothIraBalance: 9_000 }

  it('says the year, what is missing, and opens the check-in form', () => {
    const w = staleBalancesWarning(I)!
    expect(w.message).toBe("Your account balances are from 2026, but the plan starts in 2027 and treats them as today's. Any saving and growth since then is missing from every result.")
    expect(w.action).toEqual({ label: 'Update balances →', tab: 'networth', section: 'check-ins' })
    expect(w.command?.run).toBe('confirmBalances')
  })

  it('names the check-ins for someone who already records them', () => {
    expect(staleBalancesWarning(I, true)!.action).toEqual({ label: 'Open check-ins →', tab: 'networth', section: 'check-ins' })
  })

  it('is silent in the balances\' own year, for a plan with no year, and for one with no balances', () => {
    expect(staleBalancesWarning({ ...I, currentYear: 2026 })).toBeNull()
    expect(staleBalancesWarning({ ...I, balancesYear: 2027 })).toBeNull()
    expect(staleBalancesWarning({ ...I, balancesYear: 0 })).toBeNull()
    expect(staleBalancesWarning({ ...I, p1CashBalance: 0, p1RothIraBalance: 0 })).toBeNull()
  })

  it('names withdrawals once someone has retired', () => {
    expect(staleBalancesWarning({ ...I, p1RetireAge: 40 })!.message).toContain('Any withdrawals and growth since then')
    const couple = { ...I, p2Enabled: 1 as const, p2BirthYear: 1985, p2Age: 42, p2RetireAge: 60 }
    expect(staleBalancesWarning({ ...couple, p1RetireAge: 40 })!.message).toContain('Any saving, withdrawals and growth since then')
  })

  it('an inherited IRA alone opens its own section', () => {
    const only = { ...I, p1CashBalance: 0, p1RothIraBalance: 0, p1InheritedIraEntries: [{ label: '', balance: 40_000, decedentDeathYear: 2024, hadBegunRMDs: 0 }] } as unknown as FireInputs
    expect(staleBalancesWarning(only)!.action).toMatchObject({ section: 'inherited', field: 'p1InheritedIraEntries' })
  })

  it('appears once among the plan alerts, and not beside any input', () => {
    const shown = (list: { message: string }[]) => list.filter(a => a.message.includes('balances are from')).length
    expect(shown(getPlanAlerts(I))).toBe(1)
    expect(shown(getInputWarnings(I))).toBe(0)
  })
})
