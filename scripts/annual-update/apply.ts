import type { LegalReference } from '../../src/constants/legalReferenceRegistry.ts'
import type { StateCode } from '../../src/types/index.ts'
import type { ParsedState } from './state.ts'
import type { FieldValue, Finding, SourceResult } from './types.ts'

/** `24500` → `24_500`, matching the digit-grouping already used in the constants files. */
export function formatNumber(n: number): string {
  if (!Number.isInteger(n) || Math.abs(n) < 1000) return String(n)
  return String(n).replace(/\B(?=(\d{3})+(?!\d))/g, '_')
}

export const formatValue = (v: FieldValue): string => (Array.isArray(v) ? `[${v.map(formatNumber).join(', ')}]` : formatNumber(v))

export type FieldLocation = { kind: 'constant'; name: string } | { kind: 'literal' } | { kind: 'missing' }

const defaultsBlock = (src: string): { start: number; end: number } => {
  const start = src.indexOf('export const CURRENT_YEAR_DEFAULTS')
  const end = src.indexOf('\n}\n', start)
  return { start, end: end === -1 ? src.length : end + 3 }
}

/** Where a CURRENT_YEAR_DEFAULTS field's value lives: a financial.ts constant it references, or the literal on its own line. */
export function locateField(defaultsSrc: string, key: string): FieldLocation {
  const { start, end } = defaultsBlock(defaultsSrc)
  const line = new RegExp(`^  ${key}: (.+),$`, 'm').exec(defaultsSrc.slice(start, end))
  if (!line) return { kind: 'missing' }
  const expr = line[1]
  const ident = /^([A-Z][A-Z0-9_]+)$/.exec(expr) ?? /^\[\.\.\.([A-Z][A-Z0-9_]+)\]/.exec(expr)
  return ident ? { kind: 'constant', name: ident[1] } : { kind: 'literal' }
}

export function setConstant(src: string, name: string, value: FieldValue): string {
  const re = new RegExp(`^(export const ${name} = )(\\[[^\\]]*\\]|[-\\d_.]+)(.*)$`, 'm')
  if (!re.test(src)) throw new Error(`export const ${name} not found`)
  return src.replace(re, (_, head: string, _old: string, tail: string) => `${head}${formatValue(value)}${tail}`)
}

export function setDefaultsLiteral(defaultsSrc: string, key: string, value: FieldValue): string {
  const { start, end } = defaultsBlock(defaultsSrc)
  const block = defaultsSrc.slice(start, end)
  const re = new RegExp(`^(  ${key}: )(\\[[^\\]]*\\]|[-\\d_.]+)(.*),$`, 'm')
  if (!re.test(block)) throw new Error(`literal for ${key} not found in CURRENT_YEAR_DEFAULTS`)
  return defaultsSrc.slice(0, start) + block.replace(re, (_, head: string, _old: string, tail: string) => `${head}${formatValue(value)}${tail},`) + defaultsSrc.slice(end)
}

/** Why `--apply` must stop before writing anything, or null. One ready field rolls DEFAULTS_BY_YEAR and a re-run never re-rolls, so a partial year can't be repaired later. */
export function partialApplyRefusal(findings: Pick<Finding, 'key' | 'status'>[], allowPartial: boolean): string | null {
  if (allowPartial) return null
  const blocking = findings.filter(f => f.status !== 'ready' && f.status !== 'unchanged')
  if (!blocking.length) return null
  return `--apply refused: ${blocking.length} federal field(s) are not ready or unchanged:\n${blocking.map(f => `    ${f.key} (${f.status})`).join('\n')}`
}

/** Freeze the outgoing year's values under DEFAULTS_BY_YEAR and point the new year at the live CURRENT_YEAR_DEFAULTS. */
export function rollDefaultsYear(defaultsSrc: string, oldYear: number, newYear: number, outgoing: Record<string, unknown>): string {
  const marker = `  ${oldYear}: CURRENT_YEAR_DEFAULTS,`
  if (!defaultsSrc.includes(marker)) throw new Error(`DEFAULTS_BY_YEAR has no "${marker.trim()}" entry to freeze`)
  const lines = Object.entries(outgoing)
    .filter(([, v]) => typeof v === 'number' || (Array.isArray(v) && v.every(x => typeof x === 'number')))
    .map(([k, v]) => `    ${k}: ${formatValue(v as FieldValue)},`)
  return defaultsSrc.replace(marker, `  ${oldYear}: {\n${lines.join('\n')}\n  },\n  ${newYear}: CURRENT_YEAR_DEFAULTS,`)
}

const scheduleText = (s: { brackets: { over: number; rate: number }[]; deduction: number }): string =>
  `{ brackets: [${s.brackets.map(b => `{ over: ${formatNumber(b.over)}, rate: ${b.rate} }`).join(', ')}], deduction: ${formatNumber(s.deduction)} }`

