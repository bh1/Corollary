import { describe, expect, it } from 'vitest'
import { SWEEP_ALLOWLIST, isSkippedPath, splitSentences, sweepYearLiterals } from './sweep'

const sweep = (text: string, path = 'docs/features.md', year = 2027) => sweepYearLiterals({ year, files: [{ path, text }] })
const allow = (id: string) => SWEEP_ALLOWLIST.find((e) => e.id === id)!

describe('document pattern (Notice / Rev. Proc. numbers issued in year - 2)', () => {
  it('flags the long and short forms with file:line', () => {
    const hits = sweep('intro\nIRS Notice 2025-67 limits\nsee Rev. Proc. 2025-32\nRev Proc 25-19\nirs-drop/rp-25-25.pdf and irs-drop/n-25-67.pdf', 'src/constants/financial.ts')
    expect(hits.map((h) => [h.path, h.line, h.pattern])).toEqual([
      ['src/constants/financial.ts', 2, 'document'],
      ['src/constants/financial.ts', 3, 'document'],
      ['src/constants/financial.ts', 4, 'document'],
      ['src/constants/financial.ts', 5, 'document'],
    ])
    expect(hits[0].text).toBe('IRS Notice 2025-67 limits')
  })

  it('ignores the current documents and older ones', () => {
    expect(sweep('Notice 2026-67; Rev. Proc. 2026-32; rp-26-19')).toEqual([])
    expect(sweep('Notice 2024-80; Rev. Proc. 2024-40; n-24-80; Notice 2022-6')).toEqual([])
  })

  it('reports one hit per line however many documents it names', () => {
    expect(sweep('Notice 2025-67 and Rev. Proc. 2025-32')).toHaveLength(1)
  })
})

describe('year-dollar pattern (year - 1 in the same sentence as a $ figure)', () => {
  it('flags the prior year beside a dollar figure', () => {
    expect(sweep('Default $4,400 self-only (2026)')).toEqual([{ path: 'docs/features.md', line: 1, pattern: 'year-dollar', text: 'Default $4,400 self-only (2026)' }])
    expect(sweep('/** HSA family limit (2026: $8,750) */', 'src/types/index.ts')).toHaveLength(1)
  })

  it('needs both the year and a $ figure in one sentence', () => {
    expect(sweep('Updated in 2026 for the new limits')).toEqual([])
    expect(sweep('Default $4,400 self-only')).toEqual([])
    expect(sweep('Template ${year} in 2026')).toEqual([])
  })

  it('does not take a year inside another number or a document number', () => {
    expect(sweep('$12026 total')).toEqual([])
    expect(sweep('$2,026 total')).toEqual([])
    expect(sweep('$4,400 under Notice 2026-67')).toEqual([])
  })

  it('splits sentences on a line', () => {
    expect(sweep('Limits rose in 2026. The default is $4,400')).toEqual([])
    expect(sweep('Limits rose in 2026; the default is $4,400')).toEqual([])
    expect(sweep('| 2026 table | Default $4,400 |')).toEqual([])
    expect(sweep('Default $4,400 under Rev. Proc. 2025-32 for 2026', 'src/x.ts', 2026)).toHaveLength(0)
    expect(sweep('Default $4,400 under Rev. Proc. 2026-32 for 2026')).toHaveLength(1)
  })
})

// The sentence rule: a sentence never spans lines. Within a line it ends at `;`, at a Markdown
// table-cell `|`, or at `.`/`!`/`?` followed by whitespace or the end of the line, unless the `.`
// closes an abbreviation such as "Rev.", "Proc.", "e.g." or "Sept." (a `.` inside $4.3 never ends one).
describe('splitSentences', () => {
  it('breaks at ; | and sentence-ending punctuation, not at abbreviations or decimals', () => {
    expect(splitSentences('a; b | c. d! e? f')).toEqual(['a', ' b ', ' c', ' d', ' e', ' f'])
    expect(splitSentences('IRS Rev. Proc. 2026-32 sets $4.3k (e.g. checked Sept. 2026)')).toHaveLength(1)
    expect(splitSentences('ends here.')).toEqual(['ends here', ''])
  })

  it('never joins lines into one sentence', () => {
    expect(sweep('Limits for 2026 are\n$4,400 self-only')).toEqual([])
  })
})

describe('allowlist', () => {
  it('names every entry, each with a file, a phrase and a reason', () => {
    expect(SWEEP_ALLOWLIST.map((e) => e.id)).toEqual(['hhs-prior-year-guidelines', 'state-table-rows', 'dated-note', 'state-retirement-limit-2026', 'state-table-notes-2026'])
    for (const e of SWEEP_ALLOWLIST) expect(e.reason.length).toBeGreaterThan(0)
  })

  it("passes the state table's 2026 notes, but not the same notes once they carry a later prior year", () => {
    const note = (y: number) => [{ path: 'docs/development.md', text: `- Maryland's ${y} single deduction is $3,400 (${y} withholding guide).` }]
    expect(sweepYearLiterals({ year: 2027, files: note(2026) })).toEqual([])
    expect(sweepYearLiterals({ year: 2028, files: note(2027) })).toHaveLength(1)
  })

  const cases: [string, string, string][] = [
    ['hhs-prior-year-guidelines', 'Default $15,650 base (2026 HHS guidelines — the ones the marketplace applies to 2027 coverage)', 'Default $15,650 base (2026 HHS poverty figures)'],
    ['state-table-rows', "name: 'Ohio', taxYear: 2026, note: '$332 flat'", "// Ohio adds $332 in 2026"],
    ['dated-note', 'Known gaps (checked Sept 2026) Ohio adds a flat $332', 'Known gaps (as of 2026) Ohio adds a flat $332'],
  ]

  for (const [id, phraseLine, plainLine] of cases) {
    it(`${id} suppresses its phrase in its own file only`, () => {
      const { path } = allow(id)
      expect(sweep(phraseLine, path)).toEqual([])
      expect(sweep(plainLine, path)).toHaveLength(1)
      expect(sweep(phraseLine, 'docs/other.md')).toHaveLength(1)
    })
  }

  it('accepts a caller-supplied allowlist', () => {
    expect(sweepYearLiterals({ year: 2027, files: [{ path: 'docs/features.md', text: 'Default $15,650 base (2026 HHS guidelines — the ones the marketplace applies to 2027 coverage)' }], allowlist: [] })).toHaveLength(1)
  })
})

describe('skipped paths', () => {
  it('skips test files and __fixtures__ directories', () => {
    const text = 'Notice 2025-67 sets $4,400 for 2026'
    expect(sweepYearLiterals({ year: 2027, files: [
      { path: 'src/calc/engine.test.ts', text },
      { path: 'src/App.test.tsx', text },
      { path: 'src/calc/__fixtures__/golden-a.csv', text },
      { path: 'src/calc/engine.ts', text },
    ] }).map((h) => [h.path, h.pattern])).toEqual([
      ['src/calc/engine.ts', 'document'],
      ['src/calc/engine.ts', 'year-dollar'],
    ])
  })

  it('treats build output and dependencies as skipped', () => {
    expect(['node_modules/x/a.ts', 'packages/ui/dist/a.js', 'scripts/annual-update/out/p.json'].every(isSkippedPath)).toBe(true)
    expect(isSkippedPath('src/constants/financial.ts')).toBe(false)
  })
})
