// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest'
import React, { useCallback, useMemo, useState } from 'react'
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { BASE } from '../calc/__fixtures__/baseInputs'
import { withDerivedTaxRates } from '../calc/engine'
import { fmt$ } from '../format/index'
import { inputsTargetFor } from '../tabs/inputs/sections'
import { TAB_INPUTS } from '../tabs/tabInputs'
import type { FireInputs, FireStore } from '../types/index'
import { getInputWarnings } from '../utils/planWarnings'
import { TRACES } from './registry'
import { AppFrame, TabInputsPanel, TabInputsPill } from './TabInputsPanel'
import { TraceProvider } from './TraceContext'
import { TraceDismissWhen, TracePanel, TraceStrip } from './TracePanel'
import { TraceValue } from './TraceValue'

vi.mock('../hooks/useMonteCarloWorker', () => ({ useMonteCarloWorker: () => ({ result: null, loading: true, error: null }) }))
vi.mock('../hooks/useEarliestFireWorker', () => ({ useEarliestFireWorker: () => ({ result: null, loading: true, error: null }) }))

afterEach(cleanup)

const plan = (over: Partial<FireInputs> = {}): FireInputs => withDerivedTaxRates({ ...BASE, ...over })
const coastOf = (I: FireInputs) => TRACES.coastFire.compute(I)
const roth = () => plan({ p1RothConvertAmt: 40000, rothConvertFillTarget: 0, p1RothConvertOn: 1 as const, p1RothConvertStartAge: 40, p1RothConvertEndAge: 50 })

interface Props { inputs?: FireInputs; tab?: string; onNav?: (tab: string, target?: string) => void; dialog?: boolean; blocked?: boolean; onUpdate?: (key: string, value: unknown) => void }

function Harness({ inputs = plan(), tab = 'roth', onNav = () => {}, dialog = false, blocked = false, onUpdate }: Props) {
  const [edits, setEdits] = useState<Partial<FireInputs>>({})
  const I = useMemo(() => ({ ...inputs, ...edits }), [inputs, edits])
  const update = useCallback((key: string, value: unknown) => { onUpdate?.(key, value); setEdits(e => ({ ...e, [key]: value })) }, [onUpdate]) as FireStore['update']
  return (
    <TraceProvider inputs={I} onNav={onNav}>
      <AppFrame>
        <main id="main-content" tabIndex={-1}>
          <button type="button">On the tab</button>
          <TraceValue id="coastFire" inputs={I} displayed={coastOf(I)}>{fmt$(coastOf(I))}</TraceValue>
        </main>
        <TraceStrip />
        <TabInputsPill tab={tab} />
        <TabInputsPanel tab={tab} update={update} blocked={blocked} />
        <TracePanel />
        <TraceDismissWhen when={dialog} />
      </AppFrame>
    </TraceProvider>
  )
}

const pill = () => screen.getByRole('button', { name: /^View inputs for/ })
const openPanel = () => fireEvent.click(pill())
const panel = () => screen.getByRole('complementary', { name: /^Inputs for / })
const noPanel = () => expect(screen.queryByRole('complementary')).toBeNull()
const box = (name: string) => within(panel()).getByRole<HTMLInputElement>('textbox', { name })
const type = (el: HTMLElement, text: string) => { fireEvent.focus(el); fireEvent.change(el, { target: { value: text } }); fireEvent.keyDown(el, { key: 'Enter' }) }

describe('the SEPP switch on a solo plan', () => {
  it('is off for a series left by the partner, and turning it on makes it Person 1’s', () => {
    const onUpdate = vi.fn()
    render(<Harness tab="earlywithdrawal" inputs={plan({ p2Enabled: 0, filingStatus: 'single', sepp72tEnabled: 1, sepp72tPerson: 'p2' })} onUpdate={onUpdate} />)
    openPanel()
    const toggle = within(panel()).getByRole('switch', { name: 'SEPP enabled' })
    expect(toggle.getAttribute('aria-checked')).toBe('false')
    fireEvent.click(toggle)
    expect(onUpdate.mock.calls).toEqual([['sepp72tPerson', 'p1'], ['sepp72tEnabled', 1]])
    expect(toggle.getAttribute('aria-checked')).toBe('true')
  })
})

