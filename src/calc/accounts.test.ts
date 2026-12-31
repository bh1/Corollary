import { describe, it, expect } from 'vitest';
import { EARLY_WITHDRAWAL_PENALTY } from '../constants/financial.js';
import { seCompensation } from './tax';
import { realRet } from './fire.js';
import { RMD_TABLE, rmdDivisor, rmdStartAge, singleLifeExpectancy } from './rmd.js';
import { earnsWithNoSelfEmployedPlan, selfEmployedPlan } from './selfEmployed.js';
import { calcSEPPAmortization, calcSEPPRMD, seppPaymentYears } from './sepp.js';
import { acaNetPremiumForMagi, calcFPL } from './aca.js';
import {
  ACCOUNT_KINDS, ALL_ACCOUNT_KINDS, drawContextMembers, drawByContext, accountBalance, accountBalancesFor,
  sumAllAccounts, balanceFieldKey, rmdApplicableKinds, groupByRmdFamily, isAggregatingRmdFamily,
  computeRmdAmount, requiredRmdByKind, routeIncome, type AccountBalances,
} from './accounts.js';
import { calcEffectiveTaxRate } from './tax.js';
import { applyIraPhaseout, applyTradIraConversion, traditionalIraRoom, tradIraContributionSplit, tradIraDeductionRoom } from './ira.js';
import { hsaContributionSplit, hsaWithdrawalSplit } from './hsa.js';
import { solo401kContribution, sepIraContribution, soloIfElected, sepIfElected, effSimpleLimit, simpleIraPenaltyRate } from './selfEmployed.js';
import { calcProjection } from './projection.js';
import { calcCashFlow, buildCashFlowSankey } from './cashflow.js';
import { DEF } from '../state/defaults.js';
import type { FireInputs } from '../types/index.js';
import { BASE } from './__fixtures__/baseInputs.js';

// ── RMD tests ────────────────────────────────────────────────────────────
describe('RMD_TABLE', () => {
  it('has divisor for every age 73–120', () => {
    for (let age = 73; age <= 120; age++) {
      expect(RMD_TABLE[age]).toBeGreaterThan(0);
    }
  });

  it('divisors decrease monotonically (shorter life expectancy each year), full range', () => {
    for (let age = 73; age < 120; age++) {
      expect(RMD_TABLE[age]).toBeGreaterThan(RMD_TABLE[age + 1]);
    }
  });

  it('age 73 divisor matches IRS Pub 590-B', () => {
    expect(RMD_TABLE[73]).toBe(26.5);
  });

  it('age 72 divisor (27.4) is in the table for owners who started at 72', () => {
    expect(RMD_TABLE[72]).toBe(27.4);
    expect(rmdDivisor(72)).toBe(27.4);
  });

  it('age 100 divisor matches IRS Pub 590-B', () => {
    expect(RMD_TABLE[100]).toBe(6.4);
  });

  it('ages 104-120 match IRS Pub 590-B (no 1.0 clamp — the real table bottoms out at 2.0)', () => {
    expect(RMD_TABLE[104]).toBe(4.9);
    expect(RMD_TABLE[110]).toBe(3.5);
    expect(RMD_TABLE[115]).toBe(2.9);
    expect(RMD_TABLE[120]).toBe(2.0);
  });
});

describe('rmdDivisor', () => {
  it('matches RMD_TABLE for every in-range age, 73-120', () => {
    for (let age = 73; age <= 120; age++) {
      expect(rmdDivisor(age)).toBe(RMD_TABLE[age]);
    }
  });

  it('clamps to the real table\'s own 120+ bottom-out value (2.0) above age 120, not 0 — the raw table has no key past 120, so an unclamped lookup silently reads undefined/0, wrongly skipping the RMD entirely', () => {
    expect(rmdDivisor(121)).toBe(2.0);
    expect(rmdDivisor(130)).toBe(2.0);
    expect(rmdDivisor(121)).not.toBe(0);
  });

  it('floors a fractional age before lookup', () => {
    expect(rmdDivisor(73.9)).toBe(RMD_TABLE[73]);
  });
});

describe('rmdStartAge', () => {
  it('returns 73 for someone born before 1960', () => {
    expect(rmdStartAge(1955)).toBe(73);
  });

  it('returns 75 for someone born in 1960 or later', () => {
    expect(rmdStartAge(1966)).toBe(75);
  });

  it('boundary: born exactly 1960 → 75', () => {
    expect(rmdStartAge(1960)).toBe(75);
  });

  it('boundary: born exactly 1959 → 73', () => {
    expect(rmdStartAge(1959)).toBe(73);
  });

  it('born 1950 or earlier → 72; an unknown birth year (0) keeps the 73 default', () => {
    expect(rmdStartAge(1950)).toBe(72);
    expect(rmdStartAge(1945)).toBe(72);
    expect(rmdStartAge(1951)).toBe(73);
    expect(rmdStartAge(0)).toBe(73);
  });

  it('takes birthYear directly rather than deriving an approximate one from (age, currentYear) — that derivation is off by one for anyone who hasn\'t had their birthday yet this year. Someone actually born in 1959 turns 67 partway through 2026; for the part of the year before that birthday, age reads 66, and 2026-66=1960 wrongly classifies them as the post-1960 cohort', () => {
    // Real fact: born 1959, so pre-1960 cohort, start age 73 — regardless of what age
    // they happen to read as before vs after their 2026 birthday.
    expect(rmdStartAge(1959)).toBe(73);
  });

  it('falls back to the conservative (earlier) start age, 73, for an unset/zero birth year rather than silently deferring a real distribution requirement', () => {
    expect(rmdStartAge(0)).toBe(73);
  });
});

// A §72(t)(2) exception of $E removes 10% of E from the penalty, and the dollars no longer drawn to pay it would have
// carried the 10% and income tax themselves, so the saving is 10% of E grossed up by at most 1 / (1 − 10% − 24%).
function expectExemptionSaving(saving: number, tenPctOfExempt: number): void {
  expect(saving).toBeGreaterThanOrEqual(tenPctOfExempt - 0.5);
  expect(saving).toBeLessThan(tenPctOfExempt / (1 - 0.10 - 0.24));
}

describe('RMD base year', () => {
  // Well funded so a pre-tax balance actually survives to the RMD start age of 75
  const RICH: FireInputs = {
    ...BASE,
    p1Trad401kBalance: 1_500_000,
    p2Trad401kBalance: 1_000_000,
    p1TaxableBalance: 400000,
    annualSpend: 80000,
  };

  it('reports the tax on a required distribution in ordinaryTax', () => {
    const row = calcProjection(RICH).find((r) => r.p1age === 75)!;
    expect(row.totalRmd).toBeGreaterThan(0);
    expect(row.ordinaryTax).toBeGreaterThanOrEqual(0.95 * row.totalRmd * row.retTaxRate);
  });

  it('divides the prior year-end 401k balance by the Uniform Lifetime factor', () => {
    const proj = calcProjection(RICH);
    const prior = proj.find((r) => r.p1age === 74)!;
    const rmdYear = proj.find((r) => r.p1age === 75)!;
    expect(rmdYear.p1Rmd).toBeGreaterThan(0);
    expect(rmdYear.p1Rmd).toBeCloseTo(prior.p1k401 / RMD_TABLE[75], -1);
  });

  it("a Roth conversion in the RMD year does not shrink that year's RMD", () => {
    const conv: FireInputs = {
      ...RICH,
      p1RothConvertAmt: 200000,
      p1RothConvertOn: 1 as const, p1RothConvertStartAge: 75,
      p1RothConvertEndAge: 76,
    };
    const plain = calcProjection(RICH).find((r) => r.p1age === 75)!;
    const converted = calcProjection(conv).find((r) => r.p1age === 75)!;
    expect(converted.rothConvAmt).toBe(200000);
    expect(plain.p1Rmd).toBeGreaterThan(0);
    expect(converted.p1Rmd).toBeCloseTo(plain.p1Rmd, 2);
  });
});

describe('early withdrawal penalty', () => {
  // Both retire at 50 with taxable exhausted quickly, forcing pre-tax draws before 59.5.
  const EARLY: FireInputs = {
    ...BASE,
    p1RetireAge: 50,
    p2RetireAge: 48,
    p1TaxableBalance: 0,
    p2TaxableBalance: 0,
    p1RothIraBalance: 0,
    p2RothIraBalance: 0,
    p1HsaBalance: 0,
    p2HsaBalance: 0,
  };

  it('penalises pre-tax draws while both partners are under 59.5', () => {
    const row = calcProjection(EARLY).find((r) => r.p1age === 52)!;
    expect(row.earlyWithdrawalPenalty).toBeGreaterThan(0);
  });

  it('stops penalising once both partners are past 59.5', () => {
    const row = calcProjection(EARLY).find((r) => r.p1age === 62)!;
    expect(row.earlyWithdrawalPenalty).toBe(0);
  });

  it("does not penalise the older partner's draws just because P1 is young", () => {
    // All the pre-tax money sits with P2, who is past 59.5, while P1 is only 52.
    const gap: FireInputs = {
      ...EARLY,
      p1Trad401kBalance: 0,
      p2Age: 58,
      p2RetireAge: 58,
      p2LifeExp: 95,
      p2Trad401kBalance: 800000,
    };
    const row = calcProjection(gap).find((r) => r.p1age === 52)!;
    expect(row.p2age).toBeGreaterThan(59.5);
    expect(row.netDraw).toBeGreaterThan(0);
    expect(row.earlyWithdrawalPenalty).toBe(0);
  });

  it('a single filer past 59.5 is never penalised', () => {
    const solo: FireInputs = { ...EARLY, p2Enabled: 0, filingStatus: 'single', p1RetireAge: 62 };
    const proj = calcProjection(solo).filter((r) => r.p1ret);
    expect(proj.every((r) => r.earlyWithdrawalPenalty === 0)).toBe(true);
  });

  it('penalises pre-tax tradIra draws while under 59.5, same as trad401k — dollar-exact, with a trad401k parity control', () => {
    const EARLY_IRA: FireInputs = {
      ...EARLY,
      // Contributions off — BASE's own contribution rate would otherwise keep depositing
      // into trad401k every pre-retirement year even from a $0 starting balance, and
      // trad401k draws before tradIra (same draw rank, tie-broken first), which would
      // silently absorb part of the draw and break the dollar-exact reconstruction below.
      p1ContribRate: 0, p2ContribRate: 0, p1Match: 0, p2Match: 0,
      p1Trad401kBalance: 0,
      p2Trad401kBalance: 0,
      p1TradIraBalance: 300000,
      p2TradIraBalance: 200000,
    };
    const rows = calcProjection(EARLY_IRA);
    const row51 = rows.find((r) => r.p1age === 51)!;
    const row52 = rows.find((r) => r.p1age === 52)!;
    // Both partners are already retired well before this window, so growth throughout is
    // consistently the retirement rate — safe to undo Step 8's growth this way.
    const ret = realRet(EARLY_IRA, 'retire');
    const p1Drawn = row51.p1TradIra - row52.p1TradIra / (1 + ret);
    const p2Drawn = row51.p2TradIra - row52.p2TradIra / (1 + ret);
    const totalDrawn = p1Drawn + p2Drawn;
    expect(totalDrawn).toBeGreaterThan(0);
    // totalDrawn is the whole year-over-year tradIra balance drop (taxable and trad401k are $0, no basis), and §72(t)(1)
    // taxes every early dollar of it, the draws that pay the penalty and the tax true-up included: 10% of totalDrawn.
    expect(row52.earlyWithdrawalPenalty).toBeCloseTo(0.10 * totalDrawn, 0);

    // The "same as trad401k" the test name promises: the identical dollars sitting in
    // trad401k instead of tradIra produce the identical dollar-exact penalty, not just
    // both being > 0.
    const EARLY_401K: FireInputs = {
      ...EARLY,
      p1TradIraBalance: 0,
      p2TradIraBalance: 0,
      p1Trad401kBalance: 300000,
      p2Trad401kBalance: 200000,
    };
    const row52_401k = calcProjection(EARLY_401K).find((r) => r.p1age === 52)!;
    expect(row52_401k.earlyWithdrawalPenalty).toBeCloseTo(row52.earlyWithdrawalPenalty, 0);
  });

  it("p2's own tradIra draw is penalised on its own, dollar-exact — not dependent on p1 also having a pre-tax draw", () => {
    // P1 never retires within this window (abundant taxable, no pre-tax draw of its own
    // at all) — any penalty here can only be P2's own tradIra draw.
    const p2Only: FireInputs = {
      ...EARLY,
      p2Enabled: 1, filingStatus: 'mfj',
      // P1 has no salary (so there's no working-partner income offset absorbing the
      // spend need) and no balance of any kind — nothing for P1 to contribute to the
      // penalty even indirectly.
      p1RetireAge: 90, p1Salary: 0, p1Bonus: 0, p1RsuGrants: [],
      p1TaxableBalance: 0, p1Trad401kBalance: 0, p1TradIraBalance: 0,
      p1ContribRate: 0, p1Match: 0,
      p2RetireAge: 48, p2TradIraBalance: 200_000, p2Trad401kBalance: 0,
      p2ContribRate: 0, p2Match: 0,
      annualSpend: 60000,
    };
    const rows = calcProjection(p2Only);
    const row49 = rows.find((r) => r.p2age === 49)!;
    const row50 = rows.find((r) => r.p2age === 50)!;
    expect(row50.p1ret).toBe(false);
    // P1 never retires in this window, so bothRet is false throughout — growth stays the
    // accumulation rate regardless of P2's own retirement, unlike the MFJ test above.
    const ret = realRet(p2Only, 'accum');
    const totalDrawn = row49.p2TradIra - row50.p2TradIra / (1 + ret);
    expect(totalDrawn).toBeGreaterThan(0);
    // As above: every early dollar drawn from the IRA, the penalty's own draw included, owes 10%.
    expect(row50.earlyWithdrawalPenalty).toBeCloseTo(0.10 * totalDrawn, 0);
  });
});

describe('IRA-specific early-withdrawal penalty exceptions (Pub 590-B)', () => {
  // Single filer, all pre-tax money in a Traditional IRA, taxable exhausted immediately —
  // forces a real pre-59½ tradIra draw every year, isolating the penalty base this
  // describe block exercises.
  const IRA_EARLY: FireInputs = {
    ...BASE,
    p2Enabled: 0, filingStatus: 'single',
    p1RetireAge: 50,
    p1TaxableBalance: 0,
    p1RothIraBalance: 0,
    p1HsaBalance: 0,
    p1Trad401kBalance: 0,
    // Contributions off — BASE's own salary/contribution-rate would otherwise accumulate
    // a real trad401k balance during the pre-retirement years even from a $0 starting
    // balance, and trad401k draws before tradIra (same draw rank, tie-broken first),
    // which would silently absorb the whole draw and leave tradIra (and so these
    // IRA-specific exceptions) untouched.
    p1ContribRate: 0, p1Match: 0, p1MegaBackdoorContrib: 0,
    p1TradIraBalance: 300_000,
    annualSpend: 40_000,
  };

  it('first-time-homebuyer exception (IRC §72(t)(2)(F)): exempts the entered amount from the penalty, in the year the lifetime allowance is actually available', () => {
    // Age 50 is the first retired, pre-59½ row with a real tradIra draw (taxable is $0) —
    // the one year the $10,000 lifetime allowance is still unspent.
    const penalized = calcProjection(IRA_EARLY).find((r) => r.p1age === 50)!;
    expect(penalized.earlyWithdrawalPenalty).toBeGreaterThan(0);
    const exempt = calcProjection({ ...IRA_EARLY, p1IraFirstHomeBuyerAmt: 10_000 }).find((r) => r.p1age === 50)!;
    expectExemptionSaving(penalized.earlyWithdrawalPenalty - exempt.earlyWithdrawalPenalty, 1000); // 10% of $10,000
  });

  it('first-time-homebuyer exception is a $10,000 lifetime allowance, not a per-year one — fires at most once across the whole projection even though the input is a flat annual amount', () => {
    const withoutException = calcProjection(IRA_EARLY);
    const totalPenaltyReduction = (withException: ReturnType<typeof calcProjection>): number =>
      withoutException.reduce((s, r, i) => s + (r.earlyWithdrawalPenalty - withException[i].earlyWithdrawalPenalty), 0);
    // A per-year cap (the old, wrong behavior) would save ~$1,000 in every one of the ~9
    // pre-59½ retired years with a real tradIra draw — on the order of $9,000 total, not
    // $1,000. The lifetime cap keeps the total in the same ballpark as a single $10,000
    // exemption; the wide tolerance accounts for the exempted dollars' own compounding
    // effect on every later year's balance and penalty (a real, expected second-order
    // effect, not the bug this test guards against). Same result whether the flat annual
    // input is $10,000 (exactly the lifetime cap) or $50,000 (well over it): the lifetime
    // allowance, not the per-year input, is what actually binds.
    const total10k = totalPenaltyReduction(calcProjection({ ...IRA_EARLY, p1IraFirstHomeBuyerAmt: 10_000 }));
    const total50k = totalPenaltyReduction(calcProjection({ ...IRA_EARLY, p1IraFirstHomeBuyerAmt: 50_000 }));
    for (const total of [total10k, total50k]) {
      expect(total).toBeGreaterThan(500);
      expect(total).toBeLessThan(1500);
    }
  });

  it('qualified higher-education exception (IRC §72(t)(2)(E)): exempts the full entered amount, no cap', () => {
    const penalized = calcProjection(IRA_EARLY).find((r) => r.p1age === 50)!;
    const exempt = calcProjection({ ...IRA_EARLY, p1IraHigherEdAmt: 20_000 }).find((r) => r.p1age === 50)!;
    expectExemptionSaving(penalized.earlyWithdrawalPenalty - exempt.earlyWithdrawalPenalty, 2000); // 10% of $20,000
  });

  it('unreimbursed-medical-expenses exception (IRC §72(t)(2)(B)): exempts the entered amount', () => {
    const penalized = calcProjection(IRA_EARLY).find((r) => r.p1age === 50)!;
    const exempt = calcProjection({ ...IRA_EARLY, p1IraMedicalAmt: 5_000 }).find((r) => r.p1age === 50)!;
    expectExemptionSaving(penalized.earlyWithdrawalPenalty - exempt.earlyWithdrawalPenalty, 500); // 10% of $5,000
  });

  it('health-insurance-while-unemployed exception (IRC §72(t)(2)(D)): exempts the entered amount', () => {
    const penalized = calcProjection(IRA_EARLY).find((r) => r.p1age === 50)!;
    const exempt = calcProjection({ ...IRA_EARLY, p1IraHealthInsUnemployedAmt: 3_000 }).find((r) => r.p1age === 50)!;
    expectExemptionSaving(penalized.earlyWithdrawalPenalty - exempt.earlyWithdrawalPenalty, 300); // 10% of $3,000
  });

  it('an exception amount can never exceed the actual taxable distribution — no net-negative penalty', () => {
    const row = calcProjection({ ...IRA_EARLY, p1IraHigherEdAmt: 10_000_000 }).find((r) => r.p1age === 52)!;
    expect(row.earlyWithdrawalPenalty).toBeGreaterThanOrEqual(0);
  });

  it('these exceptions are IRA-specific — an otherwise-identical trad401k-only household gets no benefit from them, matching the 401k exception list staying separate', () => {
    const k401kBaseline = calcProjection({ ...IRA_EARLY, p1Trad401kBalance: 300_000, p1TradIraBalance: 0 }).find((r) => r.p1age === 52)!;
    const k401kWithIraException = calcProjection({
      ...IRA_EARLY, p1Trad401kBalance: 300_000, p1TradIraBalance: 0, p1IraHigherEdAmt: 20_000,
    }).find((r) => r.p1age === 52)!;
    expect(k401kWithIraException.earlyWithdrawalPenalty).toBeCloseTo(k401kBaseline.earlyWithdrawalPenalty, 0);
  });
});

describe('calcSEPPAmortization (72(t) SEPP Fixed Amortization/Annuitization method, Rev. Rul. 2002-62 — standard level-payment annuity PMT formula)', () => {
  it('matches the hand-computed PMT formula: $500,000 balance, 5% rate, 20-year divisor → $40,121.29', () => {
    // PMT = balance × r / (1 - (1+r)^-n) = 500000 × 0.05 / (1 - 1.05^-20)
    expect(calcSEPPAmortization(500_000, 0.05, 20)).toBeCloseTo(40_121.29, 2);
  });

  it('matches the hand-computed PMT formula at a different rate/divisor: $1,000,000, 4%, 25 years → $64,011.96', () => {
    expect(calcSEPPAmortization(1_000_000, 0.04, 25)).toBeCloseTo(64_011.96, 2);
  });

  it('is $0 for a non-positive balance, rate, or life-expectancy divisor', () => {
    expect(calcSEPPAmortization(0, 0.05, 20)).toBe(0);
    expect(calcSEPPAmortization(-1000, 0.05, 20)).toBe(0);
    expect(calcSEPPAmortization(500_000, 0, 20)).toBe(0);
    expect(calcSEPPAmortization(500_000, -0.01, 20)).toBe(0);
    expect(calcSEPPAmortization(500_000, 0.05, 0)).toBe(0);
  });

  it('a higher interest rate produces a larger payment, holding balance/divisor fixed — matches the real-world effect Notice 2022-6\'s rate cap exists to bound', () => {
    const low = calcSEPPAmortization(500_000, 0.03, 20);
    const high = calcSEPPAmortization(500_000, 0.07, 20);
    expect(high).toBeGreaterThan(low);
  });
});

describe('calcSEPPRMD (72(t) SEPP RMD method, Rev. Rul. 2002-62 — balance ÷ Single Life Expectancy divisor, recalculated annually)', () => {
  it('is a plain balance ÷ divisor, unlike the amortization method — no interest-rate term at all', () => {
    expect(calcSEPPRMD(500_000, 20)).toBe(25_000);
    expect(calcSEPPRMD(1_000_000, 25)).toBe(40_000);
  });

  it('is $0 for a non-positive balance or divisor', () => {
    expect(calcSEPPRMD(0, 20)).toBe(0);
    expect(calcSEPPRMD(-1000, 20)).toBe(0);
    expect(calcSEPPRMD(500_000, 0)).toBe(0);
  });

  it('always yields a smaller payment than the amortization method at the same balance/divisor — the RMD method is documented as the most conservative of the three approved methods', () => {
    const rmd = calcSEPPRMD(500_000, 20);
    const amortized = calcSEPPAmortization(500_000, 0.05, 20);
    expect(rmd).toBeLessThan(amortized);
  });
});

