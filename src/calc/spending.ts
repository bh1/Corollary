import type { CalcInputs, FireInputs } from '../types/index.js'
import {
  SWR_DEFAULT,
  GUARD_FLOOR_DEFAULT,
  GUARD_CEILING_DEFAULT,
  GK_SPEND_CUT,
  GK_SPEND_RAISE,
  GK_MIN_SPEND_MULTIPLE,
  GK_MAX_SPEND_MULTIPLE,
  VANGUARD_RAISE_CAP_DEFAULT,
  VANGUARD_CUT_CAP_DEFAULT,
} from '../constants/financial.js'

export type GuardrailSignal = 'cut' | 'raise' | 'hold'

export interface GuardrailBands {
  initialRate: number
  lower: number
  upper: number
}

/**
 * Guyton-Klinger bands expressed as withdrawal rates. Thresholds are multiples of the rate
 * the plan actually starts retirement at, not of the headline SWR.
 */
export function guardrailBands(
  initialSpend: number,
  initialPortfolio: number,
  I: CalcInputs,
): GuardrailBands {
  const initialRate = initialPortfolio > 0
    ? initialSpend / initialPortfolio
    : (I.swr || SWR_DEFAULT)
  return {
    initialRate,
    lower: initialRate * (I.guardFloor || GUARD_FLOOR_DEFAULT),
    upper: initialRate * (I.guardCeiling || GUARD_CEILING_DEFAULT),
  }
}

/**
 * One year of the guardrail rule. Adjustments carry forward — the rule steps spending by
 * ±10% rather than snapping to the floor or ceiling, so `factor` is meant to be multiplied
 * into a running multiplier when the flexed amount changes year to year. An empty portfolio has
 * no withdrawal rate to compare, so spending holds.
 */
export function guardrailStep(
  spend: number,
  portfolio: number,
  bands: GuardrailBands,
): { spend: number; factor: number; signal: GuardrailSignal } {
  if (portfolio <= 0) return { spend, factor: 1, signal: 'hold' }
  const rate = spend / portfolio
  if (rate > bands.upper) return { spend: spend * GK_SPEND_CUT, factor: GK_SPEND_CUT, signal: 'cut' }
  if (rate < bands.lower) return { spend: spend * GK_SPEND_RAISE, factor: GK_SPEND_RAISE, signal: 'raise' }
  return { spend, factor: 1, signal: 'hold' }
}

/**
 * Guardrail adjustments compound, so a long enough run of cuts would drive real spending
 * toward zero and make any plan survive. Cumulative adjustment is bounded in both
 * directions; the floor is what keeps the flexible success rate meaningful.
 */
export function clampSpendMultiplier(multiple: number): number {
  return Math.min(GK_MAX_SPEND_MULTIPLE, Math.max(GK_MIN_SPEND_MULTIPLE, multiple))
}

export interface DrawSplit {
  /** The whole portfolio draw for the year, as the deterministic projection computed it. */
  total: number
  /** Lifestyle spend — the only component a spending rule may flex. */
  discretionary: number
}

/**
 * Separates the lifestyle spend inside a projection row from the rest of the draw.
 * Flexing the whole draw would model a retiree negotiating their Medicare premium down,
 * or their memory-care bill; healthcare, home carrying costs, long-term care and taxes
 * all have to stay put.
 *
 * Note `discretionary` can exceed `total` — once Social Security covers most of the need,
 * the portfolio draw is smaller than the lifestyle spend it helps fund. That is why
 * flexedDraw works in dollars rather than scaling a share of the draw.
 */
export function splitDraw(
  row: { netDraw: number; mcFlow?: number; grossNeed: number; totalHC: number; annualHousingCost: number; ltcCost?: number },
): DrawSplit {
  return {
    // The year's whole net flow out of the portfolio when the projection recorded it: spending
    // after income, plus the taxes, penalties and premiums settled from the portfolio, less any
    // deposits, home-sale proceeds or windfalls. A negative total is a net inflow.
    total: row.mcFlow !== undefined ? -row.mcFlow : row.netDraw,
    discretionary: Math.max(0, row.grossNeed - row.totalHC - row.annualHousingCost - (row.ltcCost || 0)),
  }
}

/**
 * The portfolio draw once a spending multiple is applied. A dollar less of lifestyle
 * spending is a dollar less drawn, until the draw is exhausted.
 */
export function flexedDraw(split: DrawSplit, multiple: number): number {
  if (split.total < 0) return split.total
  return Math.max(0, split.total - split.discretionary * (1 - multiple))
}

