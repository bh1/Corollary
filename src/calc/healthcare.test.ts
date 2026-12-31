import { describe, it, expect } from 'vitest';
import { withStateAt } from './tax';
import { acaHeadline, acaMagiIsManual } from './aca.js';
import { calcIRMAASurcharge } from './irmaa.js';
import {
  calcACASubsidy, acaContribCapPct, acaSubsidyEligible, acaNetPremiumForMagi, acaBenchmarkShare, acaScaleAt,
  calcFPL, acaAgeFactor, acaBenchmarkAtAge, acaHouseholdSizeFor, acaSuggest, acaCoverageEndsAtAge, acaEnrollAge, acaFirstYearIndex, acaStateCodeOf, partnerPlanCanCover,
  medicaidMagiLimit, form8962FplPct,
} from './aca.js';
import { drawContextMembers } from './accounts.js';
import { bridgeIncomeAt, bridgeTaxableIgnoringWindows } from './tax.js';
import { calcProjection } from './projection.js';
import { materializeStateSnapshot } from '../state/stateTaxSnapshot.js';
import type { FireInputs, StateCode } from '../types/index.js';
import { BASE } from './__fixtures__/baseInputs.js';

// ── ACA subsidy tests ────────────────────────────────────────────────
describe('calcFPL', () => {
  it('matches HHS\'s own base + (size-1) × per-person formula through household size 8', () => {
    const I = { ...BASE, acaFPLBase: 15_650, acaFPLPerPerson: 5_500 };
    expect(calcFPL({ ...I, acaHouseholdSize: 1 })).toBe(15_650);
    expect(calcFPL({ ...I, acaHouseholdSize: 8 })).toBe(15_650 + 7 * 5_500);
  });

  it('keeps applying the same per-person increment past household size 8 — HHS\'s own guidelines instruct adding per-person for each additional member beyond the printed table, not stopping there', () => {
    const I = { ...BASE, acaFPLBase: 15_650, acaFPLPerPerson: 5_500 };
    expect(calcFPL({ ...I, acaHouseholdSize: 9 })).toBe(15_650 + 8 * 5_500);
    expect(calcFPL({ ...I, acaHouseholdSize: 12 })).toBe(15_650 + 11 * 5_500);
    // Not capped/clamped back down to the size-8 figure
    expect(calcFPL({ ...I, acaHouseholdSize: 9 })).toBeGreaterThan(calcFPL({ ...I, acaHouseholdSize: 8 }));
  });

  it('floors household size at 1 for a negative input (0 itself is indistinguishable from unset — falls back to the default 2 via the same || pattern every other optional numeric input in this codebase uses)', () => {
    const I = { ...BASE, acaFPLBase: 15_650, acaFPLPerPerson: 5_500 };
    expect(calcFPL({ ...I, acaHouseholdSize: -3 })).toBe(15_650);
  });

  it('Alaska and Hawaii use their own guideline, from the state taxed that year', () => {
    const two = { ...BASE, acaHouseholdSize: 2 };
    const at = (code: StateCode) => ({ ...two, stateTaxSelection: materializeStateSnapshot(code) });
    expect(calcFPL(at('AK'))).toBe(19_950 + 7_100);
    expect(calcFPL(at('HI'))).toBe(18_360 + 6_530);
    expect(calcFPL(at('TX'))).toBe(15_960 + 5_680);
    expect(calcFPL({ ...two, stateTaxSelection: 'custom' })).toBe(15_960 + 5_680);
    const moving = { ...at('TX'), stateMoveAge: BASE.p1Age + 3, stateMoveSelection: materializeStateSnapshot('HI') };
    expect(calcFPL(withStateAt(moving, 2))).toBe(21_640);
    expect(calcFPL(withStateAt(moving, 3))).toBe(24_890);
  });

  it('income over the 48-state cliff can still earn a credit in Alaska', () => {
    const I = { ...BASE, acaHouseholdSize: 2, acaMagiAuto: 0 as const, acaMAGI: 90_000, benchmarkPremium: 26_000 };
    expect(calcACASubsidy({ ...I, stateTaxSelection: materializeStateSnapshot('TX') }).subsidy ?? 0).toBe(0);
    expect(calcACASubsidy({ ...I, stateTaxSelection: materializeStateSnapshot('AK') }).subsidy).toBeGreaterThan(10_000);
  });
});

describe('calcACASubsidy', () => {
  it('medicaid-eligible below 138% FPL in expansion state', () => {
    const result = calcACASubsidy({
      ...BASE,
      acaMAGI: 20000,
      acaStateExpanded: 1,
      acaHouseholdSize: 2,
    });
    // 2-person FPL = 21,150; 138% = 29,187 → 20k is below threshold
    expect(result.medicaidEligible).toBe(true);
  });

  it('not medicaid-eligible above 138% FPL', () => {
    const result = calcACASubsidy({
      ...BASE,
      acaMAGI: 40000,
      acaStateExpanded: 1,
      acaHouseholdSize: 2,
    });
    expect(result.medicaidEligible).toBe(false);
  });

  it('not medicaid-eligible in non-expansion state regardless of income', () => {
    const result = calcACASubsidy({
      ...BASE,
      acaMAGI: 15000,
      acaStateExpanded: 0,
      acaHouseholdSize: 2,
    });
    expect(result.medicaidEligible).toBe(false);
  });

  it('cap pct is 2.15% between 100–133% FPL (2027 Applicable Percentage Table, Rev. Proc. 2026-26)', () => {
    // 2-person FPL = 21,640; 133% = 28,781; use 25k → 100–133% band = 2.15%
    const result = calcACASubsidy({ ...BASE, acaMAGI: 25000, acaHouseholdSize: 2 });
    expect(result.maxContribPct).toBeCloseTo(0.0215, 6);
  });

  it('no subsidy above 400% FPL cliff (original ACA schedule)', () => {
    // 2-person FPL = 21,640; 400% = 86,560; 200k is well above cliff
    const result = calcACASubsidy({ ...BASE, acaMAGI: 200000, acaHouseholdSize: 2 });
    expect(result.maxContribPct).toBe(0);
    expect(result.subsidy).toBeNull();
  });

  it('returns 8 subsidy tiers, bounded by the 100% floor and the 400% cliff', () => {
    const result = calcACASubsidy(BASE);
    expect(result.tiers).toHaveLength(8);
    expect(result.tiers[0].capPct).toBe(0);
    expect(result.tiers[result.tiers.length - 1].capPct).toBe(0);
  });

  it('fplPct increases with income', () => {
    const low = calcACASubsidy({ ...BASE, acaMAGI: 30000 });
    const high = calcACASubsidy({ ...BASE, acaMAGI: 80000 });
    expect(high.fplPct).toBeGreaterThan(low.fplPct);
  });

  it('counts bridge income only while its switch is on, keeping the typed values', () => {
    const win = { p1BridgeIncome: 30000, p1BridgeStartAge: 40, p1BridgeEndAge: 50 };
    const on = { p1age: 45, p2age: 45, p2on: false };
    expect(bridgeIncomeAt({ ...BASE, ...win, p1BridgeEnabled: 1 }, on).amount).toBe(30000);
    expect(bridgeIncomeAt({ ...BASE, ...win, p1BridgeEnabled: 0 }, on).amount).toBe(0);
    expect(bridgeTaxableIgnoringWindows({ ...BASE, ...win, p1BridgeEnabled: 0 })).toBe(0);
  });

  it('uses the typed MAGI only while the estimate-from-plan switch is off', () => {
    const typed = { ...BASE, acaMAGI: 25000, acaHouseholdSize: 2 };
    expect(acaMagiIsManual({ ...typed, acaMagiAuto: 0 })).toBe(true);
    expect(acaMagiIsManual({ ...typed, acaMagiAuto: 1 })).toBe(false);
    expect(acaMagiIsManual({ ...typed, acaMAGI: 0, acaMagiAuto: 0 })).toBe(false);
    expect(calcACASubsidy({ ...typed, acaMagiAuto: 0 }).magi).toBe(25000);
    expect(calcACASubsidy({ ...typed, acaMagiAuto: 1 }).magi).not.toBe(25000);
    expect(acaHeadline({ ...typed, acaMagiAuto: 1 }, calcProjection({ ...typed, acaMagiAuto: 1 })).magiIsAuto).toBe(true);
  });

  it('excludes not-yet-claimed SS (claim age >= 65) from auto MAGI', () => {
    const result = calcACASubsidy({
      ...BASE,
      acaMAGI: 0,
      p1SS: 40000,
      p1SSAge: 67,
      p2SS: 0,
      p2Salary: 0,
      p1BridgeIncome: 50000,
      p1RothConvertAmt: 0,
      acaCapitalGains: 0,
    }, true);
    expect(result.magi).toBe(50000);
  });

  it('includes the FULL (not 85%-taxable) SS benefit in auto MAGI when claimed before Medicare age (< 65) — Form 8962 Worksheet 1-1: ACA MAGI = AGI + nontaxable SS = 100% of gross SS', () => {
    const result = calcACASubsidy({
      ...BASE,
      acaMAGI: 0,
      p1SS: 40000,
      p1SSAge: 62,
      p2SS: 0,
      p2Salary: 0,
      p1BridgeIncome: 50000,
      p1RothConvertAmt: 0,
      acaCapitalGains: 0,
    }, true);
    expect(result.magi).toBe(50000 + 40000);
    expect(result.magi).not.toBe(50000 + 0.85 * 40000);
  });

  it("leaves a switched-off partner's SS out of auto MAGI, and counts it again once the partner is on", () => {
    const solo = {
      ...BASE,
      acaMAGI: 0,
      p1SS: 0,
      p1SSAge: 67,
      p2SS: 15000,
      p2SSAge: 62,
      p2Salary: 0,
      p1BridgeIncome: 50000,
      p1RothConvertAmt: 0,
      acaCapitalGains: 0,
    };
    expect(calcACASubsidy({ ...solo, p2Enabled: 0 }, true, true).magi).toBe(50000);
    expect(calcACASubsidy({ ...solo, p2Enabled: 1 }, true, true).magi).toBe(50000 + 15000);
  });

  it('grants no premium tax credit below 100% FPL', () => {
    // Household of 2 → FPL 20,440. A $10k MAGI is under the poverty line.
    const result = calcACASubsidy({ ...BASE, acaMAGI: 10000, benchmarkPremium: 22000 });
    expect(result.fplPct).toBeLessThan(1);
    expect(result.subsidy).toBeNull();
    expect(result.netPremium).toBeNull();
  });

  it('grants no premium tax credit at or above the 400% FPL cliff', () => {
    const result = calcACASubsidy({ ...BASE, acaMAGI: 100000, benchmarkPremium: 22000 });
    expect(result.fplPct).toBeGreaterThanOrEqual(4);
    expect(result.subsidy).toBeNull();
  });

  it('grants a credit inside the 100–400% FPL band', () => {
    const result = calcACASubsidy({ ...BASE, acaMAGI: 45000, benchmarkPremium: 22000 });
    expect(result.fplPct).toBeGreaterThanOrEqual(1);
    expect(result.fplPct).toBeLessThan(4);
    expect(result.subsidy).toBeGreaterThan(0);
    expect(result.netPremium).toBeCloseTo(result.maxContrib, 2);
  });

  it("folds P2's currently-active RSU vest income into auto MAGI, pulling the household into subsidy eligibility", () => {
    const base = { ...BASE, acaMAGI: 0, p2Salary: 0, p1BridgeIncome: 15000, benchmarkPremium: 22000 };
    const withoutRSU = calcACASubsidy({ ...base, p2RsuGrants: [] }, true);
    const withRSU = calcACASubsidy({
      ...base,
      p2RsuGrants: [{ label: 'RSU', annualVestValue: 40000, startAge: 30, endAge: 50 }],
    }, true);
    // Baseline sits below the 100% FPL floor — no tracked subsidy/netPremium at all.
    expect(withoutRSU.subsidy).toBeNull();
    expect(withoutRSU.netPremium).toBeNull();
    expect(withRSU.magi).toBe(withoutRSU.magi + 40000);
    expect(withRSU.fplPct).toBeGreaterThan(withoutRSU.fplPct);
    expect(withRSU.subsidy).not.toBeNull();
    expect(withRSU.netPremium).not.toBeNull();
  });

  it("excludes P2's RSU (and salary) from MAGI when the caller passes p2Retired=true, same gate as p2WorkingSalary", () => {
    const I = {
      ...BASE, acaMAGI: 0, p2Salary: 0, p1BridgeIncome: 15000,
      p2RsuGrants: [{ label: 'RSU', annualVestValue: 40000, startAge: 30, endAge: 50 }],
    };
    expect(calcACASubsidy(I, undefined, true).magi).toBe(calcACASubsidy({ ...I, p2RsuGrants: [] }, undefined, true).magi);
  });

  it("counts P1's RSU and salary toward auto MAGI once symmetric handling applies — P1 not yet retired", () => {
    const I = {
      ...BASE, acaMAGI: 0, p2Salary: 0, p1BridgeIncome: 15000, p1Age: 45, p1RetireAge: 60,
      p1RsuGrants: [{ label: 'RSU', annualVestValue: 40000, startAge: 45, endAge: 50 }],
    };
    const withoutRSU = calcACASubsidy({ ...I, p1RsuGrants: [] });
    const withRSU = calcACASubsidy(I);
    expect(withRSU.magi).toBe(withoutRSU.magi + 40000);
    expect(withRSU.magiComponents.p1RSU).toBe(40000);
    expect(withRSU.magiComponents.p1Salary).toBe(I.p1Salary);
  });

  it("excludes P1's RSU and salary from MAGI once P1 has actually retired", () => {
    const I = {
      ...BASE, acaMAGI: 0, p2Salary: 0, p1BridgeIncome: 15000, p1Age: 65, p1RetireAge: 60,
      p1RsuGrants: [{ label: 'RSU', annualVestValue: 40000, startAge: 45, endAge: 50 }],
    };
    const result = calcACASubsidy(I);
    expect(result.magiComponents.p1RSU).toBe(0);
    expect(result.magiComponents.p1Salary).toBe(0);
    expect(result.magi).toBe(I.p1BridgeIncome);
  });

  it("excludes P2's salary/RSU from MAGI once P2 has actually retired via real ages, not just the override arg", () => {
    const I = {
      ...BASE, acaMAGI: 0, p1BridgeIncome: 15000, p1Age: 65, p1RetireAge: 60,
      p2Age: 65, p2RetireAge: 60,
      p2RsuGrants: [{ label: 'RSU', annualVestValue: 40000, startAge: 45, endAge: 70 }],
    };
    const result = calcACASubsidy(I);
    expect(result.magiComponents.p2Salary).toBe(0);
    expect(result.magiComponents.p2RSU).toBe(0);
  });

  it("substitutes p2BreakIncome (not zero) for p2WorkingSalary during an active P2 career break", () => {
    const I = {
      ...BASE, acaMAGI: 0, p1BridgeIncome: 15000, p1Age: 65, p1RetireAge: 60,
      p2Age: 45, p2BreakEnabled: 1 as const, p2BreakStartAge: 44, p2BreakEndAge: 46, p2BreakIncome: 5000,
    };
    const onBreak = calcACASubsidy(I);
    const noBreak = calcACASubsidy({ ...I, p2BreakStartAge: 0, p2BreakEndAge: 0 });
    expect(onBreak.magiComponents.p2Salary).toBe(5000);
    expect(onBreak.magi).toBe(noBreak.magi - (BASE.p2Salary || 0) + 5000);
  });

  it("substitutes p1BreakIncome (not zero) for p1WorkingSalary during an active P1 career break", () => {
    const I = {
      ...BASE, acaMAGI: 0, p1BridgeIncome: 15000, p2Salary: 0,
      p1Age: 45, p1BreakEnabled: 1 as const, p1BreakStartAge: 44, p1BreakEndAge: 46, p1BreakIncome: 5000,
    };
    const onBreak = calcACASubsidy(I);
    const noBreak = calcACASubsidy({ ...I, p1BreakStartAge: 0, p1BreakEndAge: 0 });
    expect(onBreak.magiComponents.p1Salary).toBe(5000);
    expect(onBreak.magi).toBe(noBreak.magi - (BASE.p1Salary || 0) + 5000);
  });

  it('magi always equals the sum of magiComponents', () => {
    const I = {
      ...BASE, acaMAGI: 0, p1BridgeIncome: 15000, p1RothConvertAmt: 10000,
      acaCapitalGains: 3000, p1SS: 20000, p1SSAge: 62,
      p1RsuGrants: [{ label: 'RSU', annualVestValue: 10000, startAge: 30, endAge: 60 }],
      p2RsuGrants: [{ label: 'RSU', annualVestValue: 15000, startAge: 30, endAge: 60 }],
    };
    const result = calcACASubsidy(I);
    const sum = Object.values(result.magiComponents).reduce((s, v) => s + v, 0);
    expect(result.magi).toBeCloseTo(sum, 6);
  });

  it("excludes p2WorkingSalary from MAGI during an active P2 career break with no break income, same gate as P2's RSU term", () => {
    const I = {
      ...BASE, acaMAGI: 0, p1BridgeIncome: 15000, p1Age: 65, p1RetireAge: 60, p2Age: 45,
      p2BreakEnabled: 1 as const, p2BreakStartAge: 44, p2BreakEndAge: 46, p2BreakIncome: 0,
    };
    const onBreak = calcACASubsidy(I);
    const noBreak = calcACASubsidy({ ...I, p2BreakStartAge: 0, p2BreakEndAge: 0 });
    expect(onBreak.magi).toBeLessThan(noBreak.magi);
    expect(onBreak.magi).toBe(noBreak.magi - (BASE.p2Salary || 0));
  });
});

