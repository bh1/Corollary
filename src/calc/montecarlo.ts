import { calcProjection } from './projection.js'
import { realRet } from './fire.js'
import { SPEND_RULES, selectedSpendRuleId, splitDraw, type SpendRule, type SpendRuleId } from './spending.js'
import { potAt, potTotal, walkPot } from './pot.js'
import type { CalcInputs, MonteCarloResult, MonteCarloMode, ProjectionRow } from '../types/index.js'
import { MC_DEFAULT_ITERATIONS, MC_DEFAULT_SEED, MC_CHUNKS, MC_BOOTSTRAP_BLOCK_LENGTH, DEFAULT_STD_DEV } from '../constants/financial.js'
import { SHILLER_ANNUAL_REAL_RETURNS } from '../data/shillerAnnualRealReturns.js'

// mulberry32 — a small, seedable PRNG. Math.random() cannot be seeded, so two runs of the
// same plan disagreed and a scenario comparison could not attribute a difference in
// survival rate to the inputs rather than to the draw.
function mulberry32(seed: number): () => number {
  let a = seed >>> 0
  return () => {
    a = (a + 0x6D2B79F5) >>> 0
    let t = Math.imul(a ^ (a >>> 15), 1 | a)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

// Marsaglia polar method (Box-Muller variant)
function makeRandNorm(rand: () => number): (mean: number, std: number) => number {
  return (mean, std) => {
    let u: number, v: number, s: number
    do { u = rand() * 2 - 1; v = rand() * 2 - 1; s = u * u + v * v } while (s >= 1 || s === 0)
    return mean + std * u * Math.sqrt(-2 * Math.log(s) / s)
  }
}

// Everything the simulation needs that does not depend on the draws. Null when there is nothing
// to simulate (no retirement row, or a retired household with no portfolio). Exported for callers that replay the
// same draws under other rules or candidates (spending rules, the plan optimizer).
export function monteCarloSetup(I: CalcInputs) {
  return monteCarloSetupFrom(I, calcProjection(I))
}

/** `monteCarloSetup` on a projection the caller already has for `I` (the plan optimizer scores every measure off one projection). */
export function monteCarloSetupFrom(I: CalcInputs, proj: readonly ProjectionRow[]) {
  // >= , not === : an already-retired household's projection starts AFTER retirement (its
  // first row's p1age is already past p1RetireAge), so an exact-match search never finds a
  // row and this returned null for anyone already retired. >= finds the same row === would
  // have for a not-yet-retired household (ages increment by exactly 1 per row, so the first
  // row clearing the bar is the same row that would have matched exactly) and correctly
  // falls back to row 0 (today) for an already-retired one.
  const retIdx = proj.findIndex(r => r.p1age >= I.p1RetireAge)
  // A retired household with nothing invested has nothing to simulate. A pot that empties before retirement is still
  // simulated: the rows carry the unfunded draws, so the paths fail and the rate reads near 0% instead of no result.
  if (retIdx < 0 || (retIdx === 0 && proj[0].combined <= 0)) return null

  // Each partner's own years-remaining, from THEIR OWN age at the simulation's start row —
  // not one shared duration measured only in P1's years, which understates how long the
  // simulation needs to run whenever P2 is younger than P1 (the same total life-expectancy
  // year count, applied as "years past P1's retirement," ends the simulation before a
  // younger P2 reaches their own life expectancy — the age gap itself was never subtracted
  // out). p2on gates P2 out entirely for a single-filer household, so a stale/irrelevant
  // p2LifeExp can't extend the simulation either.
  const p2on = I.p2Enabled !== 0
  const p1YearsNeeded = Math.max(1, (I.p1LifeExp || 90) - proj[retIdx].p1age)
  const p2YearsNeeded = p2on ? Math.max(1, (I.p2LifeExp || 90) - proj[retIdx].p2age) : 0
  // Through the life-expectancy year itself: the projection (and its death logic) treats someone as alive that whole
  // year, so the simulation needs one more row than the years between retirement and that age.
  const retDuration = Math.max(p1YearsNeeded, p2YearsNeeded) + 1
  const rows        = proj.slice(retIdx, retIdx + retDuration)
  // The pre-draw, pre-growth balance for rows[0] — one row earlier than the retirement-start
  // row itself — so the Monte Carlo loop below can randomize that first retirement year's own
  // draw+growth too, instead of treating it as fixed at the deterministic projection's single
  // (average-return) outcome for it, the year sequence-of-returns risk matters most for. An
  // already-retired household (retIdx === 0) has no earlier row to reference — today's actual
  // balance is a real, already-realized fact, not a future uncertain outcome to randomize, so
  // it stays the fixed starting point and randomization begins with next year instead (see
  // startLoopAt below).
  const start       = potAt(proj[Math.max(0, retIdx - 1)])
  const startVal    = potTotal(start)
  const startLoopAt = retIdx > 0 ? 0 : 1
  // Each year's mean return is the projection's own for that year: the accumulation rate until both
  // partners have retired, the retirement rate after. Staggered retirements otherwise start the
  // simulation behind the projection it replays.
  const rr       = realRet(I, 'retire')
  const rrAccum  = realRet(I, 'accum')
  const rowRr    = rows.map(r => r.bothRet ? rr : rrAccum)
  const std      = I.returnStdDev ?? DEFAULT_STD_DEV

  const draws  = rows.map(r => splitDraw(r))
  const cashFirst = rows.map(r => r.downPaymentCash ?? 0)
  // "Success" means finishing at or above this, not merely above zero. 0 (the default)
  // reproduces the old "any money left" definition.
  const bequestTarget = I.bequestTarget || 0
  const settledIdx = Math.max(0, rows.findIndex(r => r.bothRet))
  const settled = { yearIdx: settledIdx, portfolio: settledIdx > 0 ? rows[settledIdx - 1].combined : startVal }
  return { rows, start, startVal, startLoopAt, cashFirst, rowRr, std, draws, bequestTarget, settled, inputs: I }
}

export type MonteCarloSetup = NonNullable<ReturnType<typeof monteCarloSetup>>

/** The retirement-years projection rows a Monte Carlo result is laid over, without the simulation. */
export function monteCarloRows(I: CalcInputs): ProjectionRow[] | null {
  return monteCarloSetup(I)?.rows ?? null
}

/** The summary a cache can hold: the result without its rows, which `monteCarloRows` rebuilds. */
export type MonteCarloSummary = Omit<MonteCarloResult, 'rows'>

/** One chunk's raw paths. A run is MC_CHUNKS of these, merged by mergeMonteCarlo. Each year's
 *  balances are sorted ascending, so the merge only has to pick percentiles out of sorted lists. */
export interface MonteCarloChunk {
  results: Float64Array[]
  cutYears: number[]
  survived: number
  flexSurvived: number
  /** Each year's lifestyle spend on the spending-rule path, sorted ascending like `results`. */
  spend: Float64Array[]
  /** Per path: lifestyle spend summed over retirement, and its lowest year as a multiple of the plan's. */
  lifetimeSpend: number[]
  worstMult: number[]
}

// Each chunk draws from its own stream so chunks can run in separate workers; the merge is the
// same whether they ran in parallel or one after another, so the result never depends on which.
const chunkSeed = (seed: number, chunk: number): number => (seed + chunk * 0x9E3779B9) >>> 0
const chunkSize = (N: number, chunk: number): number =>
  Math.floor(N / MC_CHUNKS) + (chunk < N % MC_CHUNKS ? 1 : 0)

export function runMonteCarloChunk(
  I: CalcInputs,
  N = MC_DEFAULT_ITERATIONS,
  seed = MC_DEFAULT_SEED,
  mode: MonteCarloMode = 'normal',
  chunk = 0,
  prepared?: MonteCarloSetup | null,
): MonteCarloChunk | null {
  const setup = prepared === undefined ? monteCarloSetup(I) : prepared
  return setup && simulateChunk(setup, N, seed, mode, chunk, true)
}

// `full` false is the rate-only run: the same draws and the same rigid-plan path, so `survived`
// is identical, but it skips the per-year records and the guardrail walk nothing else reads.
function simulateChunk<S>(
  setup: MonteCarloSetup,
  N: number,
  seed: number,
  mode: MonteCarloMode,
  chunk: number,
  full: boolean,
  rule: SpendRule<S> = SPEND_RULES[selectedSpendRuleId(setup.inputs)] as SpendRule<S>,
): MonteCarloChunk {
  const { rows, start, startVal, startLoopAt, cashFirst, rowRr, std, draws, bequestTarget, settled } = setup
  const ruleSetup = { draws, startPortfolio: startVal, inputs: setup.inputs, rowRr, bequestTarget, settled }
  const rand     = mulberry32(chunkSeed(seed, chunk))
  const randNorm = makeRandNorm(rand)
  const histLen  = SHILLER_ANNUAL_REAL_RETURNS.length

  const paths = chunkSize(N, chunk)
  const results = Array.from({ length: full ? rows.length : 0 }, () => new Float64Array(paths))
  const spend = Array.from({ length: full ? rows.length : 0 }, () => new Float64Array(paths))
  const lifetimeSpend: number[] = []
  const worstMult: number[] = []
  const cutYears: number[] = []
  let survived = 0
  let flexSurvived = 0

  for (let s = 0; s < paths; s++) {
    const port = { ...start }      // rigid plan: spend exactly what the projection says
    const flexPort = { ...start }  // same path, but the spending rule flexes the discretionary part
    // A year the pot cannot cover fails the path for good: later surpluses (Social Security above spending, a windfall,
    // a home sale) refill the pot, but the shortfall year was still unfunded. The $1 slack absorbs cent rounding between
    // the projection's rows and this rebuilt pot, so a projection that spends exactly to $0 is not failed on rounding.
    let short = false
    let flexShort = false
    let ruleState = full ? rule.init(ruleSetup) : (undefined as S)
    let cuts = 0
    let lifetime = 0
    let worst = Infinity
    // Only pushed here (un-randomized) for the already-retired case, where rows[0] is
    // today's already-realized balance, not a future year to simulate — see startVal/
    // startLoopAt above. Otherwise the loop below pushes results[0] itself, on its first
    // (i === 0) iteration, same as every other simulated year.
    if (full && startLoopAt > 0) {
      results[0][s] = startVal
      spend[0][s] = draws[0].discretionary
      lifetime += draws[0].discretionary
      if (draws[0].discretionary > 0) worst = 1
    }
    // Historical mode draws contiguous MC_BOOTSTRAP_BLOCK_LENGTH-year blocks from real
    // Shiller S&P 500 real-return history instead of independent normal draws, preserving
    // the multi-year autocorrelation a purely i.i.d. draw can't (a real bear market spans
    // several years in a row, not one bad year in isolation). blockPos starts past the
    // block length so the first simulated year draws a fresh block.
    let blockStart = 0
    let blockPos = MC_BOOTSTRAP_BLOCK_LENGTH
    for (let i = startLoopAt; i < rows.length; i++) {
      // One return draw feeds both portfolios, so the gap between them isolates the
      // spending rule instead of the luck of two different paths.
      let growth: number
      if (mode === 'historicalBlock') {
        if (blockPos >= MC_BOOTSTRAP_BLOCK_LENGTH) {
          blockStart = Math.floor(rand() * histLen)
          blockPos = 0
        }
        // Circular: a block starting near the end of the series wraps to the beginning
        // rather than being discarded, so the tail years aren't systematically under-sampled.
        growth = 1 + SHILLER_ANNUAL_REAL_RETURNS[(blockStart + blockPos) % histLen]
        blockPos++
      } else {
        growth = 1 + randNorm(rowRr[i], std)
      }

      if (walkPot(port, draws[i].total, growth, cashFirst[i])) short = true
      if (!full) continue
      results[i][s] = potTotal(port)

      const out = rule.step(ruleState, { yearIdx: i, portfolio: potTotal(flexPort), cash: flexPort.cash, plannedDraw: draws[i] })
      if (out.cut) cuts++
      const lifestyle = draws[i].discretionary * out.mult
      spend[i][s] = lifestyle
      lifetime += lifestyle
      if (draws[i].discretionary > 0 && out.mult < worst) worst = out.mult
      ruleState = out.state
      if (walkPot(flexPort, out.draw, growth, cashFirst[i])) flexShort = true
    }
    if (!short && potTotal(port) > bequestTarget) survived++
    if (!flexShort && potTotal(flexPort) > bequestTarget) flexSurvived++
    if (full) {
      cutYears.push(cuts)
      lifetimeSpend.push(lifetime)
      worstMult.push(worst === Infinity ? 1 : worst)
    }
  }

  // Sorted here, in the worker, so the merge on the main thread is a linear walk, not a sort.
  results.forEach(r => r.sort())
  spend.forEach(r => r.sort())
  return { results, cutYears, survived, flexSurvived, spend, lifetimeSpend, worstMult }
}

// The values at the given ascending ranks of the union of several sorted lists, by walking the
// merge only as far as the highest rank.
function valuesAtRanks(lists: readonly Float64Array[], ranks: readonly number[]): number[] {
  const heads = lists.map(() => 0)
  const out: number[] = []
  const last = ranks[ranks.length - 1]
  let t = 0
  for (let count = 0; count <= last; count++) {
    let best = -1
    for (let k = 0; k < lists.length; k++) {
      if (heads[k] < lists[k].length && (best < 0 || lists[k][heads[k]] < lists[best][heads[best]])) best = k
    }
    if (best < 0) break
    const v = lists[best][heads[best]++]
    while (t < ranks.length && ranks[t] === count) out[t++] = v
  }
  return ranks.map((_, i) => out[i] || 0)
}

/** Merges a full set of chunks (in chunk order) into the summary; null when there was nothing to simulate. */
export function mergeMonteCarlo(
  I: CalcInputs,
  N: number,
  mode: MonteCarloMode,
  chunks: readonly (MonteCarloChunk | null)[],
  prepared?: MonteCarloSetup | null,
): MonteCarloResult | null {
  const setup = prepared === undefined ? monteCarloSetup(I) : prepared
  if (!setup || chunks.some(c => c === null)) return null
  const parts = chunks as readonly MonteCarloChunk[]
  const { rows, startVal } = setup

  const cutYears = parts.flatMap(c => c.cutYears).sort((a, b) => a - b)
  const medianCutYears = cutYears[Math.floor(N / 2)] ?? 0

  const bands: MonteCarloResult['bands'] = { p10: [], p25: [], p50: [], p75: [], p90: [] }
  const spendBands: MonteCarloResult['spendBands'] = { p10: [], p50: [], p90: [] }
  const ranks = [0.10, 0.25, 0.50, 0.75, 0.90].map(p => Math.min(Math.floor(N * p), N - 1))
  const spendRanks = [ranks[0], ranks[2], ranks[4]]
  for (let i = 0; i < rows.length; i++) {
    const [p10, p25, p50, p75, p90] = valuesAtRanks(parts.map(c => c.results[i]), ranks)
    bands.p10.push(p10)
    bands.p25.push(p25)
    bands.p50.push(p50)
    bands.p75.push(p75)
    bands.p90.push(p90)
    const [s10, s50, s90] = valuesAtRanks(parts.map(c => c.spend[i]), spendRanks)
    spendBands.p10.push(s10)
    spendBands.p50.push(s50)
    spendBands.p90.push(s90)
  }
  const lifetime = parts.flatMap(c => c.lifetimeSpend).sort((a, b) => a - b)
  const worst = parts.flatMap(c => c.worstMult).sort((a, b) => a - b)

  return {
    rows, bands, startVal, mode,
    successRate: parts.reduce((n, c) => n + c.survived, 0) / N,
    flexSuccessRate: parts.reduce((n, c) => n + c.flexSurvived, 0) / N,
    medianCutYears,
    spendRule: selectedSpendRuleId(I),
    spendBands,
    medianLifetimeSpend: lifetime[Math.floor(N / 2)] ?? 0,
    p10LifetimeSpend: lifetime[ranks[0]] ?? 0,
    medianWorstYearMult: worst[Math.floor(N / 2)] ?? 1,
  }
}

export function calcMonteCarlo(
  I: CalcInputs,
  N = MC_DEFAULT_ITERATIONS,
  seed = MC_DEFAULT_SEED,
  mode: MonteCarloMode = 'normal',
): MonteCarloResult | null {
  // One projection for all chunks and the merge: the earliest-age search calls this per candidate age.
  return monteCarloFrom(I, monteCarloSetup(I), N, seed, mode)
}

/** `calcMonteCarlo` on a prepared setup (null when there is nothing to simulate). */
export function monteCarloFrom(
  I: CalcInputs,
  setup: MonteCarloSetup | null,
  N = MC_DEFAULT_ITERATIONS,
  seed = MC_DEFAULT_SEED,
  mode: MonteCarloMode = 'normal',
): MonteCarloResult | null {
  const chunks = Array.from({ length: MC_CHUNKS }, (_, c) => runMonteCarloChunk(I, N, seed, mode, c, setup))
  return mergeMonteCarlo(I, N, mode, chunks, setup)
}

/** `calcMonteCarlo(...)?.successRate` without the bands, rows, guardrail walk or per-year records.
 *  The earliest-age search needs only the rate, at every candidate age. */
export function calcMonteCarloRate(
  I: CalcInputs,
  N = MC_DEFAULT_ITERATIONS,
  seed = MC_DEFAULT_SEED,
  mode: MonteCarloMode = 'normal',
): number | null {
  const setup = monteCarloSetup(I)
  if (!setup) return null
  return monteCarloRateFrom(setup, N, seed, mode)
}

/** The rigid Plan Success Rate on a prepared setup: the same rate-only run `calcMonteCarloRate` makes. */
export function monteCarloRateFrom(
  setup: MonteCarloSetup,
  N = MC_DEFAULT_ITERATIONS,
  seed = MC_DEFAULT_SEED,
  mode: MonteCarloMode = 'normal',
): number {
  let survived = 0
  for (let c = 0; c < MC_CHUNKS; c++) survived += simulateChunk(setup, N, seed, mode, c, false).survived
  return survived / N
}

export interface RulePathRow { year: number; p1age: number; portfolio: number; change: number; lifestyle: number; mult: number }

/**
 * A spending rule walked down the average-return path: the simulation's own rows, draws and horizon, with every year
 * growing at its expected return and the rule's flexed draw coming out, as one Monte Carlo path would with no volatility.
 * `startRate` is the withdrawal rate Vanguard dynamic aims at. Empty with nothing to simulate.
 */
export function spendRulePath(I: CalcInputs, rule: SpendRuleId): { rows: RulePathRow[]; startRate: number } {
  const setup = monteCarloSetup(I)
  if (!setup) return { rows: [], startRate: 0 }
  const { rows, draws, rowRr, start, startVal, startLoopAt, cashFirst, bequestTarget, settled } = setup
  const impl = SPEND_RULES[rule]
  let state = impl.init({ draws, startPortfolio: startVal, inputs: I, rowRr, bequestTarget, settled })
  const port = { ...start }
  let prev = 1
  const out: RulePathRow[] = []
  for (let i = 0; i < rows.length; i++) {
    let mult = 1
    let draw = draws[i].total
    if (i >= startLoopAt) {
      const step = impl.step(state, { yearIdx: i, portfolio: potTotal(port), cash: port.cash, plannedDraw: draws[i] })
      state = step.state
      mult = step.mult
      draw = step.draw
    }
    out.push({ year: rows[i].year, p1age: rows[i].p1age, portfolio: potTotal(port), change: mult / prev - 1, lifestyle: draws[i].discretionary * mult, mult })
    prev = mult
    // An already-retired plan's first row is today's balance, not a year to simulate (as in simulateChunk).
    if (i >= startLoopAt) walkPot(port, draw, 1 + rowRr[i], cashFirst[i])
  }
  const sd = draws[settled.yearIdx]?.total ?? 0
  return { rows: out, startRate: sd > 0 && settled.portfolio > 0 ? sd / settled.portfolio : (I.swr || 0) }
}