/** What a spending rule sees once, before the first simulated year. */
export interface SpendRuleSetup {
  /** The deterministic draw for each retirement year, as splitDraw gives it. */
  draws: readonly DrawSplit[]
  /** The portfolio the simulation starts from. */
  startPortfolio: number
  inputs: CalcInputs
  /** Each year's expected real return, the mean the simulation draws around. */
  rowRr: readonly number[]
  /** What a successful path must finish above. */
  bequestTarget: number
  /** The first year the whole household is retired: its index in `draws` and the projection's portfolio before that
   *  year's draw. A rule that keys off "the plan's withdrawal rate" reads it here, not from a first year a partner's
   *  salary or a one-off cost makes untypical. Absent, year 0 and the starting portfolio. */
  settled?: { yearIdx: number; portfolio: number }
}

/** One simulated year, before that year's draw comes out. */
export interface SpendRuleYear {
  yearIdx: number
  /** The flexed portfolio at the start of the year, cash included. */
  portfolio: number
  /** The cash in it, which earns nothing and is spent last. */
  cash?: number
  plannedDraw: DrawSplit
}

export interface SpendRuleOutcome<S> {
  /** The year's whole portfolio draw after the rule flexes lifestyle spending. */
  draw: number
  /** The multiple of the planned lifestyle spend the rule settled on this year. */
  mult: number
  state: S
  signal: GuardrailSignal
  /** True only when the rule actually lowered spending this year (a cut at the floor is not one). */
  cut: boolean
}

/**
 * A retirement spending rule, run once per simulated path: `init` once, then `step` each year.
 * State is a value the caller threads through, so one rule object serves every path and chunk.
 */
export interface SpendRule<S> {
  id: string
  init(setup: SpendRuleSetup): S
  step(state: S, year: SpendRuleYear): SpendRuleOutcome<S>
}

interface GuytonKlingerState {
  bands: GuardrailBands
  mult: number
}

/** Guyton-Klinger guardrails on the discretionary part of the draw, the rule the app has always used. */
export const GUYTON_KLINGER: SpendRule<GuytonKlingerState> = {
  id: 'guytonKlinger',
  init: ({ draws, startPortfolio, inputs }) => ({
    bands: guardrailBands(draws[0]?.discretionary ?? (inputs.annualSpend || 0), startPortfolio, inputs),
    mult: 1,
  }),
  step: (state, { portfolio, plannedDraw }) => {
    const step = guardrailStep(plannedDraw.discretionary * state.mult, portfolio, state.bands)
    const mult = clampSpendMultiplier(state.mult * step.factor)
    return {
      draw: flexedDraw(plannedDraw, mult),
      mult,
      state: { bands: state.bands, mult },
      signal: step.signal,
      cut: step.signal === 'cut' && mult < state.mult,
    }
  },
}

/** The planned draw as `fixed + mult × lifestyle`, the form the rules below solve in. */
const fixedPart = (d: DrawSplit): number => d.total - d.discretionary

/**
 * The draw at a lifestyle multiple, linear in the multiple even where it turns negative: in a year income covers more than
 * the plan spends, a raise spends some of that surplus instead of costing nothing. The rules below solve in this form, so
 * their draws must follow it. (Guyton-Klinger keeps `flexedDraw`, its long-standing arithmetic.)
 */
export const linearDraw = (d: DrawSplit, mult: number): number => d.total - d.discretionary * (1 - mult)

function outcome<S>(plannedDraw: DrawSplit, prev: number, mult: number, state: S): SpendRuleOutcome<S> {
  return {
    draw: linearDraw(plannedDraw, mult),
    mult,
    state,
    signal: mult < prev ? 'cut' : mult > prev ? 'raise' : 'hold',
    cut: mult < prev,
  }
}

interface AmortizationTable {
  /** Present value, at the start of year i, of every fixed part from year i to the plan end. */
  fixedPv: Float64Array
  /** The same for the planned lifestyle spend. */
  lifestylePv: Float64Array
  /** Discount from the end of the last year back to the start of year i. */
  endDiscount: Float64Array
}

const amortizationCache = new WeakMap<readonly DrawSplit[], Map<string, AmortizationTable>>()

function amortizationTable(setup: SpendRuleSetup): AmortizationTable {
  const { draws, rowRr, inputs } = setup
  const flat = inputs.abwReturn || 0
  const key = flat > 0 ? `flat:${flat}` : `rows:${rowRr.join(',')}`
  let byRate = amortizationCache.get(draws)
  if (!byRate) amortizationCache.set(draws, byRate = new Map())
  const hit = byRate.get(key)
  if (hit) return hit
  const n = draws.length
  const fixedPv = new Float64Array(n + 1)
  const lifestylePv = new Float64Array(n + 1)
  const endDiscount = new Float64Array(n + 1)
  endDiscount[n] = 1
  for (let i = n - 1; i >= 0; i--) {
    const g = 1 + (flat > 0 ? flat : (rowRr[i] ?? 0))
    fixedPv[i] = fixedPart(draws[i]) + fixedPv[i + 1] / g
    lifestylePv[i] = draws[i].discretionary + lifestylePv[i + 1] / g
    endDiscount[i] = endDiscount[i + 1] / g
  }
  const table = { fixedPv, lifestylePv, endDiscount }
  byRate.set(key, table)
  return table
}

