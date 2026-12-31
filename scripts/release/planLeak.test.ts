import { describe, it, expect } from 'vitest'
import { findPlanLeaks, findTextLeaks, personalNumbers } from './planLeak.ts'

const example = { p1Age: 40, p1Salary: 90_000, p1Name: 'Morgan' }
const plan = { p1Age: 51, p1RetireAge: 59, p1Salary: 90_000, homePurchasePrice: 312_345, p1SS: 27_410, irs401kLimit: 25_000, p1Name: 'Zebediah', p2Enabled: 1 }
const personal = personalNumbers(plan, [example], ['irs401kLimit'])

describe('personalNumbers', () => {
  it('leaves out switches, law figures and values a public example shares', () => {
    expect(Object.keys(personal).sort()).toEqual(['homePurchasePrice', 'p1Age', 'p1RetireAge', 'p1SS'])
  })
})

describe('findPlanLeaks', () => {
  it('reports two personal numbers close together, by name and line only', () => {
    const leaks = findPlanLeaks('const a = 1\nconst I = { p1Age: 51,\n  p1RetireAge: 59 }', personal)
    expect(leaks).toEqual([{ line: 2, fields: ['p1Age', 'p1RetireAge'] }])
  })

  it('reads separators and JSON keys', () => {
    expect(findPlanLeaks('{ "homePurchasePrice": 312345, p1SS: 27_410 }', personal)).toHaveLength(1)
  })

  it('counts a nudged number once an exact one is beside it', () => {
    expect(findPlanLeaks('{ p1Age: 51, p1SS: 27_500, homePurchasePrice: 310_000 }', personal)).toHaveLength(1)
    expect(findPlanLeaks('{ p1SS: 27_500, homePurchasePrice: 310_000 }', personal)).toEqual([])
  })

  it('ignores one match alone, and matches in two different plans', () => {
    expect(findPlanLeaks('{ p1Age: 51 }', personal)).toEqual([])
    expect(findPlanLeaks('[{ p1Age: 51 }, { p1RetireAge: 59 }]', personal)).toEqual([])
  })

  it('does not call every birth year close', () => {
    expect(findPlanLeaks('{ p1Age: 51, p1BirthYear: 1960, p2BirthYear: 1962 }', { p1Age: 51, p1BirthYear: 1975, p2BirthYear: 1977 })).toEqual([])
  })
})

describe('findTextLeaks', () => {
  it('finds a typed name as a whole word, whatever its case', () => {
    expect(findTextLeaks('// for zebediah\nZebediahs', plan, [example])).toEqual([{ line: 1, field: 'p1Name' }])
    expect(findTextLeaks('Morgan', { p1Name: 'Morgan' }, [example])).toEqual([])
  })
})
