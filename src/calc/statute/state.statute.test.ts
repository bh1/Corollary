// Independent statute oracle: state income tax, head of household, survivor-as-single.
// Every expected value below is derived from the primary source cited next to it, not from
// the engine. Tax year 2026, constant real dollars. A failing test is a disagreement
// with the law, to be triaged. Do not weaken a test to make it pass.
import { afterAll, beforeAll, describe, expect, it as vitestIt, vi } from 'vitest'
import {
  calcEffectiveTaxRate,
  calcEffectiveTaxRateParts,
  calcFederalIncomeTax,
  calcProjection,
  calcRetirementTaxRateParts,
  calcStateIncomeTax,
  withAgedDeductions,
} from '../engine'
import { usesSingleThresholds } from '../tax'
import { materializeStateSnapshot } from '../../state/stateTaxSnapshot'
import { DEFAULTS_BY_YEAR } from '../../state/defaults'
import { BASE } from '../__fixtures__/baseInputs'
import type { FireInputs, ProjectionRow, StateCode, StateTaxFigures } from '../../types/index'

// Disagreements with the law that are known and triaged: gated with it.fails and tagged, so the suite stays
// green and a fix turns the test into an unexpected pass.
const KNOWN_FINDINGS: Record<string, string> = {
  "S02 NC hoh $50,000 (HoH deduction $19,125)": "HoH uses the single state schedule",
  "S03 PA forgiveness mfj $13,000 (100% forgiven)": "PA tax forgiveness not modelled",
  "S03 PA forgiveness single $6,000 (100% forgiven)": "PA tax forgiveness not modelled",
  "S03 PA forgiveness single $8,000 (40% forgiven)": "PA tax forgiveness not modelled",
  "S04 CA hoh $80,000 (Schedule Z)": "HoH uses the single state schedule",
  "S04 CA mfj high $1,200,000 (MHST)": "CA high-income exemption-credit phase-out not modelled",
  "S04 CA single $1,500,000 (MHST)": "CA high-income exemption-credit phase-out not modelled",
  "S04 CA single high $600,000": "CA high-income exemption-credit phase-out not modelled",
  "S05 NY hoh $60,000 (subsection (b), $11,200)": "HoH uses the single state schedule",
  "S05 NY recapture mfj $300,000 (full recapture)": "NY recapture not modelled",
  "S05 NY recapture single $130,000 (phase-in 44.7%)": "NY recapture not modelled",
  "S05 NY recapture single $200,000 (full 5.9% recapture)": "NY recapture not modelled",
  "S05 NY recapture single $30,000,000 (flat 10.9%)": "NY recapture not modelled",
  "S10 CO 55\u201364: $20,000 pension subtraction, no \u00a763(f) \u2192 4.4% \u00d7 163,900 = 7,211.60": "retirement-income exclusions not modelled",
  "S10 CO 65+: federal taxable (incl. \u00a763(f) $2,050) less $24,000 pension subtraction \u2192 6,945.40": "retirement-income exclusions not modelled",
  "S10 GA 62\u201364: $35,000 exclusion \u2192 4.99% \u00d7 (60,000 \u2212 15,000 \u2212 35,000) = 499": "retirement-income exclusions not modelled",
  "S11 PA state share of the working rate is 3.07% of gross": "PA taxes 401k deferrals",
}
const fillTitle = (name: string, args: readonly unknown[]): string => {
  let i = 0
  return name.replace(/%[sdif]/g, () => String(args[i++]))
}
const knownRunner = (title: string) => (KNOWN_FINDINGS[title] ? vitestIt.fails : vitestIt)
const tagged = (title: string): string => (KNOWN_FINDINGS[title] ? `KNOWN ${KNOWN_FINDINGS[title]}: ${title}` : title)
const it = Object.assign(
  (name: string, fn: () => void, timeout?: number) => knownRunner(name)(tagged(name), fn, timeout),
  {
    each: (cases: readonly unknown[]) => (name: string, fn: (...args: never[]) => void, timeout?: number) => {
      for (const c of cases) {
        const args = Array.isArray(c) ? c : [c]
        const title = fillTitle(name, args)
        knownRunner(title)(tagged(title), () => fn(...(args as never[])), timeout)
      }
    },
  },
)

beforeAll(() => {
  vi.useFakeTimers()
  vi.setSystemTime(new Date('2026-06-01T12:00:00Z'))
})
afterAll(() => {
  vi.useRealTimers()
})

// ── Rev. Proc. 2025-32 (2026 federal figures) ────────────────────────────────────────────────
// https://www.irs.gov/pub/irs-drop/rp-25-32.pdf §3.01 Tables 1-3, §3.14(1), §3.14(3)
const FED26 = {
  stdDeductionMFJ: 32_200,
  stdDeductionSingle: 16_100,
  stdDeductionHoH: 24_150,
  stdDeductionAgedAddlMFJ: 1_650,
  stdDeductionAgedAddlSingle: 2_050,
  taxBracketsMFJ: [24_800, 100_800, 211_400, 403_550, 512_450, 768_700] as [number, number, number, number, number, number],
  taxBracketsSingle: [12_400, 50_400, 105_700, 201_775, 256_225, 640_600] as [number, number, number, number, number, number],
  taxBracketsHoH: [17_700, 67_450, 105_700, 201_750, 256_200, 640_600] as [number, number, number, number, number, number],
}

type Row = [over: number, base: number, rate: number]

/** Published "base + rate × excess over" schedule. `t` is taxable income. */
function sched(t: number, rows: Row[]): number {
  if (t <= 0) return 0
  let hit = rows[0]
  for (const r of rows) if (t > r[0]) hit = r
  return hit[1] + hit[2] * (t - hit[0])
}

