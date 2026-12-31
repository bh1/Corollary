// @vitest-environment jsdom
import { describe, it, expect, afterEach, vi } from 'vitest'
import React, { useState } from 'react'
import { render, screen, fireEvent, cleanup, within } from '@testing-library/react'
import type { FireInputs, TabProps } from '../../../types/index'
import { MAX_LIST_ENTRIES } from '../../../constants/financial'
import { DEF } from '../../../state/defaults'
import { deriveAges } from '../../../state/store'
import { flashInputsField } from '../flashField'
import { getSection } from '../sections'
import { REVEAL_ALL } from './rowBlocks'
import { SectionBand } from './SectionBand'

afterEach(cleanup)

const COUPLE: FireInputs = deriveAges({ ...DEF, p2Enabled: 1, filingStatus: 'mfj', p1Name: 'Alex', p2Name: 'Sam' })
const SOLO: FireInputs = { ...COUPLE, p2Enabled: 0, filingStatus: 'single' }

let plan: FireInputs
const onUpdate = vi.fn()

function Section({ id, initial }: { id: string; initial: FireInputs }): React.JSX.Element {
  const [inputs, setInputs] = useState(initial)
  const update = ((key: keyof FireInputs, value: never) => {
    onUpdate(key, value)
    setInputs(prev => (plan = { ...prev, [key]: value }))
  }) as TabProps['update']
  return <SectionBand section={getSection(id)!} inputs={inputs} update={update} onNav={() => {}} reveal={REVEAL_ALL} onShowMore={() => {}} open onToggle={() => {}} />
}

function show(id: string, over: Partial<FireInputs> = {}, base = COUPLE): void {
  onUpdate.mockClear()
  plan = { ...base, ...over }
  render(<Section id={id} initial={plan} />)
}

const expense = (label: string, person: 'p1' | 'p2' = 'p1', age = 0) => ({ label, amount: 0, person, age })
const grant = (label: string) => ({ label, annualVestValue: 0, startAge: 0, endAge: 0 })
const phase = (label: string) => ({ label, amount: 0, startAge: 0, endAge: 0 })

const box = (name: string): HTMLInputElement => screen.getByRole('textbox', { name })
const columnOf = (el: HTMLElement): string => el.closest<HTMLElement>('[data-column]')!.dataset.column!
const choose = (entry: string, item: string): void => {
  fireEvent.click(screen.getByRole('button', { name: `Options for ${entry}` }))
  fireEvent.click(screen.getByRole('menuitem', { name: item }))
}
const type = (el: HTMLInputElement, value: string): void => {
  fireEvent.change(el, { target: { value } })
  fireEvent.blur(el)
}
const focused = (): string | null => document.activeElement!.getAttribute('aria-label')

describe('where an entry goes', () => {
  it('puts an entry of the shared list in the column of the person it is about', () => {
    show('life-expenses', { lifeExpenses: [expense('car', 'p2'), expense('roof', 'p1'), expense('trip', 'p2')] })
    expect(columnOf(box("Life expense 1, What it's for, Alex"))).toBe('p1')
    expect(box("Life expense 1, What it's for, Alex").value).toBe('roof')
    expect([1, 2].map(n => box(`Life expense ${n}, What it's for, Sam`).value)).toEqual(['car', 'trip'])
    expect(columnOf(box("Life expense 2, What it's for, Sam"))).toBe('p2')
    expect(screen.queryByText('For')).toBeNull()
  })

  it('leaves a dash where the other person has no such entry', () => {
    show('rsu-grants', { p1RsuGrants: [grant('refresh')] })
    const row = box('RSU grant 1, Grant name, Alex').closest('.lg-row')!
    expect(row.querySelector('[data-column="p2"]')!.textContent).toBe('—')
  })

  it('spans the columns for the household’s spending phases', () => {
    show('spending', { spendPhases: [phase('early')] })
    expect(columnOf(box('Spending phase 1, Phase name'))).toBe('all')
  })

  it('shows only their own entries on a solo plan, and keeps the others', () => {
    show('windfalls', { windfalls: [{ ...expense('gift', 'p2'), taxable: 0 }, { ...expense('sale'), taxable: 0 }] }, SOLO)
    expect(screen.getAllByRole('textbox', { name: /What it is/ }).map(el => (el as HTMLInputElement).value)).toEqual(['sale'])
    type(box('Windfall 1, What it is, Alex'), 'sold')
    expect(plan.windfalls.map(w => w.label)).toEqual(['gift', 'sold'])
  })

  it('leaves out a question that does not apply to an entry', () => {
    const ira = { label: '', balance: 1, decedentDeathYear: 2020, sourceType: 'traditional' as const, rule: '10-year' as const, hadBegunRMDs: 1 as const }
    show('inherited', { p1InheritedIraEntries: [ira], p2InheritedIraEntries: [{ ...ira, sourceType: 'roth' }] })
    const row = screen.getByRole('switch', { name: 'Inherited IRA 1, Had they started RMDs?, Alex' }).closest('.lg-row')!
    expect(row.querySelector('[data-column="p2"]')!.textContent).toBe('—')
    fireEvent.change(screen.getByRole('combobox', { name: 'Inherited IRA 1, Withdrawal rule, Alex' }), { target: { value: 'stretch' } })
    expect(screen.queryByText('Had they started RMDs?')).toBeNull()
  })
})