describe('acaContribCapPct / acaSubsidyEligible', () => {
  it('is flat across the two end bands (100-133%, 300-400%), per the 2027 Applicable Percentage Table (Rev. Proc. 2026-26)', () => {
    expect(acaContribCapPct(1.2)).toBeCloseTo(0.0215, 6);
    expect(acaContribCapPct(3.5)).toBeCloseTo(0.1022, 6);
  });

  it('ramps linearly within each interior band, per IRC §36B / 26 CFR 1.36B-3(g)', () => {
    // Real schedule: each interior band ramps from a low to a high endpoint rather than
    // stepping flat — these are hand-computed lerp values at representative mid-band points,
    // using the 2027 Applicable Percentage Table (Rev. Proc. 2026-26 §3.01), then rounded to the
    // nearest one-hundredth of one percent (26 CFR 1.36B-3(g)(1)): 3.67059% → 3.67%, 5.788% →
    // 5.79%, 7.532% → 7.53%, 9.596% → 9.60%.
    expect(acaContribCapPct(1.33)).toBeCloseTo(0.0323, 6);   // band start (133%)
    expect(acaContribCapPct(1.4)).toBeCloseTo(0.0367, 6);
    expect(acaContribCapPct(1.5)).toBeCloseTo(0.043, 6);     // band end (150%) == next band's start
    expect(acaContribCapPct(1.8)).toBeCloseTo(0.0579, 6);
    expect(acaContribCapPct(2.2)).toBeCloseTo(0.0753, 6);
    expect(acaContribCapPct(2.8)).toBeCloseTo(0.096, 6);
    expect(acaContribCapPct(3.0)).toBeCloseTo(0.1022, 6);   // band end (300%) == top flat rate
  });

  it('is zero outside the eligible band', () => {
    expect(acaContribCapPct(0.5)).toBe(0);
    expect(acaContribCapPct(4.01)).toBe(0);
    expect(acaSubsidyEligible(0.99)).toBe(false);
    expect(acaSubsidyEligible(1.0)).toBe(true);
    expect(acaSubsidyEligible(3.99)).toBe(true);
    expect(acaSubsidyEligible(4.01)).toBe(false);
  });

  it('includes the 400% FPL cliff itself in the eligible band, per IRC §36B(c)(1)(A) ("exceeds" 400%, not "at or above")', () => {
    expect(acaContribCapPct(4.0)).toBeCloseTo(0.1022, 6);
    expect(acaSubsidyEligible(4.0)).toBe(true);
  });

  it('matches the cap the subsidy calculation actually uses', () => {
    const result = calcACASubsidy({ ...BASE, acaMAGI: 45000, benchmarkPremium: 22000 });
    expect(result.maxContribPct).toBe(acaContribCapPct(form8962FplPct(result.fplPct)));
  });

  it('accepts a custom rate table (Annual Update Wizard field), overriding the 2026 default', () => {
    const customTable = [0, 0.01, 0.02, 0.03, 0.04, 0.05, 0.06, 0] as const;
    expect(acaContribCapPct(1.2, customTable)).toBeCloseTo(0.01, 6);
    expect(acaContribCapPct(3.5, customTable)).toBeCloseTo(0.06, 6);
    expect(acaContribCapPct(1.33, customTable)).toBeCloseTo(0.02, 6);
  });

  it('calcACASubsidy reads the rate table from inputs.acaCapPcts rather than a hardcoded constant', () => {
    const customTable = [0, 0.01, 0.02, 0.03, 0.04, 0.05, 0.06, 0] as [number, number, number, number, number, number, number, number];
    const result = calcACASubsidy({ ...BASE, acaMAGI: 45000, benchmarkPremium: 22000, acaCapPcts: customTable });
    expect(result.maxContribPct).toBe(acaContribCapPct(form8962FplPct(result.fplPct), customTable));
    expect(result.maxContribPct).not.toBe(acaContribCapPct(form8962FplPct(result.fplPct)));
  });
});

describe('acaNetPremiumForMagi', () => {
  // fpl = 15650 + (2-1)*5500 = 21150 for BASE's household size of 2
  const I = { ...BASE, acaHouseholdSize: 2, benchmarkPremium: 22000 };

  it('is 0 when Medicaid-eligible in an expansion state', () => {
    // 15000 / 21150 = 71% FPL, under the 138% Medicaid threshold
    expect(acaNetPremiumForMagi(15000, { ...I, acaStateExpanded: 1 })).toBe(0);
  });

  it('is the full benchmark premium below 100% FPL in a non-expansion state (coverage gap)', () => {
    expect(acaNetPremiumForMagi(15000, { ...I, acaStateExpanded: 0 })).toBe(22000);
  });

  it('is the full benchmark premium above 400% FPL (the cliff)', () => {
    // 90000 / 21150 = 426% FPL
    expect(acaNetPremiumForMagi(90000, I)).toBe(22000);
  });

  it('is discounted by the subsidy inside the 100-400% FPL band', () => {
    const result = acaNetPremiumForMagi(40000, I);
    expect(result).toBeLessThan(22000);
    expect(result).toBeGreaterThanOrEqual(0);
  });

  it('matches calcACASubsidy\'s netPremium for the same MAGI', () => {
    const direct = acaNetPremiumForMagi(40000, { ...I, acaMAGI: 40000 });
    const viaSubsidy = calcACASubsidy({ ...I, acaMAGI: 40000 }).netPremium;
    expect(direct).toBeCloseTo(viaSubsidy!, 6);
  });
});

describe('ACA settlement measured across every same-year-MAGI kind, not just tradIra', () => {
  it('an ACA settlement drawn from 457b produces the identical IRMAA/SS re-check as the identical dollar amount drawn from tradIra — earlier code measured this settlement generically only for tradIra and would have silently under-counted a 457b-sourced one', () => {
    const mixedAgeCouple = (heldIn: '457b' | 'tradIra'): FireInputs => ({
      ...BASE,
      p1Age: 66, p2Age: 60, p1BirthYear: 1960, p2BirthYear: 1966,
      p1RetireAge: 60, p2RetireAge: 55,
      p1Trad401kBalance: 0, p2Trad401kBalance: 0,
      p1TradIraBalance: heldIn === 'tradIra' ? 2_000_000 : 0,
      p2TradIraBalance: 0,
      p1TradIraBasis: 0, p2TradIraBasis: 0,
      p1457bBalance: heldIn === '457b' ? 2_000_000 : 0,
      p2457bBalance: 0,
      p1RothIraBalance: 0, p2RothIraBalance: 0,
      p1TaxableBalance: 0, p2TaxableBalance: 0,
      p1HsaBalance: 0, p2HsaBalance: 0,
      p1SS: 30_000, p2SS: 0, p1SSAge: 65, p2SSAge: 67,
      p1HCCost: 0, p2HCCost: 12_000,
      acaCapitalGains: 26_000,
      benchmarkPremium: 24_000,
      annualSpend: 104_000, currentAnnualSpend: 104_000,
    });
    // Index 1, not 0 — row 0 is the unsimulated starting snapshot (no waterfall draws
    // applied yet), same convention the same-year-MAGI tests above use.
    const via457b = calcProjection(mixedAgeCouple('457b'))[1];
    const viaTradIra = calcProjection(mixedAgeCouple('tradIra'))[1];
    // Confirm this fixture actually exercises Pass 3, not a vacuous both-zero comparison.
    expect(via457b.irmaaSurcharge + via457b.ssTax).toBeGreaterThan(0);
    expect(via457b.irmaaSurcharge).toBeCloseTo(viaTradIra.irmaaSurcharge, 0);
    expect(via457b.ssTax).toBeCloseTo(viaTradIra.ssTax, 0);
  });
});

