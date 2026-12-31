import { test } from 'vitest'
import { calcEarliestFIRE, calcEarliestFIREMC, calcMonteCarloRate, calcProjection, calcSensitivity, optimize } from './engine'
import { randomPlan } from './__fixtures__/randomPlan'
import { BASE } from './__fixtures__/baseInputs'
import { SLOWEST_PLAN } from './__fixtures__/slowestPlan'
import type { FireInputs } from '../types'

const SINGLE: FireInputs = { ...BASE, p2Enabled: 0, filingStatus: 'single', p2Salary: 0 }

test('calcProjection', { timeout: 120_000 }, async ({ bench }) => {
  await bench.compare(
    bench('BASE', () => { calcProjection(BASE) }),
    bench('single filer', () => { calcProjection(SINGLE) }),
    bench('slowest plan', () => { calcProjection(SLOWEST_PLAN) }),
  )
})

test('calcMonteCarloRate', { timeout: 120_000 }, async ({ bench }) => {
  await bench.compare(
    bench('BASE, 1k paths', () => { calcMonteCarloRate(BASE, 1_000) }),
    bench('BASE, 10k paths', () => { calcMonteCarloRate(BASE, 10_000) }),
    bench('slowest plan, 1k paths', () => { calcMonteCarloRate(SLOWEST_PLAN, 1_000) }),
  )
})

test('searches', { timeout: 300_000 }, async ({ bench }) => {
  await bench('calcEarliestFIRE, BASE', () => { calcEarliestFIRE(BASE) }).run({ iterations: 20, time: 0 })
  await bench('calcEarliestFIREMC, BASE', () => { calcEarliestFIREMC(BASE) }).run({ iterations: 5, time: 0 })
  await bench('calcSensitivity portfolio, BASE', () => { calcSensitivity(BASE, 'portfolio') }).run({ iterations: 3, time: 0 })
})

// The plan optimizer's budget: stage 1 within 10 s across 4 workers, so a single-threaded run here should stay under ~40 s.
// Random plan 16 has the widest grid (400 stage-1 candidates), random plan 6 the slowest earliest-age search of the 40,
// and the slowest plan the costliest evaluation.
test('plan optimizer', { timeout: 600_000 }, async ({ bench }) => {
  const once = { iterations: 2, time: 0, warmupIterations: 0, warmupTime: 0 }
  for (const [name, I] of [['slowest plan', SLOWEST_PLAN], ['random plan 16', randomPlan(16)]] as const) {
    for (const objective of ['earliest', 'spend', 'legacy'] as const) {
      await bench(`optimize ${objective}, ${name}`, () => { optimize(I, { objective, mode: 'normal' }) }).run(once)
    }
  }
  await bench('optimize earliest, random plan 6', () => { optimize(randomPlan(6), { objective: 'earliest', mode: 'normal' }) }).run(once)
})
