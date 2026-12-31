// @vitest-environment jsdom
import { describe, it, expect, afterEach, beforeEach, vi } from 'vitest'
import React from 'react'
import { render, screen, fireEvent, cleanup, act, within } from '@testing-library/react'
import { TopBar } from './TopBar'
import { CHECK_FOR_UPDATES } from '../utils/updateCheck'
import { useInputsStore } from '../state/store'
import { AVERAGE_COUPLE_PRESET, DEFAULTS_VINTAGE } from '../state/defaults'

vi.mock('../state/storage', async (orig) => {
  const actual = await orig<typeof import('../state/storage')>()
  return { ...actual, storage: { loadActive: vi.fn(), saveActive: vi.fn().mockResolvedValue(undefined), loadHistory: vi.fn().mockResolvedValue({ historySchemaVersion: 1, planId: null, baselines: [], checkIns: [] }) } }
})

const { checkForUpdate, openUrl } = vi.hoisted(() => ({ checkForUpdate: vi.fn(), openUrl: vi.fn() }))
vi.mock('../utils/updateCheck', async (orig) => ({ ...(await orig<typeof import('../utils/updateCheck')>()), checkForUpdate }))
vi.mock('@tauri-apps/plugin-opener', () => ({ openUrl }))

afterEach(cleanup)

const eraseAll = vi.fn<() => Promise<void>>()

function renderTopBar(
  activeTab: string,
  onOpenReport: () => void = () => {},
  readImport?: (file: File) => Promise<import('../types/index').ParsedImport>,
  clearBackups?: () => Promise<import('../types/index').ClearBackupsResult>,
  onNav: (route: string) => void = () => {},
) {
  const { inputs, reset } = useInputsStore.getState()
  return render(
    <TopBar
      activeTab={activeTab}
      onNav={onNav}
      onExport={async () => 'saved'}
      onReadImport={readImport ?? (async () => ({ ok: true, inputs, dropped: [] }))}
      onApplyImport={async () => {}}
      onClearBackups={clearBackups ?? (async () => ({ ok: true, removed: 0 }))}
      onEraseAll={eraseAll}
      currentYear={2026}
      scenarios={[]}
      onOpenScenarios={() => {}}
      onOpenReport={onOpenReport}
      theme="dark"
      onThemeChange={() => {}}
      inputs={inputs}
      reset={reset}
    />,
  )
}

describe('TopBar plan summary', () => {
  it('opens the plan summary report instead of printing the current tab', () => {
    const onOpenReport = vi.fn()
    const print = vi.fn()
    vi.stubGlobal('print', print)
    renderTopBar('dashboard', onOpenReport)
    fireEvent.click(screen.getByText(/Settings/))
    expect(screen.queryByText(/Print current tab/)).toBeNull()
    fireEvent.click(screen.getByText(/Plan summary \(PDF\)/))
    expect(onOpenReport).toHaveBeenCalledTimes(1)
    expect(print).not.toHaveBeenCalled()
    vi.unstubAllGlobals()
  })
})

describe('TopBar report a problem', () => {
  it('opens the public issues page in the browser and closes the menu', async () => {
    renderTopBar('dashboard')
    fireEvent.click(screen.getByText(/Settings/))
    fireEvent.click(screen.getByText(/Report a problem/))
    await vi.waitFor(() => expect(openUrl).toHaveBeenCalledWith('https://github.com/bh1/Corollary/issues'))
    expect(screen.queryByText(/Report a problem/)).toBeNull()
  })
})

describe('TopBar dollar-year label', () => {
  it('names the shipped figures\' year once it is ahead of the plan year', () => {
    renderTopBar('dashboard')
    expect(screen.getByText(new RegExp(`All values in ${Math.max(2026, DEFAULTS_VINTAGE)} dollars`))).toBeTruthy()
  })
})

