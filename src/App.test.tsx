// @vitest-environment jsdom
import { describe, it, expect, afterEach, beforeEach, vi } from 'vitest'
import React from 'react'
import { render, screen, fireEvent, cleanup, act, waitFor } from '@testing-library/react'
import App from './App'
import { useInputsStore } from './state/store'
import { visibleTourSteps } from './components/tourSteps'
import { resetCheckInHistoryCache } from './hooks/useCheckInHistory'
import { forgetStickyState } from './hooks/useStickyState'

vi.mock('./state/storage', async (orig) => {
  const actual = await orig<typeof import('./state/storage')>()
  const scenario = { id: 1, name: 'Saved plan', updatedAt: '2026-01-01T00:00:00.000Z', createdAt: '2026-01-01T00:00:00.000Z' }
  return {
    ...actual,
    storage: {
      loadActive: vi.fn(async () => (await import('./state/defaults')).DEF),
      saveActive: vi.fn().mockResolvedValue(undefined),
      backupBeforeImport: vi.fn().mockResolvedValue(undefined),
      loadHistory: vi.fn(async () => (await import('./state/checkInHistory')).emptyHistory()),
      listScenarios: vi.fn().mockResolvedValue([scenario]),
      loadScenario: vi.fn(async () => {
        const { DEF, AVERAGE_COUPLE_PRESET } = await import('./state/defaults')
        return { ...DEF, ...AVERAGE_COUPLE_PRESET }
      }),
      loadScenarios: vi.fn(async (ids: number[]) => {
        const { DEF, AVERAGE_COUPLE_PRESET } = await import('./state/defaults')
        return new Map(ids.map(id => [id, { ...DEF, ...AVERAGE_COUPLE_PRESET }]))
      }),
      saveScenario: vi.fn().mockResolvedValue(2),
      updateScenario: vi.fn().mockResolvedValue(undefined),
      renameScenario: vi.fn().mockResolvedValue(undefined),
      duplicateScenario: vi.fn().mockResolvedValue(3),
      deleteScenario: vi.fn().mockResolvedValue(undefined),
    },
  }
})

vi.mock('./components/ChartCanvas', () => ({
  ChartCanvas: () => null,
  chartDefaults: () => ({ plugins: { tooltip: {} }, scales: {} }),
  getCC: () => ({}),
}))

class StubWorker {
  onmessage: ((e: MessageEvent) => void) | null = null
  onerror: ((e: ErrorEvent) => void) | null = null
  postMessage() {}
  terminate() {}
  addEventListener() {}
  removeEventListener() {}
}
vi.stubGlobal('Worker', StubWorker)
vi.stubGlobal('ResizeObserver', class { observe() {} unobserve() {} disconnect() {} })
Element.prototype.scrollTo = () => {}

afterEach(cleanup)

beforeEach(() => {
  resetCheckInHistoryCache()
  useInputsStore.getState().reset()
  localStorage.clear()
  forgetStickyState()
})

async function fillPlan() {
  const { AVERAGE_COUPLE_PRESET } = await import('./state/defaults')
  const { update } = useInputsStore.getState()
  for (const [key, value] of Object.entries(AVERAGE_COUPLE_PRESET)) update(key as never, value as never)
}

const startHere = () => fireEvent.click(screen.getByRole('button', { name: /Start here|Resume setup|Revise setup/ }))
const splashButton = (name: string | RegExp) => screen.findByRole('button', { name })
const inputsShown = () => document.querySelector('.lg-layout') !== null
const sectionOpen = (id: string) => document.getElementById(`inputs-${id}-body`) !== null

async function openSocialSecurityFromHub() {
  localStorage.setItem('setupComplete', 'true')
  startHere()
  fireEvent.click(await splashButton('Open Your Plan →'))
  fireEvent.click(await screen.findByRole('button', { name: /^Social Security(?! Optimizer)/ }))
  await waitFor(() => expect(sectionOpen('social-security')).toBe(true))
  expect(screen.queryByText('Refine your plan')).toBeNull()
}

