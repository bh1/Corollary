import type { FireInputs, ProjectionRow } from '../types/index.js'
import { STD_DEDUCTION_HOH, STD_DEDUCTION_MFJ, STD_DEDUCTION_SINGLE } from '../constants/financial.js'
import { withAgedDeductions } from './tax.js'
import { rothConverters, rothFillTarget } from './roth.js'
import { yearOf } from '../utils/calendar.js'
import { fmtK } from '../format/index.js'

/** Which federal bracket a "fill the bracket" strategy converts up to. */
export type FilledBracket = 12 | 22 | 24

const BRACKET_INDEX: Record<FilledBracket, number> = { 12: 1, 22: 2, 24: 3 }

/** Bracket thresholds are the taxable-income tops of the 10%, 12%, 22%, 24%, 32%, 35% bands, in that order. */
function bracketTops(I: FireInputs): readonly number[] {
  const status = I.filingStatus || 'mfj'
  return (status === 'hoh' ? I.taxBracketsHoH : status === 'single' ? I.taxBracketsSingle : I.taxBracketsMFJ) ?? []
}

function standardDeduction(I: Parameters<typeof withAgedDeductions>[0]): number {
  const status = I.filingStatus || 'mfj'
  return status === 'hoh'
    ? (I.stdDeductionHoH ?? STD_DEDUCTION_HOH)
    : status === 'single'
      ? (I.stdDeductionSingle ?? STD_DEDUCTION_SINGLE)
      : (I.stdDeductionMFJ ?? STD_DEDUCTION_MFJ)
}

/** The people converting, each with their window; with nobody converting, one empty window so callers still have something to read. */
const windowsOf = (I: FireInputs) => {
  const list = rothConverters(I)
  return list.length > 0 ? list : [{ person: 'p1' as const, startAge: 0, endAge: 0, amount: 0 }]
}

/**
 * The ordinary-income ceiling that fills a federal bracket: the top of the bracket (taxable income) plus the standard
 * deduction the household has when the conversion window opens, including the extra deduction for age 65 and over. The
 * fill target compares against income before the deduction, so this is the figure to enter. It is one number for the
 * whole window, so it drifts from the true bracket if the deduction changes during it (a spouse turning 65 mid-window).
 */
export function bracketCeiling(I: FireInputs, bracket: FilledBracket): number {
  const top = bracketTops(I)[BRACKET_INDEX[bracket]]
  if (top === undefined) return 0
  const yearsToStart = Math.max(0, Math.min(...windowsOf(I).map(c => c.startAge - ((c.person === 'p2' ? I.p2Age : I.p1Age) || 0))))
  const p1AtStart = (I.p1Age || 0) + yearsToStart
  const p2AtStart = (I.p2Age || 0) + yearsToStart
  const withAged = withAgedDeductions(I, p1AtStart, I.p2Enabled !== 0 ? p2AtStart : 0, { year: yearOf(I) + yearsToStart })
  return Math.round(top + standardDeduction(withAged))
}

export type StrategyId = 'current' | 'none' | 'bracket12' | 'bracket22' | 'bracket24' | 'irmaa' | 'standard' | 'acaRoth' | 'acaTaxable' | 'pretaxFirst'

export interface StrategyVariant {
  id: StrategyId
  label: string
  /** The plain-words rule, shown under the label. */
  detail: string
  /** The plan with this strategy's conversion inputs; everything else is the live plan. */
  inputs: FireInputs
  /** Exactly the inputs this strategy sets, which "Use this" writes to the plan. */
  set: Partial<Pick<FireInputs, 'rothMode' | 'p1RothConvertOn' | 'p2RothConvertOn' | 'p1RothConvertAmt' | 'p2RothConvertAmt' | 'rothConvertFillTarget' | 'rothConvertIrmaaCap' | 'acaTaxFreeFirst' | 'retirementPretaxFirst'>>
}

export type StrategyGuard = 'noWindow' | 'noPretax'

/** A conversion window needs someone converting, with an age range that opens before it closes and a pre-tax 401(k), the only account the ladder draws on. */
export function strategyGuard(I: FireInputs): StrategyGuard | null {
  const open = rothConverters(I).filter(c => c.endAge > c.startAge)
  if (open.length === 0) return 'noWindow'
  const pretax = open.reduce((s, c) => s + (I[`${c.person}Trad401kBalance`] || 0), 0)
  return pretax > 0 ? null : 'noPretax'
}

