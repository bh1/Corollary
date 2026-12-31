import type { CalcInputs, RSUGrant, StateSchedule, StateTaxFigures, StateTaxSnapshot } from '../types/index.js'
import {
  SS_PAYROLL_RATE,
  SS_WAGE_BASE,
  SE_NET_EARNINGS_FACTOR,
  SE_TAX_MIN_NET_EARNINGS,
  QBI_DEDUCTION_RATE,
  QBI_THRESHOLD_MFJ,
  QBI_THRESHOLD_SINGLE,
  QBI_PHASE_IN_RANGE_MFJ,
  QBI_PHASE_IN_RANGE_SINGLE,
  QBI_MIN_DEDUCTION,
  QBI_MIN_DEDUCTION_QBI,
  MEDICARE_PAYROLL_RATE,
  MEDICARE_SURTAX_RATE,
  MEDICARE_SURTAX_THRESHOLD_SINGLE,
  MEDICARE_SURTAX_THRESHOLD_MFJ,
  STD_DEDUCTION_MFJ,
  STD_DEDUCTION_SINGLE,
  STD_DEDUCTION_HOH,
  STD_DEDUCTION_AGED_ADDL_MFJ,
  STD_DEDUCTION_AGED_ADDL_SINGLE,
  SENIOR_DEDUCTION,
  SENIOR_DEDUCTION_PHASEOUT_SINGLE,
  SENIOR_DEDUCTION_PHASEOUT_MFJ,
  SENIOR_DEDUCTION_PHASEOUT_RATE,
  SENIOR_DEDUCTION_LAST_YEAR,
  SS_PROVISIONAL_BASE_SINGLE,
  SS_PROVISIONAL_BASE_MFJ,
  SS_PROVISIONAL_SECOND_SINGLE,
  SS_PROVISIONAL_SECOND_MFJ,
  SS_PROVISIONAL_ADDL_CAP_SINGLE,
  SS_PROVISIONAL_ADDL_CAP_MFJ,
  NIIT_RATE,
  MAX_BRACKETS,
} from '../constants/financial.js'
import { soloIfElected, sepIfElected, simpleEmployerIfElected, effSimpleLimit } from './selfEmployed.js'
import { sizeContributions } from './contributions.js'
import { usesSingleThresholds } from './filingStatus.js'
import { inflationRate } from './fire.js'
import { yearOf } from '../utils/calendar.js'
import { capList } from './bounds.js'

export { usesSingleThresholds }

// 2027 federal tax bracket upper bounds (6 thresholds; 37% bracket is always Infinity)
// IRS Rev. Proc. 2026-35.
export const DEFAULT_BRACKETS_MFJ: [number, number, number, number, number, number] = [25_600, 104_050, 218_250, 416_650, 529_100, 793_650]
export const DEFAULT_BRACKETS_SINGLE: [number, number, number, number, number, number] = [12_800, 52_025, 109_125, 208_325, 264_550, 661_375]
export const DEFAULT_BRACKETS_HOH: [number, number, number, number, number, number] = [18_250, 69_650, 109_100, 208_300, 264_550, 661_350]
export const BRACKET_RATES = [0.10, 0.12, 0.22, 0.24, 0.32, 0.35, 0.37]

// LTCG bracket breakpoints [0%→15%, 15%→20%] — same vintage as the ordinary brackets above
export const DEFAULT_LTCG_BRACKETS_MFJ: [number, number] = [102_100, 633_600]
export const DEFAULT_LTCG_BRACKETS_SINGLE: [number, number] = [51_050, 563_200]
export const DEFAULT_LTCG_BRACKETS_HOH: [number, number] = [68_350, 598_400]
const LTCG_RATES = [0, 0.15, 0.20]

function buildBrackets(
  thresholds: readonly number[],
  inflationFactor: number,
): { rate: number; upTo: number }[] {
  return BRACKET_RATES.map((rate, i) => ({
    rate,
    upTo: i < thresholds.length ? thresholds[i] * inflationFactor : Infinity,
  }))
}

/** The part of `income` that is pension, IRA, 401(k) and RMD distributions, and the ages of the people filing. */
export interface StateRetirementIncome {
  income: number
  ages: readonly number[]
  /** The federally taxable Social Security counted in the income, for a state's Social Security credit */
  socialSecurity?: number
}

function stateRetirementExclusion(figures: StateTaxFigures, filingStatus: string, income: number, retirement?: StateRetirementIncome): number {
  const rule = figures.retirementExclusion
  if (!rule || !retirement) return 0
  const eligible = Math.min(usesSingleThresholds(filingStatus) ? 1 : 2, retirement.ages.filter(a => a >= rule.minAge).length)
  if (eligible === 0) return 0
  return Math.min(Math.max(0, retirement.income), income, rule.perPerson === undefined ? Infinity : rule.perPerson * eligible)
}

/**
 * Progressive state income tax from a snapshot's figures. `income` is pre-deduction, the same
 * convention as calcFederalIncomeTax. Brackets are lower bounds, so income below the first
 * bound is untaxed (ND, OH). State figures stay constant in real terms, so there is no
 * inflation factor; a state that follows the federal standard deduction reads the app's
 * federal field.
 */
export function calcStateIncomeTax(
  income: number,
  filingStatus: string,
  figures: StateTaxFigures,
  inputs?: FederalTaxInputs,
  retirement?: StateRetirementIncome,
): number {
  if (!(income > 0)) return 0
  const fullIncome = income
  income -= stateRetirementExclusion(figures, filingStatus, income, retirement)
  if (!(income > 0)) return 0
  const isSingle = usesSingleThresholds(filingStatus)
  const schedule = isSingle ? figures.single : figures.mfj
  const federalDeduction = filingStatus === 'hoh'
    ? (inputs?.stdDeductionHoH ?? STD_DEDUCTION_HOH)
    : isSingle ? (inputs?.stdDeductionSingle ?? STD_DEDUCTION_SINGLE) : (inputs?.stdDeductionMFJ ?? STD_DEDUCTION_MFJ)
  const deduction = figures.usesFederalStdDeduction
    ? federalDeduction
    : stateDeductionOf(schedule, income)
  const subtraction = schedule.federalTaxSubtraction
    ? federalTaxSubtractionOf(schedule.federalTaxSubtraction, income, calcFederalIncomeTax(income, filingStatus, 1, inputs))
    : 0
  const taxable = income - deduction - subtraction
  if (taxable <= 0) return 0
  const brackets = schedule.brackets.slice(0, MAX_BRACKETS)
  let tax = 0
  for (let i = 0; i < brackets.length; i++) {
    const lower = brackets[i].over
    if (taxable <= lower) break
    const upper = i + 1 < brackets.length ? brackets[i + 1].over : Infinity
    tax += (Math.min(taxable, upper) - lower) * brackets[i].rate
  }
  const credit = stateCreditOf(schedule, income) + stateSocialSecurityCreditOf(schedule, fullIncome, retirement)
  return credit > 0 ? Math.max(0, tax - credit) : tax
}

function stateSocialSecurityCreditOf(schedule: StateSchedule, income: number, retirement?: StateRetirementIncome): number {
  const rule = schedule.socialSecurityCredit
  if (!rule || !retirement?.socialSecurity || schedule.brackets.length === 0) return 0
  return Math.max(0, schedule.brackets[0].rate * retirement.socialSecurity - rule.phaseOutRate * Math.max(0, income - rule.phaseOutOver))
}

const FEDERAL_SUBTRACTION_STEPS = 5

function federalTaxSubtractionOf(sub: NonNullable<StateSchedule['federalTaxSubtraction']>, income: number, federalTax: number): number {
  const steps = income < sub.phaseOutOver ? 0 : sub.stepWidth > 0 ? Math.floor((income - sub.phaseOutOver) / sub.stepWidth) + 1 : FEDERAL_SUBTRACTION_STEPS
  return Math.min(federalTax, sub.cap) * (Math.max(0, FEDERAL_SUBTRACTION_STEPS - steps) / FEDERAL_SUBTRACTION_STEPS)
}

