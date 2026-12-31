// Independent statute oracle (ACA §36B, Medicare IRMAA, Social Security), plan year 2026.
// Every expected value below is derived from the primary legal source quoted in the comment,
// not from the engine. A failing test is a disagreement with the law, to be triaged.
import { describe, it, expect } from 'vitest';
import {
  calcFPL,
  acaContribCapPct,
  acaSubsidyEligible,
  acaNetPremiumForMagi,
  acaAgeFactor,
  acaBenchmarkAtAge,
  acaHouseholdSizeFor,
  calcACASubsidy,
  calcIRMAASurcharge,
  calcFRA,
  calcSurvivorFRA,
  ownBenefitFactor,
  estimatePIA,
  spousalBenefitFactor,
  spousalSSBenefit,
  survivorBenefitFactor,
  survivorSSBenefit,
  householdSSBenefits,
  claimedSSBenefit,
  ssClaimSweep,
  calcProjection,
} from '../engine.js';
import { BASE } from '../__fixtures__/baseInputs.js';
import type { FireInputs } from '../../types/index.js';

// ── Legal figures, typed in from the sources ────────────────────────────────
// Rev. Proc. 2025-25 §3.01 (taxable years beginning in 2026):
//   <133% 2.10/2.10; 133–150 3.14→4.19; 150–200 4.19→6.60; 200–250 6.60→8.44;
//   250–300 8.44→9.96; 300–400 (inclusive) 9.96/9.96.
const RP_2025_25: [number, number, number, number, number, number, number, number] = [
  0, 0.021, 0.0314, 0.0419, 0.066, 0.0844, 0.0996, 0,
];
const BANDS: Array<[number, number, number, number]> = [
  // [fplLo, fplHi, initial%, final%]
  [1.0, 1.33, 2.1, 2.1],
  [1.33, 1.5, 3.14, 4.19],
  [1.5, 2.0, 4.19, 6.6],
  [2.0, 2.5, 6.6, 8.44],
  [2.5, 3.0, 8.44, 9.96],
  [3.0, 4.0, 9.96, 9.96],
];
// 26 CFR 1.36B-3(g)(1): linear within a band, "rounded to the nearest one-hundredth of one percent".
function lawApplicablePct(fpl: number, round = true): number {
  for (const [lo, hi, a, b] of BANDS) {
    const inBand = fpl >= lo && (hi === 4.0 ? fpl <= hi : fpl < hi);
    if (inBand) {
      const pct = a + ((fpl - lo) / (hi - lo)) * (b - a);
      return (round ? Math.round(pct * 100) / 100 : pct) / 100;
    }
  }
  throw new Error('outside 100–400%');
}
// HHS 2025 poverty guidelines, 48 contiguous states + DC: $15,650 + $5,500 per additional person.
// §36B(d)(3)(B): the guideline "most recently published ... as of the 1st day of the regular
// enrollment period" — for 2026 coverage (OE opened 1 Nov 2025) that is the 2025 guideline.
const FPL_2025 = (n: number) => 15_650 + 5_500 * (n - 1);

// CMS 2026 Medicare Parts B premiums fact sheet — monthly IRMAA adjustment per enrollee.
const PART_B = [0, 81.2, 202.9, 324.6, 446.3, 487.0];
const PART_D = [0, 14.5, 37.5, 60.4, 83.3, 91.0];
const annualTier = (t: number) => Math.round((PART_B[t] + PART_D[t]) * 12 * 100) / 100;
// 42 USC 1395r(i)(3)(C): lower tiers "More than $X but not more than $Y"; top tier "At least
// $500,000" (joint: 150% of that = $750,000, not 2×).
function lawTier(magi: number, joint: boolean): number {
  const t = joint ? [218_000, 274_000, 342_000, 410_000] : [109_000, 137_000, 171_000, 205_000];
  const top = joint ? 750_000 : 500_000;
  if (magi >= top) return 5;
  let tier = 0;
  for (let i = 0; i < 4; i++) if (magi > t[i]) tier = i + 1;
  return tier;
}

const IRMAA_2026 = {
  irmaaMFJThresholds: [218_000, 274_000, 342_000, 410_000, 750_000] as [number, number, number, number, number],
  irmaaSingleThresholds: [109_000, 137_000, 171_000, 205_000, 500_000] as [number, number, number, number, number],
  irmaaPartBSurcharges: [0, 81.2, 202.9, 324.6, 446.3, 487.0] as [number, number, number, number, number, number],
  irmaaPartDSurcharges: [0, 14.5, 37.5, 60.4, 83.3, 91.0] as [number, number, number, number, number, number],
};

