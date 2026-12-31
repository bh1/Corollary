import { describe, expect, it } from 'vitest'
import { calcEarliestFIRE, calcMonteCarlo, calcMonteCarloRate, calcProjection } from './engine'
import { BASE } from './__fixtures__/baseInputs'
import { SLOWEST_PLAN } from './__fixtures__/slowestPlan'
import type { FireInputs } from '../types'

function deepFreeze<T>(v: T): T {
  if (v && typeof v === 'object' && !Object.isFrozen(v)) {
    Object.freeze(v)
    for (const k of Object.keys(v)) deepFreeze((v as Record<string, unknown>)[k])
  }
  return v
}

const frozen = (I: FireInputs): FireInputs => deepFreeze(structuredClone(I))
const PLANS: [string, FireInputs][] = [['BASE', BASE], ['slowest plan', SLOWEST_PLAN]]

// Callers re-run the engine on many plans per user action (optimizer, attribution, sensitivity). These pin that a
// run depends only on its inputs: no mutation of them, no state carried from one call to the next.
describe('engine determinism', () => {
  it.each(PLANS)('%s: repeated projections are identical and the inputs are not mutated', (_, plan) => {
    const I = frozen(plan)
    const first = calcProjection(I)
    expect(calcProjection(I)).toEqual(first)
    expect(I).toEqual(plan)
  })

  it('a different plan in between leaves no trace (A, B, A)', () => {
    const A = frozen(BASE)
    const B = frozen(SLOWEST_PLAN)
    const a1 = calcProjection(A)
    const b1 = calcProjection(B)
    expect(calcProjection(A)).toEqual(a1)
    expect(calcProjection(B)).toEqual(b1)
    expect(calcEarliestFIRE(A)).toBe(calcEarliestFIRE(A))
  })

  it.each(PLANS)('%s: seeded Monte Carlo repeats exactly across calls and after another plan', (_, plan) => {
    const I = frozen(plan)
    const other = frozen(plan === BASE ? SLOWEST_PLAN : BASE)
    const rate = calcMonteCarloRate(I, 1000)
    const full = calcMonteCarlo(I, 1000)
    calcMonteCarlo(other, 1000)
    expect(calcMonteCarloRate(I, 1000)).toBe(rate)
    expect(calcMonteCarlo(I, 1000)).toEqual(full)
    expect(full?.successRate).toBe(rate)
  })
})