function stateDeductionOf(schedule: StateSchedule, income: number): number {
  const phaseOut = schedule.deductionPhaseOut
  if (!phaseOut) return schedule.deduction
  const floor = Math.min(schedule.deduction, phaseOut.floor ?? 0)
  return Math.max(floor, schedule.deduction - phaseOut.rate * Math.max(0, income - phaseOut.over))
}

function stateCreditOf(schedule: StateSchedule, income: number): number {
  if (!schedule.credit) return 0
  if (schedule.creditAgiCap !== undefined && income > schedule.creditAgiCap) return 0
  const phaseOut = schedule.creditPhaseOut
  return phaseOut ? Math.max(0, schedule.credit - phaseOut.rate * Math.max(0, income - phaseOut.over)) : schedule.credit
}

export interface TaxRateParts {
  total: number
  state: number
  nonState: number
  /** The self-employment tax share inside total and nonState (working-year rate only). It applies to Schedule C
   *  profit alone, so callers taxing other income at this rate (Social Security, pensions) take it out. */
  sePayroll?: number
}

const ZERO_PARTS: TaxRateParts = { total: 0, state: 0, nonState: 0 }

/** Age at which the §63(f) additional standard deduction (and the senior deduction) starts */
export const AGED_DEDUCTION_AGE = 65

type AgedDeductionInputs = Pick<CalcInputs, 'currentYear' | 'filingStatus' | 'p2Enabled' | 'stdDeductionMFJ' | 'stdDeductionSingle' | 'stdDeductionHoH' | 'stdDeductionAgedAddlMFJ' | 'stdDeductionAgedAddlSingle'>

/**
 * The §63(f) additional standard deduction for the household in a year when the two people are
 * `p1Age` / `p2Age`: one additional amount per person who has reached 65 (a joint return counts
 * each qualifying spouse, a single filer only P1). Blindness is not modeled.
 */
export function agedStdDeductionAddl(I: AgedDeductionInputs, p1Age: number, p2Age: number): number {
  if (usesSingleThresholds(I.filingStatus || 'mfj')) {
    return p1Age >= AGED_DEDUCTION_AGE ? (I.stdDeductionAgedAddlSingle ?? STD_DEDUCTION_AGED_ADDL_SINGLE) : 0
  }
  const qualifying = (p1Age >= AGED_DEDUCTION_AGE ? 1 : 0) + (I.p2Enabled !== 0 && p2Age >= AGED_DEDUCTION_AGE ? 1 : 0)
  return qualifying * (I.stdDeductionAgedAddlMFJ ?? STD_DEDUCTION_AGED_ADDL_MFJ)
}

/** The senior deduction's per-year inputs, carried on the federal-tax overlay (`withAgedDeductions`)
 *  and read by calcFederalIncomeTax / calcLTCGTax, which price its MAGI phase-out at the income
 *  they are given. `unindexedFactor` is the real-dollar decay of the statute's fixed nominal
 *  amounts (1 for a nominal call). */
export interface SeniorDeductionContext {
  qualifiers: number
  unindexedFactor?: number
}

/**
 * The senior deduction (§151(d)(5)(C)) for `income` as the MAGI proxy. Per Schedule 1-A Part V,
 * each qualified individual's $6,000 is first reduced, once, by 6% of MAGI over $75,000
 * ($150,000 joint), floored at zero, and that reduced amount is then allowed once per qualified
 * individual, so it is fully phased out at $175,000 single / $250,000 joint whatever the count.
 */
export function seniorDeductionAmount(sd: SeniorDeductionContext | undefined, income: number, isSingle: boolean): number {
  if (!sd || sd.qualifiers <= 0) return 0
  const f = sd.unindexedFactor ?? 1
  const threshold = isSingle ? SENIOR_DEDUCTION_PHASEOUT_SINGLE : SENIOR_DEDUCTION_PHASEOUT_MFJ
  const perPerson = Math.max(0, SENIOR_DEDUCTION - SENIOR_DEDUCTION_PHASEOUT_RATE * Math.max(0, income / f - threshold))
  return sd.qualifiers * perPerson * f
}

/** Number of people the senior deduction is allowed for in `year` (none outside 2025..2028). */
function seniorQualifiers(I: AgedDeductionInputs, p1Age: number, p2Age: number, year: number): number {
  if (year < 2025 || year > SENIOR_DEDUCTION_LAST_YEAR) return 0
  if (usesSingleThresholds(I.filingStatus || 'mfj')) return p1Age >= AGED_DEDUCTION_AGE ? 1 : 0
  return (p1Age >= AGED_DEDUCTION_AGE ? 1 : 0) + (I.p2Enabled !== 0 && p2Age >= AGED_DEDUCTION_AGE ? 1 : 0)
}

/**
 * A copy of `I` for the federal income tax calls only: its standard-deduction field for the
 * household's filing status includes the §63(f) additional amount, and `seniorDeduction` carries
 * the people the §151(d)(5)(C) deduction applies to in `opts.year` (default: the plan's current
 * year). State tax must keep the plain `I`: a state that follows the federal deduction reads the
 * same field, and conformity to either deduction varies by state. Returns `I` itself when
 * neither applies.
 */
export function withAgedDeductions<T extends AgedDeductionInputs>(
  I: T,
  p1Age: number,
  p2Age: number,
  opts?: { year?: number; unindexedThresholdFactor?: number },
): T & { seniorDeduction?: SeniorDeductionContext } {
  const addl = agedStdDeductionAddl(I, p1Age, p2Age)
  const qualifiers = seniorQualifiers(I, p1Age, p2Age, opts?.year ?? yearOf(I))
  if (addl <= 0 && qualifiers <= 0) return I
  const patch: { stdDeductionSingle?: number; stdDeductionMFJ?: number; stdDeductionHoH?: number; seniorDeduction?: SeniorDeductionContext } = {}
  if (addl > 0) {
    if (I.filingStatus === 'hoh') patch.stdDeductionHoH = (I.stdDeductionHoH ?? STD_DEDUCTION_HOH) + addl
    else if ((I.filingStatus || 'mfj') === 'single') patch.stdDeductionSingle = (I.stdDeductionSingle ?? STD_DEDUCTION_SINGLE) + addl
    else patch.stdDeductionMFJ = (I.stdDeductionMFJ ?? STD_DEDUCTION_MFJ) + addl
  }
  if (qualifiers > 0) patch.seniorDeduction = { qualifiers, unindexedFactor: opts?.unindexedThresholdFactor }
  return { ...I, ...patch }
}

const isFiniteNumber = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v)

const isStateTaxSchedule = (v: unknown): boolean => {
  if (typeof v !== 'object' || v === null) return false
  const s = v as Record<'brackets' | 'deduction' | 'deductionPhaseOut' | 'credit' | 'creditAgiCap' | 'creditPhaseOut' | 'federalTaxSubtraction', unknown>
  const optionalNumber = (x: unknown): boolean => x === undefined || isFiniteNumber(x)
  const optionalRecord = (x: unknown, keys: string[]): boolean =>
    x === undefined || (typeof x === 'object' && x !== null && keys.every(k => isFiniteNumber((x as Record<string, unknown>)[k])))
  return isFiniteNumber(s.deduction) && Array.isArray(s.brackets) &&
    s.brackets.every(b => typeof b === 'object' && b !== null && isFiniteNumber(b.over) && isFiniteNumber(b.rate)) &&
    optionalNumber(s.credit) && optionalNumber(s.creditAgiCap) &&
    optionalRecord(s.creditPhaseOut, ['over', 'rate']) &&
    optionalRecord(s.deductionPhaseOut, ['over', 'rate']) &&
    optionalNumber((s.deductionPhaseOut as { floor?: unknown } | undefined)?.floor) &&
    optionalRecord(s.federalTaxSubtraction, ['cap', 'phaseOutOver', 'stepWidth'])
}

