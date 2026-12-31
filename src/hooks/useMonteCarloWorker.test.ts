// @vitest-environment jsdom
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { renderHook, act, waitFor } from '@testing-library/react'
import { BASE } from '../calc/__fixtures__/baseInputs'
import { MC_CHUNKS } from '../constants/financial'
import { calcMonteCarlo, runMonteCarloChunk } from '../calc/montecarlo'
import { useMonteCarloWorker } from './useMonteCarloWorker'
import { clearResultCache } from './resultCache'

const STORAGE_KEY = 'corollary_result_cache'

class StubWorker {
  static instances: StubWorker[] = []
  static ctorThrows: Error | null = null
  static ctorThrowsAt: number | null = null
  static postThrows: Error | null = null
  onmessage: ((e: MessageEvent) => void) | null = null
  onerror: ((e: ErrorEvent) => void) | null = null
  onmessageerror: ((e: MessageEvent) => void) | null = null
  terminated = false
  constructor() {
    if (StubWorker.ctorThrows) throw StubWorker.ctorThrows
    if (StubWorker.ctorThrowsAt === StubWorker.instances.length) throw new Error('worker limit')
    StubWorker.instances.push(this)
  }
  posted: unknown[] = []
  postMessage(msg: unknown) {
    if (StubWorker.postThrows) throw StubWorker.postThrows
    this.posted.push(msg)
  }
  terminate() {
    this.terminated = true
  }
}

const live = () => StubWorker.instances.slice(-MC_CHUNKS)
const N = 100
const EXPECTED = calcMonteCarlo(BASE, N)!
const chunkReply = (c: number) => ({ data: runMonteCarloChunk(BASE, N, undefined, 'normal', c) }) as MessageEvent
const finish = () => act(() => live().forEach((w, c) => w.onmessage!(chunkReply(c))))