function acaInputs(size: number, benchmark: number, extra: Partial<FireInputs> = {}): FireInputs {
  return {
    ...BASE,
    acaHouseholdSize: size,
    p2Enabled: size >= 2 ? 1 : 0,
    filingStatus: size >= 2 ? 'mfj' : 'single',
    acaFPLBase: 15_650,
    acaFPLPerPerson: 5_500,
    acaCapPcts: RP_2025_25,
    acaStateExpanded: 0,
    benchmarkPremium: benchmark,
    healthcareInflationExcess: 0,
    ...extra,
  };
}
const single = (extra: Partial<FireInputs> = {}): FireInputs => ({
  ...BASE, ...IRMAA_2026, filingStatus: 'single', p2Enabled: 0, ...extra,
});
const joint = (extra: Partial<FireInputs> = {}): FireInputs => ({
  ...BASE, ...IRMAA_2026, filingStatus: 'mfj', p2Enabled: 1, ...extra,
});

// ════════════════════════════════════════════════════════════════════════════
describe('ACA §36B premium tax credit — 2026', () => {
  // HHS 2025 guidelines: 1 → 15,650; 2 → 21,150; 3 → 26,650; 4 → 32,150; 9 → 15,650 + 8×5,500 = 59,650.
  it.each([1, 2, 3, 4, 9])('calcFPL: household of %i uses the 2025 HHS guideline', (n) => {
    expect(calcFPL(acaInputs(n, 0))).toBe(FPL_2025(n));
  });

  // Rev. Proc. 2025-25 §3.01, band edges. "Less than 133%" → 2.10; "At least 133%" → 3.14 (initial);
  // "At least 150%" → 4.19; "At least 200%" → 6.60; "At least 250%" → 8.44; "At least 300%" → 9.96.
  it.each([
    [1.0, 0.021], [1.2, 0.021], [1.3299, 0.021],
    [1.33, 0.0314], [1.5, 0.0419], [2.0, 0.066], [2.5, 0.0844],
    [3.0, 0.0996], [3.5, 0.0996], [4.0, 0.0996],
  ])('acaContribCapPct(%f) = Rev. Proc. 2025-25 band edge %f', (fpl, pct) => {
    expect(acaContribCapPct(fpl, RP_2025_25)).toBeCloseTo(pct, 6);
  });

  // 26 CFR 1.36B-3(g)(1) linear interpolation. Points chosen so the rounding rule does not matter
  // at 4-decimal precision: 1.364 → 3.14 + (0.034/0.17)×1.05 = 3.35%; 1.80 → 4.19 + 0.6×2.41 = 5.636%;
  // 2.25 → 6.60 + 0.5×1.84 = 7.52%; 2.75 → 8.44 + 0.5×1.52 = 9.20%; 2.10 → 6.60 + 0.2×1.84 = 6.968%.
  it.each([
    [1.364, 0.0335], [1.8, 0.05636], [2.1, 0.06968], [2.25, 0.0752], [2.75, 0.092],
  ])('acaContribCapPct(%f) interpolates linearly to %f', (fpl, pct) => {
    expect(acaContribCapPct(fpl, RP_2025_25)).toBeCloseTo(pct, 4);
  });

  // 26 CFR 1.36B-3(g)(1): applicable percentage "rounded to the nearest one-hundredth of one percent".
  // 140% FPL: 3.14 + (0.07/0.17)×1.05 = 3.572353% → 3.57%. 180%: 5.636% → 5.64%.
  it.each([[1.4, 0.0357], [1.8, 0.0564]])('applicable percentage at %f FPL rounds to the nearest hundredth of a percent: %f', (fpl, pct) => {
    expect(acaContribCapPct(fpl, RP_2025_25)).toBeCloseTo(pct, 7);
  });

  // §36B(c)(1)(A): applicable taxpayer = household income that "equals or exceeds 100 percent but does
  // not exceed 400 percent" of the poverty line. The ARP disregard of the 400% cap, §36B(c)(1)(E),
  // applies only to taxable years "beginning after December 31, 2020, and before January 1, 2026".
  it.each([
    [0.99, false], [0.9999, false], [1.0, true], [2.0, true], [4.0, true], [4.0001, false], [5.0, false],
  ])('acaSubsidyEligible(%f) = %s', (fpl, ok) => {
    expect(acaSubsidyEligible(fpl)).toBe(ok);
  });

  // §36B(b)(2): credit = lesser of premium, or benchmark − applicable% × household income. Net premium
  // for the benchmark plan = benchmark − credit = min(benchmark, applicable% × income) when eligible.
  // HH1 at 100%: 15,650 × 2.10% = 328.65.
  it('net premium, household of 1 at exactly 100% FPL', () => {
    expect(acaNetPremiumForMagi(15_650, acaInputs(1, 8_000))).toBeCloseTo(328.65, 2);
  });
  // §36B(c)(1)(A) 100% floor: at 99% FPL there is no credit; non-expansion state → full benchmark.
  it('net premium, household of 1 just below 100% FPL (non-expansion) is the full benchmark', () => {
    expect(acaNetPremiumForMagi(15_649, acaInputs(1, 8_000))).toBeCloseTo(8_000, 2);
  });
  // HH1 at 200%: 31,300 × 6.60% = 2,065.80.
  it('net premium, household of 1 at 200% FPL', () => {
    expect(acaNetPremiumForMagi(31_300, acaInputs(1, 8_000))).toBeCloseTo(2_065.8, 2);
  });
  // HH1 at 275% (reg (g)(3) Ex. 1 shape, halfway in 250–300): 43,037.50 × 9.20% = 3,959.45.
  it('net premium, household of 1 at 275% FPL (interpolation midpoint)', () => {
    expect(acaNetPremiumForMagi(43_037.5, acaInputs(1, 8_000))).toBeCloseTo(3_959.45, 2);
  });
  // HH2 at 400% = 84,600: eligible ("does not exceed"), 84,600 × 9.96% = 8,426.16.
  it('net premium, household of 2 at exactly 400% FPL still gets the credit', () => {
    expect(acaNetPremiumForMagi(84_600, acaInputs(2, 20_000))).toBeCloseTo(8_426.16, 2);
  });
  // HH2 at $84,601 (> 400%): §36B(c)(1)(A) cliff → no credit, full 20,000.
  it('net premium, household of 2 one dollar over 400% FPL pays the full benchmark (cliff)', () => {
    expect(acaNetPremiumForMagi(84_601, acaInputs(2, 20_000))).toBeCloseTo(20_000, 2);
  });
  // HH3 at 150% = 39,975 × 4.19% = 1,674.9525.
  it('net premium, household of 3 at 150% FPL', () => {
    expect(acaNetPremiumForMagi(39_975, acaInputs(3, 18_000))).toBeCloseTo(1_674.9525, 2);
  });
  // HH4 at 250% = 80,375 × 8.44% = 6,783.65.
  it('net premium, household of 4 at 250% FPL', () => {
    expect(acaNetPremiumForMagi(80_375, acaInputs(4, 25_000))).toBeCloseTo(6_783.65, 2);
  });
  // HH4 at 225% = 72,337.50 × 7.52% = 5,439.78.
  it('net premium, household of 4 at 225% FPL (interpolation midpoint)', () => {
    expect(acaNetPremiumForMagi(72_337.5, acaInputs(4, 25_000))).toBeCloseTo(5_439.78, 2);
  });
  // HH2 at 140% = 29,610; 3.57% (rounded per reg) × 29,610 = 1,057.077.
  it('net premium, household of 2 at 140% FPL uses the rounded applicable percentage', () => {
    expect(acaNetPremiumForMagi(29_610, acaInputs(2, 20_000))).toBeCloseTo(1_057.08, 2);
  });
  // §36B(b)(2)(A)/1.36B-3(d)(1): credit cannot exceed the premium and cannot be negative. HH1 at
  // 60,000 (383% FPL): required share 9.96% × 60,000 = 5,976 > benchmark 5,000 → credit 0, net 5,000.
  it('credit is floored at zero when the required contribution exceeds the benchmark', () => {
    expect(acaNetPremiumForMagi(60_000, acaInputs(1, 5_000))).toBeCloseTo(5_000, 2);
  });

  // Default path: with no capPcts argument the engine should use the 2027 Rev. Proc. 2026-26 table
  // (2.15; 3.23→4.30; 4.30→6.78; 6.78→8.66; 8.66→10.22; 10.22). 2.25 → 6.78 + 0.5 × 1.88 = 7.72%.
  it('default path: acaContribCapPct without an explicit table uses Rev. Proc. 2026-26', () => {
    expect(acaContribCapPct(1.0)).toBeCloseTo(0.0215, 6);
    expect(acaContribCapPct(1.33)).toBeCloseTo(0.0323, 6);
    expect(acaContribCapPct(2.25)).toBeCloseTo(0.0772, 4);
    expect(acaContribCapPct(4.0)).toBeCloseTo(0.1022, 6);
  });
  // Default path: FPL with the guideline fields absent falls back to the 2026 HHS guideline
  // (the one the marketplace applies to 2027 coverage): 15,960 + 2 × 5,680 = 27,320 for a household of 3.
  it('default path: calcFPL falls back to the 2026 HHS guideline when inputs omit it', () => {
    const I = acaInputs(3, 0) as Partial<FireInputs>;
    delete I.acaFPLBase;
    delete I.acaFPLPerPerson;
    expect(calcFPL(I as FireInputs)).toBe(27_320);
  });

  // §36B(b)(2) applied to whatever household income calcACASubsidy reports: subsidy must equal
  // max(0, benchmark − applicable%(magi/FPL) × magi) inside 100–400%, else none.
  it('calcACASubsidy: subsidy agrees with §36B(b)(2) applied to its own reported MAGI', () => {
    for (const bridge of [20_000, 45_000, 70_000, 90_000]) {
      const I = acaInputs(2, 20_000, {
        p1Salary: 0, p2Salary: 0, p1RetireAge: BASE.p1Age, p2RetireAge: BASE.p2Age,
        p1BridgeIncome: bridge, p1BridgeStartAge: BASE.p1Age, p1BridgeEndAge: BASE.p1Age + 10,
        acaMAGI: bridge,
      });
      const r = calcACASubsidy(I, true, true);
      expect(r.fpl).toBe(21_150);
      const ratio = r.magi / 21_150;
      // Form 8962 line 5: the percentage drops its decimals before the applicable percentage is read.
      const expected = ratio >= 1 && ratio <= 4 ? Math.max(0, 20_000 - lawApplicablePct(Math.floor(ratio * 100) / 100) * r.magi) : 0;
      expect(r.subsidy ?? 0).toBeCloseTo(expected, 0);
    }
  });

  // §36B(d)(1): family size = individuals for whom a §151 deduction is allowed (taxpayer, spouse on
  // a joint return, dependents).
  it('acaHouseholdSizeFor: filer + spouse + dependents', () => {
    expect(acaHouseholdSizeFor(false, 0)).toBe(1);
    expect(acaHouseholdSizeFor(true, 0)).toBe(2);
    expect(acaHouseholdSizeFor(true, 2)).toBe(4);
    expect(acaHouseholdSizeFor(false, 3)).toBe(4);
  });
});

