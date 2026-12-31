// Independent statute oracle (federal tax, tax year 2026).
// Every expectation is hand-derived from the primary source, never from the engine:
//   - Rev. Proc. 2025-32 §4.01 (Tables 1 and 3), §4.03 (max zero/15% rate amounts), §4.14 (standard deduction)
//   - IRC §1(h)(1) and the 2025 Form 1040 Qualified Dividends and Capital Gain Tax Worksheet (QDCGT)
//   - IRC §86 and IRS Pub. 915 Worksheet 1
//   - IRC §1411(a)(1), (b), (c)(1)
//   - IRC §3101(a), (b)(1), (b)(2); §3121(v)(1)(A); SSA 2026 contribution and benefit base $184,500
//   - IRC §63(f) (Rev. Proc. 2025-32 §4.14(3)) and §151(d)(5)(C) (P.L. 119-21 §70103 senior deduction)
// Rounding: the IRS Tax Table (taxable income under $100,000) taxes the midpoint of a $50 band; this
// suite uses the exact rate-schedule formula throughout, so cents-level precision (toBeCloseTo(x, 2))
// is expected unless stated otherwise.
import { describe, it, expect } from 'vitest'
import {
  calcFederalIncomeTax,
  calcLTCGTax,
  calcTaxableSocialSecurity,
  calcNIIT,
  calcFICA,
  calcEffectiveTaxRate,
  calcRetirementTaxRate,
} from '../engine.js'
import {
  DEFAULT_BRACKETS_MFJ,
  DEFAULT_BRACKETS_SINGLE,
  DEFAULT_LTCG_BRACKETS_MFJ,
  DEFAULT_LTCG_BRACKETS_SINGLE,
} from '../tax.js'
import { BASE } from '../__fixtures__/baseInputs.js'
import type { FireInputs } from '../../types/index.js'

// Rev. Proc. 2025-32 figures for 2026, passed explicitly so the math is tested independently of shipped defaults.
const LAW = {
  stdDeductionMFJ: 32_200,
  stdDeductionSingle: 16_100,
  taxBracketsMFJ: [24_800, 100_800, 211_400, 403_550, 512_450, 768_700] as const,
  taxBracketsSingle: [12_400, 50_400, 105_700, 201_775, 256_225, 640_600] as const,
  ltcgBracketsMFJ: [98_900, 613_700] as const,
  ltcgBracketsSingle: [49_450, 545_500] as const,
  stdDeductionAgedAddlMFJ: 1_650,
  stdDeductionAgedAddlSingle: 2_050,
}
const WAGE_BASE_2026 = 184_500

// calcFederalIncomeTax takes PRE-deduction income (per tax.d.ts), so X = taxable income + std deduction.
const fedMFJ = (preDeduction: number) => calcFederalIncomeTax(preDeduction, 'mfj', 1, LAW)
const fedSingle = (preDeduction: number) => calcFederalIncomeTax(preDeduction, 'single', 1, LAW)

describe('§1(j)(2)(A) MFJ rate table 2026 (Rev. Proc. 2025-32 Table 1), std deduction $32,200', () => {
  // §63(c)(2): standard deduction; taxable income cannot be negative, so tax = 0 at or below $32,200.
  it('zero, negative, and income at or below the standard deduction owe no tax', () => {
    expect(fedMFJ(0)).toBe(0)
    expect(fedMFJ(-10_000)).toBe(0)
    expect(fedMFJ(32_000)).toBe(0)
    expect(fedMFJ(32_200)).toBe(0)
  })

  // Table 1: "Not over $24,800 — 10% of the taxable income". TI = 24,799 / 24,800 / 24,801.
  it('10%/12% edge at TI $24,800', () => {
    expect(fedMFJ(32_200 + 24_799)).toBeCloseTo(2_479.9, 2)
    expect(fedMFJ(32_200 + 24_800)).toBeCloseTo(2_480, 2)
    expect(fedMFJ(32_200 + 24_801)).toBeCloseTo(2_480.12, 2)
  })

  // Table 1: "Over $24,800 but not over $100,800 — $2,480 plus 12% of the excess over $24,800" → $11,600 at the top.
  it('12%/22% edge at TI $100,800', () => {
    expect(fedMFJ(32_200 + 100_799)).toBeCloseTo(11_599.88, 2)
    expect(fedMFJ(32_200 + 100_800)).toBeCloseTo(11_600, 2)
    expect(fedMFJ(32_200 + 100_801)).toBeCloseTo(11_600.22, 2)
  })

  // Table 1: "$11,600 plus 22% of the excess over $100,800" → 11,600 + .22 × 110,600 = 35,932.
  it('22%/24% edge at TI $211,400', () => {
    expect(fedMFJ(32_200 + 211_399)).toBeCloseTo(35_931.78, 2)
    expect(fedMFJ(32_200 + 211_400)).toBeCloseTo(35_932, 2)
    expect(fedMFJ(32_200 + 211_401)).toBeCloseTo(35_932.24, 2)
  })

  // Table 1: "$35,932 plus 24% of the excess over $211,400" → 35,932 + .24 × 192,150 = 82,048.
  it('24%/32% edge at TI $403,550', () => {
    expect(fedMFJ(32_200 + 403_549)).toBeCloseTo(82_047.76, 2)
    expect(fedMFJ(32_200 + 403_550)).toBeCloseTo(82_048, 2)
    expect(fedMFJ(32_200 + 403_551)).toBeCloseTo(82_048.32, 2)
  })

  // Table 1: "$82,048 plus 32% of the excess over $403,550" → 82,048 + .32 × 108,900 = 116,896.
  it('32%/35% edge at TI $512,450', () => {
    expect(fedMFJ(32_200 + 512_449)).toBeCloseTo(116_895.68, 2)
    expect(fedMFJ(32_200 + 512_450)).toBeCloseTo(116_896, 2)
    expect(fedMFJ(32_200 + 512_451)).toBeCloseTo(116_896.35, 2)
  })

  // Table 1: "$116,896 plus 35% of the excess over $512,450" → 116,896 + .35 × 256,250 = 206,583.50.
  it('35%/37% edge at TI $768,700', () => {
    expect(fedMFJ(32_200 + 768_699)).toBeCloseTo(206_583.15, 2)
    expect(fedMFJ(32_200 + 768_700)).toBeCloseTo(206_583.5, 2)
    expect(fedMFJ(32_200 + 768_701)).toBeCloseTo(206_583.87, 2)
  })

  // Table 1: "Over $768,700 — $206,583.50 plus 37% of the excess over $768,700"; TI 1,000,000 → +.37 × 231,300 = 292,164.50.
  it('37% bracket, TI $1,000,000', () => {
    expect(fedMFJ(32_200 + 1_000_000)).toBeCloseTo(292_164.5, 2)
  })
})

