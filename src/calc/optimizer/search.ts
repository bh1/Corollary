import { earliestAgeProbes, earliestSearchHorizon } from '../analysis.js'
import { calcProjection, withScaledSpend } from '../projection.js'
import { rothConverters } from '../roth.js'
import { dollarMargin, SUCCESS_MARGIN, type StrategyOutcome } from '../strategies.js'
import { DEFAULT_HEIR_RATE, type EvaluateOptions } from './evaluate.js'
import {
  applyCandidate, drawOptions, retireAgeRange, retireSet, rothOptions, rothWindowOptions, ssOptions,
  type Candidate, type CandidateSet,
} from './space.js'
import {
  askScores, createMeter, runSteps, together,
  type HeadlineTask, type Meter, type OptimizeProgress, type OptimizerStage, type Problem, type Score, type Steps,
} from './tasks.js'
import { MC_DEFAULT_ITERATIONS, MC_DEFAULT_SEED, MC_OK_THRESHOLD } from '../../constants/financial.js'
import type { FireInputs } from '../../types/index.js'

/** The best candidate found at one retirement age and its success rate (the grid search supplies it). */
export interface BestAtAge { rate: number; candidate: Candidate }

export interface EarliestResult {
  /** P1's earliest retirement age whose best candidate reaches the threshold; null when none does by the horizon, or P1 has retired. */
  age: number | null
  rate: number | null
  winner: Candidate | null
  /** The best rate a year earlier and a year later: the bisection assumes the best rate rises with age, and these check it. */
  rateBefore: number | null
  rateAfter: number | null
  /** False when the check failed: a year earlier also clears the bar (the age walks down to the first that does not), or a
   *  year later falls below it. */
  monotone: boolean
}

/**
 * Objective 1: the earliest P1 retirement age at which the best candidate's success reaches `threshold`, found with the
 * same bisection as the Dashboard's earliest age (`bisectEarliestAge`), so with the current plan as the only candidate the
 * two agree exactly. `bestAt(age)` is the grid search at that age (candidates already carrying `retireSet(I, age)`).
 */
export function earliestRetirement(I: FireInputs, threshold: number, bestAt: (age: number) => BestAtAge): EarliestResult {
  return runSteps(I, earliestRetirementSteps(I, threshold, function* (age) { return bestAt(age) }))
}

export function* earliestRetirementSteps(I: FireInputs, threshold: number, bestAt: (age: number) => Steps<BestAtAge>): Steps<EarliestResult> {
  const none: EarliestResult = { age: null, rate: null, winner: null, rateBefore: null, rateAfter: null, monotone: true }
  if ((I.p1Age || 0) >= (I.p1RetireAge || 0)) return none
  const memo = new Map<number, BestAtAge>()
  const best = function* (age: number): Steps<BestAtAge> {
    let b = memo.get(age)
    if (!b) memo.set(age, (b = yield* bestAt(age)))
    return b
  }
  const probes = earliestAgeProbes(I, threshold)
  let probe = probes.next()
  while (!probe.done) probe = probes.next((yield* best(probe.value)).rate)
  const found = probe.value
  if (found === null) return none
  const startAge = Math.max(I.p1Age || 30, 1)
  const horizon = earliestSearchHorizon(I)
  const before = function* (a: number): Steps<number | null> { return a > startAge ? (yield* best(a - 1)).rate : null }
  const after = function* (a: number): Steps<number | null> { return a < horizon ? (yield* best(a + 1)).rate : null }
  let age = found
  let monotone = ((yield* after(age)) ?? threshold) >= threshold
  while (age > startAge && (yield* best(age - 1)).rate >= threshold) {
    age--
    monotone = false
  }
  const { rate, candidate } = yield* best(age)
  return { age, rate, winner: candidate, rateBefore: yield* before(age), rateAfter: yield* after(age), monotone }
}

/** The set that moves the plan's spending to `annualSpend`, spend phases scaled by the same ratio. */
export function spendSet(I: FireInputs, annualSpend: number): CandidateSet {
  const scaled = withScaledSpend(I, annualSpend)
  return { annualSpend: scaled.annualSpend, spendPhases: scaled.spendPhases }
}

export interface SpendResult {
  /** The highest real annual spending, in steps of `resolution`, at which the candidate's success still reaches the threshold. */
  spend: number
  rate: number
  candidate: Candidate
}

/** Highest annual spending in steps of `resolution` (as a multiple) whose rate reaches the threshold, or null when none does. */
function* bisectSpend(start: number, resolution: number, threshold: number, rateAt: (spend: number) => Steps<number>): Steps<{ spend: number; rate: number } | null> {
  const steps = (x: number) => Math.round(x / resolution)
  let lo = 0
  let hi = Math.max(1, steps(start))
  if ((yield* rateAt(hi * resolution)) >= threshold) {
    // Grow until a step fails; spending can't rise without bound, so cap the walk at 64× the plan's spending.
    lo = hi
    hi = lo * 2
    while ((yield* rateAt(hi * resolution)) >= threshold) {
      lo = hi
      if (hi >= 64 * Math.max(1, steps(start))) return { spend: hi * resolution, rate: yield* rateAt(hi * resolution) }
      hi *= 2
    }
  } else if ((yield* rateAt(0)) < threshold) {
    return null
  }
  while (hi - lo > 1) {
    const mid = Math.floor((lo + hi) / 2)
    if ((yield* rateAt(mid * resolution)) >= threshold) lo = mid
    else hi = mid
  }
  return { spend: lo * resolution, rate: yield* rateAt(lo * resolution) }
}

