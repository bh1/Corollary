// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest'
import React from 'react'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { ContribOptimizer } from './tabs/ContribOptimizer'
import { EarlyWithdrawal } from './tabs/EarlyWithdrawal'
import { LifeEvents } from './tabs/LifeEvents'
import { NetWorthWaterfall } from './tabs/NetWorthWaterfall'
import { RothLadder } from './tabs/RothLadder'
import { SequenceRisk } from './tabs/SequenceRisk'
import { SurvivorPlanning } from './tabs/SurvivorPlanning'
import { TaxWithdrawal } from './tabs/TaxWithdrawal'
import { VariableSpend } from './tabs/VariableSpend'
import { withDerivedTaxRates } from './calc/engine'
import { forgetStickyState } from './hooks/useStickyState'
import { BASE } from './calc/__fixtures__/baseInputs'
import type { FireInputs, TabProps } from './types/index'

vi.mock('./components/ChartCanvas', () => ({
  ChartCanvas: ({ ariaLabel }: { ariaLabel?: string }) => <div data-chart={ariaLabel} />,
  chartDefaults: () => ({ plugins: { tooltip: {}, legend: {} }, scales: { x: { ticks: {}, grid: {} }, y: { ticks: {}, grid: {} } } }),
  getCC: () => new Proxy({}, { get: () => '#888888' }),
  makeGradient: () => '#888888',
  prefersReducedMotion: () => true,
}))
class StubWorker { postMessage() {} terminate() {} addEventListener() {} removeEventListener() {} }
vi.stubGlobal('Worker', StubWorker)
vi.stubGlobal('ResizeObserver', class { observe() {} unobserve() {} disconnect() {} })

afterEach(() => { cleanup(); localStorage.clear(); forgetStickyState() })

const plan = (over: Partial<FireInputs> = {}): FireInputs => withDerivedTaxRates({ ...BASE, p1Name: 'Alex', p2Name: 'Jordan', ...over })
const show = (Tab: (p: TabProps) => React.JSX.Element, inputs: FireInputs, onNav: TabProps['onNav'] = () => {}) =>
  render(<Tab inputs={inputs} update={() => {}} onNav={onNav} reset={() => {}} onLaunchWizard={() => {}} loadPreset={() => {}} />)
const region = (name: string) => screen.queryByRole('region', { name })
const text = () => document.body.textContent!

describe('a tab with nothing to show says so in one line', () => {
  it('Contributions without any salary', () => {
    show(ContribOptimizer, plan({ p1Salary: 0, p2Salary: 0 }))
    expect(text()).toContain("This tab doesn't apply to your plan")
    expect(document.querySelector('.kpi')).toBeNull()
    cleanup()
    show(ContribOptimizer, plan({ p1Salary: 0, p2Salary: 50000 }))
    expect(text()).toContain('Alex has no salary')
    expect(document.querySelector('.kpi')).not.toBeNull()
  })

  it('Survivor Planning for one person', () => {
    show(SurvivorPlanning, plan({ p2Enabled: 0 }))
    expect(text()).toContain("This tab doesn't apply to your plan")
  })

  it('Roth Ladder with no conversions has no tiles and no schedule', () => {
    show(RothLadder, plan({ p1RothConvertOn: 0, p2RothConvertOn: 0 }))
    expect(document.querySelector('.kpi')).toBeNull()
    expect(region('Roth conversion schedule table')).toBeNull()
    expect(text()).toContain("Turn on a person's conversions")
  })

  it('Roth Ladder says when the plan also converts IRA money, which its figures leave out', () => {
    show(RothLadder, plan({ p1RothConvertOn: 0, p2RothConvertOn: 0, p1TradIraBalance: 100_000, p1TradIraConvertAmt: 10_000 }))
    expect(text()).toContain('Your plan also converts Traditional IRA money each year')
    cleanup()
    const ladder = { p1RothConvertOn: 1, p1RothConvertStartAge: 62, p1RothConvertEndAge: 67, p1RothConvertAmt: 20_000 } as const
    show(RothLadder, plan(ladder))
    expect(text()).not.toContain('Your plan also converts Traditional IRA money')
    expect(text()).toContain('ages 62–66')
  })
})

