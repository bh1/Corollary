import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { STATE_INCOME_TAX_TABLE } from '../../src/constants/stateIncomeTax'
import { CURRENT_YEAR_DEFAULTS } from '../../src/state/defaults'
import { LEGAL_REFERENCES } from '../../src/constants/legalReferenceRegistry'
import {
  applyStateRow, bumpRegistry, bumpStateTableYear, docFigureTable, docNumberFromUrl, docReplacements, formatNumber, formatValue, locateField, partialApplyRefusal,
  rewriteCitations, rewriteVintageComment, rollDefaultsYear, selectRegistryBumps, setConstant, setDefaultsLiteral,
} from './apply'
import type { Finding } from './types'

const read = (rel: string): string => readFileSync(new URL(`../../src/${rel}`, import.meta.url), 'utf8')
const financial = read('constants/financial.ts')
const defaults = read('state/defaults.ts')
const stateSrc = read('constants/stateIncomeTax.ts')
const registry = read('constants/legalReferenceRegistry.ts')

describe('number formatting', () => {
  it('groups thousands with underscores like the constants files', () => {
    expect(formatNumber(24_500)).toBe('24_500')
    expect(formatNumber(999)).toBe('999')
    expect(formatNumber(81.2)).toBe('81.2')
    expect(formatNumber(1_000_000)).toBe('1_000_000')
    expect(formatValue([0, 0.0215, 218_000])).toBe('[0, 0.0215, 218_000]')
  })
})

describe('locateField', () => {
  it('finds whether a default is a constant reference or a literal', () => {
    expect(locateField(defaults, 'irsHsaSelfLimit')).toEqual({ kind: 'constant', name: 'FALLBACK_HSA_SELF_LIMIT' })
    expect(locateField(defaults, 'acaCapPcts')).toEqual({ kind: 'constant', name: 'ACA_CAP_PCTS' })
    expect(locateField(defaults, 'irs401kLimit')).toEqual({ kind: 'constant', name: 'FALLBACK_401K_LIMIT' })
    expect(locateField(defaults, 'acaFPLBase')).toEqual({ kind: 'constant', name: 'FALLBACK_ACA_FPL_BASE' })
    expect(locateField(defaults, 'acaFPLPerPerson')).toEqual({ kind: 'constant', name: 'FALLBACK_ACA_FPL_PER_PERSON' })
    expect(locateField(defaults, 'taxBracketsMFJ')).toEqual({ kind: 'literal' })
    expect(locateField(defaults, 'notAField')).toEqual({ kind: 'missing' })
  })

  it('resolves every legally-sourced default to a place the updater can write', () => {
    for (const key of Object.keys(CURRENT_YEAR_DEFAULTS)) expect(locateField(defaults, key).kind, key).not.toBe('missing')
  })
})

describe('writing values back', () => {
  it('rewriting a constant to its current value is a no-op', () => {
    expect(setConstant(financial, 'FALLBACK_HSA_SELF_LIMIT', 4_500)).toBe(financial)
    expect(setConstant(financial, 'IRMAA_MFJ_THRESHOLDS', [224_000, 282_000, 354_000, 424_000, 750_000])).toBe(financial)
  })

  it('rewrites scalars and tuples while keeping the `as const` tail', () => {
    expect(setConstant(financial, 'FALLBACK_HSA_SELF_LIMIT', 4_600)).toContain('export const FALLBACK_HSA_SELF_LIMIT = 4_600')
    expect(setConstant(financial, 'ACA_CAP_PCTS', [0, 0.022, 0.0331, 0.044, 0.0695, 0.0888, 0.1048, 0])).toContain('export const ACA_CAP_PCTS = [0, 0.022, 0.0331, 0.044, 0.0695, 0.0888, 0.1048, 0] as const')
  })

  it('rewrites a literal default in place and no other line', () => {
    const next = setDefaultsLiteral(defaults, 'ltcgBracketsMFJ', [100_000, 620_000])
    expect(next).toContain('  ltcgBracketsMFJ: [100_000, 620_000],')
    expect(next.split('\n').filter((l, i) => l !== defaults.split('\n')[i])).toHaveLength(1)
    expect(setDefaultsLiteral(defaults, 'taxBracketsMFJ', [25_600, 104_050, 218_250, 416_650, 529_100, 793_650])).toBe(defaults)
  })

  it('throws instead of silently skipping a target it cannot find', () => {
    expect(() => setConstant(financial, 'NOPE_NOT_A_CONSTANT', 1)).toThrow(/not found/)
    expect(() => setDefaultsLiteral(defaults, 'nope', 1)).toThrow(/not found/)
  })
})

