import type { FireInputs } from '../types/index'
import { calendarYear, yearOf } from '../utils/calendar'
import { materializeStateSnapshot } from './stateTaxSnapshot'
import {
  FALLBACK_401K_LIMIT,
  FALLBACK_401K_CATCHUP,
  FALLBACK_401K_SUPER_CATCHUP,
  FALLBACK_IRA_LIMIT,
  FALLBACK_IRA_CATCHUP,
  FALLBACK_415C_LIMIT,
  FALLBACK_HSA_SELF_LIMIT,
  FALLBACK_HSA_FAMILY_LIMIT,
  FALLBACK_HSA_CATCHUP,
  FALLBACK_SIMPLE_LIMIT,
  FALLBACK_SIMPLE_CATCHUP,
  FALLBACK_SIMPLE_SUPER_CATCHUP,
  FALLBACK_401A17_LIMIT,
  SIMPLE_DEFAULT_MATCH_RATE,
  SOLO_401K_PROFIT_SHARING_RATE,
  IRA_DEDUCTION_PHASEOUT_SINGLE_LO,
  IRA_DEDUCTION_PHASEOUT_SINGLE_HI,
  IRA_DEDUCTION_PHASEOUT_MFJ_LO,
  IRA_DEDUCTION_PHASEOUT_MFJ_HI,
  IRA_DEDUCTION_PHASEOUT_SPOUSAL_MFJ_LO,
  IRA_DEDUCTION_PHASEOUT_SPOUSAL_MFJ_HI,
  DEFAULT_STD_DEV,
  DEFAULT_RETURN_ACCUM,
  DEFAULT_RETURN_RETIRE,
  DEFAULT_INFLATION,
  HEALTHCARE_INFLATION_EXCESS_DEFAULT,
  HOUSING_INFLATION_EXCESS_DEFAULT,
  ACA_INDEXING_INCOME_GROWTH_DEFAULT,
  TAXABLE_GAIN_FRACTION_DEFAULT,
  SURVIVOR_SPEND_PCT_DEFAULT,
  GUARD_FLOOR_DEFAULT,
  GUARD_CEILING_DEFAULT,
  VANGUARD_RAISE_CAP_DEFAULT,
  VANGUARD_CUT_CAP_DEFAULT,
  IRMAA_MFJ_THRESHOLDS,
  IRMAA_SINGLE_THRESHOLDS,
  IRMAA_PART_B_MONTHLY,
  IRMAA_PART_D_MONTHLY,
  ACA_CAP_PCTS,
  FALLBACK_ACA_FPL_BASE,
  FALLBACK_ACA_FPL_PER_PERSON,
  STD_DEDUCTION_MFJ,
  STD_DEDUCTION_SINGLE,
  STD_DEDUCTION_HOH,
  STD_DEDUCTION_AGED_ADDL_MFJ,
  STD_DEDUCTION_AGED_ADDL_SINGLE,
  SS_WAGE_BASE,
  SS_EARNINGS_TEST_LOWER,
  SS_EARNINGS_TEST_HIGHER,
  ROTH_PHASEOUT_SINGLE_LO,
  ROTH_PHASEOUT_SINGLE_HI,
  ROTH_PHASEOUT_MFJ_LO,
  ROTH_PHASEOUT_MFJ_HI,
} from '../constants/financial'