/** About how many trials one spending bisection takes from `start`, for the progress bar. */
export const spendTrials = (start: number): number => 2 + Math.ceil(Math.log2(Math.max(2, start / SPEND_RESOLUTION)))

/**
 * Objective 2: the most real annual spending a candidate can sustain at its retirement age with success at or above
 * `threshold`, by bisection on spending (`withScaledSpend`, so spend phases scale alike) in steps of `resolution`. Run on
 * the few best candidates the grid found at the plan's own spending; the winner is the highest spend (ties: higher rate,
 * then the earlier candidate). Null when no candidate reaches the threshold even at zero spending, or the plan has none.
 */
export function maxSpending(
  I: FireInputs, candidates: readonly Candidate[], threshold: number, opts: EvaluateOptions, resolution = SPEND_RESOLUTION,
): SpendResult | null {
  const rateOf = function* (c: Candidate): Steps<number> {
    return (yield* askScores([{ kind: 'score', set: c.set, opts }]))[0]!.rate ?? 0
  }
  const each = runSteps(I, together(candidates.map(c => sustainableSpend(I, c, threshold, I.annualSpend || 0, resolution, rateOf))))
  let best: SpendResult | null = null
  for (const found of each) {
    if (found && (!best || found.spend > best.spend || (found.spend === best.spend && found.rate > best.rate))) best = found
  }
  return best
}

/** Spending is searched in steps of this many dollars. */
export const SPEND_RESOLUTION = 500

/** One candidate's most sustainable spending, bisecting from `start` with `rateOf` scoring each trial (null: not scored, a failure). */
export function* sustainableSpend(
  I: FireInputs, candidate: Candidate, threshold: number, start: number, resolution: number, rateOf: (c: Candidate) => Steps<number | null>,
): Steps<SpendResult | null> {
  if ((I.annualSpend || 0) <= 0) return null
  const at = (spend: number): Candidate => ({ ...candidate, set: { ...candidate.set, ...spendSet(I, spend) } })
  const memo = new Map<number, number>()
  const rateAt = function* (spend: number): Steps<number> {
    let r = memo.get(spend)
    if (r === undefined) memo.set(spend, (r = (yield* rateOf(at(spend))) ?? -1))
    return r
  }
  const found = yield* bisectSpend(start, resolution, threshold, rateAt)
  return found && { spend: found.spend, rate: found.rate, candidate: at(found.spend) }
}

/** The most Monte Carlo evaluations one search runs before it stops and says the search was truncated. */
export const SEARCH_EVAL_CAP = 8000
/** How many of the best Social Security × draw order combinations at an age get the offset Roth windows and 72(t) SEPP tried. */
export const EXPAND_TOP = 3

export type { Problem } from './tasks.js'

export interface Scored {
  candidate: Candidate
  /** Rigid Plan Success Rate at the search's path count; 0 when there is nothing to simulate. */
  rate: number
  afterTaxWealth: number
  outcome: StrategyOutcome
  unfundedAges: number[]
  /** Cash still held at the end of a plan that left a year unfunded: it sat outside the draw order while spending went
   *  short, so it does not count as legacy. 0 when every year was funded. */
  undrawnCash: number
  /** After-tax wealth less that undrawn cash: what objective 3 maximizes. */
  legacyWealth: number
  problem: Problem | null
  /** The plan as entered, moved to the retirement age or spending being tried, if any: it wins a tie. */
  current: boolean
  /** Exactly the plan as entered, unmoved: the one candidate never rejected for a problem, only labelled with it. */
  asEntered: boolean
}

/** A candidate can win when it has no problem, or is exactly the plan as entered. */
export const eligible = (s: Scored): boolean => s.asEntered || s.problem === null

export interface SearchOptions extends EvaluateOptions {
  cap?: number
  /** How many leading pairs get the offset windows and 72(t) tried (default `EXPAND_TOP`). */
  expandTop?: number
  /** Also expand the pairs that leave the most after-tax wealth, not only the ones that succeed most often. */
  forLegacy?: boolean
  /** The run's success target, so the grid can aim its gain-harvesting twins at the candidates the objective will confirm. */
  threshold?: number
}

/** One optimizer run: the plan, how candidates are scored, and every candidate scored so far (each set is evaluated once). */
export interface Search {
  readonly I: FireInputs
  readonly opts: EvaluateOptions
  readonly cap: number
  readonly threshold: number
  readonly expandTop: number
  readonly forLegacy: boolean
  evaluated: number
  /** The cap stopped the search before every candidate it meant to try was scored. */
  truncated: boolean
  readonly scored: Map<string, Scored>
  /** Every result so far by candidate, including those of a rehearsal that the search has not counted yet. */
  readonly raw: Map<string, Score>
  readonly meter: Meter
  /** How many plans one retirement age took last time, to pace the progress bar on the next. */
  gridSize: number
}

