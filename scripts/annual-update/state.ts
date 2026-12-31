import { fetchDoc, fetchTokens, htmlToText, mapLimit } from '../lib/fetch.ts'
import { STATE_INCOME_TAX_TABLE } from '../../src/constants/stateIncomeTax.ts'
import type { StateCode } from '../../src/types/index.ts'
import { toNumber } from './types.ts'

export interface ParsedSchedule {
  brackets: { over: number; rate: number }[]
  /** Standard deduction + personal exemption (+ credit-form exemptions converted at the lowest rate). A bundled row keeps a credit separately, so the diff folds it the same way before comparing. */
  deduction: number
}

export interface ParsedState {
  code: StateCode
  single: ParsedSchedule
  mfj: ParsedSchedule
  /** Both TF standard deductions equal the federal ones — informational, the bundled flag is not auto-changed. */
  looksFederalStd: boolean
}

export interface TaxFoundationTable {
  year: number
  states: ParsedState[]
  /** Rows the table lists but this parser deliberately does not model (e.g. Washington: capital gains only). */
  skipped: { code: StateCode | null; name: string; reason: string }[]
  /** Table rows whose name didn't match a bundled state. */
  unmatched: string[]
}

export const taxFoundationUrl = (year: number): string => `https://taxfoundation.org/data/all/state/state-income-tax-rates-${year}/`

const stripFootnotes = (name: string): string => name.replace(/\s*\([^)]*\)\s*$/, '').trim()

const NAME_TO_CODE = new Map<string, StateCode>(
  (Object.entries(STATE_INCOME_TAX_TABLE) as [StateCode, { name: string }][]).map(([code, row]) => [row.name.toLowerCase(), code]),
)

interface Cell {
  /** A dollar amount, or null for "n.a.". `credit` marks a credit-form exemption/deduction. */
  amount: number | null
  credit: boolean
}

function parseCell(raw: string): Cell {
  const m = /\$([\d,]+(?:\.\d+)?)/.exec(raw)
  return { amount: m ? toNumber(m[1]) : null, credit: /credit/i.test(raw) }
}

const pct = (s: string): number => Number((Number(s.replace('%', '')) / 100).toFixed(6))

interface RawRow {
  name: string
  single: { over: number; rate: number }[]
  mfj: { over: number; rate: number }[]
  stdSingle: Cell | null
  stdCouple: Cell | null
  exSingle: Cell | null
  exCouple: Cell | null
  none: boolean
  note: string | null
}

function readRows(text: string): RawRow[] {
  const rows: RawRow[] = []
  let current: RawRow | null = null
  for (const line of text.split('\n')) {
    const cells = line.split('|').map(c => c.trim())
    if (cells.length < 4) continue
    const lead = cells[0]
    if (/^State$/i.test(lead)) continue
    const continuation = /^-\s+(.+)$/.exec(lead)
    if (continuation && current && stripFootnotes(continuation[1]) === current.name) {
      if (/%$/.test(cells[1] ?? '')) {
        current.single.push({ over: toNumber(cells[3] ?? '0'), rate: pct(cells[1]) })
        current.mfj.push({ over: toNumber(cells[6] ?? '0'), rate: pct(cells[4]) })
      }
      continue
    }
    if (!/^[A-Z][A-Za-z .]+(\s*\([^)]*\))?$/.test(lead) || !/^(\d+(\.\d+)?%|none|capital gains)/i.test(cells[1] ?? '')) continue
    const name = stripFootnotes(lead)
    if (/capital gains income only/i.test(cells[1] ?? '')) {
      rows.push({ name, single: [], mfj: [], stdSingle: null, stdCouple: null, exSingle: null, exCouple: null, none: false, note: 'capital gains income only' })
      continue
    }
    if (!NAME_TO_CODE.has(name.toLowerCase())) continue
    const first = cells[1] ?? ''
    const row: RawRow = {
      name,
      single: [],
      mfj: [],
      stdSingle: parseCell(cells[7] ?? ''),
      stdCouple: parseCell(cells[8] ?? ''),
      exSingle: parseCell(cells[9] ?? ''),
      exCouple: parseCell(cells[10] ?? ''),
      none: /^none$/i.test(first),
      note: null,
    }
    if (/%$/.test(first)) {
      row.single.push({ over: toNumber(cells[3] ?? '0'), rate: pct(first) })
      row.mfj.push({ over: toNumber(cells[6] ?? '0'), rate: pct(cells[4]) })
    }
    rows.push(row)
    current = row
  }
  return rows
}

function deduction(std: Cell | null, exemption: Cell | null, lowestRate: number): number {
  const fromCell = (c: Cell | null): number => {
    if (!c || c.amount === null) return 0
    return c.credit ? (lowestRate > 0 ? Math.round(c.amount / lowestRate) : 0) : c.amount
  }
  return fromCell(std) + fromCell(exemption)
}

