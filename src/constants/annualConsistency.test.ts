import { describe, it, expect } from 'vitest'
import type { FireInputs } from '../types/index'
import { BASE } from '../calc/__fixtures__/baseInputs'
import {
  DEFAULT_BRACKETS_MFJ,
  DEFAULT_BRACKETS_SINGLE,
  DEFAULT_BRACKETS_HOH,
  DEFAULT_LTCG_BRACKETS_MFJ,
  DEFAULT_LTCG_BRACKETS_SINGLE,
  DEFAULT_LTCG_BRACKETS_HOH,
} from '../calc/tax'
import { CURRENT_YEAR_DEFAULTS, DEFAULTS_BY_YEAR, DEFAULTS_VINTAGE, LEGALLY_SOURCED_DEFAULT_KEYS } from '../state/defaults'
import { FIGURE_LABELS } from '../state/figureMigration'
import { LEGAL_REFERENCES, isReviewDue } from './legalReferenceRegistry'
import { STATE_TAX_TABLE_YEAR } from './stateIncomeTax'

const docs = import.meta.glob(['../../docs/features.md', '../tabs/Glossary.tsx'], {
  query: '?raw',
  import: 'default',
  eager: true,
}) as Record<string, string>

const calcSources = import.meta.glob(['../calc/*.ts', '!../calc/*.test.ts'], {
  query: '?raw',
  import: 'default',
  eager: true,
}) as Record<string, string>

describe('BASE fixture matches CURRENT_YEAR_DEFAULTS', () => {
  it.each(LEGALLY_SOURCED_DEFAULT_KEYS)('%s', key => {
    expect(BASE[key], `BASE.${key}`).toEqual(CURRENT_YEAR_DEFAULTS[key])
  })
})

describe('tax.ts bracket fallbacks match CURRENT_YEAR_DEFAULTS', () => {
  it.each([
    ['taxBracketsMFJ', DEFAULT_BRACKETS_MFJ],
    ['taxBracketsSingle', DEFAULT_BRACKETS_SINGLE],
    ['taxBracketsHoH', DEFAULT_BRACKETS_HOH],
    ['ltcgBracketsMFJ', DEFAULT_LTCG_BRACKETS_MFJ],
    ['ltcgBracketsSingle', DEFAULT_LTCG_BRACKETS_SINGLE],
    ['ltcgBracketsHoH', DEFAULT_LTCG_BRACKETS_HOH],
  ] as const)('%s', (key, fallback) => {
    expect(fallback, key).toEqual(CURRENT_YEAR_DEFAULTS[key])
  })
})

describe('DEFAULTS_BY_YEAR snapshots', () => {
  const years = Object.keys(DEFAULTS_BY_YEAR).map(Number).sort((a, b) => a - b)

  it('are keyed by every year from 2026 to DEFAULTS_VINTAGE', () => {
    const expected = Array.from({ length: DEFAULTS_VINTAGE - 2026 + 1 }, (_, i) => 2026 + i)
    expect(years).toEqual(expected)
  })

  it.each(years)('%i has the same keys as CURRENT_YEAR_DEFAULTS', year => {
    expect(Object.keys(DEFAULTS_BY_YEAR[year]).sort()).toEqual(Object.keys(CURRENT_YEAR_DEFAULTS).sort())
  })
})

// The December release ships last year's state table until Tax Foundation publishes in February.
describe('legal reference registry is reviewed for the shipped year', () => {
  it.each(LEGAL_REFERENCES.map(ref => [ref.id, ref] as const))('%s', (id, ref) => {
    const year = id === 'state-income-tax-table' ? STATE_TAX_TABLE_YEAR : DEFAULTS_VINTAGE
    expect(isReviewDue(ref, year), `${id} lastVerifiedYear ${ref.lastVerifiedYear} vs ${year}`).toBe(false)
  })
})

type FigureKey = keyof FireInputs
type DocFormat = 'dollar' | 'plusDollar' | 'band' | 'pcts'

