// @vitest-environment jsdom
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { renderHook, act, waitFor } from '@testing-library/react'
import { DEF } from '../state/defaults'
import type { EarliestFireResult, SpectrumEarliestFire } from '../types/index'
import { useSpectrumFireWorker } from './useSpectrumFireWorker'
import { clearResultCache } from './resultCache'

class StubWorker {
  static instances: StubWorker[] = []
  static ctorThrows: Error | null = null
  static ctorThrowsAt: number | null = null
  onmessage: ((e: MessageEvent) => void) | null = null
  onerror: ((e: ErrorEvent) => void) | null = null
  onmessageerror: ((e: MessageEvent) => void) | null = null
  terminated = false
  posted: unknown[] = []
  constructor() {
    if (StubWorker.ctorThrows) throw StubWorker.ctorThrows
    if (StubWorker.ctorThrowsAt !== null && StubWorker.instances.length >= StubWorker.ctorThrowsAt) throw new Error('worker limit')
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
const tier = (age: number): EarliestFireResult => ({ age, successRate: 0.889, rateBefore: 0.841, plannedRate: 0.971, iterations: 10000, threshold: 0.85 })
const RESULT: SpectrumEarliestFire = { lean: tier(55), barista: tier(57), chubby: tier(62), fat: tier(65) }
const TIERS = ['lean', 'barista', 'chubby', 'fat'] as const
const live = () => StubWorker.instances.slice(-4)
const finish = (r: SpectrumEarliestFire) =>
  act(() => { live().forEach((w, i) => w.onmessage!({ data: r[TIERS[i]] } as MessageEvent)) })

describe('useSpectrumFireWorker', () => {
  beforeEach(() => {
    clearResultCache()
    StubWorker.instances = []
    StubWorker.ctorThrows = null
    StubWorker.ctorThrowsAt = null
    vi.stubGlobal('Worker', StubWorker)
  })
  afterEach(() => vi.unstubAllGlobals())

  it('serves identical inputs from the cache without starting a worker', () => {
    const first = renderHook(() => useSpectrumFireWorker(DEF))
    finish(RESULT)
    first.unmount()
    StubWorker.instances = []
    const { result } = renderHook(() => useSpectrumFireWorker(DEF))
    expect(result.current).toMatchObject({ loading: false, result: RESULT, error: null })
    expect(StubWorker.instances).toHaveLength(0)
  })

  it('a cache hit after the inputs change swaps the result without a worker', () => {
    const { result, rerender } = renderHook(({ age }) => useSpectrumFireWorker({ ...DEF, p1RetireAge: age }), { initialProps: { age: 60 } })
    finish(RESULT)
    rerender({ age: 61 })
    expect(result.current.loading).toBe(true)
    finish({ ...RESULT })
    const made = StubWorker.instances.length
    rerender({ age: 60 })
    expect(result.current).toMatchObject({ loading: false, result: RESULT })
    expect(StubWorker.instances).toHaveLength(made)
  })

  it('posts the inputs and resolves the result', () => {
    const { result } = renderHook(() => useSpectrumFireWorker(DEF))
    expect(result.current).toMatchObject({ loading: true, result: null, error: null })
    expect(StubWorker.instances.map(w => w.posted)).toEqual(TIERS.map(t => [{ inputs: DEF, tier: t, mode: 'normal' }]))
    finish(RESULT)
    expect(result.current).toMatchObject({ loading: false, result: RESULT, error: null })
  })

  it('runs the four tiers in parallel and waits for all of them', () => {
    const { result } = renderHook(() => useSpectrumFireWorker(DEF))
    expect(StubWorker.instances).toHaveLength(4)
    act(() => { live()[2].onmessage!({ data: RESULT.chubby } as MessageEvent) })
    act(() => { live()[0].onmessage!({ data: RESULT.lean } as MessageEvent) })
    act(() => { live()[3].onmessage!({ data: RESULT.fat } as MessageEvent) })
    expect(result.current).toMatchObject({ loading: true, result: null })
    act(() => { live()[1].onmessage!({ data: RESULT.barista } as MessageEvent) })
    expect(result.current).toMatchObject({ loading: false, result: RESULT, error: null })
  })

  it('one failing tier fails the group and stops the other workers', () => {
    const { result } = renderHook(() => useSpectrumFireWorker(DEF))
    act(() => { live()[0].onmessage!({ data: RESULT.lean } as MessageEvent) })
    act(() => live()[2].onerror!({ message: 'boom' } as ErrorEvent))
    expect(result.current).toMatchObject({ loading: false, result: null, error: 'boom' })
    expect(live().every(w => w.terminated)).toBe(true)
  })

  it('a constructor that throws part-way stops the workers already started', async () => {
    StubWorker.ctorThrowsAt = 2
    const { result } = renderHook(() => useSpectrumFireWorker(DEF))
    await waitFor(() => expect(result.current.loading).toBe(false))
    expect(result.current).toMatchObject({ result: null, error: 'worker limit' })
    expect(StubWorker.instances).toHaveLength(2)
    expect(StubWorker.instances.every(w => w.terminated)).toBe(true)
  })

  it('does no work, and starts no worker, while disabled', () => {
    const { result } = renderHook(() => useSpectrumFireWorker(DEF, false))
    expect(result.current).toMatchObject({ loading: false, result: null, error: null })
    expect(StubWorker.instances).toHaveLength(0)
  })

  it('clears the old result and restarts when it is enabled or the inputs change', () => {
    const { result, rerender } = renderHook(({ on, age }) => useSpectrumFireWorker({ ...DEF, p1RetireAge: age }, on), { initialProps: { on: true, age: 60 } })
    finish(RESULT)
    expect(result.current.result).toEqual(RESULT)
    rerender({ on: true, age: 61 })
    expect(result.current).toMatchObject({ loading: true, result: null })
    expect(StubWorker.instances.slice(0, 4).every(w => w.terminated)).toBe(true)
    rerender({ on: false, age: 61 })
    expect(result.current).toMatchObject({ loading: false, result: null })
    expect(live().every(w => w.terminated)).toBe(true)
  })

  it('does not restart for an equal-content inputs object', () => {
    const { rerender } = renderHook(({ i }) => useSpectrumFireWorker(i), { initialProps: { i: { ...DEF } } })
    rerender({ i: { ...DEF } })
    expect(StubWorker.instances).toHaveLength(4)
  })

  it('surfaces worker errors and a throwing constructor instead of spinning forever', async () => {
    const { result } = renderHook(() => useSpectrumFireWorker(DEF))
    act(() => latest().onerror!({ message: 'boom' } as ErrorEvent))
    expect(result.current).toMatchObject({ loading: false, result: null, error: 'boom' })

    StubWorker.ctorThrows = new Error('worker-src blocked')
    const second = renderHook(() => useSpectrumFireWorker(DEF))
    await waitFor(() => expect(second.result.current.loading).toBe(false))
    expect(second.result.current).toMatchObject({ result: null, error: 'worker-src blocked' })
  })

  it('two screens mounting the same inputs share one set of workers', () => {
    const a = renderHook(() => useSpectrumFireWorker(DEF))
    const b = renderHook(() => useSpectrumFireWorker(DEF))
    expect(StubWorker.instances).toHaveLength(4)
    finish(RESULT)
    expect(a.result.current.result).toEqual(RESULT)
    expect(b.result.current.result).toEqual(RESULT)
  })

  it('the shared workers stop only when the last screen leaves', () => {
    const a = renderHook(() => useSpectrumFireWorker(DEF))
    const b = renderHook(() => useSpectrumFireWorker(DEF))
    a.unmount()
    expect(live().every(w => !w.terminated)).toBe(true)
    b.unmount()
    expect(live().every(w => w.terminated)).toBe(true)
  })
})