async function justTheInputsOpensFirstGroup() {
  startHere()
  fireEvent.click(await splashButton('Just the inputs, please'))
  await waitFor(() => expect(inputsShown()).toBe(true))
  expect(sectionOpen('people')).toBe(true)
  expect(sectionOpen('social-security')).toBe(false)
}

describe('App: an Inputs target does not outlive its navigation', () => {
  it('a hub card opens its section; after leaving through the sample path, "Just the inputs" opens the first group', async () => {
    render(<App />)
    await openSocialSecurityFromHub()

    startHere()
    fireEvent.click(await splashButton(/Load sample & go to dashboard/))
    await waitFor(() => expect(inputsShown()).toBe(false))

    await justTheInputsOpensFirstGroup()
  })

  it('the same holds after leaving through the sidebar Timeline link', async () => {
    render(<App />)
    await openSocialSecurityFromHub()

    fireEvent.click(screen.getByRole('button', { name: 'Timeline' }))
    await waitFor(() => expect(inputsShown()).toBe(false))

    await justTheInputsOpensFirstGroup()
  })
})

describe('App: the top-bar Compare button', () => {
  it('opens the picker window instead of navigating', async () => {
    render(<App />)
    fireEvent.click(screen.getByRole('button', { name: '⇌ Compare' }))
    expect(await screen.findByRole('dialog', { name: 'Compare scenarios' })).toBeTruthy()
    expect(screen.queryByText(/Working from/)).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: /Close/ }))
    expect(screen.queryByRole('dialog', { name: 'Compare scenarios' })).toBeNull()
  })
})

describe('App: trying a variant of a scenario', () => {
  const dialog = () => screen.queryByRole('dialog', { name: 'Scenarios' })
  const openScenarios = () => fireEvent.click(screen.getByRole('button', { name: /☰ Scenarios/ }))

  it('Load and Save close the dialog and say so, and an edited plan compares with its scenario in one click', async () => {
    const { storage } = await import('./state/storage')
    render(<App />)
    await waitFor(() => expect(screen.getByRole('button', { name: '☰ Scenarios (1)' })).toBeTruthy())
    openScenarios()
    fireEvent.click(screen.getByRole('button', { name: 'Load' }))
    await waitFor(() => expect(dialog()).toBeNull())
    expect(document.querySelector('.toast.show')?.textContent).toMatch(/Scenario “Saved plan” loaded ✓\s*Undo/)

    act(() => useInputsStore.getState().update('p1RetireAge', 64))
    openScenarios()
    fireEvent.click(screen.getByRole('button', { name: /Compare with “Saved plan”/ }))
    expect(dialog()).toBeNull()
    await waitFor(() => expect([...document.querySelectorAll('.cmp-summary-plan')].map(e => e.textContent)).toEqual(['ASaved plan', 'BCurrent plan (unsaved)']))
    expect(storage.saveScenario).not.toHaveBeenCalled()
    expect(storage.updateScenario).not.toHaveBeenCalled()

    openScenarios()
    fireEvent.click(screen.getByRole('button', { name: /Save as new/ }))
    fireEvent.change(screen.getByLabelText('New scenario name'), { target: { value: 'Later' } })
    fireEvent.click(screen.getByRole('button', { name: 'Save' }))
    await waitFor(() => expect(dialog()).toBeNull())
    expect(document.querySelector('.toast.show')?.textContent).toBe('Saved as “Later” ✓')
  })
})