// ════════════════════════════════════════════════════════════════════════════
describe('ACA age rating — 45 CFR 147.102 + CMS federal default age curve (2018+)', () => {
  // CMS "State Specific Age Curve Variations" (5-31-2017), Default Premium Ratio column. 45 CFR
  // 147.102(d)(1)(ii): "A single age band for individuals age 0 through 14", one-year bands 15–63,
  // "A single age band for individuals age 64 and older". (a)(1)(iii): 3:1 for adults 21+.
  it.each([
    [0, 0.765], [10, 0.765], [14, 0.765], [15, 0.833], [18, 0.913], [20, 0.97],
    [21, 1.0], [24, 1.0], [25, 1.004], [30, 1.135], [40, 1.278], [45, 1.444],
    [50, 1.786], [55, 2.23], [59, 2.603], [60, 2.714], [62, 2.873], [63, 2.952],
    [64, 3.0], [70, 3.0],
  ])('acaAgeFactor(%i) = %f', (age, f) => {
    expect(acaAgeFactor(age)).toBeCloseTo(f, 3);
  });

  // Same plan restated at another age: quote × factor(enroll)/factor(now). 10,000 at 40 → 60:
  // 10,000 × 2.714/1.278 = 21,236.31. Community-rated (no age rating) → identity.
  it('acaBenchmarkAtAge restates by the ratio of default-curve factors', () => {
    expect(acaBenchmarkAtAge(10_000, 40, 60)).toBeCloseTo((10_000 * 2.714) / 1.278, 0);
    expect(acaBenchmarkAtAge(10_000, 40, 60, false)).toBe(10_000);
  });
  // 18-year-old dependent quoted at 1.000 would be over-rated: 5,000 at 21 → 18 = 5,000 × 0.913.
  it('acaBenchmarkAtAge applies the under-21 one-year bands', () => {
    expect(acaBenchmarkAtAge(5_000, 21, 18)).toBeCloseTo(4_565, 0);
  });
});

