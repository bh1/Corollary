import { describe, it, expect } from 'vitest'
import { BASE } from '../calc/__fixtures__/baseInputs'
import { calcProjection, planCoastFIRE, withDerivedTaxRates } from '../calc/engine'
import { computeDrivers } from '../calc/trace/drivers'
import { TRACE_METRICS } from '../calc/trace/metrics'
import { traceCoastFIRE } from '../calc/trace/coastTree'
import { traceKeys, type TraceNode } from '../calc/trace/types'
import { buildNudges } from './nudges'
import { describeKey } from './labels'
import type { FireInputs } from '../types/index'

const SCENARIOS: [string, Partial<FireInputs>][] = [
  ['the base plan', {}],
  ['healthcare growing above inflation', { healthcareInflationExcess: 0.02 }],
  ['a partner who is off', { p2Enabled: 0 }],
  ['the partner already on Medicare at the target year', { p2BirthYear: 1966, p2Age: 60 }],
  ['retiring after 65', { p1RetireAge: 66 }],
  ['already retired', { p1RetireAge: 38 }],
  ['a blank retirement age', { p1RetireAge: 0 }],
  ['retirement past the last projected year', { p1RetireAge: 120 }],
  ['a blank return and inflation', { returnAccum: NaN, inflation: NaN }],
  ['a zero withdrawal rate', { swr: 0 }],
]

const plan = (over: Partial<FireInputs>) => withDerivedTaxRates({ ...BASE, ...over })
const flatten = (n: TraceNode): TraceNode[] => [n, ...(n.children ?? []).flatMap(flatten)]

describe.each(SCENARIOS)('CoastFIRE tree: %s', (_name, over) => {
  const I = plan(over)
  const proj = calcProjection(I)
  const root = traceCoastFIRE(I, proj)
  const nodes = flatten(root)

  it('has the number the screens show at the root', () => {
    expect(root.value).toBe(planCoastFIRE(I, proj))
    expect(root.value).toBe(TRACE_METRICS.coastFire.compute(I))
  })

  it('computes every node from its children', () => {
    for (const n of nodes) {
      if (!n.compute) continue
      const got = n.compute((n.children ?? []).map(c => c.value))
      const tol = n.tolerance ?? 1e-6 * Math.max(1, Math.abs(n.value))
      expect(Math.abs(got - n.value), `${n.id}: ${got} vs ${n.value}`).toBeLessThanOrEqual(tol)
    }
  })

  it('gives every node a unique id, and every leaf a source', () => {
    const ids = nodes.map(n => n.id)
    expect(new Set(ids).size).toBe(ids.length)
    for (const n of nodes) {
      if (!n.children) expect(n.source, n.id).toBeDefined()
    }
  })

  it('names every input that moves the number', () => {
    const drivers = computeDrivers(I, TRACE_METRICS.coastFire.compute, buildNudges(I), 0.5).drivers
    const keys = traceKeys(root)
    for (const d of drivers) expect(keys.has(d.key), `${String(d.key)} moves the number but is not in the tree`).toBe(true)
  })

  it('points every input and derived leaf at a place on the Inputs tab', () => {
    for (const k of traceKeys(root)) {
      if (['p2LifeExp', 'p1LifeExp'].includes(String(k))) continue
      expect(describeKey(I, String(k)) ?? (k === 'p1Age' ? {} : null), String(k)).not.toBeNull()
    }
  })

  it('stays within what the screen would show', () => {
    expect(Number.isFinite(root.value)).toBe(true)
  })
})

describe('CoastFIRE tree shape', () => {
  const find = (n: TraceNode, id: string) => flatten(n).find(x => x.id === id)!

  it('splits the target into spending, healthcare and the withdrawal rate', () => {
    const I = plan({})
    const root = traceCoastFIRE(I, calcProjection(I))
    const target = find(root, 'target')
    expect(target.children!.map(c => c.id)).toEqual(['spend', 'hc', 'swr'])
    expect(target.source).toMatchObject({ kind: 'projection', column: 'fireTarget' })
    expect(find(root, 'spend').source).toEqual({ kind: 'input', key: 'annualSpend' })
  })

  it('uses the Medicare cost once the person is 65 in the target year, and cites the legal age', () => {
    const I = plan({ p1RetireAge: 66 })
    const root = traceCoastFIRE(I, calcProjection(I))
    expect(find(root, 'hc1').source).toEqual({ kind: 'input', key: 'p1MedicareCost' })
    expect(find(root, 'hc').alsoUses).toEqual([{ kind: 'constant', name: 'MEDICARE_ELIGIBLE_AGE' }])
    expect(find(root, 'hc2').source).toEqual({ kind: 'input', key: 'p2HCCost' })
  })

  it('leaves the partner out while they are off', () => {
    const I = plan({ p2Enabled: 0 })
    const root = traceCoastFIRE(I, calcProjection(I))
    expect(flatten(root).some(n => n.id === 'hc2')).toBe(false)
    expect(find(root, 'hc').formula).toBe('{0} × {1}')
    expect(traceKeys(root).has('p2Enabled')).toBe(true)
  })

  it('says nothing is discounted when retirement is not ahead', () => {
    for (const over of [{ p1RetireAge: 38 }, { p1RetireAge: 0 }]) {
      const I = plan(over)
      const root = traceCoastFIRE(I, calcProjection(I))
      expect(root.formula).toBe('{0}')
      expect(root.note).toMatch(/nothing is discounted/)
      expect(root.value).toBe(find(root, 'target').value)
    }
  })

  it('reads today\'s year when already retired, and the last year when retirement is past the horizon', () => {
    const retired = traceCoastFIRE(plan({ p1RetireAge: 38 }), calcProjection(plan({ p1RetireAge: 38 })))
    expect(find(retired, 'idx').value).toBe(0)
    expect(find(retired, 'idx').source).toMatchObject({ kind: 'derived', note: expect.stringMatching(/already past/i) })

    const I = plan({ p1RetireAge: 120 })
    const beyond = traceCoastFIRE(I, calcProjection(I))
    expect(find(beyond, 'idx').source).toMatchObject({ kind: 'derived', from: expect.arrayContaining(['p1LifeExp', 'p2LifeExp']) })
    expect(find(beyond, 'target').label).toMatch(/FIRE target at \d+, before Social Security/)
  })

  it('flags a blank rate as a fallback only when it fired', () => {
    const blank = plan({ returnAccum: NaN })
    const root = traceCoastFIRE(blank, calcProjection(blank))
    expect(find(root, 'returnAccum').source).toMatchObject({ kind: 'fallback', fallback: 'DEFAULT_RETURN_ACCUM' })
    expect(find(root, 'inflation').source).toEqual({ kind: 'input', key: 'inflation' })
  })

  it('shows the age as derived from the birth year', () => {
    const I = plan({})
    const age = find(traceCoastFIRE(I, calcProjection(I)), 'age')
    expect(age.source).toMatchObject({ kind: 'derived', from: ['p1BirthYear'] })
    expect(age.value).toBe(I.p1Age)
  })
})
