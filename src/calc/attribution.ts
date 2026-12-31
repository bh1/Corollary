// Change attribution: splits the change in a metric between two plans into per-group contributions
// that sum exactly to the total (Shapley values over groups of inputs). Pure; the caller supplies
// how keys group (Inputs sections live outside src/calc) and runs it in a worker.
import { withDerivedTaxRates } from './tax.js'
import { calcProjection } from './projection.js'
import { calcMonteCarloRate } from './montecarlo.js'
import { retirementRow, rowAtAge } from './fire.js'
import { strategyOutcome } from './strategies.js'
import type { FireInputs, MonteCarloMode } from '../types/index.js'
import { MC_DEFAULT_ITERATIONS, MC_DEFAULT_SEED } from '../constants/financial.js'

export interface AttributionGroup {
  id: string
  label: string
  keys: (keyof FireInputs)[]
}

/** Where a key belongs; null leaves it out (a label, a stored rate the engine re-derives). */
export type GroupOf = (key: keyof FireInputs) => { id: string; label: string } | null

/** Keys that never count as a change: names, bookkeeping, and the rates withDerivedTaxRates recomputes. */
export const ATTRIBUTION_IGNORED_KEYS: ReadonlySet<string> = new Set([
  'p1Name', 'p2Name', 'schemaVersion', 'lastAnnualUpdateYear', 'balancesYear', 'effectiveTaxRate', 'effectiveNonStateTaxRate',
])

const differs = (x: unknown, y: unknown): boolean => x !== y && JSON.stringify(x) !== JSON.stringify(y)

/** The changed keys between two plans, grouped; a list field is one key. Groups keep the order their first key appears in. */
export function diffInputs(a: FireInputs, b: FireInputs, groupOf: GroupOf): AttributionGroup[] {
  const groups = new Map<string, AttributionGroup>()
  const keys = new Set([...Object.keys(a), ...Object.keys(b)]) as Set<keyof FireInputs>
  for (const key of keys) {
    if (ATTRIBUTION_IGNORED_KEYS.has(key) || !differs(a[key], b[key])) continue
    const g = groupOf(key)
    if (!g) continue
    const group = groups.get(g.id) ?? { id: g.id, label: g.label, keys: [] }
    group.keys.push(key)
    groups.set(g.id, group)
  }
  return [...groups.values()]
}

/** Plan `a` with the groups whose bit is set in `mask` taken from `b`, derived rates recomputed. */
export function blendInputs(a: FireInputs, b: FireInputs, groups: readonly AttributionGroup[], mask: number): FireInputs {
  const out: Record<string, unknown> = { ...a }
  groups.forEach((g, i) => {
    if (mask & (1 << i)) for (const k of g.keys) out[k] = b[k]
  })
  return withDerivedTaxRates(out as unknown as FireInputs)
}

export interface Contribution {
  id: string
  label: string
  value: number
  /** Standard error of a sampled estimate; 0 for an exact one. */
  se: number
  /** The change from switching this group alone, everything else as in plan A. */
  alone: number
}

export interface Attribution {
  base: number
  target: number
  total: number
  contributions: Contribution[]
  method: 'exact' | 'sampled' | 'none'
  /** One-at-a-time effects differ from the total by more than 20%: the groups interact. */
  interacts: boolean
  evaluations: number
}

export interface AttributeOptions {
  /** Exact Shapley up to this many groups (2^k evaluations); sampled permutations above it. */
  maxExactGroups?: number
  /** Force sampling, for a costly or noisy measure such as a Monte Carlo rate. */
  sampled?: boolean
  permutations?: number
  seed?: number
  /** Called after each new evaluation with the count so far and the most the run can need. */
  onProgress?: (evaluations: number, expected: number) => void
}

