import { describe, it, expect } from 'vitest'
import type { TraceNode } from '../calc/trace/types'
import { LEGAL_REFERENCES } from '../constants/legalReferenceRegistry'
import { MEDICARE_ELIGIBLE_AGE } from '../constants/financial'
import { badgeFor, describeConstant, fillFormula, fmtRate, formatNodeValue, goKeyFor, legalFor } from './sources'

const leaf = (id: string, value: number, format: TraceNode['format']): TraceNode => ({ id, label: id, value, format, source: { kind: 'input', key: 'swr' } })

describe('formatNodeValue', () => {
  it('formats each kind of figure', () => {
    expect(formatNodeValue(3465213.4, 'dollar')).toBe('$3,465,213')
    expect(formatNodeValue(0.046012, 'pct')).toBe('4.601%')
    expect(formatNodeValue(0.08, 'pct')).toBe('8%')
    expect(formatNodeValue(0.0325, 'pct')).toBe('3.25%')
    expect(formatNodeValue(1.60844, 'factor')).toBe('1.6084')
    expect(formatNodeValue(24, 'years')).toBe('24')
    expect(formatNodeValue(62, 'age')).toBe('62')
    expect(formatNodeValue(NaN, 'dollar')).toBe('—')
  })

  it('keeps rates to three places and drops trailing zeros', () => {
    expect(fmtRate(0)).toBe('0%')
    expect(fmtRate(0.1)).toBe('10%')
    expect(fmtRate(0.12345)).toBe('12.345%')
  })
})

describe('fillFormula', () => {
  it('puts the children\'s values in place of the placeholders', () => {
    const n: TraceNode = {
      id: 'x', label: 'x', value: 0, format: 'dollar', formula: '({0} + {1}) ÷ {2}',
      children: [leaf('a', 75000, 'dollar'), leaf('b', 56678, 'dollar'), leaf('c', 0.038, 'pct')],
    }
    expect(fillFormula(n)).toBe('($75,000 + $56,678) ÷ 3.8%')
  })

  it('returns null without a formula or children, and marks a missing child', () => {
    expect(fillFormula(leaf('a', 1, 'dollar'))).toBeNull()
    expect(fillFormula({ id: 'x', label: 'x', value: 0, format: 'dollar', formula: '{0} + {3}', children: [leaf('a', 1, 'dollar')] })).toBe('$1 + ?')
  })
})

describe('source classification', () => {
  it('badges a node by its source, or calculated when it has none', () => {
    expect(badgeFor(leaf('a', 1, 'dollar'))).toBe('input')
    expect(badgeFor({ id: 'x', label: 'x', value: 1, format: 'dollar' })).toBe('calc')
    expect(badgeFor({ id: 'x', label: 'x', value: 1, format: 'dollar', source: { kind: 'derived', from: ['p1BirthYear'], note: '' } })).toBe('derived')
    expect(badgeFor({ id: 'x', label: 'x', value: 1, format: 'dollar', source: { kind: 'simulation', note: '' } })).toBe('simulation')
  })

  it('picks the input a Go to link opens', () => {
    expect(goKeyFor(leaf('a', 1, 'dollar'))).toBe('swr')
    expect(goKeyFor({ id: 'x', label: 'x', value: 1, format: 'age', source: { kind: 'derived', from: ['p1BirthYear', 'p1RetireAge'], note: '' } })).toBe('p1BirthYear')
    expect(goKeyFor({ id: 'x', label: 'x', value: 1, format: 'dollar', source: { kind: 'projection', rowIndex: 0, rowAge: 40, column: 'fireTarget' } })).toBeNull()
    expect(goKeyFor({ id: 'x', label: 'x', value: 1, format: 'dollar' })).toBeNull()
  })
})

describe('legal sources', () => {
  it('cites the Medicare age through its own registry entry, not the HSA penalty entry', () => {
    const ref = legalFor('MEDICARE_ELIGIBLE_AGE')!
    expect(ref.id).toBe('medicare-eligibility-age')
    expect(ref.citation).toMatch(/Social Security Act §226/)
    expect(ref.sourceUrl).toMatch(/^https:\/\/www\.medicare\.gov\//)
    expect(LEGAL_REFERENCES.find(r => r.id === 'hsa-non-medical-penalty')!.fields).not.toContain('MEDICARE_ELIGIBLE_AGE')
  })

  it('files a constant under exactly one citation', () => {
    const owners = LEGAL_REFERENCES.filter(r => r.fields.includes('MEDICARE_ELIGIBLE_AGE'))
    expect(owners).toHaveLength(1)
  })

  it('names the constant and shows its value', () => {
    expect(describeConstant('MEDICARE_ELIGIBLE_AGE')).toEqual({ label: 'Medicare starts at', value: String(MEDICARE_ELIGIBLE_AGE) })
    expect(describeConstant('SOMETHING_ELSE').label).toBe('SOMETHING_ELSE')
  })
})
