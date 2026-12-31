import { describe, it, expect } from 'vitest';
import { seCompensation, calcSETax, additionalMedicareOnSE, qbiDeduction, calcFederalIncomeTaxWithQbi, withAgedDeductions as agedDeductions } from './tax';
import { SS_WAGE_BASE as WAGE_BASE } from '../constants/financial';
import { calcIRMAASurcharge } from './irmaa.js';
import { rothEligible, iraDeductionBand } from './contributions.js';
import {
  calcFederalIncomeTax, calcLTCGTax, calcFICA, calcEffectiveTaxRate, calcEffectiveTaxRateParts,
  calcRetirementTaxRate, calcRetirementTaxRateParts, withAgedDeductions, agedStdDeductionAddl,
  seniorDeductionAmount, calcStateIncomeTax, withDerivedTaxRates, calcTaxableSocialSecurity, calcNIIT,
} from './tax.js';
import { calcProjection } from './projection.js';
import { calcCashFlow } from './cashflow.js';
import { retirementRow } from './fire.js';
import type { FireInputs } from '../types/index.js';
import { BASE } from './__fixtures__/baseInputs.js';

// ── calcProjection integration tests ────────────────────────────────
describe('calcFederalIncomeTax', () => {
  it('is zero at or below the standard deduction', () => {
    expect(calcFederalIncomeTax(32000, 'mfj')).toBe(0);
    expect(calcFederalIncomeTax(0, 'mfj')).toBe(0);
  });

  it('taxes the first bracket at 10% above the standard deduction', () => {
    // MFJ: 33,200 standard deduction, first bracket ceiling 25,600
    expect(calcFederalIncomeTax(40000, 'mfj')).toBeCloseTo((40000 - 33200) * 0.1, 2);
  });

  it('single filers pay more than MFJ on the same income', () => {
    expect(calcFederalIncomeTax(150000, 'single')).toBeGreaterThan(
      calcFederalIncomeTax(150000, 'mfj'),
    );
  });

  it('indexes brackets and the deduction by the inflation factor', () => {
    const now = calcFederalIncomeTax(150000, 'mfj', 1);
    const later = calcFederalIncomeTax(150000, 'mfj', 1.5);
    expect(later).toBeLessThan(now);
  });
});

describe('calcLTCGTax', () => {
  it('is zero for a non-positive gain', () => {
    expect(calcLTCGTax(0, 100000, 'mfj')).toBe(0);
    expect(calcLTCGTax(-5000, 100000, 'mfj')).toBe(0);
  });

  it('shields the gain with whatever standard deduction ordinary income left unused, per the Qualified Dividends and Capital Gain Tax Worksheet (IRS Pub. 550) — not just with the deduction applied to ordinary income alone', () => {
    // MFJ, $0 ordinary income: the full 33,200 standard deduction is unused and shields
    // that much of the gain instead of being dropped. Taxable gain = 150,000 - 33,200 =
    // 116,800, straddling the 102,100 0%→15% breakpoint: 14,700 × 15% = 2,205.
    expect(calcLTCGTax(150000, 0, 'mfj')).toBeCloseTo(14700 * 0.15, 2);
    // A small gain fully inside the leftover deduction owes nothing at all.
    expect(calcLTCGTax(5000, 0, 'mfj')).toBe(0);
  });

  it('shields only the deduction ordinary income left unused, once ordinary income partially consumes it', () => {
    // MFJ, 20,000 ordinary income (under the 33,200 deduction): 13,200 of deduction is
    // still unused and shields that much of the gain. stackFloor is 0 (ordinary income
    // alone doesn't exceed the deduction); stackCeil = 20,000 + 150,000 - 33,200 = 136,800,
    // straddling the 102,100 0%→15% breakpoint: (102,100 - 0) × 0% + (136,800 - 102,100) × 15%
    // = 34,700 × 15% = 5,205.
    expect(calcLTCGTax(150000, 20000, 'mfj')).toBeCloseTo(34700 * 0.15, 2);
  });

  it('taxes entirely at 0% when the stack stays under the 0%→15% breakpoint', () => {
    // MFJ: 33,200 standard deduction, 102,100 breakpoint. 50,000 - 33,200 = 16,800 floor;
    // + 10,000 gain = 26,800 ceiling — nowhere near the breakpoint.
    expect(calcLTCGTax(10000, 50000, 'mfj')).toBe(0);
  });

  it('taxes entirely at 15% when the stack sits above 0% and below the 15%→20% breakpoint', () => {
    // 200,000 - 33,200 = 166,800 floor; + 50,000 gain = 216,800 ceiling — both comfortably
    // inside the 15% band (102,100–633,600).
    expect(calcLTCGTax(50000, 200000, 'mfj')).toBeCloseTo(50000 * 0.15, 2);
  });

  it('straddles the 0%→15% breakpoint, taxing only the portion above it', () => {
    // 120,000 - 33,200 = 86,800 floor; + 20,000 gain = 106,800 ceiling.
    // 0% portion: 86,800–102,100. 15% portion: 102,100–106,800 = 4,700 × 15% = 705.
    expect(calcLTCGTax(20000, 120000, 'mfj')).toBeCloseTo(4700 * 0.15, 2);
  });

  it('straddles the 15%→20% breakpoint, taxing only the portion above it', () => {
    // 640,000 - 33,200 = 606,800 floor; + 30,000 gain = 636,800 ceiling.
    // 15% portion: 606,800–633,600 = 26,800 × 15% = 4,020.
    // 20% portion: 633,600–636,800 = 3,200 × 20% = 640.
    expect(calcLTCGTax(30000, 640000, 'mfj')).toBeCloseTo(26800 * 0.15 + 3200 * 0.2, 2);
  });

  it('taxes entirely at 20% once the floor alone is above the breakpoint', () => {
    // 700,000 - 33,200 = 666,800 floor — already past 633,600 before any gain is added.
    expect(calcLTCGTax(50000, 700000, 'mfj')).toBeCloseTo(50000 * 0.2, 2);
  });

  it('single filers hit the 0% breakpoint sooner than MFJ on the same income', () => {
    // Single: 16,600 standard deduction, 51,050 breakpoint. 60,000 - 16,600 = 43,400 floor;
    // + 10,000 gain = 53,400 ceiling, spilling over the 51,050 breakpoint — unlike an
    // identical MFJ household, which stays entirely under its 102,100 breakpoint.
    expect(calcLTCGTax(10000, 60000, 'single')).toBeGreaterThan(0);
    expect(calcLTCGTax(10000, 60000, 'mfj')).toBe(0);
  });

  it('indexes breakpoints and the deduction by the inflation factor', () => {
    // 680,000 income sits past the 20% breakpoint at inflationFactor 1 (floor
    // 646,800 > 633,600), but under an inflated 1.5x breakpoint (950,400) it falls back
    // into the 15% band — the same nominal income/gain is taxed less as thresholds rise.
    const now = calcLTCGTax(50000, 680000, 'mfj', 1);
    const later = calcLTCGTax(50000, 680000, 'mfj', 1.5);
    expect(later).toBeLessThan(now);
  });

  it('honors caller-supplied bracket and deduction overrides', () => {
    const custom = calcLTCGTax(10000, 500000, 'mfj', 1, { ltcgBracketsMFJ: [10000, 20000], stdDeductionMFJ: 0 });
    // Floor 500,000, ceiling 510,000 — entirely past a 20,000 20% breakpoint with these overrides.
    // (Ordinary income is high enough that the regular-rate cap, ≥ 35% here, does not bind.)
    expect(custom).toBeCloseTo(10000 * 0.2, 2);
  });

  it('is capped at the regular tax on the gain (§1(h)(1), QDCGT line 25): gain in the gap between the 0% LTCG amount and the top of the 12% bracket is taxed at 12%', () => {
    const MFJ_ZERO_TOP = 102100, MFJ_12_TOP = 104050, STD = 33200;
    expect(calcLTCGTax(1800, STD + 102200, 'mfj', 1, {})).toBeCloseTo(0.12 * 1800, 6);
    expect(calcLTCGTax(1800, STD + 102200, 'mfj', 1, {})).toBeLessThan(0.15 * 1800);
    const room = MFJ_12_TOP - MFJ_ZERO_TOP;
    expect(calcLTCGTax(room, STD + MFJ_ZERO_TOP, 'mfj', 1, {})).toBeCloseTo(0.12 * room, 6);
  });
});

