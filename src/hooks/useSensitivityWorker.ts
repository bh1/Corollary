import { useState, useEffect, useMemo } from 'react'
import { assembleSensitivity, SENSITIVITY_DRIVER_IDS } from '../calc/sensitivity'
import { MC_CHUNKS } from '../constants/financial'
import type { CalcInputs, MonteCarloMode, SensitivityDriverOutcome, SensitivityMetric, SensitivityResult } from '../types/index'
import type { SensitivityRequest, SensitivityResponse } from '../workers/sensitivity.worker'
import { cacheKey, getCached, setCached, subscribeShared } from './resultCache'

// Drivers are dealt round-robin so the slow ones (earliest-age searches) spread across workers.
function slices(ids: readonly string[], n: number): string[][] {
  const out: string[][] = Array.from({ length: Math.min(n, ids.length) }, () => [])
  ids.forEach((id, i) => out[i % out.length].push(id))
  return out
}

function startSensitivity(
  inputs: CalcInputs, metric: SensitivityMetric, mode: MonteCarloMode, key: string,
  done: (value: SensitivityResult) => void, fail: (message: string) => void,
): () => void {
  const workers: Worker[] = []
  const stopAll = () => {
    workers.forEach(w => w.terminate())
    workers.length = 0
  }
  const spawn = (request: SensitivityRequest, onResult: (r: SensitivityResponse) => void): void => {
    const worker = new Worker(new URL('../workers/sensitivity.worker.ts', import.meta.url), { type: 'module' })
    workers.push(worker)
    worker.onmessage = (e: MessageEvent<SensitivityResponse>) => onResult(e.data)
    // The group fails together: a missing driver would leave a partial chart that reads as complete.
    worker.onerror = (e) => { stopAll(); fail(e.message || 'The sensitivity analysis stopped unexpectedly.') }
    worker.onmessageerror = () => { stopAll(); fail('The sensitivity result could not be read.') }
    worker.postMessage(request)
  }

  try {
    // The baseline is measured once and handed to every slice, so no slice repeats it.
    spawn({ kind: 'baseline', inputs, metric, mode }, (first) => {
      if (first.kind !== 'baseline') return
      const baseline = first.baseline
      const parts = slices(SENSITIVITY_DRIVER_IDS, MC_CHUNKS)
      const got: SensitivityDriverOutcome[][] = []
      let pending = parts.length
      try {
        parts.forEach((driverIds, i) => spawn({ kind: 'drivers', inputs, metric, baseline, driverIds, mode }, (r) => {
          if (r.kind !== 'drivers' || got[i]) return
          got[i] = r.outcomes
          if (--pending > 0) return
          stopAll()
          const result = assembleSensitivity(inputs, metric, baseline, got.flat())
          setCached('sensitivity', key, result)
          done(result)
        }))
      } catch (e) {
        stopAll()
        fail(e instanceof Error ? e.message : String(e))
      }
    })
  } catch (e) {
    stopAll()
    throw e
  }
  return stopAll
}

// One-at-a-time sensitivity (the What-If tornado) off the main thread. The baseline is measured
// first, then the drivers run split across MC_CHUNKS workers and are merged here.
export function useSensitivityWorker(
  inputs: CalcInputs,
  metric: SensitivityMetric,
  enabled = true,
  mode: MonteCarloMode = 'normal',
): { result: SensitivityResult | null; loading: boolean; error: string | null } {
  const inputsKey = useMemo(() => JSON.stringify(inputs), [inputs])
  const key = useMemo(() => cacheKey('sensitivity', inputsKey, `${metric}|${mode}`), [inputsKey, metric, mode])

  const [result, setResult] = useState<SensitivityResult | null>(() => (enabled ? getCached<SensitivityResult>('sensitivity', key) ?? null : null))
  const [loading, setLoading] = useState(() => enabled && getCached<SensitivityResult>('sensitivity', key) === undefined)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    // A restarted (or disabled) run makes the previous result stale, so it is cleared
    // together with the loading flag rather than derived from render-time data.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setResult(null)
    setError(null)
    if (!enabled) {
      setLoading(false)
      return
    }
    const cached = getCached<SensitivityResult>('sensitivity', key)
    if (cached !== undefined) {
      setResult(cached)
      setLoading(false)
      return
    }
    setLoading(true)

    return subscribeShared<SensitivityResult>(
      key,
      (done, fail) => startSensitivity(inputs, metric, mode, key, done, fail),
      {
        done: (value) => { setResult(value); setLoading(false) },
        fail: (message) => { setResult(null); setError(message); setLoading(false) },
      },
    )
    // Keyed on `key` (which hashes inputsKey and the metric), not `inputs`: an equal-content object must not restart the run.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, enabled])

  return { result, loading, error }
}
