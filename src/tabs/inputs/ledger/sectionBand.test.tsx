// @vitest-environment jsdom
import { describe, it, expect, afterEach, beforeEach, vi } from 'vitest'
import React from 'react'
import { render, screen, fireEvent, cleanup } from '@testing-library/react'
import type { FireInputs } from '../../../types/index'
import { DEF } from '../../../state/defaults'
import { deriveAges, useInputsStore } from '../../../state/store'
import { SectionBand } from './SectionBand'
import { REVEAL_ALL } from './rowBlocks'
import { getSection } from '../sections'

vi.mock('../../../state/storage', async (orig) => {
  const actual = await orig<typeof import('../../../state/storage')>()
  return { ...actual, storage: { loadActive: vi.fn(), saveActive: vi.fn().mockResolvedValue(undefined) } }
})

afterEach(cleanup)

beforeEach(() => {
  useInputsStore.getState().setSsDismissed('p1', false)
  useInputsStore.getState().setSsDismissed('p2', false)
})

const BASE: FireInputs = deriveAges({ ...DEF, p1Name: 'Alex', p2Name: 'Sam' })

function renderSection(sectionId: string, overrides: Partial<FireInputs>, mode: 'normal' | 'advanced' = 'advanced') {
  const update = vi.fn()
  const inputs = { ...BASE, ...overrides }
  const reveal = mode === 'advanced' ? REVEAL_ALL : { touched: new Set<string>(), expanded: false }
  const utils = render(<SectionBand section={getSection(sectionId)!} inputs={inputs} update={update} onNav={() => {}} reveal={reveal} onShowMore={() => {}} open onToggle={() => {}} />)
  return { update, ...utils }
}

function filingOptions(container: HTMLElement): { value: string; disabled: boolean }[] {
  const select = container.querySelector<HTMLSelectElement>('#filing-status-select')!
  return Array.from(select.options).map(o => ({ value: o.value, disabled: o.disabled }))
}

/** A field's tip is in the page as its hidden description, so text is looked for outside those. */
const NOT_TIP = { ignore: '[hidden]' }

