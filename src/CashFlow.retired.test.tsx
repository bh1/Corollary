import { describe, it, expect, vi } from 'vitest'
import { renderToString } from 'react-dom/server'
import { createElement } from 'react'
import { BASE } from './calc/__fixtures__/baseInputs'
import { calcCashFlow, calcProjection, withDerivedTaxRates } from './calc/engine'
import { fmt$, fmtK, fmtPct } from './format/index'
import type { FireInputs } from './types/index'

vi.mock('./components/ChartCanvas', () => ({ ChartCanvas: () => null, chartDefaults: () => ({}), getCC: () => ({}), makeGradient: () => '' }))

const { CashFlow } = await import('./tabs/CashFlow')
const { Projection, extractMilestones } = await import('./tabs/Projection')
const { buildPlanReport } = await import('./report/buildPlanReport')

const text = (tab: unknown, I: FireInputs) => renderToString(createElement(tab as never, { inputs: I, onNav: () => {} } as never)).replace(/<!-- -->/g, '')

const couple = withDerivedTaxRates({
  ...BASE, p1Age: 67, p1BirthYear: BASE.currentYear - 67, p1RetireAge: 62, p2Age: 65, p2BirthYear: BASE.currentYear - 65, p2RetireAge: 63,
  p1Trad401kBalance: 1_100_000, p1TaxableBalance: 400_000, p2NetSEEarnings: 9000,
  p1SS: 26_000, p1SSAge: 66, p2SS: 14_000, p2SSAge: 67, annualSpend: 71_000, p1MedicareCost: 5200, p2MedicareCost: 5200,
  pensions: [{ label: 'Plan', person: 'p2', monthlyAmount: 500, startAge: 65, colaPct: 0, survivorContinuationPct: 0 }],
} as FireInputs)

describe('a household where everyone has retired', () => {
  const now = calcProjection(couple)[0]

  it('gets the same portfolio draw on Cash Flow, the Projection and the Plan Summary', () => {
    expect(now.netDraw).toBeGreaterThan(0)
    expect(text(CashFlow, couple)).toMatch(new RegExp(`Paid from the portfolio(?:(?!class="k").)*?${fmt$(now.netDraw).replace('$', '\\$')}`))
    expect(text(Projection, couple)).toContain('Yearly draw')
    const report = buildPlanReport(couple, { mc: null, earliestFire: null })
    expect(report.projection[0].netDraw).toBe(fmtK(now.netDraw))
    expect(report.headline.find(k => k.label === 'Retirement savings rate')?.value).toBe('—')
    expect(report.headline.some(k => k.label === 'Portfolio today')).toBe(true)
    expect(report.targets.some(t => /coast/i.test(t.label))).toBe(false)
  })

  it('counts Social Security and pensions, and shows no gap in pay or savings rate', () => {
    const out = text(CashFlow, couple)
    expect(out).toContain('Alex Social Security')
    expect(out).toContain('Pensions')
    expect(out).toContain('Retired · no earned income')
    expect(out).not.toMatch(/Gap in this year/)
    expect(out).not.toMatch(/Gap|after tax, housing, spend & Roth/)
  })

  it('adds a working partner\'s pay to the retired one\'s income, with the savings rate on pay', () => {
    const I = withDerivedTaxRates({ ...couple, p2RetireAge: 70, p2Salary: 38_000, p2ContribRate: 0.06 } as FireInputs)
    const draw = calcProjection(I)[0].netDraw
    const out = text(CashFlow, I)
    expect(out).toContain('Jordan pay')
    expect(out).toContain('Alex Social Security')
    expect(out).toContain('Alex has retired')
    expect(draw).toBeGreaterThan(0)
    expect(out).toContain(fmt$(draw))
    expect(out).toContain(fmtPct(calcCashFlow(I).savingsRate))
    expect(out).not.toMatch(/after tax, housing, spend & Roth|Gap in this year|no earned income/)
  })

  it('keeps the working-life view while everyone still works', () => {
    const out = text(CashFlow, { ...couple, p1RetireAge: 70, p2RetireAge: 70 })
    expect(out).toMatch(/(Left over|Gap).*after tax, housing, spend &(amp;)? Roth/s)
    expect(out).not.toContain('Paid from the portfolio')
  })

  it('lists both retirements on the Projection at the ages they happened, with the year', () => {
    const ms = extractMilestones(calcProjection(couple), couple)
    const at = (label: string) => ms.find(m => m.label === label)
    expect(at('Alex retired')).toMatchObject({ age: 62, ownAge: 62, year: now.year - 5 })
    expect(at('Jordan retired')).toMatchObject({ age: 65, ownAge: 63, year: now.year - 2 })
    expect(at('Jordan claims SS')).toMatchObject({ age: 69, ownAge: 67, year: now.year + 2 })
    expect(text(Projection, couple)).toContain(`age 67 · ${now.year + 2}`)
  })

  it('drops milestones past the end of the plan', () => {
    const short = { ...couple, p2Enabled: 0, p1LifeExp: 72 } as FireInputs
    expect(extractMilestones(calcProjection(short), short).some(m => /RMD/.test(m.label))).toBe(false)
  })
})
