import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'

export type SweepPattern = 'document' | 'year-dollar'

export interface SweepFile {
  path: string
  text: string
}

export interface SweepHit {
  path: string
  line: number
  pattern: SweepPattern
  text: string
}

export interface SweepAllowEntry {
  id: string
  path: string
  phrase: string | RegExp
  reason: string
}

export const SWEEP_ALLOWLIST: SweepAllowEntry[] = [
  {
    id: 'hhs-prior-year-guidelines',
    path: 'docs/features.md',
    phrase: 'HHS guidelines — the ones the marketplace applies to',
    reason: "The ACA FPL figures are the previous year's HHS guidelines by rule, so the older year beside a $ figure is correct.",
  },
  {
    id: 'state-table-rows',
    path: 'src/constants/stateIncomeTax.ts',
    phrase: /taxYear: \d{4}/,
    reason: "A row's taxYear legitimately trails the target year until the mid-February table refresh.",
  },
  {
    id: 'dated-note',
    path: 'docs/development.md',
    phrase: /checked (?:Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sept?|Oct|Nov|Dec)[a-z]*\.? \d{4}/,
    reason: 'A "checked <month> <year>" note is a date stamp, not a figure year.',
  },
  // Exact phrases, year included, so next year's figures are looked at again instead of passing on an old exception.
  {
    id: 'state-retirement-limit-2026',
    path: 'docs/calculations.md',
    phrase: "Michigan's $67,610 is its 2026 limit per filer",
    reason: 'A state figure from the bundled table, which stays on the prior year until the mid-February refresh.',
  },
  {
    id: 'state-table-notes-2026',
    path: 'docs/development.md',
    phrase: /with the 2026 limit from Treasury Form 446|AR's brackets are the DFA 2026 withholding formula|Maryland's 2026 single deduction is \$3,400/,
    reason: 'Source notes for rows of the bundled state table, which stays on the prior year until the mid-February refresh.',
  },
]

export const isSkippedPath = (path: string): boolean =>
  /\.test\.[^/]+$/.test(path) || path.split('/').some((part) => part === '__fixtures__' || part === 'node_modules' || part === 'dist' || part === 'out')

const ABBREVIATIONS = new Set(['rev', 'proc', 'pub', 'no', 'e.g', 'i.e', 'vs', 'etc', 'approx', 'jan', 'feb', 'mar', 'apr', 'jun', 'jul', 'aug', 'sep', 'sept', 'oct', 'nov', 'dec'])

export function splitSentences(line: string): string[] {
  const out: string[] = []
  let start = 0
  for (let i = 0; i < line.length; i++) {
    const ch = line[i]
    let end = ch === ';' || ch === '|'
    if (!end && (ch === '.' || ch === '!' || ch === '?') && (i + 1 === line.length || /\s/.test(line[i + 1]))) {
      const word = /([A-Za-z.]+)$/.exec(line.slice(start, i))?.[1].toLowerCase()
      end = ch !== '.' || !word || !ABBREVIATIONS.has(word)
    }
    if (end) {
      out.push(line.slice(start, i))
      start = i + 1
    }
  }
  out.push(line.slice(start))
  return out
}

function documentPattern(year: number): RegExp {
  const issued = year - 2
  const yy = String(issued % 100).padStart(2, '0')
  return new RegExp(`\\b(?:Notice|Rev\\.?\\s*Proc\\.?)\\s+(?:${issued}|${yy})-\\d+\\b|\\b(?:rp|n)-${yy}-\\d+\\b`, 'i')
}

const DOLLAR_FIGURE = /\$\s?\d/

function priorYearPattern(year: number): RegExp {
  return new RegExp(`(?<![\\d$,.])${year - 1}(?!\\d|-\\d)`)
}

const allowed = (path: string, line: string, allowlist: SweepAllowEntry[]): boolean =>
  allowlist.some((entry) => entry.path === path && (typeof entry.phrase === 'string' ? line.includes(entry.phrase) : entry.phrase.test(line)))

export function sweepYearLiterals({ year, files, allowlist = SWEEP_ALLOWLIST }: { year: number; files: SweepFile[]; allowlist?: SweepAllowEntry[] }): SweepHit[] {
  const doc = documentPattern(year)
  const prior = priorYearPattern(year)
  const hits: SweepHit[] = []
  for (const file of files) {
    if (isSkippedPath(file.path)) continue
    file.text.split(/\r?\n/).forEach((line, i) => {
      if (allowed(file.path, line, allowlist)) return
      const hit = (pattern: SweepPattern): void => {
        hits.push({ path: file.path, line: i + 1, pattern, text: line.trim() })
      }
      if (doc.test(line)) hit('document')
      if (splitSentences(line).some((s) => prior.test(s) && DOLLAR_FIGURE.test(s))) hit('year-dollar')
    })
  }
  return hits
}

const SWEPT_EXTENSIONS = /\.(?:ts|tsx|md|css|json)$/

export function listSweepFiles(root: string): string[] {
  const out: string[] = []
  const walk = (rel: string): void => {
    for (const entry of readdirSync(join(root, rel), { withFileTypes: true })) {
      const path = `${rel}/${entry.name}`
      if (isSkippedPath(path)) continue
      if (entry.isDirectory()) walk(path)
      else if (SWEPT_EXTENSIONS.test(entry.name)) out.push(path)
    }
  }
  for (const dir of ['src', 'docs']) walk(dir)
  out.push('README.md')
  return out.sort()
}

export const readSweepFiles = (root: string): SweepFile[] => listSweepFiles(root).map((path) => ({ path, text: readFileSync(join(root, path), 'utf8') }))