// ════════════════════════════════════════════════════════════════════════════
describe('Medicare IRMAA — 2026 (CMS fact sheet; 42 USC 1395r(i))', () => {
  // Annual per-enrollee surcharge = 12 × (Part B adj + Part D adj):
  // T1 (81.20+14.50)×12 = 1,148.40; T2 (202.90+37.50)×12 = 2,884.80; T3 (324.60+60.40)×12 = 4,620.00;
  // T4 (446.30+83.30)×12 = 6,355.20; T5 (487.00+91.00)×12 = 6,936.00.
  it('annual tier table arithmetic (self-check)', () => {
    expect([1, 2, 3, 4, 5].map(annualTier)).toEqual([1_148.4, 2_884.8, 4_620, 6_355.2, 6_936]);
  });

  // 1395r(i)(3)(C)(i): tiers apply to MAGI "More than" the threshold → exactly $109,000 is tier 0;
  // one dollar more triggers the full tier (cliff). Top tier "At least $500,000".
  it.each([
    [109_000, 0], [109_001, 1], [137_000, 1], [137_001, 2], [171_000, 2], [171_001, 3],
    [205_000, 3], [205_001, 4], [499_999, 4], [1_000_000, 5],
  ])('single filer, one enrollee age 65, MAGI %i → tier %i', (magi, tier) => {
    expect(lawTier(magi, false)).toBe(tier);
    expect(calcIRMAASurcharge(magi, 65, 0, single())).toBeCloseTo(annualTier(tier), 2);
  });
  it('single filer, one enrollee age 65, MAGI 500000 → tier 5', () => {
    expect(lawTier(500_000, false)).toBe(5);
    expect(calcIRMAASurcharge(500_000, 65, 0, single())).toBeCloseTo(annualTier(5), 2);
  });

  // 1395r(i)(3)(C)(ii): joint returns use twice the lower thresholds but 150% of the top one ($750k).
  // Each enrolled spouse pays the per-enrollee surcharge → household = 2 × tier amount.
  it.each([
    [218_000, 0], [218_001, 1], [274_001, 2], [342_001, 3], [410_000, 3], [410_001, 4],
    [749_999, 4],
  ])('MFJ, both spouses 65+, MAGI %i → tier %i for each enrollee', (magi, tier) => {
    expect(lawTier(magi, true)).toBe(tier);
    expect(calcIRMAASurcharge(magi, 66, 67, joint())).toBeCloseTo(2 * annualTier(tier), 2);
  });
  it('MFJ, both spouses 65+, MAGI 750000 → tier 5 for each enrollee', () => {
    expect(lawTier(750_000, true)).toBe(5);
    expect(calcIRMAASurcharge(750_000, 66, 67, joint())).toBeCloseTo(2 * annualTier(5), 2);
  });

  // Joint thresholds still apply when only one spouse is on Medicare; only the enrollee pays.
  // MFJ MAGI 300,000 → tier 2 → 2,884.80 for the one 65-year-old.
  it('MFJ, one spouse 65 and one 64, MAGI 300,000 → one enrollee at tier 2', () => {
    expect(calcIRMAASurcharge(300_000, 65, 64, joint())).toBeCloseTo(2_884.8, 2);
    expect(calcIRMAASurcharge(300_000, 64, 65, joint())).toBeCloseTo(2_884.8, 2);
  });

  // No Medicare (both under 65) → no IRMAA, whatever the MAGI.
  it('no enrollee under 65 pays IRMAA', () => {
    expect(calcIRMAASurcharge(900_000, 64, 63, joint())).toBe(0);
  });

  // 42 USC 1395r(i)(4)(B)(i): MAGI is for the "last taxable year beginning in the second calendar year
  // preceding the year involved". A one-off taxable $200k windfall at 69 (2029) must raise IRMAA in
  // 2031, not 2029. Expected per row = per-enrollee tier of irmaaMagi two rows earlier (the row's
  // own-year MAGI).
  it('projection: IRMAA in year Y is priced on MAGI from year Y−2 (two-year lookback)', () => {
    const I: FireInputs = single({
      p1Age: 66, p1BirthYear: 1960, p1RetireAge: 60, p1LifeExp: 80, p1Salary: 0,
      p1SS: 30_000, p1SSAge: 67, p1Trad401kBalance: 1_500_000, p1TaxableBalance: 200_000,
      p1CashBalance: 50_000, annualSpend: 60_000, currentAnnualSpend: 60_000,
      windfalls: [{ label: 'one-off income', amount: 200_000, person: 'p1' as const, age: 69, taxable: 1 }],
      acaHouseholdSize: 1,
    });
    const rows = calcProjection(I);
    const byYear = (y: number) => rows.find((r) => r.year === y)!;
    const perEnrollee = (magi: number) => annualTier(lawTier(magi, false));
    // Precondition: the conversion year sits in a higher tier than the years around it.
    expect(lawTier(byYear(2029).irmaaMagi, false)).toBeGreaterThan(lawTier(byYear(2027).irmaaMagi, false));
    expect(byYear(2029).irmaaSurcharge).toBeCloseTo(perEnrollee(byYear(2027).irmaaMagi), 0);
    expect(byYear(2031).irmaaSurcharge).toBeCloseTo(perEnrollee(byYear(2029).irmaaMagi), 0);
  });
});

