import { useState, useEffect, useMemo } from 'react'
import type { CalcInputs, EarliestFireResult, MonteCarloMode } from '../types/index'
import { cacheKey, getCached, setCached, subscribeShared } from './resultCache'

function startSearch(
  inputs: CalcInputs, mode: MonteCarloMode, key: string,
  done: (value: EarliestFireResult) => void, fail: (message: string) => void,
): () => void {
  // Constructing the worker can throw synchronously (e.g. a CSP worker-src block).
  const worker = new Worker(
    new URL('../workers/earliestFire.worker.ts', import.meta.url),
    { type: 'module' }
  )
  worker.onmessage = (e: MessageEvent<EarliestFireResult>) => {
    worker.terminate()
    setCached('earliest', key, e.data)
    done(e.data)
  }
  worker.onerror = (e) => { worker.terminate(); fail(e.message || 'The earliest-age search stopped unexpectedly.') }
  worker.onmessageerror = () => { worker.terminate(); fail('The earliest-age result could not be read.') }
  try {
    worker.postMessage({ inputs, mode })
  } catch (e) {
    worker.terminate()
    throw e
  }
  return () => worker.terminate()
}

// Runs the earliest-age search (~5 Monte Carlo runs of 10,000 paths each) off the main
// thread. `enabled` lets a caller skip the work on screens that don't show the age; an age already in the cache is
// returned either way.
export function useEarliestFireWorker(
  inputs: CalcInputs,
  enabled = true,
  mode: MonteCarloMode = 'normal',
): { result: EarliestFireResult | null; loading: boolean; error: string | null } {
  const inputsKey = useMemo(() => JSON.stringify(inputs), [inputs])
  const key = useMemo(() => cacheKey('earliest', inputsKey, mode), [inputsKey, mode])

  // Read while rendering, so a repeat of earlier inputs shows its age at once. Read again when `enabled` turns on, since
  // another screen may have finished the search meanwhile.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const cached = useMemo(() => getCached<EarliestFireResult>('earliest', key), [key, enabled])
  // Kept with the key it answers, so an age found for the previous plan never shows as this one's.
  const [run, setRun] = useState<{ key: string; result: EarliestFireResult | null; error: string | null } | null>(null)

  useEffect(() => {
    // Identical inputs give an identical result (the seed is fixed), so a hit skips the worker.
    if (!enabled || cached !== undefined) return
    // A search that failed for these inputs earlier is forgotten, so coming back to them tries again.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setRun(null)

    // A screen that mounts the same inputs while a search is in flight joins it instead of starting another.
    return subscribeShared<EarliestFireResult>(
      key,
      (done, fail) => startSearch(inputs, mode, key, done, fail),
      {
        done: (result) => setRun({ key, result, error: null }),
        fail: (error) => setRun({ key, result: null, error }),
      },
    )
    // Keyed on `key` (which hashes inputsKey), not `inputs`: an equal-content object must not restart the search.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, enabled])

  if (cached !== undefined) return { result: cached, loading: false, error: null }
  if (!enabled) return { result: null, loading: false, error: null }
  if (run?.key === key) return { result: run.result, loading: false, error: run.error }
  return { result: null, loading: true, error: null }
}
