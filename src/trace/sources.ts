import type { TraceFormat, TraceNode, TraceSource } from '../calc/trace/types'
import { ACA_FPL_CLIFF, MEDICARE_ELIGIBLE_AGE, RIB_LIM_PIA_SHARE, SURVIVOR_BENEFIT_MIN_FACTOR } from '../constants/financial'
import { LEGAL_REFERENCES, type LegalReference } from '../constants/legalReferenceRegistry'
import { fmt$ } from '../format/index'

export const BADGE_LABEL = {
  input: 'Your input',
  derived: 'Derived',
  constant: 'Legal',
  assumption: 'App assumption',
  fallback: 'Default',
  projection: 'Projection',
  simulation: 'Simulation',
  calc: 'Calculated',
} as const

export type BadgeKind = keyof typeof BADGE_LABEL

export const badgeFor = (n: TraceNode): BadgeKind => (n.source ? n.source.kind : 'calc')

/** Rates to three places, with trailing zeros dropped, so 8%, 3.25% and 4.601% read as entered. */
export const fmtRate = (v: number): string => `${parseFloat((v * 100).toFixed(3))}%`

export function formatNodeValue(value: number, format: TraceFormat): string {
  if (!Number.isFinite(value)) return '—'
  switch (format) {
    case 'dollar': return fmt$(value)
    case 'pct': return fmtRate(value)
    case 'factor': return value.toFixed(4)
    case 'years': return String(Math.round(value))
    case 'age': return String(value)
    case 'count': return Math.round(value).toLocaleString('en-US')
    case 'months': return `${value.toFixed(1)} mo`
  }
}

/** The node's formula with its children's values in place of `{0}`, `{1}`, … */
export function fillFormula(n: TraceNode): string | null {
  if (!n.formula || !n.children) return null
  return n.formula.replace(/\{(\d+)\}/g, (_, i: string) => {
    const c = n.children![Number(i)]
    return c ? formatNodeValue(c.value, c.format) : '?'
  })
}

export function legalFor(name: string): LegalReference | undefined {
  return LEGAL_REFERENCES.find(r => r.fields.includes(name))
}

const CONSTANT_INFO: Record<string, { label: string; value: string }> = {
  MEDICARE_ELIGIBLE_AGE: { label: 'Medicare starts at', value: String(MEDICARE_ELIGIBLE_AGE) },
  acaFPLBase: { label: 'HHS poverty guideline, one person plus each additional person, carried in your plan', value: '' },
  ACA_CAP_PCTS: { label: 'Applicable percentage table (IRS), carried in your plan', value: '' },
  SURVIVOR_BENEFIT_MIN_FACTOR: { label: 'Lowest survivor rate, at the earliest age survivor benefits can start:', value: `${(SURVIVOR_BENEFIT_MIN_FACTOR * 100).toFixed(1)}%` },
  RIB_LIM_PIA_SHARE: { label: 'Widow(er) limit when the deceased claimed early, as a share of their PIA:', value: `${(RIB_LIM_PIA_SHARE * 100).toFixed(1)}%` },
  ACA_FPL_CLIFF: { label: 'The credit ends above this share of the poverty level:', value: `${ACA_FPL_CLIFF}%` },
}

export function describeConstant(name: string): { label: string; value: string } {
  return CONSTANT_INFO[name] ?? { label: name, value: '' }
}

export const isConstant = (s: TraceSource): s is Extract<TraceSource, { kind: 'constant' }> => s.kind === 'constant'

export function openExternal(url: string): void {
  import('@tauri-apps/plugin-opener').then(m => m.openUrl(url)).catch(() => { window.open(url, '_blank', 'noopener') })
}

/** The input a "Go to" link should open for a node, if it has one. */
export function goKeyFor(n: TraceNode): string | null {
  const s = n.source
  if (!s) return null
  if (s.kind === 'input' || s.kind === 'fallback') return String(s.key)
  if (s.kind === 'derived') return String(s.from[0])
  return null
}

const signOf = (n: number): string => (n < 0 ? '−' : '+')

/** "+$1,234 (+5.0%)" for a dollar metric, "+0.45 pts (+5.0%)" for a rate. */
export function formatEffect(delta: number, ratio: number, format: 'dollar' | 'pct' | 'months'): string {
  const rel = `${signOf(ratio)}${(Math.abs(ratio) * 100).toFixed(1)}%`
  if (format === 'months') return `${signOf(delta)}${Math.abs(delta).toFixed(1)} mo (${rel})`
  return format === 'dollar'
    ? `${signOf(delta)}${fmt$(Math.abs(delta))} (${rel})`
    : `${signOf(delta)}${(Math.abs(delta) * 100).toFixed(2)} pts (${rel})`
}
