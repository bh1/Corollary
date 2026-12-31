import { describe, expect, it } from 'vitest'
import { BASE } from '../calc/__fixtures__/baseInputs'
import { AVERAGE_COUPLE_PRESET, DEF } from './defaults'
import { isSampleDerived, samplePlan } from './replacePlan'

const sample = samplePlan(AVERAGE_COUPLE_PRESET)

describe('isSampleDerived', () => {
  it('knows the sample, untouched or lightly edited', () => {
    expect(isSampleDerived(sample)).toBe(true)
    expect(isSampleDerived({ ...sample, p1Name: 'Robin', p1Salary: 91_000, p1RetireAge: 58, annualSpend: 47_000 })).toBe(true)
  })

  it('still knows it after one person’s basics are typed over it with the partner off', () => {
    expect(isSampleDerived({ ...sample, p2Enabled: 0, p1Name: 'Robin', p1BirthYear: 1974, p1RetireAge: 63, p1Salary: 91_000, p1Trad401kBalance: 310_000, p1RothIraBalance: 42_000, currentAnnualSpend: 52_000, annualSpend: 47_000 })).toBe(true)
  })

  it('leaves a blank plan and a household of its own alone', () => {
    expect(isSampleDerived({ ...DEF })).toBe(false)
    expect(isSampleDerived(BASE)).toBe(false)
  })
})
