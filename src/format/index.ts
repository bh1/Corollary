import type { FieldType, ProjectionRow } from '../types/index'
import { MC_OK_THRESHOLD } from '../constants/financial'

export const r2 = (v: number): number => Math.round(v || 0)

export const FILING_STATUS_LABELS: Record<string, string> = { mfj: 'Married filing jointly', single: 'Single', hoh: 'Head of household' }

/** Short filing-status tag for a field label; anything unrecognised reads as MFJ, the way the calc treats it. */
export const filingStatusShort = (status: string): string => (status === 'single' ? 'Single' : status === 'hoh' ? 'HoH' : 'MFJ')

/** Rounds a ratio (e.g. pctFunded) to 6 decimals — far past the 1-decimal-percent display
 *  precision, but enough to strip the platform-dependent last-bit float noise that otherwise
 *  makes exact-match tests (golden-master CSV fixtures) flaky across Node/V8 versions. */
export const rRatio = (v: number): number => Math.round((v || 0) * 1e6) / 1e6

const isNullish = (v: unknown): boolean =>
  v == null || (typeof v === 'number' && isNaN(v))

/** Text on screen carries a true minus sign. The CSV export and typed numbers keep the keyboard hyphen. */
const withMinus = (s: string): string => s.replace(/^-(?=[0.]*$)/, '').replace(/^-/, '−')

export const fmt$ = (v: number): string =>
  isNullish(v) ? '—' : (r2(v) < 0 ? '−' : '') + '$' + Math.abs(r2(v)).toLocaleString()

/** An amount shown as a subtraction: "−$1,200", or plain "$0" when there is nothing to subtract. */
export const fmtLess$ = (v: number): string => (isNullish(v) || r2(v) === 0 ? fmt$(v) : `−${fmt$(v)}`)

export const fmtK = (v: number): string => {
  if (isNullish(v)) return '—'
  const a = Math.abs(v)
  if (a >= 1e6) return (v < 0 ? '−' : '') + '$' + (Math.abs(v) / 1e6).toFixed(2) + 'M'
  return (r2(v) < 0 ? '−' : '') + '$' + Math.abs(r2(v)).toLocaleString()
}

/** Money on a chart axis: "$0", "$8,500", "$250k", "$1.5M". */
export const fmtAxis = (v: number): string => {
  if (isNullish(v)) return '—'
  const a = Math.abs(v)
  const sign = v < 0 && r2(v) !== 0 ? '−' : ''
  if (a >= 1e6) return `${sign}$${+(a / 1e6).toFixed(2)}M`
  if (a >= 1e4) return `${sign}$${+(a / 1e3).toFixed(1)}k`
  return fmt$(v)
}

export const fmtPct = (v: number): string =>
  isNullish(v) ? '—' : withMinus((v * 100).toFixed(1)) + '%'

/** An estimate as a whole percent. One that would round onto an end of the scale says which side it is on ("under 1%", "over 99%"). */
export const fmtWholePct = (v: number): string => {
  if (isNullish(v)) return '—'
  const n = Math.round(v * 100)
  if (n === 0 && v > 0) return 'under 1%'
  if (n === 100 && v < 1) return 'over 99%'
  if (n > 999) return 'over 999%'
  return `${withMinus(String(n))}%`
}

const justUnderBar = (v: number): boolean => v < MC_OK_THRESHOLD && Math.round(v * 100) >= MC_OK_THRESHOLD * 100

/** A success rate as a whole percent. One just short of the bar is held a point under it, so it never reads as clearing it. */
export const fmtSuccess = (v: number): string => fmtWholePct(justUnderBar(v) ? MC_OK_THRESHOLD - 0.01 : v)

/** The whole number `fmtSuccess` shows, for a gap between two rates. */
export const successPercent = (v: number): number => Math.round((justUnderBar(v) ? MC_OK_THRESHOLD - 0.01 : v) * 100)

/** A change in percentage points, unsigned: whole, or one decimal when it is under a point ("0.4"). */
export const pointsText = (v: number): string => {
  const pts = Math.abs(v * 100)
  return String(pts < 0.95 ? parseFloat(pts.toFixed(1)) : Math.round(pts))
}

export const fmtPts = (v: number): string => {
  const pts = pointsText(v)
  return `${pts === '0' ? '' : v > 0 ? '+' : '−'}${pts} pts`
}

/** A rate as entered: "4%", "3.5%", "3.25%". */
export const fmtRate = (v: number, digits = 2): string =>
  isNullish(v) ? '—' : `${withMinus(String(parseFloat((v * 100).toFixed(digits))))}%`