describe('TopBar import confirmation', () => {
  const importFile = async (container: HTMLElement) => {
    const input = container.querySelector('input[type="file"]') as HTMLInputElement
    fireEvent.change(input, { target: { files: [new File(['{}'], 'plan.json')] } })
    await screen.findByText('Replace current plan?')
  }

  it('names the fields it will ignore and the values it will adjust, cutting long names short', async () => {
    const { inputs } = useInputsStore.getState()
    const longName = 'k'.repeat(90)
    const { container } = renderTopBar('dashboard', () => {}, async () => ({
      ok: true,
      inputs,
      dropped: ['bogus', longName],
      changed: [{ key: 'p1LifeExp', reason: 'clamped' }, { key: 'p1LifeExp', reason: 'repaired' }, { key: 'lifeExpenses', reason: 'repaired' }],
    }))
    await importFile(container)
    const text = screen.getByRole('dialog').textContent ?? ''
    expect(text).toContain('2 fields in the file can’t be used and will be ignored (bogus, ')
    expect(text).toContain(`${'k'.repeat(40)}…`)
    expect(text).not.toContain('k'.repeat(41))
    expect(text).toContain('2 values will be adjusted to fit (Person 1: Plan to age, life expenses)')
  })

  it('says when the file came from a newer version', async () => {
    const { inputs } = useInputsStore.getState()
    const { container } = renderTopBar('dashboard', () => {}, async () => ({ ok: true, inputs, dropped: [], newer: true }))
    await importFile(container)
    expect(screen.getByRole('dialog').textContent).toContain('saved by a newer version of Corollary')
  })

  it('says nothing extra for a clean file', async () => {
    const { container } = renderTopBar('dashboard')
    await importFile(container)
    const text = screen.getByRole('dialog').textContent ?? ''
    expect(text).not.toContain('ignored')
    expect(text).not.toContain('adjusted')
    expect(text).not.toContain('newer version')
  })
})

describe('TopBar Delete all my data', () => {
  const reload = vi.fn()
  beforeEach(() => {
    eraseAll.mockReset().mockResolvedValue(undefined)
    reload.mockReset()
    vi.stubGlobal('location', { ...window.location, reload })
  })
  afterEach(() => { vi.unstubAllGlobals() })
  const open = () => {
    fireEvent.click(screen.getByText(/Settings/))
    fireEvent.click(screen.getByText('Reset or delete…'))
    fireEvent.click(screen.getByText(/Delete all my data…/))
  }

  it('asks first, and Cancel deletes nothing', () => {
    renderTopBar('dashboard')
    open()
    const text = screen.getByRole('dialog', { name: 'Delete all your data?' }).textContent ?? ''
    expect(text).toContain('can’t be undone')
    expect(text).toContain('Files you exported yourself')
    fireEvent.click(screen.getByText('Cancel'))
    expect(screen.queryByRole('dialog')).toBeNull()
    expect(eraseAll).not.toHaveBeenCalled()
  })

  it('deletes, then reloads', async () => {
    renderTopBar('dashboard')
    open()
    await act(async () => { fireEvent.click(screen.getByText('Delete all my data')) })
    expect(eraseAll).toHaveBeenCalledOnce()
    expect(reload).toHaveBeenCalledOnce()
  })

  it('says what is left when a file could not be deleted, and does not reload', async () => {
    eraseAll.mockRejectedValue(new Error('these files couldn’t be deleted: active.json'))
    renderTopBar('dashboard')
    open()
    await act(async () => { fireEvent.click(screen.getByText('Delete all my data')) })
    expect(document.querySelector('.toast')?.textContent).toContain('not fully deleted: these files couldn’t be deleted: active.json')
    expect(reload).not.toHaveBeenCalled()
  })
})

describe('TopBar undo after the whole plan is replaced', () => {
  it('offers Undo wherever the replacement came from, and puts the plan back', () => {
    useInputsStore.getState().reset()
    useInputsStore.getState().update('annualSpend', 41_000)
    renderTopBar('dashboard')
    act(() => useInputsStore.getState().replaceAll({ ...useInputsStore.getState().inputs, annualSpend: 77_000 }, 'Scenario “B” loaded'))
    expect(document.querySelector('.toast')?.textContent).toContain('Scenario “B” loaded')
    fireEvent.click(screen.getByText('Undo'))
    expect(useInputsStore.getState().inputs.annualSpend).toBe(41_000)
    expect(document.querySelector('.toast')?.textContent).toContain('Your previous plan is back')
  })

  it('withdraws the offer once the new plan is edited', () => {
    renderTopBar('dashboard')
    act(() => useInputsStore.getState().loadPreset({}))
    expect(screen.getByText('Undo')).toBeTruthy()
    act(() => useInputsStore.getState().update('annualSpend', 50_000))
    expect(screen.queryByText('Undo')).toBeNull()
  })
})

