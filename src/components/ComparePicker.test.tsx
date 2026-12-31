// @vitest-environment jsdom
import { describe, it, expect, afterEach, vi } from 'vitest'
import React from 'react'
import { render, screen, cleanup, fireEvent, waitFor, within } from '@testing-library/react'
import { ComparePicker } from './ComparePicker'
import { AVERAGE_COUPLE_PRESET, DEF } from '../state/defaults'
import { CURRENT_PLAN_ID, type WorkingFrom } from '../tabs/compare/rows'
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

afterEach(cleanup)

const meta = (id: number, name: string, day: number, description?: string): ScenarioMeta => ({
  id,
  name,
  description,
  updatedAt: `2026-10-0${day}T12:00:00.000Z`,
  createdAt: `2026-10-0${day}T12:00:00.000Z`,
})

const FOUR = [meta(1, 'Alpha', 1, 'Both working to 55'), meta(2, 'Bravo', 2), meta(3, 'Charlie', 3), meta(4, 'Delta', 4)]

function setup(over: Partial<React.ComponentProps<typeof ComparePicker>> = {}) {
  const props = {
    scenarios: FOUR,
    currentInputs: { ...DEF, ...AVERAGE_COUPLE_PRESET } as FireInputs,
    workingFrom: null as WorkingFrom | null,
    selection: [] as number[],
    onConfirm: vi.fn(),
    onDismiss: vi.fn(),
    ...over,
  }
  const view = render(<ComparePicker {...props} />)
  return { ...view, props }
}

const row = (name: string) => screen.getByText(name, { selector: '.scenario-row-title' }).closest('button') as HTMLElement
const pressed = (name: string) => row(name).getAttribute('aria-pressed')

