import type { FireInputs } from '../../types/index.js'
import { withDerivedTaxRates } from '../tax.js'

export interface Nudge {
  key: keyof FireInputs
  how: string
  apply: (I: FireInputs) => FireInputs
}

export interface Driver {
  key: keyof FireInputs
  how: string
  delta: number
  ratio: number
}

export interface DriverResult {
  base: number
  drivers: Driver[]
  tried: number
}

/**
 * Measures what moves a number by changing one input at a time and recomputing it with the
 * real calc. `measure` is the same function the screen uses, so a driver can never disagree
 * with the displayed value. Each nudged copy gets its derived tax rates refreshed, the way
 * every app caller does, so an input that only acts through them is still found. Drivers come
 * back largest effect first; inputs that leave the number within `epsilon` are dropped.
 */
export function computeDrivers(
  I: FireInputs,
  measure: (I: FireInputs) => number,
  nudges: readonly Nudge[],
  epsilon = 0.5,
): DriverResult {
  const base = measure(I)
  const drivers: Driver[] = []
  for (const n of nudges) {
    const delta = measure(withDerivedTaxRates(n.apply(I))) - base
    if (!Number.isFinite(delta) || Math.abs(delta) < epsilon) continue
    drivers.push({ key: n.key, how: n.how, delta, ratio: base ? delta / Math.abs(base) : 0 })
  }
  drivers.sort((a, b) => Math.abs(b.ratio) - Math.abs(a.ratio) || Math.abs(b.delta) - Math.abs(a.delta))
  return { base, drivers, tried: nudges.length }
}
