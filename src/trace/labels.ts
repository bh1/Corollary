import type { FireInputs } from '../types/index'
import { lookupFieldDef } from '../tabs/inputFields'
import { findKeyRenderer } from '../tabs/inputs/keyRenderers'
import { fieldHome, getSection, inputsPath, inputsTargetFor, type InputKey } from '../tabs/inputs/sections'
import { withPersonNames } from '../tabs/inputs/shared'

export interface DriverLabel {
  key: InputKey
  label: string
  note?: string
  sectionLabel: string
  path: string
  target: string
  host?: string
}

const stripUnit = (label: string): string => label.replace(/\s*\((\$|%)[^)]*\)\s*$/, '').replace(/\s+—\s+/g, ' · ')

/** What to call an input in the trace and where it lives. Per-person fields repeat one label
 *  for both people, so they carry the person's name. Returns null for a key with no home on
 *  the Inputs tab, which a trace must never show as a driver. */
export function describeKey(I: FireInputs, key: string): DriverLabel | null {
  const home = fieldHome(key)
  const section = home && getSection(home.sectionId)
  const target = inputsTargetFor(key)
  if (!home || !section || !target) return null

  const person = /^p([12])/.exec(key)
  const name = person ? String(I[`p${person[1]}Name` as keyof FireInputs] || `Person ${person[1]}`) : null
  const def = lookupFieldDef(key)

  let label: string
  let note: string | undefined
  if (/^p[12]BirthYear$/.test(key)) {
    label = `${name}: age`
    note = 'from birth year'
  } else {
    const base = def ? stripUnit(withPersonNames(def.label, I)) : (findKeyRenderer(key)?.label ?? key)
    label = name && def ? `${name}: ${base}` : base
  }

  return {
    key: key as InputKey,
    label,
    note,
    sectionLabel: section.label,
    path: inputsPath(home.sectionId),
    target,
    host: section.host,
  }
}
