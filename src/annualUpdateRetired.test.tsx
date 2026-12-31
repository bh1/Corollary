// @vitest-environment jsdom
import { describe, it, expect, afterEach, beforeEach, vi } from 'vitest'
import React from 'react'
import { render, screen, fireEvent, cleanup } from '@testing-library/react'
import { TopBar } from './components/TopBar'
import { SetupWizard } from './components/SetupWizard'
import { useInputsStore } from './state/store'
import { DEF, DEFAULTS_VINTAGE } from './state/defaults'
import { materializeStateSnapshot } from './state/stateTaxSnapshot'
import { STATE_TAX_TABLE_YEAR } from './constants/stateIncomeTax'
import { withDerivedTaxRates } from './calc/tax'
import { getPlanAlerts } from './utils/planWarnings'
import { SECTIONS } from './tabs/Glossary'
import * as inputFields from './tabs/inputFields'
import type { FieldDef } from './tabs/inputFields'
import type { FireInputs } from './types/index'

vi.mock('./state/storage', async (orig) => {
  const actual = await orig<typeof import('./state/storage')>()
  return { ...actual, storage: { loadActive: vi.fn(), saveActive: vi.fn().mockResolvedValue(undefined) } }
})

vi.stubGlobal('ResizeObserver', class { observe() {} unobserve() {} disconnect() {} })

const ANNUAL_UPDATE = /annual[- ]update/i

afterEach(() => {
  cleanup()
  vi.useRealTimers()
})

beforeEach(() => {
  useInputsStore.getState().reset()
  localStorage.clear()
})

describe('no reachable Annual Update Wizard UI', () => {
  it('the Settings menu has no annual update entry', () => {
    const { inputs, reset } = useInputsStore.getState()
    render(
      <TopBar
        activeTab="dashboard"
        onNav={() => {}}
        onExport={async () => 'saved'}
        onReadImport={async () => ({ ok: true, inputs, dropped: [] })}
        onApplyImport={async () => {}}
        onClearBackups={async () => ({ ok: true, removed: 0 })}
        onEraseAll={async () => {}}
        currentYear={DEFAULTS_VINTAGE}
        scenarios={[]}
        onOpenScenarios={() => {}}
        onOpenReport={() => {}}
        theme="dark"
        onThemeChange={() => {}}
        inputs={inputs}
        reset={reset}
      />,
    )
    fireEvent.click(screen.getByText(/Settings/))
    expect(screen.getByText(/Plan summary \(PDF\)/)).toBeTruthy()
    expect(document.body.textContent).not.toMatch(ANNUAL_UPDATE)
  })

  it.each([0, 1] as const)('no Setup Wizard step mentions it (p2Enabled %i)', (p2Enabled) => {
    useInputsStore.getState().update('p2Enabled', p2Enabled)
    function Harness(): React.JSX.Element {
      const raw = useInputsStore(s => s.inputs)
      const update = useInputsStore(s => s.update)
      const loadPreset = useInputsStore(s => s.loadPreset)
      return (
        <SetupWizard
          inputs={withDerivedTaxRates(raw)}
          update={update}
          loadPreset={loadPreset}
          reset={() => {}}
          onComplete={() => {}}
          onCompleteToTab={() => {}}
          onDismiss={() => {}}
          onGoToInputs={() => {}}
          onOpenInputsSection={() => {}}
          onStartTour={() => {}}
        />
      )
    }
    render(<Harness />)
    expect(document.body.textContent).not.toMatch(ANNUAL_UPDATE)
    fireEvent.click(screen.getByRole('button', { name: 'Walk me through it' }))
    for (let n = 1; n <= 5; n++) {
      expect(screen.getByText(`Step ${n} of 5`)).toBeTruthy()
      expect(document.body.textContent).not.toMatch(ANNUAL_UPDATE)
      if (n === 4) fireEvent.change(document.getElementById('state-tax-select')!, { target: { value: 'CA' } })
      fireEvent.click(screen.getByRole('button', { name: /Next →|See your plan →/ }))
      const anyway = screen.queryByRole('button', { name: 'Continue anyway →' })
      if (anyway) fireEvent.click(anyway)
    }
    expect(screen.getByText('Your Plan')).toBeTruthy()
    expect(document.body.textContent).not.toMatch(ANNUAL_UPDATE)
  })

  it('getPlanAlerts raises no annual-update message or launch action for stale figures', () => {
    const filled: FireInputs = { ...DEF, p1Salary: 120000, p1Trad401kBalance: 300000, annualSpend: 60000, stateTaxSelection: materializeStateSnapshot('CA') }
    const staleStamp = { ...filled, lastAnnualUpdateYear: DEFAULTS_VINTAGE - 3 }
    const staleState = { ...filled, stateTaxSelection: { ...materializeStateSnapshot('CA'), tableYear: STATE_TAX_TABLE_YEAR - 1 } }
    const both = { ...staleStamp, stateTaxSelection: staleState.stateTaxSelection }
    for (const year of [DEFAULTS_VINTAGE, DEFAULTS_VINTAGE + 1]) {
      vi.useFakeTimers({ toFake: ['Date'] })
      vi.setSystemTime(new Date(year, 0, 2, 12))
      for (const I of [staleStamp, staleState, both]) {
        const out = getPlanAlerts(withDerivedTaxRates(I))
        for (const a of out) {
          expect(a.message).not.toMatch(ANNUAL_UPDATE)
        }
      }
      vi.useRealTimers()
    }
  })

  it('no Glossary entry mentions it', () => {
    expect(SECTIONS.length).toBeGreaterThan(0)
    expect(JSON.stringify(SECTIONS)).not.toMatch(ANNUAL_UPDATE)
  })

  it('no input field tip mentions it', () => {
    const isFieldDef = (v: unknown): v is FieldDef =>
      typeof v === 'object' && v !== null && 'key' in v && 'label' in v
    const defs = Object.values(inputFields).flatMap(v => (Array.isArray(v) ? v : [v])).filter(isFieldDef)
    expect(defs.length).toBeGreaterThan(50)
    const tips = defs.map(d => d.tip).filter((t): t is string => typeof t === 'string')
    expect(tips.length).toBeGreaterThan(50)
    for (const tip of tips) expect(tip).not.toMatch(ANNUAL_UPDATE)
  })
})
