import { describe, expect, it } from 'vitest'
import { AMORTIZATION, GUYTON_KLINGER, VANGUARD_DYNAMIC, clampSpendMultiplier, flexedDraw, guardrailBands, guardrailStep, selectedSpendRuleId, splitDraw, type DrawSplit, type SpendRuleSetup, type SpendRuleYear } from './spending'
import { calcMonteCarlo, calcProjection } from './engine'
import { monteCarloSetup } from './montecarlo'
import { rng, randomPlan } from './__fixtures__/randomPlan'
import { BASE } from './__fixtures__/baseInputs'
import type { FireInputs } from '../types'

// The guardrail walk as montecarlo.ts wrote it inline before the SpendRule interface.
function inlineWalk(I: FireInputs, draws: DrawSplit[], start: number, growth: number[]) {
  const bands = guardrailBands(draws[0]?.discretionary ?? (I.annualSpend || 0), start, I)
  let port = start, mult = 1, cuts = 0
  const path: number[] = []
  for (let i = 0; i < draws.length; i++) {
    const step = guardrailStep(draws[i]!.discretionary * mult, port, bands)
    const next = clampSpendMultiplier(mult * step.factor)
    if (step.signal === 'cut' && next < mult) cuts++
    mult = next
    port = Math.max(0, (port - flexedDraw(draws[i]!, mult)) * growth[i]!)
    path.push(port)
  }
  return { path, cuts }
}

function ruleWalk(I: FireInputs, draws: DrawSplit[], start: number, growth: number[]) {
  let state = GUYTON_KLINGER.init({ draws, startPortfolio: start, inputs: I, rowRr: draws.map(() => 0.05), bequestTarget: 0 })
  let port = start, cuts = 0
  const path: number[] = []
  for (let i = 0; i < draws.length; i++) {
    const out = GUYTON_KLINGER.step(state, { yearIdx: i, portfolio: port, plannedDraw: draws[i]! })
    if (out.cut) cuts++
    state = out.state
    port = Math.max(0, (port - out.draw) * growth[i]!)
    path.push(port)
  }
  return { path, cuts }
}

describe('Guyton-Klinger as a SpendRule', () => {
  it.each(Array.from({ length: 40 }, (_, i) => i + 1))('plan %i: the rule walks exactly the old inline path on seeded returns', (seed) => {
    const I = randomPlan(seed)
    const setup = monteCarloSetup(I)
    if (!setup) return
    const r = rng(seed * 7919)
    for (let trial = 0; trial < 5; trial++) {
      const growth = setup.draws.map(() => 1 + (r() - 0.5) * 0.6)
      expect(ruleWalk(I, setup.draws, setup.startVal, growth)).toEqual(inlineWalk(I, setup.draws, setup.startVal, growth))
    }
  })

  it('draws come from the projection rows unchanged', () => {
    const setup = monteCarloSetup(BASE)!
    const rows = calcProjection(BASE)
    const first = rows.findIndex(r => r.p1age >= BASE.p1RetireAge)
    expect(setup.draws[0]).toEqual(splitDraw(rows[first]!))
  })

  it('one rule object serves repeated runs: state never leaks between paths', () => {
    expect(calcMonteCarlo(BASE, 1000)).toEqual(calcMonteCarlo(BASE, 1000))
  })
})

type AnyRule = typeof AMORTIZATION | typeof VANGUARD_DYNAMIC
function walk(rule: AnyRule, I: FireInputs, draws: DrawSplit[], start: number, growth: number[], bequestTarget = 0, rowRr = growth.map(g => g - 1)) {
  let state = (rule.init as (s: SpendRuleSetup) => unknown)({ draws, startPortfolio: start, inputs: I, rowRr, bequestTarget })
  let port = start
  const mults: number[] = [], drawn: number[] = []
  for (let i = 0; i < draws.length; i++) {
    const out = (rule.step as (s: unknown, y: SpendRuleYear) => { draw: number; mult: number; state: unknown })(state, { yearIdx: i, portfolio: port, plannedDraw: draws[i]! })
    state = out.state
    mults.push(out.mult)
    drawn.push(out.draw)
    port = Math.max(0, (port - out.draw) * growth[i]!)
  }
  return { mults, drawn, end: port }
}

// The portfolio that funds exactly `draws` at return r and leaves `target` after the last year.
const fundedBy = (draws: DrawSplit[], r: number, target = 0) =>
  draws.reduceRight((pv, d) => d.total + pv / (1 + r), target)

