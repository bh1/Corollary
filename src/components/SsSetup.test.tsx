// @vitest-environment jsdom
import { describe, it, expect, afterEach, vi } from 'vitest'
import React from 'react'
import { render, screen, fireEvent, cleanup } from '@testing-library/react'
import { SsSetup } from './SsSetup'
import { DEF } from '../state/defaults'
import { deriveAges, useInputsStore } from '../state/store'
import type { FireInputs } from '../types/index'

vi.stubGlobal('ResizeObserver', class { observe() {} unobserve() {} disconnect() {} })

const { openUrl } = vi.hoisted(() => ({ openUrl: vi.fn() }))
vi.mock('@tauri-apps/plugin-opener', () => ({ openUrl }))

const COUPLE: FireInputs = deriveAges({
  ...DEF,
  p1Name: 'Alex', p2Name: 'Sam', p2Enabled: 1,
  p1BirthYear: 1970, p2BirthYear: 1972,
  p1SS: 24000, p1SSAge: 67, p2SS: 0, p2SSAge: 0,
})

function renderSetup(inputs: FireInputs = COUPLE) {
  const update = vi.fn()
  const onClose = vi.fn()
  render(<SsSetup inputs={inputs} update={update} onClose={onClose} />)
  return { update, onClose }
}

const input = (label: string): HTMLInputElement => {
  const l = Array.from(document.querySelectorAll('label')).find(x => (x.textContent ?? '').startsWith(label))
  const el = l?.closest('.fr')?.querySelector('input')
  if (!el) throw new Error(`no input labelled "${label}"`)
  return el
}

function enter(label: string, value: string) {
  const el = input(label)
  fireEvent.focus(el)
  fireEvent.change(el, { target: { value } })
  fireEvent.blur(el)
}

const next = () => fireEvent.click(screen.getByRole('button', { name: 'Next →' }))
const callsFor = (update: ReturnType<typeof vi.fn>, key: string) => update.mock.calls.filter(c => c[0] === key).map(c => c[1])

afterEach(() => { cleanup(); openUrl.mockClear() })

describe('SsSetup', () => {
  it.each([
    ['my Social Security account', 'https://www.ssa.gov/myaccount/'],
    ['SSA Quick Calculator', 'https://www.ssa.gov/OACT/quickcalc/'],
  ])('%s opens its SSA page', async (name, url) => {
    renderSetup()
    fireEvent.click(screen.getByRole('button', { name }))
    await vi.waitFor(() => expect(openUrl).toHaveBeenCalledWith(url))
  })

  it('pre-fills the monthly benefit and claiming age from the plan', () => {
    renderSetup()
    next()
    expect(input('Alex — monthly benefit').value).toBe('2,000')
    expect(input('Alex — claiming age').value).toBe('67')
  })

  it('converts monthly to annual and writes only on Apply', () => {
    const { update, onClose } = renderSetup()
    next()
    enter('Alex — claiming age', '70')
    enter('Alex — monthly benefit', '3000')
    enter('Sam — monthly benefit', '1500')
    expect(update).not.toHaveBeenCalled()
    next()
    fireEvent.click(screen.getByRole('button', { name: 'Apply' }))
    expect(callsFor(update, 'p1SS')).toEqual([36000])
    expect(callsFor(update, 'p1SSAge')).toEqual([70])
    expect(callsFor(update, 'p2SS')).toEqual([18000])
    expect(callsFor(update, 'p2SSAge')).toEqual([67])
    expect(onClose).toHaveBeenCalled()
  })

  it('rescales the monthly amount with the age, and gives the first amount back at the first age', () => {
    const { update } = renderSetup()
    next()
    enter('Alex — claiming age', '70')
    expect(input('Alex — monthly benefit').value).toBe('2,480')
    enter('Alex — claiming age', '62')
    enter('Alex — claiming age', '67')
    expect(input('Alex — monthly benefit').value).toBe('2,000')
    enter('Alex — claiming age', '70')
    next()
    fireEvent.click(screen.getByRole('button', { name: 'Apply' }))
    expect(update.mock.calls).toEqual([['p1SSAge', 70], ['p1SS', 29_760]])
  })

  it('stores the amount on screen, not one rescaled a second time by the store', () => {
    useInputsStore.setState({ inputs: COUPLE, lastChange: null })
    render(<SsSetup inputs={COUPLE} update={useInputsStore.getState().update} onClose={() => {}} />)
    next()
    enter('Alex — claiming age', '70')
    enter('Alex — monthly benefit', '2000')
    next()
    fireEvent.click(screen.getByRole('button', { name: 'Apply' }))
    expect(useInputsStore.getState().inputs).toMatchObject({ p1SSAge: 70, p1SS: 24_000 })
    useInputsStore.getState().undoLastChange()
    expect(useInputsStore.getState().inputs).toMatchObject({ p1SSAge: 67, p1SS: 24_000 })
  })

  it('says the statement assumes work until claiming', () => {
    renderSetup()
    expect(screen.getByText(/assumes you keep earning what you earned last year until you claim/)).toBeTruthy()
  })

  it('clamps the claiming age to 62-70', () => {
    const { update } = renderSetup()
    next()
    enter('Alex — claiming age', '55')
    enter('Sam — claiming age', '80')
    next()
    fireEvent.click(screen.getByRole('button', { name: 'Apply' }))
    expect(callsFor(update, 'p1SSAge')).toEqual([62])
    expect(callsFor(update, 'p2SSAge')).toEqual([70])
  })

  it('shows the age adjustment against full retirement age', () => {
    renderSetup()
    next()
    enter('Alex — claiming age', '62')
    expect(screen.getAllByText(/Full retirement age 67 · claiming at 62 pays 70%/).length).toBeGreaterThan(0)
  })

  it('shows only person 1 when there is no partner', () => {
    renderSetup({ ...COUPLE, p2Enabled: 0 })
    next()
    expect(screen.queryByText(/Sam — monthly/)).toBeNull()
  })

  it('writes nothing on Cancel or Escape', () => {
    const { update, onClose } = renderSetup()
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }))
    fireEvent.keyDown(screen.getByRole('dialog'), { key: 'Escape' })
    expect(update).not.toHaveBeenCalled()
    expect(onClose).toHaveBeenCalledTimes(2)
  })
})
