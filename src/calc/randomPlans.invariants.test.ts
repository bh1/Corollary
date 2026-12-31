import { describe, expect, it } from 'vitest'
import { calcProjection } from './engine'
import { randomPlan } from './__fixtures__/randomPlan'
import type { ProjectionRow } from '../types'

const SEEDS = Array.from({ length: 40 }, (_, i) => i + 1)
const endOf = (rows: ProjectionRow[]): number => (rows[rows.length - 1] as ProjectionRow).combined

describe('random plans: invariants no hand-picked case would cover', () => {
  const BALANCES = ['p1k401', 'p1Roth', 'p1Taxable', 'p1HSA', 'p1Cash', 'p2k401', 'p2Roth', 'p2Taxable', 'p2HSA', 'p2Cash'] as const
  const TAXES = ['ordinaryTax', 'ltcgTax', 'ssTax', 'niit', 'irmaaSurcharge', 'addlStateTax', 'rothConvAmt'] as const

  it.each(SEEDS)('plan %i: every figure is finite, no balance or tax is negative, and the household is the sum of its people', (seed) => {
    const rows = calcProjection(randomPlan(seed))
    for (const row of rows) {
      const r = row as unknown as Record<string, unknown>
      for (const [k, v] of Object.entries(r)) if (typeof v === 'number') expect(Number.isFinite(v), `${k} at age ${row.p1age}`).toBe(true)
      for (const k of BALANCES) expect(row[k], `${k} at age ${row.p1age}`).toBeGreaterThanOrEqual(-0.5)
      for (const k of TAXES) expect(row[k], `${k} at age ${row.p1age}`).toBeGreaterThanOrEqual(-0.5)
      expect(Math.abs(row.combined - (row.p1Total + row.p2Total)), `combined at age ${row.p1age}`).toBeLessThan(2)
    }
  })

  it.each(SEEDS)('plan %i: more spending, healthcare or a benefit cut never ends richer, more Social Security never poorer, and a rerun is identical', (seed) => {
    const I = randomPlan(seed)
    const base = calcProjection(I)
    expect(calcProjection(I)).toEqual(base)
    const end = endOf(base)
    expect(endOf(calcProjection({ ...I, annualSpend: I.annualSpend * 1.2, currentAnnualSpend: I.currentAnnualSpend * 1.2 }))).toBeLessThanOrEqual(end + 1)
    expect(endOf(calcProjection({ ...I, p1HCCost: 0, p2HCCost: 0 }))).toBeGreaterThanOrEqual(end - 1)
    expect(endOf(calcProjection({ ...I, p1SS: I.p1SS + 10000, p2SS: I.p2SS + 5000 }))).toBeGreaterThanOrEqual(end - 1)
    const none = endOf(calcProjection({ ...I, ssCutEnabled: 0 }))
    expect(endOf(calcProjection({ ...I, ssCutEnabled: 1, ssCutYear: 2034, ssCutPayablePct: 0.7 }))).toBeLessThanOrEqual(none + 1)
  })
})