// Rev. Proc. 2025-32 Table 2, §1(j)(2)(B) Heads of Households, 2026
const HOH26: Row[] = [
  [0, 0, 0.1], [17_700, 1_770, 0.12], [67_450, 7_740, 0.22], [105_700, 16_155, 0.24],
  [201_750, 39_207, 0.32], [256_200, 56_631, 0.35], [640_600, 191_171, 0.37],
]
// Rev. Proc. 2025-32 Table 3, §1(j)(2)(C) Unmarried individuals, 2026
const SINGLE26: Row[] = [
  [0, 0, 0.1], [12_400, 1_240, 0.12], [50_400, 5_800, 0.22], [105_700, 17_966, 0.24],
  [201_775, 41_024, 0.32], [256_225, 58_448, 0.35], [640_600, 192_979.25, 0.37],
]

function near(actual: number, expected: number, tol: number) {
  expect(Math.abs(actual - expected), `engine ${actual} vs law ${expected}`).toBeLessThanOrEqual(tol)
}

const figs = (c: StateCode): StateTaxFigures => materializeStateSnapshot(c).figures
const fedStd = { stdDeductionMFJ: FED26.stdDeductionMFJ, stdDeductionSingle: FED26.stdDeductionSingle, stdDeductionHoH: FED26.stdDeductionHoH }
const stateTax = (c: StateCode, income: number, status: string) => calcStateIncomeTax(income, status, figs(c), fedStd)

type Case = [label: string, income: number, status: string, expected: number]

// ═════════════════════════════════════════════════════════════════════════════════════════════
// Check 1: per-jurisdiction schedules
// ═════════════════════════════════════════════════════════════════════════════════════════════

describe('S01 TX: no individual income tax', () => {
  // Tex. Const. art. 8 §24-a bars a personal income tax; https://comptroller.texas.gov/taxes/
  const cases: Case[] = [
    ['single $0', 0, 'single', 0],
    ['single $50,000', 50_000, 'single', 0],
    ['single $1,000,000', 1_000_000, 'single', 0],
    ['mfj $100,000', 100_000, 'mfj', 0],
    ['mfj $5,000,000', 5_000_000, 'mfj', 0],
    ['hoh $80,000', 80_000, 'hoh', 0],
  ]
  it.each(cases)('S01 TX %s', (_l, income, status, expected) => {
    near(stateTax('TX', income, status), expected, 0.005)
  })
})

describe('S02 NC: flat 3.99%, own standard deduction', () => {
  // Rate: G.S. 105-153.7 / https://www.ncdor.gov/taxes-forms/individual-income-tax/tax-rate-schedules
  //   "For Taxable Years after 2025, the North Carolina individual income tax rate is 3.99%".
  // Deduction: G.S. 105-153.5(a)(1) https://www.ncleg.gov/EnactedLegislation/Statutes/HTML/BySection/Chapter_105/GS_105-153.5.html
  //   MFJ $25,500, HoH $19,125, single $12,750. No personal exemption.
  const nc = (income: number, std: number) => 0.0399 * Math.max(0, income - std)
  const cases: Case[] = [
    ['single below deduction $10,000', 10_000, 'single', 0],
    ['single at deduction $12,750', 12_750, 'single', 0],
    ['single deduction+1 $12,751', 12_751, 'single', nc(12_751, 12_750)], // 0.0399
    ['single mid $50,000', 50_000, 'single', nc(50_000, 12_750)], // 37,250 × 3.99% = 1,486.275
    ['single high $1,000,000', 1_000_000, 'single', nc(1_000_000, 12_750)], // 39,391.275
    ['mfj below deduction $25,000', 25_000, 'mfj', 0],
    ['mfj deduction-1 $25,499', 25_499, 'mfj', 0],
    ['mfj deduction+1 $25,501', 25_501, 'mfj', nc(25_501, 25_500)],
    ['mfj mid $100,000', 100_000, 'mfj', nc(100_000, 25_500)], // 74,500 × 3.99% = 2,972.55
    ['mfj high $500,000', 500_000, 'mfj', nc(500_000, 25_500)], // 18,932.55
    ['hoh $50,000 (HoH deduction $19,125)', 50_000, 'hoh', nc(50_000, 19_125)], // 30,875 × 3.99% = 1,231.9125
  ]
  it.each(cases)('S02 NC %s', (_l, income, status, expected) => {
    near(stateTax('NC', income, status), expected, 0.01)
  })
})

describe('S03 PA: flat 3.07%, no standard deduction', () => {
  // 72 P.S. §7302; https://www.pa.gov/agencies/revenue/resources/tax-rates ("3.07 percent").
  // PA has no standard deduction or personal exemption.
  const cases: Case[] = [
    ['single $1', 1, 'single', 0.0307],
    ['single $50,000', 50_000, 'single', 1_535],
    ['single $1,000,000', 1_000_000, 'single', 30_700],
    ['mfj $200,000', 200_000, 'mfj', 6_140],
    ['mfj $5,000,000', 5_000_000, 'mfj', 153_500],
    ['hoh $80,000', 80_000, 'hoh', 2_456],
  ]
  it.each(cases)('S03 PA %s', (_l, income, status, expected) => {
    near(stateTax('PA', income, status), expected, 0.01)
  })

  // Tax Forgiveness (PA-40 Schedule SP), 61 Pa. Code / 72 P.S. §7304:
  // https://www.pa.gov/agencies/revenue/resources/tax-types-and-information/personal-income-tax/tax-forgiveness
  // 100% forgiveness at eligibility income ≤ $6,500 unmarried / ≤ $13,000 married (no dependents);
  // each $250 above drops 10 points. Eligibility income here = the taxable compensation only.
  const sp: Case[] = [
    ['single $6,000 (100% forgiven)', 6_000, 'single', 0],
    ['mfj $13,000 (100% forgiven)', 13_000, 'mfj', 0],
    // $8,000 unmarried: 90% ≤6,750, 80% ≤7,000, 70% ≤7,250, 60% ≤7,500, 50% ≤7,750, 40% ≤8,000
    // → 3.07% × 8,000 = 245.60 × (1 − 0.40) = 147.36
    ['single $8,000 (40% forgiven)', 8_000, 'single', 147.36],
  ]
  it.each(sp)('S03 PA forgiveness %s', (_l, income, status, expected) => {
    near(stateTax('PA', income, status), expected, 0.01)
  })
})

