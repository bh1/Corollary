import { describe, it, expect, vi, afterAll } from 'vitest'
import { renderToString } from 'react-dom/server'
import { createElement } from 'react'
import { ACAHealthcare } from './tabs/ACAHealthcare'
import { calcProjection } from './calc/engine'
import { deriveAges } from './state/store'
import { DEF, AVERAGE_COUPLE_PRESET } from './state/defaults'
import type { FireInputs, TabProps } from './types/index'

const noop = () => {}
const propsFor = (inputs: FireInputs): TabProps => ({
  inputs,
  update: noop,
  onNav: noop,
  reset: noop,
  onLaunchWizard: noop,
  loadPreset: noop,
})

const couple = (overrides: Partial<FireInputs> = {}): FireInputs =>
  deriveAges({ ...DEF, ...AVERAGE_COUPLE_PRESET, acaMAGI: 0, ...overrides })

// ChartCanvas reads getComputedStyle during render; charts themselves build in useEffect,
// which renderToString never runs.
const installShim = () => {
  vi.stubGlobal('document', { documentElement: {} })
  vi.stubGlobal('getComputedStyle', () => ({ getPropertyValue: () => '' }))
}

const render = (inputs: FireInputs): string => {
  installShim()
  return renderToString(createElement(ACAHealthcare, propsFor(inputs)))
}

