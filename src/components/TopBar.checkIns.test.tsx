// @vitest-environment jsdom
import { describe, it, expect, afterEach, vi, beforeEach } from 'vitest'
import React from 'react'
import { render, screen, fireEvent, cleanup, act } from '@testing-library/react'
import { useInputsStore } from '../state/store'
import { emptyHistory } from '../state/checkInHistory'
import type { CheckInHistory, ParsedImport } from '../types/index'

vi.mock('../state/storage', async (orig) => {
  const actual = await orig<typeof import('../state/storage')>()
  return { ...actual, storage: { loadActive: vi.fn(), saveActive: vi.fn().mockResolvedValue(undefined) } }
})
const hist = vi.hoisted(() => ({ history: null as CheckInHistory | null, deleteAll: vi.fn(), replaceFromImport: vi.fn() }))
vi.mock('../hooks/useCheckInHistory', () => ({ useCheckInHistory: () => ({ ...hist, error: null, update: vi.fn() }) }))
const { TopBar } = await import('./TopBar')

const H2: CheckInHistory = { ...emptyHistory(), planId: 'p', checkIns: [{ id: 'a', date: '2027-01-01', balances: {} }, { id: 'b', date: '2028-01-01', balances: {} }] }

function renderTopBar(opts: { tab?: string; parsed?: ParsedImport; onExport?: (h?: boolean) => Promise<'saved' | 'cancelled'>; onApplyImport?: () => Promise<void> } = {}) {
  const { inputs, reset } = useInputsStore.getState()
  return render(
    <TopBar activeTab={opts.tab ?? 'inputs'} onNav={() => {}} onExport={opts.onExport ?? (async () => 'saved')}
      onReadImport={async () => opts.parsed ?? { ok: true, inputs, dropped: [] }} onApplyImport={opts.onApplyImport ?? (async () => {})}
      onClearBackups={async () => ({ ok: true, removed: 0 })} onEraseAll={async () => {}} currentYear={2026} scenarios={[]} onOpenScenarios={() => {}}
      onOpenReport={() => {}} theme="dark" onThemeChange={() => {}} inputs={inputs} reset={reset} />,
  )
}
const importFile = async (container: HTMLElement) => {
  fireEvent.change(container.querySelector('input[type="file"]') as HTMLInputElement, { target: { files: [new File(['{}'], 'plan.json')] } })
  await screen.findByText('Replace current plan?')
}

describe('TopBar with check-ins', () => {
  beforeEach(() => { hist.history = H2; hist.deleteAll.mockReset().mockResolvedValue(undefined); hist.replaceFromImport.mockReset().mockResolvedValue(undefined) })
  afterEach(cleanup)

  it('offers a separate export that includes the history; the plain export leaves it out', async () => {
    const onExport = vi.fn(async () => 'saved' as const)
    renderTopBar({ onExport })
    fireEvent.click(screen.getByText(/Settings/))
    await act(async () => { fireEvent.click(screen.getByText(/Export JSON with check-ins/)) })
    expect(onExport).toHaveBeenLastCalledWith(true)
    fireEvent.click(screen.getByText(/Settings/))
    await act(async () => { fireEvent.click(screen.getByText('⬇ Export JSON')) })
    expect(onExport).toHaveBeenLastCalledWith(false)
  })

  it('an import without a history says the current one is kept', async () => {
    const { container } = renderTopBar()
    await importFile(container)
    expect(screen.getByRole('dialog').textContent).toContain('Your check-in history (2 check-ins) is kept.')
  })

  it('an import carrying a history replaces it only when ticked', async () => {
    const { inputs } = useInputsStore.getState()
    const carried = { ...emptyHistory(), checkIns: [{ id: 'z', date: '2030-01-01', balances: {} }] }
    const first = renderTopBar({ parsed: { ok: true, inputs, dropped: [], history: carried } })
    await importFile(first.container)
    expect((screen.getByLabelText(/Also replace my check-in history/) as HTMLInputElement).checked).toBe(false)
    await act(async () => { fireEvent.click(screen.getByText('Replace plan')) })
    expect(hist.replaceFromImport).not.toHaveBeenCalled()
    cleanup()
    const second = renderTopBar({ parsed: { ok: true, inputs, dropped: [], history: carried } })
    await importFile(second.container)
    fireEvent.click(screen.getByLabelText(/Also replace my check-in history/))
    await act(async () => { fireEvent.click(screen.getByText('Replace plan')) })
    expect(hist.replaceFromImport).toHaveBeenCalledWith(carried)
  })

  it('a failed history replace says the plan was imported but the check-ins were not', async () => {
    const { inputs } = useInputsStore.getState()
    hist.replaceFromImport.mockRejectedValue(new Error('disk full'))
    const { container } = renderTopBar({ parsed: { ok: true, inputs, dropped: [], history: { ...emptyHistory(), checkIns: [{ id: 'z', date: '2030-01-01', balances: {} }] } } })
    await importFile(container)
    fireEvent.click(screen.getByLabelText(/Also replace my check-in history/))
    await act(async () => { fireEvent.click(screen.getByText('Replace plan')) })
    expect(document.body.textContent).toContain('Plan imported, but your check-ins were not replaced: disk full')
  })

  it('Reset ALL deletes the history only when its box is ticked', async () => {
    const open = () => {
      fireEvent.click(screen.getByText(/Settings/))
      fireEvent.click(screen.getByText('Reset or delete…'))
      fireEvent.click(screen.getByText('Reset ALL inputs to defaults'))
    }
    renderTopBar()
    open()
    expect((screen.getByLabelText(/Also delete check-in history \(2 check-ins\)/) as HTMLInputElement).checked).toBe(false)
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Reset all inputs' })) })
    expect(hist.deleteAll).not.toHaveBeenCalled()
    open()
    fireEvent.click(screen.getByLabelText(/Also delete check-in history/))
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Reset all inputs' })) })
    expect(hist.deleteAll).toHaveBeenCalledOnce()
  })

  it('with no history, none of the check-in options appear', async () => {
    hist.history = emptyHistory()
    const { container } = renderTopBar()
    fireEvent.click(screen.getByText(/Settings/))
    expect(screen.queryByText(/with check-ins/)).toBeNull()
    fireEvent.click(screen.getByText(/Settings/))
    await importFile(container)
    expect(screen.getByRole('dialog').textContent).not.toContain('check-in')
  })
})