// Persisted inputs are not validated by storage, so a hand-edited or corrupt selection must read
// as unset (the Custom flat rate) rather than throw inside a render or projection.
function isStateTaxFigures(f: unknown): f is StateTaxFigures {
  if (typeof f !== 'object' || f === null) return false
  const fig = f as Partial<Record<keyof StateTaxFigures, unknown>>
  return isStateTaxSchedule(fig.mfj) && isStateTaxSchedule(fig.single) &&
    typeof fig.usesFederalStdDeduction === 'boolean' && typeof fig.taxesSocialSecurity === 'boolean' &&
    isStateRetirementExclusion(fig.retirementExclusion)
}

const isStateRetirementExclusion = (v: unknown): boolean => {
  if (v === undefined) return true
  if (typeof v !== 'object' || v === null) return false
  const r = v as { minAge?: unknown; perPerson?: unknown }
  return isFiniteNumber(r.minAge) && (r.perPerson === undefined || isFiniteNumber(r.perPerson))
}

// `base` and `state` are required too: isStateTaxEdited reads sel.base and the pickers render sel.state,
// so a snapshot without them would throw there rather than read as unset.
export function isStateTaxSnapshot(sel: unknown): sel is StateTaxSnapshot {
  if (typeof sel !== 'object' || sel === null) return false
  const s = sel as { figures?: unknown; base?: unknown; state?: unknown; tableYear?: unknown }
  return typeof s.state === 'string' && isFiniteNumber(s.tableYear) && isStateTaxFigures(s.figures) && isStateTaxFigures(s.base)
}

export const stateSnapshotOf = (I: CalcInputs): StateTaxSnapshot | null =>
  isStateTaxSnapshot(I.stateTaxSelection) ? I.stateTaxSelection : null

const stateFigures = (I: CalcInputs): StateTaxFigures | null => stateSnapshotOf(I)?.figures ?? null

/** Years from today of the first year taxed by the moved-to state, or null when no move applies
 *  (no age, an age not after today, or no state picked). The move is a whole-year switch. */
export function stateMoveIndex(I: CalcInputs): number | null {
  const moveAge = I.stateMoveAge || 0
  const p1Age = I.p1Age || 0
  return moveAge > p1Age && isStateTaxSnapshot(I.stateMoveSelection) ? moveAge - p1Age : null
}

/** The inputs with the state in force `i` years from today. */
export function withStateAt<T extends CalcInputs>(I: T, i: number): T {
  const idx = stateMoveIndex(I)
  return idx !== null && i >= idx ? { ...I, stateTaxSelection: I.stateMoveSelection } : I
}

type FederalTaxInputs = {
  stdDeductionMFJ?: number
  stdDeductionSingle?: number
  stdDeductionHoH?: number
  taxBracketsMFJ?: readonly number[]
  taxBracketsSingle?: readonly number[]
  taxBracketsHoH?: readonly number[]
  seniorDeduction?: SeniorDeductionContext
}

const baseStdDeduction = (status: string, inflationFactor: number, inputs?: Pick<FederalTaxInputs, 'stdDeductionMFJ' | 'stdDeductionSingle' | 'stdDeductionHoH'>): number =>
  (status === 'hoh'
    ? (inputs?.stdDeductionHoH ?? STD_DEDUCTION_HOH)
    : status === 'single'
      ? (inputs?.stdDeductionSingle ?? STD_DEDUCTION_SINGLE)
      : (inputs?.stdDeductionMFJ ?? STD_DEDUCTION_MFJ)
  ) * inflationFactor

/** The bracket schedule applied to `taxableIncome` less a caller-chosen total deduction. */
function federalTaxAfterDeduction(taxableIncome: number, status: string, inflationFactor: number, inputs: FederalTaxInputs | undefined, deduction: number): number {
  if (taxableIncome <= 0) return 0
  const thresholds = status === 'hoh'
    ? (inputs?.taxBracketsHoH ?? DEFAULT_BRACKETS_HOH)
    : status === 'single'
      ? (inputs?.taxBracketsSingle ?? DEFAULT_BRACKETS_SINGLE)
      : (inputs?.taxBracketsMFJ ?? DEFAULT_BRACKETS_MFJ)
  const brackets = buildBrackets(thresholds, inflationFactor)

  const agi = Math.max(0, taxableIncome - deduction)
  let tax = 0
  let prev = 0
  for (const bracket of brackets) {
    if (agi <= prev) break
    const taxable = Math.min(agi, bracket.upTo) - prev
    tax += taxable * bracket.rate
    prev = bracket.upTo
  }
  return tax
}

/**
 * `taxableIncome` is pre-deduction income, and also the MAGI proxy for the senior deduction's
 * phase-out when `inputs.seniorDeduction` is set (see withAgedDeductions), so a caller taking
 * the tax on an extra slice of income (conversion cost, draw) prices the phase-out too.
 * `seniorMagi` overrides that proxy when MAGI also holds income taxed elsewhere: §151(d)(5)(C)
 * phases the deduction out on modified AGI, which includes capital gains taxed by calcLTCGTax.
 */
export function calcFederalIncomeTax(
  taxableIncome: number,
  filingStatus: string,
  inflationFactor = 1,
  inputs?: FederalTaxInputs,
  seniorMagi = taxableIncome,
): number {
  if (taxableIncome <= 0) return 0
  const deduction = baseStdDeduction(filingStatus, inflationFactor, inputs) + seniorDeductionAmount(inputs?.seniorDeduction, seniorMagi, usesSingleThresholds(filingStatus))
  return federalTaxAfterDeduction(taxableIncome, filingStatus, inflationFactor, inputs, deduction)
}

/**
 * Real progressive LTCG tax (0/15/20%), stacked on top of ordinary taxable income instead
 * of a flat assumed rate — `gain` fills whatever headroom is left above
 * `ordinaryTaxableIncome` in each bracket, the same "stack on top" convention the IRS uses
 * (Qualified Dividends and Capital Gain Tax Worksheet). `ordinaryTaxableIncome` is
 * pre-standard-deduction, the same basis calcFederalIncomeTax's `taxableIncome` argument
 * uses, so both can share a caller's income figure.
 *
 * The standard deduction is subtracted once from the *combined* ordinary + gain total, not
 * from ordinary income alone — a household with little or no ordinary income still gets its
 * full standard deduction against the gain (worksheet lines 1–3: taxable income minus net
 * capital gain equals ordinary-only income; the deduction was already taken out of that
 * combined total upstream, at line 1). stackCeil reflects that combined-and-then-deducted
 * total rather than stackFloor + gain, so a low/no-ordinary-income household's leftover
 * deduction still shields part of the gain instead of being dropped on the floor.
 */