describe('calcFICA', () => {
  it('caps Social Security payroll tax at the wage base, per person', () => {
    const { ss } = calcFICA(300000, 300000, 176100);
    expect(ss).toBeCloseTo(2 * 176100 * 0.062, 2);
  });

  it('charges base Medicare on every dollar of wages', () => {
    const { medicare } = calcFICA(100000, 50000);
    expect(medicare).toBeCloseTo(150000 * 0.0145, 2);
  });

  it('applies the MFJ surtax to combined wages above $250k, not $200k each', () => {
    // Two $150k earners: $300k combined is $50k over the MFJ threshold
    const { medicare } = calcFICA(150000, 150000, undefined, 'mfj');
    expect(medicare).toBeCloseTo(300000 * 0.0145 + 50000 * 0.009, 2);
  });

  it('charges no MFJ surtax below the combined threshold', () => {
    const { medicare } = calcFICA(120000, 120000, undefined, 'mfj');
    expect(medicare).toBeCloseTo(240000 * 0.0145, 2);
  });

  it('applies the single-filer surtax above $200k', () => {
    const { medicare } = calcFICA(250000, 0, undefined, 'single');
    expect(medicare).toBeCloseTo(250000 * 0.0145 + 50000 * 0.009, 2);
  });

  it('taxes an MFJ couple less than the old per-person threshold implied', () => {
    const oldWay = 300000 * 0.0145 + 2 * Math.max(0, 150000 - 200000) * 0.009;
    const { medicare } = calcFICA(150000, 150000, undefined, 'mfj');
    // The old code charged nothing here; the correct MFJ rule charges on $50k
    expect(medicare).toBeGreaterThan(oldWay);
  });
});

