import { describe, it, expect } from 'vitest'
import { BASE } from '../calc/__fixtures__/baseInputs'
import { withDerivedTaxRates } from '../calc/engine'
import { calcMonteCarlo } from '../calc/montecarlo'
import { traceFlexGain, traceFlexSuccess, tracePlanSuccess } from '../calc/trace/successTree'
import { traceKeys, type TraceNode } from '../calc/trace/types'
import { DEFAULT_STD_DEV } from '../constants/financial'
import type { FireInputs, MonteCarloMode } from '../types/index'
import { describeKey } from './labels'

const N = 2000
const plan = (over: Partial<FireInputs> = {}): FireInputs => withDerivedTaxRates({ ...BASE, ...over })
const flatten = (n: TraceNode): TraceNode[] => [n, ...(n.children ?? []).flatMap(flatten)]
const build = (over: Partial<FireInputs> = {}, mode: MonteCarloMode = 'normal') => {
  const I = plan(over)
  const mc = calcMonteCarlo(I, N, undefined, mode)!
  return { I, mc, root: tracePlanSuccess(I, mc, N) }
}

describe.each([
  ['the base plan', {}],
  ['a partner who is off', { p2Enabled: 0 }],
  ['already retired', { p1RetireAge: 38 }],
  ['a zero volatility', { returnStdDev: 0 }],
  ['a bequest target', { bequestTarget: 250000 }],
] as [string, Partial<FireInputs>][])('the Plan Success Rate trace: %s', (_name, over) => {
  const { I, mc, root } = build(over)
  const nodes = flatten(root)

  it('has the rate the screen shows at the root, as survivors out of paths', () => {
    expect(root.value).toBe(mc.successRate)
    const [survived, paths] = root.children!
    expect(paths.value).toBe(N)
    expect(survived.value).toBe(Math.round(mc.successRate * N))
    expect(survived.value / paths.value).toBeCloseTo(root.value, 9)
    expect(root.compute!([survived.value, paths.value])).toBeCloseTo(root.value, 9)
  })

  it('gives every node a unique id and every leaf a source', () => {
    const ids = nodes.map(n => n.id)
    expect(new Set(ids).size).toBe(ids.length)
    for (const n of nodes) if (!n.children) expect(n.source, n.id).toBeDefined()
  })

  it('points every input it names at a place on the Inputs tab', () => {
    for (const k of traceKeys(root)) {
      if (['p1Age', 'p2Age', 'p1LifeExp', 'p2LifeExp'].includes(String(k))) continue
      expect(describeKey(I, String(k)), String(k)).not.toBeNull()
    }
  })
})

describe('what the Plan Success Rate trace shows', () => {
  const find = (n: TraceNode, id: string) => flatten(n).find(x => x.id === id)!

  it('lists the settings the simulation ran on', () => {
    const { mc, root } = build()
    expect(find(root, 'survived').children!.map(c => c.id)).toEqual(['start', 'years', 'rrRetire', 'std', 'target'])
    expect(find(root, 'survived').opaque).toBe(true)
    expect(find(root, 'start').value).toBe(mc.startVal)
    expect(find(root, 'years').value).toBe(mc.rows.length)
    expect(find(root, 'rrRetire').children!.map(c => c.id)).toEqual(['returnRetire', 'inflation'])
  })

  it('says when the volatility is the app default, and when it is yours', () => {
    expect(find(build({ returnStdDev: undefined as unknown as number }).root, 'std')).toMatchObject({ value: DEFAULT_STD_DEV, source: { kind: 'fallback', key: 'returnStdDev' } })
    expect(find(build({ returnStdDev: 0 }).root, 'std')).toMatchObject({ value: 0, source: { kind: 'input', key: 'returnStdDev' } })
    expect(find(build({ returnStdDev: 0.2 }).root, 'std')).toMatchObject({ value: 0.2, source: { kind: 'input', key: 'returnStdDev' } })
  })

  it('names the bequest target, or says any money left counts', () => {
    expect(find(build({ bequestTarget: 250000 }).root, 'target')).toMatchObject({ value: 250000, source: { kind: 'input', key: 'bequestTarget' } })
    expect(find(build().root, 'target').note).toMatch(/any money left/)
  })

  it('starts from today\'s balance when already retired', () => {
    const { mc, root } = build({ p1RetireAge: 38 })
    expect(find(root, 'start').note).toMatch(/Already retired/)
    expect(find(root, 'start').value).toBe(mc.startVal)
  })

  it('replays history instead of drawing a return when the mode is historical', () => {
    const { root } = build({}, 'historicalBlock')
    expect(find(root, 'survived').children!.map(c => c.id)).toEqual(['start', 'years', 'history', 'target'])
    expect(root.note).toMatch(/historical/)
  })

  it('gives the same rate every time for the same plan, so the trace can be checked against the screen', () => {
    const I = plan()
    expect(calcMonteCarlo(I, N)!.successRate).toBe(calcMonteCarlo(I, N)!.successRate)
  })
})

describe.each([
  ['the base plan', {}],
  ['blank guardrail multiples', { guardFloor: 0, guardCeiling: 0 }],
  ['tighter guardrails', { guardFloor: 0.9, guardCeiling: 1.1 }],
  ['a bequest target', { bequestTarget: 250000 }],
] as [string, Partial<FireInputs>][])('the guardrail traces: %s', (_name, over) => {
  const I = plan(over)
  const mc = calcMonteCarlo(I, N)!
  const flex = traceFlexSuccess(I, mc, N)
  const gain = traceFlexGain(I, mc, N)

  it('has the guardrail rate at the root, as survivors out of paths', () => {
    expect(flex.value).toBe(mc.flexSuccessRate)
    const [survived, paths] = flex.children!
    expect(survived.value).toBe(Math.round(mc.flexSuccessRate * N))
    expect(flex.compute!([survived.value, paths.value])).toBeCloseTo(flex.value, 9)
  })

  it('puts each guardrail line at its multiple of the initial rate', () => {
    for (const id of ['upper', 'lower']) {
      const line = flatten(flex).find(n => n.id === id)!
      expect(line.compute!(line.children!.map(c => c.value))).toBeCloseTo(line.value, 9)
    }
    const nodes = flatten(flex)
    const up = nodes.find(n => n.id === 'upper')!.value
    const lo = nodes.find(n => n.id === 'lower')!.value
    expect(up).toBeGreaterThan(lo)
    expect(nodes.find(n => n.id === 'cuts')!.value).toBe(mc.medianCutYears)
  })

  it('shows the gain as the guardrail rate less the rigid rate, each with unique ids', () => {
    expect(gain.value).toBeCloseTo(mc.flexSuccessRate - mc.successRate, 12)
    expect(gain.compute!(gain.children!.map(c => c.value))).toBeCloseTo(gain.value, 9)
    const ids = flatten(gain).map(n => n.id)
    expect(new Set(ids).size).toBe(ids.length)
  })

  it('gives every leaf a source and points every input at the Inputs tab', () => {
    for (const n of [...flatten(flex), ...flatten(gain)]) if (!n.children) expect(n.source, n.id).toBeDefined()
    for (const k of traceKeys(gain)) {
      if (['p1Age', 'p2Age', 'p1LifeExp', 'p2LifeExp'].includes(String(k))) continue
      expect(describeKey(I, String(k)), String(k)).not.toBeNull()
    }
  })
})