describe('§1(j)(2)(C) single rate table 2026 (Rev. Proc. 2025-32 Table 3), std deduction $16,100', () => {
  // §63(c)(2)(C) via Rev. Proc. 2025-32 §4.14(1): $16,100.
  it('zero, negative, and income at or below the standard deduction owe no tax', () => {
    expect(fedSingle(0)).toBe(0)
    expect(fedSingle(-5_000)).toBe(0)
    expect(fedSingle(16_100)).toBe(0)
  })

  // Table 3 cumulative amounts at each threshold: 1,240 / 5,800 / 17,966 / 41,024 / 58,448 / 192,979.25.
  it('tax at each bracket threshold equals the Rev. Proc. base amount', () => {
    expect(fedSingle(16_100 + 12_400)).toBeCloseTo(1_240, 2)
    expect(fedSingle(16_100 + 50_400)).toBeCloseTo(5_800, 2)
    expect(fedSingle(16_100 + 105_700)).toBeCloseTo(17_966, 2)
    expect(fedSingle(16_100 + 201_775)).toBeCloseTo(41_024, 2)
    expect(fedSingle(16_100 + 256_225)).toBeCloseTo(58_448, 2)
    expect(fedSingle(16_100 + 640_600)).toBeCloseTo(192_979.25, 2)
  })

  // Marginal rate on the first dollar above each threshold: 12/22/24/32/35/37%.
  it('marginal dollar above each threshold is taxed at the next rate', () => {
    expect(fedSingle(16_100 + 12_401)).toBeCloseTo(1_240.12, 2)
    expect(fedSingle(16_100 + 50_401)).toBeCloseTo(5_800.22, 2)
    expect(fedSingle(16_100 + 105_701)).toBeCloseTo(17_966.24, 2)
    expect(fedSingle(16_100 + 201_776)).toBeCloseTo(41_024.32, 2)
    expect(fedSingle(16_100 + 256_226)).toBeCloseTo(58_448.35, 2)
    expect(fedSingle(16_100 + 640_601)).toBeCloseTo(192_979.62, 2)
  })

  // Marginal dollar just below each threshold: 10/12/22/24/32/35%.
  it('dollar just below each threshold is taxed at the lower rate', () => {
    expect(fedSingle(16_100 + 12_399)).toBeCloseTo(1_239.9, 2)
    expect(fedSingle(16_100 + 50_399)).toBeCloseTo(5_799.88, 2)
    expect(fedSingle(16_100 + 105_699)).toBeCloseTo(17_965.78, 2)
    expect(fedSingle(16_100 + 201_774)).toBeCloseTo(41_023.76, 2)
    expect(fedSingle(16_100 + 256_224)).toBeCloseTo(58_447.68, 2)
    expect(fedSingle(16_100 + 640_599)).toBeCloseTo(192_978.9, 2)
  })
})

describe('§1(f) indexing: inflationFactor scales brackets and §63(c)(7) standard deduction', () => {
  // Indexing multiplies every bracket edge and the std deduction by the same factor, so tax is homogeneous of degree 1.
  it('tax(2X, factor 2) = 2 × tax(X, factor 1), MFJ and single', () => {
    expect(calcFederalIncomeTax(2 * 300_000, 'mfj', 2, LAW)).toBeCloseTo(2 * fedMFJ(300_000), 2)
    expect(calcFederalIncomeTax(2 * 90_000, 'single', 2, LAW)).toBeCloseTo(2 * fedSingle(90_000), 2)
  })
})