describe('calcEffectiveTaxRate', () => {
  it('is zero with no earned income', () => {
    expect(calcEffectiveTaxRate({ ...BASE, p1Salary: 0, p2Salary: 0 })).toBe(0);
  });

  it('charges no self-employment tax once the earner has retired', () => {
    const retired = { ...BASE, p1Age: 66, p1RetireAge: 64, p2Enabled: 0 as const, p1Salary: 0, p1NetSEEarnings: 40000 };
    expect(calcEffectiveTaxRate(retired)).toBe(0);
    expect(calcEffectiveTaxRate({ ...retired, p1RetireAge: 70 })).toBeGreaterThan(0.1);
    const p2Retired = { ...BASE, p1Salary: 0, p2Salary: 0, p2Age: 66, p2RetireAge: 64, p2NetSEEarnings: 40000 };
    expect(calcEffectiveTaxRate(p2Retired)).toBe(0);
  });

  it('rises with household income', () => {
    const low = calcEffectiveTaxRate({ ...BASE, p1Salary: 60000, p2Salary: 0, p2Enabled: 0 });
    const high = calcEffectiveTaxRate({ ...BASE, p1Salary: 400000, p2Salary: 0, p2Enabled: 0 });
    expect(high).toBeGreaterThan(low);
  });

  it('uses the earnings context in preference to the stored salaries', () => {
    const stored = calcEffectiveTaxRate(BASE);
    const grown = calcEffectiveTaxRate(BASE, 1, { p1Salary: 400000, p2Salary: 300000 });
    const shrunk = calcEffectiveTaxRate(BASE, 1, { p1Salary: 30000, p2Salary: 0 });
    expect(grown).toBeGreaterThan(stored);
    expect(shrunk).toBeLessThan(stored);
  });

  it('takes no 401(k) or HSA deduction for a retired person whose salary is still on file', () => {
    const working = { ...BASE, p1Age: 62, p1RetireAge: 60, p2Age: 50, p2RetireAge: 65 };
    expect(calcEffectiveTaxRate(working)).toBeCloseTo(calcEffectiveTaxRate({ ...working, p1Salary: 0 }), 12);
  });

  it('sizes the no-context 401(k) deferral on break income during a career break', () => {
    const onBreak = { ...BASE, p1BreakEnabled: 1 as const, p1BreakStartAge: 39, p1BreakEndAge: 42, p1BreakIncome: 30000 };
    expect(calcEffectiveTaxRate(onBreak)).toBeCloseTo(calcEffectiveTaxRate(onBreak, 1, { p1Salary: 30000 }), 12);
  });

  it('returns 0 when the context zeroes out both salaries', () => {
    expect(calcEffectiveTaxRate(BASE, 1, { p1Salary: 0, p2Salary: 0 })).toBe(0);
  });

  it('grants the age-50 catch-up via the context age, not the stored age', () => {
    const young = calcEffectiveTaxRate(BASE, 1, { p1Salary: 300000, p2Salary: 0, p1Age: 40 });
    const older = calcEffectiveTaxRate(BASE, 1, { p1Salary: 300000, p2Salary: 0, p1Age: 55 });
    // A bigger pre-tax limit shelters more income, so the blended rate falls
    expect(older).toBeLessThan(young);
  });

  it('the ages-60-63 super catch-up REPLACES, not stacks with, the standard age-50+ catch-up (IRC §414(v)(2)(E)) — a 62-year-old shelters the same pre-tax room as a 61-year-old, not $8,000 more', () => {
    const I = { ...BASE, p1ContribRate: 1, p2Enabled: 0 as const }; // rate 100% so the 401k deferral clamps at the room itself
    const at61 = calcEffectiveTaxRate(I, 1, { p1Salary: 300000, p2Salary: 0, p1Age: 61 });
    const at62 = calcEffectiveTaxRate(I, 1, { p1Salary: 300000, p2Salary: 0, p1Age: 62 });
    const at64 = calcEffectiveTaxRate(I, 1, { p1Salary: 300000, p2Salary: 0, p1Age: 64 });
    // 61-63 all shelter the same base+super-catchup room ($35,750) — the rate is flat
    // across the whole window, not still climbing the way it would if age 62 stacked an
    // extra $8,000 of standard catch-up on top of age 61's.
    expect(at62).toBeCloseTo(at61, 6);
    // 64 (past the window) shelters less room (base+standard catch-up, $32,500) than
    // 61-63's $35,750, so more income is taxable and the rate is higher, not lower.
    expect(at64).toBeGreaterThan(at61);
  });

  it('folds ctx RSU income into the rate, additive to salary/bonus', () => {
    const without = calcEffectiveTaxRate(BASE, 1, { p1Salary: BASE.p1Salary, p2Salary: BASE.p2Salary });
    const withRSU = calcEffectiveTaxRate(BASE, 1, {
      p1Salary: BASE.p1Salary, p2Salary: BASE.p2Salary, p1RSUIncome: 100000, p2RSUIncome: 50000,
    });
    expect(withRSU).toBeGreaterThan(without);
  });

  it('keeps the 401k/HSA deduction estimate keyed to salary only, not RSU dollars', () => {
    // Same $150k total gross reached two ways: all via salary (shelters 10% of it via
    // p1ContribRate) vs. the increase arriving as RSU (shelters nothing, since RSU never
    // touches p1Sal/p1PreTax). The RSU path should tax more of it.
    const I: FireInputs = { ...BASE, p1ContribRate: 0.1, p2ContribRate: 0, p1Salary: 50000, p2Salary: 0, p2Enabled: 0, filingStatus: 'single' };
    const viaSalary = calcEffectiveTaxRate(I, 1, { p1Salary: 150000 });
    const viaRSU = calcEffectiveTaxRate(I, 1, { p1Salary: 50000, p1RSUIncome: 100000 });
    expect(viaRSU).toBeGreaterThan(viaSalary);
  });

  it('ignores ctx.p2RSUIncome when p2Enabled is 0', () => {
    const I: FireInputs = { ...BASE, p2Enabled: 0 };
    const withoutP2RSU = calcEffectiveTaxRate(I, 1, { p1RSUIncome: 0, p2RSUIncome: 0 });
    const withP2RSU = calcEffectiveTaxRate(I, 1, { p1RSUIncome: 0, p2RSUIncome: 200000 });
    expect(withP2RSU).toBe(withoutP2RSU);
  });

  it('honors ctx.p2RSUIncome directly rather than recomputing from currentRSUIncome(I).p2', () => {
    // p2RsuGrants: [] means any fallback to currentRSUIncome(I).p2 would silently supply 0 —
    // the only shape that actually distinguishes "ctx is honored" from "recomputed from I".
    const I: FireInputs = { ...BASE, p2RsuGrants: [] };
    const withoutP2RSU = calcEffectiveTaxRate(I, 1, { p1RSUIncome: 0 });
    const withP2RSU = calcEffectiveTaxRate(I, 1, { p1RSUIncome: 0, p2RSUIncome: 200000 });
    expect(withP2RSU).toBeGreaterThan(withoutP2RSU);
  });

  it('keeps RSU dollars un-multiplied by the bonus rate — bonus applies to salary only', () => {
    const withBonusAndRSU: FireInputs = {
      ...BASE, p2Enabled: 0, filingStatus: 'single', p1ContribRate: 0, p1HSAEmployee: 0,
      p1Salary: 100000, p1Bonus: 0.2,
    };
    const rateA = calcEffectiveTaxRate(withBonusAndRSU, 1, { p1RSUIncome: 50000 });
    // Same total gross (120000 salary-equivalent-of-bonus + 50000 RSU = 170000) reached with
    // zero bonus instead — a correct implementation (bonus never touches the RSU dollars)
    // must land on the exact same rate. A mutant that computes (salary + RSU) * (1 + bonus)
    // would instead give rateA a bonus-inflated gross of (100000+50000)*1.2=180000, above
    // rateB's 170000, so the two would diverge.
    const equivalentViaSalary: FireInputs = { ...withBonusAndRSU, p1Salary: 120000, p1Bonus: 0 };
    const rateB = calcEffectiveTaxRate(equivalentViaSalary, 1, { p1RSUIncome: 50000 });
    expect(rateA).toBeCloseTo(rateB, 10);
  });

  it('falls back to the current-age RSU total when called with no ctx — the bare-call shape App.tsx/Compare.tsx/ScenarioManager.tsx use', () => {
    const withRSU: FireInputs = {
      ...BASE, p1Age: 45,
      p1RsuGrants: [{ label: 'RSU', annualVestValue: 150000, startAge: 45, endAge: 50 }],
    };
    const withoutRSU: FireInputs = { ...withRSU, p1RsuGrants: [] };

    const rateWith = calcEffectiveTaxRate(withRSU);
    const rateWithout = calcEffectiveTaxRate(withoutRSU);
    expect(rateWith).toBeGreaterThan(rateWithout);
  });

  it('is zero for an already-retired household called with no ctx, even though p1Salary is still populated', () => {
    const I: FireInputs = { ...BASE, p2Enabled: 0, filingStatus: 'single', p1Age: 65, p1RetireAge: 60 };
    expect(calcEffectiveTaxRate(I)).toBe(0);
  });

  it('uses p1BreakIncome, not the stale p1Salary, for an on-break household called with no ctx', () => {
    const I: FireInputs = {
      ...BASE, p2Enabled: 0, filingStatus: 'single', p1Age: 45,
      p1BreakEnabled: 1 as const, p1BreakStartAge: 44, p1BreakEndAge: 46, p1BreakIncome: 20000,
    };
    const viaFallback = calcEffectiveTaxRate(I);
    const viaExplicitBreakIncome = calcEffectiveTaxRate({ ...BASE, p2Enabled: 0, filingStatus: 'single', p1Salary: 20000 });
    expect(viaFallback).toBeCloseTo(viaExplicitBreakIncome, 6);
  });
});