// Standard/statutory figures that change every tax year — IRS limits, tax brackets,
// ACA/IRMAA thresholds, and the investment assumptions reviewed alongside them.
// `npm run update:annual -- --apply` rewrites these figures and this Vintage comment for
// the next tax year; the figure migration (figureMigration.ts) reads this field set.
//
// Vintage: 2027. IRS Rev. Proc. 2026-35 (brackets, standard deduction, LTCG breakpoints),
// IRS Notice 2026-66 (retirement-account limits), SSA Oct-2026 release (SS wage base),
// CMS 2027 fact sheet (IRMAA). ACA FPL uses the 2026 HHS poverty guidelines — the ones
// the marketplace applies to 2027 coverage-year subsidies.
export const CURRENT_YEAR_DEFAULTS: Partial<FireInputs> = {
  irs401kLimit: FALLBACK_401K_LIMIT,
  irs401kCatchupLimit: FALLBACK_401K_CATCHUP,
  irs401kSuperCatchupLimit: FALLBACK_401K_SUPER_CATCHUP,
  irsIraLimit: FALLBACK_IRA_LIMIT,
  irsIraCatchupLimit: FALLBACK_IRA_CATCHUP,
  irs415cLimit: FALLBACK_415C_LIMIT,
  irsHsaSelfLimit: FALLBACK_HSA_SELF_LIMIT,
  irsHsaFamilyLimit: FALLBACK_HSA_FAMILY_LIMIT,
  irsHsaCatchupLimit: FALLBACK_HSA_CATCHUP,
  irsSimpleLimit: FALLBACK_SIMPLE_LIMIT,
  irsSimpleCatchupLimit: FALLBACK_SIMPLE_CATCHUP,
  irsSimpleSuperCatchupLimit: FALLBACK_SIMPLE_SUPER_CATCHUP,
  irs401aSeventeenLimit: FALLBACK_401A17_LIMIT,
  rothPhaseoutSingleLo: ROTH_PHASEOUT_SINGLE_LO,
  rothPhaseoutSingleHi: ROTH_PHASEOUT_SINGLE_HI,
  rothPhaseoutMFJLo: ROTH_PHASEOUT_MFJ_LO,
  rothPhaseoutMFJHi: ROTH_PHASEOUT_MFJ_HI,
  iraDeductionPhaseoutSingleLo: IRA_DEDUCTION_PHASEOUT_SINGLE_LO,
  iraDeductionPhaseoutSingleHi: IRA_DEDUCTION_PHASEOUT_SINGLE_HI,
  iraDeductionPhaseoutMFJLo: IRA_DEDUCTION_PHASEOUT_MFJ_LO,
  iraDeductionPhaseoutMFJHi: IRA_DEDUCTION_PHASEOUT_MFJ_HI,
  iraDeductionPhaseoutSpousalMFJLo: IRA_DEDUCTION_PHASEOUT_SPOUSAL_MFJ_LO,
  iraDeductionPhaseoutSpousalMFJHi: IRA_DEDUCTION_PHASEOUT_SPOUSAL_MFJ_HI,
  stdDeductionMFJ: STD_DEDUCTION_MFJ,
  stdDeductionSingle: STD_DEDUCTION_SINGLE,
  stdDeductionHoH: STD_DEDUCTION_HOH,
  stdDeductionAgedAddlMFJ: STD_DEDUCTION_AGED_ADDL_MFJ,
  stdDeductionAgedAddlSingle: STD_DEDUCTION_AGED_ADDL_SINGLE,
  ssWageBase: SS_WAGE_BASE,
  ssEarningsTestLower: SS_EARNINGS_TEST_LOWER,
  ssEarningsTestHigher: SS_EARNINGS_TEST_HIGHER,
  taxBracketsMFJ: [25_600, 104_050, 218_250, 416_650, 529_100, 793_650],
  taxBracketsSingle: [12_800, 52_025, 109_125, 208_325, 264_550, 661_375],
  taxBracketsHoH: [18_250, 69_650, 109_100, 208_300, 264_550, 661_350],
  ltcgBracketsMFJ: [102_100, 633_600],
  ltcgBracketsSingle: [51_050, 563_200],
  ltcgBracketsHoH: [68_350, 598_400],
  acaFPLBase: FALLBACK_ACA_FPL_BASE,
  acaFPLPerPerson: FALLBACK_ACA_FPL_PER_PERSON,
  acaCapPcts: [...ACA_CAP_PCTS] as [number, number, number, number, number, number, number, number],
  irmaaMFJThresholds: [...IRMAA_MFJ_THRESHOLDS] as [number, number, number, number, number],
  irmaaSingleThresholds: [...IRMAA_SINGLE_THRESHOLDS] as [number, number, number, number, number],
  irmaaPartBSurcharges: [...IRMAA_PART_B_MONTHLY] as [number, number, number, number, number, number],
  irmaaPartDSurcharges: [...IRMAA_PART_D_MONTHLY] as [number, number, number, number, number, number],
  returnAccum: DEFAULT_RETURN_ACCUM,
  returnRetire: DEFAULT_RETURN_RETIRE,
  inflation: DEFAULT_INFLATION,
  stateTaxRate: 0.05,
}

/** The 4 CURRENT_YEAR_DEFAULTS keys that are judgment calls, not legal facts — a return/
 *  inflation/state-tax assumption matching last year's default by coincidence is not
 *  evidence a user wants this year's default the way an untouched IRS limit is. Excluded
 *  from LEGALLY_SOURCED_DEFAULT_KEYS below so the figure migration never overwrites them. */
const INVESTMENT_ASSUMPTION_KEYS = ['returnAccum', 'returnRetire', 'inflation', 'stateTaxRate'] as const

/** Every CURRENT_YEAR_DEFAULTS key holding an IRS, SSA or CMS figure: the fields the figure
 *  migration sets to a new vintage's value. */
export const LEGALLY_SOURCED_DEFAULT_KEYS = (Object.keys(CURRENT_YEAR_DEFAULTS) as (keyof FireInputs)[])
  .filter(k => !(INVESTMENT_ASSUMPTION_KEYS as readonly string[]).includes(k))

/**
 * One snapshot per year of CURRENT_YEAR_DEFAULTS; the newest key is DEFAULTS_VINTAGE. The
 * figure migration reads the snapshot of the vintage a user last had to mark a value it
 * replaced as their own customization, so never delete an old entry: a user who skipped
 * several releases still needs it.
 *
 * `npm run update:annual -- --apply` rolls it: it freezes the outgoing year's values here
 * under that year's key and points the new year at CURRENT_YEAR_DEFAULTS. That script and
 * annual:check read the keys as text, so keep one `  <year>: ` key per line.
 */
