// @vitest-environment jsdom
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { renderHook, act, waitFor } from '@testing-library/react'
import { DEF } from '../state/defaults'
import type { EarliestFireResult } from '../types/index'
import { useEarliestFireWorker } from './useEarliestFireWorker'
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
  postMessage(m: unknown) {
    this.posted.push(m)
  }
  terminate() {
    this.terminated = true
  }
}

const latest = () => StubWorker.instances[StubWorker.instances.length - 1]
const RESULT: EarliestFireResult = { age: 59, successRate: 0.889, rateBefore: 0.841, plannedRate: 0.971, iterations: 10000, threshold: 0.85 }

describe('useEarliestFireWorker', () => {
  beforeEach(() => {
    clearResultCache()
    StubWorker.instances = []
    StubWorker.ctorThrows = null
    vi.stubGlobal('Worker', StubWorker)
  })
  afterEach(() => vi.unstubAllGlobals())

  it('serves identical inputs from the cache without starting a worker', () => {
    const first = renderHook(() => useEarliestFireWorker(DEF))
    act(() => latest().onmessage!({ data: RESULT } as MessageEvent))
    first.unmount()
    StubWorker.instances = []
    const { result } = renderHook(() => useEarliestFireWorker(DEF))
    expect(result.current).toMatchObject({ loading: false, result: RESULT, error: null })
    expect(StubWorker.instances).toHaveLength(0)
  })

  it('a cache hit after the inputs change swaps the result without a worker', () => {
    const { result, rerender } = renderHook(({ age }) => useEarliestFireWorker({ ...DEF, p1RetireAge: age }), { initialProps: { age: 60 } })
    act(() => latest().onmessage!({ data: RESULT } as MessageEvent))
    rerender({ age: 61 })
    expect(result.current.loading).toBe(true)
    act(() => latest().onmessage!({ data: { ...RESULT } } as MessageEvent))
    const made = StubWorker.instances.length
    rerender({ age: 60 })
    expect(result.current).toMatchObject({ loading: false, result: RESULT })
    expect(StubWorker.instances).toHaveLength(made)
  })

  it('posts the inputs and resolves the result', () => {
    const { result } = renderHook(() => useEarliestFireWorker(DEF))
    expect(result.current).toMatchObject({ loading: true, result: null, error: null })
    expect(latest().posted).toEqual([{ inputs: DEF, mode: 'normal' }])
    act(() => latest().onmessage!({ data: RESULT } as MessageEvent))
    expect(result.current).toMatchObject({ loading: false, result: RESULT, error: null })
  })

  it('does no work, and starts no worker, while disabled', () => {
    const { result } = renderHook(() => useEarliestFireWorker(DEF, false))
    expect(result.current).toMatchObject({ loading: false, result: null, error: null })
    expect(StubWorker.instances).toHaveLength(0)
  })

  it('returns an age already found while disabled, and picks up one found meanwhile without a second search', () => {
    const off = renderHook(({ on }) => useEarliestFireWorker(DEF, on), { initialProps: { on: false } })
    renderHook(() => useEarliestFireWorker(DEF))
    act(() => latest().onmessage!({ data: RESULT } as MessageEvent))
    off.rerender({ on: true })
    expect(off.result.current).toMatchObject({ loading: false, result: RESULT })
    off.rerender({ on: false })
    expect(off.result.current).toMatchObject({ loading: false, result: RESULT })
    expect(StubWorker.instances).toHaveLength(1)
  })

  it('clears the old result and restarts when it is enabled or the inputs change', () => {
    const { result, rerender } = renderHook(({ on, age }) => useEarliestFireWorker({ ...DEF, p1RetireAge: age }, on), { initialProps: { on: true, age: 60 } })
    act(() => latest().onmessage!({ data: RESULT } as MessageEvent))
    expect(result.current.result).toBe(RESULT)
    rerender({ on: true, age: 61 })
    expect(result.current).toMatchObject({ loading: true, result: null })
    expect(StubWorker.instances[0].terminated).toBe(true)
    rerender({ on: false, age: 61 })
    expect(result.current).toMatchObject({ loading: false, result: null })
    expect(latest().terminated).toBe(true)
  })

  it('does not restart for an equal-content inputs object', () => {
    const { rerender } = renderHook(({ i }) => useEarliestFireWorker(i), { initialProps: { i: { ...DEF } } })
    rerender({ i: { ...DEF } })
    expect(StubWorker.instances).toHaveLength(1)
  })

  it('surfaces worker errors and a throwing constructor instead of spinning forever', async () => {
    const { result } = renderHook(() => useEarliestFireWorker(DEF))
    act(() => latest().onerror!({ message: 'boom' } as ErrorEvent))
    expect(result.current).toMatchObject({ loading: false, result: null, error: 'boom' })

    StubWorker.ctorThrows = new Error('worker-src blocked')
    const second = renderHook(() => useEarliestFireWorker(DEF))
    await waitFor(() => expect(second.result.current.loading).toBe(false))
    expect(second.result.current).toMatchObject({ result: null, error: 'worker-src blocked' })
  })

  it('two screens mounting the same inputs share one worker', () => {
    const a = renderHook(() => useEarliestFireWorker(DEF))
    const b = renderHook(() => useEarliestFireWorker(DEF))
    expect(StubWorker.instances).toHaveLength(1)
    act(() => latest().onmessage!({ data: RESULT } as MessageEvent))
    expect(a.result.current.result).toEqual(RESULT)
    expect(b.result.current.result).toEqual(RESULT)
    expect(latest().terminated).toBe(true)
  })

  it('the shared worker stops only when the last screen leaves', () => {
    const a = renderHook(() => useEarliestFireWorker(DEF))
    const b = renderHook(() => useEarliestFireWorker(DEF))
    a.unmount()
    expect(latest().terminated).toBe(false)
    b.unmount()
    expect(latest().terminated).toBe(true)
  })

  it('runs a historical search separately from the assumed one and sends the mode to the worker', () => {
    const assumed = renderHook(() => useEarliestFireWorker(DEF))
    act(() => latest().onmessage!({ data: RESULT } as MessageEvent))
    const histResult: EarliestFireResult = { ...RESULT, age: 52 }
    const hist = renderHook(() => useEarliestFireWorker(DEF, true, 'historicalBlock'))
    expect(hist.result.current).toMatchObject({ loading: true, result: null })
    expect(latest().posted).toEqual([{ inputs: DEF, mode: 'historicalBlock' }])
    act(() => latest().onmessage!({ data: histResult } as MessageEvent))
    expect(hist.result.current.result).toEqual(histResult)
    expect(assumed.result.current.result).toEqual(RESULT)
  })
})