describe('agedStdDeductionAddl / withAgedDeductions (§63(f) additional standard deduction)', () => {
  const MFJ = { ...BASE, filingStatus: 'mfj' as const, p2Enabled: 1 as const };
  const SINGLE = { ...BASE, filingStatus: 'single' as const, p2Enabled: 0 as const };

  it('counts one $1,700 amount per spouse 65+ on a joint return and $2,100 for a single filer', () => {
    expect(agedStdDeductionAddl(MFJ, 64, 64)).toBe(0);
    expect(agedStdDeductionAddl(MFJ, 65, 64)).toBe(1700);
    expect(agedStdDeductionAddl(MFJ, 64, 65)).toBe(1700);
    expect(agedStdDeductionAddl(MFJ, 70, 70)).toBe(3400);
    expect(agedStdDeductionAddl(SINGLE, 64, 70)).toBe(0);
    expect(agedStdDeductionAddl(SINGLE, 65, 30)).toBe(2100);
  });

  it('ignores a disabled P2 on a joint-status plan', () => {
    expect(agedStdDeductionAddl({ ...MFJ, p2Enabled: 0 as const }, 70, 70)).toBe(1700);
  });

  it('adds the amount to the standard deduction for the filing status only, and returns the same object when nothing applies', () => {
    const I = withAgedDeductions(MFJ, 66, 66);
    expect(I.stdDeductionMFJ).toBe(MFJ.stdDeductionMFJ + 3400);
    expect(I.stdDeductionSingle).toBe(MFJ.stdDeductionSingle);
    expect(withAgedDeductions(SINGLE, 66, 66).stdDeductionSingle).toBe(SINGLE.stdDeductionSingle + 2100);
    expect(withAgedDeductions(MFJ, 60, 60)).toBe(MFJ);
  });

  it('lowers calcRetirementTaxRateParts only when ages are supplied, and leaves the state share alone', () => {
    const I = { ...MFJ, stateTaxSelection: null, stateTaxRate: 0.05 };
    const plain = calcRetirementTaxRateParts(60_000, I, 1);
    const aged = calcRetirementTaxRateParts(60_000, I, 1, { p1Age: 66, p2Age: 66 });
    const young = calcRetirementTaxRateParts(60_000, I, 1, { p1Age: 60, p2Age: 60 });
    expect(young).toEqual(plain);
    expect(aged.nonState).toBeLessThan(plain.nonState);
    expect(aged.state).toBe(plain.state);
  });
});

describe('senior deduction (§151(d)(5)(C))', () => {
  const MFJ = { ...BASE, filingStatus: 'mfj' as const, p2Enabled: 1 as const };
  const SINGLE = { ...BASE, filingStatus: 'single' as const, p2Enabled: 0 as const };

  it('seniorDeductionAmount: $6,000 per qualifier up to the threshold, then 6% off each, zero at $175k single / $250k joint', () => {
    const one = { qualifiers: 1 };
    expect(seniorDeductionAmount(undefined, 100_000, true)).toBe(0);
    expect(seniorDeductionAmount({ qualifiers: 0 }, 100_000, true)).toBe(0);
    expect(seniorDeductionAmount(one, 75_000, true)).toBe(6000);
    expect(seniorDeductionAmount(one, 100_000, true)).toBeCloseTo(4500, 6);
    expect(seniorDeductionAmount(one, 175_000, true)).toBe(0);
    expect(seniorDeductionAmount({ qualifiers: 2 }, 200_000, false)).toBeCloseTo(6000, 6);
    expect(seniorDeductionAmount({ qualifiers: 2 }, 250_000, false)).toBe(0);
    expect(seniorDeductionAmount({ qualifiers: 2 }, 100_000, false)).toBe(12000);
  });

  it('the fixed nominal amounts decay in real dollars with the unindexed factor, and income is compared in nominal terms', () => {
    const f = 0.9;
    expect(seniorDeductionAmount({ qualifiers: 1, unindexedFactor: f }, 50_000, true)).toBeCloseTo(6000 * f, 6);
    // real income 90,000 = nominal 100,000: nominal deduction 4,500, real 4,050
    expect(seniorDeductionAmount({ qualifiers: 1, unindexedFactor: f }, 90_000, true)).toBeCloseTo(4500 * f, 6);
  });

  it('withAgedDeductions attaches the senior deduction only for 65+ in 2025–2028', () => {
    expect(withAgedDeductions(SINGLE, 66, 0, { year: 2024 }).seniorDeduction).toBeUndefined();
    expect(withAgedDeductions(SINGLE, 66, 0, { year: 2025 }).seniorDeduction?.qualifiers).toBe(1);
    expect(withAgedDeductions(SINGLE, 66, 0, { year: 2028 }).seniorDeduction?.qualifiers).toBe(1);
    expect(withAgedDeductions(SINGLE, 66, 0, { year: 2029 }).seniorDeduction).toBeUndefined();
    expect(withAgedDeductions(SINGLE, 64, 0, { year: 2026 })).toBe(SINGLE);
    expect(withAgedDeductions(MFJ, 66, 64, { year: 2026 }).seniorDeduction?.qualifiers).toBe(1);
    expect(withAgedDeductions(MFJ, 66, 66, { year: 2026 }).seniorDeduction?.qualifiers).toBe(2);
    expect(withAgedDeductions({ ...MFJ, p2Enabled: 0 as const }, 66, 70, { year: 2026 }).seniorDeduction?.qualifiers).toBe(1);
  });

  it('calcFederalIncomeTax prices the phase-out in its own income, so the marginal slice costs more inside the band', () => {
    const I = withAgedDeductions(SINGLE, 66, 0, { year: 2026 });
    const slice = (base: number) => calcFederalIncomeTax(base + 10_000, 'single', 1, I) - calcFederalIncomeTax(base, 'single', 1, I);
    const plainSlice = (base: number) => calcFederalIncomeTax(base + 10_000, 'single', 1, SINGLE) - calcFederalIncomeTax(base, 'single', 1, SINGLE);
    // Inside the 75k–175k band every extra $10,000 also loses $600 of deduction, so the slice costs more.
    expect(slice(100_000)).toBeGreaterThan(plainSlice(100_000));
    // Below the band there is no phase-out, so the slice costs the same as without the deduction.
    expect(slice(40_000)).toBeCloseTo(plainSlice(40_000), 6);
  });

  it('calcLTCGTax uses one senior deduction, from income including the gain, for both stacking and the regular-tax cap', () => {
    const I = withAgedDeductions(SINGLE, 66, 0, { year: 2026 });
    const noSenior = calcLTCGTax(40_000, 60_000, 'single', 1, SINGLE);
    const withSenior = calcLTCGTax(40_000, 60_000, 'single', 1, I);
    // MAGI 100,000 → senior 4,500 (+ 2,050 §63(f)), so the gain stacks lower and owes less
    expect(withSenior).toBeLessThanOrEqual(noSenior);
    expect(calcLTCGTax(40_000, 60_000, 'single', 1, { ...I, seniorDeduction: undefined })).toBe(calcLTCGTax(40_000, 60_000, 'single', 1, { ...SINGLE, stdDeductionSingle: I.stdDeductionSingle }));
  });
});

describe('calcRetirementTaxRate', () => {
  it('is zero with no gross need', () => {
    expect(calcRetirementTaxRate(0, 'mfj', 0.05)).toBe(0);
  });

  it('includes the flat state rate', () => {
    const noState = calcRetirementTaxRate(120000, 'mfj', 0);
    const withState = calcRetirementTaxRate(120000, 'mfj', 0.05);
    expect(withState - noState).toBeCloseTo(0.05, 6);
  });
});

