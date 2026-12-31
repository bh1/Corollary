// Hand-worked households. Every expected value below is derived from primary law,
// not from the engine. Tax year 2026 figures held constant in real dollars (inflation 0),
// so row 1 (the first row with flows, calendar 2027) is priced on the 2026 law figures.
// Row fields are whole dollars, so engine values are compared to the law value within $0.50
// (the IRS whole-dollar rounding convention); rates are compared to 1e-6.
//
// Sources (retrieved 2026-12-13):
//  [RP25-32]  Rev. Proc. 2025-32 §4.01 (brackets, Tables 1-3), §4.03 (LTCG breakpoints),
//             §4.14(1) (standard deduction), §4.14(3) (§63(f) additional: $1,650 / $2,050).
//  [RP25-25]  Rev. Proc. 2025-25 §3.01 Applicable Percentage Table for 2026:
//             <133% 2.10; 133-150 3.14→4.19; 150-200 4.19→6.60; 200-250 6.60→8.44;
//             250-300 8.44→9.96; 300-400 9.96.
//  [1.36B-3]  26 CFR 1.36B-3(d)(1) (PTC = lesser of enrollment premium or benchmark − contribution),
//             (g)(1) (linear sliding scale, "rounded to the nearest one-hundredth of one percent").
//  [§36B]     IRC §36B(c)(1)(A) (credit only for household income 100%–400% FPL; the ARPA/IRA
//             enhancements expired after 2025), §36B(d)(2)(B) (MAGI = AGI + nontaxable SS +
//             tax-exempt interest + excluded foreign income).
//  [HHS25]    HHS 2025 poverty guidelines (aspe.hhs.gov API): 1 person $15,650, 2 persons $21,150
//             (+$5,500/person); 2025 guidelines price 2026 coverage (26 CFR 1.36B-1(h)).
//  [CMS26]    CMS fact sheet "2026 Medicare Parts B Premiums and Deductibles": Part B IRMAA
//             $81.20/$202.90/$324.60/$446.30/$487.00; Part D $14.50/$37.50/$60.40/$83.30/$91.00;
//             individual tiers "greater than" 109k/137k/171k/205k, top tier "greater than or
//             equal to $500,000"; joint 218k/274k/342k/410k, ">= $750,000".
//  [N25-67]   Notice 2025-67: 401(k) $24,500; catch-up $8,000; 60-63 $11,250; IRA $7,500 (+$1,100);
//             §415(c) $72,000; Roth phase-out single 153k-168k, MFJ 242k-252k; Trad IRA
//             deduction phase-out (covered) single 81k-91k, MFJ 129k-149k, spousal 242k-252k.
//  [RP25-19]  Rev. Proc. 2025-19: HSA 2026 self-only $4,400, family $8,750; §223(b)(3) catch-up $1,000.
//  [SSA26]    SSA contribution and benefit base 2026: $184,500; OASDI 6.2%, HI 1.45% (§3101).
//  [§3101b2]  IRC §3101(b)(2): additional 0.9% HI on wages over $200,000 single / $250,000 joint.
//  [§3121]    IRC §3121(a)(5)(G)/(v)(1)(A): 401(k) elective deferrals stay FICA wages;
//             §3121(a)(2)/§106(d) + Notice 2004-2 Q&A-19: HSA contributions through a §125
//             cafeteria plan are not FICA wages.
//  [§1411]    IRC §1411: 3.8% × lesser of NII or MAGI over $200,000 single / $250,000 joint; NII
//             includes gain on sale of investment property (§1411(c)(1)(A)(iii)) and excludes
//             distributions from qualified plans/IRAs (§1411(c)(5)) and wages.
//  [§86/P915] IRC §86 / IRS Pub. 915 Worksheet 1: base $25,000 single / $32,000 MFJ, adjusted
//             base $34,000 / $44,000; up to 50% then 85%.
//  [§151d5C]  IRC §151(d)(5)(C) (OBBBA §70103), 2025-2028: $6,000 per qualified individual 65+,
//             reduced by 6% of MAGI over $75,000 ($150,000 joint).
//  [§401a9]   IRC §401(a)(9)(C)(v) (SECURE 2.0 §107): applicable age 73 for those reaching 72
//             after 2022 and 73 before 2033 (born 1951-1959); 75 for born 1960+.
//  [ULT]      26 CFR 1.401(a)(9)-9(c) Uniform Lifetime Table: 73 → 26.5, 74 → 25.5, 75 → 24.6.
//  [§72t]     IRC §72(t)(1) 10% additional tax on the amount includible in gross income;
//             (t)(2)(A)(v) separation from service after attainment of 55 (Notice 87-13: in or
//             after the calendar year the employee turns 55); (t)(3)(A) (A)(v) does not apply to IRAs.
//  [SSA-surv] 42 USC 402(e)/(f), 20 CFR 404.338/404.409: widow(er) at/after survivor FRA gets
//             100% of the deceased's benefit; dual entitlement pays the larger.
//  [§408A]    IRC §408A(d)(3) conversion includible but no §72(t) tax; §408A(d)(4) Roth
//             distributions come from contributions first.

import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { BASE } from '../__fixtures__/baseInputs.js'
import { calcProjection } from '../projection.js'
import { calcFICA, withDerivedTaxRates } from '../engine.js'
import type { FireInputs, ProjectionRow } from '../../types/index.js'

beforeAll(() => {
  vi.useFakeTimers()
  vi.setSystemTime(new Date('2026-06-01T12:00:00Z'))
})
afterAll(() => {
  vi.useRealTimers()
})

