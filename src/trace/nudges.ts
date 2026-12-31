import type { Nudge } from '../calc/trace/drivers'
import type { FireInputs } from '../types/index'
import { lookupFieldDef } from '../tabs/inputFields'
import { INPUT_GROUPS, PERSON_PREFIXES, VEHICLE_PREFIXES, personKey, type InputKey } from '../tabs/inputs/sections'

// Typed 0 | 1 in FireInputs; the types vanish at runtime, so they are listed here.
// coastFireDrivers.test.ts fails if a numeric Inputs key with no field definition is missing.
export const TOGGLE_KEYS: ReadonlySet<string> = new Set([
  'p2Enabled', 'homeEnabled', 'homeOwnedNow', 'homeKeepAtRetire', 'p1CoveredByPartnerPlan', 'p2CoveredByPartnerPlan',
  'p1CoveredByWorkplacePlan', 'p2CoveredByWorkplacePlan', 'p1Rule55', 'p2Rule55', 'acaStateExpanded',
  'acaTaxFreeFirst', 'coveredYearsRothFirst', 'irmaaLifeChangeAppeal', 'sepp72tEnabled', 'rothConvertIrmaaCap', 'retirementPretaxFirst',
  'p1BreakEnabled', 'p2BreakEnabled', 'p1LifeInsEnabled', 'p2LifeInsEnabled',
  'p1RothConvertOn', 'p2RothConvertOn', 'ssCutEnabled', 'acaMagiAuto', 'p1BridgeEnabled', 'p2BridgeEnabled', 'gainHarvestOn',
])

const YEARISH = /(Age|Year|Years|LifeExp)$/

export const NUDGE_STEP = 0.1
export const ZERO_DOLLAR_STEP = 1000
export const ZERO_PCT_STEP = 0.01

const ALL_KEYS: readonly InputKey[] = [...new Set(INPUT_GROUPS.flatMap(g => g.sections.flatMap(s => [
  ...s.household.flatMap(e => [e.key, ...(e.extraKeys ?? [])]),
  ...PERSON_PREFIXES.flatMap(p => s.person.flatMap(e => [personKey(p, e.key), ...(e.extraKeys ?? [])])),
  ...VEHICLE_PREFIXES.flatMap(v => s.vehicle.map(e => `${v}${e.key}` as InputKey)),
])))]

const set = (I: FireInputs, key: InputKey, value: number): FireInputs => ({ ...I, [key]: value })

function nudgeFor(I: FireInputs, key: InputKey): Nudge | null {
  const v = I[key]
  if (typeof v !== 'number' || !Number.isFinite(v)) return null

  // Switching how the home is entered swaps one set of figures for another, so it is not a change to measure.
  if (key === 'homeOwnedNow') return null
  if (TOGGLE_KEYS.has(key)) {
    return { key, how: v ? 'turned off' : 'turned on', apply: x => set(x, key, v ? 0 : 1) }
  }

  const person = /^p([12])BirthYear$/.exec(key)
  if (person) {
    const ageKey = `p${person[1]}Age` as InputKey
    return {
      key, how: '1 year older',
      apply: x => ({ ...x, [key]: v - 1, [ageKey]: x.currentYear - (v - 1) }),
    }
  }

  // 0 stands for the retirement age, so a year later is a year past that.
  const cover = /^(p[12])LifeInsEndAge$/.exec(key)
  if (cover && v === 0) return { key, how: '1 year later', apply: x => set(x, key, (x[`${cover[1]}RetireAge` as InputKey] as number || 0) + 1) }

  const type = lookupFieldDef(key)?.type
  if (type === 'num') {
    return YEARISH.test(key)
      ? { key, how: '1 year later', apply: x => set(x, key, v + 1) }
      : { key, how: '1 more', apply: x => set(x, key, v + 1) }
  }
  if (type === 'dollar') {
    return v === 0
      ? { key, how: `$${ZERO_DOLLAR_STEP.toLocaleString('en-US')} more`, apply: x => set(x, key, ZERO_DOLLAR_STEP) }
      : { key, how: '10% higher', apply: x => set(x, key, v * (1 + NUDGE_STEP)) }
  }
  if (type === 'pct') {
    return v === 0
      ? { key, how: '1 point higher', apply: x => set(x, key, ZERO_PCT_STEP) }
      : { key, how: '10% higher', apply: x => set(x, key, v * (1 + NUDGE_STEP)) }
  }
  return null
}

/** One nudge per numeric input that has a home on the Inputs tab. Derived values (ages, the
 *  tax rates) are left out on purpose: the input they come from is nudged and they follow. */
export function buildNudges(I: FireInputs): Nudge[] {
  return ALL_KEYS.flatMap(key => nudgeFor(I, key) ?? [])
}