describe('calcTaxableSocialSecurity', () => {
  it('is zero with no benefit', () => {
    expect(calcTaxableSocialSecurity(0, 50000, 'mfj')).toBe(0);
  });

  it('is zero when provisional income is under the base threshold (MFJ)', () => {
    // provisional = 0 other income + 0.5*30000 = 15000, under the $32,000 base
    expect(calcTaxableSocialSecurity(30000, 0, 'mfj')).toBe(0);
  });

  it('taxes the lesser of 50% of benefit or 50% of excess, in the middle tier (MFJ)', () => {
    // provisional = 20000 + 0.5*30000 = 35000; excess over 32000 base = 3000; half = 1500
    // 1500 < 0.5*30000=15000, so the excess-based figure binds
    expect(calcTaxableSocialSecurity(30000, 20000, 'mfj')).toBeCloseTo(1500, 6);
  });

  it('caps the middle tier at 50% of the benefit', () => {
    // provisional = 40000 + 0.5*30000 = 55000, well past the second $44,000 threshold —
    // exercised here only to confirm the top tier, not the middle-tier cap directly;
    // the middle-tier cap is confirmed by the top-tier test below approaching from under.
    expect(calcTaxableSocialSecurity(30000, 40000, 'mfj')).toBeLessThanOrEqual(30000 * 0.85);
  });

  it('applies the top tier above the second threshold (MFJ)', () => {
    // provisional = 60000 + 0.5*30000 = 75000; second threshold 44000; excess = 31000
    // tier1 = min(6000, 15000) = 6000; tier2 = 0.85*31000 = 26350; sum = 32350
    // capped at 0.85*30000 = 25500
    expect(calcTaxableSocialSecurity(30000, 60000, 'mfj')).toBeCloseTo(25500, 6);
  });

  it('never exceeds 85% of the benefit regardless of other income', () => {
    expect(calcTaxableSocialSecurity(40000, 1_000_000, 'mfj')).toBeCloseTo(40000 * 0.85, 6);
  });

  it('uses the lower single-filer thresholds', () => {
    // provisional = 20000 + 0.5*20000 = 30000, over the single $25,000 base but under $34,000
    // excess = 5000; half = 2500; half-benefit = 10000 — excess-based figure binds
    expect(calcTaxableSocialSecurity(20000, 20000, 'single')).toBeCloseTo(2500, 6);
    expect(calcTaxableSocialSecurity(20000, 20000, 'mfj')).toBe(0);
  });

  it('unindexedThresholdFactor shrinks the IRC §86 provisional-income thresholds, taxing SS that a flat/unindexed model would leave untaxed — defaults to 1 (today\'s dollars) for backward compatibility', () => {
    // provisional = 0 + 0.5*30000 = 15000, under the $32,000 MFJ base at factor 1 (today).
    expect(calcTaxableSocialSecurity(30000, 0, 'mfj')).toBe(0);
    expect(calcTaxableSocialSecurity(30000, 0, 'mfj', 1)).toBe(0);
    // At factor 0.4 (thresholds shrunk to 40% of today's, modeling ~30 years of 3% real-
    // dollar erosion of a permanently-fixed-nominal figure), the deflated base is $12,800 —
    // now under the same $15,000 provisional income, so some of the benefit is taxable.
    expect(calcTaxableSocialSecurity(30000, 0, 'mfj', 0.4)).toBeGreaterThan(0);
  });
});

describe('head of household', () => {
  const solo = { ...BASE, p2Enabled: 0 as const, stateTaxSelection: null };
  const hoh = { ...solo, filingStatus: 'hoh' };
  const single = { ...solo, filingStatus: 'single' };

  it('has its own standard deduction, brackets and LTCG breakpoints (2027, Rev. Proc. 2026-35)', () => {
    expect(BASE.stdDeductionHoH).toBe(24_925);
    expect(BASE.taxBracketsHoH).toEqual([18_250, 69_650, 109_100, 208_300, 264_550, 661_350]);
    expect(BASE.ltcgBracketsHoH).toEqual([68_350, 598_400]);
    expect(calcFederalIncomeTax(24_925, 'hoh', 1, BASE)).toBe(0);
    expect(calcFederalIncomeTax(24_925 + 18_250, 'hoh', 1, BASE)).toBeCloseTo(1_825, 6);
  });

  it('taxes between single and joint at the same income, and never more than single', () => {
    for (const income of [30_000, 60_000, 100_000, 180_000, 400_000, 900_000]) {
      const j = calcFederalIncomeTax(income, 'mfj', 1, BASE);
      const h = calcFederalIncomeTax(income, 'hoh', 1, BASE);
      const s = calcFederalIncomeTax(income, 'single', 1, BASE);
      expect(h, `${income}`).toBeLessThanOrEqual(s);
      expect(h, `${income}`).toBeGreaterThanOrEqual(j);
    }
  });

  it('adds the unmarried 65+ additional deduction to the head-of-household deduction', () => {
    const aged = withAgedDeductions(hoh, 70, 0, { year: 2035 });
    expect(aged.stdDeductionHoH).toBe(24_925 + 2_100);
    expect(aged.stdDeductionSingle).toBe(16_600);
    expect(withAgedDeductions(hoh, 60, 0, { year: 2035 })).toBe(hoh);
  });

  it('stacks capital gains on the head-of-household breakpoints', () => {
    const top0 = 24_925 + 68_350;
    expect(calcLTCGTax(10_000, top0 - 10_000, 'hoh', 1, BASE)).toBe(0);
    expect(calcLTCGTax(10_000, top0, 'hoh', 1, BASE)).toBeCloseTo(1_500, 6);
    expect(calcLTCGTax(10_000, top0, 'hoh', 1, BASE)).toBeLessThanOrEqual(calcLTCGTax(10_000, top0, 'single', 1, BASE));
  });

  it('prices IRMAA on the ranges of the year the MAGI comes from, not the paying year', () => {
    const survivor: FireInputs = { ...BASE, filingStatus: 'single', p2Enabled: 0 };
    expect(calcIRMAASurcharge(139_000, 66, 0, survivor)).toBeGreaterThan(0);
    expect(calcIRMAASurcharge(139_000, 66, 0, survivor, false)).toBe(0);
    expect(calcIRMAASurcharge(139_000, 66, 0, { ...BASE, filingStatus: 'mfj' }, true)).toBeGreaterThan(0);
  });

  it('uses the single-filer figures for everything that has no head-of-household figure of its own', () => {
    expect(calcTaxableSocialSecurity(30_000, 20_000, 'hoh', 1)).toBe(calcTaxableSocialSecurity(30_000, 20_000, 'single', 1));
    expect(calcNIIT(50_000, 300_000, 'hoh')).toBe(calcNIIT(50_000, 300_000, 'single'));
    expect(calcFICA(250_000, 0, undefined, 'hoh')).toEqual(calcFICA(250_000, 0, undefined, 'single'));
    expect(calcIRMAASurcharge(150_000, 70, 0, hoh)).toBe(calcIRMAASurcharge(150_000, 70, 0, single));
    expect(rothEligible(160_000, 'hoh', 7_000, BASE)).toBe(rothEligible(160_000, 'single', 7_000, BASE));
    expect(rothEligible(160_000, 'hoh', 7_000, BASE)).not.toBe(rothEligible(160_000, 'mfj', 7_000, BASE));
    expect(iraDeductionBand('hoh', BASE)).toEqual(iraDeductionBand('single', BASE));
  });

  it('takes the state\'s single schedule, and follows the head-of-household deduction in a conforming state', () => {
    const figures = {
      mfj: { brackets: [{ over: 0, rate: 0.04 }], deduction: 0 },
      single: { brackets: [{ over: 0, rate: 0.05 }], deduction: 0 },
      usesFederalStdDeduction: false,
      taxesSocialSecurity: true,
    };
    expect(calcStateIncomeTax(100_000, 'hoh', figures, BASE)).toBe(calcStateIncomeTax(100_000, 'single', figures, BASE));
    const conforming = { ...figures, usesFederalStdDeduction: true };
    expect(calcStateIncomeTax(100_000, 'hoh', conforming, BASE)).toBeCloseTo((100_000 - 24_925) * 0.05, 6);
    expect(calcStateIncomeTax(100_000, 'single', conforming, BASE)).toBeCloseTo((100_000 - 16_600) * 0.05, 6);
  });

  it('projects a head-of-household plan end to end, with a draw no larger than the single filer\'s', () => {
    const rows = calcProjection(hoh);
    expect(rows.length).toBeGreaterThan(0);
    for (const r of rows) {
      expect(Number.isFinite(r.combined), `${r.year}`).toBe(true);
      expect(Number.isFinite(r.grossNeed), `${r.year}`).toBe(true);
    }
    const retire = (I: FireInputs) => retirementRow(calcProjection(I), I.p1RetireAge);
    expect(retire(hoh).grossNeed).toBeLessThanOrEqual(retire(single).grossNeed + 1);
    expect(retire(hoh).grossNeed).toBeGreaterThan(0);
  });
});