describe('App: a Refine card deep link with the Inputs tab already active', () => {
  it('lands on the card\'s section, revealing hidden advanced fields for an advanced card', async () => {
    render(<App />)
    fireEvent.click(screen.getByRole('button', { name: '⚙ Inputs' }))
    await waitFor(() => expect(inputsShown()).toBe(true))
    expect(sectionOpen('people')).toBe(true)

    localStorage.setItem('setupComplete', 'true')
    startHere()
    fireEvent.click(await splashButton('Open Your Plan →'))
    fireEvent.click(await screen.findByRole('button', { name: /^Inherited IRAs & deferred comp/ }))
    await waitFor(() => expect(sectionOpen('inherited')).toBe(true))
    expect(screen.queryByText('Refine your plan')).toBeNull()

    startHere()
    fireEvent.click(await splashButton('Open Your Plan →'))
    fireEvent.click(await screen.findByRole('button', { name: /^Social Security(?! Optimizer)/ }))
    await waitFor(() => expect(sectionOpen('social-security')).toBe(true))
  })
})

describe('App: the Dashboard alerts honour Social Security dismissals', () => {
  it('drops a dismissed person\'s Social Security mention from the Needs attention list', async () => {
    await fillPlan()
    const { update } = useInputsStore.getState()
    update('p1SS', 0)
    update('p2SS', 0)
    update('p1HCCost', 0)
    update('p1Name', 'Alex')
    update('p2Name', 'Sam')
    render(<App />)
    const panel = () => document.querySelector('.plan-alerts')?.textContent ?? ''
    await waitFor(() => expect(panel()).toMatch(/Alex: Social Security/))
    expect(panel()).toMatch(/Sam: Social Security/)

    act(() => useInputsStore.getState().setSsDismissed('p1', true))
    expect(panel()).not.toMatch(/Alex: Social Security/)
    expect(panel()).toMatch(/Alex: healthcare costs/)
    expect(panel()).toMatch(/Sam: Social Security/)
  })
})

describe('App: an empty plan', () => {
  it('shows what is missing in place of results, and opens the section that holds it', async () => {
    render(<App />)
    expect(await screen.findByRole('heading', { name: 'Nothing to show yet' })).toBeTruthy()
    expect(document.querySelector('.plan-alerts')).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: 'Annual spending in retirement' }))
    await waitFor(() => expect(inputsShown()).toBe(true))
    expect(sectionOpen('spending')).toBe(true)
  })

  it('shows results once the basics are in', async () => {
    await fillPlan()
    render(<App />)
    await waitFor(() => expect(document.querySelector('[data-tour="dash-hero"]')).toBeTruthy())
    expect(screen.queryByText('Nothing to show yet')).toBeNull()
  })
})

describe('App: first launch', () => {
  it('opens the Setup Wizard welcome screen on its own, and closing it does not reopen it', async () => {
    const { rerender } = render(<App />)
    expect(screen.queryByText("Set up your plan")).toBeNull()

    act(() => { useInputsStore.setState({ firstRun: true }) })
    expect(await screen.findByText("Set up your plan")).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Walk me through it' })).toBeTruthy()

    fireEvent.click(screen.getByRole('button', { name: 'Close' }))
    await waitFor(() => expect(screen.queryByText("Set up your plan")).toBeNull())
    expect(useInputsStore.getState().firstRun).toBe(false)
    rerender(<App />)
    expect(screen.queryByText("Set up your plan")).toBeNull()
  })
})