describe('IRMAA MAGI from still-working income', () => {
  // P1 keeps working past 65 (Medicare-eligible); P2 already retired so only P1's
  // earned income feeds ssOtherIncome. Salary alone sits under the first MFJ IRMAA tier
  // (212,000) — shared by the RSU and bonus "counts ... in IRMAA MAGI" tests below, since
  // both push the same still-working household over that tier via a different income type.
  const IRMAA_STILL_WORKING_BASE: FireInputs = {
    ...BASE, p1RetireAge: 70, p2RetireAge: 60, p1Age: 65, p2Age: 65, p1Salary: 150000,
    // No pre-tax deferrals, so MAGI (which starts from AGI) equals gross wages in these cases.
    p1ContribRate: 0, p2ContribRate: 0, p1HSAEmployee: 0, p2HSAEmployee: 0, p1HSAEmployer: 0, p2HSAEmployer: 0,
  };

  it('starts from AGI: pre-tax deferrals lower the IRMAA MAGI of a still-working household', () => {
    const noDeferral: FireInputs = { ...IRMAA_STILL_WORKING_BASE, p1Bonus: 0.5 };
    const deferring: FireInputs = { ...noDeferral, p1ContribRate: 0.2 };
    expect(calcProjection(noDeferral)[0].irmaaMagi).toBeGreaterThan(calcProjection(deferring)[0].irmaaMagi);
  });

  it('counts RSU vest income in IRMAA MAGI while still working', () => {
    const withRSU: FireInputs = {
      ...IRMAA_STILL_WORKING_BASE, p1Bonus: 0,
      p1RsuGrants: [{ label: 'RSU', annualVestValue: 100000, startAge: 65, endAge: 70 }],
    };
    const withoutRSU: FireInputs = { ...withRSU, p1RsuGrants: [] };
    const withRow = calcProjection(withRSU)[0];
    const withoutRow = calcProjection(withoutRSU)[0];
    expect(withoutRow.irmaaSurcharge).toBe(0);
    expect(withRow.irmaaSurcharge).toBeGreaterThan(withoutRow.irmaaSurcharge);
  });

  it('counts bonus income in IRMAA MAGI while still working', () => {
    // Same still-working-past-Medicare-age household as the RSU case above, driven by a
    // bonus instead — same ssOtherIncome mechanism, different income type. Salary alone
    // sits under the first MFJ IRMAA tier (212,000); the bonus should push MAGI over it.
    const withBonus: FireInputs = { ...IRMAA_STILL_WORKING_BASE, p1Bonus: 0.5 };
    const withoutBonus: FireInputs = { ...withBonus, p1Bonus: 0 };
    const withRow = calcProjection(withBonus)[0];
    const withoutRow = calcProjection(withoutBonus)[0];
    expect(withoutRow.irmaaSurcharge).toBe(0);
    expect(withRow.irmaaSurcharge).toBeGreaterThan(withoutRow.irmaaSurcharge);
  });

  it("counts P2's bonus income in IRMAA MAGI while still working", () => {
    // IRMAA_STILL_WORKING_BASE retires P2 at 60 (already retired by p2Age 65), which
    // structurally zeroes P2's bonus term in the P1 test above — mirror the roles instead
    // (P1 retired, P2 still working) so P2's half of ssOtherIncome's bonus term is exercised.
    const withBonus: FireInputs = {
      ...IRMAA_STILL_WORKING_BASE, p1RetireAge: 60, p2RetireAge: 70, p2Salary: 150000, p1Bonus: 0, p2Bonus: 0.5,
    };
    const withoutBonus: FireInputs = { ...withBonus, p2Bonus: 0 };
    const withRow = calcProjection(withBonus)[0];
    const withoutRow = calcProjection(withoutBonus)[0];
    expect(withoutRow.irmaaSurcharge).toBe(0);
    expect(withRow.irmaaSurcharge).toBeGreaterThan(withoutRow.irmaaSurcharge);
  });
});

// ── calcIRMAASurcharge ───────────────────────────────────────────────────
describe('IRMAA two-year lookback (42 USC 1395r(i)(4)(B)(i)) and the SSA-44 appeal', () => {
  const retiree: FireInputs = {
    ...BASE, p2Enabled: 0, filingStatus: 'single',
    p1Age: 66, p1BirthYear: 1960, p1RetireAge: 60, p1LifeExp: 85, p1Salary: 0,
    p1SS: 30_000, p1SSAge: 67, p1Trad401kBalance: 1_500_000, p1TaxableBalance: 200_000,
    p1CashBalance: 50_000, annualSpend: 60_000, currentAnnualSpend: 60_000,
    windfalls: [{ label: 'one-off income', amount: 200_000, person: 'p1' as const, age: 69, taxable: 1 }],
    acaHouseholdSize: 1,
  };

  it('from year 3 on, a row\'s surcharge is priced from the irmaaMagi two rows earlier; years 0-2 use their own', () => {
    const rows = calcProjection(retiree);
    for (let i = 0; i <= 2; i++) {
      expect(rows[i].irmaaSurcharge).toBe(Math.round(calcIRMAASurcharge(rows[i].irmaaMagi, rows[i].p1age, rows[i].p2age, retiree)));
    }
    for (let i = 3; i < rows.length; i++) {
      const priced = calcIRMAASurcharge(rows[i - 2].irmaaMagi, rows[i].p1age, rows[i].p2age, retiree);
      expect(rows[i].irmaaSurcharge, `year ${rows[i].year}`).toBeCloseTo(priced, -1);
    }
  });

  it('a one-off income year raises the surcharge two years later, not the same year', () => {
    const rows = calcProjection(retiree);
    const byYear = (y: number) => rows.find(r => r.year === y)!;
    expect(byYear(2029).irmaaMagi).toBeGreaterThan(byYear(2027).irmaaMagi);
    expect(byYear(2029).irmaaSurcharge).toBeLessThan(byYear(2031).irmaaSurcharge);
  });

  const retiringAt65 = (appeal: 0 | 1): FireInputs => ({
    ...BASE, p2Enabled: 0, filingStatus: 'single',
    p1Age: 62, p1BirthYear: 1964, p1RetireAge: 65, p1LifeExp: 90, p1Salary: 300_000, p1SalaryGrowth: 0,
    p1SS: 30_000, p1SSAge: 70, p1Trad401kBalance: 1_000_000, p1TaxableBalance: 400_000,
    p1CashBalance: 50_000, annualSpend: 60_000, currentAnnualSpend: 60_000, acaHouseholdSize: 1,
    irmaaLifeChangeAppeal: appeal,
  });

  it('without the SSA-44 appeal, the retirement year and the year after are priced from the working years before them', () => {
    const rows = calcProjection(retiringAt65(0));
    const at = (age: number) => rows.find(r => r.p1age === age)!;
    expect(at(65).irmaaSurcharge).toBeGreaterThan(0);
    expect(at(66).irmaaSurcharge).toBeGreaterThan(0);
    expect(at(67).irmaaSurcharge).toBe(0);
  });

  it('with the SSA-44 appeal, those two years are priced from their own (retired) income instead', () => {
    const rows = calcProjection(retiringAt65(1));
    const at = (age: number) => rows.find(r => r.p1age === age)!;
    expect(at(65).irmaaSurcharge).toBe(0);
    expect(at(66).irmaaSurcharge).toBe(0);
    expect(at(65).irmaaSurcharge).toBeLessThan(calcProjection(retiringAt65(0)).find(r => r.p1age === 65)!.irmaaSurcharge);
  });
});

describe('calcIRMAASurcharge', () => {
  const MFJ = { ...BASE, filingStatus: 'mfj' as const };
  const SINGLE = { ...BASE, filingStatus: 'single' as const, p2Enabled: 0 as const };

  it('tiers 1–4 start above their threshold; the top tier starts at it (42 USC 1395r(i)(3)(C))', () => {
    const topSingle = SINGLE.irmaaSingleThresholds[4];
    const topMFJ = MFJ.irmaaMFJThresholds[4];
    expect(calcIRMAASurcharge(topSingle - 1, 66, 0, SINGLE)).toBeLessThan(calcIRMAASurcharge(topSingle, 66, 0, SINGLE));
    expect(calcIRMAASurcharge(topMFJ - 1, 66, 66, MFJ)).toBeLessThan(calcIRMAASurcharge(topMFJ, 66, 66, MFJ));
    expect(calcIRMAASurcharge(topMFJ, 66, 66, MFJ)).toBe(calcIRMAASurcharge(topMFJ + 1_000_000, 66, 66, MFJ));
    const first = MFJ.irmaaMFJThresholds[0];
    expect(calcIRMAASurcharge(first, 66, 66, MFJ)).toBe(0);
    expect(calcIRMAASurcharge(first + 1, 66, 66, MFJ)).toBeGreaterThan(0);
  });

  it('returns 0 when neither person is Medicare-age', () => {
    // Both ages 40 and 38 — well below 65
    expect(calcIRMAASurcharge(300_000, 40, 38, MFJ)).toBe(0);
  });

  it('returns 0 at tier 0 (MAGI below MFJ first threshold of $224k)', () => {
    // P1 age 65, P2 age 63 — only P1 on Medicare; MAGI below threshold
    expect(calcIRMAASurcharge(200_000, 65, 63, MFJ)).toBe(0);
  });

  it('returns correct tier 1 surcharge for one Medicare-eligible person (MFJ)', () => {
    // MAGI just above $224k → tier 1; P1 on Medicare, P2 not (age 63)
    // tier 1: partB=83.70, partD=15.40 → monthly=99.10 → annual=1189.20
    const surcharge = calcIRMAASurcharge(225_000, 65, 63, MFJ);
    expect(surcharge).toBeCloseTo((83.7 + 15.4) * 12 * 1, 1);
  });

  it('returns tier 4 surcharge between the $410k and $750k MFJ thresholds', () => {
    // MAGI $500k → tier 4; only P1 on Medicare
    // tier 4: partB=460.60, partD=88.30 → monthly=548.90 → annual=6586.80
    const surcharge = calcIRMAASurcharge(500_000, 65, 63, MFJ);
    expect(surcharge).toBeCloseTo((460.6 + 88.3) * 12 * 1, 1);
  });

  it('returns tier 5 surcharge above the top MFJ threshold ($750k)', () => {
    // MAGI above $750k → tier 5 (Medicare's highest); only P1 on Medicare
    // tier 5: partB=502.40, partD=96.40 → monthly=598.80 → annual=7185.60
    const surcharge = calcIRMAASurcharge(800_000, 65, 63, MFJ);
    expect(surcharge).toBeCloseTo((502.4 + 96.4) * 12 * 1, 1);
  });

  it('doubles the surcharge when both partners are Medicare-eligible', () => {
    // Both age 66; MAGI just above $224k → tier 1 × 2 people
    const one = calcIRMAASurcharge(225_000, 66, 63, MFJ); // only P1
    const two = calcIRMAASurcharge(225_000, 66, 66, MFJ); // both
    expect(two).toBeCloseTo(one * 2, 1);
  });

  it('uses single thresholds when filing status is single', () => {
    // Single first threshold is $112k; MAGI=$113k should hit tier 1
    const surcharge = calcIRMAASurcharge(113_000, 65, 63, SINGLE);
    expect(surcharge).toBeCloseTo((83.7 + 15.4) * 12 * 1, 1);
  });

  it('returns 0 when p2Enabled is 0 even if p2 age is Medicare-eligible', () => {
    // p2 age 70 but p2Enabled=0 → should not count toward surcharge. MAGI $225k is above the
    // $224k MFJ first threshold, so tier 1 applies: (83.70 + 15.40) × 12 = $1,189.20 for one person.
    const withP2Disabled = { ...MFJ, p2Enabled: 0 as const };
    const surchargeNoP2 = calcIRMAASurcharge(225_000, 65, 70, withP2Disabled, false);
    const surchargeWithP2 = calcIRMAASurcharge(225_000, 65, 70, MFJ);
    expect(surchargeNoP2).toBeCloseTo(1189.2, 2);
    expect(surchargeWithP2).toBeCloseTo(2378.4, 2);
  });
});

// No growth and no inflation: a taxable balance entered at 0% gain never gains (growth adds gain, and inflation shrinks
// the real cost basis), so its sales add nothing to MAGI.
const NO_TAXABLE_GAIN = { taxableGainFraction: 0, returnAccum: 0, returnRetire: 0, inflation: 0 };