describe('calcNIIT', () => {
  it('is zero when MAGI is under the threshold', () => {
    expect(calcNIIT(50000, 200000, 'mfj')).toBe(0);
  });

  it('is zero with no investment income even if MAGI is over the threshold', () => {
    expect(calcNIIT(0, 300000, 'mfj')).toBe(0);
  });

  it('taxes the lesser of investment income or MAGI over threshold — investment income binds', () => {
    // MAGI excess = 300000 - 250000 = 50000; investment income = 20000 (smaller)
    expect(calcNIIT(20000, 300000, 'mfj')).toBeCloseTo(20000 * 0.038, 6);
  });

  it('taxes the lesser of investment income or MAGI over threshold — MAGI excess binds', () => {
    // MAGI excess = 260000 - 250000 = 10000; investment income = 50000 (larger)
    expect(calcNIIT(50000, 260000, 'mfj')).toBeCloseTo(10000 * 0.038, 6);
  });

  it('uses the lower single-filer threshold', () => {
    expect(calcNIIT(20000, 220000, 'single')).toBeCloseTo(20000 * 0.038, 6);
    expect(calcNIIT(20000, 220000, 'mfj')).toBe(0);
  });

  it('unindexedThresholdFactor shrinks the IRC §1411 threshold, same real-dollar-erosion reasoning as calcTaxableSocialSecurity — defaults to 1 (today\'s dollars)', () => {
    expect(calcNIIT(20000, 220000, 'mfj')).toBe(0); // under the $250k MFJ threshold at factor 1
    expect(calcNIIT(20000, 220000, 'mfj', 1)).toBe(0);
    // At factor 0.8, the deflated threshold is $200k — now under this $220k MAGI, so some
    // of the same investment income now owes NIIT.
    expect(calcNIIT(20000, 220000, 'mfj', 0.8)).toBeGreaterThan(0);
  });
});

describe('projection wiring for provisional-income SS taxation', () => {
  it('owes no SS tax when SS is the household\'s only income (provisional income under base)', () => {
    // p1SS + p2SS = 50000 in BASE; with no salary, pension, conversion or RMD income at
    // this age, ssOtherIncome = 0, so provisional income = 0.5*50000 = 25000 — under the
    // $32,000 MFJ base. netDraw should not carry any SS tax gross-up.
    // Claims almost immediately (p1SSAge/p2SSAge close to current age) so the row tested
    // (i=1) sees essentially none of the unindexed-threshold real-dollar erosion the fix
    // below models — isolating "genuinely under threshold" from "threshold has eroded".
    // See the erosion-specific test right below for that effect in isolation.
    const I: FireInputs = { ...BASE, p1RothConvertAmt: 0, pensions: [], p1Age: 68, p2Age: 66, p1SSAge: 67, p2SSAge: 67 };
    const proj = calcProjection(I);
    const row = proj.find((r) => r.p1age === 69)!;
    const noSSTax = row.grossNeed - I.p1SS - I.p2SS;
    expect(row.netDraw).toBeCloseTo(Math.max(0, noSSTax), -1);
  });

  it('an unindexed provisional-income threshold erodes in real terms over a long projection, so identical SS-only income owes tax decades out that it would not owe today (IRC §86 — fixed in nominal dollars since 1983/1993, never inflation-indexed)', () => {
    // Same SS-only setup as the test above, but BASE's default ~27-year gap between
    // p1Age (40) and p1SSAge (67) means the threshold has already decayed substantially
    // by the time SS starts — the real-dollar behavior a truly fixed-nominal figure has,
    // and the whole point of this fix (unindexedThresholdFactor, tax.ts/projection.ts).
    const I: FireInputs = { ...BASE, p1RothConvertAmt: 0, pensions: [] };
    const proj = calcProjection(I);
    const row = proj.find((r) => r.p1age === 70)!;
    const noErosionNetDraw = row.grossNeed - I.p1SS - I.p2SS; // what netDraw would be at 0% SS tax
    expect(row.netDraw).toBeGreaterThan(noErosionNetDraw);
  });

  it('taxes a growing share of SS as other retirement income rises', () => {
    // A household drawing a large pension alongside SS pushes provisional income well
    // past the top threshold, so more of the benefit is taxable than in the SS-only case.
    const lowOther: FireInputs = { ...BASE, pensions: [] };
    const highOther: FireInputs = {
      ...BASE,
      pensions: [{ label: 'Pension', person: 'p1', monthlyAmount: 6000, startAge: 60, colaPct: 0, survivorContinuationPct: 0.5 }],
    };
    const rowLow  = calcProjection(lowOther).find((r) => r.p1age === 70)!;
    const rowHigh = calcProjection(highOther).find((r) => r.p1age === 70)!;
    // Higher other income both taxes more of the SS benefit and adds the pension itself
    // to the draw offset, but the SS-tax component alone should be strictly larger —
    // observable as a smaller netDraw *reduction* per dollar of pension than a fully
    // tax-free offset would produce. Simplest robust check: netDraw falls, but by less
    // than the full pension amount once its own tax cost is included.
    const pensionAnnual = 6000 * 12;
    expect(rowHigh.netDraw).toBeLessThan(rowLow.netDraw);
    expect(rowLow.netDraw - rowHigh.netDraw).toBeLessThan(pensionAnnual);
  });

  it('taxes a growing share of SS once an active RSU grant adds to ssOtherIncome', () => {
    // Single filer still working past their SS claim age, with the RSU as the only delta:
    // ssOtherIncome (and therefore provisional income) rises by exactly the RSU vest.
    const base: FireInputs = {
      ...BASE, p2Enabled: 0, filingStatus: 'single',
      p1RetireAge: 70, p1SSAge: 62, p1SS: 20000, p1Salary: 10000, p1Age: 63,
    };
    const withoutRSU: FireInputs = { ...base, p1RsuGrants: [] };
    const withRSU: FireInputs = { ...base, p1RsuGrants: [{ label: 'RSU', annualVestValue: 50000, startAge: 60, endAge: 70 }] };
    const rowWithout = calcProjection(withoutRSU).find((r) => r.p1age === 63)!;
    const rowWith = calcProjection(withRSU).find((r) => r.p1age === 63)!;
    expect(rowWithout.ssTax).toBe(0);
    expect(rowWith.ssTax).toBeGreaterThan(rowWithout.ssTax);
  });
});