describe('the Tab inputs panel beside the tab', () => {
  it('names the tab, dims nothing and is not modal', () => {
    render(<Harness inputs={roth()} />)
    openPanel()
    expect(screen.getByRole('complementary', { name: 'Inputs for Roth Ladder' })).toBeTruthy()
    expect(within(panel()).getByRole('heading', { name: 'Roth Ladder' })).toBeTruthy()
    expect(document.querySelector('[aria-modal]')).toBeNull()
    expect(document.querySelector('.trace-scrim')).toBeNull()
    expect(document.querySelector('.app')!.className).toContain('inputs-docked')
  })

  it('heads the list with the plan\'s results instead of a count of inputs', () => {
    render(<Harness inputs={roth()} />)
    openPanel()
    expect(Array.from(panel().querySelectorAll('.hr-label')).map(e => e.textContent)).toEqual(['Plan success rate', 'Can retire at', 'Portfolio at retirement'])
    expect(panel().textContent).not.toMatch(/\d+ inputs/)
  })

  it('leaves the results out while the plan has too little in it', () => {
    render(<Harness inputs={plan({ annualSpend: 0 })} tab="dashboard" />)
    openPanel()
    expect(panel().querySelector('.panel-results')).toBeNull()
    expect(box('Retirement spend')).toBeTruthy()
  })

  it('splits by person when there is a partner, and stays flat for one person', () => {
    const { unmount } = render(<Harness inputs={plan({ p2Enabled: 1 })} tab="dashboard" />)
    openPanel()
    expect(Array.from(panel().querySelectorAll('h3')).map(h => h.textContent)).toEqual(['Shared', 'Alex', 'Jordan'])
    unmount()
    render(<Harness inputs={plan({ p2Enabled: 0 })} tab="dashboard" />)
    openPanel()
    expect(panel().querySelectorAll('h3')).toHaveLength(0)
    expect(within(panel()).getByText('Alex age')).toBeTruthy()
    expect(within(panel()).queryByText('Jordan age')).toBeNull()
  })

  it('puts a person\'s 457(b) under that person, though its key has a digit after p1/p2', () => {
    render(<Harness inputs={plan({ p2Enabled: 1 })} tab="networth" />)
    openPanel()
    const group = (name: string) => within(panel()).getByText(name, { selector: 'h3' }).closest('section')!
    expect(within(group('Alex')).getByText('457(b)')).toBeTruthy()
    expect(within(group('Jordan')).getByText('457(b)')).toBeTruthy()
    expect(within(group('Shared')).queryByText(/457/)).toBeNull()
  })

  it('drops the person\'s name from a row under their own heading, and keeps it in the field\'s name', () => {
    render(<Harness inputs={plan({ p2Enabled: 1 })} tab="dashboard" />)
    openPanel()
    const alex = within(panel()).getByText('Alex', { selector: 'h3' }).closest('section')!
    expect(within(alex).getByText('Retire age')).toBeTruthy()
    expect(within(alex).queryByText(/^Alex /)).toBeNull()
    expect(box('Alex retire age').value).toBe('60')
  })

  it('lists a warning that belongs to the tab\'s inputs, with a way to fix it', () => {
    const I = plan({ p1RothConvertAmt: 40000, p1RothConvertOn: 1 as const, p1RothConvertStartAge: 20, p1RothConvertEndAge: 30 })
    const w = getInputWarnings(I).find(x => x.section === 'roth-strategy')!
    const onNav = vi.fn()
    render(<Harness inputs={I} onNav={onNav} />)
    openPanel()
    expect(panel().textContent).toContain('Needs attention')
    expect(panel().textContent).toContain(w.message)
    fireEvent.click(within(panel()).getByRole('button', { name: w.action!.label }))
    expect(onNav).toHaveBeenCalledWith('inputs', 'roth-strategy', w.action!.field)
  })

  it('shows no warnings section when nothing is wrong', () => {
    render(<Harness inputs={roth()} />)
    openPanel()
    expect(panel().textContent).not.toContain('Needs attention')
  })
})

