import { describe, it, expect } from 'vitest';
import { realRet } from './fire.js';
import { acaHeadline, calcACASubsidy, calcFPL } from './aca.js';
import { calcFederalIncomeTax, withAgedDeductions, withDerivedTaxRates, calcTaxableSocialSecurity } from './tax.js';
import { allocateRothConversion } from './roth.js';
import { solveRothConversionFill } from './roth.js';
import { isRothIraQualified, withdrawFromRothIra, withdrawFromRoth401k } from './rothOrdering.js';
import { calcProjection } from './projection.js';
import type { FireInputs, RothConversionEntry } from '../types/index.js';
import { BASE } from './__fixtures__/baseInputs.js';
import { strategyOutcome } from './strategies.js';
import { traceAcaMagi } from './trace/trees.js';
import { lifetimeTaxAndPremiums, retiredRows, taxChartSeries } from '../utils/taxChartSeries.js';
import { summarizeProjection } from '../tabs/Compare.js';

describe('solveRothConversionFill', () => {
  it('returns 0 when target income is 0 or negative', () => {
    expect(solveRothConversionFill(BASE, 0, 50000, 0, 100000)).toBe(0);
    expect(solveRothConversionFill(BASE, -1000, 50000, 0, 100000)).toBe(0);
  });

  it('returns 0 when there is no balance to convert', () => {
    expect(solveRothConversionFill(BASE, 100000, 50000, 0, 0)).toBe(0);
  });

  it('fills exactly to the target when there is no Social Security in the mix', () => {
    // No SS benefit -> taxableSS is always 0, so this is pure algebra: 100000 - 60000 = 40000
    const result = solveRothConversionFill(BASE, 100000, 60000, 0, 100000);
    expect(result).toBeCloseTo(40000, 0);
  });

  it('is capped by available balance when the target is unreachable', () => {
    const result = solveRothConversionFill(BASE, 200000, 60000, 0, 30000);
    expect(result).toBeCloseTo(30000, 0);
  });

  it('converts less than the no-SS case once Social Security taxation feeds back in', () => {
    const noSS = solveRothConversionFill(BASE, 100000, 60000, 0, 100000);
    const withSS = solveRothConversionFill(BASE, 100000, 60000, 50000, 100000);
    expect(withSS).toBeLessThan(noSS);
  });

  it('never pushes total ordinary income over the target', () => {
    // otherIncome (30000) leaves genuine headroom under the 100000 target even once SS
    // taxation is fully accounted for — unlike a case where baseline income alone already
    // exceeds the target, where the correct answer is simply "convert nothing."
    const result = solveRothConversionFill(BASE, 100000, 30000, 50000, 100000);
    const totalIncome = 30000 + result + calcTaxableSocialSecurity(50000, 30000 + result, 'mfj');
    expect(totalIncome).toBeLessThanOrEqual(100001); // binary-search tolerance
    expect(result).toBeGreaterThan(0);
  });

  it('is uncapped by ACA when no benchmark premium is set', () => {
    const I = { ...BASE, benchmarkPremium: 0 };
    const result = solveRothConversionFill(I, 200000, 0, 0, 200000, 10000);
    expect(result).toBeCloseTo(200000, 0);
  });

  it('caps at the 400% FPL cliff when that binds tighter than the bracket target', () => {
    // BASE household: fpl = 15960 + (2-1)*5680 = 21640; cliff = 86560
    const I = { ...BASE, benchmarkPremium: 22000 };
    const result = solveRothConversionFill(I, 500000, 0, 0, 500000, 50000);
    expect(result).toBeCloseTo(86560 - 50000, 0);
  });

  it('ignores the 400% FPL cliff in a year nobody is on a marketplace plan', () => {
    const I = { ...BASE, benchmarkPremium: 22000 };
    const result = solveRothConversionFill(I, 500000, 0, 0, 500000, 50000, 1, false);
    expect(result).toBeCloseTo(500000, 0);
  });

  it('takes the smaller of the bracket-fill and ACA-cliff constraints', () => {
    const I = { ...BASE, benchmarkPremium: 22000 };
    // Bracket target (40000) binds tighter than the ACA cliff (plenty of room at 0 base MAGI)
    const result = solveRothConversionFill(I, 40000, 0, 0, 500000, 0);
    expect(result).toBeCloseTo(40000, 0);
  });
});

describe('withdrawFromRothIra (contributions → conversions FIFO/5yr → earnings)', () => {
  it('within one conversion year the taxable portion is withdrawn first, whatever the ledger order', () => {
    const taxableFirst: RothConversionEntry[] = [{ amount: 4000, year: 2024, taxable: 1 }, { amount: 3000, year: 2024, taxable: 0 }];
    const a = withdrawFromRothIra(5000, 0, taxableFirst, 2026);
    const b = withdrawFromRothIra(5000, 0, [...taxableFirst].reverse(), 2026);
    expect(a.conversionRecapturePenalty).toBeCloseTo(400, 6);
    expect(b.conversionRecapturePenalty).toBeCloseTo(400, 6);
    expect(b.remainingLedger).toEqual([{ amount: 2000, year: 2024, taxable: 0 }]);
  });

  it('draws contribution basis first, tax/penalty-free, before touching any conversion', () => {
    const result = withdrawFromRothIra(10_000, 30_000, [], 2026);
    expect(result.basisWithdrawn).toBe(10_000);
    expect(result.conversionPrincipalWithdrawn).toBe(0);
    expect(result.earningsWithdrawn).toBe(0);
    expect(result.conversionRecapturePenalty).toBe(0);
    expect(result.remainingBasis).toBe(20_000);
  });

  it('exhausts basis, then draws conversions oldest-year-first', () => {
    const ledger = [
      { amount: 5_000, year: 2020, taxable: 1 as const },
      { amount: 8_000, year: 2018, taxable: 1 as const },
    ];
    const result = withdrawFromRothIra(10_000, 4_000, ledger, 2026);
    expect(result.basisWithdrawn).toBe(4_000);
    // Remaining 6,000 consumes the 2018 entry (oldest) first, in full.
    expect(result.conversionPrincipalWithdrawn).toBe(6_000);
    expect(result.remainingLedger).toEqual([
      { amount: 2_000, year: 2018, taxable: 1 },
      { amount: 5_000, year: 2020, taxable: 1 },
    ]);
  });

  it('a taxable:1 conversion is penalized 10% only if its own 5-year clock has not run', () => {
    const withinClock = withdrawFromRothIra(5_000, 0, [{ amount: 5_000, year: 2023, taxable: 1 }], 2026);
    expect(withinClock.conversionRecapturePenalty).toBe(500);
    const clockRun = withdrawFromRothIra(5_000, 0, [{ amount: 5_000, year: 2020, taxable: 1 }], 2026);
    expect(clockRun.conversionRecapturePenalty).toBe(0);
  });

  it('a taxable:0 (backdoor Roth) conversion is never penalized, regardless of its clock', () => {
    const result = withdrawFromRothIra(5_000, 0, [{ amount: 5_000, year: 2025, taxable: 0 }], 2026);
    expect(result.conversionPrincipalWithdrawn).toBe(5_000);
    expect(result.conversionRecapturePenalty).toBe(0);
  });

  it('the remainder beyond basis and every ledger entry is earnings', () => {
    const result = withdrawFromRothIra(50_000, 10_000, [{ amount: 10_000, year: 2020, taxable: 1 }], 2026);
    expect(result.basisWithdrawn).toBe(10_000);
    expect(result.conversionPrincipalWithdrawn).toBe(10_000);
    expect(result.earningsWithdrawn).toBe(30_000);
  });

  it('isRothIraQualified requires both 59½ and 5 years since first contribution', () => {
    expect(isRothIraQualified(60, 2020, 2026)).toBe(true); // 6-year account, 60yo
    expect(isRothIraQualified(60, 2023, 2026)).toBe(false); // 3-year account
    expect(isRothIraQualified(50, 2010, 2026)).toBe(false); // under 59½
  });
});