describe('seppPaymentYears (whole yearly payments in a 72(t) series)', () => {
  it('counts whole payments, never half a year from the 59½ end', () => {
    expect(seppPaymentYears(45)).toBe(15);
    expect(seppPaymentYears(55)).toBe(5);
    expect(seppPaymentYears(56)).toBe(5);
    expect(seppPaymentYears(0)).toBe(0);
  });

  it('matches the ages the projection pays in (age >= start and age < max(59½, start + 5))', () => {
    const EARLY_AGE = 59.5;
    for (let start = 40; start <= 58; start++) {
      let paid = 0;
      for (let age = start; age < 100; age++) if (age < Math.max(EARLY_AGE, start + 5)) paid++;
      expect(seppPaymentYears(start)).toBe(paid);
    }
  });
});

describe('72(t) SEPP source kind (sepp72tSourceKind)', () => {
  it('selects which pre-tax account the SEPP series draws from', () => {
    const seppBase: FireInputs = {
      ...BASE,
      p2Enabled: 0, filingStatus: 'single',
      p1RetireAge: 45,
      p1Trad401kBalance: 500000, p1TradIraBalance: 500000,
      p1TaxableBalance: 1_000_000, p1RothIraBalance: 0, p1HsaBalance: 0,
      sepp72tEnabled: 1, sepp72tStartAge: 45, sepp72tAnnualAmount: 20000,
      annualSpend: 5000,
    };
    const from401k = calcProjection({ ...seppBase, sepp72tSourceKind: 'trad401k' }).find((r) => r.p1age === 46)!;
    const fromIra = calcProjection({ ...seppBase, sepp72tSourceKind: 'tradIra' }).find((r) => r.p1age === 46)!;
    expect(from401k.p1TradIra).toBeGreaterThan(fromIra.p1TradIra);
    expect(fromIra.p1k401).toBeGreaterThan(from401k.p1k401);
    // Neither the 401k-sourced nor the tradIra-sourced SEPP draw is penalised.
    expect(from401k.earlyWithdrawalPenalty).toBe(0);
    expect(fromIra.earlyWithdrawalPenalty).toBe(0);
  });
});

describe('72(t) SEPP payment decays in real terms over the series (Rev. Rul. 2002-62 / Notice 2022-6: the fixed amortization/annuitization payment is the identical NOMINAL dollar figure every year, never inflation-adjusted)', () => {
  it("draws less in real dollars each year after the series' own first year, not a flat sepp72tAnnualAmount every year", () => {
    const I: FireInputs = {
      ...BASE,
      p2Enabled: 0, filingStatus: 'single',
      p1Age: 45, p2Age: 45, p1RetireAge: 45, p2RetireAge: 45, // both already retired at the start — no p1/p2 age-gap transition to reconstruct growth across
      p1Trad401kBalance: 3_000_000, p1TradIraBalance: 0,
      p1TaxableBalance: 3_000_000, p1RothIraBalance: 0, p1HsaBalance: 0,
      sepp72tEnabled: 1, sepp72tStartAge: 45, sepp72tAnnualAmount: 20000, sepp72tSourceKind: 'trad401k',
      annualSpend: 5000,
    };
    const proj = calcProjection(I);
    const ret = realRet(I, 'retire');
    const row45 = proj.find(r => r.p1age === 45)!;
    const row46 = proj.find(r => r.p1age === 46)!;
    const row48 = proj.find(r => r.p1age === 48)!;
    const row49 = proj.find(r => r.p1age === 49)!;
    // Balance drop from trad401k, net of that year's own investment growth, isolates the
    // year's actual SEPP draw (same reconstruction technique the RMD tests above use). Not
    // pinned to an exact dollar figure — other same-row effects (e.g. LTCG/NIIT on the
    // taxable-account side of the household draw) leave a modest residual in this
    // reconstruction — the qualitative claim (near $20k at first, then meaningfully less by
    // year 4) is what this test isolates.
    const drawYear1 = row45.p1k401 - row46.p1k401 / (1 + ret);
    const drawYear4 = row48.p1k401 - row49.p1k401 / (1 + ret);
    expect(drawYear1).toBeGreaterThan(19000); // series' own first year: no decay yet
    expect(drawYear1).toBeLessThan(20500);
    expect(drawYear4).toBeLessThan(drawYear1); // 3 years of inflation decay by the 4th year
  });
});

describe('applyTradIraConversion with SEP/SIMPLE IRAs (Form 8606 aggregation)', () => {
  it('counts a SEP/SIMPLE balance in the pro-rata denominator', () => {
    const noOther = applyTradIraConversion(7500, 7500, 7500, 2026);
    expect(noOther.taxable).toBe(0);
    const withSep = applyTradIraConversion(7500, 7500, 7500, 2026, 200_000);
    expect(withSep.taxFree).toBeCloseTo(7500 * 7500 / 207_500, 0);
    expect(withSep.taxable).toBeCloseTo(7500 - 7500 * 7500 / 207_500, 0);
    expect(withSep.converted).toBe(7500);
  });

  it('makes a conversion of basis-only IRA money taxable in the projection when a SEP-IRA is held', () => {
    const shared = { ...BASE, p1TradIraBalance: 7500, p1TradIraBasis: 7500, p1TradIraContrib: 0, p1TradIraConvertAmt: 7500 } as FireInputs;
    const cashAt41 = (sep: number) => {
      const r = calcProjection({ ...shared, p1SepIraBalance: sep, returnAccum: 0 } as FireInputs).find((x) => x.p1age === 41)!;
      return r.p1Taxable + r.p1Cash;
    };
    // The conversion tax is paid from taxable/cash, so a taxable conversion leaves less of it behind.
    expect(cashAt41(200_000)).toBeLessThan(cashAt41(0));
  });
});

describe('applyTradIraConversion (basis / pro-rata / backdoor Roth)', () => {
  it('backdoor Roth reference scenario: $0 pre-existing balance, $7,500 nondeductible contribution, converted the same year — $0 taxable, a single {7500, year, taxable: 0} ledger entry', () => {
    // Caller (projection.ts) computes balance/basis inclusive of this year's contribution
    // before calling this — the classic same-year contribute-then-convert pattern.
    const result = applyTradIraConversion(7500, 7500, 7500, 2026);
    expect(result.converted).toBe(7500);
    expect(result.taxFree).toBe(7500);
    expect(result.taxable).toBe(0);
    expect(result.remainingBasis).toBe(0);
    expect(result.ledgerEntries).toEqual([{ amount: 7500, year: 2026, taxable: 0 }]);
  });

  it('pro-rata reference scenario: $67,500 pre-existing pre-tax + $7,500 basis, converting $7,500 — $750 tax-free / $6,750 ordinary income, $6,750 remaining basis', () => {
    const result = applyTradIraConversion(75000, 7500, 7500, 2026);
    expect(result.converted).toBe(7500);
    expect(result.taxFree).toBe(750);
    expect(result.taxable).toBe(6750);
    expect(result.remainingBasis).toBe(6750);
    expect(result.ledgerEntries).toEqual([
      { amount: 750, year: 2026, taxable: 0 },
      { amount: 6750, year: 2026, taxable: 1 },
    ]);
  });

  it('cannot convert more than the pre-conversion balance', () => {
    const result = applyTradIraConversion(1000, 1000, 5000, 2026);
    expect(result.converted).toBe(1000);
  });

  it('a $0 balance conversion is a no-op, not a divide-by-zero', () => {
    const result = applyTradIraConversion(0, 0, 5000, 2026);
    expect(result).toEqual({ converted: 0, taxFree: 0, taxable: 0, remainingBasis: 0, ledgerEntries: [] });
  });
});

describe('traditionalIraRoom / tradIraContributionSplit (combined IRA limit phase-out split)', () => {
  it('above the Roth phase-out ceiling: $0 Roth room, full combined limit available as Traditional', () => {
    expect(traditionalIraRoom(7500, 0)).toBe(7500);
  });

  it('below the Roth phase-out floor: full Roth room, $0 forced into Traditional', () => {
    expect(traditionalIraRoom(7500, 7500)).toBe(0);
  });

  it('a contribution above the deduction phase-out ceiling (deductionRoom 0) lands entirely as nondeductible basis, regardless of Roth room', () => {
    const split = tradIraContributionSplit(7500, 7500, 0, 0);
    expect(split).toEqual({ contributed: 7500, deductible: 0, nondeductible: 7500 });
  });

  it('deductibility is governed by deductionRoom alone, independent of how much Roth room the person left unused', () => {
    // $7,500 Roth room already used (no combined room left over) but the deduction band
    // would allow the full amount — deductibility never gets the chance to matter here,
    // since there is no room to contribute at all.
    const noRoomLeft = tradIraContributionSplit(7500, 7500, 7500, 7500);
    expect(noRoomLeft).toEqual({ contributed: 0, deductible: 0, nondeductible: 0 });

    // $0 Roth room used, full deduction room — fully deductible, the low-earner-chooses-
    // Traditional-anyway case the old rothRoom-derived formula got right only by accident.
    const fullyDeductible = tradIraContributionSplit(7500, 7500, 0, 7500);
    expect(fullyDeductible).toEqual({ contributed: 7500, deductible: 7500, nondeductible: 0 });
  });

  it('never lets combined Traditional + Roth contributions exceed the per-person limit', () => {
    const split = tradIraContributionSplit(7500, 7500, 5000, 7500); // $5,000 already used by Roth
    expect(split.contributed).toBe(2500);
    expect(split.deductible).toBe(2500);
  });

  it('a partial deduction room caps the deductible share even when full room is contributed', () => {
    const split = tradIraContributionSplit(7500, 7500, 0, 3000); // mid-phase-out: $3,000 of the limit is deductible
    expect(split).toEqual({ contributed: 7500, deductible: 3000, nondeductible: 4500 });
  });
});

describe('applyIraPhaseout (§219(g)(2)(B),(C): reduction rounds down to $10, reduced limits floor at $200)', () => {
  it('passes through below the band, zeroes at or above it, and rounds the reduction down to the next $10', () => {
    expect(applyIraPhaseout(7000, 80_000, 81_000, 91_000)).toBe(7000);
    expect(applyIraPhaseout(7000, 91_000, 81_000, 91_000)).toBe(0);
    expect(applyIraPhaseout(7000, 86_000, 81_000, 91_000)).toBe(3500);
    expect(applyIraPhaseout(7000, 86_001, 81_000, 91_000)).toBe(3500);
    expect(applyIraPhaseout(7000, 86_030, 81_000, 91_000)).toBe(3480);
  });
  it('a limit that is reduced but not to zero is never below $200', () => {
    expect(applyIraPhaseout(7000, 90_900, 81_000, 91_000)).toBe(200);
    expect(applyIraPhaseout(7000, 90_999, 81_000, 91_000)).toBe(200);
  });
});

describe('tradIraDeductionRoom (Pub 590-A deduction phase-out, independent of Roth room)', () => {
  const MFJ_BAND = { lo: 126_000, hi: 146_000 };
  const SPOUSAL_BAND = { lo: 236_000, hi: 246_000 };
  const BANDS = { covered: MFJ_BAND, spousalNotCovered: SPOUSAL_BAND };

  it('neither spouse covered by a workplace plan: fully deductible regardless of income', () => {
    expect(tradIraDeductionRoom(7500, 500_000, false, false, BANDS)).toBe(7500);
  });

  it('covered, income at or below the band floor: fully deductible', () => {
    expect(tradIraDeductionRoom(7500, 126_000, true, false, BANDS)).toBe(7500);
  });

  it('covered, income at or above the band ceiling: $0 deductible', () => {
    expect(tradIraDeductionRoom(7500, 146_000, true, false, BANDS)).toBe(0);
  });

  it('covered, income at the band midpoint: half the limit is deductible', () => {
    expect(tradIraDeductionRoom(7500, 136_000, true, false, BANDS)).toBeCloseTo(3750, 6);
  });

  it('not covered, but spouse IS covered: uses the separate spousal band, not the covered band', () => {
    // $200k is well above the covered band's ceiling (146k) but below the spousal band's
    // floor (236k) — full deductibility here only holds under the spousal band.
    expect(tradIraDeductionRoom(7500, 200_000, false, true, BANDS)).toBe(7500);
    expect(tradIraDeductionRoom(7500, 236_000, false, true, BANDS)).toBe(7500);
    expect(tradIraDeductionRoom(7500, 246_000, false, true, BANDS)).toBe(0);
    expect(tradIraDeductionRoom(7500, 241_000, false, true, BANDS)).toBeCloseTo(3750, 6);
  });

  it('covered takes priority over spousal-covered when both flags are set', () => {
    // Own coverage always uses the (lower) covered band, regardless of the spouse's status.
    expect(tradIraDeductionRoom(7500, 146_000, true, true, BANDS)).toBe(0);
  });
});

describe('combined IRA limit phase-out split — MFJ pair, engine-wired', () => {
  const IRA_SPLIT_BASE: FireInputs = {
    ...BASE,
    p1RothIraBalance: 0, p2RothIraBalance: 0,
    p1TradIraBalance: 0, p2TradIraBalance: 0,
    p1RothContrib: 7500, p2RothContrib: 0,
    p1TradIraContrib: 7500, p2TradIraContrib: 0,
    irsIraLimit: 7500,
  };

  it('above rothPhaseoutMFJHi: $0 Roth-eligible room, full $7,500 available as Traditional', () => {
    const highEarner: FireInputs = { ...IRA_SPLIT_BASE, p1Salary: 200000, p2Salary: 100000 };
    const row = calcProjection(highEarner)[1];
    expect(row.p1Roth).toBe(0);
    // Exact figure (allowing for one year's growth factor), not a loose `> 7000` bound —
    // a split that produced e.g. $7,100 instead of $7,500 would still pass a loose bound.
    const rr = realRet(highEarner, 'accum');
    expect(row.p1TradIra).toBeCloseTo(7500 * (1 + rr), 0);
  });

  it('below rothPhaseoutMFJLo: full $7,500 Roth-eligible room, $0 forced into Traditional', () => {
    const lowEarner: FireInputs = { ...IRA_SPLIT_BASE, p1Salary: 100000, p2Salary: 40000 };
    const row = calcProjection(lowEarner)[1];
    const rr = realRet(lowEarner, 'accum');
    expect(row.p1Roth).toBeCloseTo(7500 * (1 + rr), 0);
    expect(row.p1TradIra).toBe(0);
  });
});

describe('backdoor Roth — engine wiring', () => {
  it('contributing $7,500 nondeductible and converting it the same year produces $0 marginal tax cost and moves the balance into rothIra', () => {
    const withoutBackdoor: FireInputs = {
      ...BASE,
      p1Salary: 200000, p2Salary: 100000,
      p1RothIraBalance: 0, p2RothIraBalance: 0,
      p1TradIraBalance: 0, p2TradIraBalance: 0,
      p1RothContrib: 0, p1TradIraContrib: 0, p1TradIraConvertAmt: 0,
      // Covered by a workplace plan — the classic real-world backdoor Roth setup: too high
      // an income for a Roth contribution AND covered by a 401k, so a direct Traditional
      // contribution is nondeductible too (Pub 590-A). Without this flag the $200k earner
      // is treated as not covered and the contribution lands fully deductible instead.
      p1CoveredByWorkplacePlan: 1,
    };
    const withBackdoor: FireInputs = { ...withoutBackdoor, p1TradIraContrib: 7500, p1TradIraConvertAmt: 7500 };
    const rowWithout = calcProjection(withoutBackdoor)[1];
    const rowWith = calcProjection(withBackdoor)[1];
    expect(rowWith.p1TradIra).toBe(0);
    expect(rowWith.p1Roth).toBeGreaterThan(7000);
    // No conversion tax was settled from taxable — the $0-taxable-income assertion, made
    // concrete via the one place a phantom tax bill would actually show up.
    expect(rowWith.p1Taxable).toBeCloseTo(rowWithout.p1Taxable, 6);
  });

  it('produces the exact {7500, year, taxable: 0} conversion-ledger entry on the row itself — not just from the pure applyTradIraConversion helper', () => {
    const withBackdoor: FireInputs = {
      ...BASE,
      p1Salary: 200000, p2Salary: 100000,
      p1RothIraBalance: 0, p2RothIraBalance: 0,
      p1TradIraBalance: 0, p2TradIraBalance: 0,
      p1RothContrib: 0, p1TradIraContrib: 7500, p1TradIraConvertAmt: 7500,
      p1CoveredByWorkplacePlan: 1,
    };
    const rows = calcProjection(withBackdoor);
    const rowWith = rows[1];
    expect(rowWith.year).toBe(2027);
    expect(rowWith.p1TradIraConversions).toEqual([{ amount: 7500, year: 2027, taxable: 0 }]);
    // The starting row (i=0) never runs Step 2b at all — no stray entry appears there,
    // confirming the ledger is this row's own year, not a cumulative carry.
    expect(rows[0].p1TradIraConversions).toEqual([]);
  });

  it('carries basis correctly across multiple loop years: contribute-and-convert in year 1 leaves the right remaining basis for year 2\'s fresh contribution', () => {
    // Year 1: $67,500 pre-existing pre-tax + $7,500 nondeductible contribution converted
    // in full → pro-rata leaves $6,750 of remaining basis.
    const multiYear: FireInputs = {
      ...BASE,
      p2Enabled: 0, filingStatus: 'single',
      p1Salary: 200000,
      p1RothIraBalance: 0,
      p1TradIraBalance: 67_500,
      p1TradIraBasis: 0,
      p1CoveredByWorkplacePlan: 1,
      p1RothContrib: 0, p1TradIraContrib: 7500, p1TradIraConvertAmt: 7500,
      // Equal nominal return and inflation (not 0, which falls back to the default via
      // this codebase's `x || fallback` convention) — zero real growth, so hand-computed
      // dollar figures don't have to also account for compounding.
      returnAccum: 0.03, returnRetire: 0.03, inflation: 0.03,
    };
    const rows = calcProjection(multiYear);
    const row1 = rows[1];
    expect(row1.p1TradIraConversions).toEqual([
      { amount: 750, year: 2027, taxable: 0 },
      { amount: 6750, year: 2027, taxable: 1 },
    ]);
    // Year 2: a fresh $7,500 nondeductible contribution lands on top of year 1's $6,750
    // remaining basis (14,250 total basis on a $75,000 pre-conversion balance), converting
    // $7,500 again. If basis were wrongly reset to $0 or left at year 1's pre-conversion
    // $7,500 instead of carrying forward the post-conversion $6,750, this split would come
    // out different — this is what actually pins the carry-forward, not just the balance.
    const row2 = rows[2];
    expect(row2.year).toBe(2028);
    const basisFractionYear2 = 14_250 / 75_000;
    expect(row2.p1TradIraConversions).toEqual([
      { amount: 7500 * basisFractionYear2, year: 2028, taxable: 0 },
      { amount: 7500 * (1 - basisFractionYear2), year: 2028, taxable: 1 },
    ]);
  });
});

// Shared by the RMD family-aggregation describe below and the double-count/carry-forward
// describe that follows — both households differ only in taxable balance (an
// assertion-irrelevant dimension), so one factory serves both.
const mixedRmdFixture = (tradIraBalance: number, taxableBalance: number): FireInputs => ({
  ...BASE,
  p2Enabled: 0, filingStatus: 'single',
  p1RetireAge: 60,
  p1Trad401kBalance: 1_500_000,
  p1TradIraBalance: tradIraBalance,
  // Abundant enough that discretionary spend never touches trad401k/tradIra except via
  // their own forced RMD sales — isolates each kind's own RMD/carry path.
  p1TaxableBalance: taxableBalance,
  p1RothIraBalance: 0, p1HsaBalance: 0,
  annualSpend: 60000,
});

describe('RMD start age uses the real birth year, not one derived from (age, currentYear)', () => {
  it("forces the RMD at the correct age (73) for someone born in 1959 — deriving birth year from (age, currentYear) instead misreads them as the post-1960 cohort (start age 75) for the part of the year before their birthday", () => {
    const I: FireInputs = {
      ...BASE, p2Enabled: 0, filingStatus: 'single',
      p1Age: 66, p1BirthYear: 1959, p1RetireAge: 60,
      p1TradIraBalance: 500_000, p1Trad401kBalance: 0,
      p1RothIraBalance: 0, p1HsaBalance: 0,
      p1TaxableBalance: 3_000_000,
      annualSpend: 60000, currentAnnualSpend: 60000,
    };
    const proj = calcProjection(I);
    // Real RMD age for someone born 1959 is 73. The old (age, currentYear)-derived
    // approximation, at p1Age 66 and currentYear 2026, computes 2026-66=1960 — the wrong
    // (post-1960) cohort — and would defer the first RMD to age 75 instead.
    const row73 = proj.find(r => r.p1age === 73)!;
    expect(row73.p1Rmd).toBeGreaterThan(0);
  });
});

