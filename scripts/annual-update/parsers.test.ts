import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { CURRENT_YEAR_DEFAULTS } from '../../src/state/defaults'
import { parseAcaRevProc, parseHsaRevProc, parseInflationRevProc, parseRetirementNotice } from './federal/irs'
import { parseHhsPovertyApi, parseCmsIrmaa, parseSsaWageBase, parseSsaEarningsTest } from './federal/other'

const fixture = (name: string): string => readFileSync(new URL(`./__fixtures__/${name}`, import.meta.url), 'utf8')
const shipped = CURRENT_YEAR_DEFAULTS as Record<string, unknown>

// The 2027 documents must reproduce exactly what the app ships for 2027 — this doubles as a drift check on
// CURRENT_YEAR_DEFAULTS / financial.ts against the primary sources.
function expectShipped(parsed: Record<string, unknown> | null): void {
  expect(parsed).not.toBeNull()
  for (const [key, value] of Object.entries(parsed!)) expect(shipped[key], key).toEqual(value)
}

describe('IRS Notice 2026-66 (retirement limits)', () => {
  const parsed = parseRetirementNotice(fixture('notice-2026-66.txt'), 2027)

  it('reads every retirement field the wizard edits, matching the shipped 2026 defaults', () => {
    expectShipped(parsed)
    expect(Object.keys(parsed!)).toHaveLength(20)
  })

  it('is not-yet-published for a year the Notice does not cover', () => {
    expect(parseRetirementNotice(fixture('notice-2026-66.txt'), 2028)).toBeNull()
  })

  it('accepts "§" in place of "section" (the 2027 HSA Rev. Proc. changed spelling)', () => {
    const swapped = fixture('notice-2026-66.txt').replace(/\bsection (\d)/g, '§ $1')
    expect(parseRetirementNotice(swapped, 2027)).toEqual(parsed)
  })
})

describe('IRS Rev. Proc. 2026-35 (inflation adjustments)', () => {
  it('reads brackets, LTCG breakpoints, standard deductions and the 65+ additional amounts', () => {
    const parsed = parseInflationRevProc(fixture('rp-2026-35-inflation-excerpt.txt'), 2027)
    expectShipped(parsed)
    expect(Object.keys(parsed!).sort()).toEqual(['ltcgBracketsHoH', 'ltcgBracketsMFJ', 'ltcgBracketsSingle', 'stdDeductionAgedAddlMFJ', 'stdDeductionAgedAddlSingle', 'stdDeductionHoH', 'stdDeductionMFJ', 'stdDeductionSingle', 'taxBracketsHoH', 'taxBracketsMFJ', 'taxBracketsSingle'])
  })

  it('is not-yet-published for another year', () => {
    expect(parseInflationRevProc(fixture('rp-2026-35-inflation-excerpt.txt'), 2028)).toBeNull()
  })
})

describe('wording changes in the 2027 documents (Notice 2026-66, Rev. Proc. 2026-35)', () => {
  it('reads "remains $X" ahead of a later sentence\'s "to $Y" when a footnote marker joins them', () => {
    const text = 'Amounts Relating to Retirement Plans and IRAs. Effective January 1, 2027. '
      + 'The deductible amount under section 219(b)(5)(A), which limits the amount of an individual\u2019s deductible qualified retirement contributions for a taxable year remains $7,500. '
      + 'The deductible amount pursuant to section 219(b)(5)(B)(ii) for individuals who have attained age 50 before the close of the taxable year remains $1,100. 3 '
      + 'The applicable amount under section 219(g)(3)(B)(i) for determining the deductible amount of an IRA contribution is increased from $129,000 to $133,000.'
    expect(parseRetirementNotice(text, 2027)).toMatchObject({ irsIraLimit: 7500, irsIraCatchupLimit: 1100 })
  })

  it('still reads "increased from $A to $B" as B', () => {
    const text = 'Amounts Relating to Retirement Plans and IRAs. Effective January 1, 2027. The limitation on the annual deferrals under section 402(g)(1) is increased from $24,500 to $25,500.'
    expect(parseRetirementNotice(text, 2027)).toMatchObject({ irs401kLimit: 25500 })
  })

  it('reads the head-of-household LTCG row whether the IRS writes "Household" or "Households"', () => {
    const row = (word: string): string => 'For taxable years beginning in 2027, the tax rate tables are as follows. '
      + `Filing Status Maximum Zero Maximum15% Rate Amount Rate Amount Married Individuals Filing Joint Returns and $102,100 $633,600 Surviving Spouse Heads of ${word} $68,350 $598,400 All Other Individuals $51,050 $563,200`
    expect(parseInflationRevProc(row('Household'), 2027)).toMatchObject({ ltcgBracketsHoH: [68350, 598400] })
    expect(parseInflationRevProc(row('Households'), 2027)).toMatchObject({ ltcgBracketsHoH: [68350, 598400], ltcgBracketsMFJ: [102100, 633600], ltcgBracketsSingle: [51050, 563200] })
  })
})

