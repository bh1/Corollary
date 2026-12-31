// @vitest-environment jsdom
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import React from 'react'
import { render, cleanup } from '@testing-library/react'
import { BASE } from './calc/__fixtures__/baseInputs'
import { calcMonteCarlo } from './calc/montecarlo'
import { fmtPct, fmtSuccess } from './format/index'
import type { MonteCarloResult, TabProps } from './types/index'
import { BullBear } from './tabs/BullBear'
import { Dashboard } from './tabs/Dashboard'
import { VariableSpend } from './tabs/VariableSpend'

const run = { result: null as MonteCarloResult | null, loading: true, error: null }
vi.stubGlobal('ResizeObserver', class { observe() {} unobserve() {} disconnect() {} })
vi.mock('./hooks/useMonteCarloWorker', () => ({ useMonteCarloWorker: () => run }))
vi.mock('./components/ChartCanvas', async (orig) => ({ ...(await orig<typeof import('./components/ChartCanvas')>()), ChartCanvas: () => null }))

const DONE = calcMonteCarlo(BASE, 200)!
const noop = (): void => {}
const props: TabProps = { inputs: BASE, update: noop, onNav: noop, reset: noop, onLaunchWizard: noop, loadPreset: noop }
const TABS = { Dashboard, BullBear, VariableSpend }

beforeEach(() => vi.stubGlobal('Worker', class { postMessage = noop; terminate = noop }))
afterEach(() => { cleanup(); vi.unstubAllGlobals() })

describe('screens that show a simulated rate', () => {
  for (const [name, Tab] of Object.entries(TABS)) {
    it(`${name} says Calculating while the simulation runs, and stops once it has an answer`, () => {
      Object.assign(run, { result: null, loading: true })
      const busy = render(<Tab {...props} />).container.textContent!
      expect(busy).toContain('Calculating')
      expect(busy).not.toContain('No data')
      expect(busy).not.toMatch(/success rate is/)
      cleanup()
      Object.assign(run, { result: DONE, loading: false })
      const done = render(<Tab {...props} />).container.textContent!
      expect(done).toContain(name === 'VariableSpend' ? fmtPct(DONE.successRate) : fmtSuccess(DONE.successRate))
      expect(done).not.toContain('No data')
    })
  }
})

describe('Bull/Bear base tiles', () => {
  it('carry the same colour as the figures they compare with', () => {
    const tone = (successRate: number) => {
      cleanup()
      Object.assign(run, { result: { ...DONE, successRate }, loading: false })
      const { container } = render(<BullBear {...props} />)
      const tile = (label: string) => [...container.querySelectorAll('.kpi')].find(k => k.querySelector('.kl')!.textContent!.startsWith(label))!.querySelector('.kv')!.className.split(' ')[1]
      return [tile('Plan success rate'), tile('Funded today')]
    }
    expect([0.9, 0.75, 0.4].map(r => tone(r)[0])).toEqual(['green', 'amber', 'red'])
    expect(tone(0.9)[1]).toMatch(/^(green|amber|red)$/)
  })
})