export const DEFAULTS_BY_YEAR: Record<number, Partial<FireInputs>> = {
  2026: {
    irs401kLimit: 24_500,
    irs401kCatchupLimit: 8_000,
    irs401kSuperCatchupLimit: 11_250,
    irsIraLimit: 7_500,
    irsIraCatchupLimit: 1_100,
    irs415cLimit: 72_000,
    irsHsaSelfLimit: 4_400,
    irsHsaFamilyLimit: 8_750,
    irsHsaCatchupLimit: 1_000,
    irsSimpleLimit: 17_000,
    irsSimpleCatchupLimit: 4_000,
    irsSimpleSuperCatchupLimit: 5_250,
    irs401aSeventeenLimit: 360_000,
    rothPhaseoutSingleLo: 153_000,
    rothPhaseoutSingleHi: 168_000,
    rothPhaseoutMFJLo: 242_000,
    rothPhaseoutMFJHi: 252_000,
    iraDeductionPhaseoutSingleLo: 81_000,
    iraDeductionPhaseoutSingleHi: 91_000,
    iraDeductionPhaseoutMFJLo: 129_000,
    iraDeductionPhaseoutMFJHi: 149_000,
    iraDeductionPhaseoutSpousalMFJLo: 242_000,
    iraDeductionPhaseoutSpousalMFJHi: 252_000,
    stdDeductionMFJ: 32_200,
    stdDeductionSingle: 16_100,
    stdDeductionHoH: 24_150,
    stdDeductionAgedAddlMFJ: 1_650,
    stdDeductionAgedAddlSingle: 2_050,
    ssWageBase: 184_500,
    ssEarningsTestLower: 24_480,
    ssEarningsTestHigher: 65_160,
    taxBracketsMFJ: [24_800, 100_800, 211_400, 403_550, 512_450, 768_700],
    taxBracketsSingle: [12_400, 50_400, 105_700, 201_775, 256_225, 640_600],
    taxBracketsHoH: [17_700, 67_450, 105_700, 201_750, 256_200, 640_600],
    ltcgBracketsMFJ: [98_900, 613_700],
    ltcgBracketsSingle: [49_450, 545_500],
    ltcgBracketsHoH: [66_200, 579_600],
    acaFPLBase: 15_650,
    acaFPLPerPerson: 5_500,
    acaCapPcts: [0, 0.021, 0.0314, 0.0419, 0.066, 0.0844, 0.0996, 0],
    irmaaMFJThresholds: [218_000, 274_000, 342_000, 410_000, 750_000],
    irmaaSingleThresholds: [109_000, 137_000, 171_000, 205_000, 500_000],
    irmaaPartBSurcharges: [0, 81.2, 202.9, 324.6, 446.3, 487],
    irmaaPartDSurcharges: [0, 14.5, 37.5, 60.4, 83.3, 91],
    returnAccum: 0.07,
    returnRetire: 0.055,
    inflation: 0.03,
    stateTaxRate: 0.05,
  },
  2027: CURRENT_YEAR_DEFAULTS,
}

export const DEFAULTS_VINTAGE = Math.max(...Object.keys(DEFAULTS_BY_YEAR).map(Number))

export const dollarYear = (inputs: Pick<FireInputs, 'currentYear'>): number =>
  Math.max(yearOf(inputs), DEFAULTS_VINTAGE)

export const valuesEqual = (a: unknown, b: unknown): boolean =>
  Array.isArray(a) && Array.isArray(b)
    ? a.length === b.length && a.every((v, i) => v === b[i])
    : a === b

/**
 * The Annual Update Wizard's smart pre-fill: which fields should silently advance to this
 * year's default the moment the wizard opens, because the user never customized them away
 * from whatever was shipped as of their last annual update. Pure and side-effect-free so it
 * can be unit-tested directly — the wizard itself just applies whatever this returns via
 * `update()` in a mount-time effect (renderToString-based render tests never run effects,
 * so the logic lives here rather than only inside the component). `defaultsByYear` and
 * `currentYearDefaults` default to the real module constants; tests override them to
 * simulate a prior year's snapshot without waiting for an actual multi-year history to
 * accumulate in DEFAULTS_BY_YEAR.
 */
export function computeSmartPrefillUpdates(
  inputs: FireInputs,
  defaultsByYear: Record<number, Partial<FireInputs>> = DEFAULTS_BY_YEAR,
  currentYearDefaults: Partial<FireInputs> = CURRENT_YEAR_DEFAULTS,
): Partial<FireInputs> {
  const priorDefaults = defaultsByYear[inputs.lastAnnualUpdateYear]
  if (!priorDefaults) return {}
  const updates: Partial<FireInputs> = {}
  for (const key of LEGALLY_SOURCED_DEFAULT_KEYS) {
    const priorDefault = priorDefaults[key]
    const thisYearDefault = currentYearDefaults[key]
    if (priorDefault === undefined || thisYearDefault === undefined) continue
    if (valuesEqual(inputs[key], priorDefault) && !valuesEqual(inputs[key], thisYearDefault)) {
      (updates as Record<string, unknown>)[key] = thisYearDefault
    }
  }
  return updates
}