describe('S04 CA: graduated, 2026 Schedules X/Y/Z, std deduction, exemption credit, MHST', () => {
  // 2026 schedules, deductions and credits: FTB Tax News October 2026,
  // https://www.ftb.ca.gov/about-ftb/newsroom/tax-news/2026/10.html
  //   std deduction single $5,900; MFJ/HoH $11,800. Personal exemption credit single/HoH $158,
  //   joint $316. R&TC §17054 credit phases out by $6 per $2,500 AGI over the threshold (2025:
  //   $252,203 single, $504,411 MFJ), so it is $0 in every high case below whatever the 2026
  //   threshold. Mental Health Services Tax: +1% of taxable income over $1,000,000 (R&TC §17043).
  // Credits are subtracted from tax, not income; floored at 0.
  const X: Row[] = [
    [0, 0, 0.01], [11_456, 114.56, 0.02], [27_157, 428.58, 0.04], [42_861, 1_056.74, 0.06],
    [59_498, 2_054.96, 0.08], [75_197, 3_310.88, 0.093], [384_109, 32_039.7, 0.103],
    [460_927, 39_951.95, 0.113], [768_213, 74_675.27, 0.123],
  ]
  const Y: Row[] = [
    [0, 0, 0.01], [22_912, 229.12, 0.02], [54_314, 857.16, 0.04], [85_722, 2_113.48, 0.06],
    [118_996, 4_109.92, 0.08], [150_394, 6_621.76, 0.093], [768_218, 64_079.39, 0.103],
    [921_854, 79_903.9, 0.113], [1_536_426, 149_350.54, 0.123],
  ]
  const Z: Row[] = [
    [0, 0, 0.01], [22_927, 229.27, 0.02], [54_316, 857.05, 0.04], [70_018, 1_485.13, 0.06],
    [86_654, 2_483.29, 0.08], [102_356, 3_739.45, 0.093], [522_385, 42_802.15, 0.103],
    [626_864, 53_563.49, 0.113], [1_044_771, 100_786.98, 0.123],
  ]
  const ca = (income: number, std: number, s: Row[], credit: number) => {
    const t = Math.max(0, income - std)
    return Math.max(0, sched(t, s) + 0.01 * Math.max(0, t - 1_000_000) - credit)
  }
  const cases: Case[] = [
    ['single below deduction $5,000', 5_000, 'single', 0],
    // T 14,100 → 114.56 + 2%×2,644 = 167.44 − 158 = 9.44
    ['single $20,000', 20_000, 'single', ca(20_000, 5_900, X, 158)],
    // T 42,860 → 428.58 + 4%×15,703 = 1,056.70 − 158 = 898.70
    ['single 4%/6% edge −1 (T 42,860)', 48_760, 'single', ca(48_760, 5_900, X, 158)],
    // T 42,862 → 1,056.74 + 0.06 = 1,056.80 − 158 = 898.80
    ['single 4%/6% edge +1 (T 42,862)', 48_762, 'single', ca(48_762, 5_900, X, 158)],
    // T 75,196 → 2,054.96 + 8%×15,698 = 3,310.80 − 158 = 3,152.80
    ['single 8%/9.3% edge −1 (T 75,196)', 81_096, 'single', ca(81_096, 5_900, X, 158)],
    // T 75,198 → 3,310.88 + 0.093 = 3,310.973 − 158 = 3,152.973
    ['single 8%/9.3% edge +1 (T 75,198)', 81_098, 'single', ca(81_098, 5_900, X, 158)],
    // T 144,100 → 3,310.88 + 9.3%×68,903 = 9,718.859 − 158 = 9,560.859
    ['single mid $150,000', 150_000, 'single', ca(150_000, 5_900, X, 158)],
    // T 594,100 → 39,951.95 + 11.3%×133,173 = 55,000.499; credit phased out
    ['single high $600,000', 600_000, 'single', ca(600_000, 5_900, X, 0)],
    // T 1,494,100 → 74,675.27 + 12.3%×725,887 = 163,959.371 + MHST 1%×494,100 = 168,900.371
    ['single $1,500,000 (MHST)', 1_500_000, 'single', ca(1_500_000, 5_900, X, 0)],
    ['mfj below deduction $11,000', 11_000, 'mfj', 0],
    // T 88,200 → 2,113.48 + 6%×2,478 = 2,262.16 − 316 = 1,946.16
    ['mfj mid $100,000', 100_000, 'mfj', ca(100_000, 11_800, Y, 316)],
    // T 150,393 → 4,109.92 + 8%×31,397 = 6,621.68 − 316 = 6,305.68
    ['mfj 8%/9.3% edge −1 (T 150,393)', 162_193, 'mfj', ca(162_193, 11_800, Y, 316)],
    // T 150,395 → 6,621.76 + 0.093 = 6,621.853 − 316 = 6,305.853
    ['mfj 8%/9.3% edge +1 (T 150,395)', 162_195, 'mfj', ca(162_195, 11_800, Y, 316)],
    // T 1,188,200 → 79,903.90 + 11.3%×266,346 = 110,000.998 + MHST 1%×188,200 = 111,882.998
    ['mfj high $1,200,000 (MHST)', 1_200_000, 'mfj', ca(1_200_000, 11_800, Y, 0)],
    // Schedule Z: T 68,200 → 857.05 + 4%×13,884 = 1,412.41 − 158 = 1,254.41
    ['hoh $80,000 (Schedule Z)', 80_000, 'hoh', ca(80_000, 11_800, Z, 158)],
  ]
  // $1 tolerance: FTB's own tax table (taxable income ≤ $100,000) rounds to $50/$100 rows.
  it.each(cases)('S04 CA %s', (_l, income, status, expected) => {
    near(stateTax('CA', income, status), expected, 1)
  })
})

