// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest'
import React from 'react'
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { Projection } from './tabs/Projection'
import { TaxWithdrawal } from './tabs/TaxWithdrawal'
import { NetWorthWaterfall } from './tabs/NetWorthWaterfall'
import { SurvivorPlanning } from './tabs/SurvivorPlanning'
import { CoastFire } from './tabs/CoastFire'
import { Dashboard } from './tabs/Dashboard'
import { FireSummary } from './tabs/FireSummary'
import { calcProjection, coastCrossing, planCoastFIRE, retirementRow, withDerivedTaxRates } from './calc/engine'
import { fmtApprox, fmtWholePct } from './format/index'
import { AVERAGE_COUPLE_PRESET, DEF } from './state/defaults'
import { deriveAges } from './state/store'
import { netDrawTone } from './utils/netDrawTone'
import { BASE } from './calc/__fixtures__/baseInputs'
import type { FireInputs, TabProps } from './types/index'

vi.mock('./components/ChartCanvas', () => ({
  ChartCanvas: () => null,
  chartDefaults: () => ({ plugins: { tooltip: {}, legend: {} }, scales: { x: { ticks: {}, grid: {} }, y: { ticks: {}, grid: {} } } }),
  getCC: () => new Proxy({}, { get: () => '#888888' }),
  makeGradient: () => '#888888',
  prefersReducedMotion: () => true,
}))
class StubWorker { postMessage() {} terminate() {} addEventListener() {} removeEventListener() {} }
vi.stubGlobal('Worker', StubWorker)
vi.stubGlobal('ResizeObserver', class { observe() {} unobserve() {} disconnect() {} })

afterEach(() => { cleanup(); localStorage.clear() })

const plan = (over: Partial<FireInputs> = {}): FireInputs => withDerivedTaxRates({ ...BASE, p1Name: 'Alex', p2Name: 'Jordan', ...over })
const show = (Tab: (p: TabProps) => React.JSX.Element, inputs: FireInputs, onNav: TabProps['onNav'] = () => {}) =>
  render(<Tab inputs={inputs} update={() => {}} onNav={onNav} reset={() => {}} onLaunchWizard={() => {}} loadPreset={() => {}} />)
/** The colour class of the StatRow with this label. */
const toneOf = (label: string): string => {
  const value = [...document.querySelectorAll('.sr')].find(r => r.textContent!.startsWith(label))!.querySelector('.sv')!
  return ['green', 'amber', 'red'].find(c => value.classList.contains(c)) ?? ''
}