describe('projection wiring for the ACA subsidy', () => {
  it('leaves totalHC at the flat estimate when no benchmark premium is on file', () => {
    // Default BASE: benchmarkPremium is 0, so there is no pricing data to override with —
    // totalHC should be exactly the flat p1HCCost + p2HCCost, same as before this feature.
    // p1age 62 (p2age 60, 2-year gap): both retired at their p1/p2RetireAge of 60.
    const I: FireInputs = { ...BASE, p1RothConvertAmt: 40000, p1RothConvertOn: 1 as const, p1RothConvertStartAge: 60, p1RothConvertEndAge: 65 };
    const row = calcProjection(I).find((r) => r.p1age === 62)!;
    expect(row.totalHC).toBe(BASE.p1HCCost + BASE.p2HCCost);
  });

  it('substitutes a subsidized premium for the flat estimate inside the 100-400% FPL band', () => {
    // Both retired pre-Medicare at 62/60 with no salary, pension, SS or windfall income at this
    // age. MAGI is the $40k Roth conversion (spending comes from a taxable balance with no gain),
    // under 400% FPL -> a subsidized net premium, far below the flat $12k + $12k estimate.
    const I: FireInputs = {
      ...BASE,
      benchmarkPremium: 22000, p1TaxableBalance: 5_000_000, p2TaxableBalance: 0, ...NO_TAXABLE_GAIN,
      p1RothConvertAmt: 40000, p1RothConvertOn: 1 as const, p1RothConvertStartAge: 60, p1RothConvertEndAge: 65,
    };
    const row = calcProjection(I).find((r) => r.p1age === 62)!;
    expect(row.acaFplPct).toBeLessThanOrEqual(4);
    expect(row.totalHC).toBeLessThan((BASE.p1HCCost + BASE.p2HCCost) / 3);
    expect(row.totalHC).toBeGreaterThan(0);
  });

  it('charges the full benchmark premium above the 400% FPL cliff', () => {
    const I: FireInputs = {
      ...BASE,
      benchmarkPremium: 30000,
      p1RothConvertAmt: 200000, p1RothConvertOn: 1 as const, p1RothConvertStartAge: 60, p1RothConvertEndAge: 65,
    };
    const row = calcProjection(I).find((r) => r.p1age === 62)!;
    expect(row.totalHC).toBeCloseTo(30000, 0);
  });

  it('p1hc + p2hc + irmaaSurcharge still sums to totalHC when the ACA override is active', () => {
    const I: FireInputs = {
      ...BASE,
      benchmarkPremium: 22000,
      p1RothConvertAmt: 40000, p1RothConvertOn: 1 as const, p1RothConvertStartAge: 60, p1RothConvertEndAge: 65,
    };
    const row = calcProjection(I).find((r) => r.p1age === 62)!;
    // Each column is rounded to the dollar independently, so the sum can sit $1 off the total.
    expect(Math.abs(row.p1hc + row.p2hc + row.irmaaSurcharge - row.totalHC)).toBeLessThanOrEqual(1);
  });

  it('does not touch a Medicare-eligible partner\'s cost, only the pre-Medicare partner\'s', () => {
    // p1Age 40, p2Age 38 in BASE (2-year gap): at p1age 66, p2age 64 -> P1 is on Medicare,
    // P2 is still pre-Medicare and retired. Only P2's slice should move with the subsidy.
    const flat: FireInputs = { ...BASE, p1RothConvertAmt: 40000, p1RothConvertOn: 1 as const, p1RothConvertStartAge: 60, p1RothConvertEndAge: 70 };
    const withACA: FireInputs = { ...flat, benchmarkPremium: 22000 };
    const flatRow = calcProjection(flat).find((r) => r.p1age === 66)!;
    const acaRow = calcProjection(withACA).find((r) => r.p1age === 66)!;
    expect(acaRow.p1hc).toBeCloseTo(flatRow.p1hc, 0); // Medicare cost untouched
    expect(acaRow.p2hc).not.toBeCloseTo(flatRow.p2hc, 0); // pre-Medicare slice overridden
  });

  it("a Medicare-eligible partner's Social Security still counts toward household ACA MAGI, moving the pre-Medicare partner's priced premium — joint-return MAGI (IRC §36B(d)(2)(B); Form 8962 Worksheet 1-1) doesn't exempt a spouse's income just because that spouse is on Medicare rather than the one enrolled in the ACA plan", () => {
    // Same mixed-age couple as the test above: p1age 66 (Medicare, collecting SS since 65),
    // p2age 64 (pre-Medicare, retired, priced against the ACA subsidy schedule).
    const base: FireInputs = {
      ...BASE, p1RothConvertAmt: 40000, p1RothConvertOn: 1 as const, p1RothConvertStartAge: 60, p1RothConvertEndAge: 70,
      benchmarkPremium: 22000, p1SSAge: 65, p2SS: 0,
      p1TaxableBalance: 5_000_000, p2TaxableBalance: 0, ...NO_TAXABLE_GAIN,
    };
    const withoutP1SS: FireInputs = { ...base, p1SS: 0 };
    const withP1SS: FireInputs = { ...base, p1SS: 40000 };
    const rowWithout = calcProjection(withoutP1SS).find((r) => r.p1age === 66)!;
    const rowWith = calcProjection(withP1SS).find((r) => r.p1age === 66)!;
    // More household MAGI from P1's SS pushes P2's priced premium up (less subsidy) even
    // though P1 is the one on Medicare — the pre-fix code excluded P1's SS entirely once
    // p1age >= 65, leaving p2hc unchanged regardless of p1SS.
    expect(rowWith.p2hc).toBeGreaterThan(rowWithout.p2hc);
  });

  it('moves with an active RSU grant on the still-working partner', () => {
    // P1 retired pre-Medicare, P2 still working with an RSU grant as the only delta — RSU
    // flows into ssOtherIncome -> acaMagi, moving the household's spot on the subsidy curve
    // from below the 100% FPL floor (no subsidy, full benchmark premium) into the
    // subsidized 100-400% FPL band.
    // NO_TAXABLE_GAIN isolates the RSU's own MAGI contribution from P1's own
    // taxable-account retirement draw, which now also realizes real, MAGI-counting gain
    // (accounts.ts's taxable kind) — not what this test means to isolate.
    const I: FireInputs = { ...BASE, p1RetireAge: 60, p2RetireAge: 90, p2Salary: 0, benchmarkPremium: 22000, ...NO_TAXABLE_GAIN };
    const withoutRSU: FireInputs = { ...I, p2RsuGrants: [] };
    const withRSU: FireInputs = { ...I, p2RsuGrants: [{ label: 'RSU', annualVestValue: 50000, startAge: 36, endAge: 65 }] };
    // p1age 62 / p2age 60 (BASE's 2-year gap)
    const rowWithout = calcProjection(withoutRSU).find((r) => r.p1age === 62)!;
    const rowWith = calcProjection(withRSU).find((r) => r.p1age === 62)!;
    expect(rowWith.totalHC).toBeLessThan(rowWithout.totalHC);
    expect(rowWith.totalHC).toBeGreaterThan(0);
  });
});

describe('per-year ACA figures on the projection row', () => {
  // BASE ages are 40/38, so p1age 62 is p2age 60.
  const atP1 = (I: FireInputs, age: number) => calcProjection(I).find((r) => r.p1age === age)!;
  // Spending comes from a MAGI-free taxable balance (no realized gain), so withdrawals don't muddy what each test isolates.
  const funded = { p1TaxableBalance: 5_000_000, p2TaxableBalance: 0, ...NO_TAXABLE_GAIN };

  it('is zeroed while nobody is retired and under 65', () => {
    const row = atP1({ ...BASE, benchmarkPremium: 22000 }, 50);
    expect(row.acaApplies).toBe(false);
    expect([row.acaWages, row.acaMagi, row.acaFplPct, row.acaCapPct, row.acaSubsidy, row.acaNetPremium]).toEqual([0, 0, 0, 0, 0, 0]);
  });

  it('is zeroed once everyone is on Medicare', () => {
    expect(atP1({ ...BASE, benchmarkPremium: 22000 }, 70).acaApplies).toBe(false);
  });

  it('counts only the still-working spouse\'s wages once P1 has retired', () => {
    const I: FireInputs = { ...BASE, p1RetireAge: 60, p2RetireAge: 90, p2Salary: 80000, p2SalaryGrowth: 0, p2Bonus: 0, p2RsuGrants: [], p2BreakStartAge: 0, p2ContribRate: 0, p2HSAEmployee: 0, ...funded };
    const row = atP1(I, 62);
    expect(row.acaApplies).toBe(true);
    expect(row.acaWages).toBeCloseTo(80000, 0);
    expect(row.acaMagi).toBeGreaterThanOrEqual(80000);
  });

  it('takes a working spouse\'s pre-tax 401(k) and HSA deferrals out of ACA MAGI, as AGI does', () => {
    const none: FireInputs = { ...BASE, p1RetireAge: 60, p2RetireAge: 90, p2Salary: 80000, p2SalaryGrowth: 0, p2Bonus: 0, p2RsuGrants: [], p2BreakStartAge: 0, p2ContribRate: 0, p2HSAEmployee: 0, ...funded };
    const deferring: FireInputs = { ...none, p2ContribRate: 0.05, p2HSAEmployee: 2000 };
    const a = atP1(none, 62);
    const b = atP1(deferring, 62);
    expect(a.acaWages).toBeCloseTo(80000, 0);
    expect(b.acaWages).toBeCloseTo(80000 - 4000 - 2000, 0);
    expect(a.acaMagi - b.acaMagi).toBeGreaterThanOrEqual(5900);
    expect(a.acaMagi - b.acaMagi).toBeLessThanOrEqual(6100);
  });

  it('counts no deferrals for a retired partner', () => {
    const I: FireInputs = { ...BASE, p1RetireAge: 60, p2RetireAge: 60, p1ContribRate: 0.2, p2ContribRate: 0.2, p1HSAEmployee: 3000, p2HSAEmployee: 3000 };
    expect(atP1(I, 62).acaWages).toBe(0);
  });

  it('drops the spouse\'s wages from MAGI in the year she reaches her retire age, not before', () => {
    const I: FireInputs = {
      ...BASE, p1RetireAge: 50, p2RetireAge: 56, p2Salary: 80000, p2SalaryGrowth: 0, p2Bonus: 0, p2RsuGrants: [], p2BreakStartAge: 0, p2ContribRate: 0, p2HSAEmployee: 0,
      p1RothConvertAmt: 0, p1BridgeIncome: 0, ...funded,
    };
    const lastWorking = atP1(I, 57); // p2age 55
    const firstRetired = atP1(I, 58); // p2age 56
    expect(lastWorking.acaWages).toBeCloseTo(80000, 0);
    expect(firstRetired.acaWages).toBe(0);
    expect(firstRetired.acaMagi).toBeLessThan(lastWorking.acaMagi - 70000);
  });

  it('adds Roth conversions and bridge income only inside their own windows', () => {
    const none: FireInputs = {
      ...BASE, p1RetireAge: 60, p2RetireAge: 60, ...funded, acaCapitalGains: 0,
      p1RothConvertAmt: 0, p1BridgeIncome: 0,
    };
    const windows: FireInputs = {
      ...none,
      p1RothConvertAmt: 30000, p1RothConvertOn: 1 as const, p1RothConvertStartAge: 60, p1RothConvertEndAge: 62,
      p1BridgeIncome: 10000, p1BridgeStartAge: 61, p1BridgeEndAge: 63,
    };
    const lift = (age: number) => atP1(windows, age).acaMagi - atP1(none, age).acaMagi;
    expect(lift(60)).toBeGreaterThanOrEqual(30000);
    expect(lift(60)).toBeLessThan(40000);
    expect(lift(61)).toBeGreaterThanOrEqual(40000);
    expect(lift(62)).toBeGreaterThanOrEqual(10000);
    expect(lift(62)).toBeLessThan(20000);
    expect(lift(63)).toBeLessThan(5000);
  });

  it('reports MAGI and FPL % even with no benchmark premium on file, but leaves the premium fields at 0', () => {
    const row = atP1({ ...BASE, benchmarkPremium: 0, p1RothConvertAmt: 40000, p1RothConvertOn: 1 as const, p1RothConvertStartAge: 60, p1RothConvertEndAge: 65 }, 62);
    expect(row.acaMagi).toBeGreaterThan(0);
    expect(row.acaFplPct).toBeGreaterThan(0);
    expect(row.acaSubsidy).toBe(0);
    expect(row.acaNetPremium).toBe(0);
  });

  it('reports a subsidy and a net premium that add back to the benchmark inside the 100-400% FPL band', () => {
    const I: FireInputs = { ...BASE, benchmarkPremium: 22000, ...funded, p1RothConvertAmt: 40000, p1RothConvertOn: 1 as const, p1RothConvertStartAge: 60, p1RothConvertEndAge: 65 };
    const row = atP1(I, 62);
    expect(row.acaFplPct).toBeGreaterThan(1);
    expect(row.acaFplPct).toBeLessThan(4);
    expect(row.acaSubsidy).toBeGreaterThan(0);
    // Both enrolled -> the full benchmark, only scaled by healthcare growth (>= 1).
    expect(row.acaNetPremium + row.acaSubsidy).toBeGreaterThanOrEqual(21999);
    expect(row.acaNetPremium + row.acaSubsidy).toBeLessThan(22000 * 1.5);
    expect(row.acaCapPct).toBeGreaterThan(0);
  });
});

