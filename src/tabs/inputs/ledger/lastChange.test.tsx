// @vitest-environment jsdom
import { describe, it, expect, afterEach, beforeEach, vi } from 'vitest'
import React from 'react'
import { render, screen, fireEvent, cleanup, act } from '@testing-library/react'
import type { FireInputs, TabProps } from '../../../types/index'
import { DEF, AVERAGE_COUPLE_PRESET } from '../../../state/defaults'
import { deriveAges, useInputsStore } from '../../../state/store'
import { selectState } from '../../../state/stateTaxSnapshot'
import { describeChange } from './lastChange'
import { LedgerInputs } from './LedgerInputs'

vi.mock('../../../state/storage', async (orig) => {
  const actual = await orig<typeof import('../../../state/storage')>()
  return { ...actual, storage: { loadActive: vi.fn(), saveActive: vi.fn().mockResolvedValue(undefined) } }
})

afterEach(cleanup)

const SAMPLE: FireInputs = deriveAges({ ...DEF, ...AVERAGE_COUPLE_PRESET, p1Name: 'Morgan', p2Name: 'Casey', p1Salary: 75_000 })

beforeEach(() => {
  vi.useFakeTimers()
  useInputsStore.getState().setInputs(SAMPLE)
})
afterEach(() => vi.useRealTimers())

const tick = () => vi.advanceTimersByTime(100)

describe('store undo', () => {
  it('undoes a single field edit', () => {
    useInputsStore.getState().update('p1Salary', 90_000)
    expect(useInputsStore.getState().inputs.p1Salary).toBe(90_000)
    useInputsStore.getState().undoLastChange()
    expect(useInputsStore.getState().inputs.p1Salary).toBe(75_000)
    expect(useInputsStore.getState().lastChange).toBeNull()
  })

  it('collapses repeated edits to one field into one undo', () => {
    const s = useInputsStore.getState()
    s.update('p1Salary', 80_000)
    tick()
    s.update('p1Salary', 85_000)
    tick()
    s.update('p1Salary', 90_000)
    useInputsStore.getState().undoLastChange()
    expect(useInputsStore.getState().inputs.p1Salary).toBe(75_000)
  })

  it('keeps edits to different fields as separate undo steps', () => {
    const s = useInputsStore.getState()
    s.update('p1Salary', 90_000)
    tick()
    s.update('p2Salary', 1_000)
    useInputsStore.getState().undoLastChange()
    expect(useInputsStore.getState().inputs.p2Salary).toBe(SAMPLE.p2Salary)
    expect(useInputsStore.getState().inputs.p1Salary).toBe(90_000)
  })

  it('undoes a switch that sets two fields in one action together', () => {
    const s = useInputsStore.getState()
    s.update('p2Enabled', 0)
    s.update('filingStatus', 'single')
    useInputsStore.getState().undoLastChange()
    expect(useInputsStore.getState().inputs.p2Enabled).toBe(1)
    expect(useInputsStore.getState().inputs.filingStatus).toBe(SAMPLE.filingStatus)
  })

  it('applies several settings as one undo step of their own, never joined to an earlier edit or a later one', () => {
    const s = useInputsStore.getState()
    s.update('p1RetireAge', 58)
    s.applyMany({ p1RetireAge: 61, p1SSAge: 70, annualSpend: 55_000 }, 'Plan Optimizer suggestion applied (3 settings)')
    const after = useInputsStore.getState()
    expect(after.inputs).toMatchObject({ p1RetireAge: 61, p1SSAge: 70, annualSpend: 55_000 })
    expect(after.lastChange?.summary).toBe('Plan Optimizer suggestion applied (3 settings)')
    // The same key edited again right after starts a new step instead of folding into the applied one.
    after.update('p1RetireAge', 62)
    useInputsStore.getState().undoLastChange()
    expect(useInputsStore.getState().inputs.p1RetireAge).toBe(61)
    // Undo of the applied step restores the user's own 58, not the value before it.
    useInputsStore.getState().undoLastChange()
    expect(useInputsStore.getState().inputs).toMatchObject({ p1RetireAge: 58, p1SSAge: SAMPLE.p1SSAge, annualSpend: SAMPLE.annualSpend })
  })

  it('undoes a list edit', () => {
    useInputsStore.getState().update('windfalls', [{ label: 'Inheritance', amount: 1, person: 'p1' as const, age: 60, taxable: 0 }])
    useInputsStore.getState().undoLastChange()
    expect(useInputsStore.getState().inputs.windfalls).toEqual(SAMPLE.windfalls)
  })

  it('loading a sample or resetting is one step that Undo takes back', () => {
    const store = useInputsStore.getState()
    store.update('p1Salary', 90_000)
    store.loadPreset({ p1Salary: 1 })
    store.reset()
    store.undoLastChange()
    expect(useInputsStore.getState().inputs.p1Salary).toBe(1)
    expect(useInputsStore.getState().lastChange?.summary).toBe('Sample plan loaded')
    store.undoLastChange()
    expect(useInputsStore.getState().inputs.p1Salary).toBe(90_000)
  })

  it('a later edit to the same field is its own step after a pause', () => {
    vi.useFakeTimers()
    const { update, undoLastChange } = useInputsStore.getState()
    update('annualSpend', 1_000)
    vi.advanceTimersByTime(500)
    update('annualSpend', 10_000)
    vi.advanceTimersByTime(5_000)
    update('annualSpend', 20_000)
    undoLastChange()
    vi.useRealTimers()
    expect(useInputsStore.getState().inputs.annualSpend).toBe(10_000)
  })

  it('two list entries added quickly undo one at a time', () => {
    vi.useFakeTimers()
    const one: FireInputs['windfalls'][number] = { label: 'A', amount: 1, person: 'p1', age: 60, taxable: 0 }
    const { update, undoLastChange } = useInputsStore.getState()
    update('windfalls', [one])
    vi.advanceTimersByTime(300)
    update('windfalls', [one, { ...one, label: 'B' }])
    undoLastChange()
    vi.useRealTimers()
    expect(useInputsStore.getState().inputs.windfalls).toEqual([one])
  })
})

