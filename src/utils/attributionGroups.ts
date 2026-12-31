import type { FireInputs } from '../types/index'
import { diffInputs, type AttributionGroup, type GroupOf } from '../calc/attribution'
import { getGroupOfSection, getSection, keyHome } from '../tabs/inputs/sections'
import { LEGALLY_SOURCED_DEFAULT_KEYS } from '../state/defaults'

const FIGURES = { id: 'tax-law-figures', label: 'Tax-law figures' }
const LEGAL: ReadonlySet<string> = new Set(LEGALLY_SOURCED_DEFAULT_KEYS)
// Inputs that are derived from another one move with it, so a blend never holds a birth year with the old age.
const FOLLOWS: Partial<Record<keyof FireInputs, keyof FireInputs>> = { p1Age: 'p1BirthYear', p2Age: 'p2BirthYear' }

/** Groups a changed input by the Inputs section that edits it (Retirement ages, Spending, …): a top-level
 *  group would lump a retirement age with a return assumption and explain nothing. The yearly tax-law
 *  figures form one group of their own; keys the Inputs tab doesn't edit fall under "Other inputs". */
export const attributionGroupOf: GroupOf = (key) => {
  if (LEGAL.has(key)) return FIGURES
  const home = keyHome(FOLLOWS[key] ?? key)
  const section = home ? getSection(home.sectionId) : undefined
  return section ? { id: section.id, label: section.label } : { id: 'other', label: 'Other inputs' }
}

/** The coarse fallback for a pair of plans that differ in very many sections: top-level Inputs groups. */
export const attributionTopGroupOf: GroupOf = (key) => {
  if (LEGAL.has(key)) return FIGURES
  const home = keyHome(FOLLOWS[key] ?? key)
  const group = home ? getGroupOfSection(home.sectionId) : undefined
  return group ? { id: group.id, label: group.label } : { id: 'other', label: 'Other inputs' }
}

/** Section groups, or top-level groups when sections would be too many to split usefully. */
export function attributionGroups(a: FireInputs, b: FireInputs, maxGroups = 16): AttributionGroup[] {
  const fine = diffInputs(a, b, attributionGroupOf)
  return fine.length <= maxGroups ? fine : diffInputs(a, b, attributionTopGroupOf)
}