/** A projected amount to three significant figures: "$834,000", "$1.46M". Money held today and Cash Flow stay exact. */
export const fmtApprox = (v: number): string => {
  if (isNullish(v)) return '—'
  const n = Number(Math.abs(v).toPrecision(3))
  const sign = v < 0 && Math.round(n) > 0 ? '−' : ''
  return n >= 1e6 ? `${sign}$${(n / 1e6).toPrecision(3)}M` : `${sign}$${Math.round(n).toLocaleString()}`
}

/** A multiple of something: "1.2×", "0.75×". */
export const fmtTimes = (v: number): string => `${withMinus(String(parseFloat(v.toFixed(2))))}×`

/** A savings rate, or a dash when there is no pay to measure it against. */
export const fmtSavingsRate = (cf: { householdGross: number; savingsRate: number }): string =>
  cf.householdGross > 0 ? fmtPct(cf.savingsRate) : '—'

export const fmtOrDash = (val: number, fmtFn: (v: number) => string): string =>
  isNullish(val) ? '—' : fmtFn(val)

export const fmtAge = (v: number | null | undefined): number | string =>
  v == null || v === 0 ? '—' : v

export function displayValue(raw: unknown, type: FieldType): string | number {
  if (type === 'text') return (raw as string) || ''
  const n = typeof raw === 'number' ? raw : parseFloat(raw as string) || 0
  if (type === 'pct') return (n * 100).toFixed(2)
  if (type === 'num') return n
  return r2(n).toLocaleString('en-US') // dollar; parseValue reads US separators, so the locale is pinned
}

/** Largest magnitude a typed number is held to, so a pasted run of digits can't become Infinity. */
const MAX_TYPED = 1e13

/** Shown under a field whose typed text was not a number. */
export const NOT_A_NUMBER = 'That is not a number, so the previous value was kept.'

/** What a dollar amount may end in: "250k", "1.2m". */
const SUFFIX_SCALE: Record<string, number> = { k: 1e3, m: 1e6 }

/** The number typed into a field, or null when the text isn't a number at all ("abc", "1.5x",
 *  "--5"). Blank is 0. Currency signs, commas, spaces and % are ignored, "(1,000)" is -1000,
 *  "1e5" is 100000, and a dollar amount may end in k or m. A comma that reads as a decimal point
 *  ("1.234,56", "1,5") is refused: dropping it would store 1.23456 or 15. Commas out of place inside a longer
 *  number ("75,0000" after typing one more digit) are still just dropped. Callers keep the previous
 *  value on null instead of storing a wrong one. */
export function tryParseValue(str: string, type: FieldType): number | string | null {
  const s = String(str).trim()
  if (type === 'text') return s
  const negative = /^\(.*\)$/.test(s)
  // A figure copied off the screen carries a true minus.
  const typed = s.replace(/−/g, '-').replace(/[$%\s()]/g, '')
  const suffix = type === 'dollar' ? /[km]$/i.exec(typed)?.[0].toLowerCase() : undefined
  const digits = suffix ? typed.slice(0, -1) : typed
  if (/\..*,/.test(digits) || /^-?\d+,\d{1,2}$/.test(digits)) return null
  const core = digits.replace(/,/g, '')
  if (core === '') return suffix ? null : 0
  if (!/^-?(\d+\.?\d*|\.\d+)(e[+-]?\d+)?$/i.test(core)) return null
  const parsed = suffix ? Math.round(Number(core) * SUFFIX_SCALE[suffix]! * 100) / 100 : Number(core)
  const n = Math.max(-MAX_TYPED, Math.min(MAX_TYPED, negative ? -Math.abs(parsed) : parsed))
  return type === 'pct' ? n / 100 : n
}

export function parseValue(str: string, type: FieldType): number | string {
  return tryParseValue(str, type) ?? 0
}

// A text cell a spreadsheet would read as a formula (or that trims down to one) is prefixed with an
// apostrophe, so a label from a shared plan can't run in Excel or Sheets. Numbers are never touched:
// a negative amount starts with "-" and must stay a number.
const FORMULA_START = /^[=+\-@\t\r\n ]/

const csvEscape = (v: unknown): string => {
  let s = (typeof v === 'object' && v !== null) ? JSON.stringify(v) : String(v)
  if (typeof v === 'string' && FORMULA_START.test(s)) s = `'${s}`
  return /[",\r\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s
}

/** Every field of every row, in first-seen key order — the full year-by-year projection,
 *  not a hand-picked subset, since a spreadsheet user wants to pivot on whatever column matters to them.
 *  Some fields appear only on later rows (`deceased`), so the columns come from all rows, not the first. */
export function projectionToCSV(rows: ProjectionRow[]): string {
  if (rows.length === 0) return ''
  const headers = [...new Set(rows.flatMap((r) => Object.keys(r)))] as (keyof ProjectionRow)[]
  const lines = [headers.join(',')]
  for (const row of rows) {
    lines.push(headers.map((h) => (row[h] === undefined ? '' : csvEscape(row[h]))).join(','))
  }
  return lines.join('\n')
}