describe('draw order within a tier: penalty-free accounts first', () => {
  const zero = Object.fromEntries(Object.keys(BASE).filter(k => /Balance$/.test(k)).map(k => [k, 0]));
  // P1 is 62 with an IRA, P2 is 54 with a 401(k): both rank-3 pre-tax, but only P2's draw owes the 10%.
  const plan = (o: Partial<FireInputs>): FireInputs => withDerivedTaxRates({
    ...BASE, ...zero, p1Age: 62, p2Age: 54, p1RetireAge: 60, p2RetireAge: 50, p1Salary: 0, p2Salary: 0, p1SS: 0, p2SS: 0,
    p1Rule55: 0, p2Rule55: 0, p1RothConvertAmt: 0, annualSpend: 60000, currentAnnualSpend: 60000, ...o,
  } as FireInputs);

  it("spends the 62-year-old's IRA before the 54-year-old's 401(k), so nothing owes the 10%", () => {
    const r = calcProjection(plan({ p1TradIraBalance: 500000, p2Trad401kBalance: 500000 }))[1];
    expect(r.earlyWithdrawalPenalty).toBe(0);
    expect(r.p1TradIra).toBeLessThan(500000);
  });

  it('gives the same penalty whether the 62-year-old holds the money in a 401(k) or an IRA', () => {
    const ira = calcProjection(plan({ p1TradIraBalance: 500000, p2Trad401kBalance: 500000 }))[1];
    const k401 = calcProjection(plan({ p1Trad401kBalance: 500000, p2Trad401kBalance: 500000 }))[1];
    expect(ira.earlyWithdrawalPenalty).toBe(k401.earlyWithdrawalPenalty);
  });
});

describe('withdrawFromRoth401k (pro-rata, no FIFO)', () => {
  it('a qualified distribution (59½ and five years, §402A(d)(2)) is all tax-free, while basis still falls pro rata', () => {
    const q = withdrawFromRoth401k(20_000, 25_000, 100_000, true);
    expect(q.earningsWithdrawn).toBe(0);
    expect(q.contribWithdrawn).toBe(20_000);
    expect(q.remainingContribBasis).toBeCloseTo(20_000, 6);
  });

  it('an entered Roth 401(k) balance drawn at 71 is untaxed, like the same money in a Roth IRA', () => {
    const zero = Object.fromEntries(Object.keys(BASE).filter(k => /Balance$/.test(k)).map(k => [k, 0]));
    const at = (kind: 'p1RothIraBalance' | 'p1Roth401kBalance', firstYear: number) => calcProjection(withDerivedTaxRates({
      ...BASE, ...zero, p1Age: 70, p2Age: 70, p1RetireAge: 65, p2RetireAge: 65, p1Salary: 0, p2Salary: 0, p1SS: 0, p2SS: 0,
      annualSpend: 60000, p1RothFirstContributionYear: firstYear, [kind]: 1_000_000,
    } as FireInputs))[1];
    const roth401k = at('p1Roth401kBalance', 2000);
    expect(roth401k.ordinaryTax).toBe(0);
    expect(roth401k.irmaaMagi).toBe(0);
    expect(roth401k.p1Roth).toBeCloseTo(at('p1RothIraBalance', 2000).p1Roth, 0);
    // The 5-year clock not yet run: the entered balance counts as earnings and is taxed.
    expect(at('p1Roth401kBalance', BASE.currentYear || 2026).ordinaryTax).toBeGreaterThan(0);
  });

  it('splits proportionally between contribution-equivalent and earnings — never contributions-first', () => {
    const result = withdrawFromRoth401k(20_000, 25_000, 100_000); // 25% contribution-equivalent
    expect(result.contribWithdrawn).toBeCloseTo(5_000, 6);
    expect(result.earningsWithdrawn).toBeCloseTo(15_000, 6);
    expect(result.remainingContribBasis).toBeCloseTo(20_000, 6);
  });

  it('a $0 contribution-equivalent balance (no Mega Backdoor history) is 100% earnings', () => {
    const result = withdrawFromRoth401k(10_000, 0, 100_000);
    expect(result.contribWithdrawn).toBe(0);
    expect(result.earningsWithdrawn).toBe(10_000);
  });

  it('a fully contribution-equivalent balance is 100% tax/penalty-free', () => {
    const result = withdrawFromRoth401k(10_000, 100_000, 100_000);
    expect(result.contribWithdrawn).toBe(10_000);
    expect(result.earningsWithdrawn).toBe(0);
  });
});