describe('RMD family aggregation (two RMD-applicable kinds simultaneously)', () => {
  it("forces trad401k's and tradIra's RMDs independently — neither family's shortfall is silently satisfied by selling the other family's kind", () => {
    const fixture = mixedRmdFixture(800_000, 3_000_000);
    const proj = calcProjection(fixture);
    const ret = realRet(fixture, 'retire');
    const row74 = proj.find((r) => r.p1age === 74)!;
    const row75 = proj.find((r) => r.p1age === 75)!;
    const expectedTradRmd = row74.p1k401 / RMD_TABLE[75];
    const expectedIraRmd = row74.p1TradIra / RMD_TABLE[75];
    expect(expectedTradRmd).toBeGreaterThan(0);
    expect(expectedIraRmd).toBeGreaterThan(0);
    // The merged total — insufficient on its own (mutation-tested: routing every forced
    // RMD sale to tradIra regardless of kind still produces the same sum), kept as a
    // sanity check the per-account assertions below narrow.
    expect(row75.p1Rmd).toBeCloseTo(expectedTradRmd + expectedIraRmd, -1);

    // Per-account balance movement — this is what actually kills a cross-family-
    // satisfaction bug: trad401k's own balance must drop by exactly trad401k's own RMD
    // (decremented, then grown one more year), and tradIra's by exactly its own —
    // neither kind's forced sale is allowed to draw down the other's balance.
    expect(row74.p1k401 - row75.p1k401 / (1 + ret)).toBeCloseTo(expectedTradRmd, -1);
    expect(row74.p1TradIra - row75.p1TradIra / (1 + ret)).toBeCloseTo(expectedIraRmd, -1);
  });

  it("a scenario where trad401k is drained low before RMD age while tradIra stays flush still forces each kind's own RMD from its own balance", () => {
    // trad401k starts small enough that it's drawn down by ordinary retirement spend
    // (not RMDs) well before RMD age, while tradIra is flush and untouched until its own
    // RMD forces a sale — the one that actually kills the "sell whichever kind has a
    // balance" mutant, since a correct implementation must still force trad401k's
    // (now-small) own RMD from trad401k, not tradIra.
    const drained: FireInputs = {
      ...BASE,
      p2Enabled: 0, filingStatus: 'single',
      p1RetireAge: 60,
      p1Trad401kBalance: 40_000,
      p1TaxableBalance: 20_000,
      p1TradIraBalance: 800_000,
      p1RothIraBalance: 0, p1HsaBalance: 0,
      annualSpend: 60000,
    };
    const proj = calcProjection(drained);
    const ret = realRet(drained, 'retire');
    const row74 = proj.find((r) => r.p1age === 74)!;
    const row75 = proj.find((r) => r.p1age === 75)!;
    // trad401k is nearly exhausted by ordinary spend well before RMD age.
    expect(row74.p1k401).toBeLessThan(5000);
    expect(row74.p1TradIra).toBeGreaterThan(500_000);
    const expectedIraRmd = row74.p1TradIra / RMD_TABLE[75];
    // tradIra's RMD is forced from tradIra's own balance — not inflated by also having
    // to cover trad401k's (already near-zero) requirement.
    expect(row74.p1TradIra - row75.p1TradIra / (1 + ret)).toBeCloseTo(expectedIraRmd, -1);
    // trad401k's own balance never goes negative and isn't propped up by tradIra dollars.
    expect(row75.p1k401).toBeGreaterThanOrEqual(0);
  });
});

describe('RMD double-count / mixed-kind carry-forward', () => {
  it("a forced RMD plus a same-year discretionary distribution from tradIra doesn't leak into the next year's lagged income carry", () => {
    // A dedicated fixture, not the shared mixedRmdFixture above — that one holds
    // p1Trad401kBalance fixed at $1.5M, which (mutation-tested, see below) saturates SS
    // taxability at its 85% ceiling by age 76 regardless of whether tradIra's RMD leaks
    // into the lagged carry or not, making the original toBeCloseTo(…, 0) assertion here
    // vacuous: reinstating the retired totalRmd carry-forward produced no failures.
    // trad401k is $0 here instead — tradIra alone is enough to land row 76's SS-taxable
    // share inside the 50–85% partial-inclusion band (bisected empirically against this
    // exact fixture), where a wrongly re-lagged RMD actually moves the number. trad401k's
    // own path (forcing its own RMD from its own balance, not tradIra's) is already covered
    // by the "RMD family aggregation" describe block above; this one is scoped to the
    // same-year-vs-lagged distinction alone.
    const rmdLeakFixture = (tradIraBalance: number): FireInputs => ({
      ...BASE,
      p2Enabled: 0, filingStatus: 'single',
      p1RetireAge: 60,
      p1Trad401kBalance: 0,
      p1TradIraBalance: tradIraBalance,
      // Abundant enough that discretionary spend never touches tradIra except via its own
      // forced RMD sale.
      p1TaxableBalance: 5_000_000,
      p1RothIraBalance: 0, p1HsaBalance: 0,
      annualSpend: 60000,
    });
    const withIra = calcProjection(rmdLeakFixture(45_000));
    const withoutIra = calcProjection(rmdLeakFixture(0));
    const row75WithIra = withIra.find((r) => r.p1age === 75)!;
    const row75WithoutIra = withoutIra.find((r) => r.p1age === 75)!;
    const row76WithIra = withIra.find((r) => r.p1age === 76)!;
    const row76WithoutIra = withoutIra.find((r) => r.p1age === 76)!;

    // The RMD year itself: tradIra's presence produces a real, same-year-captured RMD.
    expect(row75WithIra.p1Rmd).toBeGreaterThan(row75WithoutIra.p1Rmd);

    // Even with no trad401k at all, row76WithoutIra's ssTax isn't exactly $0 (real baseline
    // income unrelated to either RMD path) — so this compares the GAP between the two
    // arms, not an exact match. Mutation-tested against this fixture: the gap is ~$614
    // under the correct (same-year-only) code and ~$1,218 once the retired totalRmd
    // carry-forward is reinstated (tradIra's RMD counted twice) — the $900 threshold sits
    // with real margin on both sides of that split, not at an arbitrary round number.
    // (Recalibrated after fixing the real/nominal tax-bracket bug in projection.ts, which
    // changed the flat effective tax rate applied at this row — see git history.)
    expect(Math.abs(row76WithIra.ssTax - row76WithoutIra.ssTax)).toBeLessThan(900);
  });

  it("the actual overlap case: taxable small enough that discretionary spend also draws from trad401k on top of its own forced RMD in the same year — still doesn't double-count into next year's carry", () => {
    const smallTaxableFixture = (tradIraBalance: number): FireInputs => ({
      ...BASE,
      p2Enabled: 0, filingStatus: 'single',
      p1RetireAge: 60,
      p1Trad401kBalance: 800_000,
      p1TradIraBalance: tradIraBalance,
      // Taxable is small and spend is large enough relative to trad401k that ordinary
      // discretionary spend keeps reaching trad401k every year on top of its own forced
      // RMD sale — exercising the overlap the abundant-taxable fixture above deliberately
      // avoids (there, trad401k/tradIra are touched only by their own RMDs).
      p1TaxableBalance: 20_000,
      p1RothIraBalance: 0, p1HsaBalance: 0,
      annualSpend: 150_000,
    });
    const withIra = calcProjection(smallTaxableFixture(800_000));
    const withoutIra = calcProjection(smallTaxableFixture(0));
    const row75WithIra = withIra.find((r) => r.p1age === 75)!;
    const row75WithoutIra = withoutIra.find((r) => r.p1age === 75)!;
    const row76WithIra = withIra.find((r) => r.p1age === 76)!;
    const row76WithoutIra = withoutIra.find((r) => r.p1age === 76)!;
    // trad401k's own balance is materially smaller than the no-discretionary-overlap
    // fixture above would leave it (ordinary spend is reaching it, not just its own RMD),
    // confirming the overlap this test targets is real, not just theoretical.
    expect(row75WithIra.p1k401).toBeLessThan(500_000);
    expect(row75WithIra.p1Rmd).toBeGreaterThan(row75WithoutIra.p1Rmd);
    // Loose tolerance (not the tight one the abundant-taxable case above uses) — this
    // fixture's two scenarios diverge more broadly since discretionary spend (not just
    // each kind's own RMD) is also reaching pretax, compounding differently over 15 years.
    // A wrongly re-lagged RMD would show up as a difference orders of magnitude larger
    // than this tolerance, not a few thousand dollars of unrelated trajectory drift.
    expect(Math.abs(row76WithIra.ssTax - row76WithoutIra.ssTax)).toBeLessThan(10_000);
  });
});

describe('same-year IRMAA/SS-provisional post-hoc correction + ACA two-pass check for tradIra', () => {
  it('a same-year tradIra distribution large enough to cross an IRMAA tier shows up in the SAME row — unlike trad401k, which stays MAGI-blind', () => {
    const I: FireInputs = {
      ...BASE,
      p1Age: 66, p2Age: 66, p1BirthYear: 1960, p2BirthYear: 1960,
      p1RetireAge: 60, p2RetireAge: 60,
      p1Trad401kBalance: 0, p2Trad401kBalance: 0,
      p1TradIraBalance: 3_000_000, p2TradIraBalance: 2_000_000,
      p1RothIraBalance: 0, p2RothIraBalance: 0,
      p1TaxableBalance: 0, p2TaxableBalance: 0,
      p1HsaBalance: 0, p2HsaBalance: 0,
      p1SS: 40000, p2SS: 30000, p1SSAge: 65, p2SSAge: 65,
      annualSpend: 300000, currentAnnualSpend: 300000,
      returnAccum: 0, returnRetire: 0, inflation: 0,
    };
    const row = calcProjection(I)[1];
    expect(row.irmaaSurcharge).toBeGreaterThan(0);
  });

  it('irmaaMagi on the row is the settled MAGI the surcharge was priced from: above the first threshold exactly when a surcharge is charged', () => {
    const I: FireInputs = {
      ...BASE,
      p1Age: 66, p2Age: 66, p1BirthYear: 1960, p2BirthYear: 1960,
      p1RetireAge: 60, p2RetireAge: 60,
      p1Trad401kBalance: 0, p2Trad401kBalance: 0,
      p1TradIraBalance: 3_000_000, p2TradIraBalance: 2_000_000,
      p1RothIraBalance: 0, p2RothIraBalance: 0,
      p1TaxableBalance: 0, p2TaxableBalance: 0,
      p1HsaBalance: 0, p2HsaBalance: 0,
      p1SS: 40000, p2SS: 30000, p1SSAge: 65, p2SSAge: 65,
      annualSpend: 300000, currentAnnualSpend: 300000,
      returnAccum: 0, returnRetire: 0, inflation: 0,
    };
    const rows = calcProjection(I);
    const mfj = I.filingStatus === 'single' ? I.irmaaSingleThresholds : I.irmaaMFJThresholds;
    for (const r of rows.slice(0, 5)) {
      expect(r.irmaaMagi).toBeGreaterThanOrEqual(0);
      expect(r.irmaaMagi > mfj[0]).toBe(r.irmaaSurcharge > 0);
    }
    expect(rows[1].irmaaMagi).toBeGreaterThan(mfj[0]);
  });

  it('trad401k control: the identical balances/spend in trad401k instead of tradIra feed the same-year IRMAA MAGI just the same — a 401(k) withdrawal is ordinary income like an IRA one', () => {
    const tradIraVersion: FireInputs = {
      ...BASE,
      p1Age: 66, p2Age: 66, p1BirthYear: 1960, p2BirthYear: 1960,
      p1RetireAge: 60, p2RetireAge: 60,
      p1Trad401kBalance: 0, p2Trad401kBalance: 0,
      p1TradIraBalance: 3_000_000, p2TradIraBalance: 2_000_000,
      p1RothIraBalance: 0, p2RothIraBalance: 0,
      p1TaxableBalance: 0, p2TaxableBalance: 0,
      p1HsaBalance: 0, p2HsaBalance: 0,
      p1SS: 40000, p2SS: 30000, p1SSAge: 65, p2SSAge: 65,
      annualSpend: 300000, currentAnnualSpend: 300000,
      returnAccum: 0, returnRetire: 0, inflation: 0,
    };
    const trad401kVersion: FireInputs = {
      ...tradIraVersion,
      p1Trad401kBalance: 3_000_000, p2Trad401kBalance: 2_000_000,
      p1TradIraBalance: 0, p2TradIraBalance: 0,
    };
    const rowIra = calcProjection(tradIraVersion)[1];
    const row401k = calcProjection(trad401kVersion)[1];
    expect(rowIra.irmaaSurcharge).toBeGreaterThan(0);
    expect(row401k.irmaaSurcharge).toBeCloseTo(rowIra.irmaaSurcharge, 0);
  });

  it('ACA: a same-year tradIra distribution that crosses the 400% FPL cliff settles at the full retail premium in the same row, not the pre-cliff subsidized rate', () => {
    const I: FireInputs = {
      ...BASE,
      p1Age: 60, p2Age: 60, p1RetireAge: 55, p2RetireAge: 55, p1BirthYear: 1966, p2BirthYear: 1966,
      p1Trad401kBalance: 0, p2Trad401kBalance: 0,
      p1TradIraBalance: 2_000_000, p2TradIraBalance: 1_500_000,
      p1RothIraBalance: 0, p2RothIraBalance: 0,
      p1TaxableBalance: 0, p2TaxableBalance: 0,
      p1HsaBalance: 0, p2HsaBalance: 0,
      p1SS: 0, p2SS: 0, p1SSAge: 67, p2SSAge: 67,
      p1HCCost: 12000, p2HCCost: 12000,
      acaCapitalGains: 50_000,
      benchmarkPremium: 24_000,
      annualSpend: 104_000, currentAnnualSpend: 104_000,
      returnAccum: 0, returnRetire: 0, inflation: 0,
    };
    const row = calcProjection(I)[1];
    expect(row.totalHC).toBeCloseTo(24_000, -2);
  });

  it('ACA (inverse direction): a fully tax-free (100%-basis) tradIra conversion stays under the 400% FPL cliff, while an identically-sized fully-taxable conversion crosses it — over-wiring the tax-free share into MAGI is the more likely bug, and only this direction catches it', () => {
    const base: FireInputs = {
      ...BASE,
      p1Age: 60, p2Age: 60, p1RetireAge: 57, p2RetireAge: 57, p1BirthYear: 1966, p2BirthYear: 1966,
      p1Trad401kBalance: 0, p2Trad401kBalance: 0,
      p1TradIraBalance: 40_000, p2TradIraBalance: 0,
      p1RothIraBalance: 0, p2RothIraBalance: 0,
      // Abundant taxable so ordinary retirement spend never also touches tradIra —
      // isolates the conversion's own MAGI contribution from any waterfall-drawn dollars.
      // taxableGainFraction: 0 keeps that isolation complete now that a taxable-account
      // draw's own realized gain also feeds MAGI (see accounts.ts's taxable kind) — this
      // test is specifically about the conversion's basis, not the taxable draw's own.
      p1TaxableBalance: 500_000, p2TaxableBalance: 0, taxableGainFraction: 0,
      p1HsaBalance: 0, p2HsaBalance: 0,
      p1SS: 0, p2SS: 0, p1SSAge: 67, p2SSAge: 67,
      p1HCCost: 12000, p2HCCost: 12000,
      acaCapitalGains: 70_000,
      benchmarkPremium: 24_000,
      annualSpend: 50_000, currentAnnualSpend: 50_000,
      p1TradIraConvertAmt: 30_000,
    };
    const cliff = calcFPL(base) * 4;
    expect(70_000).toBeLessThan(cliff);
    expect(70_000 + 30_000).toBeGreaterThan(cliff);

    // Same $30,000 conversion, same $40,000 pre-conversion balance — only basis differs.
    const taxFreeConversion = calcProjection({ ...base, p1TradIraBasis: 40_000 })[1];
    const taxableConversion = calcProjection({ ...base, p1TradIraBasis: 0 })[1];
    expect(taxFreeConversion.totalHC).toBeLessThan(24_000);
    expect(taxableConversion.totalHC).toBeCloseTo(24_000, -2);
  });

  it('IRMAA (inverse direction): a same-year ordinary tradIra distribution with substantial basis keeps MAGI under a tier that the same gross distribution would otherwise cross', () => {
    const highBasis: FireInputs = {
      ...BASE,
      p1Age: 66, p2Age: 66, p1BirthYear: 1960, p2BirthYear: 1960,
      p1RetireAge: 60, p2RetireAge: 60,
      p1Trad401kBalance: 0, p2Trad401kBalance: 0,
      p1TradIraBalance: 500_000, p2TradIraBalance: 0,
      // 90% basis: the vast majority of any distribution this year is a tax-free return
      // of already-taxed contributions, not new ordinary income.
      p1TradIraBasis: 450_000, p2TradIraBasis: 0,
      p1RothIraBalance: 0, p2RothIraBalance: 0,
      p1TaxableBalance: 0, p2TaxableBalance: 0,
      p1HsaBalance: 0, p2HsaBalance: 0,
      p1SS: 0, p2SS: 0, p1SSAge: 67, p2SSAge: 67,
      annualSpend: 230_000, currentAnnualSpend: 230_000,
    };
    const noBasis: FireInputs = { ...highBasis, p1TradIraBasis: 0 };
    const rowHighBasis = calcProjection(highBasis)[1];
    const rowNoBasis = calcProjection(noBasis)[1];
    // Same gross distribution size (same spend, same starting balance), but the fully
    // taxable version crosses into an IRMAA tier while the mostly-basis version doesn't —
    // proving the basis share is excluded from IRMAA MAGI, not just discounted.
    expect(rowNoBasis.irmaaSurcharge).toBeGreaterThan(0);
    expect(rowHighBasis.irmaaSurcharge).toBe(0);
  });

  it('ACA: a near-cliff tradIra settlement exercises the second (saturating) pass, not just the first — deleting pass 2 would leave this scenario under-priced', () => {
    // Mirrors the "promoted spike" ACA fixture (below) exactly, with balances moved from
    // trad401k to tradIra — MAGI lands under the cliff after a naive single-pass
    // correction, but the correction's own settlement crosses it once actually drawn.
    const acaNear: FireInputs = {
      ...BASE,
      p1Age: 60, p2Age: 60, p1RetireAge: 55, p2RetireAge: 55,
      p1TradIraBalance: 2_000_000, p2TradIraBalance: 1_500_000,
      p1Trad401kBalance: 0, p2Trad401kBalance: 0,
      p1SS: 0, p2SS: 0, p1SSAge: 67, p2SSAge: 67,
      p1HCCost: 12000, p2HCCost: 12000,
      acaCapitalGains: 26_000,
      benchmarkPremium: 24_000,
      annualSpend: 104_000, currentAnnualSpend: 104_000,
    };
    const cliff = calcFPL(acaNear) * 4;
    expect(cliff).toBeCloseTo(86_560, 0);

    const rows = calcProjection(acaNear);
    const row = rows[1];
    const preTaxDrawn = (acaNear.p1TradIraBalance - row.p1TradIra) + (acaNear.p2TradIraBalance - row.p2TradIra);
    expect(preTaxDrawn).toBeGreaterThan(0);

    const provisionalMagi = acaNear.acaCapitalGains;
    const singlePassMagi = provisionalMagi + routeIncome([{ kind: 'tradIra', amount: preTaxDrawn }]).acaMagi;
    const singlePassNet = acaNetPremiumForMagi(singlePassMagi, acaNear);
    expect(singlePassMagi).toBeLessThan(cliff);
    expect(singlePassNet).toBeLessThan(24_000); // a single pass alone would call this "still subsidized"

    // The engine's real two-pass settlement saturates to the full retail premium — strictly
    // more than the single-pass figure, proving the second pass actually fired and changed
    // the result (not a no-op).
    expect(row.totalHC).toBeCloseTo(24_000, -2);
    expect(row.totalHC).toBeGreaterThan(singlePassNet);
  });

  it('ACA settlement: a premium rise paid from a 457(b) counts in MAGI exactly as one paid from a Traditional IRA', () => {
    const fixtureTradIra: FireInputs = {
      ...BASE,
      p1Age: 60, p2Age: 60, p1RetireAge: 55, p2RetireAge: 55,
      p1TradIraBalance: 2_000_000, p2TradIraBalance: 1_500_000,
      p1Trad401kBalance: 0, p2Trad401kBalance: 0,
      p1TaxableBalance: 0, p2TaxableBalance: 0,
      p1SS: 40_000, p2SS: 0, p1SSAge: 60, p2SSAge: 67,
      p1HCCost: 12000, p2HCCost: 12000,
      acaCapitalGains: 26_000,
      benchmarkPremium: 24_000,
      annualSpend: 104_000, currentAnnualSpend: 104_000,
    };
    const fixture457b: FireInputs = {
      ...fixtureTradIra,
      p1TradIraBalance: 0, p2TradIraBalance: 0,
      p1457bBalance: 2_000_000, p2457bBalance: 1_500_000,
    };
    const rowTradIra = calcProjection(fixtureTradIra)[1];
    const row457b = calcProjection(fixture457b)[1];
    expect(rowTradIra.acaCorrectionDelta).toBeGreaterThan(0);
    expect(row457b.acaCorrectionDelta).toBeCloseTo(rowTradIra.acaCorrectionDelta, 0);
    expect(row457b.acaMagi).toBeCloseTo(rowTradIra.acaMagi, 0);
    // Everything the year paid out beyond Social Security came from the one pre-tax account, so all of it is in MAGI,
    // the dollars that paid the higher premium included.
    expect(rowTradIra.acaMagi).toBeGreaterThan(-(rowTradIra.mcFlow ?? 0) + rowTradIra.p1ss - 1);
  });

  it('ACA settlement MAGI attribution: a settlement drawn from qualified Roth money adds nothing to MAGI', () => {
    // Taxable-then-Roth: the $30k taxable balance is spent first and its gain share pushes the
    // household over the 400% FPL cliff, so the premium correction is then drawn from Roth.
    const I: FireInputs = {
      ...BASE,
      p1Age: 61, p2Age: 61, p1RetireAge: 61, p2RetireAge: 61, benchmarkPremium: 24_000,
      p1Trad401kBalance: 0, p2Trad401kBalance: 0, p1TradIraBalance: 0, p2TradIraBalance: 0,
      p1TaxableBalance: 30_000, p2TaxableBalance: 0, p1RothIraBalance: 1_500_000, p2RothIraBalance: 0,
      p1HsaBalance: 0, p2HsaBalance: 0, p1CashBalance: 0, p2CashBalance: 0,
      acaCapitalGains: 0, p1RothConvertAmt: 0, p1SS: 0, p2SS: 0,
      p1BridgeIncome: 80_000, p1BridgeStartAge: 50, p1BridgeEndAge: 70,
      taxableGainFraction: 0.5, annualSpend: 110_000, currentAnnualSpend: 110_000,
      returnAccum: 0, returnRetire: 0, inflation: 0, acaTaxFreeFirst: 2,
      p1RothFirstContributionYear: 2005, p1RothContribBasis: 0,
    };
    const row = calcProjection(I)[1];
    expect(row.acaCorrectionDelta).toBeGreaterThan(0);
    expect(row.p1Roth).toBeLessThan(1_500_000);
    // 80k bridge + the realized gain on the 30k of taxable money (15k), and nothing from Roth.
    expect(row.acaMagi).toBeCloseTo(95_000, -2);
  });
});

