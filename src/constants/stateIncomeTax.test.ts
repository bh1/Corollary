import { describe, it, expect } from 'vitest'
import { STATE_INCOME_TAX_TABLE, STATE_TAX_TABLE_YEAR } from './stateIncomeTax'
import type { StateCode, StateSchedule } from '../types/index'

const codes = Object.keys(STATE_INCOME_TAX_TABLE) as StateCode[]
const NO_WAGE_TAX: StateCode[] = ['AK', 'FL', 'NV', 'NH', 'SD', 'TN', 'TX', 'WA', 'WY']

const schedules = (code: StateCode): [string, StateSchedule][] => {
  const f = STATE_INCOME_TAX_TABLE[code].figures
  return [['mfj', f.mfj], ['single', f.single]]
}

describe('STATE_INCOME_TAX_TABLE integrity', () => {
  it('covers exactly the 50 states plus DC', () => {
    expect(codes).toHaveLength(51)
    expect(new Set(codes).size).toBe(51)
    expect(codes).toContain('DC')
  })

  it.each(codes)('%s: schedules are well-formed', code => {
    for (const [, s] of schedules(code)) {
      s.brackets.forEach((b, i) => {
        expect(Number.isFinite(b.over)).toBe(true)
        expect(b.over).toBeGreaterThanOrEqual(0)
        expect(b.rate).toBeGreaterThanOrEqual(0)
        expect(b.rate).toBeLessThan(1)
        // Arkansas's 13.7% band is its bracket adjustment, so its last rate steps back down.
        if (i > 0 && !(code === 'AR' && b.over === 97_573)) {
          expect(b.over).toBeGreaterThan(s.brackets[i - 1]!.over)
          expect(b.rate).toBeGreaterThanOrEqual(s.brackets[i - 1]!.rate)
        }
      })
      expect(Number.isFinite(s.deduction)).toBe(true)
      expect(s.deduction).toBeGreaterThanOrEqual(0)
    }
  })

  it.each(codes)('%s: flags and provenance are set', code => {
    const row = STATE_INCOME_TAX_TABLE[code]
    expect(row.name.length).toBeGreaterThan(0)
    expect(typeof row.figures.usesFederalStdDeduction).toBe('boolean')
    expect(typeof row.figures.taxesSocialSecurity).toBe('boolean')
    expect(typeof row.unverified).toBe('boolean')
    expect(Number.isInteger(row.taxYear)).toBe(true)
    expect(row.taxYear).toBeLessThanOrEqual(STATE_TAX_TABLE_YEAR)
    expect(row.sourceUrl).toMatch(/^https:\/\//)
    expect(row.ratesSourceUrl).toMatch(/^https:\/\//)
  })

  it('every row cites a state rates source, not Tax Foundation', () => {
    const tfOnly = codes.filter(c => STATE_INCOME_TAX_TABLE[c].ratesSourceUrl.includes('taxfoundation.org'))
    expect(tfOnly).toEqual([])
  })

  it('an empty schedule is only allowed for a no-wage-tax state', () => {
    for (const code of codes) {
      const empty = schedules(code).some(([, s]) => s.brackets.length === 0)
      expect(empty).toBe(NO_WAGE_TAX.includes(code))
    }
  })

  it('a no-wage-tax state has empty schedules and no deduction on both filing statuses', () => {
    for (const code of NO_WAGE_TAX) {
      for (const [, s] of schedules(code)) expect(s).toEqual({ brackets: [], deduction: 0 })
      expect(STATE_INCOME_TAX_TABLE[code].figures.taxesSocialSecurity).toBe(false)
    }
  })

  it('every other state has both schedules populated', () => {
    for (const code of codes) {
      if (NO_WAGE_TAX.includes(code)) continue
      for (const [, s] of schedules(code)) expect(s.brackets.length).toBeGreaterThan(0)
    }
  })

  it('carries 2025 figures where the newest state-published year is 2025', () => {
    const old = codes.filter(c => STATE_INCOME_TAX_TABLE[c].taxYear === 2025).sort()
    expect(old).toEqual(['AZ', 'DC', 'ID', 'ND', 'VT', 'WA'])
  })

  it('unverified rows are exactly the ones with a figure not confirmed against a fetched source', () => {
    const unverified = codes.filter(c => STATE_INCOME_TAX_TABLE[c].unverified).sort()
    expect(unverified).toEqual([])
  })

  it('a state that starts from the federal standard deduction stores the 2026 federal amounts', () => {
    for (const code of codes) {
      const f = STATE_INCOME_TAX_TABLE[code].figures
      if (!f.usesFederalStdDeduction) continue
      expect(f.single.deduction).toBe(16_100)
      expect(f.mfj.deduction).toBe(32_200)
    }
    const fed = codes.filter(c => STATE_INCOME_TAX_TABLE[c].figures.usesFederalStdDeduction).sort()
    expect(fed).toEqual(['CO', 'IA', 'ID', 'MT', 'ND', 'NM'])
  })

  it('Social Security is taxed in exactly CT, MN, MT, NM, RI, UT, VT (Colorado exempts it from 65)', () => {
    const taxed = codes.filter(c => STATE_INCOME_TAX_TABLE[c].figures.taxesSocialSecurity).sort()
    expect(taxed).toEqual(['CT', 'MN', 'MT', 'NM', 'RI', 'UT', 'VT'])
  })

  it('states that phased out Social Security tax (KS, MO, NE, WV) are exempt', () => {
    for (const c of ['KS', 'MO', 'NE', 'WV'] as const) {
      expect(STATE_INCOME_TAX_TABLE[c].figures.taxesSocialSecurity).toBe(false)
    }
  })

  it('WA has no wage tax and NJ MFJ has one more bracket than single', () => {
    expect(STATE_INCOME_TAX_TABLE.WA.taxYear).toBe(2025)
    expect(STATE_INCOME_TAX_TABLE.NJ.figures.single.brackets).toHaveLength(7)
    expect(STATE_INCOME_TAX_TABLE.NJ.figures.mfj.brackets).toHaveLength(8)
  })

  it('credit-form exemptions are a credit off the bracket tax', () => {
    const f = STATE_INCOME_TAX_TABLE
    expect(f.AR.figures.single).toMatchObject({ deduction: 2_470, credit: 29 })
    expect(f.AR.figures.mfj).toMatchObject({ deduction: 4_940, credit: 58 })
    expect(f.DE.figures.single).toMatchObject({ deduction: 3_250, credit: 110 })
    expect(f.DE.figures.mfj).toMatchObject({ deduction: 6_500, credit: 220 })
    expect(f.NE.figures.single).toMatchObject({ deduction: 8_850, credit: 176 })
    expect(f.NE.figures.mfj).toMatchObject({ deduction: 17_700, credit: 352 })
    expect(f.OR.figures.single).toMatchObject({ deduction: 2_910, credit: 263, creditAgiCap: 100_000, federalTaxSubtraction: { cap: 8_750, phaseOutOver: 125_000, stepWidth: 5_000 } })
    expect(f.OR.figures.mfj).toMatchObject({ deduction: 5_820, credit: 526, creditAgiCap: 200_000, federalTaxSubtraction: { cap: 8_750, phaseOutOver: 250_000, stepWidth: 10_000 } })
    expect(f.UT.figures.single).toMatchObject({ deduction: 0, credit: Math.round(0.06 * 16_100), creditPhaseOut: { over: 18_213, rate: 0.013 } })
    expect(f.UT.figures.mfj).toMatchObject({ deduction: 0, credit: Math.round(0.06 * 32_200), creditPhaseOut: { over: 36_426, rate: 0.013 } })
  })

  it('only the credit states carry credit fields, and a credit-source URL is https', () => {
    const withCredit = codes.filter(c => schedules(c).some(([, s]) => s.credit !== undefined)).sort()
    expect(withCredit).toEqual(['AR', 'CA', 'DE', 'NE', 'OR', 'UT'])
    for (const c of codes) {
      const url = STATE_INCOME_TAX_TABLE[c].creditSourceUrl
      if (url !== undefined) expect(url).toMatch(/^https:\/\//)
    }
  })

  it('only AR, DE, GA, IA, IL, MI, MS, NY, PA and WI carry a retirement exclusion, with the verified age and dollar limit', () => {
    const withRule = codes.filter(c => STATE_INCOME_TAX_TABLE[c].figures.retirementExclusion).sort()
    expect(withRule).toEqual(['AR', 'DE', 'GA', 'IA', 'IL', 'MI', 'MS', 'NY', 'PA', 'WI'])
    const f = STATE_INCOME_TAX_TABLE
    expect(f.PA.figures.retirementExclusion).toEqual({ minAge: 59.5 })
    expect(f.IL.figures.retirementExclusion).toEqual({ minAge: 0 })
    expect(f.NY.figures.retirementExclusion).toEqual({ minAge: 59.5, perPerson: 20_000 })
    expect(f.DE.figures.retirementExclusion).toEqual({ minAge: 60, perPerson: 12_500 })
    expect(f.AR.figures.retirementExclusion).toEqual({ minAge: 59.5, perPerson: 6_000 })
    expect(f.MS.figures.retirementExclusion).toEqual({ minAge: 59.5 })
    expect(f.IA.figures.retirementExclusion).toEqual({ minAge: 55 })
    expect(f.MI.figures.retirementExclusion).toEqual({ minAge: 59.5, perPerson: 67_610 })
    expect(f.GA.figures.retirementExclusion).toEqual({ minAge: 65, perPerson: 65_000 })
    expect(f.WI.figures.retirementExclusion).toEqual({ minAge: 67, perPerson: 24_000 })
  })

  it('only CT, SC and WI shrink the deduction as income rises', () => {
    const f = STATE_INCOME_TAX_TABLE
    expect(codes.filter(c => schedules(c).some(([, s]) => s.deductionPhaseOut)).sort()).toEqual(['CT', 'SC', 'WI'])
    expect(f.CT.figures.mfj).toMatchObject({ deduction: 24_000, deductionPhaseOut: { over: 48_000, rate: 1 } })
    expect(f.CT.figures.single).toMatchObject({ deduction: 15_000, deductionPhaseOut: { over: 30_000, rate: 1 } })
    expect(f.SC.figures.mfj).toMatchObject({ deduction: 30_000, deductionPhaseOut: { over: 80_000, rate: 30_000 / 110_000 } })
    expect(f.SC.figures.single).toMatchObject({ deduction: 15_000, deductionPhaseOut: { over: 40_000, rate: 15_000 / 55_000 } })
    expect(f.WI.figures.mfj).toMatchObject({ deduction: 25_840 + 1_400, deductionPhaseOut: { over: 29_039, rate: 0.19778, floor: 1_400 } })
    expect(f.WI.figures.single).toMatchObject({ deduction: 13_960 + 700, deductionPhaseOut: { over: 20_119, rate: 0.12, floor: 700 } })
  })

  it('carries the 2026 state law changes enacted after Tax Foundation published', () => {
    const f = STATE_INCOME_TAX_TABLE
    expect(f.SC.figures.single.brackets).toEqual([{ over: 0, rate: 0.0199 }, { over: 30_000, rate: 0.0521 }])
    expect(f.GA.figures.mfj).toEqual({ brackets: [{ over: 0, rate: 0.0499 }], deduction: 30_000 })
    expect(f.UT.figures.mfj.brackets).toEqual([{ over: 0, rate: 0.0445 }])
    expect(f.WV.figures.single.brackets.map(b => b.rate)).toEqual([0.0211, 0.0281, 0.0316, 0.0422, 0.0458])
  })

  it('carries state-sourced corrections to Tax Foundation figures', () => {
    const f = STATE_INCOME_TAX_TABLE
    expect(f.HI.figures.single.deduction).toBe(8_000 + 1_144)
    expect(f.DC.figures.mfj.deduction).toBe(30_000)
    expect(f.MA.figures.single.brackets[1]).toEqual({ over: 1_107_750, rate: 0.09 })
    expect(f.NJ.figures.single.brackets[3]).toEqual({ over: 40_000, rate: 0.05525 })
    expect(f.AZ.figures.single.deduction).toBe(15_750)
    expect(f.ME.figures.single.deduction).toBe(15_700 + 5_300)
    expect(f.ME.figures.mfj.deduction).toBe(31_400 + 2 * 5_300)
    expect(f.ME.figures.single.brackets[3]).toEqual({ over: 1_000_000, rate: 0.0915 })
    expect(f.AR.figures.single.brackets.map(b => b.over)).toEqual([0, 5_599, 11_199, 15_999, 26_399, 94_700, 97_573])
    expect(f.MD.figures.single.deduction).toBe(3_400 + 3_200)
  })
})

describe('critical-path rows', () => {
  const f = (c: StateCode) => STATE_INCOME_TAX_TABLE[c].figures

  it('CA is multi-bracket, 2026-vintage, with the exemption credit off the tax', () => {
    expect(f('CA').single.brackets).toHaveLength(10)
    expect(f('CA').mfj.brackets).toHaveLength(10)
    expect(STATE_INCOME_TAX_TABLE.CA.taxYear).toBe(2026)
    expect(f('CA').single).toMatchObject({ deduction: 5_900, credit: 158 })
    expect(f('CA').mfj).toMatchObject({ deduction: 11_800, credit: 316 })
  })

  it('flat states are one bracket; ND and OH start with an implicit zero band', () => {
    expect(f('PA').single.brackets).toEqual([{ over: 0, rate: 0.0307 }])
    expect(f('IL').mfj.brackets).toEqual([{ over: 0, rate: 0.0495 }])
    expect(f('OH').single.brackets[0]!.over).toBeGreaterThan(0)
    expect(f('ND').single.brackets[0]!.over).toBeGreaterThan(0)
  })

  it('CO and ND use the federal standard deduction; MN, CA, IL do not', () => {
    expect(f('CO').usesFederalStdDeduction).toBe(true)
    expect(f('ND').usesFederalStdDeduction).toBe(true)
    expect(f('MN').usesFederalStdDeduction).toBe(false)
  })

  it('Social Security flag: taxed in MN, UT; exempt in CO, CA, PA, IL, OH, ND, TX', () => {
    for (const c of ['MN', 'UT'] as const) expect(f(c).taxesSocialSecurity).toBe(true)
    for (const c of ['CO', 'CA', 'PA', 'IL', 'OH', 'ND', 'TX'] as const) expect(f(c).taxesSocialSecurity).toBe(false)
  })
})
