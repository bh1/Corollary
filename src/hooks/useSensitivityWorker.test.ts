// @vitest-environment jsdom
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { renderHook, act, waitFor } from '@testing-library/react'
import { DEF } from '../state/defaults'
import { SENSITIVITY_DRIVER_IDS } from '../calc/sensitivity'
import type { SensitivityDriverOutcome, SensitivityMetric } from '../types/index'
import { useSensitivityWorker } from './useSensitivityWorker'
import { clearResultCache } from './resultCache'

class StubWorker {
  static instances: StubWorker[] = []
  static ctorThrows: Error | null = null
  static ctorThrowsAt: number | null = null
  onmessage: ((e: MessageEvent) => void) | null = null
  onerror: ((e: ErrorEvent) => void) | null = null
  onmessageerror: ((e: MessageEvent) => void) | null = null
  terminated = false
  posted: { kind: string; driverIds?: string[]; baseline?: number | null; metric?: string }[] = []
  constructor() {
    if (StubWorker.ctorThrows) throw StubWorker.ctorThrows
    if (StubWorker.ctorThrowsAt !== null && StubWorker.instances.length >= StubWorker.ctorThrowsAt) throw new Error('worker limit')
    StubWorker.instances.push(this)
  }
  postMessage(m: never) {
    this.posted.push(m)
  }
  terminate() {
    this.terminated = true
  }
}

const BASELINE = 0.9
const outcomeFor = (id: string): SensitivityDriverOutcome => ({
  id, label: id, status: 'row',
  row: { id, label: id, downLabel: 'd', upLabel: 'u', down: 0.8, up: 0.95, swing: 0.15 },
})

// The baseline worker answers first; the driver slices are spawned after it.
const answerBaseline = () => act(() => { StubWorker.instances[0].onmessage!({ data: { kind: 'baseline', baseline: BASELINE } } as MessageEvent) })
const slices = () => StubWorker.instances.slice(1)
const answerSlices = () => act(() => {
  slices().forEach(w => w.onmessage!({ data: { kind: 'drivers', outcomes: w.posted[0].driverIds!.map(outcomeFor) } } as MessageEvent)
  )
})
const finish = () => { answerBaseline(); answerSlices() }

