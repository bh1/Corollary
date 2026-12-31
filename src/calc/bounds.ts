import { MAX_LIST_ENTRIES, MAX_PROJECTION_AGE } from '../constants/financial.js'
import type { CalcInputs } from '../types/index.js'

/** An age held in [0, MAX_PROJECTION_AGE]. NaN and non-numbers take `fallback`, because
 *  Math.min(NaN, 120) is NaN and would defeat every loop bound it feeds. */
export const clampAge = (value: unknown, fallback: number): number =>
  typeof value !== 'number' || Number.isNaN(value) ? fallback : Math.min(Math.max(value, 0), MAX_PROJECTION_AGE)

/** The entries a list input contributes to the calc: its first MAX_LIST_ENTRIES. */
export const capList = <T>(list: readonly T[]): T[] => list.slice(0, MAX_LIST_ENTRIES)

/** The projection's last row index: each partner is projected to their own life expectancy, so
 *  the run lasts until the later of the two, counted in P1's years. A switched-off partner's
 *  life expectancy is ignored. */
export function projectionYears(I: Pick<CalcInputs, 'p2Enabled' | 'p1Age' | 'p2Age' | 'p1LifeExp' | 'p2LifeExp'>): number {
  const p1YearsLeft = clampAge(I.p1LifeExp || 90, 90) - clampAge(I.p1Age || 30, 30)
  const p2YearsLeft = I.p2Enabled !== 0 ? clampAge(I.p2LifeExp || 90, 90) - clampAge(I.p2Age || 30, 30) : 0
  return Math.max(p1YearsLeft, p2YearsLeft, 1)
}