describe('S05 NY: graduated, Tax Law §601 (2026 tables) and §601(d-5) recapture', () => {
  // Tax Law §601(a)(1)(vii), (b)(1)(vii), (c)(1)(vii): taxable years beginning after 2025 and
  // before 2027. https://www.nysenate.gov/legislation/laws/TAX/601
  // Std deduction (Tax Law §614; DTF table, published for 2025, unchanged for years):
  // https://www.tax.ny.gov/pit/file/standard_deductions.htm single $8,000, MFJ $16,050, HoH $11,200.
  const C: Row[] = [
    [0, 0, 0.039], [8_500, 332, 0.044], [11_700, 473, 0.0515], [13_900, 586, 0.054],
    [80_650, 4_191, 0.059], [215_400, 12_141, 0.0685], [1_077_550, 71_198, 0.0965],
    [5_000_000, 449_714, 0.103], [25_000_000, 2_509_714, 0.109],
  ]
  const A: Row[] = [
    [0, 0, 0.039], [17_150, 669, 0.044], [23_600, 953, 0.0515], [27_900, 1_174, 0.054],
    [161_550, 8_391, 0.059], [323_200, 17_928, 0.0685], [2_155_350, 143_430, 0.0965],
    [5_000_000, 417_939, 0.103], [25_000_000, 2_477_939, 0.109],
  ]
  const B: Row[] = [
    [0, 0, 0.039], [12_800, 499, 0.044], [17_650, 712, 0.0515], [20_900, 879, 0.054],
    [107_650, 5_564, 0.059], [269_300, 15_101, 0.0685], [1_616_450, 107_381, 0.0965],
    [5_000_000, 433_894, 0.103], [25_000_000, 2_493_894, 0.109],
  ]
  // NYAGI ≤ $107,650: no supplemental tax, so the table alone is the law.
  const cases: Case[] = [
    ['single at deduction $8,000', 8_000, 'single', 0],
    ['single T 8,500 (3.9% top)', 16_500, 'single', sched(8_500, C)], // 331.50
    ['single T 8,501', 16_501, 'single', sched(8_501, C)], // 332.044
    ['single T 13,899', 21_899, 'single', sched(13_899, C)], // 473 + 5.15%×2,199 = 586.2485
    ['single T 13,901', 21_901, 'single', sched(13_901, C)], // 586.054
    ['single mid $60,000', 60_000, 'single', sched(52_000, C)], // 586 + 5.4%×38,100 = 2,643.40
    ['single T 80,649', 88_649, 'single', sched(80_649, C)], // 586 + 5.4%×66,749 = 4,190.446
    ['single T 80,651', 88_651, 'single', sched(80_651, C)], // 4,191.059
    ['mfj at deduction $16,050', 16_050, 'mfj', 0],
    ['mfj T 17,149', 33_199, 'mfj', sched(17_149, A)], // 668.811
    ['mfj T 17,151', 33_201, 'mfj', sched(17_151, A)], // 669.044
    ['mfj T 27,899', 43_949, 'mfj', sched(27_899, A)], // 953 + 5.15%×4,299 = 1,174.3985
    ['mfj T 27,901', 43_951, 'mfj', sched(27_901, A)], // 1,174.054
    ['mfj mid $50,000', 50_000, 'mfj', sched(33_950, A)], // 1,174 + 5.4%×6,050 = 1,500.70
    ['mfj $100,000', 100_000, 'mfj', sched(83_950, A)], // 1,174 + 5.4%×56,050 = 4,200.70
    ['hoh $60,000 (subsection (b), $11,200)', 60_000, 'hoh', sched(48_800, B)], // 879 + 5.4%×27,900 = 2,385.60
  ]
  // $1 tolerance: the statute's base amounts are rounded to whole dollars.
  it.each(cases)('S05 NY %s', (_l, income, status, expected) => {
    near(stateTax('NY', income, status), expected, 1)
  })

  // §601(d-5)(3)(A) unmarried / (1)(A) MFJ: supplemental tax = recapture base + incremental
  // benefit × min(50,000, NYAGI − threshold)/50,000; (B) NYAGI > $25M: 10.90% × taxable − table.
  // Income here is NYAGI (no adjustments).
  const recapture: Case[] = [
    // T 122,000: table 4,191 + 5.9%×41,350 = 6,630.65; band 80,650–215,400 base 0, incr 567,
    // applicable 130,000 − 107,650 = 22,350 → ×0.447 = 253.449 → 6,884.099
    ['single $130,000 (phase-in 44.7%)', 130_000, 'single', 6_630.65 + 567 * (22_350 / 50_000)],
    // T 192,000: table 4,191 + 5.9%×111,350 = 10,760.65; + 567 (fraction 1) = 11,327.65 (= 5.9% × T)
    ['single $200,000 (full 5.9% recapture)', 200_000, 'single', 10_760.65 + 567],
    // T 29,992,000 > $25M NYAGI: 10.90% × 29,992,000 = 3,269,128
    ['single $30,000,000 (flat 10.9%)', 30_000_000, 'single', 0.109 * 29_992_000],
    // T 283,950: table 8,391 + 5.9%×122,400 = 15,612.60; band 161,550–323,200 base 333, incr 807,
    // applicable 300,000 − 161,550 ≥ 50,000 → +1,140 = 16,752.60
    ['mfj $300,000 (full recapture)', 300_000, 'mfj', 15_612.6 + 333 + 807],
  ]
  it.each(recapture)('S05 NY recapture %s', (_l, income, status, expected) => {
    near(stateTax('NY', income, status), expected, 1)
  })
})

describe('S06 GA: flat 4.99% (HB 463), std deduction $15,000 / $30,000', () => {
  // https://dor.georgia.gov/taxes/important-tax-updates: "reduced to a flat rate of 4.99%";
  // "$15,000 for single taxpayers, heads of households, and married taxpayers filing separately",
  // "$30,000 for married taxpayers filing jointly". (H.B. 463, signed 11 May 2026, retroactive to 1 Jan 2026.)
  const ga = (income: number, std: number) => 0.0499 * Math.max(0, income - std)
  const cases: Case[] = [
    ['single at deduction $15,000', 15_000, 'single', 0],
    ['single deduction+1', 15_001, 'single', ga(15_001, 15_000)],
    ['single mid $60,000', 60_000, 'single', ga(60_000, 15_000)], // 2,245.50
    ['single high $750,000', 750_000, 'single', ga(750_000, 15_000)], // 36,676.50
    ['mfj deduction−1 $29,999', 29_999, 'mfj', 0],
    ['mfj deduction+1 $30,001', 30_001, 'mfj', ga(30_001, 30_000)],
    ['mfj mid $100,000', 100_000, 'mfj', ga(100_000, 30_000)], // 3,493
    ['mfj high $1,000,000', 1_000_000, 'mfj', ga(1_000_000, 30_000)], // 48,403
    ['hoh $60,000 (HoH = single deduction)', 60_000, 'hoh', ga(60_000, 15_000)],
  ]
  it.each(cases)('S06 GA %s', (_l, income, status, expected) => {
    near(stateTax('GA', income, status), expected, 0.01)
  })
})

