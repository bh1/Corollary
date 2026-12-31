import { useState, useEffect, useMemo } from 'react'
import type { CalcInputs, EarliestFireResult, MonteCarloMode, SpectrumEarliestFire, SpectrumTier } from '../types/index'
import { cacheKey, getCached, setCached, subscribeShared } from './resultCache'

const TIERS: readonly SpectrumTier[] = ['lean', 'barista', 'chubby', 'fat']

function startTiers(
  inputs: CalcInputs, mode: MonteCarloMode, key: string,
  done: (value: SpectrumEarliestFire) => void, fail: (message: string) => void,
): () => void {
  const workers: Worker[] = []
  const stopAll = () => {
    workers.forEach(w => w.terminate())
    workers.length = 0
  }
  const finished: Partial<Record<SpectrumTier, EarliestFireResult>> = {}
  try {
    for (const tier of TIERS) {
      const worker = new Worker(
        new URL('../workers/spectrumFire.worker.ts', import.meta.url),
        { type: 'module' }
      )
      workers.push(worker)

      worker.onmessage = (e: MessageEvent<EarliestFireResult>) => {
        finished[tier] = e.data
        if (!TIERS.every(t => finished[t])) return
        stopAll()
        const all = finished as SpectrumEarliestFire
        setCached('spectrum', key, all)
        done(all)
      }
      // The group fails together: a missing tier would leave the Dashboard with a partial spectrum.
      worker.onerror = (e) => { stopAll(); fail(e.message || 'The earliest-age search stopped unexpectedly.') }
      worker.onmessageerror = () => { stopAll(); fail('The earliest-age result could not be read.') }

      worker.postMessage({ inputs, tier, mode })
    }
  } catch (e) {
    stopAll()
    throw e
  }
  return stopAll
}

// Runs the earliest-age search once per spend-based FIRE Spectrum tier off the main thread, apart
// from the headline search so that one is not held up by these. The four searches are independent,
// so each gets its own worker and they run in parallel.
export function useSpectrumFireWorker(
  inputs: CalcInputs,
  enabled = true,
  mode: MonteCarloMode = 'normal',
): { result: SpectrumEarliestFire | null; loading: boolean; error: string | null } {
  const inputsKey = useMemo(() => JSON.stringify(inputs), [inputs])
  const key = useMemo(() => cacheKey('spectrum', inputsKey, mode), [inputsKey, mode])

  // Read while rendering, so a repeat of earlier inputs shows its ages at once.
  const cached = useMemo(() => getCached<SpectrumEarliestFire>('spectrum', key), [key])
  // Kept with the key they answer, so ages found for the previous plan never show as this one's.
  const [run, setRun] = useState<{ key: string; result: SpectrumEarliestFire | null; error: string | null } | null>(null)

  useEffect(() => {
    // Identical inputs give an identical result (the seed is fixed), so a hit skips the workers.
    if (!enabled || cached !== undefined) return
    // A search that failed for these inputs earlier is forgotten, so coming back to them tries again.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setRun(null)

    // A screen that mounts the same inputs while a search is in flight joins it instead of starting another.
    return subscribeShared<SpectrumEarliestFire>(
      key,
      (done, fail) => startTiers(inputs, mode, key, done, fail),
      {
        done: (result) => setRun({ key, result, error: null }),
        fail: (error) => setRun({ key, result: null, error }),
      },
    )
    // Keyed on `key` (which hashes inputsKey), not `inputs`: an equal-content object must not restart the search.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, enabled])

  if (!enabled) return { result: null, loading: false, error: null }
  if (cached !== undefined) return { result: cached, loading: false, error: null }
  if (run?.key === key) return { result: run.result, loading: false, error: run.error }
  return { result: null, loading: true, error: null }
}
