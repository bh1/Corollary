import { describe, it, expect } from 'vitest'
import { BASE } from '../calc/__fixtures__/baseInputs'
import { withDerivedTaxRates } from '../calc/engine'
import { calcSensitivity } from '../calc/sensitivity'
import { traceSwing } from '../calc/trace/swingTree'
import type { SensitivityResult, SensitivityRow } from '../types/index'
import { fillFormula } from './sources'

const row = (over: Partial<SensitivityRow> = {}): SensitivityRow => ({
  id: 'return', label: 'Investment return', downLabel: '3% / 2%', upLabel: '5% / 4%', down: 0.62, up: 0.9, swing: 0.28, ...over,
})
const result = (over: Partial<SensitivityResult> = {}): SensitivityResult => ({
  metric: 'successRate', baseline: 0.8, rows: [row()], noEffect: [], notApplicable: [], horizonAge: 70, ...over,
})

describe('the tornado swing trace', () => {
  it('is the gap between the two runs, with the baseline beside them', () => {
    const t = traceSwing(result(), 'return')!
    expect(t.value).toBeCloseTo(0.28, 12)
    const [base, down, up] = t.children!
    expect([base.value, down.value, up.value]).toEqual([0.8, 0.62, 0.9])
    expect(t.compute!(t.children!.map(c => c.value))).toBeCloseTo(t.value, 9)
    expect(fillFormula(t)).toBe('|90% − 62%|')
    expect(down.label).toContain('3% / 2%')
  })

  it('counts a plan where no age works as one year past the search', () => {
    const r = result({ metric: 'earliestAge', baseline: 55, rows: [row({ down: null, up: 52, swing: 19 })] })
    const t = traceSwing(r, 'return')!
    const down = t.children![1]
    expect(down.value).toBe(71)
    expect(down.note).toContain('age 71')
    expect(t.compute!(t.children!.map(c => c.value))).toBe(19)
    expect(t.format).toBe('years')
  })

  it('has no tree for an input with no row', () => {
    expect(traceSwing(result({ noEffect: ['Investment return'], rows: [] }), 'return')).toBeNull()
    expect(traceSwing(result(), 'spend')).toBeNull()
  })

  it('matches the engine on a real plan', () => {
    const I = withDerivedTaxRates({ ...BASE })
    const r = calcSensitivity(I, 'portfolio')
    expect(r.rows.length).toBeGreaterThan(0)
    for (const x of r.rows) {
      const t = traceSwing(r, x.id)!
      expect(t.value).toBe(x.swing)
      expect(t.compute!(t.children!.map(c => c.value))).toBeCloseTo(x.swing, 6)
      expect(new Set(t.children!.map(c => c.id)).size).toBe(3)
    }
  })
})
