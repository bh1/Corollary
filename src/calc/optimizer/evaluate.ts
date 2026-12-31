import { calcProjection } from '../projection.js'
import { monteCarloFrom, monteCarloRateFrom, monteCarloSetupFrom } from '../montecarlo.js'
import { seppIsOn } from '../tax.js'
import { afterTaxWealth, strategyOutcome, type StrategyOutcome } from '../strategies.js'
import { applyCandidate, type Candidate } from './space.js'
import { EARLY_WITHDRAWAL_AGE, MC_DEFAULT_ITERATIONS, MC_DEFAULT_SEED } from '../../constants/financial.js'
import type { FireInputs, MonteCarloMode, ProjectionRow } from '../../types/index.js'

/** The Strategy table's default heirs' rate on pre-tax money left at the end. */
export const DEFAULT_HEIR_RATE = 0.22
/** Below this a year's shortfall is rounding, not unfunded spending. */
const UNFUNDED_FLOOR = 1

export interface EvaluateOptions {
  /** The Monte Carlo mode of the plan's Returns model. The caller maps the model (Show both runs on Assumed and says so). */
  mode: MonteCarloMode
  paths?: number
  seed?: number
  heirRate?: number
  /** Run the full simulation, not the rate-only one, so the result also carries the worst-decile ending balance. The
   *  rate is the same either way (same draws, same rigid path). */
  full?: boolean
}

export type SeppBreach = 'capped' | 'excess'

export interface Evaluation {
  candidate: Candidate
  /** The plan as evaluated: what Apply reproduces. */
  inputs: FireInputs
  rows: ProjectionRow[]
  /** Rigid Plan Success Rate (taxes on the average-return path; the spending rule is not applied). Null with nothing to simulate. */
  rate: number | null
  /** The 10th-percentile ending balance across the simulated paths; null unless `full` was asked for. */
  p10End: number | null
  /** P1's age from which the 10th-percentile path stays empty: when the money runs out in the worst decile of markets.
   *  Null when it ends with money left, or `full` was not asked for. */
  p10Age: number | null
  outcome: StrategyOutcome
  afterTaxWealth: number
  /** P1's age in each year the accounts could not cover the year's spending and taxes. */
  unfundedAges: number[]
  /** A year went unfunded while someone had retired and someone had not yet claimed Social Security: the bridge a late claim
   *  stretches. The search rejects such a candidate unless it is the current plan, which it labels. */
  unfundedBridge: boolean
  /** How the candidate's 72(t) series would break in real life: its account ran dry inside the window, or it paid out more
   *  than the series in a window year. Null with no series or an intact one. */
  seppBreach: SeppBreach | null
}

function seppBreachOf(I: FireInputs, rows: readonly ProjectionRow[]): SeppBreach | null {
  if (!seppIsOn(I) || !(I.sepp72tAnnualAmount > 0)) return null
  const owner = I.sepp72tPerson === 'p2' && I.p2Enabled !== 0 ? 'p2' : 'p1'
  const end = Math.max(EARLY_WITHDRAWAL_AGE, I.sepp72tStartAge + 5)
  // Death ends a series without breaking it, and the owner's balances roll to the survivor, so the window stops there.
  const deathAt = rows.findIndex(r => r.deceased === owner)
  const window = (deathAt < 0 ? rows : rows.slice(0, deathAt)).filter(r => {
    const age = owner === 'p2' ? r.p2age : r.p1age
    return age >= I.sepp72tStartAge && age < end
  })
  const balance = (r: ProjectionRow): number =>
    I.sepp72tSourceKind === 'tradIra' ? (owner === 'p2' ? r.p2TradIra : r.p1TradIra) : (owner === 'p2' ? r.p2k401 : r.p1k401)
  if (window.some(r => balance(r) <= UNFUNDED_FLOOR)) return 'capped'
  if (window.some(r => (r.seppExcess ?? 0) > UNFUNDED_FLOOR)) return 'excess'
  return null
}

/**
 * One candidate's score, from a single projection: the rigid Monte Carlo rate (a setup built from that same projection, a
 * fixed seed so every candidate sees the same draws), the lifetime outcome and after-tax wealth, the unfunded years and
 * whether a 72(t) series would break.
 */
export function evaluateCandidate(I: FireInputs, candidate: Candidate, opts: EvaluateOptions): Evaluation {
  const inputs = applyCandidate(I, candidate.set)
  const rows = calcProjection(inputs)
  const setup = monteCarloSetupFrom(inputs, rows)
  const paths = opts.paths ?? MC_DEFAULT_ITERATIONS
  const seed = opts.seed ?? MC_DEFAULT_SEED
  const mc = setup && opts.full ? monteCarloFrom(inputs, setup, paths, seed, opts.mode) : null
  const rate = !setup ? null : mc ? mc.successRate : monteCarloRateFrom(setup, paths, seed, opts.mode)
  const p10End = mc ? mc.bands.p10[mc.bands.p10.length - 1] ?? 0 : null
  // Paths can refill after a shortfall (Social Security, a windfall), so "runs out" is the first year after which the
  // band stays empty, and only when it ends empty.
  let p10Age: number | null = null
  if (mc && (p10End ?? 0) <= 0) {
    let last = -1
    mc.bands.p10.forEach((v, i) => { if (v > 0) last = i })
    p10Age = mc.rows[last + 1]?.p1age ?? null
  }
  const outcome = strategyOutcome(rows)
  const p2on = inputs.p2Enabled !== 0
  const unfunded = rows.filter(r => (r.unfunded ?? 0) > UNFUNDED_FLOOR)
  const unfundedBridge = unfunded.some(r => {
    const p1Alive = r.deceased !== 'p1'
    const p2Alive = p2on && r.deceased !== 'p2'
    const retired = (p1Alive && r.p1ret) || (p2Alive && r.p2ret)
    const waiting = (p1Alive && inputs.p1SS > 0 && r.p1age < inputs.p1SSAge) || (p2Alive && inputs.p2SS > 0 && r.p2age < inputs.p2SSAge)
    return retired && waiting
  })
  return {
    candidate, inputs, rows, rate, p10End, p10Age, outcome,
    afterTaxWealth: afterTaxWealth(outcome, opts.heirRate ?? DEFAULT_HEIR_RATE),
    unfundedAges: unfunded.map(r => r.p1age),
    unfundedBridge,
    seppBreach: seppBreachOf(inputs, rows),
  }
}
