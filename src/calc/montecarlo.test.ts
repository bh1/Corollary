import { describe, it, expect } from 'vitest';
// Vite's `?raw` import (declared by the `vite/client` types referenced from
// src/vite-env.d.ts) reads the file as a plain string at build/test time — avoids adding
// a Node.js type-definitions dependency (the src/ program has no Node types) just to read one
// source file for a static string-presence check.
import useMonteCarloWorkerSource from '../hooks/useMonteCarloWorker.ts?raw';
import { MC_CHUNKS, MC_BOOTSTRAP_BLOCK_LENGTH } from '../constants/financial.js';
import { SHILLER_ANNUAL_REAL_RETURNS } from '../data/shillerAnnualRealReturns.js';
import { ALL_ACCOUNT_KINDS, balanceFieldKey } from './accounts.js';
import { calcProjection } from './projection.js';
import { calcMonteCarlo, calcMonteCarloRate, runMonteCarloChunk, mergeMonteCarlo, monteCarloRows } from './montecarlo.js';
import { guardrailBands, guardrailStep, splitDraw, flexedDraw, clampSpendMultiplier } from './spending.js';
import { calcScenarios, calcEarliestFIRE, calcEarliestFIREMC } from './analysis.js';
import { calcSensitivity } from './sensitivity.js';
import type { FireInputs } from '../types/index.js';
import { BASE } from './__fixtures__/baseInputs.js';

describe('useMonteCarloWorker dep list — static source coverage (tests2-4)', () => {
  it('depends on a full serialization of inputs rather than a hand-listed field array, so every ALL_ACCOUNT_KINDS balance field (and any future one) retriggers the simulation without a source edit', () => {
    // The dep array used to hand-list one `inputs.<field>` entry per account kind — a
    // pattern that silently missed fields when new account kinds shipped. Asserting
    // there's no such per-field list left, and that the effect instead keys off a
    // JSON.stringify of the whole inputs object, makes that omission class structurally
    // impossible rather than something to keep re-auditing per account kind.
    expect(useMonteCarloWorkerSource).toMatch(/JSON\.stringify\(inputs\)/);
    for (const kind of ALL_ACCOUNT_KINDS) {
      for (const person of ['p1', 'p2'] as const) {
        const key = balanceFieldKey(kind, person);
        if (!key) continue; // every current kind has a field — guard kept for a future array-valued kind
        expect(useMonteCarloWorkerSource.includes(`inputs.${key}`)).toBe(false);
      }
    }
  })
})

