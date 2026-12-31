import { describe, it, expect } from 'vitest'
import { fmtPctRange, fmtPtsRange, fmtCutRange, historicalFacts, assumedFacts, SHILLER_END_YEAR } from './returnModelFacts'
import { SHILLER_ANNUAL_REAL_RETURNS } from '../data/shillerAnnualRealReturns'
import { realRet } from '../calc/engine'
import { DEF, AVERAGE_COUPLE_PRESET } from '../state/defaults'
import type { FireInputs } from '../types/index'

describe('range formatting', () => {
  it('shows assumed first and one percent sign', () => {
    expect(fmtPctRange(0.873, 0.995)).toBe('87.3–99.5%')
    expect(fmtPctRange(0.219, 0.937)).toBe('21.9–93.7%')
  })
  it('collapses to one value when both round the same', () => {
    expect(fmtPctRange(0.9951, 0.9954)).toBe('99.5%')
    expect(fmtPtsRange(0.067, 0.067)).toBe('+6.7 pts')
  })
  it('formats point gains as a range', () => {
    expect(fmtPtsRange(0.067, 0.003)).toBe('+6.7 to +0.3 pts')
    expect(fmtPtsRange(-0.05, 0.01)).toBe('−5.0 to +1.0 pts')
  })
  it('orders cut years low to high and pluralises', () => {
    expect(fmtCutRange(4, 0)).toBe('0–4 cut years')
    expect(fmtCutRange(1, 1)).toBe('1 cut year')
    expect(fmtCutRange(0, 1)).toBe('0–1 cut year')
    expect(fmtCutRange(2, 2)).toBe('2 cut years')
  })
})

describe('panel facts', () => {
  it('historical facts come from the Shiller series', () => {
    const f = historicalFacts()
    expect(f.years).toBe(SHILLER_ANNUAL_REAL_RETURNS.length)
    expect(SHILLER_END_YEAR).toBe(2025)
    expect(f.geometricMean).toBeGreaterThan(0.06)
    expect(f.geometricMean).toBeLessThan(f.arithmeticMean)
    expect(f.stdDev).toBeGreaterThan(0.15)
  })
  it('historical facts match a hand computation on a tiny series', () => {
    const f = historicalFacts([0.1, -0.1])
    expect(f.arithmeticMean).toBeCloseTo(0, 10)
    expect(f.geometricMean).toBeCloseTo(Math.sqrt(1.1 * 0.9) - 1, 10)
    expect(f.stdDev).toBeCloseTo(0.1, 10)
  })
  it('assumed facts use the retirement real return and the input volatility', () => {
    const I = { ...DEF, ...AVERAGE_COUPLE_PRESET, returnStdDev: 0.12 } as FireInputs
    const f = assumedFacts(I)
    expect(f.realReturn).toBe(realRet(I, 'retire'))
    expect(f.stdDev).toBe(0.12)
  })
})