describe('ACA MAGI counts the year\'s own withdrawals', () => {
  const retired: FireInputs = {
    ...BASE, p1RetireAge: 60, p2RetireAge: 60, benchmarkPremium: 24_000,
    p1Trad401kBalance: 0, p2Trad401kBalance: 0, p1TradIraBalance: 0, p2TradIraBalance: 0,
    p1TaxableBalance: 2_000_000, p2TaxableBalance: 0, p1RothIraBalance: 0, p2RothIraBalance: 0,
    p1HsaBalance: 0, p2HsaBalance: 0, p1CashBalance: 0, p2CashBalance: 0,
    acaCapitalGains: 0, p1RothConvertAmt: 0, p1BridgeIncome: 0, p1SS: 0, p2SS: 0,
    returnAccum: 0, returnRetire: 0, inflation: 0,
  };
  const at62 = (I: FireInputs) => calcProjection(I).find((r) => r.p1age === 62)!;

  it('reports the realized gain on taxable withdrawals in the row\'s ACA MAGI, not just the premium-settlement draw', () => {
    const noGain = at62({ ...retired, taxableGainFraction: 0 });
    const halfGain = at62({ ...retired, taxableGainFraction: 0.5 });
    expect(noGain.acaMagi).toBeLessThan(5_000);
    expect(halfGain.acaMagi).toBeGreaterThan(0.4 * halfGain.netDraw);
  });

  it('prices the premium on that MAGI when only one partner is on a plan and the other is on Medicare', () => {
    // p1 is 66 (Medicare) and p2 is 56 at p1age 66; both retired. With no gain the household sits
    // under 100% FPL outside an expansion state — no credit, full benchmark. The withdrawal's gain
    // lifts MAGI into the credit range, and the premium must come down to match the row's own figure.
    const I: FireInputs = { ...retired, p1Age: 56, p2Age: 46, p1RetireAge: 50, p2RetireAge: 40 };
    const row = calcProjection({ ...I, taxableGainFraction: 0.5 }).find((r) => r.p1age === 66)!;
    const lowRow = calcProjection({ ...I, taxableGainFraction: 0 }).find((r) => r.p1age === 66)!;
    expect(row.p1ret && row.p1age >= 65 && row.p2age < 65).toBe(true);
    expect(row.acaMagi).toBeGreaterThan(lowRow.acaMagi + 5_000);
    expect(lowRow.p2hc).toBeCloseTo(12_000, 0);
    expect(row.p2hc).toBeLessThan(lowRow.p2hc);
    expect(row.acaCorrectionDelta).toBeLessThan(0);
    expect(row.p2hc).toBeCloseTo(row.acaNetPremium, -1);
  });

  it('banks the part of a draw that the settled premium credit no longer needs, instead of losing it', () => {
    // Pre-draw MAGI is 0, so the draw is sized on the full benchmark premium. The draw's own gain then
    // lifts MAGI into the credit range and the premium comes down; the surplus must stay in the portfolio.
    const row = at62({ ...retired, taxableGainFraction: 0.5 });
    expect(row.acaCorrectionDelta).toBeLessThan(-1_000);
    expect(-(row.mcFlow ?? 0)).toBeCloseTo(row.netDraw + row.ordinaryTax + row.ltcgTax + row.acaCorrectionDelta, -1);
  });

  it('reports no premium credit for a year in the Medicaid range of an expansion state', () => {
    const row = at62({ ...retired, acaStateExpanded: 1, taxableGainFraction: 0, acaCapitalGains: 26_000 });
    expect(row.acaFplPct).toBeGreaterThan(1);
    expect(row.acaFplPct).toBeLessThan(1.38);
    expect(row.acaNetPremium).toBe(0);
    expect(row.acaSubsidy).toBe(0);
    expect(row.acaCapPct).toBe(0);
  });

  it('taxes gains realised from a taxable draw once, at the gains rates, not also as ordinary income', () => {
    // MFJ living on $80,000 from a taxable account at a 50% gain share: $40,000 of gains, all inside the
    // standard deduction plus the 0% gains band, so no federal tax is owed.
    const I: FireInputs = {
      ...retired, p1Age: 56, p2Age: 56, p1RetireAge: 56, p2RetireAge: 56, filingStatus: 'mfj',
      p1TaxableBalance: 3_000_000, p2TaxableBalance: 0, annualSpend: 80_000, taxableGainFraction: 0.5,
      p1SS: 0, p2SS: 0, p1HCCost: 0, p2HCCost: 0, benchmarkPremium: 0, stateTaxRate: 0, stateTaxSelection: null,
    };
    const row = calcProjection(I).find((r) => r.p1age === 58)!;
    expect(row.ordinaryTax).toBe(0);
    expect(row.ltcgTax).toBe(0);
  });

  it('counts a one-time life expense drawn from taxable in the year\'s ACA MAGI', () => {
    const exp = [{ label: 'Wedding', amount: 100_000, person: 'p1' as const, age: 62 }];
    const base = at62({ ...retired, taxableGainFraction: 0.5 });
    const withExp = at62({ ...retired, taxableGainFraction: 0.5, lifeExpenses: exp });
    expect(withExp.acaMagi).toBeGreaterThan(base.acaMagi + 40_000);
  });

  it('taxes a one-time life expense drawn from a 401(k) and counts it in MAGI', () => {
    const from401k: FireInputs = { ...retired, p1TaxableBalance: 0, p1Trad401kBalance: 2_000_000 };
    const base = at62(from401k);
    const withExp = at62({ ...from401k, lifeExpenses: [{ label: 'Wedding', amount: 100_000, person: 'p1' as const, age: 62 }] });
    expect(withExp.ordinaryTax).toBeGreaterThan(base.ordinaryTax + 3_000);
    expect(withExp.irmaaMagi).toBeGreaterThanOrEqual(base.irmaaMagi + 99_000);
  });

  it('counts a 401(k) withdrawal in ACA MAGI like any other pre-tax draw', () => {
    const with401k: FireInputs = { ...retired, p1TaxableBalance: 0, p1Trad401kBalance: 2_000_000 };
    const row = at62(with401k);
    expect(row.acaMagi).toBeGreaterThan(0.8 * row.netDraw);
  });
});

describe('acaTaxFreeFirst: drawing Roth first in ACA years', () => {
  const base: FireInputs = {
    ...BASE, p1RetireAge: 60, p2RetireAge: 60, benchmarkPremium: 24_000,
    p1Trad401kBalance: 1_500_000, p2Trad401kBalance: 0, p1TradIraBalance: 0, p2TradIraBalance: 0,
    p1TaxableBalance: 600_000, p2TaxableBalance: 0, p1RothIraBalance: 1_500_000, p2RothIraBalance: 0,
    p1HsaBalance: 0, p2HsaBalance: 0, p1CashBalance: 0, p2CashBalance: 0,
    acaCapitalGains: 0, p1RothConvertAmt: 0, p1SS: 0, p2SS: 0,
    // $40k of bridge income puts the household above 100% FPL outside an expansion state before any withdrawal.
    p1BridgeIncome: 40_000, p1BridgeStartAge: 55, p1BridgeEndAge: 70,
    taxableGainFraction: 0.5, annualSpend: 80_000, currentAnnualSpend: 80_000,
    returnAccum: 0, returnRetire: 0, inflation: 0,
  };
  const at62 = (I: FireInputs) => calcProjection(I).find((r) => r.p1age === 62)!;

  it('ranks Roth first, then taxable, 457(b), pre-tax, HSA in the ACA draw context', () => {
    const order = drawContextMembers('retirementWaterfallAca').filter((m) => m.person === 'p1').map((m) => m.kind);
    expect(order.slice(0, 2)).toEqual(['rothIra', 'roth401k']);
    expect(order.indexOf('taxable')).toBeLessThan(order.indexOf('457b'));
    expect(order.indexOf('457b')).toBeLessThan(order.indexOf('trad401k'));
    expect(order[order.length - 1]).toBe('hsa');
  });

  it('is off by default and changes nothing', () => {
    const row = at62(base);
    expect(row.acaTaxFreeFirst).toBe(false);
    expect(at62({ ...base, acaTaxFreeFirst: 0 }).p1Roth).toBe(row.p1Roth);
  });

  it('draws Roth before taxable in an ACA year the credit is reachable, keeping MAGI and the premium down', () => {
    const off = at62(base);
    const on = at62({ ...base, acaTaxFreeFirst: 1 });
    expect(on.acaTaxFreeFirst).toBe(true);
    expect(on.p1Roth).toBeLessThan(off.p1Roth);
    expect(on.p1Taxable).toBeGreaterThan(off.p1Taxable);
    expect(on.acaMagi).toBeLessThan(off.acaMagi);
    expect(on.acaFplPct).toBeLessThan(4);
    expect(on.acaSubsidy).toBeGreaterThan(off.acaSubsidy);
    expect(on.p1hc + on.p2hc).toBeLessThan(off.p1hc + off.p2hc);
  });

  it('leaves the ordinary order outside an expansion state when income before withdrawals is under 100% FPL (the coverage gap)', () => {
    const noIncome: FireInputs = { ...base, p1BridgeIncome: 0, acaStateExpanded: 0 };
    expect(at62({ ...noIncome, acaTaxFreeFirst: 1 }).acaTaxFreeFirst).toBe(false);
    expect(at62({ ...noIncome, acaStateExpanded: 1, acaTaxFreeFirst: 1 }).acaTaxFreeFirst).toBe(true);
  });

  it('leaves the ordinary order when no benchmark premium is on file', () => {
    const row = at62({ ...base, acaTaxFreeFirst: 1, benchmarkPremium: 0 });
    expect(row.acaTaxFreeFirst).toBe(false);
    expect(row.p1Roth).toBe(at62(base).p1Roth);
  });

  it('leaves the ordinary order once income already fixed for the year is over the cliff', () => {
    const over: FireInputs = { ...base, acaCapitalGains: 200_000 };
    const row = at62({ ...over, acaTaxFreeFirst: 1 });
    expect(row.acaTaxFreeFirst).toBe(false);
    expect(row.p1Roth).toBe(at62(over).p1Roth);
  });

  it('leaves the ordinary order in the year a home sale\'s taxable gain alone puts income over the cliff', () => {
    const sale: FireInputs = {
      ...base, p1Salary: 0, p2Salary: 0, p1Bonus: 0, p2Bonus: 0, homeEnabled: 1, homePurchasePrice: 400_000, homeDownPct: 1, homeMortgageRate: 0.06, homeMortgageTerm: 30,
      homePurchaseP1Age: 40, homeAppreciation: 0.08, homePropertyTaxPct: 0, homeInsuranceMaint: 0, homeKeepAtRetire: 0,
    };
    const at60 = (I: FireInputs) => calcProjection(I).find((r) => r.p1age === 60)!;
    const row = at60({ ...sale, acaTaxFreeFirst: 1 });
    expect(row.acaMagi).toBeGreaterThan(400_000);
    expect(row.acaTaxFreeFirst).toBe(false);
    expect(row.p1Roth).toBe(at60(sale).p1Roth);
    expect(at60({ ...sale, homeKeepAtRetire: 1, acaTaxFreeFirst: 1 }).acaTaxFreeFirst).toBe(true);
  });

  it('leaves the ordinary order in years nobody is on a marketplace plan', () => {
    const rows = calcProjection({ ...base, acaTaxFreeFirst: 1 });
    expect(rows.filter((r) => !r.acaApplies).every((r) => !r.acaTaxFreeFirst)).toBe(true);
    expect(rows.filter((r) => r.acaApplies).some((r) => r.acaTaxFreeFirst)).toBe(true);
  });
  it('ranks every pre-tax kind, then taxable, then Roth, then HSA in the pre-tax-first draw context', () => {
    const order = drawContextMembers('retirementWaterfallPretaxFirst').filter((m) => m.person === 'p1').map((m) => m.kind);
    const at = (k: string) => order.indexOf(k as (typeof order)[number]);
    for (const pretax of ['457b', 'trad401k', 'tradIra', 'solo401k', 'sepIra', 'simpleIra']) expect(at(pretax)).toBeLessThan(at('taxable'));
    expect(at('taxable')).toBeLessThan(at('rothIra'));
    expect(at('taxable')).toBeLessThan(at('roth401k'));
    expect(Math.max(at('rothIra'), at('roth401k'))).toBeLessThan(at('hsa'));
    expect(order[order.length - 1]).toBe('hsa');
  });

  it('retirementPretaxFirst draws pre-tax before taxable and Roth, and the ACA order still wins in an ACA year', () => {
    // Both retire at 62, so no earlier year draws on the two plans differently.
    const noAca = { ...base, benchmarkPremium: 0, p1RetireAge: 62 };
    const off = at62(noAca);
    const on = at62({ ...noAca, retirementPretaxFirst: 1 });
    expect(on.p1k401).toBeLessThan(off.p1k401);
    expect(on.p1Taxable).toBeGreaterThan(off.p1Taxable);
    expect(on.p1Roth).toBe(off.p1Roth);
    const aca = at62({ ...base, p1RetireAge: 62, acaTaxFreeFirst: 1 });
    const both = at62({ ...base, p1RetireAge: 62, acaTaxFreeFirst: 1, retirementPretaxFirst: 1 });
    expect(both.acaTaxFreeFirst).toBe(true);
    expect(both.p1Roth).toBe(aca.p1Roth);
    expect(both.p1k401).toBe(aca.p1k401);
    expect(at62({ ...base, retirementPretaxFirst: 0 })).toEqual(at62(base));
  });
});