// ── 2026 law figures [RP25-32, N25-67, RP25-19, SSA26, CMS26, HHS25, RP25-25] ──
const LAW_2026: Partial<FireInputs> = {
  currentYear: 2026,
  stdDeductionMFJ: 32_200,
  stdDeductionSingle: 16_100,
  stdDeductionHoH: 24_150,
  stdDeductionAgedAddlMFJ: 1_650,
  stdDeductionAgedAddlSingle: 2_050,
  taxBracketsMFJ: [24_800, 100_800, 211_400, 403_550, 512_450, 768_700],
  taxBracketsSingle: [12_400, 50_400, 105_700, 201_775, 256_225, 640_600],
  taxBracketsHoH: [17_700, 67_450, 105_700, 201_750, 256_200, 640_600],
  ltcgBracketsMFJ: [98_900, 613_700],
  ltcgBracketsSingle: [49_450, 545_500],
  ltcgBracketsHoH: [66_200, 579_600],
  ssWageBase: 184_500,
  irs401kLimit: 24_500,
  irs401kCatchupLimit: 8_000,
  irs401kSuperCatchupLimit: 11_250,
  irsIraLimit: 7_500,
  irsIraCatchupLimit: 1_100,
  irs415cLimit: 72_000,
  irsHsaSelfLimit: 4_400,
  irsHsaFamilyLimit: 8_750,
  irsHsaCatchupLimit: 1_000,
  rothPhaseoutSingleLo: 153_000,
  rothPhaseoutSingleHi: 168_000,
  rothPhaseoutMFJLo: 242_000,
  rothPhaseoutMFJHi: 252_000,
  iraDeductionPhaseoutSingleLo: 81_000,
  iraDeductionPhaseoutSingleHi: 91_000,
  iraDeductionPhaseoutMFJLo: 129_000,
  iraDeductionPhaseoutMFJHi: 149_000,
  iraDeductionPhaseoutSpousalMFJLo: 242_000,
  iraDeductionPhaseoutSpousalMFJHi: 252_000,
  acaFPLBase: 15_650,
  acaFPLPerPerson: 5_500,
  acaCapPcts: [0, 0.021, 0.0314, 0.0419, 0.066, 0.0844, 0.0996, 0],
  irmaaMFJThresholds: [218_000, 274_000, 342_000, 410_000, 750_000],
  irmaaSingleThresholds: [109_000, 137_000, 171_000, 205_000, 500_000],
  irmaaPartBSurcharges: [0, 81.2, 202.9, 324.6, 446.3, 487.0],
  irmaaPartDSurcharges: [0, 14.5, 37.5, 60.4, 83.3, 91.0],
}

// Clean-number environment: no growth, no state tax, nothing but what each household sets.
const NEUTRAL: Partial<FireInputs> = {
  returnAccum: 0,
  returnRetire: 0,
  inflation: 0,
  healthcareInflationExcess: 0,
  housingInflationExcess: 0,
  homeAppreciation: 0,
  acaIndexingIncomeGrowth: 0,
  stateTaxRate: 0,
  stateTaxSelection: null,
  p1Salary: 0, p2Salary: 0, p1SalaryGrowth: 0, p2SalaryGrowth: 0,
  p1Trad401kBalance: 0, p1TradIraBalance: 0, p1RothIraBalance: 0, p1Roth401kBalance: 0,
  p1TaxableBalance: 0, p1HsaBalance: 0, p1CashBalance: 0,
  p2Trad401kBalance: 0, p2TradIraBalance: 0, p2RothIraBalance: 0, p2Roth401kBalance: 0,
  p2TaxableBalance: 0, p2HsaBalance: 0, p2CashBalance: 0,
  p1ContribRate: 0, p1Match: 0, p1RothContrib: 0, p1HSAEmployee: 0, p1HSAEmployer: 0,
  p2ContribRate: 0, p2Match: 0, p2RothContrib: 0, p2HSAEmployee: 0, p2HSAEmployer: 0,
  p1SS: 0, p2SS: 0,
  p1HCCost: 0, p2HCCost: 0, p1MedicareCost: 0, p2MedicareCost: 0,
  benchmarkPremium: 0,
  p1RothFirstContributionYear: 2000,
  p2RothFirstContributionYear: 2000,
  irmaaLifeChangeAppeal: 0,
}

function mk(o: Partial<FireInputs>): FireInputs {
  return withDerivedTaxRates({ ...BASE, ...NEUTRAL, ...LAW_2026, ...o } as FireInputs)
}
const rowAtYear = (rows: ProjectionRow[], year: number) => {
  const r = rows.find((x) => x.year === year)
  if (!r) throw new Error(`no row for ${year}`)
  return r
}
/** Row fields are whole dollars: equal to the law value within $0.50. */
function expectDollars(actual: number, expected: number) {
  expect(Math.abs(actual - expected), `actual ${actual} vs law ${expected}`).toBeLessThanOrEqual(0.5 + 1e-6)
}

