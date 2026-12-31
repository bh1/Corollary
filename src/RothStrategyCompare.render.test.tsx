// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import React from 'react'
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { BASE } from './calc/__fixtures__/baseInputs'
import { withDerivedTaxRates } from './calc/engine'
import { StrategyCompare } from './tabs/roth/StrategyCompare'
import { DrawOrderCompare } from './tabs/strategy/DrawOrderCompare'
import { useInputsStore } from './state/store'
import type { FireInputs } from './types/index'

const sim = vi.hoisted(() => ({ state: { result: { successRate: 0.9 } as unknown, loading: false, error: null as string | null }, inputs: [] as unknown[] }))
vi.mock('./hooks/useMonteCarloWorker', () => ({
  useMonteCarloWorker: (inputs: unknown) => { sim.inputs.push(inputs); return sim.state },
}))

const applyMany = vi.fn()
afterEach(cleanup)
beforeEach(() => {
  applyMany.mockClear()
  useInputsStore.setState({ applyMany })
  sim.state = { result: { successRate: 0.9 }, loading: false, error: null }
  sim.inputs.length = 0
})

const PLAN: FireInputs = withDerivedTaxRates({
  ...BASE,
  filingStatus: 'mfj', p2Enabled: 1, p1Age: 50, p2Age: 40, p1Name: 'Morgan', p2Name: 'Casey',
  taxBracketsMFJ: [25_000, 100_000, 200_000, 400_000, 500_000, 750_000], stdDeductionMFJ: 30_000,
  p1Trad401kBalance: 800_000, p2Trad401kBalance: 0, p1TradIraBalance: 0, p2TradIraBalance: 0,
  p1RothConvertOn: 1 as const, p1RothConvertStartAge: 56, p1RothConvertEndAge: 64, p1RothConvertAmt: 30_000, rothConvertFillTarget: 0,
  benchmarkPremium: 0, p1RetireAge: 56, p2RetireAge: 46,
})

const card = () => screen.getByText(/Compare conversion strategies/).closest('.card') as HTMLElement

