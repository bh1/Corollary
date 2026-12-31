import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { readSweepFiles, sweepYearLiterals } from './sweep.ts'

export interface CheckItem {
  where?: string
  message: string
  group?: string
}

export interface SectionResult {
  name: string
  items: CheckItem[]
  notes?: string[]
  skipped?: string
}

export const DEFAULTS_PATH = 'src/state/defaults.ts'
export const RULE_NOTES_PATH = 'src/state/ruleChangeNotes.ts'
export const CHANGELOG_PATH = 'CHANGELOG.md'

export interface YearKeys {
  declLine: number
  keys: { year: number; line: number }[]
}

/** The `  <year>: ` keys of `export const <name>`, read as text up to the closing `}` at column 0. */
export function yearKeys(src: string, name: string, keyShape: RegExp): YearKeys | null {
  const lines = src.split(/\r?\n/)
  const decl = lines.findIndex(l => new RegExp(`^export const ${name}\\b`).test(l))
  if (decl < 0) return null
  const keys: YearKeys['keys'] = []
  for (let i = decl + 1; i < lines.length && !/^}/.test(lines[i]); i++) {
    const m = keyShape.exec(lines[i])
    if (m) keys.push({ year: Number(m[1]), line: i + 1 })
  }
  return { declLine: decl + 1, keys }
}

