// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import React from 'react'
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { BASE } from '../calc/__fixtures__/baseInputs'
import { calcProjection, withDerivedTaxRates } from '../calc/engine'
import { calcMonteCarlo } from '../calc/montecarlo'
import { RESULTS_WAIT_MS } from '../hooks/useHeadlineResults'
import { fmtApprox, fmtSuccess } from '../format/index'
import { setReturnModel } from '../state/returnModel'
import { deriveAges, useInputsStore } from '../state/store'
import { Dashboard } from '../tabs/Dashboard'
import { TraceProvider } from '../trace/TraceContext'
import { TracePanel } from '../trace/TracePanel'
import type { EarliestFireResult, FireInputs, MonteCarloMode, MonteCarloResult } from '../types/index'
import { PanelResults, ResultsLine } from './HeadlineResults'

vi.mock('../state/storage', async (orig) => ({
  ...(await orig<typeof import('../state/storage')>()),
  storage: { loadActive: vi.fn(async () => null), saveActive: vi.fn().mockResolvedValue(undefined) },
}))
vi.mock('./ChartCanvas', () => ({ ChartCanvas: () => null, chartDefaults: () => ({ plugins: { tooltip: {} }, scales: {} }), getCC: () => ({}) }))

vi.stubGlobal('ResizeObserver', class { observe() {} unobserve() {} disconnect() {} })

// Stands in for the two worker hooks and their shared cache: a run is started by an enabled caller, and lands when the
// test says so. A result found earlier shows at once, enabled or not, as the real hooks do.
const sims = vi.hoisted(() => ({
  done: new Map<string, unknown>(), started: [] as string[], asked: new Set<string>(), fail: null as string | null,
  listeners: new Set<() => void>(),
}))
const simKey = (kind: string, I: FireInputs, mode: string) => `${kind}|${mode}|${JSON.stringify(I)}`
async function mockHook() {
  const { useEffect, useReducer } = await import('react')
  return (kind: string, I: FireInputs, mode: string, enabled: boolean) => {
    const [, tick] = useReducer((n: number) => n + 1, 0)
    useEffect(() => { sims.listeners.add(tick); return () => { sims.listeners.delete(tick) } }, [])
    const key = simKey(kind, I, mode)
    useEffect(() => { if (enabled && !sims.done.has(key) && !sims.started.includes(key)) sims.started.push(key) }, [key, enabled])
    if (enabled) sims.asked.add(key)
    if (sims.done.has(key)) return { result: sims.done.get(key), loading: false, error: null }
    if (enabled && sims.fail) return { result: null, loading: false, error: sims.fail }
    return { result: null, loading: kind === 'mc' || enabled, error: null }
  }
}
vi.mock('../hooks/useMonteCarloWorker', async () => {
  const use = await mockHook()
  return { useMonteCarloWorker: (I: FireInputs, n: number, seed?: number, mode = 'normal', enabled = true) => {
    if (n !== 10_000 || seed !== undefined) throw new Error('not the run every screen shares')
    return use('mc', I, mode, enabled)
  } }
})
vi.mock('../hooks/useEarliestFireWorker', async () => {
  const use = await mockHook()
  return { useEarliestFireWorker: (I: FireInputs, enabled = true, mode = 'normal') => use('earliest', I, mode, enabled) }
})

const rateOf = (I: FireInputs, mode: MonteCarloMode) => 1 - I.annualSpend / 500_000 + (mode === 'normal' ? 0 : 0.03)
const ageOf = (I: FireInputs, mode: MonteCarloMode): number | null => (I.annualSpend > 200_000 ? null : 50 + Math.round(I.annualSpend / 10_000) - (mode === 'normal' ? 0 : 2))
const template = calcMonteCarlo(withDerivedTaxRates(BASE), 20)!
const mcOf = (I: FireInputs, mode: MonteCarloMode): MonteCarloResult => ({ ...template, successRate: rateOf(I, mode) })
const earliestOf = (I: FireInputs, mode: MonteCarloMode): EarliestFireResult => ({
  age: ageOf(I, mode), successRate: 0.86, rateBefore: 0.84, plannedRate: rateOf(I, mode), iterations: 10_000, threshold: 0.85,
  ...(I.p1Age >= I.p1RetireAge && { retired: true as const }),
})
/** Lands every run in progress, and any that starts because of it. */
const finishRuns = () => act(() => {
  for (const key of sims.started.splice(0)) {
    const [kind, mode] = key.split('|') as ['mc' | 'earliest', MonteCarloMode]
    const I = JSON.parse(key.slice(kind.length + mode.length + 2)) as FireInputs
    sims.done.set(key, kind === 'mc' ? mcOf(I, mode) : earliestOf(I, mode))
  }
  sims.listeners.forEach(l => l())
})
const wait = () => act(() => { vi.advanceTimersByTime(RESULTS_WAIT_MS) })
const settle = () => { wait(); finishRuns(); wait(); finishRuns(); finishRuns() }

