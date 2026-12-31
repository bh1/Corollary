import { monteCarloSetupFrom } from '../montecarlo.js'
import { walkPot, type Pot } from '../pot.js'
import { dollarMargin, SUCCESS_MARGIN } from '../strategies.js'
import type { EvaluateOptions, Evaluation } from './evaluate.js'
import { retireAgeRange, type CandidateSet } from './space.js'
import { askScores, runSteps, type ScoreTask, type Steps } from './tasks.js'
import type { FireInputs } from '../../types/index.js'

/** The sequence stress: real growth in each of the first two simulated retirement years (a 25% real loss a year). */
export const STRESS_GROWTH = 0.75
const STRESS_YEARS = 2
/** Life-expectancy shifts the SS-claim check reruns at, applied to both partners together. */
export const LIFE_SHIFTS = [-5, 5] as const

/**
 * The walk Monte Carlo makes, on one return path: each year draws the year's flow, then grows. Returns the index
 * of the first year the draw exceeds the pot by more than the shortfall slack (the year the plan runs short), or null.
 */
export function stressReplay(start: Pot, draws: readonly number[], growth: readonly number[], from = 0, cashFirst: readonly number[] = []): number | null {
  const pot = { ...start }
  for (let i = from; i < draws.length; i++) {
    if (walkPot(pot, draws[i], growth[i], cashFirst[i])) return i
  }
  return null
}

/**
 * (b) Sequence stress as a draw replay, not a new projection: the candidate's own yearly flows replayed on one path that
 * loses 25% in real terms in each of the first two retirement years, then earns the plan's average return. Like Monte
 * Carlo, taxes stay as the average-return projection computed them. Returns P1's age in the year the plan first runs
 * short, or null when it never does (also null with nothing to simulate).
 */
export function sequenceStress(ev: Evaluation): { depletionAge: number | null } {
  const setup = monteCarloSetupFrom(ev.inputs, ev.rows)
  if (!setup) return { depletionAge: null }
  const growth = setup.rowRr.map((rr, i) => (i - setup.startLoopAt < STRESS_YEARS && i >= setup.startLoopAt ? STRESS_GROWTH : 1 + rr))
  const at = stressReplay(setup.start, setup.draws.map(d => d.total), growth, setup.startLoopAt, setup.cashFirst)
  return { depletionAge: at === null ? null : setup.rows[at].p1age }
}

/**
 * (a) The candidate retired one year earlier and one year later: each partner's own retirement age as evaluated moves by
 * the same year (a partner already retired stays put), and so do the start ages the candidate anchored to the retirement
 * of a partner who moves (a SEPP series' start, a Roth window's start). A shifted start never falls before today and
 * stays below its window's end, so a window is never emptied; window ends and the series amount stay. Each success rate,
 * or null where P1's shifted age falls outside the search range (or P1 has already retired).
 */
export function retireShift(I: FireInputs, ev: Evaluation, opts: EvaluateOptions): { earlier: number | null; later: number | null } {
  return runSteps(I, retireShiftSteps(I, ev, opts))
}

export function* retireShiftSteps(I: FireInputs, ev: Evaluation, opts: EvaluateOptions): Steps<{ earlier: number | null; later: number | null }> {
  const sets = [shiftedSet(I, ev, -1), shiftedSet(I, ev, 1)]
  const scores = yield* askScores(sets.flatMap((set): ScoreTask[] => (set ? [{ kind: 'score', set, opts }] : [])))
  const [earlier, later] = sets.map(set => (set ? scores.shift()!.rate : null))
  return { earlier: earlier ?? null, later: later ?? null }
}

