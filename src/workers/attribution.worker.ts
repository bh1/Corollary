import { attribute, attributionMetrics, type Attribution, type AttributionMetricId } from '../calc/attribution'
import { attributionGroups } from '../utils/attributionGroups'
import type { FireInputs, MonteCarloMode } from '../types/index'

export interface AttributionRequest { a: FireInputs; b: FireInputs; metric: AttributionMetricId; mode: MonteCarloMode }

export type AttributionResponse =
  | { kind: 'progress'; done: number; total: number }
  | { kind: 'result'; attribution: Attribution }

const PROGRESS_EVERY_MS = 250

self.onmessage = (e: MessageEvent<AttributionRequest>) => {
  const { a, b, metric, mode } = e.data
  const m = attributionMetrics(mode)[metric]
  let last = 0
  const attribution = attribute(a, b, attributionGroups(a, b), m.measure, {
    onProgress: (done, total) => {
      const now = Date.now()
      if (now - last < PROGRESS_EVERY_MS) return
      last = now
      self.postMessage({ kind: 'progress', done, total } satisfies AttributionResponse)
    },
  })
  self.postMessage({ kind: 'result', attribution } satisfies AttributionResponse)
}