const store = () => useInputsStore.getState()
const edit = <K extends keyof FireInputs>(key: K, value: FireInputs[K]) => act(() => {
  store().update(key, value)
  // Far enough apart that two edits of one field stay two steps.
  vi.setSystemTime(Date.now() + 60_000)
})
const plan = (over: Partial<FireInputs> = {}): FireInputs => deriveAges({ ...BASE, ...over })

function Live({ as: As = ResultsLine }: { as?: typeof ResultsLine }) {
  const raw = useInputsStore(s => s.inputs)
  const inputs = React.useMemo(() => withDerivedTaxRates(raw), [raw])
  return <TraceProvider inputs={inputs} onNav={() => {}}><As inputs={inputs} /><TracePanel /></TraceProvider>
}
const open = (over: Partial<FireInputs> = {}) => {
  act(() => store().setInputs(plan(over)))
  const view = render(<Live />)
  settle()
  return view
}
const item = (id: string) => document.querySelector<HTMLElement>(`[data-result="${id}"]`)!
const values = (id: string) => Array.from(item(id).querySelectorAll('.hr-num')).map(e => e.textContent)
const status = (id: string) => item(id).querySelector('.hr-status')!.textContent
const spoken = () => document.querySelector('[aria-live="polite"]')!.textContent
const atRetirement = (I: FireInputs) => fmtApprox(calcProjection(withDerivedTaxRates(I)).find(r => r.p1age === I.p1RetireAge - 1)!.combined)

beforeEach(() => {
  vi.useFakeTimers()
  sims.done.clear(); sims.started.length = 0; sims.fail = null
  localStorage.clear()
  setReturnModel('assumed')
})
afterEach(() => { cleanup(); vi.useRealTimers() })

describe('the results line', () => {
  it('shows the success rate, the age and the portfolio at retirement, with nothing to compare on a plan just opened', () => {
    open({ annualSpend: 50_000 })
    expect(values('success')).toEqual(['90%'])
    expect(values('retireAge')).toEqual(['55'])
    expect(values('atRetirement')).toEqual([atRetirement(store().inputs)])
    expect(['success', 'retireAge', 'atRetirement'].map(status)).toEqual(['', '', ''])
    expect(spoken()).toBe('')
  })

  it('updates the portfolio at once and never shows the earlier plan\'s simulated figure as the new one', () => {
    open({ annualSpend: 50_000 })
    const before = values('atRetirement')[0]
    edit('p1Trad401kBalance', 900_000)
    expect(values('atRetirement')).not.toEqual([before])
    expect(status('atRetirement')).toBe(`was ${before}`)
    expect(values('success')).toEqual(['…'])
    expect(status('success')).toBe('updating, was 90%')
    expect(values('retireAge')).toEqual(['…'])
    expect(status('retireAge')).toBe('updating, was 55')
    settle()
    expect(values('success')).toEqual(['90%'])
    expect(status('success')).toBe('no change')
    expect(status('retireAge')).toBe('no change')
  })

  it('says what each figure was, and colours the rate on the shared scale', () => {
    open({ annualSpend: 50_000 })
    expect(item('success').querySelector('.hr-num')!.className).toContain('green')
    edit('annualSpend', 100_000)
    settle()
    expect(values('success')).toEqual(['80%'])
    expect(status('success')).toBe('was 90%')
    expect(item('success').querySelector('.hr-num')!.className).toContain('amber')
    expect(status('retireAge')).toBe('was 55')
  })

  it('waits for the plan to stay put before it simulates, and skips the plans in between', () => {
    open({ annualSpend: 50_000 })
    edit('annualSpend', 60_000)
    act(() => { vi.advanceTimersByTime(RESULTS_WAIT_MS - 50) })
    expect(sims.started).toEqual([])
    edit('annualSpend', 70_000)
    act(() => { vi.advanceTimersByTime(RESULTS_WAIT_MS - 50) })
    expect(sims.started).toEqual([])
    wait()
    expect(sims.started.length).toBe(2)
    expect(sims.started.every(k => k.includes('"annualSpend":70000'))).toBe(true)
  })

  it('runs an earlier plan it has no result for only after the current one is in', () => {
    open({ annualSpend: 50_000 })
    edit('annualSpend', 60_000)
    edit('annualSpend', 70_000)
    wait()
    expect(status('success')).toBe('updating')
    expect(sims.started.some(k => k.includes('"annualSpend":60000'))).toBe(false)
    finishRuns()
    expect(values('success')).toEqual(['86%'])
    expect(status('success')).toBe('')
    expect(sims.started.length).toBe(2)
    expect(sims.started.every(k => k.includes('"annualSpend":60000'))).toBe(true)
    expect(spoken()).toBe('')
    finishRuns()
    expect(status('success')).toBe('was 88%')
  })

  it('says when no age reaches the bar, and when the run fails', () => {
    open({ annualSpend: 50_000 })
    edit('annualSpend', 250_000)
    settle()
    expect(values('retireAge')).toEqual(['—'])
    expect(status('retireAge')).toBe('no age reaches 85% success, was 55')
    edit('annualSpend', 100_000)
    settle()
    expect(status('retireAge')).toBe('was none')
    sims.fail = 'boom'
    edit('annualSpend', 110_000)
    wait()
    expect(values('success')).toEqual(['—'])
    expect(status('success')).toBe('the simulation could not run')
    expect(status('retireAge')).toBe('the search could not run')
  })

  it('is hidden while the plan has too little in it, and compares nothing with such a plan', () => {
    act(() => store().setInputs(plan({ annualSpend: 0 })))
    render(<Live />)
    expect(document.querySelector('.results-line')).toBeNull()
    edit('annualSpend', 50_000)
    settle()
    expect(values('success')).toEqual(['90%'])
    expect(status('success')).toBe('')
    expect(status('atRetirement')).toBe('')
  })
})

