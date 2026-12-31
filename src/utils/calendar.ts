import type { FireInputs } from '../types/index'

export function calendarYear(): number {
  return new Date().getFullYear()
}

export function yearOf(inputs: Pick<FireInputs, 'currentYear'>): number {
  return inputs.currentYear || calendarYear()
}
