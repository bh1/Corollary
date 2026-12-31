// @vitest-environment jsdom
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { renderHook, act } from '@testing-library/react'
import { DEF } from '../state/defaults'
import type { Explanation, OptimizeResult } from '../calc/engine'
import type { FireInputs } from '../types/index'
import { withDerivedTaxRates } from '../calc/tax'
import { setReturnModel } from '../state/returnModel'
import { useInputsStore } from '../state/store'
import { optimizerHelpers, resetOptimizerRuns, useOptimizerWorker } from './useOptimizerWorker'
import { clearResultCache } from './resultCache'

class StubWorker {
  static instances: StubWorker[] = []
  static ctorThrows: Error | null = null
  /** Workers that may start before the constructor throws. */
  static limit = Infinity
  onmessage: ((e: MessageEvent) => void) | null = null
  onerror: ((e: ErrorEvent) => void) | null = null
  onmessageerror: ((e: MessageEvent) => void) | null = null
  terminated = false
  posted: { kind?: string; objective?: string; threshold?: number; mode?: string; engineVersion?: string; helpers?: unknown[] }[] = []
  constructor() {
    if (StubWorker.ctorThrows) throw StubWorker.ctorThrows
    if (StubWorker.instances.length >= StubWorker.limit) throw new Error('no more workers')
    StubWorker.instances.push(this)
  }
  postMessage(m: never) { this.posted.push(m) }
  terminate() { this.terminated = true }
}

const RESULT = { objective: 'spend', beatsCurrent: true } as unknown as OptimizeResult
const EXPLANATION = { changes: ['p1SS'], effects: null, robustness: null } as unknown as Explanation
const send = (w: StubWorker, data: unknown) => act(() => { w.onmessage!({ data } as MessageEvent) })
const HALFWAY = { stage: 'confirming', share: 0.5, count: 3, age: 58 }
const running = () => StubWorker.instances.filter(w => !w.terminated)
const cores = (n: number) => vi.stubGlobal('navigator', { ...navigator, hardwareConcurrency: n })
const finish = (w: StubWorker) => send(w, { kind: 'done', result: RESULT, explanation: EXPLANATION })

