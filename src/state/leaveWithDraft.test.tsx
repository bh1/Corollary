// @vitest-environment jsdom
import { describe, it, expect, afterEach, vi } from 'vitest'
import React from 'react'
import { act, render, screen, fireEvent, cleanup } from '@testing-library/react'
import { FieldRow } from '../components/FieldRow'
import { useInputsStore } from './store'
import { storage } from './storage'

vi.mock('./storage', async (orig) => {
  const actual = await orig<typeof import('./storage')>()
  return { ...actual, storage: { ...actual.storage, saveActive: vi.fn().mockResolvedValue(undefined) } }
})

afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
})

function Salary(): React.JSX.Element {
  const { inputs, update } = useInputsStore()
  return <FieldRow label="Salary" fieldKey="p1Salary" type="dollar" inputs={inputs} update={update} />
}

const type = (text: string): HTMLInputElement => {
  act(() => { useInputsStore.getState().setReady(true); useInputsStore.getState().update('p1Salary', 64_000) })
  vi.mocked(storage.saveActive).mockClear()
  render(<Salary />)
  const box = screen.getByLabelText('Salary') as HTMLInputElement
  act(() => box.focus())
  fireEvent.change(box, { target: { value: text } })
  return box
}
const lastSaved = () => vi.mocked(storage.saveActive).mock.lastCall?.[0].p1Salary

describe('leaving the window with a figure typed but not confirmed', () => {
  it('stores and saves it when the window closes', () => {
    type('77,777')
    act(() => { window.dispatchEvent(new Event('pagehide')) })
    expect(useInputsStore.getState().inputs.p1Salary).toBe(77_777)
    expect(lastSaved()).toBe(77_777)
  })

  it('stores it when the window is hidden, without taking the focus away', () => {
    vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('hidden')
    const box = type('81k')
    act(() => { document.dispatchEvent(new Event('visibilitychange')) })
    expect(lastSaved()).toBe(81_000)
    expect(document.activeElement).toBe(box)
  })

  it('confirms once when several closing events arrive together, so a claiming age rescales its benefit once', () => {
    const store = useInputsStore.getState()
    const start = () => act(() => { store.setReady(true); store.setInputs({ ...store.inputs, p1BirthYear: 1975, p1SSAge: 67, p1SS: 30_000 }) })
    start()
    act(() => store.update('p1SSAge', 70))
    const once = useInputsStore.getState().inputs.p1SS
    expect(once).toBeGreaterThan(30_000)
    start()
    const spy = vi.fn(store.update)
    const Age = (): React.JSX.Element => <FieldRow label="Claiming age" fieldKey="p1SSAge" type="num" hideTip inputs={useInputsStore((s) => s.inputs)} update={spy} />
    render(<Age />)
    fireEvent.change(screen.getByLabelText('Claiming age'), { target: { value: '70' } })
    vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('hidden')
    act(() => {
      window.dispatchEvent(new Event('beforeunload'))
      window.dispatchEvent(new Event('pagehide'))
      document.dispatchEvent(new Event('visibilitychange'))
    })
    expect(spy).toHaveBeenCalledTimes(1)
    expect(useInputsStore.getState().inputs).toMatchObject({ p1SSAge: 70, p1SS: once })
  })

  it('never stores text that is not a number', () => {
    type('77x')
    act(() => { window.dispatchEvent(new Event('beforeunload')) })
    expect(useInputsStore.getState().inputs.p1Salary).toBe(64_000)
    if (lastSaved() !== undefined) expect(lastSaved()).toBe(64_000)
  })
})