interface DocFigure {
  file: string
  anchor: string
  key: FigureKey | readonly [FigureKey, FigureKey]
  format: DocFormat
}

const FEATURES = '../../docs/features.md'
const GLOSSARY = '../tabs/Glossary.tsx'

const DOC_FIGURES: DocFigure[] = [
  { file: FEATURES, anchor: '| 401k limit |', key: 'irs401kLimit', format: 'dollar' },
  { file: FEATURES, anchor: '| 401k catch-up (age 50+) |', key: 'irs401kCatchupLimit', format: 'plusDollar' },
  { file: FEATURES, anchor: '| 401k super catch-up (ages 60–63) |', key: 'irs401kSuperCatchupLimit', format: 'plusDollar' },
  { file: FEATURES, anchor: '| IRA (Trad + Roth) limit |', key: 'irsIraLimit', format: 'dollar' },
  { file: FEATURES, anchor: '| IRA (Trad + Roth) limit |', key: 'irsIraCatchupLimit', format: 'dollar' },
  { file: FEATURES, anchor: '| Roth income phase-out |', key: ['rothPhaseoutMFJLo', 'rothPhaseoutMFJHi'], format: 'band' },
  { file: FEATURES, anchor: '| Roth income phase-out |', key: ['rothPhaseoutSingleLo', 'rothPhaseoutSingleHi'], format: 'band' },
  { file: FEATURES, anchor: '| Traditional IRA deduction phase-out |', key: ['iraDeductionPhaseoutMFJLo', 'iraDeductionPhaseoutMFJHi'], format: 'band' },
  { file: FEATURES, anchor: '| Traditional IRA deduction phase-out |', key: ['iraDeductionPhaseoutSingleLo', 'iraDeductionPhaseoutSingleHi'], format: 'band' },
  { file: FEATURES, anchor: '| Traditional IRA deduction phase-out |', key: ['iraDeductionPhaseoutSpousalMFJLo', 'iraDeductionPhaseoutSpousalMFJHi'], format: 'band' },
  { file: FEATURES, anchor: '| HSA contribution limit |', key: 'irsHsaSelfLimit', format: 'dollar' },
  { file: FEATURES, anchor: '| HSA contribution limit |', key: 'irsHsaFamilyLimit', format: 'dollar' },
  { file: FEATURES, anchor: '| HSA contribution limit |', key: 'irsHsaCatchupLimit', format: 'dollar' },
  { file: FEATURES, anchor: '| SEP-IRA contribution |', key: 'irs401aSeventeenLimit', format: 'dollar' },
  { file: FEATURES, anchor: '| SIMPLE IRA contribution limit |', key: 'irsSimpleLimit', format: 'dollar' },
  { file: FEATURES, anchor: '| SIMPLE IRA contribution limit |', key: 'irsSimpleCatchupLimit', format: 'dollar' },
  { file: FEATURES, anchor: '| SIMPLE IRA contribution limit |', key: 'irsSimpleSuperCatchupLimit', format: 'dollar' },
  { file: FEATURES, anchor: '| Standard deduction |', key: 'stdDeductionMFJ', format: 'dollar' },
  { file: FEATURES, anchor: '| Standard deduction |', key: 'stdDeductionSingle', format: 'dollar' },
  { file: FEATURES, anchor: '| Standard deduction |', key: 'stdDeductionHoH', format: 'dollar' },
  { file: FEATURES, anchor: '| Additional standard deduction (65+) |', key: 'stdDeductionAgedAddlMFJ', format: 'dollar' },
  { file: FEATURES, anchor: '| Additional standard deduction (65+) |', key: 'stdDeductionAgedAddlSingle', format: 'dollar' },
  { file: FEATURES, anchor: '| SS wage base |', key: 'ssWageBase', format: 'dollar' },
  { file: FEATURES, anchor: '| SS earnings test limits |', key: 'ssEarningsTestLower', format: 'dollar' },
  { file: FEATURES, anchor: '| SS earnings test limits |', key: 'ssEarningsTestHigher', format: 'dollar' },
  { file: FEATURES, anchor: '| ACA FPL base |', key: 'acaFPLBase', format: 'dollar' },
  { file: FEATURES, anchor: '| ACA FPL base |', key: 'acaFPLPerPerson', format: 'dollar' },
  { file: FEATURES, anchor: '| ACA contribution cap schedule |', key: 'acaCapPcts', format: 'pcts' },
  { file: GLOSSARY, anchor: 'worked example: NRA 65', key: 'irs401kLimit', format: 'dollar' },
  { file: GLOSSARY, anchor: 'worked example: NRA 65', key: 'irs401kCatchupLimit', format: 'dollar' },
  { file: GLOSSARY, anchor: 'worked example: 52-year-old', key: 'irs401kLimit', format: 'dollar' },
  { file: GLOSSARY, anchor: 'worked example: 52-year-old', key: 'irs401kCatchupLimit', format: 'dollar' },
  { file: GLOSSARY, anchor: 'worked example: 52-year-old', key: 'irs415cLimit', format: 'dollar' },
  { file: GLOSSARY, anchor: 'worked example: $400,000 net SE earnings', key: 'irs401aSeventeenLimit', format: 'dollar' },
  { file: GLOSSARY, anchor: 'worked example: $400,000 net SE earnings', key: 'irs415cLimit', format: 'dollar' },
  { file: GLOSSARY, anchor: 'worked example: 61-year-old', key: 'irsSimpleLimit', format: 'dollar' },
  { file: GLOSSARY, anchor: 'worked example: 61-year-old', key: 'irsSimpleSuperCatchupLimit', format: 'dollar' },
]

