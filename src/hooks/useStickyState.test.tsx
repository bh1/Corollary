// @vitest-environment jsdom
import { describe, it, expect, afterEach } from 'vitest'
import { act, cleanup, renderHook } from '@testing-library/react'
import { forgetStickyState, useStickyState } from './useStickyState'
import { DEF } from '../state/defaults'
import { useInputsStore } from '../state/store'

afterEach(() => {
  cleanup()
  forgetStickyState()
})

const replace = () => act(() => useInputsStore.getState().replaceAll({ ...DEF, p1Name: 'Morgan' }, 'Plan imported'))

describe('useStickyState', () => {
  it('keeps a picked value after the screen goes away, but not a default', () => {
    const first = renderHook(() => useStickyState('view', 'a'))
    first.unmount()
    const second = renderHook(() => useStickyState('view', 'b'))
    expect(second.result.current[0]).toBe('b')
    act(() => second.result.current[1](v => `${v}!`))
    second.unmount()
    expect(renderHook(() => useStickyState('view', 'c')).result.current[0]).toBe('b!')
  })

  it('drops a per-plan choice for another plan, on screen or off, and keeps the others', () => {
    const plan = renderHook(() => useStickyState('age', 50, { perPlan: true }))
    const view = renderHook(() => useStickyState('chart', 'bars'))
    act(() => { plan.result.current[1](55); view.result.current[1]('flow') })
    replace()
    expect(plan.result.current[0]).toBe(50)
    expect(view.result.current[0]).toBe('flow')
    act(() => plan.result.current[1](57))
    plan.unmount()
    act(() => useInputsStore.getState().undoLastChange())
    expect(renderHook(() => useStickyState('age', 50, { perPlan: true })).result.current[0]).toBe(50)
  })

  it('an ordinary edit is not another plan', () => {
    const { result } = renderHook(() => useStickyState('age', 50, { perPlan: true }))
    act(() => result.current[1](55))
    act(() => useInputsStore.getState().update('annualSpend', 61_000))
    expect(result.current[0]).toBe(55)
  })

  it('follows its key', () => {
    const { result, rerender } = renderHook(({ k }) => useStickyState(k, k), { initialProps: { k: 'p1' } })
    act(() => result.current[1]('picked'))
    rerender({ k: 'p2' })
    expect(result.current[0]).toBe('p2')
    rerender({ k: 'p1' })
    expect(result.current[0]).toBe('picked')
  })
})