describe('shipped 2027 default figures (defaults omitted)', () => {
  // Rev. Proc. 2026-35 §3.01 Table 1 upper bounds.
  it('DEFAULT_BRACKETS_MFJ are the 2027 Table 1 thresholds', () => {
    expect([...DEFAULT_BRACKETS_MFJ]).toEqual([25_600, 104_050, 218_250, 416_650, 529_100, 793_650])
  })
  // Rev. Proc. 2026-35 §3.01 Table 3 upper bounds.
  it('DEFAULT_BRACKETS_SINGLE are the 2027 Table 3 thresholds', () => {
    expect([...DEFAULT_BRACKETS_SINGLE]).toEqual([12_800, 52_025, 109_125, 208_325, 264_550, 661_375])
  })
  // Rev. Proc. 2026-35 §3.03 maximum zero / 15% rate amounts.
  it('DEFAULT_LTCG_BRACKETS are the 2027 §1(j)(5)(B) amounts', () => {
    expect([...DEFAULT_LTCG_BRACKETS_MFJ]).toEqual([102_100, 633_600])
    expect([...DEFAULT_LTCG_BRACKETS_SINGLE]).toEqual([51_050, 563_200])
  })
  // Default path MFJ: X = 137,250 → TI 104,050 → 10% × 25,600 + 12% × 78,450 = 2,560 + 9,414 = $11,974 (requires default std deduction $33,200).
  it('calcFederalIncomeTax MFJ with no inputs uses $33,200 deduction and Table 1', () => {
    expect(calcFederalIncomeTax(137_250, 'mfj')).toBeCloseTo(11_974, 2)
    expect(calcFederalIncomeTax(33_200 + 1_000_000, 'mfj')).toBeCloseTo(289_640, 2)
  })
  // Default path single: X = 68,625 → TI 52,025 → 10% × 12,800 + 12% × 39,225 = 1,280 + 4,707 = $5,987 (requires default std deduction $16,600).
  it('calcFederalIncomeTax single with no inputs uses $16,600 deduction and Table 3', () => {
    expect(calcFederalIncomeTax(68_625, 'single')).toBeCloseTo(5_987, 2)
    expect(calcFederalIncomeTax(16_600 + 661_375, 'single')).toBeCloseTo(199_237.75, 2)
  })
  // QDCGT with defaults: MFJ, no ordinary income, $150,000 gain → TI 116,800; 0% on 102,100, 15% on 14,700 = 2,205.
  it('calcLTCGTax MFJ with no inputs uses $102,100 / $633,600 and the $33,200 deduction', () => {
    expect(calcLTCGTax(150_000, 0, 'mfj')).toBeCloseTo(2_205, 2)
  })
  // Single defaults: no ordinary income, $80,000 gain → TI 63,400; 15% × (63,400 − 51,050) = 1,852.50.
  it('calcLTCGTax single with no inputs uses $51,050 and the $16,600 deduction', () => {
    expect(calcLTCGTax(80_000, 0, 'single')).toBeCloseTo(1_852.5, 2)
  })
  // SSA 2027 contribution and benefit base $192,300: 6.2% × 192,300 = 11,922.60.
  it('calcFICA with no wage base caps OASDI at $192,300', () => {
    expect(calcFICA(300_000, 0).ss).toBeCloseTo(11_922.6, 2)
  })
})

describe('§1(h)(1) / QDCGT worksheet: LTCG stacked on ordinary income (MFJ)', () => {
  // Returned value is treated as the tax attributable to the gain: worksheet line 25 − tax on line 5.
  // §1(h)(1) "the tax ... shall not exceed the sum of" → total = min(line 23, line 24).

  // No gain → no capital-gain tax.
  it('zero gain owes nothing', () => {
    expect(calcLTCGTax(0, 200_000, 'mfj', 1, LAW)).toBe(0)
  })

  // Lines 1=17,800, 5=0, 7=min(17,800, 98,900)=17,800, 9=17,800 at 0%; line 17 = 0.
  it('zero ordinary income, gain inside the 0% band', () => {
    expect(calcLTCGTax(50_000, 0, 'mfj', 1, LAW)).toBe(0)
  })

  // Line 1 = 150,000 − 32,200 = 117,800; line 5 = 0; line 9 = 98,900; line 17 = 18,900 → line 18 = 2,835.
  it('zero ordinary income, gain straddles the $98,900 0%/15% breakpoint', () => {
    expect(calcLTCGTax(150_000, 0, 'mfj', 1, LAW)).toBeCloseTo(2_835, 2)
  })

  // Std deduction > ordinary income: line 1 = 20,000 + 100,000 − 32,200 = 87,800; line 5 = 0 (floored);
  // line 10 = min(87,800, 100,000) = 87,800, all ≤ 98,900 → 0%. Leftover deduction shields gain.
  it('standard deduction larger than ordinary income shields part of the gain', () => {
    expect(calcLTCGTax(100_000, 20_000, 'mfj', 1, LAW)).toBe(0)
  })

  // Line 1 = 120,000, line 5 = 80,000, line 9 = 98,900 − 80,000 = 18,900 (0%), line 17 = 21,100 → 3,165.
  it('ordinary + gain straddles the 0%/15% breakpoint', () => {
    expect(calcLTCGTax(40_000, 32_200 + 80_000, 'mfj', 1, LAW)).toBeCloseTo(3_165, 2)
  })

  // Line 1 = 700,000, line 5 = 600,000, line 9 = 0, line 16 = 613,700 − 600,000 = 13,700 → 2,055;
  // line 20 = 100,000 − 13,700 = 86,300 × 20% = 17,260. Total 19,315.
  it('ordinary + gain straddles the $613,700 15%/20% breakpoint', () => {
    expect(calcLTCGTax(100_000, 32_200 + 600_000, 'mfj', 1, LAW)).toBeCloseTo(19_315, 2)
  })

  // Ordinary TI 800,000 already above 613,700 → whole 50,000 gain at 20% = 10,000.
  it('gain entirely in the 20% band', () => {
    expect(calcLTCGTax(50_000, 32_200 + 800_000, 'mfj', 1, LAW)).toBeCloseTo(10_000, 2)
  })

  // §1(h)(1) cap ("shall not exceed") / QDCGT line 25 = smaller of line 23 or line 24.
  // Ordinary TI 99,000 (> 98,900 zero-rate amount, < 100,800 12% ceiling), gain 1,800 → TI 100,800.
  // Line 23 = tax(99,000) + 15% × 1,800 = 11,384 + 270 = 11,654. Line 24 = tax(100,800) = 11,600.
  // Line 25 = 11,600, so gain-attributable tax = 11,600 − 11,384 = 216 (12%, not 15%).
  it('line 25 min: gain in the 98,900–100,800 window is taxed at 12%, not 15%', () => {
    expect(calcLTCGTax(1_800, 32_200 + 99_000, 'mfj', 1, LAW)).toBeCloseTo(216, 2)
  })

  // Indexing homogeneity: doubling gain, ordinary, and factor doubles the tax.
  it('inflationFactor scales LTCG breakpoints and deduction', () => {
    expect(calcLTCGTax(80_000, 2 * (32_200 + 80_000), 'mfj', 2, LAW)).toBeCloseTo(2 * 3_165, 2)
  })
})

