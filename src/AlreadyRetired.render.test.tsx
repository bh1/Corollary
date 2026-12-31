// @vitest-environment jsdom
import { describe, it, expect, afterEach, beforeEach, vi } from 'vitest'
import React from 'react'
import { render, cleanup, fireEvent, screen } from '@testing-library/react'
import { SequenceRisk } from './tabs/SequenceRisk'
import { SurvivorPlanning } from './tabs/SurvivorPlanning'
import { CashFlow } from './tabs/CashFlow'
import { FireSummary } from './tabs/FireSummary'
import { CoastFire } from './tabs/CoastFire'
import { TaxWithdrawal } from './tabs/TaxWithdrawal'
import { buildPlanReport } from './report/buildPlanReport'
import { calcProjection } from './calc/engine'
import { monteCarloRows } from './calc/montecarlo'
import { calcEffectiveTaxRate } from './calc/tax'
import { deriveAges } from './state/store'
import { DEF, AVERAGE_COUPLE_PRESET } from './state/defaults'
import type { FireInputs, TabProps } from './types/index'

const hoisted = vi.hoisted(() => ({ labels: [] as unknown[][] }))

// The mock builds each chart's config so a test can read what the tab would plot.
vi.mock('./components/ChartCanvas', () => ({
  ChartCanvas: ({ buildConfig }: { buildConfig: (c: HTMLCanvasElement) => { data?: { labels?: unknown[] } } }) => {
    hoisted.labels.push(buildConfig(document.createElement('canvas')).data?.labels ?? [])
    return null
  },
  chartDefaults: () => ({ plugins: { tooltip: {}, legend: {} }, scales: { x: { ticks: {}, grid: {} }, y: { ticks: {}, grid: {} } } }),
  getCC: () => new Proxy({}, { get: () => '#888888' }),
}))

class StubWorker {
  onmessage: ((e: MessageEvent) => void) | null = null
  onerror: ((e: ErrorEvent) => void) | null = null
  postMessage() {}
  terminate() {}
  addEventListener() {}
  removeEventListener() {}
}
vi.stubGlobal('Worker', StubWorker)
vi.stubGlobal('ResizeObserver', class { observe() {} unobserve() {} disconnect() {} })
Element.prototype.scrollTo = () => {}

afterEach(cleanup)
beforeEach(() => { hoisted.labels.length = 0 })

const retired = (() => {
  const base = deriveAges({
    ...DEF, ...AVERAGE_COUPLE_PRESET,
    p1Age: 66, p1BirthYear: new Date().getFullYear() - 66, p1RetireAge: 62,
    p2Age: 64, p2BirthYear: new Date().getFullYear() - 64, p2RetireAge: 62,
    p1Salary: 0, p2Salary: 0, p1Trad401kBalance: 1_500_000, p1TaxableBalance: 500_000,
  })
  return { ...base, effectiveTaxRate: calcEffectiveTaxRate(base) } as FireInputs
})()

const noop = () => {}
const props: TabProps = { inputs: retired, update: noop, onNav: noop, reset: noop, onLaunchWizard: noop, loadPreset: noop }

