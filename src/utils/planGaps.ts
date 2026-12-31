import type { FireInputs, SsDismissed } from '../types/index'
import type { PersonPrefix } from '../tabs/inputs/sections'
import { MEDICARE_ELIGIBLE_AGE } from '../constants/financial'
import { acaCoverageEndsAtAge } from '../calc/aca'
import { yearOf } from './calendar'

export type GapSectionId = 'social-security' | 'healthcare'

export interface SocialSecurityGap {
  sectionId: 'social-security'
  claimingAgeOnly: boolean
}

export interface HealthcareGap {
  sectionId: 'healthcare'
  acaMissing: boolean
  medicareMissing: boolean
}

export type GapItem = SocialSecurityGap | HealthcareGap

export interface PersonGaps {
  person: PersonPrefix
  name: string
  items: GapItem[]
}

/** Whether some of the person's years still fall between leaving a workplace plan and Medicare. */
export function needsCoverBefore65(inputs: FireInputs, p: PersonPrefix): boolean {
  const birthYear = inputs[`${p}BirthYear`]
  const age = birthYear ? yearOf(inputs) - birthYear : inputs[`${p}Age`] || 0
  const enrollAge = Math.max(inputs[`${p}RetireAge`] || 0, acaCoverageEndsAtAge(inputs, p))
  return enrollAge < MEDICARE_ELIGIBLE_AGE && age < MEDICARE_ELIGIBLE_AGE
}

function gapsFor(inputs: FireInputs, p: PersonPrefix, dismissed: boolean): PersonGaps {
  const items: GapItem[] = []
  const benefit = inputs[`${p}SS`] || 0
  const claimingAgeOnly = benefit > 0 && !inputs[`${p}SSAge`]
  if ((benefit <= 0 && !dismissed) || claimingAgeOnly) {
    items.push({ sectionId: 'social-security', claimingAgeOnly })
  }
  const acaMissing = needsCoverBefore65(inputs, p) && !inputs[`${p}HCCost`]
  const medicareMissing = !inputs[`${p}MedicareCost`]
  if (acaMissing || medicareMissing) {
    items.push({ sectionId: 'healthcare', acaMissing, medicareMissing })
  }
  const fallback = p === 'p1' ? 'Person 1' : 'Person 2'
  return { person: p, name: inputs[`${p}Name`] || fallback, items }
}

export function planGaps(inputs: FireInputs, dismissed: SsDismissed): PersonGaps[] {
  const out = [gapsFor(inputs, 'p1', dismissed.p1)]
  if (Number(inputs.p2Enabled) !== 0) out.push(gapsFor(inputs, 'p2', dismissed.p2))
  return out
}

export function personsWithGaps(inputs: FireInputs, dismissed: SsDismissed): PersonGaps[] {
  return planGaps(inputs, dismissed).filter((g) => g.items.length > 0)
}

export function firstMissingSection(gaps: readonly PersonGaps[]): GapSectionId | null {
  const missing = new Set(gaps.flatMap((g) => g.items.map((i) => i.sectionId)))
  return missing.has('social-security') ? 'social-security' : missing.has('healthcare') ? 'healthcare' : null
}