describe('adding, copying and removing', () => {
  it('adds an entry for the person whose column it is, and goes to its first field', () => {
    show('pensions')
    fireEvent.click(screen.getByRole('button', { name: 'Add a pension for Sam' }))
    expect(plan.pensions.map(p => p.person)).toEqual(['p2'])
    expect(focused()).toBe('Pension 1, Pension name, Sam')
  })

  it('duplicates just below, and goes to the copy', () => {
    show('rsu-grants', { p2RsuGrants: [grant('a'), grant('b')] })
    choose('RSU grant 1, Sam', 'Duplicate')
    expect(plan.p2RsuGrants.map(g => g.label)).toEqual(['a', 'a', 'b'])
    expect(focused()).toBe('RSU grant 2, Grant name, Sam')
  })

  it('removes, and goes to the entry that takes its place or to Add', () => {
    show('life-expenses', { lifeExpenses: [expense('a'), expense('other', 'p2'), expense('b')] })
    choose('Life expense 1, Alex', 'Remove')
    expect(plan.lifeExpenses.map(e => e.label)).toEqual(['other', 'b'])
    expect([focused(), box("Life expense 1, What it's for, Alex").value]).toEqual(["Life expense 1, What it's for, Alex", 'b'])
    choose('Life expense 1, Alex', 'Remove')
    expect(focused()).toBe('Add a life expense for Alex')
  })

  it('stops at the most entries a list takes', () => {
    show('rsu-grants', { p1RsuGrants: Array.from({ length: MAX_LIST_ENTRIES }, (_, i) => grant(`g${i}`)) })
    const add = screen.getByRole('button', { name: 'Add an RSU grant for Alex' }) as HTMLButtonElement
    expect(add.disabled).toBe(true)
    expect(add.title).toContain(String(MAX_LIST_ENTRIES))
    expect((screen.getByRole('button', { name: 'Add an RSU grant for Sam' }) as HTMLButtonElement).disabled).toBe(false)
    fireEvent.click(screen.getByRole('button', { name: 'Options for RSU grant 1, Alex' }))
    expect((screen.getByRole('menuitem', { name: 'Duplicate' }) as HTMLButtonElement).disabled).toBe(true)
  })
})

describe('moving', () => {
  it('moves a shared-list entry by changing only its person', () => {
    show('life-expenses', { lifeExpenses: [expense('x', 'p2'), expense('car', 'p1', 50), expense('y', 'p2')] })
    choose('Life expense 1, Alex', 'Move to Sam')
    expect(plan.lifeExpenses).toEqual([expense('x', 'p2'), expense('car', 'p2', 50), expense('y', 'p2')])
    expect(focused()).toBe("Life expense 2, What it's for, Sam")
  })

  it('moves a per-person entry to the end of the other list', () => {
    show('rsu-grants', { p1RsuGrants: [grant('a'), grant('b')], p2RsuGrants: [grant('c')] })
    choose('RSU grant 1, Alex', 'Move to Sam')
    expect([plan.p1RsuGrants.map(g => g.label), plan.p2RsuGrants.map(g => g.label)]).toEqual([['b'], ['c', 'a']])
    expect(focused()).toBe('RSU grant 2, Grant name, Sam')
  })

  it('has nobody to move to on a solo plan', () => {
    show('rsu-grants', { p1RsuGrants: [grant('a')] }, SOLO)
    fireEvent.click(screen.getByRole('button', { name: /^Options for/ }))
    expect(screen.getAllByRole('menuitem').map(i => i.textContent)).toEqual(['Duplicate', 'Remove'])
  })

  it('moves only spending phases up and down, since the first one covering an age wins', () => {
    show('spending', { spendPhases: [phase('a'), phase('b')] })
    fireEvent.click(screen.getByRole('button', { name: 'Options for Spending phase 1' }))
    expect(screen.getAllByRole('menuitem').map(i => [i.textContent, (i as HTMLButtonElement).disabled])).toEqual([['Move up', true], ['Move down', false], ['Duplicate', false], ['Remove', false]])
    fireEvent.click(screen.getByRole('menuitem', { name: 'Move down' }))
    expect(plan.spendPhases.map(p => p.label)).toEqual(['b', 'a'])
    expect(focused()).toBe('Spending phase 2, Phase name')
  })
})