describe('§1(h)(1) / QDCGT worksheet: single', () => {
  // Line 1 = 63,900; line 9 = 49,450; line 17 = 14,450 × 15% = 2,167.50.
  it('zero ordinary income, gain straddles $49,450', () => {
    expect(calcLTCGTax(80_000, 0, 'single', 1, LAW)).toBeCloseTo(2_167.5, 2)
  })

  // Line 1 = 600,000, line 5 = 500,000; line 16 = 545,500 − 500,000 = 45,500 × 15% = 6,825;
  // line 20 = 54,500 × 20% = 10,900. Total 17,725.
  it('ordinary + gain straddles $545,500', () => {
    expect(calcLTCGTax(100_000, 16_100 + 500_000, 'single', 1, LAW)).toBeCloseTo(17_725, 2)
  })

  // Std deduction > ordinary: line 1 = 5,000 + 50,000 − 16,100 = 38,900 ≤ 49,450 → 0.
  it('standard deduction larger than ordinary income shields the gain', () => {
    expect(calcLTCGTax(50_000, 5_000, 'single', 1, LAW)).toBe(0)
  })

  // Line 25 min window for single: ordinary TI 49,500 (> 49,450, < 50,400), gain 900 → TI 50,400.
  // Line 23 = tax(49,500) + 15% × 900 = 5,692 + 135; line 24 = tax(50,400) = 5,800. 5,800 − 5,692 = 108.
  it('line 25 min: gain in the 49,450–50,400 window is taxed at 12%, not 15%', () => {
    expect(calcLTCGTax(900, 16_100 + 49_500, 'single', 1, LAW)).toBeCloseTo(108, 2)
  })
})

describe('§86 taxable Social Security (Pub. 915 Worksheet 1)', () => {
  // §86(b)(1): provisional income = MAGI + ½ benefits; §86(c)(1)(B): MFJ base amount $32,000.
  // B = 40,000, other = 10,000 → PI 30,000 ≤ 32,000 → 0.
  it('MFJ provisional income below $32,000 base → 0', () => {
    expect(calcTaxableSocialSecurity(40_000, 10_000, 'mfj')).toBe(0)
  })

  // §86(b)(1)(A) "exceeds the base amount": PI exactly 32,000 does not exceed → 0.
  it('MFJ provisional income exactly at base → 0', () => {
    expect(calcTaxableSocialSecurity(40_000, 12_000, 'mfj')).toBe(0)
  })

  // §86(a)(1): lesser of ½ benefits (20,000) or ½(PI − base) = ½(38,000 − 32,000) = 3,000.
  it('MFJ 50% tier', () => {
    expect(calcTaxableSocialSecurity(40_000, 18_000, 'mfj')).toBeCloseTo(3_000, 2)
  })

  // PI = 44,000 = adjusted base: ½ × 12,000 = 6,000.
  it('MFJ at the $44,000 adjusted base → $6,000', () => {
    expect(calcTaxableSocialSecurity(40_000, 24_000, 'mfj')).toBeCloseTo(6_000, 2)
  })

  // §86(a)(2): PI 60,000. 85% × (60,000 − 44,000) = 13,600 + lesser(20,000, 6,000) = 19,600; cap 85% × 40,000 = 34,000.
  it('MFJ 85% tier below the 85%-of-benefits cap', () => {
    expect(calcTaxableSocialSecurity(40_000, 40_000, 'mfj')).toBeCloseTo(19_600, 2)
  })

  // §86(a)(2)(B): PI 120,000 → 70,600 formula, capped at 85% × 40,000 = 34,000.
  it('MFJ capped at 85% of benefits', () => {
    expect(calcTaxableSocialSecurity(40_000, 100_000, 'mfj')).toBeCloseTo(34_000, 2)
  })

  // §86(a)(1)(A) "one-half of the Social Security benefits": B = 4,000, other 40,000 → PI 42,000.
  // lesser(½ × 4,000 = 2,000, ½ × 10,000 = 5,000) = 2,000.
  it('MFJ 50% tier capped at one-half of benefits', () => {
    expect(calcTaxableSocialSecurity(4_000, 40_000, 'mfj')).toBeCloseTo(2_000, 2)
  })

  // §86(a)(2)(A)(ii) "lesser of (I) the amount determined under paragraph (1) or (II) ½ (adjusted base − base)":
  // B = 10,000, other 40,000 → PI 45,000. 85% × 1,000 = 850 + lesser(5,000, 6,000) = 5,850; cap 8,500.
  it('MFJ 85% tier uses lesser of ½ benefits or $6,000', () => {
    expect(calcTaxableSocialSecurity(10_000, 40_000, 'mfj')).toBeCloseTo(5_850, 2)
  })

  // §86(c)(1)(A): single base $25,000. B 20,000 + other 15,000 → PI 25,000 → 0.
  it('single provisional income at $25,000 base → 0', () => {
    expect(calcTaxableSocialSecurity(20_000, 15_000, 'single')).toBe(0)
  })

  // PI 30,000 → ½ × 5,000 = 2,500.
  it('single 50% tier', () => {
    expect(calcTaxableSocialSecurity(20_000, 20_000, 'single')).toBeCloseTo(2_500, 2)
  })

  // §86(c)(2)(A): adjusted base $34,000. PI 40,000 → 85% × 6,000 = 5,100 + lesser(10,000, 4,500) = 9,600.
  it('single 85% tier', () => {
    expect(calcTaxableSocialSecurity(20_000, 30_000, 'single')).toBeCloseTo(9_600, 2)
  })

  // PI 95,000 → formula 56,350, capped at 85% × 30,000 = 25,500.
  it('single capped at 85% of benefits', () => {
    expect(calcTaxableSocialSecurity(30_000, 80_000, 'single')).toBeCloseTo(25_500, 2)
  })

  // No benefits → nothing to include.
  it('zero benefits → 0', () => {
    expect(calcTaxableSocialSecurity(0, 500_000, 'mfj')).toBe(0)
  })

  // Fixed-nominal thresholds expressed in real dollars: factor 0.5 → MFJ base 16,000, adjusted 22,000,
  // ½(22,000 − 16,000) = 3,000. B 40,000, other 10,000 → PI 30,000:
  // 85% × 8,000 = 6,800 + lesser(20,000, 3,000) = 9,800; cap 34,000.
  it('unindexedThresholdFactor scales the base, adjusted base, and the ½-difference cap', () => {
    expect(calcTaxableSocialSecurity(40_000, 10_000, 'mfj', 0.5)).toBeCloseTo(9_800, 2)
  })

  // factor 0.5 single: base 12,500, adjusted 17,000, ½ diff 2,250. B 20,000, other 5,000 → PI 15,000:
  // 50% tier: lesser(10,000, ½ × 2,500 = 1,250) = 1,250.
  it('unindexedThresholdFactor single 50% tier', () => {
    expect(calcTaxableSocialSecurity(20_000, 5_000, 'single', 0.5)).toBeCloseTo(1_250, 2)
  })
})