export function createSearch(I: FireInputs, { cap = SEARCH_EVAL_CAP, threshold = MC_OK_THRESHOLD, expandTop = EXPAND_TOP, forLegacy = false, ...opts }: SearchOptions, meter: Meter = createMeter()): Search {
  return { I, opts, cap, threshold, expandTop, forLegacy, evaluated: 0, truncated: false, scored: new Map(), raw: new Map(), meter, gridSize: 0 }
}

/** The success a legacy candidate needs at the screening stage to be confirmed: the bar it must keep, less the noise margin. */
export const legacyScreenFloor = (threshold: number, currentRate: number): number =>
  Math.max(threshold, currentRate - SUCCESS_MARGIN) - SUCCESS_MARGIN

/** A candidate and its gain-harvesting twin take one slot (whichever the list ranks first), so near-copies never crowd
 *  distinct alternatives out of confirmation or the runner-up. */
function oneOfEachTwin<T extends Scored>(list: readonly T[]): T[] {
  const seen = new Set<string>()
  return list.filter(s => {
    const key = setKey({ ...s.candidate.set, gainHarvestOn: undefined })
    if (seen.has(key)) return false
    seen.add(key)
    return true
  })
}

const sameValue = (a: unknown, b: unknown): boolean =>
  a === b || (typeof a === 'object' && a !== null && JSON.stringify(a) === JSON.stringify(b))

/** The set without the inputs it leaves at the plan's own values, so two routes to the same plan are one candidate. */
export function normalizeSet(I: FireInputs, set: CandidateSet): CandidateSet {
  const out: Record<string, unknown> = {}
  for (const [k, v] of Object.entries(set)) if (!sameValue(v, I[k as keyof FireInputs])) out[k] = v
  return out as CandidateSet
}

const setKey = (set: CandidateSet): string =>
  JSON.stringify(Object.keys(set).sort().map(k => [k, set[k as keyof CandidateSet]]))

const EMPTY_KEY = setKey({})

interface Trial { candidate: Candidate; current: boolean }
/** Scores a batch of candidates, null for each one the cap leaves out. */
type Scorer = (trials: readonly Trial[]) => Steps<(Scored | null)[]>

const withKeys = (search: Search, trials: readonly Trial[]) => trials.map(t => {
  const set = normalizeSet(search.I, t.candidate.set)
  return { ...t, set, key: setKey(set) }
})
type Keyed = ReturnType<typeof withKeys>[number]

/** Scores each candidate once per distinct plan, counting them in the order given; null when the cap is spent (the plan as
 *  entered is always scored). Only what has no result yet is asked for. */
const scorer = (search: Search): Scorer => function* (trials) {
  const keyed = withKeys(search, trials)
  const fresh = new Map<string, Keyed>()
  for (const t of keyed) {
    if (search.scored.has(t.key) || fresh.has(t.key)) continue
    if (search.evaluated >= search.cap && !t.current) {
      search.truncated = true
      continue
    }
    search.evaluated++
    fresh.set(t.key, t)
  }
  yield* fetchRaw(search, [...fresh.values()])
  for (const { key, candidate, current } of fresh.values()) {
    search.scored.set(key, toScored(search.raw.get(key)!, candidate, current, key === EMPTY_KEY))
  }
  return keyed.map(t => search.scored.get(t.key) ?? null)
}

function* fetchRaw(search: Search, wanted: readonly Keyed[]): Steps<void> {
  const missing = [...new Map(wanted.filter(t => !search.raw.has(t.key)).map(t => [t.key, t.set]))]
  const scores = yield* askScores(missing.map(([, set]) => ({ kind: 'score', set, opts: search.opts, options: true })))
  missing.forEach(([key], i) => search.raw.set(key, scores[i]!))
}

/** Plans left under the cap for a rehearsal to be worth it: it may ask for a few plans the cap would then leave out. */
const REHEARSAL_ROOM = 1000

/**
 * Runs `parts` one after another, as the search counts them. When they can share the work, they are first rehearsed side by
 * side with a scorer that only collects results, so the counted pass finds every result ready. The rehearsal decides
 * nothing: the order, the count and the cap are the counted pass's own.
 */
function* rehearsed<T>(search: Search, parts: readonly ((score: Scorer) => Steps<T>)[]): Steps<T[]> {
  if (parts.length > 1 && search.cap - search.evaluated >= REHEARSAL_ROOM) {
    const collect: Scorer = function* (trials) {
      const keyed = withKeys(search, trials)
      yield* fetchRaw(search, keyed.filter(t => !search.scored.has(t.key)))
      return keyed.map(t => search.scored.get(t.key) ?? toScored(search.raw.get(t.key)!, t.candidate, t.current, t.key === EMPTY_KEY))
    }
    yield* together(parts.map(part => part(collect)))
  }
  const out: T[] = []
  for (const part of parts) out.push(yield* part(scorer(search)))
  return out
}

/** After-tax wealth less cash left undrawn while spending went short: objective 3's measure. */
export const legacyWealthOf = (score: Pick<Score, 'afterTaxWealth' | 'undrawnCash'>): number => score.afterTaxWealth - score.undrawnCash