export const AVERAGE_COUPLE_PRESET: Partial<FireInputs> = {
  // Identity — both 30, targeting FIRE at 62; house is paid off by then so spend drops
  p1Name: 'Morgan', p1BirthYear: 1996, p1RetireAge: 62, p1LifeExp: 90,
  p2Name: 'Casey',  p2BirthYear: 1996, p2RetireAge: 62, p2LifeExp: 88,
  p2Enabled: 1, filingStatus: 'mfj',

  // A real state (NC: flat 3.99%, Social Security untaxed), so the sample exercises the
  // state picker and carries no "pick your state" warning
  stateTaxSelection: materializeStateSnapshot('NC'),

  // Income — $130k combined; steady growers, not elite earners
  p1Salary: 75000, p1SalaryGrowth: 0.03, p1SalaryCap: 150000, p1Bonus: 0.03,
  p2Salary: 55000, p2SalaryGrowth: 0.025, p2SalaryCap: 130000, p2Bonus: 0.02,

  // Morgan's employer grants a modest annual refresh through age 40
  p1RsuGrants: [
    { label: 'RSU refresh', annualVestValue: 12000, startAge: 30, endAge: 40 },
  ],

  // Casey drops to part-time work for two years at 35 (caregiving / grad school)
  p2BreakEnabled: 1, p2BreakStartAge: 35, p2BreakEndAge: 37, p2BreakIncome: 18000, p2BreakReturnSalary: 52000,

  // Morgan works for a public university — a 457(b) alongside the 401k
  p1457bBalance: 18000, p1457bContribRate: 0.03,

  // Casey freelances a few hours a week on the side; a small Solo 401(k) from that income
  p2NetSEEarnings: 9000, p2Solo401kBalance: 4000, p2Solo401kContribRate: 0.15,

  // A deferred-comp election from Morgan's previous employer, paying out mid-career
  p1NqdcDeferrals: [
    { label: 'Prior employer NQDC', amount: 15000, payoutYear: calendarYear() + 8 },
  ],

  // A small inherited traditional IRA from a grandparent, already subject to the 10-year rule
  p1InheritedIraEntries: [
    { label: "Grandparent's IRA", balance: 22000, decedentDeathYear: calendarYear() - 2, sourceType: 'traditional', rule: '10-year', hadBegunRMDs: 1 },
  ],

  // Balances — a few years of disciplined saving already banked at 30, despite the
  // student loans and credit card debt below
  p1Trad401kBalance: 75000, p1Roth401kBalance: 9000, p1TradIraBalance: 12000, p1RothIraBalance: 28000, p1TaxableBalance: 10000, p1HsaBalance: 3500, p1CashBalance: 8000,
  p2Trad401kBalance: 45000, p2TradIraBalance: 8000, p2RothIraBalance: 16000, p2TaxableBalance: 5000, p2HsaBalance: 2000, p2CashBalance: 5000,

  // Roth history — contributions already made (the penalty-free basis) and the 5-year clocks
  p1RothContribBasis: 20000, p1RothFirstContributionYear: calendarYear() - 7,
  p2RothContribBasis: 12000, p2RothFirstContributionYear: calendarYear() - 5,
  p1RothConversions: [
    { amount: 6000, year: calendarYear() - 3, taxable: 1 },
  ],

  // Contributions — ~32% savings rate including match. Family HDHP coverage — the combined
  // HSA request below (2 × $4,300 = $8,600) sits just under the shared $9,000 family limit.
  hsaCoverageType: 'family',
  p1ContribRate: 0.17, p1Match: 0.05, p1RothContrib: 4000, p1MegaBackdoorContrib: 0,
  p1HSAEmployee: 3800, p1HSAEmployer: 500,
  p2ContribRate: 0.14, p2Match: 0.04, p2RothContrib: 3000, p2MegaBackdoorContrib: 0,
  p2HSAEmployee: 3800, p2HSAEmployer: 500,
  p1HSAQualifiedMedicalSpend: 3000, p2HSAQualifiedMedicalSpend: 2500,
  p2TradIraContrib: 2000,

  // Social Security — claiming at 67, 5-year gap after FIRE at 62 is the key stress
  p1SS: 22000, p1SSAge: 67, p2SS: 15000, p2SSAge: 67,

  // Pension — Casey's small former-employer pension, fixed nominal (no COLA, the common
  // case), starting at retirement, with a 50% survivor continuation
  pensions: [
    { label: "Casey's pension", person: 'p2', monthlyAmount: 900, startAge: 62, colaPct: 0, survivorContinuationPct: 0.5 },
  ],

  // Healthcare — ACA bridge 62–65, then Medicare
  p1HCCost: 14400, p1MedicareCost: 2800, p2HCCost: 14400, p2MedicareCost: 2800,

  // Long-term care — Morgan, late in life, no LTC insurance (the majority case)
  longTermCareEvents: [
    { label: 'Assisted living', person: 'p1', onsetAge: 86, durationYears: 3, monthlyCost: 7500, insuranceMonthlyBenefit: 0 },
  ],

  // Investment assumptions
  returnAccum: 0.07, returnRetire: 0.055, inflation: 0.03, returnStdDev: 0.14,
  effectiveTaxRate: 0.20, stateTaxRate: 0.05, taxableGainFraction: 0.5,

  // Spending — today's figure includes the rent, and the pay covers it every year but the career break's two; retirement's is
  // lifestyle only, with the home's costs modelled on top
  currentAnnualSpend: 68000, annualSpend: 62000, swr: 0.04,

  // Spend phases: active early years, then settled, then slow-go
  spendPhases: [
    { label: 'Early Retirement (Active)', amount: 68000, startAge: 65, endAge: 75 },
    { label: 'Core Retirement',           amount: 62000, startAge: 75, endAge: 85 },
    { label: 'Slow-Go Years',             amount: 54000, startAge: 85, endAge: 90 },
  ],

  // Roth conversion ladder — the low-income years between retiring and claiming Social Security
  rothMode: 'fixed',
  p1RothConvertOn: 1, p1RothConvertStartAge: 62, p1RothConvertEndAge: 67, p1RothConvertAmt: 30000,
  p2RothConvertOn: 0, p2RothConvertStartAge: 0, p2RothConvertEndAge: 0, p2RothConvertAmt: 0,
  rothConvertFillTarget: 0,
  rothConvertIrmaaCap: 0,
  gainHarvestOn: 0,

  // No Social Security benefit cut
  ssCutEnabled: 0, ssCutYear: 0, ssCutPayablePct: 0.79,

  // Survivor & life insurance
  survivorSpendPct: SURVIVOR_SPEND_PCT_DEFAULT, p1LifeInsEnabled: 1, p2LifeInsEnabled: 1, p1LifeInsuranceBenefit: 250000, p2LifeInsuranceBenefit: 150000,

  // Guardrails
  guardFloor: GUARD_FLOOR_DEFAULT, guardCeiling: GUARD_CEILING_DEFAULT,
  spendRule: 'guytonKlinger', abwReturn: 0, vanguardRaiseCap: VANGUARD_RAISE_CAP_DEFAULT, vanguardCutCap: VANGUARD_CUT_CAP_DEFAULT,

  // Morgan has no career break
  p1BreakEnabled: 0, p1BreakStartAge: 0, p1BreakEndAge: 0, p1BreakIncome: 0, p1BreakReturnSalary: 0,

  // Home — buy at age 33, slightly stretched on down payment
  homeEnabled: 1, homePurchasePrice: 360000, homeDownPct: 0.10,
  homeMortgageRate: 0.068, homeMortgageTerm: 30, homePurchaseP1Age: 33,
  homePropertyTaxPct: 0.013, homeInsuranceMaint: 6000, homeInsurance: 2000, homeAppreciation: 0.01, homeKeepAtRetire: 1,
  homeExtraMonthlyPayment: 200, currentAnnualRent: 28800,

  // Bridge income — Morgan picks up part-time freelance consulting for the first three years of retirement
  p1BridgeEnabled: 1, p1BridgeIncome: 12000, p1BridgeType: 'selfEmployed', p1BridgeStartAge: 62, p1BridgeEndAge: 65,

  // ACA
  acaHouseholdSize: 2, acaMAGI: 0, acaMagiAuto: 1, acaStateExpanded: 1,
  benchmarkPremium: 22000, acaCapitalGains: 4000,
  // Roth-first draws keep the 62–64 bridge years under the 400% FPL cliff; with the ordinary draw
  // order the pre-tax draws push MAGI to ~490% FPL and the subsidy is lost
  acaTaxFreeFirst: 1,

  // Debt — Morgan has student loans; Casey has a small credit card balance
  p1DebtBalance: 28000, p1DebtMonthlyPayment: 320, p1DebtRate: 0.065,
  p2DebtBalance: 6000,  p2DebtMonthlyPayment: 250, p2DebtRate: 0.22,

  // Vehicles
  v1Label: 'Honda CR-V', v1LoanBalance: 22000, v1MonthlyPayment: 420, v1LoanRate: 0.068,
  v2Label: 'Toyota Camry', v2LoanBalance: 14000, v2MonthlyPayment: 300, v2LoanRate: 0.068,

  // Life expenses — Casey grad school at 35, home renovation at 45
  lifeExpenses: [
    { label: 'Casey Grad School', amount: 18000, person: 'p2', age: 35 },
    { label: 'Home Renovation',   amount: 25000, person: 'p1', age: 45 },
  ],

  // A modest inheritance at 58 — inherited assets are typically not themselves taxable
  windfalls: [
    { label: 'Inheritance', amount: 40000, person: 'p1', age: 58, taxable: 0 },
  ],
}

