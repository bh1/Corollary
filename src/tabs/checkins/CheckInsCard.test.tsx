// @vitest-environment jsdom
import React, { useLayoutEffect, useState } from 'react'
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { render, screen, fireEvent, cleanup, act } from '@testing-library/react'
import { DEF } from '../../state/defaults'
import { addBaseline, balancesFromPlan, emptyHistory, upsertCheckIn } from '../../state/checkInHistory'
import type { CheckInHistory, EarliestFireResult, FireInputs, MonteCarloResult } from '../../types/index'

const hist = { history: null as CheckInHistory | null, update: vi.fn(), deleteAll: vi.fn() }
vi.mock('../../hooks/useCheckInHistory', () => ({ useCheckInHistory: () => ({ ...hist, error: null }) }))
vi.mock('../../state/storage', async original => ({ ...(await original<typeof import('../../state/storage')>()), saveActive: vi.fn() }))
const MC = { successRate: 0.9, rows: [{ year: 2050 }], bands: { p10: [1], p25: [1], p50: [2], p75: [3], p90: [3] } } as unknown as MonteCarloResult
const mcState = { result: MC as MonteCarloResult | null, loading: false, error: null as string | null }
vi.mock('../../hooks/useMonteCarloWorker', () => ({ useMonteCarloWorker: () => mcState }))
const earliestState = { result: { age: 58 } as EarliestFireResult | null, loading: false, error: null as string | null }
vi.mock('../../hooks/useEarliestFireWorker', () => ({ useEarliestFireWorker: (_: unknown, enabled = true) => (enabled ? earliestState : { result: null, loading: false, error: null }) }))
const { CheckInsCard: Card, ordinal } = await import('./CheckInsCard')
const { checkInFields, fundedSoon, localToday, planUpdateFields } = await import('./fields')
const { useInputsStore } = await import('../../state/store')
const { withDerivedTaxRates } = await import('../../calc/tax')

const plan = () => useInputsStore.getState().inputs
/** The card on the store's plan, as the Net Worth tab renders it. */
const onNav = vi.fn()
function Live() {
  return <Card inputs={withDerivedTaxRates(useInputsStore(s => s.inputs))} onNav={onNav} />
}
function CheckInsCard({ inputs }: { inputs: FireInputs }) {
  const [ready, setReady] = useState(false)
  // eslint-disable-next-line react-hooks/set-state-in-effect -- the store is filled before the card first renders
  useLayoutEffect(() => { useInputsStore.getState().setInputs(inputs); setReady(true) }, [inputs])
  return ready ? <Live /> : null
}

const I: FireInputs = { ...DEF, p1Name: 'Morgan', p2Name: 'Casey', p2Enabled: 1, p1Trad401kBalance: 75000, p1CashBalance: 8000, p2RothIraBalance: 16000 }
const BASELINE = {
  createdAt: '2026-12-19T12:00:00.000Z', baselineYear: 2026, inflation: 0.03,
  projectedPath: [{ year: 2026, combined: 100_000 }, { year: 2027, combined: 120_000 }, { year: 2028, combined: 140_000 }],
  projectedSpend: [{ year: 2026, spend: 90_000 }], mcBands: [], returnModel: 'assumed' as const,
}
const tracked = (): CheckInHistory => {
  const a = addBaseline(emptyHistory(), BASELINE).history
  const b = upsertCheckIn(a, { date: '2026-12-19', balances: { p1CashBalance: 100_000 }, note: 'Start tracking' }).history
  return upsertCheckIn(b, { date: '2027-12-19', balances: { p1CashBalance: 130_000 }, planBalances: balancesFromPlan(I) }).history
}

describe('typing in the check-in form', () => {
  afterEach(cleanup)
  it('selects an amount on focus, reads k, and takes Escape as cancelling the edit only', () => {
    hist.update.mockReset().mockResolvedValue(undefined)
    hist.history = tracked()
    const outer = vi.fn()
    render(<div onKeyDown={outer}><CheckInsCard inputs={I} /></div>)
    fireEvent.click(screen.getByRole('button', { name: '+ New check-in' }))
    const cash = screen.getByLabelText('Cash, Morgan') as HTMLInputElement
    act(() => { cash.blur(); cash.focus() })
    expect([cash.selectionStart, cash.selectionEnd]).toEqual([0, cash.value.length])
    fireEvent.change(cash, { target: { value: '9' } })
    fireEvent.keyDown(cash, { key: 'Escape' })
    expect(cash.value).toBe('130,000')
    expect(outer).not.toHaveBeenCalled()
    fireEvent.keyDown(cash, { key: 'Escape' })
    expect(outer).toHaveBeenCalledTimes(1)
    fireEvent.change(cash, { target: { value: '150k' } })
    fireEvent.click(screen.getByRole('button', { name: 'Save check-in' }))
    const next: CheckInHistory = hist.update.mock.calls[0]![0](tracked())
    expect(next.checkIns.find(c => c.date === localToday())!.balances.p1CashBalance).toBe(150_000)
  })
})