describe('ComparePicker', () => {
  it('lists the current plan first, then the saved scenarios, with no scenario-management controls', async () => {
    setup()
    expect([...document.querySelectorAll('.scenario-row-title')].map(e => e.textContent)).toEqual(['Current plan (unsaved)', 'Delta', 'Charlie', 'Bravo', 'Alpha'])
    expect(screen.queryByText(/Working from/)).toBeNull()
    expect(screen.queryByText(/edited since load/)).toBeNull()
    expect(screen.queryByRole('button', { name: /^Load$/ })).toBeNull()
    expect(screen.queryByRole('button', { name: /Update/ })).toBeNull()
    expect(screen.queryByRole('button', { name: /Save as new/ })).toBeNull()
    expect(screen.queryByRole('button', { name: /Delete|Rename|Duplicate/ })).toBeNull()
    await waitFor(() => expect(screen.getAllByText(/^Age /)).toHaveLength(5))
  })

  it('starts on the two newest, lettered A and B, when nothing was picked before', () => {
    setup()
    expect(pressed('Delta')).toBe('true')
    expect(pressed('Charlie')).toBe('true')
    expect(pressed('Bravo')).toBe('false')
    expect(within(row('Delta')).getByText('A')).toBeTruthy()
    expect(within(row('Charlie')).getByText('B')).toBeTruthy()
    expect(screen.getByText(/2 of 3 selected\./)).toBeTruthy()
  })

  it('starts on the scenario being worked from, against the edited plan', () => {
    const { props } = setup({ workingFrom: { id: 2, name: 'Bravo', edited: true } })
    expect(within(row('Bravo')).getByText('A')).toBeTruthy()
    expect(within(row('Current plan (unsaved)')).getByText('B')).toBeTruthy()
    expect(screen.getByText('Edited since “Bravo”')).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Compare' }))
    expect(props.onConfirm).toHaveBeenCalledWith([2, CURRENT_PLAN_ID])
  })

  it('does not call an unedited plan unsaved, and fills B with another scenario instead', () => {
    setup({ workingFrom: { id: 2, name: 'Bravo', edited: false } })
    expect(screen.getByText('Same as “Bravo”')).toBeTruthy()
    expect(pressed('Current plan')).toBe('false')
    expect(within(row('Delta')).getByText('B')).toBeTruthy()
  })

  it('starts from the previous pick', () => {
    setup({ selection: [1, 3] })
    expect(pressed('Alpha')).toBe('true')
    expect(pressed('Charlie')).toBe('true')
    expect(pressed('Delta')).toBe('false')
  })

  it('caps the pick at three and locks the rest', () => {
    setup()
    fireEvent.click(row('Bravo'))
    expect(screen.getByText(/3 of 3 selected\. Deselect one to add another\./)).toBeTruthy()
    expect(row('Alpha').getAttribute('aria-disabled')).toBe('true')
    fireEvent.click(row('Alpha'))
    expect(pressed('Alpha')).toBe('false')
    fireEvent.click(row('Bravo'))
    expect(row('Alpha').getAttribute('aria-disabled')).toBeNull()
  })

  it('disables Compare below two and says so', () => {
    setup()
    fireEvent.click(row('Delta'))
    fireEvent.click(row('Charlie'))
    expect(screen.getByText(/0 of 3 selected\. Pick at least 2\./)).toBeTruthy()
    expect((screen.getByRole('button', { name: 'Compare' }) as HTMLButtonElement).disabled).toBe(true)
    fireEvent.click(row('Alpha'))
    expect((screen.getByRole('button', { name: 'Compare' }) as HTMLButtonElement).disabled).toBe(true)
    fireEvent.click(row('Bravo'))
    expect((screen.getByRole('button', { name: 'Compare' }) as HTMLButtonElement).disabled).toBe(false)
  })

  it('confirms the picked ids in pick order', () => {
    const { props } = setup()
    fireEvent.click(row('Delta'))
    fireEvent.click(row('Charlie'))
    fireEvent.click(row('Alpha'))
    fireEvent.click(row('Bravo'))
    fireEvent.click(screen.getByRole('button', { name: 'Compare' }))
    expect(props.onConfirm).toHaveBeenCalledWith([1, 2])
  })

  it('keeps picks that a search filters out of view', () => {
    const { props } = setup({ selection: [4, 3] })
    fireEvent.change(screen.getByLabelText('Search scenarios'), { target: { value: 'alpha' } })
    expect(screen.queryByText('Delta', { selector: '.scenario-row-title' })).toBeNull()
    fireEvent.click(row('Alpha'))
    fireEvent.click(screen.getByRole('button', { name: 'Compare' }))
    expect(props.onConfirm).toHaveBeenCalledWith([4, 3, 1])
  })

  it('shows an empty-match message', () => {
    setup()
    fireEvent.change(screen.getByLabelText('Search scenarios'), { target: { value: 'zzz' } })
    expect(screen.getByText(/No scenarios match/)).toBeTruthy()
  })

  it('dismisses with Escape, Close or a click outside, without confirming', () => {
    const { props, container } = setup()
    fireEvent.keyDown(document, { key: 'Escape' })
    fireEvent.click(screen.getByRole('button', { name: /Close/ }))
    fireEvent.mouseDown(container.querySelector('.wizard-overlay') as HTMLElement)
    expect(props.onDismiss).toHaveBeenCalledTimes(3)
    expect(props.onConfirm).not.toHaveBeenCalled()
  })

  it('is ready with one saved scenario, against the current plan', () => {
    const { props } = setup({ scenarios: [FOUR[0]] })
    fireEvent.click(screen.getByRole('button', { name: 'Compare' }))
    expect(props.onConfirm).toHaveBeenCalledWith([1, CURRENT_PLAN_ID])
  })

  it('with none saved, says so', async () => {
    setup({ scenarios: [] })
    await waitFor(() => expect(screen.getByText(/You have none yet/)).toBeTruthy())
    expect(screen.queryByRole('button', { name: 'Compare' })).toBeNull()
  })
})