function mulberry32(seed: number): () => number {
  let s = seed >>> 0
  return () => {
    s = (s + 0x6D2B79F5) >>> 0
    let t = Math.imul(s ^ (s >>> 15), 1 | s)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

const factorial = (n: number): number => (n <= 1 ? 1 : n * factorial(n - 1))
const bits = (m: number): number => { let c = 0; while (m) { c += m & 1; m >>>= 1 } return c }

/**
 * Shapley attribution of measure(b) − measure(a) over `groups`. Exact: every subset, weighted
 * |S|!(k−|S|−1)!/k!. Sampled: seeded random orders, each telescoping to the total, so the
 * contributions still sum exactly; each carries its standard error.
 */
export function attribute(
  a: FireInputs,
  b: FireInputs,
  groups: readonly AttributionGroup[],
  measure: (I: FireInputs) => number,
  opts: AttributeOptions = {},
): Attribution {
  const k = groups.length
  // Subsets are 32-bit masks; a caller with more groups must merge them first.
  if (k > MAX_ATTRIBUTION_GROUPS) throw new Error(`attribute() takes at most ${MAX_ATTRIBUTION_GROUPS} groups, got ${k}`)
  const exact = !opts.sampled && k <= (opts.maxExactGroups ?? 8)
  const P = Math.max(2, opts.permutations ?? 64)
  const expected = exact ? 2 ** k : Math.min(2 ** k, 2 + k + P * (k - 1))
  const memo = new Map<number, number>()
  const v = (mask: number): number => {
    let r = memo.get(mask)
    if (r === undefined) {
      r = measure(blendInputs(a, b, groups, mask))
      memo.set(mask, r)
      opts.onProgress?.(memo.size, expected)
    }
    return r
  }
  const full = (1 << k) - 1
  const base = v(0)
  const target = v(full)
  const total = target - base
  if (k === 0) return { base, target, total: 0, contributions: [], method: 'none', interacts: false, evaluations: memo.size }

  const alone = groups.map((_, i) => v(1 << i) - base)
  const value = new Array<number>(k).fill(0)
  const se = new Array<number>(k).fill(0)

  if (exact) {
    const kf = factorial(k)
    for (let i = 0; i < k; i++) {
      const bit = 1 << i
      for (let s = 0; s <= full; s++) {
        if (s & bit) continue
        const n = bits(s)
        value[i]! += (factorial(n) * factorial(k - n - 1) / kf) * (v(s | bit) - v(s))
      }
    }
  } else {
    const rand = mulberry32(opts.seed ?? MC_DEFAULT_SEED)
    const sum = new Array<number>(k).fill(0)
    const sq = new Array<number>(k).fill(0)
    const order = groups.map((_, i) => i)
    for (let p = 0; p < P; p++) {
      for (let i = k - 1; i > 0; i--) {
        const j = Math.floor(rand() * (i + 1))
        ;[order[i], order[j]] = [order[j]!, order[i]!]
      }
      let mask = 0
      let prev = base
      for (const i of order) {
        mask |= 1 << i
        const cur = v(mask)
        const m = cur - prev
        sum[i]! += m
        sq[i]! += m * m
        prev = cur
      }
    }
    for (let i = 0; i < k; i++) {
      value[i] = sum[i]! / P
      const variance = Math.max(0, sq[i]! / P - value[i]! * value[i]!) * (P / (P - 1))
      se[i] = Math.sqrt(variance / P)
    }
  }

  const contributions = groups
    .map((g, i) => ({ id: g.id, label: g.label, value: value[i]!, se: se[i]!, alone: alone[i]! }))
    .sort((x, y) => Math.abs(y.value) - Math.abs(x.value))
  const aloneSum = alone.reduce((s, x) => s + x, 0)
  const interacts = Math.abs(aloneSum - total) > 0.2 * Math.abs(total)
  return { base, target, total, contributions, method: exact ? 'exact' : 'sampled', interacts, evaluations: memo.size }
}

/** Above this many groups the bitmask subsets overflow; callers coarsen their grouping first. */
export const MAX_ATTRIBUTION_GROUPS = 30

export type AttributionMetricId = 'portfolioAtRetirement' | 'portfolioAt90' | 'lifetimeTax' | 'depletionAge' | 'successRate'

export interface AttributionMetric {
  id: AttributionMetricId
  label: string
  /** 'mc' metrics are a seeded Monte Carlo run per evaluation: deterministic, but each costs a full run. */
  kind: 'deterministic' | 'mc'
  measure: (I: FireInputs) => number
}

/** First partner's age in the first year the portfolio is empty; one past the last row when it never is. */
export function depletionAge(I: FireInputs): number {
  const proj = calcProjection(I)
  const dry = proj.find((r, i) => i > 0 && r.combined <= 0)
  return dry ? dry.p1age : (proj[proj.length - 1]?.p1age ?? 0) + 1
}

/** The metrics Compare can attribute. Earliest FIRE age is an integer and is shown only as a total. The
 *  success rate uses Compare's own path count and seed, so the card's A and B rates match its table. */
export function attributionMetrics(mode: MonteCarloMode = 'normal', paths = MC_DEFAULT_ITERATIONS): Record<AttributionMetricId, AttributionMetric> {
  return {
    portfolioAtRetirement: { id: 'portfolioAtRetirement', label: 'Portfolio at retirement', kind: 'deterministic', measure: I => retirementRow(calcProjection(I), I.p1RetireAge).combined },
    portfolioAt90: { id: 'portfolioAt90', label: 'Portfolio at age 90', kind: 'deterministic', measure: I => rowAtAge(calcProjection(I), 90).combined },
    lifetimeTax: { id: 'lifetimeTax', label: 'Lifetime taxes', kind: 'deterministic', measure: I => strategyOutcome(calcProjection(I)).lifetimeTaxes },
    depletionAge: { id: 'depletionAge', label: 'Age the money runs out', kind: 'deterministic', measure: depletionAge },
    successRate: { id: 'successRate', label: 'Plan success rate', kind: 'mc', measure: I => calcMonteCarloRate(I, paths, MC_DEFAULT_SEED, mode) ?? 0 },
  }
}
