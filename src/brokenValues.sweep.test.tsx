// @vitest-environment jsdom
import { describe, it, expect, vi, afterEach, beforeEach } from 'vitest'
import React from 'react'
import { render, cleanup } from '@testing-library/react'
import { MANIFEST } from './tabsManifest'
import { DEF, AVERAGE_COUPLE_PRESET } from './state/defaults'
import { deriveAges } from './state/store'
import { withDerivedTaxRates } from './calc/tax'
import { calcEarliestFIREMC } from './calc/analysis'
import type { FireInputs, TabProps } from './types/index'

// Every tab, rendered under plans at the edges of what the app accepts, must never print a broken value. Monte Carlo
// and the earliest-age search run synchronously at a few hundred paths, so the numbers they feed are on screen too.

vi.mock('./components/ChartCanvas', () => ({
  ChartCanvas: () => null,
  chartDefaults: () => ({ plugins: { tooltip: {}, legend: {} }, scales: { x: { ticks: {}, grid: {} }, y: { ticks: {}, grid: {} } } }),
  getCC: () => new Proxy({}, { get: () => '#888888' }),
}))

vi.mock('./state/storage', async (orig) => {
  const actual = await orig<typeof import('./state/storage')>()
  return { ...actual, storage: { ...actual.storage, loadHistory: vi.fn(async () => (await import('./state/checkInHistory')).emptyHistory()), listScenarios: vi.fn().mockResolvedValue([]) } }
})

vi.mock('./hooks/useMonteCarloWorker', async () => {
  const { calcMonteCarlo } = await import('./calc/montecarlo')
  const memo = new Map<string, unknown>()
  return {
    useMonteCarloWorker: (inputs: FireInputs, _n: number, seed?: number, mode = 'normal') => {
      const key = `${JSON.stringify(inputs)}|${seed}|${mode}`
      if (!memo.has(key)) memo.set(key, calcMonteCarlo(inputs, 300, seed, mode as 'normal'))
      return { result: memo.get(key), loading: false, error: null }
    },
  }
})

vi.mock('./hooks/useEarliestFireWorker', async () => {
  const { calcEarliestFIREMC } = await import('./calc/analysis')
  const memo = new Map<string, unknown>()
  return {
    useEarliestFireWorker: (inputs: FireInputs, enabled = true, mode = 'normal') => {
      if (!enabled) return { result: null, loading: false, error: null }
      const key = `${JSON.stringify(inputs)}|${mode}`
      if (!memo.has(key)) memo.set(key, calcEarliestFIREMC(inputs, { n: 200, mode: mode as 'normal' }))
      return { result: memo.get(key), loading: false, error: null }
    },
  }
})

vi.mock('./hooks/useSpectrumFireWorker', async () => {
  const { calcSpectrumEarliestFIRE } = await import('./calc/analysis')
  const memo = new Map<string, unknown>()
  return {
    useSpectrumFireWorker: (inputs: FireInputs, enabled = true, mode = 'normal') => {
      if (!enabled) return { result: null, loading: false, error: null }
      const key = `${JSON.stringify(inputs)}|${mode}`
      if (!memo.has(key)) memo.set(key, calcSpectrumEarliestFIRE(inputs, { n: 100, mode: mode as 'normal' }))
      return { result: memo.get(key), loading: false, error: null }
    },
  }
})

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

const plan = (o: Partial<FireInputs>): FireInputs =>
  deriveAges({ ...DEF, ...AVERAGE_COUPLE_PRESET, p1BirthYear: 0, p2BirthYear: 0, ...o } as FireInputs)

const zeroBalances = Object.fromEntries(Object.keys(DEF).filter(k => /Balance$/.test(k)).map(k => [k, 0])) as Partial<FireInputs>

