// @vitest-environment jsdom
import { describe, it, expect, afterEach, beforeEach, vi } from 'vitest'
import React, { useState } from 'react'
import { render, screen, cleanup, fireEvent, waitFor, within } from '@testing-library/react'
import { Compare } from './tabs/Compare'
import { storage } from './state/storage'
import { DEF, AVERAGE_COUPLE_PRESET } from './state/defaults'
import { withDerivedTaxRates } from './calc/tax'
import { CURRENT_PLAN_ID } from './tabs/compare/rows'
import type { FireInputs, MonteCarloResult, ScenarioMeta, TabProps } from './types/index'

const hooks = vi.hoisted(() => ({
  earliest: { age: 58, successRate: 0.86, rateBefore: null, plannedRate: null, iterations: 1, threshold: 0.85 },
  mc: (_inputs: unknown) => ({ result: null, loading: true, error: null }) as { result: unknown; loading: boolean; error: string | null },
}))

vi.mock('./hooks/useMonteCarloWorker', () => ({ useMonteCarloWorker: (inputs: unknown) => hooks.mc(inputs) }))
vi.mock('./hooks/useEarliestFireWorker', () => ({
  useEarliestFireWorker: () => ({ result: hooks.earliest, loading: false, error: null }),
}))
vi.mock('./components/ChartCanvas', () => ({
  ChartCanvas: () => null,
  chartDefaults: () => ({ plugins: { tooltip: {} }, scales: {} }),
  getCC: () => ({}),
}))
vi.mock('./state/storage', async (orig) => {
  const actual = await orig<typeof import('./state/storage')>()
  return {
    ...actual,
    storage: {
      ...actual.storage,
      loadScenarios: vi.fn(async (ids: number[]) => {
        const { DEF, AVERAGE_COUPLE_PRESET } = await import('./state/defaults')
        return new Map(ids.map(id => [id, { ...DEF, ...AVERAGE_COUPLE_PRESET, annualSpend: 60000 + id * 10000 }]))
      }),
    },
  }
})

vi.stubGlobal('ResizeObserver', class { observe() {} unobserve() {} disconnect() {} })
Element.prototype.scrollTo = () => {}

afterEach(cleanup)
beforeEach(() => {
  localStorage.clear()
  hooks.mc = () => ({ result: null, loading: true, error: null })
})

const meta = (id: number, name: string, day: number): ScenarioMeta => ({
  id, name, updatedAt: `2026-01-0${day}T00:00:00.000Z`, createdAt: `2026-01-0${day}T00:00:00.000Z`,
})
const three = [meta(1, 'Alpha', 1), meta(2, 'Bravo', 2), meta(3, 'Charlie', 3)]

const noop = () => {}
const base: TabProps = {
  inputs: { ...DEF, ...AVERAGE_COUPLE_PRESET } as FireInputs,
  update: noop, onNav: noop, reset: noop, onLaunchWizard: noop, loadPreset: noop,
}

// Stands in for App, which owns the selection so it outlives the tab.
function Harness({ scenarios, initial = [], onOpenPicker, ...plan }: { scenarios: ScenarioMeta[]; initial?: number[]; onOpenPicker?: () => void } & Partial<Pick<TabProps, 'inputs' | 'workingFrom'>>): React.JSX.Element {
  const [sel, setSel] = useState<number[]>(initial)
  const [shown, setShown] = useState(true)
  return (
    <>
      <button onClick={() => setShown((s) => !s)}>toggle tab</button>
      {shown && <Compare {...base} {...plan} scenarios={scenarios} compareSelection={sel} onCompareSelectionChange={setSel} onOpenComparePicker={onOpenPicker} />}
    </>
  )
}

const summary = (): string[] =>
  Array.from(document.querySelectorAll('.cmp-summary-plan')).map((el) => el.textContent ?? '')
const mcResult = (successRate: number): MonteCarloResult =>
  ({ rows: [], bands: { p10: [], p25: [], p50: [1_000_000], p75: [], p90: [] }, successRate, flexSuccessRate: successRate, medianCutYears: 0, startVal: 0, mode: 'normal', spendRule: 'guytonKlinger', spendBands: { p10: [], p50: [], p90: [] }, medianLifetimeSpend: 0, p10LifetimeSpend: 0, medianWorstYearMult: 1 }) as MonteCarloResult