describe('Roth ordering — engine-wired', () => {
  // Single filer, only rothIra/roth401k carries a balance — every dollar drawn, including
  // its own tax gross-up and penalty, necessarily comes from the same account, mirroring
  // the HSA_BASE/EARLY_IRA isolation pattern of the Traditional IRA and HSA engine-wired tests.
  const ROTH_BASE: FireInputs = {
    ...BASE,
    p2Enabled: 0, filingStatus: 'single',
    p1TaxableBalance: 0, p1Trad401kBalance: 0, p1TradIraBalance: 0, p1HsaBalance: 0, p1CashBalance: 0, p1Roth401kBalance: 0,
    p1ContribRate: 0, p1Match: 0, p1MegaBackdoorContrib: 0, p1RothContrib: 0, p1TradIraContrib: 0,
    p1HSAEmployee: 0, p1HSAEmployer: 0,
    p1SS: 0, p2SS: 0,
    p1HCCost: 0, p1MedicareCost: 0,
    // Pinned to the rates this fixture effectively ran at when 0 fell back to the defaults; the
    // Mega Backdoor test below asserts the balance grows.
    returnAccum: 0.07, returnRetire: 0.055, inflation: 0.03,
    benchmarkPremium: 0,
    p1RothConversions: [],
    p1RothContribBasis: 0,
    p1RothFirstContributionYear: 2026,
  };

  it('a 65-year-old whose rothIra has been open >5yr withdraws $40k → $0 ordinary income, $0 penalty, no ordering applied at all', () => {
    const I: FireInputs = {
      ...ROTH_BASE,
      p1Age: 64, p1RetireAge: 60, // row 1 → p1age 65, already retired
      p1RothIraBalance: 500_000,
      p1RothFirstContributionYear: 2010, // 16-year-old account by row 1 (year 2027)
      annualSpend: 40_000, currentAnnualSpend: 40_000,
    };
    const row = calcProjection(I)[1];
    expect(row.p1age).toBe(65);
    expect(row.ordinaryTax).toBe(0);
    expect(row.earlyWithdrawalPenalty).toBe(0);
    // p2Enabled: 0 (ROTH_BASE) — a disabled P2 counts as already retired for bothRet, so
    // bothRet is true as soon as p1 retires and growth is the retirement-phase rate.
    const ret = realRet(I, 'retire');
    const totalDrawn = I.p1RothIraBalance - row.p1Roth / (1 + ret);
    expect(totalDrawn).toBeCloseTo(40_000, 0);
  });

  // The taxable-vs-nontaxable conversion pair is the single highest-risk assertion
  // here (a `taxable` flag read backwards, or a branch that penalizes both cases
  // identically, would pass every other test while silently producing a phantom penalty on
  // backdoor-Roth users) — asserted back to back.
  it('a 45-year-old with $30k basis + a TAXABLE $20k conversion (3yr old) + earnings, withdrawing $40k, draws $30k basis then the conversion → $0 income tax, 10% penalty on what the conversion supplies', () => {
    const I: FireInputs = {
      ...ROTH_BASE,
      p1Age: 44, p1RetireAge: 45, // row 1 → p1age 45, already retired
      p1RothIraBalance: 100_000, // $30k basis + $20k conversion + $50k earnings
      p1RothContribBasis: 30_000,
      p1RothConversions: [{ amount: 20_000, year: 2024, taxable: 1 }], // 3 years before the 2027 withdrawal row
      annualSpend: 40_000, currentAnnualSpend: 40_000,
    };
    const row = calcProjection(I)[1];
    expect(row.p1age).toBe(45);
    expect(row.ordinaryTax).toBe(0);
    // Only $10k of the $20k taxable conversion is reached (30k basis + 10k of the
    // conversion = $40k withdrawn); its own 5-year clock (2024 → 2027) hasn't run. The penalty is paid from the
    // conversion too, so it owes the 10% on itself: P = 10% × (10,000 + P).
    expect(row.earlyWithdrawalPenalty).toBeCloseTo(10_000 / 9, 0);
  });

  it('the same scenario with the $20k instead being a BACKDOOR (nontaxable) conversion → same $0 income tax, but $0 penalty', () => {
    const I: FireInputs = {
      ...ROTH_BASE,
      p1Age: 44, p1RetireAge: 45,
      p1RothIraBalance: 100_000,
      p1RothContribBasis: 30_000,
      p1RothConversions: [{ amount: 20_000, year: 2024, taxable: 0 }],
      annualSpend: 40_000, currentAnnualSpend: 40_000,
    };
    const row = calcProjection(I)[1];
    expect(row.p1age).toBe(45);
    expect(row.ordinaryTax).toBe(0);
    expect(row.earlyWithdrawalPenalty).toBe(0);
  });

  it('a multi-year Roth-ladder scenario: rothConvertAmt feeds the running ledger the year it fires, then a later non-qualified withdrawal finds it via FIFO', () => {
    // A single $20k trad401k → rothIra conversion at age 51 (exactly draining trad401k to
    // $0), then retirement 3 years later. p1Salary is zeroed and a small $1,000 cash
    // cushion covers the conversion's own (now real, bracket-computed) tax cost, so the
    // conversion mechanics stay isolated from salary-driven tax noise. Proves the in-loop ledger
    // actually carries the conversion's own {amount, year, taxable} entry forward across
    // calcProjection's own loop years to withdrawal time, not just within one hand-built
    // FireInputs object the way the single-year tests above exercise it.
    const I: FireInputs = {
      ...ROTH_BASE,
      p1Age: 50, p1RetireAge: 54,
      p1Salary: 0, // isolates the conversion's own (now real, bracket-computed) tax cost
      p1Trad401kBalance: 20_000, p1RothIraBalance: 0,
      p1CashBalance: 1000, // small cushion for that real tax cost — see comment below
      p1RothConvertAmt: 20_000, p1RothConvertOn: 1 as const, p1RothConvertStartAge: 51, p1RothConvertEndAge: 52,
      annualSpend: 15_000, currentAnnualSpend: 0,
    };
    const rows = calcProjection(I);
    // Row 1 (age 51): the one conversion lands — trad401k drops to exactly $0 (fully
    // drained) and the ledger gains {20000, 2027, taxable: 1}.
    expect(rows[1].p1age).toBe(51);
    expect(rows[1].p1k401).toBe(0);
    // Row 4 (age 54): retired, withdraws — every dollar of the $15k need must come from
    // rothIra (trad401k stays $0 forever after row 1; taxable/tradIra/hsa/cash are all $0
    // throughout this fixture). By now the conversion (year 2027) is exactly 3 years old
    // relative to this row's year (2030) — still within its 5-year clock.
    const retiredRow = rows[4];
    expect(retiredRow.p1age).toBe(54);
    expect(retiredRow.p1ret).toBe(true);
    expect(retiredRow.p1k401).toBe(0);
    // The FIFO ledger is what makes this nonzero and bounded: the conversion is taxable: 1
    // and its clock hasn't run, so the amount reached is penalized (10% recapture) but not
    // additionally taxed — an unclassified balance (no ledger at all) would instead show
    // ordinaryTax > 0 too (100% earnings treatment).
    expect(retiredRow.earlyWithdrawalPenalty).toBeGreaterThan(0);
    expect(retiredRow.ordinaryTax).toBe(0);
  });

  it('a rothIra draw the net draw itself never touches, reached only by the gross-up tax draw that follows it, is taxed/penalized on its own — not by a stale blended rate carried over from the (zero) net draw', () => {
    // trad401k exactly covers the $50k net draw and drains to $0 — netDraw itself never
    // touches rothIra. The pretax gross-up tax owed on that $50k trad401k draw then has
    // nowhere else to come from (taxable/tradIra are also $0), so it draws from rothIra —
    // a settlement draw, on an account the net draw
    // never reached. rothIra has $0 basis/ledger (100% earnings), so every dollar of that
    // gross-up draw is a non-qualified earnings distribution: taxable AND, at 44 (pre-59½),
    // penalized 10%. A reused/stale rate computed from "how much net draw touched rothIra"
    // (zero) has no data to derive a rate from — the bug this regresses picked the wrong
    // default for the penalty rate in exactly that null case (0%, not the conservative
    // 10%), silently exempting this entire draw from any penalty.
    const I: FireInputs = {
      ...ROTH_BASE,
      p1Age: 44, p1RetireAge: 45, // row 1 → p1age 45, already retired
      p1Trad401kBalance: 50_000,
      p1RothIraBalance: 50_000, // $0 basis/ledger (ROTH_BASE default) — entirely earnings
      annualSpend: 50_000, currentAnnualSpend: 50_000,
    };
    const row = calcProjection(I)[1];
    expect(row.p1age).toBe(45);
    expect(row.p1k401).toBe(0); // trad401k fully drained by the net draw alone
    expect(row.ordinaryTax).toBeGreaterThan(0); // the trad401k gross-up tax itself
    // trad401k's own penalty (10% of the full $50k, no basis to exclude) is a fixed,
    // bug-independent $5,000 — anything above that must come from rothIra.
    expect(row.earlyWithdrawalPenalty).toBeGreaterThan(5_000);
    // The rothIra share is exactly 10% of the gross-up tax cost (ordinaryTax) — the whole
    // of that cost was drawn from rothIra earnings, since nothing else was left to draw it
    // from, and this fixture's rothIra carries no basis to shield any of it.
  });

  it('roth401k pro-rata: a non-qualified distribution from a Mega-Backdoor-funded balance splits proportionally between tax/penalty-free contribution-equivalent and taxed/penalized earnings — never the rothIra FIFO path', () => {
    const I: FireInputs = {
      ...ROTH_BASE,
      p1Age: 53, p1RetireAge: 55,
      p1RothIraBalance: 0, // isolate to roth401k — ROTH_BASE doesn't zero this itself
      p1MegaBackdoorContrib: 50_000, // one working year of Mega Backdoor deposits
      annualSpend: 0, currentAnnualSpend: 0,
    };
    const rows = calcProjection(I);
    const lastWorkingRow = rows[1]; // p1age 54, still working — Mega Backdoor lands + grows
    expect(lastWorkingRow.p1age).toBe(54);
    expect(lastWorkingRow.p1Roth).toBeGreaterThan(50_000); // grew — real earnings exist

    const withdrawI: FireInputs = { ...I, annualSpend: 20_000, currentAnnualSpend: 20_000 };
    const withdrawRows = calcProjection(withdrawI);
    const retiredRow = withdrawRows[2]; // p1age 55, retired — draws from roth401k
    expect(retiredRow.p1age).toBe(55);
    expect(retiredRow.p1ret).toBe(true);

    const balanceBeforeDraw = withdrawRows[1].p1Roth; // same as lastWorkingRow.p1Roth
    const contribBasis = 50_000; // nominal, ungrown — matches p1Roth401kContribBasis's own running-total convention
    const fraction = contribBasis / balanceBeforeDraw;
    const ret = realRet(withdrawI, 'accum');
    const totalDrawn = balanceBeforeDraw - retiredRow.p1Roth / (1 + ret);
    expect(totalDrawn).toBeGreaterThan(0);
    // Both tax and penalty are strictly less than "fully taxed/penalized" — the
    // contribution-equivalent share escaped both, proving the pro-rata split actually ran.
    expect(retiredRow.irmaaMagi).toBeGreaterThan(0); // the earnings share is income; the tax on it can be 0 under the deduction
    expect(retiredRow.ordinaryTax).toBeLessThan(totalDrawn * 0.5); // well under any plausible full-tax bound
    expect(retiredRow.earlyWithdrawalPenalty).toBeGreaterThan(0);
    expect(retiredRow.earlyWithdrawalPenalty).toBeLessThan(totalDrawn * 0.10);
    // fraction itself (computed from the same balance/basis snapshot the engine's own
    // p1Roth401kContribFraction uses) confirms a real, non-trivial contribution-equivalent
    // share exists to protect — not a degenerate near-0 or near-1 case that would make the
    // bounds above trivially true regardless of whether pro-rata actually ran.
    expect(fraction).toBeGreaterThan(0.5);
    expect(fraction).toBeLessThan(1);
  });
});