describe('undo history', () => {
  const get = () => useInputsStore.getState()
  const edit = (key: 'p1Salary' | 'p2Salary' | 'annualSpend', value: number) => { get().update(key, value); vi.advanceTimersByTime(5_000) }
  const salaries = () => [get().inputs.p1Salary, get().inputs.p2Salary, get().inputs.annualSpend]
  const start = [SAMPLE.p1Salary, SAMPLE.p2Salary, SAMPLE.annualSpend]

  it('goes back and forward through several steps, landing on each plan exactly', () => {
    const plans = [get().inputs]
    for (const [k, v] of [['p1Salary', 81_000], ['p2Salary', 52_000], ['annualSpend', 61_000]] as const) { edit(k, v); plans.push(get().inputs) }
    for (const plan of plans.slice(0, 3).reverse()) { get().undoLastChange(); expect(get().inputs).toBe(plan) }
    expect(get().lastChange).toBeNull()
    get().undoLastChange()
    expect(get().inputs).toBe(plans[0])
    for (const plan of plans.slice(1)) { get().redoChange(); expect(get().inputs).toBe(plan) }
    expect(get().undoneChanges).toEqual([])
    get().redoChange()
    expect(get().inputs).toBe(plans[3])
    get().undoLastChange()
    expect(salaries()).toEqual([81_000, 52_000, start[2]])
  })

  it('keeps the last 20 steps', () => {
    for (let i = 1; i <= 25; i++) edit('p1Salary', 100_000 + i)
    let steps = 0
    while (get().lastChange) { get().undoLastChange(); steps++ }
    expect(steps).toBe(20)
    expect(get().inputs.p1Salary).toBe(100_005)
    while (get().undoneChanges.length > 0) get().redoChange()
    expect(get().inputs.p1Salary).toBe(100_025)
  })

  it('a new edit clears redo and never joins a step that undo brought back', () => {
    get().update('p1Salary', 81_000)
    tick()
    get().update('p2Salary', 52_000)
    get().undoLastChange()
    get().update('p1Salary', 82_000)
    expect(get().undoneChanges).toEqual([])
    get().undoLastChange()
    expect(get().inputs.p1Salary).toBe(81_000)
  })

  it('typing the same number again takes no step and keeps redo', () => {
    edit('p1Salary', 81_000)
    edit('p2Salary', 52_000)
    get().undoLastChange()
    const before = get()
    get().update('p1Salary', 81_000)
    get().update('windfalls', [...get().inputs.windfalls])
    get().applyMany({ p1Salary: 81_000 }, 'Nothing new')
    expect(get()).toBe(before)
    get().redoChange()
    expect(get().inputs.p2Salary).toBe(52_000)
  })

  it('a field typed back to where it started leaves no step behind', () => {
    edit('p2Salary', 52_000)
    get().update('p1Salary', 81_000)
    tick()
    get().update('p1Salary', 75_000)
    expect(describeChange(get().lastChange!.previous, get().inputs, get().lastChange!.key)).toContain('Casey')
    get().undoLastChange()
    expect(salaries()).toEqual(start)
  })

  it('launch and the yearly migration clear both directions', () => {
    edit('p1Salary', 81_000)
    edit('p2Salary', 52_000)
    get().undoLastChange()
    get().setInputs(SAMPLE)
    expect(get()).toMatchObject({ lastChange: null, earlierChanges: [], undoneChanges: [] })
  })

  it('a replaced plan brings its scenario, baseline and Social Security switches back, and redo takes them away again', () => {
    const [a, b] = [{ id: 1, name: 'A', updatedAt: '' }, { id: 2, name: 'B', updatedAt: '' }]
    get().replaceAll({ ...SAMPLE, annualSpend: 40_000 }, 'Scenario “A” loaded', a)
    get().setSsDismissed('p1', true)
    edit('p1Salary', 81_000)
    get().replaceAll({ ...SAMPLE, p1BirthYear: 1990, annualSpend: 44_000 }, 'Scenario “B” loaded', b)
    get().setSsDismissed('p2', true)
    const context = () => { const { activeScenario, scenarioBaseline, ssDismissed } = get(); return { name: activeScenario?.name, baseline: JSON.parse(scenarioBaseline ?? '{}').annualSpend, ssDismissed } }
    const onB = context()
    expect(onB).toEqual({ name: 'B', baseline: 44_000, ssDismissed: { p1: false, p2: true } })
    get().undoLastChange()
    expect(context()).toEqual({ name: 'A', baseline: 40_000, ssDismissed: { p1: true, p2: false } })
    expect(JSON.parse(localStorage.getItem('corollary_ss_dismissed')!)).toEqual({ p1: true, p2: false })
    get().redoChange()
    expect(context()).toEqual(onB)
    expect(JSON.parse(localStorage.getItem('corollary_ss_dismissed')!)).toEqual({ p1: false, p2: true })
    get().undoLastChange()
    expect(get().inputs.p1Salary).toBe(81_000)
    expect(context().name).toBe('A')
  })

  it('a deleted scenario does not come back with an undo, and a renamed or resaved one comes back as it is now', () => {
    const [a, b] = [{ id: 1, name: 'A', updatedAt: '' }, { id: 2, name: 'B', updatedAt: '' }]
    const load = (s: typeof a) => get().replaceAll({ ...SAMPLE, p1Name: s.name }, 'loaded', s)
    load(a); load(b); load(a)
    get().scenarioChanged(2, null)
    get().scenarioChanged(1, { meta: { ...a, name: 'A2' }, baseline: 'saved over' })
    expect(get().activeScenario?.name).toBe('A2')
    get().undoLastChange()
    expect([get().inputs.p1Name, get().activeScenario]).toEqual(['B', null])
    get().undoLastChange()
    expect([get().activeScenario?.name, get().scenarioBaseline]).toEqual(['A2', 'saved over'])
  })

  it('is not saved with the plan', () => {
    edit('p1Salary', 81_000)
    expect(Object.keys(JSON.parse(localStorage.getItem('corollary_v1')!).state)).toEqual(['inputs'])
  })

  it('clearing a birth year through several settings at once clears the age, as typing it does', () => {
    get().applyMany({ p1BirthYear: 0, p1Trad401kBalance: 0, balancesYear: 2024 }, 'Morgan reset to defaults')
    expect(get().inputs).toMatchObject({ p1BirthYear: 0, p1Age: 0, balancesYear: 2024 })
  })
})

