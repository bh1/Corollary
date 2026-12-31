import { describe, it, expect } from 'vitest'
import { BASE } from '../calc/__fixtures__/baseInputs'
import { calcProjection, coastTargetAt, planCoastFIRE, withDerivedTaxRates } from '../calc/engine'
import { traceCoastFIRE } from '../calc/trace/coastTree'
import { fmtK, fmtPct } from '../format/index'
import { buildCoastTip } from '../utils/coastTip'
import type { FireInputs } from '../types/index'

const tipAndTree = (over: Partial<FireInputs>) => {
  const I = withDerivedTaxRates({ ...BASE, ...over })
  const proj = calcProjection(I)
  const tree = traceCoastFIRE(I, proj)
  const tip = buildCoastTip(I, coastTargetAt(I, proj), planCoastFIRE(I, proj))
  const find = (id: string) => {
    const walk = (n: typeof tree): typeof tree | undefined => n.id === id ? n : (n.children ?? []).map(walk).find(Boolean)
    return walk(tree)!
  }
  return { I, tree, tip, find }
}

describe('the CoastFIRE tooltip and the trace', () => {
  it.each([
    ['the base plan', {}],
    ['retiring after 65', { p1RetireAge: 66 }],
    ['healthcare growing above inflation', { healthcareInflationExcess: 0.02 }],
  ])('give the same numbers: %s', (_n, over) => {
    const { tree, tip, find } = tipAndTree(over)
    expect(tip).toContain(fmtK(find('target').value))
    expect(tip).toContain(fmtPct(find('rr').value))
    expect(tip).toContain(`^${find('yrs').value} yrs`)
    expect(tip).toContain(`= ${fmtK(tree.value)}`)
  })

  it.each([
    ['already retired', { p1RetireAge: 38 }],
    ['a blank retirement age', { p1RetireAge: 0 }],
  ])('both say nothing is discounted: %s', (_n, over) => {
    const { tree, tip, find } = tipAndTree(over)
    expect(tip).toMatch(/nothing to grow/)
    expect(tip).not.toMatch(/real return/)
    expect(tip).toContain(fmtK(tree.value))
    expect(tree.value).toBe(find('target').value)
  })

  it('no longer describes a 65-year-old retirement when the age is blank', () => {
    expect(tipAndTree({ p1RetireAge: 0 }).tip).not.toMatch(/age 0|age 65/)
  })
})