describe('structural fix: "amount actually distributed from tradIra this year" is measured once, at the true end of Step 7 (round-2 code-review2-2/codebase-fit-15/16/17)', () => {
  // Single filer, taxable and trad401k both $0, pre-Medicare, substantial basis — the exact
  // shape code-review2-2 names: a draw large enough that the ordinary-income tax gross-up
  // AND the early-withdrawal penalty draw both cascade into tradIra on top of the net draw
  // itself, once taxable/trad401k are exhausted.
  const CASCADE_BASE: FireInputs = {
    ...BASE,
    p2Enabled: 0, filingStatus: 'single',
    p1RetireAge: 50,
    p1TaxableBalance: 0, p1Trad401kBalance: 0, p1RothIraBalance: 0, p1HsaBalance: 0,
    p1ContribRate: 0, p1Match: 0, p1MegaBackdoorContrib: 0,
    p1TradIraBalance: 500_000,
    p1TradIraBasis: 450_000, // 90% basis
    annualSpend: 100_000,
  };

  it('the penalty base captures the gross-up cascade — charges more than a "net draw only" base (the pre-fix bug) would', () => {
    const rows = calcProjection(CASCADE_BASE);
    const row49 = rows.find((r) => r.p1age === 49)!; // last working year — Step-7-start balance for row 50
    const row50 = rows.find((r) => r.p1age === 50)!; // first retired, pre-59½ row with a real draw
    // Basis fraction at the top of Step 7, reconstructed from the engine's own reported
    // pre-draw balance (row49's end-of-year balance = row50's Step-7-start balance, since
    // no contribution lands in a retired row).
    const basisFraction = 450_000 / row49.p1TradIra;
    // The pre-fix bug measured the penalty base right after the net draw alone, before the
    // ordinary-income tax gross-up (a further tradIra draw, since taxable/trad401k are both
    // $0 here) had run — undercounting exactly the gross-up's own taxable contribution.
    const preFixPenalty = row50.netDraw * (1 - basisFraction) * 0.10;
    expect(row50.earlyWithdrawalPenalty).toBeGreaterThan(preFixPenalty);
    // Not just a rounding difference — the gap is on the order of the gross-up's own
    // taxable share at the 10% penalty rate.
    expect(row50.earlyWithdrawalPenalty - preFixPenalty).toBeGreaterThan(100);
  });

  it('a high-basis household settles meaningfully less ssTax than a $0-basis household through the settlement, including the draw ACA\'s own correction pulls from tradIra', () => {
    // Not an isolated pin on Pass 3 alone — Pass 1's own MAGI and the ACA correction's size
    // both also move with basis in this fixture, so this is a whole-cascade behavioral
    // check (every stage, including Pass 3's settlement-of-a-settlement, must keep
    // excluding basis or this stops holding), not a mutation-isolated unit test of Pass 3's
    // one line in particular.
    const acaNear = (basis: number): FireInputs => ({
      ...BASE,
      p1Age: 60, p2Age: 60, p1RetireAge: 55, p2RetireAge: 55,
      p1TradIraBalance: 2_000_000, p2TradIraBalance: 1_500_000,
      p1TradIraBasis: basis, p2TradIraBasis: 0,
      p1Trad401kBalance: 0, p2Trad401kBalance: 0,
      p1SS: 40_000, p2SS: 0, p1SSAge: 60, p2SSAge: 67,
      p1HCCost: 12000, p2HCCost: 12000,
      acaCapitalGains: 26_000,
      benchmarkPremium: 24_000,
      annualSpend: 104_000, currentAnnualSpend: 104_000,
    });
    const zeroBasis = calcProjection(acaNear(0))[1];
    const highBasis = calcProjection(acaNear(1_900_000))[1]; // 95% basis
    // Both scenarios still cross into the same settled ACA/IRMAA/SS-provisional territory
    // (Pass 3 actually fires in both), but the high-basis household's real ordinary income
    // from the same-dollar settlement is much smaller.
    expect(highBasis.ssTax).toBeLessThan(zeroBasis.ssTax);
  });
});

describe('457(b) governmental plan — no early-withdrawal penalty at any age', () => {
  it('a withdrawal from a 457(b) owes ordinary income tax but $0 penalty — an identical trad401k balance owes the same tax plus the standard 10% penalty', () => {
    // Both retire well before the two consecutive rows compared below, so growth is
    // consistently the retirement-phase rate for both — same "dollar-exact reconstruction"
    // discipline the tradIra/trad401k parity test above uses (row51 vs row52, not a
    // relationship back to the original starting balance, which growth would otherwise
    // contaminate over the intervening accumulation years).
    const mk457b = (): FireInputs => ({
      ...BASE,
      p1RetireAge: 45, p2RetireAge: 43,
      p1ContribRate: 0, p1Match: 0, p1457bContribRate: 0,
      p1Trad401kBalance: 0, p1TradIraBalance: 0, p1RothIraBalance: 0, p1HsaBalance: 0, p1TaxableBalance: 0,
      p1457bBalance: 1_000_000,
      p2Trad401kBalance: 0, p2TradIraBalance: 0, p2RothIraBalance: 0, p2HsaBalance: 0, p2TaxableBalance: 0,
      annualSpend: 30000, currentAnnualSpend: 30000,
    });
    const mk401k = (): FireInputs => ({ ...mk457b(), p1457bBalance: 0, p1Trad401kBalance: 1_000_000 });

    const proj457b = calcProjection(mk457b());
    const proj401k = calcProjection(mk401k());
    const ret = realRet(mk457b(), 'retire'); // identical rate inputs in both fixtures

    const row51_457b = proj457b.find((r) => r.p1age === 51)!;
    const row52_457b = proj457b.find((r) => r.p1age === 52)!;
    const row51_401k = proj401k.find((r) => r.p1age === 51)!;
    const row52_401k = proj401k.find((r) => r.p1age === 52)!;

    expect(row52_457b.earlyWithdrawalPenalty).toBe(0);
    expect(row52_401k.earlyWithdrawalPenalty).toBeGreaterThan(0);
    // Same distribution, so the same tax on it; the 401(k) year also draws extra pre-tax dollars to pay
    // its penalty, and that extra distribution is taxable too (at most about a third of the penalty).
    expect(row52_401k.ordinaryTax).toBeGreaterThanOrEqual(row52_457b.ordinaryTax);
    expect(row52_401k.ordinaryTax - row52_457b.ordinaryTax).toBeLessThan(0.35 * row52_401k.earlyWithdrawalPenalty + 1);

    // Dollar-exact reconstruction: trad401k's balance drop this year also includes the
    // 10% penalty's own draw on top of the taxable distribution, so distributed =
    // drop / 1.10; 457b has no such extra draw, so its own drop IS the distribution.
    const drawn457b = row51_457b.p1457b - row52_457b.p1457b / (1 + ret);
    const drawn401kGrossed = row51_401k.p1k401 - row52_401k.p1k401 / (1 + ret);
    // §72(t)(1) taxes every early dollar out of the 401(k), the draws that pay the penalty and its tax included, so the
    // penalty is exactly 10% of the balance drop; the 457(b) year draws only the spending and its income tax.
    expect(row52_401k.earlyWithdrawalPenalty).toBeCloseTo(drawn401kGrossed * EARLY_WITHDRAWAL_PENALTY, 0);
    expect(drawn401kGrossed - drawn457b).toBeGreaterThanOrEqual(row52_401k.earlyWithdrawalPenalty - 1);
  });
});

describe('457(b) contribution limit — standard tiers, final-three-years special catch-up, and independence from the 401k limit', () => {
  // A single filer who never retires in the tested range, so bothRet (p1ret && p2ret) is
  // false throughout and growth is consistently the accumulation-phase rate — dividing a
  // row's balance by (1+ret) recovers exactly what Step 1 deposited that year, undoing
  // Step 8's own-row growth. The rate is kept at a nonzero value so the recovered deposit
  // does not depend on a degenerate growth factor.
  const contribFixture = (overrides: Partial<FireInputs> = {}): FireInputs => ({
    ...BASE,
    p2Enabled: 0, filingStatus: 'single',
    p1Salary: 500_000, p1SalaryGrowth: 0, p1Match: 0,
    p1Trad401kBalance: 0, p1457bBalance: 0,
    p1RetireAge: 90,
    ...overrides,
  });

  it('stacks independently of the 401k elective-deferral limit — maxing both in the same year gets both limits\' full sum, not a shared cap', () => {
    const I = contribFixture({ p1ContribRate: 1, p1457bContribRate: 1 });
    const ret = realRet(I, 'accum');
    const row41 = calcProjection(I).find((r) => r.p1age === 41)!; // <50, no catch-up either side
    const contrib401k = row41.p1k401 / (1 + ret);
    const contrib457b = row41.p1457b / (1 + ret);
    expect(contrib401k).toBeCloseTo(BASE.irs401kLimit, 0);
    expect(contrib457b).toBeCloseTo(BASE.irs401kLimit, 0);
    expect(contrib401k + contrib457b).toBeCloseTo(2 * BASE.irs401kLimit, -1);
  });

  it('outside the final-three-years window, stacks the standard age-50+ catch-up exactly like eff401kLimit', () => {
    const I = contribFixture({
      p1ContribRate: 0, p1457bContribRate: 1,
      p1NormalRetirementAge: 65, p1457bUnderutilizedRoom: 30_000,
    });
    const ret = realRet(I, 'accum');
    const rows = calcProjection(I);
    // Age 55 is well outside [62, 65) — standard base + age-50+ catch-up applies, the
    // special catch-up ceiling does not, even though underutilizedRoom is set.
    const row54 = rows.find((r) => r.p1age === 54)!;
    const row55 = rows.find((r) => r.p1age === 55)!;
    const contribAt55 = row55.p1457b / (1 + ret) - row54.p1457b;
    expect(contribAt55).toBeCloseTo(BASE.irs401kLimit + BASE.irs401kCatchupLimit, 0);
  });

  it('the final-three-years special catch-up: a 62-year-old with NRA 65 and $30,000 of underutilized room gets a $51,000 ceiling — not the $34,000 the standard age-50+ catch-up alone would give', () => {
    const I = contribFixture({
      p1ContribRate: 0, p1457bContribRate: 1,
      p1NormalRetirementAge: 65, p1457bUnderutilizedRoom: 30_000,
    });
    const ret = realRet(I, 'accum');
    const rows = calcProjection(I);
    const row61 = rows.find((r) => r.p1age === 61)!;
    const row62 = rows.find((r) => r.p1age === 62)!;
    const contribAt62 = row62.p1457b / (1 + ret) - row61.p1457b;

    const standardCatchupAlone = BASE.irs401kLimit + BASE.irs401kCatchupLimit;
    expect(standardCatchupAlone).toBe(34_000);
    expect(contribAt62).toBeCloseTo(51_000, -1);
    expect(contribAt62).toBeGreaterThan(standardCatchupAlone);
  });

  it('a $0 underutilized-room default (the DEF/wizard default) still gets the standard age-50+/age-60-63 catch-up inside the final-three-years window — being in-window doesn\'t forfeit tiers the special formula alone would waste', () => {
    const I = contribFixture({
      p1ContribRate: 0, p1457bContribRate: 1,
      p1NormalRetirementAge: 65, p1457bUnderutilizedRoom: 0,
    });
    const ret = realRet(I, 'accum');
    const rows = calcProjection(I);
    const row61 = rows.find((r) => r.p1age === 61)!;
    const row62 = rows.find((r) => r.p1age === 62)!;
    // In-window with $0 room, the special-catchup formula collapses to `base`
    // (min(2×base, base+0)) — smaller than the standard age-60-63 super catch-up tier
    // ($25,500+$11,750=$37,250) a 62-year-old still qualifies for. Per IRC §414(v)(2)(E),
    // the super catch-up REPLACES the standard age-50+ catch-up rather than stacking with
    // it. IRC §457(b)(3) is "the greater of," not "in lieu of" — this must still win.
    const contribAt62 = row62.p1457b / (1 + ret) - row61.p1457b;
    expect(contribAt62).toBeCloseTo(BASE.irs401kLimit + BASE.irs401kSuperCatchupLimit, -1);
    expect(contribAt62).toBeCloseTo(37_250, -1);
  });

  it('at age 64 (still in-window for NRA 65, past the age-60-63 super catch-up), the standard age-50+ catch-up alone still beats the $0-room special formula', () => {
    const I = contribFixture({
      p1ContribRate: 0, p1457bContribRate: 1,
      p1NormalRetirementAge: 65, p1457bUnderutilizedRoom: 0,
    });
    const ret = realRet(I, 'accum');
    const rows = calcProjection(I);
    const row63 = rows.find((r) => r.p1age === 63)!;
    const row64 = rows.find((r) => r.p1age === 64)!;
    // Standard tiers at 64: base + age-50+ catch-up only (64 > 63, so no super catch-up)
    // = $34,000. Special formula with $0 room = $25,500. Greater-of = $34,000.
    // -1 precision (within $5), not 0: this fixture accumulates decades of compounded,
    // per-row-rounded contributions before age 64, so the row64/(1+ret) - row63
    // reconstruction carries a small residual from that accumulated rounding — the same
    // reconstruction technique the no-penalty test above tolerates at a coarser precision.
    const contribAt64 = row64.p1457b / (1 + ret) - row63.p1457b;
    expect(contribAt64).toBeCloseTo(BASE.irs401kLimit + BASE.irs401kCatchupLimit, -1);
    expect(contribAt64).toBeCloseTo(34_000, -1);
  });

  it('reads irs401kLimit/irs401kCatchupLimit/irs401kSuperCatchupLimit directly — no separate 457(b) limit fields exist to go stale if only the Annual Update Wizard\'s 401k step is updated', () => {
    const mk = (irs401kLimit: number): FireInputs => contribFixture({ p1ContribRate: 0, p1457bContribRate: 1, irs401kLimit });
    const ret = realRet(mk(BASE.irs401kLimit), 'accum'); // returnAccum/inflation unchanged between the two calls
    const row41Base = calcProjection(mk(BASE.irs401kLimit)).find((r) => r.p1age === 41)!;
    const row41Higher = calcProjection(mk(BASE.irs401kLimit + 5000)).find((r) => r.p1age === 41)!;
    const contribBase = row41Base.p1457b / (1 + ret);
    const contribHigher = row41Higher.p1457b / (1 + ret);
    expect(contribHigher).toBeCloseTo(contribBase + 5000, -1);
  });
});

describe('457(b) RMD family independence — the employer-plan family with two real members', () => {
  it("forces trad401k's and 457b's RMDs independently — the employer-plan family does not pool a divisor even between two of its own members — neither's shortfall is silently satisfied by selling the other", () => {
    const fixture: FireInputs = {
      ...BASE,
      p2Enabled: 0, filingStatus: 'single',
      p1RetireAge: 60,
      p1Trad401kBalance: 1_500_000,
      p1457bBalance: 800_000,
      p1TaxableBalance: 3_000_000,
      p1TradIraBalance: 0, p1RothIraBalance: 0, p1HsaBalance: 0,
      annualSpend: 60000,
    };
    const proj = calcProjection(fixture);
    const ret = realRet(fixture, 'retire');
    const row74 = proj.find((r) => r.p1age === 74)!;
    const row75 = proj.find((r) => r.p1age === 75)!;
    const expectedTradRmd = row74.p1k401 / RMD_TABLE[75];
    const expected457bRmd = row74.p1457b / RMD_TABLE[75];
    expect(expectedTradRmd).toBeGreaterThan(0);
    expect(expected457bRmd).toBeGreaterThan(0);
    // The merged total (sanity check the per-account assertions below narrow).
    expect(row75.p1Rmd).toBeCloseTo(expectedTradRmd + expected457bRmd, -1);
    // Per-account balance movement — trad401k's own balance drops by exactly trad401k's
    // own RMD, and 457b's by exactly its own; neither kind's forced sale draws down the
    // other's balance. This is also the concrete proof that the RMD prior-balance
    // snapshot (prevP1RmdBal, projection.ts) is generic over every RMD-applicable kind:
    // a snapshot hardcoded to `{ trad401k, tradIra }` would silently read 0 for 457b's
    // prior balance and force a $0 457b RMD regardless of its real balance.
    expect(row74.p1k401 - row75.p1k401 / (1 + ret)).toBeCloseTo(expectedTradRmd, -1);
    expect(row74.p1457b - row75.p1457b / (1 + ret)).toBeCloseTo(expected457bRmd, -1);
  });
});

describe('457(b) same-year MAGI crossing', () => {
  it('a same-year 457b waterfall-drawn distribution large enough to cross an IRMAA tier shows up in the SAME row', () => {
    const I: FireInputs = {
      ...BASE,
      p1Age: 66, p2Age: 66, p1BirthYear: 1960, p2BirthYear: 1960,
      p1RetireAge: 60, p2RetireAge: 60,
      p1Trad401kBalance: 0, p2Trad401kBalance: 0,
      p1TradIraBalance: 0, p2TradIraBalance: 0,
      p1457bBalance: 3_000_000, p2457bBalance: 2_000_000,
      p1RothIraBalance: 0, p2RothIraBalance: 0,
      p1TaxableBalance: 0, p2TaxableBalance: 0,
      p1HsaBalance: 0, p2HsaBalance: 0,
      p1SS: 40000, p2SS: 30000, p1SSAge: 65, p2SSAge: 65,
      annualSpend: 300000, currentAnnualSpend: 300000,
      returnAccum: 0, returnRetire: 0, inflation: 0,
    };
    const row = calcProjection(I)[1];
    expect(row.irmaaSurcharge).toBeGreaterThan(0);
  });
});

describe('457(b) draw order — ahead of trad401k/tradIra', () => {
  it('draws down 457b before trad401k when a single-row withdrawal reaches both — same total ordinary tax as holding it all in trad401k, but only the trad401k portion carries a penalty', () => {
    const I: FireInputs = {
      ...BASE,
      p2Enabled: 0, filingStatus: 'single',
      p1RetireAge: 45,
      p1ContribRate: 0, p1Match: 0, p1457bContribRate: 0,
      p1TaxableBalance: 0, p1TradIraBalance: 0, p1RothIraBalance: 0, p1HsaBalance: 0,
      p1457bBalance: 20000, p1Trad401kBalance: 100000,
      annualSpend: 30000, currentAnnualSpend: 30000,
      returnAccum: 0, returnRetire: 0, inflation: 0,
    };
    const row = calcProjection(I).find((r) => r.p1age === 45)!;
    // 457b (rank 2) is fully exhausted before trad401k (rank 3) is touched at all.
    expect(row.p1457b).toBe(0);
    expect(row.p1k401).toBeGreaterThan(0);
    expect(row.p1k401).toBeLessThan(100000);
    expect(row.earlyWithdrawalPenalty).toBeGreaterThan(0); // from the trad401k portion only

    const allIn401k: FireInputs = { ...I, p1457bBalance: 0, p1Trad401kBalance: 120000 };
    const rowAll401k = calcProjection(allIn401k).find((r) => r.p1age === 45)!;
    // Same total pre-tax dollars, so the same tax on them; the draw order changes the penalty (457b's own
    // $20k share is exempt), and the extra pre-tax dollars drawn to pay that penalty are taxable too.
    const penaltyGap = rowAll401k.earlyWithdrawalPenalty - row.earlyWithdrawalPenalty;
    expect(rowAll401k.ordinaryTax).toBeGreaterThanOrEqual(row.ordinaryTax);
    expect(rowAll401k.ordinaryTax - row.ordinaryTax).toBeLessThan(0.35 * penaltyGap + 1);
    expect(rowAll401k.earlyWithdrawalPenalty).toBeGreaterThan(row.earlyWithdrawalPenalty);
  });
});

// ── Solo 401(k) / SEP-IRA / SIMPLE IRA ─────────────────────────────
describe('solo401kContribution', () => {
  it('low earner: a full deferral leaves the employer piece at (earnings − deferral) / 2, so the total never exceeds earnings', () => {
    const r = solo401kContribution(45, 30000, 1, BASE);
    expect(r.electiveDeferral).toBe(BASE.irs401kLimit);
    expect(r.profitSharing).toBeCloseTo((30000 - BASE.irs401kLimit) / 2, 6);
    expect(r.contribution).toBeCloseTo(BASE.irs401kLimit + (30000 - BASE.irs401kLimit) / 2, 6);
    expect(r.contribution).toBeLessThanOrEqual(30000);
    expect(solo401kContribution(45, 10000, 1, BASE).contribution).toBeLessThanOrEqual(10000);
  });

  it('52-year-old, $300k net SE earnings: $94,000 uncapped, clamped to $83,500 by §415(c)+catch-up — both figures asserted', () => {
    const r = solo401kContribution(52, 300000, 1, BASE); // rate 100% so the deferral clamps at eff401kLimit itself
    expect(r.electiveDeferral).toBeCloseTo(34000, 0); // 25500 base + 8500 catch-up
    expect(r.profitSharing).toBeCloseTo(60000, 0); // 20% × 300,000
    expect(r.uncapped).toBeCloseTo(94000, 0);
    expect(r.contribution).toBeCloseTo(83500, 0); // 75000 (§415c) + 8500 catch-up
  });

  it('a lower deferral rate is not further clamped by §415(c) — the clamp only bites once the sum is actually large', () => {
    const r = solo401kContribution(35, 100000, 0.05, BASE); // 5000 deferral + 20000 profit-sharing = 25000, well under the cap
    expect(r.uncapped).toBeCloseTo(25000, 0);
    expect(r.contribution).toBeCloseTo(25000, 0);
  });

  it('a 1% deferral rate uses NO catch-up headroom, so §415(c) clamps to $75,000, not $83,500', () => {
    // 52-year-old, $400k net SE earnings, 1% deferral rate: only $4,000 is deferred —
    // nowhere near the $25,500 base limit, so zero catch-up dollars were actually
    // deferred. The pre-fix code granted the full $8,500 catch-up headroom to the §415(c)
    // clamp regardless (age-eligible alone was enough), producing $83,500.
    const r = solo401kContribution(52, 400000, 0.01, BASE);
    expect(r.electiveDeferral).toBeCloseTo(4000, 0);
    expect(r.profitSharing).toBeCloseTo(80000, 0); // 20% × $400,000, under the 25% × $375,000 = $93,750 comp-limit figure
    expect(r.uncapped).toBeCloseTo(84000, 0);
    expect(r.contribution).toBeCloseTo(75000, 0); // $0 catch-up headroom added to §415(c)
  });

  it('a PARTIAL deferral (some but not all catch-up used) grants only the catch-up actually deferred, not the full headroom', () => {
    // 52-year-old, $300k net SE earnings, 9% deferral rate: $27,000 deferred — $1,500
    // beyond the $25,500 base limit, so only $1,500 of the $8,500 catch-up limit was
    // actually used. The pre-existing tests only covered rate=1 (full catch-up genuinely
    // used) or well-under-the-cap (zero catch-up used) — this is the case in between that
    // shipped untested and would have passed a stub that just always added the full $8,500.
    const r = solo401kContribution(52, 300000, 0.09, BASE);
    expect(r.electiveDeferral).toBeCloseTo(27000, 0);
    expect(r.profitSharing).toBeCloseTo(60000, 0); // 20% × 300,000, under the comp cap
    expect(r.uncapped).toBeCloseTo(87000, 0);
    // §415(c) $75,000 + only the $1,500 of catch-up actually deferred = $76,500 — NOT
    // $83,500 ($75,000 + the full $8,500 headroom), which is what the pre-fix code (and a
    // naive "always add the full catch-up" implementation) would have produced.
    expect(r.contribution).toBeCloseTo(76500, 0);
    expect(r.contribution).not.toBeCloseTo(83500, 0);
  });

  it('profit-sharing is limited by §401(a)(17) at the 25% plan rate (Pub. 560 step 6), same as sepIraContribution, even when §415(c) does not bind', () => {
    // §415(c) raised out of the way so the comp-cap's own effect on the uncapped/final
    // figure is directly visible, isolating bug B from bug A/the §415(c) clamp.
    const I = { ...BASE, irs415cLimit: 200000 };
    const r = solo401kContribution(39, 500000, 1, I); // age 39: no catch-up in play at all
    expect(r.electiveDeferral).toBeCloseTo(25500, 0); // base limit only
    expect(r.profitSharing).toBeCloseTo(93750, 0); // 25% × the $375,000 comp limit (20% × $500,000 = $100,000 is the larger figure)
    expect(r.profitSharing).not.toBeCloseTo(100000, 0); // 20% × the raw, uncapped $500,000
    expect(r.uncapped).toBeCloseTo(119250, 0);
    expect(r.contribution).toBeCloseTo(119250, 0); // §415(c) ($200k) doesn't bind here
  });

  it('a combined §402(g) elective-deferral pool with alreadyDeferredElsewhere reduces this plan\'s own room and catch-up-used figure', () => {
    // Same person, same year, already deferred $20,000 into a separate W-2 401(k) —
    // leaves only $14,000 of the $34,000 combined (base + catch-up) ceiling for this
    // Solo 401(k)'s own elective deferral, and only $5,500 of *base* room, so $8,500 of
    // this plan's own $14,000 deferral counts as catch-up (exhausting the full $8,500
    // limit), not $14,000 minus the unreduced $25,500 base limit (which would wrongly
    // compute $0 of catch-up used here). $400k of earnings (20% = $80,000, under the $93,750
    // comp-limit figure) makes the uncapped total ($14,000 + $80,000 = $94,000) large enough that the §415(c) clamp
    // — correctly widened by the full $8,500 catch-up headroom this plan actually used —
    // binds at $83,500.
    const r = solo401kContribution(52, 400000, 1, BASE, 20000);
    expect(r.electiveDeferral).toBeCloseTo(14000, 0);
    expect(r.uncapped).toBeCloseTo(94000, 0);
    expect(r.contribution).toBeCloseTo(83500, 0);
  });

  it('a 61-year-old\'s elective-deferral room is base + super catch-up only, not base + catch-up + super catch-up (IRC §414(v)(2)(E) — ages 60-63 REPLACE, not stack with, the standard catch-up)', () => {
    const r = solo401kContribution(61, 300000, 1, BASE);
    expect(r.electiveDeferral).toBeCloseTo(37250, 0); // 25500 base + 11750 super catch-up
    expect(r.electiveDeferral).not.toBeCloseTo(45750, 0); // NOT 25500 + 8500 + 11750 stacked
  });
});