describe('filing status select', () => {
  it('offers only Married filing jointly with the partner on', () => {
    const { container } = renderSection('filing', { p2Enabled: 1, filingStatus: 'mfj' })
    expect(filingOptions(container)).toEqual([{ value: 'mfj', disabled: false }])
    expect(screen.queryByText('Switch to Married filing jointly')).toBeNull()
  })

  it('offers Married filing jointly, Single and Head of household with the partner off', () => {
    const { container } = renderSection('filing', { p2Enabled: 0, filingStatus: 'single' })
    expect(filingOptions(container)).toEqual([{ value: 'mfj', disabled: false }, { value: 'single', disabled: false }, { value: 'hoh', disabled: false }])
  })

  it('selects a stored head of household with the partner off, and writes the choice', () => {
    const { container, update } = renderSection('filing', { p2Enabled: 0, filingStatus: 'hoh' })
    const select = container.querySelector<HTMLSelectElement>('#filing-status-select')!
    expect(select.value).toBe('hoh')
    fireEvent.change(select, { target: { value: 'single' } })
    expect(update).toHaveBeenCalledWith('filingStatus', 'single')
  })

  it('switching a partner on and off again goes back to head of household', () => {
    useInputsStore.setState({ inputs: { ...BASE, p2Enabled: 0, filingStatus: 'hoh' } })
    function Live(): React.JSX.Element {
      const { inputs, update } = useInputsStore()
      return <SectionBand section={getSection('people')!} inputs={inputs} update={update} onNav={() => {}} reveal={REVEAL_ALL} onShowMore={() => {}} open onToggle={() => {}} />
    }
    render(<Live />)
    const toggle = screen.getByRole('switch', { name: /Planning with a partner/ })
    fireEvent.click(toggle)
    expect(useInputsStore.getState().inputs.filingStatus).toBe('mfj')
    fireEvent.click(toggle)
    expect(useInputsStore.getState().inputs).toMatchObject({ p2Enabled: 0, filingStatus: 'hoh' })
  })

  it.each([[3, 2, 3], [0, 0, 0]])('switching the partner off and on takes them out of a household of %i and puts them back', (start, solo, back) => {
    useInputsStore.setState({ inputs: { ...BASE, p2Enabled: 1, filingStatus: 'mfj', acaHouseholdSize: start } })
    function Live(): React.JSX.Element {
      const { inputs, update } = useInputsStore()
      return <SectionBand section={getSection('people')!} inputs={inputs} update={update} onNav={() => {}} reveal={REVEAL_ALL} onShowMore={() => {}} open onToggle={() => {}} />
    }
    render(<Live />)
    const toggle = screen.getByRole('switch', { name: /Planning with a partner/ })
    fireEvent.click(toggle)
    expect(useInputsStore.getState().inputs).toMatchObject({ p2Enabled: 0, acaHouseholdSize: solo })
    fireEvent.click(toggle)
    expect(useInputsStore.getState().inputs).toMatchObject({ p2Enabled: 1, acaHouseholdSize: back })
  })

  it('marks a stored head of household as unsupported with the partner on, and switches it to mfj', () => {
    const { container, update } = renderSection('filing', { p2Enabled: 1, filingStatus: 'hoh' })
    const select = container.querySelector<HTMLSelectElement>('#filing-status-select')!
    expect(select.value).toBe('hoh')
    expect(filingOptions(container)).toEqual([{ value: 'mfj', disabled: false }, { value: 'hoh', disabled: true }])
    expect(select.selectedOptions[0].textContent).toMatch(/Head of household.*not supported/)
    fireEvent.click(screen.getByText('Switch to Married filing jointly'))
    expect(update).toHaveBeenCalledWith('filingStatus', 'mfj')
  })

  it('marks a stored single as unsupported with the partner on, and switches it to mfj', () => {
    const { container, update } = renderSection('filing', { p2Enabled: 1, filingStatus: 'single' })
    const select = container.querySelector<HTMLSelectElement>('#filing-status-select')!
    expect(select.value).toBe('single')
    expect(filingOptions(container)).toEqual([{ value: 'mfj', disabled: false }, { value: 'single', disabled: true }])
    expect(select.selectedOptions[0].textContent).toMatch(/not supported/)
    fireEvent.click(screen.getByText('Switch to Married filing jointly'))
    expect(update).toHaveBeenCalledWith('filingStatus', 'mfj')
  })
})

describe('partner toggle', () => {
  it('sets p2Enabled and filingStatus together', () => {
    const on = renderSection('people', { p2Enabled: 0, filingStatus: 'single' })
    fireEvent.click(on.container.querySelector('[role="switch"]')!)
    expect(on.update.mock.calls).toEqual([['p2Enabled', 1], ['filingStatus', 'mfj']])
    cleanup()

    const off = renderSection('people', { p2Enabled: 1, filingStatus: 'mfj' })
    fireEvent.click(off.container.querySelector('[role="switch"]')!)
    expect(off.update.mock.calls).toEqual([['p2Enabled', 0], ['filingStatus', 'single']])
  })
})

describe('Roth phase-out note', () => {
  const couple = { p2Enabled: 1, filingStatus: 'mfj', p1Salary: 100_000, p2Salary: 50_000, p1RothContrib: 7_000 } as const

  it('shows the yearly MFJ band when combined income falls inside it', () => {
    renderSection('iras', { ...couple, rothPhaseoutMFJLo: 140_000, rothPhaseoutMFJHi: 160_000 })
    const note = screen.getByText('Only $3,750 allowed: income of $150,000 is in the Roth phase-out range ($140,000–$160,000).')
    expect(note.closest('[data-column]')!.getAttribute('data-column')).toBe('p1')
  })

  it('shows nothing when combined income is below the band', () => {
    renderSection('iras', { ...couple, rothPhaseoutMFJLo: 200_000, rothPhaseoutMFJHi: 210_000 })
    expect(screen.queryByText(/Roth phase-out/, NOT_TIP)).toBeNull()
  })
})