// ════════════════════════════════════════════════════════════════════════════
describe('Social Security — FRA (20 CFR 404.409(a); 42 USC 416(l))', () => {
  // 404.409(a): 1937 and earlier 65; 1938 65+2mo … 1942 65+10mo; 1943–1954 66; 1955 66+2 … 1959 66+10;
  // 1960 and later 67. (Birth-year API: a Jan-1 birthday cannot be expressed; see findings.)
  it.each([
    [1937, 65], [1938, 65 + 2 / 12], [1940, 65 + 6 / 12], [1942, 65 + 10 / 12], [1943, 66], [1954, 66],
    [1955, 66 + 2 / 12], [1956, 66 + 4 / 12], [1957, 66.5], [1958, 66 + 8 / 12], [1959, 66 + 10 / 12],
    [1960, 67], [1975, 67], [2000, 67],
  ])('calcFRA(%i) = %f', (y, fra) => {
    expect(calcFRA(y)).toBeCloseTo(fra, 6);
  });
});

describe('Social Security — own retirement benefit (20 CFR 404.410(a), 404.313)', () => {
  // 404.410(a): reduction "5/9 of 1 percent for each of the first 36 months and 5/12 of 1 percent for
  // each month in excess of 36". 404.313: DRC "2/3 of 1%" per month (born after 1/1/1943), "ending with
  // the month you attain age 70".
  // FRA 67: 62 → 60 mo = 20% + 24×5/12% = 30% → 0.70; 63 → 48 mo = 25% → 0.75; 64 → 36 → 0.80;
  // 65 → 24 → 13.333% → 0.866667; 66 → 12 → 0.933333; 68 → 1.08; 69 → 1.16; 70 → 1.24; 72 → 1.24 (cap).
  it.each([
    [62, 0.7], [62.5, 0.725], [63, 0.75], [64, 0.8], [65, 1 - 24 * (5 / 9) / 100], [66, 1 - 12 * (5 / 9) / 100],
    [67, 1], [68, 1.08], [69, 1.16], [70, 1.24], [72, 1.24],
  ])('ownBenefitFactor(%f, FRA 67) = %f', (age, f) => {
    expect(ownBenefitFactor(age, 67)).toBeCloseTo(f, 6);
  });
  // FRA 66 (born 1943–54): 62 → 48 mo → 0.75; 70 → 48 mo × 2/3% = 32% → 1.32.
  // FRA 66.5 (1957): 62 → 54 mo → 20% + 18×5/12% = 27.5% → 0.725; 70 → 42 mo → 28% → 1.28.
  // FRA 66+10 (1959): 62 → 58 mo → 20% + 22×5/12% = 29.1667% → 0.708333; 70 → 38 mo → 25.333% → 1.253333.
  it.each([
    [62, 66, 0.75], [70, 66, 1.32], [62, 66.5, 0.725], [70, 66.5, 1.28],
    [62, 66 + 10 / 12, 1 - 0.2 - 22 * (5 / 12) / 100], [70, 66 + 10 / 12, 1 + 38 * (2 / 3) / 100],
  ])('ownBenefitFactor(%f, FRA %f) = %f', (age, fra, f) => {
    expect(ownBenefitFactor(age, fra)).toBeCloseTo(f, 6);
  });

  // estimatePIA inverts the own-benefit factor: 700 at 62 (FRA 67) → 1,000; 1,240 at 70 → 1,000;
  // 750 at 62 (FRA 66) → 1,000; 1,000 at FRA → 1,000.
  it.each([
    [700, 62, 67, 1000], [1240, 70, 67, 1000], [750, 62, 66, 1000], [1000, 67, 67, 1000], [1280, 70, 66.5, 1000],
  ])('estimatePIA(%i at %f, FRA %f) = %i', (b, age, fra, pia) => {
    expect(estimatePIA(b, age, fra)).toBeCloseTo(pia, 4);
  });
});