describe('amortization-based withdrawal', () => {
  const n = 30
  const r = 0.04
  const flat = Array.from({ length: n }, () => ({ total: 50_000, discretionary: 40_000 }))
  const steady = Array.from({ length: n }, () => 1 + r)

  it('spends the plan exactly and drains to ~0 at the horizon when returns are exactly the expected rate', () => {
    const out = walk(AMORTIZATION, BASE, flat, fundedBy(flat, r), steady)
    out.mults.forEach(m => expect(m).toBeCloseTo(1, 9))
    expect(out.end).toBeCloseTo(0, 4)
  })

  it('leaves the bequest target instead of zero when one is set', () => {
    const out = walk(AMORTIZATION, BASE, flat, fundedBy(flat, r, 200_000), steady, 200_000)
    out.mults.forEach(m => expect(m).toBeCloseTo(1, 9))
    expect(out.end).toBeCloseTo(200_000, 3)
  })

  it('is the textbook annuity-due payment when the whole draw is lifestyle spending', () => {
    const P = 1_000_000
    const pmt = P * r / (1 - (1 + r) ** -n) / (1 + r)
    const pure = Array.from({ length: n }, () => ({ total: pmt * 1.1, discretionary: pmt * 1.1 }))
    const out = walk(AMORTIZATION, BASE, pure, P, steady)
    expect(out.drawn[0]).toBeCloseTo(pmt, 6)
  })

  it('counts later income: Social Security starting in year 10 lifts spending from year 0', () => {
    const withSs = flat.map((d, i) => (i >= 10 ? { total: d.total - 30_000, discretionary: d.discretionary } : d))
    const start = fundedBy(flat, r)
    expect(walk(AMORTIZATION, BASE, withSs, start, steady).mults[0]).toBeGreaterThan(walk(AMORTIZATION, BASE, flat, start, steady).mults[0])
  })

  it('a flat assumed return overrides the plan rate: a lower one spends less', () => {
    const start = fundedBy(flat, r)
    const conservative = walk(AMORTIZATION, { ...BASE, abwReturn: 0.02 }, flat, start, steady)
    expect(conservative.mults[0]).toBeLessThan(1)
  })

  it('cuts after a crash, never below the 75% floor', () => {
    const crash = steady.map((g, i) => (i === 0 ? 0.85 : i < 4 ? 0.7 : g))
    const out = walk(AMORTIZATION, BASE, flat, fundedBy(flat, r), crash, 0, steady.map(g => g - 1))
    expect(out.mults[1]).toBeLessThan(out.mults[0])
    expect(out.mults[1]).toBeGreaterThan(0.75)
    expect(out.mults[out.mults.length - 1]).toBe(0.75)
    out.mults.forEach(m => expect(m).toBeGreaterThanOrEqual(0.75))
  })
})

describe('Vanguard dynamic spending', () => {
  const draws = Array.from({ length: 25 }, () => ({ total: 40_000, discretionary: 30_000 }))
  const start = 1_000_000

  it('holds the plan in year one and stays put while the portfolio only funds the draw', () => {
    const out = walk(VANGUARD_DYNAMIC, BASE, draws, start, draws.map(() => 1 + 40_000 / (start - 40_000)))
    out.mults.forEach(m => expect(m).toBeCloseTo(1, 9))
  })

  it('raises real spending at most 5% a year after a boom', () => {
    const out = walk(VANGUARD_DYNAMIC, BASE, draws, start, draws.map(() => 1.5))
    expect(out.mults[1]).toBeCloseTo(1.05, 9)
    expect(out.mults[2]).toBeCloseTo(1.05 ** 2, 9)
  })

  it('cuts real spending at most 2.5% a year after a crash', () => {
    const out = walk(VANGUARD_DYNAMIC, BASE, draws, start, draws.map(() => 0.6))
    expect(out.mults[1]).toBeCloseTo(0.975, 9)
    expect(out.mults[2]).toBeCloseTo(0.975 ** 2, 9)
  })

  it('honours custom caps', () => {
    const I = { ...BASE, vanguardRaiseCap: 0.1, vanguardCutCap: 0.05 }
    expect(walk(VANGUARD_DYNAMIC, I, draws, start, draws.map(() => 1.5)).mults[1]).toBeCloseTo(1.1, 9)
    expect(walk(VANGUARD_DYNAMIC, I, draws, start, draws.map(() => 0.6)).mults[1]).toBeCloseTo(0.95, 9)
  })
})

describe('spending rule choice', () => {
  it("uses the plan's rule, and Guyton-Klinger for an unknown one", () => {
    expect(selectedSpendRuleId({ spendRule: 'abw' })).toBe('abw')
    expect(selectedSpendRuleId({ spendRule: 'vanguard' })).toBe('vanguard')
    expect(selectedSpendRuleId({ spendRule: 'nope' as never })).toBe('guytonKlinger')
  })

  it('lifestyle spending bands and lifetime figures are ordered; the worst year sits inside the 75%–150% bound', () => {
    const mc = calcMonteCarlo(BASE, 1000)!
    mc.spendBands.p50.forEach((m, i) => {
      expect(mc.spendBands.p10[i]).toBeLessThanOrEqual(m)
      expect(m).toBeLessThanOrEqual(mc.spendBands.p90[i]!)
    })
    expect(mc.p10LifetimeSpend).toBeGreaterThan(0)
    expect(mc.p10LifetimeSpend).toBeLessThanOrEqual(mc.medianLifetimeSpend)
    expect(mc.medianWorstYearMult).toBeGreaterThanOrEqual(0.75)
    expect(mc.medianWorstYearMult).toBeLessThanOrEqual(1)
  })
})
