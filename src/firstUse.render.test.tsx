import { describe, it, expect } from 'vitest'
import React from 'react'
import { renderToString } from 'react-dom/server'
import { ContribOptimizer } from './tabs/ContribOptimizer'
import { Scenarios } from './tabs/Scenarios'
import { SSOptimizer } from './tabs/SSOptimizer'
import { FireSummary } from './tabs/FireSummary'
import { calcCashFlow, withDerivedTaxRates } from './calc/engine'
import { fmt$ } from './format/index'
import { BASE } from './calc/__fixtures__/baseInputs'
import { DEFAULTS_VINTAGE } from './state/defaults'
import type { FireInputs, TabProps } from './types/index'

const noop = () => {}
const html = (Tab: (props: TabProps) => React.JSX.Element, over: Partial<FireInputs>): string =>
  renderToString(<Tab inputs={{ ...BASE, ...over }} update={noop} onNav={noop} reset={noop} onLaunchWizard={noop} loadPreset={noop} />).replace(/<!-- -->/g, '')

describe('labels a first-time plan shows', () => {
  it('names the 401(k) limit by the year of the tax figures, not the calendar year', () => {
    expect(html(ContribOptimizer, { currentYear: DEFAULTS_VINTAGE - 1 })).toContain(`IRS ${DEFAULTS_VINTAGE}<`)
  })

  it('does not print a claiming age of 0 on FIRE Summary', () => {
    const blank = html(FireSummary, { p1SS: 0, p1SSAge: 0 })
    expect(blank).toContain(`${BASE.p1Name} SS<`)
    expect(blank).not.toContain('SS at 0')
    expect(html(FireSummary, { p1SS: 24_000, p1SSAge: 67 })).toContain(`${BASE.p1Name} SS at 67`)
  })
})

describe('Contributions shows what the plan really puts in', () => {
  const LIMITS = { irs401kLimit: 25_000, irs401kCatchupLimit: 8_000, irs401kSuperCatchupLimit: 12_000 }
  const solo = { ...LIMITS, p2Enabled: 0 as const, p1Salary: 200_000, p1ContribRate: 0.4, p1RetireAge: 67 }
  const paid = (over: Partial<FireInputs>) => calcCashFlow(withDerivedTaxRates({ ...BASE, ...over }))

  it.each([[45, '$25,000', false], [52, '$33,000', true], [61, '$37,000', true]] as const)('at %i the limit and the amount are %s', (p1Age, limit, catchUp) => {
    const out = html(ContribOptimizer, { ...solo, p1Age })
    expect(out).toContain(`${limit}/yr`)
    expect(out.split(limit)).toHaveLength(3)
    expect(out.includes('with catch-up')).toBe(catchUp)
    expect(fmt$(paid({ ...solo, p1Age }).p1Parts.k401)).toBe(limit)
  })

  it('names both limits when a couple has different ones, and one when they match', () => {
    const couple = { ...solo, p2Enabled: 1 as const, p1Name: 'Alex', p2Name: 'Jordan', p2Salary: 200_000, p2ContribRate: 0.4, p2RetireAge: 67 }
    const out = html(ContribOptimizer, { ...couple, p1Age: 45, p2Age: 52 })
    expect(out).toContain('$25,000 / $33,000')
    expect(out).toContain(`Alex / Jordan (with catch-up), IRS ${DEFAULTS_VINTAGE}`)
    expect(html(ContribOptimizer, { ...couple, p1Age: 52, p2Age: 61 })).toContain(`Alex / Jordan, IRS ${DEFAULTS_VINTAGE}, with catch-up`)
    expect(html(ContribOptimizer, { ...couple, p1Age: 45, p2Age: 46 })).toContain(`IRS ${DEFAULTS_VINTAGE}<`)
  })

  it('follows a career break and a retirement', () => {
    const onBreak = { ...solo, p1Age: 45, p1BreakEnabled: 1 as const, p1BreakStartAge: 44, p1BreakEndAge: 47, p1BreakIncome: 10_000 }
    expect(html(ContribOptimizer, onBreak)).toContain(`${fmt$(paid(onBreak).p1Parts.k401)}/yr`)
    expect(paid(onBreak).p1Parts.k401).toBe(4_000)
    expect(html(ContribOptimizer, { ...solo, p1Age: 68 })).toContain('$0/yr')
  })
})

describe('advice stops once the choice is made', () => {
  it('Contributions marks the current rate even when it is not one of the usual steps', () => {
    expect(html(ContribOptimizer, { p1ContribRate: 0.07 })).toMatch(/★<\/span>7(\.0)?%/)
  })

  it('Contributions compares nothing once person 1 has retired', () => {
    const out = html(ContribOptimizer, { p1Age: 63, p1RetireAge: 62 })
    expect(out).toContain('has retired')
    expect(out).not.toMatch(/Retire \d/)
  })

  it('What-If drops retirement ages before today', () => {
    const out = html(Scenarios, { p1Age: 57, p1RetireAge: 60 })
    const ages = [...out.matchAll(/<tr[^>]*><td>(?:★ )?(\d+) \/ /g)].map(m => Number(m[1]))
    expect(ages).toContain(58)
    expect(Math.min(...ages)).toBeGreaterThanOrEqual(57)
  })

  it('SS Optimizer says someone is collecting instead of naming a better age in the past', () => {
    const out = html(SSOptimizer, { p2Enabled: 0, p1Age: 72, p1BirthYear: 1954, p1SS: 30_000, p1SSAge: 66 })
    expect(out).toContain('already collecting (claimed at 66)')
    expect(out).not.toContain('optimal claim age')
    expect(out).not.toContain('lifetime gain')
  })
})
