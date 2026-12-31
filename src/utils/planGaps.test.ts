import { describe, it, expect, vi, afterEach } from 'vitest'
import { DEF } from '../state/defaults'
import type { FireInputs } from '../types/index'
import { planGaps, personsWithGaps, firstMissingSection } from './planGaps'

const NONE = { p1: false, p2: false }

const CORE_COUPLE: FireInputs = {
  ...DEF,
  p1Name: 'Morgan', p1BirthYear: 1980, p1RetireAge: 55, p1LifeExp: 90, p1Salary: 120000,
  p2Name: 'Casey', p2BirthYear: 1982, p2RetireAge: 58, p2LifeExp: 90, p2Salary: 90000,
  p2Enabled: 1,
}

afterEach(() => { vi.useRealTimers() })

const sections = (inputs: FireInputs, dismissed = NONE) =>
  personsWithGaps(inputs, dismissed).map((g) => [g.person, g.name, g.items.map((i) => i.sectionId)])

describe('planGaps', () => {
  it('a Core-only couple lists both people with both items', () => {
    expect(sections(CORE_COUPLE)).toEqual([
      ['p1', 'Morgan', ['social-security', 'healthcare']],
      ['p2', 'Casey', ['social-security', 'healthcare']],
    ])
    expect(firstMissingSection(personsWithGaps(CORE_COUPLE, NONE))).toBe('social-security')
  })

  it('once Person 1 has a benefit, claiming age, ACA premium and Medicare cost, only Person 2 is listed', () => {
    const inputs = { ...CORE_COUPLE, p1SS: 24000, p1SSAge: 67, p1HCCost: 9000, p1MedicareCost: 2400 }
    expect(sections(inputs)).toEqual([['p2', 'Casey', ['social-security', 'healthcare']]])
  })

  it('a benefit above 0 with claiming age 0 is listed under Social Security', () => {
    const inputs = { ...CORE_COUPLE, p1SS: 24000, p1SSAge: 0 }
    const ss = personsWithGaps(inputs, NONE)[0].items.find((i) => i.sectionId === 'social-security')
    expect(ss).toMatchObject({ claimingAgeOnly: true })
  })

  it('a benchmark premium does not stand in for the flat ACA cost: the FIRE target reads only the flat figure', () => {
    const inputs = { ...CORE_COUPLE, p1RetireAge: 55, benchmarkPremium: 20000, p1MedicareCost: 0 }
    const hc = personsWithGaps(inputs, NONE)[0].items.find((i) => i.sectionId === 'healthcare')
    expect(hc).toMatchObject({ acaMissing: true, medicareMissing: true })
    const withFlat = { ...inputs, p1HCCost: 15000 }
    expect(personsWithGaps(withFlat, NONE)[0].items.find((i) => i.sectionId === 'healthcare')).toMatchObject({ acaMissing: false, medicareMissing: true })
  })

  it('does not ask for an ACA premium from someone covered by a partner\'s plan until Medicare', () => {
    const inputs = { ...CORE_COUPLE, p1Age: 47, p1RetireAge: 58, p2Age: 40, p2RetireAge: 59, p1CoveredByPartnerPlan: 1 as const, p1MedicareCost: 2400 }
    expect(sections(inputs).find((s) => s[0] === 'p1')?.[2] ?? []).not.toContain('healthcare')
    expect(sections({ ...inputs, p1CoveredByPartnerPlan: 0 as const }).find((s) => s[0] === 'p1')?.[2]).toContain('healthcare')
  })

  it('ages people from the plan\'s year, not the wall clock', () => {
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(new Date('2026-06-01T12:00:00Z'))
    const inputs = { ...CORE_COUPLE, currentYear: 2030, p1BirthYear: 1965, p1RetireAge: 60, p1HCCost: 0, p1MedicareCost: 2400 }
    const hc = personsWithGaps(inputs, NONE)[0].items.find((i) => i.sectionId === 'healthcare')
    expect(hc).toBeUndefined()
  })

  it('retiring at 65 or later never misses the ACA half', () => {
    const inputs = { ...CORE_COUPLE, p1RetireAge: 65, p1MedicareCost: 2400 }
    expect(sections(inputs)[0]).toEqual(['p1', 'Morgan', ['social-security']])
  })

  it('a person already past 65 never misses the ACA half, and the Medicare half is unaffected', () => {
    const birthYear = new Date().getFullYear() - 68
    const inputs = { ...CORE_COUPLE, p1BirthYear: birthYear, p1RetireAge: 60, p1MedicareCost: 0 }
    const hc = personsWithGaps(inputs, NONE)[0].items.find((i) => i.sectionId === 'healthcare')
    expect(hc).toMatchObject({ acaMissing: false, medicareMissing: true })
    const covered = { ...inputs, p1MedicareCost: 2400 }
    expect(sections(covered)[0]).toEqual(['p1', 'Morgan', ['social-security']])
  })

  it('a dismissal removes only that person’s Social Security item, and is moot once a benefit is set', () => {
    const dismissed = { p1: true, p2: false }
    expect(sections(CORE_COUPLE, dismissed)).toEqual([
      ['p1', 'Morgan', ['healthcare']],
      ['p2', 'Casey', ['social-security', 'healthcare']],
    ])
    const withBenefit = { ...CORE_COUPLE, p1SS: 24000, p1SSAge: 0 }
    expect(sections(withBenefit, dismissed)[0]).toEqual(['p1', 'Morgan', ['social-security', 'healthcare']])
    const withClaimingAge = { ...withBenefit, p1SSAge: 67 }
    expect(sections(withClaimingAge, dismissed)[0]).toEqual(['p1', 'Morgan', ['healthcare']])
  })

  it('Person 2 disabled is never listed', () => {
    const inputs = { ...CORE_COUPLE, p2Enabled: 0 as const }
    expect(planGaps(inputs, NONE).map((g) => g.person)).toEqual(['p1'])
    expect(sections(inputs).map(([p]) => p)).toEqual(['p1'])
  })

  it('falls back to Person 1 / Person 2 when names are blank', () => {
    const inputs = { ...CORE_COUPLE, p1Name: '', p2Name: '' }
    expect(planGaps(inputs, NONE).map((g) => g.name)).toEqual(['Person 1', 'Person 2'])
  })

  it('reports no first section when nothing is missing', () => {
    const full = {
      ...CORE_COUPLE,
      p1SS: 24000, p1SSAge: 67, p1HCCost: 9000, p1MedicareCost: 2400,
      p2SS: 18000, p2SSAge: 67, p2HCCost: 9000, p2MedicareCost: 2400,
    }
    expect(personsWithGaps(full, NONE)).toEqual([])
    expect(firstMissingSection(personsWithGaps(full, NONE))).toBeNull()
  })
})