describe('acaTaxFreeFirst: taxable, then Roth (mode 2)', () => {
  const base: FireInputs = {
    ...BASE, p1RetireAge: 60, p2RetireAge: 60, benchmarkPremium: 24_000,
    p1Trad401kBalance: 1_500_000, p2Trad401kBalance: 0, p1TradIraBalance: 0, p2TradIraBalance: 0,
    p1TaxableBalance: 100_000, p2TaxableBalance: 0, p1RothIraBalance: 1_500_000, p2RothIraBalance: 0,
    p1HsaBalance: 0, p2HsaBalance: 0, p1CashBalance: 0, p2CashBalance: 0,
    acaCapitalGains: 0, p1RothConvertAmt: 0, p1SS: 0, p2SS: 0,
    p1BridgeIncome: 40_000, p1BridgeStartAge: 55, p1BridgeEndAge: 70,
    taxableGainFraction: 0.5, annualSpend: 80_000, currentAnnualSpend: 80_000,
    returnAccum: 0, returnRetire: 0, inflation: 0,
  };
  const at = (I: FireInputs, age: number) => calcProjection(I).find((r) => r.p1age === age)!;

  it('ranks taxable first, then Roth, then 457(b), pre-tax and HSA', () => {
    const order = drawContextMembers('retirementWaterfallAcaTaxable').filter((m) => m.person === 'p1').map((m) => m.kind);
    expect(order.slice(0, 3)).toEqual(['taxable', 'rothIra', 'roth401k']);
    expect(order.indexOf('roth401k')).toBeLessThan(order.indexOf('457b'));
    expect(order.indexOf('457b')).toBeLessThan(order.indexOf('trad401k'));
    expect(order[order.length - 1]).toBe('hsa');
  });

  it('marks the row and draws taxable before Roth in a year the credit is reachable', () => {
    const row = at({ ...base, acaTaxFreeFirst: 2 }, 62);
    expect(row.acaTaxFreeFirst).toBe(true);
    expect(row.p1Roth).toBe(at({ ...base, acaTaxFreeFirst: 0 }, 62).p1Roth);
    expect(row.p1Taxable).toBeLessThan(base.p1TaxableBalance);
  });

  it('spends Roth, not the 401(k), once taxable runs out', () => {
    const off = at({ ...base, acaTaxFreeFirst: 0 }, 66);
    const two = at({ ...base, acaTaxFreeFirst: 2 }, 66);
    expect(two.p1Roth).toBeLessThan(off.p1Roth);
    expect(two.p1k401).toBeGreaterThan(off.p1k401);
    expect(two.acaMagi).toBeLessThan(off.acaMagi);
  });

  it('differs from Roth first: taxable is spent ahead of Roth', () => {
    const one = at({ ...base, acaTaxFreeFirst: 1 }, 62);
    const two = at({ ...base, acaTaxFreeFirst: 2 }, 62);
    expect(two.p1Taxable).toBeLessThan(one.p1Taxable);
    expect(two.p1Roth).toBeGreaterThan(one.p1Roth);
  });

  it('keeps the same gates as Roth first: no benchmark premium, no change', () => {
    const row = at({ ...base, acaTaxFreeFirst: 2, benchmarkPremium: 0 }, 62);
    expect(row.acaTaxFreeFirst).toBe(false);
  });
});

describe('covered by the partner\'s employer plan', () => {
  // P1 (40) retires at 55; P2 (38) works until 58, which is when P1 is 60.
  const base: FireInputs = {
    ...BASE, p1RetireAge: 55, p2RetireAge: 58, p1HCCost: 10_000, p2HCCost: 8_000, benchmarkPremium: 24_000,
    p1CoveredByPartnerPlan: 0, p2CoveredByPartnerPlan: 0, acaStateExpanded: 0,
  };
  const covered: FireInputs = { ...base, p1CoveredByPartnerPlan: 1 };
  const at = (I: FireInputs, age: number) => calcProjection(I).find((r) => r.p1age === age)!;

  it('puts a retired person on the marketplace at retirement when not covered', () => {
    const row = at(base, 57);
    expect(row.p1OnAca).toBe(true);
    expect(row.acaApplies).toBe(true);
    expect(row.p1hc).toBeGreaterThan(0);
  });

  it('charges nothing and starts no ACA year while the partner still works', () => {
    const row = at(covered, 57);
    expect(row.p1ret).toBe(true);
    expect(row.p1OnAca).toBe(false);
    expect(row.acaApplies).toBe(false);
    expect(row.p1hc).toBe(0);
    expect(row.acaNetPremium).toBe(0);
    expect(row.acaMagi).toBe(0);
  });

  it('moves onto the marketplace the year the partner retires', () => {
    const rows = calcProjection(covered);
    const first = rows.find((r) => r.p1OnAca)!;
    expect(first.p1age).toBe(60);
    expect(first.p2ret).toBe(true);
    expect(first.p1hc).toBeGreaterThan(0);
    expect(rows.filter((r) => r.p1age >= 55 && r.p1age < 60).every((r) => !r.p1OnAca && !r.acaApplies)).toBe(true);
  });

  it('changes nothing before retirement or after the partner retires', () => {
    const plain = calcProjection(base);
    const withFlag = calcProjection(covered);
    for (const [a, b] of plain.map((r, i) => [r, withFlag[i]!] as const)) {
      if (a.p1age < 55 || a.p1age >= 60) expect(b.acaNetPremium).toBe(a.acaNetPremium);
    }
  });

  it('covers the other person too, when the first partner is the one still working', () => {
    const I: FireInputs = { ...base, p1RetireAge: 60, p2RetireAge: 50, p2CoveredByPartnerPlan: 1 };
    const rows = calcProjection(I);
    const whileP1Works = rows.filter((r) => r.p2ret && !r.p1ret && r.p2age < 65);
    expect(whileP1Works.length).toBeGreaterThan(0);
    expect(whileP1Works.every((r) => !r.p2OnAca && r.p2hc === 0)).toBe(true);
    expect(rows.find((r) => r.p1ret && r.p2age < 65)!.p2OnAca).toBe(true);
  });

  it('is ignored without a partner in the plan', () => {
    const solo: FireInputs = { ...base, p2Enabled: 0, p1CoveredByPartnerPlan: 1 };
    expect(at(solo, 57).p1OnAca).toBe(true);
  });

  it('lets a covered person go straight to Medicare with no marketplace years', () => {
    const I: FireInputs = { ...base, p1Age: 50, p1RetireAge: 52, p2Age: 33, p2RetireAge: 54, p1CoveredByPartnerPlan: 1 };
    const rows = calcProjection(I);
    expect(rows.some((r) => r.p1OnAca)).toBe(false);
  });

  describe('from 65, while the partner still works', () => {
    // P1 is 65 in 2031 and P2 retires in 2034, when P1 is 68. High spending from pre-tax money puts both over the first IRMAA tier.
    const late: FireInputs = {
      ...BASE, p1Age: 60, p2Age: 55, p1BirthYear: 1966, p2BirthYear: 1971, p1RetireAge: 62, p2RetireAge: 63,
      p1MedicareCost: 5_000, p2MedicareCost: 5_000, annualSpend: 400_000, p1Trad401kBalance: 9_000_000, p1TaxableBalance: 0, p2TaxableBalance: 0,
    };
    const lateCovered: FireInputs = { ...late, p1CoveredByPartnerPlan: 1 };

    it('charges no Medicare cost and no IRMAA surcharge to the covered person', () => {
      const plain = at(late, 66);
      expect(plain.p1hc).toBe(5_000);
      expect(plain.irmaaSurcharge).toBeGreaterThan(0);
      const row = at(lateCovered, 66);
      expect(row.p2ret).toBe(false);
      expect(row.p1hc).toBe(0);
      expect(row.irmaaSurcharge).toBe(0);
      expect(row.totalHC).toBe(0);
    });

    it('charges both from the year the partner retires', () => {
      const row = at(lateCovered, 68);
      expect(row.p2ret).toBe(true);
      expect(row.p1hc).toBe(5_000);
      expect(row.irmaaSurcharge).toBeGreaterThan(0);
    });

    it('covers the second person the same way', () => {
      const I: FireInputs = {
        ...late, p1Age: 55, p2Age: 60, p1BirthYear: 1971, p2BirthYear: 1966, p1RetireAge: 63, p2RetireAge: 62, p2CoveredByPartnerPlan: 1,
      };
      const rows = calcProjection(I);
      const covered = rows.filter((r) => r.p2age >= 65 && r.p2ret && !r.p1ret);
      expect(covered.length).toBeGreaterThan(0);
      expect(covered.every((r) => r.p2hc === 0 && r.irmaaSurcharge === 0)).toBe(true);
      expect(rows.find((r) => r.p1ret && r.p2age >= 65)!.p2hc).toBe(5_000);
    });
  });

  describe('Roth first while on the partner\'s plan', () => {
    const funded: FireInputs = {
      ...covered, p1Trad401kBalance: 1_000_000, p1TradIraBalance: 0, p1TaxableBalance: 400_000, p1RothIraBalance: 600_000,
      p2Trad401kBalance: 0, p2TaxableBalance: 0, p2RothIraBalance: 0, p1HsaBalance: 0, p2HsaBalance: 0, p1CashBalance: 0, p2CashBalance: 0,
      returnAccum: 0, returnRetire: 0, inflation: 0, annualSpend: 200_000, currentAnnualSpend: 200_000, p1SS: 0, p2SS: 0,
    };

    it('sells taxable by default in the covered years', () => {
      const row = at(funded, 57);
      expect(row.p1OnAca).toBe(false);
      expect(row.p1Taxable).toBeLessThan(400_000);
    });

    it('spends Roth instead and sells nothing from taxable', () => {
      const off = at(funded, 57);
      const on = at({ ...funded, coveredYearsRothFirst: 1 }, 57);
      expect(on.p1Taxable).toBe(400_000);
      expect(on.p1Roth).toBeLessThan(off.p1Roth);
    });

    it('only acts in covered years: once the partner retires the ordinary order returns', () => {
      const rows = calcProjection({ ...funded, coveredYearsRothFirst: 1 });
      expect(rows.find((r) => r.p1age === 57)!.acaTaxFreeFirst).toBe(true);
      const later = rows.find((r) => r.p1age === 62)!;
      expect(later.p1OnAca).toBe(true);
      expect(later.acaTaxFreeFirst).toBe(false);
    });

    it('does nothing without a covered person', () => {
      const off = at({ ...funded, p1CoveredByPartnerPlan: 0 }, 57);
      expect(at({ ...funded, p1CoveredByPartnerPlan: 0, coveredYearsRothFirst: 1 }, 57).p1Taxable).toBe(off.p1Taxable);
    });
  });
});

describe('acaCoverageEndsAtAge', () => {
  const I: FireInputs = { ...BASE, p1Age: 47, p2Age: 40, p1RetireAge: 58, p2RetireAge: 59, p1CoveredByPartnerPlan: 1, p2CoveredByPartnerPlan: 0 };

  it('is the person\'s age in the year the partner retires', () => {
    expect(acaCoverageEndsAtAge(I, 'p1')).toBe(66);
  });

  it('is 0 when not covered, without a partner, or once the partner has retired', () => {
    expect(acaCoverageEndsAtAge(I, 'p2')).toBe(0);
    expect(acaCoverageEndsAtAge({ ...I, p2Enabled: 0 }, 'p1')).toBe(0);
    expect(acaCoverageEndsAtAge({ ...I, p2Age: 60 }, 'p1')).toBe(0);
  });

  it('pushes the suggested enrollment age past the coverage years', () => {
    const s = acaSuggest({ ...I, acaQuoteP1: 8000, acaQuoteP2: 7000 }, 40000);
    expect(s.enrollAge.p1).toBeNull();
    expect(s.enrollAge.p2).toBe(59);
    const bound = acaSuggest({ ...I, p1RetireAge: 49, p2Age: 45, p2RetireAge: 52, acaQuoteP1: 8000, acaQuoteP2: 7000 }, 40000);
    expect(bound.enrollAge.p1).toBe(54);
    const retiresLater = acaSuggest({ ...I, p1RetireAge: 56, p2Age: 45, p2RetireAge: 52, acaQuoteP1: 8000, acaQuoteP2: 7000 }, 40000);
    expect(retiresLater.enrollAge.p1).toBe(56);
  });
});

describe('acaBenchmarkShare', () => {
  it('is 1 when both spouses are enrolled', () => {
    expect(acaBenchmarkShare(BASE, true, true)).toBe(1);
  });

  it('is 1 for a single-person household, whichever flags are passed', () => {
    expect(acaBenchmarkShare({ ...BASE, p2Enabled: 0 }, true, false)).toBe(1);
  });

  it('splits by the flat HCCost estimates when only one spouse is enrolled', () => {
    const I: FireInputs = { ...BASE, p1HCCost: 9000, p2HCCost: 27000 };
    expect(acaBenchmarkShare(I, true, false)).toBeCloseTo(0.25, 6);
    expect(acaBenchmarkShare(I, false, true)).toBeCloseTo(0.75, 6);
  });

  it('falls back to half when neither HCCost estimate is filled in', () => {
    expect(acaBenchmarkShare({ ...BASE, p1HCCost: 0, p2HCCost: 0 }, true, false)).toBe(0.5);
  });
});