describe('App: quick tour', () => {
  it('starts from Guided Setup on the Dashboard, finds every anchor in the real layout, and closes without touching setup state', async () => {
    await fillPlan()
    render(<App />)
    startHere()
    fireEvent.click(await splashButton('Take a quick tour'))
    await waitFor(() => expect(screen.queryByText('Set up your plan')).toBeNull())
    const steps = visibleTourSteps()
    expect(await screen.findByRole('dialog', { name: 'Quick tour' })).toBeTruthy()
    expect(document.querySelector('.tour-count')?.textContent).toBe(`1 of ${steps.length}`)
    expect(document.querySelector('.topbar-title')?.textContent).toBe('Dashboard')
    for (const step of steps) {
      if (step.targets) {
        await waitFor(() => expect(step.targets!.some(id => document.querySelector(`[data-tour="${id}"]`))).toBe(true))
      }
      fireEvent.click(screen.getByRole('button', { name: /Next →|Finish/ }))
    }
    await waitFor(() => expect(document.querySelector('.tour-layer')).toBeNull())
    expect(localStorage.getItem('setupComplete')).toBeNull()
  })

  it('Esc leaves the tour from any step', async () => {
    render(<App />)
    startHere()
    fireEvent.click(await splashButton('Take a quick tour'))
    await screen.findByRole('dialog', { name: 'Quick tour' })
    fireEvent.keyDown(document, { key: 'ArrowRight' })
    expect(document.querySelector('.tour-count')?.textContent?.startsWith('2 of')).toBe(true)
    fireEvent.keyDown(document, { key: 'Escape' })
    await waitFor(() => expect(document.querySelector('.tour-layer')).toBeNull())
  })
})

describe('App: plan summary report', () => {
  it('opens from Settings, waits for the simulation, and closes without printing', async () => {
    const print = vi.fn()
    const original = window.print
    window.print = print
    render(<App />)
    fireEvent.click(screen.getByText(/Settings/))
    fireEvent.click(screen.getByText(/Plan summary \(PDF\)/))
    const btn = await screen.findByRole('button', { name: 'Preparing…' })
    expect((btn as HTMLButtonElement).disabled).toBe(true)
    expect(document.querySelector('.report-page')).not.toBeNull()
    fireEvent.click(screen.getByRole('button', { name: 'Close' }))
    await waitFor(() => expect(document.querySelector('.report-overlay')).toBeNull())
    expect(print).not.toHaveBeenCalled()
    window.print = original
  })
})

describe('App: the Returns switch', () => {
  it('shows its banner for Historical, and Compare hides it while the chip stays', async () => {
    localStorage.setItem('corollary_return_model', 'historical')
    render(<App />)
    expect(screen.getByRole('button', { name: /Returns: Historical/ })).toBeTruthy()
    expect((await screen.findByRole('status')).textContent).toContain('Historical returns are on')
    fireEvent.click(screen.getByRole('button', { name: 'Back to assumed' }))
    expect(screen.queryByText(/Historical returns are on/)).toBeNull()
    expect(screen.getByRole('button', { name: /Returns: Assumed/ })).toBeTruthy()
  })
})