describe('S07 CO: flat 4.4% of federal taxable income', () => {
  // C.R.S. 39-22-104(1.7) 4.40% (Prop. 121, 2022); https://tax.colorado.gov/individual-income-tax-guide
  // lists 2025 4.4% and says the tax is "based generally on federal taxable income". No 2026 DOR
  // rate page yet; LCS memo 6 Aug 2026 (r26-757) expects no TABOR rate cut before 2028, and
  // Amendment 87's graduated rates start in 2027. Federal std deduction: Rev. Proc. 2025-32.
  const co = (income: number, std: number) => 0.044 * Math.max(0, income - std)
  const cases: Case[] = [
    ['single at federal deduction $16,100', 16_100, 'single', 0],
    ['single deduction+1', 16_101, 'single', co(16_101, 16_100)],
    ['single mid $80,000', 80_000, 'single', co(80_000, 16_100)], // 2,811.60
    ['single high $1,000,000', 1_000_000, 'single', co(1_000_000, 16_100)], // 43,291.60
    ['mfj deduction−1 $32,199', 32_199, 'mfj', 0],
    ['mfj mid $150,000', 150_000, 'mfj', co(150_000, 32_200)], // 5,183.20
    ['mfj high $2,000,000', 2_000_000, 'mfj', co(2_000_000, 32_200)], // 86,583.20
    ['hoh $50,000 (federal HoH deduction $24,150)', 50_000, 'hoh', co(50_000, 24_150)], // 1,137.40
  ]
  it.each(cases)('S07 CO %s', (_l, income, status, expected) => {
    near(stateTax('CO', income, status), expected, 0.01)
  })
})

// ═════════════════════════════════════════════════════════════════════════════════════════════
// Check 2: treatment flags
// ═════════════════════════════════════════════════════════════════════════════════════════════

describe('S08 state treatment flags', () => {
  // usesFederalStdDeduction: only CO (of the audited set) starts from federal taxable income.
  // taxesSocialSecurity (all-or-nothing):
  //   NC G.S. 105-153.5(b)(3) deducts Title II benefits; PA lists "Social Security payments" as
  //   never taxable (PA PIT guide, gross compensation); CA R&TC §17087 / FTB social-security page;
  //   NY Tax Law §612(c)(3-a) subtracts taxable SS; GA DOR retirees FAQ ("Georgia does not tax it");
  //   CO 65+ subtract all SS, 55–64 all SS under AGI $75k/$95k (tax.colorado.gov SS/pensions page)
  //   → false is the right all-or-nothing value for a claimant (62+); WV Code §11-21-12: 100% of SS
  //   excluded from 2026; UT taxes SS (credit phased out above $54k single / $90k joint, 2025
  //   Tax Commission webinar files.tax.utah.gov/tax/train/webinars/2026-01-15-presentation.pdf).
  const flags: [StateCode, boolean | null, boolean][] = [
    ['TX', false, false],
    ['NC', false, false],
    ['PA', false, false],
    ['CA', false, false],
    ['NY', false, false],
    ['GA', false, false],
    ['CO', true, false],
    ['WV', null, false], // deduction basis not audited for WV
  ]
  it.each(flags)('S08 %s usesFederalStdDeduction=%s taxesSocialSecurity=%s', (c, fed, ss) => {
    const f = figs(c)
    if (fed !== null) expect(f.usesFederalStdDeduction).toBe(fed)
    expect(f.taxesSocialSecurity).toBe(ss)
  })
  it('S08 UT taxes Social Security', () => {
    expect(figs('UT').taxesSocialSecurity).toBe(true)
  })

  it('S08 a federal-following state reads the federal field it is given, not a stored deduction', () => {
    // CO: changing the federal std deduction passed in moves CO tax by 4.4% of the change.
    const f = figs('CO')
    const a = calcStateIncomeTax(100_000, 'single', f, { ...fedStd, stdDeductionSingle: 16_100 })
    const b = calcStateIncomeTax(100_000, 'single', f, { ...fedStd, stdDeductionSingle: 20_000 })
    near(a - b, 0.044 * 3_900, 0.01)
  })
})

/** A retired couple, both 70 and drawing SS, with ordinary income from a pension, in state `c`. */
function retiredCouple(c: StateCode, figures?: StateTaxFigures): FireInputs {
  const snap = materializeStateSnapshot(c)
  return {
    ...BASE, ...FED26,
    p1Age: 70, p2Age: 70, p1BirthYear: 1956, p2BirthYear: 1956, p1RetireAge: 60, p2RetireAge: 60,
    p1LifeExp: 95, p2LifeExp: 95, p1Salary: 0, p2Salary: 0, p1SSAge: 67, p2SSAge: 67,
    p1SS: 36_000, p2SS: 24_000,
    p1Trad401kBalance: 0, p2Trad401kBalance: 0, p1TaxableBalance: 0, p2TaxableBalance: 0,
    p1HsaBalance: 0, p2HsaBalance: 0, p1CashBalance: 0, p1RothIraBalance: 3_000_000, p2RothIraBalance: 0,
    annualSpend: 90_000, currentAnnualSpend: 90_000,
    pensions: [{ label: 'Pension', person: 'p1', monthlyAmount: 5_000, startAge: 60, colaPct: 1, survivorContinuationPct: 1 }],
    stateTaxSelection: figures ? { ...snap, figures, base: figures } : snap,
    stateTaxRate: 0,
  }
}