export function calcLTCGTax(
  gain: number,
  ordinaryTaxableIncome: number,
  filingStatus: string,
  inflationFactor = 1,
  inputs?: FederalTaxInputs & { ltcgBracketsMFJ?: readonly [number, number]; ltcgBracketsSingle?: readonly [number, number]; ltcgBracketsHoH?: readonly [number, number] },
): number {
  if (gain <= 0) return 0
  const thresholds = filingStatus === 'hoh'
    ? (inputs?.ltcgBracketsHoH ?? DEFAULT_LTCG_BRACKETS_HOH)
    : filingStatus === 'single'
      ? (inputs?.ltcgBracketsSingle ?? DEFAULT_LTCG_BRACKETS_SINGLE)
      : (inputs?.ltcgBracketsMFJ ?? DEFAULT_LTCG_BRACKETS_MFJ)
  // The senior deduction is set once, from MAGI including the gain (a gain is AGI), and applied
  // to both sides of the line-25 comparison below so they share one taxable income.
  const stdDed = baseStdDeduction(filingStatus, inflationFactor, inputs) + seniorDeductionAmount(inputs?.seniorDeduction, ordinaryTaxableIncome + gain, usesSingleThresholds(filingStatus))

  const stackFloor = Math.max(0, ordinaryTaxableIncome - stdDed)
  const stackCeil  = Math.max(0, ordinaryTaxableIncome + gain - stdDed)
  const upTo = [thresholds[0] * inflationFactor, thresholds[1] * inflationFactor, Infinity]

  let tax = 0
  let prev = 0
  for (let i = 0; i < LTCG_RATES.length; i++) {
    const lo = Math.max(prev, stackFloor)
    const hi = Math.min(upTo[i], stackCeil)
    if (hi > lo) tax += (hi - lo) * LTCG_RATES[i]
    prev = upTo[i]
  }
  // §1(h)(1): the tax "shall not exceed" the regular tax on all taxable income (QDCGT worksheet
  // line 25, the smaller of lines 23 and 24). It only bites where the 0% LTCG amount sits below
  // the top of the 12% bracket, so gain stacked into that gap is taxed at 12%, not 15%.
  const regularTaxOnGain = federalTaxAfterDeduction(ordinaryTaxableIncome + gain, filingStatus, inflationFactor, inputs, stdDed)
    - federalTaxAfterDeduction(ordinaryTaxableIncome, filingStatus, inflationFactor, inputs, stdDed)
  return Math.min(tax, regularTaxOnGain)
}

/**
 * Taxable portion of Social Security benefits under the real IRS provisional-income test
 * (the "up to 85%" rule, IRS Pub. 915 worksheet), rather than a flat 85% assumption.
 * `otherIncome` is ordinary income excluding the SS benefit itself (wages, pension,
 * RMDs, taxable conversions/windfalls — tax-exempt muni interest is not modeled here).
 *
 * `unindexedThresholdFactor` (default 1, meaning today's dollars): unlike the federal
 * bracket/standard-deduction thresholds elsewhere in this file, IRC §86's provisional-income
 * thresholds are NOT inflation-indexed — they have been fixed in nominal dollars since
 * 1983/1993 and, absent a change in law, always will be. In a constant-real-dollar model
 * that means these thresholds actually SHRINK in real terms every year, not hold flat — a
 * $25,000 (nominal, frozen) threshold is worth less real purchasing power 20 years from now
 * than it is today. The caller (calcProjection) passes (1+inflation)^-yearsFromToday so a
 * later projection year taxes more of the SS benefit than an identical-in-today's-dollars
 * household would owe today, matching how a truly fixed-nominal figure actually behaves.
 */
export function calcTaxableSocialSecurity(
  ssBenefit: number,
  otherIncome: number,
  filingStatus: string,
  unindexedThresholdFactor = 1,
): number {
  if (ssBenefit <= 0) return 0
  const isSingle = usesSingleThresholds(filingStatus)
  const base    = (isSingle ? SS_PROVISIONAL_BASE_SINGLE : SS_PROVISIONAL_BASE_MFJ) * unindexedThresholdFactor
  const second  = (isSingle ? SS_PROVISIONAL_SECOND_SINGLE : SS_PROVISIONAL_SECOND_MFJ) * unindexedThresholdFactor
  const addlCap = (isSingle ? SS_PROVISIONAL_ADDL_CAP_SINGLE : SS_PROVISIONAL_ADDL_CAP_MFJ) * unindexedThresholdFactor

  const provisional = Math.max(0, otherIncome) + 0.5 * ssBenefit
  if (provisional <= base) return 0
  if (provisional <= second) return Math.min(0.5 * ssBenefit, 0.5 * (provisional - base))

  const tier1 = Math.min(addlCap, 0.5 * ssBenefit)
  const tier2 = 0.85 * (provisional - second)
  return Math.min(0.85 * ssBenefit, tier1 + tier2)
}

/**
 * Net Investment Income Tax (IRC §1411): 3.8% of the lesser of net investment income or
 * MAGI over the threshold. Same dollar thresholds as the additional Medicare tax, but
 * applied to investment income rather than wages.
 *
 * `unindexedThresholdFactor` (default 1, today's dollars): the $200k/$250k threshold has no
 * statutory inflation-indexing mechanism (fixed since the ACA's 2013 effective date) — same
 * real-dollar shrinkage reasoning as calcTaxableSocialSecurity's own parameter of this name.
 */
export function calcNIIT(
  netInvestmentIncome: number,
  magi: number,
  filingStatus: string,
  unindexedThresholdFactor = 1,
): number {
  const threshold = (usesSingleThresholds(filingStatus) ? MEDICARE_SURTAX_THRESHOLD_SINGLE : MEDICARE_SURTAX_THRESHOLD_MFJ) * unindexedThresholdFactor
  return NIIT_RATE * Math.min(Math.max(0, netInvestmentIncome), Math.max(0, magi - threshold))
}

export function calcFICA(
  p1Gross: number,
  p2Gross: number,
  wageBase?: number,
  filingStatus = 'mfj',
  unindexedThresholdFactor = 1,
): { ss: number; medicare: number; total: number } {
  const base = wageBase ?? SS_WAGE_BASE
  const p1SS = Math.min(p1Gross, base) * SS_PAYROLL_RATE
  const p2SS = Math.min(p2Gross, base) * SS_PAYROLL_RATE

  // The 0.9% additional Medicare tax is assessed on combined wages over $250k for MFJ,
  // not $200k each. Employers still withhold per person, but the liability settled on
  // the return is what a plan should model.
  // The thresholds are not indexed to inflation (IRC §3101(b)(2)), so in real dollars they
  // shrink with `unindexedThresholdFactor`, like the Social Security and NIIT thresholds.
  const isSingle = usesSingleThresholds(filingStatus)
  const surtaxSingle = MEDICARE_SURTAX_THRESHOLD_SINGLE * unindexedThresholdFactor
  const surtaxBase = isSingle
    ? Math.max(0, p1Gross - surtaxSingle) + Math.max(0, p2Gross - surtaxSingle)
    : Math.max(0, p1Gross + p2Gross - MEDICARE_SURTAX_THRESHOLD_MFJ * unindexedThresholdFactor)

  const ss       = p1SS + p2SS
  const medicare = (p1Gross + p2Gross) * MEDICARE_PAYROLL_RATE + surtaxBase * MEDICARE_SURTAX_RATE
  return { ss, medicare, total: ss + medicare }
}

export interface SETax {
  /** Net profit × 92.35%: the base SE tax is charged on. */
  netEarnings: number
  oasdi: number
  medicare: number
  /** oasdi + medicare (the 0.9% additional Medicare tax is household-level: additionalMedicareOnSE). */
  seTax: number
  /** Half of seTax, deducted above the line (IRC §164(f)). */
  deduction: number
}

/** Self-employment tax on one person's Schedule C net profit (IRC §1401, §1402; Schedule SE). The 12.4% Social
 *  Security part stops at the wage base less that person's W-2 Social Security wages; the 2.9% Medicare part has no cap.
 *  Nothing is owed when net earnings are under $400, which is not indexed and so shrinks in real dollars. */
export function calcSETax(netProfit: number, w2Wages: number, wageBase = SS_WAGE_BASE, unindexedThresholdFactor = 1): SETax {
  const netEarnings = Math.max(0, netProfit) * SE_NET_EARNINGS_FACTOR
  if (netEarnings < SE_TAX_MIN_NET_EARNINGS * unindexedThresholdFactor) return { netEarnings, oasdi: 0, medicare: 0, seTax: 0, deduction: 0 }
  const oasdi = Math.min(netEarnings, Math.max(0, wageBase - Math.max(0, w2Wages))) * 2 * SS_PAYROLL_RATE
  const medicare = netEarnings * 2 * MEDICARE_PAYROLL_RATE
  return { netEarnings, oasdi, medicare, seTax: oasdi + medicare, deduction: (oasdi + medicare) / 2 }
}