describe('Social Security — spousal benefit (20 CFR 404.410(b), 404.313(e))', () => {
  // 50% of the worker's PIA at the spouse's FRA (42 USC 402(b)(2)); reduced "25/36 of 1 percent for each
  // of the first 36 months and 5/12 of 1 percent for each month in excess of 36"; no DRCs on spousal
  // (404.313: DRCs not used "to increase the benefits of other family members").
  // Reduction multiplier (benefit ÷ unreduced spousal benefit), normalized by the FRA value so the test
  // holds whether the function returns a share of PIA or a multiplier on the 50% amount:
  // FRA 67: 62 → 60 mo → 25% + 10% = 35% → 0.65; 63 → 48 → 30% → 0.70; 64 → 36 → 25% → 0.75;
  // 65 → 24 → 16.667% → 0.833333; 66 → 12 → 8.333% → 0.916667; 67 → 1; 70 → 1 (no DRC).
  it.each([
    [62, 0.65], [63, 0.7], [64, 0.75], [65, 1 - 24 * (25 / 36) / 100], [66, 1 - 12 * (25 / 36) / 100],
    [67, 1], [70, 1],
  ])('spousal reduction at %f (FRA 67) = %f of the unreduced spousal benefit', (age, f) => {
    expect(spousalBenefitFactor(age, 67) / spousalBenefitFactor(67, 67)).toBeCloseTo(f, 6);
  });
  // FRA 66: 62 → 48 mo → 25% + 12×5/12% = 30% → 0.70.
  it('spousal reduction at 62 (FRA 66) = 0.70 of the unreduced spousal benefit', () => {
    expect(spousalBenefitFactor(62, 66) / spousalBenefitFactor(66, 66)).toBeCloseTo(0.7, 6);
  });
  // 42 USC 402(b)(2): the wife's/husband's benefit "shall be equal to one-half of the primary insurance
  // amount" of the worker. A spouse with no benefit of their own, starting at their FRA, gets exactly
  // ½ × 2,000 = 1,000; starting at 62 with FRA 67 (60 months early: 36 × 25/36% + 24 × 5/12% = 35%)
  // gets 1,000 × 0.65 = 650. Delayed spousal credits do not exist, so starting at 70 is still 1,000.
  it.each([
    [67, 1000],
    [62, 650],
    [70, 1000],
  ])('spousalSSBenefit with no own benefit, worker PIA 2,000, FRA 67, start %f → %f', (start, exp) => {
    expect(spousalSSBenefit(2000, 0, 0, 67, start)).toBeCloseTo(exp, 2);
  });

  // Dual entitlement (42 USC 402(k)(3)(A)): own benefit + excess of (½ worker PIA − own PIA), excess reduced
  // by the spousal factor for the months before FRA at spousal entitlement.
  // Worker PIA 2,000; own PIA 600 claimed at 62 (FRA 67) → own 420; spousal at 62: excess 400 × 0.65 = 260
  // → 680. Spousal at 67: 420 + 400 = 820. Own PIA 600 claimed at 70 → 744; spousal at 70: 744 + 400 = 1,144.
  // Own PIA ≥ half → excess 0 → own benefit only.
  it.each([
    [2000, 420, 600, 67, 62, 680],
    [2000, 420, 600, 67, 67, 820],
    [2000, 744, 600, 67, 70, 1144],
    [2000, 1100, 1100, 67, 62, 1100],
    [2000, 0, 0, 67, 64, 750],
  ])('spousalSSBenefit(workerPIA %i, own %i, ownPIA %i, FRA %i, start %i) = %f', (hp, ob, op, fra, start, exp) => {
    expect(spousalSSBenefit(hp, ob, op, fra, start)).toBeCloseTo(exp, 4);
  });

  // 42 USC 402(b)(1): a spouse is entitled only if the worker "is entitled to old-age ... insurance benefits".
  it('claimedSSBenefit: nothing before filing; own only until the worker files; spousal once both have', () => {
    const p = { own: 8_400, spousal: 10_000 };
    expect(claimedSSBenefit(p, false, true)).toBe(0);
    expect(claimedSSBenefit(p, true, false)).toBe(8_400);
    expect(claimedSSBenefit(p, true, true)).toBe(10_000);
  });

  // householdSSBenefits, spousal reduced for the age at which spousal entitlement actually begins.
  // P1 born 1960 (FRA 67), PIA 28,000, files at 67 (2027). P2 born 1962 (FRA 67), PIA 12,000, filed at 62
  // → own 8,400. P2's spousal entitlement starts when P1 files, at P2 age 65 (24 months early):
  // excess (14,000 − 12,000) × (1 − 24×25/36%) = 2,000 × 0.833333 = 1,666.67 → 10,066.67.
  it('householdSSBenefits: spousal excess reduced for the age when the worker actually files', () => {
    const I: FireInputs = {
      ...BASE, currentYear: 2026, p2Enabled: 1, filingStatus: 'mfj',
      p1BirthYear: 1960, p1Age: 66, p1SS: 28_000, p1SSAge: 67,
      p2BirthYear: 1962, p2Age: 64, p2SS: 8_400, p2SSAge: 62,
    };
    const hh = householdSSBenefits(I);
    expect(hh.p1.own).toBeCloseTo(28_000, 2);
    expect(hh.p1.spousal).toBeCloseTo(28_000, 2);
    expect(hh.p2.own).toBeCloseTo(8_400, 2);
    expect(hh.p2.spousal).toBeCloseTo(8_400 + 2_000 * (1 - (24 * 25) / 36 / 100), 0);
  });
  // Same, both filing at 62 together: spousal at 62 → excess 2,000 × 0.65 = 1,300 → 9,700.
  // Both born 1964; P1 PIA 28,000 → own at 62 = 19,600.
  it('householdSSBenefits: spousal at 62 when both file at 62', () => {
    const I: FireInputs = {
      ...BASE, currentYear: 2026, p2Enabled: 1, filingStatus: 'mfj',
      p1BirthYear: 1964, p1Age: 62, p1SS: 19_600, p1SSAge: 62,
      p2BirthYear: 1964, p2Age: 62, p2SS: 8_400, p2SSAge: 62,
    };
    const hh = householdSSBenefits(I);
    expect(hh.p2.spousal).toBeCloseTo(9_700, 0);
    expect(hh.p1.spousal).toBeCloseTo(19_600, 0);
  });

  // ssClaimSweep factor column must be the 404.410(a)/404.313 own-benefit schedule (FRA 67).
  it('ssClaimSweep factor column follows 404.410(a) and 404.313 (FRA 67)', () => {
    const I: FireInputs = { ...BASE, p1BirthYear: 1970, p1Age: 56, currentYear: 2026, p1SS: 28_000, p1SSAge: 67 };
    const rows = ssClaimSweep(I, 'p1');
    const law: Record<number, number> = { 62: 0.7, 63: 0.75, 64: 0.8, 65: 0.866667, 66: 0.933333, 67: 1, 68: 1.08, 69: 1.16, 70: 1.24 };
    for (const r of rows) {
      expect(r.factor).toBeCloseTo(law[r.age], 5);
      expect(r.annual).toBeCloseTo(28_000 * law[r.age], 0);
    }
  });
});