describe('acaNetPremiumForMagi benchmark share', () => {
  const I: FireInputs = { ...BASE, benchmarkPremium: 20000 };

  it('defaults to the full household benchmark', () => {
    expect(acaNetPremiumForMagi(500000, I)).toBe(20000);
    expect(acaNetPremiumForMagi(500000, I, { benchmarkShare: 1 })).toBe(20000);
  });

  it('prices above the cliff at the enrolled share of the benchmark', () => {
    expect(acaNetPremiumForMagi(500000, I, { benchmarkShare: 0.5 })).toBe(10000);
  });
});

describe('acaScaleAt', () => {
  const I: FireInputs = { ...BASE, healthcareInflationExcess: 0.02, acaIndexingIncomeGrowth: 0.015 };

  it('is 1 in year 0', () => {
    expect(acaScaleAt(I, 0)).toEqual({ healthcareGrowth: 1, capIndex: 1 });
  });

  it('grows premiums by the excess and the caps by excess over income growth', () => {
    const s = acaScaleAt(I, 24);
    expect(s.healthcareGrowth).toBeCloseTo(Math.pow(1.02, 24), 9);
    expect(s.capIndex).toBeCloseTo(Math.pow(1.02 / 1.015, 24), 9);
    expect(s.capIndex).toBeGreaterThan(1);
    expect(s.capIndex).toBeLessThan(s.healthcareGrowth);
  });

  it('holds the caps at today\'s values when income growth equals the healthcare excess', () => {
    expect(acaScaleAt({ ...I, acaIndexingIncomeGrowth: 0.02 }, 30).capIndex).toBeCloseTo(1, 9);
  });

  it('falls back to the default income growth when the input is missing', () => {
    const missing = { ...I, acaIndexingIncomeGrowth: undefined } as unknown as FireInputs;
    expect(acaScaleAt(missing, 10).capIndex).toBeCloseTo(acaScaleAt(I, 10).capIndex, 9);
  });
});

describe('acaNetPremiumForMagi premium growth and cap indexing', () => {
  const I: FireInputs = { ...BASE, benchmarkPremium: 20000, acaStateExpanded: 0 };
  // fpl = 21150 for BASE; 200% FPL -> a subsidized MAGI well under the benchmark
  const capped = 42300;

  it('does not change anything at growth 1 and index 1', () => {
    expect(acaNetPremiumForMagi(capped, I, { healthcareGrowth: 1, capIndex: 1 })).toBe(acaNetPremiumForMagi(capped, I));
  });

  it('does not grow the capped amount with premiums', () => {
    const base = acaNetPremiumForMagi(capped, I);
    expect(base).toBeLessThan(20000);
    expect(acaNetPremiumForMagi(capped, I, { healthcareGrowth: 2 })).toBeCloseTo(base, 6);
  });

  it('grows the full benchmark with premiums above the cliff', () => {
    expect(acaNetPremiumForMagi(500000, I, { healthcareGrowth: 2 })).toBe(40000);
  });

  it('raises the capped amount in proportion to the cap index', () => {
    const base = acaNetPremiumForMagi(capped, I);
    expect(acaNetPremiumForMagi(capped, I, { capIndex: 1.5 })).toBeCloseTo(base * 1.5, 6);
  });

  it('never charges more than the (grown) benchmark however high the indexed cap goes', () => {
    expect(acaNetPremiumForMagi(capped, I, { capIndex: 100, healthcareGrowth: 1.2 })).toBe(24000);
  });

  it('keeps the Medicaid zone free of charge', () => {
    expect(acaNetPremiumForMagi(15000, { ...I, acaStateExpanded: 1 }, { healthcareGrowth: 3, capIndex: 3 })).toBe(0);
  });
});

describe('projection rows price the subsidy with growth on the benchmark only', () => {
  const I: FireInputs = {
    ...BASE, p1RetireAge: 60, p2RetireAge: 60, benchmarkPremium: 26000, ...NO_TAXABLE_GAIN,
    healthcareInflationExcess: 0.02, acaIndexingIncomeGrowth: 0.015,
    p1RothConvertAmt: 40000, p1RothConvertOn: 1 as const, p1RothConvertStartAge: 60, p1RothConvertEndAge: 65,
    p1TaxableBalance: 5_000_000, p2TaxableBalance: 0,
  };
  const row = calcProjection(I).find((r) => r.p1age === 62)!;
  const years = 22; // p1age 62 is 22 years out from p1Age 40
  const { healthcareGrowth, capIndex } = acaScaleAt(I, years);

  it('reports the indexed cap', () => {
    expect(row.acaFplPct).toBeGreaterThan(1);
    expect(row.acaFplPct).toBeLessThan(4);
    expect(row.acaCapPct).toBeCloseTo(acaContribCapPct(form8962FplPct(row.acaFplPct), I.acaCapPcts) * capIndex, 4);
  });

  it('leaves net premium + subsidy equal to the grown benchmark', () => {
    expect(Math.abs(row.acaNetPremium + row.acaSubsidy - 26000 * healthcareGrowth)).toBeLessThanOrEqual(1);
  });

  it('prices the capped net premium as MAGI x indexed cap, not grown again', () => {
    expect(row.acaNetPremium).toBeCloseTo(row.acaMagi * row.acaCapPct, -1);
  });

  it('holds the cap at the 2026 value when income growth equals the healthcare excess', () => {
    const flat = calcProjection({ ...I, acaIndexingIncomeGrowth: 0.02 }).find((r) => r.p1age === 62)!;
    expect(flat.acaCapPct).toBeCloseTo(acaContribCapPct(form8962FplPct(flat.acaFplPct), I.acaCapPcts), 4);
  });
});

describe('projection pricing a lone enrollee while the spouse works', () => {
  const working: FireInputs = {
    ...BASE, p1RetireAge: 60, p2RetireAge: 90, p2Salary: 300000, p2SalaryGrowth: 0, p2SalaryCap: 0,
    benchmarkPremium: 22000, p1RothConvertAmt: 0,
  };
  const atP1 = (I: FireInputs, age: number) => calcProjection(I).find((r) => r.p1age === age)!;

  it('charges the enrolled share of the benchmark, not the whole household figure, above the cliff', () => {
    const half = atP1(working, 62);
    const quarter = atP1({ ...working, p2HCCost: 36000 }, 62); // P1 is 12k of 48k = 25%
    expect(half.acaFplPct).toBeGreaterThan(4);
    expect(half.acaNetPremium / quarter.acaNetPremium).toBeCloseTo(2, 1);
    expect(half.acaNetPremium).toBeLessThan(22000);
    expect(half.acaNetPremium).toBeGreaterThan(0);
  });

  it('charges the whole benchmark once both spouses are retired and enrolled', () => {
    const both = atP1({ ...working, p2RetireAge: 60, p2Salary: 0, taxableGainFraction: 0, acaCapitalGains: 0, p1RothConvertAmt: 400000, p1RothConvertOn: 1 as const, p1RothConvertStartAge: 60, p1RothConvertEndAge: 65 }, 62);
    expect(both.acaFplPct).toBeGreaterThan(4);
    expect(both.acaNetPremium).toBeGreaterThan(atP1(working, 62).acaNetPremium);
  });
});

describe('ACA age curve', () => {
  it('matches the CMS federal default anchors', () => {
    expect(acaAgeFactor(21)).toBe(1);
    expect(acaAgeFactor(40)).toBe(1.278);
    expect(acaAgeFactor(50)).toBe(1.786);
    expect(acaAgeFactor(55)).toBe(2.23);
    expect(acaAgeFactor(64)).toBe(3);
  });

  it('clamps outside the curve', () => {
    expect(acaAgeFactor(5)).toBe(0.765);
    expect(acaAgeFactor(90)).toBe(3);
    expect(acaAgeFactor(Number.NaN)).toBe(0.765);
  });

  it('never decreases with age and holds the 3:1 adult ratio', () => {
    for (let a = 1; a <= 64; a++) expect(acaAgeFactor(a)).toBeGreaterThanOrEqual(acaAgeFactor(a - 1));
    expect(acaAgeFactor(64) / acaAgeFactor(21)).toBe(3);
  });
});

describe('acaBenchmarkAtAge', () => {
  it('scales a quote by the ratio of the age factors', () => {
    expect(acaBenchmarkAtAge(10000, 40, 50)).toBeCloseTo(10000 * 1.786 / 1.278, 6);
  });

  it('is the identity at the same age and in a community-rated state', () => {
    expect(acaBenchmarkAtAge(10000, 45, 45)).toBe(10000);
    expect(acaBenchmarkAtAge(10000, 40, 60, false)).toBe(10000);
  });

  it('round-trips', () => {
    expect(acaBenchmarkAtAge(acaBenchmarkAtAge(8000, 38, 55), 55, 38)).toBeCloseTo(8000, 6);
  });

  it('ignores a missing quote', () => {
    expect(acaBenchmarkAtAge(0, 40, 50)).toBe(0);
    expect(acaBenchmarkAtAge(-5, 40, 50)).toBe(0);
  });
});

describe('acaHouseholdSizeFor', () => {
  it('counts the filer, a partner and dependents', () => {
    expect(acaHouseholdSizeFor(false, 0)).toBe(1);
    expect(acaHouseholdSizeFor(true, 0)).toBe(2);
    expect(acaHouseholdSizeFor(true, 2)).toBe(4);
    expect(acaHouseholdSizeFor(false, -1)).toBe(1);
  });
});

describe('first ACA year, its state and who a partner plan can cover', () => {
  const I: FireInputs = { ...BASE, p2Enabled: 1, p1Age: 45, p2Age: 43, p1RetireAge: 52, p2RetireAge: 54, p1CoveredByPartnerPlan: 0, p2CoveredByPartnerPlan: 0 };

  it('starts when the first person enrolls, later if a partner plan covers them, never at 65 or over', () => {
    expect(acaFirstYearIndex(I)).toBe(7);
    expect(acaFirstYearIndex({ ...I, p1CoveredByPartnerPlan: 1 })).toBe(11);
    expect(acaFirstYearIndex({ ...I, p1Age: 58, p1RetireAge: 55 })).toBe(0);
    expect(acaFirstYearIndex({ ...I, p1RetireAge: 65, p2Enabled: 0 })).toBeNull();
    expect(acaEnrollAge({ ...I, p2Enabled: 0 }, 'p2')).toBeNull();
  });

  it('matches the first ACA row of the projection', () => {
    for (const plan of [I, { ...I, p1CoveredByPartnerPlan: 1 as const }, { ...I, p1RetireAge: 65 }]) {
      const at = calcProjection(plan).findIndex(r => r.acaApplies);
      expect(acaFirstYearIndex(plan)).toBe(at);
    }
  });

  it('reads the state after a move that happens by then', () => {
    const moving = { ...I, stateTaxSelection: materializeStateSnapshot('NY'), stateMoveSelection: materializeStateSnapshot('TX') };
    expect(acaStateCodeOf({ ...moving, stateMoveAge: 52 })).toBe('TX');
    expect(acaStateCodeOf({ ...moving, stateMoveAge: 53 })).toBe('NY');
    expect(acaStateCodeOf({ ...I, stateTaxSelection: 'custom' })).toBeNull();
  });

  it('only the first to retire can be on the other\'s plan, and only before 65', () => {
    expect(partnerPlanCanCover(I, 'p1')).toBe(true);
    expect(partnerPlanCanCover(I, 'p2')).toBe(false);
    expect(partnerPlanCanCover({ ...I, p2RetireAge: 50 }, 'p1')).toBe(false);
    expect(partnerPlanCanCover({ ...I, p1Age: 60, p1RetireAge: 65, p2RetireAge: 60 }, 'p1')).toBe(false);
    expect(partnerPlanCanCover({ ...I, p2Enabled: 0 }, 'p1')).toBe(false);
  });
});

