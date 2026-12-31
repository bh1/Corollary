// @vitest-environment jsdom
import { describe, it, expect, afterEach, beforeEach, vi } from 'vitest'
import React from 'react'
import { render, screen, cleanup, fireEvent, within } from '@testing-library/react'
import { BASE } from '../calc/__fixtures__/baseInputs'
import { calcMonteCarlo } from '../calc/montecarlo'
import { calcEarliestFIREMC } from '../calc/analysis'
import type { EarliestFireResult, MonteCarloResult } from '../types/index'
import { withDerivedTaxRates } from '../calc/engine'
import { fmt$ } from '../format/index'
import type { FireInputs } from '../types/index'
import { TRACES } from './registry'
import { TraceProvider } from './TraceContext'
import { TraceDismissWhen, TracePanel, TraceStrip } from './TracePanel'
import { TraceValue } from './TraceValue'
import { setReturnModel } from '../state/returnModel'

const sim = vi.hoisted(() => ({ state: { result: null as unknown, loading: false, error: null as string | null }, modes: [] as unknown[], byMode: {} as Record<string, unknown> }))
vi.mock('../hooks/useMonteCarloWorker', () => ({ useMonteCarloWorker: (_I: unknown, _n: unknown, _p: unknown, mode: unknown) => { sim.modes.push(mode); return sim.byMode[mode as string] ?? sim.state } }))
const earliest = vi.hoisted(() => ({ state: { result: null as unknown, loading: false, error: null as string | null } }))
vi.mock('../hooks/useEarliestFireWorker', () => ({ useEarliestFireWorker: () => earliest.state }))

afterEach(cleanup)

const plan = (over: Partial<FireInputs> = {}): FireInputs => withDerivedTaxRates({ ...BASE, ...over })
const coastOf = (I: FireInputs) => TRACES.coastFire.compute(I)

function Harness({ inputs, onNav, shown, other }: { inputs: FireInputs; onNav: (tab: string, target?: string) => void; shown?: number; other?: boolean }) {
  const value = shown ?? coastOf(inputs)
  return (
    <TraceProvider inputs={inputs} onNav={onNav}>
      <TraceValue id="coastFire" inputs={inputs} displayed={value}>{fmt$(value)}</TraceValue>
      <TraceStrip />
      <TracePanel />
      <TraceDismissWhen when={!!other} />
    </TraceProvider>
  )
}

const open = () => fireEvent.click(screen.getByRole('button', { name: /show how coastfire number is calculated/i }))
const dialog = () => screen.getByRole('dialog', { name: /how coastfire number is calculated/i })
const rowOf = (id: string) => dialog().querySelector(`[data-node="${id}"]`) as HTMLElement
const editIn = (id: string, section: string) => within(rowOf(id)).getByRole('button', { name: `Edit in ${section}` })
const breakdownLink = () => within(rowOf('hc')).getByRole('button', { name: /breakdown/i })