/** Plan compensation for a self-employed person (Pub. 560): net profit less the deductible half of SE tax. */
export function seCompensation(netProfit: number, w2Wages: number, wageBase = SS_WAGE_BASE, unindexedThresholdFactor = 1): number {
  return Math.max(0, netProfit - calcSETax(netProfit, w2Wages, wageBase, unindexedThresholdFactor).deduction)
}

/** The 0.9% additional Medicare tax on self-employment earnings (Form 8959 Part II): earnings above the threshold less
 *  wages. Joint filers combine both people's earnings and wages; other filers count each person alone. */
export function additionalMedicareOnSE(
  se: { p1: number; p2: number }, wages: { p1: number; p2: number }, filingStatus = 'mfj', unindexedThresholdFactor = 1,
): number {
  if (usesSingleThresholds(filingStatus)) {
    const t = MEDICARE_SURTAX_THRESHOLD_SINGLE * unindexedThresholdFactor
    const one = (e: number, w: number): number => Math.max(0, e - Math.max(0, t - Math.max(0, w)))
    return (one(se.p1, wages.p1) + one(se.p2, wages.p2)) * MEDICARE_SURTAX_RATE
  }
  const room = Math.max(0, MEDICARE_SURTAX_THRESHOLD_MFJ * unindexedThresholdFactor - Math.max(0, wages.p1 + wages.p2))
  return Math.max(0, se.p1 + se.p2 - room) * MEDICARE_SURTAX_RATE
}

/** The §199A deduction for a sole proprietor with no W-2 employees and no qualified property: 20% of QBI, capped at
 *  20% of taxable income less net capital gain. Above the threshold the plan assumes a specified service trade, the
 *  conservative case: QBI is cut by the applicable percentage (§199A(d)(3)) and the phase-in reduction applies again,
 *  so with no wages the deduction is 20% × QBI × (1 − f)², and nothing past the range (no QBI, so no minimum). The
 *  minimum deduction applies once active QBI reaches its floor. Thresholds are CPI-indexed: constant in real dollars. */
export function qbiDeduction(qbi: number, taxableIncomeBeforeQbi: number, filingStatus = 'mfj', netCapitalGain = 0, inflationFactor = 1): number {
  if (qbi <= 0 || taxableIncomeBeforeQbi <= 0) return 0
  const single = usesSingleThresholds(filingStatus)
  const threshold = (single ? QBI_THRESHOLD_SINGLE : QBI_THRESHOLD_MFJ) * inflationFactor
  const range = (single ? QBI_PHASE_IN_RANGE_SINGLE : QBI_PHASE_IN_RANGE_MFJ) * inflationFactor
  const kept = Math.max(0, 1 - Math.max(0, taxableIncomeBeforeQbi - threshold) / range)
  if (kept === 0) return 0
  const component = QBI_DEDUCTION_RATE * qbi * kept * kept
  const overall = QBI_DEDUCTION_RATE * Math.max(0, taxableIncomeBeforeQbi - Math.max(0, netCapitalGain))
  const ded = Math.min(component, overall)
  return qbi >= QBI_MIN_DEDUCTION_QBI * inflationFactor ? Math.max(ded, QBI_MIN_DEDUCTION * inflationFactor) : ded
}

/** Federal income tax with the §199A deduction taken after the standard deduction. */
export function calcFederalIncomeTaxWithQbi(
  agi: number, filingStatus: string, inflationFactor: number, inputs: FederalTaxInputs | undefined, qbi: number, seniorMagi = agi,
): { tax: number; qbiDeduction: number } {
  if (agi <= 0) return { tax: 0, qbiDeduction: 0 }
  const deduction = baseStdDeduction(filingStatus, inflationFactor, inputs) + seniorDeductionAmount(inputs?.seniorDeduction, seniorMagi, usesSingleThresholds(filingStatus))
  const ded = qbiDeduction(qbi, Math.max(0, agi - deduction), filingStatus, 0, inflationFactor)
  return { tax: federalTaxAfterDeduction(agi, filingStatus, inflationFactor, inputs, deduction + ded), qbiDeduction: ded }
}

/** Largest yield either input may set (a share of the taxable balance a year). */
export const MAX_TAXABLE_YIELD = 0.2

/** The taxable account's yield rates the projection applies, each held to [0, MAX_TAXABLE_YIELD]. */
export function taxableYieldRates(I: Pick<CalcInputs, 'taxableQualifiedYield' | 'taxableOrdinaryYield'>): { qualified: number; ordinary: number } {
  const clamp = (v: number | undefined): number => Math.min(MAX_TAXABLE_YIELD, Math.max(0, Number(v) || 0))
  return { qualified: clamp(I.taxableQualifiedYield), ordinary: clamp(I.taxableOrdinaryYield) }
}

/** True when the plan models dividend and interest yield on taxable money. */
export const taxableYieldOn = (I: Pick<CalcInputs, 'taxableQualifiedYield' | 'taxableOrdinaryYield'>): boolean => {
  const r = taxableYieldRates(I)
  return r.qualified > 0 || r.ordinary > 0
}

/** True when the plan harvests long-term gains at 0%. */
export const gainHarvestOn = (I: Pick<CalcInputs, 'gainHarvestOn'>): boolean => I.gainHarvestOn === 1

/**
 * How much more long-term gain fits in the 0% LTCG band (IRC §1(h)(1)(B)): the band's top less taxable income with
 * `gains` stacked above `ordinary` (income before the deduction, as calcLTCGTax takes it). Negative once past the top.
 * The senior deduction is set from income including the gains, as calcLTCGTax sets it.
 */
export function ltcgZeroBandRoom(
  ordinary: number,
  gains: number,
  filingStatus: string,
  inputs?: FederalTaxInputs & { ltcgBracketsMFJ?: readonly [number, number]; ltcgBracketsSingle?: readonly [number, number]; ltcgBracketsHoH?: readonly [number, number] },
): number {
  const top = filingStatus === 'hoh'
    ? (inputs?.ltcgBracketsHoH ?? DEFAULT_LTCG_BRACKETS_HOH)[0]
    : filingStatus === 'single'
      ? (inputs?.ltcgBracketsSingle ?? DEFAULT_LTCG_BRACKETS_SINGLE)[0]
      : (inputs?.ltcgBracketsMFJ ?? DEFAULT_LTCG_BRACKETS_MFJ)[0]
  const income = Math.max(0, ordinary) + Math.max(0, gains)
  const stdDed = baseStdDeduction(filingStatus, 1, inputs) + seniorDeductionAmount(inputs?.seniorDeduction, income, usesSingleThresholds(filingStatus))
  return top - Math.max(0, income - stdDed)
}

/** The payroll-style tax on a year of bridge income, and how much of it is left as ordinary
 *  income. Wages carry the employee half (6.2% Social Security up to the wage base, 1.45%
 *  Medicare). Self-employment carries both halves on 92.35% of the amount (12.4% up to the wage
 *  base, 2.9% Medicare) and deducts half of that tax from income (IRC §164(f)); anything but
 *  'wage' is self-employment. The wage base is applied to this income alone, and the 0.9%
 *  additional Medicare tax is not modelled. */
export function bridgeIncomePayroll(
  I: Pick<CalcInputs, 'ssWageBase'>,
  amount: number,
  type: 'selfEmployed' | 'wage' | undefined,
): { payrollTax: number; taxableIncome: number } {
  if (amount <= 0) return { payrollTax: 0, taxableIncome: 0 }
  const base = I.ssWageBase || SS_WAGE_BASE
  if (type === 'wage') {
    return { payrollTax: Math.min(amount, base) * SS_PAYROLL_RATE + amount * MEDICARE_PAYROLL_RATE, taxableIncome: amount }
  }
  const net = amount * SE_NET_EARNINGS_FACTOR
  const seTax = Math.min(net, base) * 2 * SS_PAYROLL_RATE + net * 2 * MEDICARE_PAYROLL_RATE
  return { payrollTax: seTax, taxableIncome: amount - seTax / 2 }
}