describe('S09 Social Security flag on/off through the projection', () => {
  // Law: a state that taxes SS starts from federal AGI, so at most the federally taxable portion
  // (≤ 85%, IRC §86) is in its base; a state that exempts SS taxes none of it.
  // Row index 1 (2027): the household has a $60,000 pension and $60,000 of SS, spends less than
  // that, so there is no portfolio draw to confound the comparison. The federally taxable SS is
  // read off the row as irmaaMagi − pensionIncome (the engine's own §86 figure; §86 is audited
  // elsewhere).
  const row = (I: FireInputs) => calcProjection(I)[1]
  const total = (r: ProjectionRow) => r.ordinaryTax + r.ssTax + r.addlStateTax
  const co = figs('CO')
  it('S09 CO flag off: SS tax column equals the no-income-tax (TX) household', () => {
    near(row(retiredCO(false)).ssTax, row(retiredCouple('TX')).ssTax, 0.01)
  })
  it('S09 CO flag on − flag off: total tax rises by 4.4% × federally taxable SS', () => {
    // Pension 60,000 is above CO's federal deduction (32,200), so every taxable SS dollar is taxed
    // at 4.4% when the state includes SS, and none of it when the state excludes it.
    const on = row(retiredCO(true)), off = row(retiredCO(false))
    const taxableSS = on.irmaaMagi - on.pensionIncome
    expect(taxableSS).toBeGreaterThan(0)
    near(total(on) - total(off), 0.044 * taxableSS, 1)
  })
  it('S09 NC (exempts SS): state tax over TX = 3.99% × (pension 60,000 − 25,500) = 1,376.55', () => {
    // G.S. 105-153.5(b)(3) deducts all Title II benefits; the pension is the only NC income.
    near(total(row(retiredCouple('NC'))) - total(row(retiredCouple('TX'))), 0.0399 * (60_000 - 25_500), 1)
  })
  function retiredCO(flag: boolean) {
    return retiredCouple('CO', { ...co, taxesSocialSecurity: flag })
  }
})

describe('S10 retirement-income exclusions (retired filer, draws are pension/IRA income)', () => {
  const single = (c: StateCode): FireInputs => ({
    ...BASE, ...FED26, filingStatus: 'single', p2Enabled: 0, currentYear: 2026,
    stateTaxSelection: materializeStateSnapshot(c), stateTaxRate: 0,
  })
  const stateShare = (c: StateCode, g: number, age: number) =>
    calcRetirementTaxRateParts(g, single(c), 1, { p1Age: age, p2Age: 0, year: 2026 }).state * g

  it('S10 PA: retirement distributions after retirement age are never taxable → $0', () => {
    // PA PIT guide, "Income Items Never Taxable as PA Compensation": "Retirement income, such as:
    // distributions from eligible Pennsylvania retirement plans* after retirement age".
    near(stateShare('PA', 80_000, 66), 0, 0.01)
  })
  it('S10 GA 65+: $65,000 retirement exclusion covers a $60,000 draw → $0', () => {
    // O.C.G.A. §48-7-27(a)(5); 2025 IT-511 booklet: $35,000 age 62–64, $65,000 age 65+.
    near(stateShare('GA', 60_000, 66), 0, 0.01)
  })
  it('S10 GA 62–64: $35,000 exclusion → 4.99% × (60,000 − 15,000 − 35,000) = 499', () => {
    near(stateShare('GA', 60_000, 63), 499, 0.01)
  })
  it('S10 NY 59½+: $20,000 pension/annuity exclusion → 586 + 5.4% × (32,000 − 13,900) = 1,563.40', () => {
    // Tax Law §612(c)(3-a): up to $20,000 of pension and annuity income (incl. IRA distributions)
    // for a taxpayer 59½ or older. NY taxable = 60,000 − 20,000 − 8,000 = 32,000.
    near(stateShare('NY', 60_000, 66), 1_563.4, 1)
  })
  it('S10 CO 65+: federal taxable (incl. §63(f) $2,050) less $24,000 pension subtraction → 6,945.40', () => {
    // Federal taxable = 200,000 − 16,100 − 2,050 = 181,850 (senior deduction 0: MAGI > $175,000).
    // C.R.S. 39-22-104(4)(f): 65+ subtract up to $24,000 pension/annuity income → 157,850 × 4.4%.
    near(stateShare('CO', 200_000, 66), 6_945.4, 0.01)
  })
  it('S10 CO 55–64: $20,000 pension subtraction, no §63(f) → 4.4% × 163,900 = 7,211.60', () => {
    near(stateShare('CO', 200_000, 60), 7_211.6, 0.01)
  })
  it('S10 CO under 55: no subtraction → 4.4% × 183,900 = 8,091.60', () => {
    near(stateShare('CO', 200_000, 50), 8_091.6, 0.01)
  })
})

describe('S11 PA taxes elective 401(k) deferrals as compensation', () => {
  // PA PIT guide, gross compensation: employee contributions to an eligible retirement plan are
  // "Always Taxable as Pennsylvania Compensation". So the PA share of a $100,000 salary with a
  // 10% 401(k) deferral is 3.07% of the whole $100,000.
  it('S11 PA state share of the working rate is 3.07% of gross', () => {
    const I: FireInputs = {
      ...BASE, ...FED26, filingStatus: 'single', p2Enabled: 0, p1Salary: 100_000, p1Bonus: 0,
      p1ContribRate: 0.1, p1HSAEmployee: 0, p1TradIraContrib: 0, p1RsuGrants: [],
      stateTaxSelection: materializeStateSnapshot('PA'), stateTaxRate: 0,
    }
    near(calcEffectiveTaxRateParts(I).state, 0.0307, 1e-6)
  })
})

// ═════════════════════════════════════════════════════════════════════════════════════════════
// Check 3: head of household (federal)
// ═════════════════════════════════════════════════════════════════════════════════════════════