describe('"was" is the plan Undo would take back to', () => {
  it('follows undo and redo, at once, from results already found', () => {
    open({ annualSpend: 50_000 })
    edit('annualSpend', 100_000)
    settle()
    edit('annualSpend', 150_000)
    settle()
    expect([values('success')[0], status('success')]).toEqual(['70%', 'was 80%'])

    act(() => store().undoLastChange())
    expect([values('success')[0], status('success')]).toEqual(['80%', 'was 90%'])

    act(() => store().undoLastChange())
    expect([values('success')[0], status('success')]).toEqual(['90%', ''])
    expect(status('atRetirement')).toBe('')

    act(() => store().redoChange())
    expect([values('success')[0], status('success')]).toEqual(['80%', 'was 90%'])
  })

  it('is the plan from before a scenario load, and before a set of values applied together', () => {
    open({ annualSpend: 50_000 })
    act(() => store().replaceAll(plan({ annualSpend: 100_000, p1RetireAge: 55 }), 'Scenario “Early” loaded', null))
    settle()
    expect([values('success')[0], status('success')]).toEqual(['80%', 'was 90%'])
    act(() => { vi.setSystemTime(Date.now() + 60_000); store().applyMany({ annualSpend: 150_000, p1RetireAge: 62 }, 'Plan Optimizer') })
    settle()
    expect([values('success')[0], status('success')]).toEqual(['70%', 'was 80%'])
    act(() => store().undoLastChange())
    act(() => store().undoLastChange())
    expect([values('success')[0], status('success')]).toEqual(['90%', ''])
  })

  it('goes back to the first plan of a run of edits that undo together', () => {
    open({ annualSpend: 50_000 })
    act(() => { store().update('annualSpend', 100_000) })
    act(() => { store().update('annualSpend', 150_000) })
    settle()
    expect([values('success')[0], status('success')]).toEqual(['70%', 'was 90%'])
  })

  it('drops the comparison for a figure the earlier plan did not have', () => {
    open({ annualSpend: 50_000 })
    edit('p1RetireAge', store().inputs.p1Age)
    settle()
    expect(status('success')).toBe('no change')
    expect(status('drawNow')).toBe('')
    expect(status('atEnd')).toBe('')
  })
})

describe('with Returns on Both', () => {
  it('names both rates and both ages, and compares both', () => {
    setReturnModel('both')
    open({ annualSpend: 50_000 })
    expect(item('success').querySelector('.hr-values')!.textContent).toBe('90%assumed93%historical')
    expect(item('retireAge').querySelector('.hr-values')!.textContent).toBe('55assumed53historical')
    edit('annualSpend', 100_000)
    expect(status('success')).toBe('updating, was 90% and 93%')
    settle()
    expect(status('success')).toBe('was 90% and 93%')
    expect(status('retireAge')).toBe('was 55 and 53')
  })

  it('opens each figure\'s trace on its own returns', () => {
    setReturnModel('both')
    open({ annualSpend: 50_000 })
    fireEvent.click(screen.getByRole('button', { name: /^93%, show how/ }))
    expect(screen.getByRole('tab', { selected: true }).textContent).toContain('Historical')
    expect(document.querySelector('.trace-check')).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: 'Close trace' }))
    fireEvent.click(screen.getByRole('button', { name: /^53, show how/ }))
    expect(screen.getByRole('tab', { selected: true }).textContent).toContain('Historical')
    expect(document.querySelector('.trace-check')).toBeNull()
  })
})