export interface StateRowEdit {
  code: StateCode
  parsed: ParsedState
  year: number
  /** Figures changed → a figure the state's own source hasn't confirmed yet. */
  changed: boolean
  usesFederalStdDeduction: boolean
  federalStd: { single: number; mfj: number }
}

export function applyStateRow(src: string, edit: StateRowEdit): string {
  const blockRe = new RegExp(`^  ${edit.code}: \\{\\n[\\s\\S]*?^  \\},\\n`, 'm')
  const block = blockRe.exec(src)?.[0]
  if (!block) throw new Error(`row ${edit.code} not found in the state table`)
  if (/\b(?:credit|federalTaxSubtraction|deductionPhaseOut):/.test(block)) throw new Error(`row ${edit.code} carries a credit, subtraction or deduction phase-out that Tax Foundation's folded deduction cannot update; edit it by hand`)
  const single = edit.usesFederalStdDeduction ? { ...edit.parsed.single, deduction: edit.federalStd.single } : edit.parsed.single
  const mfj = edit.usesFederalStdDeduction ? { ...edit.parsed.mfj, deduction: edit.federalStd.mfj } : edit.parsed.mfj
  let next = block
    .replace(/taxYear: \d+/, `taxYear: ${edit.year}`)
    .replace(/^(      mfj: ).*,$/m, `$1${scheduleText(mfj)},`)
    .replace(/^(      single: ).*,$/m, `$1${scheduleText(single)},`)
  if (edit.changed) next = next.replace(/unverified: (?:true|false)/, 'unverified: true')
  return src.replace(block, next)
}

export function bumpStateTableYear(src: string, oldYear: number, newYear: number): string {
  return src.replace(new RegExp(`STATE_TAX_TABLE_YEAR = ${oldYear}`), `STATE_TAX_TABLE_YEAR = ${newYear}`)
}

/** `…/irs-drop/rp-26-40.pdf` → `Rev. Proc. 2026-40`, `…/n-25-67.pdf` → `Notice 2025-67`; null for any other shape. */
export function docNumberFromUrl(url: string): string | null {
  const m = /(?:^|\/)(rp|n)-(\d{2})-(\d+)\.pdf$/i.exec(url)
  if (!m) return null
  return `${m[1].toLowerCase() === 'rp' ? 'Rev. Proc.' : 'Notice'} ${2000 + Number(m[2])}-${Number(m[3])}`
}

export interface DocReplacement {
  from: string
  to: string
}

const DOC_NUMBER = /(Rev\. Proc\.|Notice) \d{4}-\d+/g
const escapeRe = (s: string): string => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
const docYear = (doc: string): number => Number(/(\d{4})-\d+$/.exec(doc)![1])

/** Old → new document number for each source: the old one is whatever the registry cites, for the same kind, on the entries backing that source's fields. */
export function docReplacements(sources: Pick<SourceResult, 'url' | 'expected'>[], refs: Pick<LegalReference, 'fields' | 'citation'>[]): DocReplacement[] {
  const out: DocReplacement[] = []
  for (const s of sources) {
    const to = s.url ? docNumberFromUrl(s.url) : null
    if (!to) continue
    const kind = to.startsWith('Notice') ? 'Notice' : 'Rev. Proc.'
    const cited = refs.filter(r => r.fields.some(f => s.expected.includes(f))).flatMap(r => r.citation.match(DOC_NUMBER) ?? [])
    for (const from of new Set(cited)) if (from.startsWith(kind) && from !== to && !out.some(r => r.from === from)) out.push({ from, to })
  }
  return out
}

const replaceDocs = (text: string, docs: DocReplacement[]): string =>
  docs.reduce((t, d) => t.replace(new RegExp(`${escapeRe(d.from)}(?!\\d)`, 'g'), d.to), text)

/**
 * Rewrite the `// Vintage: <year>.` comment above CURRENT_YEAR_DEFAULTS: its year, each superseded document number, and
 * every other year token that is the old vintage or its issuing year (the SSA release, the HHS guidelines, the CMS fact
 * sheet), all advanced by the same step so the comment stays self-consistent. Other years are left alone.
 */
export function rewriteVintageComment(defaultsSrc: string, year: number, docs: DocReplacement[]): string {
  const m = /^\/\/ Vintage: (\d{4})\.[^\n]*\n(?:\/\/[^\n]*\n)*/m.exec(defaultsSrc)
  if (!m) throw new Error('no "// Vintage: <year>." comment in defaults.ts')
  const old = Number(m[1])
  const step = year - old
  const shifted = replaceDocs(m[0], docs).replace(/(?<!\d|\d-)(\d{4})(?!\d|-\d)/g, (tok: string) => {
    const y = Number(tok)
    return y === old || y === old - 1 ? String(y + step) : tok
  })
  return defaultsSrc.slice(0, m.index) + shifted + defaultsSrc.slice(m.index + m[0].length)
}

