// @vitest-environment jsdom
import { describe, it, expect, vi, afterEach } from 'vitest'
import React from 'react'
import { render, cleanup, screen, fireEvent } from '@testing-library/react'
import { Scenarios } from './tabs/Scenarios'
import { DEF } from './state/defaults'
import type { SensitivityMetric, SensitivityResult, TabProps } from './types/index'

vi.mock('./components/ChartCanvas', () => ({
  ChartCanvas: () => null,
  chartDefaults: () => ({ plugins: { tooltip: {} }, scales: {} }),
  getCC: () => ({}),
}))

let hook: { result: SensitivityResult | null; loading: boolean; error: string | null }
const asked: SensitivityMetric[] = []
vi.mock('./hooks/useSensitivityWorker', () => ({
  useSensitivityWorker: (_i: unknown, metric: SensitivityMetric) => { asked.push(metric); return hook },
}))

const SUCCESS: SensitivityResult = {
  metric: 'successRate', baseline: 0.9, horizonAge: 70,
  rows: [
    { id: 'return', label: 'Investment return', downLabel: '5%', upLabel: '7%', down: 0.7, up: 0.97, swing: 0.27 },
    { id: 'spend', label: 'Annual spending', downLabel: '$99,000', upLabel: '$81,000', down: 0.85, up: 0.93, swing: 0.08 },
  ],
  noEffect: ['Salary'],
  notApplicable: ['Retirement age'],
}

const onNav = vi.fn()
const tab = (): React.JSX.Element => {
  const props: TabProps = { inputs: DEF, update: () => {}, onNav, reset: () => {}, onLaunchWizard: () => {}, loadPreset: () => {} }
  return <Scenarios {...props} />
}

afterEach(() => { cleanup(); onNav.mockClear(); asked.length = 0 })

describe('What-if tornado', () => {
  it('draws a row per driver, sorted as given, with the baseline and the footnotes', () => {
    hook = { result: SUCCESS, loading: false, error: null }
    const { container } = render(tab())
    const names = [...container.querySelectorAll('.tn-name .n')].map(n => n.textContent)
    expect(names).toEqual(['Investment return', 'Annual spending'])
    expect(container.textContent).toMatch(/Baseline\s*90%/)
    expect(container.textContent).toContain('No effect on this measure: Salary.')
    expect(container.textContent).toContain('Not applicable to this measure or plan: Retirement age.')
    expect(container.querySelectorAll('.tn-bar.bad').length).toBe(2)
    expect(container.querySelectorAll('.tn-bar.good').length).toBe(2)
  })

  it('orders each caption left to right to match its bars', () => {
    hook = { result: SUCCESS, loading: false, error: null }
    const { container } = render(tab())
    expect(container.querySelector('.tn-name .s')!.textContent).toBe('5% ↔ 7%')
  })

  it('reverses the axis for earliest age so an earlier age sits on the right, and labels a null', () => {
    hook = {
      loading: false, error: null,
      result: {
        metric: 'earliestAge', baseline: 60, horizonAge: 70, noEffect: [], notApplicable: [],
        rows: [{ id: 'inflation', label: 'Inflation', downLabel: '2%', upLabel: '4%', down: 57, up: null, swing: 14 }],
      },
    }
    const { container } = render(tab())
    const bars = [...container.querySelectorAll<HTMLElement>('.tn-bar')]
    const good = bars.find(b => b.classList.contains('good'))!
    const bad = bars.find(b => b.classList.contains('bad'))!
    expect(parseFloat(good.style.left)).toBeGreaterThan(parseFloat(bad.style.left))
    expect(container.textContent).toContain('Age 57')
    expect(container.textContent).toContain('none by 70')
  })

  it('shows skeleton rows while loading and an alert on error', () => {
    hook = { result: null, loading: true, error: null }
    const first = render(tab())
    expect(first.container.querySelectorAll('.tn-skel').length).toBeGreaterThan(5)
    expect(first.container.textContent).toContain('Running simulations…')
    cleanup()
    hook = { result: null, loading: false, error: 'boom' }
    render(tab())
    expect(screen.getByRole('alert').textContent).toContain('boom')
  })

  it('says so when nothing moves the measure', () => {
    hook = { result: { ...SUCCESS, rows: [], noEffect: ['Salary'] }, loading: false, error: null }
    render(tab())
    expect(screen.getByText(/nothing to rank/)).toBeTruthy()
  })

  it('switches the measure with the pills', () => {
    hook = { result: SUCCESS, loading: false, error: null }
    render(tab())
    expect(asked[asked.length - 1]).toBe('successRate')
    fireEvent.click(screen.getByRole('button', { name: 'Can retire at (85% success)' }))
    expect(asked[asked.length - 1]).toBe('earliestAge')
    expect(screen.getByRole('button', { name: 'Can retire at (85% success)' }).getAttribute('aria-pressed')).toBe('true')
  })

  it('offers only the success rate once person 1 has retired', () => {
    hook = { result: SUCCESS, loading: false, error: null }
    const props: TabProps = { inputs: { ...DEF, p1Age: 66, p1RetireAge: 64 }, update: () => {}, onNav, reset: () => {}, onLaunchWizard: () => {}, loadPreset: () => {} }
    render(<Scenarios {...props} />)
    expect(screen.getByRole('button', { name: 'Plan success rate' })).toBeTruthy()
    expect(screen.queryByRole('button', { name: 'Can retire at (85% success)' })).toBeNull()
    expect(screen.queryByRole('button', { name: 'Portfolio at retirement' })).toBeNull()
    expect(asked.every(m => m === 'successRate')).toBe(true)
  })

  it('opens the owning Inputs section from a row name', () => {
    hook = { result: SUCCESS, loading: false, error: null }
    render(tab())
    fireEvent.click(screen.getByRole('button', { name: 'Annual spending' }))
    expect(onNav).toHaveBeenCalledWith('inputs', 'spending', 'annualSpend')
  })
})