describe('App: moving between tabs', () => {
  const main = () => document.getElementById('main-content')!
  const title = () => document.querySelector('.topbar-title')?.textContent
  const click = (name: string) => fireEvent.click(screen.getByRole('button', { name }))
  const go = async (name: string) => {
    click(name)
    await waitFor(() => expect(title()).toBe(name))
  }
  const scrollTo = (top: number) => { main().scrollTop = top; fireEvent.scroll(main()) }

  it('opens a new tab at the top and a revisited one where it was left', async () => {
    await fillPlan()
    render(<App />)
    scrollTo(900)
    await go('CoastFIRE')
    expect(main().scrollTop).toBe(0)
    scrollTo(240)
    await go('Dashboard')
    expect(main().scrollTop).toBe(900)
    await go('CoastFIRE')
    expect(main().scrollTop).toBe(240)
  })

  it('forgets the positions when another plan is loaded', async () => {
    await fillPlan()
    render(<App />)
    scrollTo(900)
    await go('CoastFIRE')
    act(() => useInputsStore.getState().replaceAll({ ...useInputsStore.getState().inputs, p1Name: 'Morgan' }, 'Plan imported'))
    await go('Dashboard')
    expect(main().scrollTop).toBe(0)
  })

  it('never shows the loading placeholder, and marks the clicked item at once', async () => {
    await fillPlan()
    render(<App />)
    click('Real Estate')
    expect(document.querySelector('.tab-loading')).toBeNull()
    expect(screen.getByRole('button', { name: 'Real Estate' }).className).toContain('active')
    await waitFor(() => expect(title()).toBe('Real Estate'))
  })

  it('ends on the last tab of several quick clicks', async () => {
    await fillPlan()
    render(<App />)
    scrollTo(500)
    act(() => { click('CoastFIRE'); click('Net Worth'); click('Real Estate') })
    await waitFor(() => expect(title()).toBe('Real Estate'))
    expect(main().scrollTop).toBe(0)
    await go('Dashboard')
    expect(main().scrollTop).toBe(500)
  })

  it('an alert focuses the field behind it, over a remembered group, card and position', async () => {
    await fillPlan()
    act(() => useInputsStore.getState().update('swr', 0.09))
    render(<App />)
    click('⚙ Inputs')
    await waitFor(() => expect(title()).toBe('Inputs'))
    scrollTo(700)
    await go('Dashboard')
    click('Change withdrawal rate →')
    await waitFor(() => expect(title()).toBe('Inputs'))
    await waitFor(() => expect((document.activeElement as HTMLInputElement).value).toBe('9.00'))
    expect(document.activeElement!.closest('#inputs-spending')).not.toBeNull()
    const field = document.activeElement as HTMLInputElement
    expect([field.selectionStart, field.selectionEnd]).toEqual([0, 4])
    expect(main().scrollTop).not.toBe(700)
  })

  it('a Command-K result focuses the exact field, and the first letters typed are kept', async () => {
    await fillPlan()
    render(<App />)
    fireEvent.keyDown(window, { key: 'k', metaKey: true })
    const box = screen.getByRole('combobox')
    expect(document.activeElement).toBe(box)
    fireEvent.change(box, { target: { value: 'mortgage rate' } })
    fireEvent.click(screen.getAllByRole('option').find(o => o.textContent?.includes('Inputs →'))!)
    await waitFor(() => expect(document.activeElement!.closest('#inputs-home')).not.toBeNull())
    expect(document.activeElement!.tagName).toBe('INPUT')
  })
})