interface AbwState {
  table: AmortizationTable
  target: number
  mult: number
}

/**
 * Amortization-based withdrawal: each year, re-solve for the lifestyle spend that would take today's portfolio down to
 * the bequest target by the plan end at the expected return, with the plan's fixed costs and later income (Social
 * Security, pensions, a home sale) counted in. With a constant draw, no income and no target this is the textbook
 * PMT(rate, years left, portfolio). Not VPW, which reads a published table.
 */
export const AMORTIZATION: SpendRule<AbwState> = {
  id: 'abw',
  init: (setup) => ({ table: amortizationTable(setup), target: setup.bequestTarget, mult: 1 }),
  step: (state, { yearIdx, portfolio, cash = 0, plannedDraw }) => {
    const { fixedPv, lifestylePv, endDiscount } = state.table
    // Cash is worth, today, what it will buy when it is finally spent: in the last year, or left at the end toward a target.
    const spentAt = state.target > 0 ? 1 : endDiscount[endDiscount.length - 2]
    const worth = portfolio - cash * (1 - endDiscount[yearIdx] / spentAt)
    const pv = lifestylePv[yearIdx]
    const solved = pv > 0
      ? (worth - fixedPv[yearIdx] - state.target * endDiscount[yearIdx]) / pv
      : state.mult
    const mult = clampSpendMultiplier(solved)
    return outcome(plannedDraw, state.mult, mult, { ...state, mult })
  },
}

/** A cap is a size of change: zero, a negative entry or a blank means the default; above 100% means 100%. */
export const vanguardCap = (v: number | undefined, fallback: number): number => (v && v > 0 ? Math.min(v, 1) : fallback)

interface VanguardState {
  rate: number
  raise: number
  cut: number
  mult: number
}

/**
 * Vanguard's dynamic spending rule: aim each year's draw at a fixed share of the portfolio (the share the plan starts
 * retirement at), but let real lifestyle spending rise at most `raise` and fall at most `cut` from the year before.
 */
export const VANGUARD_DYNAMIC: SpendRule<VanguardState> = {
  id: 'vanguard',
  init: ({ draws, startPortfolio, inputs, settled }) => {
    const draw = draws[settled?.yearIdx ?? 0]?.total ?? 0
    const portfolio = settled?.portfolio ?? startPortfolio
    return {
      rate: draw > 0 && portfolio > 0 ? draw / portfolio : (inputs.swr || SWR_DEFAULT),
      raise: vanguardCap(inputs.vanguardRaiseCap, VANGUARD_RAISE_CAP_DEFAULT),
      cut: vanguardCap(inputs.vanguardCutCap, VANGUARD_CUT_CAP_DEFAULT),
      mult: 1,
    }
  },
  step: (state, { portfolio, plannedDraw }) => {
    const aimed = plannedDraw.discretionary > 0
      ? (state.rate * portfolio - fixedPart(plannedDraw)) / plannedDraw.discretionary
      : state.mult
    const capped = Math.min(state.mult * (1 + state.raise), Math.max(state.mult * (1 - state.cut), aimed))
    const mult = clampSpendMultiplier(capped)
    return outcome(plannedDraw, state.mult, mult, { ...state, mult })
  },
}

export type SpendRuleId = FireInputs['spendRule']

export const SPEND_RULES: Record<SpendRuleId, SpendRule<unknown>> = {
  guytonKlinger: GUYTON_KLINGER as SpendRule<unknown>,
  abw: AMORTIZATION as SpendRule<unknown>,
  vanguard: VANGUARD_DYNAMIC as SpendRule<unknown>,
}

/** The rule the plan's flexible-spending results use; Guyton-Klinger until the rule choice ships. */
export function selectedSpendRuleId(I: Pick<CalcInputs, 'spendRule'>): SpendRuleId {
  return I.spendRule in SPEND_RULES ? I.spendRule : 'guytonKlinger'
}

/** How screens name each rule: `name` on its own, `short` after "with" ("89.7% with Vanguard dynamic"). */
export const SPEND_RULE_NAMES: Record<SpendRuleId, { name: string; short: string }> = {
  guytonKlinger: { name: 'Guardrails', short: 'guardrails' },
  abw: { name: 'Amortization (ABW)', short: 'amortization' },
  vanguard: { name: 'Vanguard dynamic', short: 'Vanguard dynamic' },
}

export const withSpendRule = (id: SpendRuleId | undefined): string => `with ${SPEND_RULE_NAMES[id ?? 'guytonKlinger'].short}`