describe('changing a value in the panel', () => {
  it('writes a number, a rate and an amount to the plan as the Inputs tab does', () => {
    const onUpdate = vi.fn()
    render(<Harness tab="dashboard" onUpdate={onUpdate} />)
    openPanel()
    type(box('Alex retire age'), '58')
    type(box('Return (accum)'), '6.5')
    type(box('Retirement spend'), '$81,000')
    expect(onUpdate.mock.calls).toEqual([['p1RetireAge', 58], ['returnAccum', 0.065], ['annualSpend', 81_000]])
    expect(box('Alex retire age').value).toBe('58')
    expect(box('Retirement spend').value).toBe('81,000')
  })

  it('says when a value is held to a limit, and when it is not a number', () => {
    render(<Harness tab="dashboard" />)
    openPanel()
    type(box('Safe withdrawal rate'), '140')
    expect(within(panel()).getByRole('status').textContent).toMatch(/^Held to/)
    type(box('Safe withdrawal rate'), 'four')
    expect(within(panel()).getByRole('status').textContent).toMatch(/number/i)
  })

  it('flips a yes or no value with a switch', () => {
    const onUpdate = vi.fn()
    render(<Harness inputs={plan({ homeKeepAtRetire: 1, homeEnabled: 1 })} tab="realestate" onUpdate={onUpdate} />)
    openPanel()
    const keep = within(panel()).getByRole('switch', { name: 'Keep at retirement' })
    expect(keep.getAttribute('aria-checked')).toBe('true')
    fireEvent.click(keep)
    expect(onUpdate).toHaveBeenCalledWith('homeKeepAtRetire', 0)
  })

  it('turns Roth conversions on from the ACA tab, which brings up the ages and amount', () => {
    const onUpdate = vi.fn()
    render(<Harness inputs={plan({ rothMode: 'fixed', p1RothConvertOn: 0, p1RothConvertAmt: 0 })} tab="aca" onUpdate={onUpdate} />)
    openPanel()
    expect(within(panel()).queryByRole('textbox', { name: 'Alex annual conv. amount' })).toBeNull()
    fireEvent.click(within(panel()).getByRole('switch', { name: 'Alex converts to Roth' }))
    expect(onUpdate).toHaveBeenCalledWith('p1RothConvertOn', 1)
    type(box('Alex annual conv. amount'), '25000')
    expect(onUpdate).toHaveBeenCalledWith('p1RothConvertAmt', 25_000)
    expect(box('Alex conv. start age')).toBeTruthy()
  })

  it('shows the same words as Inputs for a value left empty', () => {
    render(<Harness inputs={plan({ bequestTarget: 0 })} tab="sequence" />)
    openPanel()
    expect(box('Bequest target').value).toBe('')
    expect(box('Bequest target').placeholder).toBe('None')
  })

  it('marks its fields as confirmed by Enter, so undo there is the plan\'s once nothing is being typed', () => {
    render(<Harness tab="dashboard" />)
    openPanel()
    expect(box('Retirement spend').hasAttribute('data-confirms')).toBe(true)
  })

  it('gives every plain value on every tab a control, and Edit only to ages, lists and nothing else', () => {
    const I = plan({ p2Enabled: 1, lifeExpenses: [{ label: 'Roof', amount: 9000, person: 'p1', age: 60 }] })
    for (const [tab, list] of Object.entries(TAB_INPUTS)) {
      render(<Harness inputs={I} tab={tab} />)
      openPanel()
      const rows = list(I)
      const plain = rows.filter(r => r.kind === 'field' && !r.editKey && r.key !== 'effectiveTaxRate')
      expect(within(panel()).queryAllByRole('textbox').length + within(panel()).queryAllByRole('switch').length, tab).toBe(plain.length)
      expect(within(panel()).queryAllByRole('button', { name: /^Edit / }).length, tab).toBe(rows.filter(r => r.editKey).length)
      cleanup()
    }
  })
})

describe('what is entered elsewhere', () => {
  it('sends an age to the birth year it is computed from', () => {
    const onNav = vi.fn()
    render(<Harness tab="dashboard" onNav={onNav} />)
    openPanel()
    fireEvent.click(within(panel()).getByRole('button', { name: 'Edit Alex age' }))
    expect(onNav).toHaveBeenCalledWith('inputs', inputsTargetFor('p1BirthYear'), 'p1BirthYear')
    noPanel()
  })

  it('offers no Edit and no field for a tax rate the plan works out', () => {
    render(<Harness tab="cashflow" />)
    openPanel()
    expect(within(panel()).getByText(/^Effective tax rate/)).toBeTruthy()
    expect(within(panel()).queryByRole('button', { name: /effective tax rate/i })).toBeNull()
    expect(within(panel()).queryByRole('textbox', { name: /effective tax rate/i })).toBeNull()
  })

  it('opens the very entry of a list from its Edit', () => {
    const onNav = vi.fn()
    const lifeExpenses = [{ label: 'Wedding', amount: 30000, person: 'p1' as const, age: 55 }, { label: 'Roof', amount: 9000, person: 'p1' as const, age: 60 }]
    render(<Harness inputs={plan({ lifeExpenses })} tab="lifeevents" onNav={onNav} />)
    openPanel()
    fireEvent.click(within(panel()).getByRole('button', { name: 'Edit Roof' }))
    expect(onNav).toHaveBeenCalledWith('inputs', inputsTargetFor('lifeExpenses'), 'lifeExpenses', 1)
  })
})