// ── Monte Carlo smoke test ────────────────────────────────────────────
describe('calcMonteCarlo', () => {
  it('simulates through the life-expectancy year, one row more than the years between retirement and it', () => {
    const I: FireInputs = { ...BASE, p2Enabled: 0, p1Age: 60, p1RetireAge: 60, p1LifeExp: 90 };
    const mc = calcMonteCarlo(I, 50)!;
    expect(mc.bands.p50.length).toBe(31);
  });

  it('treats a zero volatility as zero, not as the default: every path is the deterministic one', () => {
    const mc = calcMonteCarlo({ ...BASE, returnStdDev: 0 }, 50)!;
    expect(mc.bands.p10).toEqual(mc.bands.p90);
  });

  it('returns null when portfolio at retirement is 0', () => {
    // Zero balances AND retire immediately with zero contributions so no accumulation happens
    const I = {
      ...BASE,
      p1Trad401kBalance: 0,
      p1RothIraBalance: 0,
      p1TaxableBalance: 0,
      p1HsaBalance: 0,
      p1CashBalance: 0,
      p2Trad401kBalance: 0,
      p2RothIraBalance: 0,
      p2TaxableBalance: 0,
      p2HsaBalance: 0,
      p2CashBalance: 0,
      p1ContribRate: 0,
      p1Match: 0,
      p1RothContrib: 0,
      p1HSAEmployee: 0,
      p2ContribRate: 0,
      p2Match: 0,
      p2RothContrib: 0,
      p2HSAEmployee: 0,
      p1RetireAge: BASE.p1Age,
      p2RetireAge: BASE.p2Age,
    };
    expect(calcMonteCarlo(I)).toBeNull();
  });

  it('chunks run apart and merged equal calcMonteCarlo, in any run order', () => {
    for (const mode of ['normal', 'historicalBlock'] as const) {
      const order = [3, 1, 0, 2];
      const ran = order.map(c => runMonteCarloChunk(BASE, 203, 9, mode, c));
      const chunks = [0, 1, 2, 3].map(c => ran[order.indexOf(c)]);
      expect(mergeMonteCarlo(BASE, 203, mode, chunks)).toEqual(calcMonteCarlo(BASE, 203, 9, mode));
    }
  });

  it('each chunk returns every year sorted ascending', () => {
    const chunk = runMonteCarloChunk(BASE, 400, 9, 'normal', 2)!;
    for (const year of chunk.results) expect(Array.from(year)).toEqual(Array.from(year).sort((a, b) => a - b));
  });

  it('chunk path counts sum to N, including when N does not divide evenly', () => {
    for (const N of [1, 3, 4, 203, 1000]) {
      const counts = Array.from({ length: MC_CHUNKS }, (_, c) => runMonteCarloChunk(BASE, N, 9, 'normal', c)!.cutYears.length);
      expect(counts.reduce((a, b) => a + b, 0)).toBe(N);
    }
  });

  it('chunks draw from different streams, and the same seed repeats', () => {
    const a = runMonteCarloChunk(BASE, 400, 9, 'normal', 0)!;
    const b = runMonteCarloChunk(BASE, 400, 9, 'normal', 1)!;
    expect(a.results[1]).not.toEqual(b.results[1]);
    expect(runMonteCarloChunk(BASE, 400, 9, 'normal', 0)).toEqual(a);
  });

  it('works for an already-retired household', () => {
    const I = { ...BASE, p1RetireAge: BASE.p1Age - 1, p2RetireAge: BASE.p2Age - 1 };
    const merged = mergeMonteCarlo(I, 100, 'normal', Array.from({ length: MC_CHUNKS }, (_, c) => runMonteCarloChunk(I, 100, 9, 'normal', c)));
    expect(merged).toEqual(calcMonteCarlo(I, 100, 9));
    expect(merged!.rows).toEqual(monteCarloRows(I));
  });

  it('calcMonteCarloRate equals calcMonteCarlo().successRate in every mode and case', () => {
    const retired = { ...BASE, p1RetireAge: BASE.p1Age - 1, p2RetireAge: BASE.p2Age - 1 };
    const cases = [
      [BASE, 203, 9, 'normal'],
      [BASE, 203, 9, 'historicalBlock'],
      [{ ...BASE, bequestTarget: 500000 }, 400, 3, 'normal'],
      [retired, 100, 9, 'normal'],
    ] as const;
    for (const [I, N, seed, mode] of cases) {
      expect(calcMonteCarloRate(I, N, seed, mode)).toBe(calcMonteCarlo(I, N, seed, mode)!.successRate);
    }
  });

  it('calcMonteCarloRate is null where calcMonteCarlo is', () => {
    const I = { ...BASE, p1RetireAge: 200 };
    expect(calcMonteCarlo(I)).toBeNull();
    expect(calcMonteCarloRate(I)).toBeNull();
  });

  it('merged bands equal the percentiles of the fully sorted paths, for small and uneven N', () => {
    for (const N of [1, 2, 3, 5, 203]) {
      const chunks = Array.from({ length: MC_CHUNKS }, (_, c) => runMonteCarloChunk(BASE, N, 9, 'normal', c));
      const merged = mergeMonteCarlo(BASE, N, 'normal', chunks)!;
      const years = chunks[0]!.results.length;
      for (let i = 0; i < years; i++) {
        const all = chunks.flatMap(c => Array.from(c!.results[i])).sort((a, b) => a - b);
        const at = (p: number) => all[Math.min(Math.floor(N * p), N - 1)] || 0;
        expect([merged.bands.p10[i], merged.bands.p25[i], merged.bands.p50[i], merged.bands.p75[i], merged.bands.p90[i]])
          .toEqual([at(0.10), at(0.25), at(0.50), at(0.75), at(0.90)]);
      }
    }
  });

  it('a chunk set with a null chunk merges to null', () => {
    expect(mergeMonteCarlo(BASE, 100, 'normal', [null, null, null, null])).toBeNull();
  });

  it('successRate is between 0 and 1', () => {
    const result = calcMonteCarlo(BASE, 200)!;
    expect(result.successRate).toBeGreaterThanOrEqual(0);
    expect(result.successRate).toBeLessThanOrEqual(1);
  });

  it('well-funded plan has high success rate', () => {
    // BASE fixture is well funded; expect > 55% survival (tax drag from L1-L3 reduces from prior ~70%)
    const result = calcMonteCarlo(BASE, 500)!;
    expect(result.successRate).toBeGreaterThan(0.55);
  });

  it('a higher bequest target lowers the success rate, same paths', () => {
    const none   = calcMonteCarlo(BASE, 500, 42)!;
    const modest = calcMonteCarlo({ ...BASE, bequestTarget: 200000 }, 500, 42)!;
    const huge   = calcMonteCarlo({ ...BASE, bequestTarget: 100_000_000 }, 500, 42)!;
    expect(modest.successRate).toBeLessThanOrEqual(none.successRate);
    expect(huge.successRate).toBe(0);
  });

  it('bands are unaffected by bequestTarget — only the success threshold changes', () => {
    const none = calcMonteCarlo(BASE, 200, 7)!;
    const withTarget = calcMonteCarlo({ ...BASE, bequestTarget: 200000 }, 200, 7)!;
    expect(withTarget.bands.p50).toEqual(none.bands.p50);
  });

  it('returns p25/p50/p75 band arrays of equal length', () => {
    const result = calcMonteCarlo(BASE, 200)!;
    expect(result.bands.p25.length).toBe(result.bands.p50.length);
    expect(result.bands.p50.length).toBe(result.bands.p75.length);
  });

  it('p75 >= p50 >= p25 at every point', () => {
    const result = calcMonteCarlo(BASE, 200)!;
    for (let i = 0; i < result.bands.p50.length; i++) {
      expect(result.bands.p75[i]).toBeGreaterThanOrEqual(result.bands.p50[i]);
      expect(result.bands.p50[i]).toBeGreaterThanOrEqual(result.bands.p25[i]);
    }
  });

  it('is reproducible: the same plan run twice gives the same answer', () => {
    const a = calcMonteCarlo(BASE, 200)!;
    const b = calcMonteCarlo(BASE, 200)!;
    expect(b.successRate).toBe(a.successRate);
    expect(b.bands.p50).toEqual(a.bands.p50);
  });

  it('an explicit seed reproduces exactly', () => {
    const a = calcMonteCarlo(BASE, 200, 12345)!;
    const b = calcMonteCarlo(BASE, 200, 12345)!;
    expect(b.bands.p10).toEqual(a.bands.p10);
    expect(b.bands.p90).toEqual(a.bands.p90);
  });

  it('different seeds explore different paths', () => {
    const a = calcMonteCarlo(BASE, 200, 1)!;
    const b = calcMonteCarlo(BASE, 200, 999999)!;
    expect(b.bands.p50).not.toEqual(a.bands.p50);
  });

  it('two identical scenarios cannot differ by luck of the draw', () => {
    // The Compare tab runs a Monte Carlo per side; identical inputs must tie
    const left = calcMonteCarlo({ ...BASE }, 300)!;
    const right = calcMonteCarlo({ ...BASE }, 300)!;
    expect(right.successRate - left.successRate).toBe(0);
  });

  describe('historical block-bootstrap mode', () => {
    it('defaults to normal mode, echoed on the result', () => {
      const result = calcMonteCarlo(BASE, 50)!;
      expect(result.mode).toBe('normal');
    });

    it('echoes back historicalBlock when requested', () => {
      const result = calcMonteCarlo(BASE, 50, 42, 'historicalBlock')!;
      expect(result.mode).toBe('historicalBlock');
    });

    it('is reproducible with an explicit seed, same as normal mode', () => {
      const a = calcMonteCarlo(BASE, 200, 12345, 'historicalBlock')!;
      const b = calcMonteCarlo(BASE, 200, 12345, 'historicalBlock')!;
      expect(b.bands.p50).toEqual(a.bands.p50);
    });

    it('draws real contiguous historical blocks, not independent normal noise', () => {
      // Zero every draw so the portfolio purely compounds at the drawn growth rate each
      // year — with N=1, bands.p50 IS that single path, so year-over-year ratios can be
      // read back directly and checked against the real historical series.
      // Nobody else is working, saving or collecting Social Security, so no deposits or taxes move the balance either.
      const zeroSpend: FireInputs = {
        ...BASE,
        annualSpend: 0, p1HCCost: 0, p2HCCost: 0, p1MedicareCost: 0, p2MedicareCost: 0,
        bequestTarget: 0, p2Enabled: 0, p1SS: 0, p2SS: 0,
        // No cash, which earns nothing, and no pre-tax money, so no required distribution and no tax on one moves the balance either.
        p1CashBalance: 0,
        p1Trad401kBalance: 0, p1TradIraBalance: 0, p1457bBalance: 0, p1ContribRate: 0, p1Match: 0, p1457bContribRate: 0,
      };
      const result = calcMonteCarlo(zeroSpend, 1, 777, 'historicalBlock')!;
      // startVal is the pre-draw balance BEFORE the first simulated (and now, correctly,
      // randomized) year — prepending it recovers the very first block-drawn value as
      // series[1]/series[0], the same way every later year's own drawn value is recovered
      // from two consecutive bands.p50 entries.
      const series = [result.startVal, ...result.bands.p50];
      const impliedReturns: number[] = [];
      for (let i = 1; i < series.length; i++) {
        impliedReturns.push(series[i] / series[i - 1] - 1);
      }
      expect(impliedReturns.length).toBeGreaterThanOrEqual(MC_BOOTSTRAP_BLOCK_LENGTH);
      // Every implied return must be a real value from the historical series.
      for (const r of impliedReturns) {
        const hit = SHILLER_ANNUAL_REAL_RETURNS.some((h) => Math.abs(h - r) < 1e-6);
        expect(hit).toBe(true);
      }
      // The first MC_BOOTSTRAP_BLOCK_LENGTH years must be one real contiguous historical
      // block (consecutive entries in the series), not a scattered independent sample.
      const firstBlock = impliedReturns.slice(0, MC_BOOTSTRAP_BLOCK_LENGTH);
      const histLen = SHILLER_ANNUAL_REAL_RETURNS.length;
      const startIdx = SHILLER_ANNUAL_REAL_RETURNS.findIndex((h) => Math.abs(h - firstBlock[0]) < 1e-6);
      for (let k = 0; k < MC_BOOTSTRAP_BLOCK_LENGTH; k++) {
        expect(firstBlock[k]).toBeCloseTo(SHILLER_ANNUAL_REAL_RETURNS[(startIdx + k) % histLen], 6);
      }
    });

    it('produces a different distribution than normal mode at the same seed', () => {
      const normal     = calcMonteCarlo(BASE, 500, 42, 'normal')!;
      const historical = calcMonteCarlo(BASE, 500, 42, 'historicalBlock')!;
      expect(historical.bands.p50).not.toEqual(normal.bands.p50);
    });
  });

  it('does not return null for an already-retired household', () => {
    // retIdx used an exact age match, which an already-retired household's projection
    // (whose first row is already past p1RetireAge) never hits.
    const I: FireInputs = { ...BASE, p1Age: 65, p1RetireAge: 60, p2Age: 63, p2RetireAge: 60 };
    expect(calcMonteCarlo(I, 50)).not.toBeNull();
  });

  it("simulates each partner's own life expectancy, not a shared duration measured only from P1's retirement age", () => {
    const I: FireInputs = {
      ...BASE,
      p1Age: 30, p1RetireAge: 35, p1LifeExp: 90,
      p2Age: 25, p2RetireAge: 35, p2LifeExp: 90,
    };
    const result = calcMonteCarlo(I, 50)!;
    const oldLifeExp = Math.max(I.p1LifeExp || 90, I.p2LifeExp || 90);
    const oldRetDuration = Math.max(1, oldLifeExp - I.p1RetireAge);
    // P2 is 5 years younger, so reaching their own life expectancy takes 5 more years past
    // retirement than a duration measured solely off P1's age would allow for.
    expect(result.rows.length).toBeGreaterThan(oldRetDuration);
  });

  it('randomizes the first retirement year instead of fixing it at the deterministic average-return outcome', () => {
    const I: FireInputs = { ...BASE, p1RetireAge: BASE.p1Age + 1, p2RetireAge: BASE.p2Age + 1 };
    const result = calcMonteCarlo(I, 300, 42)!;
    expect(result.bands.p10[0]).toBeLessThan(result.bands.p90[0]);
  });
});

