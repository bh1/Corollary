import type { SensitivityMetric, SensitivityResult, SensitivityRow } from '../../types/index'
import type { ReturnModel } from '../../state/returnModel'
import { fmtApprox, pointsText } from '../../format/index'

export type TornadoMode = 'assumed' | 'historical'

/** The models a tornado has to run, first-shown first; "Show both" lists assumed, then historical. */
export function tornadoModels(model: ReturnModel): TornadoMode[] {
  return model === 'historical' ? ['historical'] : model === 'both' ? ['assumed', 'historical'] : ['assumed']
}

export interface TornadoLane {
  mode: TornadoMode
  result: SensitivityResult
  row: SensitivityRow | undefined
}

export interface TornadoRowSet {
  id: string
  label: string
  lanes: TornadoLane[]
}

/**
 * One entry per driver that moves the measure on at least one model. Rows follow the swing on the
 * first-shown model; a driver that only moves the later model comes after, widest first.
 */
export function mergeRows(results: { mode: TornadoMode; result: SensitivityResult }[]): TornadoRowSet[] {
  const seen = new Set<string>()
  const out: TornadoRowSet[] = []
  const ordered = results.flatMap(({ result }, i) =>
    result.rows.map(r => ({ r, i })).sort((a, b) => a.i - b.i || b.r.swing - a.r.swing))
  for (const { r } of ordered) {
    if (seen.has(r.id)) continue
    seen.add(r.id)
    out.push({
      id: r.id,
      label: r.label,
      lanes: results.map(({ mode, result }) => ({ mode, result, row: result.rows.find(x => x.id === r.id) })),
    })
  }
  return out
}

const VOLATILITY_LABEL = 'Return volatility'

/** Historical returns are resampled, so the volatility input never reaches them. */
export const isNotUsed = (id: string, mode: TornadoMode): boolean => id === 'volatility' && mode === 'historical'

/** The footnote names for drivers with no effect, with volatility called "not used" rather than "no effect". */
export function noEffectNames(names: string[], mode: TornadoMode): { noEffect: string[]; notUsed: string[] } {
  if (mode !== 'historical') return { noEffect: names, notUsed: [] }
  return { noEffect: names.filter(n => n !== VOLATILITY_LABEL), notUsed: names.filter(n => n === VOLATILITY_LABEL) }
}

const RETURN_CAPTION = 'growth until retirement only'

export function driverNote(id: string, mode: TornadoMode): string | null {
  if (isNotUsed(id, mode)) return 'not used by this model'
  if (id === 'return' && mode === 'historical') return RETURN_CAPTION
  return null
}

const signed = (v: number, text: string): string => (v > 0 ? '+' : v < 0 ? '−' : '') + text

function delta(v: number | null, base: number | null, metric: SensitivityMetric, horizon: number): string {
  if (metric === 'earliestAge') {
    const val = v ?? horizon + 1
    const b = base ?? horizon + 1
    const d = val - b
    return signed(d, `${Math.abs(d)}`)
  }
  const d = (v ?? 0) - (base ?? 0)
  if (metric === 'successRate') {
    const pts = pointsText(d)
    return pts === '0' ? pts : signed(d, pts)
  }
  return signed(d, fmtApprox(Math.abs(d)))
}

const UNIT: Record<SensitivityMetric, string> = { successRate: ' pts', earliestAge: ' yrs', portfolio: '' }

const sideValue = (row: SensitivityRow, side: 'down' | 'up'): number | null => (side === 'down' ? row.down : row.up)

/** "−0.3 / +0.2 pts": the change on this model for each side of an input, in the order the assumed bars run left to right. */
export function histCellText(lane: TornadoLane, order: ('down' | 'up')[]): string {
  const { result, row } = lane
  if (!row) return 'no effect'
  const { metric, baseline, horizonAge } = result
  return `${order.map(side => delta(sideValue(row, side), baseline, metric, horizonAge)).join(' / ')}${UNIT[metric]}`
}

/** True when an input moves this model's measure enough to matter, so its cell can stand out. */
export function histNoticeable(lane: TornadoLane): boolean {
  const { result, row } = lane
  if (!row) return false
  const { metric } = result
  const base = valueOf(result.baseline, metric, result)
  const size = Math.max(Math.abs(valueOf(row.down, metric, result) - base), Math.abs(valueOf(row.up, metric, result) - base))
  return size >= quietLimit(metric, base)
}

export interface Scale {
  min: number
  max: number
  ticks: number[]
  reversed: boolean
}

// A non-finite or vanishingly small step (a corrupt plan) would otherwise never reach `max`.
const MAX_AXIS_TICKS = 100