export const DEF: FireInputs = {
  currentYear: calendarYear(),
  lastAnnualUpdateYear: DEFAULTS_VINTAGE,
  balancesYear: 0,

  // ── Identity ──────────────────────────────────────────────────────
  p1Name: '', p2Name: '', p2Enabled: 1,

  // ── Personal ──────────────────────────────────────────────────────
  p1BirthYear: 0, p1Age: 0, p1RetireAge: 0, p1LifeExp: 0,
  p2BirthYear: 0, p2Age: 0, p2RetireAge: 0, p2LifeExp: 0,

  // ── Income — Person 1 ─────────────────────────────────────────────
  p1Salary: 0, p1SalaryGrowth: 0, p1SalaryCap: 0, p1Bonus: 0, p1RsuGrants: [],

  // ── Income — Person 2 ─────────────────────────────────────────────
  p2Salary: 0, p2SalaryGrowth: 0, p2SalaryCap: 0, p2Bonus: 0, p2RsuGrants: [],

  // ── Current Balances — Person 1 ───────────────────────────────────
  p1Trad401kBalance: 0, p1TradIraBalance: 0, p1RothIraBalance: 0, p1Roth401kBalance: 0, p1TaxableBalance: 0, p1HsaBalance: 0, p1CashBalance: 0,
  p1457bBalance: 0,
  p1Solo401kBalance: 0, p1SepIraBalance: 0, p1SimpleIraBalance: 0,

  // ── Current Balances — Person 2 ───────────────────────────────────
  p2Trad401kBalance: 0, p2TradIraBalance: 0, p2RothIraBalance: 0, p2Roth401kBalance: 0, p2TaxableBalance: 0, p2HsaBalance: 0, p2CashBalance: 0,
  p2457bBalance: 0,
  p2Solo401kBalance: 0, p2SepIraBalance: 0, p2SimpleIraBalance: 0,

  // ── Contributions — Person 1 ──────────────────────────────────────
  p1ContribRate: 0, p1Match: 0, p1RothContrib: 0, p1TradIraContrib: 0, p1MegaBackdoorContrib: 0,
  p1HSAEmployee: 0, p1HSAEmployer: 0,
  p1457bContribRate: 0,

  // ── Contributions — Person 2 ──────────────────────────────────────
  p2ContribRate: 0, p2Match: 0, p2RothContrib: 0, p2TradIraContrib: 0, p2MegaBackdoorContrib: 0,
  p2HSAEmployee: 0, p2HSAEmployer: 0,
  p2457bContribRate: 0,

  // ── Self-employed retirement plans ─────────────────────────
  // p1SimpleMatchRate defaults to SIMPLE_DEFAULT_MATCH_RATE (3%), not 0 — the mandatory
  // employer contribution is a required plan feature, not an optional benefit a user
  // could truthfully report as $0 (see SelfEmployedInputs in types/index.ts).
  // p1SimpleFirstContribYear defaults to the current year — "still inside the 2-year
  // 25%-penalty window" until the user enters their real first-contribution year, the
  // same conservative default direction as p1RothFirstContributionYear.
  p1NetSEEarnings: 0, p1Solo401kContribRate: 0, p1SimpleContrib: 0,
  p1SEEmployerRate: SOLO_401K_PROFIT_SHARING_RATE, p2SEEmployerRate: SOLO_401K_PROFIT_SHARING_RATE,
  p1SimpleMatchRate: SIMPLE_DEFAULT_MATCH_RATE, p1SimpleFirstContribYear: calendarYear(),
  p2NetSEEarnings: 0, p2Solo401kContribRate: 0, p2SimpleContrib: 0,
  p2SimpleMatchRate: SIMPLE_DEFAULT_MATCH_RATE, p2SimpleFirstContribYear: calendarYear(),

  // ── 457(b) plan-defined normal retirement age / underutilized room ────────
  // NRA defaults to 65 (the common governmental-plan figure), not 0 — safe even
  // unset, since the special-catch-up ceiling reduces to the standard limit whenever
  // underutilizedRoom is 0, its own default (see Plan457bInputs in types/index.ts).
  p1NormalRetirementAge: 65, p2NormalRetirementAge: 65,
  p1457bUnderutilizedRoom: 0, p2457bUnderutilizedRoom: 0,

  // ── Non-qualified deferred comp (NQDC) ──────────────────────
  p1NqdcDeferrals: [], p2NqdcDeferrals: [],

  // ── Inherited IRA ───────────────────────────────────────────
  p1InheritedIraEntries: [], p2InheritedIraEntries: [],

  // ── Traditional IRA basis / conversions ────────────────────────────
  p1TradIraBasis: 0, p2TradIraBasis: 0,
  p1TradIraConvertAmt: 0, p2TradIraConvertAmt: 0,
  p1RothConversions: [], p2RothConversions: [],

  // ── Roth IRA withdrawal ordering ────────────────────────────────────
  p1RothContribBasis: 0, p2RothContribBasis: 0,
  // "Not yet satisfied" default — the same conservative direction as basis defaulting to 0.
  p1RothFirstContributionYear: calendarYear(), p2RothFirstContributionYear: calendarYear(),
  // Defaults to covered (1), not 0 — the conservative direction, same as basis defaulting
  // to $0: an unset flag should assume less deduction / more basis, not grant a phantom
  // deduction with $0 basis that a later conversion then taxes twice.
  p1CoveredByWorkplacePlan: 1, p2CoveredByWorkplacePlan: 1,
  p1Rule55: 0, p2Rule55: 0,
  p1IraFirstHomeBuyerAmt: 0, p2IraFirstHomeBuyerAmt: 0,
  p1IraHigherEdAmt: 0, p2IraHigherEdAmt: 0,
  p1IraMedicalAmt: 0, p2IraMedicalAmt: 0,
  p1IraHealthInsUnemployedAmt: 0, p2IraHealthInsUnemployedAmt: 0,

  // ── Career Break — Person 1 ───────────────────────────────────────
  p1BreakEnabled: 0, p1BreakStartAge: 0, p1BreakEndAge: 0, p1BreakIncome: 0, p1BreakReturnSalary: 0,

  // ── Career Break — Person 2 ───────────────────────────────────────
  p2BreakEnabled: 0, p2BreakStartAge: 0, p2BreakEndAge: 0, p2BreakIncome: 18000, p2BreakReturnSalary: 0,

  // ── Social Security ───────────────────────────────────────────────
  p1SS: 0, p1SSAge: 0,
  p2SS: 0, p2SSAge: 0,
  pensions: [],

  // ── Healthcare ────────────────────────────────────────────────────
  p1HCCost: 0, p1MedicareCost: 0,
  p2HCCost: 0, p2MedicareCost: 0,
  p1CoveredByPartnerPlan: 0, p2CoveredByPartnerPlan: 0,

  // ── IRS Limits ────────────────────────────────────────────────────
  irs401kLimit: CURRENT_YEAR_DEFAULTS.irs401kLimit!,
  irs401kCatchupLimit: CURRENT_YEAR_DEFAULTS.irs401kCatchupLimit!,
  irs401kSuperCatchupLimit: CURRENT_YEAR_DEFAULTS.irs401kSuperCatchupLimit!,
  irsIraLimit: CURRENT_YEAR_DEFAULTS.irsIraLimit!,
  irsIraCatchupLimit: CURRENT_YEAR_DEFAULTS.irsIraCatchupLimit!,
  irs415cLimit: CURRENT_YEAR_DEFAULTS.irs415cLimit!,
  irsHsaSelfLimit: CURRENT_YEAR_DEFAULTS.irsHsaSelfLimit!,
  irsHsaFamilyLimit: CURRENT_YEAR_DEFAULTS.irsHsaFamilyLimit!,
  irsHsaCatchupLimit: CURRENT_YEAR_DEFAULTS.irsHsaCatchupLimit!,
  irsSimpleLimit: CURRENT_YEAR_DEFAULTS.irsSimpleLimit!,
  irsSimpleCatchupLimit: CURRENT_YEAR_DEFAULTS.irsSimpleCatchupLimit!,
  irsSimpleSuperCatchupLimit: CURRENT_YEAR_DEFAULTS.irsSimpleSuperCatchupLimit!,
  irs401aSeventeenLimit: CURRENT_YEAR_DEFAULTS.irs401aSeventeenLimit!,

  // ── HSA coverage / qualified medical spend ─────────────────────────
  hsaCoverageType: 'self',
  p1HSAQualifiedMedicalSpend: 0, p2HSAQualifiedMedicalSpend: 0,

  // ── Investment Assumptions ────────────────────────────────────────
  returnAccum: CURRENT_YEAR_DEFAULTS.returnAccum!, returnRetire: CURRENT_YEAR_DEFAULTS.returnRetire!, inflation: CURRENT_YEAR_DEFAULTS.inflation!, returnStdDev: DEFAULT_STD_DEV,
  // Obscure technical assumptions most users have no informed opinion on — unlike
  // return/inflation, defaulting these to 0 would silently disable category inflation
  // rather than prompt the user to set it.
  healthcareInflationExcess: HEALTHCARE_INFLATION_EXCESS_DEFAULT,
  housingInflationExcess: HOUSING_INFLATION_EXCESS_DEFAULT,
  bequestTarget: 0,

  // ── Current Spending & Spend Phases ──────────────────────────────
  currentAnnualSpend: 0,
  spendPhases: [],

  // ── Retirement Spending (FIRE target) ─────────────────────────────
  annualSpend: 0, swr: 0.04,

  // ── Roth Conversion Ladder ────────────────────────────────────────
  rothMode: 'fixed',
  p1RothConvertOn: 0, p1RothConvertStartAge: 0, p1RothConvertEndAge: 0, p1RothConvertAmt: 0,
  p2RothConvertOn: 0, p2RothConvertStartAge: 0, p2RothConvertEndAge: 0, p2RothConvertAmt: 0,
  rothConvertFillTarget: 0,
  rothConvertIrmaaCap: 0,
  gainHarvestOn: 0,

  // ── Social Security benefit cut (off) ─────────────────────────────
  ssCutEnabled: 0, ssCutYear: 0, ssCutPayablePct: 0.79,

  // ── Variable Spending Guardrails ──────────────────────────────────
  guardFloor: 0, guardCeiling: 0,
  spendRule: 'guytonKlinger', abwReturn: 0, vanguardRaiseCap: VANGUARD_RAISE_CAP_DEFAULT, vanguardCutCap: VANGUARD_CUT_CAP_DEFAULT,

  // ── Survivor ──────────────────────────────────────────────────────
  survivorSpendPct: 0,
  p1LifeInsEnabled: 0,
  p2LifeInsEnabled: 0,
  p1LifeInsuranceBenefit: 0,
  p2LifeInsuranceBenefit: 0,
  p1LifeInsEndAge: 0,
  p2LifeInsEndAge: 0,

  // ── Debt ──────────────────────────────────────────────────────────
  p1DebtBalance: 0, p1DebtMonthlyPayment: 0, p1DebtRate: 0,
  p2DebtBalance: 0, p2DebtMonthlyPayment: 0, p2DebtRate: 0,

  // ── Vehicle Loans ─────────────────────────────────────────────────
  v1Label: 'Vehicle 1', v1LoanBalance: 0, v1MonthlyPayment: 0, v1LoanRate: 0,
  v2Label: 'Vehicle 2', v2LoanBalance: 0, v2MonthlyPayment: 0, v2LoanRate: 0,

  // ── Life Expenses ─────────────────────────────────────────────────
  lifeExpenses: [],
  windfalls: [],

  // ── Home Purchase ─────────────────────────────────────────────────
  homeEnabled: 0,
  homeOwnedNow: 0,
  homeValueToday: 0,
  homeBalanceOwed: 0,
  homeMonthlyPI: 0,
  homeYearsLeft: 0,
  homePmiMonthly: 0,
  homePurchasePrice: 0,
  homeDownPct: 0.20,
  homeMortgageRate: 0,
  homeMortgageTerm: 30,
  homePmiPct: 0,
  homePurchaseP1Age: 0,
  homePropertyTaxPct: 0.012,
  homeInsuranceMaint: 0,
  homeInsurance: 0,
  homeAppreciation: 0,
  homeKeepAtRetire: 0,
  currentAnnualRent: 0,

  // ── Bridge / Semi-retirement Income ───────────────────────────────
  p1BridgeEnabled: 0,
  p1BridgeIncome: 0,
  p1BridgeType: 'selfEmployed',
  p1BridgeStartAge: 0,
  p1BridgeEndAge: 0,
  p2BridgeEnabled: 0,
  p2BridgeIncome: 0,
  p2BridgeType: 'selfEmployed',
  p2BridgeStartAge: 0,
  p2BridgeEndAge: 0,

  // ── Tax ───────────────────────────────────────────────────────────
  effectiveTaxRate: 0,
  effectiveNonStateTaxRate: 0,
  stateTaxRate: CURRENT_YEAR_DEFAULTS.stateTaxRate!,
  stateTaxSelection: null,
  stateMoveAge: 0,
  stateMoveSelection: null,
  taxableGainFraction: TAXABLE_GAIN_FRACTION_DEFAULT,
  taxableQualifiedYield: 0,
  taxableOrdinaryYield: 0,
  filingStatus: 'mfj',
  stdDeductionMFJ: CURRENT_YEAR_DEFAULTS.stdDeductionMFJ!,
  stdDeductionSingle: CURRENT_YEAR_DEFAULTS.stdDeductionSingle!,
  stdDeductionHoH: CURRENT_YEAR_DEFAULTS.stdDeductionHoH!,
  stdDeductionAgedAddlMFJ: CURRENT_YEAR_DEFAULTS.stdDeductionAgedAddlMFJ!,
  stdDeductionAgedAddlSingle: CURRENT_YEAR_DEFAULTS.stdDeductionAgedAddlSingle!,
  ssWageBase: CURRENT_YEAR_DEFAULTS.ssWageBase!,
  ssEarningsTestLower: CURRENT_YEAR_DEFAULTS.ssEarningsTestLower!,
  ssEarningsTestHigher: CURRENT_YEAR_DEFAULTS.ssEarningsTestHigher!,
  taxBracketsMFJ: CURRENT_YEAR_DEFAULTS.taxBracketsMFJ!,
  taxBracketsSingle: CURRENT_YEAR_DEFAULTS.taxBracketsSingle!,
  taxBracketsHoH: CURRENT_YEAR_DEFAULTS.taxBracketsHoH!,
  ltcgBracketsMFJ: CURRENT_YEAR_DEFAULTS.ltcgBracketsMFJ!,
  ltcgBracketsSingle: CURRENT_YEAR_DEFAULTS.ltcgBracketsSingle!,
  ltcgBracketsHoH: CURRENT_YEAR_DEFAULTS.ltcgBracketsHoH!,
  rothPhaseoutSingleLo: CURRENT_YEAR_DEFAULTS.rothPhaseoutSingleLo!,
  rothPhaseoutSingleHi: CURRENT_YEAR_DEFAULTS.rothPhaseoutSingleHi!,
  rothPhaseoutMFJLo: CURRENT_YEAR_DEFAULTS.rothPhaseoutMFJLo!,
  rothPhaseoutMFJHi: CURRENT_YEAR_DEFAULTS.rothPhaseoutMFJHi!,
  iraDeductionPhaseoutSingleLo: CURRENT_YEAR_DEFAULTS.iraDeductionPhaseoutSingleLo!,
  iraDeductionPhaseoutSingleHi: CURRENT_YEAR_DEFAULTS.iraDeductionPhaseoutSingleHi!,
  iraDeductionPhaseoutMFJLo: CURRENT_YEAR_DEFAULTS.iraDeductionPhaseoutMFJLo!,
  iraDeductionPhaseoutMFJHi: CURRENT_YEAR_DEFAULTS.iraDeductionPhaseoutMFJHi!,
  iraDeductionPhaseoutSpousalMFJLo: CURRENT_YEAR_DEFAULTS.iraDeductionPhaseoutSpousalMFJLo!,
  iraDeductionPhaseoutSpousalMFJHi: CURRENT_YEAR_DEFAULTS.iraDeductionPhaseoutSpousalMFJHi!,

  // ── Mortgage Extra Payment ────────────────────────────────────────
  homeExtraMonthlyPayment: 0,

  // ── ACA Subsidy ───────────────────────────────────────────────────
  acaHouseholdSize: 0,
  acaMAGI: 0,
  acaMagiAuto: 1,
  acaStateExpanded: 0,
  benchmarkPremium: 0,
  acaQuoteP1: 0,
  acaQuoteP2: 0,
  acaQuoteOther: 0,
  acaCapitalGains: 0,
  acaFPLBase: CURRENT_YEAR_DEFAULTS.acaFPLBase!,
  acaFPLPerPerson: CURRENT_YEAR_DEFAULTS.acaFPLPerPerson!,
  acaCapPcts: CURRENT_YEAR_DEFAULTS.acaCapPcts!,
  acaIndexingIncomeGrowth: ACA_INDEXING_INCOME_GROWTH_DEFAULT,
  acaTaxFreeFirst: 0,
  coveredYearsRothFirst: 0,
  retirementPretaxFirst: 0,
  irmaaLifeChangeAppeal: 1,

  // ── Long-Term Care ────────────────────────────────────────────────
  longTermCareEvents: [],

  // ── 72(t) SEPP ────────────────────────────────────────────────────
  sepp72tEnabled: 0,
  sepp72tPerson: 'p1',
  sepp72tStartAge: 0,
  sepp72tAnnualAmount: 0,
  sepp72tAccountBalance: 0,
  sepp72tAFR: 0.05,
  sepp72tSourceKind: 'trad401k',

  // ── IRMAA ─────────────────────────────────────────────────────────
  irmaaMFJThresholds: CURRENT_YEAR_DEFAULTS.irmaaMFJThresholds!,
  irmaaSingleThresholds: CURRENT_YEAR_DEFAULTS.irmaaSingleThresholds!,
  irmaaPartBSurcharges: CURRENT_YEAR_DEFAULTS.irmaaPartBSurcharges!,
  irmaaPartDSurcharges: CURRENT_YEAR_DEFAULTS.irmaaPartDSurcharges!,
}