describe('guardrail spending rule', () => {
  const bands = { initialRate: 0.04, lower: 0.032, upper: 0.048 };

  it('holds spending inside the bands', () => {
    // 40k on a 1M portfolio = 4.0%, right at the initial rate
    const step = guardrailStep(40000, 1_000_000, bands);
    expect(step.signal).toBe('hold');
    expect(step.spend).toBe(40000);
    expect(step.factor).toBe(1);
  });

  it('cuts 10% when the rate runs above the ceiling', () => {
    // 40k on a 700k portfolio = 5.7%, above the 4.8% ceiling
    const step = guardrailStep(40000, 700_000, bands);
    expect(step.signal).toBe('cut');
    expect(step.spend).toBeCloseTo(36000, 2);
  });

  it('raises 10% when the rate falls below the floor', () => {
    // 40k on a 1.5M portfolio = 2.7%, below the 3.2% floor
    const step = guardrailStep(40000, 1_500_000, bands);
    expect(step.signal).toBe('raise');
    expect(step.spend).toBeCloseTo(44000, 2);
  });

  it('holds when the portfolio is gone rather than dividing by zero', () => {
    expect(guardrailStep(40000, 0, bands)).toEqual({ spend: 40000, factor: 1, signal: 'hold' });
  });

  it('never raises spending on a path that has already run out of money', () => {
    const I: FireInputs = { ...BASE, p2Enabled: 0, homeEnabled: 0, p1Age: 60, p1RetireAge: 60, p1SS: 0, p1LifeExp: 95, annualSpend: 160_000, returnStdDev: 0, spendRule: 'guytonKlinger' };
    const mc = calcMonteCarlo(I, 20, 42)!;
    expect(mc.flexSuccessRate).toBe(0);
    expect(mc.medianLifetimeSpend).toBeLessThan(160_000 * 36);
  });

  it('derives bands from the rate the plan actually starts at', () => {
    const b = guardrailBands(40000, 1_000_000, BASE);
    expect(b.initialRate).toBeCloseTo(0.04, 6);
    expect(b.lower).toBeCloseTo(0.04 * BASE.guardFloor, 6);
    expect(b.upper).toBeCloseTo(0.04 * BASE.guardCeiling, 6);
  });

  it('falls back to the SWR when there is no portfolio to divide by', () => {
    expect(guardrailBands(40000, 0, BASE).initialRate).toBe(BASE.swr);
  });

  it('identifies the lifestyle spend inside a draw', () => {
    const row = { netDraw: 100000, grossNeed: 120000, totalHC: 15000, annualHousingCost: 13000 };
    const split = splitDraw(row);
    expect(split.total).toBe(100000);
    expect(split.discretionary).toBe(92000); // 120k gross need less healthcare and housing
  });

  it('leaves the draw untouched at a multiple of 1', () => {
    const split = splitDraw({ netDraw: 100000, grossNeed: 120000, totalHC: 15000, annualHousingCost: 13000 });
    expect(flexedDraw(split, 1)).toBe(100000);
  });

  it('reduces the draw dollar for dollar with the spending cut', () => {
    const split = splitDraw({ netDraw: 100000, grossNeed: 120000, totalHC: 15000, annualHousingCost: 13000 });
    // A 10% cut to 92k of lifestyle spend is 9.2k less drawn
    expect(flexedDraw(split, 0.9)).toBeCloseTo(90800, 2);
  });

  it('cuts the draw by more than a proportional share when SS covers most of the need', () => {
    // Draw is only 20k but lifestyle spend is 92k — cutting spend 10% wipes out half the draw
    const split = splitDraw({ netDraw: 20000, grossNeed: 120000, totalHC: 15000, annualHousingCost: 13000 });
    expect(split.discretionary).toBeGreaterThan(split.total);
    expect(flexedDraw(split, 0.9)).toBeCloseTo(10800, 2);
  });

  it('keeps a $0 portfolio draw at $0 when guaranteed income covers the need', () => {
    expect(splitDraw({ netDraw: 0, grossNeed: 120000, totalHC: 15000, annualHousingCost: 13000 }).total).toBe(0);
  });

  it('Monte Carlo draws nothing in years Social Security fully covers', () => {
    const I: FireInputs = { ...BASE, p1RetireAge: 67, p2RetireAge: 67, p1SS: 200000, p2SS: 200000 };
    const rows = monteCarloRows(I)!;
    expect(rows.every((r) => r.netDraw === 0)).toBe(true);
    const mc = calcMonteCarlo(I, 200, 9)!;
    expect(mc.successRate).toBe(1);
    expect(mc.flexSuccessRate).toBe(1);
  });

  it('never drives the draw below zero', () => {
    const split = splitDraw({ netDraw: 20000, grossNeed: 200000, totalHC: 0, annualHousingCost: 0 });
    expect(flexedDraw(split, 0.75)).toBe(0);
  });

  it('raises the draw when the multiple is above 1', () => {
    const split = splitDraw({ netDraw: 100000, grossNeed: 120000, totalHC: 15000, annualHousingCost: 13000 });
    expect(flexedDraw(split, 1.1)).toBeCloseTo(109200, 2);
  });

  it('bounds cumulative adjustment in both directions', () => {
    expect(clampSpendMultiplier(0.9 ** 20)).toBe(0.75);
    expect(clampSpendMultiplier(1.1 ** 20)).toBe(1.5);
    expect(clampSpendMultiplier(1)).toBe(1);
  });
});

