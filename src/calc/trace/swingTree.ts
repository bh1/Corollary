import type { SensitivityResult } from '../../types/index.js'
import type { TraceFormat, TraceNode } from './types.js'

/**
 * One tornado row as a trace: the swing is how far the measure moves between the two runs, one with
 * the input changed down and one changed up, everything else held at the plan. The three values are
 * the chart's own results, so nothing is re-simulated. Null when the input has no row on this
 * measure (no effect, or not applicable).
 */
export function traceSwing(result: SensitivityResult, driverId: string): TraceNode | null {
  const row = result.rows.find(r => r.id === driverId)
  if (!row) return null
  const metric = result.metric
  const format: TraceFormat = metric === 'successRate' ? 'pct' : metric === 'portfolio' ? 'dollar' : 'age'
  const standIn = result.horizonAge + 1
  const val = (v: number | null): number => v ?? (metric === 'earliestAge' ? standIn : 0)
  const none = (v: number | null): string | undefined =>
    v === null && metric === 'earliestAge' ? `No retirement age works, so this counts as one year past the search (age ${standIn})` : undefined
  const lower = row.label.toLowerCase()

  return {
    id: 'swing', label: `${row.label}: swing`, value: row.swing,
    format: metric === 'earliestAge' ? 'years' : format,
    formula: '|{2} − {1}|',
    compute: ([, down, up]) => Math.abs(up - down),
    tolerance: 1e-9,
    note: 'How far the measure moves between the two runs, with every other input held at your plan',
    children: [
      {
        id: 'baseline', label: 'Your plan today', value: val(result.baseline), format,
        source: { kind: 'simulation', note: 'The plan as it stands' }, note: none(result.baseline),
      },
      {
        id: 'down', label: `With ${lower} lowered (${row.downLabel})`, value: val(row.down), format,
        source: { kind: 'simulation', note: `The plan re-run with ${lower} at ${row.downLabel}` }, note: none(row.down),
      },
      {
        id: 'up', label: `With ${lower} raised (${row.upLabel})`, value: val(row.up), format,
        source: { kind: 'simulation', note: `The plan re-run with ${lower} at ${row.upLabel}` }, note: none(row.up),
      },
    ],
  }
}