describe('once person 1 has retired', () => {
  const retired: Partial<FireInputs> = { annualSpend: 50_000, p1BirthYear: 1956, p2BirthYear: 1958, p1RetireAge: 65, p2RetireAge: 65, p1Salary: 0, p2Salary: 0 }

  it('shows this year\'s draw and what is left at the end, and searches for no age', () => {
    open(retired)
    const proj = calcProjection(withDerivedTaxRates(store().inputs))
    expect(values('drawNow')).toEqual([fmtApprox(proj[0].netDraw)])
    expect(proj[0].netDraw).toBeGreaterThan(0)
    expect(values('atEnd')).toEqual([fmtApprox(proj[proj.length - 1].combined)])
    expect(item('retireAge')).toBeNull()
    expect([...sims.done.keys()].some(k => k.startsWith('earliest'))).toBe(false)
  })
})

describe('what a screen reader hears', () => {
  it('one sentence per change, once everything is in', () => {
    open({ annualSpend: 50_000 })
    edit('annualSpend', 100_000)
    expect(spoken()).toBe('')
    wait()
    expect(spoken()).toBe('')
    settle()
    expect(spoken()).toBe(`Plan success rate 80%, was 90%. Can retire at 60, was 55. Portfolio at retirement ${values('atRetirement')[0]}, ${status('atRetirement')}.`)
  })

  it('hears the value on the button that opens its trace', () => {
    open({ annualSpend: 50_000 })
    expect(screen.getByRole('button', { name: '90%, show how Plan success rate is calculated' })).toBeTruthy()
  })
})

describe('the same plan on the Dashboard', () => {
  const couple = { annualSpend: 62_000 }
  const cases: [string, Partial<FireInputs>, 'assumed' | 'historical' | 'both'][] = [
    ['a couple', couple, 'assumed'],
    ['one person', { ...couple, p2Enabled: 0 }, 'assumed'],
    ['historical returns', couple, 'historical'],
    ['both returns', couple, 'both'],
    ['a retired household', { ...couple, p1BirthYear: 1956, p2BirthYear: 1958, p1RetireAge: 65, p2RetireAge: 65 }, 'assumed'],
  ]
  it.each(cases)('shows the same figures: %s', (_name, over, model) => {
    setReturnModel(model)
    open(over)
    const I = withDerivedTaxRates(store().inputs)
    const line = { success: values('success'), age: item('retireAge') && values('retireAge'), at: item('atRetirement') && values('atRetirement') }
    const ran = [...sims.done.keys()]
    cleanup()
    sims.asked.clear()

    render(<Dashboard inputs={I} update={() => {}} onNav={() => {}} reset={() => {}} onLaunchWizard={() => {}} loadPreset={() => {}} earliestFire={earliestOf(I, 'normal')} />)
    const hero = document.querySelector('.fire-hero')!.textContent!
    for (const text of line.success) expect(hero).toContain(text)
    if (line.age) {
      const ages = [...line.age].sort()
      expect(hero).toContain(`Can retire at ${[...new Set(ages)].join('–')} (85% success)`)
      expect(document.body.textContent).toContain(line.at![0])
    } else {
      expect(hero).toContain('Retired')
    }
    // The line ran nothing but simulations the Dashboard asks for too (App runs the assumed age search for it), so
    // whichever comes second reads the first one's result.
    const app = simKey('earliest', I, 'normal')
    expect(ran.filter(k => k !== app && !sims.asked.has(k)).map(k => k.slice(0, 30))).toEqual([])
    expect(line.success[0]).toBe(fmtSuccess(rateOf(I, model === 'historical' ? 'historicalBlock' : 'normal')))
  })
})

describe('in the Tab inputs panel', () => {
  it('shows the same three figures', () => {
    act(() => store().setInputs(plan({ annualSpend: 50_000 })))
    render(<Live as={PanelResults} />)
    settle()
    expect(document.querySelector('.panel-results')).not.toBeNull()
    expect([values('success')[0], values('retireAge')[0], values('atRetirement')[0]]).toEqual(['90%', '55', atRetirement(store().inputs)])
  })
})