describe('calcMonteCarlo — flexible spending', () => {
  it('reports a guardrail success rate alongside the rigid one', () => {
    const mc = calcMonteCarlo(BASE, 300)!;
    expect(mc.flexSuccessRate).toBeGreaterThanOrEqual(0);
    expect(mc.flexSuccessRate).toBeLessThanOrEqual(1);
    expect(mc.medianCutYears).toBeGreaterThanOrEqual(0);
  });

  it('cutting-only flexibility can never make a plan less durable', () => {
    // A near-zero floor multiplier puts the lower band at ~0 so the raise rule never fires.
    // With only cuts, the flexible path always spends no more than the rigid one.
    const cutsOnly = calcMonteCarlo({ ...BASE, guardFloor: 1e-6 }, 500)!;
    expect(cutsOnly.flexSuccessRate).toBeGreaterThanOrEqual(cutsOnly.successRate);
  });

  it('raising spending on a lucky path can cost durability', () => {
    // Guyton-Klinger's prosperity rule trades survival for lifetime spending, so the
    // full rule is not monotonically protective the way cuts alone are.
    const strained = { ...BASE, annualSpend: 140000 };
    const full = calcMonteCarlo(strained, 800)!;
    const cutsOnly = calcMonteCarlo({ ...strained, guardFloor: 1e-6 }, 800)!;
    expect(full.flexSuccessRate).toBeLessThanOrEqual(cutsOnly.flexSuccessRate);
  });

  it('is reproducible in both rates', () => {
    const a = calcMonteCarlo(BASE, 300, 4242)!;
    const b = calcMonteCarlo(BASE, 300, 4242)!;
    expect(b.flexSuccessRate).toBe(a.flexSuccessRate);
    expect(b.medianCutYears).toBe(a.medianCutYears);
  });

  it('a fragile plan gets more out of cutting than a comfortable one', () => {
    const fragile = calcMonteCarlo({ ...BASE, p1RetireAge: 52, p2RetireAge: 52, guardFloor: 1e-6 }, 500)!;
    const comfortable = calcMonteCarlo({ ...BASE, annualSpend: 60000, guardFloor: 1e-6 }, 500)!;
    const fragileGain = fragile.flexSuccessRate - fragile.successRate;
    const comfortableGain = comfortable.flexSuccessRate - comfortable.successRate;
    expect(fragileGain).toBeGreaterThan(comfortableGain);
  });

  it('the spending floor stops a plan starving itself into success', () => {
    // Without the floor, compounding cuts drive spending toward zero and every plan
    // survives. A plan this fragile must stay fragile.
    const fragile = calcMonteCarlo({ ...BASE, p1RetireAge: 50, p2RetireAge: 50 }, 500)!;
    expect(fragile.successRate).toBeLessThan(0.5);
    expect(fragile.flexSuccessRate).toBeLessThan(0.85);
  });

  it('tighter guardrails cut more often than loose ones', () => {
    const tight = calcMonteCarlo({ ...BASE, guardCeiling: 1.05 }, 400)!;
    const loose = calcMonteCarlo({ ...BASE, guardCeiling: 2.0 }, 400)!;
    expect(tight.medianCutYears).toBeGreaterThan(loose.medianCutYears);
  });

  it('leaves the rigid rate and the percentile bands untouched', () => {
    // The bands chart plots the rigid path, so guardrails must not move it
    const a = calcMonteCarlo(BASE, 300, 77)!;
    const b = calcMonteCarlo({ ...BASE, guardCeiling: 3.0, guardFloor: 0.1 }, 300, 77)!;
    expect(b.successRate).toBe(a.successRate);
    expect(b.bands.p50).toEqual(a.bands.p50);
  });
});

