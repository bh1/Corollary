// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest'
import React from 'react'
import { cleanup, render } from '@testing-library/react'
import { CashFlow } from './tabs/CashFlow'
import { calcCashFlow, calcProjection } from './calc/engine'
import { BASE } from './calc/__fixtures__/baseInputs'
import { withDerivedTaxRates } from './calc/tax'
import { fmt$ } from './format/index'
import type { FireInputs, TabProps } from './types/index'

vi.mock('./components/ChartCanvas', () => ({ ChartCanvas: () => null, chartDefaults: () => ({ plugins: { tooltip: {} }, scales: {} }), getCC: () => ({}) }))

const noop = () => {}
const solo = (over: Partial<FireInputs>): FireInputs => withDerivedTaxRates({
  ...BASE, p2Enabled: 0, filingStatus: 'single', p1Salary: 120_000, p1Bonus: 0, p1RsuGrants: [], p1NetSEEarnings: 0,
  homeEnabled: 0, currentAnnualRent: 0, currentAnnualSpend: 30_000, p1RothContrib: 0, p1MegaBackdoorContrib: 0, ...over,
})
const text = (inputs: FireInputs): string => {
  const props: TabProps = { inputs, update: noop, onNav: noop, reset: noop, onLaunchWizard: noop, loadPreset: noop }
  return render(<CashFlow {...props} />).container.textContent ?? ''
}

afterEach(cleanup)

describe('Cash Flow: what the projection does with pay left over', () => {
  it('counts plain pay as spent', () => {
    expect(text(solo({}))).toContain('The projection treats what is left over as spent, not saved.')
  })

  it('says a bonus is invested, and that only the rest counts as spent', () => {
    const inputs = solo({ p1Bonus: 0.1 })
    const cf = calcCashFlow(inputs)
    expect(cf.investedPay).toBeCloseTo(12_000 * (1 - cf.taxRate), 6)
    expect(text(inputs)).toContain(`invests bonuses and vested RSUs after tax (${fmt$(cf.investedPay)}) and treats the other ${fmt$(cf.p1Net - cf.investedPay)} left over as spent`)
  })

  it('matches the projection: extra spending leaves the balances alone, a bonus raises them', () => {
    const taxableNextYear = (i: FireInputs) => calcProjection(i)[1]!.combined
    expect(taxableNextYear(solo({ currentAnnualSpend: 40_000 }))).toBe(taxableNextYear(solo({})))
    expect(taxableNextYear(solo({ p1Bonus: 0.1 }))).toBeGreaterThan(taxableNextYear(solo({})))
  })

  it('lists no loan payments when there are none', () => {
    expect(text(solo({}))).not.toContain('Loan payments')
  })

  it('lists loan payments and names them in the shortfall', () => {
    const short = solo({ p1DebtBalance: 40_000, p1DebtMonthlyPayment: 500, currentAnnualSpend: 200_000 })
    const shown = text(short)
    expect(shown).toContain('Loan payments')
    expect(shown).toContain(`This year’s pay falls ${fmt$(calcCashFlow(short).savingsGap)} short of taxes, housing, spending, loan payments and planned contributions.`)
  })

  it('says nothing when pay falls short', () => {
    expect(text(solo({ currentAnnualSpend: 200_000 }))).not.toContain('left over as spent')
  })
})