export const EDGE_PLANS: Record<string, FireInputs> = {
  'first run (blank)': deriveAges({ ...DEF }),
  sample: plan({ p1Age: 30, p2Age: 30 }),
  'nothing saved, no income': plan({ ...zeroBalances, p1Age: 40, p2Age: 40, p1Salary: 0, p2Salary: 0, p2NetSEEarnings: 0 }),
  'money gone before retirement': plan({ ...zeroBalances, p1Age: 45, p2Age: 45, p1Salary: 0, p2Salary: 0, p2NetSEEarnings: 0, annualSpend: 150000 }),
  'very rich': plan({ p1Age: 50, p2Age: 50, p1TaxableBalance: 50_000_000, p1Salary: 2_000_000, annualSpend: 400000 }),
  'single, young': plan({ p1Age: 18, p2Enabled: 0, p1RetireAge: 65 }),
  'already retired': plan({ p1Age: 66, p2Age: 64, p1RetireAge: 62, p2RetireAge: 62, p1Salary: 0, p2Salary: 0, p1Trad401kBalance: 1_500_000 }),
  'retired, nothing invested': plan({ ...zeroBalances, p1Age: 70, p2Age: 70, p1RetireAge: 65, p2RetireAge: 65, p1Salary: 0, p2Salary: 0 }),
  'very old': plan({ p1Age: 95, p2Age: 95, p1RetireAge: 65, p2RetireAge: 65, p1LifeExp: 100, p2LifeExp: 100, p1Salary: 0, p2Salary: 0 }),
  'retires after life expectancy': plan({ p1Age: 40, p2Age: 40, p1RetireAge: 92, p2RetireAge: 92, p1LifeExp: 85, p2LifeExp: 85 }),
  'zero spending, zero SWR': plan({ p1Age: 40, p2Age: 40, annualSpend: 0, swr: 0 }),
  'zero returns and volatility': plan({ p1Age: 40, p2Age: 40, returnAccum: 0, returnRetire: 0, inflation: 0, returnStdDev: 0 }),
}

// What a broken value looks like once formatted: a NaN or undefined leaking into text, an object stringified, or a
// negative zero / misplaced minus from a formatter.
const BROKEN: readonly [string, RegExp][] = [
  ['NaN', /NaN/],
  ['undefined', /undefined/],
  ['Infinity', /Infinity|∞%/],
  ['[object Object]', /\[object Object\]/],
  ['null', /\bnull\b/],
  ['minus zero', /[-−]\$0(?![\d.,])|\$[-−]0(?![\d.,])|[-−]0(\.0+)?%/],
  ['minus after $', /\$[-−]/],
]

const tabModules = import.meta.glob('./tabs/*.tsx')
const noop = () => {}

function scan(text: string): string[] {
  const hits: string[] = []
  for (const [name, re] of BROKEN) {
    const m = re.exec(text)
    if (m) hits.push(`${name}: …${text.slice(Math.max(0, m.index - 60), m.index + 40)}…`)
  }
  return hits
}

beforeEach(() => localStorage.clear())
afterEach(cleanup)

describe('the broken-value scan', () => {
  it('flags each kind of broken value and passes clean text', () => {
    for (const bad of ['$NaN', 'age undefined', 'Infinity%', '[object Object]', 'rate null', '−$0 tax', '-0.0%', '$-5']) expect(scan(bad), bad).not.toEqual([])
    expect(scan('Portfolio $1,250,000 · 85.2% success · −$1,200 tax · $0 owed · 0.0% rate')).toEqual([])
  })

  it('sees Monte Carlo results on screen, not loading placeholders', async () => {
    const mod = (await tabModules['./tabs/Dashboard.tsx']()) as Record<string, React.ComponentType<TabProps>>
    const Dashboard = mod.Dashboard
    const inputs = withDerivedTaxRates(EDGE_PLANS.sample)
    const { container } = render(<Dashboard inputs={inputs} update={noop} onNav={noop} reset={noop} onLaunchWizard={noop} loadPreset={noop} earliestFire={calcEarliestFIREMC(inputs, { n: 200 })} />)
    expect(container.textContent).toMatch(/Plan Success Rate/i)
    expect(container.textContent).toMatch(/\d+%Plan Success Rate[^]*(Clears|Below) the 85% bar/i)
  })
})

describe('no tab prints a broken value under edge-case plans', () => {
  for (const [name, raw] of Object.entries(EDGE_PLANS)) {
    it(name, async () => {
      const inputs = withDerivedTaxRates(raw)
      const earliestFire = calcEarliestFIREMC(inputs, { n: 200 })
      const problems: string[] = []
      for (const { path } of MANIFEST) {
        const mod = (await tabModules[`./tabs/${path}.tsx`]()) as Record<string, React.ComponentType<TabProps>>
        const Tab = mod[path]
        const props: TabProps = { inputs, update: noop, onNav: noop, reset: noop, onLaunchWizard: noop, loadPreset: noop, scenarios: [], earliestFire }
        let text = ''
        try {
          const { container } = render(<Tab {...props} />)
          text = container.textContent ?? ''
        } catch (e) {
          problems.push(`${path}: threw ${(e as Error).message}`)
        }
        cleanup()
        for (const hit of scan(text)) problems.push(`${path}: ${hit}`)
      }
      expect(problems).toEqual([])
    }, 120_000)
  }
})