// ── Law helpers (independent implementations of the statute) ──
const RATES = [0.1, 0.12, 0.22, 0.24, 0.32, 0.35, 0.37]
const BR_MFJ = [24_800, 100_800, 211_400, 403_550, 512_450, 768_700]
const BR_SINGLE = [12_400, 50_400, 105_700, 201_775, 256_225, 640_600]
function bracketTax(taxable: number, br: number[]): number {
  let tax = 0
  let lo = 0
  for (let i = 0; i < RATES.length; i++) {
    const hi = i < br.length ? br[i] : Infinity
    if (taxable > lo) tax += (Math.min(taxable, hi) - lo) * RATES[i]
    lo = hi
  }
  return tax
}
// Pub. 915 Worksheet 1
function taxableSS(ss: number, other: number, joint: boolean): number {
  const base = joint ? 32_000 : 25_000
  const addl = joint ? 12_000 : 9_000
  const prov = other + ss / 2
  if (prov <= base) return 0
  const a = prov - base
  const t1 = Math.min(Math.min(a, addl) * 0.5, ss * 0.5)
  const t2 = Math.max(0, a - addl) * 0.85
  return Math.min(t1 + t2, ss * 0.85)
}
// §151(d)(5)(C)
function seniorDeduction(magi: number, qualifiers: number, joint: boolean): number {
  const per = Math.max(0, 6_000 - 0.06 * Math.max(0, magi - (joint ? 150_000 : 75_000)))
  return per * qualifiers
}
// IRMAA annual surcharge per enrollee, 2026 [CMS26]: ">" on tiers 1-4, ">=" on the top tier.
function irmaaAnnual(magi: number, joint: boolean): number {
  const t = joint ? [218_000, 274_000, 342_000, 410_000, 750_000] : [109_000, 137_000, 171_000, 205_000, 500_000]
  const b = [0, 81.2, 202.9, 324.6, 446.3, 487.0]
  const d = [0, 14.5, 37.5, 60.4, 83.3, 91.0]
  let tier = 0
  for (let i = 0; i < 4; i++) if (magi > t[i]) tier = i + 1
  if (magi >= t[4]) tier = 5
  return (b[tier] + d[tier]) * 12
}
// Rev. Proc. 2025-25 table, linear within a band, rounded to 0.01% [1.36B-3(g)(1)]
function applicablePct(fpl: number): number {
  const bands: [number, number, number, number][] = [
    [1.0, 1.33, 2.1, 2.1], [1.33, 1.5, 3.14, 4.19], [1.5, 2.0, 4.19, 6.6],
    [2.0, 2.5, 6.6, 8.44], [2.5, 3.0, 8.44, 9.96], [3.0, 4.0, 9.96, 9.96],
  ]
  for (const [lo, hi, a, b] of bands) {
    if (fpl >= lo && (fpl < hi || (hi === 4.0 && fpl <= 4.0))) {
      const pct = a + (b - a) * (fpl - lo) / (hi - lo)
      return Math.round(pct * 100) / 10_000
    }
  }
  return 0
}

describe('law helpers (sanity against the primary-source tables)', () => {
  it('bracket tax reproduces the Rev. Proc. 2025-32 table base amounts', () => {
    expect(bracketTax(100_800, BR_MFJ)).toBeCloseTo(11_600, 6)
    expect(bracketTax(768_700, BR_MFJ)).toBeCloseTo(206_583.5, 6)
    expect(bracketTax(50_400, BR_SINGLE)).toBeCloseTo(5_800, 6)
    expect(bracketTax(640_600, BR_SINGLE)).toBeCloseTo(192_979.25, 6)
  })
  it('applicable percentage matches 1.36B-3(g)(3) Example 2 method on the 2026 table', () => {
    expect(applicablePct(1.8)).toBeCloseTo(0.0564, 10)
    expect(applicablePct(2.5)).toBeCloseTo(0.0844, 10)
    expect(applicablePct(4.0)).toBeCloseTo(0.0996, 10)
    expect(applicablePct(4.0001)).toBe(0)
  })
})

