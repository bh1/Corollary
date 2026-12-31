import { calcEarliestFIREMC } from '../analysis.js'
import type { StrategyOutcome } from '../strategies.js'
import { evaluateCandidate, type EvaluateOptions, type Evaluation } from './evaluate.js'
import { applyCandidate, harvestOptions, seppOptions, type Candidate, type CandidateSet } from './space.js'
import type { FireInputs } from '../../types/index.js'

/** What would make a candidate a bad recommendation: spending goes unfunded while waiting to claim Social Security, or the
 *  72(t) series would break (its account runs dry inside the window, or pays out more than the series). */
export type Problem = 'unfundedBridge' | 'seppCapped' | 'seppExcess'

/** One evaluation's figures, without the projection rows: small enough to send between workers. */
export interface Score {
  rate: number | null
  p10End: number | null
  p10Age: number | null
  outcome: StrategyOutcome
  afterTaxWealth: number
  unfundedAges: number[]
  undrawnCash: number
  problem: Problem | null
  /** The 72(t) and gain-harvesting options this plan opens, read from the projection just made; empty unless asked for. */
  sepp: Candidate[]
  harvest: Candidate[]
}

/** One plan to score. `over` replaces plan inputs a candidate can't set (the life-expectancy check). */
export interface ScoreTask {
  kind: 'score'
  set: CandidateSet
  opts: EvaluateOptions
  over?: Partial<FireInputs>
  options?: boolean
}

/** The Dashboard headline's earliest age for the plan as entered. */
export interface HeadlineTask {
  kind: 'headline'
  n: number
  seed: number
  threshold: number
  mode: EvaluateOptions['mode']
}

export type Task = ScoreTask | HeadlineTask
export type TaskResult = Score | number | null

/**
 * A search written as steps: each `yield` hands over a batch of independent tasks and receives their results in the same
 * order. Whoever drives it decides where the tasks run (`runSteps` here, or several workers), so the search itself, and
 * with it the answer, is the same either way.
 */
export type Steps<T> = Generator<readonly Task[], T, readonly TaskResult[]>

export const problemOf = (ev: Evaluation): Problem | null => (ev.unfundedBridge ? 'unfundedBridge'
  : ev.seppBreach === 'capped' ? 'seppCapped' : ev.seppBreach === 'excess' ? 'seppExcess' : null)

/** Cash still held at the end of a plan that left a year unfunded (one partner's cash never pays the other's own draw) is not legacy. */
function undrawnCashOf(ev: Evaluation): number {
  const last = ev.rows[ev.rows.length - 1]
  return ev.unfundedAges.length > 0 && last ? (last.p1Cash || 0) + (last.p2Cash || 0) : 0
}

/** Runs one task on the plan `I`. Pure, so it can run anywhere and in any order. */
export function runTask(I: FireInputs, task: Task): TaskResult {
  if (task.kind === 'headline') return calcEarliestFIREMC(applyCandidate(I, {}), task).age
  const ev = evaluateCandidate(task.over ? { ...I, ...task.over } : I, { id: '', label: '', set: task.set }, task.opts)
  return {
    rate: ev.rate, p10End: ev.p10End, p10Age: ev.p10Age, outcome: ev.outcome, afterTaxWealth: ev.afterTaxWealth,
    unfundedAges: ev.unfundedAges, undrawnCash: undrawnCashOf(ev), problem: problemOf(ev),
    sepp: task.options ? seppOptions(ev.inputs, ev.rows).slice(1) : [],
    harvest: task.options ? harvestOptions(ev.inputs, ev.rows) : [],
  }
}

/** Drives a search in this thread, one task after another. */
export function runSteps<T>(I: FireInputs, steps: Steps<T>, onTask?: (task: Task) => void): T {
  let step = steps.next()
  while (!step.done) {
    step = steps.next(step.value.map(task => {
      const r = runTask(I, task)
      onTask?.(task)
      return r
    }))
  }
  return step.value
}

/** Drives a search with `ask` running each batch, which must resolve to the results in the batch's order. */
export async function runStepsAsync<T>(steps: Steps<T>, ask: (tasks: readonly Task[]) => Promise<TaskResult[]>): Promise<T> {
  let step = steps.next()
  while (!step.done) step = steps.next(step.value.length ? await ask(step.value) : [])
  return step.value
}

/** Asks for one batch of scores. */
export function* askScores(tasks: readonly ScoreTask[]): Steps<Score[]> {
  return tasks.length ? (yield tasks) as Score[] : []
}

/** Runs independent searches side by side: each round merges the batches they are waiting on into one. */
export function* together<T extends readonly unknown[]>(all: { [K in keyof T]: Steps<T[K]> }): Steps<T> {
  const steps = all as unknown as Steps<unknown>[]
  const at = steps.map(s => s.next())
  while (at.some(s => !s.done)) {
    const batch = at.flatMap(s => (s.done ? [] : s.value))
    const results = yield batch
    let from = 0
    at.forEach((s, i) => {
      if (s.done) return
      const mine = results.slice(from, (from += s.value.length))
      at[i] = steps[i]!.next(mine)
    })
  }
  return at.map(s => s.value) as unknown as T
}

export type OptimizerStage = 'screening' | 'confirming' | 'explaining'

export interface OptimizeProgress {
  stage: OptimizerStage
  /** How much of the run is done, 0 to 1. Never falls. */
  share: number
  /** Plans scored so far in this stage. */
  count: number
  /** The retirement age being tested, when the search is looking for one. */
  age: number | null
}

/** Turns finished tasks into a share of the run. The search says which stretch of the bar its next tasks cover. */
export interface Meter {
  /** The next `steps` tasks move the bar from where it stands to `until`. */
  span: (until: number, steps: number, stage: OptimizerStage, age?: number | null) => void
  tick: (task: Task) => void
  readonly share: number
}

export function createMeter(report?: (p: OptimizeProgress) => void): Meter {
  let share = 0
  let from = 0
  let until = 0
  let steps = 1
  let done = 0
  let count = 0
  let stage: OptimizerStage = 'screening'
  let age: number | null = null
  const send = (): void => report?.({ stage, share, count, age })
  return {
    get share() { return share },
    span(to, n, nextStage, nextAge = null) {
      from = share
      until = Math.max(share, Math.min(1, to))
      steps = Math.max(1, n)
      done = 0
      if (nextStage !== stage) count = 0
      stage = nextStage
      age = nextAge
      send()
    },
    tick(task) {
      done++
      // While screening, the plan as entered and the headline run alongside at the full path count: not plans screened.
      if (stage !== 'screening' || (task.kind === 'score' && task.options)) count++
      share = from + (until - from) * Math.min(1, done / steps)
      send()
    },
  }
}