describe('TopBar undo messages', () => {
  const toast = () => document.querySelector('.toast')!.textContent!
  const store = () => useInputsStore.getState()
  beforeEach(() => { store().reset(); store().setInputs(store().inputs) })

  it('says what was undone and offers it again, then says what was redone and offers to undo it', () => {
    renderTopBar('dashboard')
    act(() => { store().update('annualSpend', 41_000); store().undoLastChange() })
    expect(toast()).toMatch(/^Undone: .*41,000 ✓Redo$/)
    fireEvent.click(screen.getByText('Redo'))
    expect(store().inputs.annualSpend).toBe(41_000)
    expect(toast()).toMatch(/^Redone: .*41,000 ✓Undo$/)
    fireEvent.click(screen.getByText('Undo'))
    expect(store().inputs.annualSpend).not.toBe(41_000)
  })

  it('an Undo names its own change: a later edit takes the offer away', () => {
    renderTopBar('dashboard')
    act(() => store().loadPreset({}))
    act(() => store().update('annualSpend', 41_000))
    expect(screen.queryByText('Undo')).toBeNull()
    act(() => store().undoLastChange())
    fireEvent.click(screen.getByText('Redo'))
    expect(store().inputs.annualSpend).toBe(41_000)
  })

  it('an ordinary edit says nothing', () => {
    renderTopBar('dashboard')
    act(() => store().update('annualSpend', 41_000))
    expect(toast()).toBe('')
  })

  it('a section reset is one step, named, with an Undo that puts every field back', () => {
    act(() => store().loadPreset({ p1BirthYear: 1985, p1CashBalance: 5_000, p1Salary: 88_000, balancesYear: 2025 }))
    const before = store().inputs
    renderTopBar('inputs')
    for (const text of [/Settings/, 'Reset or delete…', 'Reset a section…']) fireEvent.click(screen.getByText(text))
    fireEvent.click(screen.getAllByText(/^\s*Reset .*profile/)[0]!)
    fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: /^Reset .*profile/ }))
    expect(store().inputs).toMatchObject({ p1CashBalance: 0, p1Salary: 0, p1BirthYear: 0 })
    expect(store().lastChange?.summary).toMatch(/profile.* reset to defaults$/i)
    fireEvent.click(screen.getByText('Undo'))
    expect(store().inputs).toBe(before)
    expect(toast()).toMatch(/^Undone: .*profile.* reset to defaults ✓Redo$/i)
  })
})

describe('TopBar Delete backup copies', () => {
  const open = () => {
    fireEvent.click(screen.getByText(/Settings/))
    fireEvent.click(screen.getByText('Reset or delete…'))
    fireEvent.click(screen.getByText(/Delete backup copies…/))
  }

  it('asks first, saying what goes and that pre-import and pre-upgrade copies are the only way back', () => {
    const clear = vi.fn().mockResolvedValue({ ok: true, removed: 3 })
    renderTopBar('dashboard', () => {}, undefined, clear)
    open()
    const text = screen.getByRole('dialog').textContent ?? ''
    expect(text).toContain('only way back to a plan you replaced')
    expect(text).toContain('as it was before an upgrade')
    expect(text).toContain('can’t be undone')
    expect(clear).not.toHaveBeenCalled()
  })

  it('cancelling deletes nothing', () => {
    const clear = vi.fn().mockResolvedValue({ ok: true, removed: 0 })
    renderTopBar('dashboard', () => {}, undefined, clear)
    open()
    fireEvent.click(screen.getByText('Cancel'))
    expect(screen.queryByRole('dialog')).toBeNull()
    expect(clear).not.toHaveBeenCalled()
  })

  it('confirming deletes, and the toast says how many', async () => {
    const clear = vi.fn().mockResolvedValue({ ok: true, removed: 3 })
    renderTopBar('dashboard', () => {}, undefined, clear)
    open()
    fireEvent.click(screen.getAllByText('Delete backup copies').pop()!)
    expect(clear).toHaveBeenCalledTimes(1)
    await screen.findByText('Deleted 3 backup files ✓')
  })

  it('shows why when the delete is refused', async () => {
    const clear = vi.fn().mockResolvedValue({ ok: false, reason: 'not read cleanly' })
    renderTopBar('dashboard', () => {}, undefined, clear)
    open()
    fireEvent.click(screen.getAllByText('Delete backup copies').pop()!)
    await screen.findByText('Backup copies were not deleted: not read cleanly')
  })
})