/** The score keeps the candidate's full set (normalizing only keys the cache): the robustness shifts read the window and
 *  72(t) starts from it, even where they equal the plan's own. */
function toScored(s: Score, candidate: Candidate, current: boolean, asEntered: boolean): Scored {
  return {
    candidate, rate: s.rate ?? 0, afterTaxWealth: s.afterTaxWealth, outcome: s.outcome,
    unfundedAges: s.unfundedAges, undrawnCash: s.undrawnCash, legacyWealth: legacyWealthOf(s), problem: s.problem, current, asEntered,
  }
}

/** Best first: a candidate that can win, then higher success, then more after-tax wealth; otherwise the order tried. */
export const rankScored = (a: Scored, b: Scored): number =>
  Number(eligible(b)) - Number(eligible(a)) || b.rate - a.rate || b.afterTaxWealth - a.afterTaxWealth

/** Joins parts into one candidate: ids and sets merged, labelled by the parts that change something. */
function join(parts: readonly Candidate[]): Candidate {
  const changed = parts.filter(p => Object.keys(p.set).length > 0)
  return {
    id: parts.map(p => p.id).filter(Boolean).join('|'),
    label: changed.length ? changed.map(p => p.label).join('; ') : 'Current plan',
    set: Object.assign({}, ...parts.map(p => p.set)) as CandidateSet,
  }
}

function product(dims: readonly (readonly Candidate[])[]): Candidate[][] {
  let out: Candidate[][] = [[]]
  for (const d of dims) out = out.flatMap(o => d.map(x => [...o, x]))
  return out
}

/**
 * Every candidate the search scores at one P1 retirement age (`age`), or at the plan's own retirement ages (null), best
 * first. Stage 1 is exhaustive over Social Security claim ages × draw order × Roth strategy on the plan's own conversion
 * window; then the `EXPAND_TOP` best Social Security × draw order pairs also try every offset conversion window (with the
 * Roth strategies re-enumerated on it) and a 72(t) series, on the pair as it stands and on its best window. A search
 * for the most legacy expands the pairs that leave the most among those that could be confirmed as well, since they are
 * rarely the ones that succeed most often. The plan as entered at that age comes first and is always scored.
 */
export function gridAt(search: Search, age: number | null): Scored[] {
  return runSteps(search.I, gridSteps(search, age))
}

/** The stretch of the progress bar one grid covers. */
interface Pace { until: number; stage: OptimizerStage }
/** The share of a grid spent on its exhaustive part, until a finished grid gives the plan's own. */
const EXHAUSTIVE_SHARE = 0.7

function* gridSteps(search: Search, age: number | null, { until, stage }: Pace = { until: 1, stage: 'screening' }): Steps<Scored[]> {
  const { I, meter } = search
  const ageSet = age === null ? {} : retireSet(I, age)
  const base: Candidate = { id: age === null ? 'asEntered' : `retire${age}`, label: age === null ? 'Current plan' : `Retire at ${age}`, set: ageSet }
  const atAge = applyCandidate(I, ageSet)
  const ss = [ssOptions(I, 'p1'), ssOptions(I, 'p2')].map(o => (o.length ? o : [{ id: '', label: '', set: {} }]))
  const draws = drawOptions(I)
  const roths = rothOptions(atAge)
  const out = new Set<Scored>()
  const keep = (list: readonly (Scored | null)[]): (Scored | null)[] => {
    for (const s of list) if (s) out.add(s)
    return list as (Scored | null)[]
  }
  const trial = (parts: readonly Candidate[], current = false): Trial => ({ candidate: join(parts), current })
  const score = scorer(search)

  const pairs = product([ss[0]!, ss[1]!, draws])
  const exhaustive = 1 + pairs.length * roths.length
  const from = meter.share
  meter.span(from + (until - from) * (search.gridSize ? Math.min(1, exhaustive / search.gridSize) : EXHAUSTIVE_SHARE), exhaustive, stage, age)
  const [entered, ...scored] = keep(yield* score([trial([base], true), ...pairs.flatMap(pair => roths.map(roth => trial([base, ...pair, roth])))]))
  const floor = entered ? legacyScreenFloor(search.threshold, entered.rate) : 0
  const byLegacy = (a: Scored, b: Scored): number => b.legacyWealth - a.legacyWealth
  const couldLeaveMost = (s: Scored): boolean => eligible(s) && s.rate >= floor

  const pairBest: { parts: Candidate[]; best: Scored; richest: Scored | null }[] = []
  pairs.forEach((parts, i) => {
    let best: Scored | null = null
    let richest: Scored | null = null
    for (const s of scored.slice(i * roths.length, (i + 1) * roths.length)) {
      if (s && (!best || rankScored(s, best) < 0)) best = s
      if (s && couldLeaveMost(s) && (!richest || byLegacy(s, richest) < 0)) richest = s
    }
    if (best) pairBest.push({ parts, best, richest })
  })

  const freshWindows = rothConverters(I).length === 0
  const top = pairBest.filter(p => eligible(p.best)).sort((a, b) => rankScored(a.best, b.best)).slice(0, search.expandTop)
  const richest = !search.forLegacy ? [] : pairBest.filter(p => p.richest).sort((a, b) => byLegacy(a.richest!, b.richest!)).slice(0, search.expandTop)
  const expand = [...new Set([...top, ...richest])].map(({ parts, best }) => {
    const pairSet = join([base, ...parts]).set
    const pairPlan = applyCandidate(I, pairSet)
    const windowed = rothWindowOptions(pairPlan, calcProjection(pairPlan)).slice(1).flatMap(window =>
      // A window opened fresh has no amount of its own, so "as entered" would convert nothing: the plain pair already covers it.
      rothOptions(applyCandidate(I, { ...pairSet, ...window.set })).filter(r => !(freshWindows && r.id === 'roth:current'))
        .map(roth => trial([base, ...parts, window, roth])))
    const run = function* (score: Scorer): Steps<(Scored | null)[]> {
      const found = yield* score(windowed)
      const bestWindowed = found.reduce((b, s) => (s && (!b || rankScored(s, b) < 0) ? s : b), null)
      const sepps: Trial[] = []
      for (const from of bestWindowed ? [best, bestWindowed] : [best]) {
        for (const sepp of optionsOf(search, from).sepp) sepps.push(trial([from.candidate, sepp]))
      }
      return [...found, ...yield* score(sepps)]
    }
    return { run, size: windowed.length }
  })
  meter.span(until, expand.reduce((n, e) => n + e.size, 2 * EXPAND_TOP + 1), stage, age)
  for (const found of yield* rehearsed(search, expand.map(e => e.run))) keep(found)
  // Gain harvesting changes only taxes, so it is tried on the grid's leaders rather than across the whole grid: the best by
  // success, the best by legacy among those the legacy goal would confirm, and the plan as entered. Each leader's own
  // projection decides whether harvesting could act at all.
  const able = [...out].filter(eligible)
  const cur = [...out].find(s => s.current)
  const leaders = new Set([
    ...[...able].sort(rankScored).slice(0, EXPAND_TOP),
    ...able.filter(couldLeaveMost).sort(byLegacy).slice(0, EXPAND_TOP),
    ...(cur ? [cur] : []),
  ])
  keep(yield* score([...leaders].flatMap(from => optionsOf(search, from).harvest.map(harvest => trial([from.candidate, harvest])))))
  search.gridSize = out.size
  return [...out].sort(rankScored)
}