describe('opening and closing', () => {
  it('takes focus on opening, and gives it back to the button on closing', () => {
    render(<Harness />)
    openPanel()
    expect(document.activeElement).toBe(panel())
    expect(pill().getAttribute('aria-expanded')).toBe('true')
    expect(pill().className).toContain('under-panel')
    fireEvent.click(screen.getByRole('button', { name: 'Close inputs' }))
    noPanel()
    expect(document.activeElement).toBe(pill())
    expect(pill().className).not.toContain('under-panel')
  })

  it('closes on Escape from inside it, or from the page itself, but not from a control on the tab', () => {
    render(<Harness tab="dashboard" />)
    openPanel()
    const onTab = screen.getByRole('button', { name: 'On the tab' })
    onTab.focus()
    fireEvent.keyDown(onTab, { key: 'Escape' })
    expect(panel()).toBeTruthy()
    box('Retirement spend').focus()
    fireEvent.keyDown(box('Retirement spend'), { key: 'Escape' })
    noPanel()
    expect(document.activeElement).toBe(pill())
    openPanel()
    document.getElementById('main-content')!.focus()
    fireEvent.keyDown(document.activeElement!, { key: 'Escape' })
    noPanel()
  })

  it('drops an edit in progress on the first Escape and closes on the second', () => {
    const onUpdate = vi.fn()
    render(<Harness tab="dashboard" onUpdate={onUpdate} />)
    openPanel()
    const spend = box('Retirement spend')
    const was = spend.value
    spend.focus()
    fireEvent.change(spend, { target: { value: '99' } })
    fireEvent.keyDown(spend, { key: 'Escape' })
    expect(box('Retirement spend').value).toBe(was)
    fireEvent.keyDown(spend, { key: 'Escape' })
    noPanel()
    expect(onUpdate).not.toHaveBeenCalled()
  })

  it('stays under a trace, whose Escape closes only the trace and returns to the panel', () => {
    render(<Harness tab="dashboard" />)
    openPanel()
    const figure = within(panel()).getByRole('button', { name: /show how Portfolio at retirement/ })
    figure.focus()
    fireEvent.click(figure)
    expect(screen.getByRole('dialog').getAttribute('aria-modal')).toBe('true')
    fireEvent.keyDown(document.activeElement!, { key: 'Escape' })
    expect(screen.queryByRole('dialog')).toBeNull()
    expect(panel().contains(document.activeElement)).toBe(true)
  })

  it('follows the tab on screen, and closes on one that lists no inputs', () => {
    const { rerender } = render(<Harness tab="dashboard" />)
    openPanel()
    rerender(<Harness tab="roth" />)
    expect(screen.getByRole('complementary', { name: 'Inputs for Roth Ladder' })).toBeTruthy()
    rerender(<Harness tab="projection" />)
    noPanel()
    expect(document.querySelector('.app')!.className).not.toContain('inputs-docked')
    rerender(<Harness tab="roth" />)
    noPanel()
  })

  it('stays when another dialog opens, and closes for the wizard and the tour', () => {
    const { rerender } = render(<Harness />)
    openPanel()
    rerender(<Harness dialog />)
    expect(panel()).toBeTruthy()
    rerender(<Harness blocked />)
    noPanel()
    rerender(<Harness />)
    noPanel()
  })
})

describe('the Tab inputs button', () => {
  it('names the tab and counts its inputs', () => {
    render(<Harness tab="roth" inputs={plan({ rothMode: 'fixed', p1RothConvertOn: 1, p2RothConvertOn: 0 })} />)
    expect(pill().getAttribute('aria-label')).toBe('View inputs for Roth Ladder (5)')
    expect(pill().className).toContain('tab-inputs-pill')
    expect(pill().textContent).toContain('Tab inputs')
  })

  it('counts a partner\'s inputs only when the plan has one', () => {
    const { unmount } = render(<Harness tab="dashboard" inputs={plan({ p2Enabled: 1 })} />)
    expect(pill().getAttribute('aria-label')).toBe('View inputs for Dashboard (9)')
    unmount()
    render(<Harness tab="dashboard" inputs={plan({ p2Enabled: 0 })} />)
    expect(pill().getAttribute('aria-label')).toBe('View inputs for Dashboard (7)')
  })

  it('is absent on a tab that has no listed inputs, and outside a provider', () => {
    const { unmount } = render(<Harness tab="projection" />)
    expect(screen.queryByRole('button', { name: /^View inputs/ })).toBeNull()
    unmount()
    render(<TabInputsPill tab="roth" />)
    expect(screen.queryByRole('button')).toBeNull()
  })
})
