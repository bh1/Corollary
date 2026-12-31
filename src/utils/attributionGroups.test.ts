import { describe, expect, it } from 'vitest'
import { diffInputs } from '../calc/attribution'
import { attributionGroupOf, attributionGroups } from './attributionGroups'
import { DEF, CURRENT_YEAR_DEFAULTS } from '../state/defaults'
import { materializeStateSnapshot } from '../state/stateTaxSnapshot'
import type { FireInputs } from '../types'

describe('attribution groups', () => {
  it('a state change shows under its Inputs section, never as a derived rate', () => {
    const a: FireInputs = { ...DEF, stateTaxSelection: materializeStateSnapshot('CA'), effectiveTaxRate: 0.2 }
    const b: FireInputs = { ...a, stateTaxSelection: materializeStateSnapshot('TX'), effectiveTaxRate: 0.1 }
    expect(diffInputs(a, b, attributionGroupOf)).toEqual([{ id: 'filing', label: 'Filing status & state', keys: ['stateTaxSelection'] }])
  })

  it('yearly tax-law figures form one group, and a derived age moves with its birth year', () => {
    const a: FireInputs = { ...DEF }
    const b: FireInputs = { ...a, irs401kLimit: (CURRENT_YEAR_DEFAULTS.irs401kLimit ?? 0) + 1000, p1BirthYear: 1980, p1Age: 46 }
    const groups = diffInputs(a, b, attributionGroupOf)
    expect(groups.find(g => g.id === 'tax-law-figures')?.keys).toEqual(['irs401kLimit'])
    expect(groups.find(g => g.keys.includes('p1BirthYear'))?.keys).toContain('p1Age')
  })
})

describe('attributionGroups', () => {
  it('falls back to the top-level Inputs groups when too many sections differ', () => {
    const a: FireInputs = { ...DEF }
    const b: FireInputs = { ...a, p1RetireAge: a.p1RetireAge - 1, annualSpend: a.annualSpend + 1, returnRetire: a.returnRetire + 0.01 }
    expect(attributionGroups(a, b).map(g => g.id).sort()).toEqual(['assumptions', 'spending', 'timing'])
    expect(attributionGroups(a, b, 2).map(g => g.id)).toEqual(['plan'])
  })
})