describe('Monte Carlo replays the whole net flow of the projection', () => {
  const calm = (I: FireInputs): FireInputs => ({ ...I, returnStdDev: 1e-9 });

  it('with no volatility, reproduces the deterministic path including taxes and other draws', () => {
    const I = calm({ ...BASE, p2Enabled: 0, annualSpend: 110_000 });
    const proj = calcProjection(I);
    const mc = calcMonteCarlo(I, 20, 5)!;
    const last = mc.bands.p50[mc.bands.p50.length - 1];
    const deterministic = proj[proj.length - 1].combined;
    // Cash grows in the simulation but not in the projection, so allow a few percent either way.
    expect(Math.abs(last - deterministic)).toBeLessThan(Math.max(50_000, deterministic * 0.06));
  });

  it('is no more optimistic than a draw-only replay: taxes and penalties come out of the portfolio too', () => {
    const I = calm({ ...BASE, p2Enabled: 0, annualSpend: 110_000 });
    const rows = calcProjection(I).filter((r) => r.p1age >= I.p1RetireAge);
    const withTaxes = rows.reduce((t, r) => t - (r.mcFlow ?? 0), 0);
    const drawOnly = rows.reduce((t, r) => t + r.netDraw, 0);
    expect(withTaxes).toBeGreaterThan(drawOnly);
  });
});

