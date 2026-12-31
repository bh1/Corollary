import { useState, useEffect, useMemo } from 'react'
import type { CalcInputs, MonteCarloMode } from '../types/index'
import { cacheKey, getCached, setCached, subscribeShared } from './resultCache'

type Rates = (number | null)[]

function startRates(
  inputs: CalcInputs, ages: readonly number[], mode: MonteCarloMode, key: string,
  done: (value: Rates) => void, fail: (message: string) => void,
): () => void {
  const worker = new Worker(
    new URL('../workers/retireAgeRates.worker.ts', import.meta.url),
    { type: 'module' }
  )
  worker.onmessage = (e: MessageEvent<Rates>) => {
    worker.terminate()
    setCached('retireAges', key, e.data)
    done(e.data)
  }
  worker.onerror = (e) => { worker.terminate(); fail(e.message || 'The success rates stopped unexpectedly.') }
  worker.onmessageerror = () => { worker.terminate(); fail('The success rates could not be read.') }
  try {
    worker.postMessage({ inputs, ages, mode })
  } catch (e) {
    worker.terminate()
    throw e
  }
  return () => worker.terminate()
}

/** The plan success rate at each P1 retirement age in `ages`, in the same order, worked out off the main thread. */
export function useRetireAgeRatesWorker(
  inputs: CalcInputs,
  ages: readonly number[],
  enabled = true,
  mode: MonteCarloMode = 'normal',
): { rates: Rates | null; loading: boolean; error: string | null } {
  const inputsKey = useMemo(() => JSON.stringify(inputs), [inputs])
  const agesKey = ages.join(',')
  const key = useMemo(() => cacheKey('retireAges', inputsKey, `${mode}|${agesKey}`), [inputsKey, mode, agesKey])
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const cached = useMemo(() => getCached<Rates>('retireAges', key), [key, enabled])
  // Kept with the key they answer, so rates found for the previous plan never show as this one's.
  const [run, setRun] = useState<{ key: string; rates: Rates | null; error: string | null } | null>(null)

  useEffect(() => {
    if (!enabled || cached !== undefined) return
    // A run that failed for these inputs earlier is forgotten, so coming back to them tries again.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setRun(null)
    return subscribeShared<Rates>(
      key,
      (done, fail) => startRates(inputs, ages, mode, key, done, fail),
      {
        done: (rates) => setRun({ key, rates, error: null }),
        fail: (error) => setRun({ key, rates: null, error }),
      },
    )
    // Keyed on `key`, which hashes the inputs and the ages: an equal-content object must not restart the run.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, enabled])

  if (!enabled) return { rates: null, loading: false, error: null }
  if (cached !== undefined) return { rates: cached, loading: false, error: null }
  if (run?.key === key) return { rates: run.rates, loading: false, error: run.error }
  return { rates: null, loading: true, error: null }
}