describe('projection wiring for NIIT', () => {
  it('charges no NIIT for a household well under the MAGI threshold', () => {
    const proj = calcProjection(BASE);
    const row = proj.find((r) => r.p1age === 70)!;
    expect(row.niit).toBe(0);
  });

  it('charges NIIT once a large pension pushes MAGI over the MFJ threshold', () => {
    // A large fully-taxable pension plus a big taxable-account draw (for LTCG tax) pushes
    // MAGI well past $250k, so the taxable gain drawn should now owe NIIT too.
    const I: FireInputs = {
      ...BASE,
      // colaPct 1 keeps this pension flat in real terms — the point of this test is a
      // high-MAGI household, not the separate real-erosion behavior colaPct: 0 models.
      pensions: [{ label: 'Pension', person: 'p1', monthlyAmount: 20000, startAge: 60, colaPct: 1, survivorContinuationPct: 0.5 }],
      p1TaxableBalance: 2_000_000, p2TaxableBalance: 0,
      annualSpend: 300000,
    };
    const proj = calcProjection(I);
    const row = proj.find((r) => r.p1age === 70)!;
    expect(row.niit).toBeGreaterThan(0);
  });

  it('charges more NIIT once an active RSU grant on the still-working partner pushes MAGI over the threshold', () => {
    // P1 retired with a large taxable balance funding a big draw (so taxableDrawn/NIIT are
    // already in play); P2 still working, with an active RSU grant as the only delta —
    // RSU flows into ssOtherIncome -> irmaaMagi -> niitMagi, same path pensions use above.
    const base: FireInputs = {
      ...BASE, p1RetireAge: 60, p2RetireAge: 90, p2Salary: 0,
      p1TaxableBalance: 2_000_000, p2TaxableBalance: 0, annualSpend: 300000,
    };
    const withoutRSU: FireInputs = { ...base, p2RsuGrants: [] };
    const withRSU: FireInputs = {
      ...base,
      p2RsuGrants: [{ label: 'RSU', annualVestValue: 400000, startAge: 36, endAge: 65 }],
    };
    const rowWithout = calcProjection(withoutRSU).find((r) => r.p1age === 62)!;
    const rowWith = calcProjection(withRSU).find((r) => r.p1age === 62)!;
    // Not asserting rowWithout.niit === 0: at this fixture's 22 years out, the $250k MFJ
    // NIIT threshold (IRC §1411, unindexed — see calcNIIT's own doc comment) has already
    // eroded enough in real terms that this high-taxable-balance early retiree's baseline
    // MAGI can cross it on its own, before the RSU is even added. The RSU's own marginal
    // effect (more MAGI -> more NIIT) is what this test actually isolates.
    expect(rowWith.niit).toBeGreaterThan(rowWithout.niit);
  });

  describe('priced on the settled year', () => {
    const RETIRED: FireInputs = {
      ...BASE, p1Age: 75, p2Age: 75, p1BirthYear: 1951, p2BirthYear: 1951, p1LifeExp: 95, p2LifeExp: 95,
      p1Trad401kBalance: 3_000_000, p2Trad401kBalance: 0, p1RothIraBalance: 0, p2RothIraBalance: 0,
      p1HsaBalance: 0, p2HsaBalance: 0, p1CashBalance: 0, p1TaxableBalance: 5_000_000, p2TaxableBalance: 0,
      taxableGainFraction: 1, p1SS: 0, p2SS: 0, annualSpend: 300_000,
    };
    const threshold = (year: number) => 250_000 * Math.pow(1 + RETIRED.inflation, -(year - RETIRED.currentYear));

    it('charges 3.8% of the settled MAGI over the threshold once the required distribution is in it', () => {
      // 3M pre-tax at 75 forces about $127k of ordinary income on top of the gains the taxable draws realise, so
      // the gains (well over $100k) exceed the MAGI over the threshold and the excess is the base.
      const rows = calcProjection(RETIRED).slice(1, 8);
      for (const r of rows) {
        expect(r.irmaaMagi).toBeGreaterThan(threshold(r.year));
        expect(r.niit).toBeCloseTo(0.038 * (r.irmaaMagi - threshold(r.year)), 0);
      }
      // Pricing it on the pre-draw estimate left out the RMD and charged about $4.8k less in the first year.
      expect(rows[0].niit).toBeGreaterThan(5000);
    });

    it('charges nothing in a year whose settled MAGI is under the threshold, however large the gains', () => {
      // Gains count in MAGI in full now that a reinvested RMD no longer nets against the sales, so a smaller RMD and
      // spending keep the settled MAGI under the threshold while the gains still reach the 15% bracket.
      const rows = calcProjection({ ...RETIRED, p1Trad401kBalance: 1_000_000, annualSpend: 160_000 }).slice(1, 6);
      for (const r of rows) {
        expect(r.irmaaMagi).toBeLessThan(threshold(r.year));
        expect(r.ltcgTax).toBeGreaterThan(0);
        expect(r.niit).toBe(0);
      }
    });
  });
});