describe('§1411 Net Investment Income Tax', () => {
  // §1411(b)(1): $250,000 joint. MAGI 240,000 and 250,000 do not exceed → 0.
  it('MFJ MAGI at or below $250,000 → 0', () => {
    expect(calcNIIT(50_000, 240_000, 'mfj')).toBe(0)
    expect(calcNIIT(50_000, 250_000, 'mfj')).toBe(0)
  })

  // 3.8% × lesser(50,000, 260,000 − 250,000 = 10,000) = 380.
  it('MFJ MAGI excess smaller than NII', () => {
    expect(calcNIIT(50_000, 260_000, 'mfj')).toBeCloseTo(380, 2)
  })

  // 3.8% × lesser(50,000, 150,000) = 1,900.
  it('MFJ NII smaller than MAGI excess', () => {
    expect(calcNIIT(50_000, 400_000, 'mfj')).toBeCloseTo(1_900, 2)
  })

  // §1411(b)(3): $200,000 "in any other case". 3.8% × lesser(30,000, 10,000) = 380; at 200,000 → 0; NII-bound → 1,140.
  it('single threshold $200,000', () => {
    expect(calcNIIT(30_000, 200_000, 'single')).toBe(0)
    expect(calcNIIT(30_000, 210_000, 'single')).toBeCloseTo(380, 2)
    expect(calcNIIT(30_000, 500_000, 'single')).toBeCloseTo(1_140, 2)
  })

  // §1411(c)(1): NII is "the excess (if any)" of gross investment income over deductions, so never negative.
  it('zero or negative NII → 0', () => {
    expect(calcNIIT(0, 400_000, 'mfj')).toBe(0)
    expect(calcNIIT(-10_000, 400_000, 'mfj')).toBe(0)
  })

  // Unindexed threshold in real dollars: factor 0.5 → 125,000. 3.8% × lesser(50,000, 25,000) = 950.
  it('unindexedThresholdFactor scales the threshold', () => {
    expect(calcNIIT(50_000, 150_000, 'mfj', 0.5)).toBeCloseTo(950, 2)
  })
})

describe('FICA: §3101(a) OASDI, §3101(b)(1) HI, §3101(b)(2) Additional Medicare Tax', () => {
  // 6.2% × 100,000 = 6,200; 1.45% × 100,000 = 1,450.
  it('single earner below the wage base', () => {
    const r = calcFICA(100_000, 0, WAGE_BASE_2026, 'mfj')
    expect(r.ss).toBeCloseTo(6_200, 2)
    expect(r.medicare).toBeCloseTo(1_450, 2)
    expect(r.total).toBeCloseTo(7_650, 2)
  })

  // §3121(a)(1) wage base applies per individual: each spouse's OASDI is capped at 6.2% × 184,500 = 11,439.
  it('OASDI wage base is per person and exact at the edge', () => {
    expect(calcFICA(184_500, 0, WAGE_BASE_2026, 'mfj').ss).toBeCloseTo(11_439, 2)
    expect(calcFICA(184_501, 0, WAGE_BASE_2026, 'mfj').ss).toBeCloseTo(11_439, 2)
    expect(calcFICA(200_000, 200_000, WAGE_BASE_2026, 'mfj').ss).toBeCloseTo(22_878, 2)
  })

  // §3101(b)(2)(A): joint return threshold $250,000 on the couple's combined wages (Form 8959 line 5/7).
  // 200,000 + 200,000 = 400,000: HI 5,800 + 0.9% × 150,000 = 1,350 → 7,150. Total 22,878 + 7,150 = 30,028.
  it('MFJ Additional Medicare Tax on combined wages over $250,000', () => {
    const r = calcFICA(200_000, 200_000, WAGE_BASE_2026, 'mfj')
    expect(r.medicare).toBeCloseTo(7_150, 2)
    expect(r.total).toBeCloseTo(30_028, 2)
  })

  // Neither spouse over $200,000, but combined 300,000 > 250,000 → 0.9% × 50,000 = 450.
  // OASDI 2 × 9,300 = 18,600; HI 4,350 + 450 = 4,800; total 23,400.
  it('MFJ Additional Medicare applies even when neither spouse exceeds $200,000', () => {
    const r = calcFICA(150_000, 150_000, WAGE_BASE_2026, 'mfj')
    expect(r.medicare).toBeCloseTo(4_800, 2)
    expect(r.total).toBeCloseTo(23_400, 2)
  })

  // One spouse earns 300,000: liability uses the $250,000 joint threshold, not the $200,000 employer
  // withholding trigger (§3102(f)) → 0.9% × 50,000 = 450, not 900. HI 4,350 + 450 = 4,800.
  it('MFJ single high earner: $250,000 joint threshold, not $200,000 withholding trigger', () => {
    const r = calcFICA(300_000, 0, WAGE_BASE_2026, 'mfj')
    expect(r.medicare).toBeCloseTo(4_800, 2)
    expect(r.total).toBeCloseTo(11_439 + 4_800, 2)
  })

  // MFJ 240,000 combined → under $250,000 → no Additional Medicare: HI 3,480.
  it('MFJ combined wages below $250,000 → no Additional Medicare', () => {
    expect(calcFICA(240_000, 0, WAGE_BASE_2026, 'mfj').medicare).toBeCloseTo(3_480, 2)
  })

  // §3101(b)(2)(C): single $200,000. 240,000 → HI 3,480 + 0.9% × 40,000 = 360 → 3,840; at exactly 200,000 → 2,900.
  it('single Additional Medicare over $200,000', () => {
    expect(calcFICA(240_000, 0, WAGE_BASE_2026, 'single').medicare).toBeCloseTo(3_840, 2)
    expect(calcFICA(200_000, 0, WAGE_BASE_2026, 'single').medicare).toBeCloseTo(2_900, 2)
  })

  // No wages → no tax.
  it('zero wages → 0', () => {
    expect(calcFICA(0, 0, WAGE_BASE_2026, 'mfj').total).toBe(0)
  })
})

