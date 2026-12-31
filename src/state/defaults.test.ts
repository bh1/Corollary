import { describe, it, expect, vi, afterEach } from 'vitest'
import { DEF, CURRENT_YEAR_DEFAULTS, AVERAGE_COUPLE_PRESET, DEFAULTS_BY_YEAR, DEFAULTS_VINTAGE, computeSmartPrefillUpdates } from './defaults'
import type { FireInputs } from '../types/index'
import { isStateTaxSnapshot, materializeStateSnapshot } from './stateTaxSnapshot'
import { deriveAges } from './store'
import { withDerivedTaxRates } from '../calc/tax'
import { getPlanAlerts } from '../utils/planWarnings'

// Simulates a prior year's shipped defaults so the smart pre-fill can be tested against a
// realistic "one year later" transition without waiting for DEFAULTS_BY_YEAR to actually
// accumulate multiple real years of history.
const PRIOR_YEAR = 2025
const PRIOR_YEAR_DEFAULTS: Partial<FireInputs> = {
  ...CURRENT_YEAR_DEFAULTS,
  irs401kLimit: 23_500,
  stdDeductionMFJ: 30_000,
  taxBracketsMFJ: [23_200, 94_300, 201_050, 383_900, 487_450, 731_200],
}
const DEFAULTS_BY_YEAR_FIXTURE = { [PRIOR_YEAR]: PRIOR_YEAR_DEFAULTS }

describe('computeSmartPrefillUpdates', () => {
  it('advances an untouched field from a prior year\'s default to this year\'s default', () => {
    const inputs: FireInputs = { ...DEF, lastAnnualUpdateYear: PRIOR_YEAR, irs401kLimit: 23_500 }
    const updates = computeSmartPrefillUpdates(inputs, DEFAULTS_BY_YEAR_FIXTURE, CURRENT_YEAR_DEFAULTS)
    expect(updates.irs401kLimit).toBe(CURRENT_YEAR_DEFAULTS.irs401kLimit)
  })

  it('leaves a customized field alone even though a prior-year snapshot exists', () => {
    const inputs: FireInputs = { ...DEF, lastAnnualUpdateYear: PRIOR_YEAR, irs401kLimit: 30_000 }
    const updates = computeSmartPrefillUpdates(inputs, DEFAULTS_BY_YEAR_FIXTURE, CURRENT_YEAR_DEFAULTS)
    expect(updates.irs401kLimit).toBeUndefined()
  })

  it('advances an untouched array-valued field (tax brackets) by full array comparison', () => {
    const inputs: FireInputs = { ...DEF, lastAnnualUpdateYear: PRIOR_YEAR, taxBracketsMFJ: [...PRIOR_YEAR_DEFAULTS.taxBracketsMFJ!] as FireInputs['taxBracketsMFJ'] }
    const updates = computeSmartPrefillUpdates(inputs, DEFAULTS_BY_YEAR_FIXTURE, CURRENT_YEAR_DEFAULTS)
    expect(updates.taxBracketsMFJ).toEqual(CURRENT_YEAR_DEFAULTS.taxBracketsMFJ)
  })

  it('leaves a customized array-valued field alone (one differing element is enough)', () => {
    const customBrackets = [...PRIOR_YEAR_DEFAULTS.taxBracketsMFJ!] as [number, number, number, number, number, number]
    customBrackets[0] = 99_999
    const inputs: FireInputs = { ...DEF, lastAnnualUpdateYear: PRIOR_YEAR, taxBracketsMFJ: customBrackets }
    const updates = computeSmartPrefillUpdates(inputs, DEFAULTS_BY_YEAR_FIXTURE, CURRENT_YEAR_DEFAULTS)
    expect(updates.taxBracketsMFJ).toBeUndefined()
  })

  it('never touches investment-assumption fields even if they happen to match the prior default', () => {
    const inputs: FireInputs = { ...DEF, lastAnnualUpdateYear: PRIOR_YEAR, returnAccum: PRIOR_YEAR_DEFAULTS.returnAccum! }
    const updates = computeSmartPrefillUpdates(inputs, DEFAULTS_BY_YEAR_FIXTURE, CURRENT_YEAR_DEFAULTS)
    expect(updates.returnAccum).toBeUndefined()
    expect(updates.inflation).toBeUndefined()
    expect(updates.stateTaxRate).toBeUndefined()
  })

  it('returns no updates when no snapshot exists for the stored lastAnnualUpdateYear (fails safe)', () => {
    const inputs: FireInputs = { ...DEF, lastAnnualUpdateYear: 1999, irs401kLimit: 23_500 }
    const updates = computeSmartPrefillUpdates(inputs, DEFAULTS_BY_YEAR_FIXTURE, CURRENT_YEAR_DEFAULTS)
    expect(updates).toEqual({})
  })

  it('is a no-op for a plan already on this year\'s defaults', () => {
    const inputs: FireInputs = { ...DEF, lastAnnualUpdateYear: new Date().getFullYear() }
    const updates = computeSmartPrefillUpdates(inputs)
    expect(updates).toEqual({})
  })
})

describe('DEFAULTS_VINTAGE', () => {
  it('is the newest DEFAULTS_BY_YEAR key and stamps DEF', () => {
    expect(DEFAULTS_VINTAGE).toBe(Math.max(...Object.keys(DEFAULTS_BY_YEAR).map(Number)))
    expect(DEF.lastAnnualUpdateYear).toBe(DEFAULTS_VINTAGE)
  })
})

describe('AVERAGE_COUPLE_PRESET state tax', () => {
  afterEach(() => {
    vi.useRealTimers()
  })

  it('picks a bundled state, so the sample carries no "pick your state" warning', () => {
    expect(isStateTaxSnapshot(AVERAGE_COUPLE_PRESET.stateTaxSelection)).toBe(true)
    expect({ ...DEF, ...AVERAGE_COUPLE_PRESET }.stateTaxSelection).toEqual(materializeStateSnapshot('NC'))
  })

  it('raises no plan alerts in the vintage year', () => {
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(new Date(DEFAULTS_VINTAGE, 5, 1, 12))
    const sample = withDerivedTaxRates(deriveAges({ ...DEF, ...AVERAGE_COUPLE_PRESET }))
    expect(getPlanAlerts(sample).map(a => a.message)).toEqual([])
  })

  it('keeps the selection out of the year-advance and legally-sourced pre-fill sets', () => {
    expect(CURRENT_YEAR_DEFAULTS).not.toHaveProperty('stateTaxSelection')
    expect(CURRENT_YEAR_DEFAULTS).not.toHaveProperty('effectiveNonStateTaxRate')
  })
})
