import { describe, it, expect, vi } from 'vitest'

// PLAN's ages and the expected phase years assume 2026, and DEF stamps currentYear from the
// clock at load, so the clock is pinned before the static imports below evaluate.
vi.hoisted(() => {
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(new Date(2026, 5, 1, 12))
})
import { calcProjection, calcFPL } from '../../calc/engine'
import { withDerivedTaxRates } from '../../calc/tax'
import { DEF } from '../../state/defaults'
import type { FireInputs } from '../../types/index'
import { buildDrawdownGuide } from './drawdownPlan'

const PLAN: FireInputs = {
  ...DEF,
  p1Name: 'Alex', p2Name: 'Sam', p2Enabled: 1,
  p1BirthYear: 1978, p2BirthYear: 1989, p1Age: 48, p2Age: 37,
  p1RetireAge: 63, p2RetireAge: 54, p1LifeExp: 92, p2LifeExp: 94,
  p1Salary: 130_000, p2Salary: 70_000, p1SS: 32_000, p1SSAge: 68, p2SS: 21_000, p2SSAge: 69,
  annualSpend: 72_000, currentAnnualSpend: 78_000,
  p1Trad401kBalance: 420_000, p1RothIraBalance: 340_000, p1TaxableBalance: 330_000, p1CashBalance: 25_000,
  returnAccum: 0.075, returnRetire: 0.055, inflation: 0.028, taxableGainFraction: 0.4,
  benchmarkPremium: 30_000, p1HCCost: 17_000, p2HCCost: 13_000, acaStateExpanded: 1, acaHouseholdSize: 2,
  homeEnabled: 0, currentAnnualRent: 0,
}

const guideFor = (over: Partial<FireInputs>) => {
  const I = withDerivedTaxRates({ ...PLAN, ...over })
  return { I, guide: buildDrawdownGuide(I, calcProjection(I)) }
}

describe('buildDrawdownGuide', () => {
  it('splits a covered-then-ACA plan into those two phases, ending at Medicare', () => {
    const { guide } = guideFor({ p1CoveredByPartnerPlan: 1, coveredYearsRothFirst: 1, acaTaxFreeFirst: 2 })
    const [covered, aca] = guide.phases
    expect(covered).toMatchObject({ kind: 'covered', order: 'roth-first', startYear: 2041, endYear: 2042, years: 2 })
    expect(aca!.kind).toBe('aca')
    expect(aca!.startYear).toBe(2043)
    expect(guide.phases[guide.phases.length - 1]!.endYear).toBe(2053)
    expect(guide.phases.slice(1).every(p => p.kind === 'aca')).toBe(true)
  })

  it('explains the covered years in plain terms, naming whose plan', () => {
    const { guide } = guideFor({ p1CoveredByPartnerPlan: 1, coveredYearsRothFirst: 1 })
    const s = guide.phases[0]!.summary
    expect(s).toContain("Alex is on Sam's employer plan while Sam works")
    expect(s).toContain('nothing is sold from taxable')
  })

  it('says how to keep taxable when covered years use the normal order', () => {
    const { guide } = guideFor({ p1CoveredByPartnerPlan: 1, coveredYearsRothFirst: 0 })
    expect(guide.phases[0]).toMatchObject({ kind: 'covered', order: 'normal' })
    expect(guide.phases[0]!.summary).toContain("While on a partner's plan, draw Roth before taxable and 401(k)?")
    expect(guide.phases[0]!.taxable[1]).toBeLessThan(guide.phases[0]!.taxable[0] * 1.2)
  })

  it('reports the order used, income range and headroom for taxable-then-Roth years', () => {
    const { guide, I } = guideFor({ p1CoveredByPartnerPlan: 1, coveredYearsRothFirst: 1, acaTaxFreeFirst: 2 })
    const aca = guide.phases.find(p => p.kind === 'aca')!
    expect(guide.cliff).toBe(calcFPL(I) * 4)
    expect(aca.order).toBe('taxable-then-roth')
    expect(aca.headroom).toBeCloseTo(guide.cliff - aca.magiHi, 6)
    expect(aca.summary).toContain('Taxable is sold first')
    expect(aca.summary).toContain('gain share')
    expect(aca.who).toEqual(['Sam'])
  })

  it('describes Roth first as adding nothing to income', () => {
    const { guide } = guideFor({ p1CoveredByPartnerPlan: 1, coveredYearsRothFirst: 1, acaTaxFreeFirst: 1 })
    const aca = guide.phases.find(p => p.kind === 'aca')!
    expect(aca.order).toBe('roth-first')
    expect(aca.summary).toContain('Roth withdrawals add nothing to income')
    expect(aca.magiHi).toBeLessThan(guide.cliff)
  })

  it('flags years over the cliff under the normal order and says how to fix it', () => {
    const { guide } = guideFor({ p1CoveredByPartnerPlan: 1, acaTaxFreeFirst: 0, p1TaxableBalance: 20_000, p1CashBalance: 0 })
    const bad = guide.phases.find(p => p.kind === 'aca' && p.overCliffYears > 0)
    expect(bad).toBeDefined()
    expect(bad!.order).toBe('normal')
    expect(bad!.summary).toContain('loses the whole subsidy')
    expect(bad!.summary).toContain('Roth first or Taxable, then Roth')
  })

  it('without partner coverage the ACA phase starts at retirement', () => {
    const { guide } = guideFor({ acaTaxFreeFirst: 0 })
    expect(guide.phases[0]).toMatchObject({ kind: 'aca', startYear: 2041 })
    expect(guide.phases[0]!.who).toContain('Alex')
  })

  it('matches the verb to one person or two', () => {
    const { guide } = guideFor({ acaTaxFreeFirst: 1 })
    const both = guide.phases.find(p => p.who.length === 2)
    expect(both!.summary).toContain(`${both!.who.join(' and ')} are on a marketplace plan`)
    const solo = guideFor({ acaTaxFreeFirst: 1, p2Enabled: 0, filingStatus: 'single' }).guide.phases[0]!
    expect(solo.summary).toContain('Alex is on a marketplace plan')
  })

  it('marks the options in use', () => {
    const on = guideFor({ acaTaxFreeFirst: 2, coveredYearsRothFirst: 1 }).guide.options
    expect(Object.fromEntries(on.map(o => [o.id, o.active]))).toEqual({
      normal: false, 'roth-first': false, 'taxable-then-roth': true, 'covered-roth-first': true,
    })
    const off = guideFor({}).guide.options
    expect(off.filter(o => o.active).map(o => o.id)).toEqual(['normal'])
  })

  it('every option says why and what to watch', () => {
    for (const o of guideFor({}).guide.options) {
      expect(o.why.length).toBeGreaterThan(20)
      expect(o.watch.length).toBeGreaterThan(20)
    }
  })

  it('has no phases when nobody retires before Medicare', () => {
    expect(guideFor({ p1RetireAge: 66, p2RetireAge: 67 }).guide.phases).toEqual([])
  })

  it('states the conditions under which the ACA order applies, with the cliff in dollars', () => {
    const { guide } = guideFor({})
    expect(guide.gateNote).toContain('benchmark premium')
    expect(guide.gateNote).toContain('$')
  })
})