describe('CheckInsCard', () => {
  beforeEach(() => { hist.update.mockReset().mockResolvedValue(undefined); hist.deleteAll.mockReset().mockResolvedValue(undefined); Object.assign(mcState, { result: MC, loading: false, error: null }) })
  afterEach(cleanup)

  it('before tracking, Start tracking freezes a baseline and saves a first check-in from the plan', async () => {
    hist.history = emptyHistory()
    render(<CheckInsCard inputs={I} />)
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Start tracking' })) })
    const next: CheckInHistory = hist.update.mock.calls[0]![0](emptyHistory())
    expect(next.baselines).toHaveLength(1)
    expect(next.planId).toBeTruthy()
    expect(next.checkIns).toHaveLength(1)
    expect(next.checkIns[0]!.balances).toMatchObject({ p1Trad401kBalance: 75000, p1CashBalance: 8000, p2RothIraBalance: 16000 })
    expect(next.baselines[0]!.mcBands[0]!.year).toBe(2050)
  })

  it("dates the baseline by the user's calendar day, the same day as the first check-in", async () => {
    hist.history = emptyHistory()
    render(<CheckInsCard inputs={I} />)
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Start tracking' })) })
    const next: CheckInHistory = hist.update.mock.calls[0]![0](emptyHistory())
    expect(next.baselines[0]!.createdAt.slice(0, 10)).toBe(localToday())
    expect(next.checkIns[0]!.date).toBe(localToday())
  })

  it('waits for a running Monte Carlo before freezing a baseline, and tracks without a range when there is none', async () => {
    hist.history = emptyHistory()
    Object.assign(mcState, { result: MC, loading: true })
    render(<CheckInsCard inputs={I} />)
    expect((screen.getByRole('button', { name: 'Preparing the projection…' }) as HTMLButtonElement).disabled).toBe(true)
    cleanup()
    Object.assign(mcState, { result: null, loading: false })
    render(<CheckInsCard inputs={I} />)
    expect(screen.getByText(/no range of simulated markets to freeze/)).toBeTruthy()
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Start tracking' })) })
    expect(hist.update.mock.calls[0]![0](emptyHistory()).baselines[0]!.mcBands).toEqual([])
  })

  it('shows the latest check-in against the baseline, ahead or behind, in baseline dollars', () => {
    hist.history = tracked()
    render(<CheckInsCard inputs={I} />)
    expect(screen.getByText('Ahead by 5.2%')).toBeTruthy()
    expect(screen.getAllByRole('row')).toHaveLength(3)
  })

  it('a new check-in is saved through the form, prefilled from the last one', async () => {
    hist.history = tracked()
    render(<CheckInsCard inputs={I} />)
    fireEvent.click(screen.getByRole('button', { name: '+ New check-in' }))
    expect((screen.getByLabelText('Cash, Morgan') as HTMLInputElement).value).toBe('130,000')
    fireEvent.change(screen.getByLabelText('Date'), { target: { value: '2028-12-19' } })
    fireEvent.change(screen.getByLabelText('Cash, Morgan'), { target: { value: '150,000' } })
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Save check-in' })) })
    const next: CheckInHistory = hist.update.mock.calls[0]![0](tracked())
    expect(next.checkIns[next.checkIns.length - 1]).toMatchObject({ date: '2028-12-19', balances: { p1CashBalance: 150000 } })
  })

  it("offers a check-in the plan doesn't hold yet, and one Undo takes all of it back", () => {
    hist.history = tracked()
    render(<CheckInsCard inputs={I} />)
    fireEvent.click(screen.getByRole('button', { name: 'Update my plan from this check-in' }))
    expect(plan().p1CashBalance).toBe(130_000)
    expect(useInputsStore.getState().lastChange?.summary).toBe('Plan updated from your 2027 check-in')
    expect(screen.getByRole('status').textContent).toContain('Dec 19, 2027')
    expect(screen.queryByRole('button', { name: 'Update my plan from this check-in' })).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: 'Undo' }))
    expect(plan()).toMatchObject({ p1CashBalance: 8000, balancesYear: I.balancesYear })
  })

  it('does not offer balances the plan already holds, or older ones than the plan has', () => {
    hist.history = tracked()
    const offer = () => screen.queryByRole('button', { name: 'Update my plan from this check-in' })
    render(<CheckInsCard inputs={{ ...I, p1CashBalance: 130_000 }} />)
    expect(offer()).toBeNull()
    cleanup()
    render(<CheckInsCard inputs={{ ...I, balancesYear: 2028 }} />)
    expect(offer()).toBeNull()
  })

  it("dates the plan's balances by the check-in, and only when it is written into the plan", async () => {
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(new Date(2028, 1, 1, 12))
    try {
      hist.history = tracked()
      render(<CheckInsCard inputs={{ ...I, balancesYear: 2026 }} />)
      fireEvent.click(screen.getByRole('button', { name: '+ New check-in' }))
      fireEvent.click(screen.getByLabelText('Also update my plan'))
      await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Save check-in' })) })
      expect(plan()).toMatchObject({ balancesYear: 2026, p1CashBalance: 8000 })
      fireEvent.click(screen.getByRole('button', { name: 'Update my plan from this check-in' }))
      expect(plan().balancesYear).toBe(2027)
      fireEvent.click(screen.getByRole('button', { name: 'Undo' }))
      expect(plan().balancesYear).toBe(2026)
    } finally {
      vi.useRealTimers()
    }
  })

  it('refuses an impossible date, a date before tracking started, and an inflation figure it would drop', () => {
    hist.history = tracked()
    render(<CheckInsCard inputs={I} />)
    fireEvent.click(screen.getByRole('button', { name: '+ New check-in' }))
    const save = (label: string, value: string) => {
      fireEvent.change(screen.getByLabelText(label), { target: { value } })
      fireEvent.click(screen.getByRole('button', { name: 'Save check-in' }))
      return screen.getByRole('alert').textContent
    }
    expect(save('Date', '2027-02-30')).toMatch(/YYYY-MM-DD/)
    expect(save('Date', '2026-01-01')).toMatch(/can't be dated before tracking started/)
    fireEvent.change(screen.getByLabelText('Date'), { target: { value: '2028-01-01' } })
    expect(save('Inflation since baseline, % (optional)', '600')).toMatch(/between −50% and 500%/)
    fireEvent.change(screen.getByLabelText('Inflation since baseline, % (optional)'), { target: { value: '3' } })
    expect(save('Cash, Morgan', 'lots')).toBe('“Cash, Morgan” isn’t an amount.')
    expect(document.activeElement).toBe(screen.getByLabelText('Cash, Morgan'))
    expect(hist.update).not.toHaveBeenCalled()
  })

  it('says which accounts a balance update left alone because the check-in had them blank', () => {
    hist.history = tracked()
    render(<CheckInsCard inputs={I} />)
    fireEvent.click(screen.getByRole('button', { name: 'Update my plan from this check-in' }))
    expect(screen.getByRole('status').textContent).toMatch(/except .*401\(k\)/)
  })

  it('calls a check-in level with the projection neither ahead nor behind', () => {
    hist.history = tracked()
    hist.history.checkIns[1]!.balances = { p1CashBalance: 123_600 }
    render(<CheckInsCard inputs={I} />)
    expect(screen.getByText('On the projection').className.trim()).toBe('v')
    expect(screen.queryByText(/Ahead by|Behind by/)).toBeNull()
    expect(screen.queryByText(/[+−]0\.0%/)).toBeNull()
  })

  it("names the baseline's dollars by the month it was frozen", () => {
    hist.history = tracked()
    render(<CheckInsCard inputs={I} />)
    expect(screen.getByText('Investments, Dec 2026 $')).toBeTruthy()
    expect(screen.getByRole('columnheader', { name: 'Dec 2026 $' })).toBeTruthy()
  })

  it.each([['before tracking', emptyHistory], ['once tracking', tracked]])('links to how check-ins work %s', (_, history) => {
    hist.history = history()
    render(<CheckInsCard inputs={I} />)
    fireEvent.click(screen.getByRole('button', { name: 'How check-ins work →' }))
    expect(onNav).toHaveBeenCalledWith('glossary', 'checkins')
  })

  it('Delete all asks first, and only then deletes', async () => {
    hist.history = tracked()
    render(<CheckInsCard inputs={I} />)
    fireEvent.click(screen.getByRole('button', { name: 'Delete all check-ins…' }))
    expect(screen.getByRole('alert').textContent).toContain('Delete all 2 check-ins')
    fireEvent.click(screen.getByRole('button', { name: 'Keep them' }))
    expect(hist.deleteAll).not.toHaveBeenCalled()
    fireEvent.click(screen.getByRole('button', { name: 'Delete all check-ins…' }))
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Delete all check-ins' })) })
    expect(hist.deleteAll).toHaveBeenCalledOnce()
  })
})