// Like the real hook, the mocks hand back the same result object across renders; a fresh one each
// render would look like a new result every time and re-fire the runner's report effect forever.
const STALE = mcResult(0.99)
const LOW = mcResult(0.7)
const HIGH = mcResult(0.95)
const MID = mcResult(0.9)

describe('Compare: choosing what to compare', () => {
  it('asks for a saved scenario with none, and sets the only one beside the current plan', async () => {
    const { unmount } = render(<Harness scenarios={[]} />)
    expect(screen.getByText('Compare needs a saved scenario')).toBeTruthy()
    expect(screen.getByText(/You have none yet/)).toBeTruthy()
    unmount()
    render(<Harness scenarios={[meta(1, 'Alpha', 1)]} />)
    await waitFor(() => expect(summary()).toEqual(['AAlpha', 'BCurrent plan (unsaved)']))
  })

  it('compares the current plan as it stands, without reading or writing it as a scenario', async () => {
    const load = vi.mocked(storage.loadScenarios)
    load.mockClear()
    const plan = withDerivedTaxRates({ ...base.inputs, annualSpend: 81_234 })
    const seen: unknown[] = []
    hooks.mc = (inputs) => { seen.push(inputs); return { result: HIGH, loading: false, error: null } }
    render(<Harness scenarios={three} initial={[3, CURRENT_PLAN_ID]} inputs={plan} />)
    await waitFor(() => expect(summary()).toEqual(['ACharlie', 'BCurrent plan (unsaved)']))
    expect((await screen.findAllByText('$81,234')).length).toBeGreaterThan(0)
    expect(seen).toContain(plan)
    expect(load.mock.calls.flat(2)).toEqual([3])
  })

  it('puts the scenario being worked from in A and follows it until something is picked', async () => {
    const { rerender } = render(<Harness scenarios={three} workingFrom={{ id: 1, name: 'Alpha', edited: true }} />)
    await waitFor(() => expect(summary()).toEqual(['AAlpha', 'BCurrent plan (unsaved)']))
    rerender(<Harness scenarios={three} workingFrom={{ id: 2, name: 'Bravo', edited: false }} />)
    await waitFor(() => expect(summary()).toEqual(['ABravo', 'BCharlie']))
  })

  it('starts on the two newest scenarios, lettered A and B', async () => {
    render(<Harness scenarios={three} />)
    await waitFor(() => expect(summary()).toEqual(['ACharlie', 'BBravo']))
    expect(screen.queryByText(/of 3 selected/)).toBeNull()
    expect(await screen.findByText('Funded at retirement')).toBeTruthy()
  })

  it('has no inline scenario chips: choosing happens in the picker window', async () => {
    const open = vi.fn()
    render(<Harness scenarios={three} onOpenPicker={open} />)
    await waitFor(() => expect(summary()).toHaveLength(2))
    expect(screen.queryByRole('button', { name: /Alpha/ })).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: 'Change…' }))
    expect(open).toHaveBeenCalledTimes(1)
  })

  it('keeps the pick when you leave the tab and come back', async () => {
    render(<Harness scenarios={three} initial={[1, 3]} />)
    await waitFor(() => expect(summary()).toEqual(['AAlpha', 'BCharlie']))
    fireEvent.click(screen.getByText('toggle tab'))
    expect(summary()).toEqual([])
    fireEvent.click(screen.getByText('toggle tab'))
    expect(summary()).toEqual(['AAlpha', 'BCharlie'])
  })

  it('tells you a selected scenario was deleted and tops the pick back up', async () => {
    render(<Harness scenarios={three} initial={[3, 99]} onOpenPicker={() => {}} />)
    expect(await screen.findByText(/was deleted and removed from this comparison/)).toBeTruthy()
    await waitFor(() => expect(summary()).toEqual(['ACharlie', 'BBravo']))
    fireEvent.click(screen.getByRole('button', { name: 'Change…' }))
    expect(screen.queryByText(/was deleted and removed from this comparison/)).toBeNull()
  })

  it('shows a Couldn\'t load column with a working Retry when a scenario fails to load', async () => {
    const load = vi.mocked(storage.loadScenarios)
    load.mockImplementationOnce(async (ids) => new Map(ids.filter((id) => id !== 3).map((id) => [id, base.inputs])))
    render(<Harness scenarios={three} initial={[3, 2]} />)
    expect(await screen.findByText("Couldn't load")).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Retry' }))
    await waitFor(() => expect(screen.queryByText("Couldn't load")).toBeNull())
    cleanup()
    load.mockImplementationOnce(async () => { throw new Error('disk') })
    render(<Harness scenarios={three} initial={[3, 2]} />)
    expect(await screen.findAllByText("Couldn't load")).toHaveLength(2)
    for (const retry of screen.getAllByRole('button', { name: 'Retry' })) fireEvent.click(retry)
    await waitFor(() => expect(screen.queryByText("Couldn't load")).toBeNull())
    expect(await screen.findAllByText('Plan success rate')).toBeTruthy()
  })
})

