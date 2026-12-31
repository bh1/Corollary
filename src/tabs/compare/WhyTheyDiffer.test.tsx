// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { render, screen, fireEvent, cleanup } from '@testing-library/react'
import { DEF } from '../../state/defaults'
import type { Attribution } from '../../calc/attribution'
import { COMPARE_ROWS, type PlanData } from './rows'
import type { FireInputs } from '../../types/index'

const hook = vi.fn()
vi.mock('../../hooks/useAttributionWorker', () => ({ useAttributionWorker: (...args: unknown[]) => hook(...args) }))
const { WhyTheyDiffer, describeGroupChange } = await import('./WhyTheyDiffer')

const A: FireInputs = { ...DEF, p1Name: 'Morgan', p2Name: 'Casey', p1RetireAge: 64, p2RetireAge: 62, annualSpend: 70000 }
const B: FireInputs = { ...A, p1RetireAge: 61, p2RetireAge: 59, annualSpend: 82000 }
const plan = (id: number, inputs: FireInputs, extra: Partial<PlanData> = {}): PlanData =>
  ({ id, name: `P${id}`, load: 'ready', inputs, outcome: null, summary: null, ...extra })
const RESULT: Attribution = {
  base: 5_695_242, target: 3_783_910, total: -1_911_332, method: 'exact', interacts: false, evaluations: 4,
  contributions: [
    { id: 'timing', label: 'Timing', value: -1_806_640, se: 0, alone: -1_790_000 },
    { id: 'spending', label: 'Spending', value: -104_692, se: 0, alone: -79_375 },
  ],
}

describe('WhyTheyDiffer', () => {
  beforeEach(() => hook.mockReset())
  afterEach(cleanup)

  it('names each changed group with its inputs, and the bars sum to the total', () => {
    hook.mockReturnValue({ result: RESULT, loading: false, error: null, progress: null })
    render(<WhyTheyDiffer plans={[plan(1, A), plan(2, B)]} />)
    expect(screen.getByText('Timing')).toBeTruthy()
    expect(screen.getByText(/Retire at 64 \/ 62 → 61 \/ 59/)).toBeTruthy()
    expect(screen.getByText(/excluding healthcare and owned-home costs \$70,000 → \$82,000/)).toBeTruthy()
    expect(screen.getAllByText('−$1.91M').length).toBeGreaterThanOrEqual(2)
    expect(screen.getByText(/not tax or legal advice/)).toBeTruthy()
  })

  it('names the balance the way the table row does', () => {
    hook.mockReturnValue({ result: RESULT, loading: false, error: null, progress: null })
    render(<WhyTheyDiffer plans={[plan(1, A), plan(2, B)]} />)
    expect(screen.getByRole('button', { name: COMPARE_ROWS.find(r => r.id === 'portfolio90')!.label }).getAttribute('aria-pressed')).toBe('true')
    expect(screen.queryByText(/Ending balance/)).toBeNull()
  })

  it('switches the metric and runs the Monte Carlo one on the plans’ return model', () => {
    hook.mockReturnValue({ result: null, loading: true, error: null, progress: 0.4 })
    render(<WhyTheyDiffer plans={[plan(1, A, { mode: 'historical' }), plan(2, B, { mode: 'historical' })]} />)
    expect(screen.getByRole('status').textContent).toContain('40%')
    fireEvent.click(screen.getByRole('button', { name: 'Plan success rate' }))
    expect(hook).toHaveBeenLastCalledWith(A, B, 'successRate', 'historicalBlock')
  })

  it('falls back to Assumed returns when the two plans use different models', () => {
    hook.mockReturnValue({ result: null, loading: true, error: null, progress: null })
    render(<WhyTheyDiffer plans={[plan(1, A, { mode: 'historical' }), plan(2, B)]} />)
    expect(hook).toHaveBeenLastCalledWith(A, B, 'portfolioAt90', 'normal')
  })

  it('keeps each plan\'s own letter when the plan between them failed to load', () => {
    hook.mockReturnValue({ result: null, loading: true, error: null, progress: null })
    const C: FireInputs = { ...A, annualSpend: 90000 }
    const { container } = render(<WhyTheyDiffer plans={[plan(1, A), { ...plan(2, B), load: 'failed', inputs: null }, plan(3, C)]} />)
    expect(hook).toHaveBeenLastCalledWith(A, C, 'portfolioAt90', 'normal')
    expect(container.querySelector('.wd-pair')?.textContent).toBe('A → C')
  })

  it('renders nothing until two plans are loaded', () => {
    hook.mockReturnValue({ result: null, loading: false, error: null, progress: null })
    const { container } = render(<WhyTheyDiffer plans={[plan(1, A), { ...plan(2, B), load: 'loading', inputs: null }]} />)
    expect(container.innerHTML).toBe('')
  })
})

describe('describeGroupChange', () => {
  it('pairs the two people on one line and counts what it leaves out', () => {
    expect(describeGroupChange(['p1RetireAge', 'p2RetireAge'], A, B)).toBe('Retire at 64 / 62 → 61 / 59')
    expect(describeGroupChange(['annualSpend', 'p1RetireAge', 'p2RetireAge', 'swr'], A, { ...B, swr: 0.035 }, 1)).toMatch(/; 2 more$/)
    expect(describeGroupChange(['rothMode'], { ...A, rothMode: 'fixed' }, { ...A, rothMode: 'fill' })).toMatch(/fixed → fill$/)
  })
})