describe('useMonteCarloWorker', () => {
  beforeEach(() => {
    clearResultCache()
    localStorage.clear()
    StubWorker.instances = []
    StubWorker.ctorThrows = null
    StubWorker.ctorThrowsAt = null
    StubWorker.postThrows = null
    vi.stubGlobal('Worker', StubWorker)
  })
  afterEach(() => {
    vi.unstubAllGlobals()
    vi.unstubAllEnvs()
  })

  it('starts one worker per chunk and posts each its chunk index', () => {
    renderHook(() => useMonteCarloWorker(BASE, N, 7, 'historicalBlock'))
    expect(live()).toHaveLength(MC_CHUNKS)
    expect(live().map(w => (w.posted[0] as { chunk: number }).chunk)).toEqual([0, 1, 2, 3])
    expect(live()[0].posted[0]).toMatchObject({ n: N, seed: 7, mode: 'historicalBlock' })
  })

  it('merges the chunks into the same result as the in-process run', () => {
    const { result } = renderHook(() => useMonteCarloWorker(BASE, N))
    expect(result.current).toMatchObject({ loading: true, result: null, error: null })
    finish()
    expect(result.current).toMatchObject({ loading: false, error: null })
    expect(result.current.result).toEqual(EXPECTED)
  })

  it('waits for every chunk before resolving', () => {
    const { result } = renderHook(() => useMonteCarloWorker(BASE, N))
    act(() => live()[0].onmessage!(chunkReply(0)))
    act(() => live()[1].onmessage!(chunkReply(1)))
    expect(result.current).toMatchObject({ loading: true, result: null })
  })

  it('serves identical inputs from the cache without starting a worker', () => {
    const first = renderHook(() => useMonteCarloWorker(BASE, N))
    finish()
    first.unmount()
    StubWorker.instances = []
    const { result } = renderHook(() => useMonteCarloWorker(BASE, N))
    expect(result.current).toMatchObject({ loading: false, error: null })
    expect(result.current.result).toEqual(EXPECTED)
    expect(StubWorker.instances).toHaveLength(0)
  })

  it('persists the summary without rows and rebuilds the rows on a later launch', () => {
    vi.stubEnv('DEV', false)
    const first = renderHook(() => useMonteCarloWorker(BASE, N))
    finish()
    first.unmount()
    const saved = localStorage.getItem(STORAGE_KEY)!
    expect(saved).toContain('"successRate"')
    expect(saved).not.toContain('"p1age"')
    clearResultCache()
    localStorage.setItem(STORAGE_KEY, saved)
    StubWorker.instances = []
    const { result } = renderHook(() => useMonteCarloWorker(BASE, N))
    expect(result.current.result).toEqual(EXPECTED)
    expect(StubWorker.instances).toHaveLength(0)
  })

  it('a cache hit after the inputs change swaps the result without a worker', () => {
    const { result, rerender } = renderHook(({ age }) => useMonteCarloWorker({ ...BASE, p1RetireAge: age }, N), { initialProps: { age: 60 } })
    finish()
    rerender({ age: 61 })
    expect(result.current.loading).toBe(true)
    expect(live().every(w => !w.terminated)).toBe(true)
    const made = StubWorker.instances.length
    rerender({ age: 60 })
    expect(result.current.loading).toBe(false)
    expect(StubWorker.instances).toHaveLength(made)
  })

  it('never returns the previous result for changed inputs or a changed mode, not even for one render', () => {
    const seen: { age: number; mode: string; rate: number | undefined; loading: boolean }[] = []
    const { rerender } = renderHook(({ age, mode }: { age: number; mode: 'normal' | 'historicalBlock' }) => {
      const r = useMonteCarloWorker({ ...BASE, p1RetireAge: age }, N, undefined, mode)
      seen.push({ age, mode, rate: r.result?.successRate, loading: r.loading })
    }, { initialProps: { age: 60, mode: 'normal' } })
    finish()
    seen.length = 0
    rerender({ age: 61, mode: 'normal' })
    rerender({ age: 60, mode: 'historicalBlock' })
    expect(seen.length).toBeGreaterThan(1)
    for (const s of seen) expect(s).toMatchObject({ rate: undefined, loading: true })
    // Back to inputs already run: shown at once, with no loading render to flicker.
    seen.length = 0
    rerender({ age: 60, mode: 'normal' })
    for (const s of seen) expect(s).toMatchObject({ rate: EXPECTED.successRate, loading: false })
  })

  it('a null chunk set resolves to no result', () => {
    const { result } = renderHook(() => useMonteCarloWorker({ ...BASE, p1RetireAge: 200 }, N))
    act(() => live().forEach(w => w.onmessage!({ data: null } as MessageEvent)))
    expect(result.current).toMatchObject({ loading: false, result: null, error: null })
  })

  it('worker.onerror stops the spinner, clears the result, terminates the group and surfaces the message', () => {
    const { result } = renderHook(() => useMonteCarloWorker(BASE, N))
    act(() => live()[2].onerror!({ message: 'boom' } as ErrorEvent))
    expect(result.current).toMatchObject({ loading: false, result: null, error: 'boom' })
    expect(live().every(w => w.terminated)).toBe(true)
  })

  it('worker.onerror with no message still reports something', () => {
    const { result } = renderHook(() => useMonteCarloWorker(BASE, N))
    act(() => live()[0].onerror!({ message: '' } as ErrorEvent))
    expect(result.current.loading).toBe(false)
    expect(result.current.error).toMatch(/worker/i)
  })

  it('worker.onmessageerror is an error too', () => {
    const { result } = renderHook(() => useMonteCarloWorker(BASE, N))
    act(() => live()[0].onmessageerror!({} as MessageEvent))
    expect(result.current).toMatchObject({ loading: false, result: null })
    expect(result.current.error).toBeTruthy()
  })

  it('a constructor that throws (e.g. CSP worker-src) becomes an error, not a spinner', async () => {
    StubWorker.ctorThrows = new Error('worker-src blocked')
    const { result } = renderHook(() => useMonteCarloWorker(BASE, N))
    await waitFor(() => expect(result.current.loading).toBe(false))
    expect(result.current).toMatchObject({ result: null, error: 'worker-src blocked' })
  })

  it('a constructor that throws part-way terminates the workers already started', async () => {
    StubWorker.ctorThrowsAt = 2
    const { result } = renderHook(() => useMonteCarloWorker(BASE, N))
    await waitFor(() => expect(result.current.loading).toBe(false))
    expect(result.current.error).toBe('worker limit')
    expect(StubWorker.instances).toHaveLength(2)
    expect(StubWorker.instances.every(w => w.terminated)).toBe(true)
  })

  it('a postMessage that throws terminates the workers and reports the error', async () => {
    StubWorker.postThrows = new Error('could not clone')
    const { result } = renderHook(() => useMonteCarloWorker(BASE, N))
    await waitFor(() => expect(result.current.loading).toBe(false))
    expect(result.current.error).toBe('could not clone')
    expect(StubWorker.instances.every(w => w.terminated)).toBe(true)
  })

  it('clears the error and starts fresh when the inputs change', () => {
    const { result, rerender } = renderHook(({ n }) => useMonteCarloWorker(BASE, n), { initialProps: { n: N } })
    act(() => live()[0].onerror!({ message: 'boom' } as ErrorEvent))
    expect(result.current.error).toBe('boom')
    rerender({ n: 200 })
    expect(result.current).toMatchObject({ loading: true, error: null })
    expect(StubWorker.instances).toHaveLength(MC_CHUNKS * 2)
    expect(StubWorker.instances.slice(0, MC_CHUNKS).every(w => w.terminated)).toBe(true)
  })

  it('does not restart for an equal-content inputs object', () => {
    const { rerender } = renderHook(({ i }) => useMonteCarloWorker(i, N), { initialProps: { i: { ...BASE } } })
    rerender({ i: { ...BASE } })
    expect(StubWorker.instances).toHaveLength(MC_CHUNKS)
  })

  it('two screens mounting the same inputs share one set of workers, and both get the result', () => {
    const a = renderHook(() => useMonteCarloWorker(BASE, N))
    const b = renderHook(() => useMonteCarloWorker(BASE, N))
    expect(StubWorker.instances).toHaveLength(MC_CHUNKS)
    finish()
    expect(a.result.current.result).toEqual(EXPECTED)
    expect(b.result.current.result).toEqual(EXPECTED)
  })

  it('one of two screens leaving keeps the shared run going; the last one leaving stops it', () => {
    const a = renderHook(() => useMonteCarloWorker(BASE, N))
    const b = renderHook(() => useMonteCarloWorker(BASE, N))
    a.unmount()
    expect(live().every(w => !w.terminated)).toBe(true)
    b.unmount()
    expect(live().every(w => w.terminated)).toBe(true)
  })

  it('a worker error reaches both screens', () => {
    const a = renderHook(() => useMonteCarloWorker(BASE, N))
    const b = renderHook(() => useMonteCarloWorker(BASE, N))
    act(() => live()[1].onerror!({ message: 'boom' } as ErrorEvent))
    expect(a.result.current.error).toBe('boom')
    expect(b.result.current.error).toBe('boom')
  })

  it('starts nothing while disabled, but shows a result already found, and picks up one found meanwhile', () => {
    const off = renderHook(({ on }) => useMonteCarloWorker(BASE, N, undefined, 'normal', on), { initialProps: { on: false } })
    expect(StubWorker.instances).toHaveLength(0)
    expect(off.result.current).toMatchObject({ loading: true, result: null })
    renderHook(() => useMonteCarloWorker(BASE, N))
    finish()
    off.rerender({ on: true })
    expect(off.result.current.result).toEqual(EXPECTED)
    off.rerender({ on: false })
    expect(off.result.current.result).toEqual(EXPECTED)
    expect(StubWorker.instances).toHaveLength(MC_CHUNKS)
  })
})
