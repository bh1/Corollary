// @vitest-environment jsdom
import { describe, it, expect, afterEach, beforeEach, vi } from 'vitest'
import React from 'react'
import { render, cleanup } from '@testing-library/react'
import { SequenceRisk } from './tabs/SequenceRisk'
import { Dashboard } from './tabs/Dashboard'
import { FireSummary } from './tabs/FireSummary'
import { NetWorthWaterfall } from './tabs/NetWorthWaterfall'
import { calcMonteCarlo, calcNetWorth, calcProjection, realRet } from './calc/engine'
import { monteCarloRows } from './calc/montecarlo'
import { calcEffectiveTaxRate } from './calc/tax'
import { deriveAges } from './state/store'
import { DEF, AVERAGE_COUPLE_PRESET } from './state/defaults'
import { fmtApprox, fmtK, fmtPct } from './format/index'
import type { FireInputs, MonteCarloMode, MonteCarloResult, TabProps } from './types/index'

interface Dataset { label: string; data: (number | null)[] }
interface Plotted { ariaLabel?: string; labels: number[]; datasets: Dataset[] }

const hoisted = vi.hoisted(() => ({ charts: [] as unknown[], mc: new WeakMap<object, unknown>() }))

vi.mock('./components/ChartCanvas', () => ({
  ChartCanvas: ({ buildConfig, ariaLabel }: { buildConfig: (c: HTMLCanvasElement) => { data: object }; ariaLabel?: string }) => {
    hoisted.charts.push({ ariaLabel, ...buildConfig(document.createElement('canvas')).data })
    return null
  },
  chartDefaults: () => ({ plugins: { tooltip: {}, legend: {} }, scales: { x: { ticks: {}, grid: {} }, y: { ticks: {}, grid: {} } } }),
  getCC: () => new Proxy({}, { get: () => '#888888' }),
  makeGradient: () => '#888888',
  prefersReducedMotion: () => true,
}))