describe('Advanced-only data in Simple mode', () => {
  it('is not announced on the section', () => {
    renderSection('wages', { p2Enabled: 0, p1SalaryCap: 250_000 }, 'normal')
    expect(screen.queryByText(/hidden in Simple mode/i)).toBeNull()
    expect(screen.queryByText('Show in Advanced')).toBeNull()
  })
})

describe('Social Security dismissal control', () => {
  it('sets the store dismissal for that person only', () => {
    const { container } = renderSection('social-security', { p2Enabled: 1, p1SS: 0, p2SS: 0 })
    expect(container.querySelectorAll('[role="switch"]')).toHaveLength(3)
    fireEvent.click(screen.getByRole('switch', { name: 'No Social Security benefit?, Sam' }))
    expect(useInputsStore.getState().ssDismissed).toEqual({ p1: false, p2: true })
  })

  it('is hidden while that person has a benefit', () => {
    const { container } = renderSection('social-security', { p2Enabled: 1, p1SS: 20_000, p2SS: 0 })
    expect(container.querySelectorAll('[role="switch"]')).toHaveLength(2)
  })
})

describe('spending section', () => {
  it('keeps the spending-phase pointer and the target line on the Inputs tab', () => {
    const { container } = renderSection('spending', { annualSpend: 60000, swr: 0.04, p1RetireAge: 60 })
    expect(container.textContent).toMatch(/A spending phase that covers an age/)
    expect(container.textContent).toMatch(/FIRE target today, before Social Security/)
  })

  it("shows the engine's target before Social Security, with a switched-off partner's healthcare left out", () => {
    const plan: Partial<FireInputs> = { p2Enabled: 0, annualSpend: 80_000, p1HCCost: 14_400, p1RetireAge: 60, swr: 0.04 }
    const line = (over: Partial<FireInputs>) => {
      const { container, unmount } = renderSection('spending', { ...plan, ...over })
      const text = container.textContent!.match(/FIRE target today, before Social Security\$[\d.,]+M?/)![0]
      unmount()
      return text
    }
    expect(line({ p2HCCost: 14_400 })).toBe(line({ p2HCCost: 0 }))
    expect(line({ p1HCCost: 28_800 })).not.toBe(line({}))
    expect(line({ p1SS: 60_000 })).toBe(line({ p1SS: 0 }))
  })
})

describe('income sections carry no automatic explanatory text', () => {
  it('shows a tip icon once per field, on Person 1 only', () => {
    const { container } = renderSection('wages', { p2Enabled: 1, p1Salary: 0, p2Salary: 0 })
    expect(container.querySelectorAll('.tooltip-ic')).toHaveLength(2)
    expect(screen.queryByText(/No income entered/)).toBeNull()
  })

  it('has no section-title tip or notes on wages, self-employment, pensions or Social Security', () => {
    for (const id of ['wages', 'self-employment', 'pensions', 'social-security']) {
      const { container, unmount } = renderSection(id, { p2Enabled: 1 })
      expect(container.querySelector('.ct .tooltip-ic')).toBeNull()
      expect(container.querySelector('.note')).toBeNull()
      unmount()
    }
  })

  it('pensions: no empty-state text, and COLA and survivor continuation carry tips', () => {
    const { container, unmount } = renderSection('pensions', { pensions: [] })
    expect(screen.queryByText(/No pensions modeled/)).toBeNull()
    expect(container.querySelectorAll('.tooltip-ic')).toHaveLength(0)
    unmount()
    const withOne = renderSection('pensions', { pensions: [{ label: 'Plan', person: 'p1', monthlyAmount: 1000, startAge: 60, colaPct: 0, survivorContinuationPct: 0 }] })
    expect(withOne.container.querySelectorAll('.tooltip-ic')).toHaveLength(2)
  })
})