/** What a scored plan's own projection opens up for it: read back with its result, so it is not projected again. */
const optionsOf = (search: Search, s: Scored): Pick<Score, 'sepp' | 'harvest'> => search.raw.get(setKey(normalizeSet(search.I, s.candidate.set)))!

/** The grid's best candidate that can win at each age tried, for `earliestRetirement`. */
export function bestAt(search: Search): (age: number) => BestAtAge {
  return age => runSteps(search.I, bestAtSteps(search, age))
}

function* bestAtSteps(search: Search, age: number, pace?: Pace): Steps<BestAtAge> {
  const best = (yield* gridSteps(search, age, pace)).find(eligible)
  if (best) return { rate: best.rate, candidate: best.candidate }
  // Every candidate at this age has a problem (an unfunded year, a broken series), so the age fails like one below the bar.
  return { rate: 0, candidate: { id: `retire${age}`, label: `Retire at ${age}`, set: retireSet(search.I, age) } }
}

/** Stage 1 scores candidates at this many paths; the confirm stage reruns the best at `MC_DEFAULT_ITERATIONS`. */
export const STAGE1_PATHS = 1000
/** How many of stage 1's best candidates the confirm stage reruns (the plan as entered is always among them). */
export const CONFIRM_TOP = 5
/** The most the legacy goal confirms when its first `CONFIRM_TOP` all miss the success bar at the full path count. */
export const CONFIRM_MAX = 25

/** (1) earliest retirement age; (2) most sustainable spending at the plan's retirement ages; (3-lite) most after-tax wealth left
 *  at the plan's ages and spending, without giving up more than `SUCCESS_MARGIN` of success or falling below the threshold. */
export type Objective = 'earliest' | 'spend' | 'legacy'

export interface OptimizeOptions extends SearchOptions {
  objective: Objective
  /** The success rate a winner must reach (default 85%, the Dashboard's). */
  threshold?: number
  confirmPaths?: number
  /** The app version, for the reproducibility record (the engine cannot read it). */
  engineVersion?: string
}

/** A candidate rerun at the confirm stage's path count. */
export interface Confirmed extends Scored {
  /** The 10th-percentile ending balance. Near the success threshold it is $0 for nearly every candidate (a tenth of
   *  the paths fail), so the worst decile is shown, and ties broken, by `p10Age` too. */
  p10End: number
  /** When the money runs out in the worst decile of markets (P1's age); null when it lasts the whole plan. */
  p10Age: number | null
}

/** Better worst decile first: more money left at the end, then (when both run out) money that lasts longer. */
const byWorstDecile = (a: Confirmed, b: Confirmed): number =>
  b.p10End - a.p10End || (a.p10Age === b.p10Age ? 0 : a.p10Age === null ? -1 : b.p10Age === null ? 1 : b.p10Age - a.p10Age)