describe('tables hold only what the plan has', () => {
  it('Net Worth leaves out an account kind nobody ever has', () => {
    show(NetWorthWaterfall, plan({ p1HsaBalance: 0, p1HSAEmployee: 0, p1HSAEmployer: 0 }))
    const heads = [...region('Year-by-year net worth table')!.querySelectorAll('th')].map(h => h.textContent)
    expect(heads).toContain('Alex Pre-tax')
    expect(heads).not.toContain('Alex HSA')
    expect(heads).toContain('Jordan HSA')
  })

  it('Early Withdrawal compares strategies once a payment is set', () => {
    show(EarlyWithdrawal, plan({ sepp72tEnabled: 0, sepp72tAnnualAmount: 0 }))
    expect(region('Strategy comparison table')).toBeNull()
    cleanup()
    show(EarlyWithdrawal, plan({ sepp72tEnabled: 1, sepp72tStartAge: 50, sepp72tAnnualAmount: 20000 }))
    expect(region('Strategy comparison table')).not.toBeNull()
  })

  it('Life Events lists events in date order, and only debts that are owed', () => {
    show(LifeEvents, plan({
      p1DebtBalance: 9000, p1DebtMonthlyPayment: 300, p1DebtRate: 0, p2DebtBalance: 0, v1LoanBalance: 0, v2LoanBalance: 0,
      lifeExpenses: [{ label: 'Boat', amount: 30000, person: 'p1', age: BASE.p1Age + 12 }, { label: 'Wedding', amount: 12000, person: 'p1', age: BASE.p1Age + 3 }],
      windfalls: [{ label: 'Gift', amount: 5000, person: 'p1', age: BASE.p1Age + 6, taxable: 1 }], longTermCareEvents: [],
    }))
    const names = [...region('Costs, windfalls and care table')!.querySelectorAll('tbody tr')].map(r => r.firstElementChild!.textContent)
    expect(names).toEqual(['Wedding', 'GiftTaxed as ordinary income', 'Boat'])
    expect([...region('Debts table')!.querySelectorAll('tbody tr')].map(r => r.firstElementChild!.textContent)).toEqual(['Alex'])
    const heads = [...region('Debt paydown timeline table')!.querySelectorAll('th')].map(h => h.textContent)
    expect(heads).toEqual(['Year', 'Ages', 'Alex Debt', 'Payments', 'Total debt', 'Life expense'])
  })

  it('Life Events has no debt table for a household that owes nothing', () => {
    show(LifeEvents, plan({ p1DebtBalance: 0, p2DebtBalance: 0, v1LoanBalance: 0, v2LoanBalance: 0, lifeExpenses: [], windfalls: [], longTermCareEvents: [] }))
    expect(region('Debts table')).toBeNull()
    expect(region('Debt paydown timeline table')).toBeNull()
    expect(text()).toContain('None in the plan.')
  })

  it('Variable Spending shows the years the rule acts, and every year on request', () => {
    show(VariableSpend, plan({ spendRule: 'guytonKlinger' }))
    const count = () => region('Guardrail bands table')?.querySelectorAll('tbody tr').length ?? 0
    const acting = count()
    fireEvent.click(screen.getByRole('button', { name: /^Show all \d+ years/ }))
    expect(count()).toBeGreaterThan(acting)
    const changed = [...region('Guardrail bands table')!.querySelectorAll('tbody tr')].filter(r => !/No change|At the/.test(r.textContent!))
    expect(changed).toHaveLength(acting)
  })
})

describe('Variable Spending at the limits of the guardrail rule', () => {
  const signals = () => [...region('Guardrail bands table')!.querySelectorAll('tbody tr')].map(r => ({ signal: r.children[4].textContent!, color: (r.children[4] as HTMLElement).style.color, spend: r.children[5].textContent! }))
  const SOLO: Partial<FireInputs> = { p2Enabled: 0, homeEnabled: 0, p1Age: 60, p1RetireAge: 60, p1BirthYear: 1966, p1SS: 0, spendRule: 'guytonKlinger', p1Trad401kBalance: 2_000_000 }
  it.each([
    ['cap', { annualSpend: 40_000, returnRetire: 0.1 }, 'RAISE +10%', 'RAISE +2.5%', 'At the 150% cap'],
    ['floor', { annualSpend: 160_000, p1LifeExp: 70 }, 'CUT −10%', 'CUT −7.4%', 'At the 75% floor'],
  ] as const)('one short step to the %s, then it says so, without counting those years as changes', (_, over, full, short, pinned) => {
    show(VariableSpend, plan({ ...SOLO, ...over }))
    const acting = signals()
    expect(acting.map(r => r.signal)).toEqual([...acting.slice(1).map(() => full), short])
    expect(new Set(acting.map(r => r.spend)).size).toBe(acting.length)
    expect(text()).toMatch(new RegExp(`The ${acting.length} of \\d+ years the rule changes spending`))
    fireEvent.click(screen.getByRole('button', { name: /^Show all \d+ years/ }))
    const atLimit = signals().filter(r => r.signal === pinned)
    expect(atLimit.length).toBeGreaterThan(0)
    expect(new Set(atLimit.map(r => r.color))).toEqual(new Set(['var(--text3)']))
  })

  it('says the portfolio is empty once the money runs out, with no rate and no raise', () => {
    show(VariableSpend, plan({ ...SOLO, annualSpend: 160_000, p1LifeExp: 90 }))
    fireEvent.click(screen.getByRole('button', { name: /^Show all \d+ years/ }))
    const rows = [...region('Guardrail bands table')!.querySelectorAll('tbody tr')].map(r => [...r.children].map(c => c.textContent))
    const empty = rows.filter(r => r[2] === '$0')
    expect(empty.length).toBeGreaterThan(5)
    expect(new Set(empty.map(r => `${r[3]} ${r[4]}`))).toEqual(new Set(['— Portfolio is empty']))
    expect(rows.some(r => r[4]!.startsWith('RAISE'))).toBe(false)
  })
})

describe('results come before the detail', () => {
  it('Withdrawal Sequencing puts the comparison above the chart and links to the Projection', () => {
    const onNav = vi.fn()
    show(TaxWithdrawal, plan(), onNav)
    expect(text().indexOf('Compare withdrawal orders')).toBeLessThan(text().indexOf('Annual tax breakdown'))
    fireEvent.click(screen.getByRole('button', { name: /in the Projection/ }))
    expect(onNav).toHaveBeenCalledWith('projection')
  })

  it('Sequence Risk opens on the simulation and names each market above its chart', () => {
    show(SequenceRisk, plan())
    expect(text().indexOf('Simulated markets')).toBeLessThan(text().indexOf('in four markets'))
    expect(text()).toMatch(/Bad sequence −10% for 3 years, then the base return · Conservative \+1%, mostly bonds · Optimistic \+5%, mostly stocks/)
  })
})