const scalar = (key: FigureKey): number => {
  const v = CURRENT_YEAR_DEFAULTS[key]
  if (typeof v !== 'number') throw new Error(`${key} is not a scalar default`)
  return v
}

const dollars = (n: number): string => `$${n.toLocaleString('en-US')}`

function expectedText(row: DocFigure): string[] {
  const { key, format } = row
  if (format === 'band') {
    const [lo, hi] = key as readonly [FigureKey, FigureKey]
    return [`$${scalar(lo) / 1000}k–$${scalar(hi) / 1000}k`]
  }
  const k = key as FigureKey
  if (format === 'pcts') {
    const v = CURRENT_YEAR_DEFAULTS[k] as readonly number[]
    return v.filter(p => p > 0).map(p => (p * 100).toFixed(2))
  }
  return [format === 'plusDollar' ? `+${dollars(scalar(k))}` : dollars(scalar(k))]
}

describe('doc figures quote CURRENT_YEAR_DEFAULTS', () => {
  it.each(DOC_FIGURES.map(row => [`${row.file} ${row.anchor} ${String(row.key)}`, row] as const))('%s', (_, row) => {
    const text = docs[row.file]
    expect(text, row.file).toBeTypeOf('string')
    const lines = text.split('\n').filter(l => l.includes(row.anchor))
    expect(lines, `${row.anchor} must match exactly one line`).toHaveLength(1)
    for (const figure of expectedText(row)) {
      expect(lines[0], `${row.anchor} should quote ${figure} for ${String(row.key)}`).toContain(figure)
    }
  })
})

describe('FIGURE_LABELS', () => {
  it.each(LEGALLY_SOURCED_DEFAULT_KEYS)('labels %s', key => {
    expect(FIGURE_LABELS[key], key).toBeDefined()
  })
})

describe('src/calc fallback literals', () => {
  it('reads the calc sources', () => {
    expect(Object.keys(calcSources).length).toBeGreaterThan(10)
  })

  it('uses named fallbacks instead of the 401(k) limit and FPL literals', () => {
    const offenders = Object.entries(calcSources).flatMap(([file, text]) =>
      text.split('\n').flatMap((line, i) =>
        /\b(24_?500|15_?650|5_?500)\b/.test(line) ? [`${file}:${i + 1}: ${line.trim()}`] : [],
      ),
    )
    expect(offenders).toEqual([])
  })
})