describe('one form for the yearly visit', () => {
  const J: FireInputs = { ...I, currentYear: 2028, p1BirthYear: 1985, p2BirthYear: 1987, p1Age: 43, p2Age: 41, p1RetireAge: 60, p2RetireAge: 60, p1Salary: 90_000, p2Salary: 70_000, p1TaxableBalance: 40_000, p2DebtBalance: 12_000, v1Label: 'Truck', v1LoanBalance: 9_000, balancesYear: 2026 }
  // history.json as the app would hold it, fed back into the card after each write.
  function useDisk(start: CheckInHistory) {
    hist.history = start
    hist.update.mockImplementation(async (fn: (h: CheckInHistory) => CheckInHistory) => { hist.history = fn(hist.history!) })
  }
  const open = (inputs: FireInputs = J) => {
    render(<CheckInsCard inputs={inputs} />)
    fireEvent.click(screen.getByRole('button', { name: '+ New check-in' }))
  }
  const type = (label: string, value: string) => { const el = screen.getByLabelText(label); fireEvent.change(el, { target: { value } }); fireEvent.blur(el) }
  const save = async () => { await act(async () => { fireEvent.submit(screen.getByRole('form', { name: 'New check-in' })) }) }
  const newest = () => hist.history!.checkIns[hist.history!.checkIns.length - 1]!

  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(new Date(2028, 0, 5, 12))
    hist.update.mockReset()
    Object.assign(mcState, { result: MC, loading: false, error: null })
    Object.assign(earliestState, { result: { age: 58 }, loading: false, error: null })
  })
  afterEach(() => { cleanup(); vi.useRealTimers() })

  it('puts the cursor in the first balance, and shows amounts with commas under the names used on Inputs', () => {
    useDisk(tracked())
    open()
    expect(document.activeElement).toBe(screen.getByLabelText('401(k), pre-tax, Morgan'))
    type('Brokerage, Morgan', '55000')
    expect((screen.getByLabelText('Brokerage, Morgan') as HTMLInputElement).value).toBe('55,000')
  })

  it('saves the check-in and everything it changed in the plan as one step', async () => {
    useDisk(tracked())
    open()
    type('Cash, Morgan', '150000')
    type('Salary, Casey', '75,000')
    type('Unrealized gain in brokerage', '45')
    type('Debt balance, Casey', '8k')
    type('Loan balance, Truck', '0')
    const before = plan()
    await save()
    expect(newest()).toMatchObject({ date: '2028-01-05', balances: { p1CashBalance: 150_000 } })
    expect(Object.keys(newest().balances)).not.toContain('p2Salary')
    expect(plan()).toMatchObject({ p1CashBalance: 150_000, p2Salary: 75_000, taxableGainFraction: 0.45, p2DebtBalance: 8000, v1LoanBalance: 0, p1Salary: 90_000, balancesYear: 2028 })
    expect(useInputsStore.getState().lastChange?.summary).toBe('Plan updated from your 2028 check-in')
    expect(screen.queryByRole('form')).toBeNull()
    act(() => useInputsStore.getState().undoLastChange())
    expect(plan()).toEqual(before)
    act(() => useInputsStore.getState().redoChange())
    expect(plan().p1CashBalance).toBe(150_000)
    expect(screen.getByRole('status').textContent).toContain('Your plan was updated from the Jan 5, 2028 check-in')
  })

  it('leaves the plan alone when the box is unticked or the check-in is older than the last one', async () => {
    useDisk(tracked())
    open()
    const before = plan()
    fireEvent.click(screen.getByLabelText('Also update my plan'))
    expect(screen.queryByLabelText('Salary, Morgan')).toBeNull()
    type('Cash, Morgan', '150000')
    await save()
    expect(plan()).toBe(before)
    fireEvent.click(screen.getByRole('button', { name: '+ New check-in' }))
    type('Date', '2027-06-01')
    expect((screen.getByLabelText('Also update my plan') as HTMLInputElement).disabled).toBe(true)
    expect(screen.getByText(/dated before your last check-in/)).toBeTruthy()
    await save()
    expect(hist.history!.checkIns.map(c => c.date)).toContain('2027-06-01')
    expect(plan()).toBe(before)
  })

  it('a check-in that cannot be written keeps the form and what was typed, and does not touch the plan', async () => {
    useDisk(tracked())
    hist.update.mockRejectedValue(new Error('disk full'))
    open()
    const before = plan()
    type('Cash, Morgan', '150000')
    await save()
    expect(screen.getByRole('alert').textContent).toMatch(/couldn’t be saved, so nothing has changed/)
    expect((screen.getByLabelText('Cash, Morgan') as HTMLInputElement).value).toBe('150,000')
    expect(plan()).toBe(before)
  })

  it('starts from the plan when its balances were typed in a later year than the last check-in', () => {
    useDisk(tracked())
    open({ ...J, balancesYear: 2028, p1CashBalance: 141_000 })
    expect((screen.getByLabelText('Cash, Morgan') as HTMLInputElement).value).toBe('141,000')
  })

  describe('a balance changed on Inputs since the last check-in', () => {
    const cash = () => (screen.getByLabelText('Cash, Morgan') as HTMLInputElement).value
    const reopen = () => fireEvent.click(screen.getByRole('button', { name: '+ New check-in' }))
    const offer = () => screen.queryByRole('button', { name: 'Update my plan from this check-in' })
    const edit = (key: 'p1CashBalance' | 'p1TaxableBalance', value: number) => act(() => useInputsStore.getState().update(key, value))

    it('is what the next check-in starts from in the same year, and saving keeps it', async () => {
      useDisk(tracked())
      open()
      type('Cash, Morgan', '150000')
      await save()
      edit('p1CashBalance', 162_000)
      expect(offer()).toBeNull()
      reopen()
      expect(cash()).toBe('162,000')
      await save()
      expect(plan().p1CashBalance).toBe(162_000)
      expect(newest().balances.p1CashBalance).toBe(162_000)
    })

    it('starts an account emptied since then at 0', async () => {
      useDisk(tracked())
      open()
      await save()
      edit('p1TaxableBalance', 0)
      reopen()
      expect((screen.getByLabelText('Brokerage, Morgan') as HTMLInputElement).value).toBe('0')
      await save()
      expect(plan().p1TaxableBalance).toBe(0)
    })

    it('is not confused with a check-in left out of the plan, or undone', async () => {
      useDisk(tracked())
      open()
      fireEvent.click(screen.getByLabelText('Also update my plan'))
      type('Cash, Morgan', '150000')
      await save()
      expect(offer()).toBeTruthy()
      reopen()
      expect(cash()).toBe('150,000')
      type('Cash, Morgan', '155000')
      await save()
      expect(offer()).toBeNull()
      act(() => useInputsStore.getState().undoLastChange())
      expect(offer()).toBeTruthy()
      reopen()
      expect(cash()).toBe('155,000')
    })

    it('counts right after tracking starts too', async () => {
      useDisk(emptyHistory())
      render(<CheckInsCard inputs={{ ...J, balancesYear: 2028 }} />)
      await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Start tracking' })) })
      edit('p1CashBalance', 9_500)
      expect(offer()).toBeNull()
      reopen()
      expect(cash()).toBe('9,500')
    })

    it('wins over an old check-in that does not say what the plan held, which can still be applied by hand', () => {
      const h = tracked()
      h.checkIns.forEach(c => { delete c.planBalances })
      useDisk(h)
      open()
      expect(cash()).toBe('8,000')
      expect(offer()).toBeTruthy()
    })
  })

  describe('a typed inflation figure', () => {
    const LABEL = 'Inflation since baseline, % (optional)'
    const rowOf = (date: string) => screen.getByText(date, { selector: 'td' }).closest('tr')!

    it('belongs to the baseline selected on the card, which the form names once there are two', async () => {
      const h = addBaseline(tracked(), { ...BASELINE, createdAt: '2027-12-31T12:00:00.000Z', baselineYear: 2027 }).history
      useDisk(h)
      open()
      expect(screen.queryByLabelText(LABEL)).toBeNull()
      fireEvent.change(screen.getByRole('combobox', { name: 'Baseline' }), { target: { value: h.baselines[0]!.id } })
      type('Inflation since the Dec 19, 2026 baseline, % (optional)', '12')
      await save()
      expect(newest()).toMatchObject({ inflationSinceBaseline: 0.12, inflationBaselineId: h.baselines[0]!.id })
      cleanup()
      render(<Live />)
      expect(rowOf('Jan 5, 2028').textContent).toContain('% (plan)')
      fireEvent.change(screen.getByRole('combobox', { name: 'Baseline' }), { target: { value: h.baselines[0]!.id } })
      expect(rowOf('Jan 5, 2028').textContent).toContain('12.0%')
      expect(rowOf('Jan 5, 2028').textContent).not.toContain('(plan)')
    })

    it('keeps the short label with one baseline, and no baseline is recorded without a figure', async () => {
      useDisk(tracked())
      open()
      expect(screen.getByLabelText(LABEL)).toBeTruthy()
      await save()
      expect(newest()).not.toHaveProperty('inflationBaselineId')
    })
  })

  describe('the results kept with a check-in', () => {
    it("are the plan's just after the update, and are added when they arrive", async () => {
      useDisk(tracked())
      open()
      type('Cash, Morgan', '150000')
      Object.assign(earliestState, { result: null, loading: true })
      await save()
      expect(newest().results).toBeUndefined()
      Object.assign(earliestState, { result: { age: 57 }, loading: false })
      await act(async () => { cleanup(); render(<Live />) })
      const { retirementRow } = await import('../../calc/fire')
      const { calcProjection } = await import('../../calc/projection')
      const now = withDerivedTaxRates(plan())
      expect(now.p1CashBalance).toBe(150_000)
      expect(newest().results).toEqual({ year: 2028, successRate: 0.9, earliestAge: 57, portfolioAtRetirement: Math.round(retirementRow(calcProjection(now), 60).combined), appVersion: __APP_VERSION__ })
    })

    it('are left out when the plan changed before they were ready', async () => {
      useDisk(tracked())
      open()
      Object.assign(earliestState, { result: null, loading: true })
      await save()
      act(() => useInputsStore.getState().update('annualSpend', 12_345))
      Object.assign(earliestState, { result: { age: 57 }, loading: false })
      cleanup()
      await act(async () => { render(<Live />) })
      expect(newest().results).toBeUndefined()
    })

    it('are left out when the simulation failed', async () => {
      useDisk(tracked())
      open()
      Object.assign(mcState, { result: null, loading: false, error: 'stopped' })
      await save()
      expect(newest().results).toBeUndefined()
    })

    it('are shown then and now, in one year of dollars, and say nothing for check-ins without them', () => {
      useDisk(tracked())
      const { unmount } = render(<CheckInsCard inputs={J} />)
      expect(screen.queryByText('Your plan, then and now')).toBeNull()
      unmount()
      const h = tracked()
      h.checkIns[0]!.results = { year: 2026, successRate: 0.82, earliestAge: 60, portfolioAtRetirement: 1_000_000 }
      useDisk(h)
      render(<CheckInsCard inputs={{ ...J, inflation: 0.03 }} />)
      const row = (name: RegExp) => [...screen.getByRole('rowheader', { name }).closest('tr')!.querySelectorAll('td')].map(c => c.textContent)
      expect(row(/Plan success rate/)).toEqual(['82%', '90%', '+8 pts'])
      expect(row(/Can retire at/)).toEqual(['60', '58', '2 years earlier'])
      expect(row(/Portfolio at retirement/)[0]).toBe('$1.06M')
      expect(screen.getByText(/Earlier portfolios are in 2028 dollars/)).toBeTruthy()
    })

    it.each([[undefined, true], ['0.0.1', true], [__APP_VERSION__, false]])('worked out by version %s: say it was an earlier one is %s', (appVersion, said) => {
      const h = tracked()
      h.checkIns[0]!.results = { year: 2028, successRate: 0.82, earliestAge: 60, portfolioAtRetirement: 1_000_000, ...(appVersion ? { appVersion } : {}) }
      useDisk(h)
      render(<CheckInsCard inputs={J} />)
      expect(screen.queryByText(/came from an earlier version of Corollary/) !== null).toBe(said)
    })
  })

  it('with old balances, brings the plan up to date first and tracks from the updated plan', async () => {
    useDisk(emptyHistory())
    render(<CheckInsCard inputs={J} />)
    expect(screen.getByText(/Your balances are from 2026/)).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Update balances and start tracking' }))
    type('Cash, Morgan', '20000')
    Object.assign(mcState, { result: null, loading: true })
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Save and start tracking' })) })
    expect(plan()).toMatchObject({ p1CashBalance: 20_000, balancesYear: 2028 })
    expect(hist.history!.baselines).toHaveLength(0)
    Object.assign(mcState, { result: MC, loading: false })
    await act(async () => { useInputsStore.setState(s => ({ inputs: { ...s.inputs } })) })
    expect(hist.history!.baselines).toHaveLength(1)
    expect(hist.history!.baselines[0]!.appVersion).toBe(__APP_VERSION__)
    expect(hist.history!.checkIns).toHaveLength(1)
    expect(newest().balances.p1CashBalance).toBe(20_000)
  })
})