const fmtDollars = (n: number): string => `$${Math.round(n).toLocaleString('en-US')}`

/** The conversion strategy the plan already has, named the way the user set it. */
function currentLabel(I: FireInputs): { label: string; detail: string; converts: boolean } {
  const fill = rothFillTarget(I)
  const fixed = rothConverters(I).reduce((sum, c) => sum + c.amount, 0)
  if (fill > 0) {
    const capped = I.rothConvertIrmaaCap === 1
    return { label: `Fill to ${fmtDollars(fill)} of income${capped ? ', under the first IRMAA tier' : ''}`, detail: 'fill-to-target, as set in Inputs', converts: true }
  }
  if (fixed > 0) return { label: `Fixed ${fmtDollars(fixed)} / yr`, detail: 'a fixed amount each year, as set in Inputs', converts: true }
  return { label: 'No conversions', detail: 'as set in Inputs', converts: false }
}

const NO_CONVERSION = { p1RothConvertOn: 0, p2RothConvertOn: 0 } as const

/** The IRMAA cap only differs from the plain 24% fill when the older partner reaches 63 inside the window (an age whose income sets a premium two years on). */
function irmaaCanBind(I: FireInputs): boolean {
  const yearsToLastConversion = Math.max(0, ...windowsOf(I).map(c => c.endAge - 1 - ((c.person === 'p2' ? I.p2Age : I.p1Age) || 0)))
  const oldest = Math.max(I.p1Age || 0, I.p2Enabled !== 0 ? I.p2Age || 0 : 0) + yearsToLastConversion
  return oldest + 2 >= 65
}

/**
 * The menu of strategies to compare, for the plan's own conversion window and owner: the plan as it stands first, then
 * no conversions, then fill the 12%, 22% and 24% brackets, then the 24% bracket again with the IRMAA cap on (only when the
 * window reaches an age that sets a Medicare premium). Every fill strategy already stops at the 400% FPL ACA cliff in
 * a year someone is on a marketplace plan (the fill search enforces it whenever a benchmark premium is on file), so the
 * cliff is not a strategy of its own. A plan with no window or no pre-tax money has nothing to compare, so the list is empty.
 */
export function rothStrategyVariants(I: FireInputs): StrategyVariant[] {
  if (strategyGuard(I) !== null) return []
  const current = currentLabel(I)
  const out: StrategyVariant[] = [{ id: 'current', label: current.label, detail: current.detail, inputs: I, set: {} }]
  const make = (id: StrategyId, label: string, detail: string, set: StrategyVariant['set']): StrategyVariant =>
    ({ id, label, detail, set, inputs: { ...I, ...set } })
  const aca = (I.benchmarkPremium || 0) > 0 ? ', never past the ACA cliff' : ''
  if (current.converts) out.push(make('none', 'No conversions', 'the baseline', { ...NO_CONVERSION }))
  for (const bracket of [12, 22, 24] as const) {
    const ceiling = bracketCeiling(I, bracket)
    // A bracket the plan already fills is the plan's own row, so it is not listed twice.
    if (ceiling <= 0 || (rothFillTarget(I) === ceiling && I.rothConvertIrmaaCap !== 1)) continue
    out.push(make(`bracket${bracket}` as StrategyId, `Fill the ${bracket}% bracket`, `ordinary income up to ${fmtDollars(ceiling)}${aca}`, { rothMode: 'fill', rothConvertFillTarget: ceiling, rothConvertIrmaaCap: 0 }))
  }
  const top = bracketCeiling(I, 24)
  if (top > 0 && irmaaCanBind(I) && !(rothFillTarget(I) === top && I.rothConvertIrmaaCap === 1)) {
    out.push(make('irmaa', 'Fill the 24% bracket, under the first IRMAA tier', `ordinary income up to ${fmtDollars(top)}, and under the tier once someone is 63 or older${aca}`, { rothMode: 'fill', rothConvertFillTarget: top, rothConvertIrmaaCap: 1 }))
  }
  return out
}

/** The plan's draw order, named the way a person would. */
export function drawOrderLabel(I: FireInputs): string {
  const aca = I.acaTaxFreeFirst === 1 ? 'ACA years: Roth first' : I.acaTaxFreeFirst === 2 ? 'ACA years: taxable, then Roth' : null
  const pretax = I.retirementPretaxFirst === 1
  if (aca) return pretax ? `${aca}; otherwise pre-tax first` : aca
  return pretax ? 'Pre-tax accounts first' : 'Standard order (taxable first)'
}

