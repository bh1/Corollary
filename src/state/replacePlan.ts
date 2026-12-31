import type { FireInputs, ScenarioMeta } from '../types/index'
import { planText } from './balancesYear'
import { AVERAGE_COUPLE_PRESET, DEF, LEGALLY_SOURCED_DEFAULT_KEYS } from './defaults'
import { deriveAges, useInputsStore } from './store'
import { storage } from './storage'

/** Nothing would be lost: the plan is still blank, or it is exactly what its scenario holds. */
function alreadyKept(): boolean {
  const { inputs, activeScenario, scenarioBaseline } = useInputsStore.getState()
  const text = planText(inputs)
  return (activeScenario !== null && text === scenarioBaseline) || text === planText(deriveAges({ ...DEF }))
}

/**
 * The one way the whole plan is replaced: import, sample, scenario load and reset. A dated copy of the current
 * plan is written first; if that fails this rejects and nothing changes. The replacement is one undoable step,
 * and "Working from <scenario>" follows it, so Update can't write an unrelated plan into the old scenario.
 */
export async function replacePlan(inputs: FireInputs, summary: string, scenario: ScenarioMeta | null = null): Promise<void> {
  if (!alreadyKept()) await storage.backupBeforeImport(useInputsStore.getState().inputs)
  useInputsStore.getState().replaceAll(deriveAges(inputs), summary, scenario)
}

export const samplePlan = (preset: Partial<FireInputs>): FireInputs => ({ ...DEF, ...preset })

const same = (a: unknown, b: unknown): boolean => JSON.stringify(a) === JSON.stringify(b)

// What only the sample would hold: its values that differ from a blank plan's, tax-law figures aside.
const SAMPLE_KEYS = (Object.keys(AVERAGE_COUPLE_PRESET) as (keyof FireInputs)[])
  .filter(k => !LEGALLY_SOURCED_DEFAULT_KEYS.includes(k) && !same(AVERAGE_COUPLE_PRESET[k], DEF[k]))

/** The plan still holds more than half of the sample's own values. Read off the plan rather than remembered, so undo, a
 *  restart or a saved scenario can't leave the answer wrong. */
export const isSampleDerived = (inputs: FireInputs): boolean =>
  SAMPLE_KEYS.filter(k => same(inputs[k], AVERAGE_COUPLE_PRESET[k])).length > SAMPLE_KEYS.length / 2