describe('a new baseline after a big change', () => {
  const button = () => screen.getByRole('button', { name: 'New baseline…' })
  const saveIt = () => act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Save and start new baseline' })) })
  const edit = (label: string, value: string) => { const el = screen.getByLabelText(label); fireEvent.change(el, { target: { value } }); fireEvent.blur(el) }
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(new Date(2028, 5, 15, 12))
    hist.history = tracked()
    hist.update.mockReset().mockImplementation(async (fn: (h: CheckInHistory) => CheckInHistory) => { hist.history = fn(hist.history!) })
    Object.assign(mcState, { result: MC, loading: false, error: null })
  })
  afterEach(() => { cleanup(); vi.useRealTimers() })

  it("asks for today's balances first, and Cancel changes nothing", () => {
    render(<CheckInsCard inputs={I} />)
    fireEvent.click(button())
    expect(screen.getByText(/after a big change to your plan/)).toBeTruthy()
    expect((screen.getByLabelText('Cash, Morgan') as HTMLInputElement).value).toBe('8,000')
    const before = plan()
    edit('Cash, Morgan', '9000')
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }))
    expect(hist.update).not.toHaveBeenCalled()
    expect(plan()).toBe(before)
    expect(button()).toBeTruthy()
  })

  it('updates the plan, waits for its simulation, then freezes it with a check-in and keeps the old baseline', async () => {
    render(<CheckInsCard inputs={I} />)
    fireEvent.click(button())
    edit('Cash, Morgan', '9000')
    Object.assign(mcState, { result: null, loading: true })
    await saveIt()
    expect(plan().p1CashBalance).toBe(9000)
    expect(hist.history!.baselines).toHaveLength(1)
    expect((screen.getByRole('button', { name: 'Preparing the projection…' }) as HTMLButtonElement).disabled).toBe(true)
    Object.assign(mcState, { result: MC, loading: false })
    await act(async () => { useInputsStore.setState(s => ({ inputs: { ...s.inputs } })) })
    expect(hist.history!.baselines.map(b => b.createdAt.slice(0, 10))).toEqual(['2026-12-19', '2028-06-15'])
    expect(hist.history!.checkIns).toHaveLength(3)
    expect(hist.history!.checkIns[2]).toMatchObject({ date: '2028-06-15', note: 'New baseline', balances: { p1CashBalance: 9000 } })
    cleanup()
    render(<Live />)
    expect(screen.getByText('On the projection')).toBeTruthy()
    fireEvent.change(screen.getByRole('combobox', { name: 'Baseline' }), { target: { value: hist.history!.baselines[0]!.id } })
    expect(screen.getByText('Dec 19, 2026', { selector: 'td' })).toBeTruthy()
  })

  it("updates a check-in already made today, keeping what else it recorded, and tells two baselines of one day apart", async () => {
    const h = addBaseline(tracked(), { ...BASELINE, createdAt: '2028-06-15T12:00:00.000Z', baselineYear: 2028 }).history
    hist.history = upsertCheckIn(h, { date: '2028-06-15', balances: { p1CashBalance: 8000 }, spendLastYear: 60_000, note: 'June', results: { year: 2028, successRate: 0.5 } }).history
    const id = hist.history.checkIns[2]!.id
    Object.assign(earliestState, { result: null, loading: true })
    render(<CheckInsCard inputs={I} />)
    fireEvent.click(button())
    edit('Cash, Morgan', '9000')
    await saveIt()
    expect(hist.history.checkIns).toHaveLength(3)
    expect(hist.history.checkIns[2]).toMatchObject({ id, note: 'June', spendLastYear: 60_000, balances: { p1CashBalance: 9000 } })
    expect(hist.history.checkIns[2]!.results).toBeUndefined()
    Object.assign(earliestState, { result: { age: 58 }, loading: false })
    cleanup()
    render(<Live />)
    expect(screen.getAllByRole('option').map(o => o.textContent)).toEqual(['Baseline: Dec 19, 2026', 'Baseline: Jun 15, 2028 (1)', 'Baseline: Jun 15, 2028 (2)'])
  })
})