describe('projection wiring for Roth conversion fill-target mode', () => {
  it('ignores rothConvertFillTarget when it is 0 (default) — flat rothConvertAmt behavior unchanged', () => {
    const I: FireInputs = { ...BASE, p1RothConvertAmt: 40000, p1RothConvertOn: 1 as const, p1RothConvertStartAge: 60, p1RothConvertEndAge: 65 };
    const row = calcProjection(I).find((r) => r.p1age === 62)!;
    expect(row.rothConvAmt).toBe(40000);
  });

  it('solves a per-year amount instead of the flat rothConvertAmt when fill target is set', () => {
    const I: FireInputs = {
      ...BASE,
      p1RothConvertAmt: 999999, // should be ignored once fill-target mode is active
      rothMode: 'fill' as const, rothConvertFillTarget: 100000,
      p1RothConvertOn: 1 as const, p1RothConvertStartAge: 60, p1RothConvertEndAge: 65,
    };
    const row = calcProjection(I).find((r) => r.p1age === 62)!;
    expect(row.rothConvAmt).toBeGreaterThan(0);
    expect(row.rothConvAmt).toBeLessThan(999999);
  });

  it('caps the fill-target conversion at the ACA subsidy cliff when a benchmark premium is set', () => {
    const noACA: FireInputs = {
      ...BASE,
      rothMode: 'fill' as const, rothConvertFillTarget: 500000, // very high bracket target, so ACA is the binding constraint
      p1RothConvertOn: 1 as const, p1RothConvertStartAge: 60, p1RothConvertEndAge: 65,
    };
    const withACA: FireInputs = { ...noACA, benchmarkPremium: 22000 };
    const rowNoACA = calcProjection(noACA).find((r) => r.p1age === 62)!;
    const rowWithACA = calcProjection(withACA).find((r) => r.p1age === 62)!;
    expect(rowWithACA.rothConvAmt).toBeLessThan(rowNoACA.rothConvAmt);
  });

  it('does not apply the ACA cliff cap while everyone is still working', () => {
    const noACA: FireInputs = { ...BASE, rothMode: 'fill' as const, rothConvertFillTarget: 500000, p1RothConvertOn: 1 as const, p1RothConvertStartAge: 50, p1RothConvertEndAge: 58 };
    const withACA: FireInputs = { ...noACA, benchmarkPremium: 22000 };
    const rowNoACA = calcProjection(noACA).find((r) => r.p1age === 55)!;
    const rowWithACA = calcProjection(withACA).find((r) => r.p1age === 55)!;
    expect(rowNoACA.rothConvAmt).toBeGreaterThan(0);
    expect(rowWithACA.rothConvAmt).toBe(rowNoACA.rothConvAmt);
  });

  it('never exceeds the available pre-tax 401k balance', () => {
    const I: FireInputs = {
      ...BASE,
      p1Trad401kBalance: 50000,
      rothMode: 'fill' as const, rothConvertFillTarget: 5_000_000, // unreasonably high, forces the balance cap to bind
      p1RothConvertOn: 1 as const, p1RothConvertStartAge: 60, p1RothConvertEndAge: 65,
    };
    const row = calcProjection(I).find((r) => r.p1age === 61)!;
    expect(row.rothConvAmt).toBeLessThanOrEqual(50000 * 1.5); // generous bound for a year of growth
  });

  it('a fixed-dollar conversion stops when the 401k is empty instead of creating Roth money', () => {
    const I: FireInputs = {
      ...BASE,
      p1Trad401kBalance: 20000, p1ContribRate: 0, p1Match: 0, p2Enabled: 0,
      p1RetireAge: 55, returnAccum: 0, returnRetire: 0,
      p1RothConvertAmt: 100000, p1RothConvertOn: 1 as const, p1RothConvertStartAge: 55, p1RothConvertEndAge: 63,
    };
    const rows = calcProjection(I).filter((r) => r.p1age >= 55 && r.p1age < 63);
    const converted = rows.reduce((t, r) => t + r.rothConvAmt, 0);
    expect(converted).toBeLessThanOrEqual(20000 + 1);
    expect(rows.every((r) => r.rothConvAmt === 0 || r.p1age === 55)).toBe(true);
  });
});