// calcEffectiveTaxRate: assumed to be (federal income tax + FICA + state) / household gross wages,
// per the TaxRateParts doc ("state share and the federal + FICA remainder"). State is zeroed.
const worker = (o: Partial<FireInputs>): FireInputs => ({
  ...BASE,
  ...LAW,
  taxBracketsMFJ: [...LAW.taxBracketsMFJ] as FireInputs['taxBracketsMFJ'],
  taxBracketsSingle: [...LAW.taxBracketsSingle] as FireInputs['taxBracketsSingle'],
  ltcgBracketsMFJ: [...LAW.ltcgBracketsMFJ] as FireInputs['ltcgBracketsMFJ'],
  ltcgBracketsSingle: [...LAW.ltcgBracketsSingle] as FireInputs['ltcgBracketsSingle'],
  ssWageBase: WAGE_BASE_2026,
  stateTaxSelection: null,
  stateTaxRate: 0,
  p1Bonus: 0, p2Bonus: 0,
  p1ContribRate: 0, p2ContribRate: 0,
  p1HSAEmployee: 0, p2HSAEmployee: 0,
  p1TradIraContrib: 0, p2TradIraContrib: 0,
  p1457bContribRate: 0, p2457bContribRate: 0,
  p1RetireAge: 70, p2RetireAge: 70,
  ...o,
})

describe('calcEffectiveTaxRate: §1, §63, §3101 combined on wages', () => {
  // Single, age 40, wages 100,000: TI 83,900 → 5,800 + 22% × 33,500 = 13,170; FICA 7,650. 20,820 / 100,000.
  it('single age 40 baseline', () => {
    const I = worker({ filingStatus: 'single', p2Enabled: 0, p1Salary: 100_000, p2Salary: 0 })
    expect(calcEffectiveTaxRate(I, 1)).toBeCloseTo(0.2082, 4)
  })

  // MFJ ages 40/38, wages 120,000 + 0: TI 87,800 → 2,480 + 12% × 63,000 = 10,040; FICA 9,180. 19,220 / 120,000.
  it('MFJ age 40 baseline', () => {
    const I = worker({ filingStatus: 'mfj', p1Salary: 120_000, p2Salary: 0 })
    expect(calcEffectiveTaxRate(I, 1)).toBeCloseTo(19_220 / 120_000, 4)
  })

  // §3121(v)(1)(A): 401(k) elective deferrals remain FICA wages. Single 100,000, 10% deferral:
  // TI 100,000 − 10,000 − 16,100 = 73,900 → 5,800 + 22% × 23,500 = 10,970; FICA on full 100,000 = 7,650.
  // (18,620 / 100,000.) If FICA were taken on 90,000 the rate would be 0.17855.
  it('401(k) deferrals reduce income tax but not FICA wages', () => {
    const I = worker({ filingStatus: 'single', p2Enabled: 0, p1Salary: 100_000, p2Salary: 0, p1ContribRate: 0.1 })
    expect(calcEffectiveTaxRate(I, 1)).toBeCloseTo(0.1862, 4)
  })

  // §63(f)(1),(3) + Rev. Proc. 2025-32 §4.14(3): unmarried aged additional std deduction $2,050.
  // §151(d)(5)(C): senior deduction $6,000 − 6% × (100,000 − 75,000) = 4,500.
  // TI = 100,000 − 16,100 − 2,050 − 4,500 = 77,350 → 5,800 + 22% × 26,950 = 11,729; FICA 7,650. 19,379 / 100,000.
  it('single age 66 gets §63(f) additional and §151(d)(5)(C) senior deductions', () => {
    const I = worker({ filingStatus: 'single', p2Enabled: 0, p1Age: 66, p1BirthYear: 1960, p1Salary: 100_000, p2Salary: 0 })
    expect(calcEffectiveTaxRate(I, 1)).toBeCloseTo(0.19379, 4)
  })

  // MFJ both 66: std 32,200 + 2 × 1,650 = 35,500; senior 2 × 6,000 (MAGI 120,000 ≤ 150,000, no phase-out).
  // TI = 120,000 − 35,500 − 12,000 = 72,500 → 2,480 + 12% × 47,700 = 8,204; FICA 9,180. 17,384 / 120,000.
  it('MFJ both age 66 get two §63(f) additional amounts and two senior deductions', () => {
    const I = worker({
      filingStatus: 'mfj', p1Age: 66, p2Age: 66, p1BirthYear: 1960, p2BirthYear: 1960,
      p1Salary: 120_000, p2Salary: 0,
    })
    expect(calcEffectiveTaxRate(I, 1)).toBeCloseTo(17_384 / 120_000, 4)
  })

  // Direction-only version of the two tests above (independent of the denominator assumption):
  // the same wages taxed at 65+ must yield a strictly lower rate than at 64.
  it('age 65+ lowers the effective rate vs age 64 with identical wages', () => {
    const at64 = worker({ filingStatus: 'single', p2Enabled: 0, p1Age: 64, p1BirthYear: 1962, p1Salary: 100_000, p2Salary: 0 })
    const at66 = worker({ filingStatus: 'single', p2Enabled: 0, p1Age: 66, p1BirthYear: 1960, p1Salary: 100_000, p2Salary: 0 })
    expect(calcEffectiveTaxRate(at66, 1)).toBeLessThan(calcEffectiveTaxRate(at64, 1))
  })
})

