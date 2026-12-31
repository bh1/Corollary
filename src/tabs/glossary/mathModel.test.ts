import { describe, it, expect } from 'vitest'
import { mathSearchText, mathSections, splitEquation, type EntryMath } from './mathModel'
import { searchEntries } from './search'

const base = { name: 'X', plain: '', purpose: '', useWhen: '', metrics: [], drivenBy: '' }

const CALC: EntryMath = {
  formulas: [{ label: 'Payment', f: 'M = P · r', where: [['P', 'loan principal']], note: 'Paid monthly.', table: { head: ['A', 'B'], rows: [['Lean', '60% of spend']] } }],
  rules: ['A rule about escrow.'],
  limits: ['A limit about taxes.'],
  traces: ['homeMonthlyPI'],
}

describe('mathSections', () => {
  it('is empty for an entry with no math, so no card is drawn', () => {
    expect(mathSections({})).toEqual([])
    expect(mathSections({ calc: { formulas: [] } })).toEqual([])
  })

  it('orders Example, Formulas, Rules, Limits and omits the empty ones', () => {
    expect(mathSections({ calc: CALC }).map(s => s.id)).toEqual(['example', 'formulas', 'rules', 'limits'])
    expect(mathSections({ calc: { formulas: CALC.formulas } }).map(s => s.id)).toEqual(['formulas'])
    expect(mathSections({ calc: { formulas: [], rules: ['r'] } }).map(s => s.id)).toEqual(['rules'])
  })

})

describe('mathSearchText', () => {
  it('indexes labels, equations, legends, notes, tables, rules and limits', () => {
    const text = mathSearchText({ calc: CALC }).join('\n')
    for (const needle of ['Payment', 'M = P', 'loan principal', 'Paid monthly', 'Lean 60%', 'escrow', 'taxes']) expect(text).toContain(needle)
  })

  it('lets the Glossary search find a term that appears only in a legend', () => {
    const hits = searchEntries([{ ...base, calc: CALC }], 'loan principal')
    expect(hits).toHaveLength(1)
    expect(hits[0].fields).toEqual(['math'])
  })
})

describe('splitEquation', () => {
  it('turns ^{n} into a superscript run and keeps the text around it', () => {
    expect(splitEquation('(1 + r)^{n} − 1')).toEqual([[
      { text: '(1 + r)', sup: false }, { text: 'n', sup: true }, { text: ' − 1', sup: false },
    ]])
  })

  it('keeps a long exponent inline instead of raising a whole phrase', () => {
    expect(splitEquation('v × (1 + a)^{years owned}')).toEqual([[
      { text: 'v × (1 + a)', sup: false }, { text: '^(years owned)', sup: false },
    ]])
  })

  it('splits lines on a newline', () => {
    expect(splitEquation('a = 1\nb = 2')).toHaveLength(2)
  })

  it('leaves a plain equation as one text run', () => {
    expect(splitEquation('x = y')).toEqual([[{ text: 'x = y', sup: false }]])
  })
})