// ════════════════════════════════════════════════════════════════════════════
// H1 — early retirees (MFJ, both 58 in the priced year) on the marketplace, Roth ladder.
//   Only income: a $38,070 401(k) → Roth conversion. Spending comes from Roth IRA basis
//   (contributions first, §408A(d)(4)); the conversion's tax is paid from a taxable account
//   held at full basis (taxableGainFraction 0), so neither adds to AGI.
//   AGI = MAGI = 38,070 (no SS, no tax-exempt interest) [§36B(d)(2)(B)].
//   FPL (2 persons, 2025 guidelines) = 21,150 [HHS25]. 38,070 / 21,150 = 1.80 exactly.
//   Applicable %: 150-200 band, 4.19 + (6.60 − 4.19) × (180 − 150)/50 = 4.19 + 1.446 = 5.636%
//     → rounded to nearest 0.01% = 5.64% [1.36B-3(g)(1)].
//   Contribution = 38,070 × 0.0564 = 2,147.148.
//   Benchmark (SLCSP, both enrolled) = 20,000; they enroll in it (premium 20,000).
//   PTC = min(20,000, 20,000 − 2,147.148) = 17,852.852 [1.36B-3(d)(1)]; net premium = 2,147.148.
//   Federal tax: taxable = 38,070 − 32,200 = 5,870; 10% → 587.00 [RP25-32], all from the conversion.
//   No 10% additional tax on a conversion [§408A(d)(3)].
// H1b — the same household without the taxable account. The engine then funds the
//   conversion's tax from the 401(k) (observed: the 401(k) falls by more than the conversion).
//   Whatever leaves the 401(k) beyond the conversion is a distribution D at 58, separated at
//   50 → includible and subject to the 10% [§72t]. So, as functions of the observed D:
//   MAGI = 38,070 + D; penalty = 0.10 × D; tax = 10% × (38,070 + D − 32,200);
//   applicable % = applicablePct((38,070 + D) / 21,150); PTC = 20,000 − MAGI × pct.
// ════════════════════════════════════════════════════════════════════════════
describe('H1 early retiree, ACA + Roth conversion ladder (MFJ, age 58)', () => {
  const base: Partial<FireInputs> = {
    filingStatus: 'mfj', p2Enabled: 1,
    p1Age: 57, p2Age: 57, p1BirthYear: 1969, p2BirthYear: 1969,
    p1RetireAge: 50, p2RetireAge: 50, p1LifeExp: 90, p2LifeExp: 90,
    p1Trad401kBalance: 400_000,
    p1RothIraBalance: 600_000, p1RothContribBasis: 600_000,
    p1RothConvertAmt: 38_070, p1RothConvertOn: 1 as const, p1RothConvertStartAge: 50, p1RothConvertEndAge: 64,
    acaTaxFreeFirst: 1, acaHouseholdSize: 2, acaStateExpanded: 0,
    benchmarkPremium: 20_000, p1HCCost: 10_000, p2HCCost: 10_000,
    annualSpend: 40_000, currentAnnualSpend: 40_000,
  }
  const r = rowAtYear(calcProjection(mk({ ...base, p1TaxableBalance: 50_000, taxableGainFraction: 0 })), 2027)

  it('H1 ages and conversion amount', () => {
    expect(r.p1age).toBe(58)
    expectDollars(r.rothConvAmt, 38_070)
  })
  it('H1 ACA MAGI = AGI = the conversion (§36B(d)(2)(B))', () => {
    expect(r.acaApplies).toBe(true)
    expectDollars(r.acaMagi, 38_070)
  })
  it('H1 FPL ratio = 38,070 / 21,150 = 1.80 (2025 HHS guideline for 2026 coverage)', () => {
    expect(r.acaFplPct).toBeCloseTo(1.8, 6)
  })
  it('H1 applicable percentage 5.64% (Rev. Proc. 2025-25 ramp, rounded per 1.36B-3(g)(1))', () => {
    expect(r.acaCapPct).toBeCloseTo(0.0564, 6)
  })
  it('H1 premium tax credit 17,852.85 and net premium 2,147.15', () => {
    expectDollars(r.acaSubsidy, 17_852.852)
    expectDollars(r.acaNetPremium, 2_147.148)
  })
  it('H1 federal income tax 587.00, all of it the conversion’s', () => {
    expectDollars(r.convTaxCost, 587)
    expectDollars(r.convTaxCost + r.ordinaryTax + r.ssTax, 587)
  })
  it('H1 no early-withdrawal penalty on a conversion, no IRMAA, no NIIT', () => {
    expect(r.earlyWithdrawalPenalty).toBe(0)
    expect(r.irmaaSurcharge).toBe(0)
    expect(r.niit).toBe(0)
  })

  const rowsB = calcProjection(mk(base))
  const rb = rowAtYear(rowsB, 2027)
  const d = rowAtYear(rowsB, 2026).p1k401 - rb.p1k401 - 38_070
  it('H1b conversion tax funded from the 401(k): the extra distribution counts in MAGI', () => {
    expect(d).toBeGreaterThan(0)
    expectDollars(rb.acaMagi, 38_070 + d)
    // Form 8962 line 5: income as a percentage of FPL drops its decimals before the table is read.
    const pct = applicablePct(Math.floor((38_070 + d) / 21_150 * 100) / 100)
    expect(rb.acaCapPct).toBeCloseTo(pct, 6)
    expectDollars(rb.acaSubsidy, 20_000 - (38_070 + d) * pct)
  })
  it('H1b the extra 401(k) distribution at 58 pays the 10% additional tax', () => {
    expectDollars(rb.earlyWithdrawalPenalty, 0.1 * d)
  })
  // H1c — the 400% FPL cliff [§36B(c)(1)(A): credit unless household income "exceeds" 400%].
  //   400% × 21,150 = 84,600. At 84,600: pct 9.96%, contribution 8,426.16, PTC 11,573.84.
  //   At 84,601: no credit; net premium = the full 20,000.
  const cliff = (conv: number) =>
    rowAtYear(calcProjection(mk({ ...base, p1RothConvertAmt: conv, p1TaxableBalance: 100_000, taxableGainFraction: 0 })), 2027)
  const at400 = cliff(84_600)
  const over400 = cliff(84_601)
  it('H1c exactly 400% FPL keeps the credit: 11,573.84', () => {
    expectDollars(at400.acaMagi, 84_600)
    expect(at400.acaCapPct).toBeCloseTo(0.0996, 6)
    expectDollars(at400.acaSubsidy, 20_000 - 84_600 * 0.0996)
  })
  it('H1c one dollar over 400% FPL loses it (net premium 20,000)', () => {
    expectDollars(over400.acaMagi, 84_601)
    expect(over400.acaSubsidy).toBe(0)
    expectDollars(over400.acaNetPremium, 20_000)
  })
  it('H1b federal income tax on conversion + extra distribution at the 10% bracket', () => {
    expectDollars(rb.convTaxCost + rb.ordinaryTax + rb.ssTax, bracketTax(38_070 + d - 32_200, BR_MFJ))
  })
})