describe('drafts', () => {
  it('keeps an edit committed on blur when the next click removes another entry', () => {
    show('rsu-grants', { p1RsuGrants: [grant('a'), grant('b')] })
    const first = box('RSU grant 1, Grant name, Alex')
    fireEvent.change(first, { target: { value: 'edited' } })
    fireEvent.click(screen.getByRole('button', { name: 'Options for RSU grant 2, Alex' }))
    fireEvent.blur(first)
    fireEvent.click(screen.getByRole('menuitem', { name: 'Remove' }))
    expect(plan.p1RsuGrants.map(g => g.label)).toEqual(['edited'])
  })

  it('does not hand a removed entry’s draft to the one that takes its place', () => {
    show('rsu-grants', { p1RsuGrants: [grant('a'), grant('b')] })
    fireEvent.change(box('RSU grant 1, From age, Alex'), { target: { value: '4x' } })
    choose('RSU grant 1, Alex', 'Remove')
    expect(box('RSU grant 1, Grant name, Alex').value).toBe('b')
    expect(box('RSU grant 1, From age, Alex').value).toBe('0')
  })

  it('holds a share to 0–100% and says so under it', () => {
    show('pensions', { pensions: [{ label: '', person: 'p1', monthlyAmount: 0, startAge: 0, colaPct: 0, survivorContinuationPct: 0 }] })
    type(box('Pension 1, Survivor keeps, Alex'), '750')
    expect(plan.pensions[0].survivorContinuationPct).toBe(1)
    expect(columnOf(screen.getByRole('status'))).toBe('p1')
  })

  it('says which year an age falls in', () => {
    show('life-expenses', { p1BirthYear: 1980, p1Age: 46, lifeExpenses: [expense('car', 'p1', 50)] })
    expect(screen.getByText(/^In \d{4}$/)).toBeTruthy()
  })
})

describe('the menu by keyboard', () => {
  it('opens on its first item, moves with the arrows and gives the focus back on Escape', () => {
    show('rsu-grants', { p1RsuGrants: [grant('a')] })
    const button = screen.getByRole('button', { name: /^Options for/ })
    fireEvent.click(button)
    const menu = screen.getByRole('menu')
    const items = within(menu).getAllByRole('menuitem')
    expect(document.activeElement).toBe(items[0])
    fireEvent.keyDown(items[0], { key: 'ArrowUp' })
    expect(document.activeElement).toBe(items[items.length - 1])
    fireEvent.keyDown(document.activeElement!, { key: 'ArrowDown' })
    expect(document.activeElement).toBe(items[0])
    fireEvent.keyDown(items[0], { key: 'Escape' })
    expect(screen.queryByRole('menu')).toBeNull()
    expect(document.activeElement).toBe(button)
  })
})

describe('links to an entry', () => {
  it('finds an entry by its place in the stored list, whoever owns it', () => {
    show('life-expenses', { lifeExpenses: [expense('a'), expense('b', 'p2')] })
    flashInputsField('lifeExpenses', 1)
    expect(focused()).toBe("Life expense 1, What it's for, Sam")
  })

  it('goes to Add when the list is empty', () => {
    show('life-expenses')
    flashInputsField('lifeExpenses')
    expect(focused()).toBe('Add a life expense for Alex')
  })
})

describe('72(t) SEPP', () => {
  const sepp = (who: string): HTMLElement => screen.getByRole('switch', { name: `Take 72(t) payments?, ${who}` })

  it('is on for one person at a time, with the figures in their column', () => {
    show('sepp')
    fireEvent.click(sepp('Sam'))
    expect([plan.sepp72tEnabled, plan.sepp72tPerson]).toEqual([1, 'p2'])
    expect(columnOf(box('Payment, Sam'))).toBe('p2')
    fireEvent.click(sepp('Alex'))
    expect([plan.sepp72tEnabled, plan.sepp72tPerson]).toEqual([1, 'p1'])
    expect(sepp('Sam').getAttribute('aria-checked')).toBe('false')
    expect(columnOf(box('Payment, Alex'))).toBe('p1')
    fireEvent.click(sepp('Alex'))
    expect(plan.sepp72tEnabled).toBe(0)
  })

  it('is the first person’s on a solo plan', () => {
    show('sepp', { sepp72tEnabled: 1, sepp72tPerson: 'p2' }, SOLO)
    expect(sepp('Alex').getAttribute('aria-checked')).toBe('false')
    fireEvent.click(sepp('Alex'))
    expect([plan.sepp72tEnabled, plan.sepp72tPerson]).toEqual([1, 'p1'])
  })
})
