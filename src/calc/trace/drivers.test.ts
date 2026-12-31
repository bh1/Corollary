import { describe, it, expect } from 'vitest'
import { BASE } from '../__fixtures__/baseInputs'
import { calcProjection } from '../projection'
import { planCoastFIRE } from '../fire'
import { withDerivedTaxRates } from '../tax'
import { computeDrivers, type Nudge } from './drivers'
import { TRACE_METRICS } from './metrics'
import type { FireInputs } from '../../types/index'

const nudge = (key: keyof FireInputs, how: string, f: (I: FireInputs) => FireInputs): Nudge => ({ key, how, apply: f })

describe('computeDrivers', () => {
  const measure = (I: FireInputs) => I.annualSpend * 2 - I.swr * 1000

  it('measures each change against the unchanged plan, largest effect first', () => {
    const nudges = [
      nudge('swr', 'higher', I => ({ ...I, swr: I.swr + 0.01 })),
      nudge('annualSpend', 'higher', I => ({ ...I, annualSpend: I.annualSpend + 5000 })),
      nudge('p1Salary', 'higher', I => ({ ...I, p1Salary: I.p1Salary + 1000 })),
    ]
    const r = computeDrivers(BASE, measure, nudges)
    expect(r.base).toBe(measure(BASE))
    expect(r.tried).toBe(3)
    expect(r.drivers.map(d => d.key)).toEqual(['annualSpend', 'swr'])
    expect(r.drivers[0].delta).toBe(10000)
    expect(r.drivers[1].delta).toBeCloseTo(-10)
    expect(r.drivers[0].ratio).toBeCloseTo(10000 / Math.abs(r.base))
  })

  it('drops an input that leaves the number within epsilon', () => {
    const r = computeDrivers(BASE, measure, [nudge('swr', 'tiny', I => ({ ...I, swr: I.swr + 0.0001 }))], 0.5)
    expect(r.drivers).toEqual([])
  })

  it('leaves the caller\'s inputs untouched', () => {
    const frozen = Object.freeze({ ...BASE })
    expect(() => computeDrivers(frozen, measure, [nudge('swr', 'higher', I => ({ ...I, swr: 0.05 }))])).not.toThrow()
  })

  it('refreshes derived tax rates on every nudged copy', () => {
    const seen: number[] = []
    const probe = (I: FireInputs) => { seen.push(I.effectiveTaxRate); return 0 }
    computeDrivers(withDerivedTaxRates(BASE), probe, [nudge('p1Salary', 'higher', I => ({ ...I, p1Salary: I.p1Salary * 3 }))])
    expect(seen[1]).not.toBe(seen[0])
  })
})

describe('TRACE_METRICS.coastFire', () => {
  it('is the number the screens show', () => {
    const I = withDerivedTaxRates(BASE)
    expect(TRACE_METRICS.coastFire.compute(I)).toBe(planCoastFIRE(I, calcProjection(I)))
  })
})
