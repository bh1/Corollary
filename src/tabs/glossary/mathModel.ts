import type { AnyTraceId } from '../../trace/asyncTraces'

export interface MathFormula {
  label?: string
  /** Plain text. `^{n}` renders as a superscript and a newline as a line break. */
  f: string
  /** One entry per symbol: [symbol, meaning]. */
  where?: [string, string][]
  note?: string
  table?: { head: string[]; rows: string[][] }
}

export interface EntryMath {
  formulas: MathFormula[]
  rules?: string[]
  limits?: string[]
  /** Numbers on the user's own plan that this entry explains; the Example tab shows their trace trees. */
  traces?: AnyTraceId[]
  /** Source files or functions, shown once in a muted footer so code names stay out of the prose. */
  engineRef?: string[]
}

export type MathSection = 'example' | 'formulas' | 'rules' | 'limits'

export const SECTION_LABEL: Record<MathSection, string> = {
  example: 'With your numbers',
  formulas: 'Formulas',
  rules: 'Rules',
  limits: 'Limits',
}

export interface MathSource {
  calc?: EntryMath
}

export interface MathView {
  formulas: MathFormula[]
  rules: string[]
  limits: string[]
  traces: AnyTraceId[]
  engineRef: string[]
}

export function mathOf(entry: MathSource): MathView {
  const c = entry.calc
  return {
    formulas: c?.formulas ?? [], rules: c?.rules ?? [], limits: c?.limits ?? [],
    traces: c?.traces ?? [], engineRef: c?.engineRef ?? [],
  }
}

export interface SectionInfo { id: MathSection; count: number }

/** The sections an entry has content for, in tab order. Empty means no card at all. */
export function mathSections(entry: MathSource): SectionInfo[] {
  const v = mathOf(entry)
  const out: SectionInfo[] = []
  if (v.traces.length > 0) out.push({ id: 'example', count: v.traces.length })
  if (v.formulas.length > 0) out.push({ id: 'formulas', count: v.formulas.length })
  if (v.rules.length > 0) out.push({ id: 'rules', count: v.rules.length })
  if (v.limits.length > 0) out.push({ id: 'limits', count: v.limits.length })
  return out
}

/** Every searchable line of an entry's math, so the Glossary search sees all of it. */
export function mathSearchText(entry: MathSource): string[] {
  const v = mathOf(entry)
  const lines = [...v.rules, ...v.limits]
  for (const f of v.formulas) {
    lines.push(f.f)
    if (f.label) lines.push(f.label)
    if (f.note) lines.push(f.note)
    f.where?.forEach(([sym, meaning]) => lines.push(`${sym} ${meaning}`))
    f.table?.rows.forEach(r => lines.push(r.join(' ')))
  }
  return lines
}

/** Splits `^{n}` into superscript runs; everything else stays text. An exponent longer than three characters (a phrase such as `years owned`) stays inline as `^(…)`, since a raised phrase is unreadable. */
export function splitEquation(f: string): { text: string; sup: boolean }[][] {
  return f.split('\n').map(line => {
    const parts: { text: string; sup: boolean }[] = []
    const re = /\^\{([^}]*)\}/g
    let last = 0
    for (let m = re.exec(line); m; m = re.exec(line)) {
      if (m.index > last) parts.push({ text: line.slice(last, m.index), sup: false })
      if (m[1].length <= 3) parts.push({ text: m[1], sup: true })
      else parts.push({ text: `^(${m[1]})`, sup: false })
      last = m.index + m[0].length
    }
    if (last < line.length) parts.push({ text: line.slice(last), sup: false })
    return parts
  })
}