describe('projection wiring for the conversion tax cost (real bracket-based, not a flat rate)', () => {
  // Every other ordinary-income source zeroed so the year has no other income and the
  // conversion's own marginal tax cost is fully predictable by hand.
  const CLEAN: FireInputs = {
    ...BASE,
    p1RetireAge: 55, p2RetireAge: 55,
    p1Salary: 0, p2Salary: 0, p1Bonus: 0, p2Bonus: 0,
    p1SS: 0, p2SS: 0, pensions: [], p1BridgeIncome: 0,
    // Zeroed so the 5 retired years before the conversion window (55→60) don't draw down
    // p1Trad401kBalance and starve the fill-target solver's own maxConversion cap — the
    // fixed-amount mode doesn't consult that balance at all, so it wouldn't have caught this.
    // Healthcare too: its 401(k) draws would be ordinary income the conversion stacks on.
    annualSpend: 0, currentAnnualSpend: 0, p1HCCost: 0, p2HCCost: 0,
  };

  it('charges the true marginal bracket-stacked cost for a conversion that straddles a bracket boundary, not amt × a flat rate', () => {
    const I: FireInputs = { ...CLEAN, p1RothConvertAmt: 70000, p1RothConvertOn: 1 as const, p1RothConvertStartAge: 60, p1RothConvertEndAge: 61 };
    const row = calcProjection(I).find((r) => r.p1age === 60)!;
    expect(row.rothConvAmt).toBe(70000);
    // otherIncome is 0, so the conversion's own tax cost is exactly
    // calcFederalIncomeTax(70000) for this MFJ household — the same function the engine
    // itself now calls, asserted here to confirm the wiring, not re-derive the bracket math.
    const expected = calcFederalIncomeTax(70000, 'mfj', 1, I) - calcFederalIncomeTax(0, 'mfj', 1, I);
    expect(row.convTaxCost).toBeCloseTo(expected, 0);
    // Sanity: $70k genuinely straddles the 10%→12% bracket line — after the $32,200 std
    // deduction, AGI is $37,800, past the $24,800 first-bracket ceiling — so this is a real
    // two-bracket calculation, not a single flat rate applied to the whole amount. A flat
    // 10%, 12%, or 22% guess on the full $70k would all be wrong; the true blended cost sits
    // well below all three once the deduction and the cheaper first bracket are accounted for.
    expect(row.convTaxCost).not.toBeCloseTo(70000 * 0.22, 0);
    expect(row.convTaxCost).not.toBeCloseTo(70000 * 0.12, 0);
    expect(row.convTaxCost).not.toBeCloseTo(70000 * 0.10, 0);
    expect(row.convTaxCost).toBeGreaterThan(0);
    expect(row.convTaxCost).toBeLessThan(70000 * 0.10);
  });

  it('fixed-amount and fill-to-target modes agree on tax cost for an equivalent converted amount — one shared tax model, not two', () => {
    const fillTarget: FireInputs = { ...CLEAN, rothMode: 'fill' as const, rothConvertFillTarget: 70000, p1RothConvertOn: 1 as const, p1RothConvertStartAge: 60, p1RothConvertEndAge: 61 };
    const fillRow = calcProjection(fillTarget).find((r) => r.p1age === 60)!;
    const fixed: FireInputs = { ...CLEAN, p1RothConvertAmt: fillRow.rothConvAmt, p1RothConvertOn: 1 as const, p1RothConvertStartAge: 60, p1RothConvertEndAge: 61 };
    const fixedRow = calcProjection(fixed).find((r) => r.p1age === 60)!;
    expect(fixedRow.rothConvAmt).toBeCloseTo(fillRow.rothConvAmt, 2);
    // The meaningful claim: both modes now derive their tax cost from the same
    // calcFederalIncomeTax-based formula, not two independently-drifting models —
    // a regression guard against a future change reintroducing two formulas.
    expect(fillRow.convTaxCost).toBeCloseTo(fixedRow.convTaxCost, 0);
  });
});

describe('fill-to-target conversions size against the settled year, draws included', () => {
  // A retired couple, 60/58, spending $65k a year from a $2M 401(k) and nothing else: no salary,
  // no SS until 67, no other account. One conversion year, at P1 61 (row 1), so a twin with the
  // conversion off has the identical year-start state and shows the year's own draw income.
  const DRAWS: FireInputs = {
    ...BASE,
    p1Age: 60, p2Age: 58, p1BirthYear: 1966, p2BirthYear: 1968,
    p1RetireAge: 60, p2RetireAge: 58, p1Salary: 0, p2Salary: 0,
    p1SS: 31000, p2SS: 20000, p1SSAge: 67, p2SSAge: 67,
    p1Trad401kBalance: 2_000_000, p2Trad401kBalance: 0, p1RothIraBalance: 0, p2RothIraBalance: 0,
    p1TaxableBalance: 0, p2TaxableBalance: 0, p1HsaBalance: 0, p2HsaBalance: 0, p1CashBalance: 0, p2CashBalance: 0,
    annualSpend: 65000, currentAnnualSpend: 65000, taxableGainFraction: 0.4,
    acaStateExpanded: 1, acaHouseholdSize: 2,
    p1RothConvertOn: 1 as const, p1RothConvertStartAge: 61, p1RothConvertEndAge: 62,
  };
  const at61 = (I: FireInputs) => calcProjection(I).find((r) => r.p1age === 61)!;

  it('stops at the ACA 400% FPL cliff once the year\'s 401(k) draws are counted, keeping the subsidy', () => {
    const I: FireInputs = { ...DRAWS, benchmarkPremium: 22000, rothMode: 'fill' as const, rothConvertFillTarget: 137250 };
    const cliff = calcFPL(I) * 4;
    const twin = at61({ ...I, rothMode: 'fixed' as const, rothConvertFillTarget: 0 });
    const row = at61(I);
    // The draws alone put MAGI most of the way to the cliff, so the headroom is far smaller
    // than the full cliff the pre-draw base used to offer.
    expect(twin.acaMagi).toBeGreaterThan(cliff / 2);
    expect(row.rothConvAmt).toBeGreaterThan(0);
    expect(row.rothConvAmt).toBeLessThanOrEqual(cliff - twin.acaMagi);
    expect(row.acaMagi).toBeLessThanOrEqual(cliff);
    expect(row.acaMagi).toBeGreaterThan(cliff - 100);
    expect(row.acaSubsidy).toBeGreaterThan(0);
  });

  it('counts realized gains on taxable sales against the ACA cliff', () => {
    const I: FireInputs = { ...DRAWS, p1Trad401kBalance: 800_000, p1TaxableBalance: 1_200_000, benchmarkPremium: 22000, rothMode: 'fill' as const, rothConvertFillTarget: 137250 };
    const cliff = calcFPL(I) * 4;
    const twin = at61({ ...I, rothMode: 'fixed' as const, rothConvertFillTarget: 0 });
    const row = at61(I);
    expect(row.rothConvAmt).toBeGreaterThan(0);
    expect(row.rothConvAmt).toBeLessThanOrEqual(cliff - twin.acaMagi);
    expect(row.acaMagi).toBeLessThanOrEqual(cliff);
    expect(row.acaSubsidy).toBeGreaterThan(0);
  });

  it('with no ACA pricing, holds settled ordinary income at the target, the draws and the tax draw included', () => {
    const target = 137250;
    const I: FireInputs = { ...DRAWS, benchmarkPremium: 0, rothMode: 'fill' as const, rothConvertFillTarget: target };
    const twin = at61({ ...I, rothMode: 'fixed' as const, rothConvertFillTarget: 0 });
    const row = at61(I);
    // No taxable account, so all of IRMAA MAGI is ordinary income, and no SS before 67.
    expect(row.irmaaMagi).toBeLessThanOrEqual(target);
    expect(row.irmaaMagi).toBeGreaterThan(target - 100);
    // Less than the headroom over the no-conversion year: the conversion's own tax is drawn from
    // the 401(k) too, and that draw is income.
    expect(row.rothConvAmt).toBeLessThan(target - twin.irmaaMagi);
    expect(row.rothConvAmt).toBeGreaterThan(0.75 * (target - twin.irmaaMagi));
    expect(row.acaFplPct).toBeGreaterThan(4);
  });

  it('with no other income still fills to the target exactly', () => {
    const I: FireInputs = {
      ...DRAWS, annualSpend: 0, currentAnnualSpend: 0, p1HCCost: 0, p2HCCost: 0,
      p1TaxableBalance: 100_000, taxableGainFraction: 0, rothMode: 'fill' as const, rothConvertFillTarget: 70000,
    };
    const row = at61(I);
    expect(row.rothConvAmt).toBeCloseTo(70000, 0);
    expect(row.irmaaMagi).toBeCloseTo(70000, 0);
  });

  it('prices the conversion at its marginal cost on top of the year\'s draws (Roth Ladder tax)', () => {
    const I: FireInputs = { ...DRAWS, p1RothConvertAmt: 100000 };
    const twin = at61({ ...I, p1RothConvertAmt: 0 });
    const row = at61(I);
    const fedI = withAgedDeductions(I, 61, 59);
    const expected = calcFederalIncomeTax(twin.irmaaMagi + 100000, 'mfj', 1, fedI) - calcFederalIncomeTax(twin.irmaaMagi, 'mfj', 1, fedI);
    expect(row.rothConvAmt).toBe(100000);
    expect(row.convTaxCost).toBeCloseTo(expected, 0);
    expect(row.convTaxCost).toBeGreaterThan(calcFederalIncomeTax(100000, 'mfj', 1, fedI));
  });

  it('keeps filling the target every year of the window when Social Security covers most of spending', () => {
    const I: FireInputs = {
      ...DRAWS,
      p1Age: 68, p2Age: 66, p1BirthYear: 1958, p2BirthYear: 1960, p1RetireAge: 65, p2RetireAge: 63,
      p1SS: 31000, p2SS: 17400, annualSpend: 68000, currentAnnualSpend: 68000,
      rothMode: 'fill' as const, rothConvertFillTarget: 150000, p1RothConvertOn: 1 as const, p1RothConvertStartAge: 68, p1RothConvertEndAge: 74,
    };
    const rows = calcProjection(I).filter((r) => r.p1age >= 68 && r.p1age < 74);
    expect(rows).toHaveLength(6);
    for (const r of rows) {
      expect(r.rothConvAmt).toBeGreaterThan(20000);
      expect(r.irmaaMagi).toBeLessThanOrEqual(150000 + 1);
      expect(r.irmaaMagi).toBeGreaterThan(150000 - 200);
    }
  });
});

