// @vitest-environment jsdom
import { describe, it, expect, afterEach, vi } from 'vitest'
import React from 'react'
import { render, screen, cleanup, fireEvent, act, waitFor, within } from '@testing-library/react'
import { ScenarioManager } from './ScenarioManager'
import { DEF, AVERAGE_COUPLE_PRESET } from '../state/defaults'
import type { FireInputs, ScenarioMeta } from '../types/index'

vi.mock('../state/storage', async (orig) => {
  const actual = await orig<typeof import('../state/storage')>()
  return {
    ...actual,
    storage: {
      ...actual.storage,
      loadScenarios: vi.fn(async (ids: number[]) => {
        const { DEF, AVERAGE_COUPLE_PRESET } = await import('../state/defaults')
        return new Map(ids.map(id => [id, { ...DEF, ...AVERAGE_COUPLE_PRESET, annualSpend: id * 10_000 + 50_000 }]))
      }),
    },
  }
})

afterEach(() => {
  cleanup()
  vi.useRealTimers()
})

const meta = (id: number, name: string, description?: string): ScenarioMeta => ({
  id,
  name,
  description,
  updatedAt: '2026-10-04T12:00:00.000Z',
  createdAt: '2026-10-01T12:00:00.000Z',
})

const SCENARIOS = [meta(1, 'Base plan', 'Both working to 55'), meta(2, 'Lean FIRE'), meta(3, 'Downsize')]
const current: FireInputs = { ...DEF, ...AVERAGE_COUPLE_PRESET }

function setup(over: Partial<React.ComponentProps<typeof ScenarioManager>> = {}) {
  const props = {
    scenarios: SCENARIOS,
    activeScenario: SCENARIOS[0],
    edited: false,
    currentInputs: current,
    onSave: vi.fn(async () => {}),
    onLoad: vi.fn(async () => {}),
    onUpdate: vi.fn(async () => {}),
    onRename: vi.fn(async () => {}),
    onDuplicate: vi.fn(async () => 9),
    onDelete: vi.fn(async () => {}),
    onDismiss: vi.fn(),
    ...over,
  }
  const view = render(<ScenarioManager {...props} />)
  return { ...view, props }
}

const row = (name: string) => screen.getByText(name, { selector: '.scenario-row-title' }).closest('.scenario-row') as HTMLElement