describe('tabs that start at the retirement row, for an already-retired household', () => {
  const proj = calcProjection(retired)

  it('the fixture really is already retired', () => {
    expect(proj[0].p1age).toBeGreaterThan(retired.p1RetireAge)
  })

  it('Sequence Risk plots the years ahead from today instead of an empty chart', () => {
    render(<SequenceRisk {...props} />)
    const plotted = hoisted.labels.find((l) => l.length > 0)
    expect(plotted?.[0]).toBe(proj[0].p1age)
    expect(plotted).toEqual(monteCarloRows(retired)!.map(r => r.p1age))
  })

  it('Survivor Planning plots the survivor scenarios from today instead of an empty chart', () => {
    render(<SurvivorPlanning {...props} />)
    const plotted = hoisted.labels.find((l) => l.length > 0)
    expect(plotted?.[0]).toBe(proj[0].p1age)
    expect(plotted!.length).toBeGreaterThan(1)
  })

  it('Survivor Planning labels the balance with the survivor\'s real age when the plan ends before 90', () => {
    const { container } = render(<SurvivorPlanning {...props} inputs={{ ...retired, p1LifeExp: 85, p2LifeExp: 83 }} />)
    expect(container.textContent).toContain(`Portfolio at ${retired.p2Name} age 83`)
    expect(container.textContent).toContain(`Portfolio at ${retired.p1Name} age 85`)
    expect(container.textContent).not.toContain('age 90')
    cleanup()
    const full = render(<SurvivorPlanning {...props} inputs={{ ...retired, p1LifeExp: 95, p2LifeExp: 95 }} />)
    expect(full.container.textContent).toContain(`Portfolio at ${retired.p2Name} age 90`)
  })

  it('Survivor Planning starts at today for a retired household and takes a later age of death', () => {
    const insured: FireInputs = { ...retired, p1Name: 'Ana', p2Name: 'Ben', p1LifeInsEnabled: 1, p1LifeInsuranceBenefit: 250_000, p1LifeInsEndAge: 70 }
    const { container } = render(<SurvivorPlanning {...props} inputs={insured} />)
    const age = () => screen.getByLabelText(/Ana's age at death/) as HTMLInputElement
    const type = (v: string) => { fireEvent.focus(age()); fireEvent.change(age(), { target: { value: v } }); fireEvent.blur(age()) }
    expect(age().value).toBe('66')
    expect(container.textContent).toContain('Life insurance payout$250,000')
    type('72')
    expect(container.textContent).toContain('If Ana passes at age 72')
    expect(container.textContent).toContain('None, cover ended at 70')
    type('12')
    expect(age().value).toBe('66')
    expect(container.textContent).toContain('Held to 66')
    type('')
    expect(age().value).toBe('66')
    expect(container.textContent).not.toContain('Held to 66')
  })

  it('Survivor Planning shows a draw after pay for a death in the working years', () => {
    const working = { ...retired, p1Name: 'Ana', p1Age: 40, p1BirthYear: retired.p1BirthYear + 26, p2Age: 38, p2BirthYear: retired.p2BirthYear + 26, p2Salary: 80_000 }
    const { container } = render(<SurvivorPlanning {...props} inputs={working} />)
    const age = screen.getByLabelText(/Ana's age at death/) as HTMLInputElement
    expect(age.value).toBe('62')
    expect(container.textContent).toContain('If Ana passes at retirement')
    expect(container.textContent).not.toContain('after pay')
    fireEvent.focus(age); fireEvent.change(age, { target: { value: '45' } }); fireEvent.blur(age)
    expect(container.textContent).toContain('Year-1 survivor draw, after pay')
    const plotted = hoisted.labels.filter((l) => l.length > 0).pop()
    expect(plotted?.[0]).toBe(45)
  })

  it('Cash Flow counts no self-employment profit or tax on it after retirement', () => {
    expect(retired.p2NetSEEarnings).toBeGreaterThan(0)
    expect(retired.effectiveTaxRate).toBe(0)
    const { container } = render(<CashFlow {...props} />)
    expect(container.textContent).not.toMatch(/Estimated taxes|Gross income|25\.0%/)
  })

  it('FIRE Summary speaks of today, with no CoastFIRE and nothing "at retirement"', () => {
    const { container } = render(<FireSummary {...props} />)
    expect(container.textContent).toContain('Portfolio today')
    expect(container.textContent).not.toMatch(/coast|at retirement|at Morgan retirement/i)
  })

  it('FIRE Summary and the Plan Summary price healthcare at today\'s age, not the age each person retired', () => {
    const I = { ...retired, p1Name: 'Ana', p2Name: 'Ben', p1HCCost: 9100, p2HCCost: 8200, p1MedicareCost: 3300, p2MedicareCost: 3400 }
    const { container } = render(<FireSummary {...props} inputs={I} />)
    expect(container.textContent).toContain('Ana healthcare$3,300')
    expect(container.textContent).toContain('Ben healthcare$8,200')
    const income = buildPlanReport(I, { mc: null, earliestFire: null }).income
    expect(income.find(r => r.label === 'Ana healthcare')?.value).toBe('$3,300')
    expect(income.find(r => r.label === 'Ben healthcare')?.value).toBe('$8,200')
  })

  it('Withdrawal Sequencing gives the yearly need after Social Security no verdict colour, and leaves the year table to the Projection', () => {
    const { container } = render(<TaxWithdrawal {...props} />)
    const need = [...container.querySelectorAll('.kpi')].find(k => k.textContent?.includes('Yearly need after Social Security'))
    expect(need).toBeDefined()
    expect(need!.innerHTML).not.toContain('green')
    expect(container.querySelector('[aria-label*="Year-by-year"]')).toBeNull()
    expect(container.textContent).toContain('See each year of retirement in the Projection')
  })

  it('CoastFIRE says there is nothing left to coast to', () => {
    const { container } = render(<CoastFire {...props} />)
    expect(container.textContent).toContain('has already retired')
    expect(container.textContent).not.toMatch(/Still accumulating|Need \$/)
  })
})
