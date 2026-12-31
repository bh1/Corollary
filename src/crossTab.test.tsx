// @vitest-environment jsdom
import React from 'react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { cleanup, render } from '@testing-library/react'
import { calcMonteCarlo, calcNetWorth, calcProjection, calcScenarios, retirementRow, withDerivedTaxRates } from './calc/engine'
import { TRACE_METRICS } from './calc/trace/metrics'
import { MC_DEFAULT_ITERATIONS } from './constants/financial'
import { fmtApprox, fmtK, fmtSuccess, fmtWholePct } from './format/index'
import { buildPlanReport } from './report/buildPlanReport'
import { AVERAGE_COUPLE_PRESET, DEF } from './state/defaults'
import { COMPARE_ROWS } from './tabs/compare/rows'
import { FireSummary } from './tabs/FireSummary'
import { Scenarios } from './tabs/Scenarios'
import type { FireInputs, TabProps } from './types/index'

vi.mock('./components/ChartCanvas', () => ({
  ChartCanvas: () => null,
  chartDefaults: () => ({ plugins: { tooltip: {} }, scales: {} }),
  getCC: () => ({}),
}))
vi.stubGlobal('Worker', class { postMessage() {} terminate() {} addEventListener() {} removeEventListener() {} })
vi.stubGlobal('ResizeObserver', class { observe() {} unobserve() {} disconnect() {} })
afterEach(cleanup)

const raw = { ...DEF, ...AVERAGE_COUPLE_PRESET } as FireInputs
const couple = { ...raw, p1Age: raw.currentYear - raw.p1BirthYear, p2Age: raw.currentYear - raw.p2BirthYear }
const short = { ...couple, p1LifeExp: 84, p2LifeExp: 84 }

describe.each([['the sample couple', couple], ['a plan that ends before 90', short]] as [string, FireInputs][])('one plan, one value and one name on every screen: %s', (_name, plan) => {
  const I = withDerivedTaxRates(plan) as FireInputs
  const proj = calcProjection(I)
  const target = retirementRow(proj, I.p1RetireAge).fireTarget
  const mine = calcScenarios(I).find((s) => s.isCurrent)!
  const mc = calcMonteCarlo(I, MC_DEFAULT_ITERATIONS)
  const report = buildPlanReport(I, { mc, earliestFire: null } as never)
  const headline = (label: string) => report.headline.find((k) => k.label === label)
  const text = (el: React.JSX.Element) => render(el).container.textContent ?? ''
  const tab = { inputs: I, onNav: () => {} } as unknown as TabProps

  it('portfolio at retirement and how much of the target it covers', () => {
    expect(mine.portfolio).toBeCloseTo(retirementRow(proj, I.p1RetireAge).combined, 0)
    expect(headline('Portfolio at retirement')?.value).toBe(fmtApprox(mine.portfolio))
    expect(headline('Portfolio at retirement')?.sub).toContain(`${fmtWholePct(mine.pctFunded)} of the ${fmtApprox(target)} FIRE target before Social Security`)
    expect(text(<FireSummary {...tab} />)).toContain(`${fmtWholePct(mine.pctFunded)} funded before Social Security`)
    const whatIf = text(<Scenarios {...tab} />)
    expect(whatIf).toContain(fmtWholePct(mine.pctFunded))
    expect(COMPARE_ROWS.find((r) => r.id === 'pctFunded')!.sub).toContain('Before Social Security')
  })

  it('no screen uses the old names for the target', () => {
    expect(text(<Scenarios {...tab} />)).not.toMatch(/SS-adj|bridge-adj|gross/i)
    for (const r of COMPARE_ROWS) expect(`${r.label} ${r.sub ?? ''}`).not.toMatch(/SS-adj|bridge-adj|gross/i)
  })

  it('portfolio late in life, named with the age it is for', () => {
    const age = Math.min(90, proj[proj.length - 1].p1age)
    expect(mine.at90Age).toBe(age)
    expect(mine.portfolioAt90).toBeCloseTo(TRACE_METRICS.portfolioAt90.compute(I), 0)
    expect(headline(`Portfolio at age ${age}`) ?? report.targets.concat(report.income).find((r) => r.label === `Portfolio at age ${age}`)).toMatchObject({ value: fmtApprox(mine.portfolioAt90) })
    const summary = text(<FireSummary {...tab} />)
    expect(summary).toContain(`Portfolio at age ${age}`)
    expect(summary).toContain(fmtApprox(mine.portfolioAt90))
  })

  it('funded today, net worth and success rate in the PDF are the Dashboard’s', () => {
    expect(headline('Funded today')?.value).toBe(fmtWholePct(TRACE_METRICS.fundedNow.compute(I)))
    expect(headline('Net worth today')?.value).toBe(fmtK(calcNetWorth(proj[0])))
    expect(headline('Plan success rate')?.value).toBe(fmtSuccess(mc!.successRate))
  })
})