describe('the fill search finishes, so a small change in a balance moves a conversion by a small amount', () => {
  // Retired at 56 on taxable money and a 401(k), marketplace cover priced. Passing 400% FPL loses the subsidy, which makes
  // income jump: a search that creeps toward that jump runs out of trials thousands short, at an amount cents can flip.
  const CLIFF_PLAN: FireInputs = {
    ...BASE,
    p1Age: 56, p2Age: 56, p1BirthYear: 1970, p2BirthYear: 1970, p1RetireAge: 56, p2RetireAge: 56, p1Salary: 0, p2Salary: 0,
    p1Trad401kBalance: 1_500_000, p2Trad401kBalance: 0, p1RothIraBalance: 100_000, p2RothIraBalance: 0, p1TaxableBalance: 220_400, p2TaxableBalance: 0,
    p1CashBalance: 0, p2CashBalance: 0, p1HsaBalance: 0, p2HsaBalance: 0, annualSpend: 60_000, currentAnnualSpend: 60_000, taxableGainFraction: 0.4,
    benchmarkPremium: 22_000, acaStateExpanded: 1, acaHouseholdSize: 2, acaTaxFreeFirst: 0,
    rothMode: 'fill' as const, rothConvertFillTarget: 110_000, p1RothConvertOn: 1 as const, p1RothConvertStartAge: 57, p1RothConvertEndAge: 66,
  };
  const window = (I: FireInputs) => calcProjection(I).filter((r) => r.p1age >= 57 && r.p1age < 65);

  it('lands within $2 of the binding limit, and never over it, in every year that converts', () => {
    const cliff = calcFPL(CLIFF_PLAN) * 4;
    const years = window(CLIFF_PLAN).filter((r) => r.rothConvAmt > 0);
    expect(years.map((r) => r.p1age)).toEqual([57, 58, 59, 60, 61, 62, 63, 64]);
    for (const r of years) {
      const room = Math.min(cliff - r.acaMagi, 110_000 - r.irmaaMagi);
      expect(room, `age ${r.p1age}`).toBeGreaterThanOrEqual(-0.5);
      expect(room, `age ${r.p1age}`).toBeLessThan(2);
    }
  });

  it('sweeping the taxable balance by $5 at a time never moves a conversion by more than $20', () => {
    const at = (d: number) => window({ ...CLIFF_PLAN, p1TaxableBalance: CLIFF_PLAN.p1TaxableBalance + d });
    let before = at(-100);
    for (let d = -95; d <= 100; d += 5) {
      const after = at(d);
      after.forEach((r, i) => expect(Math.abs(r.rothConvAmt - before[i]!.rothConvAmt), `${d}, age ${r.p1age}`).toBeLessThanOrEqual(20));
      before = after;
    }
  });
});

describe('fill-to-target conversions and the first IRMAA tier', () => {
  // A retired couple, P1 56 and P2 54, living on a $6M 401(k) with no income: P1 converts from 57 to 66. Medicare prices
  // a year's surcharge from the MAGI two years earlier, so a conversion matters once P1 (the older) is 63.
  const TIER1 = BASE.irmaaMFJThresholds[0];
  const PLAN: FireInputs = {
    ...BASE,
    p1Age: 56, p2Age: 54, p1BirthYear: 1970, p2BirthYear: 1972, p1RetireAge: 56, p2RetireAge: 54, p1Salary: 0, p2Salary: 0,
    p1SS: 0, p2SS: 0, p1SSAge: 70, p2SSAge: 70, pensions: [], p1BridgeIncome: 0,
    p1Trad401kBalance: 6_000_000, p2Trad401kBalance: 0, p1RothIraBalance: 0, p2RothIraBalance: 0, p1TaxableBalance: 0, p2TaxableBalance: 0,
    p1HsaBalance: 0, p2HsaBalance: 0, p1CashBalance: 0, p2CashBalance: 0, annualSpend: 60_000, currentAnnualSpend: 60_000,
    returnAccum: 0, returnRetire: 0, inflation: 0, benchmarkPremium: 0,
    p1RothConvertOn: 1 as const, p1RothConvertStartAge: 57, p1RothConvertEndAge: 66, p1RothConvertAmt: 0, rothMode: 'fill' as const, rothConvertFillTarget: 300_000,
  };
  const atAge = (I: FireInputs, age: number) => calcProjection(I).find((r) => r.p1age === age)!;
  const capped = { ...PLAN, rothConvertIrmaaCap: 1 as const };

  it('is off by default: a large fill target converts through the tier', () => {
    expect(atAge(PLAN, 64).irmaaMagi).toBeGreaterThan(TIER1 + 50_000);
  });

  it('keeps income at the first tier in a year that will set a premium, landing within $100 of it', () => {
    for (const age of [63, 64, 65]) {
      const row = atAge(capped, age);
      expect(row.irmaaMagi, `age ${age}`).toBeLessThanOrEqual(TIER1 + 0.5);
      expect(row.irmaaMagi, `age ${age}`).toBeGreaterThan(TIER1 - 100);
      expect(row.rothConvAmt).toBeLessThan(atAge(PLAN, age).rothConvAmt);
    }
  });

  it('changes nothing before the older partner is 63, when a conversion cannot reach a premium', () => {
    for (const age of [57, 58, 59, 60, 61, 62]) expect(atAge(capped, age).rothConvAmt, `age ${age}`).toBe(atAge(PLAN, age).rothConvAmt);
  });

  it('uses the single tier for a single filer', () => {
    const single = { ...capped, filingStatus: 'single' as const, p2Enabled: 0 as const };
    const row = atAge(single, 64);
    expect(row.irmaaMagi).toBeLessThanOrEqual(BASE.irmaaSingleThresholds[0] + 0.5);
    expect(row.irmaaMagi).toBeGreaterThan(BASE.irmaaSingleThresholds[0] - 100);
  });

  it('never converts more than the same plan without the cap, and has no effect in fixed-amount mode', () => {
    const a = calcProjection(PLAN);
    const b = calcProjection(capped);
    for (let i = 0; i < a.length; i++) expect(b[i]!.rothConvAmt).toBeLessThanOrEqual(a[i]!.rothConvAmt + 0.01);
    const fixed = { ...PLAN, rothMode: 'fixed' as const, rothConvertFillTarget: 0, p1RothConvertAmt: 300_000 };
    expect(calcProjection({ ...fixed, rothConvertIrmaaCap: 1 })).toEqual(calcProjection(fixed));
  });

  it('converts nothing in a year the no-conversion income is already over the tier', () => {
    const rmdHeavy: FireInputs = { ...capped, annualSpend: 400_000, currentAnnualSpend: 400_000 };
    const row = atAge(rmdHeavy, 64);
    expect(calcProjection({ ...rmdHeavy, rothMode: 'fixed' as const, rothConvertFillTarget: 0 }).find((r) => r.p1age === 64)!.irmaaMagi).toBeGreaterThan(TIER1);
    expect(row.rothConvAmt).toBe(0);
  });

  it('an older plan without the field computes as it always did', () => {
    const legacy: Partial<FireInputs> = { ...PLAN };
    delete legacy.rothConvertIrmaaCap;
    expect(calcProjection(legacy as FireInputs)).toEqual(calcProjection(PLAN));
  });
});