describe('Monte Carlo growth follows the projection when retirements are staggered', () => {
  it('with no volatility, tracks the projection while one partner is still working', () => {
    const I: FireInputs = {
      ...BASE, returnStdDev: 1e-9, p1Age: 50, p2Age: 40, p1BirthYear: 1976, p2BirthYear: 1986,
      p1RetireAge: 55, p2RetireAge: 60, p1LifeExp: 90, p2LifeExp: 80, annualSpend: 90_000,
      p1Trad401kBalance: 1_500_000, p1TaxableBalance: 500_000,
    };
    const proj = calcProjection(I);
    const retIdx = proj.findIndex((r) => r.p1age >= I.p1RetireAge);
    const mc = calcMonteCarlo(I, 20, 5)!;
    const mid = proj.findIndex((r) => r.p1age === 59) - retIdx;
    expect(proj[retIdx + mid].bothRet).toBe(false);
    const deterministic = proj[retIdx + mid].combined;
    expect(Math.abs(mc.bands.p50[mid] - deterministic)).toBeLessThan(deterministic * 0.02);
  });
});

describe('Social Security benefit cut: Monte Carlo and the searches that wrap the projection', () => {
  const RETIRED: FireInputs = {
    ...BASE,
    p1Age: 62, p2Age: 62, p1BirthYear: 1964, p2BirthYear: 1964, p1RetireAge: 62, p2RetireAge: 62,
    p1Salary: 0, p2Salary: 0, p1Bonus: 0, p2Bonus: 0, p1SS: 31000, p2SS: 24000, p1SSAge: 67, p2SSAge: 67,
    p1Trad401kBalance: 600000, p2Trad401kBalance: 400000, p1RothIraBalance: 200000, p1TaxableBalance: 220000,
    p2TaxableBalance: 0, p1CashBalance: 0, annualSpend: 62000, currentAnnualSpend: 62000,
  };
  const N = 300;
  const SEED = 7;

  it('lowers the Monte Carlo success rate with a cut and leaves it identical when off', () => {
    const off = calcMonteCarloRate(RETIRED, N, SEED)!;
    expect(calcMonteCarloRate({ ...RETIRED, ssCutYear: 0, ssCutPayablePct: 0.5 }, N, SEED)).toBe(off);
    expect(calcMonteCarloRate({ ...RETIRED, ssCutYear: 2030, ssCutPayablePct: 1 }, N, SEED)).toBe(off);
    const cut = calcMonteCarloRate({ ...RETIRED, ssCutYear: 2030, ssCutPayablePct: 0.6 }, N, SEED)!;
    const gone = calcMonteCarloRate({ ...RETIRED, ssCutYear: 2030, ssCutPayablePct: 0 }, N, SEED)!;
    expect(off).toBeGreaterThan(0.85);
    expect(cut).toBeLessThan(off - 0.1);
    expect(gone).toBeLessThan(cut);
  });

  it('runs the earliest-FIRE searches, Compare outcomes and sensitivity without error when a cut is set', () => {
    const cutI: FireInputs = { ...BASE, ssCutYear: 2040, ssCutPayablePct: 0.79 };
    const plain = calcEarliestFIRE(BASE);
    const withCut = calcEarliestFIRE(cutI);
    expect(withCut === null || Number.isFinite(withCut)).toBe(true);
    if (plain !== null && withCut !== null) expect(withCut).toBeGreaterThanOrEqual(plain);
    const mc = calcEarliestFIREMC(cutI, { n: 50 });
    expect(mc.age === null || Number.isFinite(mc.age)).toBe(true);
    const [off, on] = calcScenarios(BASE, [{ label: 'off', overrides: {} }, { label: 'cut', overrides: { ssCutYear: 2040, ssCutPayablePct: 0.79 } }]);
    expect(on.pctFunded).toBeLessThanOrEqual(off.pctFunded);
    expect(calcSensitivity(cutI, 'successRate').rows.length).toBeGreaterThan(0);
  });
});

