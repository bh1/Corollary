import { PLAN_SUCCESS_RATE } from '../utils/terms'
import type { TraceId } from '../calc/trace/metrics'
import { TRACES } from './registry'
import type { TraceFormat } from '../calc/trace/types'

/** Numbers whose value comes from a simulation run through its own hook, so no synchronous
 *  `compute` exists for them. They explain themselves but have no live strip or Edit links. */
export type AsyncTraceId = 'planSuccess' | 'earliestFire' | 'flexSuccess' | 'flexGain' | 'swing'
export type AnyTraceId = TraceId | AsyncTraceId

export const ASYNC_TRACES: Record<AsyncTraceId, { label: string; format: TraceFormat; epsilon: number }> = {
  planSuccess: { label: PLAN_SUCCESS_RATE, format: 'pct', epsilon: 1e-6 },
  earliestFire: { label: 'Years until you can retire', format: 'years', epsilon: 0.5 },
  flexSuccess: { label: 'Success with the spending rule', format: 'pct', epsilon: 1e-6 },
  flexGain: { label: 'Flexibility is worth', format: 'pct', epsilon: 1e-6 },
  swing: { label: 'Swing from one input', format: 'pct', epsilon: 1e-6 },
}

export const isSyncId = (id: AnyTraceId): id is TraceId => id in TRACES
export const traceLabel = (id: AnyTraceId): string => (isSyncId(id) ? TRACES[id].label : ASYNC_TRACES[id].label)