// ════════════════════════════════════════════════════════════════════════════
// H2 — MFJ; P1 66 on Medicare (SS $24,000 claimed at 65, pension $28,875), P2 62 on the
//   marketplace (own SS not yet claimed). Spending from Roth basis.
//   Pub. 915: provisional = 28,875 + 12,000 = 40,875; over 32,000 by 8,875 (≤ 12,000 band)
//     → taxable SS = min(12,000, 0.5 × 8,875) = 4,437.50 [§86/P915].
//   AGI = 28,875 + 4,437.50 = 33,312.50 = IRMAA MAGI (AGI + tax-exempt interest, 20 CFR 418.1010).
//   ACA MAGI = AGI + nontaxable SS (19,562.50) = 52,875 [§36B(d)(2)(B)(iii)].
//   FPL ratio = 52,875 / 21,150 = 2.50 → applicable % 8.44% [RP25-25].
//   Contribution = 52,875 × 0.0844 = 4,462.65.
//   Benchmark for the enrolled member only (P2's SLCSP) = 10,000 [1.36B-3(f)(1): the benchmark
//     covers the coverage family actually enrolled]; P2 enrolls in it.
//   PTC = 10,000 − 4,462.65 = 5,537.35; net premium = 4,462.65.
//   Deduction = 32,200 + 1,650 (P1 65+) + 6,000 senior (MAGI < 150,000) = 39,850 > AGI → tax 0.
//   IRMAA: 33,312.50 ≤ 218,000 → $0.
//   Rate check: the row's retTaxRate is documented as "the retirement rate on this year's need";
//     the law average rate on an income equal to grossNeed G (MFJ, one spouse 65+, senior
//     deduction) is bracketTax(G − 39,850)/G — this isolates the deduction stack from the
//     blended-rate method.
// ════════════════════════════════════════════════════════════════════════════
describe('H2 split household: P1 on Medicare, P2 on the marketplace (MFJ)', () => {
  const I = mk({
    filingStatus: 'mfj', p2Enabled: 1,
    p1Age: 65, p2Age: 61, p1BirthYear: 1961, p2BirthYear: 1965,
    p1RetireAge: 60, p2RetireAge: 60, p1LifeExp: 90, p2LifeExp: 90,
    p1SS: 24_000, p1SSAge: 65, p2SS: 20_000, p2SSAge: 67,
    pensions: [{ label: 'P1 pension', person: 'p1', monthlyAmount: 2_406.25, startAge: 60, colaPct: 1, survivorContinuationPct: 0 }],
    p1RothIraBalance: 800_000, p1RothContribBasis: 800_000,
    acaTaxFreeFirst: 1, acaHouseholdSize: 2, acaStateExpanded: 0,
    benchmarkPremium: 20_000, p1HCCost: 10_000, p2HCCost: 10_000, p1MedicareCost: 4_000,
    annualSpend: 40_000, currentAnnualSpend: 40_000,
  })
  const r = rowAtYear(calcProjection(I), 2027)

  it('H2 coverage split: P1 Medicare, P2 marketplace', () => {
    expect(r.p1age).toBe(66)
    expect(r.p2age).toBe(62)
    expect(r.p1OnAca).toBe(false)
    expect(r.p2OnAca).toBe(true)
    expectDollars(r.p1ss, 24_000)
    expect(r.p2ss).toBe(0)
    expectDollars(r.pensionIncome, 28_875)
  })
  it('H2 ACA MAGI adds back nontaxable SS: 52,875', () => {
    expectDollars(r.acaMagi, 52_875)
    expect(r.acaFplPct).toBeCloseTo(2.5, 6)
    expect(r.acaCapPct).toBeCloseTo(0.0844, 6)
  })
  it('H2 PTC on P2-only benchmark 10,000: 5,537.35; net 4,462.65', () => {
    expectDollars(r.acaSubsidy, 5_537.35)
    expectDollars(r.acaNetPremium, 4_462.65)
  })
  it('H2 IRMAA MAGI = AGI 33,312.50, no surcharge', () => {
    expectDollars(r.irmaaMagi, 33_312.5)
    expect(r.irmaaSurcharge).toBe(0)
  })
  it('H2 retirement rate applies the MFJ deduction + one 65+ amount + one senior deduction', () => {
    const g = r.grossNeed
    expect(r.retTaxRate).toBeCloseTo(bracketTax(Math.max(0, g - 32_200 - 1_650 - seniorDeduction(g, 1, true)), BR_MFJ) / g, 5)
  })
  it('H2 federal income tax 0 (deduction 39,850 incl. 65+ and senior deduction ≥ AGI)', () => {
    const agi = 28_875 + taxableSS(24_000, 28_875, true)
    expect(agi).toBeCloseTo(33_312.5, 6)
    const ded = 32_200 + 1_650 + seniorDeduction(agi, 1, true)
    expect(bracketTax(Math.max(0, agi - ded), BR_MFJ)).toBe(0)
    expectDollars(r.ordinaryTax + r.ssTax, 0)
  })
})

