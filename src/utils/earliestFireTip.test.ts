import { describe, it, expect } from 'vitest'
import { buildEarliestFireTip } from './earliestFireTip'
import { DEF } from '../state/defaults'
import type { EarliestFireResult } from '../types/index'

const I = { ...DEF, p1RetireAge: 62, p2Enabled: 0 as const, bequestTarget: 0 }
const R: EarliestFireResult = { age: 59, successRate: 0.889, rateBefore: 0.841, plannedRate: 0.971, iterations: 10000, threshold: 0.85 }

describe('buildEarliestFireTip', () => {
  it('explains the bar and the lower-bound age, even before the search resolves', () => {
    const tip = buildEarliestFireTip(I, null)
    expect(tip).toContain('at least 85% of 10,000 random market sequences')
    expect(tip).toContain('with money left')
    expect(tip).toContain('only the lower bound')
    expect(tip).not.toContain('it succeeds')
  })

  it('quotes the rate at the age, one year earlier, and at the planned age', () => {
    const tip = buildEarliestFireTip(I, R)
    expect(tip).toContain('At 59 it succeeds 89%; at 58 it drops to 84%. Your planned age 62 succeeds 97%.')
  })

  it('omits the year-earlier and planned clauses when they are unknown, and quotes nothing when no age clears the bar', () => {
    expect(buildEarliestFireTip(I, { ...R, rateBefore: null, plannedRate: null })).toContain('At 59 it succeeds 89%.')
    expect(buildEarliestFireTip(I, { ...R, age: null, successRate: null, rateBefore: null })).not.toContain('it succeeds')
  })

  it('names the bequest target and the shared retirement date for a couple', () => {
    const tip = buildEarliestFireTip({ ...I, p2Enabled: 1, bequestTarget: 250000 }, R)
    expect(tip).toContain('at or above $250,000 (your bequest target)')
    expect(tip).toContain('both partners retiring on the same calendar date')
  })
})