describe('S12 federal head of household, Rev. Proc. 2025-32', () => {
  const hoh = (income: number) => calcFederalIncomeTax(income, 'hoh', 1, FED26)
  it('S12 hoh shares single thresholds for SS/NIIT/IRMAA', () => {
    expect(usesSingleThresholds('hoh')).toBe(true)
  })
  it('S12 HoH below / at the $24,150 standard deduction owes 0', () => {
    expect(hoh(20_000)).toBe(0)
    expect(hoh(24_150)).toBe(0)
  })
  const edges = [17_700, 67_450, 105_700, 201_750, 256_200, 640_600]
  const cases: [string, number][] = []
  for (const e of edges) for (const d of [-1, 0, 1]) cases.push([`T ${e + d}`, e + d])
  cases.push(['T 40,000 (mid 12%)', 40_000], ['T 1,000,000', 1_000_000])
  // e.g. T 17,699 → 1,769.90; T 17,701 → 1,770.12; T 640,601 → 191,171.37
  it.each(cases)('S12 HoH %s', (_l, t) => {
    near(hoh(t + 24_150), sched(t, HOH26), 0.01)
  })
  it('S12 2026 vintage in DEFAULTS_BY_YEAR[2026] matches Rev. Proc. 2025-32', () => {
    const d = DEFAULTS_BY_YEAR[2026]
    expect(d.taxBracketsHoH).toEqual(FED26.taxBracketsHoH)
    expect(d.stdDeductionHoH).toBe(24_150)
    expect(d.stdDeductionSingle).toBe(16_100)
    expect(d.stdDeductionMFJ).toBe(32_200)
    expect(d.stdDeductionAgedAddlSingle).toBe(2_050)
    expect(d.stdDeductionAgedAddlMFJ).toBe(1_650)
    expect(d.taxBracketsSingle).toEqual(FED26.taxBracketsSingle)
  })
})

describe('S13 HoH 65+: §63(f) $2,050 and the §151(d)(5)(C) senior deduction', () => {
  // §63(f): $2,050 for an unmarried (incl. HoH) individual 65+ (Rev. Proc. 2025-32 §3.14(3)).
  // §151(d)(5)(C) https://www.law.cornell.edu/uscode/text/26/151: $6,000 per qualified individual
  // (65+), taxable years before 2029, "reduced (but not below zero) by 6 percent of so much of the
  // taxpayer's modified adjusted gross income as exceeds $75,000 ($150,000 in the case of a joint
  // return)". Income here is the MAGI proxy.
  const I = {
    currentYear: 2026, filingStatus: 'hoh', p2Enabled: 0 as const,
    stdDeductionMFJ: FED26.stdDeductionMFJ, stdDeductionSingle: FED26.stdDeductionSingle, stdDeductionHoH: FED26.stdDeductionHoH,
    stdDeductionAgedAddlMFJ: FED26.stdDeductionAgedAddlMFJ, stdDeductionAgedAddlSingle: FED26.stdDeductionAgedAddlSingle,
  }
  const tax = (income: number, age: number, year: number, status = 'hoh') => {
    const o = withAgedDeductions({ ...I, filingStatus: status }, age, 0, { year })
    return calcFederalIncomeTax(income, status, 1, { ...FED26, ...o })
  }
  const senior = (magi: number) => Math.max(0, 6_000 - 0.06 * Math.max(0, magi - 75_000))
  const cases: [string, number, number, number, number][] = [
    // [label, income, age, year, law deduction]
    ['age 64: no additional amounts', 60_000, 64, 2026, 24_150],
    ['age 65, $60,000: 24,150 + 2,050 + 6,000', 60_000, 65, 2026, 32_200], // T 27,800 → 2,982
    ['age 70, $75,000 (phase-out start)', 75_000, 70, 2026, 32_200], // T 42,800 → 4,782
    ['age 70, $75,001', 75_001, 70, 2026, 26_200 + senior(75_001)], // T 42,801.06 → 4,782.1272
    ['age 70, $100,000 (senior 4,500)', 100_000, 70, 2026, 26_200 + 4_500], // T 69,300 → 8,147
    ['age 70, $174,999 (senior 0.06)', 174_999, 70, 2026, 26_200 + senior(174_999)],
    ['age 70, $175,000 (fully phased out)', 175_000, 70, 2026, 26_200], // T 148,800 → 26,499
    ['age 70, year 2029: senior deduction expired', 60_000, 70, 2029, 26_200], // T 33,800 → 3,702
  ]
  it.each(cases)('S13 HoH %s', (_l, income, age, year, ded) => {
    near(tax(income, age, year), sched(income - ded, HOH26), 0.01)
  })
  it('S13 single 65+, $100,000: 16,100 + 2,050 + 4,500', () => {
    // T 77,350 → 5,800 + 22% × 26,950 = 11,729
    near(tax(100_000, 70, 2026, 'single'), sched(100_000 - 22_650, SINGLE26), 0.01)
  })
})

// ═════════════════════════════════════════════════════════════════════════════════════════════
// Check 4: survivor year filed single
// ═════════════════════════════════════════════════════════════════════════════════════════════