describe('Compare: scorecard states', () => {
  const successRow = async (): Promise<HTMLElement> => (await screen.findByText('Plan success rate', { selector: 'tr *' })).closest('tr') as HTMLElement

  it('shows calculating cells and no leader until every plan has finished', async () => {
    render(<Harness scenarios={three} initial={[3, 2]} />)
    const row = await successRow()
    expect(within(row).getAllByText('Calculating')).toHaveLength(2)
    expect(row.querySelector('td.cmp-lead')).toBeNull()
    expect(screen.getByText(/Simulations: 0 of 2 plans complete/)).toBeTruthy()
  })

  it('does not treat a re-running simulation\'s stale result as finished', async () => {
    hooks.mc = () => ({ result: STALE, loading: true, error: null })
    render(<Harness scenarios={three} initial={[3, 2]} />)
    const row = await successRow()
    expect(within(row).getAllByText('Calculating')).toHaveLength(2)
    expect(within(row).queryByText('99.0%')).toBeNull()
  })

  it('tints the plan that is ahead once both results are in, and names it in the Ahead column', async () => {
    hooks.mc = (inputs) => ({ result: (inputs as FireInputs).annualSpend === 90000 ? LOW : HIGH, loading: false, error: null })
    render(<Harness scenarios={three} initial={[3, 2]} />)
    await waitFor(async () => expect(await successRow()).toBeTruthy())
    await waitFor(async () => expect((await successRow()).querySelector('td.cmp-lead')).not.toBeNull())
    const row = await successRow()
    const cells = Array.from(row.querySelectorAll('td'))
    expect(cells[1].className).toContain('cmp-lead')
    expect(cells[0].className).not.toContain('cmp-lead')
    expect(within(cells[2]).getByText('+25.0 pts')).toBeTruthy()
    expect(screen.getByText(/Simulations: 2 of 2 plans complete/)).toBeTruthy()
  })

  it('marks a failed simulation and keeps ranking the others', async () => {
    hooks.mc = (inputs) =>
      (inputs as FireInputs).annualSpend === 90000
        ? { result: null, loading: false, error: 'worker died' }
        : { result: MID, loading: false, error: null }
    render(<Harness scenarios={three} initial={[3, 2]} />)
    const row = await successRow()
    await waitFor(() => expect(within(row).getByText('Failed')).toBeTruthy())
  })

  it('filters rows to the ones a plan leads, and to inputs only', async () => {
    hooks.mc = (inputs) => ({ result: (inputs as FireInputs).annualSpend === 90000 ? LOW : HIGH, loading: false, error: null })
    render(<Harness scenarios={three} initial={[3, 2]} />)
    await successRow()
    fireEvent.click(screen.getByRole('button', { name: /^Inputs only/ }))
    expect(screen.getByText('Planned retirement age')).toBeTruthy()
    expect(screen.queryByText('Plan success rate', { selector: 'tr *' })).toBeNull()
  })
})
