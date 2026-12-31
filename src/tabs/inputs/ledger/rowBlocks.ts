import type { FireInputs } from '../../../types/index'
import { hasNonDefaultData } from '../../inputFields'
import {
  enabledPersons, personKey, VEHICLE_PREFIXES,
  type HouseholdEntry, type InputKey, type InputsSection, type PersonEntry, type PersonPrefix, type VehicleEntry,
} from '../sections'

export interface PersonRow {
  entry: PersonEntry
  /** The enabled people this entry shows for (a per-person `visible` rule can drop one). */
  persons: PersonPrefix[]
}

export interface SectionBlocks {
  /** Household entries, in manifest order. The ones marked `first` go above the people's rows, the rest below. */
  household: HouseholdEntry[]
  persons: readonly PersonPrefix[]
  personRows: PersonRow[]
  vehicles: VehicleEntry[]
  /** Advanced-only entries still tucked behind "Show N more fields". */
  hiddenCount: number
}

/** What reveals an advanced entry: a value, a touch this session, or "Show more". */
export interface Reveal {
  touched: ReadonlySet<string>
  expanded: boolean
}

export const REVEAL_ALL: Reveal = { touched: new Set(), expanded: true }

function entryKeys(entryKey: string, extra: InputKey[] | undefined, expand: (k: string) => InputKey[]): InputKey[] {
  return [...expand(entryKey), ...(extra ?? [])]
}

/** True once an advanced entry should show: it holds a non-default value, was edited this
 *  session, or the section's "Show more" is on. Simple-tier entries always show. */
function revealed(inputs: FireInputs, keys: InputKey[], reveal: Reveal): boolean {
  return reveal.expanded || keys.some(k => reveal.touched.has(k)) || hasNonDefaultData(inputs, keys)
}

/** A section's visible entries: the household's, each person's and each vehicle's. */
export function sectionBlocks(section: InputsSection, inputs: FireInputs, reveal: Reveal): SectionBlocks {
  const persons = section.person.length > 0 ? enabledPersons(Number(inputs.p2Enabled) !== 0) : []
  let hiddenCount = 0
  const show = (tier: 'A' | undefined, keys: InputKey[]): boolean => {
    if (tier !== 'A' || section.tier === 'A' || revealed(inputs, keys, reveal)) return true
    hiddenCount += 1
    return false
  }
  const household = section.household.filter(e =>
    (!e.visible || e.visible(inputs)) && show(e.tier, entryKeys(e.key, e.extraKeys, k => [k as InputKey])))
  const personRows = section.person
    .map(entry => ({ entry, persons: persons.filter(p => !entry.visible || entry.visible(inputs, p)) }))
    .filter(r => r.persons.length > 0)
    .filter(r => show(r.entry.tier, r.persons.flatMap(p => entryKeys(r.entry.key, r.entry.extraKeys, k => [personKey(p, k as never)]))))
  const vehicles = section.vehicle.filter(e => show(e.tier, VEHICLE_PREFIXES.map(v => `${v}${e.key}` as InputKey)))
  return { household, persons, personRows, vehicles, hiddenCount }
}

export function blockKeys(blocks: SectionBlocks): InputKey[] {
  return [
    ...blocks.household.map(e => e.key),
    ...blocks.personRows.flatMap(r => r.persons.map(p => `${p}${r.entry.key}` as InputKey)),
  ]
}