describe('ScenarioManager', () => {
  it('shows one row per scenario with its computed figures, and Load only on the ones not in use', async () => {
    const { props } = setup()
    await waitFor(() => expect(screen.getAllByText(/^Age \d+/)).toHaveLength(3))
    expect(within(row('Base plan')).getByText('Loaded')).toBeTruthy()
    expect(within(row('Base plan')).queryByRole('button', { name: 'Load' })).toBeNull()
    fireEvent.click(within(row('Lean FIRE')).getByRole('button', { name: 'Load' }))
    expect(props.onLoad).toHaveBeenCalledWith(2)
    expect(screen.getByText('Both working to 55')).toBeTruthy()
  })

  it('names the scenario being worked from and updates it', async () => {
    const { props } = setup()
    expect(screen.getByText('Working from')).toBeTruthy()
    expect(screen.queryByText('edited since load')).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: /^Update/ }))
    await waitFor(() => expect(props.onUpdate).toHaveBeenCalledWith(1, 'Base plan', 'Both working to 55'))
    expect(await screen.findByText('✓ Updated')).toBeTruthy()
  })

  it('flags edits since load, and the Update button becomes the primary action', () => {
    setup({ edited: true })
    expect(screen.getByText('edited since load')).toBeTruthy()
    expect(screen.getByRole('button', { name: /^Update/ }).className).toContain('primary')
  })

  it('with nothing loaded, says so and offers only Save as new', () => {
    setup({ activeScenario: null })
    expect(screen.getByText(/aren’t saved as a scenario yet/)).toBeTruthy()
    expect(screen.queryByRole('button', { name: /^Update/ })).toBeNull()
    expect(screen.getByRole('button', { name: /Save as new/ }).className).toContain('primary')
  })

  it('Save as new opens a form that needs a name, then saves name and note and closes', async () => {
    const { props } = setup({ activeScenario: null })
    fireEvent.click(screen.getByRole('button', { name: /Save as new/ }))
    const save = screen.getByRole('button', { name: 'Save' }) as HTMLButtonElement
    expect(save.disabled).toBe(true)
    fireEvent.change(screen.getByLabelText('New scenario name'), { target: { value: ' Retire at 52 ' } })
    fireEvent.change(screen.getByLabelText('New scenario note'), { target: { value: 'lean' } })
    fireEvent.click(save)
    await waitFor(() => expect(props.onSave).toHaveBeenCalledWith('Retire at 52', 'lean'))
    await waitFor(() => expect(props.onDismiss).toHaveBeenCalledOnce())
  })

  it('a failed save keeps the form open and lets the user try again', async () => {
    const { props } = setup({ activeScenario: null, onSave: vi.fn(async () => { throw new Error('disk full') }) })
    fireEvent.click(screen.getByRole('button', { name: /Save as new/ }))
    fireEvent.change(screen.getByLabelText('New scenario name'), { target: { value: 'Retire at 52' } })
    fireEvent.click(screen.getByRole('button', { name: 'Save' }))
    await waitFor(() => expect(props.onSave).toHaveBeenCalledTimes(1))
    await waitFor(() => expect((screen.getByRole('button', { name: 'Save' }) as HTMLButtonElement).disabled).toBe(false))
    expect(screen.getByLabelText('New scenario name')).toBeTruthy()
    expect(props.onDismiss).not.toHaveBeenCalled()
  })

  it('Load closes the dialog once the plan is in, and stays open when it could not be', async () => {
    const { props } = setup()
    fireEvent.click(within(row('Lean FIRE')).getByRole('button', { name: 'Load' }))
    expect(props.onDismiss).not.toHaveBeenCalled()
    await waitFor(() => expect(props.onDismiss).toHaveBeenCalledOnce())
    cleanup()
    const failing = setup({ onLoad: vi.fn(async () => { throw new Error('locked') }) })
    const load = within(row('Lean FIRE')).getByRole('button', { name: 'Load' }) as HTMLButtonElement
    fireEvent.click(load)
    expect(load.disabled).toBe(true)
    await waitFor(() => expect(load.disabled).toBe(false))
    expect(failing.props.onDismiss).not.toHaveBeenCalled()
  })

  it('offers Compare with the scenario only once the plan is edited, and only when Compare is on', () => {
    const onCompareWith = vi.fn()
    setup({ edited: true, onCompareWith })
    fireEvent.click(screen.getByRole('button', { name: 'Compare with “Base plan”' }))
    expect(onCompareWith).toHaveBeenCalledExactlyOnceWith(1)
    cleanup()
    setup({ edited: false, onCompareWith })
    expect(screen.queryByRole('button', { name: /Compare with/ })).toBeNull()
    cleanup()
    setup({ edited: true })
    expect(screen.queryByRole('button', { name: /Compare with/ })).toBeNull()
  })

  it('shows the inputs the new scenario will capture', () => {
    setup()
    fireEvent.click(screen.getByRole('button', { name: /Save as new/ }))
    expect(screen.getByText(/^Retire \d+ · .*\/yr spend · .*% funded/)).toBeTruthy()
  })

  it.each([
    ['a blank plan', DEF],
    ['a partner with no retirement age', { ...current, p2RetireAge: 0 }],
  ])('%s can still be saved as a scenario', async (_, currentInputs) => {
    const { props } = setup({ activeScenario: null, currentInputs })
    fireEvent.click(screen.getByRole('button', { name: /Save as new/ }))
    expect(screen.getByText(/^Retirement age not set · .*\/yr spend$/)).toBeTruthy()
    fireEvent.change(screen.getByLabelText('New scenario name'), { target: { value: 'Draft' } })
    fireEvent.click(screen.getByRole('button', { name: 'Save' }))
    await waitFor(() => expect(props.onSave).toHaveBeenCalledWith('Draft', undefined))
  })

  it('delete hides the row at once but only writes after the undo window', async () => {
    const { props } = setup()
    await waitFor(() => expect(screen.getAllByText(/^Age \d+/)).toHaveLength(3))
    vi.useFakeTimers()
    fireEvent.click(screen.getByRole('button', { name: 'Delete Lean FIRE' }))
    expect(screen.queryByText('Lean FIRE', { selector: '.scenario-row-title' })).toBeNull()
    expect(screen.getByRole('status').textContent).toContain('Deleted “Lean FIRE”')
    expect(props.onDelete).not.toHaveBeenCalled()
    act(() => { vi.advanceTimersByTime(7000) })
    expect(props.onDelete).toHaveBeenCalledTimes(1)
    expect(props.onDelete).toHaveBeenCalledWith(2)
    expect(screen.queryByRole('status')).toBeNull()
  })

  it('Undo restores the row and nothing is ever deleted', async () => {
    const { props } = setup()
    await waitFor(() => expect(screen.getAllByText(/^Age \d+/)).toHaveLength(3))
    vi.useFakeTimers()
    fireEvent.click(screen.getByRole('button', { name: 'Delete Lean FIRE' }))
    fireEvent.click(screen.getByRole('button', { name: 'Undo' }))
    expect(screen.getByText('Lean FIRE', { selector: '.scenario-row-title' })).toBeTruthy()
    act(() => { vi.advanceTimersByTime(10_000) })
    expect(props.onDelete).not.toHaveBeenCalled()
  })

  it('a second delete commits the first, and closing the window commits the last', async () => {
    const { props, unmount } = setup()
    await waitFor(() => expect(screen.getAllByText(/^Age \d+/)).toHaveLength(3))
    fireEvent.click(screen.getByRole('button', { name: 'Delete Lean FIRE' }))
    fireEvent.click(screen.getByRole('button', { name: 'Delete Downsize' }))
    expect(props.onDelete).toHaveBeenCalledTimes(1)
    expect(props.onDelete).toHaveBeenLastCalledWith(2)
    unmount()
    expect(props.onDelete).toHaveBeenCalledTimes(2)
    expect(props.onDelete).toHaveBeenLastCalledWith(3)
  })

  it('quitting the app inside the undo window writes the pending delete', async () => {
    const { props, unmount } = setup()
    await waitFor(() => expect(screen.getAllByText(/^Age \d+/)).toHaveLength(3))
    fireEvent.click(screen.getByRole('button', { name: 'Delete Lean FIRE' }))
    expect(props.onDelete).not.toHaveBeenCalled()
    act(() => { window.dispatchEvent(new Event('pagehide')) })
    expect(props.onDelete).toHaveBeenCalledTimes(1)
    expect(props.onDelete).toHaveBeenCalledWith(2)
    window.dispatchEvent(new Event('beforeunload'))
    unmount()
    expect(props.onDelete).toHaveBeenCalledTimes(1)
  })

  it('deleting the loaded scenario drops the "working from" line until it is undone', async () => {
    setup()
    fireEvent.click(screen.getByRole('button', { name: 'Delete Base plan' }))
    expect(screen.queryByText('Working from')).toBeNull()
    expect(screen.getByText(/aren’t saved as a scenario yet/)).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Undo' }))
    expect(screen.getByText('Working from')).toBeTruthy()
  })

  it('rename edits name and note in place and saves on Done', async () => {
    const { props } = setup()
    fireEvent.click(screen.getByRole('button', { name: 'Rename Lean FIRE' }))
    fireEvent.change(screen.getByLabelText('Scenario name'), { target: { value: 'Lean at 50' } })
    fireEvent.change(screen.getByLabelText('Scenario note'), { target: { value: 'cut travel' } })
    fireEvent.click(screen.getByRole('button', { name: 'Done' }))
    await waitFor(() => expect(props.onRename).toHaveBeenCalledWith(2, 'Lean at 50', 'cut travel'))
  })

  it('duplicate opens the copy for renaming', async () => {
    const { props } = setup({ scenarios: [...SCENARIOS, meta(9, 'Downsize copy')] })
    fireEvent.click(screen.getByRole('button', { name: 'Duplicate Downsize' }))
    await waitFor(() => expect(props.onDuplicate).toHaveBeenCalledWith(3, 'Downsize copy'))
    expect((await screen.findByLabelText('Scenario name') as HTMLInputElement).value).toBe('Downsize copy')
  })

  it('search filters by name or note', () => {
    setup()
    fireEvent.change(screen.getByLabelText('Search scenarios'), { target: { value: 'both working' } })
    expect(screen.getByText('Base plan', { selector: '.scenario-row-title' })).toBeTruthy()
    expect(screen.queryByText('Lean FIRE')).toBeNull()
    fireEvent.change(screen.getByLabelText('Search scenarios'), { target: { value: 'zzz' } })
    expect(screen.getByText(/No scenarios match/)).toBeTruthy()
  })

  it('with no scenarios, points at Save as new and has no search box', () => {
    setup({ scenarios: [], activeScenario: null })
    expect(screen.getByText(/No saved scenarios yet/)).toBeTruthy()
    expect(screen.queryByLabelText('Search scenarios')).toBeNull()
  })

  it('Escape closes the form first, then the window', () => {
    const { props } = setup()
    fireEvent.click(screen.getByRole('button', { name: /Save as new/ }))
    fireEvent.keyDown(document, { key: 'Escape' })
    expect(screen.queryByLabelText('New scenario name')).toBeNull()
    expect(props.onDismiss).not.toHaveBeenCalled()
    fireEvent.keyDown(document, { key: 'Escape' })
    expect(props.onDismiss).toHaveBeenCalledTimes(1)
  })
})