describe('describeChange', () => {
  const after = (patch: Partial<FireInputs>): FireInputs => ({ ...SAMPLE, ...patch })

  it('names the person and both values', () => {
    expect(describeChange(SAMPLE, after({ p1Salary: 90_000 }), 'p1Salary')).toBe('Salary, Morgan: 75,000 → 90,000')
    expect(describeChange(SAMPLE, after({ swr: 0.035 }), 'swr')).toBe('Withdrawal rate: 4.00% → 3.50%')
  })

  it('says the benefit moved with the claiming age, and nothing about it when it did not', () => {
    const from = after({ p1SS: 30_000, p1SSAge: 67 })
    expect(describeChange(from, { ...from, p1SS: 37_200, p1SSAge: 70 }, 'p1SSAge')).toBe('Claiming age, Morgan: 67 → 70; annual benefit 30,000 → 37,200 to match')
    expect(describeChange({ ...from, p1SS: 0 }, { ...from, p1SS: 0, p1SSAge: 70 }, 'p1SSAge')).toBe('Claiming age, Morgan: 67 → 70')
  })

  it('names the state on both sides of a state tax change', () => {
    const co = selectState(null, 'CO')
    const nc = selectState(null, 'NC')
    const base = after({ stateTaxSelection: null })
    expect(describeChange(base, after({ stateTaxSelection: co }), 'stateTaxSelection')).toBe('State income tax: Not set → Colorado')
    expect(describeChange(SAMPLE, after({ spendRule: 'vanguard' }), 'spendRule')).toBe('Spending rule: Guardrails → Vanguard dynamic')
    expect(describeChange(after({ stateTaxSelection: co }), after({ stateTaxSelection: nc }), 'stateTaxSelection')).toBe('State income tax: Colorado → North Carolina')
    expect(describeChange(base, after({ stateTaxSelection: 'custom', stateTaxRate: 0.05 }), 'stateTaxSelection')).toBe('State income tax: Not set → Custom flat rate 5.0%')
    expect(describeChange(after({ stateTaxSelection: co }), after({ stateTaxSelection: co }), 'stateTaxSelection')).toBeNull()
  })

  it('words list adds, removals and edits', () => {
    const one = [{ label: 'Assisted living', person: 'p1' as const, onsetAge: 80, durationYears: 3, monthlyCost: 1, insuranceMonthlyBenefit: 0 }]
    const base = { ...SAMPLE, longTermCareEvents: [] }
    expect(describeChange(base, { ...base, longTermCareEvents: one }, 'longTermCareEvents')).toBe('Long-term care stay added')
    expect(describeChange({ ...base, longTermCareEvents: one }, base, 'longTermCareEvents')).toBe('“Assisted living” removed')
    expect(describeChange({ ...base, longTermCareEvents: one }, { ...base, longTermCareEvents: [{ ...one[0], onsetAge: 81 }] }, 'longTermCareEvents')).toBe('Long-term care stay edited')
  })

  it('is null once the field is back where it started', () => {
    expect(describeChange(SAMPLE, SAMPLE, 'p1Salary')).toBeNull()
  })
})