// ════════════════════════════════════════════════════════════════════════════
// H3 — single retiree born 1952 (age 75 in 2027). Born 1952 → reached 72 in 2024 (after 2022)
//   → applicable age 73 [§401a9], so RMDs are running at 75. ULT divisor at 75 = 24.6 [ULT].
//   Income: RMD + pension $12,000 + SS $20,000 (taxable 85% = 17,000 at this income [P915]).
//   Edge A: IRA 1,968,000 → RMD 80,000 → MAGI 80,000 + 12,000 + 17,000 = 109,000 → "≤ 109,000" → $0.
//   Edge A+1: IRA 1,968,024.60 → RMD 80,001 → MAGI 109,001 → tier 1: (81.20 + 14.50) × 12 = 1,148.40.
//   Edge B−1: IRA 11,586,575.40 → RMD 470,999 → MAGI 499,999 → tier 4: (446.30 + 83.30) × 12 = 6,355.20.
//   Edge B: IRA 11,586,600 → RMD 471,000 → MAGI 500,000 → "≥ 500,000" → tier 5: (487 + 91) × 12 = 6,936.
//   Tax at Edge A: deduction 16,100 + 2,050 + (6,000 − 0.06 × 34,000 = 3,960) = 22,110;
//     taxable 86,890; tax 5,800 + 0.22 × 36,490 = 13,827.80 [RP25-32].
//   Tax at Edge B: deduction 16,100 + 2,050 + 0 = 18,150; taxable 481,850;
//     tax 58,448 + 0.35 × 225,625 = 137,416.75.  NIIT 0: RMDs/pension/SS are not NII [§1411(c)(5)].
//   The first projection rows have no two-year-old MAGI, so the engine prices row 1 on its own
//   year (stub doc); income is the same every year in law terms, so lookback = same-year here.
// ════════════════════════════════════════════════════════════════════════════
describe('H3 RMD-age single retiree on IRMAA tier edges', () => {
  const h3 = (iraBalance: number) => {
    const I = mk({
      filingStatus: 'single', p2Enabled: 0,
      p1Age: 74, p1BirthYear: 1952, p1RetireAge: 60, p1LifeExp: 95,
      p1TradIraBalance: iraBalance,
      p1SS: 20_000, p1SSAge: 70,
      pensions: [{ label: 'Pension', person: 'p1', monthlyAmount: 1_000, startAge: 60, colaPct: 1, survivorContinuationPct: 0 }],
      p1MedicareCost: 4_000,
      annualSpend: 30_000, currentAnnualSpend: 30_000,
    })
    return rowAtYear(calcProjection(I), 2027)
  }
  const edgeA = h3(1_968_000)
  const edgeA1 = h3(1_968_024.6)
  const edgeBm1 = h3(11_586_575.4)
  const edgeB = h3(11_586_600)

  it('H3 RMD at 75 = balance / 24.6 (Uniform Lifetime Table)', () => {
    expect(edgeA.p1age).toBe(75)
    expectDollars(edgeA.p1Rmd, 80_000)
    expectDollars(edgeA1.p1Rmd, 80_001)
    expectDollars(edgeB.p1Rmd, 471_000)
  })
  it('H3 IRMAA MAGI = RMD + pension + taxable SS', () => {
    expect(taxableSS(20_000, 92_000, false)).toBeCloseTo(17_000, 6)
    expectDollars(edgeA.irmaaMagi, 109_000)
    expectDollars(edgeA1.irmaaMagi, 109_001)
    expectDollars(edgeBm1.irmaaMagi, 499_999)
    expectDollars(edgeB.irmaaMagi, 500_000)
  })
  it('H3 MAGI exactly 109,000 is "less than or equal to" → no surcharge', () => {
    expect(irmaaAnnual(109_000, false)).toBe(0)
    expect(edgeA.irmaaSurcharge).toBe(0)
  })
  it('H3 MAGI 109,001 → tier 1, $1,148.40/yr', () => {
    expectDollars(edgeA1.irmaaSurcharge, irmaaAnnual(109_001, false))
    expectDollars(edgeA1.irmaaSurcharge, 1_148.4)
  })
  it('H3 MAGI 499,999 → tier 4, $6,355.20/yr', () => {
    expectDollars(edgeBm1.irmaaSurcharge, 6_355.2)
  })
  it('H3 MAGI exactly 500,000 is "greater than or equal to" → top tier, $6,936/yr', () => {
    expect(irmaaAnnual(500_000, false)).toBeCloseTo(6_936, 6)
    expectDollars(edgeB.irmaaSurcharge, 6_936)
  })
  it('H3 federal income tax at 109,000: 13,827.80 (65+ addl and phased senior deduction)', () => {
    const ded = 16_100 + 2_050 + seniorDeduction(109_000, 1, false)
    expect(ded).toBeCloseTo(22_110, 6)
    expect(bracketTax(109_000 - ded, BR_SINGLE)).toBeCloseTo(13_827.8, 6)
    expectDollars(edgeA.ordinaryTax + edgeA.ssTax, 13_827.8)
  })
  it('H3 federal income tax at 500,000: 137,416.75; NIIT 0 on non-investment income', () => {
    expect(bracketTax(500_000 - 18_150, BR_SINGLE)).toBeCloseTo(137_416.75, 6)
    expectDollars(edgeB.ordinaryTax + edgeB.ssTax, 137_416.75)
    expect(edgeB.niit).toBe(0)
  })
})

// H3b — born 1960 → applicable age 75 [§401a9 (C)(v)(II)]: no RMD at 73 or 74, first at 75
//   (calendar 2035) = prior year-end balance / 24.6 [ULT]. Social Security ($40,000) covers the
//   $30,000 spend, so nothing is drawn and the IRA is untouched until then (0% returns): the
//   2034 year-end balance is 246,000 → RMD 10,000.
describe('H3b RMD applicable age 75 for a 1960 birth year', () => {
  const I = mk({
    filingStatus: 'single', p2Enabled: 0,
    p1Age: 66, p1BirthYear: 1960, p1RetireAge: 60, p1LifeExp: 95,
    p1TradIraBalance: 246_000,
    p1SS: 40_000, p1SSAge: 66,
    annualSpend: 30_000, currentAnnualSpend: 30_000,
  })
  const rows = calcProjection(I)
  it('H3b no RMD at 73 or 74; RMD at 75 = 246,000 / 24.6 = 10,000', () => {
    expect(rowAtYear(rows, 2033).p1age).toBe(73)
    expect(rowAtYear(rows, 2033).p1Rmd).toBe(0)
    expect(rowAtYear(rows, 2034).p1Rmd).toBe(0)
    expectDollars(rowAtYear(rows, 2034).p1TradIra, 246_000)
    expectDollars(rowAtYear(rows, 2035).p1Rmd, 10_000)
  })
})

