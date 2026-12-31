import { afterEach, describe, expect, it } from 'vitest'
import { createMeter, explainSteps, optimizeSteps, runSteps, runStepsAsync, runTask } from '../calc/engine'
import type { Explanation, Objective, OptimizeProgress, OptimizeResult, Steps, Task } from '../calc/engine'
import { BASE } from '../calc/__fixtures__/baseInputs'
import { randomPlan } from '../calc/__fixtures__/randomPlan'
import type { FireInputs } from '../types/index'
import { serveTasks, shareTasks } from './optimizerPool'

const couple = { ...BASE, p1Age: 55, p1BirthYear: 1971, p2Age: 53, p2BirthYear: 1973, p1RetireAge: 62, p2RetireAge: 60, p1LifeExp: 78, p2LifeExp: 78, p1TaxableBalance: 300_000 } as FireInputs
const solo = { ...BASE, p1Age: 57, p1BirthYear: 1969, p1RetireAge: 63, p1LifeExp: 80, p2Enabled: 0, filingStatus: 'single' } as FireInputs
const retired = { ...BASE, p1Age: 66, p1BirthYear: 1960, p1RetireAge: 60, p1LifeExp: 84, p2Enabled: 0, filingStatus: 'single', p1Trad401kBalance: 900_000, p1TaxableBalance: 400_000 } as FireInputs

type Answer = { result: OptimizeResult; explanation: Explanation }
function* answer(I: FireInputs, objective: Objective, meter = createMeter(), cap?: number): Steps<Answer> {
  const result = yield* optimizeSteps(I, { objective, mode: 'normal', paths: 100, confirmPaths: 300, ...(cap ? { cap } : {}) }, meter)
  return { result, explanation: yield* explainSteps(I, result, { mode: 'normal', paths: 300 }, meter) }
}

const open: MessagePort[] = []
/** `count` helpers behind real message ports, so every task and result is copied as it is between workers. */
function helpers(I: FireInputs, count: number, handled?: number[]): MessagePort[] {
  return Array.from({ length: count }, (_, i) => {
    const { port1, port2 } = new MessageChannel()
    open.push(port1, port2)
    serveTasks(structuredClone(I), port2)
    const serve = port2.onmessage!
    port2.onmessage = e => { if (handled) handled[i] = (handled[i] ?? 0) + (e.data as { tasks: Task[] }).tasks.length; serve.call(port2, e) }
    return port1
  })
}

afterEach(() => { open.splice(0).forEach(p => p.close()) })

describe('plan optimizer: shared between workers', () => {
  const plans: [string, FireInputs][] = [['a couple', couple], ['a solo plan', solo], ['a retired plan', retired]]
  const goals: Objective[] = ['earliest', 'spend', 'legacy']
  const cases = plans.flatMap(([name, I]) => goals.map(goal => ({ name, I, goal })))

  it.each(cases)('$name, $goal: the same answer however many helpers share the work', async ({ I, goal }) => {
    const alone = runSteps(I, answer(I, goal))
    for (const count of I === solo ? [1, 3, 6] : [2, 5]) {
      const shared = await runStepsAsync(answer(I, goal), shareTasks(helpers(I, count)))
      expect(shared).toStrictEqual(alone)
    }
  }, 120_000)

  it('the same answer when the plan limit cuts the search short, wherever it cuts', async () => {
    for (const cap of [40, 1100]) {
      const alone = runSteps(randomPlan(5), answer(randomPlan(5), 'spend', undefined, cap))
      const shared = await runStepsAsync(answer(randomPlan(5), 'spend', undefined, cap), shareTasks(helpers(randomPlan(5), 3)))
      expect(shared).toStrictEqual(alone)
      expect(alone.result.truncated).toBe(cap === 40)
      if (cap > 40) expect(alone.explanation.effects!.contributions.length).toBeGreaterThan(1)
    }
  }, 60_000)

  it('every helper gets work, each task runs once, and results come back in order', async () => {
    const tasks: Task[] = [20_000, 30_000, 40_000, 50_000, 60_000, 70_000, 80_000, 90_000, 100_000].map(annualSpend => ({ kind: 'score', set: { annualSpend }, opts: { mode: 'normal', paths: 100 } }))
    const handled: number[] = []
    const seen: Task[] = []
    const results = await shareTasks(helpers(solo, 3, handled), t => seen.push(t))(tasks)
    expect(results).toStrictEqual(tasks.map(t => runTask(solo, t)))
    expect(handled).toHaveLength(3)
    expect(handled.every(n => n > 0)).toBe(true)
    expect(handled.reduce((a, b) => a + b)).toBe(tasks.length)
    expect(new Set(seen).size).toBe(tasks.length)
  })
})

describe('plan optimizer: progress', () => {
  it.each(['earliest', 'spend', 'legacy'] as const)('%s: the bar only moves forward, through every stage, and names the age being tested', goal => {
    const said: OptimizeProgress[] = []
    const meter = createMeter(p => said.push(p))
    const plan = goal === 'earliest' ? solo : randomPlan(5)
    const { result } = runSteps(plan, answer(plan, goal, meter), meter.tick)
    said.reduce((a, b) => { expect(b.share).toBeGreaterThanOrEqual(a.share); return b })
    expect(said[said.length - 1]!.share).toBeLessThanOrEqual(1)
    const stages = [...new Set(said.map(p => p.stage))]
    expect(stages).toEqual(result.beatsCurrent ? ['screening', 'confirming', 'explaining'] : ['screening', 'confirming'])
    // Work moves the bar: it never stands still through more than a tenth of the run.
    let still = 0
    let longest = 0
    said.forEach((p, i) => { still = i > 0 && p.share === said[i - 1]!.share ? still + 1 : 0; longest = Math.max(longest, still) })
    expect(longest).toBeLessThan(said.length / 10)
    const ages = new Set(said.filter(p => p.stage !== 'explaining' && p.share > 0).map(p => p.age))
    if (goal === 'earliest') {
      expect(ages.size).toBeGreaterThan(2)
      expect(ages.has(null)).toBe(false)
      expect(ages.has(result.earliest!.age)).toBe(true)
    } else expect([...ages]).toEqual([null])
  }, 60_000)
})