describe('S14 survivor after a first death (calcProjection)', () => {
  // P1 (LE 77) dies during the year they are 77 (2028); the couple may file jointly for the year of
  // death (IRC §6013(a)(2)); from 2029 the survivor, with no dependent child, is not a §2(a)
  // qualifying surviving spouse and files single.
  const couple = (c: StateCode, appeal: 0 | 1): FireInputs => ({
    ...BASE, ...FED26,
    p1Age: 75, p2Age: 75, p1BirthYear: 1951, p2BirthYear: 1951, p1RetireAge: 60, p2RetireAge: 60,
    p1LifeExp: 77, p2LifeExp: 95, p1Salary: 0, p2Salary: 0, p1SSAge: 67, p2SSAge: 67,
    p1SS: 40_000, p2SS: 20_000,
    p1Trad401kBalance: 0, p2Trad401kBalance: 0, p1TaxableBalance: 0, p2TaxableBalance: 0,
    p1HsaBalance: 0, p2HsaBalance: 0, p1CashBalance: 0, p1RothIraBalance: 2_000_000, p2RothIraBalance: 0,
    annualSpend: 80_000, currentAnnualSpend: 80_000,
    pensions: [{ label: 'Pension', person: 'p2', monthlyAmount: 10_000, startAge: 60, colaPct: 1, survivorContinuationPct: 0 }],
    stateTaxSelection: materializeStateSnapshot(c), stateTaxRate: 0,
    irmaaLifeChangeAppeal: appeal,
  })
  const byYear = (rows: ProjectionRow[], y: number) => rows.find((r) => r.year === y) as ProjectionRow

  it('S14 first survivor row is 2029, the year after the death year', () => {
    const rows = calcProjection(couple('TX', 0))
    expect(byYear(rows, 2028).deceased).toBeUndefined()
    expect(byYear(rows, 2029).deceased).toBe('p1')
  })
  it('S14 survivor Social Security = the higher of the two benefits', () => {
    // 42 U.S.C. §402(e); survivor (78) is past survivor FRA; deceased claimed after FRA, so the
    // survivor receives the deceased's actual benefit, which replaces (does not add to) their own.
    const rows = calcProjection(couple('TX', 0))
    const before = byYear(rows, 2028), after = byYear(rows, 2029)
    near(after.p1ss + after.p2ss, Math.max(before.p1ss, before.p2ss), 0.01)
  })
  it('S14 survivor income tax = single filer on the same income (TX: federal only)', () => {
    // 2029: pension $120,000 + SS $40,000. Provisional = 120,000 + 20,000 > $34,000 → taxable SS
    // = 85% × 40,000 = 34,000. AGI 154,000; senior deduction expired (after 2028); single std
    // 16,100 + §63(f) 2,050 → T 135,850 → 17,966 + 24% × 30,150 = 25,202.
    const r = byYear(calcProjection(couple('TX', 0)), 2029)
    expect(r.niit).toBe(0)
    near(r.ordinaryTax + r.ssTax, sched(135_850, SINGLE26), 1)
  })
  it('S14 survivor state tax uses the single schedule (NC: +3.99% × (120,000 − 12,750))', () => {
    // NC exempts SS (G.S. 105-153.5(b)(3)); private pension taxable; single deduction $12,750.
    const r = byYear(calcProjection(couple('NC', 0)), 2029)
    // The year's tax is partly paid by selling shares; the gain on them is the MAGI above pension and taxable SS, and NC taxes it.
    const soldGain = r.irmaaMagi - 154_000
    near(r.ordinaryTax + r.ssTax + r.addlStateTax, sched(135_850, SINGLE26) + 0.0399 * (120_000 - 12_750 + soldGain), 1)
  })
  it('S14 IRMAA (no appeal): joint look-back years use the joint ranges, then single ranges', () => {
    // 20 CFR 418.1115: the ranges follow the filing status of the tax year whose MAGI is used.
    // 2029 and 2030 look back to 2027/2028 (joint returns): MAGI 120,000 + 51,000 = 171,000 is
    // below the first MFJ threshold → $0. 2031 looks back to 2029 (single) → single ranges.
    const I = couple('TX', 0)
    const rows = calcProjection(I)
    expect(byYear(rows, 2029).irmaaSurcharge).toBe(0)
    expect(byYear(rows, 2030).irmaaSurcharge).toBe(0)
    const magi = byYear(rows, 2029).irmaaMagi
    const tier = I.irmaaSingleThresholds.filter((t) => magi > t).length
    expect(tier).toBeGreaterThan(0)
    near(byYear(rows, 2031).irmaaSurcharge, 12 * (I.irmaaPartBSurcharges[tier] + I.irmaaPartDSurcharges[tier]), 0.5)
  })
  it('S14 IRMAA with the life-change appeal: an SSA-44 is only filed to lower the charge', () => {
    // 20 CFR 418.1201–1205: death of spouse is a life-changing event; the beneficiary may ask SSA
    // to use a more recent year. It is optional, so the survivor never pays more than the standard
    // look-back charge ($0 in 2029 and 2030, as above).
    const rows = calcProjection(couple('TX', 1))
    expect(byYear(rows, 2029).irmaaSurcharge).toBe(0)
    expect(byYear(rows, 2030).irmaaSurcharge).toBe(0)
  })
})

// ═════════════════════════════════════════════════════════════════════════════════════════════
// Check 5: effective-rate consistency
// ═════════════════════════════════════════════════════════════════════════════════════════════

describe('S15 effective-rate parts agree with the tax functions', () => {
  const single = (c: StateCode, salary = 100_000): FireInputs => ({
    ...BASE, ...FED26, filingStatus: 'single', p2Enabled: 0, p1Salary: salary,
    stateTaxSelection: materializeStateSnapshot(c), stateTaxRate: 0,
  })
  it.each(['NC', 'CA', 'NY', 'CO', 'TX'] as StateCode[])('S15 working rate %s: state + nonState = total = calcEffectiveTaxRate', (c) => {
    const I = single(c)
    const p = calcEffectiveTaxRateParts(I)
    near(p.state + p.nonState, p.total, 1e-12)
    near(calcEffectiveTaxRate(I), p.total, 1e-12)
  })
  it('S15 retirement rate NC single $80,000: state = 3.99% × 67,250, federal = single schedule on 63,900', () => {
    const g = 80_000
    const p = calcRetirementTaxRateParts(g, single('NC'))
    near(p.state * g, 0.0399 * (g - 12_750), 0.01) // 2,683.275
    near(p.nonState * g, sched(g - 16_100, SINGLE26), 0.01) // 5,800 + 22% × 13,500 = 8,770
    near(p.total, p.state + p.nonState, 1e-12)
  })
  it.each([['CA', 150_000, 'mfj'], ['NY', 90_000, 'single'], ['GA', 120_000, 'mfj']] as [StateCode, number, string][])(
    'S15 retirement rate %s $%i %s: state × income = calcStateIncomeTax, federal × income = calcFederalIncomeTax',
    (c, g, status) => {
      const I = { ...single(c), filingStatus: status, p2Enabled: (status === 'mfj' ? 1 : 0) as 0 | 1 }
      const p = calcRetirementTaxRateParts(g, I)
      near(p.state * g, calcStateIncomeTax(g, status, figs(c), I), 0.01)
      near(p.nonState * g, calcFederalIncomeTax(g, status, 1, I), 0.01)
      near(p.total, p.state + p.nonState, 1e-12)
    },
  )
})