describe('Mega Backdoor Roth contribution', () => {
  it('deposits into Roth when there is 415(c) headroom', () => {
    const I: FireInputs = { ...BASE, p1ContribRate: 0, p1Match: 0, p1MegaBackdoorContrib: 10000, irs415cLimit: 72000 };
    const withIt = calcProjection(I).find((r) => r.p1age === 41)!; // i=1, first mutation year
    const without = calcProjection({ ...I, p1MegaBackdoorContrib: 0 }).find((r) => r.p1age === 41)!;
    expect(withIt.p1MegaBackdoorAmt).toBe(10000);
    // Same-year growth applies to the deposit, same as every other contribution type.
    const delta = withIt.p1Roth - without.p1Roth;
    expect(delta).toBeGreaterThanOrEqual(10000);
    expect(delta).toBeLessThan(11000);
  });

  it('is capped by 415(c) headroom above elective deferral and match', () => {
    const I: FireInputs = {
      ...BASE,
      p1Salary: 500000, p1ContribRate: 1, p1Match: 0.06, // forces p1c401 to the elective-deferral ceiling; realistic 6% match
      p1MegaBackdoorContrib: 1_000_000, // absurdly high, forces the 415(c) cap to bind
      irs401kLimit: 24500, irs415cLimit: 72000,
    };
    const row = calcProjection(I).find((r) => r.p1age === 41)!;
    // Headroom = 72000 - 24500 - match; the match is 6% of pay up to the §401(a)(17) limit, not of $500k.
    expect(row.p1MegaBackdoorAmt).toBeGreaterThan(0);
    expect(row.p1MegaBackdoorAmt).toBeCloseTo(72000 - 24500 - 0.06 * Math.min(500000, I.irs401aSeventeenLimit || 0), -2);
  });

  it('contributes nothing once retired', () => {
    const I: FireInputs = { ...BASE, p1RetireAge: 41, p1MegaBackdoorContrib: 10000 };
    const row = calcProjection(I).find((r) => r.p1age === 45)!;
    expect(row.p1MegaBackdoorAmt).toBe(0);
  });

  it('exempts catch-up contributions from the 415(c) headroom calculation', () => {
    // At p1age 55 (catch-up eligible), a high contribution rate pushes p1c401 up to
    // eff401kLimit (base + catch-up = 32000), but only the 24500 base counts against
    // 415(c) — catch-up dollars are statutorily exempt.
    const I: FireInputs = {
      ...BASE,
      p1Salary: 300000, p1ContribRate: 1, p1Match: 0,
      p1MegaBackdoorContrib: 100000,
      irs401kLimit: 24500, irs401kCatchupLimit: 8000, irs415cLimit: 72000,
    };
    const row = calcProjection(I).find((r) => r.p1age === 55)!;
    // Expected headroom ~= 72000 - 24500 = 47500 (loosened for compounding/rounding).
    expect(row.p1MegaBackdoorAmt).toBeGreaterThan(40000);
    expect(row.p1MegaBackdoorAmt).toBeLessThan(55000);
  });

  it('never appears when p1MegaBackdoorContrib is 0 (default) — no behavior change', () => {
    const row = calcProjection(BASE).find((r) => r.p1age === 41)!;
    expect(row.p1MegaBackdoorAmt).toBe(0);
  });
});