/**
 * The withdrawal orders to compare: the plan as it stands, the standard order (taxable, then 457(b), pre-tax, Roth, HSA),
 * the two ACA-year orders (only while a benchmark premium is on file, since otherwise they never apply) and pre-tax first.
 * Each sets both order inputs, so applying one clears the other. An order the plan already uses is not listed twice.
 */
export function drawOrderVariants(I: FireInputs): StrategyVariant[] {
  const current: StrategyVariant = { id: 'current', label: drawOrderLabel(I), detail: 'as set in Inputs', inputs: I, set: {} }
  const make = (id: StrategyId, label: string, detail: string, set: { acaTaxFreeFirst: 0 | 1 | 2; retirementPretaxFirst: 0 | 1 }): StrategyVariant => ({ id, label, detail, set, inputs: { ...I, ...set } })
  const candidates = [
    make('standard', 'Standard order', 'taxable, then 457(b), pre-tax, Roth, HSA', { acaTaxFreeFirst: 0, retirementPretaxFirst: 0 }),
    ...((I.benchmarkPremium || 0) > 0
      ? [
        make('acaRoth', 'ACA years: Roth first', 'Roth before everything in a year the credit is reachable; standard otherwise', { acaTaxFreeFirst: 1, retirementPretaxFirst: 0 }),
        make('acaTaxable', 'ACA years: taxable, then Roth', 'taxable then Roth before pre-tax in a year the credit is reachable; standard otherwise', { acaTaxFreeFirst: 2, retirementPretaxFirst: 0 }),
      ]
      : []),
    make('pretaxFirst', 'Pre-tax accounts first', 'every 401(k), IRA and 457(b), then taxable, then Roth, then HSA', { acaTaxFreeFirst: 0, retirementPretaxFirst: 1 }),
  ]
  const sameAsCurrent = (v: StrategyVariant): boolean =>
    (v.set.acaTaxFreeFirst ?? 0) === (I.acaTaxFreeFirst || 0) && (v.set.retirementPretaxFirst ?? 0) === (I.retirementPretaxFirst || 0)
  return [current, ...candidates.filter(v => !sameAsCurrent(v))]
}

const PRETAX_KEYS = ['k401', 'TradIra', '457b', 'Solo401k', 'SepIra', 'SimpleIra'] as const

/** The traditional balances in one row, which heirs owe tax on and a pre-tax-first order draws down. */
export function pretaxBalanceOf(row: ProjectionRow): number {
  return PRETAX_KEYS.reduce((s, k) => s + (row[`p1${k}`] ?? 0) + (row[`p2${k}`] ?? 0), 0)
}

export interface StrategyOutcome {
  /** Total moved into Roth over the window. */
  converted: number
  /** Withdrawal-phase taxes: income, capital gains, Social Security, NIIT, conversion and state tax. No wage tax or FICA. */
  lifetimeTaxes: number
  /** ACA and Medicare costs including the IRMAA surcharge. */
  lifetimeHealthcare: number
  /** The 10% early-withdrawal penalty and any other penalty the projection charged. */
  penalties: number
  /** Traditional money still unspent when the projection ends, which heirs owe tax on. */
  pretaxLeft: number
  endingBalance: number
  /** The first partner's age in the last row. */
  endAge: number
}

/** The same lifetime figures the Compare tab shows (kept in step by a test), plus what each strategy leaves behind. */
export function strategyOutcome(proj: readonly ProjectionRow[]): StrategyOutcome {
  const last = proj[proj.length - 1]
  const pretax = last ? pretaxBalanceOf(last) : 0
  return {
    converted: proj.reduce((s, r) => s + r.rothConvAmt, 0),
    lifetimeTaxes: proj.reduce((s, r) => s + r.ordinaryTax + r.ltcgTax + r.ssTax + r.niit + r.convTaxCost + (r.iraConvTaxCost ?? 0) + r.addlStateTax, 0),
    lifetimeHealthcare: proj.reduce((s, r) => s + r.totalHC, 0),
    penalties: proj.reduce((s, r) => s + r.earlyWithdrawalPenalty, 0),
    pretaxLeft: pretax,
    endingBalance: last?.combined ?? 0,
    endAge: last?.p1age ?? 0,
  }
}

