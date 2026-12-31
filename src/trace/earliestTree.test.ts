import { describe, it, expect } from 'vitest'
import { BASE } from '../calc/__fixtures__/baseInputs'
import { withDerivedTaxRates } from '../calc/engine'
import { calcEarliestFIREMC } from '../calc/analysis'
import { traceEarliestFire } from '../calc/trace/earliestTree'
import { traceKeys, type TraceNode } from '../calc/trace/types'
import type { EarliestFireResult, FireInputs } from '../types/index'
import { describeKey } from './labels'

const plan = (over: Partial<FireInputs> = {}): FireInputs => withDerivedTaxRates({ ...BASE, ...over })
const flatten = (n: TraceNode): TraceNode[] => [n, ...(n.children ?? []).flatMap(flatten)]
const find = (n: TraceNode, id: string) => flatten(n).find(x => x.id === id)

describe.each([
  ['the base plan', {}],
  ['a partner who is off', { p2Enabled: 0 }],
  ['a late planned retirement', { p1RetireAge: 66 }],
] as [string, Partial<FireInputs>][])('the earliest-FIRE trace: %s', (_name, over) => {
  const I = plan(over)
  const result = calcEarliestFIREMC(I, { n: 1000 })
  const root = traceEarliestFire(I, result)
  const nodes = flatten(root)

  it('is the earliest age less today\'s age, as the Dashboard shows it', () => {
    expect(result.age).not.toBeNull()
    expect(root.value).toBe(result.age! - I.p1Age)
    expect(root.compute!(root.children!.map(c => c.value))).toBe(root.value)
    expect(root.children!.map(c => c.id)).toEqual(['age', 'now'])
  })

  it('lists what the search measured, taken straight from its result', () => {
    expect(find(root, 'rate')!.value).toBe(result.successRate)
    expect(find(root, 'bar')!.value).toBe(result.threshold)
    expect(find(root, 'paths')!.value).toBe(result.iterations)
    expect(find(root, 'rateBefore')?.value).toBe(result.rateBefore ?? undefined)
    expect(find(root, 'planned')?.value).toBe(result.plannedRate ?? undefined)
  })

  it('gives every node a unique id and every leaf a source, and names only inputs that exist', () => {
    const ids = nodes.map(n => n.id)
    expect(new Set(ids).size).toBe(ids.length)
    for (const n of nodes) if (!n.children) expect(n.source, n.id).toBeDefined()
    for (const k of traceKeys(root)) expect(describeKey(I, String(k)), String(k)).not.toBeNull()
  })

  it('marks the age as the search\'s own output, which clears the bar the year before it does not', () => {
    expect(find(root, 'age')!.opaque).toBe(true)
    if (result.rateBefore !== null) expect(result.rateBefore).toBeLessThan(result.threshold)
    expect(result.successRate!).toBeGreaterThanOrEqual(result.threshold)
  })
})

describe('what the earliest-FIRE trace leaves out', () => {
  const I = plan()
  const base: EarliestFireResult = { age: I.p1Age, successRate: 0.9, rateBefore: null, plannedRate: 0.97, iterations: 1000, threshold: 0.85 }

  it('has no "a year earlier" row at the first possible age, and zero years when that is today', () => {
    const root = traceEarliestFire(I, base)
    expect(find(root, 'rateBefore')).toBeUndefined()
    expect(root.value).toBe(0)
  })

  it('has no planned-age row when the search did not measure one', () => {
    expect(find(traceEarliestFire(I, { ...base, plannedRate: null }), 'planned')).toBeUndefined()
  })
})

describe('the earliest-FIRE trace note follows the return model', () => {
  const I = plan()
  const found = calcEarliestFIREMC(I, { n: 200 }) as EarliestFireResult
  it('names random draws for assumed returns and resampled history for historical', () => {
    expect(traceEarliestFire(I, found).note).toContain('random draws')
    expect(traceEarliestFire(I, found, 'historicalBlock').note).toContain('historical return blocks')
  })
})
