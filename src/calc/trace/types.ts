import type { FireInputs, ProjectionRow } from '../../types/index.js'

export type TraceFormat = 'dollar' | 'pct' | 'years' | 'age' | 'factor' | 'count' | 'months'

export type TraceSource =
  | { kind: 'input'; key: keyof FireInputs }
  /** Computed from one or more inputs (an age from a birth year, a row number from a retirement age). */
  | { kind: 'derived'; from: (keyof FireInputs)[]; note: string }
  /** A statutory figure from `constants/financial.ts`, cited through the legal registry. */
  | { kind: 'constant'; name: string }
  /** A fixed figure the app applies itself: not your input, and not a legal figure. */
  | { kind: 'assumption'; note: string }
  /** A blank rate that fell back to the app's default. Only emitted when it actually fired. */
  | { kind: 'fallback'; key: keyof FireInputs; fallback: string }
  /** A value the Monte Carlo simulation or the earliest-age search produced. */
  | { kind: 'simulation'; note: string }
  /** A value read straight from a year-by-year projection row. */
  | { kind: 'projection'; rowIndex: number; rowAge: number; column: keyof ProjectionRow }

export interface TraceNode {
  id: string
  label: string
  value: number
  format: TraceFormat
  /** Display text with `{0}`, `{1}` standing for the children's values in order. */
  formula?: string
  /** The node's value from its children's values; tests check it against `value`. */
  compute?: (children: number[]) => number
  /** Largest allowed gap between `compute` and `value`, where the engine rounds (default 1e-6 relative). */
  tolerance?: number
  note?: string
  source?: TraceSource
  /** Further sources behind the same value, e.g. the legal age that chose between two costs. */
  alsoUses?: TraceSource[]
  /** Built by the whole year-by-year projection, so the inputs behind it are not listed here. */
  opaque?: boolean
  /** Inputs that decide this node's existence or branch without being its value. */
  dependsOn?: (keyof FireInputs)[]
  children?: TraceNode[]
}

/** The input keys one node relies on, not counting its children. */
export function ownTraceKeys(n: TraceNode): Set<keyof FireInputs> {
  const keys = new Set<keyof FireInputs>()
  const add = (s: TraceSource | undefined) => {
    if (!s) return
    if (s.kind === 'input' || s.kind === 'fallback') keys.add(s.key)
    if (s.kind === 'derived') s.from.forEach(k => keys.add(k))
  }
  add(n.source)
  n.alsoUses?.forEach(add)
  n.dependsOn?.forEach(k => keys.add(k))
  return keys
}

/** Every input key a node, or anything beneath it, relies on. */
export function traceKeys(node: TraceNode): Set<keyof FireInputs> {
  const keys = new Set<keyof FireInputs>()
  const walk = (n: TraceNode) => {
    ownTraceKeys(n).forEach(k => keys.add(k))
    n.children?.forEach(walk)
  }
  walk(node)
  return keys
}

export const hasOpaque = (n: TraceNode): boolean => !!n.opaque || (n.children ?? []).some(hasOpaque)
