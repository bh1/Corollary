import { describe, it, expect } from 'vitest'
import { searchEntries, type SearchableEntry } from './search'
import { SECTIONS } from '../Glossary'

const lines = (rules: string[]) => ({ formulas: [], rules })

const entry = (over: Partial<SearchableEntry> & { name: string }): SearchableEntry => ({
  plain: '', purpose: '', useWhen: '', metrics: [], drivenBy: '', ...over,
})

const allEntries = SECTIONS.flatMap(s => s.tabs)

describe('searchEntries', () => {
  it('keeps every entry in order, unscored, for an empty or blank query', () => {
    const list = [entry({ name: 'B' }), entry({ name: 'A' })]
    for (const q of ['', '   ']) {
      const hits = searchEntries(list, q)
      expect(hits.map(h => h.entry.name)).toEqual(['B', 'A'])
      expect(hits.every(h => h.score === 0 && h.fields.length === 0)).toBe(true)
    }
  })

  it('returns nothing when no field contains the query', () => {
    expect(searchEntries([entry({ name: 'A', purpose: 'alpha' })], 'zzz')).toEqual([])
  })

  it('matches case-insensitively and reports which fields matched', () => {
    const e = entry({ name: 'ACA', purpose: 'Premium after subsidy', calc: lines(['subsidy = max(0, x)']), drivenBy: 'household size' })
    const [hit] = searchEntries([e], 'SUBSIDY')
    expect(hit.fields).toEqual(['purpose', 'math'])
  })

  it('searches metrics, drivenBy, math and useWhen, not just name/purpose/useWhen', () => {
    const list = [
      entry({ name: 'M', metrics: ['a bridge number'] }),
      entry({ name: 'D', drivenBy: 'a bridge input' }),
      entry({ name: 'F', calc: lines(['bridgePremium = x']) }),
      entry({ name: 'U', useWhen: 'crossing the bridge' }),
    ]
    expect(searchEntries(list, 'bridge').map(h => h.entry.name).sort()).toEqual(['D', 'F', 'M', 'U'])
  })

  it('searches the plain-English summary and ranks it above the detailed prose', () => {
    const list = [
      entry({ name: 'P', purpose: 'about paychecks' }),
      entry({ name: 'S', plain: 'where your paycheck goes' }),
    ]
    const hits = searchEntries(list, 'paycheck')
    expect(hits.map(h => h.entry.name)).toEqual(['S', 'P'])
    expect(hits[0].fields).toEqual(['plain'])
  })

  it('ranks a name hit above a hit in prose, and prose above math', () => {
    const list = [
      entry({ name: 'Z', calc: lines(['roth = 1']) }),
      entry({ name: 'Y', purpose: 'about roth' }),
      entry({ name: 'Roth Ladder' }),
    ]
    expect(searchEntries(list, 'roth').map(h => h.entry.name)).toEqual(['Roth Ladder', 'Y', 'Z'])
  })

  it('puts an exact name match ahead of a long entry that mentions the term everywhere', () => {
    const heavy = entry({ name: 'ACA', purpose: 'magi', useWhen: 'magi', metrics: ['magi'], drivenBy: 'magi', calc: lines(['magi']) })
    const term = entry({ name: 'MAGI', purpose: 'definition' })
    expect(searchEntries([heavy, term], 'magi').map(h => h.entry.name)).toEqual(['MAGI', 'ACA'])
  })

  it('caps the bonus for repeated hits in one field', () => {
    const many = entry({ name: 'A', calc: lines(Array(50).fill('x')) })
    const some = entry({ name: 'B', calc: lines(Array(4).fill('x')) })
    const [a, b] = [searchEntries([many], 'x')[0], searchEntries([some], 'x')[0]]
    expect(a.score).toBe(b.score)
  })
})

describe('searchEntries over the real glossary', () => {
  const ids = (q: string) => searchEntries(allEntries, q).map(h => h.entry.id)

  it('finds a term that only appears in a formula', () => {
    const hits = searchEntries(allEntries, 'bridge premium')
    expect(hits.map(h => h.entry.id)).toContain('fire')
    expect(hits.find(h => h.entry.id === 'fire')!.fields).toContain('math')
  })

  it('finds an entry by a phrase that is only in its inputs list', () => {
    const hit = searchEntries(allEntries, 'qualified-medical-spend').find(h => h.entry.id === 'hsa')
    expect(hit).toBeTruthy()
  })

  it('ranks the MAGI term first for "magi"', () => {
    expect(ids('magi')[0]).toBe('term-magi')
  })

  it('still finds the SLCSP term by name', () => {
    expect(ids('slcsp')).toContain('term-slcsp')
  })
})
