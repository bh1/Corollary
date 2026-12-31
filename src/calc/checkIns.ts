// Plan vs. actual: the frozen baseline a check-in is measured against, and the arithmetic that compares
// them. Pure; storage and the screens live elsewhere. All dollars are real, in the baseline year's dollars.
import { calcProjection } from './projection.js'
import { splitDraw } from './spending.js'
import { p1HasRetired } from './analysis.js'
import { retirementRow } from './fire.js'
import type { Baseline, CheckIn, CheckInResults, EarliestFireResult, FireInputs, MonteCarloResult, ProjectionRow } from '../types/index.js'

const MAX_POINTS = 200

/** The plan's lifestyle spending in a row: today's spending while everyone works, and from the first retirement the
 *  retirement budget the projection charges (the flexible part of the draw). */
export function plannedSpend(row: ProjectionRow): number {
  return row.p1ret || row.p2ret ? splitDraw(row).discretionary : row.effectiveSpend
}

/** The data a new baseline freezes: the projection's path and planned spending from today, and the Monte Carlo
 *  bands over the retirement years when a result is given. Row 0 is today's balances, so year 0 is the creation date. */
export function baselineData(
  I: FireInputs,
  mc: Pick<MonteCarloResult, 'rows' | 'bands'> | null,
  opts: { createdAt: string; returnModel: Baseline['returnModel']; returnModelNote?: string; rows?: readonly ProjectionRow[] },
): Omit<Baseline, 'id' | 'planId'> {
  const rows = (opts.rows ?? calcProjection(I)).slice(0, MAX_POINTS)
  const baselineYear = rows[0]?.year ?? new Date(opts.createdAt).getUTCFullYear()
  const mcBands = mc
    ? mc.rows.slice(0, MAX_POINTS).map((r, i) => ({ year: r.year, p10: mc.bands.p10[i] ?? 0, p50: mc.bands.p50[i] ?? 0, p90: mc.bands.p90[i] ?? 0 }))
    : []
  return {
    createdAt: opts.createdAt,
    baselineYear,
    inflation: I.inflation ?? 0,
    projectedPath: rows.map(r => ({ year: r.year, combined: r.combined })),
    projectedSpend: rows.map(r => ({ year: r.year, spend: plannedSpend(r) })),
    mcBands,
    returnModel: opts.returnModel,
    ...(opts.returnModelNote ? { returnModelNote: opts.returnModelNote } : {}),
  }
}

/** Years from the baseline's creation to a YYYY-MM-DD date: whole anniversaries plus the share of the
 *  current anniversary year, so the same date a year on is exactly 1 (never negative). */
export function yearsSinceBaseline(b: Pick<Baseline, 'createdAt'>, date: string): number {
  const from = new Date(b.createdAt.slice(0, 10) + 'T00:00:00Z')
  const to = new Date(`${date}T00:00:00Z`)
  if (Number.isNaN(from.getTime()) || Number.isNaN(to.getTime()) || to <= from) return 0
  const anniversary = (n: number) => {
    const d = new Date(from)
    d.setUTCFullYear(from.getUTCFullYear() + n)
    return d
  }
  let whole = to.getUTCFullYear() - from.getUTCFullYear()
  if (anniversary(whole) > to) whole--
  const start = anniversary(whole)
  const end = anniversary(whole + 1)
  return whole + (to.getTime() - start.getTime()) / (end.getTime() - start.getTime())
}

/** The check-in's total as a statement shows it: every recorded balance. */
export function nominalTotal(c: Pick<CheckIn, 'balances'>): number {
  return Object.values(c.balances).reduce<number>((s, v) => s + (typeof v === 'number' && Number.isFinite(v) ? v : 0), 0)
}

type InflationBase = Pick<Baseline, 'id' | 'createdAt' | 'inflation'>
type InflationEntry = Pick<CheckIn, 'date' | 'inflationSinceBaseline' | 'inflationBaselineId'>

/** The user's own inflation figure, when they typed one for this baseline: measured from another, it says nothing here. */
function typedInflation(b: InflationBase, c: InflationEntry): number | undefined {
  return c.inflationBaselineId === undefined || c.inflationBaselineId === b.id ? c.inflationSinceBaseline : undefined
}

/** Cumulative inflation from the baseline to the check-in: the user's figure when entered for it, else the baseline's
 *  assumption compounded over the elapsed years. */
export function inflationSince(b: InflationBase, c: InflationEntry): number {
  const typed = typedInflation(b, c)
  if (typed !== undefined) return typed
  return Math.pow(1 + b.inflation, yearsSinceBaseline(b, c.date)) - 1
}

/** A nominal amount on the check-in date in the baseline's real dollars. */
export function toBaselineDollars(nominal: number, b: InflationBase, c: InflationEntry): number {
  return nominal / (1 + inflationSince(b, c))
}

