import type { FireInputs } from '../types/index'
import { realRet, nominalReturn, inflationRate } from '../calc/engine'
import { DEFAULT_STD_DEV } from '../constants/financial'
import { SHILLER_START_YEAR, SHILLER_ANNUAL_REAL_RETURNS } from '../data/shillerAnnualRealReturns'
import { fmtPct, fmtRate, fmtSuccess } from '../format/index'

export const SHILLER_END_YEAR = SHILLER_START_YEAR + SHILLER_ANNUAL_REAL_RETURNS.length - 1

/** "87.3–99.5%", or one value when both round to the same figure. The first value is the assumed one. */
export function fmtPctRange(a: number, b: number): string {
  const x = (a * 100).toFixed(1)
  const y = (b * 100).toFixed(1)
  return x === y ? `${x}%` : `${x}–${y}%`
}

/** The same range in whole percents, low to high: "63–95%". */
export function fmtSuccessRange(a: number, b: number): string {
  const x = fmtSuccess(Math.min(a, b))
  const y = fmtSuccess(Math.max(a, b))
  if (x === y) return x
  return /^\d/.test(x) && /^\d/.test(y) ? `${x.slice(0, -1)}–${y}` : `${x} to ${y}`
}

export function fmtPtsRange(a: number, b: number): string {
  const sg = (v: number) => (v >= 0 ? '+' : '−') + Math.abs(v * 100).toFixed(1)
  const x = sg(a)
  const y = sg(b)
  return x === y ? `${x} pts` : `${x} to ${y} pts`
}

/** "0–4 cut years", low to high, since which model cuts more is not fixed. */
export function fmtCutRange(a: number, b: number): string {
  const lo = Math.min(a, b)
  const hi = Math.max(a, b)
  const unit = hi === 1 ? 'cut year' : 'cut years'
  return lo === hi ? `${lo} ${unit}` : `${lo}–${hi} ${unit}`
}

export interface HistoricalFacts {
  arithmeticMean: number
  geometricMean: number
  stdDev: number
  years: number
}

export function historicalFacts(series: readonly number[] = SHILLER_ANNUAL_REAL_RETURNS): HistoricalFacts {
  const n = series.length
  const arithmeticMean = series.reduce((s, r) => s + r, 0) / n
  const geometricMean = Math.exp(series.reduce((s, r) => s + Math.log(1 + r), 0) / n) - 1
  const stdDev = Math.sqrt(series.reduce((s, r) => s + (r - arithmeticMean) ** 2, 0) / n)
  return { arithmeticMean, geometricMean, stdDev, years: n }
}

export interface AssumedFacts {
  realReturn: number
  nominal: number
  inflation: number
  stdDev: number
}

export function assumedFacts(I: FireInputs): AssumedFacts {
  return {
    realReturn: realRet(I, 'retire'),
    nominal: nominalReturn(I, 'retire'),
    inflation: inflationRate(I),
    stdDev: I.returnStdDev ?? DEFAULT_STD_DEV,
  }
}

export function assumedReturnText(f: AssumedFacts): string {
  return `${fmtPct(f.realReturn)} a year (${fmtPct(f.nominal)} nominal, ${fmtPct(f.inflation)} inflation)`
}

export function historicalReturnText(f: HistoricalFacts): string {
  return `${fmtPct(f.geometricMean)} a year compounded (${fmtPct(f.arithmeticMean)} simple mean)`
}

/** What a success rate assumes. Both means are simple yearly ones, so the two models compare like with like. */
export const assumedSwings = (I: FireInputs): string => {
  const f = assumedFacts(I)
  return `${fmtRate(f.realReturn, 1)} after inflation, ${fmtRate(f.stdDev, 1)} swings`
}

const HISTORICAL = historicalFacts()
export const historicalSwings = `${fmtRate(HISTORICAL.arithmeticMean, 1)} after inflation, ${fmtRate(HISTORICAL.stdDev, 0)} swings`
