// Each scenario's headline figures, kept between openings of the Scenarios and Compare dialogs. In memory only.
import type { ScenarioMeta } from '../types/index'
import { calendarYear } from '../utils/calendar'

export interface ScenarioMetrics {
  retireAge: number
  annualSpend: number
  pctFunded: number
}

/** Null: the plan can't be projected yet (no retirement age). */
const kept = new Map<number, { stamp: string; metrics: ScenarioMetrics | null }>()

// The figures come from the average-return projection, so the Returns switch doesn't move them; ages, and with them the
// whole projection, move with the calendar year.
const stampOf = (s: ScenarioMeta): string => `${s.updatedAt}|${calendarYear()}`

/** `undefined`: not computed for the scenario as it is now. */
export function cachedMetrics(s: ScenarioMeta): ScenarioMetrics | null | undefined {
  const hit = kept.get(s.id)
  return hit?.stamp === stampOf(s) ? hit.metrics : undefined
}

export function keepMetrics(s: ScenarioMeta, metrics: ScenarioMetrics | null): void {
  kept.set(s.id, { stamp: stampOf(s), metrics })
}

export function clearScenarioMetrics(): void {
  kept.clear()
}
