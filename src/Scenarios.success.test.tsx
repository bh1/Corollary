// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest'
import React from 'react'
import { cleanup, render } from '@testing-library/react'
import { Scenarios } from './tabs/Scenarios'
import { BASE } from './calc/__fixtures__/baseInputs'
import { setReturnModel } from './state/returnModel'
import type { MonteCarloMode, TabProps } from './types/index'

const RATES: Record<MonteCarloMode, number[] | null> = { normal: [0.31, 0.72, 0.86, 0.91, 0.97], historicalBlock: null }
vi.mock('./hooks/useRetireAgeRatesWorker', () => ({
  useRetireAgeRatesWorker: (_i: unknown, _ages: unknown, enabled: boolean, mode: MonteCarloMode = 'normal') =>
    enabled ? { rates: RATES[mode], loading: RATES[mode] === null, error: null } : { rates: null, loading: false, error: null },
}))
vi.mock('./tabs/scenarios/SensitivityTornado', () => ({ SensitivityTornado: () => null }))
vi.mock('./components/ChartCanvas', () => ({ ChartCanvas: () => null, chartDefaults: () => ({ plugins: { tooltip: {} }, scales: {} }), getCC: () => ({}) }))

const noop = () => {}
const props: TabProps = { inputs: BASE, update: noop, onNav: noop, reset: noop, onLaunchWizard: noop, loadPreset: noop }

afterEach(() => { cleanup(); setReturnModel('assumed') })

const heads = (c: HTMLElement) => [...c.querySelectorAll('thead th')].map(h => h.textContent)
const column = (c: HTMLElement, i: number) => [...c.querySelectorAll('tbody tr')].map(r => r.children[i] as HTMLElement)

describe('What-If: success beside each retirement age', () => {
  it('is the first result, on the one success colour scale', () => {
    const { container } = render(<Scenarios {...props} />)
    expect(heads(container)[1]).toBe('Plan success rate')
    const cells = column(container, 1)
    expect(cells.map(c => c.textContent)).toEqual(['31%', '72%', '86%', '91%', '97%'])
    expect(cells.map(c => c.style.color)).toEqual(['var(--red)', 'var(--amber)', 'var(--green)', 'var(--green)', 'var(--green)'])
  })

  it('shows a column per return model with Show both, and says when one is still running', () => {
    setReturnModel('both')
    const { container } = render(<Scenarios {...props} />)
    expect(heads(container).slice(1, 3)).toEqual(['Plan success rate, assumed', 'Plan success rate, historical'])
    expect(new Set(column(container, 2).map(c => c.textContent))).toEqual(new Set(['Calculating…']))
  })
})