describe('the Roth strategy comparison card', () => {
  it('lists the plan first, then the baseline and the three brackets, with Use this on every row but the plan', () => {
    render(<StrategyCompare inputs={PLAN} />)
    const rows = within(card()).getAllByRole('row').slice(1)
    expect(rows).toHaveLength(6)
    expect(rows[0]!.textContent).toContain('Your plan')
    expect(rows[0]!.textContent).toContain('Fixed $30,000 / yr')
    expect(rows.map(r => r.querySelector('td')!.textContent)).toEqual([
      expect.stringContaining('Fixed $30,000 / yr'), expect.stringContaining('No conversions'), expect.stringContaining('Fill the 12% bracket'),
      expect.stringContaining('Fill the 22% bracket'), expect.stringContaining('Fill the 24% bracket'),
      expect.stringContaining('under the first IRMAA tier'),
    ])
    expect(within(card()).getAllByRole('button', { name: 'Use this' })).toHaveLength(5)
    expect(screen.getByText(/same windows as your plan: Morgan ages 56–63/)).toBeTruthy()
  })

  it('fills the success column one strategy at a time until every row has a rate', () => {
    render(<StrategyCompare inputs={PLAN} />)
    const cells = within(card()).getAllByRole('row').slice(1).map(r => r.querySelectorAll('td')[4]!.textContent)
    expect(cells).toEqual(['90.0%', '90.0%', '90.0%', '90.0%', '90.0%', '90.0%'])
    expect(card().textContent).not.toContain('waiting')
    expect(card().textContent).not.toContain('running')
  })

  it('shows running and waiting while the simulation has not finished, and n/a when it fails', () => {
    sim.state = { result: null, loading: true, error: null }
    const { unmount } = render(<StrategyCompare inputs={PLAN} />)
    const col = () => within(card()).getAllByRole('row').slice(1).map(r => r.querySelectorAll('td')[4]!.textContent)
    expect(col()).toEqual(['running…', 'waiting', 'waiting', 'waiting', 'waiting', 'waiting'])
    unmount()
    sim.state = { result: null, loading: false, error: 'boom' }
    render(<StrategyCompare inputs={PLAN} />)
    expect(col()).toEqual(['n/a', 'n/a', 'n/a', 'n/a', 'n/a', 'n/a'])
  })

  it('asks before changing the plan, names both inputs, and writes exactly them on Apply', () => {
    render(<StrategyCompare inputs={PLAN} />)
    fireEvent.click(within(card()).getAllByRole('button', { name: 'Use this' })[1]!)
    expect(applyMany).not.toHaveBeenCalled()
    const dialog = screen.getByRole('alertdialog')
    expect(dialog.textContent).toContain('Fill the 12% bracket')
    expect(dialog.textContent).toContain('a fill target of $130,000 and no fixed yearly amount')
    expect(dialog.textContent).toContain('It replaces fixed $30,000 / yr')
    fireEvent.click(within(dialog).getByRole('button', { name: 'Apply to plan' }))
    expect(applyMany.mock.calls).toEqual([[{ rothMode: 'fill', rothConvertFillTarget: 130_000, rothConvertIrmaaCap: 0 }, 'Strategy “Fill the 12% bracket” applied']])
    expect(screen.queryByRole('alertdialog')).toBeNull()
    expect(screen.getByRole('status').textContent).toContain('Fill the 12% bracket')
  })

  it('applies the IRMAA strategy by also turning the cap on', () => {
    render(<StrategyCompare inputs={PLAN} />)
    const buttons = within(card()).getAllByRole('button', { name: 'Use this' })
    fireEvent.click(buttons[buttons.length - 1]!)
    expect(screen.getByRole('alertdialog').textContent).toContain('with each year kept under the first IRMAA tier')
    fireEvent.click(screen.getByRole('button', { name: 'Apply to plan' }))
    expect(applyMany.mock.calls[0]![0]).toEqual({ rothMode: 'fill', rothConvertFillTarget: 430_000, rothConvertIrmaaCap: 1 })
  })

  it('leaves the plan alone on Cancel, and switches conversions off for the baseline', () => {
    render(<StrategyCompare inputs={PLAN} />)
    fireEvent.click(within(card()).getAllByRole('button', { name: 'Use this' })[0]!)
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }))
    expect(applyMany).not.toHaveBeenCalled()
    fireEvent.click(within(card()).getAllByRole('button', { name: 'Use this' })[0]!)
    expect(screen.getByRole('alertdialog').textContent).toContain('no conversions (everyone\'s conversions switched off; the amounts you typed are kept)')
    fireEvent.click(screen.getByRole('button', { name: 'Apply to plan' }))
    expect(applyMany.mock.calls[0]![0]).toEqual({ p1RothConvertOn: 0, p2RothConvertOn: 0 })
  })

  it('moves after-tax wealth with the heirs\' tax rate', () => {
    const rich = withDerivedTaxRates({ ...PLAN, p1Trad401kBalance: 3_000_000, annualSpend: 40_000, currentAnnualSpend: 40_000, p1Salary: 0, p2Salary: 0 })
    render(<StrategyCompare inputs={rich} />)
    const wealth = () => within(card()).getAllByRole('row').slice(1).map(r => r.querySelectorAll('td')[3]!.textContent)
    const at22 = wealth()
    fireEvent.change(screen.getByLabelText(/Heirs’ tax rate/), { target: { value: '0' } })
    const at0 = wealth()
    expect(at0).not.toEqual(at22)
    expect(screen.getByText('0%')).toBeTruthy()
  })

  it('says what is missing instead of a table when there is no window or no pre-tax money', () => {
    const { unmount } = render(<StrategyCompare inputs={{ ...PLAN, p1RothConvertEndAge: 0 }} />)
    expect(card().textContent).toContain('Turn on a person\'s conversions and set their window (start and end age) in Inputs →')
    expect(within(card()).queryByRole('table')).toBeNull()
    unmount()
    render(<StrategyCompare inputs={{ ...PLAN, p1Trad401kBalance: 0 }} />)
    expect(card().textContent).toContain('Nothing to convert: no one converting has a pre-tax 401(k) balance today')
    expect(card().textContent).toContain('Inputs →')
  })

  it('runs the simulation on each strategy\'s own inputs, not the live plan\'s', () => {
    render(<StrategyCompare inputs={PLAN} />)
    const fills = new Set((sim.inputs as FireInputs[]).map(i => i.rothConvertFillTarget))
    expect(fills.has(130_000)).toBe(true)
    expect(fills.has(230_000)).toBe(true)
    expect(fills.has(430_000)).toBe(true)
  })
})

describe('the withdrawal order comparison card', () => {
  it('lists the plan and the other orders, adds penalties to the tax column, and applies both order inputs', () => {
    render(<DrawOrderCompare inputs={{ ...PLAN, benchmarkPremium: 20_000 }} />)
    expect(screen.getByText(/Compare withdrawal orders/)).toBeTruthy()
    const c = screen.getByText(/Compare withdrawal orders/).closest('.card') as HTMLElement
    expect(within(c).getByText(/Tax \+ penalties/)).toBeTruthy()
    const rows = within(c).getAllByRole('row').slice(1).map(r => r.querySelector('td')!.textContent)
    expect(rows).toEqual([
      expect.stringContaining('Standard order (taxable first)'), expect.stringContaining('ACA years: Roth first'),
      expect.stringContaining('ACA years: taxable, then Roth'), expect.stringContaining('Pre-tax accounts first'),
    ])
    const buttons = within(c).getAllByRole('button', { name: 'Use this' })
    fireEvent.click(buttons[buttons.length - 1]!)
    fireEvent.click(screen.getByRole('button', { name: 'Apply to plan' }))
    expect(applyMany.mock.calls[0]![0]).toEqual({ acaTaxFreeFirst: 0, retirementPretaxFirst: 1 })
  })

  it('says there is nothing to compare when the plan never holds pre-tax money', () => {
    render(<DrawOrderCompare inputs={{ ...PLAN, p1Trad401kBalance: 0, p1TradIraBalance: 0, p1Salary: 0, p2Salary: 0 }} />)
    expect(screen.getByText(/Nothing to compare: the plan holds no pre-tax money/)).toBeTruthy()
  })
})