describe('useOptimizerWorker', () => {
  const plan = { ...DEF, annualSpend: 70000 } as FireInputs
  beforeEach(() => {
    clearResultCache()
    resetOptimizerRuns()
    StubWorker.instances = []
    StubWorker.ctorThrows = null
    StubWorker.limit = Infinity
    cores(1)
    vi.stubGlobal('Worker', StubWorker)
  })
  afterEach(() => vi.unstubAllGlobals())

  it('starts nothing until run(), then reports progress and the result', () => {
    const { result } = renderHook(() => useOptimizerWorker(plan, 'spend', 0.85, 'normal'))
    expect(result.current).toMatchObject({ status: 'idle', outcome: null, stale: false, error: null })
    expect(StubWorker.instances).toHaveLength(0)
    act(() => result.current.run())
    expect(result.current.status).toBe('running')
    expect(StubWorker.instances).toHaveLength(1)
    expect(StubWorker.instances[0].posted[0]).toMatchObject({ objective: 'spend', threshold: 0.85, mode: 'normal' })
    expect(typeof StubWorker.instances[0].posted[0].engineVersion).toBe('string')
    // A second press while running starts nothing new.
    act(() => result.current.run())
    expect(StubWorker.instances).toHaveLength(1)
    send(StubWorker.instances[0], { kind: 'progress', ...HALFWAY })
    expect(result.current.progress).toEqual(HALFWAY)
    // The bar never goes back.
    send(StubWorker.instances[0], { kind: 'progress', ...HALFWAY, share: 0.4 })
    expect(result.current.progress).toEqual(HALFWAY)
    finish(StubWorker.instances[0])
    expect(result.current).toMatchObject({ status: 'done', progress: null, stale: false })
    expect(result.current.outcome?.result).toBe(RESULT)
    expect(StubWorker.instances[0].terminated).toBe(true)
  })

  it('serves a finished run from the cache, and marks it stale (never re-running) once the inputs change', () => {
    const first = renderHook(() => useOptimizerWorker(plan, 'spend', 0.85, 'normal'))
    act(() => first.result.current.run())
    finish(StubWorker.instances[0])
    first.unmount()
    const again = renderHook(({ I }) => useOptimizerWorker(I, 'spend', 0.85, 'normal'), { initialProps: { I: plan } })
    expect(again.result.current).toMatchObject({ status: 'done', stale: false })
    again.rerender({ I: { ...plan, annualSpend: 60000 } })
    expect(again.result.current.outcome?.result).toBe(RESULT)
    expect(again.result.current).toMatchObject({ status: 'idle', stale: true })
    expect(StubWorker.instances).toHaveLength(1)
    // Back to the inputs it was run on: fresh again.
    again.rerender({ I: plan })
    expect(again.result.current).toMatchObject({ status: 'done', stale: false })
  })

  it('a change of inputs stops a run in progress; leaving the tab does not', () => {
    const view = renderHook(({ I }) => useOptimizerWorker(I, 'spend', 0.85, 'normal'), { initialProps: { I: plan } })
    act(() => view.result.current.run())
    view.unmount()
    expect(StubWorker.instances[0].terminated).toBe(false)
    const back = renderHook(({ I }) => useOptimizerWorker(I, 'spend', 0.85, 'normal'), { initialProps: { I: plan } })
    expect(back.result.current.status).toBe('running')
    back.rerender({ I: { ...plan, annualSpend: 60000 } })
    expect(StubWorker.instances[0].terminated).toBe(true)
    expect(back.result.current.status).toBe('idle')
  })

  it('a run whose inputs changed while the tab was closed stops when the tab comes back', () => {
    const view = renderHook(() => useOptimizerWorker(plan, 'spend', 0.85, 'normal'))
    act(() => view.result.current.run())
    view.unmount()
    const back = renderHook(() => useOptimizerWorker({ ...plan, annualSpend: 60000 }, 'spend', 0.85, 'normal'))
    expect(StubWorker.instances[0].terminated).toBe(true)
    act(() => back.result.current.run())
    expect(StubWorker.instances).toHaveLength(2)
    expect(StubWorker.instances[1].terminated).toBe(false)
  })

  it('a finished run reaches a tab that came back while it ran', () => {
    const view = renderHook(() => useOptimizerWorker(plan, 'spend', 0.85, 'normal'))
    act(() => view.result.current.run())
    view.unmount()
    const back = renderHook(() => useOptimizerWorker(plan, 'spend', 0.85, 'normal'))
    finish(StubWorker.instances[0])
    expect(back.result.current).toMatchObject({ status: 'done', stale: false })
  })

  it('Cancel stops the run; a worker error or a worker that cannot start is reported', () => {
    const { result } = renderHook(() => useOptimizerWorker(plan, 'legacy', 0.85, 'normal'))
    act(() => result.current.run())
    act(() => result.current.cancel())
    expect(StubWorker.instances[0].terminated).toBe(true)
    expect(result.current.status).toBe('idle')
    act(() => result.current.run())
    act(() => { StubWorker.instances[1].onerror!({ message: 'boom' } as ErrorEvent) })
    expect(result.current).toMatchObject({ status: 'error', error: 'boom' })
    StubWorker.ctorThrows = new Error('no workers')
    act(() => result.current.run())
    expect(result.current).toMatchObject({ status: 'error', error: 'no workers' })
  })

  it('each goal, target and Returns mode is its own run', () => {
    const view = renderHook(({ o, t }) => useOptimizerWorker(plan, o, t, 'normal'), { initialProps: { o: 'spend' as const, t: 0.85 } })
    act(() => view.result.current.run())
    finish(StubWorker.instances[0])
    view.rerender({ o: 'spend', t: 0.9 })
    expect(view.result.current).toMatchObject({ status: 'idle', outcome: null })
  })

  it('coming back to a run in progress shows how far it is, not an empty bar', () => {
    const view = renderHook(() => useOptimizerWorker(plan, 'spend', 0.85, 'normal'))
    act(() => view.result.current.run())
    send(StubWorker.instances[0], { kind: 'progress', ...HALFWAY })
    view.unmount()
    expect(renderHook(() => useOptimizerWorker(plan, 'spend', 0.85, 'normal')).result.current.progress).toEqual(HALFWAY)
  })

  describe('sharing the work', () => {
    it('uses a helper per spare core, up to 6, and none on a machine without two to spare', () => {
      expect([undefined, 1, 2, 3, 4, 8, 32].map(optimizerHelpers)).toEqual([0, 0, 0, 2, 3, 6, 6])
    })

    it('one worker runs the search with a port to each helper, and none is left when it finishes, fails or is cancelled', () => {
      cores(5)
      const { result } = renderHook(() => useOptimizerWorker(plan, 'spend', 0.85, 'normal'))
      const ends: ((lead: StubWorker) => void)[] = [
        finish,
        lead => { act(() => { lead.onerror!({ message: 'boom' } as ErrorEvent) }) },
        lead => send(lead, { kind: 'failed', message: 'boom' }),
        lead => { act(() => { lead.onmessageerror!({} as MessageEvent) }) },
        () => act(() => result.current.cancel()),
      ]
      for (const end of ends) {
        StubWorker.instances = []
        act(() => result.current.run())
        const [lead, ...helpers] = StubWorker.instances
        expect(helpers.map(h => h.posted[0].kind)).toEqual(['help', 'help', 'help', 'help'])
        expect(lead.posted[0]).toMatchObject({ kind: 'run' })
        expect(lead.posted[0].helpers).toHaveLength(4)
        end(lead)
        expect(result.current.status).not.toBe('running')
        expect(running()).toHaveLength(0)
        clearResultCache()
      }
    })

    it('falls back to one worker when helpers cannot start', () => {
      cores(5)
      StubWorker.limit = 3
      const { result } = renderHook(() => useOptimizerWorker(plan, 'spend', 0.85, 'normal'))
      // The first three start, the fourth throws; the retry is allowed one more.
      const start = StubWorker.prototype.terminate
      const spy = vi.spyOn(StubWorker.prototype, 'terminate').mockImplementation(function (this: StubWorker) { StubWorker.limit = 4; start.call(this) })
      act(() => result.current.run())
      spy.mockRestore()
      expect(result.current).toMatchObject({ status: 'running', error: null })
      expect(running()).toHaveLength(1)
      expect(running()[0].posted[0]).toMatchObject({ kind: 'run', helpers: [] })
      finish(running()[0])
      expect(result.current.status).toBe('done')
      expect(running()).toHaveLength(0)
    })

    it('starts again on one worker when a helper breaks, once, and not after the run has ended', () => {
      cores(4)
      const { result } = renderHook(() => useOptimizerWorker(plan, 'spend', 0.85, 'normal'))
      act(() => result.current.run())
      const helpers = StubWorker.instances.slice(1)
      act(() => { helpers[0].onerror!({} as ErrorEvent) })
      expect(running()).toHaveLength(1)
      expect(running()[0].posted[0]).toMatchObject({ kind: 'run', helpers: [] })
      act(() => { helpers[1].onerror!({} as ErrorEvent) })
      expect(StubWorker.instances).toHaveLength(5)
      act(() => result.current.cancel())
      act(() => { helpers[2].onerror!({} as ErrorEvent) })
      expect(running()).toHaveLength(0)
    })
  })

  describe('a change to the plan during a run', () => {
    const stored = () => withDerivedTaxRates(useInputsStore.getState().inputs)
    const open = () => renderHook(({ I }) => useOptimizerWorker(I, 'spend', 0.85, 'normal'), { initialProps: { I: stored() } })
    beforeEach(() => {
      cores(4)
      setReturnModel('assumed')
      useInputsStore.setState({ inputs: { ...plan } })
    })
    afterEach(() => setReturnModel('assumed'))

    it('stops every worker at once with the tab closed, and the tab says so until the next run', () => {
      const view = open()
      act(() => view.result.current.run())
      view.unmount()
      expect(running()).toHaveLength(4)
      act(() => useInputsStore.getState().update('annualSpend', 60000))
      expect(running()).toHaveLength(0)
      const back = open()
      expect(back.result.current).toMatchObject({ status: 'idle', stopped: 'inputs' })
      act(() => back.result.current.run())
      expect(back.result.current).toMatchObject({ status: 'running', stopped: null })
      expect(running()).toHaveLength(4)
      act(() => back.result.current.cancel())
      expect(back.result.current).toMatchObject({ status: 'idle', stopped: null })
    })

    it('stops it and says so with the tab open', () => {
      const view = open()
      act(() => view.result.current.run())
      act(() => useInputsStore.getState().update('annualSpend', 60000))
      view.rerender({ I: stored() })
      expect(running()).toHaveLength(0)
      expect(view.result.current).toMatchObject({ status: 'idle', stopped: 'inputs', progress: null })
    })

    it('says it only for the goal that was running', () => {
      const view = open()
      act(() => view.result.current.run())
      view.unmount()
      act(() => useInputsStore.getState().update('annualSpend', 60000))
      expect(renderHook(() => useOptimizerWorker(stored(), 'legacy', 0.85, 'normal')).result.current.stopped).toBeNull()
    })

    it('goes on when nothing in its key changed: the same value again, another store field, or a Returns setting that runs the same', () => {
      const view = open()
      act(() => view.result.current.run())
      view.unmount()
      act(() => useInputsStore.getState().update('annualSpend', plan.annualSpend))
      act(() => useInputsStore.setState({ inputs: { ...useInputsStore.getState().inputs } }))
      act(() => useInputsStore.getState().setSsDismissed('p1', true))
      act(() => setReturnModel('both'))
      expect(running()).toHaveLength(4)
      const back = open()
      expect(back.result.current).toMatchObject({ status: 'running', stopped: null })
      finish(StubWorker.instances[0])
      expect(back.result.current).toMatchObject({ status: 'done', stale: false })
      expect(running()).toHaveLength(0)
    })

    it('a change of the Returns setting stops it too', () => {
      const view = open()
      act(() => view.result.current.run())
      view.unmount()
      act(() => setReturnModel('historical'))
      expect(running()).toHaveLength(0)
      expect(renderHook(() => useOptimizerWorker(stored(), 'spend', 0.85, 'historicalBlock')).result.current).toMatchObject({ status: 'idle', stopped: 'returns' })
    })
  })
})
