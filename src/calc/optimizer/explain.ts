import { attribute, diffInputs, type Attribution } from '../attribution.js'
import { evaluateCandidate, type EvaluateOptions, type Evaluation } from './evaluate.js'
import { LIFE_SHIFTS, lifeExpectancyShiftSteps, retireShiftSteps, sequenceStress, type LifeShiftResult } from './robustness.js'
import { legacyWealthOf, normalizeSet, spendSet, SPEND_RESOLUTION, spendTrials, sustainableSpend, type OptimizeResult } from './search.js'
import { applyCandidate, CANDIDATE_KEYS, type Candidate, type CandidateKey, type CandidateSet } from './space.js'
import { askScores, createMeter, runSteps, together, type Meter, type OptimizeProgress, type Score, type Steps } from './tasks.js'
import { MC_DEFAULT_ITERATIONS, MC_OK_THRESHOLD } from '../../constants/financial.js'
import type { FireInputs } from '../../types/index.js'

export type SettingGroupId = 'retire' | 'p1SS' | 'p2SS' | 'draw' | 'roth' | 'harvest' | 'sepp' | 'spend'

/** How a candidate's inputs group into the settings the result table shows, in table order. */
export const SETTING_GROUPS: readonly { id: SettingGroupId; keys: readonly CandidateKey[] }[] = [
  { id: 'retire', keys: ['p1RetireAge', 'p2RetireAge'] },
  { id: 'p1SS', keys: ['p1SSAge', 'p1SS'] },
  { id: 'p2SS', keys: ['p2SSAge', 'p2SS'] },
  { id: 'roth', keys: ['rothMode', 'rothConvertFillTarget', 'rothConvertIrmaaCap', 'p1RothConvertOn', 'p1RothConvertStartAge', 'p1RothConvertEndAge', 'p1RothConvertAmt', 'p2RothConvertOn', 'p2RothConvertStartAge', 'p2RothConvertEndAge', 'p2RothConvertAmt'] },
  { id: 'draw', keys: ['acaTaxFreeFirst', 'retirementPretaxFirst'] },
  { id: 'harvest', keys: ['gainHarvestOn'] },
  { id: 'sepp', keys: ['sepp72tEnabled', 'sepp72tPerson', 'sepp72tSourceKind', 'sepp72tStartAge', 'sepp72tAnnualAmount', 'sepp72tAccountBalance', 'sepp72tAFR'] },
  { id: 'spend', keys: ['annualSpend', 'spendPhases'] },
]

const groupOfKey = new Map<string, SettingGroupId>(SETTING_GROUPS.flatMap(g => g.keys.map(k => [k, g.id] as const)))

/** The group the objective solves for: it is the answer, not one of its causes. */
const RESULT_GROUP: Record<OptimizeResult['objective'], SettingGroupId | null> = { earliest: 'retire', spend: 'spend', legacy: null }

export interface Robustness {
  /** Success retired a year earlier and later (null where that age is not possible). */
  retireShift: { earlier: number | null; later: number | null }
  /** P1's age when two bad years right after retiring run the money out (null: it lasts), for the winner and the plan it is compared with. */
  stress: { winner: number | null; base: number | null }
  life: LifeShiftResult[]
}

export interface Explanation {
  /** The settings the winner changes from the plan as entered, in table order, the objective's own answer included. */
  changes: SettingGroupId[]
  /** The objective's measure split across those changes (not the answer itself), Shapley values that add up to the total:
   *  success at the winner's age, sustainable spending, or legacy wealth. Null when there is nothing to split. */
  effects: Attribution | null
  /** The checks on the winner; null when the plan as entered stands. */
  robustness: Robustness | null
}

export interface ExplainOptions extends EvaluateOptions {
  threshold?: number
}

/** Simulations behind the robustness lines: a year earlier and later, and both plans at each life expectancy. */
const ROBUSTNESS_RUNS = 2 + 2 * LIFE_SHIFTS.length

const pickKeys = (I: FireInputs): CandidateSet => Object.fromEntries(CANDIDATE_KEYS.map(k => [k, I[k]])) as CandidateSet

/**
 * What the winner changes, how much each change contributes to the objective, and how solid it is. The comparison plan is
 * the plan as entered moved to the winner's answer where that is the objective (its retirement age, or the most it can
 * spend at the success target), so the effects add up to the headline gain. Run at the confirm stage's path count.
 */
export function explainResult(I: FireInputs, result: OptimizeResult, options: ExplainOptions, onProgress?: (p: OptimizeProgress) => void): Explanation {
  const meter = createMeter(onProgress)
  return runSteps(I, explainSteps(I, result, options, meter), meter.tick)
}