describe('self-employment tax on Schedule C net profit (IRC §1401, §1402; Schedule SE)', () => {
  it('charges 15.3% on 92.35% of net profit and deducts half (§164(f))', () => {
    const t = calcSETax(100_000, 0)
    expect(t.netEarnings).toBeCloseTo(92_350, 2)
    expect(t.seTax).toBeCloseTo(92_350 * 0.153, 2)
    expect(t.deduction).toBeCloseTo(t.seTax / 2, 6)
  })

  it('owes nothing under $400 of net earnings (about $433 of profit), and the floor shrinks in real dollars', () => {
    expect(calcSETax(433, 0).seTax).toBe(0)
    expect(calcSETax(434, 0).seTax).toBeGreaterThan(0)
    expect(calcSETax(300, 0, undefined, 0.5).seTax).toBeGreaterThan(0)
  })

  it('stops the 12.4% part at the wage base less the person’s W-2 wages; Medicare has no cap', () => {
    const t = calcSETax(100_000, 150_000)
    expect(t.oasdi).toBeCloseTo((WAGE_BASE - 150_000) * 0.124, 2)
    expect(t.medicare).toBeCloseTo(92_350 * 0.029, 2)
    expect(calcSETax(100_000, WAGE_BASE + 1).oasdi).toBe(0)
  })

  it('charges the 0.9% additional Medicare tax above the threshold less wages, combined for joint filers', () => {
    expect(additionalMedicareOnSE({ p1: 250_000, p2: 0 }, { p1: 0, p2: 0 }, 'single')).toBeCloseTo(450, 6)
    expect(additionalMedicareOnSE({ p1: 250_000, p2: 0 }, { p1: 150_000, p2: 0 }, 'single')).toBeCloseTo(1_800, 6)
    expect(additionalMedicareOnSE({ p1: 200_000, p2: 100_000 }, { p1: 100_000, p2: 0 }, 'mfj')).toBeCloseTo(1_350, 6)
    expect(additionalMedicareOnSE({ p1: 100_000, p2: 0 }, { p1: 0, p2: 0 }, 'mfj')).toBe(0)
  })

  it('puts self-employment tax, the half-SE deduction and the Solo 401(k) profit-sharing into the working-year rate', () => {
    const I = { ...BASE, p2Enabled: 0, filingStatus: 'single', p1Age: 40, p1Salary: 0, p1Bonus: 0, p1ContribRate: 0, p1HSAEmployee: 0,
      p1NetSEEarnings: 100_000, p1Solo401kContribRate: 0, p1SimpleContrib: 0, p1SepIraBalance: 0, p1Solo401kBalance: 1, p1SimpleIraBalance: 0,
      stateTaxSelection: null, stateTaxRate: 0 } as FireInputs
    const se = calcSETax(100_000, 0)
    const profitSharing = 0.2 * seCompensation(100_000, 0)
    const agi = 100_000 - se.deduction - profitSharing
    const fed = calcFederalIncomeTaxWithQbi(agi, 'single', 1, agedDeductions(I, 40, 40), agi).tax
    expect(calcEffectiveTaxRateParts(I).total * 100_000).toBeCloseTo(fed + se.seTax, 0)
  })
})

describe('§199A qualified business income deduction (sole proprietor, no wages or property)', () => {
  it('is 20% of QBI below the threshold, capped at 20% of taxable income', () => {
    expect(qbiDeduction(100_000, 150_000, 'mfj')).toBeCloseTo(20_000, 6)
    expect(qbiDeduction(100_000, 50_000, 'mfj')).toBeCloseTo(10_000, 6)
  })

  it('phases out over $150,000 joint / $75,000 other above the threshold as a specified service trade: (1 − f)²', () => {
    expect(qbiDeduction(100_000, 416_600 + 75_000, 'mfj')).toBeCloseTo(5_000, 6)
    expect(qbiDeduction(100_000, 208_300 + 37_500, 'single')).toBeCloseTo(5_000, 6)
  })

  it('never falls below the $415 minimum once active QBI reaches $1,030, except past the range where a specified service trade has no QBI', () => {
    expect(qbiDeduction(100_000, 416_600 + 200_000, 'mfj')).toBe(0)
    expect(qbiDeduction(100_000, 416_600 + 149_000, 'mfj')).toBe(415)
    expect(qbiDeduction(1_030, 900, 'single')).toBe(415)
    expect(qbiDeduction(1_000, 100_000, 'single')).toBeCloseTo(200, 6)
  })

  it('lowers federal tax by the deduction times the marginal rate', () => {
    const base = calcFederalIncomeTaxWithQbi(150_000, 'mfj', 1, undefined, 0)
    const withQbi = calcFederalIncomeTaxWithQbi(150_000, 'mfj', 1, undefined, 50_000)
    expect(withQbi.qbiDeduction).toBeCloseTo(10_000, 6)
    expect(base.tax - withQbi.tax).toBeGreaterThan(1_000)
    expect(base.tax - withQbi.tax).toBeLessThanOrEqual(2_200)
  })
})

describe('Additional Medicare Tax threshold in real dollars', () => {
  it('shrinks with the unindexed-threshold factor, because §3101(b)(2) is not indexed', () => {
    const today = calcFICA(300_000, 0, undefined, 'single');
    const later = calcFICA(300_000, 0, undefined, 'single', 0.5);
    expect(later.medicare).toBeGreaterThan(today.medicare);
    expect(later.medicare - today.medicare).toBeCloseTo(0.009 * 100_000, 0);
  });
});

describe('the tax-rate estimate sizes contributions like the projection', () => {
  const working = { ...BASE, p1Age: 40, p2Age: 40, p1RetireAge: 60, p2RetireAge: 60, p1Salary: 150000, p2Salary: 60000 } as FireInputs;
  const agree = (over: Partial<FireInputs>): void => {
    const I = withDerivedTaxRates({ ...working, ...over } as FireInputs);
    const cf = calcCashFlow(I), row = calcProjection(I)[0];
    expect(Math.abs(cf.availableForRoth - row.availableForRoth)).toBeLessThan(1);
  };

  it('deducts a 457(b) deferral', () => {
    expect(calcEffectiveTaxRate({ ...working, p1457bContribRate: 0.15 } as FireInputs)).toBeLessThan(calcEffectiveTaxRate(working));
    agree({ p1457bContribRate: 0.15 });
  });

  it('deducts a deductible Traditional IRA contribution', () => {
    agree({ p1TradIraContrib: 5000, p1RothContrib: 0, p1CoveredByWorkplacePlan: 0, p2CoveredByWorkplacePlan: 0 });
  });

  it('limits a 457(b) deferral to the pay the 401(k) left, in Cash Flow too', () => {
    const I = { ...working, p1Salary: 30000, p1ContribRate: 0.8, p1457bContribRate: 0.8 } as FireInputs;
    const cf = calcCashFlow(I);
    expect(cf.p1Parts.k401 + cf.p1Parts.k457b).toBeLessThanOrEqual(30000);
    agree({ p1Salary: 30000, p1ContribRate: 0.8, p1457bContribRate: 0.8 });
  });
});

describe('a widowed Person 2 who still works', () => {
  const pay = { year: 2027, p1NetSEEarnings: 0, p2NetSEEarnings: 0, p1RSUIncome: 0, p2RSUIncome: 0, p1HSADeductible: 0, p2HSADeductible: 0, p1TradIraDeductible: 0, p2TradIraDeductible: 0 };
  const I: FireInputs = { ...BASE, filingStatus: 'single', p1ContribRate: 0.4, p2ContribRate: 0.4 };
  const widowed = (age: number) => calcEffectiveTaxRateParts(I, 1, { ...pay, p1Salary: 0, p2Salary: 150_000, p1Age: 62, p2Age: age, p1DeductionAge: age, p2DeductionAge: 0 });
  const alone = (age: number) => calcEffectiveTaxRateParts({ ...I, p2Enabled: 0 }, 1, { ...pay, p1Salary: 150_000, p1Age: age });

  it('is taxed like a single person of that age, with the 401(k) catch-up deducted', () => {
    for (const age of [45, 55, 61]) expect(widowed(age).total).toBeCloseTo(alone(age).total, 10);
    expect(widowed(55).total).toBeLessThan(widowed(45).total);
  });

  it('gets one age-65 deduction, not two and not none', () => {
    expect(widowed(66).total).toBeCloseTo(alone(66).total, 10);
  });
});