describe('Settings menu focus', () => {
  it('closes on Escape and gives focus back to the Settings button', () => {
    renderTopBar('dashboard')
    const button = screen.getByRole('button', { name: /Settings/ })
    fireEvent.click(button)
    screen.getByText(/Import JSON/).focus()
    fireEvent.keyDown(document.activeElement!, { key: 'Escape' })
    expect(screen.queryByText(/Import JSON/)).toBeNull()
    expect(document.activeElement).toBe(button)
  })

  it('leaves focus on the Settings button for the dialog it opens to return to', () => {
    let focused: Element | null = null
    renderTopBar('dashboard', () => { focused = document.activeElement })
    fireEvent.click(screen.getByText(/Settings/))
    fireEvent.click(screen.getByText(/Plan summary/))
    expect(focused).toBe(screen.getByText(/Settings ▾/))
  })
})

describe('TopBar Reset inputs', () => {
  beforeEach(() => {
    useInputsStore.getState().setSsDismissed('p1', true)
    useInputsStore.getState().setSsDismissed('p2', true)
  })

  it('clears the Social Security dismissals on Reset ALL', () => {
    renderTopBar('inputs')
    fireEvent.click(screen.getByText(/Settings/))
    fireEvent.click(screen.getByText('Reset or delete…'))
    fireEvent.click(screen.getByText('Reset ALL inputs to defaults'))
    const dialog = screen.getByRole('dialog', { name: 'Reset all inputs?' })
    expect(useInputsStore.getState().ssDismissed).toEqual({ p1: true, p2: true })
    fireEvent.click(within(dialog).getByRole('button', { name: 'Reset all inputs' }))
    expect(screen.queryByRole('dialog')).toBeNull()
    expect(useInputsStore.getState().ssDismissed).toEqual({ p1: false, p2: false })
  })

  it('resetting one person keeps the year the other balances are from', () => {
    useInputsStore.getState().loadPreset({ p1BirthYear: 1985, p2BirthYear: 1985, p1CashBalance: 5_000, p2CashBalance: 7_000, balancesYear: 2025 })
    renderTopBar('inputs')
    fireEvent.click(screen.getByText(/Settings/))
    fireEvent.click(screen.getByText('Reset or delete…'))
    fireEvent.click(screen.getByText('Reset a section…'))
    fireEvent.click(screen.getAllByText(/^\s*Reset .*profile/)[0]!)
    fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: /^Reset .*profile/ }))
    expect(useInputsStore.getState().inputs).toMatchObject({ p1CashBalance: 0, p2CashBalance: 7_000, balancesYear: 2025 })
  })

  it('Cancel closes the confirm dialog and resets nothing', () => {
    useInputsStore.getState().loadPreset({ p1CashBalance: 5_000 })
    renderTopBar('inputs')
    fireEvent.click(screen.getByText(/Settings/))
    fireEvent.click(screen.getByText('Reset or delete…'))
    fireEvent.click(screen.getByText('Reset ALL inputs to defaults'))
    fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Cancel' }))
    expect(screen.queryByRole('dialog')).toBeNull()
    expect(useInputsStore.getState().inputs.p1CashBalance).toBe(5_000)
  })

  it('marks every action that cannot be taken back in the menu and on its button as dangerous', () => {
    renderTopBar('inputs')
    fireEvent.click(screen.getByText(/Settings/))
    expect(screen.getByText('Reset or delete…').className).toContain('danger')
    fireEvent.click(screen.getByText('Reset or delete…'))
    for (const item of [/Delete backup copies…/, /Delete all my data…/, 'Reset ALL inputs to defaults']) expect(screen.getByText(item).className).toContain('danger')
    fireEvent.click(screen.getByText(/Delete backup copies…/))
    expect(within(screen.getByRole('dialog')).getByRole('button', { name: 'Delete backup copies' }).className).toContain('danger')
  })

  it('is offered on every tab, and opens the Inputs tab only for a reset', () => {
    const onNav = vi.fn()
    renderTopBar('dashboard', undefined, undefined, undefined, onNav)
    fireEvent.click(screen.getByText(/Settings/))
    fireEvent.click(screen.getByText('Reset or delete…'))
    expect(onNav).not.toHaveBeenCalled()
    fireEvent.click(screen.getByText('Reset ALL inputs to defaults'))
    expect(onNav).toHaveBeenCalledWith('inputs')
  })

  it('opens as a sub-menu and Back returns to the main Settings menu', () => {
    renderTopBar('inputs')
    fireEvent.click(screen.getByText(/Settings/))
    expect(screen.queryByText('Reset ALL inputs to defaults')).toBeNull()
    fireEvent.click(screen.getByText('Reset or delete…'))
    expect(screen.queryByText('Theme')).toBeNull()
    expect(screen.queryByText('Returns')).toBeNull()
    expect(screen.getByText('Reset a section…')).toBeTruthy()
    fireEvent.click(screen.getByText('‹ Back'))
    expect(screen.getByText('Theme')).toBeTruthy()
  })
})