export const DEFAULTS_KEY = /^ {2}(\d{4}): /
export const RULE_NOTES_KEY = /^ {2}(\d{4}): \[/

const readTree = (root: string, path: string): string | null => {
  const file = join(root, path)
  return existsSync(file) ? readFileSync(file, 'utf8') : null
}

export function checkVintage(root: string, year: number): SectionResult {
  const items: CheckItem[] = []
  const src = readTree(root, DEFAULTS_PATH)
  const parsed = src === null ? null : yearKeys(src, 'DEFAULTS_BY_YEAR', DEFAULTS_KEY)
  if (src === null) items.push({ where: `${DEFAULTS_PATH}:1`, message: 'file not found' })
  else if (!parsed?.keys.length) items.push({ where: `${DEFAULTS_PATH}:${parsed?.declLine ?? 1}`, message: 'no DEFAULTS_BY_YEAR year keys found' })
  else {
    const newest = parsed.keys.reduce((a, b) => (b.year > a.year ? b : a))
    if (newest.year !== year) items.push({ where: `${DEFAULTS_PATH}:${newest.line}`, message: `DEFAULTS_BY_YEAR's newest key is ${newest.year}, not ${year} (the defaults are not rolled)` })
  }
  return { name: 'Vintage', items }
}

export function checkSweep(root: string, year: number): SectionResult {
  const hits = sweepYearLiterals({ year, files: readSweepFiles(root) })
  return { name: 'Year-literal sweep', items: hits.map(h => ({ where: `${h.path}:${h.line}`, message: h.text, group: h.pattern })) }
}

const figuresStatement = (year: number): RegExp => new RegExp(`(?<!\\d)${year}(?!\\d)[^.;]*?\\b(?:tax figures|figures|limits|brackets|thresholds)\\b`, 'i')

/**
 * The line of `## Unreleased` and whether a bullet in its `### Changed` or `### Added` subsection says the figures
 * moved to the year: the year, then "figures", "limits", "brackets" or "thresholds" later in the same sentence. A
 * bullet that merely mentions the year, or one under `### Internal`, does not count.
 */
export function changelogNamesYear(src: string, year: number): { headingLine: number | null; named: boolean } {
  const lines = src.split(/\r?\n/)
  const start = lines.findIndex(l => /^## Unreleased\b/.test(l))
  if (start < 0) return { headingLine: null, named: false }
  const re = figuresStatement(year)
  let userFacing = false
  for (let i = start + 1; i < lines.length && !/^## /.test(lines[i]); i++) {
    const sub = /^### (.+)$/.exec(lines[i])
    if (sub) userFacing = /^(?:Changed|Added)\b/.test(sub[1].trim())
    else if (userFacing && /^\s*[-*] /.test(lines[i]) && re.test(lines[i])) return { headingLine: start + 1, named: true }
  }
  return { headingLine: start + 1, named: false }
}

/**
 * Whether a released section dated in the year before `year` or in `year` itself has a Changed or Added bullet
 * saying the figures moved to `year`: once the roll has shipped, `## Unreleased` no longer carries that bullet.
 */
export function releasedChangelogNamesYear(src: string, year: number): boolean {
  const lines = src.split(/\r?\n/)
  const re = figuresStatement(year)
  let inWindow = false
  let userFacing = false
  for (const line of lines) {
    if (/^## /.test(line)) {
      const date = /(\d{4})-\d{2}-\d{2}\s*$/.exec(line)
      inWindow = !!date && (Number(date[1]) === year || Number(date[1]) === year - 1)
      userFacing = false
      continue
    }
    const sub = /^### (.+)$/.exec(line)
    if (sub) userFacing = /^(?:Changed|Added)\b/.test(sub[1].trim())
    else if (inWindow && userFacing && /^\s*[-*] /.test(line) && re.test(line)) return true
  }
  return false
}

export function checkDocs(root: string, year: number): SectionResult {
  const items: CheckItem[] = []
  const changelog = readTree(root, CHANGELOG_PATH)
  if (changelog === null) items.push({ where: `${CHANGELOG_PATH}:1`, message: 'file not found' })
  else {
    const { headingLine, named } = changelogNamesYear(changelog, year)
    if (headingLine === null) items.push({ where: `${CHANGELOG_PATH}:1`, message: 'no ## Unreleased section' })
    else if (!named && !releasedChangelogNamesYear(changelog, year)) items.push({ where: `${CHANGELOG_PATH}:${headingLine}`, message: `no ## Unreleased (or released, dated ${year - 1}–${year}) Changed or Added bullet says the figures moved to ${year}` })
  }
  const notes = readTree(root, RULE_NOTES_PATH)
  const parsed = notes === null ? null : yearKeys(notes, 'RULE_CHANGE_NOTES', RULE_NOTES_KEY)
  if (notes === null) items.push({ where: `${RULE_NOTES_PATH}:1`, message: 'file not found' })
  else if (!parsed) items.push({ where: `${RULE_NOTES_PATH}:1`, message: 'no RULE_CHANGE_NOTES declaration' })
  else if (!parsed.keys.some(k => k.year === year)) items.push({ where: `${RULE_NOTES_PATH}:${parsed.declLine}`, message: `RULE_CHANGE_NOTES has no ${year} key (an empty \`${year}: []\` declares none)` })
  return { name: 'Docs', items }
}

export const runTreeSections = (root: string, year: number): SectionResult[] => [checkVintage(root, year), checkSweep(root, year), checkDocs(root, year)]

/** Sources: every federal finding in the dry run's proposal must be `ready` or `unchanged`; state status is informational. */
export function checkProposal(text: string, path: string): SectionResult {
  const proposal = JSON.parse(text) as {
    findings: { key: string; sourceId: string; status: string; note?: string }[]
    stateStatus: string
    stateDiffs: { outcome: string }[]
  }
  const lines = text.split('\n')
  const lineOf = (key: string): number => lines.findIndex(l => l.includes(`"key": "${key}"`)) + 1
  const items = proposal.findings
    .filter(f => f.status !== 'ready' && f.status !== 'unchanged')
    .map(f => ({ where: `${path}:${lineOf(f.key)}`, message: `${f.key} ${f.status} (${f.sourceId})${f.note ? `: ${f.note}` : ''}` }))
  const count = (o: string): number => proposal.stateDiffs.filter(d => d.outcome === o).length
  const state = proposal.stateStatus === 'ok' ? `ok, ${count('unchanged')} unchanged, ${count('differs')} differ, ${count('manual')} manual` : proposal.stateStatus
  return { name: 'Sources', items, notes: [`state table (informational): ${state}`] }
}

/**
 * A failed command's `file:line` references: vitest's `❯ file:line:col`, tsc's `file(line,col)` and ESLint's stylish
 * output (an absolute file header, then `line:col  error …` rows). Without any, the output's last lines stand in.
 */
export function outputItems(output: string, root: string, group: string): CheckItem[] {
  const prefix = root.endsWith('/') ? root : `${root}/`
  const items: CheckItem[] = []
  const seen = new Set<string>()
  const add = (where: string, message: string): void => {
    if (seen.has(where)) return
    seen.add(where)
    items.push({ where, message: message.trim().slice(0, 200), group })
  }
  let eslintFile: string | null = null
  for (const raw of output.split(/\r?\n/)) {
    const line = raw.split(prefix).join('')
    const tsc = /^([\w./-]+\.[cm]?tsx?)\((\d+),\d+\): (.*)$/.exec(line)
    const vitest = /([\w./-]+\.[cm]?tsx?):(\d+):\d+/.exec(line)
    const lintRow = /^\s+(\d+):\d+\s+(?:error|warning)\s+(.*)$/.exec(line)
    if (tsc) add(`${tsc[1]}:${tsc[2]}`, tsc[3])
    else if (eslintFile && lintRow) add(`${eslintFile}:${lintRow[1]}`, lintRow[2])
    else if (/^[\w./-]+\.[cm]?[jt]sx?$/.test(line.trim())) eslintFile = line.trim()
    else if (vitest) add(`${vitest[1]}:${vitest[2]}`, line)
  }
  if (items.length) return items
  return output.split(/\r?\n/).filter(l => l.trim()).slice(-15).map(l => ({ message: l.trim(), group }))
}

/** A non-zero exit always yields an item, even when the command printed nothing (a signal or OOM kill). */
export function failedCommandItems(label: string, status: number | null, output: string, root: string): CheckItem[] {
  const items = outputItems(output, root, `${label} failed`)
  return items.length ? items : [{ message: `${label} exited ${status ?? 'abnormally'}`, group: `${label} failed` }]
}

export const failed = (s: SectionResult): boolean => !s.skipped && s.items.length > 0

export function summaryLine(results: SectionResult[], year: number): string {
  const failures = results.filter(failed)
  const skipped = results.filter(s => s.skipped)
  const passed = results.length - failures.length - skipped.length
  const verdict = failures.length ? `FAIL — ${failures.map(s => s.name).join(', ')}` : skipped.length ? `PASS (incomplete: ${skipped.map(s => `${s.name} skipped`).join(', ')})` : 'PASS'
  return `${verdict}: ${passed} of ${results.length - skipped.length} sections pass for ${year}${skipped.length ? ` (${skipped.length} skipped)` : ''}`
}

export function formatSection(s: SectionResult): string[] {
  const head = s.skipped ? `SKIP  ${s.name} (${s.skipped})` : `${failed(s) ? 'FAIL' : 'PASS'}  ${s.name}${s.items.length ? ` (${s.items.length})` : ''}`
  const out = [head]
  for (const n of s.notes ?? []) out.push(`      ${n}`)
  const item = (i: CheckItem, pad: string): string => `${pad}${i.where ? `${i.where}  ` : ''}${i.message}`
  for (const i of s.items.filter(x => !x.group)) out.push(item(i, '      '))
  for (const g of [...new Set(s.items.flatMap(x => (x.group ? [x.group] : [])))]) {
    out.push(`      ${g}`)
    for (const i of s.items.filter(x => x.group === g)) out.push(item(i, '        '))
  }
  return out
}