/** Why a confirmed candidate did not win: it has a problem, misses the success bar, is within the margin of the winner
 *  (which then won on the plan as entered or the worst-decile balance), or is clearly behind. */
export type LossReason = 'problem' | 'belowThreshold' | 'withinMargin' | 'behind'

/** Everything needed to replay a run: a screenshot of a result in a bug report can be reproduced from it. */
export interface ReproRecord {
  objective: Objective
  threshold: number
  seed: number
  mode: EvaluateOptions['mode']
  stage1Paths: number
  confirmPaths: number
  heirRate: number
  cap: number
  evaluated: number
  expandTop: number
  confirmTop: number
  spendResolution: number
  engineVersion: string | null
}

export interface OptimizeResult {
  objective: Objective
  /** The recommendation; the plan as entered when nothing beats it by the margin. Objective 2's carries the spending it sustains. */
  winner: Confirmed
  /** The plan as entered, confirmed (its rate is the Plan Success Rate). */
  current: Confirmed
  /** Something beats the plan as entered by the margin: an earlier age, or (objective 1) the same age with a success rate
   *  more than `SUCCESS_MARGIN` above the plan's own at that age; more spending or legacy by `dollarMargin`. */
  beatsCurrent: boolean
  runnerUp: Confirmed | null
  losers: { candidate: Confirmed; why: LossReason }[]
  earliest?: {
    /** The earliest P1 retirement age found; null when none reaches the threshold by the horizon or P1 has retired. */
    age: number | null
    /** The Dashboard headline's earliest age for the plan as entered, at the same paths and seed. */
    currentAge: number | null
    /** Stage 1's best rates a year before and after the screening age, and whether they rose with age. */
    rateBefore: number | null
    rateAfter: number | null
    monotone: boolean
  }
  spending?: { spend: number | null; currentSpend: number | null }
  legacy?: {
    /** After-tax wealth barely moves across the grid (less than `dollarMargin`): the plan spends its accounts down, so
     *  there is no legacy to optimize and the plan as entered stands. */
    saturated: boolean
    spread: number
    /** The success a candidate had to keep: the threshold, or the plan's own rate less the margin, whichever is higher. */
    floor: number
  }
  truncated: boolean
  record: ReproRecord
}

/** The winner among confirmed candidates: the best feasible value, where anything within the margin of it ties and a tie
 *  goes to the plan as entered, else to the better worst-decile balance. */
export function pickWinner(cands: readonly Confirmed[], value: (c: Confirmed) => number, margin: (best: number) => number, ok: (c: Confirmed) => boolean) {
  const feasible = cands.filter(c => eligible(c) && ok(c)).sort((a, b) => value(b) - value(a))
  const top = feasible[0]
  const tied = top ? feasible.filter(c => value(top) - value(c) < margin(value(top))) : []
  const byP10 = [...tied].sort(byWorstDecile)
  const winner = tied.find(c => c.current) ?? byP10[0] ?? null
  const order = winner ? [winner, ...byP10.filter(c => c !== winner), ...feasible.filter(c => !tied.includes(c))] : []
  const why = (c: Confirmed): LossReason => (!eligible(c) ? 'problem' : !ok(c) ? 'belowThreshold' : tied.includes(c) ? 'withinMargin' : 'behind')
  const rest = cands.filter(c => c !== winner)
  const losers = [...order.slice(1), ...rest.filter(c => !order.includes(c))].map(c => ({ candidate: c, why: why(c) }))
  return { winner, runnerUp: order[1] ?? null, losers }
}

/**
 * Runs one objective end to end. Stage 1 scores the grid at `STAGE1_PATHS` with one seed (common random numbers); the
 * confirm stage reruns the `CONFIRM_TOP` best and the plan as entered at `confirmPaths` with the full simulation, then picks
 * the winner by the objective, the margins and the worst-decile tie-break. The plan as entered is always a candidate.
 */
export function optimize(I: FireInputs, options: OptimizeOptions, onProgress?: (p: OptimizeProgress) => void): OptimizeResult {
  const meter = createMeter(onProgress)
  return runSteps(I, optimizeSteps(I, options, meter), meter.tick)
}

/** Where on the progress bar each goal's screening and confirming end, by the time they take; the explanation fills the rest. */
const STAGE_ENDS: Record<Objective, { screened: number; confirmed: number }> = {
  earliest: { screened: 0.9, confirmed: 0.95 },
  spend: { screened: 0.45, confirmed: 0.6 },
  legacy: { screened: 0.85, confirmed: 0.93 },
}

