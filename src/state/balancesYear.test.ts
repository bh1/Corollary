import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { BASE } from '../calc/__fixtures__/baseInputs'
import { calcProjection } from '../calc/engine'
import { inputDiffLines } from '../tabs/compare/inputDiff'
import { attributionGroups } from '../utils/attributionGroups'
import type { FireInputs, InheritedIraEntry } from '../types/index'
import { balancesYearFrom, hasBalances, planText, stampChangedBalances, withBalancesYear } from './balancesYear'
import { CHECK_IN_BALANCE_KEYS } from './checkInHistory'
import { DEF } from './defaults'

const INHERITED: InheritedIraEntry = { label: 'Aunt', balance: 40_000, decedentDeathYear: 2024, hadBegunRMDs: 0 } as InheritedIraEntry
const from2026: FireInputs = { ...BASE, balancesYear: 2026 }

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(new Date(2027, 0, 1, 0, 5))
})
afterEach(() => { vi.useRealTimers() })

describe('stampChangedBalances', () => {
  it.each(CHECK_IN_BALANCE_KEYS)('a change to %s moves the year', key => {
    expect(stampChangedBalances(from2026, { ...from2026, [key]: 123_456 }).balancesYear).toBe(2027)
  })

  it('leaves the year alone when a balance is typed again unchanged, or anything else changes', () => {
    for (const next of [{ ...from2026 }, { ...from2026, p1Salary: 1, p1K401Pct: 0.2, taxableGainFraction: 0.1 }]) {
      expect(stampChangedBalances(from2026, next)).toBe(next)
    }
  })

  it('counts an inherited IRA by its balance, not its other fields', () => {
    const one = { ...from2026, p1InheritedIraEntries: [INHERITED] }
    expect(stampChangedBalances(from2026, one).balancesYear).toBe(2027)
    expect(stampChangedBalances(one, { ...one, p1InheritedIraEntries: [{ ...INHERITED, balance: 41_000 }] }).balancesYear).toBe(2027)
    expect(stampChangedBalances(one, { ...one, p1InheritedIraEntries: [{ ...INHERITED, label: 'Uncle', decedentDeathYear: 2023 }] }).balancesYear).toBe(2026)
    expect(stampChangedBalances(one, from2026).balancesYear).toBe(2027)
  })
})

describe('withBalancesYear', () => {
  it('keeps a usable year', () => {
    expect(withBalancesYear(from2026, 2025)).toBe(from2026)
  })

  it('fills a missing one from the first usable evidence, else this year', () => {
    const none = { ...BASE, balancesYear: 0 }
    expect(withBalancesYear(none).balancesYear).toBe(2027)
    expect(withBalancesYear(none, undefined, 2025, 2026).balancesYear).toBe(2025)
    expect(balancesYearFrom(NaN, 2028, 26, 2026.5)).toBe(2027)
  })

  it('replaces a year still to come (the clock was wrong when it was written)', () => {
    expect(withBalancesYear({ ...BASE, balancesYear: 2031 }).balancesYear).toBe(2027)
  })

  it('leaves a blank plan unstamped', () => {
    expect(hasBalances(DEF)).toBe(false)
    expect(withBalancesYear(DEF).balancesYear).toBe(0)
    expect(hasBalances({ ...DEF, p2InheritedIraEntries: [INHERITED] })).toBe(true)
    expect(hasBalances({ ...DEF, p2Enabled: 0, p2InheritedIraEntries: [INHERITED], p2CashBalance: 5 })).toBe(false)
  })
})

describe('the year is never a difference between plans', () => {
  const later = { ...from2026, balancesYear: 2027 }

  it('not for the scenario check, Compare or "why they differ"', () => {
    expect(planText(later)).toBe(planText(from2026))
    expect(planText({ ...later, annualSpend: 1 })).not.toBe(planText(from2026))
    expect(inputDiffLines([from2026, later])).toEqual([])
    expect(attributionGroups(from2026, later)).toEqual([])
  })

  it('and no projection reads it', () => {
    expect(calcProjection(later)).toEqual(calcProjection(from2026))
  })
})