describe('Monte Carlo: a year the portfolio cannot cover fails the path', () => {
  // Single, retired at 60 on $50k, claiming a large benefit at 70: the pot runs dry in the bridge years and Social Security
  // refills it afterwards. With no volatility every path is the same, so the rate is all or nothing.
  const bridge = {
    ...BASE, p2Enabled: 0, filingStatus: 'single', p1Age: 60, p1BirthYear: (BASE.currentYear || 0) - 60, p1RetireAge: 60, p1Salary: 0,
    p1Trad401kBalance: 20000, p1RothIraBalance: 0, p1TaxableBalance: 30000, p1HsaBalance: 0, p1CashBalance: 0,
    p1SS: 90000, p1SSAge: 70, annualSpend: 40000, returnStdDev: 0,
  } as FireInputs

  it('counts a path that runs dry before a late claim as a failure even though it ends with money', () => {
    const mc = calcMonteCarlo(bridge, 400)!
    expect(mc.bands.p50[mc.bands.p50.length - 1]).toBeGreaterThan(100_000)
    expect(mc.bands.p50.some(v => v === 0)).toBe(true)
    expect(mc.successRate).toBe(0)
    expect(mc.flexSuccessRate).toBe(0)
    expect(calcMonteCarloRate(bridge, 400)).toBe(0)
  })

  it('still counts the same plan a success once the bridge is funded', () => {
    expect(calcMonteCarloRate({ ...bridge, p1TaxableBalance: 600000 }, 400)).toBe(1)
  })
})