describe('IRS Rev. Proc. 2026-24 (HSA) and 2026-26 (ACA applicable percentage)', () => {
  it('reads the HSA self-only and family limits', () => {
    expectShipped(parseHsaRevProc(fixture('rp-2026-24-hsa.txt'), 2027))
    expect(parseHsaRevProc(fixture('rp-2026-24-hsa.txt'), 2028)).toBeNull()
  })

  it('reads the six initial applicable percentages into the 8-slot acaCapPcts shape', () => {
    expectShipped(parseAcaRevProc(fixture('rp-2026-26-aca.txt'), 2027))
    expect(parseAcaRevProc(fixture('rp-2026-26-aca.txt'), 2028)).toBeNull()
  })
})

describe('SSA, HHS and Medicare sources', () => {
  it('reads the SSA wage base for the page year only', () => {
    expectShipped(parseSsaWageBase(fixture('ssa-cbb.txt'), 2027))
    expect(parseSsaWageBase(fixture('ssa-cbb.txt'), 2028)).toBeNull()
  })

  it('reads the SSA earnings-test exempt amounts for the page year only', () => {
    expectShipped(parseSsaEarningsTest(fixture('ssa-rtea.txt'), 2027))
    expect(parseSsaEarningsTest(fixture('ssa-rtea.txt'), 2026)).toEqual({ ssEarningsTestLower: 24_480, ssEarningsTestHigher: 65_160 })
    expect(parseSsaEarningsTest(fixture('ssa-rtea.txt'), 2028)).toBeNull()
  })

  it('reads the live rtea.html table, whose rows after the first carry no $ sign', () => {
    expectShipped(parseSsaEarningsTest(fixture('ssa-rtea-live.txt'), 2027))
    expect(parseSsaEarningsTest(fixture('ssa-rtea-live.txt'), 2026)).toEqual({ ssEarningsTestLower: 24_480, ssEarningsTestHigher: 65_160 })
    expect(parseSsaEarningsTest(fixture('ssa-rtea-live.txt'), 2000)).toEqual({ ssEarningsTestLower: 10_080, ssEarningsTestHigher: 17_000 })
    expect(parseSsaEarningsTest(fixture('ssa-rtea-live.txt'), 2028)).toBeNull()
  })

  it('reads the IRMAA thresholds and Part B/D surcharges', () => {
    const parsed = parseCmsIrmaa(fixture('cms-medicare-premiums-2027.txt'), 2027)
    expectShipped(parsed)
    expect(Object.keys(parsed!)).toHaveLength(4)
    expect(parseCmsIrmaa(fixture('cms-medicare-premiums-2027.txt'), 2028)).toBeNull()
  })

  it('reads the CMS IRMAA tables whether a row sits on one line or each cell on its own', () => {
    const rows = [['Less than or equal to $112,000', 'Less than or equal to $224,000', '$0.00'], ['Greater than $112,000 and less than or equal to $141,000', 'Greater than $224,000 and less than or equal to $282,000', '$83.70'], ['Greater than $141,000 and less than or equal to $177,000', 'Greater than $282,000 and less than or equal to $354,000', '$209.40'], ['Greater than $177,000 and less than or equal to $212,000', 'Greater than $354,000 and less than or equal to $424,000', '$335.00'], ['Greater than $212,000 and less than $500,000', 'Greater than $424,000 and less than $750,000', '$460.60'], ['Greater than or equal to $500,000', 'Greater than or equal to $750,000', '$502.40']]
    const page = (join: string): string =>
      `The 2027 Part B total premiums for high-income beneficiaries with full Part B coverage are:\n${rows.map(r => ` ${r.join(join)}\n | $999.99`).join('\n')}\nThe 2027 Part B total premiums for immunosuppressive drug coverage\nThe 2027 Part D income-related monthly adjustment amounts for high-income beneficiaries:\n${rows.map(r => ` ${r.join(join)}`).join('\n')}\nPremiums for those who are married and lived with their spouse`
    for (const text of [page(' | '), page(' \n | ')]) {
      expect(parseCmsIrmaa(text, 2027)).toMatchObject({
        irmaaSingleThresholds: [112000, 141000, 177000, 212000, 500000],
        irmaaMFJThresholds: [224000, 282000, 354000, 424000, 750000],
        irmaaPartBSurcharges: [0, 83.7, 209.4, 335, 460.6, 502.4],
      })
    }
  })

  it('derives the FPL base and per-person step from the HHS API for sizes 1 and 2', () => {
    const json = (size: number, income: number, year = '2026') => JSON.stringify({ data: { year, household_size: String(size), income: String(income), state: 'US' }, method: 'GET', status: 200 })
    expectShipped(parseHhsPovertyApi(json(1, 15960, '2026'), json(2, 21640, '2026'), 2026))
    expect(parseHhsPovertyApi(json(1, 16300, '2027'), json(2, 22000, '2027'), 2027)).toEqual({ acaFPLBase: 16300, acaFPLPerPerson: 5700 })
  })

  it('treats a missing or other-year HHS response as not published', () => {
    expect(parseHhsPovertyApi('{"error":"nope"}', '{}', 2027)).toBeNull()
    expect(parseHhsPovertyApi('not json', 'not json', 2027)).toBeNull()
    const other = JSON.stringify({ data: { year: '2026', household_size: '1', income: '15960' } })
    expect(parseHhsPovertyApi(other, other, 2027)).toBeNull()
  })
})