describe('Roth conversions per person', () => {
  const COUPLE_C: FireInputs = {
    ...BASE, p2Enabled: 1, p1Age: 50, p2Age: 48, p1RetireAge: 50, p2RetireAge: 48, annualSpend: 40000, currentAnnualSpend: 40000,
    p1Trad401kBalance: 300_000, p2Trad401kBalance: 100_000, p1TaxableBalance: 600_000, p2TaxableBalance: 600_000,
  };
  const FIXED_BOTH: FireInputs = {
    ...COUPLE_C,
    p1RothConvertOn: 1 as const, p1RothConvertStartAge: 51, p1RothConvertEndAge: 54, p1RothConvertAmt: 30_000,
    p2RothConvertOn: 1 as const, p2RothConvertStartAge: 49, p2RothConvertEndAge: 52, p2RothConvertAmt: 20_000,
  };

  it('fixed mode converts each person\'s own amount in their own window', () => {
    const rows = calcProjection(FIXED_BOTH);
    const at = (p1age: number) => rows.find(r => r.p1age === p1age)!;
    expect(at(50).rothConvAmt).toBe(0);
    expect(at(51).rothConvAmt).toBe(50_000);
    expect(at(53).rothConvAmt).toBe(50_000);
    expect(at(54).rothConvAmt).toBe(0);
  });

  it('a person\'s switch off keeps their typed values but converts nothing', () => {
    const off = calcProjection({ ...FIXED_BOTH, p2RothConvertOn: 0 as const });
    expect(off.find(r => r.p1age === 51)!.rothConvAmt).toBe(30_000);
    expect(off.find(r => r.p1age === 53)!.rothConvAmt).toBe(30_000);
  });

  it('a solo plan ignores Person 2\'s conversions', () => {
    const solo = calcProjection({ ...FIXED_BOTH, p2Enabled: 0, filingStatus: 'single' });
    expect(solo.find(r => r.p1age === 51)!.rothConvAmt).toBe(30_000);
  });

  it('fill mode solves one household conversion and the larger pre-tax balance converts first', () => {
    const fill: FireInputs = { ...FIXED_BOTH, p1RothConvertStartAge: 50, p1RothConvertEndAge: 53, p2RothConvertStartAge: 48, p2RothConvertEndAge: 51, rothMode: 'fill' as const, rothConvertFillTarget: 60_000 };
    const row = calcProjection(fill).find(r => r.p1age === 50)!;
    expect(row.rothConvAmt).toBeGreaterThan(0);
    const before = calcProjection({ ...fill, rothMode: 'fixed' as const, p1RothConvertAmt: 0, p2RothConvertAmt: 0 }).find(r => r.p1age === 51)!;
    const after = calcProjection(fill).find(r => r.p1age === 51)!;
    // Person 1 holds the larger pre-tax balance, so the conversion comes out of theirs first.
    expect(after.p1k401).toBeLessThan(before.p1k401);
    if (row.rothConvAmt <= 300_000) expect(after.p2k401).toBeCloseTo(before.p2k401, -2);
  });

  it('allocateRothConversion splits a fill larger-balance-first and a fixed year by each person\'s own amount', () => {
    const active = [
      { person: 'p1' as const, balance: 300_000, amount: 30_000 },
      { person: 'p2' as const, balance: 100_000, amount: 20_000 },
    ];
    expect(allocateRothConversion(350_000, 'fill', active)).toEqual({ p1: 300_000, p2: 50_000 });
    expect(allocateRothConversion(50_000, 'fill', active)).toEqual({ p1: 50_000, p2: 0 });
    expect(allocateRothConversion(50_000, 'fixed', active)).toEqual({ p1: 30_000, p2: 20_000 });
    expect(allocateRothConversion(25_000, 'fixed', active).p1).toBeCloseTo(15_000, 6);
    expect(allocateRothConversion(0, 'fill', active)).toEqual({ p1: 0, p2: 0 });
  });

  it('the IRMAA cap still limits a two-converter fill', () => {
    const base: FireInputs = { ...FIXED_BOTH, p1Age: 62, p2Age: 62, p1RetireAge: 60, p2RetireAge: 60, p1RothConvertStartAge: 62, p1RothConvertEndAge: 66, p2RothConvertStartAge: 62, p2RothConvertEndAge: 66, rothMode: 'fill' as const, rothConvertFillTarget: 400_000, p1Trad401kBalance: 2_000_000, p2Trad401kBalance: 2_000_000, p1SS: 0, p2SS: 0 };
    const free = calcProjection(base).find(r => r.p1age === 63)!;
    const capped = calcProjection({ ...base, rothConvertIrmaaCap: 1 as const }).find(r => r.p1age === 63)!;
    expect(capped.rothConvAmt).toBeLessThan(free.rothConvAmt);
  });
});

describe('the same conversion from a 401(k) or a Traditional IRA', () => {
  const YEARLY = 40_000;
  const early = {
    ...BASE, p1Age: 60, p2Age: 58, p1RetireAge: 60, p2RetireAge: 58, p1SSAge: 70, p2SSAge: 70,
    p1ContribRate: 0, p2ContribRate: 0, p1Trad401kBalance: 0, p2Trad401kBalance: 0, p1TradIraBalance: 0, p1TaxableBalance: 900_000,
    p1RothConvertOn: 0, p2RothConvertOn: 0, rothMode: 'fixed', benchmarkPremium: 24_000, acaHouseholdSize: 2,
  } as FireInputs;
  const from401k = { ...early, p1Trad401kBalance: 700_000, p1RothConvertOn: 1, p1RothConvertStartAge: 60, p1RothConvertEndAge: 120, p1RothConvertAmt: YEARLY } as FireInputs;
  const fromIra = { ...early, p1TradIraBalance: 700_000, p1TradIraConvertAmt: YEARLY } as FireInputs;
  const a = calcProjection(from401k);
  const b = calcProjection(fromIra);

  it('gives the same income, tax, premium and balances in every year', () => {
    expect(a.filter(r => r.rothConvAmt > 0).length).toBeGreaterThan(5);
    a.forEach((r, i) => {
      const s = b[i]!;
      expect(s.rothConvAmt, `${r.year} ladder`).toBe(0);
      expect(s.iraConvTaxable ?? 0, `${r.year} converted`).toBeCloseTo(r.rothConvAmt, 0);
      // The split differs once pre-tax draws run (the ladder's cost stacks on them, the IRA's does not); the total does not.
      expect(Math.abs((s.iraConvTaxCost ?? 0) + s.ordinaryTax - r.convTaxCost - r.ordinaryTax), `${r.year} tax`).toBeLessThanOrEqual(2);
      for (const k of ['acaMagi', 'acaNetPremium', 'irmaaMagi', 'ssTax', 'ltcgTax', 'combined'] as const) {
        expect(Math.abs(s[k] - r[k]), `${r.year} ${k}`).toBeLessThanOrEqual(2);
      }
    });
  });

  it('counts the federal tax in every lifetime total and in the tax chart', () => {
    const iraTax = b.reduce((s, r) => s + (r.iraConvTaxCost ?? 0), 0);
    expect(iraTax).toBeGreaterThan(5_000);
    const near = (x: number, y: number) => expect(Math.abs(x - y)).toBeLessThanOrEqual(Math.max(50, y * 1e-3));
    near(strategyOutcome(b).lifetimeTaxes, strategyOutcome(a).lifetimeTaxes);
    near(summarizeProjection(fromIra).lifetimeTaxes, summarizeProjection(from401k).lifetimeTaxes);
    near(lifetimeTaxAndPremiums(b), lifetimeTaxAndPremiums(a));
    expect(taxChartSeries(retiredRows(b)).conversion.reduce((s, v) => s + v, 0)).toBeCloseTo(iraTax, 6);
  });

  it('shows as Roth conversions in the ACA income trace and the static estimate', () => {
    for (const [I, proj] of [[from401k, a], [fromIra, b]] as const) {
      const leaf = traceAcaMagi(I, proj).children!.find(n => n.label === 'Roth conversions');
      expect(leaf?.value).toBeCloseTo(YEARLY, 0);
      expect(acaHeadline(I, proj).first!.acaMagi).toBeGreaterThanOrEqual(YEARLY);
      expect(calcACASubsidy(I).magiComponents.rothConversions).toBe(YEARLY);
    }
  });

  it('counts only the pre-tax share of an IRA with basis, and no fixed amount in fill mode', () => {
    const half = { ...fromIra, p1TradIraBasis: 350_000 };
    expect(calcACASubsidy(half).magiComponents.rothConversions).toBe(YEARLY / 2);
    expect(calcProjection(half)[1]!.iraConvTaxable).toBeCloseTo(YEARLY / 2, 0);
    expect(calcACASubsidy({ ...from401k, rothMode: 'fill', rothConvertFillTarget: 90_000 }).magiComponents.rothConversions).toBe(0);
  });

  it('leaves the row without IRA conversion fields when none runs', () => {
    expect(a.some(r => 'iraConvTaxable' in r || 'iraConvTaxCost' in r)).toBe(false);
  });

  it('takes an IRA conversion off the room a fill has this year, so it stays under the ACA cliff', () => {
    const both = { ...fromIra, p1Trad401kBalance: 700_000, rothMode: 'fill', rothConvertFillTarget: 200_000, p1RothConvertOn: 1, p1RothConvertStartAge: 60, p1RothConvertEndAge: 66 } as FireInputs;
    const now = calcProjection(both)[0]!;
    expect(now.rothConvAmt).toBeGreaterThan(0);
    expect(now.acaMagi).toBeLessThanOrEqual(calcFPL(both) * 4 + 1);
  });
});