describe('help on the check-in form', () => {
  beforeEach(() => { vi.useFakeTimers({ toFake: ['Date'] }); vi.setSystemTime(new Date(2028, 0, 5, 12)) })
  afterEach(() => { cleanup(); vi.useRealTimers() })
  const tipOf = (label: string) => {
    const el = screen.getByLabelText(label)
    fireEvent.focus(el)
    act(() => el.focus())
    return document.getElementById(el.getAttribute('aria-describedby') ?? '')?.textContent ?? ''
  }
  const open = (inputs: FireInputs) => {
    hist.history = tracked()
    render(<CheckInsCard inputs={inputs} />)
    fireEvent.click(screen.getByRole('button', { name: '+ New check-in' }))
  }
  const working = { ...I, currentYear: 2028, p1BirthYear: 1985, p2BirthYear: 1987, p1Age: 43, p2Age: 41, p1RetireAge: 60, p2RetireAge: 60, currentAnnualSpend: 70_000, annualSpend: 80_000 }

  it('says what counts as spending, worded for the figure it is compared with', () => {
    open(working)
    expect(tipOf('Spending last year (optional)')).toMatch(/including your rent or mortgage payment.*doesn't change it/)
    cleanup()
    open({ ...working, p1RetireAge: 40 })
    expect(tipOf('Spending last year (optional)')).toMatch(/without healthcare or the costs of a home you own/)
  })

  it('says inflation is a total since the baseline, not a rate', () => {
    open(working)
    expect(tipOf('Inflation since baseline, % (optional)')).toMatch(/total rise in prices since Dec 19, 2026, not a yearly rate/)
  })

  it("asks for the spending the plan uses now, and puts it in the plan with the rest", async () => {
    hist.update.mockReset().mockResolvedValue(undefined)
    open(working)
    const field = screen.getByLabelText('Spending today, including housing')
    expect((field as HTMLInputElement).value).toBe('70,000')
    fireEvent.change(field, { target: { value: '75000' } })
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Save check-in' })) })
    expect(plan()).toMatchObject({ currentAnnualSpend: 75_000, annualSpend: 80_000 })
  })
})

describe('planUpdateFields', () => {
  const keys = (over: Partial<FireInputs>) => { const i = { ...I, p1BirthYear: 1985, p2BirthYear: 1987, p1Age: 41, p2Age: 39, ...over }; return planUpdateFields(i, checkInFields(i, undefined)).map(f => f.key) }
  it('asks for pay only of people still working, and for debts the plan holds', () => {
    expect(keys({ p1RetireAge: 60, p2RetireAge: 60, p1TaxableBalance: 0, p2TaxableBalance: 0, currentAnnualSpend: 0 })).toEqual(['p1Salary', 'p2Salary'])
    expect(keys({ p1RetireAge: 60, p2RetireAge: 35 })).not.toContain('p2Salary')
    expect(keys({ p2Enabled: 0, p1RetireAge: 60, p1DebtBalance: 5000, p2DebtBalance: 5000 })).not.toContain('p2DebtBalance')
  })
  it("asks for today's spending while everyone works, then for the retirement spending", () => {
    const spend = { currentAnnualSpend: 70_000, annualSpend: 80_000 }
    const asked = (over: Partial<FireInputs>) => keys({ ...spend, ...over }).filter(k => /AnnualSpend|annualSpend/.test(String(k)))
    expect(asked({ p1RetireAge: 60, p2RetireAge: 60 })).toEqual(['currentAnnualSpend'])
    expect(asked({ p1RetireAge: 60, p2RetireAge: 35 })).toEqual(['annualSpend'])
    expect(asked({ p1RetireAge: 60, p2RetireAge: 60, currentAnnualSpend: 0 })).toEqual([])
  })
  it('includes a home owned now, not one still to be bought', () => {
    const home = { homeEnabled: 1, homeValueToday: 400_000, homePurchasePrice: 400_000, homeBalanceOwed: 200_000 } as const
    expect(keys({ ...home, homeOwnedNow: 1 })).toEqual(expect.arrayContaining(['homeValueToday', 'homeBalanceOwed', 'homeYearsLeft']))
    expect(keys({ ...home, homeOwnedNow: 1, homeBalanceOwed: 0 })).not.toContain('homeYearsLeft')
    expect(keys({ ...home, homeOwnedNow: 0 })).not.toContain('homeValueToday')
  })
})

describe('checkInFields', () => {
  it("lists the plan's accounts in statement order, the partner only when on", () => {
    const f = checkInFields(I, undefined)
    const keys = f.map(x => x.key)
    expect(keys[0]).toBe('p1Trad401kBalance')
    expect(keys.indexOf('p1Trad401kBalance')).toBeLessThan(keys.indexOf('p1CashBalance'))
    expect(keys.filter(k => String(k).startsWith('p1')).length + keys.filter(k => String(k).startsWith('p2')).length).toBe(keys.length)
    expect(checkInFields({ ...I, p2Enabled: 0 }, undefined).some(x => x.person === 'p2')).toBe(false)
  })
})

describe('fundedSoon', () => {
  const starting = { ...I, p1Age: 35, p1RetireAge: 60, p1LifeExp: 90, p1Salary: 80000, p2Enabled: 0, p1RothIraBalance: 0, p1Roth401kBalance: 0, p1MegaBackdoorContrib: 0, p1RothContrib: 5000, p1TradIraBalance: 0, p1TradIraContrib: 0 } as unknown as typeof I
  it('offers an empty account the plan has started paying into, so an on-plan check-in can be complete', () => {
    expect(checkInFields(starting, undefined).map(f => f.key)).not.toContain('p1RothIraBalance')
    expect(checkInFields(starting, undefined, fundedSoon(starting)).map(f => f.key)).toContain('p1RothIraBalance')
  })
  it('leaves out accounts nothing goes into', () => {
    expect(fundedSoon(starting)).not.toContain('p1TradIraBalance')
    expect(fundedSoon(starting)).not.toContain('p1Roth401kBalance')
  })
})

it('writes ordinals the way people read them', () => {
  expect([1, 2, 3, 4, 11, 12, 13, 21, 51, 52, 93, 95].map(ordinal)).toEqual(['1st', '2nd', '3rd', '4th', '11th', '12th', '13th', '21st', '51st', '52nd', '93rd', '95th'])
})