describe('useSensitivityWorker', () => {
  beforeEach(() => {
    clearResultCache()
    StubWorker.instances = []
    StubWorker.ctorThrows = null
    StubWorker.ctorThrowsAt = null
    vi.stubGlobal('Worker', StubWorker)
  })
  afterEach(() => vi.unstubAllGlobals())

  it('measures the baseline first, then deals every driver to the slice workers exactly once', () => {
    const { result } = renderHook(() => useSensitivityWorker(DEF, 'successRate'))
    expect(result.current).toMatchObject({ loading: true, result: null, error: null })
    expect(StubWorker.instances).toHaveLength(1)
    expect(StubWorker.instances[0].posted[0]).toMatchObject({ kind: 'baseline', metric: 'successRate' })
    answerBaseline()
    expect(slices().length).toBeGreaterThan(1)
    expect(slices().every(w => w.posted[0].baseline === BASELINE)).toBe(true)
    expect(slices().flatMap(w => w.posted[0].driverIds!).sort()).toEqual([...SENSITIVITY_DRIVER_IDS].sort())
  })

  it('resolves once every slice has answered, merged and sorted into rows', () => {
    const { result } = renderHook(() => useSensitivityWorker(DEF, 'successRate'))
    answerBaseline()
    act(() => { slices()[0].onmessage!({ data: { kind: 'drivers', outcomes: slices()[0].posted[0].driverIds!.map(outcomeFor) } } as MessageEvent) })
    expect(result.current).toMatchObject({ loading: true, result: null })
    act(() => {
      slices().slice(1).forEach(w => w.onmessage!({ data: { kind: 'drivers', outcomes: w.posted[0].driverIds!.map(outcomeFor) } } as MessageEvent))
    })
    expect(result.current.loading).toBe(false)
    expect(result.current.result).toMatchObject({ metric: 'successRate', baseline: BASELINE })
    expect(result.current.result!.rows.map(r => r.id).sort()).toEqual([...SENSITIVITY_DRIVER_IDS].sort())
    expect(StubWorker.instances.every(w => w.terminated)).toBe(true)
  })

  it('serves identical inputs and metric from the cache without starting a worker', () => {
    const first = renderHook(() => useSensitivityWorker(DEF, 'successRate'))
    finish()
    const done = first.result.current.result
    first.unmount()
    StubWorker.instances = []
    const { result } = renderHook(() => useSensitivityWorker(DEF, 'successRate'))
    expect(result.current).toMatchObject({ loading: false, result: done, error: null })
    expect(StubWorker.instances).toHaveLength(0)
  })

  it('a metric change clears the old result and restarts; switching back hits the cache', () => {
    const { result, rerender } = renderHook(({ m }: { m: SensitivityMetric }) => useSensitivityWorker(DEF, m), { initialProps: { m: 'successRate' as SensitivityMetric } })
    finish()
    const first = result.current.result
    expect(first).not.toBeNull()
    StubWorker.instances = []
    rerender({ m: 'earliestAge' })
    expect(result.current).toMatchObject({ loading: true, result: null })
    expect(StubWorker.instances[0].posted[0]).toMatchObject({ kind: 'baseline', metric: 'earliestAge' })
    finish()
    expect(result.current.result?.metric).toBe('earliestAge')
    StubWorker.instances = []
    rerender({ m: 'successRate' })
    expect(result.current).toMatchObject({ loading: false, result: first })
    expect(StubWorker.instances).toHaveLength(0)
  })

  it('an inputs change stops the old workers and starts over', () => {
    const { result, rerender } = renderHook(({ age }) => useSensitivityWorker({ ...DEF, p1RetireAge: age }, 'successRate'), { initialProps: { age: 60 } })
    answerBaseline()
    const old = [...StubWorker.instances]
    rerender({ age: 61 })
    expect(result.current).toMatchObject({ loading: true, result: null })
    expect(old.every(w => w.terminated)).toBe(true)
  })

  it('does not restart for an equal-content inputs object', () => {
    const { rerender } = renderHook(({ i }) => useSensitivityWorker(i, 'successRate'), { initialProps: { i: { ...DEF } } })
    rerender({ i: { ...DEF } })
    expect(StubWorker.instances).toHaveLength(1)
  })

  it('one failing worker fails the group and stops the others', () => {
    const { result } = renderHook(() => useSensitivityWorker(DEF, 'successRate'))
    answerBaseline()
    act(() => slices()[1].onerror!({ message: 'boom' } as ErrorEvent))
    expect(result.current).toMatchObject({ loading: false, result: null, error: 'boom' })
    expect(StubWorker.instances.every(w => w.terminated)).toBe(true)
  })

  it('a constructor that throws part-way stops the workers already started', async () => {
    StubWorker.ctorThrowsAt = 2
    const { result } = renderHook(() => useSensitivityWorker(DEF, 'successRate'))
    answerBaseline()
    await waitFor(() => expect(result.current.loading).toBe(false))
    expect(result.current).toMatchObject({ result: null, error: 'worker limit' })
    expect(StubWorker.instances.every(w => w.terminated)).toBe(true)
  })

  it('surfaces a throwing constructor instead of spinning forever', async () => {
    StubWorker.ctorThrows = new Error('worker-src blocked')
    const { result } = renderHook(() => useSensitivityWorker(DEF, 'successRate'))
    await waitFor(() => expect(result.current.loading).toBe(false))
    expect(result.current).toMatchObject({ result: null, error: 'worker-src blocked' })
  })

  it('does no work, and starts no worker, while disabled', () => {
    const { result } = renderHook(() => useSensitivityWorker(DEF, 'successRate', false))
    expect(result.current).toMatchObject({ loading: false, result: null, error: null })
    expect(StubWorker.instances).toHaveLength(0)
  })

  it('two screens mounting the same inputs share one set of workers, which stop when the last leaves', () => {
    const a = renderHook(() => useSensitivityWorker(DEF, 'successRate'))
    const b = renderHook(() => useSensitivityWorker(DEF, 'successRate'))
    expect(StubWorker.instances).toHaveLength(1)
    a.unmount()
    expect(StubWorker.instances[0].terminated).toBe(false)
    b.unmount()
    expect(StubWorker.instances[0].terminated).toBe(true)
  })
})