describe('Projection: the retirement rows say who retires', () => {
  const rows = () => [...screen.getByRole('region', { name: /projection table/ }).querySelectorAll('tbody tr')]

  it('tags each partner\'s own row in words, and the note names the colours on screen', () => {
    const I = plan({ p1RetireAge: BASE.p1Age + 21, p2RetireAge: BASE.p2Age + 27 })
    show(Projection, I)
    const tagged = rows().filter(r => /retires/.test(r.textContent!))
    expect(tagged.map(r => [r.className, within(r as HTMLElement).getByText(/retires/).textContent])).toEqual([['hl-p1', 'Alex retires'], ['hl-p2', 'Jordan retires']])
    fireEvent.click(screen.getByRole('button', { name: 'Expand all' }))
    expect(rows().filter(r => /Alex retires/.test(r.textContent!))).toHaveLength(2)
    const note = document.querySelector('.note.sec')!.textContent!
    expect(note).toContain('Blue row = Alex retires · Green row = Jordan retires')
    expect(note).not.toMatch(/purple|teal/i)
  })

  it('tags both when they retire together, and nobody already retired', () => {
    show(Projection, plan({ p1RetireAge: BASE.p1Age + 21, p2RetireAge: BASE.p2Age + 21 }))
    expect(rows().filter(r => /Alex retires.*Jordan retires/.test(r.textContent!))).toHaveLength(1)
    expect(document.body.textContent).toContain('Blue row = Alex and Jordan retire · All')
    cleanup()
    show(Projection, plan({ p1RetireAge: BASE.p1Age, p2RetireAge: BASE.p2Age + 5 }))
    expect(rows().filter(r => /Alex retires/.test(r.textContent!))).toHaveLength(0)
    expect(rows().filter(r => /Jordan retires/.test(r.textContent!))).toHaveLength(1)
    expect(document.body.textContent).toContain('Green row = Jordan retires')
    expect(document.querySelectorAll('tr.hl')).toHaveLength(0)
  })

  it('counts vehicle loans in the Debt column', () => {
    show(Projection, plan({ p1DebtBalance: 0, p2DebtBalance: 0, v1LoanBalance: 24000, v1MonthlyPayment: 100, v1LoanRate: 0 }))
    fireEvent.click(screen.getByRole('button', { name: /^All columns/ }))
    expect(rows()[0].textContent).toContain('$19,200')
  })

  it('opens on eight columns, adds the rest on request, remembers that, and leaves out a column nothing is in', () => {
    const heads = () => [...screen.getByRole('region', { name: /projection table/ }).querySelectorAll('th')].map(h => h.textContent)
    const I = plan({ p1DebtBalance: 0, p2DebtBalance: 0, v1LoanBalance: 0, v2LoanBalance: 0, lifeExpenses: [] })
    show(Projection, I)
    expect(heads()).toEqual(['Year', 'Ages', 'Phase', 'Pay', 'SS', 'Yearly draw', 'Portfolio', 'Funded, before SS'])
    const button = screen.getByRole('button', { name: /^All columns/ })
    fireEvent.click(button)
    expect(heads().slice(0, 8)).toEqual(['Year', 'Ages', 'Phase', 'Pay', 'SS', 'Yearly draw', 'Portfolio', 'Funded, before SS'])
    expect(button.textContent).toBe('Main columns')
    expect(heads()).toContain('Alex Pre-tax')
    expect(heads()).toContain('Yearly need, before SS')
    for (const empty of ['Debt', 'Debt payments', 'Life expense', 'Gains harvested', 'Dividends & interest']) expect(heads()).not.toContain(empty)
    const all = heads().length
    cleanup()
    show(Projection, I)
    expect(heads()).toHaveLength(all)
    fireEvent.click(screen.getByRole('button', { name: 'Main columns' }))
    expect(heads()).toHaveLength(8)
    expect(screen.getByRole('button', { name: `All columns (${all})` })).toBeTruthy()
  })

  it('shows the same row figures as the projection it is built from', () => {
    localStorage.setItem('corollary_projection_all_columns', '1')
    const I = plan({ p1RetireAge: BASE.p1Age + 21, p2RetireAge: BASE.p2Age + 27 })
    show(Projection, I)
    fireEvent.click(screen.getByRole('button', { name: 'Expand all' }))
    const heads = [...document.querySelectorAll('.sticky-first th')].map(h => h.textContent!)
    const proj = calcProjection(I)
    const r = proj.find(x => x.p1age === I.p1RetireAge)!
    const row = rows().find(x => x.firstElementChild!.textContent === String(r.year))!
    const cell = (h: string) => row.children[heads.indexOf(h)].textContent
    expect(cell('Portfolio')).toBe(fmtApprox(r.combined))
    expect(cell('Pay')).toBe(fmtApprox(r.p1Salary + r.p2Salary))
    expect(cell('Jordan Salary')).toBe(fmtApprox(r.p2Salary))
    expect(cell('Alex Total')).toBe(fmtApprox(r.p1Total))
    expect(cell('Yearly need, before SS')).toBe(r.grossNeed ? fmtApprox(r.grossNeed) : '—')
    expect(cell('Funded, before SS')).toBe(fmtWholePct(r.pctFunded))
  })
})

describe('Dashboard and FIRE Summary: colour follows the value, with no praise', () => {
  const rich = plan({ p1Trad401kBalance: 4_000_000, p1TaxableBalance: 2_000_000 })
  const poor = plan({ p1Trad401kBalance: 0, p2Trad401kBalance: 0, p1TaxableBalance: 0, p1Salary: 40000, p2Salary: 0, p1RetireAge: BASE.p1Age + 4, p2RetireAge: BASE.p2Age + 4 })
  const PRAISE = /on track|Fully funded|Getting close|Early stage|solid|✓/i

  it.each([['well funded', rich, 'green', 'green'], ['short', poor, 'red', 'amber']] as const)('%s plan', (_n, I, funded, draw) => {
    expect(netDrawTone(calcProjection(I), I)).toBe(draw)
    show(Dashboard, I)
    expect(toneOf('Yearly draw after Social Security')).toBe(draw)
    expect(document.querySelector('.sr .trend-ic')).toBeNull()
    expect(document.body.textContent).not.toMatch(PRAISE)
    cleanup()
    show(FireSummary, I)
    expect(toneOf('Yearly draw after Social Security')).toBe(draw)
    expect(toneOf('Funded today')).toBe(funded)
    expect(document.body.textContent).not.toMatch(PRAISE)
  })

  it('has no net-draw colour without a projection', () => expect(netDrawTone([], rich)).toBe(''))

  it('both show the same funded figures, against the target before Social Security', () => {
    const proj = calcProjection(rich)
    const now = fmtWholePct(proj[0].pctFunded)
    const atRetirement = fmtWholePct(retirementRow(proj, rich.p1RetireAge).pctFunded)
    show(Dashboard, rich)
    for (const text of [now, atRetirement, 'before Social Security', 'at a 4% withdrawal rate']) expect(document.body.textContent).toContain(text)
    cleanup()
    show(FireSummary, rich)
    expect(screen.getAllByText('Funded today').find(e => e.closest('.sr'))!.closest('.sr')!.textContent).toContain(now)
    expect(document.body.textContent).toContain(`${atRetirement} funded before Social Security, at a 4% withdrawal rate`)
  })

  it('counts vehicle loans in the Dashboard\'s total debt', () => {
    show(Dashboard, plan({ p1DebtBalance: 21000, p2DebtBalance: 13000, v1LoanBalance: 24000, v2LoanBalance: 12000 }))
    expect(screen.getByText('Total debt').closest('.sr')!.querySelector('.sv')!.textContent).toContain('$70,000')
  })
})