/** Linear between the yearly points, year 0 at the creation date; the last point holds past the end. */
function at<T extends { year: number }>(series: readonly T[], t: number, pick: (p: T) => number): number | null {
  if (series.length === 0) return null
  const i = Math.floor(t)
  if (i >= series.length - 1) return pick(series[series.length - 1]!)
  const f = t - i
  return pick(series[i]!) * (1 - f) + pick(series[i + 1]!) * f
}

export interface CheckInComparison {
  /** Investments on the check-in date in the baseline's real dollars. */
  actual: number
  /** What the baseline projected for that date, same dollars. */
  projected: number
  /** actual ÷ projected − 1; null when nothing was projected. */
  aheadPct: number | null
  /** Where the actual falls in the baseline's 10th–90th percentile range, 0–100, interpolated between the
   *  10th, 50th and 90th; null outside the retirement years the Monte Carlo covers. */
  percentile: number | null
  inflationUsed: number
  /** Whether that is the user's own figure rather than the plan's rate. */
  inflationTyped: boolean
  /** Last year's spending in the baseline's real dollars vs the plan's for that year; null without an entry. */
  spend: { actual: number; planned: number } | null
}

function bandAt(b: Baseline, date: string): { p10: number; p50: number; p90: number } | null {
  const y = b.baselineYear + yearsSinceBaseline(b, date)
  const band = b.mcBands
  if (band.length === 0 || y < band[0]!.year || y > band[band.length - 1]!.year) return null
  const j = band.findIndex(p => p.year > y)
  const lo = band[j < 0 ? band.length - 1 : Math.max(0, j - 1)]!
  const hi = band[j < 0 ? band.length - 1 : j]!
  const f = hi.year === lo.year ? 0 : (y - lo.year) / (hi.year - lo.year)
  const mix = (k: 'p10' | 'p50' | 'p90') => lo[k] * (1 - f) + hi[k] * f
  return { p10: mix('p10'), p50: mix('p50'), p90: mix('p90') }
}

/** The 10th/50th/90th points as a piecewise-linear percentile scale, clamped to 5–95 outside it. */
function percentileIn(v: number, band: { p10: number; p50: number; p90: number }): number {
  if (v <= band.p10) return band.p10 > 0 ? Math.max(5, 10 * v / band.p10) : 5
  if (v <= band.p50) return 10 + 40 * (v - band.p10) / Math.max(1e-9, band.p50 - band.p10)
  if (v <= band.p90) return 50 + 40 * (v - band.p50) / Math.max(1e-9, band.p90 - band.p50)
  return 95
}

/** How a check-in compares with the baseline it is measured against. */
export function compareCheckIn(b: Baseline, c: CheckIn): CheckInComparison {
  const t = yearsSinceBaseline(b, c.date)
  const inflationUsed = inflationSince(b, c)
  const actual = nominalTotal(c) / (1 + inflationUsed)
  const projected = at(b.projectedPath, t, p => p.combined) ?? 0
  const band = bandAt(b, c.date)
  // Spending is for the 12 months before the check-in, so it is set against the plan half a year earlier.
  const planned = at(b.projectedSpend, Math.max(0, t - 0.5), p => p.spend)
  return {
    actual,
    projected,
    aheadPct: projected > 0 ? actual / projected - 1 : null,
    percentile: band ? percentileIn(actual, band) : null,
    inflationUsed,
    inflationTyped: typedInflation(b, c) !== undefined,
    spend: c.spendLastYear !== undefined && planned !== null ? { actual: c.spendLastYear / (1 + inflationUsed), planned } : null,
  }
}

/** The headline results kept with a check-in, from finished runs for the same plan; null when none applies. */
export function headlineResults(
  I: FireInputs, mc: Pick<MonteCarloResult, 'successRate'> | null, earliest: Pick<EarliestFireResult, 'age'> | null,
): CheckInResults | null {
  const rows = calcProjection(I)
  const out: CheckInResults = { year: rows[0]!.year }
  if (mc) out.successRate = mc.successRate
  if (!p1HasRetired(I)) {
    if (earliest) out.earliestAge = earliest.age
    out.portfolioAtRetirement = Math.round(retirementRow(rows, I.p1RetireAge).combined)
  }
  return out.successRate === undefined && out.earliestAge === undefined && !out.portfolioAtRetirement ? null : out
}

/** The same results with their dollars restated in a later year's, at the plan's inflation. */
export function resultsInYear(r: CheckInResults, year: number, inflation: number): CheckInResults {
  if (r.portfolioAtRetirement === undefined || r.year === year) return { ...r, year }
  return { ...r, year, portfolioAtRetirement: r.portfolioAtRetirement * Math.pow(1 + inflation, year - r.year) }
}
