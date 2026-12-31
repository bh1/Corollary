import { spawnSync } from 'node:child_process'
import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { afterEach, describe, expect, it } from 'vitest'
import { changelogNamesYear, releasedChangelogNamesYear, checkDocs, checkProposal, failed, failedCommandItems, formatSection, outputItems, summaryLine, runTreeSections, yearKeys, DEFAULTS_KEY, RULE_NOTES_KEY } from './checkSections'

const repo = fileURLToPath(new URL('../../', import.meta.url))
const tree = (name: string): string => fileURLToPath(new URL(`./__fixtures__/check/${name}`, import.meta.url))
const summary = (root: string, year = 2027) => runTreeSections(root, year).map(s => [s.name, failed(s), s.items.map(i => i.where)])

describe('tree sections', () => {
  it('pass on a tree rolled to the year', () => {
    expect(summary(tree('rolled'))).toEqual([
      ['Vintage', false, []],
      ['Year-literal sweep', false, []],
      ['Docs', false, []],
    ])
  })

  it('fail on an unrolled tree, listing each unmet item with its file:line', () => {
    const [vintage, sweep, docs] = runTreeSections(tree('unrolled'), 2027)
    expect(vintage.items).toEqual([{ where: 'src/state/defaults.ts:6', message: "DEFAULTS_BY_YEAR's newest key is 2026, not 2027 (the defaults are not rolled)" }])
    expect(sweep.items.map(i => [i.group, i.where])).toEqual([
      ['year-dollar', 'docs/features.md:3'],
      ['document', 'docs/features.md:4'],
    ])
    expect(docs.items.map(i => [i.where, i.message])).toEqual([
      ['CHANGELOG.md:3', 'no ## Unreleased (or released, dated 2026–2027) Changed or Added bullet says the figures moved to 2027'],
      ['src/state/ruleChangeNotes.ts:1', 'RULE_CHANGE_NOTES has no 2027 key (an empty `2027: []` declares none)'],
    ])
  })

  it('pass on the unrolled tree for 2026, the year it is rolled to', () => {
    expect(summary(tree('unrolled'), 2026)).toEqual([
      ['Vintage', false, []],
      ['Year-literal sweep', false, []],
      ['Docs', false, []],
    ])
  })
})

describe('rule-notes entry', () => {
  let dir: string | null = null
  afterEach(() => {
    if (dir) rmSync(dir, { recursive: true, force: true })
    dir = null
  })

  const notesOnly = (notes: string): string[] => {
    dir = mkdtempSync(join(tmpdir(), 'annual-check-'))
    cpSync(tree('rolled'), dir, { recursive: true })
    writeFileSync(join(dir, 'src/state/ruleChangeNotes.ts'), notes)
    return checkDocs(dir, 2027).items.map(i => i.message)
  }

  it('fails without the key and passes with an empty or filled entry', () => {
    expect(notesOnly('export const RULE_CHANGE_NOTES: Record<number, string[]> = {\n  2026: [],\n}\n')).toEqual(['RULE_CHANGE_NOTES has no 2027 key (an empty `2027: []` declares none)'])
    expect(notesOnly('export const RULE_CHANGE_NOTES: Record<number, string[]> = {\n  2026: [],\n  2027: [],\n}\n')).toEqual([])
    expect(notesOnly("export const RULE_CHANGE_NOTES: Record<number, string[]> = {\n  2027: ['A new IRMAA tier.'],\n}\n")).toEqual([])
  })

  it('does not take a commented-out or nested key, or one after the closing brace', () => {
    expect(notesOnly('export const RULE_CHANGE_NOTES: Record<number, string[]> = {\n  // 2027: [],\n    2027: [],\n}\nconst x = {\n  2027: [],\n}\n')).toHaveLength(1)
  })

  it('reads the real ruleChangeNotes.ts shape', () => {
    const real = readFileSync(join(repo, 'src/state/ruleChangeNotes.ts'), 'utf8')
    expect(yearKeys(real, 'RULE_CHANGE_NOTES', RULE_NOTES_KEY)?.keys.length).toBeGreaterThan(0)
    const defaults = readFileSync(join(repo, 'src/state/defaults.ts'), 'utf8')
    expect(yearKeys(defaults, 'DEFAULTS_BY_YEAR', DEFAULTS_KEY)?.keys.length).toBeGreaterThan(0)
  })
})

describe('CHANGELOG bullet', () => {
  const named = (body: string): boolean => changelogNamesYear(`## Unreleased\n\n${body}`, 2027).named

  it('needs a Changed or Added bullet inside ## Unreleased that says the figures moved to the year', () => {
    expect(changelogNamesYear('## Unreleased\n\n### Changed\n\n- **2027 tax figures.** Limits move.\n', 2027)).toEqual({ headingLine: 1, named: true })
    expect(named('### Added\n\n- The 2027 contribution limits and brackets.\n')).toBe(true)
    expect(named('### Changed\n- Updated for 2027: IRMAA thresholds.\n')).toBe(true)
    expect(changelogNamesYear('# Changelog\n', 2027)).toEqual({ headingLine: null, named: false })
  })

  it('does not take a bullet that only mentions the year', () => {
    expect(named('### Changed\n\n- Figures for 2027.\n')).toBe(false)
    expect(named('### Changed\n- The 2027 dashboard. New limits elsewhere.\n')).toBe(false)
    expect(named('### Changed\n- $12027 tax figures\n')).toBe(false)
  })

  it('does not take the Internal ship-constraint bullet, a bullet outside a subsection, or one past Unreleased', () => {
    expect(named('### Internal\n\n- This release must ship together with the 2027 figure roll.\n')).toBe(false)
    expect(named('### Internal\n- 2027 tax figures.\n')).toBe(false)
    expect(named('- 2027 tax figures.\n')).toBe(false)
    expect(named('### Changed\n- Nothing.\n## 0.5.7\n### Changed\n- 2027 tax figures.\n')).toBe(false)
  })
})