/** `optimize` as steps, for a driver that runs the evaluations elsewhere. */
export function* optimizeSteps(I: FireInputs, options: OptimizeOptions, meter: Meter): Steps<OptimizeResult> {
  const {
    objective, threshold = MC_OK_THRESHOLD, confirmPaths = MC_DEFAULT_ITERATIONS, engineVersion, cap = SEARCH_EVAL_CAP,
    paths = STAGE1_PATHS, seed = MC_DEFAULT_SEED, heirRate = DEFAULT_HEIR_RATE, mode, expandTop = EXPAND_TOP,
  } = options
  const search = createSearch(I, { cap, paths, seed, heirRate, mode, threshold, expandTop, forLegacy: objective === 'legacy' }, meter)
  const ends = STAGE_ENDS[objective]
  const confirmOpts: EvaluateOptions = { mode, seed, heirRate, paths: confirmPaths, full: true }
  const confirmed = new Map<string, Confirmed>()
  const confirm = function* (trials: readonly Trial[]): Steps<Confirmed[]> {
    const keyed = withKeys(search, trials)
    const fresh = [...new Map(keyed.filter(t => !confirmed.has(t.key)).map(t => [t.key, t])).values()]
    const scores = yield* askScores(fresh.map(t => ({ kind: 'score', set: t.set, opts: confirmOpts })))
    fresh.forEach(({ key, candidate, current }, i) => {
      const s = scores[i]!
      confirmed.set(key, { ...toScored(s, candidate, current, key === EMPTY_KEY), p10End: s.p10End ?? 0, p10Age: s.p10Age })
    })
    return keyed.map(t => confirmed.get(t.key)!)
  }
  const confirmEntered = function* (): Steps<Confirmed> {
    return (yield* confirm([{ candidate: { id: 'asEntered', label: 'Current plan', set: {} }, current: true }]))[0]!
  }
  /** Stage 1's best that can win, plus the plan as entered at that point, rerun at the confirm stage. */
  const confirmTop = (grid: readonly Scored[]): Steps<Confirmed[]> => {
    const cur = grid.find(g => g.current)
    const top = oneOfEachTwin(grid.filter(eligible)).slice(0, CONFIRM_TOP)
    return confirm([...new Set(cur ? [cur, ...top] : top)])
  }
  const doneWith = (asEntered: Confirmed) => (r: Omit<OptimizeResult, 'objective' | 'current' | 'truncated' | 'record'>): OptimizeResult => ({
    objective, current: asEntered, ...r, truncated: search.truncated,
    record: {
      objective, threshold, seed, mode, stage1Paths: paths, confirmPaths, heirRate, cap, evaluated: search.evaluated,
      expandTop, confirmTop: CONFIRM_TOP, spendResolution: SPEND_RESOLUTION, engineVersion: engineVersion ?? null,
    },
  })
  const kept = (asEntered: Confirmed) => ({ winner: asEntered, beatsCurrent: false, runnerUp: null, losers: [] })

  if (objective === 'earliest') {
    const noAge = { age: null, currentAge: null, rateBefore: null, rateAfter: null, monotone: true }
    const range = retireAgeRange(I)
    if (!range) {
      const asEntered = yield* confirmEntered()
      return doneWith(asEntered)({ ...kept(asEntered), earliest: noAge })
    }
    // About how many ages the bisection tests: both ends, the halvings between them, and the year after.
    const agesExpected = 3 + Math.ceil(Math.log2(range.hi - range.lo + 1))
    let agesTested = 0
    const bestAtAge = (age: number): Steps<BestAtAge> => {
      const left = Math.max(2, agesExpected - agesTested++)
      return bestAtSteps(search, age, { until: meter.share + (ends.screened - meter.share) / left, stage: 'screening' })
    }
    const headline = function* (): Steps<number | null> {
      const task: HeadlineTask = { kind: 'headline', n: confirmPaths, seed, threshold, mode }
      return (yield [task])[0] as number | null
    }
    // Screen a margin below the bar so 1,000-path noise cannot skip the right age; the confirm walk then climbs to it.
    const [asEntered, currentAge, screen] = yield* together<[Confirmed, number | null, EarliestResult]>(
      [confirmEntered(), headline(), earliestRetirementSteps(I, threshold - SUCCESS_MARGIN, bestAtAge)])
    const done = doneWith(asEntered)
    const from = Math.min(screen.age ?? Infinity, currentAge ?? Infinity)
    const ageCheck = { rateBefore: screen.rateBefore, rateAfter: screen.rateAfter, monotone: screen.monotone }
    let until = meter.share + (ends.confirmed - meter.share) / 2
    for (let age = from; Number.isFinite(age) && age <= earliestSearchHorizon(I); age++) {
      const grid = yield* gridSteps(search, age, { until, stage: 'confirming' })
      meter.span(until, CONFIRM_TOP + 1, 'confirming', age)
      const p = pickWinner(yield* confirmTop(grid), c => c.rate, () => SUCCESS_MARGIN, c => c.rate >= threshold)
      if (p.winner) {
        return done({
          winner: p.winner, beatsCurrent: currentAge === null || age < currentAge || !p.winner.current, runnerUp: p.runnerUp, losers: p.losers,
          earliest: { age, currentAge, ...ageCheck },
        })
      }
      until += (ends.confirmed - until) / 2
    }
    return done({ ...kept(asEntered), earliest: { ...noAge, currentAge, ...ageCheck } })
  }

  const gridUntil = objective === 'spend' ? ends.screened * 0.85 : ends.screened
  const [asEntered, grid] = yield* together<[Confirmed, Scored[]]>([confirmEntered(), gridSteps(search, null, { until: gridUntil, stage: 'screening' })])
  const done = doneWith(asEntered)
  const keep = kept(asEntered)

  if (objective === 'spend') {
    // A spend that opens an unfunded bridge or breaks the series fails like one below the bar, so the bisection stays
    // under it instead of losing the candidate at the confirm stage.
    const winnable = (s: Scored | null): number | null => (s && eligible(s) ? s.rate : null)
    const cur = grid.find(g => g.current)!
    const pool = [...new Set([cur, ...oneOfEachTwin(grid.filter(eligible)).slice(0, CONFIRM_TOP)])]
    const start = I.annualSpend || 0
    meter.span(ends.screened, pool.length * spendTrials(start), 'screening')
    const founds = yield* rehearsed(search, pool.map(g => (score: Scorer) =>
      sustainableSpend(I, g.candidate, threshold, start, SPEND_RESOLUTION, function* (c) { return winnable((yield* score([{ candidate: c, current: false }]))[0]!) })))
    const screened = pool
      .map((g, i) => ({ g, found: founds[i]! }))
      .filter((x): x is { g: Scored; found: SpendResult } => x.found !== null)
      .sort((a, b) => b.found.spend - a.found.spend)
    const best = [...new Set([...screened.slice(0, 3), ...screened.filter(x => x.g === cur)])]
    const rateOf = function* (c: Candidate): Steps<number | null> {
      const set = normalizeSet(I, c.set)
      const [found] = yield* askScores([{ kind: 'score', set, opts: { ...confirmOpts, full: false } }])
      return winnable(toScored(found!, c, false, setKey(set) === EMPTY_KEY))
    }
    meter.span(ends.confirmed, best.reduce((n, x) => n + spendTrials(x.found.spend), best.length), 'confirming')
    const sure = yield* together(best.map(({ g, found }) => sustainableSpend(I, g.candidate, threshold, found.spend, SPEND_RESOLUTION, rateOf)))
    const held = best.flatMap(({ g }, i) => (sure[i] ? [{ current: g.current, ...sure[i] }] : []))
    const spends = new Map<Confirmed, number>()
    ;(yield* confirm(held)).forEach((c, i) => spends.set(c, held[i]!.spend))
    const cands = [...spends.keys()]
    const currentSpend = cands.find(c => c.current)
    const p = pickWinner(cands, c => spends.get(c)!, dollarMargin, () => true)
    if (!p.winner) return done({ ...keep, spending: { spend: null, currentSpend: null } })
    return done({
      winner: p.winner, beatsCurrent: !p.winner.current, runnerUp: p.runnerUp, losers: p.losers,
      spending: { spend: spends.get(p.winner)!, currentSpend: currentSpend ? spends.get(currentSpend)! : null },
    })
  }

  const able = grid.filter(eligible)
  const values = able.map(g => g.legacyWealth)
  const spread = Math.max(...values) - Math.min(...values)
  const saturated = spread < dollarMargin(Math.max(...values))
  const cur = grid.find(g => g.current)!
  const screenFloor = legacyScreenFloor(threshold, cur.rate)
  const floor = Math.max(threshold, asEntered.rate - SUCCESS_MARGIN)
  // Legacy comes from the projection, so confirming changes only the success rate: going down the list by legacy, the
  // first option to clear the bar is the best there is. When the first few all miss it, keep going until one clears it,
  // or until what is left could not beat the plan as entered anyway.
  const passes = (c: Confirmed): boolean => eligible(c) && c.rate >= floor
  const seen = new Set<string>()
  const list = oneOfEachTwin(able.filter(s => s.rate >= screenFloor).sort((a, b) => b.legacyWealth - a.legacyWealth)).filter(g => {
    const same = `${g.rate}|${Math.round(g.legacyWealth)}`
    if (g === cur || seen.has(same)) return false
    seen.add(same)
    return true
  })
  let until = meter.share + (ends.confirmed - meter.share) * 0.8
  meter.span(until, CONFIRM_TOP + 1, 'confirming')
  // Confirmed in handfuls, so the work can be shared; the walk below decides which of them count.
  yield* confirm([cur, ...list.slice(0, CONFIRM_TOP)])
  const cands = yield* confirm([cur])
  for (const [i, g] of list.entries()) {
    if (cands.length > CONFIRM_MAX) break
    if (cands.length > CONFIRM_TOP && (cands.some(c => !c.current && passes(c)) || g.legacyWealth - cur.legacyWealth < dollarMargin(g.legacyWealth))) break
    if (i > 0 && i % CONFIRM_TOP === 0) {
      until += (ends.confirmed - until) / 2
      meter.span(until, CONFIRM_TOP, 'confirming')
      yield* confirm(list.slice(i, i + CONFIRM_TOP))
    }
    cands.push(...yield* confirm([g]))
  }
  const p = pickWinner(cands, c => c.legacyWealth, dollarMargin, c => c.rate >= floor)
  const legacy = { saturated, spread, floor }
  if (saturated || !p.winner) return done({ ...keep, losers: p.losers.filter(l => l.candidate !== asEntered), legacy })
  return done({ winner: p.winner, beatsCurrent: !p.winner.current, runnerUp: p.runnerUp, losers: p.losers, legacy })
}