describe('partialApplyRefusal', () => {
  const proposal = JSON.parse(readFileSync(new URL('./__fixtures__/proposal-partial.json', import.meta.url), 'utf8')) as { findings: Finding[] }

  it('refuses a partial year and names each field that is not ready or unchanged', () => {
    const refusal = partialApplyRefusal(proposal.findings, false)
    expect(refusal).toContain('taxBracketsMFJ (not-yet-published)')
    expect(refusal).toContain('stdDeductionMFJ (not-yet-published)')
    expect(refusal).not.toContain('ssWageBase')
    expect(refusal).not.toContain('acaFPLBase')
  })

  it('lets --allow-partial through', () => {
    expect(partialApplyRefusal(proposal.findings, true)).toBeNull()
  })

  it('passes when every field is ready or unchanged, or there are no federal findings', () => {
    expect(partialApplyRefusal(proposal.findings.filter(f => f.status === 'ready' || f.status === 'unchanged'), false)).toBeNull()
    expect(partialApplyRefusal([], false)).toBeNull()
  })

  it('blocks on every non-applicable status, not just not-yet-published', () => {
    for (const status of ['parse-failed', 'failed-validation', 'unreachable'] as const) {
      expect(partialApplyRefusal([{ key: 'ssWageBase', status }], false)).toContain(`ssWageBase (${status})`)
    }
  })
})

describe('rollDefaultsYear', () => {
  it('freezes the outgoing year as a literal and points the new year at CURRENT_YEAR_DEFAULTS', () => {
    const rolled = rollDefaultsYear(defaults, 2027, 2028, CURRENT_YEAR_DEFAULTS as Record<string, unknown>)
    expect(rolled).toContain('  2027: {\n    irs401kLimit: 25_500,')
    expect(rolled).toContain('  2028: CURRENT_YEAR_DEFAULTS,')
    expect(rolled).not.toContain('2027: CURRENT_YEAR_DEFAULTS')
  })

  it('refuses when there is no live entry for the outgoing year', () => {
    expect(() => rollDefaultsYear(defaults, 2019, 2020, {})).toThrow(/no "2019: CURRENT_YEAR_DEFAULTS,"/)
  })
})

