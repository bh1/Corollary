import type { FireInputs } from '../types/index'
import { yearOf } from './calendar'

type Owned = { person: 'p1' | 'p2'; age: number }

const ownerAge = (I: FireInputs, e: Owned): number => (e.person === 'p2' ? I.p2Age : I.p1Age) || 0

export function ownerName(I: FireInputs, person: 'p1' | 'p2'): string {
  return String(I[`${person}Name`] || (person === 'p1' ? 'Person 1' : 'Person 2'))
}

/** The calendar year a one-time life event lands in, from its owner's age. */
export function eventYear(I: FireInputs, e: Owned): number {
  return yearOf(I) + (e.age - ownerAge(I, e))
}

/** The event's age on Person 1's clock, so events of both people sort together. */
export function eventP1Age(I: FireInputs, e: Owned): number {
  return e.person === 'p2' ? e.age + ((I.p1Age || 0) - (I.p2Age || 0)) : e.age
}
