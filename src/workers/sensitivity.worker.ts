import { calcSensitivityDriver, sensitivityBaseline } from '../calc/sensitivity'
import type { CalcInputs, MonteCarloMode, SensitivityDriverOutcome, SensitivityMetric } from '../types/index'

export type SensitivityRequest =
  | { kind: 'baseline'; inputs: CalcInputs; metric: SensitivityMetric; mode?: MonteCarloMode }
  | { kind: 'drivers'; inputs: CalcInputs; metric: SensitivityMetric; baseline: number | null; driverIds: string[]; mode?: MonteCarloMode }

export type SensitivityResponse =
  | { kind: 'baseline'; baseline: number | null }
  | { kind: 'drivers'; outcomes: SensitivityDriverOutcome[] }

self.onmessage = (e: MessageEvent<SensitivityRequest>) => {
  const m = e.data
  const out: SensitivityResponse = m.kind === 'baseline'
    ? { kind: 'baseline', baseline: sensitivityBaseline(m.inputs, m.metric, m.mode) }
    : { kind: 'drivers', outcomes: m.driverIds.map(id => calcSensitivityDriver(m.inputs, m.metric, id, m.baseline, m.mode)) }
  self.postMessage(out)
}