type BridgeInputsOf = Pick<CalcInputs,
  'ssWageBase' | 'p1BridgeEnabled' | 'p2BridgeEnabled' | 'p1BridgeIncome' | 'p1BridgeType' | 'p1BridgeStartAge' | 'p1BridgeEndAge' | 'p2BridgeIncome' | 'p2BridgeType' | 'p2BridgeStartAge' | 'p2BridgeEndAge'>

/** A person's bridge income while their switch is on; zero when it is off. */
const bridgeAmountOf = (I: BridgeInputsOf, p: 'p1' | 'p2'): number =>
  (Number(I[`${p}BridgeEnabled`]) === 1 ? Number(I[`${p}BridgeIncome`]) || 0 : 0)

export interface BridgeYear {
  /** Gross bridge income of everyone earning it this year. */
  amount: number
  /** The part that is ordinary income, each earner's own self-employment deduction applied. */
  taxable: number
  /** Social Security and Medicare (or self-employment) tax, each earner against their own wage base. */
  payrollTax: number
}

/** One year of bridge income. Each person's income runs over their own age window and stops
 *  when they die; the second person counts only on a plan with a partner. */
export function bridgeIncomeAt(
  I: BridgeInputsOf,
  year: { p1age: number; p2age: number; p2on: boolean; p1Dead?: boolean; p2Dead?: boolean },
): BridgeYear {
  const out: BridgeYear = { amount: 0, taxable: 0, payrollTax: 0 }
  for (const p of ['p1', 'p2'] as const) {
    if (p === 'p2' && !year.p2on) continue
    if (p === 'p1' ? year.p1Dead : year.p2Dead) continue
    const income = bridgeAmountOf(I, p)
    const age = p === 'p1' ? year.p1age : year.p2age
    if (income <= 0 || age < (Number(I[`${p}BridgeStartAge`]) || 0) || age >= (Number(I[`${p}BridgeEndAge`]) || 0)) continue
    const pay = bridgeIncomePayroll(I, income, I[`${p}BridgeType`])
    out.amount += income
    out.taxable += pay.taxableIncome
    out.payrollTax += pay.payrollTax
  }
  return out
}

/** The ordinary-income part of everyone's bridge income, ignoring the age windows — the
 *  static estimate the ACA MAGI figure uses. */
export function bridgeTaxableIgnoringWindows(I: BridgeInputsOf & Pick<CalcInputs, 'p2Enabled'>): number {
  return (['p1', 'p2'] as const)
    .filter(p => p === 'p1' || Number(I.p2Enabled) !== 0)
    .reduce((sum, p) => sum + bridgeIncomePayroll(I, bridgeAmountOf(I, p), I[`${p}BridgeType`]).taxableIncome, 0)
}

/** Shared by calcProjection's per-year loop (evaluated at that year's age) and
 *  currentRSUIncome (evaluated at the person's current age), so the two cannot compute
 *  a different answer to "is this person retired/on a break" for the same age. */
export const isRetiredAt = (age: number, retireAge: number): boolean =>
  age >= retireAge && retireAge > 0

/** The person a single-owner household input (bridge income, Roth conversions, SEPP) is tagged
 *  to. Anything but 'p2' — including a missing tag on old saved data, or 'p2' with no partner —
 *  is Person 1. */
export const taggedPerson = (p2on: boolean, tag: 'p1' | 'p2' | undefined): 'p1' | 'p2' =>
  tag === 'p2' && p2on ? 'p2' : 'p1'

/** Whether the 72(t) series runs. A partner's series ends when they leave the plan, switched off or after their death: it is
 *  tied to their own account, so it never passes to Person 1. */
export const seppIsOn = (
  I: Pick<CalcInputs, 'sepp72tEnabled' | 'sepp72tPerson'> & Partial<Pick<CalcInputs, 'p2Enabled'>>,
  p2on: boolean = I.p2Enabled !== 0,
): boolean => Number(I.sepp72tEnabled) === 1 && (I.sepp72tPerson !== 'p2' || p2on)

/** A person's career-break start age with the switch applied: 0 (no break) while it is off. */
export const breakStartOf = (
  I: Pick<CalcInputs, 'p1BreakEnabled' | 'p2BreakEnabled' | 'p1BreakStartAge' | 'p2BreakStartAge'>,
  p: 'p1' | 'p2',
): number => (Number(I[`${p}BreakEnabled`]) === 1 ? Number(I[`${p}BreakStartAge`]) || 0 : 0)

/** A person's life-insurance benefit with the switch applied: 0 while it is off. */
export const lifeInsBenefitOf = (
  I: Pick<CalcInputs, 'p1LifeInsEnabled' | 'p2LifeInsEnabled' | 'p1LifeInsuranceBenefit' | 'p2LifeInsuranceBenefit'>,
  p: 'p1' | 'p2',
): number => (Number(I[`${p}LifeInsEnabled`]) === 1 ? Number(I[`${p}LifeInsuranceBenefit`]) || 0 : 0)

/** The last age a person's life insurance pays at: the age entered, else their retirement age. */
export const lifeInsEndAgeOf = (
  I: Pick<CalcInputs, 'p1LifeInsEndAge' | 'p2LifeInsEndAge' | 'p1RetireAge' | 'p2RetireAge'>,
  p: 'p1' | 'p2',
  retireAge: number = I[`${p}RetireAge`] || 0,
): number => Number(I[`${p}LifeInsEndAge`]) || retireAge

/** What a death at `deathAge` (the age in the last year alive) pays the survivor, in today's dollars: a policy pays a
 *  fixed dollar amount, which inflation shrinks until then. The end age itself is covered, so a death in the retirement
 *  year still pays when no end age is entered. Not taxable income (IRC §101(a)(1)). */
export const lifeInsPayoutAt = (
  I: Parameters<typeof lifeInsBenefitOf>[0] & Parameters<typeof lifeInsEndAgeOf>[0] & Pick<CalcInputs, 'p1Age' | 'p2Age' | 'inflation'>,
  p: 'p1' | 'p2',
  deathAge: number,
  retireAge?: number,
): number => (deathAge <= lifeInsEndAgeOf(I, p, retireAge)
  ? lifeInsBenefitOf(I, p) * Math.pow(1 + inflationRate(I), -Math.max(0, deathAge - (I[`${p}Age`] || 0)))
  : 0)

export const isOnBreakAt = (age: number, breakStartAge: number, breakEndAge: number): boolean =>
  breakStartAge > 0 && age >= breakStartAge && age < (breakEndAge || 0)

/** A grant only takes effect once it has a vest value and a well-formed age range —
 *  the same window-shaped guard as phaseIsUsable (SpendPhase), so a freshly-added row
 *  left at its default startAge: 0 doesn't silently vest from birth. */
const grantIsUsable = (g: RSUGrant): boolean =>
  g.annualVestValue > 0 && g.startAge > 0 && g.endAge > g.startAge

export function getP1RSUGrants(I: CalcInputs): RSUGrant[] {
  return Array.isArray(I.p1RsuGrants) ? capList(I.p1RsuGrants).filter(grantIsUsable) : []
}

export function getP2RSUGrants(I: CalcInputs): RSUGrant[] {
  return Array.isArray(I.p2RsuGrants) ? capList(I.p2RsuGrants).filter(grantIsUsable) : []
}

/** Sum of whichever usable grants have `age` inside their [startAge, endAge) window. */
export function rsuIncomeForAge(grants: RSUGrant[], age: number): number {
  return grants.filter(g => age >= g.startAge && age < g.endAge).reduce((s, g) => s + g.annualVestValue, 0)
}

/**
 * A person's RSU vest total at `age`, zeroed if they're already retired or on an active
 * career break at that age — the single gating rule shared by currentRSUIncome (evaluated
 * at the person's current age) and calcProjection's loop (evaluated at that year's age).
 */