describe('acaSuggest', () => {
  const I: FireInputs = {
    ...BASE, p1Age: 45, p2Age: 43, p1RetireAge: 52, p2RetireAge: 54, p2Enabled: 1,
    acaHouseholdSize: 2, acaStateExpanded: 0, acaQuoteP1: 8000, acaQuoteP2: 7000, acaQuoteOther: 0,
  };

  it('ages each quote to that person\'s enrollment year and sums them', () => {
    const s = acaSuggest(I, 40000);
    expect(s.enrollAge).toEqual({ p1: 52, p2: 54 });
    expect(s.benchmarkP1).toBe(Math.round(8000 * acaAgeFactor(52) / acaAgeFactor(45)));
    expect(s.benchmarkP2).toBe(Math.round(7000 * acaAgeFactor(54) / acaAgeFactor(43)));
    expect(s.benchmarkPremium).toBeCloseTo(s.benchmarkP1 + s.benchmarkP2, -1);
  });

  it('prices the household net premium at the given MAGI and splits it by benchmark share', () => {
    const s = acaSuggest(I, 40000);
    expect(s.netPremium).toBe(Math.round(acaNetPremiumForMagi(40000, { ...I, benchmarkPremium: s.benchmarkPremium })));
    expect(Math.abs(s.p1HCCost + s.p2HCCost - s.netPremium)).toBeLessThanOrEqual(1);
    expect(s.p1HCCost / s.netPremium).toBeCloseTo(s.benchmarkP1 / (s.benchmarkP1 + s.benchmarkP2), 2);
  });

  it('suggests no premium for others on the plan when no adult enrolls, since the projection prices them only with an adult', () => {
    const s = acaSuggest({ ...I, p1RetireAge: 70, p2RetireAge: 70, acaQuoteOther: 3000 }, 40000);
    expect(s.enrollAge).toEqual({ p1: null, p2: null });
    expect(s.benchmarkPremium).toBe(0);
    expect(s.netPremium).toBe(0);
    expect(s.p1HCCost + s.p2HCCost).toBe(0);
  });

  it('adds other members as entered, with no age adjustment', () => {
    const s = acaSuggest({ ...I, acaQuoteOther: 3000 }, 40000);
    expect(s.benchmarkPremium).toBe(acaSuggest(I, 40000).benchmarkPremium + 3000);
  });

  it('does not age-adjust in a community-rated state', () => {
    const s = acaSuggest(I, 40000, false);
    expect(s.benchmarkP1).toBe(8000);
    expect(s.benchmarkP2).toBe(7000);
  });

  it('leaves out anyone on Medicare by their retire age or not in the plan', () => {
    const s = acaSuggest({ ...I, p1Age: 64, p1RetireAge: 66, p2Enabled: 0 }, 40000);
    expect(s.enrollAge).toEqual({ p1: null, p2: null });
    expect(s.benchmarkPremium).toBe(0);
    expect(s.p1HCCost).toBe(0);
  });

  it('uses today\'s age when already retired', () => {
    expect(acaSuggest({ ...I, p1Age: 58, p1RetireAge: 55 }, 40000).enrollAge.p1).toBe(58);
  });

  it('gives a zero net premium in an expansion state below 138% FPL', () => {
    const s = acaSuggest({ ...I, acaStateExpanded: 1 }, 10000);
    expect(s.netPremium).toBe(0);
  });
});

// ── Mutation-testing survivors (`npm run test:mutation`) ────────────────
// Each case pins behaviour that a Stryker mutant changed without any test noticing. Expected
// values come from the statute or by hand, never from the engine's own output.
describe('ACA MAGI components and schedule (mutation survivors, M5)', () => {
  // A retired couple, both 55: no salary, bridge income, RSUs or SS cut. Household of two,
  // so the 2026 HHS guideline is 15,960 + 5,680 = 21,640.
  const R: FireInputs = {
    ...BASE, p1Age: 55, p2Age: 55, p1RetireAge: 50, p2RetireAge: 50,
    ssCutEnabled: 0, acaMagiAuto: 1, acaMAGI: 0, acaHouseholdSize: 2,
    p1TaxableBalance: 0, p2TaxableBalance: 0, benchmarkPremium: 20_000,
  };
  const FPL2 = 21_640;

  it('Social Security claimed before 65 counts at its full gross amount (IRC §36B(d)(2)(B)); not yet claimed by 65, none of it', () => {
    expect(calcACASubsidy({ ...R, p1SSAge: 64 }).magiComponents.ssInMagi).toBe(28_000);
    expect(calcACASubsidy({ ...R, p1SSAge: 65 }).magiComponents.ssInMagi).toBe(0);
    expect(calcACASubsidy({ ...R, p1SSAge: 67, p2SSAge: 64 }).magiComponents.ssInMagi).toBe(22_000);
    expect(calcACASubsidy({ ...R, p1SSAge: 67, p2SSAge: 65 }).magiComponents.ssInMagi).toBe(0);
  });

  it('a disabled partner adds no salary and no taxable-account yield', () => {
    const working = { ...R, p2Age: 40, p2RetireAge: 60, p2Salary: 100_000 };
    expect(calcACASubsidy(working).magiComponents.p2Salary).toBe(100_000);
    expect(calcACASubsidy({ ...working, p2Enabled: 0 }).magiComponents.p2Salary).toBe(0);
    // 2% ordinary yield on $100k (P1) + $50k (P2) = $3,000; P1's share alone = $2,000.
    const yielding = { ...R, taxableOrdinaryYield: 0.02, p1TaxableBalance: 100_000, p2TaxableBalance: 50_000 };
    expect(calcACASubsidy(yielding).magiComponents.capitalGains).toBeCloseTo(3_000, 6);
    expect(calcACASubsidy({ ...yielding, p2Enabled: 0 }).magiComponents.capitalGains).toBeCloseTo(2_000, 6);
  });

  it('with no modelled yield, the entered capital-gains estimate is used as is', () => {
    const c = calcACASubsidy({ ...R, acaCapitalGains: 7_000, p1TaxableBalance: 100_000 }).magiComponents;
    expect(c.capitalGains).toBe(7_000);
  });

  it('both partners\' planned Roth conversions add to MAGI', () => {
    const c = calcACASubsidy({
      ...R, p1RothConvertOn: 1, p1RothConvertAmt: 30_000, p2RothConvertOn: 1, p2RothConvertAmt: 10_000,
    }).magiComponents;
    expect(c.rothConversions).toBe(40_000);
  });

  it('no benchmark premium means no credit is computed, even at a subsidy-eligible income', () => {
    const r = calcACASubsidy({ ...R, benchmarkPremium: 0, acaMagiAuto: 0, acaMAGI: 2 * FPL2 });
    expect(r.subsidy).toBeNull();
    expect(r.netPremium).toBeNull();
  });

  it('the tier table runs at the ACA\'s FPL band edges with each band\'s ending applicable percentage (Rev. Proc. 2026-26 §3.01)', () => {
    const { tiers } = calcACASubsidy(R);
    expect(tiers.map(t => t.label)).toEqual([
      'Below 100% FPL — no subsidy', '100–133% FPL', '133–150% FPL', '150–200% FPL',
      '200–250% FPL', '250–300% FPL', '300–400% FPL', '400%+ FPL — no subsidy',
    ]);
    const edges = [21_640, 28_781.2, 32_460, 43_280, 54_100, 64_920, 86_560];
    edges.forEach((e, i) => expect(tiers[i].maxMAGI, tiers[i].label).toBeCloseTo(e, 6));
    expect(tiers[7].maxMAGI).toBeNull();
    expect(tiers.map(t => t.capPct)).toEqual([0, 0.0215, 0.043, 0.0678, 0.0866, 0.1022, 0.1022, 0]);
  });

  it('Medicaid expansion covers income up to 138% of the poverty line (42 USC 1396a(a)(10)(A)(i)(VIII), 1396a(e)(14)(I))', () => {
    // Guideline set to $10,000 for one person and inflation to 0, so 1% of FPL is $100 in the coverage year too.
    const E = { ...R, p2Enabled: 0 as const, acaHouseholdSize: 1, acaFPLBase: 10_000, acaFPLPerPerson: 5_000, acaStateExpanded: 1 as const, acaMagiAuto: 0 as const, inflation: 0 };
    expect(calcACASubsidy({ ...E, acaMAGI: 13_700 }).medicaidEligible).toBe(true);
    expect(calcACASubsidy({ ...E, acaMAGI: 13_800 }).medicaidEligible).toBe(true);
    expect(calcACASubsidy({ ...E, acaMAGI: 13_801 }).medicaidEligible).toBe(false);
    expect(acaNetPremiumForMagi(13_800, E)).toBe(0);
    expect(acaNetPremiumForMagi(13_801, E)).toBeGreaterThan(0);
  });

  it("measures Medicaid against the coverage year's guideline, the prior-year one indexed a year by inflation (42 CFR 435.4)", () => {
    // Prior-year guideline $15,650 (the credit's), 2% inflation: the coverage-year guideline is $15,963, so the
    // Medicaid line is 138% of that, $22,028.94, above 138% of the prior-year line ($21,597).
    const E = { ...R, p2Enabled: 0 as const, acaHouseholdSize: 1, acaFPLBase: 15_650, acaFPLPerPerson: 5_500, acaStateExpanded: 1 as const, acaMagiAuto: 0 as const, inflation: 0.02 };
    expect(medicaidMagiLimit(E)).toBeCloseTo(1.38 * 15_650 * 1.02, 6);
    expect(calcACASubsidy({ ...E, acaMAGI: 21_800 }).medicaidEligible).toBe(true);
    expect(acaNetPremiumForMagi(21_800, E)).toBe(0);
    expect(calcACASubsidy({ ...E, acaMAGI: 22_100 }).medicaidEligible).toBe(false);
    expect(calcACASubsidy({ ...E, acaMAGI: 21_800, acaStateExpanded: 0 as const }).medicaidEligible).toBe(false);
  });

  it('reads the applicable percentage at the whole-point FPL percentage, as Form 8962 line 5 does', () => {
    // 149.99% truncates to 149%: the 133–150% ramp at 149, not at 149.99. Eligibility still uses the exact ratio.
    expect(form8962FplPct(1.4999)).toBe(1.49);
    expect(form8962FplPct(1.5)).toBe(1.5);
    expect(form8962FplPct(4.0049)).toBe(4);
    const E = { ...R, p2Enabled: 0 as const, acaHouseholdSize: 1, acaFPLBase: 10_000, acaFPLPerPerson: 5_000, acaStateExpanded: 0 as const, acaMagiAuto: 0 as const };
    const sub = calcACASubsidy({ ...E, acaMAGI: 14_999 });
    expect(sub.maxContribPct).toBe(acaContribCapPct(1.49, E.acaCapPcts));
    expect(sub.fplPct).toBeCloseTo(1.4999, 6);
    expect(calcACASubsidy({ ...E, acaMAGI: 40_001 }).subsidy).toBeNull();
  });
});

describe('acaHeadline (mutation survivors, M5)', () => {
  const H: FireInputs = {
    ...BASE, p1Age: 50, p2Age: 50, p1RetireAge: 52, p2RetireAge: 52, p1LifeExp: 90, p2LifeExp: 90,
    benchmarkPremium: 20_000, healthcareInflationExcess: 0.05, p1HCCost: 12_000, p2HCCost: 8_000,
  };

  it('prices the first marketplace year\'s benchmark grown by (1 + excess)^years, for everyone enrolled', () => {
    const h = acaHeadline(H, calcProjection(H));
    expect(h.first).toBeDefined();
    expect(h.share).toBe(1);
    expect(h.healthcareGrowth).toBeCloseTo(Math.pow(1.05, h.firstIndex), 10);
    expect(h.priced.benchmarkPremium).toBeCloseTo(20_000 * Math.pow(1.05, h.firstIndex), 6);
  });

  it('benchmarks a year with only P1 enrolled on P1\'s share of the two premium estimates', () => {
    const I = { ...H, p2RetireAge: 64 };
    const h = acaHeadline(I, calcProjection(I));
    expect(h.first!.p1OnAca).toBe(true);
    expect(h.first!.p2OnAca).toBe(false);
    expect(h.share).toBeCloseTo(12_000 / 20_000, 10);
  });

  it('the bridge total is the sum of each enrolled person\'s marketplace cost over the ACA rows', () => {
    const h = acaHeadline(H, calcProjection(H));
    const p1 = h.acaRows.reduce((s, r) => s + (r.p1OnAca ? r.p1hc : 0), 0);
    const p2 = h.acaRows.reduce((s, r) => s + (r.p2OnAca ? r.p2hc : 0), 0);
    expect(p1).toBeGreaterThan(0);
    expect(p2).toBeGreaterThan(0);
    expect(h.p1Total).toBeCloseTo(p1, 6);
    expect(h.p2Total).toBeCloseTo(p2, 6);
    expect(h.totalBridge).toBeCloseTo(p1 + p2, 6);
  });

  it('noAcaYears only when no row is on the marketplace and MAGI is automatic', () => {
    const withAca = acaHeadline({ ...H, acaMagiAuto: 1 }, calcProjection({ ...H, acaMagiAuto: 1 }));
    expect(withAca.noAcaYears).toBe(false);
    const never = { ...H, p1RetireAge: 66, p2RetireAge: 66, acaMagiAuto: 1 as const };
    expect(acaHeadline(never, calcProjection(never)).noAcaYears).toBe(true);
    const manual = { ...never, acaMagiAuto: 0 as const, acaMAGI: 50_000 };
    expect(acaHeadline(manual, calcProjection(manual)).noAcaYears).toBe(false);
  });
});