/** `explainResult` as steps, for a driver that runs the evaluations elsewhere. */
export function* explainSteps(I: FireInputs, result: OptimizeResult, options: ExplainOptions, meter: Meter): Steps<Explanation> {
  const opts: EvaluateOptions = { ...options, paths: options.paths ?? MC_DEFAULT_ITERATIONS, full: false }
  const threshold = options.threshold ?? MC_OK_THRESHOLD
  const winner = result.winner
  const winnerPlan = applyCandidate(I, winner.candidate.set)
  const changes = SETTING_GROUPS
    .filter(g => g.keys.some(k => JSON.stringify(winnerPlan[k]) !== JSON.stringify(I[k])))
    .map(g => g.id)
  if (!result.beatsCurrent) return { changes, effects: null, robustness: null }

  const resultGroup = RESULT_GROUP[result.objective]
  const answerKeys = SETTING_GROUPS.find(g => g.id === resultGroup)?.keys ?? []
  // The comparison plan: the plan as entered, moved to the winner's retirement age when that is the answer.
  const answerSet: CandidateSet = result.objective === 'earliest'
    ? Object.fromEntries(answerKeys.filter(k => k in winner.candidate.set).map(k => [k, winner.candidate.set[k]]))
    : {}
  const base = applyCandidate(I, answerSet)
  const target = result.objective === 'spend'
    ? applyCandidate(I, Object.fromEntries(Object.entries(winner.candidate.set).filter(([k]) => !answerKeys.includes(k as CandidateKey))))
    : winnerPlan
  const groups = diffInputs(base, target, key => {
    const id = groupOfKey.get(key)
    return id && id !== resultGroup ? { id, label: id } : null
  })

  const asSet = (blend: FireInputs): CandidateSet => normalizeSet(I, pickKeys(blend))
  const evaluate = function* (set: CandidateSet, paths = opts.paths): Steps<Score> {
    return (yield* askScores([{ kind: 'score', set, opts: { ...opts, paths } }]))[0]!
  }
  const start = winner.candidate.set.annualSpend ?? I.annualSpend ?? 0
  const measure = function* (blend: FireInputs): Steps<number> {
    const set = asSet(blend)
    if (result.objective === 'earliest') return (yield* evaluate(set)).rate ?? 0
    if (result.objective === 'legacy') return legacyWealthOf(yield* evaluate(set, 1))
    // The most the blend sustains at the target; a trial with a problem fails, as in the search (the plan exactly as entered excepted).
    const rateOf = function* (c: Candidate): Steps<number | null> {
      const score = yield* evaluate(c.set)
      const asEntered = Object.keys(normalizeSet(I, c.set)).length === 0
      return asEntered || score.problem === null ? score.rate ?? 0 : null
    }
    return (yield* sustainableSpend(I, { id: 'explain', label: '', set }, threshold, start, SPEND_RESOLUTION, rateOf))?.spend ?? 0
  }
  // Which blends the attribution measures, and in what order, doesn't depend on their values: collect them with a dry run,
  // measure them side by side, then replay the values.
  const blends: FireInputs[] = []
  if (groups.length > 0) attribute(base, target, groups, blend => blends.push(blend))
  meter.span(1, blends.length * (result.objective === 'spend' ? spendTrials(start) : 1) + ROBUSTNESS_RUNS, 'explaining')
  const measured = yield* together(blends.map(measure))
  let next = 0
  const effects = groups.length > 0 ? attribute(base, target, groups, () => measured[next++]!) : null

  // The plan the winner is compared with in the robustness lines: the plan as entered at the winner's age (objective 1),
  // or at the most it can spend (objective 2), or as entered (objective 3).
  const baseSet: CandidateSet = result.objective === 'spend'
    ? spendSet(I, (effects?.base ?? (yield* measure(base))) || I.annualSpend || 0)
    : answerSet
  // Only the projection of these two is read, so they skip the simulation.
  const project = (set: CandidateSet): Evaluation => evaluateCandidate(I, { id: 'explain', label: '', set }, { ...opts, paths: 1 })
  const evWinner = project(winner.candidate.set)
  const evBase = project(normalizeSet(I, baseSet))
  const [shift, life] = yield* together<[Robustness['retireShift'], LifeShiftResult[]]>(
    [retireShiftSteps(I, evWinner, opts), lifeExpectancyShiftSteps(I, evWinner, evBase, opts)])
  return {
    changes,
    effects,
    robustness: {
      retireShift: shift,
      stress: { winner: sequenceStress(evWinner).depletionAge, base: sequenceStress(evBase).depletionAge },
      life,
    },
  }
}
