import { useState, useEffect, useMemo } from 'react'
import type { Attribution, AttributionMetricId } from '../calc/attribution'
import type { FireInputs, MonteCarloMode } from '../types/index'
import type { AttributionRequest, AttributionResponse } from '../workers/attribution.worker'
import { cacheKey, getCached, setCached, subscribeShared } from './resultCache'

function startAttribution(
  request: AttributionRequest, key: string,
  done: (value: Attribution) => void, fail: (message: string) => void, progress: (fraction: number) => void,
): () => void {
  const worker = new Worker(new URL('../workers/attribution.worker.ts', import.meta.url), { type: 'module' })
  const stop = () => worker.terminate()
  worker.onmessage = (e: MessageEvent<AttributionResponse>) => {
    const r = e.data
    if (r.kind === 'progress') {
      progress(r.total > 0 ? r.done / r.total : 0)
      return
    }
    stop()
    setCached('attribution', key, r.attribution)
    done(r.attribution)
  }
  worker.onerror = (e) => { stop(); fail(e.message || 'The change attribution stopped unexpectedly.') }
  worker.onmessageerror = () => { stop(); fail('The change attribution result could not be read.') }
  worker.postMessage(request)
  return stop
}

/** Why plan B's metric differs from plan A's, per input group, computed off the main thread.
 *  `progress` (0–1) is reported to the screen that started the run; one that joins it sees null. */
export function useAttributionWorker(
  a: FireInputs | null,
  b: FireInputs | null,
  metric: AttributionMetricId,
  mode: MonteCarloMode = 'normal',
  enabled = true,
): { result: Attribution | null; loading: boolean; error: string | null; progress: number | null } {
  const on = enabled && a !== null && b !== null
  const key = useMemo(
    () => (on ? cacheKey('attribution', JSON.stringify([a, b]), `${metric}|${mode}`) : ''),
    [on, a, b, metric, mode],
  )

  const [result, setResult] = useState<Attribution | null>(() => (on ? getCached<Attribution>('attribution', key) ?? null : null))
  const [loading, setLoading] = useState(() => on && getCached<Attribution>('attribution', key) === undefined)
  const [error, setError] = useState<string | null>(null)
  const [progress, setProgress] = useState<number | null>(null)

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setResult(null)
    setError(null)
    setProgress(null)
    if (!on || !a || !b) {
      setLoading(false)
      return
    }
    const cached = getCached<Attribution>('attribution', key)
    if (cached !== undefined) {
      setResult(cached)
      setLoading(false)
      return
    }
    setLoading(true)
    return subscribeShared<Attribution>(
      key,
      (done, fail) => startAttribution({ a, b, metric, mode }, key, done, fail, setProgress),
      {
        done: (value) => { setResult(value); setLoading(false); setProgress(null) },
        fail: (message) => { setResult(null); setError(message); setLoading(false); setProgress(null) },
      },
    )
    // Keyed on `key` (a hash of both plans, the metric and the mode): equal-content objects must not restart the run.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, on])

  return { result, loading, error, progress }
}
