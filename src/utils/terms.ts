// One name per idea, on every screen, the Plan Summary, Compare, the Glossary and the traces. terms.test.ts rejects the
// names these replaced. No imports, so any layer can read it.
export const AFTER_SS = 'after Social Security'
export const BEFORE_SS = 'before Social Security'

export const PLAN_SUCCESS_RATE = 'Plan success rate'
export const PORTFOLIO_TODAY = 'Portfolio today'
/** Always shown with AFTER_SS or BEFORE_SS on it or beside it. */
export const FIRE_TARGET = 'FIRE target'
/** What stopping today would take. Always before Social Security. */
export const COAST_NUMBER = 'CoastFIRE number'
export const YEARLY_NEED = `Yearly need ${BEFORE_SS}`
export const YEARLY_DRAW = `Yearly draw ${AFTER_SS}`
/** Shown once person 1 has retired, when there is no retirement ahead to report. */
export const DRAW_THIS_YEAR = 'Portfolio draw this year'
export const PORTFOLIO_AT_END = 'Portfolio at the end of the plan'
/** The yearly amount pay does not cover. */
export const GAP = 'Gap'

/** The age, or range of ages, the simulation says you can stop at: "Can retire at 61 (85% success)". */
export const canRetireAt = (age: number | string, threshold: number): string => `Can retire at ${age} (${Math.round(threshold * 100)}% success)`
export const noAgeReaches = (threshold: number): string => `No age reaches ${Math.round(threshold * 100)}% success`

/** When the projection first holds a dollar target. `age` is undefined when it never does; a retired person gets no later age. */
export function reachedAt(age: number | undefined, currentAge: number, retired = false): string {
  if (age === undefined) return 'Not reached'
  if (age <= currentAge) return 'Reached'
  return retired ? 'Not reached' : `Reached at ${age}`
}
