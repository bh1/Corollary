import { describe, it, expect } from 'vitest'
import { renderToString } from 'react-dom/server'
import { createElement } from 'react'
import { BASE } from './calc/__fixtures__/baseInputs'
import { LifeEvents } from './tabs/LifeEvents'
import { RSU } from './tabs/RSU'
import { debtPaymentsNode, debtTotalNode } from './calc/trace/dashboardParts'
import type { FireInputs } from './types/index'

describe('Life Events: overlapping long-term care episodes', () => {
  it('shows each episode its own cost, not the household total', () => {
    const care = { onsetAge: 80, durationYears: 3, insuranceMonthlyBenefit: 0 }
    const I: FireInputs = {
      ...BASE, healthcareInflationExcess: 0, p1Age: 60, p2Age: 60, p1BirthYear: 1966, p2BirthYear: 1966,
      longTermCareEvents: [{ ...care, label: 'His', person: 'p1', monthlyCost: 5000 }, { ...care, label: 'Hers', person: 'p2', monthlyCost: 8000 }],
    }
    const html = renderToString(createElement(LifeEvents, { inputs: I, onNav: () => {} } as never)).replace(/<!-- -->/g, '')
    const costs = ['His', 'Hers'].map((n) => html.match(new RegExp(`<td[^>]*>${n}<div.*?−(\\$[\\d.,]+)`))![1])
    expect(costs).toEqual(['$180,000', '$288,000'])
    expect(html).toContain('$468,000')
  })
})

describe('Life Events: one total debt and one total of debts and planned costs', () => {
  const render = (over: Partial<FireInputs>) =>
    renderToString(createElement(LifeEvents, { inputs: { ...BASE, healthcareInflationExcess: 0, ...over }, onNav: () => {} } as never)).replace(/<!-- -->/g, '')
  const tiles = (html: string) => Object.fromEntries([...html.matchAll(/class="kl">([^<]+)(?:(?!class="kl")[\s\S])*?class="kv[^"]*">([^<]+)</g)].map((m) => [m[1], m[2]]))
  const everything: Partial<FireInputs> = {
    p1DebtBalance: 21000, p1DebtMonthlyPayment: 400, p1DebtRate: 0, p2DebtBalance: 13000, p2DebtMonthlyPayment: 300, p2DebtRate: 0,
    v1LoanBalance: 24000, v1MonthlyPayment: 500, v1LoanRate: 0, v2LoanBalance: 12000, v2MonthlyPayment: 250, v2LoanRate: 0,
    lifeExpenses: [{ label: 'Wedding', amount: 43000, person: 'p1', age: 55 }],
    longTermCareEvents: [{ label: 'Care', person: 'p1', onsetAge: 80, durationYears: 2, monthlyCost: 5000, insuranceMonthlyBenefit: 0 }],
  }

  it('adds personal debts, vehicle loans, life expenses and long-term care into totals that equal their parts', () => {
    const t = tiles(render(everything))
    expect(t['Total debt']).toBe('$70,000')
    expect(t['Planned costs']).toBe('$163,000')
    expect(t['Debts and planned costs']).toBe('$233,000')
    expect(Object.keys(t)).toEqual(['Total debt', 'Interest still to pay', 'Planned costs', 'Debts and planned costs'])
  })

  it('agrees with the paydown table and with the Dashboard', () => {
    const I = { ...BASE, ...everything } as FireInputs
    expect(render(everything).match(/<td style="color:var\(--amber\)">([^<]+)</)![1]).toBe('$70,000')
    expect(debtTotalNode(I).value).toBe(70000)
    expect(debtPaymentsNode(I).value).toBe(1450 * 12)
  })

  it('leaves a partner who is off out of both totals', () => {
    expect(tiles(render({ ...everything, p2Enabled: 0 }))['Total debt']).toBe('$57,000')
  })

  it('names the row colour that is on screen', () => {
    const html = render(everything)
    expect(html).toContain('Amber rows = life expense years')
    expect(html).not.toMatch(/purple/i)
  })
})

describe('Life Events and RSU link to the entries they show', () => {
  it('has an Edit button on the events card and on the grants card', () => {
    const html = (tab: typeof LifeEvents, over: Partial<FireInputs> = {}) => renderToString(createElement(tab, { inputs: { ...BASE, ...over }, onNav: () => {} } as never))
    expect(html(LifeEvents)).toContain('>Edit events</button>')
    expect(html(RSU)).toContain('>Add a grant</button>')
    expect(html(RSU, { p1RsuGrants: [{ label: 'Grant', annualVestValue: 20_000, startAge: 1, endAge: 90 }] as FireInputs['p1RsuGrants'] })).toContain('>Edit grants</button>')
  })
})