describe('App: undo and redo keys', () => {
  const spend = () => useInputsStore.getState().inputs.annualSpend
  const press = (key: string, mods: object = { metaKey: true }) => fireEvent.keyDown(document.activeElement ?? window, { key, ...mods })
  const toast = () => document.querySelector('.toast')!.textContent
  const start = async () => {
    await fillPlan()
    act(() => useInputsStore.getState().setInputs({ ...useInputsStore.getState().inputs, annualSpend: 50_000 }))
    render(<App />)
    act(() => useInputsStore.getState().update('annualSpend', 60_000))
  }

  it.each([
    ['Mac', { metaKey: true }, ['z', { metaKey: true, shiftKey: true }]],
    ['Windows', { ctrlKey: true }, ['y', { ctrlKey: true }]],
    ['Windows, the other redo', { ctrlKey: true }, ['Z', { ctrlKey: true, shiftKey: true }]],
  ] as const)('work from any tab (%s) and say what they did', async (_, undo, [redoKey, redo]) => {
    await start()
    fireEvent.click(screen.getByRole('button', { name: 'Timeline' }))
    await waitFor(() => expect(document.querySelector('.topbar-title')?.textContent).toBe('Timeline'))
    expect(press('z', undo)).toBe(false)
    expect(spend()).toBe(50_000)
    expect(toast()).toContain('Undone:')
    press(redoKey, redo)
    expect(spend()).toBe(60_000)
    expect(toast()).toContain('Redone:')
  })

  it('leave a field with unconfirmed typing, and an open dialog, alone', async () => {
    await start()
    fireEvent.click(screen.getByRole('button', { name: '⚙ Inputs' }))
    await waitFor(() => expect(inputsShown()).toBe(true))
    const field = document.querySelector<HTMLInputElement>('.lg-layout input[data-confirms]')!
    act(() => field.focus())
    fireEvent.change(field, { target: { value: 'half typed' } })
    expect(press('z')).toBe(true)
    expect(spend()).toBe(60_000)
    fireEvent.keyDown(field, { key: 'Escape' })
    act(() => (document.activeElement as HTMLElement).blur())
    fireEvent.keyDown(window, { key: 'k', metaKey: true })
    act(() => (document.activeElement as HTMLElement).blur())
    press('z')
    expect(spend()).toBe(60_000)
    fireEvent.keyDown(screen.getByRole('combobox'), { key: 'Escape' })
    press('z')
    expect(spend()).toBe(50_000)
  })

  it('undo the plan from a field just confirmed with Enter', async () => {
    await start()
    fireEvent.click(screen.getByRole('button', { name: '⚙ Inputs' }))
    await waitFor(() => expect(inputsShown()).toBe(true))
    act(() => document.querySelector<HTMLInputElement>('.lg-layout input[data-confirms]')!.focus())
    expect(press('z')).toBe(false)
    expect(spend()).toBe(50_000)
  })

  it('undo a value changed in the Tab inputs panel, from the field it was confirmed in, and stop at one being typed', async () => {
    await start()
    fireEvent.click(await screen.findByRole('button', { name: /^View inputs for Dashboard/ }))
    const field = screen.getByRole<HTMLInputElement>('textbox', { name: 'Retirement spend' })
    act(() => field.focus())
    fireEvent.change(field, { target: { value: '70000' } })
    expect(press('z')).toBe(true)
    expect(spend()).toBe(60_000)
    fireEvent.keyDown(field, { key: 'Enter' })
    expect(spend()).toBe(70_000)
    expect(document.activeElement).toBe(field)
    expect(press('z')).toBe(false)
    expect(spend()).not.toBe(70_000)
    expect(field.value).not.toBe('70,000')
    expect(document.activeElement).toBe(field)
  })

  it('leave the plan alone while the check-in form is being filled in, and act on it again once it is closed', async () => {
    const { storage } = await import('./state/storage')
    const { addBaseline, emptyHistory, upsertCheckIn } = await import('./state/checkInHistory')
    const tracked = addBaseline(emptyHistory(), { createdAt: '2026-01-05T12:00:00.000Z', baselineYear: 2026, inflation: 0.03, projectedPath: [{ year: 2026, combined: 90_000 }, { year: 2027, combined: 99_000 }], projectedSpend: [], mcBands: [], returnModel: 'assumed' }).history
    vi.mocked(storage.loadHistory).mockResolvedValueOnce(upsertCheckIn(tracked, { date: '2026-01-05', balances: { p1CashBalance: 90_000 } }).history)
    await start()
    fireEvent.click(screen.getByRole('button', { name: 'Net Worth' }))
    fireEvent.click(await screen.findByRole('button', { name: '+ New check-in' }))
    const cash = screen.getAllByLabelText(/^Cash, /)[0]!
    act(() => cash.focus())
    fireEvent.change(cash, { target: { value: '95000' } })
    fireEvent.blur(cash)
    act(() => cash.focus())
    expect(press('z')).toBe(true)
    act(() => cash.blur())
    press('z')
    act(() => screen.getByLabelText('Also update my plan').focus())
    press('z')
    expect(spend()).toBe(60_000)
    expect((cash as HTMLInputElement).value).toBe('95,000')
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }))
    press('z')
    expect(spend()).toBe(50_000)
  })

  it('say so when there is nothing left', async () => {
    await start()
    press('z')
    press('z')
    expect([spend(), toast()]).toEqual([50_000, 'Nothing to undo'])
    act(() => useInputsStore.getState().setInputs(useInputsStore.getState().inputs))
    press('y', { ctrlKey: true })
    expect(toast()).toBe('Nothing to redo')
  })
})

