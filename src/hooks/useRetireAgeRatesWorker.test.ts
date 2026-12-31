// @vitest-environment jsdom
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { renderHook, act, waitFor } from '@testing-library/react'
import { DEF } from '../state/defaults'
import { useRetireAgeRatesWorker } from './useRetireAgeRatesWorker'
import { clearResultCache } from './resultCache'

class StubWorker {
  static instances: StubWorker[] = []
  static ctorThrows: Error | null = null
  onmessage: ((e: MessageEvent) => void) | null = null
  onerror: ((e: ErrorEvent) => void) | null = null
  onmessageerror: ((e: MessageEvent) => void) | null = null
  terminated = false
  posted: unknown[] = []
  constructor() {
    if (StubWorker.ctorThrows) throw StubWorker.ctorThrows
    StubWorker.instances.push(this)
  }
  postMessage(m: unknown) { this.posted.push(m) }
  terminate() { this.terminated = true }
}

const latest = () => StubWorker.instances[StubWorker.instances.length - 1]
const finish = (rates: (number | null)[]) => act(() => latest().onmessage!({ data: rates } as MessageEvent))

describe('useRetireAgeRatesWorker', () => {
  beforeEach(() => {
    clearResultCache()
    StubWorker.instances = []
    StubWorker.ctorThrows = null
    vi.stubGlobal('Worker', StubWorker)
  })
  afterEach(() => vi.unstubAllGlobals())

  it('posts the plan, the ages and the mode, and serves a repeat from the cache', () => {
    const first = renderHook(() => useRetireAgeRatesWorker(DEF, [58, 60], true, 'historicalBlock'))
    expect(first.result.current).toEqual({ rates: null, loading: true, error: null })
    expect(latest().posted).toEqual([{ inputs: DEF, ages: [58, 60], mode: 'historicalBlock' }])
    finish([0.7, 0.8])
    expect(first.result.current).toEqual({ rates: [0.7, 0.8], loading: false, error: null })
    first.unmount()
    const again = renderHook(() => useRetireAgeRatesWorker({ ...DEF }, [58, 60], true, 'historicalBlock'))
    expect(again.result.current.rates).toEqual([0.7, 0.8])
    expect(StubWorker.instances).toHaveLength(1)
  })

  it('never shows one plan’s rates, or another list of ages, as this one’s', () => {
    const { result, rerender } = renderHook(({ spend, ages }) => useRetireAgeRatesWorker({ ...DEF, annualSpend: spend }, ages), { initialProps: { spend: 40_000, ages: [60] } })
    finish([0.9])
    rerender({ spend: 50_000, ages: [60] })
    expect(result.current).toEqual({ rates: null, loading: true, error: null })
    finish([0.6])
    rerender({ spend: 50_000, ages: [60, 62] })
    expect(result.current.rates).toBeNull()
  })

  it('starts nothing while disabled, and reports a failure instead of loading for ever', async () => {
    const off = renderHook(() => useRetireAgeRatesWorker(DEF, [60], false))
    expect(off.result.current).toEqual({ rates: null, loading: false, error: null })
    expect(StubWorker.instances).toHaveLength(0)
    const on = renderHook(() => useRetireAgeRatesWorker(DEF, [60]))
    act(() => latest().onerror!({ message: 'boom' } as ErrorEvent))
    expect(on.result.current).toEqual({ rates: null, loading: false, error: 'boom' })
    StubWorker.ctorThrows = new Error('blocked')
    const blocked = renderHook(() => useRetireAgeRatesWorker(DEF, [61]))
    await waitFor(() => expect(blocked.result.current.error).toBe('blocked'))
  })
})