describe('value trace', () => {
  it('shows a plain number when nothing provides a trace', () => {
    const I = plan()
    render(<TraceValue id="coastFire" inputs={I} displayed={coastOf(I)}>{fmt$(coastOf(I))}</TraceValue>)
    expect(screen.getByText(fmt$(coastOf(I)))).toBeTruthy()
    expect(screen.queryByRole('button')).toBeNull()
  })

  describe('the overlay', () => {
    it('opens as a modal dialog over the page with the value and the formula, and no check line when it matches', () => {
      render(<Harness inputs={plan()} onNav={vi.fn()} />)
      open()
      const panel = dialog()
      expect(panel.getAttribute('aria-modal')).toBe('true')
      expect(document.querySelector('.trace-scrim')).not.toBeNull()
      expect(panel.textContent).toContain('Why this number')
      expect(panel.textContent).toContain('How it is calculated')
      expect(panel.textContent).toContain(`= ${fmt$(coastOf(plan()))}`)
      expect(panel.querySelector('.trace-check')).toBeNull()
    })

    it('holds only the math, with no ranked list of inputs', () => {
      render(<Harness inputs={plan()} onNav={vi.fn()} />)
      open()
      const panel = dialog()
      expect(panel.querySelectorAll('h3')).toHaveLength(1)
      expect(panel.textContent).not.toMatch(/moves it most|would change it|Checked \d+ inputs/i)
      expect(panel.querySelector('.trace-drv, .trace-meter')).toBeNull()
    })

    it('closes on Escape from anywhere, on the close button and on a click on the dimmed page, and returns focus to the number', () => {
      render(<Harness inputs={plan()} onNav={vi.fn()} />)
      const trigger = screen.getByRole('button', { name: /show how coastfire number is calculated/i })
      open()
      fireEvent.keyDown(document.body, { key: 'Escape' })
      expect(screen.queryByRole('dialog')).toBeNull()
      expect(document.activeElement).toBe(trigger)

      open()
      fireEvent.click(screen.getByRole('button', { name: 'Close trace' }))
      expect(screen.queryByRole('dialog')).toBeNull()

      open()
      fireEvent.mouseDown(document.querySelector('.trace-scrim')!)
      expect(screen.queryByRole('dialog')).toBeNull()
      expect(document.querySelector('.trace-scrim')).toBeNull()
    })

    it('keeps Tab inside the drawer', () => {
      render(<Harness inputs={plan()} onNav={vi.fn()} />)
      open()
      const buttons = Array.from(dialog().querySelectorAll<HTMLElement>('button'))
      const first = buttons[0]
      const last = buttons[buttons.length - 1]
      expect(first.getAttribute('aria-label')).toBe('Close trace')

      last.focus()
      fireEvent.keyDown(last, { key: 'Tab' })
      expect(document.activeElement).toBe(first)

      first.focus()
      fireEvent.keyDown(first, { key: 'Tab', shiftKey: true })
      expect(document.activeElement).toBe(last)
    })

    it('closes when another dialog opens, without taking focus back from it', () => {
      const { rerender } = render(<Harness inputs={plan()} onNav={vi.fn()} />)
      const trigger = screen.getByRole('button', { name: /show how coastfire number is calculated/i })
      open()
      expect(screen.getByRole('dialog')).toBeTruthy()
      rerender(<Harness inputs={plan()} onNav={vi.fn()} other />)
      expect(screen.queryByRole('dialog')).toBeNull()
      expect(document.activeElement).not.toBe(trigger)
    })
  })

  describe('the math', () => {
    it('shows each part with your numbers, badged by where each figure comes from', () => {
      render(<Harness inputs={plan()} onNav={vi.fn()} />)
      open()
      expect(rowOf('spend').textContent).toContain(fmt$(BASE.annualSpend))
      expect(rowOf('spend').textContent).toContain('Your input')
      expect(rowOf('age').textContent).toContain('Derived')
      expect(rowOf('age').textContent).toContain(`${BASE.currentYear} − birth year ${BASE.p1BirthYear}`)
      expect(rowOf('target').textContent).toContain('Projection')
      expect(rowOf('rr').textContent).not.toContain('Calculated')
    })

    it('opens the top two layers and leaves the deeper breakdown behind one link', () => {
      render(<Harness inputs={plan()} onNav={vi.fn()} />)
      open()
      for (const id of ['target', 'rr', 'yrs', 'spend', 'hc', 'swr', 'returnAccum', 'inflation', 'retAge', 'age']) expect(rowOf(id)).not.toBeNull()
      expect(rowOf('hc1')).toBeNull()
      expect(rowOf('target').querySelector('button[aria-expanded]')).toBeNull()

      const link = breakdownLink()
      expect(link.textContent).toMatch(/^Show breakdown \(\d+\)$/)
      expect(link.getAttribute('aria-expanded')).toBe('false')

      link.focus()
      fireEvent.click(link)
      expect(rowOf('hc1')).not.toBeNull()
      expect(breakdownLink().textContent).toBe('Hide breakdown')
      expect(breakdownLink().getAttribute('aria-expanded')).toBe('true')
      expect(breakdownLink()).toBe(link)
      expect(document.activeElement).toBe(link)

      fireEvent.click(breakdownLink())
      expect(rowOf('hc1')).toBeNull()
      expect(breakdownLink().getAttribute('aria-expanded')).toBe('false')
    })

    it('cites the law behind the Medicare switch once the healthcare breakdown is open, and opens its source', () => {
      const opened = vi.spyOn(window, 'open').mockReturnValue(null)
      render(<Harness inputs={plan()} onNav={vi.fn()} />)
      open()
      expect(rowOf('hc').textContent).not.toContain('Social Security Act')
      fireEvent.click(breakdownLink())
      const row = rowOf('hc')
      expect(row.textContent).toContain('Legal')
      expect(row.textContent).toContain('Medicare starts at 65')
      expect(row.textContent).toContain('Social Security Act §226')
      expect(row.textContent).not.toContain('× ×')
      fireEvent.click(Array.from(row.querySelectorAll('button')).find(b => b.textContent === 'Source ↗')!)
      return vi.waitFor(() => expect(opened).toHaveBeenCalledWith(expect.stringContaining('medicare.gov'), '_blank', 'noopener'))
    })

    it('says so when the number on screen is not the one it computes', () => {
      const I = plan()
      render(<Harness inputs={I} onNav={vi.fn()} shown={coastOf(I) + 1000} />)
      open()
      expect(dialog().textContent).toContain('but this trace computes')
    })

    it('warns when inputs change under an open drawer and refreshes on request', () => {
      const { rerender } = render(<Harness inputs={plan()} onNav={vi.fn()} />)
      open()
      const edited = plan({ swr: 0.035 })
      rerender(<Harness inputs={edited} onNav={vi.fn()} shown={coastOf(plan())} />)
      expect(dialog().textContent).toContain('Your inputs changed since this was opened.')
      fireEvent.click(screen.getByRole('button', { name: 'Refresh' }))
      expect(dialog().textContent).toContain(fmt$(coastOf(edited)))
      expect(dialog().textContent).not.toContain('Your inputs changed')
    })
  })

  describe('editing an input from the trace', () => {
    it('has an Edit link on each input row that opens its section and folds the drawer into the strip', () => {
      const onNav = vi.fn()
      render(<Harness inputs={plan()} onNav={onNav} />)
      open()
      fireEvent.click(editIn('returnAccum', 'Assumptions'))
      expect(onNav).toHaveBeenCalledWith('inputs', 'assumptions', 'returnAccum')
      expect(screen.queryByRole('dialog')).toBeNull()
      expect(document.querySelector('.trace-scrim')).toBeNull()
      expect(screen.getByRole('status')).toBeTruthy()
    })

    it('shows the strip following your edits, in one neutral colour', () => {
      const onNav = vi.fn()
      const { rerender } = render(<Harness inputs={plan()} onNav={onNav} />)
      open()
      fireEvent.click(editIn('spend', 'Spending'))
      expect(onNav).toHaveBeenCalledWith('inputs', 'spending', 'annualSpend')
      expect(screen.getByRole('status').textContent).toContain('unchanged since opened')

      const edited = plan({ annualSpend: BASE.annualSpend + 10000 })
      rerender(<Harness inputs={edited} onNav={onNav} />)
      const strip = screen.getByRole('status')
      expect(strip.textContent).toContain(fmt$(coastOf(edited)))
      expect(strip.textContent).toMatch(/\+\$[\d,]+ since opened/)
      expect(strip.querySelector('.up, .down')).toBeNull()
    })

    it('reopens from the strip with a fresh snapshot of the current plan', () => {
      const { rerender } = render(<Harness inputs={plan()} onNav={vi.fn()} />)
      open()
      fireEvent.click(editIn('spend', 'Spending'))
      const edited = plan({ annualSpend: BASE.annualSpend + 10000 })
      rerender(<Harness inputs={edited} onNav={vi.fn()} />)
      fireEvent.click(screen.getByRole('button', { name: 'Open trace' }))
      expect(dialog().textContent).toContain(fmt$(coastOf(edited)))
      expect(dialog().querySelector('.trace-check')).toBeNull()
      expect(screen.queryByRole('status')).toBeNull()
    })

    it('closes the trace and the strip with one close action', () => {
      render(<Harness inputs={plan()} onNav={vi.fn()} />)
      open()
      fireEvent.click(editIn('spend', 'Spending'))
      fireEvent.click(screen.getByRole('button', { name: 'Close trace' }))
      expect(screen.queryByRole('status')).toBeNull()
      expect(screen.queryByRole('dialog')).toBeNull()
    })
  })
})