describe('App: Search', () => {
  const pick = async (query: string, row: string) => {
    fireEvent.click(screen.getByRole('button', { name: 'Search' }))
    fireEvent.change(screen.getByRole('combobox'), { target: { value: query } })
    fireEvent.click(screen.getAllByRole('option').find(o => o.textContent?.includes(row))!)
  }

  it('opens from the top bar and from the Inputs tab', async () => {
    await fillPlan()
    render(<App />)
    fireEvent.click(screen.getByRole('button', { name: 'Search' }))
    expect(document.activeElement).toBe(screen.getByRole('combobox'))
    fireEvent.keyDown(screen.getByRole('combobox'), { key: 'Escape' })
    fireEvent.click(screen.getByRole('button', { name: '⚙ Inputs' }))
    await waitFor(() => expect(inputsShown()).toBe(true))
    fireEvent.click(screen.getByRole('button', { name: /^Search the inputs/ }))
    expect(screen.getByRole('combobox')).toBeTruthy()
  })

  it('exports, imports, undoes, compares and starts a check-in', async () => {
    await fillPlan()
    render(<App />)
    const file = document.querySelector<HTMLInputElement>('input[type="file"]')!
    const opened = vi.spyOn(file, 'click').mockImplementation(() => {})
    await pick('import', 'Import a plan')
    expect(opened).toHaveBeenCalledTimes(1)
    act(() => useInputsStore.getState().setInputs({ ...useInputsStore.getState().inputs, annualSpend: 50_000 }))
    act(() => useInputsStore.getState().update('annualSpend', 60_000))
    await pick('undo', 'Undo the last change')
    expect(useInputsStore.getState().inputs.annualSpend).toBe(50_000)
    await pick('compare', 'Compare scenarios…')
    expect(screen.getByRole('dialog', { name: 'Compare scenarios' })).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: /Close/ }))
    await pick('check in', 'New check-in')
    await waitFor(() => expect(document.getElementById('check-ins')).toBeTruthy())
  })
})

describe('Dashboard warnings that act in place', () => {
  const atYear = async (year: number) => {
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(new Date(year, 0, 2, 12))
    await fillPlan()
    act(() => useInputsStore.getState().update('balancesYear', 2026))
  }
  afterEach(() => {
    vi.useRealTimers()
    vi.unstubAllGlobals()
    vi.stubGlobal('Worker', StubWorker)
    vi.stubGlobal('ResizeObserver', class { observe() {} unobserve() {} disconnect() {} })
  })

  it('"Balances are still correct" clears the warning without touching a balance, and Undo brings it back', async () => {
    await atYear(2027)
    render(<App />)
    expect(await screen.findByText(/Your account balances are from 2026, but the plan starts in 2027/)).toBeTruthy()
    const before = useInputsStore.getState().inputs
    fireEvent.click(screen.getByRole('button', { name: 'Balances are still correct' }))
    expect(screen.queryByText(/Your account balances are from/)).toBeNull()
    expect(useInputsStore.getState().inputs).toEqual({ ...before, balancesYear: 2027 })
    expect(document.activeElement?.id).toBe('main-content')
    act(() => useInputsStore.getState().undoLastChange())
    expect(screen.getByText(/Your account balances are from 2026/)).toBeTruthy()
  })

  it('"Update balances" opens the check-ins on Net Worth and goes to them', async () => {
    const into = vi.fn()
    Element.prototype.scrollIntoView = into
    await atYear(2027)
    render(<App />)
    fireEvent.click(await screen.findByRole('button', { name: 'Update balances →' }))
    expect(await screen.findByRole('button', { name: 'Update balances and start tracking' })).toBeTruthy()
    await waitFor(() => expect(document.activeElement?.id).toBe('check-ins'))
    expect(into).toHaveBeenCalled()
  })

  it('the old-tax-figures warning goes online only when its button is clicked', async () => {
    const fetch = vi.fn().mockRejectedValue(new Error('offline'))
    vi.stubGlobal('fetch', fetch)
    await atYear(2040)
    render(<App />)
    const button = await screen.findByRole('button', { name: 'Check for updates' })
    expect(fetch).not.toHaveBeenCalled()
    fireEvent.click(button)
    expect(await screen.findByText(/Couldn’t check for updates/)).toBeTruthy()
    expect(fetch).toHaveBeenCalledTimes(1)
  })
})