const simulate = (I: FireInputs, mode: MonteCarloMode = 'normal'): MonteCarloResult | null => {
  if (!hoisted.mc.has(I)) hoisted.mc.set(I, calcMonteCarlo(I, 200, undefined, mode))
  return hoisted.mc.get(I) as MonteCarloResult | null
}
vi.mock('./hooks/useMonteCarloWorker', () => ({
  useMonteCarloWorker: (I: FireInputs) => ({ result: simulate(I), loading: false, error: null }),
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
beforeEach(() => { hoisted.charts.length = 0 })

const cy = new Date().getFullYear()
const plan = (overrides: Partial<FireInputs>): FireInputs => {
  const base = deriveAges({ ...DEF, ...overrides })
  return { ...base, effectiveTaxRate: calcEffectiveTaxRate(base) } as FireInputs
}
const noop = () => {}
const propsFor = (inputs: FireInputs): TabProps => ({ inputs, update: noop, onNav: noop, reset: noop, onLaunchWizard: noop, loadPreset: noop })
const chart = (name: RegExp): Plotted => {
  const found = (hoisted.charts as Plotted[]).find(c => name.test(c.ariaLabel ?? ''))
  if (!found) throw new Error(`no chart matching ${name}`)
  return found
}
const series = (c: Plotted, label: string): Dataset => {
  const found = c.datasets.find(d => d.label === label)
  if (!found) throw new Error(`no "${label}" series in ${c.datasets.map(d => d.label).join(', ')}`)
  return found
}
const kpi = (container: HTMLElement, label: string): string => {
  const el = [...container.querySelectorAll('.kl')].find(k => k.textContent?.startsWith(label))
  if (!el) throw new Error(`no "${label}" KPI`)
  return el.parentElement!.textContent!
}

const COUPLE: Partial<FireInputs> = {
  p1Name: 'Alex', p1BirthYear: cy - 60, p1RetireAge: 67, p1LifeExp: 90, p1SSAge: 67, p1SS: 45000,
  p2Name: 'Sam', p2BirthYear: cy - 60, p2RetireAge: 67, p2LifeExp: 90, p2SSAge: 67, p2SS: 45000, p2Enabled: 1,
  p1RothIraBalance: 400000, annualSpend: 40000, currentAnnualSpend: 40000,
}

describe('Sequence Risk scenarios', () => {
  it('follow the projection on the base path, saving what income leaves over', () => {
    const I = plan(COUPLE)
    const rows = monteCarloRows(I)!
    expect(rows.slice(1).every(r => r.netDraw === 0)).toBe(true)

    const { container } = render(<SequenceRisk {...propsFor(I)} />)
    const base = series(chart(/four sequence-of-returns/), 'Base').data
    const expected = rows[rows.length - 1].combined
    expect(expected).toBeGreaterThan(rows[0].combined * (1 + realRet(I, 'retire')) ** (rows.length - 1))
    base.forEach((v, i) => expect(Math.abs(Number(v) - rows[i].combined)).toBeLessThan(10))
    expect(kpi(container, 'Base, Alex age 90')).toContain(fmtK(expected))
  })

  it('run until the younger partner reaches life expectancy, like the simulation', () => {
    const I = plan({ ...COUPLE, p2BirthYear: cy - 50, p2RetireAge: 57 })
    const rows = monteCarloRows(I)!
    expect(rows[rows.length - 1].p2age).toBe(90)

    const { container } = render(<SequenceRisk {...propsFor(I)} />)
    expect(chart(/four sequence-of-returns/).labels).toEqual(rows.map(r => r.p1age))
    expect(chart(/portfolio outcomes across simulated markets/).labels).toEqual(rows.map(r => r.p1age))
    for (const label of ['Base', 'Bad sequence', 'Middle result', 'Bad markets', 'Good markets']) kpi(container, `${label}, Sam age 90`)
    expect(container.textContent).not.toContain('age 100')
    expect(container.textContent).not.toContain('year 35')
  })
})

describe('Sequence Risk cards', () => {
  it('give a plain age on a solo plan', () => {
    const { container } = render(<SequenceRisk {...propsFor(plan({ ...COUPLE, p2Enabled: 0, filingStatus: 'single' }))} />)
    for (const label of ['Base', 'Bad sequence', 'Middle result']) kpi(container, `${label}, age 90`)
  })

  it('leave out year 10 when the window is shorter, instead of showing an empty portfolio', () => {
    const late = plan({ ...COUPLE, p1BirthYear: cy - 84, p1RetireAge: 65, p2Enabled: 0, filingStatus: 'single' })
    expect(monteCarloRows(late)!.length).toBeLessThan(11)
    const { container } = render(<SequenceRisk {...propsFor(late)} />)
    expect(container.textContent).not.toContain('year 10')
    kpi(container, 'Base, age 90')
    cleanup()
    expect(render(<SequenceRisk {...propsFor(plan(COUPLE))} />).container.textContent).toContain('Base, year 10')
  })
})

describe('Dashboard growth chart', () => {
  it.each([50, 51])('plots each simulated percentile at its own age (retiring at %i)', p1RetireAge => {
    const I = plan({ ...AVERAGE_COUPLE_PRESET, p1BirthYear: cy - 40, p1RetireAge })
    const mc = simulate(I)!
    render(<Dashboard {...propsFor(I)} />)
    const c = chart(/Portfolio growth over time/)
    for (const [label, band] of [['Simulated, 25th percentile', mc.bands.p25], ['Simulated, 75th percentile', mc.bands.p75]] as const) {
      const byAge = new Map(mc.rows.map((r, i) => [r.p1age, band[i]]))
      expect(series(c, label).data).toEqual(c.labels.map(age => byAge.get(age) ?? null))
    }
  })
})

describe('Net Worth chart', () => {
  it('segments add up to net worth in every plotted year', () => {
    const I = plan({
      ...AVERAGE_COUPLE_PRESET, p1BirthYear: cy - 40, p1HsaBalance: 30000, p2HsaBalance: 20000,
      p1CashBalance: 25000, p1DebtBalance: 40000, p1DebtRate: 0.06, p1DebtMonthlyPayment: 500,
    })
    const plotted = calcProjection(I).filter((_, i) => i % 2 === 0)
    expect(plotted[0].totalDebt).toBeGreaterThan(0)

    render(<NetWorthWaterfall {...propsFor(I)} />)
    const c = chart(/Net worth over time/)
    expect(series(c, 'HSA').data[0]).toBe(50000)
    expect(series(c, 'Other debts').data[0]).toBe(-plotted[0].totalDebt)
    // Every row field is rounded to the dollar on its own, so the segments can miss the total by a few.
    plotted.forEach((row, i) => {
      const total = c.datasets.reduce((s, d) => s + (d.data[i] ?? 0), 0)
      expect(Math.abs(total - calcNetWorth(row)), `age ${row.p1age}`).toBeLessThan(10)
    })
  })

  it('leaves both series out for a household with no HSA and no debts', () => {
    render(<NetWorthWaterfall {...propsFor(plan({ p1BirthYear: cy - 40, p1RothIraBalance: 100000 }))} />)
    const labels = chart(/Net worth over time/).datasets.map(d => d.label)
    expect(labels).not.toContain('HSA')
    expect(labels).not.toContain('Other debts')
  })
})

describe('Net Worth table', () => {
  const tableOf = (I: FireInputs) => {
    const { container } = render(<NetWorthWaterfall {...propsFor(I)} />)
    const table = container.querySelector('[aria-label="Year-by-year net worth table"] table')!
    const heads = [...table.querySelectorAll('th')].map(th => th.textContent!)
    const body = [...table.querySelectorAll('tbody tr')].map(tr => [...tr.children].map(td => td.textContent!))
    return { container, heads, cell: (row: number, head: string) => body[row][heads.indexOf(head)] }
  }

  it('ends each row in the same net worth as the chart and the headline, with a column for every part', () => {
    const I = plan({
      ...AVERAGE_COUPLE_PRESET, p1BirthYear: cy - 40, p1CashBalance: 25000,
      p1DebtBalance: 40000, p1DebtRate: 0.06, p1DebtMonthlyPayment: 500,
    })
    const rows = calcProjection(I)
    const { container, heads, cell } = tableOf(I)
    expect(rows[0].totalDebt).toBeGreaterThan(0)
    expect(rows[0].homeEquity + rows[0].p1InheritedIraBalance!).toBeGreaterThan(0)
    rows.forEach((r, i) => expect(cell(i, 'Net worth'), `year ${r.year}`).toBe(fmtK(calcNetWorth(r))))
    expect(kpi(container, 'Total net worth today')).toContain(cell(0, 'Net worth'))
    expect(cell(1, 'YoY Change').replace('+', '')).toBe(fmtK(calcNetWorth(rows[1]) - calcNetWorth(rows[0])))
    expect(cell(0, 'Other Debts')).toBe(`−${fmtK(rows[0].totalDebt)}`)
    expect(cell(0, 'HH Cash')).toBe(fmtK(rows[0].p1Cash + rows[0].p2Cash))
    expect(cell(0, 'Inherited IRAs')).toBe(fmtK(rows[0].p1InheritedIraBalance! + rows[0].p2InheritedIraBalance!))
    expect(heads).not.toContain('Combined')
  })

  it('leaves out the columns a household has nothing in', () => {
    const { heads } = tableOf(plan({ p1BirthYear: cy - 40, p1RothIraBalance: 100000 }))
    for (const h of ['HH Cash', 'Inherited IRAs', 'Home Equity', 'Vehicle Debt', 'Other Debts']) expect(heads).not.toContain(h)
  })
})

describe('One more year of work', () => {
  const I = plan({
    p1Name: 'Alex', p1BirthYear: cy - 45, p1RetireAge: 60, p2Enabled: 0,
    p1Trad401kBalance: 1_000_000, returnAccum: 0.07, inflation: 0.03, annualSpend: 40000, currentAnnualSpend: 40000,
  })

  it('grows at the return after inflation, on FIRE Summary and in its tooltip', () => {
    const { container } = render(<FireSummary {...propsFor(I)} />)
    const growth = 1_000_000 * (1.07 / 1.03 - 1)
    expect(Math.round(growth)).toBe(38835)
    expect(container.textContent).toContain(`${fmtApprox(growth)} of growth`)
    const tips = [...container.querySelectorAll('.tooltip-ic')].map(t => t.getAttribute('aria-label') ?? '')
    expect(tips.some(t => t.includes(`${fmtK(growth)} portfolio growth (${fmtPct(realRet(I, 'accum'))}`))).toBe(true)
  })
})