export function activeRSU(grants: RSUGrant[], age: number, retireAge: number, breakStartAge: number, breakEndAge: number): number {
  if (isRetiredAt(age, retireAge) || isOnBreakAt(age, breakStartAge, breakEndAge)) return 0
  return rsuIncomeForAge(grants, age)
}

/**
 * Each person's active RSU vest total right now, at I.p1Age/I.p2Age — gated on not
 * already retired and not on an active career break, and on p2Enabled for P2.
 */
export function currentRSUIncome(I: CalcInputs): { p1: number; p2: number } {
  const p1Age = I.p1Age || 0
  const p2Age = I.p2Age || 0
  const p2on = I.p2Enabled !== 0

  const p1 = activeRSU(getP1RSUGrants(I), p1Age, I.p1RetireAge, breakStartOf(I, 'p1'), I.p1BreakEndAge)
  const p2 = p2on ? activeRSU(getP2RSUGrants(I), p2Age, I.p2RetireAge, breakStartOf(I, 'p2'), I.p2BreakEndAge) : 0

  return { p1, p2 }
}

/**
 * Year-specific earnings the rate should be computed against. Without this the rate is
 * computed from the plan's starting salaries and ages, which never change.
 */
export interface EarningsContext {
  /** Projection year, for the senior deduction's 2025–2028 window (default: the plan's current year) */
  year?: number
  /** Real-dollar decay of the statute's fixed nominal amounts, as passed to calcTaxableSocialSecurity */
  unindexedThresholdFactor?: number
  p1Salary?: number
  p2Salary?: number
  p1Age?: number
  p2Age?: number
  /** The ages the 65+ and senior deductions read, where they differ from p1Age/p2Age: a single filer is read from the
   *  first slot, so a widowed Person 2 sits there, while contribution limits still need each person's own age. */
  p1DeductionAge?: number
  p2DeductionAge?: number
  p1RSUIncome?: number
  p2RSUIncome?: number
  /** This year's deductible Traditional IRA contribution — reduces federal AGI the same
   *  way the 401k/HSA pre-tax terms below do. */
  p1TradIraDeductible?: number
  p2TradIraDeductible?: number
  /** This year's actual employee-elective HSA contribution after hsaContributionSplit's
   *  IRS-limit clamp (src/calc/hsa.ts) — the portion of I.p1HSAEmployee that really landed
   *  pre-tax, not the raw (possibly over-limit) request. Sized from the inputs
   *  (sizeContributions) when no ctx is supplied, like the IRA and 457(b) fields here. */
  p1HSADeductible?: number
  p2HSADeductible?: number
  /** This year's actual 457(b) elective deferral, a separate pre-tax deduction from the 401(k) one. */
  p1457bDeductible?: number
  p2457bDeductible?: number
  /** This year's Schedule C net profit (after business expenses, before self-employment tax). It is ordinary income
   *  and carries self-employment tax (calcSETax), never the W-2 FICA formula. */
  p1NetSEEarnings?: number
  p2NetSEEarnings?: number
  /** This year's actual Solo 401(k) + SEP-IRA + SIMPLE IRA contributions (all three are
   *  fully pre-tax, no basis concept) — reduces federal AGI the same way
   *  p1TradIraDeductible/p1HSADeductible/p1457bDeductible do. */
  p1SelfEmployedDeductible?: number
  p2SelfEmployedDeductible?: number
}

function gatedCurrentSalary(age: number, retireAge: number, breakStartAge: number, breakEndAge: number, breakIncome: number, salary: number): number {
  if (isRetiredAt(age, retireAge)) return 0
  if (isOnBreakAt(age, breakStartAge, breakEndAge)) return breakIncome || 0
  return salary || 0
}

/**
 * Retirement/break-aware fallback for each person's current salary — 0 once retired,
 * break income during an active career break, else the raw plan-static salary. Shared by
 * grossIncome's ctx-less fallback and calcCashFlow, so a retired or on-break person's
 * salary is computed identically everywhere it's used without an explicit ctx.
 */
export function currentGatedSalaries(I: CalcInputs): { p1: number; p2: number } {
  return {
    p1: gatedCurrentSalary(I.p1Age || 0, I.p1RetireAge, breakStartOf(I, 'p1'), I.p1BreakEndAge, I.p1BreakIncome || 0, I.p1Salary || 0),
    p2: gatedCurrentSalary(I.p2Age || 0, I.p2RetireAge, breakStartOf(I, 'p2'), I.p2BreakEndAge, I.p2BreakIncome || 0, I.p2Salary || 0),
  }
}

/**
 * Household gross pre-tax earned income (salary * (1 + bonus) + active RSU vest), per
 * person. Falls back to current plan-static inputs when ctx doesn't supply a field, same
 * pattern as calcEffectiveTaxRate — pass ctx to price a specific projection year instead
 * of the plan's starting salaries and current-age RSU total.
 */
export function grossIncome(I: CalcInputs, ctx?: EarningsContext): { p1: number; p2: number } {
  const p2on         = I.p2Enabled !== 0
  const gatedSalaries = currentGatedSalaries(I)
  const p1Sal  = ctx?.p1Salary ?? gatedSalaries.p1
  const p2Sal  = p2on ? (ctx?.p2Salary ?? gatedSalaries.p2) : 0
  const rsu    = currentRSUIncome(I)
  const p1RSU  = ctx?.p1RSUIncome ?? rsu.p1
  const p2RSU  = ctx?.p2RSUIncome ?? rsu.p2
  return {
    p1: p1Sal * (1 + (I.p1Bonus || 0)) + p1RSU,
    p2: p2on ? p2Sal * (1 + (I.p2Bonus || 0)) + p2RSU : 0,
  }
}

/**
 * Computes a blended effective rate for pre-retirement earned income.
 * inflationFactor: (1 + inflation)^yearOffset for bracket indexing. Pass 1 for current year.
 */
export function calcEffectiveTaxRate(I: CalcInputs, inflationFactor = 1, ctx?: EarningsContext): number {
  return calcEffectiveTaxRateParts(I, inflationFactor, ctx).total
}

/**
 * Same blended rate split into its state share and the federal + FICA remainder.
 * `nonState` is computed directly rather than as total - state, which isn't float-exact.
 */