describe('TopBar update check', () => {
  const RELEASES = 'https://github.com/bh1/Corollary/releases/latest'
  const clickCheck = () => {
    renderTopBar('dashboard')
    fireEvent.click(screen.getByText(/Settings/))
    expect(screen.getByText(`Updates and help · version ${__APP_VERSION__}`)).toBeTruthy()
    fireEvent.click(screen.getByText(/Check for updates/))
  }

  beforeEach(() => { checkForUpdate.mockReset(); openUrl.mockReset() })

  it('has no toggle and makes no request until the item is clicked', () => {
    renderTopBar('dashboard')
    fireEvent.click(screen.getByText(/Settings/))
    expect(screen.queryByText(/App update checks/)).toBeNull()
    expect(checkForUpdate).not.toHaveBeenCalled()
  })

  it('runs when another screen asks for it, and says it is looking', async () => {
    checkForUpdate.mockResolvedValue({ status: 'upToDate', latestVersion: 'v0.8.0', releaseUrl: RELEASES })
    renderTopBar('dashboard')
    act(() => { window.dispatchEvent(new Event(CHECK_FOR_UPDATES)) })
    expect(screen.getByText('Checking for updates…')).toBeTruthy()
    expect(checkForUpdate).toHaveBeenCalledTimes(1)
    expect(await screen.findByText(/You’re on the latest version/)).toBeTruthy()
  })

  it('says the app is current', async () => {
    checkForUpdate.mockResolvedValue({ status: 'upToDate', latestVersion: 'v0.8.0', releaseUrl: RELEASES })
    clickCheck()
    expect(await screen.findByText(/You’re on the latest version/)).toBeTruthy()
    expect(screen.queryByText('Download')).toBeNull()
  })

  it('says the releases page could not be reached', async () => {
    checkForUpdate.mockResolvedValue({ status: 'unreachable', latestVersion: null, releaseUrl: RELEASES })
    clickCheck()
    expect(await screen.findByText(/Couldn’t check for updates/)).toBeTruthy()
    expect(screen.queryByText(/latest version/)).toBeNull()
  })

  it('offers a download link when an update is available, without opening it automatically', async () => {
    checkForUpdate.mockResolvedValue({ status: 'updateAvailable', latestVersion: 'v0.9.0', releaseUrl: RELEASES })
    clickCheck()
    expect(await screen.findByText(/Version v0\.9\.0 is available/)).toBeTruthy()
    expect(openUrl).not.toHaveBeenCalled()
    fireEvent.click(screen.getByText('Download'))
    await vi.waitFor(() => expect(openUrl).toHaveBeenCalledWith(RELEASES))
  })

  it('installs from the toast, saving a pending edit first', async () => {
    const order: string[] = []
    const saveActive = vi.mocked((await import('../state/storage')).storage.saveActive)
    saveActive.mockImplementation(async () => { order.push('save') })
    const install = vi.fn(async (onProgress?: (f: number | null) => void) => { order.push('install'); onProgress?.(0.5) })
    checkForUpdate.mockResolvedValue({ status: 'updateAvailable', latestVersion: '0.9.0', releaseUrl: RELEASES, install })
    useInputsStore.getState().setSaveError(null)
    useInputsStore.setState({ ready: true })
    useInputsStore.getState().update('p1Salary', 123457)
    clickCheck()
    fireEvent.click(await screen.findByText('Install and restart'))
    await vi.waitFor(() => expect(install).toHaveBeenCalledOnce())
    expect(order).toEqual(['save', 'install'])
    expect(await screen.findByText(/Downloading version 0\.9\.0… 50%/)).toBeTruthy()
    expect(screen.queryByText('Download')).toBeNull()
  })

  it('does not install when the last edit could not be saved', async () => {
    const install = vi.fn()
    checkForUpdate.mockResolvedValue({ status: 'updateAvailable', latestVersion: '0.9.0', releaseUrl: RELEASES, install })
    useInputsStore.getState().setSaveError('disk full')
    clickCheck()
    fireEvent.click(await screen.findByText('Install and restart'))
    expect(await screen.findByText(/Not updating: your latest changes couldn’t be saved \(disk full\)/)).toBeTruthy()
    expect(install).not.toHaveBeenCalled()
    useInputsStore.getState().setSaveError(null)
  })

  it('offers the releases page when the install fails', async () => {
    checkForUpdate.mockResolvedValue({ status: 'updateAvailable', latestVersion: '0.9.0', releaseUrl: RELEASES, install: vi.fn().mockRejectedValue(new Error('The signature verification failed')) })
    useInputsStore.getState().setSaveError(null)
    clickCheck()
    fireEvent.click(await screen.findByText('Install and restart'))
    expect(await screen.findByText(/Couldn’t install the update: The signature verification failed/)).toBeTruthy()
    fireEvent.click(screen.getByText('Open releases page'))
    await vi.waitFor(() => expect(openUrl).toHaveBeenCalledWith(RELEASES))
  })
})