// §151(d)(5)(C), Schedule 1-A Part V: line 33 = MAGI − 75,000 (150,000 joint); line 34 = 6% × line 33;
// line 35 = 6,000 − line 34 (not below 0); lines 36a/36b each enter line 35 for a qualifying person.
// So the reduction is taken once from each person's $6,000 and the result is allowed per person.
describe('calcEffectiveTaxRate: §151(d)(5)(C) senior deduction phase-out (tax year 2026)', () => {
  // Single 66, wages 150,000: line 35 = 6,000 − 6% × 75,000 = 1,500. Std 16,100 + 2,050 + 1,500;
  // TI = 130,350 → 1,240 + 4,560 + 22% × 55,300 (12,166) + 24% × 24,650 (5,916) = 23,882.
  // FICA: 6.2% × 150,000 + 1.45% × 150,000 = 11,475. 35,357 / 150,000.
  it('single, MAGI 150,000: $1,500 senior deduction', () => {
    const I = worker({ currentYear: 2026, filingStatus: 'single', p2Enabled: 0, p1Age: 66, p1Salary: 150_000, p2Salary: 0 })
    expect(calcEffectiveTaxRate(I, 1)).toBeCloseTo(35_357 / 150_000, 5)
  })

  // Single, MAGI 175,000: 6,000 − 6% × 100,000 = 0 (fully phased out at 175,000).
  // TI = 175,000 − 16,100 − 2,050 = 156,850 → 23,882 − (24% × 24,650) + ... computed directly:
  // 1,240 + 4,560 + 12,166 + 24% × (156,850 − 105,700 = 51,150) = 12,276 → 30,242.
  // FICA 6.2% × 175,000 + 1.45% × 175,000 = 13,387.50. 43,629.50 / 175,000.
  it('single, MAGI 175,000: fully phased out', () => {
    const I = worker({ currentYear: 2026, filingStatus: 'single', p2Enabled: 0, p1Age: 66, p1Salary: 175_000, p2Salary: 0 })
    expect(calcEffectiveTaxRate(I, 1)).toBeCloseTo(43_629.5 / 175_000, 5)
  })

  // MFJ both 66, wages 200,000: line 35 = 6,000 − 6% × 50,000 = 3,000 each → 6,000. Std 32,200 + 3,300 + 6,000;
  // TI = 158,500 → 2,480 + 9,120 + 22% × 57,700 (12,694) = 24,294. FICA: SS 6.2% × 184,500 = 11,439,
  // Medicare 1.45% × 200,000 = 2,900. 38,633 / 200,000.
  it('MFJ both 66, MAGI 200,000: $3,000 each', () => {
    const I = worker({ currentYear: 2026, filingStatus: 'mfj', p1Age: 66, p2Age: 66, p1Salary: 200_000, p2Salary: 0 })
    expect(calcEffectiveTaxRate(I, 1)).toBeCloseTo(38_633 / 200_000, 5)
  })

  // MFJ both 66, MAGI 250,000: line 35 = 6,000 − 6% × 100,000 = 0 for each — gone at 250,000 even with
  // two qualifying spouses. Std 35,500; TI = 214,500 → 11,600 + 22% × 110,600 (24,332) + 24% × 3,100 (744) = 36,676.
  // FICA: 11,439 + 1.45% × 250,000 (3,625) = 15,064 (0.9% surtax threshold 250,000 is not exceeded). 51,740 / 250,000.
  it('MFJ both 66, MAGI 250,000: fully phased out for both spouses', () => {
    const I = worker({ currentYear: 2026, filingStatus: 'mfj', p1Age: 66, p2Age: 66, p1Salary: 250_000, p2Salary: 0 })
    expect(calcEffectiveTaxRate(I, 1)).toBeCloseTo(51_740 / 250_000, 5)
  })

  // "taxable years beginning after December 31, 2024, and before January 1, 2029": 2024 and 2029 get none,
  // 2025 and 2028 get it. Single 66, wages 100,000: with the $4,500 deduction (2026 test above) 0.19379;
  // without (only §63(f)) 0.20369.
  it.each([[2024, 0.20369], [2025, 0.19379], [2028, 0.19379], [2029, 0.20369]])('year %i → rate %f', (year, rate) => {
    const I = worker({ currentYear: year, filingStatus: 'single', p2Enabled: 0, p1Age: 66, p1Salary: 100_000, p2Salary: 0 })
    expect(calcEffectiveTaxRate(I, 1)).toBeCloseTo(rate, 5)
  })

  // §151(d)(5)(C)(ii): a qualified individual attained 65 "before the close of the taxable year".
  it('age 64 gets neither deduction', () => {
    const I = worker({ currentYear: 2026, filingStatus: 'single', p2Enabled: 0, p1Age: 64, p1Salary: 100_000, p2Salary: 0 })
    expect(calcEffectiveTaxRate(I, 1)).toBeCloseTo(0.2082, 4)
  })
})