/** Federal standard deductions the TF row is compared with to flag states that start from the federal one. */
export function parseTaxFoundationTable(text: string, year: number, federalStd: { single: number; mfj: number }): TaxFoundationTable | null {
  if (!new RegExp(`as of January 1, ${year}`, 'i').test(text)) return null
  const states: ParsedState[] = []
  const skipped: TaxFoundationTable['skipped'] = []
  const unmatched: string[] = []
  for (const row of readRows(text)) {
    const code = NAME_TO_CODE.get(row.name.toLowerCase()) ?? null
    if (row.note) {
      skipped.push({ code, name: row.name, reason: row.note })
      continue
    }
    if (!code) {
      unmatched.push(row.name)
      continue
    }
    const lowSingle = row.single.length ? Math.min(...row.single.map(b => b.rate).filter(r => r > 0), 1) : 0
    const lowMfj = row.mfj.length ? Math.min(...row.mfj.map(b => b.rate).filter(r => r > 0), 1) : 0
    states.push({
      code,
      single: { brackets: row.none ? [] : row.single, deduction: row.none ? 0 : deduction(row.stdSingle, row.exSingle, lowSingle) },
      mfj: { brackets: row.none ? [] : row.mfj, deduction: row.none ? 0 : deduction(row.stdCouple, row.exCouple, lowMfj) },
      looksFederalStd: row.stdSingle?.amount === federalStd.single && row.stdCouple?.amount === federalStd.mfj,
    })
  }
  return { year, states, skipped, unmatched }
}

export type StateOutcome = 'unchanged' | 'differs' | 'manual'

export interface StateDiff {
  code: StateCode
  name: string
  outcome: StateOutcome
  changes: string[]
  proposed: ParsedState | null
  note?: string
}

const bracketsText = (b: { over: number; rate: number }[]): string => (b.length ? b.map(x => `${+(x.rate * 100).toFixed(3)}%>${x.over}`).join(' ') : 'none')

const sameBrackets = (a: { over: number; rate: number }[], b: { over: number; rate: number }[]): boolean =>
  a.length === b.length && a.every((x, i) => x.over === b[i].over && Math.abs(x.rate - b[i].rate) < 1e-9)

export function diffStates(table: TaxFoundationTable): StateDiff[] {
  const byCode = new Map(table.states.map(s => [s.code, s]))
  const diffs: StateDiff[] = []
  for (const [code, row] of Object.entries(STATE_INCOME_TAX_TABLE) as [StateCode, (typeof STATE_INCOME_TAX_TABLE)[StateCode]][]) {
    const parsed = byCode.get(code)
    if (!parsed) {
      const skip = table.skipped.find(s => s.code === code)
      diffs.push({ code, name: row.name, outcome: 'manual', changes: [], proposed: null, note: skip ? skip.reason : 'not in the Tax Foundation table' })
      continue
    }
    const changes: string[] = []
    for (const status of ['single', 'mfj'] as const) {
      const have = row.figures[status]
      const next = parsed[status]
      if (!sameBrackets(have.brackets, next.brackets)) changes.push(`${status} brackets: ${bracketsText(have.brackets)} → ${bracketsText(next.brackets)}`)
      const lowest = Math.min(...have.brackets.map(b => b.rate).filter(r => r > 0), 1)
      const folded = have.deduction + (have.credit && lowest < 1 ? Math.round(have.credit / lowest) : 0)
      if (folded !== next.deduction && !row.figures.usesFederalStdDeduction) changes.push(`${status} deduction: ${folded} → ${next.deduction}`)
    }
    diffs.push({ code, name: row.name, outcome: changes.length ? 'differs' : 'unchanged', changes, proposed: parsed })
  }
  return diffs
}

export type StateFetch = { status: 'ok'; table: TaxFoundationTable } | { status: 'not-yet-published' | 'unreachable' | 'parse-failed'; note: string }

export async function fetchTaxFoundation(year: number, federalStd: { single: number; mfj: number }, override?: string): Promise<StateFetch> {
  const url = override ?? taxFoundationUrl(year)
  const doc = await fetchDoc(url)
  if (!doc.ok) return doc.status === 404 ? { status: 'not-yet-published', note: `${url} does not exist yet` } : { status: 'unreachable', note: `${url}: ${doc.error}` }
  const table = parseTaxFoundationTable(htmlToText(doc.bytes.toString('utf8')), year, federalStd)
  if (!table) return { status: 'not-yet-published', note: `${url} does not say "as of January 1, ${year}"` }
  if (table.states.length < 40) return { status: 'parse-failed', note: `only ${table.states.length} state rows parsed from ${url}` }
  return { status: 'ok', table }
}

export interface SourceCheck {
  code: StateCode
  url: string
  status: 'ok' | 'unreachable' | 'mentions-year'
  note?: string
}

/** Opt-in: reach every bundled state source URL and flag the ones that now mention the new year. PDFs are only hash-checked. */
export async function checkStateSources(year: number): Promise<SourceCheck[]> {
  const entries = (Object.entries(STATE_INCOME_TAX_TABLE) as [StateCode, (typeof STATE_INCOME_TAX_TABLE)[StateCode]][]).flatMap(([code, row]) =>
    [...new Set([row.ratesSourceUrl, row.sourceUrl])].map(url => ({ code, url })),
  )
  return mapLimit(entries, 6, async ({ code, url }): Promise<SourceCheck> => {
    const r = await fetchTokens(url)
    if (!r.ok) return { code, url, status: 'unreachable', note: r.error }
    return r.tokens.includes(String(year)) ? { code, url, status: 'mentions-year' } : { code, url, status: 'ok' }
  })
}