describe('ACA tab render', () => {
  afterAll(() => {
    vi.unstubAllGlobals()
    expect(typeof document).toBe('undefined')
  })

  it('folds the ACA inputs to one line once a benchmark premium is entered', () => {
    const html = render(couple({ benchmarkPremium: 21000 }))
    expect(html).toContain('aria-expanded="false"')
    expect(html).toContain('$21,000')
    expect(html).not.toContain('Withdrawal order in ACA years')
  })

  it('hosts the ACA inputs card above the calculator, with the partner-only rows for a couple', () => {
    const html = render(couple({ benchmarkPremium: 0 }))
    expect(html).toContain('ACA inputs')
    expect(html).toContain('Withdrawal order in ACA years')
    expect(html).toContain('draw Roth before taxable')
    expect(html).toContain('Benchmark quote')
    expect(html.indexOf('ACA inputs')).toBeLessThan(html.indexOf('ACA subsidy calculator'))
  })

  it('lists a taxable IRA conversion under Roth conversions, not other income', () => {
    const html = render(couple({ p1RothConvertOn: 0, p2RothConvertOn: 0, p1TradIraBalance: 900_000, p1TradIraConvertAmt: 12_345 }))
    expect(html).toMatch(/Roth conversions: (<!-- -->)?\$12,345/)
  })

  it('hides the partner-only quote and Roth-first rows for a solo plan', () => {
    const html = render(couple({ p2Enabled: 0, benchmarkPremium: 0 }))
    expect(html).toContain('Withdrawal order in ACA years')
    expect(html).not.toContain('draw Roth before taxable')
    expect(html).not.toContain('Person 2 today')
  })

  it('renders the year-by-year table without NaN', () => {
    const html = render(couple())
    expect(html).not.toMatch(/NaN|Infinity/)
    expect(html).toContain('ACA by year')
  })

  it('headlines the first ACA year from the projection, not a snapshot of today', () => {
    // P1 retires well before P2, so P2's wages sit in household MAGI in the first ACA year.
    const I = couple({ p1RetireAge: 55, p2RetireAge: 65, p2Salary: 90000 })
    const first = calcProjection(I).find(r => r.acaApplies)!
    expect(first.acaWages).toBeGreaterThan(0)
    const html = render(I)
    expect(html).toContain(`${Math.round(first.acaFplPct * 100)}%`)
    expect(html).toContain('Earnings still counted')
  })

  it('drops the spouse\'s wages from the table once they retire', () => {
    const I = couple({ p1RetireAge: 55, p2RetireAge: 60, p2Salary: 90000 })
    const rows = calcProjection(I).filter(r => r.acaApplies)
    expect(rows.some(r => r.acaWages > 0)).toBe(true)
    expect(rows.some(r => r.acaWages === 0)).toBe(true)
    const html = render(I)
    expect(html).toMatch(new RegExp(`${I.p2Name} retires`))
  })

  it('shows only a note and Medicare costs when nobody retires before Medicare', () => {
    const I = couple({ p1RetireAge: 70, p2RetireAge: 70 })
    const html = render(I)
    expect(html).not.toMatch(/NaN|Infinity/)
    expect(html).not.toContain('ACA by year')
    expect(html).toContain('no marketplace premium or subsidy to work out')
    expect(html).toContain('Medicare costs in the plan')
    for (const gone of ['ACA subsidy calculator', '← you', 'Medicaid', 'FPL', 'MAGI']) expect(html).not.toContain(gone)
  })

  it('does the same for a household already on Medicare, even with a MAGI typed in', () => {
    const html = render(couple({ p1BirthYear: new Date().getFullYear() - 69, p1RetireAge: 63, p2BirthYear: new Date().getFullYear() - 67, p2RetireAge: 64, acaMAGI: 20000, benchmarkPremium: 22000 }))
    expect(html).toContain('no marketplace premium or subsidy to work out')
    expect(html).not.toContain('Medicaid')
  })

  it('prices the headline in the first ACA year\'s dollars, matching the table\'s first row', () => {
    const I = couple({ p1RetireAge: 55, p2RetireAge: 55, acaMAGI: 0, benchmarkPremium: 24000, acaStateExpanded: 0 })
    const first = calcProjection(I).find(r => r.acaApplies)!
    expect(first.acaNetPremium).toBeGreaterThan(0)
    const html = render(I)
    expect(html).not.toMatch(/NaN|Infinity/)
    expect(html).toContain(`$${Math.round(first.acaNetPremium).toLocaleString('en-US')}`)
  })

  it('keeps the manual MAGI override on the headline', () => {
    const I = couple({ acaMagiAuto: 0, acaMAGI: 45000 })
    const html = render(I)
    expect(html).toContain('(manual)')
  })
  it('offers the guided setup and editable ACA inputs', () => {
    const html = render(couple({ benchmarkPremium: 0 }))
    expect(html).toContain('Guided ACA setup')
    expect(html).toContain('Household size')
    expect(html).toMatch(/<input[^>]*>/)
  })

  it('prompts for a benchmark only while none is on file', () => {
    expect(render(couple({ p1RetireAge: 55, p2RetireAge: 55, benchmarkPremium: 0 }))).toContain('No benchmark premium yet')
    expect(render(couple({ p1RetireAge: 55, p2RetireAge: 55, benchmarkPremium: 24000 }))).not.toContain('No benchmark premium yet')
  })
  it('starts the ACA table the year the working partner retires, not at the covered person\'s retirement', () => {
    const I = couple({ p1RetireAge: 55, p2RetireAge: 62, p1CoveredByPartnerPlan: 1, acaMAGI: 0 })
    const proj = calcProjection(I)
    const first = proj.find(r => r.acaApplies)!
    expect(first.p2ret).toBe(true)
    const covered = proj.filter(r => r.p1ret && !r.p2ret && r.p1age < 65)
    expect(covered.length).toBeGreaterThan(0)
    const html = render(I)
    expect(html).toContain(`>${first.year}</td>`)
    for (const r of covered) expect(html).not.toContain(`>${r.year}</td>`)
  })
  it('explains the withdrawal order in use and why, with every option listed', () => {
    const I = couple({ p1RetireAge: 55, p2RetireAge: 55, benchmarkPremium: 24000, acaTaxFreeFirst: 2 })
    const html = render(I)
    expect(html).toContain('How your withdrawals are set up, and why')
    expect(html).toContain('Taxable, then Roth')
    expect(html).toContain('In use')
    expect(html).toContain('Why:')
    expect(html).toContain('Watch:')
    expect(html).not.toMatch(/NaN|Infinity/)
  })

  it('leaves the withdrawal explainer out when nobody retires before Medicare', () => {
    expect(render(couple({ p1RetireAge: 66, p2RetireAge: 67 }))).not.toContain('How your withdrawals are set up')
  })
})
