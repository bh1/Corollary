import { describe, it, expect } from 'vitest'
import { BASE } from './__fixtures__/baseInputs'
import { calcProjection } from './projection'
import { calcFPL } from './aca'
import { ltcgZeroBandRoom, withAgedDeductions } from './tax'
import { lifetimeTaxAndPremiums } from '../utils/taxChartSeries'
import { ACA_FPL_CLIFF } from '../constants/financial'
import type { FireInputs, ProjectionRow } from '../types/index'

describe('0% long-term gain harvesting', () => {
  const retiree = {
    ...BASE, p2Enabled: 0, filingStatus: 'single', p1Age: 55, p1BirthYear: 1971, p1RetireAge: 50, p1LifeExp: 90,
    p1Salary: 0, p1Bonus: 0, p1SS: 0, p1Trad401kBalance: 0, p1Roth401kBalance: 0, p1TradIraBalance: 0, p1RothIraBalance: 0,
    p1HsaBalance: 0, p1CashBalance: 0, p1TaxableBalance: 1_000_000, taxableGainFraction: 0.6,
    annualSpend: 40_000, currentAnnualSpend: 40_000, returnAccum: 0.05, returnRetire: 0.05, inflation: 0,
    stateTaxSelection: null, stateTaxRate: 0, benchmarkPremium: 0, acaCapitalGains: 0,
    p1RothConvertOn: 0, rothMode: 'fixed', gainHarvestOn: 0,
  } as FireInputs
  const on = (I: FireInputs): FireInputs => ({ ...I, gainHarvestOn: 1 })
  const proj = (I: FireInputs): ProjectionRow[] => calcProjection(I)
  /** Room left in the 0% band on a settled row of a plan whose only income is realised gain. */
  const bandRoom = (I: FireInputs, r: ProjectionRow): number =>
    ltcgZeroBandRoom(0, r.irmaaMagi, I.filingStatus, withAgedDeductions(I, r.p1age, 0, { year: r.year }))

  it('changes nothing when off and adds no row field', () => {
    expect(proj({ ...BASE, gainHarvestOn: 0 })).toEqual(proj(BASE))
    expect(proj(retiree)[1]).not.toHaveProperty('gainHarvested')
  })

  it('fills the 0% band and owes no federal tax on the harvest', () => {
    const rows = proj(on(retiree))
    const r = rows[1]
    expect(r.gainHarvested).toBeGreaterThan(10_000)
    expect(bandRoom(retiree, r)).toBeGreaterThanOrEqual(0)
    expect(bandRoom(retiree, r)).toBeLessThan(60)
    expect(r.ltcgTax).toBeCloseTo(0, 0)
    expect(r.ordinaryTax).toBeCloseTo(0, 0)
  })

  it('moves no cash: with no tax owed the balances match harvesting off', () => {
    const off = proj(retiree)[1]
    const r = proj(on(retiree))[1]
    expect(r.combined).toBeCloseTo(off.combined, 0)
  })

  it('resets basis, so later sales realise less gain and owe less tax', () => {
    // Spending jumps past the 0% band at 60: the gain those sales realise is taxed at 15%.
    const later = { ...retiree, spendPhases: [{ label: 'Travel', amount: 200_000, startAge: 60, endAge: 90 }] }
    const off = proj(later)
    const harvested = proj(on(later))
    const at60 = (rows: ProjectionRow[]) => rows.find(r => r.p1age === 60)!
    expect(at60(harvested).irmaaMagi).toBeLessThan(at60(off).irmaaMagi - 1_000)
    const ltcg = (rows: ProjectionRow[]) => rows.reduce((s, r) => s + r.ltcgTax, 0)
    expect(ltcg(harvested)).toBeLessThan(ltcg(off) - 1_000)
  })

  it('harvests nothing once the gain is used up', () => {
    const rows = proj(on({ ...retiree, taxableGainFraction: 0.02 }))
    const total = rows.reduce((s, r) => s + (r.gainHarvested ?? 0), 0)
    expect(rows[1].gainHarvested).toBeGreaterThan(0)
    expect(rows[1].gainHarvested).toBeLessThanOrEqual(0.02 * 1_000_000 + 1)
    expect(total).toBeGreaterThan(0)
  })

  it('charges state tax on the harvest in a state that taxes gains', () => {
    const taxed = { ...retiree, stateTaxRate: 0.05 }
    const off = proj(taxed)[1]
    const r = proj(on(taxed))[1]
    expect(r.addlStateTax + r.ordinaryTax + r.ltcgTax - (off.addlStateTax + off.ordinaryTax + off.ltcgTax))
      .toBeCloseTo(0.05 * (r.irmaaMagi - off.irmaaMagi), 0)
    // The harvest is nearly all of that; the rest is gain on the shares sold to pay the tax.
    expect(r.irmaaMagi - off.irmaaMagi).toBeGreaterThan(r.gainHarvested ?? 0)
    expect(r.irmaaMagi - off.irmaaMagi).toBeLessThan((r.gainHarvested ?? 0) * 1.05)
  })

  it('stops at the ACA cliff while a marketplace plan is priced', () => {
    // A couple: the 0% band (about $131,000 of income) sits above 400% FPL for two, so the cliff binds first.
    const aca = {
      ...retiree, p2Enabled: 1, filingStatus: 'mfj', p2Age: 55, p2BirthYear: 1971, p2RetireAge: 50, p2LifeExp: 90, p2Salary: 0, p2Bonus: 0, p2SS: 0,
      p2Trad401kBalance: 0, p2Roth401kBalance: 0, p2TradIraBalance: 0, p2RothIraBalance: 0, p2HsaBalance: 0, p2CashBalance: 0, p2TaxableBalance: 0,
      acaHouseholdSize: 2, benchmarkPremium: 18_000, acaQuoteP1: 9_000, acaQuoteP2: 9_000,
    } as FireInputs
    const rows = proj(on(aca))
    const r = rows[1]
    const cliff = calcFPL(aca) * (ACA_FPL_CLIFF / 100)
    expect(r.acaApplies).toBe(true)
    expect(r.gainHarvested).toBeGreaterThan(0)
    expect(r.acaMagi).toBeLessThanOrEqual(cliff + 1)
    expect(r.acaMagi).toBeGreaterThan(cliff - 60)
  })

  it('lets a conversion take the band first', () => {
    const converts = { ...retiree, p1Trad401kBalance: 500_000, rothMode: 'fill', p1RothConvertOn: 1, p1RothConvertStartAge: 55, p1RothConvertEndAge: 60 } as FireInputs
    const full = proj(on({ ...converts, rothConvertFillTarget: 200_000 }))[1]
    expect(full.rothConvAmt).toBeGreaterThan(0)
    expect(full.gainHarvested ?? 0).toBeCloseTo(0, 0)
    const part = proj(on({ ...converts, rothConvertFillTarget: 30_000 }))[1]
    expect(part.rothConvAmt).toBeGreaterThan(0)
    expect(part.gainHarvested).toBeGreaterThan(0)
    expect(part.ltcgTax).toBeCloseTo(0, 0)
  })

  it('does not harvest while anyone still works or has bridge income', () => {
    const working = { ...retiree, p1RetireAge: 60, p1Salary: 30_000 }
    expect(proj(on(working)).filter(r => r.p1age < 60).every(r => (r.gainHarvested ?? 0) === 0)).toBe(true)
    const bridge = { ...retiree, p1BridgeEnabled: 1, p1BridgeIncome: 10_000, p1BridgeType: 'wage', p1BridgeStartAge: 55, p1BridgeEndAge: 58 } as FireInputs
    expect(proj(on(bridge)).filter(r => r.p1age >= 56 && r.p1age < 58).every(r => (r.gainHarvested ?? 0) === 0)).toBe(true)
  })

  it('pulls Social Security into tax when it raises provisional income, and stays inside the band', () => {
    const ss = { ...retiree, p1Age: 67, p1BirthYear: 1959, p1SS: 30_000, p1SSAge: 67, p1LifeExp: 95 }
    const r = proj(on(ss))[1]
    expect(r.gainHarvested).toBeGreaterThan(0)
    expect(r.ltcgTax).toBeCloseTo(0, 0)
    expect(r.ordinaryTax).toBeGreaterThanOrEqual(proj(ss)[1].ordinaryTax)
  })

  it('keeps a fill-to-target conversion year under its target: the harvest makes no more Social Security taxable', () => {
    const ss = {
      ...retiree, p1Age: 67, p1BirthYear: 1959, p1SS: 30_000, p1SSAge: 67, p1LifeExp: 95, p1Trad401kBalance: 400_000,
      rothMode: 'fill', p1RothConvertOn: 1, p1RothConvertStartAge: 67, p1RothConvertEndAge: 72, rothConvertFillTarget: 30_000,
    } as FireInputs
    const off = proj(ss)[1]
    const r = proj(on(ss))[1]
    expect(r.rothConvAmt).toBeGreaterThan(0)
    expect(r.rothConvAmt).toBeCloseTo(off.rothConvAmt, 0)
    // No state tax here, so any rise in ordinary tax would be Social Security the harvest made taxable.
    expect(r.ordinaryTax + r.ssTax - (off.ordinaryTax + off.ssTax)).toBeLessThan(15)
  })

  it('counts conversion tax in lifetime tax and premiums, as Compare does', () => {
    const rows = proj(on({ ...retiree, p1Trad401kBalance: 400_000, rothMode: 'fixed', p1RothConvertOn: 1, p1RothConvertStartAge: 55, p1RothConvertEndAge: 60, p1RothConvertAmt: 20_000 } as FireInputs))
    expect(rows.some(r => r.convTaxCost > 0)).toBe(true)
    const manual = rows.reduce((s, r) => s + r.ordinaryTax + r.ltcgTax + r.addlStateTax + r.niit + r.ssTax + r.convTaxCost + r.irmaaSurcharge + r.acaNetPremium, 0)
    expect(lifetimeTaxAndPremiums(rows)).toBeCloseTo(manual, 6)
  })
})