describe('eff401kLimit (401(k) contribution room) — ages 60-63 REPLACE, not stack with, the standard age-50+ catch-up (IRC §414(v)(2)(E))', () => {
  // Same reconstruction technique as the 457(b) block above: 100% contribution rate
  // clamps the deposit to exactly eff401kLimit each year, and dividing a row's balance
  // by (1+ret) recovers what Step 1 deposited that year.
  const fixture = (overrides: Partial<FireInputs> = {}): FireInputs => ({
    ...BASE,
    p2Enabled: 0, filingStatus: 'single',
    p1Salary: 500_000, p1SalaryGrowth: 0, p1Match: 0,
    p1Trad401kBalance: 0, p1ContribRate: 1,
    p1RetireAge: 90,
    ...overrides,
  });

  it('a 62-year-old gets base + super catch-up only', () => {
    const I = fixture();
    const ret = realRet(I, 'accum');
    const rows = calcProjection(I);
    const row61 = rows.find((r) => r.p1age === 61)!;
    const row62 = rows.find((r) => r.p1age === 62)!;
    const contribAt62 = row62.p1k401 / (1 + ret) - row61.p1k401;
    expect(contribAt62).toBeCloseTo(BASE.irs401kLimit + BASE.irs401kSuperCatchupLimit, -1);
    expect(contribAt62).toBeCloseTo(37_250, -1);
    expect(contribAt62).not.toBeCloseTo(BASE.irs401kLimit + BASE.irs401kCatchupLimit + BASE.irs401kSuperCatchupLimit, 0);
  });

  it('a 55-year-old (50+, outside 60-63) gets base + the standard catch-up', () => {
    const I = fixture();
    const ret = realRet(I, 'accum');
    const rows = calcProjection(I);
    const row54 = rows.find((r) => r.p1age === 54)!;
    const row55 = rows.find((r) => r.p1age === 55)!;
    const contribAt55 = row55.p1k401 / (1 + ret) - row54.p1k401;
    expect(contribAt55).toBeCloseTo(BASE.irs401kLimit + BASE.irs401kCatchupLimit, 0);
  });

  it('a 64-year-old (past the super catch-up window) reverts to base + the standard catch-up', () => {
    const I = fixture();
    const ret = realRet(I, 'accum');
    const rows = calcProjection(I);
    const row63 = rows.find((r) => r.p1age === 63)!;
    const row64 = rows.find((r) => r.p1age === 64)!;
    const contribAt64 = row64.p1k401 / (1 + ret) - row63.p1k401;
    expect(contribAt64).toBeCloseTo(BASE.irs401kLimit + BASE.irs401kCatchupLimit, -1);
  });
});

describe('sepIraContribution — comp-cap-then-rate, not a flat 25%', () => {
  it('$400k net SE earnings → $75,000 via the comp-cap-then-rate sequence, not 25% of $400k ($100k) or 25% of the comp-capped $375k ($93,750)', () => {
    const contrib = sepIraContribution(400000, BASE);
    expect(contrib).toBeCloseTo(75000, 0);
    expect(contrib).not.toBeCloseTo(100000, 0);
    expect(contrib).not.toBeCloseTo(93750, 0);
  });

  it('the 20% figure binds but §415(c) does not — distinguishes the clamps from the headline case above, where §415(c) is the one that binds', () => {
    const I = { ...BASE, irs415cLimit: 100000 };
    // 20% × 400,000 = 80,000 is under both the comp-limit figure (25% × 375,000 = 93,750) and
    // the now-raised 415(c) limit, so neither clamp engages (Pub. 560 worksheet steps 5-8).
    expect(sepIraContribution(400000, I)).toBeCloseTo(80000, 0);
  });

  it('the §401(a)(17) comp limit applies at the 25% plan rate: a $200,000 limit caps the contribution at $50,000', () => {
    expect(sepIraContribution(600000, { ...BASE, irs401aSeventeenLimit: 200000 })).toBeCloseTo(50000, 0);
  });

  it('§415(c) binds even though the comp cap does not', () => {
    const I = { ...BASE, irs415cLimit: 50000 };
    expect(sepIraContribution(400000, I)).toBeCloseTo(50000, 0);
  });
});

describe('effSimpleLimit — ages 60-63 REPLACE, not stack with, the standard catch-up', () => {
  it('61-year-old: $17,500 + $5,250 = $22,750, not a further +$4,000 stacked on top', () => {
    expect(effSimpleLimit(61, BASE)).toBe(22750);
  });
  it('52-year-old: standard age-50+ catch-up only', () => {
    expect(effSimpleLimit(52, BASE)).toBe(21500);
  });
  it('30-year-old: base limit only', () => {
    expect(effSimpleLimit(30, BASE)).toBe(17500);
  });
});

describe('simpleIraPenaltyRate — 25% first two years, 10% after', () => {
  it('inside the first two years of participation: 25%', () => {
    expect(simpleIraPenaltyRate(2026, 2026)).toBe(0.25);
    expect(simpleIraPenaltyRate(2027, 2026)).toBe(0.25);
  });
  it('two or more years after the first contribution: the standard 10%', () => {
    expect(simpleIraPenaltyRate(2028, 2026)).toBe(0.10);
    expect(simpleIraPenaltyRate(2030, 2020)).toBe(EARLY_WITHDRAWAL_PENALTY);
  });
});

describe('Solo 401(k)/SEP-IRA engine-wired contribution deposits', () => {
  it('deposits the clamped Solo 401(k) contribution into p1Solo401k, not the uncapped figure', () => {
    const I: FireInputs = {
      ...BASE, p2Enabled: 0, filingStatus: 'single',
      p1Age: 51, p1RetireAge: 65,
      p1NetSEEarnings: 300000, p1Solo401kContribRate: 1,
      p1Salary: 0, p1Bonus: 0, p1ContribRate: 0, p1Match: 0,
      p1Trad401kBalance: 0, p1TradIraBalance: 0, p1RothIraBalance: 0, p1TaxableBalance: 0, p1HsaBalance: 0,
      // Equal returnAccum/inflation — a true 0% real return — so this year's deposit isn't
      // also carrying a year of growth.
      returnAccum: 0.05, returnRetire: 0.05, inflation: 0.05,
    };
    const row = calcProjection(I).find(r => r.p1age === 52)!;
    expect(row.p1Solo401k).toBeCloseTo(83500, 0);
  });

  it('deposits the SEP-IRA employer contribution into p1SepIra', () => {
    const I: FireInputs = {
      ...BASE, p2Enabled: 0, filingStatus: 'single',
      p1Age: 39, p1RetireAge: 65,
      p1NetSEEarnings: 400000, p1SepIraBalance: 1, // a SEP-IRA balance is how the plan is elected
      p1Salary: 0, p1Bonus: 0, p1ContribRate: 0, p1Match: 0,
      p1Trad401kBalance: 0, p1TradIraBalance: 0, p1RothIraBalance: 0, p1TaxableBalance: 0, p1HsaBalance: 0,
      returnAccum: 0.05, returnRetire: 0.05, inflation: 0.05,
    };
    const row = calcProjection(I).find(r => r.p1age === 40)!;
    expect(row.p1SepIra).toBeCloseTo(75000, -1);
  });
});

describe('SIMPLE IRA engine-wired deferral + mandatory employer contribution', () => {
  it('61-year-old: $22,750 deferral cap, 3% mandatory match on $80k net SE earnings adds $2,400', () => {
    const I: FireInputs = {
      ...BASE, p2Enabled: 0, filingStatus: 'single',
      p1Age: 60, p1RetireAge: 70,
      p1NetSEEarnings: 80000, p1SimpleContrib: 30000, p1SimpleMatchRate: 0.03,
      p1Salary: 0, p1Bonus: 0, p1ContribRate: 0, p1Match: 0,
      p1Trad401kBalance: 0, p1TradIraBalance: 0, p1RothIraBalance: 0, p1TaxableBalance: 0, p1HsaBalance: 0,
      returnAccum: 0.05, returnRetire: 0.05, inflation: 0.05,
    };
    const row = calcProjection(I).find(r => r.p1age === 61)!;
    // $30,000 requested deferral clamps to the $22,750 ceiling; the 3% match is on net earnings from
    // self-employment (92.35% of profit, §408(p)(6)(A)(ii)), mirroring p1Match's rate-times-compensation shape.
    expect(row.p1SimpleIra).toBeCloseTo(22750 + 0.03 * 80000 * 0.9235, 0);
  });
});

describe('SIMPLE IRA early-withdrawal penalty — time-windowed 25%-vs-10%', () => {
  it('$10k withdrawal at 45, inside the account\'s first two years of participation: $2,500 (25%)', () => {
    const I: FireInputs = {
      ...BASE, p2Enabled: 0, filingStatus: 'single',
      p1Age: 44, p1RetireAge: 45, currentYear: 2026,
      p1SimpleIraBalance: 10000, p1SimpleFirstContribYear: 2026,
      p1Salary: 0, p1Bonus: 0, p1ContribRate: 0, p1Match: 0, p1SS: 0,
      p1Trad401kBalance: 0, p1TradIraBalance: 0, p1RothIraBalance: 0, p1TaxableBalance: 0, p1HsaBalance: 0,
      annualSpend: 50000, currentAnnualSpend: 50000,
      returnAccum: 0, returnRetire: 0, inflation: 0,
    };
    const row = calcProjection(I).find(r => r.p1age === 45)!;
    expect(row.p1SimpleIra).toBe(0); // the whole $10k balance is drawn — nothing else to draw from
    expect(row.earlyWithdrawalPenalty).toBeCloseTo(2500, 0);
  });

  it('the same $10k withdrawal, two or more years after the first contribution: $1,000 (10%)', () => {
    const I: FireInputs = {
      ...BASE, p2Enabled: 0, filingStatus: 'single',
      p1Age: 44, p1RetireAge: 45, currentYear: 2026,
      p1SimpleIraBalance: 10000, p1SimpleFirstContribYear: 2020,
      p1Salary: 0, p1Bonus: 0, p1ContribRate: 0, p1Match: 0, p1SS: 0,
      p1Trad401kBalance: 0, p1TradIraBalance: 0, p1RothIraBalance: 0, p1TaxableBalance: 0, p1HsaBalance: 0,
      annualSpend: 50000, currentAnnualSpend: 50000,
      returnAccum: 0, returnRetire: 0, inflation: 0,
    };
    const row = calcProjection(I).find(r => r.p1age === 45)!;
    expect(row.p1SimpleIra).toBe(0);
    expect(row.earlyWithdrawalPenalty).toBeCloseTo(1000, 0);
  });
});

describe('RMD family aggregation — 3-member IRA family, the first real N>2 aggregating-family test', () => {
  it('pools tradIra+sepIra+simpleIra into one divisor and force-sells whichever member actually holds the balance, not just the member requiredRmdByKind happened to attribute the pool to', () => {
    const I: FireInputs = {
      ...BASE, p2Enabled: 0, filingStatus: 'single',
      p1Age: 74, p2Age: 74, p1RetireAge: 60,
      p1TradIraBalance: 0, p1SepIraBalance: 500000, p1SimpleIraBalance: 0,
      p1Trad401kBalance: 0, p1RothIraBalance: 0, p1HsaBalance: 0,
      p1TaxableBalance: 3_000_000, // plenty to cover ordinary spend, so RMD enforcement is the only reason sepIra moves
      annualSpend: 40000, currentAnnualSpend: 40000,
    };
    const proj = calcProjection(I);
    // Both fully retired at these ages, so the retirement-phase real return applies to the
    // one-year gap between row74 and row75 — dividing row75's post-growth balance by
    // (1+ret) reverses that single year of Step 8 growth so the diff isolates the RMD's own
    // forced-sale amount, the same correction the pre-existing 457(b) RMD-independence test
    // above uses.
    const ret = realRet(I, 'retire');
    const row74 = proj.find(r => r.p1age === 74)!;
    const row75 = proj.find(r => r.p1age === 75)!;
    const expectedRmd = row74.p1SepIra / RMD_TABLE[75];
    expect(expectedRmd).toBeGreaterThan(0);
    expect(row75.p1Rmd).toBeCloseTo(expectedRmd, -1);
    // requiredRmdByKind attributes the whole pooled figure to tradIra (first in the IRA
    // family's registry order) — which holds $0. The money is nonetheless correctly forced
    // out of sepIra, the only family member that actually has a balance.
    expect(row74.p1SepIra - row75.p1SepIra / (1 + ret)).toBeCloseTo(expectedRmd, -1);
    expect(row75.p1TradIra).toBe(0);
    expect(row75.p1SimpleIra).toBe(0);
  });
});

describe('RMD "still working" exception — IRC §401(a)(9)(C) has no IRA equivalent and explicitly excludes a 5%-or-greater plan-sponsor owner, which a Solo 401(k) participant always is', () => {
  it('forces a Traditional IRA RMD even while still working past RMD age — no still-working exception exists for IRAs at all', () => {
    const I: FireInputs = {
      ...BASE, p2Enabled: 0, filingStatus: 'single',
      p1Age: 76, p1BirthYear: 1950, p1RetireAge: 80, // still working: retires at 80, currently 76
      p1TradIraBalance: 500000, p1Trad401kBalance: 0,
      p1RothIraBalance: 0, p1HsaBalance: 0,
      p1TaxableBalance: 0, p1Salary: 150000, p1ContribRate: 0,
      annualSpend: 40000, currentAnnualSpend: 40000,
    };
    const proj = calcProjection(I);
    // p1age 76 (i=0) is the seed row — Step 1+ (including RMD enforcement) only runs for
    // i>0, so the first row that can show a forced RMD at all is p1age 77.
    const row77 = proj.find(r => r.p1age === 77)!;
    // p1RmdAge (born 1950) is 73 — already 4 years past it at 77, but still working.
    expect(row77.p1Rmd).toBeGreaterThan(0);
  });

  it('still defers a 401(k) RMD while genuinely still working — the still-working exception is real for a bona-fide employer plan', () => {
    const I: FireInputs = {
      ...BASE, p2Enabled: 0, filingStatus: 'single',
      p1Age: 76, p1BirthYear: 1950, p1RetireAge: 80,
      p1Trad401kBalance: 500000, p1TradIraBalance: 0,
      p1RothIraBalance: 0, p1HsaBalance: 0,
      p1TaxableBalance: 0, p1Salary: 150000, p1ContribRate: 0,
      annualSpend: 40000, currentAnnualSpend: 40000,
    };
    const proj = calcProjection(I);
    const row77 = proj.find(r => r.p1age === 77)!;
    expect(row77.p1Rmd).toBe(0);
  });

  it('forces a Solo 401(k) RMD even while still working — a Solo 401(k) participant is always a 5%+ owner of the plan sponsor (their own business), which the still-working exception explicitly excludes', () => {
    const I: FireInputs = {
      ...BASE, p2Enabled: 0, filingStatus: 'single',
      p1Age: 76, p1BirthYear: 1950, p1RetireAge: 80,
      p1Solo401kBalance: 500000, p1Trad401kBalance: 0, p1TradIraBalance: 0,
      p1RothIraBalance: 0, p1HsaBalance: 0,
      p1TaxableBalance: 0, p1Salary: 150000, p1ContribRate: 0,
      annualSpend: 40000, currentAnnualSpend: 40000,
    };
    const proj = calcProjection(I);
    const row77 = proj.find(r => r.p1age === 77)!;
    expect(row77.p1Rmd).toBeGreaterThan(0);
  });
});

describe('RMD family independence — 3-member employer-plan family', () => {
  it('forces trad401k, 457b, and solo401k RMDs independently — none satisfiable by selling a sibling', () => {
    const I: FireInputs = {
      ...BASE, p2Enabled: 0, filingStatus: 'single',
      p1Age: 74, p2Age: 74, p1RetireAge: 60,
      p1Trad401kBalance: 500000, p1457bBalance: 300000, p1Solo401kBalance: 200000,
      p1TradIraBalance: 0, p1SepIraBalance: 0, p1SimpleIraBalance: 0,
      p1RothIraBalance: 0, p1HsaBalance: 0,
      p1TaxableBalance: 3_000_000,
      annualSpend: 40000, currentAnnualSpend: 40000,
    };
    const proj = calcProjection(I);
    const ret = realRet(I, 'retire');
    const row74 = proj.find(r => r.p1age === 74)!;
    const row75 = proj.find(r => r.p1age === 75)!;
    const expectedTradRmd = row74.p1k401 / RMD_TABLE[75];
    const expected457bRmd = row74.p1457b / RMD_TABLE[75];
    const expectedSoloRmd = row74.p1Solo401k / RMD_TABLE[75];
    expect(row75.p1Rmd).toBeCloseTo(expectedTradRmd + expected457bRmd + expectedSoloRmd, -1);
    expect(row74.p1k401 - row75.p1k401 / (1 + ret)).toBeCloseTo(expectedTradRmd, -1);
    expect(row74.p1457b - row75.p1457b / (1 + ret)).toBeCloseTo(expected457bRmd, -1);
    expect(row74.p1Solo401k - row75.p1Solo401k / (1 + ret)).toBeCloseTo(expectedSoloRmd, -1);
  });
});

describe('Solo 401(k)/SEP-IRA/SIMPLE IRA same-year MAGI crossing', () => {
  it('same-year Solo 401(k)/SEP-IRA waterfall-drawn distributions large enough to cross an IRMAA tier show up in the SAME row', () => {
    const I: FireInputs = {
      ...BASE,
      p1Age: 66, p2Age: 66, p1BirthYear: 1960, p2BirthYear: 1960,
      p1RetireAge: 60, p2RetireAge: 60,
      p1Trad401kBalance: 0, p2Trad401kBalance: 0,
      p1TradIraBalance: 0, p2TradIraBalance: 0,
      p1457bBalance: 0, p2457bBalance: 0,
      p1Solo401kBalance: 3_000_000, p2SepIraBalance: 2_000_000,
      p1SepIraBalance: 0, p2Solo401kBalance: 0, p1SimpleIraBalance: 0, p2SimpleIraBalance: 0,
      p1RothIraBalance: 0, p2RothIraBalance: 0,
      p1TaxableBalance: 0, p2TaxableBalance: 0,
      p1HsaBalance: 0, p2HsaBalance: 0,
      p1SS: 40000, p2SS: 30000, p1SSAge: 65, p2SSAge: 65,
      annualSpend: 300000, currentAnnualSpend: 300000,
      returnAccum: 0, returnRetire: 0, inflation: 0,
    };
    const row = calcProjection(I)[1];
    expect(row.irmaaSurcharge).toBeGreaterThan(0);
  });
});