describe('App: the plan\'s results beside the inputs', () => {
  const line = () => document.querySelector('.results-line')
  const panel = () => screen.queryByRole('complementary', { name: /^Inputs for / })
  const openPanel = async () => fireEvent.click(await screen.findByRole('button', { name: /^View inputs for/ }))

  it('are a line on Inputs only, outside the part that scrolls, and only once there is a plan', async () => {
    render(<App />)
    fireEvent.click(screen.getByRole('button', { name: '⚙ Inputs' }))
    await waitFor(() => expect(inputsShown()).toBe(true))
    expect(line()).toBeNull()
    await act(fillPlan)
    expect(line()).not.toBeNull()
    expect(document.getElementById('main-content')!.contains(line())).toBe(false)
    expect(document.getElementById('main-content')!.previousElementSibling).toBe(line())
    fireEvent.click(screen.getByRole('button', { name: 'Timeline' }))
    await waitFor(() => expect(inputsShown()).toBe(false))
    expect(line()).toBeNull()
  })

  it('compare with the plan just before the last change, not with an older one', async () => {
    await fillPlan()
    const { setInputs, update } = useInputsStore.getState()
    act(() => setInputs({ ...useInputsStore.getState().inputs, p1Trad401kBalance: 100_000 }))
    render(<App />)
    fireEvent.click(screen.getByRole('button', { name: '⚙ Inputs' }))
    await waitFor(() => expect(line()).not.toBeNull())
    const portfolio = () => document.querySelector('[data-result="atRetirement"]')!
    const first = portfolio().querySelector('.hr-num')!.textContent
    act(() => update('p1Trad401kBalance', 900_000))
    const second = portfolio().querySelector('.hr-num')!.textContent
    expect(portfolio().querySelector('.hr-status')!.textContent).toBe(`was ${first}`)
    // Later than edits made together, which undo as one step.
    const later = vi.spyOn(Date, 'now').mockReturnValue(Date.now() + 60_000)
    act(() => update('p1RetireAge', 50))
    later.mockRestore()
    expect(portfolio().querySelector('.hr-status')!.textContent).toBe(`was ${second}`)
  })

  it('leave the tab in use beside the open panel, which follows it and closes on Inputs', async () => {
    await fillPlan()
    render(<App />)
    await openPanel()
    expect(document.querySelector('[aria-modal="true"]')).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: 'CoastFIRE' }))
    await waitFor(() => expect(panel()?.getAttribute('aria-label')).toBe('Inputs for CoastFIRE'))
    const returns = () => screen.getByRole('button', { name: /^Returns:/ }).className
    expect(returns()).not.toContain('unused')
    fireEvent.click(screen.getByRole('button', { name: 'Close inputs' }))
    expect(returns()).toContain('unused')
    await openPanel()
    fireEvent.click(screen.getByRole('button', { name: '⚙ Inputs' }))
    await waitFor(() => expect(inputsShown()).toBe(true))
    expect(panel()).toBeNull()
  })

  it('stay open under the search box, and close for the wizard', async () => {
    await fillPlan()
    render(<App />)
    await openPanel()
    fireEvent.keyDown(window, { key: 'k', metaKey: true })
    const search = screen.getByRole('combobox')
    fireEvent.keyDown(search, { key: 'Escape' })
    expect(screen.queryByRole('combobox')).toBeNull()
    expect(panel()).not.toBeNull()
    startHere()
    await screen.findByRole('dialog', { name: 'Guided setup' })
    expect(panel()).toBeNull()
  })
})
