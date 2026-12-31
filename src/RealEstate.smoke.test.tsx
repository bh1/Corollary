import { describe, it, expect, vi, afterAll } from 'vitest'
import { renderToString } from 'react-dom/server'
import { createElement } from 'react'
import { RealEstate } from './tabs/RealEstate'
import { deriveAges } from './state/store'
import { DEF, AVERAGE_COUPLE_PRESET } from './state/defaults'
import { calcProjection, homeParts } from './calc/engine'
import { fmtK, fmt$ } from './format/index'
import type { FireInputs, TabProps } from './types/index'

const homeBase = (over: Partial<FireInputs>): FireInputs =>
  deriveAges({
    ...DEF, ...AVERAGE_COUPLE_PRESET,
    homeEnabled: 1, homePurchasePrice: 500000, homeDownPct: 0.2, homeMortgageRate: 0.05, homePurchaseP1Age: 40,
    ...over,
  })

const render = (inputs: FireInputs): string => {
  const noop = () => {}
  const props: TabProps = {
    inputs, update: noop, onNav: noop, reset: noop, onLaunchWizard: noop, loadPreset: noop,
  }
  vi.stubGlobal('document', { documentElement: {} })
  vi.stubGlobal('getComputedStyle', () => ({ getPropertyValue: () => '' }))
  return renderToString(createElement(RealEstate, props))
}

const kpiValueText = (html: string, label: string): string => {
  const m = html.match(new RegExp(`class="kl">${label}(?:(?!class="kl")[\\s\\S])*?class="kv[^"]*">([^<]+)<`))
  if (!m) throw new Error(`no KPI "${label}" in Real Estate render output`)
  return m[1]
}

describe('Real Estate tab — home equity at retirement KPI', () => {
  afterAll(() => {
    vi.unstubAllGlobals()
  })

  it('quotes the equity the sale releases, not the post-sale $0, when the home sells at retirement', () => {
    const sold = homeBase({ homeKeepAtRetire: 0 })
    const retireRow = (I: FireInputs) => calcProjection(I).find((r) => r.p1age === I.p1RetireAge)!
    const released = retireRow({ ...sold, homeKeepAtRetire: 1 }).homeEquity
    expect(retireRow(sold).homeEquity).toBe(0)
    expect(released).toBeGreaterThan(0)
    const html = render(sold)
    expect(kpiValueText(html, 'Home equity at retire')).toBe(fmtK(released))
    expect(html).toContain('released to taxable on sale')
  })

  it('quotes the retirement-row equity when the house is kept', () => {
    const kept = homeBase({ homeKeepAtRetire: 1 })
    const equity = calcProjection(kept).find((r) => r.p1age === kept.p1RetireAge)!.homeEquity
    const html = render(kept)
    expect(kpiValueText(html, 'Home equity at retire')).toBe(fmtK(equity))
    expect(html).not.toContain('released to taxable on sale')
  })
})

describe('Real Estate tab — a home owned now', () => {
  afterAll(() => {
    vi.unstubAllGlobals()
  })
  const owned = homeBase({ homeOwnedNow: 1, homeValueToday: 560000, homeBalanceOwed: 253000, homeMonthlyPI: 1398, homeYearsLeft: 21, homePurchasePrice: 0, homeExtraMonthlyPayment: 0, homeInsurance: 1200 })

  it('shows the value, the equity today and the years left instead of the purchase', () => {
    const html = render(owned)
    expect(kpiValueText(html, 'Home value today')).toBe(fmtK(560000))
    expect(kpiValueText(html, 'Home equity today')).toBe(fmtK(307000))
    expect(html).toContain('21 years left')
    expect(html).not.toContain('Down payment')
    expect(html).not.toContain('Total all-in cost')
  })

  it('says how the home value moves in the chart note', () => {
    expect(render(homeBase({ homeAppreciation: 0 }))).toContain('Home value held constant')
    const grows = render(homeBase({ homeAppreciation: 0.01 }))
    expect(grows).toContain('Home value changes by 1.0% a year beyond inflation')
    expect(grows).not.toContain('held constant')
  })

  it('says a home with nothing owed is paid off', () => {
    const html = render({ ...owned, homeBalanceOwed: 0 })
    expect(kpiValueText(html, 'Mortgage payoff')).toBe('Paid off')
    expect(html).toContain('Monthly tax and insurance')
  })
})

describe('Real Estate tab — monthly cost vs. rent', () => {
  afterAll(() => {
    vi.unstubAllGlobals()
  })
  const cost = (over: Partial<FireInputs>) => homeBase({ homePropertyTaxPct: 0.012, homeInsuranceMaint: 6000, homeInsurance: 2400, homeExtraMonthlyPayment: 0, currentAnnualRent: 24000, ...over })

  it('shows the payment with escrow, the cost to hold and the gap to rent', () => {
    const I = cost({})
    const h = homeParts(I)
    const html = render(I)
    expect(kpiValueText(html, 'Monthly mortgage payment')).toBe(fmt$(h.monthlyPayment))
    expect(kpiValueText(html, 'Monthly cost to hold')).toBe(fmt$(h.monthlyHold))
    expect(html).toContain('Owning costs more by')
    expect(html).toContain(fmt$(h.monthlyHold - 2000))
  })

  it('lists PMI when it is owed, and points to it when a small down payment has none', () => {
    const html = render(cost({ homeDownPct: 0.1, homePmiPct: 0.006 }))
    expect(html).toContain('+ PMI')
    expect(html).toContain('Ends around')
    expect(render(cost({ homeDownPct: 0.1, homePmiPct: 0 }))).toContain('Not entered')
    expect(render(cost({}))).not.toContain('Not entered')
  })

  it('says insurance sits with maintenance until it is entered, and drops the comparison with no rent', () => {
    const html = render(cost({ homeInsurance: 0, currentAnnualRent: 0 }))
    expect(html).toContain('Not split out')
    expect(html).not.toContain('Your rent today')
  })
})