/** Replace superseded document numbers inside registry `citation` strings only, with the `(YYYY …)` year that directly follows one. */
export function rewriteCitations(registrySrc: string, replacements: DocReplacement[]): string {
  return registrySrc.replace(/^(\s*citation: ')((?:[^'\\\n]|\\.)*)'/gm, (_, head: string, body: string) => {
    const next = replacements.reduce((t, r) => {
      const step = docYear(r.to) - docYear(r.from)
      return t.replace(new RegExp(`${escapeRe(r.from)}(?!\\d)(?: \\((\\d{4})\\b)?`, 'g'), (__, y?: string) => (y ? `${r.to} (${Number(y) + step}` : r.to))
    }, body)
    return `${head}${next}'`
  })
}

export interface FigureChange {
  key: string
  old: FieldValue | undefined
  next: FieldValue | undefined
}

const dollars = (n: number): string => `$${String(n).replace(/\B(?=(\d{3})+(?!\d))/g, ',')}`
const thousands = (n: number): string => `$${n / 1000}k`

/**
 * Every line in `files` (path → contents) that quotes a changed figure the way features.md and the Glossary write it:
 * `$24,500`, `+$8,000`, or a `$242k–$252k` band from a Lo/Hi pair. Pass the unchanged fields too, so a band whose
 * other end moved can still be formed; a figure whose value didn't change is never listed.
 */
export function docFigureTable(changes: FigureChange[], files: Record<string, string>): string[] {
  const pairs: { old: string; next: string; scalar: boolean }[] = []
  const add = (old: string, next: string, scalar: boolean): void => {
    if (old !== next && !pairs.some(p => p.old === old && p.next === next)) pairs.push({ old, next, scalar })
  }
  const byKey = new Map(changes.map(c => [c.key, c]))
  for (const c of changes) {
    const olds = Array.isArray(c.old) ? c.old : [c.old]
    const nexts = Array.isArray(c.next) ? c.next : [c.next]
    olds.forEach((o, i) => {
      const n = nexts[i]
      if (typeof o === 'number' && typeof n === 'number' && Number.isInteger(o) && Number.isInteger(n)) add(dollars(o), dollars(n), true)
    })
    const hi = c.key.endsWith('Lo') ? byKey.get(`${c.key.slice(0, -2)}Hi`) : undefined
    if (hi && typeof c.old === 'number' && typeof c.next === 'number' && typeof hi.old === 'number' && typeof hi.next === 'number') {
      add(`${thousands(c.old)}–${thousands(hi.old)}`, `${thousands(c.next)}–${thousands(hi.next)}`, false)
    }
  }
  const rows: string[] = []
  for (const [file, text] of Object.entries(files)) {
    text.split('\n').forEach((line, i) => {
      for (const p of pairs) {
        const m = p.scalar ? new RegExp(`(\\+?)${escapeRe(p.old)}(?![.,]?\\d)`).exec(line) : line.includes(p.old) ? [p.old, ''] : null
        if (!m) continue
        const row = `${file}:${i + 1}  ${m[1]}${p.old} → ${m[1]}${p.next}`
        if (!rows.includes(row)) rows.push(row)
      }
    })
  }
  return rows
}

/** Which registry entries `check:legal-refs --update` bumps: none without `--ids`, else exactly those minus any unreachable this run. */
export function selectRegistryBumps(ids: string[] | null, refs: { id: string }[], unreachableIds: ReadonlySet<string>): string[] {
  if (!ids) return []
  const known = refs.map(r => r.id)
  const unknown = ids.filter(id => !known.includes(id))
  if (unknown.length) throw new Error(`unknown --ids: ${unknown.join(', ')}. Valid ids: ${known.join(', ')}`)
  return [...new Set(ids)].filter(id => !unreachableIds.has(id))
}

export function bumpRegistry(src: string, ids: string[], year: number, stateYear: { old: number; next: number } | null): string {
  let out = src
  for (const id of ids) {
    const start = out.indexOf(`id: '${id}'`)
    if (start === -1) continue
    const re = /lastVerifiedYear: \d+/g
    re.lastIndex = start
    const m = re.exec(out)
    if (m) out = out.slice(0, m.index) + `lastVerifiedYear: ${year}` + out.slice(m.index + m[0].length)
  }
  return stateYear ? out.replace(`state-income-tax-rates-${stateYear.old}/`, `state-income-tax-rates-${stateYear.next}/`) : out
}