describe('state table edits', () => {
  const parsed = {
    code: 'AL' as const,
    single: { brackets: [{ over: 0, rate: 0.02 }, { over: 600, rate: 0.045 }], deduction: 4_700 },
    mfj: { brackets: [{ over: 0, rate: 0.02 }, { over: 1_200, rate: 0.045 }], deduction: 11_700 },
    looksFederalStd: false,
  }
  const edit = { code: 'AL' as const, parsed, year: 2027, changed: true, usesFederalStdDeduction: false, federalStd: { single: 16_500, mfj: 33_000 } }

  it('rewrites one row — brackets, deduction, taxYear, unverified — and nothing else', () => {
    const next = applyStateRow(stateSrc, edit)
    expect(next).toContain("name: 'Alabama', taxYear: 2027")
    expect(next).toContain('unverified: true')
    expect(next).toContain('deduction: 4_700 }')
    expect(next).toContain('{ over: 600, rate: 0.045 }')
    const before = stateSrc.split('\n')
    expect(next.split('\n').filter((l, i) => l !== before[i])).toHaveLength(3)
  })

  it('uses the federal standard deduction for states that start from it', () => {
    const next = applyStateRow(stateSrc, { ...edit, code: 'CO', usesFederalStdDeduction: true, parsed: { ...parsed, code: 'CO' } })
    expect(next).toMatch(/CO: \{[\s\S]*?single: \{[^\n]*deduction: 16_500 \}/)
    expect(next).toMatch(/CO: \{[\s\S]*?mfj: \{[^\n]*deduction: 33_000 \}/)
  })

  it('keeps a row\'s retirementExclusion when it rewrites the brackets', () => {
    const next = applyStateRow(stateSrc, { ...edit, code: 'PA' as never })
    expect(next).toMatch(/PA: \{[\s\S]*?retirementExclusion: \{ minAge: 59\.5 \},/)
    expect(next).toMatch(/NY: \{[\s\S]*?retirementExclusion: \{ minAge: 59\.5, perPerson: 20_000 \},/)
  })

  it('refuses a row that carries a credit or a deduction phase-out, which Tax Foundation does not', () => {
    for (const code of ['CT', 'SC', 'WI', 'AR']) expect(() => applyStateRow(stateSrc, { ...edit, code: code as never })).toThrow(/edit it by hand/)
    expect(() => applyStateRow(stateSrc, { ...edit, code: 'CA' as never })).toThrow(/edit it by hand/)
    expect(() => applyStateRow(stateSrc, { ...edit, code: 'OR' as never })).toThrow(/edit it by hand/)
  })

  it('throws for a row that is not in the table', () => {
    expect(() => applyStateRow(stateSrc, { ...edit, code: 'ZZ' as never })).toThrow(/not found/)
  })

  it('bumps the table year and nothing else', () => {
    const next = bumpStateTableYear(stateSrc, 2026, 2027)
    expect(next).toContain('STATE_TAX_TABLE_YEAR = 2027')
    expect(next.replace('STATE_TAX_TABLE_YEAR = 2027', 'STATE_TAX_TABLE_YEAR = 2026')).toBe(stateSrc)
  })
})

describe('selectRegistryBumps', () => {
  it('bumps nothing without --ids, even when every source was reachable', () => {
    expect(selectRegistryBumps(null, LEGAL_REFERENCES, new Set())).toEqual([])
    expect(bumpRegistry(registry, selectRegistryBumps(null, LEGAL_REFERENCES, new Set()), 2099, null)).toBe(registry)
  })

  it('bumps exactly the named ids, minus any unreachable this run', () => {
    expect(selectRegistryBumps(['hsa-limits', 'irs-401k-ira-limits'], LEGAL_REFERENCES, new Set())).toEqual(['hsa-limits', 'irs-401k-ira-limits'])
    expect(selectRegistryBumps(['hsa-limits', 'irs-401k-ira-limits'], LEGAL_REFERENCES, new Set(['hsa-limits']))).toEqual(['irs-401k-ira-limits'])
  })

  it('rejects an unknown id and lists the valid ones', () => {
    expect(() => selectRegistryBumps(['hsa-limits', 'nope'], LEGAL_REFERENCES, new Set())).toThrow(/unknown --ids: nope\. Valid ids: .*hsa-limits/)
  })
})

describe('bumpRegistry', () => {
  it('sets lastVerifiedYear only on the named entries', () => {
    const next = bumpRegistry(registry, ['hsa-limits'], 2028, null)
    const changed = next.split('\n').filter((l, i) => l !== registry.split('\n')[i])
    expect(changed).toEqual(['    lastVerifiedYear: 2028,'])
    const at = next.indexOf("id: 'hsa-limits'")
    expect(next.slice(at, next.indexOf('}', at))).toContain('lastVerifiedYear: 2028')
  })

  it('moves the Tax Foundation source URL year with the state table', () => {
    expect(bumpRegistry(registry, [], 2027, { old: 2026, next: 2027 })).toContain('state-income-tax-rates-2027/')
  })
})

describe('docNumberFromUrl', () => {
  it('reads the Rev. Proc. or Notice number from an IRS drop URL', () => {
    expect(docNumberFromUrl('https://www.irs.gov/pub/irs-drop/rp-25-32.pdf')).toBe('Rev. Proc. 2025-32')
    expect(docNumberFromUrl('https://www.irs.gov/pub/irs-drop/n-25-67.pdf')).toBe('Notice 2025-67')
    expect(docNumberFromUrl('/Users/me/Downloads/rp-26-9.pdf')).toBe('Rev. Proc. 2026-9')
  })

  it('returns null for any other URL shape', () => {
    expect(docNumberFromUrl('https://www.ssa.gov/oact/cola/cbb.html')).toBeNull()
    expect(docNumberFromUrl('https://www.irs.gov/pub/irs-drop/rr-25-12.pdf')).toBeNull()
    expect(docNumberFromUrl('https://www.irs.gov/newsroom/notice-2025-67')).toBeNull()
  })
})

const VINTAGE = `// the Annual Update Wizard keys off this same field set.
//
// Vintage: 2026. IRS Rev. Proc. 2025-32 (brackets, standard deduction, LTCG breakpoints),
// IRS Notice 2025-67 (retirement-account limits), SSA Oct-2025 release (SS wage base),
// CMS 2026 fact sheet (IRMAA). ACA FPL uses the 2025 HHS poverty guidelines — the ones
// the marketplace applies to 2026 coverage-year subsidies.
export const CURRENT_YEAR_DEFAULTS: Partial<FireInputs> = {
  irs401kLimit: FALLBACK_401K_LIMIT,
  ssWageBase: 2025,
}
`
const DOCS = [{ from: 'Rev. Proc. 2025-32', to: 'Rev. Proc. 2026-41' }, { from: 'Notice 2025-67', to: 'Notice 2026-58' }]

describe('rewriteVintageComment', () => {
  it('advances the vintage, swaps each superseded number, and keeps the SSA/CMS/HHS wording consistent', () => {
    expect(rewriteVintageComment(VINTAGE, 2027, DOCS)).toBe(`// the Annual Update Wizard keys off this same field set.
//
// Vintage: 2027. IRS Rev. Proc. 2026-41 (brackets, standard deduction, LTCG breakpoints),
// IRS Notice 2026-58 (retirement-account limits), SSA Oct-2026 release (SS wage base),
// CMS 2027 fact sheet (IRMAA). ACA FPL uses the 2026 HHS poverty guidelines — the ones
// the marketplace applies to 2027 coverage-year subsidies.
export const CURRENT_YEAR_DEFAULTS: Partial<FireInputs> = {
  irs401kLimit: FALLBACK_401K_LIMIT,
  ssWageBase: 2025,
}
`)
  })

  it('keeps a number with no replacement and leaves unrelated years alone', () => {
    const src = VINTAGE.replace('CMS 2026 fact sheet', 'CMS 2026 fact sheet, unindexed since 2013')
    const next = rewriteVintageComment(src, 2027, DOCS.slice(1))
    expect(next).toContain('IRS Rev. Proc. 2025-32 (brackets')
    expect(next).toContain('IRS Notice 2026-58')
    expect(next).toContain('unindexed since 2013')
  })

  it('is a no-op when nothing changed', () => {
    expect(rewriteVintageComment(VINTAGE, 2026, [])).toBe(VINTAGE)
    expect(rewriteVintageComment(defaults, 2027, [])).toBe(defaults)
  })

  it('throws when the Vintage line is missing', () => {
    expect(() => rewriteVintageComment(VINTAGE.replace('Vintage: 2026.', 'Updated 2026.'), 2027, DOCS)).toThrow(/Vintage/)
  })
})

const CITATIONS = `  {
    id: 'irs-401k-ira-limits',
    description: 'covers Notice 2025-67 figures',
    fields: ['irs401kLimit', 'irsIraLimit'],
    citation: 'IRS Notice 2025-67 (2026 cost-of-living adjustments)',
    sourceUrl: 'https://www.irs.gov/pub/irs-drop/n-25-67.pdf',
  },
  {
    id: 'ira-deduction-phaseout',
    fields: ['iraDeductionPhaseoutSingleLo'],
    citation: 'IRS Pub 590-A (Notice 2025-67)',
  },
  {
    id: 'std-deduction-ss-wage-base',
    fields: ['stdDeductionMFJ', 'ssWageBase'],
    citation: 'IRS Rev. Proc. 2025-32 (standard deduction); SSA Oct-2025 release (wage base)',
  },
  {
    id: 'aca-fpl',
    fields: ['acaFPLBase'],
    citation: 'HHS / ASPE poverty guidelines (the prior year\\'s guidelines apply to the current marketplace coverage year)',
  },
  {
    id: 'hsa-limits',
    fields: ['irsHsaSelfLimit'],
    citation: 'IRS Rev. Proc. 2025-19',
  },
`

describe('rewriteCitations', () => {
  it('replaces numbers and the year that accompanies them, in citations only', () => {
    const next = rewriteCitations(CITATIONS, DOCS)
    expect(next).toContain("citation: 'IRS Notice 2026-58 (2027 cost-of-living adjustments)'")
    expect(next).toContain("citation: 'IRS Pub 590-A (Notice 2026-58)'")
    expect(next).toContain("citation: 'IRS Rev. Proc. 2026-41 (standard deduction); SSA Oct-2025 release (wage base)'")
    expect(next).toContain("description: 'covers Notice 2025-67 figures'")
    expect(next).toContain("sourceUrl: 'https://www.irs.gov/pub/irs-drop/n-25-67.pdf'")
    expect(next).toContain("citation: 'IRS Rev. Proc. 2025-19'")
    const before = CITATIONS.split('\n')
    expect(next.split('\n').filter((l, i) => l !== before[i])).toHaveLength(3)
  })

  it('does not touch a longer number that starts with the old one', () => {
    expect(rewriteCitations("    citation: 'IRS Notice 2025-670',", DOCS)).toBe("    citation: 'IRS Notice 2025-670',")
  })

  it('is a no-op when nothing changed', () => {
    expect(rewriteCitations(CITATIONS, [])).toBe(CITATIONS)
    expect(rewriteCitations(registry, [])).toBe(registry)
  })
})

describe('docReplacements', () => {
  const refs = [
    { fields: ['irs401kLimit', 'irsIraLimit'], citation: 'IRS Notice 2025-67 (2026 cost-of-living adjustments)' },
    { fields: ['stdDeductionMFJ', 'ssWageBase'], citation: 'IRS Rev. Proc. 2025-32 (standard deduction); SSA Oct-2025 release (wage base)' },
    { fields: ['taxBracketsMFJ'], citation: 'IRS Rev. Proc. 2025-32' },
    { fields: ['irsHsaSelfLimit'], citation: 'IRS Rev. Proc. 2025-19' },
  ]

  it('pairs each source\'s new number with the one the registry cites for its fields', () => {
    expect(docReplacements([
      { url: 'https://www.irs.gov/pub/irs-drop/rp-26-41.pdf', expected: ['taxBracketsMFJ', 'stdDeductionMFJ'] },
      { url: 'https://www.irs.gov/pub/irs-drop/n-26-58.pdf', expected: ['irs401kLimit'] },
      { url: 'https://www.ssa.gov/oact/cola/cbb.html', expected: ['ssWageBase'] },
      { url: null, expected: ['irsHsaSelfLimit'] },
    ], refs)).toEqual(DOCS)
  })

  it('returns nothing when the number is already current', () => {
    expect(docReplacements([{ url: 'https://www.irs.gov/pub/irs-drop/rp-25-19.pdf', expected: ['irsHsaSelfLimit'] }], refs)).toEqual([])
  })

  it('maps the real registry for the four IRS sources', () => {
    const next = docReplacements([
      { url: 'https://www.irs.gov/pub/irs-drop/rp-27-41.pdf', expected: ['taxBracketsMFJ', 'stdDeductionMFJ'] },
      { url: 'https://www.irs.gov/pub/irs-drop/n-27-58.pdf', expected: ['irs401kLimit', 'rothPhaseoutMFJLo', 'irsSimpleLimit'] },
      { url: 'https://www.irs.gov/pub/irs-drop/rp-27-20.pdf', expected: ['irsHsaSelfLimit'] },
      { url: 'https://www.irs.gov/pub/irs-drop/rp-27-27.pdf', expected: ['acaCapPcts'] },
    ], LEGAL_REFERENCES)
    expect(next).toEqual([
      { from: 'Rev. Proc. 2026-35', to: 'Rev. Proc. 2027-41' },
      { from: 'Notice 2026-66', to: 'Notice 2027-58' },
      { from: 'Rev. Proc. 2026-24', to: 'Rev. Proc. 2027-20' },
      { from: 'Rev. Proc. 2026-26', to: 'Rev. Proc. 2027-27' },
    ])
    expect(rewriteCitations(registry, next)).not.toMatch(/Notice 2026-66|Rev\. Proc\. 2026-(35|24|26)/)
  })
})

describe('docFigureTable', () => {
  const files = {
    'docs/features.md': [
      '| 401k limit | IRS Notice (annual) | Default $24,500; updated with each app release |',
      '| 401k catch-up (age 50+) | IRS Notice (annual) | Default +$8,000; updated with each app release |',
      '| Roth income phase-out | IRS Notice (annual) | Default MFJ $242k–$252k, single $153k–$168k; updated with each app release |',
      '| Big | x | $24,500,000 and $124,500 are not the limit |',
    ].join('\n'),
    'src/tabs/Glossary.tsx': "          'worked example: min(2 × $24,500, $24,500 + $30,000) = $49,000, not $24,500 + $8,000 = $32,500',",
  }
  const changes = [
    { key: 'irs401kLimit', old: 24_500, next: 25_000 },
    { key: 'irs401kCatchupLimit', old: 8_000, next: 8_500 },
    { key: 'rothPhaseoutMFJLo', old: 242_000, next: 247_000 },
    { key: 'rothPhaseoutMFJHi', old: 252_000, next: 257_000 },
    { key: 'rothPhaseoutSingleLo', old: 153_000, next: 153_000 },
    { key: 'rothPhaseoutSingleHi', old: 168_000, next: 168_000 },
  ]

  it('lists every line quoting an old figure, in the form the docs write it', () => {
    expect(docFigureTable(changes, files)).toEqual([
      'docs/features.md:1  $24,500 → $25,000',
      'docs/features.md:2  +$8,000 → +$8,500',
      'docs/features.md:3  $242k–$252k → $247k–$257k',
      'src/tabs/Glossary.tsx:1  $24,500 → $25,000',
      'src/tabs/Glossary.tsx:1  $8,000 → $8,500',
    ])
  })

  it('forms a band when only one end moved', () => {
    expect(docFigureTable([{ key: 'rothPhaseoutMFJLo', old: 242_000, next: 246_000 }, { key: 'rothPhaseoutMFJHi', old: 252_000, next: 252_000 }], files))
      .toContain('docs/features.md:3  $242k–$252k → $246k–$252k')
  })

  it('compares tuples element by element', () => {
    expect(docFigureTable([{ key: 'ltcgBracketsMFJ', old: [98_900, 613_700], next: [98_900, 630_000] }], { 'a.md': 'LTCG 0% to $98,900, 15% to $613,700' }))
      .toEqual(['a.md:1  $613,700 → $630,000'])
  })

  it('is empty when nothing changed', () => {
    expect(docFigureTable(changes.map(c => ({ ...c, next: c.old })), files)).toEqual([])
  })
})