describe('Last change card', () => {
  function mount() {
    const props: TabProps = {
      inputs: useInputsStore.getState().inputs,
      update: useInputsStore.getState().update,
      onNav: () => {}, reset: () => {}, onLaunchWizard: () => {}, loadPreset: () => {},
    }
    return render(<LedgerInputs {...props} />)
  }

  it('is hidden before any edit, then shows the edit with Undo', () => {
    const view = mount()
    expect(document.querySelector<HTMLElement>('.lg-lastchange')!.style.display).toBe('none')
    act(() => useInputsStore.getState().update('p1Salary', 90_000))
    view.rerender(<LedgerInputs inputs={useInputsStore.getState().inputs} update={useInputsStore.getState().update} onNav={() => {}} reset={() => {}} onLaunchWizard={() => {}} loadPreset={() => {}} />)
    expect(screen.getByText('Salary, Morgan: 75,000 → 90,000')).toBeTruthy()
    expect(screen.queryByRole('button', { name: 'Redo' })).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: 'Undo' }))
    expect(useInputsStore.getState().inputs.p1Salary).toBe(75_000)
    expect(screen.getByText('Undone: Salary, Morgan: 75,000 → 90,000')).toBeTruthy()
    expect((screen.getByRole('button', { name: 'Undo' }) as HTMLButtonElement).disabled).toBe(true)
    fireEvent.click(screen.getByRole('button', { name: 'Redo' }))
    expect(useInputsStore.getState().inputs.p1Salary).toBe(90_000)
  })
})
