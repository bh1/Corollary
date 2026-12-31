import type { FireInputs } from '../types/index'

export interface MissingBasic { label: string; section: string; field: keyof FireInputs }

/** Tabs that report how the plan turns out. The rest show inputs, today's figures or reference text, and work on a blank plan. */
const RESULT_TABS: ReadonlySet<string> = new Set([
  'dashboard', 'projection', 'fire', 'coast', 'scenarios', 'bullbear', 'timeline', 'contrib', 'roth', 'earlywithdrawal', 'tax',
  'ssoptimizer', 'optimizer', 'sequence', 'variable', 'inflation', 'rmd', 'survivor',
])

/** The entries without which every result is a zero that reads as success or failure. */
export function missingBasics(I: FireInputs): MissingBasic[] {
  const people = Number(I.p2Enabled) !== 0 ? (['p1', 'p2'] as const) : (['p1'] as const)
  const name = (p: 'p1' | 'p2') => (people.length === 1 && !I[`${p}Name`] ? 'your' : `${I[`${p}Name`] || (p === 'p1' ? 'Person 1' : 'Person 2')}’s`)
  return [
    ...people.filter(p => !(I[`${p}BirthYear`] > 0)).map(p => ({ label: `${name(p)} birth year`, section: 'people', field: `${p}BirthYear` as const })),
    ...people.filter(p => !(I[`${p}RetireAge`] > 0)).map(p => ({ label: `${name(p)} retirement age`, section: 'timing', field: `${p}RetireAge` as const })),
    ...(I.annualSpend > 0 ? [] : [{ label: 'annual spending in retirement', section: 'spending', field: 'annualSpend' as const }]),
  ]
}

export const resultsMissing = (tab: string, I: FireInputs): MissingBasic[] => (RESULT_TABS.has(tab) ? missingBasics(I) : [])