describe('CHANGELOG bullet after the roll shipped', () => {
  it('accepts the bullet in a released section dated the year before or the year', () => {
    expect(releasedChangelogNamesYear('## Unreleased\n\n## v0.9.11 — 2026-12-20\n\n### Changed\n\n- **2027 tax figures.** Limits move.\n', 2027)).toBe(true)
    expect(releasedChangelogNamesYear('## v1.0.0 — 2027-01-05\n### Added\n- The 2027 brackets.\n', 2027)).toBe(true)
  })

  it('rejects an older release, an undated heading, or an Internal bullet', () => {
    expect(releasedChangelogNamesYear('## v0.8.0 — 2025-03-01\n### Changed\n- 2027 tax figures.\n', 2027)).toBe(false)
    expect(releasedChangelogNamesYear('## 0.5.7\n### Changed\n- 2027 tax figures.\n', 2027)).toBe(false)
    expect(releasedChangelogNamesYear('## v0.9.11 — 2026-12-20\n### Internal\n- 2027 tax figures.\n', 2027)).toBe(false)
  })
})

describe('Sources proposal', () => {
  it('fails each federal finding not ready or unchanged, at its line in the proposal', () => {
    const path = 'scripts/annual-update/__fixtures__/proposal-partial.json'
    const s = checkProposal(readFileSync(join(repo, path), 'utf8'), path)
    expect(failed(s)).toBe(true)
    expect(s.items.map(i => i.where)).toEqual([`${path}:6`, `${path}:14`])
    expect(s.items[0].message).toMatch(/^taxBracketsMFJ not-yet-published \(irs-inflation-revproc\)/)
    expect(s.notes).toEqual(['state table (informational): skipped'])
  })
})

describe('command output', () => {
  it('pulls file:line from tsc, vitest and ESLint stylish output', () => {
    const output = [
      'src/a.ts(12,5): error TS2322: bad type',
      ' ❯ src/b.test.ts:40:7',
      `${repo}src/c.tsx`,
      '  9:3  error  no-unused-vars',
    ].join('\n')
    expect(outputItems(output, repo, 'g').map(i => i.where)).toEqual(['src/a.ts:12', 'src/b.test.ts:40', 'src/c.tsx:9'])
  })

  it('falls back to the output tail', () => {
    expect(outputItems('one\n\ntwo\n', repo, 'g')).toEqual([{ message: 'one', group: 'g' }, { message: 'two', group: 'g' }])
  })

  it('prints one line per section, then items grouped', () => {
    const [, sweep] = runTreeSections(tree('unrolled'), 2027)
    expect(formatSection(sweep)).toEqual([
      'FAIL  Year-literal sweep (2)',
      '      year-dollar',
      '        docs/features.md:3  The 401(k) limit defaults to $24,500 (2026).',
      '      document',
      '        docs/features.md:4  Limits come from IRS Notice 2025-67.',
    ])
    expect(formatSection({ name: 'Sources', items: [], skipped: '--offline' })).toEqual(['SKIP  Sources (--offline)'])
  })
})

describe('failed commands and the summary line', () => {
  it('gives a silent non-zero exit a failing item', () => {
    expect(failedCommandItems('npm test', 137, '', repo)).toEqual([{ message: 'npm test exited 137', group: 'npm test failed' }])
    expect(failedCommandItems('npm test', null, '\n', repo)[0].message).toBe('npm test exited abnormally')
    expect(failed({ name: 'Gates', items: failedCommandItems('npm test', 1, '', repo) })).toBe(true)
    expect(failedCommandItems('npm test', 1, 'boom', repo)).toEqual([{ message: 'boom', group: 'npm test failed' }])
  })

  it('does not call a run with a skipped section a complete PASS', () => {
    const ok = { name: 'Vintage', items: [] }
    expect(summaryLine([ok, ok], 2027)).toBe('PASS: 2 of 2 sections pass for 2027')
    expect(summaryLine([{ name: 'Sources', items: [], skipped: '--offline' }, ok], 2027)).toBe('PASS (incomplete: Sources skipped): 1 of 1 sections pass for 2027 (1 skipped)')
    expect(summaryLine([ok, { name: 'Docs', items: [{ message: 'x' }] }], 2027)).toBe('FAIL — Docs: 1 of 2 sections pass for 2027')
  })
})

describe('annual:check under plain Node', () => {
  it('loads its whole import graph through register-ts.mjs and reaches argument parsing', () => {
    const run = spawnSync(process.execPath, ['--import', './scripts/lib/register-ts.mjs', 'scripts/annual-update/check.ts', '--year', 'notanumber'], { cwd: repo, encoding: 'utf8' })
    expect(run.stderr).not.toContain('ERR_MODULE_NOT_FOUND')
    expect(run.stderr).toContain('--year must be a calendar year')
    expect(run.status).not.toBe(0)
  }, 30_000)
})