// ════════════════════════════════════════════════════════════════════════════
// H4 — single, separated from the employer at 55, age 56 in the priced year, spending
//   $40,000 from a pre-tax account. With zero returns the account's drop is the year's
//   distribution D, all includible (no basis).
//   A: 401(k), Rule of 55 → §72(t)(2)(A)(v) exception → additional tax 0.
//   B: same person, money in a Traditional IRA → (t)(3)(A) bars the exception → 10% × D.
//   C: 401(k) but separated at 54 (before the year of 55) → no exception → 10% × D.
//   Income tax on D (single, under 65): bracketTax(D − 16,100) [RP25-32].
//   §72(t)(1) taxes the whole includible amount: the dollars withdrawn to pay the income
//   tax and the 10% itself are part of D.
// ════════════════════════════════════════════════════════════════════════════
describe('H4 Rule of 55 vs IRA early distribution (single, age 56)', () => {
  const h4 = (o: Partial<FireInputs>) => {
    const I = mk({
      filingStatus: 'single', p2Enabled: 0,
      p1Age: 55, p1BirthYear: 1971, p1RetireAge: 55, p1LifeExp: 90, p1Rule55: 1,
      annualSpend: 40_000, currentAnnualSpend: 40_000,
      ...o,
    })
    const rows = calcProjection(I)
    return { prev: rowAtYear(rows, 2026), r: rowAtYear(rows, 2027) }
  }
  const A = h4({ p1Trad401kBalance: 1_000_000 })
  const B = h4({ p1TradIraBalance: 1_000_000 })
  const C = h4({ p1Trad401kBalance: 1_000_000, p1RetireAge: 54 })
  const dA = A.prev.p1k401 - A.r.p1k401
  const dB = B.prev.p1TradIra - B.r.p1TradIra
  const dC = C.prev.p1k401 - C.r.p1k401

  it('H4 each case draws from the pre-tax account, and MAGI counts the whole draw', () => {
    expect(A.r.p1age).toBe(56)
    expect(dA).toBeGreaterThan(40_000)
    expect(dB).toBeGreaterThan(40_000)
    expect(dC).toBeGreaterThan(40_000)
    expectDollars(A.r.irmaaMagi, dA)
    expectDollars(B.r.irmaaMagi, dB)
  })
  it('H4 A: Rule-of-55 401(k) draw carries no 10% additional tax', () => {
    expect(A.r.earlyWithdrawalPenalty).toBe(0)
  })
  it('H4 B: Traditional IRA draw at 56 pays 10% of the distribution', () => {
    expectDollars(B.r.earlyWithdrawalPenalty, 0.1 * dB)
  })
  it('H4 C: separated at 54, 401(k) draw at 56 pays 10%', () => {
    expectDollars(C.r.earlyWithdrawalPenalty, 0.1 * dC)
  })
  it('H4 A: income tax on the whole distribution follows the single brackets', () => {
    expectDollars(A.r.ordinaryTax + A.r.ssTax, bracketTax(Math.max(0, dA - 16_100), BR_SINGLE))
  })
  it('H4 B: income tax on the whole distribution follows the single brackets', () => {
    expectDollars(B.r.ordinaryTax + B.r.ssTax, bracketTax(Math.max(0, dB - 16_100), BR_SINGLE))
  })
})

// ════════════════════════════════════════════════════════════════════════════
// H5 — first death. P1 (born 1952, claimed $30,000 at his FRA 66) lives through 74 and dies;
//   P2 (born 1955) is 72 in 2027 and files single (no dependent child, so not a qualifying
//   surviving spouse; the joint return is only available for the death year, §6013(a)(2)).
//   Survivor benefit: P2's survivor FRA (born 1955) is 66 [20 CFR 404.409]; at 72 she gets
//   100% of P1's $30,000 (claimed at FRA, so no RIB-LIM); dual entitlement pays the larger of
//   that and her own $12,000 → SS = 30,000 [SSA-surv].
//   Other income: her own pension $30,000. Spending from Roth basis. P2 under RMD age (73).
//   Pub. 915 single: provisional = 30,000 + 15,000 = 45,000; over 25,000 by 20,000;
//     t1 = min(9,000 × 0.5, 15,000) = 4,500; t2 = 0.85 × 11,000 = 9,350; taxable = 13,850.
//   AGI = 43,850. Deduction = 16,100 + 2,050 + 6,000 (MAGI < 75,000) = 24,150.
//   Taxable income = 19,700 → 1,240 + 0.12 × 7,300 = 2,116.00 [RP25-32 Table 3].
//   IRMAA: 43,850 ≤ 109,000 → 0.
//   Rate check as in H2, single: bracketTax(G − 16,100 − 2,050 − senior(G))/G.
// ════════════════════════════════════════════════════════════════════════════
describe('H5 survivor year after the first death (single filer)', () => {
  const I = mk({
    filingStatus: 'mfj', p2Enabled: 1,
    p1Age: 74, p2Age: 71, p1BirthYear: 1952, p2BirthYear: 1955,
    p1RetireAge: 60, p2RetireAge: 60, p1LifeExp: 74, p2LifeExp: 95,
    p1SS: 30_000, p1SSAge: 66, p2SS: 12_000, p2SSAge: 70,
    pensions: [{ label: 'P2 pension', person: 'p2', monthlyAmount: 2_500, startAge: 60, colaPct: 1, survivorContinuationPct: 0 }],
    p2RothIraBalance: 900_000, p2RothContribBasis: 900_000,
    annualSpend: 40_000, currentAnnualSpend: 40_000, survivorSpendPct: 1,
  })
  const rows = calcProjection(I)
  const r = rowAtYear(rows, 2027)

  it('H5 the 2027 row is the survivor year (P1 deceased)', () => {
    expect(rowAtYear(rows, 2026).deceased).toBeUndefined()
    expect(r.deceased).toBe('p1')
    expect(r.p2age).toBe(72)
  })
  it('H5 survivor receives the larger benefit: 100% of the deceased’s $30,000', () => {
    expectDollars(r.p1ss + r.p2ss, 30_000)
    expectDollars(r.pensionIncome, 30_000)
  })
  it('H5 IRMAA MAGI 43,850 (single Pub. 915 taxable SS 13,850), no surcharge', () => {
    expect(taxableSS(30_000, 30_000, false)).toBeCloseTo(13_850, 6)
    expectDollars(r.irmaaMagi, 43_850)
    expect(r.irmaaSurcharge).toBe(0)
  })
  it('H5 retirement rate uses the single deduction + 65+ $2,050 + senior deduction', () => {
    const g = r.grossNeed
    expect(r.retTaxRate).toBeCloseTo(bracketTax(Math.max(0, g - 16_100 - 2_050 - seniorDeduction(g, 1, false)), BR_SINGLE) / g, 5)
  })
  it('H5 single federal tax 2,116.00 (std 16,100 + 65+ 2,050 + senior 6,000)', () => {
    const agi = 30_000 + taxableSS(30_000, 30_000, false)
    const ded = 16_100 + 2_050 + seniorDeduction(agi, 1, false)
    expect(bracketTax(agi - ded, BR_SINGLE)).toBeCloseTo(2_116, 6)
    expectDollars(r.ordinaryTax + r.ssTax, 2_116)
  })
})