export function calcEffectiveTaxRateParts(I: CalcInputs, inflationFactor = 1, ctx?: EarningsContext): TaxRateParts {
  const p2on    = I.p2Enabled !== 0
  const gated   = currentGatedSalaries(I)
  const p1Sal   = ctx?.p1Salary ?? gated.p1
  const p2Sal   = p2on ? (ctx?.p2Salary ?? gated.p2) : 0
  const p1Age   = ctx?.p1Age ?? I.p1Age
  const p2Age   = ctx?.p2Age ?? I.p2Age
  // RSU vest income is additive here only — it never touches p1Sal/p2Sal above, so it
  // affects bracket/FICA sizing but not the 401k/HSA pre-tax deduction estimate below,
  // which is derived from p1Sal/p2Sal alone. Falls back to the current-age RSU total,
  // same as every other field here, so calcEffectiveTaxRate(I) with no ctx stays correct.
  const { p1: p1Gross, p2: p2Gross } = grossIncome(I, ctx)
  // Schedule C net profit is ordinary income and carries self-employment tax (calcSETax), not the W-2 FICA formula,
  // so it stays out of p1Gross/p2Gross, which feed calcFICA. The no-ctx fallback reads it off the inputs, 0 once retired.
  const p1SE = Math.max(0, ctx?.p1NetSEEarnings ?? (isRetiredAt(p1Age || 0, I.p1RetireAge) ? 0 : I.p1NetSEEarnings || 0))
  const p2SE = p2on ? Math.max(0, ctx?.p2NetSEEarnings ?? (isRetiredAt(p2Age || 0, I.p2RetireAge) ? 0 : I.p2NetSEEarnings || 0)) : 0
  const householdGross = p1Gross + p2Gross + p1SE + p2SE
  if (householdGross <= 0) return { ...ZERO_PARTS }
  const wageBase = I.ssWageBase || SS_WAGE_BASE
  const uf = ctx?.unindexedThresholdFactor ?? 1
  const se1 = calcSETax(p1SE, p1Gross, wageBase, uf)
  const se2 = calcSETax(p2SE, p2Gross, wageBase, uf)
  const seAddl = additionalMedicareOnSE({ p1: se1.seTax > 0 ? se1.netEarnings : 0, p2: se2.seTax > 0 ? se2.netEarnings : 0 }, { p1: p1Gross, p2: p2Gross }, I.filingStatus || 'mfj', uf)
  const p1Comp = Math.max(0, p1SE - se1.deduction)
  const p2Comp = Math.max(0, p2SE - se2.deduction)

  // Contributions the caller did not size for this year are sized here from the inputs, by the same rules.
  const p1Working = p1Gross + p1SE > 0 || !isRetiredAt(p1Age || 0, I.p1RetireAge)
  const p2Working = p2on && (p2Gross + p2SE > 0 || !isRetiredAt(p2Age || 0, I.p2RetireAge))
  const sized = sizeContributions(I, {
    p1: { age: p1Age || 0, working: p1Working, salary: p1Sal, pay: p1Gross, seComp: p1Comp },
    p2: { age: p2Age || 0, working: p2Working, salary: p2Sal, pay: p2Gross, seComp: p2Comp },
  }, p2on)
  const p1401kDeferral = sized.p1.c401k
  const p2401kDeferral = sized.p2.c401k
  // No-ctx fallback for the Solo 401(k)/SEP-IRA/SIMPLE IRA deductible contributions —
  // same pattern as p1HSADeductible ?? (I.p1HSAEmployee || 0) above: when no ctx is
  // supplied, estimate the same formulas projection.ts/cashflow.ts compute from FireInputs
  // directly (passing this person's own W-2 401(k) deferral as alreadyDeferredElsewhere,
  // for the same §402(g) combined-limit reason projection.ts's own fix threads p1c401
  // through), so an SE household's tax-rate estimate isn't silently missing this deduction.
  const p1SelfEmployedDeductibleFallback = p1SE > 0
    ? soloIfElected('p1', p1Age, p1Comp, I, p1401kDeferral).contribution
      + sepIfElected('p1', p1Comp, I)
      + Math.min(I.p1SimpleContrib || 0, effSimpleLimit(p1Age, I), se1.netEarnings)
      + simpleEmployerIfElected('p1', se1.netEarnings, Math.min(I.p1SimpleContrib || 0, effSimpleLimit(p1Age, I), se1.netEarnings), I)
    : 0
  const p2SelfEmployedDeductibleFallback = p2SE > 0
    ? soloIfElected('p2', p2Age, p2Comp, I, p2401kDeferral).contribution
      + sepIfElected('p2', p2Comp, I)
      + Math.min(I.p2SimpleContrib || 0, effSimpleLimit(p2Age, I), se2.netEarnings)
      + simpleEmployerIfElected('p2', se2.netEarnings, Math.min(I.p2SimpleContrib || 0, effSimpleLimit(p2Age, I), se2.netEarnings), I)
    : 0
  const p1SEDeductible = ctx?.p1SelfEmployedDeductible ?? p1SelfEmployedDeductibleFallback
  const p2SEDeductible = ctx?.p2SelfEmployedDeductible ?? p2SelfEmployedDeductibleFallback
  const p1PreTax = p1401kDeferral + (ctx?.p1HSADeductible ?? sized.p1.hsaDeductible) + (ctx?.p1TradIraDeductible ?? sized.p1.tradIra.deductible)
    + (ctx?.p1457bDeductible ?? sized.p1.c457b) + p1SEDeductible
  const p2PreTax = p2401kDeferral + (ctx?.p2HSADeductible ?? sized.p2.hsaDeductible) + (ctx?.p2TradIraDeductible ?? sized.p2.tradIra.deductible)
    + (ctx?.p2457bDeductible ?? sized.p2.c457b) + p2SEDeductible
  const federalAGI = householdGross - p1PreTax - p2PreTax - se1.deduction - se2.deduction
  const qbi = Math.max(0, p1SE - se1.deduction - p1SEDeductible) + Math.max(0, p2SE - se2.deduction - p2SEDeductible)

  const federalTax = calcFederalIncomeTaxWithQbi(federalAGI, I.filingStatus || 'mfj', inflationFactor, withAgedDeductions(I, ctx?.p1DeductionAge ?? p1Age, ctx?.p2DeductionAge ?? p2Age, { year: ctx?.year, unindexedThresholdFactor: ctx?.unindexedThresholdFactor }), qbi).tax
  const figures    = stateFigures(I)
  const stateTax   = figures
    ? calcStateIncomeTax(federalAGI, I.filingStatus || 'mfj', figures, I)
    : Math.max(0, federalAGI) * (I.stateTaxRate || 0)
  const fica       = calcFICA(p1Gross, p2Gross, I.ssWageBase || undefined, I.filingStatus || 'mfj', ctx?.unindexedThresholdFactor)

  const payroll = fica.total + se1.seTax + se2.seTax + seAddl

  return {
    total: (federalTax + stateTax + payroll) / householdGross,
    state: stateTax / householdGross,
    nonState: (federalTax + payroll) / householdGross,
    sePayroll: (se1.seTax + se2.seTax + seAddl) / householdGross,
  }
}

/**
 * Sets both derived rates from one parts call, so a caller can't inject `effectiveTaxRate`
 * and forget `effectiveNonStateTaxRate` (fire.ts would then tax SS at 0 in an exempt state).
 */
export function withDerivedTaxRates<T extends CalcInputs>(I: T, inflationFactor = 1, ctx?: EarningsContext): T {
  const parts = calcEffectiveTaxRateParts(I, inflationFactor, ctx)
  return { ...I, effectiveTaxRate: parts.total, effectiveNonStateTaxRate: parts.nonState }
}

/**
 * Computes effective ordinary income tax rate for retirement draws in a given projection year.
 * Uses grossNeed (pre-tax draw required) as the taxable income base.
 */
export function calcRetirementTaxRate(
  grossNeed: number,
  filingStatus: string,
  stateTaxRate: number,
  inflationFactor = 1,
  inputs?: CalcInputs,
): number {
  if (grossNeed <= 0) return 0
  const federalTax = calcFederalIncomeTax(grossNeed, filingStatus, inflationFactor, inputs)
  const stateTax   = grossNeed * stateTaxRate
  return (federalTax + stateTax) / grossNeed
}

/** `ages` (the two people's ages in the year being priced, with that year) turns on the §63(f)
 *  additional standard deduction and the senior deduction for the federal part; without it the
 *  plain deduction applies. */
export function calcRetirementTaxRateParts(
  grossNeed: number,
  I: CalcInputs,
  inflationFactor = 1,
  ages?: { p1Age: number; p2Age: number; year?: number; unindexedThresholdFactor?: number },
): TaxRateParts {
  if (grossNeed <= 0) return { ...ZERO_PARTS }
  const filingStatus = I.filingStatus || 'mfj'
  const figures = stateFigures(I)
  const federalTax = calcFederalIncomeTax(grossNeed, filingStatus, inflationFactor, ages ? withAgedDeductions(I, ages.p1Age, ages.p2Age, ages) : I)
  if (!figures) {
    const stateRate = I.stateTaxRate || 0
    return {
      total: (federalTax + grossNeed * stateRate) / grossNeed,
      state: stateRate,
      nonState: federalTax / grossNeed,
    }
  }
  const stateTax = calcStateIncomeTax(grossNeed, filingStatus, figures, I, ages && { income: grossNeed, ages: [ages.p1Age, ages.p2Age] })
  return {
    total: (federalTax + stateTax) / grossNeed,
    state: stateTax / grossNeed,
    nonState: federalTax / grossNeed,
  }
}
