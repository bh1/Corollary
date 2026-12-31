import { describe, expect, it } from 'vitest'
import { attribute, attributionMetrics, blendInputs, diffInputs, type AttributionGroup, type GroupOf } from './attribution'
import { BASE } from './__fixtures__/baseInputs'
import { randomPlan } from './__fixtures__/randomPlan'
import { calcProjection } from './projection'
import type { FireInputs } from '../types'

const byKey: GroupOf = (key) => ({ id: String(key), label: String(key) })
const A: FireInputs = { ...BASE, annualSpend: 60000, p1Salary: 100000, returnAccum: 0.05, inflation: 0.02 }
const B: FireInputs = { ...A, annualSpend: 70000, p1Salary: 130000, returnAccum: 0.07, inflation: 0.03 }
const sum = (xs: { value: number }[]) => xs.reduce((s, x) => s + x.value, 0)

describe('diffInputs', () => {
  it('lists changed keys only, groups them, and ignores names and derived rates', () => {
    const b = { ...A, annualSpend: 1, p1Name: 'X', effectiveTaxRate: 0.9, spendPhases: [{ label: 'x', amount: 1, startAge: 60, endAge: 70 }] }
    const groups = diffInputs(A, b, k => (k === 'spendPhases' ? { id: 'lists', label: 'Lists' } : { id: 'spend', label: 'Spend' }))
    expect(groups).toEqual([{ id: 'spend', label: 'Spend', keys: ['annualSpend'] }, { id: 'lists', label: 'Lists', keys: ['spendPhases'] }])
  })

  it('a blend takes exactly the masked groups from plan B', () => {
    const groups = diffInputs(A, B, byKey)
    const i = groups.findIndex(g => g.id === 'p1Salary')
    const mixed = blendInputs(A, B, groups, 1 << i)
    expect(mixed.p1Salary).toBe(B.p1Salary)
    expect(mixed.annualSpend).toBe(A.annualSpend)
  })
})

describe('attribute', () => {
  const groups = diffInputs(A, B, byKey)

  it('an additive measure gives each group exactly its own effect', () => {
    const r = attribute(A, B, groups, I => I.annualSpend + 2 * I.p1Salary + 1000 * I.inflation)
    expect(r.method).toBe('exact')
    for (const c of r.contributions) expect(c.value).toBeCloseTo(c.alone, 9)
    expect(r.interacts).toBe(false)
  })

  it('the interaction term of x·y is split evenly: each input gets its own effect plus half of Δx·Δy', () => {
    const two: AttributionGroup[] = groups.filter(g => g.id === 'returnAccum' || g.id === 'inflation')
    const r = attribute(A, B, two, I => I.returnAccum * I.inflation * 1e6)
    const dx = B.returnAccum - A.returnAccum, dy = B.inflation - A.inflation
    const half = (dx * dy * 1e6) / 2
    const of = (id: string) => r.contributions.find(c => c.id === id)!
    expect(of('returnAccum').value).toBeCloseTo(dx * A.inflation * 1e6 + half, 6)
    expect(of('inflation').value).toBeCloseTo(dy * A.returnAccum * 1e6 + half, 6)
    expect(of('returnAccum').value + of('inflation').value).toBeCloseTo(r.total, 9)
  })

  it('sampled permutations still sum exactly to the total and report a standard error', () => {
    const r = attribute(A, B, groups, I => I.returnAccum * I.inflation * 1e6 + I.annualSpend, { sampled: true, permutations: 40 })
    expect(r.method).toBe('sampled')
    expect(sum(r.contributions)).toBeCloseTo(r.total, 6)
    expect(r.contributions.some(c => c.se > 0)).toBe(true)
  })

  it.each([3, 11, 27])('random plans %i: projection metrics are efficient and repeat exactly', (seed) => {
    const a = randomPlan(seed)
    const b = randomPlan(seed + 100)
    const coarse: GroupOf = k => (String(k).startsWith('p1') ? { id: 'p1', label: 'P1' } : String(k).startsWith('p2') ? { id: 'p2', label: 'P2' } : { id: 'hh', label: 'Household' })
    const g = diffInputs(a, b, coarse)
    const m = attributionMetrics().portfolioAt90
    const r = attribute(a, b, g, m.measure)
    expect(sum(r.contributions)).toBeCloseTo(r.total, 3)
    expect(attribute(a, b, g, m.measure)).toEqual(r)
  })

  it('measures the portfolio at 90 on the row Compare shows, not the last year of a longer plan', () => {
    const I = { ...A, p1LifeExp: 97 }
    const proj = calcProjection(I)
    const at90 = proj.find(r => r.p1age === 90)!
    expect(proj[proj.length - 1].p1age).toBeGreaterThan(90)
    expect(proj[proj.length - 1].combined).not.toBe(at90.combined)
    expect(attributionMetrics().portfolioAt90.measure(I)).toBe(at90.combined)
  })

  it('no change attributes nothing', () => {
    const r = attribute(A, A, diffInputs(A, A, byKey), I => I.annualSpend)
    expect(r).toMatchObject({ total: 0, contributions: [], method: 'none' })
  })
})

describe('attribute limits', () => {
  it('refuses more groups than a 32-bit subset mask can hold', () => {
    const many: AttributionGroup[] = Array.from({ length: 31 }, (_, i) => ({ id: `g${i}`, label: `g${i}`, keys: ['annualSpend'] }))
    expect(() => attribute(A, B, many, I => I.annualSpend)).toThrow(/at most 30 groups/)
  })
})
