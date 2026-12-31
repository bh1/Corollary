// @vitest-environment jsdom
import { describe, it, expect, afterEach, vi } from 'vitest'
import React from 'react'
import { render, cleanup, screen } from '@testing-library/react'
import { Projection } from './tabs/Projection'
import { TaxWithdrawal } from './tabs/TaxWithdrawal'
import { calcProjection, withDerivedTaxRates } from './calc/engine'
import { lifetimeTaxAndPremiums } from './utils/taxChartSeries'
import { DEF, AVERAGE_COUPLE_PRESET } from './state/defaults'
import { BASE } from './calc/__fixtures__/baseInputs'
import { fmt$ } from './format/index'
import type { FireInputs } from './types/index'

vi.mock('./components/ChartCanvas', () => ({
  ChartCanvas: () => null,
  chartDefaults: () => ({ plugins: { tooltip: {}, legend: {} }, scales: { x: { ticks: {}, grid: {} }, y: { ticks: {}, grid: {} } } }),
  getCC: () => new Proxy({}, { get: () => '#888888' }),
}))
vi.stubGlobal('Worker', class { onmessage = null; postMessage() {} terminate() {} addEventListener() {} removeEventListener() {} })
vi.stubGlobal('ResizeObserver', class { observe() {} unobserve() {} disconnect() {} })

afterEach(cleanup)

// The sample couple retiring at 52, drawing taxable money first with no conversions: harvesting saves tax here.
const plan = withDerivedTaxRates({
  ...DEF, ...AVERAGE_COUPLE_PRESET, currentYear: 2026, p1Age: 30, p2Age: 30, p1RetireAge: 52, p2RetireAge: 52,
  retirementPretaxFirst: 0, p1RothConvertOn: 0, p2RothConvertOn: 0,
} as FireInputs)
const noop = () => {}
const renderTab = (I: FireInputs) => render(<TaxWithdrawal inputs={I} update={noop} onNav={noop} reset={noop} onLaunchWizard={noop} loadPreset={noop} />)
const harvestedColumn = (I: FireInputs): boolean => {
  localStorage.setItem('corollary_projection_all_columns', '1')
  const { container, unmount } = render(<Projection inputs={I} update={noop} onNav={noop} reset={noop} onLaunchWizard={noop} loadPreset={noop} />)
  const shown = [...container.querySelectorAll('th')].some(h => h.textContent === 'Gains harvested')
  unmount()
  localStorage.clear()
  return shown
}

describe('Withdrawal Sequencing with 0% gain harvesting', () => {
  it('adds the saved KPI, and the harvested column to the Projection, only with harvesting on', () => {
    renderTab({ ...plan, gainHarvestOn: 0 })
    expect(harvestedColumn({ ...plan, gainHarvestOn: 0 })).toBe(false)
    expect(screen.queryByText('Tax and premiums saved')).toBeNull()
    cleanup()

    const I = { ...plan, gainHarvestOn: 1 as const }
    renderTab(I)
    expect(harvestedColumn(I)).toBe(true)
    expect(screen.getByText('Tax and premiums saved')).toBeTruthy()
    const saved = lifetimeTaxAndPremiums(calcProjection({ ...I, gainHarvestOn: 0 })) - lifetimeTaxAndPremiums(calcProjection(I))
    expect(saved).toBeGreaterThan(0)
    expect(screen.getByText(fmt$(saved))).toBeTruthy()
  })

  it('says so when harvesting costs more than it saves', () => {
    // A retiree on Social Security with modest spending: each harvest makes benefits taxable and pays 9% state tax,
    // and the gains it resets would never have been taxed at 15% anyway.
    const I = withDerivedTaxRates({
      ...BASE, gainHarvestOn: 1, p2Enabled: 0, filingStatus: 'single', p1Age: 67, p1BirthYear: 1959, p1RetireAge: 60, p1LifeExp: 95,
      p1Salary: 0, p1Bonus: 0, p1SS: 30_000, p1SSAge: 67, p1Trad401kBalance: 0, p1Roth401kBalance: 0, p1TradIraBalance: 0, p1RothIraBalance: 0,
      p1HsaBalance: 0, p1CashBalance: 0, p1TaxableBalance: 1_000_000, taxableGainFraction: 0.6, annualSpend: 40_000, currentAnnualSpend: 40_000,
      stateTaxSelection: null, stateTaxRate: 0.09, benchmarkPremium: 0, acaCapitalGains: 0, p1RothConvertOn: 0, rothMode: 'fixed',
    } as FireInputs)
    const saved = lifetimeTaxAndPremiums(calcProjection({ ...I, gainHarvestOn: 0 })) - lifetimeTaxAndPremiums(calcProjection(I))
    expect(saved).toBeLessThan(0)
    renderTab(I)
    expect(screen.getByText('costs more than it saves')).toBeTruthy()
  })
})