describe('Withdrawal Sequencing: the healthcare in the need', () => {
  const NOTE = /The Projection prices ACA years from income/
  it('says the Projection prices ACA years itself, only when it does', () => {
    show(TaxWithdrawal, plan({ p1RetireAge: 58, benchmarkPremium: 18000 }))
    expect(screen.getByText(NOTE)).toBeTruthy()
    cleanup()
    show(TaxWithdrawal, plan({ p1RetireAge: 58, benchmarkPremium: 0 }))
    expect(screen.queryByText(NOTE)).toBeNull()
    cleanup()
    show(TaxWithdrawal, plan({ p1RetireAge: 67, p2RetireAge: 67, benchmarkPremium: 18000 }))
    expect(screen.queryByText(NOTE)).toBeNull()
  })
})

describe('Net Worth: notes', () => {
  const home: Partial<FireInputs> = { homeEnabled: 1, homePurchasePrice: 400000, homePurchaseP1Age: BASE.p1Age + 1 }
  const note = () => [...document.querySelectorAll('.note.sec')].pop()!.textContent!

  it('calls the totals accounts, states housing for working and retired years, and links to the draw order', () => {
    const onNav = vi.fn()
    show(NetWorthWaterfall, plan(home), onNav)
    expect(screen.getByText('Alex accounts')).toBeTruthy()
    expect(screen.queryByText('Alex invested')).toBeNull()
    expect(note()).toContain('taxable first, then pre-tax accounts, then Roth, then HSA')
    expect(note()).toContain('While everyone is working, mortgage and housing costs are paid from pay. Once someone has retired they are added to retirement spending')
    fireEvent.click(screen.getByRole('button', { name: /Withdrawal Sequencing/ }))
    expect(onNav).toHaveBeenCalledWith('tax')
  })

  it('follows the order the plan uses, and leaves housing out without a home', () => {
    show(NetWorthWaterfall, plan({ homeEnabled: 0, retirementPretaxFirst: 1 }))
    expect(note()).toContain('pre-tax accounts first, then taxable')
    expect(note()).not.toContain('mortgage')
  })
})

it('Survivor Planning shows the share of spending it uses when the field is blank', () => {
  show(SurvivorPlanning, plan({ survivorSpendPct: 0 }))
  expect(screen.getByText('Survivor spend (70.0%)')).toBeTruthy()
  cleanup()
  show(SurvivorPlanning, plan({ survivorSpendPct: 0.8 }))
  expect(screen.getByText('Survivor spend (80.0%)')).toBeTruthy()
})

it('CoastFIRE compares no future target with today\'s balance', () => {
  show(CoastFire, plan())
  expect(document.querySelector('table')).toBeNull()
  expect(document.body.textContent).not.toMatch(/Status vs today|Need \$/)
})

describe('CoastFIRE progress gauge', () => {
  const gauge = () => screen.getByText('Progress to CoastFIRE').closest('.card')!.textContent!

  it('shows the share, the gap and the years to the age the milestones use', () => {
    const I = withDerivedTaxRates(deriveAges({ ...DEF, ...AVERAGE_COUPLE_PRESET }))
    const proj = calcProjection(I)
    const coast = planCoastFIRE(I, proj)
    const row = coastCrossing(I, proj)!
    expect(proj[0].combined).toBeLessThan(coast)
    show(CoastFire, I)
    expect(gauge()).toContain(fmtWholePct(proj[0].combined / coast))
    expect(gauge()).toContain(`About ${row.p1age - I.p1Age} years to CoastFIRE`)
    expect(gauge()).toContain(`at age ${row.p1age}, if you keep saving as planned`)
    expect(gauge()).toContain(`${fmtApprox(coast - proj[0].combined)}Still needed`)
  })

  it('says so when it is reached, never reached, or has no number', () => {
    show(CoastFire, plan({ p1Trad401kBalance: 9_000_000 }))
    expect(gauge()).toContain('CoastFIRE reached')
    expect(gauge()).not.toContain('at age')
    cleanup()
    show(CoastFire, plan({ annualSpend: 900_000 }))
    expect(gauge()).toContain('Not reached before retirement')
    cleanup()
    show(CoastFire, plan({ swr: 0 }))
    expect(gauge()).toContain('No CoastFIRE number yet')
  })
})