describe('TopBar sample tag', () => {
  it('marks a plan that is still the sample, and not a blank one', () => {
    act(() => useInputsStore.getState().loadPreset(AVERAGE_COUPLE_PRESET))
    renderTopBar('dashboard')
    expect(screen.getByText('Sample plan')).toBeTruthy()
    cleanup()
    act(() => useInputsStore.getState().reset())
    renderTopBar('dashboard')
    expect(screen.queryByText('Sample plan')).toBeNull()
  })
})

describe('TopBar scenario label', () => {
  const show = (workingFrom: React.ComponentProps<typeof TopBar>['workingFrom'], onOpenScenarios = () => {}) => {
    const { inputs, reset } = useInputsStore.getState()
    render(<TopBar activeTab="dashboard" onNav={() => {}} onExport={async () => 'saved'} onReadImport={async () => ({ ok: true, inputs, dropped: [] })} onApplyImport={async () => {}} onClearBackups={async () => ({ ok: true, removed: 0 })} onEraseAll={eraseAll} currentYear={2026} scenarios={[]} workingFrom={workingFrom} onOpenScenarios={onOpenScenarios} onOpenReport={() => {}} theme="dark" onThemeChange={() => {}} inputs={inputs} reset={reset} />)
  }

  it('names the loaded scenario, says when it is edited, and opens Scenarios', () => {
    const open = vi.fn()
    show({ id: 1, name: 'Early exit', edited: false }, open)
    const label = screen.getByRole('button', { name: /^Scenario:/ })
    expect(label.textContent).toBe('Scenario: Early exit')
    fireEvent.click(label)
    expect(open).toHaveBeenCalledTimes(1)
    cleanup()
    show({ id: 1, name: 'Early exit', edited: true })
    expect(screen.getByRole('button', { name: /^Scenario:/ }).textContent).toBe('Scenario: Early exit · edited')
  })

  it('shows nothing when no scenario is loaded', () => {
    show(null)
    expect(screen.queryByRole('button', { name: /^Scenario:/ })).toBeNull()
  })
})
