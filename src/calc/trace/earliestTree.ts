import type { CalcInputs, EarliestFireResult, MonteCarloMode } from '../../types/index.js'
import type { TraceNode } from './types.js'
import { p2HasRetired } from '../analysis.js'

/**
 * Years to the earliest retirement age that clears the Monte Carlo bar, as that age less today's,
 * with the search's own evidence beneath the age: the rate there, the rate a year earlier, the
 * rate at the planned age, the bar and the paths per age. The age is the search's output, so it
 * is `opaque`; its evidence is what the search measured, not a formula.
 */
export function traceEarliestFire(I: CalcInputs, result: EarliestFireResult, mode: MonteCarloMode = 'normal'): TraceNode {
  const currentAge = I.p1Age || 0
  const age = result.age ?? currentAge
  const pctLeaf = (id: string, label: string, value: number | null, note: string): TraceNode[] =>
    value === null ? [] : [{ id, label, value, format: 'pct', source: { kind: 'simulation', note } }]

  const evidence: TraceNode[] = [
    ...pctLeaf('rate', 'Success rate at that age', result.successRate, 'The share of simulated paths that end above your target when you retire then'),
    ...pctLeaf('rateBefore', 'Success rate a year earlier', result.rateBefore, 'Below the bar, which is why that age is the first that works'),
    ...pctLeaf('planned', `Success rate at your planned age ${I.p1RetireAge}`, result.plannedRate, 'The same simulation at the retirement age in your plan'),
    { id: 'bar', label: 'The bar to clear', value: result.threshold, format: 'pct', source: { kind: 'simulation', note: 'Fixed by the app' } },
    { id: 'paths', label: 'Simulated paths per age', value: result.iterations, format: 'count', source: { kind: 'simulation', note: 'Fixed by the app, with a fixed seed, so the same plan always gives the same age' } },
  ]

  return {
    id: 'earliestFire', label: 'Years until you can retire', value: age - currentAge, format: 'years',
    formula: '{0} − {1}',
    compute: ([earliest, now]) => earliest - now,
    note: `The search starts at the age your average-return projection first lasts, then tests later ages with the same ${mode === 'historicalBlock' ? 'resampled historical return blocks' : 'random draws'} until one reaches the bar${I.p2Enabled === 0 ? '' : p2HasRetired(I) ? '. Your partner has already retired and stays retired' : '. A partner retires on the same date as you'}`,
    children: [
      {
        id: 'age', label: 'Earliest retirement age', value: age, format: 'age',
        source: { kind: 'simulation', note: 'The first age whose simulated success rate reaches the bar' },
        opaque: true,
        children: evidence,
      },
      {
        id: 'now', label: `${I.p1Name || 'Person 1'}'s age now`, value: currentAge, format: 'age',
        source: { kind: 'derived', from: ['p1BirthYear'], note: `${I.currentYear} − birth year ${I.p1BirthYear}` },
      },
    ],
  }
}
