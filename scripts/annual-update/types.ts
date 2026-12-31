export type FieldValue = number | number[]

/** Values keyed by FireInputs field name (e.g. `stdDeductionMFJ`, `taxBracketsSingle`). */
export type Extracted = Record<string, FieldValue>

export type SourceStatus = 'ok' | 'not-yet-published' | 'unreachable' | 'parse-failed'

export interface SourceResult {
  sourceId: string
  description: string
  url: string | null
  status: SourceStatus
  values: Extracted
  /** Fields this source is responsible for — used to report the ones a parse left out. */
  expected: string[]
  notes: string[]
}

export type FindingStatus = 'ready' | 'unchanged' | 'not-yet-published' | 'parse-failed' | 'failed-validation' | 'unreachable'

export interface Finding {
  key: string
  sourceId: string
  sourceUrl: string | null
  status: FindingStatus
  current: FieldValue | undefined
  proposed: FieldValue | undefined
  note?: string
}

export const sameValue = (a: FieldValue | undefined, b: FieldValue | undefined): boolean =>
  Array.isArray(a) && Array.isArray(b) ? a.length === b.length && a.every((v, i) => v === b[i]) : a === b

export const toNumber = (s: string): number => Number(s.replace(/[$,]/g, ''))

/** Collapse all whitespace — pdftotext wraps mid-sentence. */
export const squash = (text: string): string => text.replace(/\s+/g, ' ').trim()

/** Sentences of a squashed text; splits on a period followed by a capital, so `$206,583.50` and `Rev. Proc.` survive. */
export const sentences = (text: string): string[] => squash(text).split(/(?<=[.:])\s+(?=[A-Z“(])/)