describe('inert rows stay hidden until their switch is on', () => {
  it('SEPP shows only the toggle while SEPP is off', () => {
    const off = renderSection('sepp', { sepp72tEnabled: 0 })
    expect(off.container.textContent).toContain('Take 72(t) payments?')
    expect(off.container.textContent).not.toContain('Applicable federal rate')
    off.unmount()
    const on = renderSection('sepp', { sepp72tEnabled: 1 })
    expect(on.container.textContent).toContain('Applicable federal rate')
  })

  it('bridge income asks for its amount and age window only once its switch is on, per person', () => {
    const none = renderSection('bridge', { p1BridgeEnabled: 0, p2Enabled: 0, filingStatus: 'single' })
    expect(none.container.querySelectorAll('input')).toHaveLength(0)
    none.unmount()
    const set = renderSection('bridge', { p1BridgeEnabled: 1, p1BridgeIncome: 20000, p2Enabled: 0, filingStatus: 'single' })
    expect(set.container.querySelectorAll('input')).toHaveLength(3)
  })

  it('bridge income asks what kind it is, only once its switch is on', () => {
    const none = renderSection('bridge', { p1BridgeEnabled: 0 })
    expect(none.container.textContent).not.toContain('Kind of bridge income')
    none.unmount()
    const set = renderSection('bridge', { p1BridgeEnabled: 1, p1BridgeIncome: 20000, p2Enabled: 0, filingStatus: 'single', p1BridgeType: 'selfEmployed' })
    const select = set.container.querySelector<HTMLSelectElement>('#bridge-type-select-p1BridgeType')!
    expect(Array.from(select.options).map(o => o.value)).toEqual(['selfEmployed', 'wage'])
    fireEvent.change(select, { target: { value: 'wage' } })
    expect(set.update).toHaveBeenCalledWith('p1BridgeType', 'wage')
  })
})

describe('social security section', () => {
  it('offers the guided setup button', () => {
    renderSection('social-security', {})
    expect(screen.getByRole('button', { name: 'Guided Social Security setup' })).toBeTruthy()
  })
})

describe('a home owned now', () => {
  const owned: Partial<FireInputs> = { homeEnabled: 1, homeOwnedNow: 1, homeValueToday: 420_000, homeBalanceOwed: 180_000, homeMonthlyPI: 1_300, homeYearsLeft: 17 }

  it('shows the interest rate the balance, payment and years imply, unless none fits', () => {
    expect(renderSection('home', owned).container.textContent).toMatch(/Interest rate these imply\s*4\.\d\d%/)
    cleanup()
    const misfit = renderSection('home', { ...owned, homeMonthlyPI: 600 }).container.textContent
    expect(misfit).not.toContain('Interest rate these imply')
    expect(misfit).toContain("can't pay the mortgage off in that time")
  })
})

describe('housing in retirement', () => {
  const plan: Partial<FireInputs> = { p1Age: 40, p1RetireAge: 60, p2Enabled: 0, homeEnabled: 1, homePurchasePrice: 400_000, homePurchaseP1Age: 42, homeMortgageTerm: 30, homeExtraMonthlyPayment: 0, homeKeepAtRetire: 1 }

  it.each(['spending', 'home'])('shows what the plan adds, by stage, in the %s section', sectionId => {
    const { container } = renderSection(sectionId, plan)
    expect(container.textContent).toContain('age 60 (home with mortgage)')
    expect(container.textContent).toContain('age 72 (home, mortgage paid off)')
  })

  it.each(['spending', 'home'])('says rent is not included without a home in the %s section', sectionId => {
    const { container } = renderSection(sectionId, { ...plan, homeEnabled: 0 })
    expect(container.textContent).toContain('$0, rent not included')
  })
})