describe('Annual Update Wizard gate — SIMPLE/§401(a)(17) fields read directly, no duplicate fields for anything reused', () => {
  it("SIMPLE IRA's own deferral/catch-up limit moves when only irsSimpleLimit/irsSimpleCatchupLimit/irsSimpleSuperCatchupLimit change", () => {
    const mutated = { ...BASE, irsSimpleLimit: 20000, irsSimpleCatchupLimit: 5000, irsSimpleSuperCatchupLimit: 6000 };
    expect(effSimpleLimit(61, mutated)).toBe(26000);
    expect(effSimpleLimit(52, mutated)).toBe(25000);
    expect(effSimpleLimit(30, mutated)).toBe(20000);
  });

  it('SEP-IRA reads irs401aSeventeenLimit/irs415cLimit directly — no separate SEP-only dollar-cap field', () => {
    const mutatedComp = { ...BASE, irs401aSeventeenLimit: 500000 };
    // Raising the comp cap alone moves the comp-limit figure up to $125,000 (25% × $500,000),
    // but 20% × $600,000 = $120,000 is lower and the unchanged $75,000 §415(c) limit (a field
    // SEP shares with the other plans) still binds — proving SEP reads irs415cLimit directly
    // rather than a separate cap.
    expect(sepIraContribution(600000, mutatedComp)).toBeCloseTo(75000, 0);
    const mutated415c = { ...BASE, irs415cLimit: 90000 };
    expect(sepIraContribution(400000, mutated415c)).toBeCloseTo(80000, 0); // 20% × $400,000 now the binding figure
  });

  it("Solo 401(k)'s elective-deferral portion reads irs401kLimit/irs401kCatchupLimit directly — the same fields the 401(k) step already edits", () => {
    const mutated = { ...BASE, irs401kLimit: 30000, irs401kCatchupLimit: 9000 };
    const r = solo401kContribution(52, 300000, 1, mutated);
    expect(r.electiveDeferral).toBeCloseTo(39000, 0);
  });
});

describe('W-2 401(k), Solo 401(k), and SIMPLE elective deferrals share one combined §402(g) pool per person per year', () => {
  it('a maxed-out W-2 401(k) leaves zero elective-deferral room for Solo 401(k) — only its profit-sharing piece survives', () => {
    const I: FireInputs = {
      ...BASE, p2Enabled: 0, filingStatus: 'single',
      p1Age: 45, p1RetireAge: 65,
      p1Salary: 200000, p1Bonus: 0, p1ContribRate: 0.49, p1Match: 0, // clamps at eff401kLimit(45) = $25,500
      p1NetSEEarnings: 100000, p1Solo401kContribRate: 1,
      p1Trad401kBalance: 0, p1TradIraBalance: 0, p1RothIraBalance: 0, p1TaxableBalance: 0, p1HsaBalance: 0,
      returnAccum: 0.05, returnRetire: 0.05, inflation: 0.05,
    };
    const row = calcProjection(I).find(r => r.p1age === 46)!;
    expect(row.p1k401).toBeCloseTo(25500, 0);
    // Without the fix, Solo 401(k) would claim its own full $25,500 elective-deferral room on top of
    // the W-2 plan's; it gets none, only 20% profit-sharing on compensation (net profit less half SE tax).
    expect(row.p1Solo401k).toBeCloseTo(0.2 * seCompensation(100000, 200000), 0);
    expect(row.p1Solo401k).toBeLessThan(25500);
  });
});

describe('a blank/zero SIMPLE first-contribution-year falls back to the standard 10% rate, not a permanently-stuck 25%', () => {
  it('p1SimpleFirstContribYear: 0 (parseValue\'s result for a blank field) produces the standard 10% penalty, not 25%', () => {
    const I: FireInputs = {
      ...BASE, p2Enabled: 0, filingStatus: 'single',
      p1Age: 44, p1RetireAge: 45, currentYear: 2026,
      p1SimpleIraBalance: 10000, p1SimpleFirstContribYear: 0,
      p1Salary: 0, p1Bonus: 0, p1ContribRate: 0, p1Match: 0, p1SS: 0,
      p1Trad401kBalance: 0, p1TradIraBalance: 0, p1RothIraBalance: 0, p1TaxableBalance: 0, p1HsaBalance: 0,
      annualSpend: 50000, currentAnnualSpend: 50000,
      returnAccum: 0, returnRetire: 0, inflation: 0,
    };
    const row = calcProjection(I).find(r => r.p1age === 45)!;
    expect(row.p1SimpleIra).toBe(0);
    // Pre-fix, `simpleIraPenaltyRate(year, I.p1SimpleFirstContribYear || year)` re-anchored
    // to the loop's OWN current year every iteration, making the computed gap always
    // exactly 0 and the 25% rate permanent ($2,500). The fix keeps the fallback gap fixed
    // at 2 (outside the 2-year window) instead, producing the standard $1,000 (10%).
    expect(row.earlyWithdrawalPenalty).toBeCloseTo(1000, 0);
    expect(row.earlyWithdrawalPenalty).not.toBeCloseTo(2500, 0);
  });
});

describe('calcEffectiveTaxRate\'s no-ctx fallback includes self-employment income and deductions', () => {
  it('an SE-only household (no salary at all) gets a nonzero effective tax rate with no EarningsContext supplied — pre-fix this hit the householdGross <= 0 guard and returned 0', () => {
    const I: FireInputs = { ...BASE, p2Enabled: 0, filingStatus: 'single', p1Salary: 0, p1Bonus: 0, p1NetSEEarnings: 150000 };
    expect(calcEffectiveTaxRate(I)).toBeGreaterThan(0);
  });

  it('the no-ctx SE-deductible fallback lowers the rate for a household contributing to a Solo 401(k), vs. an identical-gross-income household that does not', () => {
    const noContrib: FireInputs = { ...BASE, p2Enabled: 0, filingStatus: 'single', p1Salary: 0, p1Bonus: 0, p1NetSEEarnings: 150000, p1Solo401kContribRate: 0 };
    const withContrib: FireInputs = { ...noContrib, p1Solo401kContribRate: 0.15 };
    expect(calcEffectiveTaxRate(withContrib)).toBeLessThan(calcEffectiveTaxRate(noContrib));
  });
});

describe('SIMPLE deferral is clamped by the person\'s own remaining net SE earnings', () => {
  it('a configured SIMPLE deferral with $0 net SE earnings deposits nothing', () => {
    const I: FireInputs = {
      ...BASE, p2Enabled: 0, filingStatus: 'single',
      p1Age: 40, p1RetireAge: 65,
      p1NetSEEarnings: 0, p1SimpleContrib: 15000, p1SimpleMatchRate: 0.03,
      p1Salary: 0, p1Bonus: 0, p1ContribRate: 0, p1Match: 0,
      p1Trad401kBalance: 0, p1TradIraBalance: 0, p1RothIraBalance: 0, p1TaxableBalance: 0, p1HsaBalance: 0,
      returnAccum: 0.05, returnRetire: 0.05, inflation: 0.05,
    };
    const row = calcProjection(I).find(r => r.p1age === 41)!;
    expect(row.p1SimpleIra).toBe(0);
  });

  it('the employer share is the one entered, 0 included, up to 20%, and a plan with none stored keeps 20%', () => {
    const comp = 100_000;
    const solo = (over: Partial<FireInputs>) => soloIfElected('p1', 40, comp, { ...BASE, p1Solo401kContribRate: 0.1, ...over });
    expect(solo({}).profitSharing).toBeCloseTo(20_000, 6);
    expect(solo({ p1SEEmployerRate: 0 })).toMatchObject({ electiveDeferral: 10_000, profitSharing: 0, contribution: 10_000 });
    expect(solo({ p1SEEmployerRate: 0.08 }).profitSharing).toBeCloseTo(8_000, 6);
    expect(solo({ p1SEEmployerRate: 0.6 }).profitSharing).toBeCloseTo(20_000, 6);
    expect(solo({ p1SEEmployerRate: -1 }).profitSharing).toBe(0);
    expect(solo({ p1SEEmployerRate: undefined }).profitSharing).toBeCloseTo(20_000, 6);
    const sep = (rate: number | undefined, earnings = comp) => sepIfElected('p1', earnings, { ...BASE, p1SepIraBalance: 1, p1SEEmployerRate: rate } as FireInputs);
    expect([sep(0), sep(0.05), sep(undefined)]).toEqual([0, 5_000, 20_000]);
    // The dollar limits still bind above the share.
    expect(sep(0.2, 1_000_000)).toBe(BASE.irs415cLimit);
  });

  it('the employer share reaches the projection, the cash flow and the tax alike', () => {
    const plan = (rate: number, sep = false): FireInputs => ({
      ...BASE, p2Enabled: 0, filingStatus: 'single', p1Salary: 0, p1Bonus: 0, p1ContribRate: 0, p1Match: 0, p1NetSEEarnings: 120_000,
      p1Solo401kContribRate: 0, p1Solo401kBalance: sep ? 0 : 1_000, p1SepIraBalance: sep ? 1_000 : 0, p1SEEmployerRate: rate,
    });
    for (const sep of [false, true]) {
      const kind = sep ? 'p1SepIra' : 'p1Solo401k';
      const grown = (rate: number) => calcProjection(plan(rate, sep))[1][kind];
      expect(calcCashFlow(plan(0, sep)).p1Parts.selfEmployed).toBe(0);
      expect(calcCashFlow(plan(0.1, sep)).p1Parts.selfEmployed * 2).toBeCloseTo(calcCashFlow(plan(0.2, sep)).p1Parts.selfEmployed, 6);
      expect(grown(0)).toBeLessThan(1_200);
      expect((grown(0.1) - grown(0)) * 2).toBeCloseTo(grown(0.2) - grown(0), -1);
      // The contribution is deducted, so putting less in leaves more to tax.
      expect(calcEffectiveTaxRate(plan(0, sep))).toBeGreaterThan(calcEffectiveTaxRate(plan(0.2, sep)));
    }
  });

  it('a SIMPLE deferral replaces the Solo 401(k) on the same earnings and is capped by them', () => {
    const I: FireInputs = {
      ...BASE, p2Enabled: 0, filingStatus: 'single',
      p1Age: 40, p1RetireAge: 65,
      p1NetSEEarnings: 10000, p1Solo401kContribRate: 0.5, p1SimpleContrib: 15000, p1SimpleMatchRate: 0,
      p1Salary: 0, p1Bonus: 0, p1ContribRate: 0, p1Match: 0,
      p1Trad401kBalance: 0, p1TradIraBalance: 0, p1RothIraBalance: 0, p1TaxableBalance: 0, p1HsaBalance: 0,
      returnAccum: 0.05, returnRetire: 0.05, inflation: 0.05,
    };
    const row = calcProjection(I).find(r => r.p1age === 41)!;
    // A SIMPLE plan is exclusive: the Solo 401(k) rate is ignored, so the earnings are no longer
    // split with a Solo deferral (which left only 5,000 for the SIMPLE plan before).
    expect(row.p1Solo401k).toBe(0);
    expect(row.p1SimpleIra).toBeGreaterThan(0);
    expect(row.p1SimpleIra).toBeLessThanOrEqual(10000);
  });
});

describe('§72(t)(2) early-withdrawal-penalty exceptions extend to the whole IRA family, not just Traditional IRA', () => {
  const SEP_EARLY: FireInputs = {
    ...BASE, p2Enabled: 0, filingStatus: 'single', p1RetireAge: 50,
    p1TaxableBalance: 0, p1RothIraBalance: 0, p1HsaBalance: 0, p1Trad401kBalance: 0, p1TradIraBalance: 0,
    p1ContribRate: 0, p1Match: 0, p1MegaBackdoorContrib: 0,
    p1SepIraBalance: 300_000,
    annualSpend: 40_000,
  };

  it('unreimbursed-medical exception (IRC §72(t)(2)(B)) reduces the penalty on a SEP-IRA-only household — pre-fix, sepIra hardcoded exempt: 0', () => {
    const penalized = calcProjection(SEP_EARLY).find((r) => r.p1age === 50)!;
    expect(penalized.earlyWithdrawalPenalty).toBeGreaterThan(0);
    const exempt = calcProjection({ ...SEP_EARLY, p1IraMedicalAmt: 5_000 }).find((r) => r.p1age === 50)!;
    expectExemptionSaving(penalized.earlyWithdrawalPenalty - exempt.earlyWithdrawalPenalty, 500); // 10% of $5,000
  });

  it('the same exception reduces the penalty on a SIMPLE-IRA-only household too', () => {
    const SIMPLE_EARLY: FireInputs = { ...SEP_EARLY, p1SepIraBalance: 0, p1SimpleIraBalance: 300_000, p1SimpleFirstContribYear: 2000 };
    const penalized = calcProjection(SIMPLE_EARLY).find((r) => r.p1age === 50)!;
    expect(penalized.earlyWithdrawalPenalty).toBeGreaterThan(0);
    const exempt = calcProjection({ ...SIMPLE_EARLY, p1IraMedicalAmt: 5_000 }).find((r) => r.p1age === 50)!;
    expectExemptionSaving(penalized.earlyWithdrawalPenalty - exempt.earlyWithdrawalPenalty, 500); // 10% (post-window) of $5,000
  });

  it('the exception amount is one pooled allowance across the IRA family, not granted again per kind', () => {
    const bothKinds: FireInputs = { ...SEP_EARLY, p1TradIraBalance: 150_000, p1SepIraBalance: 150_000 };
    const penalized = calcProjection(bothKinds).find((r) => r.p1age === 50)!;
    const exempt = calcProjection({ ...bothKinds, p1IraMedicalAmt: 5_000 }).find((r) => r.p1age === 50)!;
    // Same $5,000 entered exception whether satisfied from tradIra's draw, sepIra's, or
    // split across both — always a $500 (10% of $5,000) reduction, never $1,000 (which
    // double-application per kind would produce).
    expectExemptionSaving(penalized.earlyWithdrawalPenalty - exempt.earlyWithdrawalPenalty, 500);
  });
});

describe('Cash Flow Sankey pretax-sink label mentions the new self-employed kinds', () => {
  it("the label is no longer just '401k + 457(b) + HSA + IRA' now that Solo 401(k)/SEP-IRA/SIMPLE IRA feed the same pretax total", () => {
    const I: FireInputs = { ...BASE, p2Enabled: 0, filingStatus: 'single' };
    const cf = calcCashFlow(I);
    const sankey = buildCashFlowSankey(cf, { p2on: false, p1Name: 'A', p2Name: 'B' });
    const pretaxNode = sankey.nodes.find(n => n.id === 'pretax');
    expect(pretaxNode?.label).toContain('Self-Employed');
  });
});

describe('hsaWithdrawalSplit (threshold split, not tradIra\'s pro-rata basis fraction)', () => {
  it('a distribution under the qualified-medical-spend input is entirely medical — $0 non-medical, not a scaled-down fraction of the input', () => {
    expect(hsaWithdrawalSplit(5_000, 20_000)).toEqual({ medical: 5_000, nonMedical: 0 });
  });

  it('a distribution over the qualified-medical-spend input splits at the threshold — first dollars medical, the rest non-medical', () => {
    expect(hsaWithdrawalSplit(30_000, 20_000)).toEqual({ medical: 20_000, nonMedical: 10_000 });
  });

  it('$0 qualified medical spend (the default) makes the whole distribution non-medical', () => {
    expect(hsaWithdrawalSplit(20_000, 0)).toEqual({ medical: 0, nonMedical: 20_000 });
  });
});

describe('hsaContributionSplit (shared family limit, per-spouse-only catch-up)', () => {
  const LIMITS = { selfLimit: 4_400, familyLimit: 8_750, catchupLimit: 1_000 };

  it('self-only coverage is never pooled between spouses — each gets their own independent limit', () => {
    const split = hsaContributionSplit({
      coverageType: 'self', p1Age: 40, p2Age: 40, p2Enabled: true,
      p1Requested: 5_000, p2Requested: 5_000, ...LIMITS,
    });
    expect(split.p1Contributed).toBeCloseTo(4_400, 2);
    expect(split.p2Contributed).toBeCloseTo(4_400, 2);
  });

  it("a 55+/55+ family couple's combined ceiling is $10,750 (8,750 + 1,000 + 1,000) — not $17,500", () => {
    const split = hsaContributionSplit({
      coverageType: 'family', p1Age: 55, p2Age: 55, p2Enabled: true,
      p1Requested: 20_000, p2Requested: 20_000, ...LIMITS,
    });
    const combined = split.p1Contributed + split.p2Contributed;
    expect(combined).toBeCloseTo(10_750, 2);
    expect(combined).not.toBeCloseTo(17_500, 2);
  });

  it("an under-55 spouse cannot use the other spouse's unused catch-up room — rejected, not silently absorbed into the pool", () => {
    // p1 (under 55, no catch-up of their own) requests the full family pool PLUS the
    // $1,000 that would only be p2's (55+) to use; p2 requests nothing.
    const split = hsaContributionSplit({
      coverageType: 'family', p1Age: 40, p2Age: 55, p2Enabled: true,
      p1Requested: 9_750, p2Requested: 0, ...LIMITS,
    });
    // p1's own hard ceiling is familyLimit + p1's own ($0) catch-up — the $1,000 stays
    // unclaimed rather than flowing to p1, even though p2 didn't use it.
    expect(split.p1Contributed).toBeCloseTo(8_750, 2);
    expect(split.p2Contributed).toBe(0);
  });

  it('a family pool genuinely over-subscribed by both spouses is trimmed proportionally, never out of either spouse\'s own catch-up', () => {
    // Both request more than their own individual ceiling would allow: p1 (55+) requests
    // their full $9,750 ceiling (familyLimit + their own $1,000 catch-up); p2 (under 55)
    // requests their $8,750 ceiling (familyLimit only — no catch-up of their own). Combined
    // requested $18,500 against a combined ceiling of $9,750 (8,750 + 1,000 + $0).
    const split = hsaContributionSplit({
      coverageType: 'family', p1Age: 55, p2Age: 40, p2Enabled: true,
      p1Requested: 9_750, p2Requested: 9_750, ...LIMITS,
    });
    expect(split.p1Contributed + split.p2Contributed).toBeCloseTo(9_750, 2);
    // p1's own $1,000 catch-up survives the trim in full: the $8,750 pool is split evenly
    // (each requested the same $8,750 pool share), so p1 = 4,375 (pool) + 1,000 (catch-up)
    // = 5,375, p2 = 4,375 (pool only).
    expect(split.p1Contributed).toBeCloseTo(5_375, 2);
    expect(split.p2Contributed).toBeCloseTo(4_375, 2);
  });

  it('an over-subscribed pool below the family limit still credits each spouse their own full catch-up — not just when requests saturate the whole ceiling', () => {
    // Both spouses 55+, each requesting $6,000 — well under the $8,750 pool alone, but the
    // combined $12,000 exceeds the $10,750 combined ceiling (8,750 + 1,000 + 1,000). A
    // regression case for the mistake where catch-up usage was scored against the *whole*
    // pool (p1Individual - poolBase) instead of each spouse's own catch-up limit — that
    // formula only agrees with the correct one when a request saturates the full ceiling,
    // so requests below poolBase (the realistic case — few people elect the entire pool)
    // silently lost their catch-up room to the proportional trim.
    const split = hsaContributionSplit({
      coverageType: 'family', p1Age: 55, p2Age: 55, p2Enabled: true,
      p1Requested: 6_000, p2Requested: 6_000, ...LIMITS,
    });
    expect(split.p1Contributed).toBeCloseTo(5_375, 2);
    expect(split.p2Contributed).toBeCloseTo(5_375, 2);
    expect(split.p1Contributed + split.p2Contributed).toBeCloseTo(10_750, 2);
  });
});

describe('HSA real tax treatment — engine-wired', () => {
  // Single filer, HSA is the only balance of any kind — every dollar this household draws,
  // including its own ordinary-income tax gross-up and its own 20% penalty, necessarily
  // comes out of the same HSA (mirrors the "early withdrawal penalty" describe block's own
  // EARLY_IRA fixture, which isolates tradIra's penalty the same way). No SS, no healthcare
  // cost, no ACA — isolates the tax/penalty treatment itself. calcProjection's row 0 is a
  // static starting-balance snapshot (Steps 1-8 only run for i>0, projection.ts:890) — every
  // assertion below reads row 1, the first row where contributions/draws/growth actually
  // execute, with p1Age set one year below the target test age accordingly. returnAccum/
  // returnRetire/inflation of exactly 0 fall back to this codebase's nonzero defaults (the
  // pervasive `I.x || DEFAULT` convention treats 0 as "unset"), so growth is real, not
  // absent — accounted for via realRet, the same way the existing tradIra dollar-exact
  // penalty tests already do (row51 vs row52, dividing by (1+ret) once).
  const HSA_BASE: FireInputs = {
    ...BASE,
    p2Enabled: 0, filingStatus: 'single',
    p1RetireAge: 50,
    p1TaxableBalance: 0, p1Trad401kBalance: 0, p1TradIraBalance: 0, p1RothIraBalance: 0, p1CashBalance: 0,
    p1HsaBalance: 500_000,
    p1ContribRate: 0, p1Match: 0, p1MegaBackdoorContrib: 0, p1RothContrib: 0,
    p1HSAEmployee: 0, p1HSAEmployer: 0,
    p1SS: 0, p2SS: 0,
    p1HCCost: 0, p1MedicareCost: 0,
    annualSpend: 20_000, currentAnnualSpend: 20_000,
    returnAccum: 0, returnRetire: 0, inflation: 0,
    benchmarkPremium: 0,
    hsaCoverageType: 'self',
    p1HSAQualifiedMedicalSpend: 0,
  };

  it('a $20k HSA draw at 57 (pre-65, $0 qualified medical spend) is ordinary income, plus the 20% penalty — not the standard 10%/59½ rule', () => {
    const I: FireInputs = { ...HSA_BASE, p1Age: 56 }; // row 1 → p1age 57
    const row = calcProjection(I)[1];
    expect(row.p1age).toBe(57);
    expect(row.ordinaryTax).toBeGreaterThan(0);
    expect(row.earlyWithdrawalPenalty).toBeGreaterThan(0);
    // The HSA funds everything, the penalty and its own penalty included, so the penalty is 20% of the whole distribution.
    // p2Enabled: 0 (HSA_BASE) — a disabled P2 counts as already retired for bothRet, so
    // bothRet is true as soon as p1 retires (p1RetireAge 50, well before this row's age
    // 57) and growth is the retirement-phase rate, realRet(..., 'retire').
    const ret = realRet(I, 'retire');
    const totalDrawn = I.p1HsaBalance - row.p1HSA / (1 + ret);
    expect(totalDrawn).toBeGreaterThan(0);
    expect(row.earlyWithdrawalPenalty).toBeCloseTo(0.20 * totalDrawn, 0);
  });

  it('the identical $20k draw at 66 (post-65) is ordinary income only — no penalty', () => {
    const row = calcProjection({ ...HSA_BASE, p1Age: 65 })[1]; // row 1 → p1age 66
    expect(row.p1age).toBe(66);
    expect(row.irmaaMagi).toBeGreaterThanOrEqual(19_000);
    expect(row.earlyWithdrawalPenalty).toBe(0);
  });

  it('the identical $20k draw fully covered by qualified medical spend produces neither tax nor penalty, at either age', () => {
    for (const [startAge, targetAge] of [[56, 57], [65, 66]] as const) {
      const I: FireInputs = { ...HSA_BASE, p1Age: startAge, p1HSAQualifiedMedicalSpend: 20_000 };
      const row = calcProjection(I)[1];
      expect(row.p1age).toBe(targetAge);
      expect(row.ordinaryTax).toBe(0);
      expect(row.earlyWithdrawalPenalty).toBe(0);
      // Fully covered means no cascading gross-up/penalty draw is needed at all — the
      // balance drop equals the $20k spend exactly, not spend * (1+tax) * (1+penalty).
      // p2Enabled: 0 (HSA_BASE) — a disabled P2 counts as already retired for bothRet, so
      // growth is the retirement-phase rate in both age cases here (both past p1RetireAge 50).
      const ret = realRet(I, 'retire');
      const totalDrawn = I.p1HsaBalance - row.p1HSA / (1 + ret);
      expect(totalDrawn).toBeCloseTo(20_000, 0);
    }
  });

  it('a qualified-medical-covered HSA draw adds nothing to ACA MAGI; an identical uncovered draw raises the ACA-priced premium (inverse-direction check)', () => {
    const acaBase: FireInputs = {
      ...HSA_BASE,
      p1Age: 59, // row 1 → p1age 60, pre-Medicare
      p1HCCost: 12_000,
      benchmarkPremium: 24_000,
      acaCapitalGains: 60_000,
    };
    const covered = calcProjection({ ...acaBase, p1HSAQualifiedMedicalSpend: 20_000 })[1];
    const uncovered = calcProjection({ ...acaBase, p1HSAQualifiedMedicalSpend: 0 })[1];
    expect(uncovered.totalHC).toBeGreaterThan(covered.totalHC);
  });

  it('HSA stays RMD-exempt, unlike tradIra/trad401k', () => {
    const row = calcProjection({ ...HSA_BASE, p1Age: 75, p1BirthYear: 1950 })[1]; // row 1 → p1age 76
    expect(row.p1Rmd).toBe(0);
  });
});

