// @vitest-environment jsdom
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { renderHook, act } from '@testing-library/react'
import { DEF } from '../state/defaults'
import type { Attribution } from '../calc/attribution'
import { useAttributionWorker } from './useAttributionWorker'
import { clearResultCache } from './resultCache'

class StubWorker {
  static instances: StubWorker[] = []
  onmessage: ((e: MessageEvent) => void) | null = null
  onerror: ((e: ErrorEvent) => void) | null = null
  onmessageerror: ((e: MessageEvent) => void) | null = null
  terminated = false
  posted: unknown[] = []
  constructor() { StubWorker.instances.push(this) }
  postMessage(m: unknown) { this.posted.push(m) }
  terminate() { this.terminated = true }
}

const A = DEF
const B = { ...DEF, annualSpend: DEF.annualSpend + 10000 }
const RESULT: Attribution = { base: 1, target: 2, total: 1, contributions: [], method: 'exact', interacts: false, evaluations: 2 }
const send = (w: StubWorker, data: unknown) => act(() => { w.onmessage!({ data } as MessageEvent) })

describe('useAttributionWorker', () => {
  beforeEach(() => {
    clearResultCache()
    StubWorker.instances = []
    vi.stubGlobal('Worker', StubWorker)
  })
  afterEach(() => vi.unstubAllGlobals())

  it('posts both plans once, reports progress, then the result, and stops the worker', () => {
    const { result } = renderHook(() => useAttributionWorker(A, B, 'portfolioAt90'))
    expect(result.current).toMatchObject({ loading: true, result: null, progress: null })
    const w = StubWorker.instances[0]!
    expect(w.posted).toEqual([{ a: A, b: B, metric: 'portfolioAt90', mode: 'normal' }])
    send(w, { kind: 'progress', done: 32, total: 128 })
    expect(result.current.progress).toBe(0.25)
    send(w, { kind: 'result', attribution: RESULT })
    expect(result.current).toMatchObject({ loading: false, result: RESULT, progress: null, error: null })
    expect(w.terminated).toBe(true)
  })

  it('serves a repeat from the cache without a worker', () => {
    const first = renderHook(() => useAttributionWorker(A, B, 'portfolioAt90'))
    send(StubWorker.instances[0]!, { kind: 'result', attribution: RESULT })
    first.unmount()
    const again = renderHook(() => useAttributionWorker({ ...A }, { ...B }, 'portfolioAt90'))
    expect(again.result.current).toMatchObject({ loading: false, result: RESULT })
    expect(StubWorker.instances).toHaveLength(1)
  })

  it('a worker error surfaces as an error, not a partial result', () => {
    const { result } = renderHook(() => useAttributionWorker(A, B, 'lifetimeTax'))
    act(() => { StubWorker.instances[0]!.onerror!({ message: 'boom' } as ErrorEvent) })
    expect(result.current).toMatchObject({ loading: false, result: null, error: 'boom' })
  })

  it('does nothing while disabled or with a plan missing, and stops the run on unmount', () => {
    renderHook(() => useAttributionWorker(A, null, 'portfolioAt90'))
    renderHook(() => useAttributionWorker(A, B, 'portfolioAt90', 'normal', false))
    expect(StubWorker.instances).toHaveLength(0)
    const live = renderHook(() => useAttributionWorker(A, B, 'successRate', 'historicalBlock'))
    live.unmount()
    expect(StubWorker.instances[0]!.terminated).toBe(true)
  })
})