// ════════════════════════════════════════════════════════════════════════════
// H6 — single high earner, 46 in 2027, $400,000 salary, covered by a workplace plan.
//   401(k) election 10% = 40,000 → capped at §402(g) 24,500 (no catch-up under 50) [N25-67].
//   HSA self-only request 5,000 → capped at 4,400 (under 55, no catch-up) [RP25-19].
//   Backdoor Roth: $7,500 nondeductible Traditional IRA contribution (MAGI far above the
//     81k-91k covered band → no deduction; above 168k → no direct Roth) then converted:
//     all basis → nontaxable conversion, ledger entry {7,500, taxable 0} [§408A(d)(3), Form 8606].
//   Wage income tax: AGI = 400,000 − 24,500 − 4,400 = 371,100; taxable = 355,000;
//     tax = 58,448 + 0.35 × 98,775 = 93,019.25 [RP25-32 Table 3].
//   FICA, HSA through a §125 cafeteria plan (the usual payroll case) [§3121]:
//     FICA wages 395,600 (401(k) deferrals stay in); OASDI 6.2% × 184,500 = 11,439;
//     HI 1.45% × 395,600 = 5,736.20; additional 0.9% × 195,600 = 1,760.40 → 18,935.60.
//     Working rate (federal + FICA, no state) = 111,954.85 / 400,000 = 0.279887125.
//   Control H6-noHSA (no HSA contribution, unambiguous): AGI 375,500, taxable 359,400,
//     tax 58,448 + 0.35 × 103,175 = 94,559.25; FICA 11,439 + 5,800 + 1,800 = 19,039;
//     rate = 113,598.25 / 400,000 = 0.283995625.
//   NIIT: a one-time $150,000 expense at 46 is funded by selling taxable shares; with a 50%
//     gain share the realized gain G is NII. MAGI ≫ 200,000, so NIIT = 3.8% × G [§1411];
//     the gain stacks on 355,000 of ordinary taxable income, all inside the 15% band
//     (≤ 545,500) → LTCG tax = 15% × G [RP25-32 §4.03]; MAGI = 371,100 + G.
// ════════════════════════════════════════════════════════════════════════════
describe('H6 high earner: limits, backdoor Roth, NIIT, FICA (single, age 46)', () => {
  const base: Partial<FireInputs> = {
    filingStatus: 'single', p2Enabled: 0,
    p1Age: 45, p1BirthYear: 1981, p1RetireAge: 60, p1LifeExp: 90,
    p1Salary: 400_000, p1ContribRate: 0.1, p1Match: 0,
    p1HSAEmployee: 5_000, hsaCoverageType: 'self',
    p1TradIraContrib: 7_500, p1TradIraConvertAmt: 7_500, p1CoveredByWorkplacePlan: 1,
    p1Trad401kBalance: 100_000, p1RothIraBalance: 50_000, p1RothContribBasis: 50_000,
    p1TaxableBalance: 400_000, taxableGainFraction: 0.5,
    annualSpend: 100_000, currentAnnualSpend: 100_000,
    lifeExpenses: [{ label: 'Big expense', amount: 150_000, person: 'p1' as const, age: 46 }],
  }
  const rows = calcProjection(mk(base))
  const prev = rowAtYear(rows, 2026)
  const r = rowAtYear(rows, 2027)
  const rNoHsa = rowAtYear(calcProjection(mk({ ...base, p1HSAEmployee: 0 })), 2027)

  it('H6 401(k) deferral capped at 24,500', () => {
    expect(r.p1age).toBe(46)
    expectDollars(r.p1k401 - prev.p1k401, 24_500)
  })
  it('H6 HSA contribution capped at 4,400', () => {
    expectDollars(r.p1HSA - prev.p1HSA, 4_400)
  })
  it('H6 backdoor Roth: 7,500 converted, all basis (nontaxable)', () => {
    const conv = r.p1TradIraConversions
    expectDollars(conv.reduce((s, c) => s + c.amount, 0), 7_500)
    expect(conv.every((c) => c.taxable === 0)).toBe(true)
    expectDollars(r.p1TradIra, 0)
  })
  it('H6 FICA incl. Additional Medicare Tax on $400,000 of FICA wages: 19,039 (calcFICA)', () => {
    const f = calcFICA(400_000, 0, 184_500, 'single')
    expect(f.ss).toBeCloseTo(11_439, 2)
    expect(f.medicare).toBeCloseTo(5_800 + 1_800, 2)
    expect(f.total).toBeCloseTo(19_039, 2)
  })
  it('H6-noHSA working rate = (federal 94,559.25 + FICA 19,039) / 400,000', () => {
    expect(bracketTax(359_400, BR_SINGLE)).toBeCloseTo(94_559.25, 6)
    expect(rNoHsa.retTaxRate).toBeCloseTo(0.283995625, 5)
  })
  // Through a cafeteria plan the HSA would also leave FICA wages (18,935.60). The input does not say how it is paid, so
  // the engine keeps the higher FICA; docs/features.md lists the simplification.
  it('H6 working rate with an HSA contribution = (93,019.25 + FICA 19,039) / 400,000', () => {
    expect(bracketTax(355_000, BR_SINGLE)).toBeCloseTo(93_019.25, 6)
    expect(r.retTaxRate).toBeCloseTo(0.280145625, 5)
  })
  it('H6 gains on shares sold to pay tax: NIIT = 3.8%, LTCG tax = 15% of the realized gain, and the gain is in MAGI', () => {
    const sold = prev.p1Taxable - r.p1Taxable
    const gain = 0.5 * sold
    expect(sold).toBeGreaterThan(0)
    expectDollars(r.niit, 0.038 * gain)
    expectDollars(r.ltcgTax, 0.15 * gain)
    expectDollars(r.irmaaMagi, 371_100 + gain)
  })
})
