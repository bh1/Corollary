import { describe, expect, it } from 'vitest'
import { BASE } from '../calc/__fixtures__/baseInputs'
import { acaSuggest, calcProjection } from '../calc/engine'
import type { FireInputs } from '../types/index'
import { partnerSwitchUpdates } from './partnerSwitch'

const COUPLE: FireInputs = {
  ...BASE, p2Enabled: 1, filingStatus: 'mfj', p1Age: 50, p2Age: 48, p1RetireAge: 55, p2RetireAge: 55,
  p1HCCost: 9000, p2HCCost: 6000, acaHouseholdSize: 3, benchmarkPremium: 20000, acaQuoteP1: 0, acaQuoteP2: 0, acaQuoteOther: 0, stateTaxSelection: null,
}
const flip = (I: FireInputs, on: boolean): FireInputs => ({ ...I, ...partnerSwitchUpdates(I, on, 'single') })

describe('partnerSwitchUpdates', () => {
  it('takes the partner out of the filing status, household size and a typed premium, and puts them back', () => {
    const solo = flip(COUPLE, false)
    expect(solo).toMatchObject({ p2Enabled: 0, filingStatus: 'single', acaHouseholdSize: 2, benchmarkPremium: 12000 })
    expect(flip(solo, true)).toEqual(COUPLE)
  })

  it('works a premium that came from the quotes out again for whoever is left', () => {
    const quoted: FireInputs = { ...COUPLE, acaQuoteP1: 7000, acaQuoteP2: 6000, acaQuoteOther: 3000 }
    const guided: FireInputs = { ...quoted, benchmarkPremium: acaSuggest(quoted, 0).benchmarkPremium }
    const solo = flip(guided, false)
    expect(solo.benchmarkPremium).toBe(acaSuggest({ ...guided, p2Enabled: 0 }, 0).benchmarkPremium)
    expect(solo.benchmarkPremium).toBeLessThan(guided.benchmarkPremium)
    expect(flip(solo, true)).toEqual(guided)
  })

  it('leaves blanks blank, and a premium alone when the partner has no healthcare cost to split by', () => {
    expect(partnerSwitchUpdates({ ...COUPLE, acaHouseholdSize: 0, benchmarkPremium: 0 }, false, 'hoh')).toEqual({ p2Enabled: 0, filingStatus: 'hoh' })
    expect(partnerSwitchUpdates({ ...COUPLE, p2HCCost: 0 }, false, 'single').benchmarkPremium).toBe(20000)
  })

  it('prices one person’s marketplace years on a solo plan, not two', () => {
    const wealthy: FireInputs = { ...COUPLE, p1Trad401kBalance: 3_000_000, annualSpend: 200000, healthcareInflationExcess: 0 }
    const years = calcProjection(flip(wealthy, false)).filter(r => r.acaApplies && r.acaNetPremium > 0)
    expect(years.length).toBeGreaterThan(0)
    for (const r of years) expect(r.acaNetPremium).toBeLessThanOrEqual(12000)
  })
})