describe('HSA contribution clamp — engine-wired', () => {
  it("a family-coverage couple's combined $9,600 request clamps to the real $9,000 family limit in the projection itself, not just the standalone function", () => {
    // Row 0 is a static starting-balance snapshot (contributions only land from row 1 on —
    // see projection.ts:890); p1HsaBalance/p2HsaBalance start at $0, so row 1's combined
    // balance is exactly this year's clamped contribution, grown one year (realRet — an
    // explicit returnAccum of 0 still falls back to this codebase's nonzero default).
    const I: FireInputs = {
      ...BASE,
      hsaCoverageType: 'family',
      p1Age: 40, p2Age: 40,
      p1HSAEmployee: 4_800, p1HSAEmployer: 0,
      p2HSAEmployee: 4_800, p2HSAEmployer: 0,
      p1HsaBalance: 0, p2HsaBalance: 0,
    };
    const row = calcProjection(I)[1];
    const ret = realRet(I, 'accum');
    expect((row.p1HSA + row.p2HSA) / (1 + ret)).toBeCloseTo(9_000, 0);
  });

  it("a 55+ family-coverage couple's combined $12,000 request clamps to $11,000 (the family limit plus both spouses' own catch-up) in the projection itself", () => {
    const I: FireInputs = {
      ...BASE,
      hsaCoverageType: 'family',
      p1Age: 55, p2Age: 55,
      p1HSAEmployee: 6_000, p1HSAEmployer: 0,
      p2HSAEmployee: 6_000, p2HSAEmployer: 0,
      p1HsaBalance: 0, p2HsaBalance: 0,
    };
    const row = calcProjection(I)[1];
    const ret = realRet(I, 'accum');
    expect((row.p1HSA + row.p2HSA) / (1 + ret)).toBeCloseTo(11_000, -1);
  });
});

describe('ACCOUNT_KINDS registry', () => {
  it('gives every kind in the ordinary retirement waterfall a rank in both ACA orders, so no balance becomes undrawable', () => {
    const ranked = (ctx: Parameters<typeof drawContextMembers>[0]) => drawContextMembers(ctx).map((m) => `${m.person}:${m.kind}`).sort();
    expect(ranked('retirementWaterfallAca')).toEqual(ranked('retirementWaterfall'));
    expect(ranked('retirementWaterfallAcaTaxable')).toEqual(ranked('retirementWaterfall'));
  });

  it('has no lagged-RMD kinds: every RMD-applicable kind is measured in the year it is drawn', () => {
    const rmdKinds = ALL_ACCOUNT_KINDS.filter((k) => ACCOUNT_KINDS[k].rmdApplicable);
    expect(rmdKinds.length).toBeGreaterThan(0);
    expect(rmdKinds.filter((k) => !ACCOUNT_KINDS[k].capturesSameYearMagi)).toEqual([]);
  });

  it('has the 6 original kinds plus tradIra, 457b, and solo401k/sepIra/simpleIra, no more', () => {
    // ALL_ACCOUNT_KINDS is frozen and shared — never sort it in place; copy first.
    expect([...ALL_ACCOUNT_KINDS].sort()).toEqual(
      ['cash', 'hsa', 'roth401k', 'rothIra', 'taxable', 'trad401k', 'tradIra', '457b', 'solo401k', 'sepIra', 'simpleIra'].sort(),
    )
  })

  it('gives cash no draw-context membership — drawn ahead of the waterfall, not inside it', () => {
    expect(ACCOUNT_KINDS.cash.drawContexts).toEqual({})
  })

  it('gives roth401k the same liquidityDraw rank as rothIra — Mega Backdoor deposits are real money now, so a conversion-tax-cost or down-payment draw must be able to reach it once taxable/trad401k/tradIra/rothIra are exhausted, not silently go unfunded', () => {
    expect(ACCOUNT_KINDS.roth401k.drawContexts.liquidityDraw).toBeDefined()
    expect(ACCOUNT_KINDS.roth401k.drawContexts.liquidityDraw).toBe(ACCOUNT_KINDS.rothIra.drawContexts.liquidityDraw)
  })

  it('gives tradIra the same draw-context rank as trad401k', () => {
    expect(ACCOUNT_KINDS.tradIra.drawContexts).toEqual(ACCOUNT_KINDS.trad401k.drawContexts)
  })

  it('trad401k, tradIra, 457b, and solo401k/sepIra/simpleIra are RMD-applicable, tagged to their own non-pooling/pooling families', () => {
    expect([...rmdApplicableKinds()].sort()).toEqual(['trad401k', 'tradIra', '457b', 'solo401k', 'sepIra', 'simpleIra'].sort())
    expect(ACCOUNT_KINDS.trad401k.rmdFamily).toBe('employerPlan')
    expect(ACCOUNT_KINDS.tradIra.rmdFamily).toBe('ira')
    expect(ACCOUNT_KINDS['457b'].rmdFamily).toBe('employerPlan')
    expect(ACCOUNT_KINDS.solo401k.rmdFamily).toBe('employerPlan')
    expect(ACCOUNT_KINDS.sepIra.rmdFamily).toBe('ira')
    expect(ACCOUNT_KINDS.simpleIra.rmdFamily).toBe('ira')
  })

  it('trad401k, tradIra, solo401k, sepIra, and simpleIra carry the standard 10% early-withdrawal penalty; hsa carries its own 20%; both Roth kinds document the standard 10% (their real, ordering-dependent rule lives in a dedicated branch); taxable/cash/457b are the only true exemptions', () => {
    for (const kind of ALL_ACCOUNT_KINDS) {
      if (kind === 'trad401k' || kind === 'tradIra' || kind === 'rothIra' || kind === 'roth401k' || kind === 'solo401k' || kind === 'sepIra' || kind === 'simpleIra') {
        // Documentation value only for rothIra/roth401k — projection.ts never reads this
        // field for either (they have their own dedicated ordering-aware branch, the same
        // way hsa does), but it's kept accurate: 10% is the rate that actually applies to
        // whichever bucket (earnings/taxable-conversion-recapture) ends up penalized.
        expect(ACCOUNT_KINDS[kind].earlyWithdrawalExempt).toBe(false)
        expect(ACCOUNT_KINDS[kind].earlyWithdrawalPenaltyRate).toBeGreaterThan(0)
      } else if (kind === 'hsa') {
        // Documentation value only — projection.ts never reads this field for hsa (it has
        // its own dedicated age-65/20% branch, not the generic trad401k/tradIra one).
        expect(ACCOUNT_KINDS.hsa.earlyWithdrawalExempt).toBe(false)
        expect(ACCOUNT_KINDS.hsa.earlyWithdrawalPenaltyRate).toBe(0.20)
      } else {
        expect(ACCOUNT_KINDS[kind].earlyWithdrawalExempt).toBe(true)
      }
    }
  })

  it('457b is a real, generically-read exemption — no penalty at any age, unlike trad401k/tradIra', () => {
    expect(ACCOUNT_KINDS['457b'].earlyWithdrawalExempt).toBe(true)
    expect(ACCOUNT_KINDS['457b'].earlyWithdrawalPenaltyRate).toBe(0)
  })

  it('taxable (its realized-gain share), tradIra, 457b, hsa (its non-medical share), both Roth kinds (their non-qualified-earnings share), and solo401k/sepIra/simpleIra capture same-year MAGI, and so does trad401k (a 401(k) withdrawal is ordinary income like any other pre-tax draw)', () => {
    expect([...ALL_ACCOUNT_KINDS.filter(k => ACCOUNT_KINDS[k].capturesSameYearMagi)].sort()).toEqual(['taxable', 'hsa', 'roth401k', 'rothIra', 'tradIra', 'trad401k', '457b', 'solo401k', 'sepIra', 'simpleIra'].sort())
  })

  it('solo401k/sepIra/simpleIra are never SEPP-eligible, same as 457b/rothIra/roth401k/hsa', () => {
    expect(ACCOUNT_KINDS.solo401k.seppEligible).toBe(false)
    expect(ACCOUNT_KINDS.sepIra.seppEligible).toBe(false)
    expect(ACCOUNT_KINDS.simpleIra.seppEligible).toBe(false)
  })

  it('trad401k and tradIra are the only SEPP-eligible kinds — 457b already has no penalty to work around, so it is never a SEPP source candidate', () => {
    expect([...ALL_ACCOUNT_KINDS.filter(k => ACCOUNT_KINDS[k].seppEligible)].sort()).toEqual(['trad401k', 'tradIra'].sort())
    expect(ACCOUNT_KINDS['457b'].seppEligible).toBe(false)
  })

  it('457b draws ahead of trad401k/tradIra in both waterfall contexts', () => {
    expect(ACCOUNT_KINDS['457b'].drawContexts.retirementWaterfall).toBeLessThan(ACCOUNT_KINDS.trad401k.drawContexts.retirementWaterfall!)
    expect(ACCOUNT_KINDS['457b'].drawContexts.liquidityDraw).toBeLessThan(ACCOUNT_KINDS.trad401k.drawContexts.liquidityDraw!)
  })
})

describe('drawContextMembers — the kind-tier-major, person-minor interleaving', () => {
  it('retirementWaterfall draws both people through each kind tier before moving to the next — 457b ahead of trad401k/tradIra, solo401k/sepIra/simpleIra sharing trad401k/tradIra\'s tier', () => {
    const members = drawContextMembers('retirementWaterfall')
    const seq = members.map(m => `${m.person}:${m.kind}`)
    expect(seq).toEqual([
      'p1:taxable', 'p2:taxable',
      'p1:457b', 'p2:457b',
      'p1:trad401k', 'p2:trad401k',
      'p1:tradIra', 'p2:tradIra',
      'p1:solo401k', 'p2:solo401k',
      'p1:sepIra', 'p2:sepIra',
      'p1:simpleIra', 'p2:simpleIra',
      'p1:rothIra', 'p2:rothIra',
      'p1:roth401k', 'p2:roth401k',
      'p1:hsa', 'p2:hsa',
    ])
  })

  it('liquidityDraw is person-1-only, taxable → 457b → trad401k → tradIra → solo401k → sepIra → simpleIra → rothIra → roth401k, no HSA', () => {
    const members = drawContextMembers('liquidityDraw')
    expect(members.map(m => `${m.person}:${m.kind}`)).toEqual([
      'p1:taxable', 'p1:457b', 'p1:trad401k', 'p1:tradIra', 'p1:solo401k', 'p1:sepIra', 'p1:simpleIra', 'p1:rothIra', 'p1:roth401k',
    ])
  })
})

describe('drawByContext — generic replacement for the positional drawWaterfall', () => {
  it('draws taxable before trad401k before Roth before HSA, both people, in tier order', () => {
    const p1Bal: AccountBalances = { taxable: 100, trad401k: 100, rothIra: 100, roth401k: 0, hsa: 100, cash: 0 }
    const p2Bal: AccountBalances = { taxable: 50, trad401k: 100, rothIra: 100, roth401k: 0, hsa: 100, cash: 0 }
    drawByContext(200, 'retirementWaterfall', p1Bal, p2Bal)
    // 200 need: p1.taxable(100) + p2.taxable(50) = 150 drawn, 50 remaining -> p1.trad401k
    expect(p1Bal.taxable).toBe(0)
    expect(p2Bal.taxable).toBe(0)
    expect(p1Bal.trad401k).toBe(50)
    expect(p2Bal.trad401k).toBe(100)
  })

  it('never draws more than a kind actually holds, and leaves a shortfall unmet rather than going negative', () => {
    const p1Bal: AccountBalances = { taxable: 10 }
    const p2Bal: AccountBalances = {}
    drawByContext(1000, 'liquidityDraw', p1Bal, p2Bal)
    expect(p1Bal.taxable).toBe(0)
    expect(p1Bal.trad401k ?? 0).toBe(0)
  })

  it('liquidityDraw never touches p2 balances even when p1 is short', () => {
    const p1Bal: AccountBalances = { taxable: 0, trad401k: 0, rothIra: 0 }
    const p2Bal: AccountBalances = { taxable: 500 }
    drawByContext(200, 'liquidityDraw', p1Bal, p2Bal)
    expect(p2Bal.taxable).toBe(500)
  })

  it('a liquidity draw (e.g. a Roth-conversion tax cost) reaches roth401k once taxable/trad401k/tradIra/rothIra are exhausted', () => {
    const p1Bal: AccountBalances = { taxable: 0, trad401k: 0, tradIra: 0, rothIra: 0, roth401k: 1000 }
    const p2Bal: AccountBalances = {}
    drawByContext(400, 'liquidityDraw', p1Bal, p2Bal)
    expect(p1Bal.roth401k).toBe(600)
  })
})

// A liquidity draw (a Roth-conversion tax bill or a home-down-payment shortfall, Steps
// 2/2b/3 in projection.ts) runs before Step 7's own p1Step7StartBal/p2Step7StartBal
// snapshot, so — before measureLiquidityDraw existed — a draw that reached past
// taxable into a pre-tax kind recorded no ordinary income, no tax, no penalty, and no MAGI
// impact. These tests exercise the fix at the whole-projection level, since nothing in the
// suite above reached this far (every existing conversion/down-payment scenario leaves
// enough taxable headroom that the liquidity draw never leaves `taxable`).
describe('liquidity-draw MAGI/tax/penalty settlement (Steps 2/2b/3)', () => {
  it('taxes and penalizes a 401k-Roth-conversion tax bill that reaches trad401k, but keeps trad401k MAGI-blind (existing invariant)', () => {
    const trigger = { p1RothConvertAmt: 100000, p1RothConvertOn: 1 as const, p1RothConvertStartAge: 40, p1RothConvertEndAge: 45 }
    const ample: FireInputs = { ...BASE, ...trigger }
    const drained: FireInputs = {
      ...ample,
      p1TaxableBalance: 0, p2TaxableBalance: 0, p1CashBalance: 0, p2CashBalance: 0,
      p1457bBalance: 0, p2457bBalance: 0,
    }
    const ampleRow = calcProjection(ample).find((r) => r.p1age === 41)!
    const drainedRow = calcProjection(drained).find((r) => r.p1age === 41)!
    expect(ampleRow.earlyWithdrawalPenalty).toBe(0) // federal tax fully covered by BASE's $50k taxable
    expect(drainedRow.ordinaryTax).toBeGreaterThan(ampleRow.ordinaryTax)
    expect(drainedRow.earlyWithdrawalPenalty).toBeGreaterThan(0) // p1age 41 < 59½
    expect(drainedRow.irmaaSurcharge).toBe(ampleRow.irmaaSurcharge) // trad401k stays MAGI-blind either way
  })

  // No growth, contributions, pay or Social Security, so every dollar that leaves a pre-tax account is visible.
  const STILL: Partial<FireInputs> = {
    returnAccum: 0, returnRetire: 0, inflation: 0, p1Salary: 0, p2Salary: 0, p1SS: 0, p2SS: 0,
    p1ContribRate: 0, p2ContribRate: 0, p1Match: 0, p2Match: 0, p1RothContrib: 0, p2RothContrib: 0, p1HSAEmployee: 0, p2HSAEmployee: 0,
    p1TaxableBalance: 0, p2TaxableBalance: 0, p1CashBalance: 0, p2CashBalance: 0, p1HsaBalance: 0, p2HsaBalance: 0,
    p1RothConvertAmt: 85000, p1RothConvertOn: 1,
  }
  const pretaxDrop = (rows: ReturnType<typeof calcProjection>, i: number) =>
    rows[i - 1].p1k401 + rows[i - 1].p2k401 - rows[i].p1k401 - rows[i].p2k401

  it('counts every 401(k) dollar as income when the 401(k) pays a conversion\'s tax and the tax on that withdrawal', () => {
    const I: FireInputs = {
      ...BASE, ...STILL, p1Age: 66, p2Age: 66, p1RetireAge: 60, p2RetireAge: 60, p1Trad401kBalance: 1_500_000,
      p1RothConvertStartAge: 60, p1RothConvertEndAge: 70,
    }
    const rows = calcProjection(I)
    expect(rows[1].rothConvAmt).toBe(85000)
    expect(Math.abs(rows[1].irmaaMagi - pretaxDrop(rows, 1))).toBeLessThan(1)
  })

  it('penalizes every early 401(k) dollar past the conversion, those paying the tax and the penalty included', () => {
    const I: FireInputs = { ...BASE, ...STILL, p1Trad401kBalance: 1_500_000, p1RothConvertStartAge: 40, p1RothConvertEndAge: 45 }
    const rows = calcProjection(I)
    const drawn = pretaxDrop(rows, 1) - 85000
    expect(drawn).toBeGreaterThan(0)
    expect(Math.abs(rows[1].earlyWithdrawalPenalty - 0.1 * drawn)).toBeLessThan(1)
    expect(Math.abs(rows[1].irmaaMagi - pretaxDrop(rows, 1))).toBeLessThan(1)
  })

  it('excludes tradIra basis from tax, and penalizes, when a backdoor-Roth tax bill reaches back into tradIra', () => {
    const shared = {
      p1TaxableBalance: 0, p2TaxableBalance: 0, p1CashBalance: 0, p2CashBalance: 0,
      p1457bBalance: 0, p2457bBalance: 0, p1Trad401kBalance: 0, p2Trad401kBalance: 0,
      p1TradIraBalance: 50000, p1TradIraConvertAmt: 10000,
    }
    const withBasis: FireInputs = { ...BASE, ...shared, p1TradIraBasis: 20000 }
    const noBasis: FireInputs = { ...BASE, ...shared, p1TradIraBasis: 0 }
    const withBasisRow = calcProjection(withBasis).find((r) => r.p1age === 41)!
    const noBasisRow = calcProjection(noBasis).find((r) => r.p1age === 41)!
    expect(withBasisRow.ordinaryTax).toBeGreaterThan(0)
    expect(withBasisRow.earlyWithdrawalPenalty).toBeGreaterThan(0)
    // Same conversion, same tax rate — the only difference is basis, so less of the
    // liquidity draw's own further tradIra distribution should be taxable.
    expect(withBasisRow.ordinaryTax).toBeLessThan(noBasisRow.ordinaryTax)
  })

  it('taxes and penalizes a down-payment shortfall that reaches tradIra', () => {
    const shared = {
      homeEnabled: 1 as const, homePurchasePrice: 500000, homeDownPct: 0.5, homePurchaseP1Age: 41,
      homeMortgageRate: 0.06, homeMortgageTerm: 30, homeAppreciation: 0.03,
      homePropertyTaxPct: 0.01, homeInsuranceMaint: 0.005,
      p1TradIraBalance: 300000,
    }
    const ample: FireInputs = { ...BASE, ...shared, p1TaxableBalance: 400000 }
    const drained: FireInputs = {
      ...BASE, ...shared,
      p1TaxableBalance: 0, p2TaxableBalance: 0, p1CashBalance: 0, p2CashBalance: 0,
      p1457bBalance: 0, p2457bBalance: 0, p1Trad401kBalance: 0, p2Trad401kBalance: 0,
    }
    const ampleRow = calcProjection(ample).find((r) => r.p1age === 41)!
    const drainedRow = calcProjection(drained).find((r) => r.p1age === 41)!
    expect(ampleRow.earlyWithdrawalPenalty).toBe(0) // $250k down payment fully covered by ample's own taxable balance
    expect(drainedRow.ordinaryTax).toBeGreaterThan(ampleRow.ordinaryTax)
    expect(drainedRow.earlyWithdrawalPenalty).toBeGreaterThan(0)
  })

  it('reaches and taxes/penalizes a self-employed kind (solo401k) once every kind ahead of it is drained', () => {
    const I: FireInputs = {
      ...BASE,
      p1TaxableBalance: 0, p2TaxableBalance: 0, p1CashBalance: 0, p2CashBalance: 0,
      p1457bBalance: 0, p2457bBalance: 0, p1Trad401kBalance: 60000, p2Trad401kBalance: 0,
      p1Solo401kBalance: 100000,
      p1RothConvertAmt: 50000, p1RothConvertOn: 1 as const, p1RothConvertStartAge: 40, p1RothConvertEndAge: 45,
    }
    const row = calcProjection(I).find((r) => r.p1age === 41)!
    expect(row.ordinaryTax).toBeGreaterThan(0)
    expect(row.earlyWithdrawalPenalty).toBeGreaterThan(0)
  })

  it('does not penalize a liquidity draw reaching trad401k once the person is 59½+, even pre-retirement', () => {
    const I: FireInputs = {
      ...BASE,
      p1RetireAge: 62, // stays pre-retirement through p1age 60, so Step 7's own waterfall doesn't also fire
      p1TaxableBalance: 0, p2TaxableBalance: 0, p1CashBalance: 0, p2CashBalance: 0,
      p1457bBalance: 0, p2457bBalance: 0,
      p1RothConvertAmt: 100000, p1RothConvertOn: 1 as const, p1RothConvertStartAge: 59, p1RothConvertEndAge: 61,
    }
    const row = calcProjection(I).find((r) => r.p1age === 60)!
    expect(row.ordinaryTax).toBeGreaterThan(0)
    expect(row.earlyWithdrawalPenalty).toBe(0)
  })

  it('feeds IRMAA MAGI when a backdoor-Roth tax bill reaches tradIra at a Medicare-eligible age', () => {
    // Starts at 64/62 (not BASE's 40/38) and converts every year with no start/end-age gate
    // (unlike rothConvertAmt) — a large tradIra balance keeps 2+ years of $200k/yr
    // conversions from exhausting the account before p1age 66 is reached.
    const shared: FireInputs = {
      ...BASE,
      p1Age: 64, p2Age: 62,
      p1Salary: 0, p2Salary: 0, // isolates MAGI to the conversion itself; also keeps Step 7 out of it pre-retirement
      p1RetireAge: 70, p2RetireAge: 70,
      p1TradIraBalance: 2_000_000, p1TradIraBasis: 0,
      p1TradIraConvertAmt: 196000,
      p1Trad401kBalance: 0, p2Trad401kBalance: 0,
      p1TaxableBalance: 5_000_000, p2TaxableBalance: 0,
      taxableGainFraction: 0, // a taxable draw is then MAGI-free, so only the tradIra draw can move the surcharge
    }
    const ample = shared
    const drained: FireInputs = {
      ...shared,
      p1TaxableBalance: 0, p2TaxableBalance: 0, p1CashBalance: 0, p2CashBalance: 0,
      p1457bBalance: 0, p2457bBalance: 0, p1Trad401kBalance: 0, p2Trad401kBalance: 0,
    }
    const ampleRow = calcProjection(ample).find((r) => r.p1age === 66)!
    const drainedRow = calcProjection(drained).find((r) => r.p1age === 66)!
    expect(drainedRow.irmaaMagi).toBeGreaterThan(ampleRow.irmaaMagi)
    expect(drainedRow.irmaaSurcharge).toBe(0) // nobody has retired: premiums sit in current spending
  })

  it('composes Step 2\'s own liquidity-draw tradIra-basis reduction with a same-year Step 2b backdoor-Roth conversion, instead of one clobbering the other', () => {
    // Step 2b unconditionally overwrites p1TradIraBasis from its own (earlier-computed)
    // result — without composing the two, Step 2's own reduction would be silently lost in
    // any year both a 401k-Roth-conversion liquidity draw AND a backdoor-Roth conversion
    // reach tradIra. The lost reduction only shows up as an inflated (wrong) basis carried
    // into later years, so this checks the SECOND year, not the first (which computes its
    // own tax before Step 2b runs, and can't see the composition bug either way).
    const shared = {
      p1TaxableBalance: 0, p2TaxableBalance: 0, p1CashBalance: 0, p2CashBalance: 0,
      p1457bBalance: 0, p2457bBalance: 0, p1Trad401kBalance: 0, p2Trad401kBalance: 0,
      p1TradIraBalance: 5_000_000,
      p1RothConvertAmt: 50000, p1RothConvertOn: 1 as const, p1RothConvertStartAge: 40, p1RothConvertEndAge: 65,
      p1TradIraConvertAmt: 5000,
    }
    const withBasis: FireInputs = { ...BASE, ...shared, p1TradIraBasis: 200000 }
    const noBasis: FireInputs = { ...BASE, ...shared, p1TradIraBasis: 0 }
    const withBasisY2 = calcProjection(withBasis).find((r) => r.p1age === 42)!
    const noBasisY2 = calcProjection(noBasis).find((r) => r.p1age === 42)!
    expect(withBasisY2.ordinaryTax).toBeGreaterThan(0)
    expect(withBasisY2.ordinaryTax).toBeLessThan(noBasisY2.ordinaryTax)
  })
})