describe('the Plan Success Rate drawer', () => {
  const I = plan()
  const mc = calcMonteCarlo(I, 10_000) as MonteCarloResult
  const openRate = () => fireEvent.click(screen.getByRole('button', { name: /show how plan success rate is calculated/i }))

  function RateHarness({ shown = mc.successRate }: { shown?: number }) {
    return (
      <TraceProvider inputs={I} onNav={vi.fn()}>
        <TraceValue id="planSuccess" inputs={I} displayed={shown}>{`${(shown * 100).toFixed(1)}%`}</TraceValue>
        <TraceStrip />
        <TracePanel />
      </TraceProvider>
    )
  }

  beforeEach(() => { sim.state = { result: mc, loading: false, error: null } })

  it('opens as a dialog with the survivors-out-of-paths math', () => {
    render(<RateHarness />)
    openRate()
    const panel = screen.getByRole('dialog', { name: /how plan success rate is calculated/i })
    expect(panel.getAttribute('aria-modal')).toBe('true')
    expect(panel.querySelector('.trace-check')).toBeNull()
    expect(panel.textContent).toContain('10,000')
    expect(panel.querySelector('[data-node="paths"]')!.textContent).toContain('10,000')
    expect(panel.querySelector('[data-node="survived"]')!.textContent).toContain(Math.round(mc.successRate * 10_000).toLocaleString('en-US'))
    expect(panel.querySelector('[data-node="std"]')).not.toBeNull()
    expect(panel.querySelector('[data-node="survived"]')!.textContent).toContain('Simulation')
  })

  it('labels the return model the simulation ran on', () => {
    const label = () => screen.getByRole('dialog').querySelector('[data-testid="trace-return-model"]')!.textContent
    try {
      const first = render(<RateHarness />)
      openRate()
      expect(label()).toBe('Return model: Assumed returns')
      first.unmount()
      setReturnModel('historical')
      const second = render(<RateHarness />)
      openRate()
      expect(label()).toBe('Return model: Historical returns (US S&P 500 1872–2025)')
      second.unmount()
      setReturnModel('both')
      render(<RateHarness />)
      openRate()
      expect(label()).toBe('Return model: Assumed returns')
    } finally {
      setReturnModel('assumed')
    }
  })

  it('with Returns: Both shows both rates as tabs and flags the rows that differ', () => {
    const hist = calcMonteCarlo(I, 10_000, undefined, 'historicalBlock') as MonteCarloResult
    sim.byMode = { historicalBlock: { result: hist, loading: false, error: null } }
    setReturnModel('both')
    try {
      render(<RateHarness />)
      openRate()
      const panel = screen.getByRole('dialog')
      const tabs = Array.from(panel.querySelectorAll('[role="tab"]'))
      expect(tabs.map(t => t.textContent)).toEqual([
        `Assumed returns${parseFloat((mc.successRate * 100).toFixed(3))}%`,
        `Historical returns${parseFloat((hist.successRate * 100).toFixed(3))}%`,
      ])
      expect(tabs[0].getAttribute('aria-selected')).toBe('true')
      expect(panel.querySelector('[data-node="std"] ~ [data-testid="trace-other"], [data-node="std"] [data-testid="trace-other"]')?.textContent).toContain('not used')
      const ghost = panel.querySelector('[data-node="history"]')!
      expect(ghost.querySelector('.trace-row-v')!.textContent).toBe('not used')
      expect(ghost.textContent).toContain('Historical:')
      expect(panel.querySelector('[data-node="start"]')!.textContent).not.toContain('differs')

      fireEvent.click(tabs[1])
      expect(tabs[1].getAttribute('aria-selected')).toBe('true')
      expect(panel.querySelector('[data-testid="trace-return-model"]')!.textContent).toContain('Historical returns')
      expect(panel.querySelector('[data-node="history"]')).not.toBeNull()
      const std = panel.querySelector('[data-node="std"]')!
      expect(std.querySelector('.trace-row-v')!.textContent).toBe('not used')
      expect(std.textContent).toContain('Assumed:')
      expect(panel.querySelector('[data-node="history"]')!.textContent).toContain('Assumed:not used')
      expect(panel.querySelector('.trace-check')).toBeNull()
    } finally {
      sim.byMode = {}
      setReturnModel('assumed')
    }
  })

  it('opens on the requested Both tab, at the screen\'s simulation size, with a scenario note', () => {
    setReturnModel('both')
    try {
      render(
        <TraceProvider inputs={I} onNav={vi.fn()}>
          <TraceValue id="planSuccess" inputs={I} displayed={mc.successRate} extras={{ iterations: 5000, startMode: 'historicalBlock', note: 'Bear case: invested balances −20%' }}>rate</TraceValue>
          <TracePanel />
        </TraceProvider>,
      )
      openRate()
      const panel = screen.getByRole('dialog')
      expect(panel.querySelector('[role="tab"][aria-selected="true"]')!.textContent).toContain('Historical')
      expect(panel.querySelector('[data-testid="trace-note"]')!.textContent).toBe('Bear case: invested balances −20%')
      expect(panel.querySelector('.trace-eq')!.textContent).toContain('÷ 5,000')
      expect(panel.querySelector('.trace-check')).toBeNull()
    } finally {
      setReturnModel('assumed')
    }
  })

  it('explains the guardrail rate and what flexibility is worth, with the Both tabs', () => {
    const hist = calcMonteCarlo(I, 10_000, undefined, 'historicalBlock') as MonteCarloResult
    sim.byMode = { historicalBlock: { result: hist, loading: false, error: null } }
    setReturnModel('both')
    try {
      render(
        <TraceProvider inputs={I} onNav={vi.fn()}>
          <TraceValue id="flexSuccess" inputs={I} displayed={mc.flexSuccessRate}>flex</TraceValue>
          <TraceValue id="flexGain" inputs={I} displayed={mc.flexSuccessRate - mc.successRate}>gain</TraceValue>
          <TracePanel />
        </TraceProvider>,
      )
      fireEvent.click(screen.getByRole('button', { name: /show how success with (guardrails|the spending rule) is calculated/i }))
      let panel = screen.getByRole('dialog', { name: /how success with (guardrails|the spending rule) is calculated/i })
      expect(panel.querySelector('[data-node="upper"]')).not.toBeNull()
      expect(panel.querySelector('.trace-check')).toBeNull()
      expect(panel.querySelectorAll('[role="tab"]')).toHaveLength(2)
      fireEvent.click(screen.getByRole('button', { name: /close trace/i }))
      fireEvent.click(screen.getByRole('button', { name: /show how flexibility is worth is calculated/i }))
      panel = screen.getByRole('dialog', { name: /how flexibility is worth is calculated/i })
      expect(panel.querySelector('[data-node="flex:survived"]')).not.toBeNull()
      expect(panel.querySelector('[data-node="rigid:survived"]')).not.toBeNull()
      expect(panel.querySelector('.trace-check')).toBeNull()
    } finally {
      sim.byMode = {}
      setReturnModel('assumed')
    }
  })

  it('opens a tornado swing from the chart\'s own results, with a tab per return model', () => {
    const row = { id: 'return', label: 'Investment return', downLabel: '3%', upLabel: '5%', down: 0.6, up: 0.9, swing: 0.3 }
    const res = (swing: number, up: number) => ({ metric: 'successRate' as const, baseline: 0.8, rows: [{ ...row, up, swing }], noEffect: [], notApplicable: [], horizonAge: 70 })
    render(
      <TraceProvider inputs={I} onNav={vi.fn()}>
        <TraceValue id="swing" inputs={I} displayed={0.3} extras={{ swing: { driverId: 'return', label: 'Investment return', metric: 'successRate', results: { normal: res(0.3, 0.9), historicalBlock: res(0.05, 0.65) } } }}>bar</TraceValue>
        <TracePanel />
      </TraceProvider>,
    )
    fireEvent.click(screen.getByRole('button', { name: /show how swing from one input is calculated/i }))
    const panel = screen.getByRole('dialog')
    expect(Array.from(panel.querySelectorAll('[role="tab"]')).map(t => t.textContent)).toEqual(['Assumed returns30 pts', 'Historical returns5 pts'])
    expect(panel.querySelector('.trace-eq')!.textContent).toContain('|90% − 60%| = 30%')
    expect(panel.querySelector('[data-node="up"]')!.textContent).toContain('differs')
    fireEvent.click(panel.querySelectorAll('[role="tab"]')[1])
    expect(panel.querySelector('.trace-eq')!.textContent).toContain('|65% − 60%|')
  })

  it('runs on the returns the screen computed when the screen pins them, whatever the Returns switch says', () => {
    setReturnModel('historical')
    try {
      sim.modes.length = 0
      render(
        <TraceProvider inputs={I} onNav={vi.fn()}>
          <TraceValue id="planSuccess" inputs={I} displayed={mc.successRate} mode="normal">{`${(mc.successRate * 100).toFixed(1)}%`}</TraceValue>
          <TraceStrip />
          <TracePanel />
        </TraceProvider>,
      )
      openRate()
      const panel = screen.getByRole('dialog')
      expect(panel.querySelector('[data-testid="trace-return-model"]')!.textContent).toBe('Return model: Assumed returns')
      expect(panel.querySelector('.trace-check')).toBeNull()
      expect(sim.modes[sim.modes.length - 1]).toBe('normal')
    } finally {
      setReturnModel('assumed')
    }
  })

  it('offers no Edit links, since it has no live strip to fold into', () => {
    render(<RateHarness />)
    openRate()
    expect(screen.getByRole('dialog').querySelector('.trace-edit[aria-label^="Edit in"]')).toBeNull()
  })

  it('says so when the number on screen is not the one it computes', () => {
    render(<RateHarness shown={mc.successRate - 0.05} />)
    openRate()
    expect(screen.getByRole('dialog').textContent).toContain('but this trace computes')
  })

  it('shows progress while the simulation runs, and says when there is nothing to simulate', () => {
    sim.state = { result: null, loading: true, error: null }
    const { unmount } = render(<RateHarness />)
    openRate()
    expect(screen.getByRole('dialog').textContent).toContain('Running the simulation')
    unmount()

    sim.state = { result: null, loading: false, error: null }
    render(<RateHarness />)
    openRate()
    expect(screen.getByRole('dialog').textContent).toContain('nothing to simulate')
  })

  it('closes on Escape like every other trace', () => {
    render(<RateHarness />)
    openRate()
    fireEvent.keyDown(document.body, { key: 'Escape' })
    expect(screen.queryByRole('dialog')).toBeNull()
  })
})