describe('Social Security — survivor benefit (20 CFR 404.338, 404.410(c), 404.313(e); POMS RS 00615.320)', () => {
  // 20 CFR 404.409(b), widow(er)'s full retirement age (two birth years behind the worker table):
  // 1939 or earlier 65; 1940 65y2m; 1941 65y4m; 1942 65y6m; 1943 65y8m; 1944 65y10m; 1945-1956 66;
  // 1957 66y2m; 1958 66y4m; 1959 66y6m; 1960 66y8m; 1961 66y10m; 1962 or later 67.
  it.each([
    [1930, 65], [1939, 65], [1940, 65 + 2 / 12], [1941, 65 + 4 / 12], [1942, 65 + 6 / 12],
    [1943, 65 + 8 / 12], [1944, 65 + 10 / 12], [1945, 66], [1950, 66], [1956, 66],
    [1957, 66 + 2 / 12], [1958, 66 + 4 / 12], [1959, 66 + 6 / 12], [1960, 66 + 8 / 12],
    [1961, 66 + 10 / 12], [1962, 67], [1975, 67],
  ])('calcSurvivorFRA(%i) = %f', (year, fra) => {
    expect(calcSurvivorFRA(year)).toBeCloseTo(fra, 6);
  });

  // 404.410(c)(1): months of entitlement before FRA "multiplied by .285 and then divided by the number of
  // months in the period beginning with the month of attainment of age 60" and ending the month before FRA.
  // FRA 67 (84 months from 60): 60 → 28.5% → 0.715; 62 → 60×.285/84 = 20.357% → 0.796429;
  // 64 → 36×.285/84 = 12.214% → 0.877857; 66 → 12×.285/84 → 0.959286; 67+ → 1.
  // FRA 66 (72 months): 62 → 48×.285/72 = 19% → 0.81; 63 → 36×.285/72 = 14.25% → 0.8575.
  it.each([
    [60, 67, 0.715], [62, 67, 1 - (60 * 0.285) / 84], [64, 67, 1 - (36 * 0.285) / 84], [66, 67, 1 - (12 * 0.285) / 84],
    [67, 67, 1], [70, 67, 1], [60, 66, 0.715], [62, 66, 0.81], [63, 66, 0.8575],
  ])('survivorBenefitFactor(%f, FRA %f) = %f', (age, fra, f) => {
    expect(survivorBenefitFactor(age, fra)).toBeCloseTo(f, 6);
  });

  // 404.338 / 404.313(e): widow(er) at FRA gets 100% of the deceased's benefit including DRCs.
  // Deceased PIA 2,000 claimed at 70 → 2,480. Survivor own 800. At FRA 67 → 2,480. At 60 → 2,480 × 0.715 = 1,773.20.
  // 42 USC 402(k)(3)(A): dually entitled → own + excess ⇒ pays the larger; own 2,600 > 2,480 → 2,600.
  it.each([
    [2480, 800, 67, 67, 2480],
    [2480, 800, 67, 60, 1773.2],
    [2480, 800, 67, 62, 2480 * (1 - (60 * 0.285) / 84)],
    [2480, 2600, 67, 67, 2600],
    [2000, 800, 66, 63, 1715],
  ])('survivorSSBenefit(deceased %f, own %f, FRA %f, claim %f) = %f', (d, own, fra, age, exp) => {
    expect(survivorSSBenefit(d, own, fra, age)).toBeCloseTo(exp, 2);
  });

  // Widow(er)'s limit (RIB-LIM), 42 USC 402(e)(2)(D); POMS RS 00615.320: when the deceased
  // worker claimed before FRA, the survivor's benefit is limited to the greater of the worker's
  // reduced benefit or 82.5% of PIA. Worker PIA 1,000 claimed at 62, FRA 67: benefit = 1,000 ×
  // (1 − 60 × 5/9%) = 700. Survivor with no own benefit:
  //  - at survivor FRA: base PIA 1,000, capped at max(700, 825) = 825;
  //  - at 60 (71.5%): 1,000 × 0.715 = 715, below the 825 cap → 715.
  // Worker claimed at 66 (FRA 67): benefit 1,000 × (1 − 12 × 5/9%) = 933.33 > 825 → cap is 933.33.
  // Worker claimed at 67 (FRA) or 70: no reduction, so no limit; DRCs pass through (1,240).
  it.each([
    [700, 0, 67, 67, 62, 825],
    [700, 0, 67, 60, 62, 715],
    [1000 * (1 - 12 * (5 / 9) / 100), 0, 67, 67, 66, 1000 * (1 - 12 * (5 / 9) / 100)],
    [1000, 0, 67, 67, 67, 1000],
    [1240, 0, 67, 67, 70, 1240],
    [700, 800, 67, 67, 62, 825],
    [700, 900, 67, 67, 62, 900],
  ])('RIB-LIM: deceased benefit %f, survivor own %f, survivor FRA %f claim %f, deceased claimed %f → %f', (d, own, fra, age, dClaim, exp) => {
    expect(survivorSSBenefit(d, own, fra, age, { claimAge: dClaim, fra: 67 })).toBeCloseTo(exp, 2);
  });
});