/** The candidate's set retired `delta` years later (negative: earlier), as `retireShift` evaluates it; null outside the search range. */
export function shiftedSet(I: FireInputs, ev: Evaluation, delta: number): CandidateSet | null {
  const range = retireAgeRange(I)
  const age = ev.inputs.p1RetireAge + delta
  if (!range || age < range.lo || age > range.hi) return null
  const moves = { p1: true, p2: I.p2Enabled !== 0 && (I.p2Age || 0) < (I.p2RetireAge || 0) }
  const today = { p1: Math.ceil(I.p1Age || 0), p2: Math.ceil(I.p2Age || 0) }
  const c = ev.candidate.set
  const set: CandidateSet = { ...c, p1RetireAge: age }
  if (moves.p2) set.p2RetireAge = ev.inputs.p2RetireAge + delta
  const seppOwner = ev.inputs.sepp72tPerson === 'p2' && I.p2Enabled !== 0 ? 'p2' : 'p1'
  if (c.sepp72tStartAge !== undefined && moves[seppOwner]) set.sepp72tStartAge = Math.max(today[seppOwner], c.sepp72tStartAge + delta)
  for (const who of ['p1', 'p2'] as const) {
    const start = c[`${who}RothConvertStartAge`]
    if (start === undefined || !moves[who]) continue
    const end = ev.inputs[`${who}RothConvertEndAge`]
    set[`${who}RothConvertStartAge`] = Math.max(today[who], Math.min(start + delta, end - 1))
  }
  return set
}

const ssKeys = ['p1SSAge', 'p2SSAge'] as const
/** Whether the candidate claims Social Security at different ages from the current plan. */
export function claimsDiffer(winner: Evaluation, current: Evaluation): boolean {
  return ssKeys.some(k => winner.inputs[k] !== current.inputs[k])
}

export interface LifeShiftResult {
  shift: number
  /** Null when the shifted life expectancy would end before someone retires or before today. */
  winner: { rate: number | null; afterTaxWealth: number } | null
  current: { rate: number | null; afterTaxWealth: number } | null
  /** At this life expectancy the current plan beats the winner by more than the margin: on success (2 points), or on after-tax wealth (`dollarMargin`). */
  flipsOnSuccess: boolean
  flipsOnWealth: boolean
}

/**
 * (c) The winner and the current plan rerun with both life expectancies shifted by −5 and +5 years. The delay-SS answer
 * typically turns around life expectancy 80–83, the most misleading failure of an SS optimizer, so a flip is reported
 * whenever the winner's claim ages differ from the current plan's and the current plan wins at the shifted age.
 */
export function lifeExpectancyShift(I: FireInputs, winner: Evaluation, current: Evaluation, opts: EvaluateOptions): LifeShiftResult[] {
  return runSteps(I, lifeExpectancyShiftSteps(I, winner, current, opts))
}

export function* lifeExpectancyShiftSteps(I: FireInputs, winner: Evaluation, current: Evaluation, opts: EvaluateOptions): Steps<LifeShiftResult[]> {
  const p2on = I.p2Enabled !== 0
  const differ = claimsDiffer(winner, current)
  const lives = LIFE_SHIFTS.map(shift => {
    const p1Life = (I.p1LifeExp || 90) + shift
    const p2Life = (I.p2LifeExp || 90) + shift
    const ends = [p1Life - Math.max(I.p1Age || 0, winner.inputs.p1RetireAge || 0, current.inputs.p1RetireAge || 0)]
    if (p2on) ends.push(p2Life - Math.max(I.p2Age || 0, winner.inputs.p2RetireAge || 0, current.inputs.p2RetireAge || 0))
    return ends.some(e => e <= 0) ? null : { p1LifeExp: p1Life, ...(p2on ? { p2LifeExp: p2Life } : {}) }
  })
  const scores = yield* askScores(lives.flatMap((over): ScoreTask[] => (over ? [winner, current].map(ev => ({ kind: 'score', set: ev.candidate.set, opts, over })) : [])))
  return LIFE_SHIFTS.map((shift, i) => {
    if (!lives[i]) return { shift, winner: null, current: null, flipsOnSuccess: false, flipsOnWealth: false }
    const [w, c] = scores.splice(0, 2).map(({ rate, afterTaxWealth }) => ({ rate, afterTaxWealth })) as [NonNullable<LifeShiftResult['winner']>, NonNullable<LifeShiftResult['current']>]
    return {
      shift, winner: w, current: c,
      flipsOnSuccess: differ && (c.rate ?? 0) - (w.rate ?? 0) > SUCCESS_MARGIN,
      flipsOnWealth: differ && c.afterTaxWealth - w.afterTaxWealth >= dollarMargin(c.afterTaxWealth),
    }
  })
}