describe('balance hydration / sums', () => {
  const I: FireInputs = {
    ...DEF,
    p1Trad401kBalance: 1000, p1RothIraBalance: 2000, p1Roth401kBalance: 6000, p1TaxableBalance: 3000, p1HsaBalance: 4000, p1CashBalance: 5000,
    p1457bBalance: 7000,
  }

  it('balanceFieldKey maps every kind to its own FireInputs field — roth401k and 457b included', () => {
    expect(balanceFieldKey('trad401k', 'p1')).toBe('p1Trad401kBalance')
    expect(balanceFieldKey('cash', 'p2')).toBe('p2CashBalance')
    expect(balanceFieldKey('roth401k', 'p1')).toBe('p1Roth401kBalance')
    expect(balanceFieldKey('457b', 'p1')).toBe('p1457bBalance')
    expect(balanceFieldKey('457b', 'p2')).toBe('p2457bBalance')
  })

  it('accountBalance reads the right field for every kind, roth401k/457b included', () => {
    expect(accountBalance(I, 'trad401k', 'p1')).toBe(1000)
    expect(accountBalance(I, 'roth401k', 'p1')).toBe(6000)
    expect(accountBalance(I, '457b', 'p1')).toBe(7000)
  })

  it('accountBalancesFor hydrates every kind, including tradIra/solo401k/sepIra/simpleIra (0, untouched by this fixture) and roth401k/457b\'s real balances', () => {
    const bal = accountBalancesFor(I, 'p1')
    expect(bal).toEqual({
      taxable: 3000, trad401k: 1000, tradIra: 0, rothIra: 2000, roth401k: 6000, hsa: 4000, cash: 5000, '457b': 7000,
      solo401k: 0, sepIra: 0, simpleIra: 0,
    })
  })

  it('sumAllAccounts totals all 11 kinds (cash included)', () => {
    expect(sumAllAccounts(I, 'p1')).toBe(1000 + 2000 + 6000 + 3000 + 4000 + 5000 + 7000)
  })
})

describe('RMD family grouping', () => {
  it('only the IRA family aggregates; employer-plan does not', () => {
    expect(isAggregatingRmdFamily('ira')).toBe(true)
    expect(isAggregatingRmdFamily('employerPlan')).toBe(false)
  })

  it('groups trad401k/457b/solo401k into employerPlan and tradIra/sepIra/simpleIra into ira', () => {
    const groups = groupByRmdFamily(rmdApplicableKinds())
    expect([...groups.employerPlan!].sort()).toEqual(['trad401k', '457b', 'solo401k'].sort())
    expect([...groups.ira!].sort()).toEqual(['tradIra', 'sepIra', 'simpleIra'].sort())
  })

  it('computeRmdAmount divides the prior balance by the divisor, 0 if the divisor is not positive', () => {
    expect(computeRmdAmount(1_000_000, 25)).toBeCloseTo(40000, 0)
    expect(computeRmdAmount(1_000_000, 0)).toBe(0)
  })

  it('requiredRmdByKind reduces to a single independent trad401k figure — matches the pre-generalization single-kind formula', () => {
    const out = requiredRmdByKind(['trad401k'], { trad401k: 730_000 }, 24.6)
    expect(out.trad401k).toBeCloseTo(730_000 / 24.6, 0)
  })
})

describe('routeIncome — generic accumulator over ACCOUNT_KINDS[kind].feedsX', () => {
  it('routes a trad401k distribution into all 4 bases (ordinary/aca/irmaa/ssProvisional)', () => {
    const routed = routeIncome([{ kind: 'trad401k', amount: 50000 }])
    expect(routed).toEqual({ ordinary: 50000, acaMagi: 50000, irmaaMagi: 50000, ssProvisional: 50000 })
  })

  it('routes a fully-exempt kind (cash) into none of the 4 bases', () => {
    const routed = routeIncome([{ kind: 'cash', amount: 10000 }])
    expect(routed).toEqual({ ordinary: 0, acaMagi: 0, irmaaMagi: 0, ssProvisional: 0 })
  })

  it("routes a taxable distribution's given amount into acaMagi/irmaaMagi/ssProvisional but not ordinary — a realized capital gain is real AGI-equivalent income for MAGI/provisional-income purposes but isn't taxed at ordinary rates, so it's excluded from the one field that means that (routeIncome itself applies no gain-fraction scaling — the caller passes an already-gain-adjusted amount, see distributedTaxableByKind)", () => {
    const routed = routeIncome([{ kind: 'taxable', amount: 10000 }])
    expect(routed).toEqual({ ordinary: 0, acaMagi: 10000, irmaaMagi: 10000, ssProvisional: 10000 })
  })

  it("routes an hsa distribution into all 4 bases — describes the non-medical channel; projection.ts is what limits the routed amount to the non-medical portion, not routeIncome itself", () => {
    const routed = routeIncome([{ kind: 'hsa', amount: 10000 }])
    expect(routed).toEqual({ ordinary: 10000, acaMagi: 10000, irmaaMagi: 10000, ssProvisional: 10000 })
  })

  it("routes rothIra/roth401k distributions into all 4 bases — describes the non-qualified-earnings channel; projection.ts is what limits the routed amount to the earnings portion, not routeIncome itself", () => {
    const routed = routeIncome([{ kind: 'rothIra', amount: 10000 }, { kind: 'roth401k', amount: 5000 }])
    expect(routed).toEqual({ ordinary: 15000, acaMagi: 15000, irmaaMagi: 15000, ssProvisional: 15000 })
  })

  it('sums multiple distributions from the same feeding kind', () => {
    const routed = routeIncome([{ kind: 'trad401k', amount: 1000 }, { kind: 'trad401k', amount: 2000 }])
    expect(routed.ordinary).toBe(3000)
  })
})

// ── singleLifeExpectancy ─────────────────────────────────────────────────
describe('singleLifeExpectancy', () => {
  it('returns correct IRS value for age 45, per 26 CFR 1.401(a)(9)-9(b) Table I', () => {
    expect(singleLifeExpectancy(45)).toBe(41.0);
  });

  it('returns correct IRS value for age 73 (differs from RMD_TABLE), per 26 CFR 1.401(a)(9)-9(b) Table I', () => {
    // RMD_TABLE[73] = 26.5 (Uniform Lifetime); Single Life Table age 73 = 16.4
    expect(singleLifeExpectancy(73)).toBe(16.4);
    expect(singleLifeExpectancy(73)).not.toBe(RMD_TABLE[73]);
  });

  it('matches 26 CFR 1.401(a)(9)-9(b) Table I at several more spot-check ages', () => {
    expect(singleLifeExpectancy(18)).toBe(67.0);
    expect(singleLifeExpectancy(50)).toBe(36.2);
    expect(singleLifeExpectancy(60)).toBe(27.1);
    expect(singleLifeExpectancy(90)).toBe(5.7);
    expect(singleLifeExpectancy(100)).toBe(2.8);
    expect(singleLifeExpectancy(120)).toBe(1.0);
  });

  it('has the regulation\'s rows for beneficiaries under 18 and only clamps below 0', () => {
    expect(singleLifeExpectancy(0)).toBe(84.6);
    expect(singleLifeExpectancy(10)).toBe(74.9);
    expect(singleLifeExpectancy(17)).toBe(68.0);
    expect(singleLifeExpectancy(-3)).toBe(84.6);
  });

  it('clamps to age 120 for ages above 120', () => {
    expect(singleLifeExpectancy(130)).toBe(singleLifeExpectancy(120));
  });
});

describe('employer 401(k) match', () => {
  const base = { ...BASE, p1Salary: 1_000_000, p1Match: 0.05, returnAccum: 0, salaryGrowth: 0, p2Enabled: 0 as const, p1Trad401kBalance: 0, p1RetireAge: 65 };
  const firstYearBalance = (rate: number) => {
    const row = calcProjection({ ...base, p1ContribRate: rate } as FireInputs)[1]!;
    return row.p1k401;
  };

  it('pays nothing without a deferral and stops at the deferral', () => {
    expect(firstYearBalance(0)).toBe(0);
    const limit = BASE.irs401aSeventeenLimit || 0;
    expect(firstYearBalance(0.0001)).toBeLessThan(0.0001 * 1_000_000 + 0.05 * limit);
  });

  it('is paid on pay up to the §401(a)(17) limit only', () => {
    const limit = BASE.irs401aSeventeenLimit || 0;
    const full = firstYearBalance(0.5);
    // limits are nominal; the projection is in real dollars, so year one is deflated by a year of inflation
    expect(full).toBeCloseTo(((BASE.irs401kLimit || 0) + 0.05 * limit) / (1 + BASE.inflation), -2);
  });
});

describe('self-employed retirement plans are exclusive', () => {
  const se = { ...BASE, p2Enabled: 0 as const, filingStatus: 'single' as const, p1Age: 40, p1RetireAge: 65, p1NetSEEarnings: 100000,
    p1Salary: 0, p1Bonus: 0, p1ContribRate: 0, p1Match: 0, p1Trad401kBalance: 0, p1TradIraBalance: 0, p1TaxableBalance: 0,
    p1Solo401kContribRate: 0, p1SimpleContrib: 0, returnAccum: 0, returnRetire: 0, inflation: 0 } as FireInputs;
  const at41 = (over: Partial<FireInputs>) => calcProjection({ ...se, ...over } as FireInputs).find((r) => r.p1age === 41)!;

  it('contributes nothing when no plan is entered', () => {
    const row = at41({});
    expect([row.p1Solo401k, row.p1SepIra, row.p1SimpleIra]).toEqual([0, 0, 0]);
    expect(selfEmployedPlan('p1', { ...BASE, p1NetSEEarnings: 100000 } as FireInputs)).toBe('none');
  });

  it('funds a Solo 401(k) alone once it has a deferral rate', () => {
    const row = at41({ p1Solo401kContribRate: 0.05 });
    expect(row.p1Solo401k).toBeGreaterThan(0);
    expect([row.p1SepIra, row.p1SimpleIra]).toEqual([0, 0]);
  });

  it('flags self-employment earnings with no plan, for people in the household only', () => {
    const I = { ...BASE, p1NetSEEarnings: 100000, p2NetSEEarnings: 50000 } as FireInputs;
    expect(earnsWithNoSelfEmployedPlan('p1', I)).toBe(true);
    expect(earnsWithNoSelfEmployedPlan('p1', { ...I, p1SepIraBalance: 1 })).toBe(false);
    expect(earnsWithNoSelfEmployedPlan('p1', { ...I, p1NetSEEarnings: 0 })).toBe(false);
    expect(earnsWithNoSelfEmployedPlan('p2', { ...I, p2Enabled: 0 })).toBe(false);
  });

  it('funds a SEP-IRA instead when that is the plan held', () => {
    const row = at41({ p1SepIraBalance: 1 });
    expect(row.p1SepIra).toBeCloseTo(1 + 0.2 * seCompensation(100000, 0), 0);
    expect(row.p1Solo401k).toBe(0);
  });

  it('pays the SIMPLE employer match only on a deferral made', () => {
    const none = at41({ p1SimpleIraBalance: 1, p1SimpleContrib: 0 });
    expect(none.p1SimpleIra).toBeLessThan(10);
    const deferred = at41({ p1SimpleContrib: 5000, p1SimpleMatchRate: 0.03 });
    expect(deferred.p1SimpleIra).toBeCloseTo(5000 + 0.03 * 100000 * 0.9235, -1);
  });
});

describe('Rule of 55 (§72(t)(2)(A)(v))', () => {
  const drained: FireInputs = {
    ...BASE, p2Enabled: 0, p1RetireAge: 56, p1TaxableBalance: 0, p1CashBalance: 0, p1Trad401kBalance: 900_000,
    p1TradIraBalance: 0, p1RothIraBalance: 0, p1HsaBalance: 0,
  };
  const penaltyAt = (I: FireInputs, age: number) => calcProjection(I).find((r) => r.p1age === age)!.earlyWithdrawalPenalty;

  it('charges the 10% penalty on a 401(k) draw before 59½ by default', () => {
    expect(penaltyAt(drained, 57)).toBeGreaterThan(0);
  });

  it('skips the penalty on the 401(k) between 55 and 59½ when it is switched on', () => {
    const on = { ...drained, p1Rule55: 1 as const };
    for (const age of [57, 58, 59]) expect(penaltyAt(on, age)).toBe(0);
  });

  it('a one-sided election spends the exempt partner\'s 401(k) first, whichever partner it is', () => {
    const couple: FireInputs = {
      ...BASE, p2Enabled: 1, p1Age: 55, p2Age: 55, p1RetireAge: 55, p2RetireAge: 55, p1Salary: 0, p2Salary: 0,
      p1ContribRate: 0, p2ContribRate: 0, p1Match: 0, p2Match: 0, p1TaxableBalance: 0, p2TaxableBalance: 0, p1CashBalance: 0, p2CashBalance: 0,
      p1Trad401kBalance: 400_000, p2Trad401kBalance: 400_000, p1TradIraBalance: 0, p2TradIraBalance: 0,
      p1RothIraBalance: 0, p2RothIraBalance: 0, p1HsaBalance: 0, p2HsaBalance: 0, p1Rule55: 0, p2Rule55: 0,
    };
    const penalties = (I: FireInputs) => calcProjection(I).filter((r) => r.p1age >= 55 && r.p1age < 59).map((r) => Math.round(r.earlyWithdrawalPenalty));
    expect(penalties({ ...couple, p2Rule55: 1 })).toEqual(penalties({ ...couple, p1Rule55: 1 }));
    expect(penalties({ ...couple, p2Rule55: 1 })[1]).toBe(0);
    expect(penalties(couple)[1]).toBeGreaterThan(0);
  });

  it('does nothing when retirement is before 55', () => {
    const early = { ...drained, p1RetireAge: 54, p1Rule55: 1 as const };
    expect(penaltyAt(early, 56)).toBeGreaterThan(0);
  });

  it('judges the election against the retirement age being simulated, not the input age', () => {
    const on = { ...drained, p1RetireAge: 56, p1Rule55: 1 as const }
    const at = (ret: number) => calcProjection(on, ret).find((r) => r.p1age === 57)!.earlyWithdrawalPenalty
    expect(at(56)).toBe(0)
    expect(at(54)).toBeGreaterThan(0)
  });

  it('does not cover an IRA', () => {
    // no 401(k) contributions either, or the earlier accumulation years would leave a 401(k) that is drawn first
    const ira = { ...drained, p1Trad401kBalance: 0, p1ContribRate: 0, p1Match: 0, p1TradIraBalance: 900_000, p1Rule55: 1 as const };
    expect(penaltyAt(ira, 57)).toBeGreaterThan(0);
  });
});

describe('72(t) SEPP: the series funds the year and only the series is penalty-free', () => {
  // Single, retired at 50 with everything in a 401(k) and no taxable money, so the series is the only thing between the
  // year's spending and an early 401(k) draw.
  const sepp = (amount: number): FireInputs => ({
    ...BASE, p2Enabled: 0, filingStatus: 'single', p1Age: 50, p1BirthYear: (BASE.currentYear || 0) - 50, p1RetireAge: 50, p1Salary: 0,
    p1Trad401kBalance: 1_500_000, p1TradIraBalance: 0, p1RothIraBalance: 0, p1TaxableBalance: 0, p1HsaBalance: 0, p1CashBalance: 0,
    annualSpend: 40000, p1SS: 25000, p1SSAge: 67, returnRetire: 0, returnAccum: 0, inflation: 0,
    sepp72tEnabled: 1, sepp72tPerson: 'p1', sepp72tStartAge: 50, sepp72tAnnualAmount: amount, sepp72tAccountBalance: 1_500_000, sepp72tSourceKind: 'trad401k',
  } as FireInputs)
  const window = (I: FireInputs) => calcProjection(I).filter(r => r.p1age >= 51 && r.p1age <= 58)

  it('a series that covers the year pays the spending: no penalty, and the 401(k) pays out only the series', () => {
    const rows = window(sepp(90000))
    expect(rows.every(r => r.earlyWithdrawalPenalty < 0.01)).toBe(true)
    const first = calcProjection(sepp(90000)).find(r => r.p1age === 51)!
    const prev = calcProjection(sepp(90000)).find(r => r.p1age === 50)!
    expect(prev.p1k401 - first.p1k401).toBeCloseTo(90000, 0)
    expect(first.ordinaryTax).toBeLessThan(rows[1].ordinaryTax * 1.2)
  })

  it('the series pays the year under every withdrawal order, not just when taxable comes first', () => {
    // The series pays the year's taxes as well as its spending, so no order reaches for the 401(k) beyond it.
    for (const order of [{ retirementPretaxFirst: 1 }, { acaTaxFreeFirst: 1, benchmarkPremium: 9000 }] as const) {
      const I = { ...sepp(90000), ...order } as FireInputs
      const rows = calcProjection(I)
      const first = rows.find(r => r.p1age === 51)!, prev = rows.find(r => r.p1age === 50)!
      expect(window(I).every(r => r.earlyWithdrawalPenalty < 0.01), JSON.stringify(order)).toBe(true)
      expect(prev.p1k401 - first.p1k401, JSON.stringify(order)).toBeCloseTo(90000, 0)
    }
  })

  it('the series also pays a one-time life expense in the window', () => {
    const I = { ...sepp(90000), lifeExpenses: [{ label: 'Roof', amount: 30000, person: 'p1', age: 52 }] } as FireInputs
    expect(window(I).every(r => r.earlyWithdrawalPenalty < 0.01)).toBe(true)
  })

  it('a series smaller than the year saves nothing: drawing the rest from its own 401(k) breaks it', () => {
    const withSeries = window(sepp(20000)).reduce((s, r) => s + r.earlyWithdrawalPenalty, 0)
    const without = window({ ...sepp(20000), sepp72tEnabled: 0 }).reduce((s, r) => s + r.earlyWithdrawalPenalty, 0)
    expect(withSeries).toBeGreaterThan(0)
    // The year's spending is drawn beyond the series from its own 401(k), which modifies it in its first year (§72(t)(4)):
    // that year's payment is penalised after all and the series ends, so every dollar owes the 10% as with no series.
    expect(window(sepp(20000))[0].seppRecapture).toBeCloseTo(0.10 * 20000, 0)
    expect(withSeries).toBeCloseTo(without, 0)
  })
})