/** What heirs keep: pre-tax money counts net of the heirs' tax rate, everything else in full. */
export function afterTaxWealth(o: Pick<StrategyOutcome, 'endingBalance' | 'pretaxLeft'>, heirRate: number): number {
  return o.endingBalance - Math.max(0, heirRate) * o.pretaxLeft
}

export interface ScoredStrategy {
  id: StrategyId
  label: string
  outcome: StrategyOutcome
  /** Plan success, or null while it has not run. */
  success: number | null
}

/** A lead smaller than this is a tie: 1% of the figure or $1,000, whichever is larger. */
export const dollarMargin = (v: number): number => Math.max(1000, Math.abs(v) * 0.01)
/** Success rates within two points are noise at the default number of paths. */
export const SUCCESS_MARGIN = 0.02

/**
 * The index of the best value in a column, or null when it does not clearly lead: fewer than two values are ready, or
 * the lead over the runner-up is inside the margin, which is how the table avoids calling a tie.
 */
export function columnLeader(values: readonly (number | null)[], direction: 'higher' | 'lower', margin: (best: number) => number): number | null {
  const ready = values.flatMap((v, i) => (v === null ? [] : [{ v, i }]))
  if (ready.length < 2) return null
  ready.sort((a, b) => (direction === 'higher' ? b.v - a.v : a.v - b.v))
  const [best, next] = ready as [{ v: number; i: number }, { v: number; i: number }]
  return Math.abs(best.v - next.v) >= margin(best.v) ? best.i : null
}

/** The id with the most after-tax wealth, or null when the top two are within the margin. */
export function wealthLeader(rows: readonly ScoredStrategy[], heirRate: number): StrategyId | null {
  if (rows.length === 0) return null
  const ranked = [...rows].sort((a, b) => afterTaxWealth(b.outcome, heirRate) - afterTaxWealth(a.outcome, heirRate))
  const top = ranked[0] as ScoredStrategy
  const next = ranked[1]
  if (!next) return top.id
  const lead = afterTaxWealth(top.outcome, heirRate) - afterTaxWealth(next.outcome, heirRate)
  return lead >= dollarMargin(afterTaxWealth(top.outcome, heirRate)) ? top.id : null
}

/**
 * One sentence, or null. It names a strategy only when it clearly leads on after-tax wealth over both the plan as it
 * stands and the no-conversion baseline, and does not lower plan success. It waits for every success rate, and adds the
 * heirs'-rate sensitivity when a different strategy leads at 12% or 32%.
 */
export function strategyVerdict(rows: readonly ScoredStrategy[], heirRate: number): string | null {
  if (rows.length < 2 || rows.some(r => r.success === null)) return null
  const current = rows.find(r => r.id === 'current')
  if (!current) return null
  const leaderId = wealthLeader(rows, heirRate)
  if (leaderId === null || leaderId === 'current') return null
  const leader = rows.find(r => r.id === leaderId) as ScoredStrategy
  const baseline = rows.find(r => r.id === 'none')
  const wealth = afterTaxWealth(leader.outcome, heirRate)
  const over = (r: ScoredStrategy): boolean => wealth - afterTaxWealth(r.outcome, heirRate) >= dollarMargin(wealth)
  const keepsSuccess = (r: ScoredStrategy): boolean => (leader.success ?? 0) >= (r.success ?? 0) - SUCCESS_MARGIN
  if (!over(current) || !keepsSuccess(current)) return null
  if (baseline && (!over(baseline) || !keepsSuccess(baseline))) return null
  const gain = wealth - afterTaxWealth(current.outcome, heirRate)
  const healthcare = leader.outcome.lifetimeHealthcare - current.outcome.lifetimeHealthcare
  const hc = Math.abs(healthcare) >= 1000 ? `, with healthcare ${healthcare > 0 ? 'up' : 'down'} ${fmtK(Math.abs(healthcare))} (IRMAA and ACA)` : ''
  let text = `${leader.label} ends with the most after-tax wealth (${fmtK(wealth)}, +${fmtK(gain)} over your plan)${hc}.`
  const shifts = [0.12, 0.32]
    .map(rate => ({ rate, id: wealthLeader(rows, rate) }))
    .filter(s => s.id !== null && s.id !== leaderId)
  if (shifts.length > 0) {
    const s = shifts[0] as { rate: number; id: StrategyId }
    const other = rows.find(r => r.id === s.id) as ScoredStrategy
    text += ` At a ${Math.round(s.rate * 100)}% heirs' rate, ${other.label.toLowerCase()} leads instead.`
  }
  return text
}