const niceStep = (range: number): number => {
  const raw = range / 4
  const mag = 10 ** Math.floor(Math.log10(raw))
  const f = raw / mag
  return (f <= 1 ? 1 : f <= 2 ? 2 : f <= 5 ? 5 : 10) * mag
}

// Earliest age counts a null ("no age works") as one past the search horizon, as the swing does.
export function valueOf(v: number | null, metric: SensitivityMetric, result: SensitivityResult): number {
  return v ?? (metric === 'earliestAge' ? result.horizonAge + 1 : 0)
}

export function buildScale(results: SensitivityResult[]): Scale {
  const { metric } = results[0]
  const values: number[] = []
  for (const result of results) {
    values.push(valueOf(result.baseline, metric, result))
    for (const r of result.rows) values.push(valueOf(r.down, metric, result), valueOf(r.up, metric, result))
  }
  let lo = Math.min(...values)
  let hi = Math.max(...values)
  if (hi === lo) { lo -= 0.5 * (metric === 'earliestAge' ? 2 : 0.02); hi += 0.5 * (metric === 'earliestAge' ? 2 : 0.02) }
  // Success rates are compared across models, so a plan that barely moves must not be zoomed until a 0.3-point change fills the chart.
  if (metric === 'successRate' && hi - lo < MIN_SUCCESS_SPAN) lo = hi - MIN_SUCCESS_SPAN
  // Room for the value labels outside the bars.
  const pad = (hi - lo) * 0.12
  lo -= pad
  hi += pad
  let step = niceStep(hi - lo)
  if (metric === 'earliestAge') step = Math.max(1, Math.round(step))
  let min = Math.floor(lo / step) * step
  let max = Math.ceil(hi / step) * step
  if (metric === 'successRate') { min = Math.max(0, min); max = Math.min(1, max) }
  if (metric === 'portfolio') min = Math.max(0, min)
  const ticks: number[] = []
  for (let t = Math.ceil(min / step - 1e-9) * step; t <= max + 1e-9 && ticks.length < MAX_AXIS_TICKS; t += step) ticks.push(+t.toFixed(6))
  return { min, max, ticks, reversed: metric === 'earliestAge' }
}

export const position = (v: number, s: Scale): number => {
  const p = (v - s.min) / (s.max - s.min)
  return (s.reversed ? 1 - p : p) * 100
}


/** Narrowest spread of success-rate values the axis may zoom to, in fractions; an assumed plan's swings already exceed it. */
export const MIN_SUCCESS_SPAN = 0.2

const MEASURE_NOUN: Record<SensitivityMetric, string> = { successRate: 'success', earliestAge: 'the age you can retire at', portfolio: 'the portfolio at retirement' }

/** The swing under which an input is "not really moving" the measure, so the headline can say none does. */
function quietLimit(metric: SensitivityMetric, baseline: number): number {
  return metric === 'successRate' ? 0.02 : metric === 'earliestAge' ? 1 : Math.abs(baseline) * 0.02
}

function swingSize(metric: SensitivityMetric, v: number): string {
  if (metric === 'successRate') {
    return `${pointsText(v)} pts`
  }
  const years = Math.ceil(v - 1e-9)
  if (metric === 'earliestAge') return `${years} ${years === 1 ? 'year' : 'years'}`
  return fmtApprox(v)
}

/** "Annual spending" reads mid-sentence as "annual spending", but "SS claim age" keeps its capitals. */
const midSentence = (label: string): string => (/^[A-Z][a-z]/.test(label) ? label.charAt(0).toLowerCase() + label.slice(1) : label)

/**
 * One sentence for the historical result: the largest change any input makes to the measure, so a
 * row of near-invisible bars still says what it means. Null when no input moves the measure at all.
 */
export function historicalHeadline(result: SensitivityResult): string | null {
  const { metric, baseline, rows } = result
  if (rows.length === 0) return null
  const base = valueOf(baseline, metric, result)
  let top = { label: '', size: 0 }
  for (const r of rows) {
    const size = Math.max(Math.abs(valueOf(r.down, metric, result) - base), Math.abs(valueOf(r.up, metric, result) - base))
    if (size > top.size) top = { label: r.label, size }
  }
  const noun = MEASURE_NOUN[metric]
  if (top.size < quietLimit(metric, base)) return `On historical returns, no input moves ${noun} by more than ${swingSize(metric, top.size)}.`
  return `On historical returns, ${midSentence(top.label)} moves ${noun} the most, by up to ${swingSize(metric, top.size)}.`
}