describe('the earliest-FIRE drawer', () => {
  const I = plan()
  const found = calcEarliestFIREMC(I, { n: 1000 }) as EarliestFireResult
  const years = found.age! - I.p1Age
  const openYears = () => fireEvent.click(screen.getByRole('button', { name: /show how years until you can retire is calculated/i }))

  function YearsHarness({ shown = years }: { shown?: number }) {
    return (
      <TraceProvider inputs={I} onNav={vi.fn()}>
        <TraceValue id="earliestFire" inputs={I} displayed={shown}>{`${shown} yrs`}</TraceValue>
        <TraceStrip />
        <TracePanel />
      </TraceProvider>
    )
  }

  beforeEach(() => { earliest.state = { result: found, loading: false, error: null } })

  it('shows the age less today\'s age, with what the search measured', () => {
    render(<YearsHarness />)
    openYears()
    const panel = screen.getByRole('dialog', { name: /how years until you can retire is calculated/i })
    expect(panel.querySelector('.trace-check')).toBeNull()
    expect(panel.textContent).toContain(`${found.age} − ${I.p1Age} = ${years}`)
    expect(panel.querySelector('[data-node="age"]')!.textContent).toContain('Simulation')
    expect(panel.querySelector('[data-node="bar"]')!.textContent).toContain('85%')
    expect(panel.querySelector('[data-node="paths"]')!.textContent).toContain('1,000')
    expect(panel.querySelector('.trace-edit[aria-label^="Edit in"]')).toBeNull()
  })

  it('says so when the number on screen is not the one it computes', () => {
    render(<YearsHarness shown={years + 3} />)
    openYears()
    expect(screen.getByRole('dialog').textContent).toContain('but this trace computes')
  })

  it('shows progress while searching, and says when no age reaches the bar', () => {
    earliest.state = { result: null, loading: true, error: null }
    const { unmount } = render(<YearsHarness />)
    openYears()
    expect(screen.getByRole('dialog').textContent).toContain('Searching for the earliest age')
    unmount()

    earliest.state = { result: { ...found, age: null, successRate: null }, loading: false, error: null }
    render(<YearsHarness />)
    openYears()
    expect(screen.getByRole('dialog').textContent).toContain('No retirement age reaches the bar')
  })
})