// §151(d)(5)(C)(iii): the reduction is 6% of *modified adjusted gross income* over the threshold, and AGI includes
// capital gains, so a gain taxed by calcLTCGTax still phases the deduction out against ordinary income. Schedule 1-A
// line 35 uses MAGI from Form 1040 line 11 (AGI); 2025 line numbers, as above (2026: line 41, Form 1040 line 11b).
// Found by the tax oracle (A3).
describe('§151(d)(5)(C) senior deduction phase-out on MAGI that includes capital gains (tax year 2026)', () => {
  // MFJ both 70: std 32,200 + 2 × 1,650 = 35,500. Ordinary 140,000 + gain 60,000 = MAGI 200,000:
  // line 35 = 6,000 − 6% × 50,000 = 3,000 each → 6,000.
  const I = { ...LAW, stdDeductionMFJ: 35_500, seniorDeduction: { qualifiers: 2 } }

  // Ordinary TI = 140,000 − 35,500 − 6,000 = 98,500 → 2,480 + 12% × 73,700 (8,844) = 11,324.
  // (Pricing the phase-out on ordinary income alone, 140,000 ≤ 150,000, would allow 12,000 and give 10,604.)
  it('ordinary tax prices the phase-out on MAGI 200,000', () => {
    expect(calcFederalIncomeTax(140_000, 'mfj', 1, I, 200_000)).toBeCloseTo(11_324, 2)
  })

  // Gain stacked on ordinary TI 98,500: 400 at 0% (to 98,900), 59,600 at 15% = 8,940; below the §1(h)(1) cap
  // (regular tax on TI 158,500 = 24,294, less 11,324 = 12,970). Total 20,264.
  it('with the LTCG tax on the same deduction, total 20,264', () => {
    expect(calcFederalIncomeTax(140_000, 'mfj', 1, I, 200_000) + calcLTCGTax(60_000, 140_000, 'mfj', 1, I)).toBeCloseTo(20_264, 2)
  })

  it('without seniorMagi the proxy is the ordinary income given', () => {
    expect(calcFederalIncomeTax(140_000, 'mfj', 1, I)).toBeCloseTo(10_604, 2)
  })
})

// §63(f) alone: currentYear 2029 is past the senior deduction's last year (§151(d)(5)(C) covers
// years before 2029), so only the additional standard deduction applies. The model is in constant
// real dollars, so the 2026 amounts stand in for the later year.
describe('calcEffectiveTaxRate: §63(f) additional standard deduction alone (after the senior deduction sunsets)', () => {
  // Rev. Proc. 2025-32 §4.14(3): $1,650 aged/blind, $2,050 if unmarried and not a surviving spouse.
  // Single 66, wages 100,000: TI = 100,000 − 16,100 − 2,050 = 81,850 → 1,240 + 12% × 38,000 = 5,800
  // at 50,400, + 22% × 31,450 = 6,919 → 12,719; FICA 7,650. (12,719 + 7,650) / 100,000.
  it('single age 66: one $2,050 additional amount', () => {
    const I = worker({ currentYear: 2029, filingStatus: 'single', p2Enabled: 0, p1Age: 66, p1BirthYear: 1963, p1Salary: 100_000, p2Salary: 0 })
    expect(calcEffectiveTaxRate(I, 1)).toBeCloseTo(0.20369, 5)
  })

  // MFJ both 66, wages 120,000: std = 32,200 + 2 × 1,650 = 35,500; TI = 84,500 → 2,480 + 12% × 59,700
  // = 9,644; FICA 9,180. 18,824 / 120,000.
  it('MFJ both age 66: two $1,650 additional amounts', () => {
    const I = worker({ currentYear: 2029, filingStatus: 'mfj', p1Age: 66, p2Age: 66, p1BirthYear: 1963, p2BirthYear: 1963, p1Salary: 120_000, p2Salary: 0 })
    expect(calcEffectiveTaxRate(I, 1)).toBeCloseTo(18_824 / 120_000, 5)
  })

  // Only one spouse 65+: std = 32,200 + 1,650 = 33,850; TI = 86,150 → 2,480 + 12% × 61,350 = 9,842;
  // FICA 9,180. 19,022 / 120,000. "Each" qualifying spouse counts (§63(f)(1)(A)): P2 at 64 adds nothing.
  it('MFJ one spouse 66, the other 64: one additional amount', () => {
    const I = worker({ currentYear: 2029, filingStatus: 'mfj', p1Age: 66, p2Age: 64, p1BirthYear: 1963, p2BirthYear: 1965, p1Salary: 120_000, p2Salary: 0 })
    expect(calcEffectiveTaxRate(I, 1)).toBeCloseTo(19_022 / 120_000, 5)
  })

  // Turning 65 is the line: "attained age 65 before the close of the taxable year" (§63(f)(1)).
  it('age 64 gets nothing, age 65 gets the amount', () => {
    const at = (age: number) => calcEffectiveTaxRate(worker({ currentYear: 2029, filingStatus: 'single', p2Enabled: 0, p1Age: age, p1Salary: 100_000, p2Salary: 0 }), 1)
    expect(at(64)).toBeCloseTo(0.2082, 4)
    expect(at(65)).toBeCloseTo(0.20369, 5)
  })
})

describe('calcRetirementTaxRate: §1 + §63 on a pre-deduction draw (state 0)', () => {
  // MFJ draw 100,000: TI 67,800 → 2,480 + 12% × 43,000 = 7,640 → 7.64%.
  it('MFJ $100,000 draw', () => {
    const I = worker({ filingStatus: 'mfj' })
    expect(calcRetirementTaxRate(100_000, 'mfj', 0, 1, I)).toBeCloseTo(0.0764, 4)
  })

  // Single draw 60,000: TI 43,900 → 1,240 + 12% × 31,500 = 5,020 → 8.3667%.
  it('single $60,000 draw', () => {
    const I = worker({ filingStatus: 'single', p2Enabled: 0 })
    expect(calcRetirementTaxRate(60_000, 'single', 0, 1, I)).toBeCloseTo(5_020 / 60_000, 4)
  })
})
