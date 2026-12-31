import { describe, it, expect } from 'vitest'
import { BASE } from './__fixtures__/baseInputs'
import { calcProjection } from './projection'
import { calcFederalIncomeTax } from './tax'
import type { FireInputs } from '../types/index'

describe('dividend and interest yield on taxable money (B2)', () => {
  const retiree = {
    ...BASE, p2Enabled: 0, filingStatus: 'single', p1Age: 55, p1BirthYear: 1971, p1RetireAge: 50, p1LifeExp: 90,
    p1Salary: 0, p1Bonus: 0, p1SS: 0, p1Trad401kBalance: 0, p1Roth401kBalance: 0, p1TradIraBalance: 0, p1RothIraBalance: 0,
    p1HsaBalance: 0, p1CashBalance: 0, p1TaxableBalance: 1_000_000, taxableGainFraction: 0,
    annualSpend: 40_000, currentAnnualSpend: 40_000, returnAccum: 0, returnRetire: 0, inflation: 0,
    stateTaxSelection: null, stateTaxRate: 0, benchmarkPremium: 0, acaCapitalGains: 0,
    taxableQualifiedYield: 0, taxableOrdinaryYield: 0,
  } as FireInputs
  const row = (I: FireInputs, n = 1) => calcProjection(I)[n]
  const taxes = (r: ReturnType<typeof row>) => r.ordinaryTax + r.ltcgTax + r.addlStateTax + r.niit

  it('changes nothing at 0% and adds no row fields', () => {
    expect(calcProjection({ ...BASE, taxableQualifiedYield: 0, taxableOrdinaryYield: 0 })).toEqual(calcProjection(BASE))
    expect(row(retiree)).not.toHaveProperty('ordinaryYield')
  })

  it('reports the yield on each row once one is set', () => {
    const r = row({ ...retiree, taxableQualifiedYield: 0.015, taxableOrdinaryYield: 0.01 })
    expect(r.qualifiedDividends).toBeCloseTo(0.015 * 1_000_000, 0)
    expect(r.ordinaryYield).toBeCloseTo(0.01 * 1_000_000, 0)
  })

  it('puts the yield in MAGI', () => {
    const without = row(retiree)
    const r = row({ ...retiree, taxableQualifiedYield: 0.015, taxableOrdinaryYield: 0.01 })
    expect(r.irmaaMagi - without.irmaaMagi).toBeCloseTo(25_000, 0)
  })

  it('taxes ordinary yield at the marginal ordinary rate on top of the year', () => {
    const without = row(retiree)
    const r = row({ ...retiree, taxableOrdinaryYield: 0.04 })
    const base = without.irmaaMagi
    const expected = calcFederalIncomeTax(base + 40_000, 'single', 1, retiree) - calcFederalIncomeTax(base, 'single', 1, retiree)
    expect(taxes(r) - taxes(without)).toBeCloseTo(expected, 0)
    expect(r.ordinaryTax - without.ordinaryTax).toBeCloseTo(expected, 0)
  })

  it('stacks qualified dividends as long-term gains: none owed inside the 0% band', () => {
    const without = row(retiree)
    const r = row({ ...retiree, taxableQualifiedYield: 0.02 })
    expect(r.ltcgTax - without.ltcgTax).toBeCloseTo(0, 0)
    expect(r.ordinaryTax).toBeCloseTo(without.ordinaryTax, 0)
  })

  it('pays the tax out of the portfolio: the ending balance falls by exactly the tax', () => {
    const without = row(retiree)
    const r = row({ ...retiree, taxableOrdinaryYield: 0.04 })
    expect(without.combined - r.combined).toBeCloseTo(taxes(r) - taxes(without), 0)
  })

  it('adds the reinvested yield to basis, so later sales realise less gain', () => {
    const gains = { ...retiree, taxableGainFraction: 1 }
    const without = row(gains, 2)
    const r = row({ ...gains, taxableQualifiedYield: 0.01 }, 2)
    expect(r.ltcgTax).toBe(0)
    // 1% of the balance came back as basis, so 1% of what is sold is no longer gain.
    expect(r.irmaaMagi - (r.qualifiedDividends ?? 0)).toBeCloseTo(without.irmaaMagi * 0.99, 0)
  })

  it('charges NIIT on the yield once MAGI is over the threshold', () => {
    const rich = { ...retiree, p1TaxableBalance: 10_000_000, p1TradIraBalance: 5_000_000, annualSpend: 300_000, currentAnnualSpend: 300_000 }
    const without = row(rich)
    const r = row({ ...rich, taxableOrdinaryYield: 0.04 })
    // MAGI is the $400,000 yield alone: 3.8% of the lesser of that or the $200,000 over the single threshold.
    expect(r.niit - without.niit).toBeCloseTo(0.038 * 200_000, -1)
  })

  it('replaces the ACA-only capital gains estimate instead of adding to it', () => {
    const aca = { ...retiree, acaCapitalGains: 10_000 }
    const r = row({ ...aca, taxableQualifiedYield: 0.01 })
    const plain = row({ ...retiree, taxableQualifiedYield: 0.01 })
    expect(r.acaMagi).toBeCloseTo(plain.acaMagi, 0)
    expect(row(aca).acaMagi - row(retiree).acaMagi).toBeCloseTo(10_000, 0)
  })

  it('does not count qualified dividends against a Roth fill target (they are not ordinary income)', () => {
    const fill = { ...retiree, p1TradIraBalance: 0, p1Trad401kBalance: 800_000, rothMode: 'fill', rothConvertFillTarget: 60_000,
      p1RothConvertOn: 1, p1RothConvertStartAge: 55, p1RothConvertEndAge: 60 } as FireInputs
    const without = row(fill, 2)
    const r = row({ ...fill, taxableQualifiedYield: 0.02 }, 2)
    expect(without.rothConvAmt).toBeGreaterThan(0)
    expect(r.rothConvAmt).toBeCloseTo(without.rothConvAmt, -2)
  })

  it('ignores the ACA capital gains estimate for the whole plan once a yield is set, even with an empty account', () => {
    const empty = { ...retiree, p1TaxableBalance: 0, p1RothIraBalance: 1_000_000, acaCapitalGains: 20_000 }
    expect(row({ ...empty, taxableQualifiedYield: 0.015 }).acaMagi).toBeCloseTo(row({ ...empty, acaCapitalGains: 0 }).acaMagi, 0)
  })

  it('never lets the yield push basis past the balance when the year nearly empties the account', () => {
    const drain = { ...retiree, p1TaxableBalance: 100_000, p1RothIraBalance: 2_000_000, annualSpend: 99_000, currentAnnualSpend: 99_000,
      taxableGainFraction: 0.5, returnRetire: 0.05, inflation: 0.03, taxableOrdinaryYield: 0.03 }
    for (const r of calcProjection(drain).slice(1, 6)) expect(r.ltcgTax).toBeGreaterThanOrEqual(0)
    const both = { ...drain, p2Enabled: 1, filingStatus: 'mfj', p2Age: 55, p2BirthYear: 1971, p2RetireAge: 50, p2SS: 0, p2TaxableBalance: 500_000, p2Trad401kBalance: 0, p2TradIraBalance: 0, p2RothIraBalance: 0, p2Roth401kBalance: 0, p2HsaBalance: 0, p2CashBalance: 0 } as FireInputs
    const noYield = calcProjection({ ...both, taxableOrdinaryYield: 0 })
    const withYield = calcProjection(both)
    // The realised gain the settled MAGI carries (MAGI less the yield) never drops below the no-yield plan's by more than the yield-sized basis.
    for (let i = 2; i < 6; i++) {
      const w = withYield[i]!
      expect(w.irmaaMagi - (w.ordinaryYield ?? 0)).toBeGreaterThan(noYield[i]!.irmaaMagi * 0.5)
    }
  })
})

