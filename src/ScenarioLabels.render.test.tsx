// @vitest-environment jsdom
import { describe, it, expect, afterEach, beforeEach, vi } from 'vitest'
import React from 'react'
import { render, screen, cleanup } from '@testing-library/react'
import { Scenarios } from './tabs/Scenarios'
import { Compare } from './tabs/Compare'
import { summaryOf } from './components/ScenarioManager'
import { calcScenarios, calcProjection, retirementRow } from './calc/engine'
import { calcEffectiveTaxRate, withDerivedTaxRates } from './calc/tax'
import { deriveAges } from './state/store'
import { DEF, AVERAGE_COUPLE_PRESET } from './state/defaults'
import { fmtWholePct } from './format/index'
import type { FireInputs, ScenarioMeta, TabProps } from './types/index'

const SAVED_NAME = 'Saved plan'

vi.mock('./state/storage', async (orig) => {
  const actual = await orig<typeof import('./state/storage')>()
  return {
    ...actual,
    storage: {
      ...actual.storage,
      loadScenarios: vi.fn(async (ids: number[]) => {
        const { DEF, AVERAGE_COUPLE_PRESET } = await import('./state/defaults')
        return new Map(ids.map(id => [id, { ...DEF, ...AVERAGE_COUPLE_PRESET, annualSpend: id === 2 ? 90000 : 130000 }]))
      }),
    },
  }
})

vi.mock('./components/ChartCanvas', () => ({
  ChartCanvas: () => null,
  chartDefaults: () => ({ plugins: { tooltip: {} }, scales: {} }),
  getCC: () => ({}),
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
beforeEach(() => localStorage.clear())

const base = deriveAges({ ...DEF, ...AVERAGE_COUPLE_PRESET })
const fixture: FireInputs = { ...base, effectiveTaxRate: calcEffectiveTaxRate(base) }

const noop = () => {}
const props: TabProps = {
  inputs: fixture,
  update: noop,
  onNav: noop,
  reset: noop,
  onLaunchWizard: noop,
  loadPreset: noop,
}

const currentPct = (inputs: FireInputs): number =>
  calcScenarios(inputs, [{ label: 'x', overrides: {} }])[0].pctFunded

const beforeSSPct = (inputs: FireInputs): number => retirementRow(calcProjection(inputs), inputs.p1RetireAge).pctFunded

describe('funded figures at retirement leave Social Security out on every screen that shows one', () => {
  it('is the projection\'s own figure, and Social Security does not move it', () => {
    expect(currentPct(fixture)).toBe(beforeSSPct(fixture))
    expect(currentPct({ ...fixture, p1SS: 60_000, p2SS: 45_000 })).toBe(currentPct(fixture))
  })

  describe('Scenarios tab', () => {
    it('labels the table columns', () => {
      render(<Scenarios {...props} />)
      expect(screen.getAllByText('Over or under target, before SS')).toHaveLength(1)
      expect(screen.queryByText(/% funded/i)).toBeNull()
      expect(screen.getAllByText('Funded, before SS')).toHaveLength(1)
    })

    it('shows the calcScenarios figure for the current plan', () => {
      const { container } = render(<Scenarios {...props} />)
      const expected = fmtWholePct(currentPct(fixture))
      expect(container.querySelectorAll('tbody tr.hl')).toHaveLength(1)

      expect(container.querySelector('tbody tr.hl')!.querySelectorAll('td')[3].textContent).toBe(expected)
    })
  })

  describe('saved-scenario summary', () => {
    it('carries the calcScenarios figure, named for what it is', () => {
      const saved: FireInputs = { ...DEF, ...AVERAGE_COUPLE_PRESET } as FireInputs
      const expected = fmtWholePct(currentPct(withDerivedTaxRates(deriveAges({ ...DEF, ...saved }))))
      const text = summaryOf(saved)
      expect(text.endsWith(`${expected} funded at retirement, before Social Security`)).toBe(true)
    })
  })

  describe('Compare tab', () => {
    const scenarios: ScenarioMeta[] = [
      { id: 1, name: SAVED_NAME, updatedAt: '2026-01-01T00:00:00.000Z', createdAt: '2026-01-01T00:00:00.000Z' },
      { id: 2, name: 'Lean plan', updatedAt: '2026-01-02T00:00:00.000Z', createdAt: '2026-01-02T00:00:00.000Z' },
    ]
    const savedPct = (annualSpend: number): number =>
      currentPct(withDerivedTaxRates(deriveAges({ ...DEF, ...AVERAGE_COUPLE_PRESET, annualSpend })))

    it('names the basis of the funded row and shows each saved scenario its own calcScenarios value', async () => {
      render(<Compare {...props} scenarios={scenarios} compareSelection={[1, 2]} />)

      const funded = await screen.findByText('Funded at retirement')
      expect(funded.closest('tr')!.textContent).toContain('Before Social Security, at each plan’s own withdrawal rate')
      expect(screen.getByText('Age the FIRE target is reached')).toBeTruthy()
      expect(screen.queryByText(/Current \(Live\)/)).toBeNull()

      const cells = Array.from(funded.closest('tr')!.querySelectorAll('td .cmp-v > span:first-child')).map(c => c.textContent)
      expect(cells[0]).toBe(fmtWholePct(savedPct(130000)))
      expect(cells[1]).toBe(fmtWholePct(savedPct(90000)))
      expect(cells[0]).not.toBe(cells[1])
    })
  })
})
