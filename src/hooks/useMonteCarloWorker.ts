import { useState, useEffect, useMemo } from 'react'
import type { CalcInputs, MonteCarloResult, MonteCarloMode } from '../types/index'
import { MC_CHUNKS } from '../constants/financial'
import { mergeMonteCarlo, monteCarloRows } from '../calc/montecarlo'
import type { MonteCarloChunk, MonteCarloSummary } from '../calc/montecarlo'
import { cacheKey, getCached, setCached, subscribeShared } from './resultCache'

// The cache holds the summary without rows (they are the bulk of a result and cheap to rebuild),
// and null for "nothing to simulate".
const fromCache = (inputs: CalcInputs, summary: MonteCarloSummary | null | undefined): MonteCarloResult | null => {
  if (!summary) return null
  const rows = monteCarloRows(inputs)
  return rows && { ...summary, rows }
}
const toSummary = ({ rows: _rows, ...summary }: MonteCarloResult): MonteCarloSummary => summary

// Runs the simulation as MC_CHUNKS independent streams, one worker each, and merges them here.
// calcMonteCarlo merges the same chunks in-process, so both give the same rate.
function startRun(
  inputs: CalcInputs, n: number, seed: number | undefined, mode: MonteCarloMode, key: string,
  done: (value: MonteCarloResult | null) => void, fail: (message: string) => void,
): () => void {
  const workers: Worker[] = []
  const stopAll = () => {
    workers.forEach(w => w.terminate())
    workers.length = 0
  }
  const chunks: (MonteCarloChunk | null)[] = []
  let received = 0
  try {
    // Constructing a worker can throw synchronously (e.g. a CSP worker-src block), and an
    // uncaught throw inside its onmessage only ever surfaces as onerror.
    for (let chunk = 0; chunk < MC_CHUNKS; chunk++) {
      const worker = new Worker(
        new URL('../workers/montecarlo.worker.ts', import.meta.url),
        { type: 'module' }
      )
      workers.push(worker)

      worker.onmessage = (e: MessageEvent<MonteCarloChunk | null>) => {
        chunks[chunk] = e.data
        if (++received < MC_CHUNKS) return
        stopAll()
        const merged = mergeMonteCarlo(inputs, n, mode, chunks)
        setCached('mc', key, merged && toSummary(merged))
        done(merged)
      }
      // The group fails together: a missing chunk would bias the rate.
      worker.onerror = (e) => { stopAll(); fail(e.message || 'The simulation worker stopped unexpectedly.') }
      worker.onmessageerror = () => { stopAll(); fail('The simulation result could not be read.') }

      worker.postMessage({ inputs, n, seed, mode, chunk })
    }
  } catch (e) {
    stopAll()
    throw e
  }
  return stopAll
}

/**
 * `result` is null while `loading`: a run for changed inputs never shows the previous plan's figures. With `enabled` off
 * nothing starts: a result already in the cache still shows, and anything else stays `loading`.
 */
export function useMonteCarloWorker(
  inputs: CalcInputs,
  n: number,
  seed?: number,
  mode: MonteCarloMode = 'normal',
  enabled = true,
): { result: MonteCarloResult | null; loading: boolean; error: string | null } {
  // inputs is the whole flat, JSON-serializable FireInputs object (it's what storage.ts
  // persists as-is) — serializing it here catches every field, present or future, instead
  // of hand-listing the ones that happen to affect Monte Carlo today.
  const inputsKey = useMemo(() => JSON.stringify(inputs), [inputs])
  const key = useMemo(() => cacheKey('mc', inputsKey, `${n}|${seed ?? ''}|${mode}`), [inputsKey, n, seed, mode])

  // Read while rendering, so a repeat of earlier inputs shows its result at once. `undefined` = not cached. Read again
  // when `enabled` turns on, since another screen may have finished the run meanwhile.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const cached = useMemo(() => { const hit = getCached<MonteCarloSummary | null>('mc', key); return hit === undefined ? undefined : fromCache(inputs, hit) }, [key, enabled])
  // A finished run is kept with the key it answers: once the inputs or the mode change it no longer matches, so no
  // screen can show the previous plan's figure as this one's, not even for the render before the effect below.
  const [run, setRun] = useState<{ key: string; result: MonteCarloResult | null; error: string | null } | null>(null)

  useEffect(() => {
    // Identical inputs give an identical result (the seed is fixed), so a hit skips the workers.
    if (!enabled || cached !== undefined) return
    // A run that failed for these inputs earlier is forgotten, so coming back to them tries again.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setRun(null)

    // A screen that mounts the same inputs while a run is in flight joins it instead of starting another.
    return subscribeShared<MonteCarloResult | null>(
      key,
      (done, fail) => startRun(inputs, n, seed, mode, key, done, fail),
      {
        done: (result) => setRun({ key, result, error: null }),
        fail: (error) => setRun({ key, result: null, error }),
      },
    )
    // Keyed on `key` (which hashes inputsKey), not `inputs`: a new object with identical contents
    // must not restart the simulation, and equal keys guarantee the `inputs` read above is equivalent.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, enabled])

  if (cached !== undefined) return { result: cached, loading: false, error: null }
  if (run?.key === key) return { result: run.result, loading: false, error: run.error }
  return { result: null, loading: true, error: null }
}
