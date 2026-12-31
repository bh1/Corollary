import { describe, expect, it } from 'vitest'
import { parseYear, targetYear } from './targetYear'

describe('targetYear', () => {
  it('stays on this year through August', () => {
    expect(targetYear(new Date(2026, 0, 15))).toBe(2026)
    expect(targetYear(new Date(2026, 7, 31))).toBe(2026)
  })

  it('moves to next year from September on', () => {
    expect(targetYear(new Date(2026, 8, 1))).toBe(2027)
    expect(targetYear(new Date(2026, 11, 31))).toBe(2027)
  })
})

describe('parseYear', () => {
  it('accepts a calendar year and rejects anything else', () => {
    expect(parseYear('2027')).toBe(2027)
    expect(() => parseYear(undefined)).toThrow(/calendar year/)
    expect(() => parseYear('27')).toThrow(/calendar year/)
    expect(() => parseYear('next')).toThrow(/calendar year/)
  })
})
