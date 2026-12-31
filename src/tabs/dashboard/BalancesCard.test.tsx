// @vitest-environment jsdom
import { afterEach, describe, expect, it } from 'vitest'
import React from 'react'
import { cleanup, render } from '@testing-library/react'
import { BalancesCard } from './BalancesCard'
import { calcProjection, realRet, retirementRow, withDerivedTaxRates } from '../../calc/engine'
import { BASE } from '../../calc/__fixtures__/baseInputs'
import { fmtApprox, fmtK, fmtPct } from '../../format/index'
import type { FireInputs, ProjectionRow } from '../../types/index'

afterEach(cleanup)

const plan = (over: Partial<FireInputs> = {}): FireInputs => withDerivedTaxRates({
  ...BASE, p1Name: 'Alex', p2Name: 'Jordan', p1Trad401kBalance: 210_000, p1TradIraBalance: 31_000, p1RothIraBalance: 42_000, p1TaxableBalance: 53_000, p1CashBalance: 11_000, p2Trad401kBalance: 64_000, ...over,
})
const show = (I: FireInputs) => {
  const proj = calcProjection(I)
  const now = proj[0], then = retirementRow(proj, I.p1RetireAge)
  const { container } = render(<BalancesCard inputs={I} now={now} atRetirement={then} />)
  return {
    container, now, then,
    heads: [...container.querySelectorAll('th')].map(h => h.textContent),
    rows: [...container.querySelectorAll('tbody tr')].map(r => [...r.querySelectorAll('td')].map(c => c.textContent)),
  }
}
/** The five groups added up from the projection's own columns. */
const groups = (r: ProjectionRow, p: 'p1' | 'p2'): number =>
  r[`${p}k401`] + r[`${p}TradIra`] + r[`${p}457b`] + r[`${p}Solo401k`] + r[`${p}SepIra`] + r[`${p}SimpleIra`] + r[`${p}Roth`] + r[`${p}Taxable`] + r[`${p}HSA`] + r[`${p}Cash`]

describe('Balances card', () => {
  it('has one row per account group in use, then a total that is their sum', () => {
    const { heads, rows, now, then } = show(plan())
    expect(heads).toEqual(['Account', 'Alex', `At ${BASE.p1RetireAge}`, 'Jordan', `At ${then.p2age}`])
    expect(rows[rows.length - 1]).toEqual(['Total', fmtK(now.p1Total), fmtApprox(then.p1Total), fmtK(now.p2Total), fmtApprox(then.p2Total)])
    for (const p of ['p1', 'p2'] as const) {
      expect(groups(now, p)).toBeCloseTo(now[`${p}Total`], -1)
      expect(groups(then, p)).toBeCloseTo(then[`${p}Total`], -1)
    }
    expect(rows[0][0]).toBe('Pre-tax')
    expect(rows[0][1]).toBe(fmtK(241_000))
  })

  it('leaves out an account nobody has, now or later, and a partner who is off', () => {
    const { rows, heads } = show(plan({ p2Enabled: 0, p1HsaBalance: 0, p1HSAEmployee: 0 }))
    expect(rows.map(r => r[0])).not.toContain('HSA')
    expect(heads).toHaveLength(3)
  })

  it('shows today only once Person 1 has retired', () => {
    const { heads, container } = show(plan({ p1RetireAge: BASE.p1Age }))
    expect(heads).toEqual(['Account', 'Alex', 'Jordan'])
    expect(container.textContent).toContain('Balances today')
  })

  it('gives the bar a text version and says what growth it assumes', () => {
    const I = plan()
    const { container, now } = show(I)
    expect(container.querySelector('.alloc-bar')!.getAttribute('aria-label')).toContain(`Alex Pre-tax ${fmtPct(241_000 / now.combined)}`)
    expect(container.querySelector('.tooltip-ic')!.getAttribute('aria-label')).toContain(`Growth assumes ${fmtPct(realRet(I, 'accum'))} a year after inflation`)
  })
})
