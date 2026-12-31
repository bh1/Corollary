import { describe, it, expect } from 'vitest'
import { BASE } from '../calc/__fixtures__/baseInputs'
import { describeKey } from './labels'

describe('describeKey', () => {
  it('names a per-person input with that person and drops the unit suffix', () => {
    const d = describeKey(BASE, 'p1RetireAge')!
    expect(d.label).toBe('Alex: Retire at')
    expect(d.path).toBe('Inputs → Retirement → Timing')
    expect(d.target).toBe('timing')
    expect(describeKey(BASE, 'p2HCCost')!.label).toBe('Jordan: Health insurance before 65, after subsidy')
  })

  it('names a household input without a person', () => {
    expect(describeKey(BASE, 'swr')!.label).toBe('Withdrawal rate')
    expect(describeKey(BASE, 'annualSpend')!.label).toBe('Spending in retirement, excluding healthcare and owned-home costs')
  })

  it('shows a birth year as the age it sets', () => {
    const d = describeKey(BASE, 'p1BirthYear')!
    expect(d.label).toBe('Alex: age')
    expect(d.note).toBe('from birth year')
    expect(d.target).toBe('people')
  })

  it('uses the Inputs control\'s own name for a toggle', () => {
    expect(describeKey(BASE, 'p2Enabled')!.label).toBe('Partner')
  })

  it('falls back to a person number when the name is blank', () => {
    expect(describeKey({ ...BASE, p2Name: '' }, 'p2RetireAge')!.label).toBe('Person 2: Retire at')
  })

  it('links an Advanced-only entry by key so the link reveals it', () => {
    const d = describeKey(BASE, 'healthcareInflationExcess')!
    expect(d.path).toBe('Inputs → Retirement → Assumptions')
    expect(d.target).toBe('healthcareInflationExcess')
    expect(describeKey(BASE, 'returnAccum')!.target).toBe('assumptions')
  })

  it('points an ACA input at the tab that hosts it', () => {
    expect(describeKey(BASE, 'benchmarkPremium')!.host).toBe('aca')
  })

  it('returns null for something with no place on the Inputs tab', () => {
    expect(describeKey(BASE, 'effectiveTaxRate')).toBeNull()
    expect(describeKey(BASE, 'p1Age')).toBeNull()
    expect(describeKey(BASE, 'nope')).toBeNull()
  })
})
