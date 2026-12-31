import { describe, it, expect, beforeAll } from 'vitest';
import { MC_DEFAULT_ITERATIONS, MC_DEFAULT_SEED, BARISTA_FIRE_INCOME } from '../constants/financial.js';
import { coastFIRE, calcBridgeAdjustedFireTarget, planCoastFIRE } from './fire.js';
import { calcEffectiveTaxRate, withDerivedTaxRates } from './tax.js';
import { earliestOpenClaim } from './ss.js';
import { calcProjection } from './projection.js';
import { calcMonteCarlo, calcMonteCarloRate } from './montecarlo.js';
import {
  alignedRetirement, openRetireAges, retireAgeRates, calcScenarios, calcEarliestFIRE, calcEarliestFIREMC,
  calcSpectrumEarliestFIRE, calcSpectrumTier, earliestSearchHorizon,
} from './analysis.js';
import { calcSensitivity, calcSensitivityDriver, sensitivityBaseline, assembleSensitivity, applySensitivityDriver, SENSITIVITY_DRIVER_IDS } from './sensitivity.js';
import { retirementRow } from './fire.js';
import { getCompareWarning } from '../utils/planWarnings.js';
import { summarizeProjection } from '../tabs/Compare.js';
import { DEF, AVERAGE_COUPLE_PRESET } from '../state/defaults.js';
import { ssClaimSweepForPlan } from './ssSweep.js';
import { deriveAges } from '../state/store.js';
import type { FireInputs, ScenarioResult, SensitivityResult } from '../types/index.js';
import { BASE } from './__fixtures__/baseInputs.js';

// ── Scenario comparison ────────────────────────────────────────────────────
describe('calcScenarios — single-scenario outcome bundle (Compare tab)', () => {
  it('returns one result with the expected outcome fields for an empty override', () => {
    const [r] = calcScenarios(BASE, [{ label: 'A', overrides: {} }]);
    expect(r.label).toBe('A');
    expect(r.p1Age).toBe(BASE.p1RetireAge);
    expect(r.portfolio).toBeGreaterThan(0);
    expect(r.pctFunded).toBeGreaterThan(0);
    expect(typeof r.coastToday).toBe('boolean');
    expect(r.netDrawPreSS).toBeGreaterThan(0);
  });

  it('leaves a turned-off P2\'s leftover healthcare out of the pre-SS net draw', () => {
    const solo: FireInputs = { ...BASE, p2Enabled: 0, filingStatus: 'single', p1RetireAge: 60, p2RetireAge: 60, p2HCCost: 14400, p2MedicareCost: 2800 };
    const [out] = calcScenarios(solo, [{ label: 'solo', overrides: {} }]);
    expect(out.netDrawPreSS).toBe(Math.round(solo.annualSpend + solo.p1HCCost));
    const [couple] = calcScenarios({ ...solo, p2Enabled: 1, filingStatus: 'mfj' }, [{ label: 'couple', overrides: {} }]);
    expect(couple.netDrawPreSS).toBe(Math.round(solo.annualSpend + solo.p1HCCost + solo.p2HCCost));
  });

  it('measures % funded against that year\'s target before Social Security, the Dashboard\'s own', () => {
    const I: FireInputs = { ...BASE, healthcareInflationExcess: 0.02, p1Age: 40, p2Age: 40 };
    const [out] = calcScenarios(I, [{ label: 'now', overrides: {} }]);
    const proj = calcProjection(I);
    const retRow = retirementRow(proj, I.p1RetireAge);
    expect(out.pctFunded).toBe(retRow.pctFunded);
    expect(out.portfolio - out.surplusOverFire).toBe(retRow.fireTarget);
    const [moreSS] = calcScenarios({ ...I, p1SS: 60_000, p2SS: 40_000 }, [{ label: 'now', overrides: {} }]);
    expect(moreSS.pctFunded).toBe(out.pctFunded);
  });

  describe('coastToday uses the app-wide coast number', () => {
    const sample = deriveAges({ ...DEF, ...AVERAGE_COUPLE_PRESET });
    const withRetire = (I: FireInputs, retire: number): FireInputs => ({ ...I, p1RetireAge: retire, p2RetireAge: retire });
    const coastNumbers = (I: FireInputs, retire: number) => {
      const s = { ...withRetire(I, retire), effectiveTaxRate: calcEffectiveTaxRate(I) };
      const proj = calcProjection(s, s.p1RetireAge, s.p2RetireAge);
      return {
        s,
        proj,
        oldCoast: coastFIRE(s, retire, s.p1Age, calcBridgeAdjustedFireTarget(s).target),
        newCoast: planCoastFIRE(s, proj),
      };
    };
    // Balances move neither coast number (both targets ignore them), so topping the portfolio up
    // until today's balance sits halfway between the old (bridge) and new coast # at retire 62
    // builds the case where the two definitions disagree, without leaning on preset numbers.
    const at62 = coastNumbers(sample, 62);
    const heldToday = (at62.oldCoast + at62.newCoast) / 2;
    const straddle: FireInputs = {
      ...sample,
      p1Trad401kBalance: sample.p1Trad401kBalance + (heldToday - calcProjection(at62.s)[0].combined),
    };
    const I: FireInputs = { ...straddle, effectiveTaxRate: calcEffectiveTaxRate(straddle) };
    const scenario = (retire: number) => {
      const { s, proj } = coastNumbers(I, retire);
      const [out] = calcScenarios(I, [{ label: 'x', overrides: { p1RetireAge: retire, p2RetireAge: retire } }]);
      return { s, proj, out };
    };

    it('is the scenario\'s own projection against planCoastFIRE', () => {
      for (const retire of [57, 62, 67]) {
        const { s, proj, out } = scenario(retire);
        expect(out.coastToday).toBe(proj[0].combined >= planCoastFIRE(s, proj));
      }
    });

    it('differs from the old bridge-adjusted answer when today\'s balance sits between the two coast numbers', () => {
      const { proj, out } = scenario(62);
      const { oldCoast, newCoast } = coastNumbers(I, 62);
      expect(oldCoast).toBeLessThan(newCoast);
      expect(proj[0].combined).toBeGreaterThan(oldCoast);
      expect(proj[0].combined).toBeLessThan(newCoast);
      expect(out.coastToday).toBe(false);
    });

    it('gives an early retirement a larger coast number than a late one', () => {
      const early = scenario(57);
      const late = scenario(67);
      expect(planCoastFIRE(early.s, early.proj)).toBeGreaterThan(planCoastFIRE(late.s, late.proj));
      expect(early.proj[0].combined).toBeLessThan(planCoastFIRE(early.s, early.proj));
      expect(late.proj[0].combined).toBeGreaterThan(planCoastFIRE(late.s, late.proj));
      expect(early.out.coastToday).toBe(false);
      expect(late.out.coastToday).toBe(true);
    });

    it('measures the surplus against that scenario\'s own target at retirement', () => {
      const { s, proj, out } = scenario(62);
      expect(out.portfolio - out.surplusOverFire).toBeCloseTo(retirementRow(proj, s.p1RetireAge).fireTarget, 0);
    });
  });

  it('still returns outcomes for a single filer whose P2 retirement age was never set', () => {
    const solo: FireInputs = { ...BASE, p2Enabled: 0, filingStatus: 'single', p2RetireAge: 0, p2Age: 0 };
    const out = calcScenarios(solo, [{ label: 'solo', overrides: {} }]);
    expect(out).toHaveLength(1);
    expect(out[0]).not.toBeNull();
    expect(out[0].pctFunded).toBeGreaterThan(0);
  });

  it('a later retirement age funds more than an earlier one', () => {
    const early = calcScenarios({ ...BASE, p1RetireAge: 55, p2RetireAge: 55 }, [
      { label: 'early', overrides: {} },
    ])[0];
    const late = calcScenarios({ ...BASE, p1RetireAge: 62, p2RetireAge: 62 }, [
      { label: 'late', overrides: {} },
    ])[0];
    expect(late.portfolio).toBeGreaterThan(early.portfolio);
    expect(late.pctFunded).toBeGreaterThan(early.pctFunded);
  });

  it('measures an earlier retirement against its own target, higher while healthcare is bought before Medicare', () => {
    // BASE retires both partners at 60, on premiums before Medicare. At 68 both are on Medicare.
    const withBridge = calcScenarios(BASE, [{ label: 'bridge', overrides: {} }])[0];
    const noBridge = calcScenarios({ ...BASE, p1RetireAge: 68, p2RetireAge: 68 }, [
      { label: 'no-bridge', overrides: {} },
    ])[0];
    const impliedTargetWithBridge = withBridge.portfolio - withBridge.surplusOverFire;
    const impliedTargetNoBridge = noBridge.portfolio - noBridge.surplusOverFire;
    expect(impliedTargetWithBridge).toBeGreaterThan(impliedTargetNoBridge);
  });
});

describe('getCompareWarning', () => {
  const sideFor = (name: string, inputs: FireInputs): { name: string; outcome: ScenarioResult } => ({
    name,
    outcome: calcScenarios(inputs, [{ label: name, overrides: {} }])[0],
  });

  it('names the scenario that runs out before 90 when the other does not', () => {
    const noCash = { ...BASE, p1CashBalance: 0, p2CashBalance: 0 };
    const lean = sideFor('Lean early', { ...noCash, p1RetireAge: 45, p2RetireAge: 45, annualSpend: 400000 });
    const safe = sideFor('Safe late', { ...noCash, p1RetireAge: 66, p2RetireAge: 66, annualSpend: 40000 });
    expect(lean.outcome.portfolioAt90).toBeLessThanOrEqual(0);
    expect(safe.outcome.portfolioAt90).toBeGreaterThan(0);
    const w = getCompareWarning(lean, safe);
    expect(w?.message).toContain('Lean early has run out of money by age 90');
    expect(w?.message).toContain('Safe late still holds');
    expect(getCompareWarning(safe, lean)?.message).toBe(w?.message);
  });

  it('is silent when both scenarios outlast 90, or both run out', () => {
    expect(getCompareWarning(sideFor('A', BASE), sideFor('B', BASE))).toBeNull();
    const broke = { ...BASE, p1CashBalance: 0, p2CashBalance: 0, annualSpend: 400000 };
    expect(getCompareWarning(sideFor('A', broke), sideFor('B', broke))).toBeNull();
  });
});

describe('calcEarliestFIRE', () => {
  it('returns an age within the working horizon or null', () => {
    const earliest = calcEarliestFIRE(BASE);
    if (earliest !== null) {
      expect(earliest).toBeGreaterThanOrEqual(BASE.p1Age);
      expect(earliest).toBeLessThanOrEqual(BASE.p1LifeExp);
    }
  });

  const withCash = { ...BASE, p1CashBalance: 30000, p2CashBalance: 10000 };
  const noCash = { ...BASE, p1CashBalance: 0, p2CashBalance: 0 };

  it('counts cash as funding once the invested accounts run out, but a small reserve does not make an early retirement work', () => {
    const earliest = calcEarliestFIRE(withCash);
    expect(earliest).not.toBeNull();
    expect(earliest!).toBeGreaterThan(withCash.p1Age + 5);
    expect(earliest!).toBeLessThanOrEqual(calcEarliestFIRE(noCash)!);
  });

  it('returns an age whose own projection ends with money, cash included, and the year before does not', () => {
    const earliest = calcEarliestFIRE(withCash)!;
    const diff = withCash.p2Age - withCash.p1Age;
    const lasts = (retireAge: number) => {
      const proj = calcProjection(withCash, retireAge, retireAge + diff);
      return proj[proj.length - 1].combined > 0;
    };
    expect(lasts(earliest)).toBe(true);
    expect(lasts(earliest - 1)).toBe(false);
  });
});

describe('return model: the mode option on the earliest-age and sensitivity searches', () => {
  const N = 500;

  it('defaults to the normal model, so an omitted mode changes nothing', () => {
    expect(calcEarliestFIREMC(BASE, { n: N, mode: 'normal' })).toEqual(calcEarliestFIREMC(BASE, { n: N }));
    expect(sensitivityBaseline(BASE, 'successRate', 'normal')).toBe(sensitivityBaseline(BASE, 'successRate'));
  });

  it('runs the search on historical returns when asked, with every probe on that model', () => {
    const hist = calcEarliestFIREMC(BASE, { n: N, mode: 'historicalBlock' });
    expect(hist.age === null || hist.age >= (BASE.p1Age || 0)).toBe(true);
    if (hist.age !== null && hist.successRate !== null) {
      expect(hist.successRate).toBe(
        calcMonteCarloRate({ ...BASE, p1RetireAge: hist.age, p2RetireAge: hist.age + ((BASE.p2Age || 0) - (BASE.p1Age || 0)) }, N, MC_DEFAULT_SEED, 'historicalBlock'),
      );
    }
  });

  it('measures the sensitivity baseline on the chosen model', () => {
    expect(sensitivityBaseline(BASE, 'successRate', 'historicalBlock')).toBe(calcMonteCarloRate(BASE, MC_DEFAULT_ITERATIONS, MC_DEFAULT_SEED, 'historicalBlock'));
  });

  it('threads the mode through the spectrum tiers', () => {
    expect(calcSpectrumTier(BASE, 'lean', { n: N, mode: 'historicalBlock' })).toEqual(calcEarliestFIREMC({ ...BASE, annualSpend: BASE.annualSpend * 0.6 }, { n: N, mode: 'historicalBlock' }));
  });
});

describe('calcSpectrumEarliestFIRE', () => {
  const N = 500;
  const spectrum = calcSpectrumEarliestFIRE(BASE, { n: N });
  const ageOf = (r: { age: number | null }) => r.age ?? Infinity;

  it('runs the headline search at each tier\'s own spend, leaving healthcare unscaled', () => {
    expect(spectrum.lean).toEqual(calcEarliestFIREMC({ ...BASE, annualSpend: BASE.annualSpend * 0.6 }, { n: N }));
    expect(spectrum.chubby).toEqual(calcEarliestFIREMC({ ...BASE, annualSpend: BASE.annualSpend * 1.5 }, { n: N }));
    expect(spectrum.fat).toEqual(calcEarliestFIREMC({ ...BASE, annualSpend: BASE.annualSpend * 2 }, { n: N }));
    expect(spectrum.barista).toEqual(calcEarliestFIREMC({ ...BASE, annualSpend: BASE.annualSpend - BARISTA_FIRE_INCOME }, { n: N }));
  });

  it('calcSpectrumTier runs one tier on its own and matches the combined result', () => {
    for (const t of ['lean', 'barista', 'chubby', 'fat'] as const) {
      expect(calcSpectrumTier(BASE, t, { n: N })).toEqual(spectrum[t]);
    }
  });

  it('orders the tiers by spend around the headline age', () => {
    const headline = ageOf(calcEarliestFIREMC(BASE, { n: N }));
    expect(ageOf(spectrum.lean)).toBeLessThanOrEqual(ageOf(spectrum.barista));
    expect(ageOf(spectrum.barista)).toBeLessThanOrEqual(headline);
    expect(headline).toBeLessThanOrEqual(ageOf(spectrum.chubby));
    expect(ageOf(spectrum.chubby)).toBeLessThanOrEqual(ageOf(spectrum.fat));
  });

  it('scales spend phases with the tier, since a phase overrides annualSpend at the ages it covers', () => {
    const phased: FireInputs = { ...BASE, spendPhases: [{ label: 'All retirement', amount: BASE.annualSpend, startAge: 40, endAge: 100 }] };
    const r = calcSpectrumEarliestFIRE(phased, { n: N });
    const scaled = (m: number) => ({ ...phased, annualSpend: BASE.annualSpend * m, spendPhases: [{ label: 'All retirement', amount: BASE.annualSpend * m, startAge: 40, endAge: 100 }] });
    expect(r.lean).toEqual(calcEarliestFIREMC(scaled(0.6), { n: N }));
    expect(r.fat).toEqual(calcEarliestFIREMC(scaled(2), { n: N }));
    expect(ageOf(r.lean)).toBeLessThan(ageOf(r.fat));
  });

  it('never goes below zero spend when part-time income exceeds the spend', () => {
    const r = calcSpectrumEarliestFIRE({ ...BASE, annualSpend: BARISTA_FIRE_INCOME / 2 }, { n: N });
    expect(r.barista.age).toBe(calcEarliestFIREMC({ ...BASE, annualSpend: 0 }, { n: N }).age);
  });

  it('reports no age for a tier whose spend the plan can never carry', () => {
    expect(calcSpectrumEarliestFIRE({ ...BASE, annualSpend: 3_000_000 }, { n: N }).fat.age).toBeNull();
  });
});

describe('calcEarliestFIREMC', () => {
  it('plannedRate is the plan\'s own simulation whether or not it reuses a search probe', () => {
    const n = 500;
    const diff = BASE.p2Age - BASE.p1Age;
    const found = calcEarliestFIREMC(BASE, { n });
    expect(found.age).not.toBeNull();
    // Planned at the answer (same P2 alignment as the search): the reused probe.
    const atAnswer = { ...BASE, p1RetireAge: found.age!, p2RetireAge: found.age! + diff };
    const reused = calcEarliestFIREMC(atAnswer, { n });
    expect(reused.plannedRate).toBe(reused.successRate);
    expect(reused.plannedRate).toBe(calcMonteCarlo(atAnswer, n)!.successRate);
    // Planned with P2 at a different age than the search aligns them: a separate simulation.
    const offset = { ...BASE, p1RetireAge: found.age!, p2RetireAge: found.age! + diff + 3 };
    expect(calcEarliestFIREMC(offset, { n }).plannedRate).toBe(calcMonteCarlo(offset, n)!.successRate);
  });

  const N = 500;
  const successAt = (I: FireInputs, age: number, n = N) =>
    calcMonteCarlo({ ...I, p1RetireAge: age, p2RetireAge: age + (I.p2Age - I.p1Age) }, n)?.successRate ?? 0;

  it('is the first age whose Monte Carlo success clears the threshold, never earlier than the survival age', () => {
    const r = calcEarliestFIREMC(BASE, { n: N });
    expect(r.age).not.toBeNull();
    expect(r.age!).toBeGreaterThanOrEqual(calcEarliestFIRE(BASE)!);
    expect(successAt(BASE, r.age!)).toBeGreaterThanOrEqual(0.85);
    expect(successAt(BASE, r.age! - 1)).toBeLessThan(0.85);
    expect(r.successRate).toBe(successAt(BASE, r.age!));
    expect(r.rateBefore).toBe(successAt(BASE, r.age! - 1));
    expect(r.plannedRate).toBe(calcMonteCarlo(BASE, N)?.successRate);
    expect(r.iterations).toBe(N);
    expect(r.threshold).toBe(0.85);
  });

  it('runs no search once P1 has retired: the plan is judged as it stands, with P2 retiring as planned', () => {
    const retired = (over: Partial<FireInputs>): FireInputs => ({ ...BASE, p1RetireAge: BASE.p1Age - 1, p1Salary: 0, ...over });
    const ok = retired({ annualSpend: 10_000 });
    const okR = calcEarliestFIREMC(ok, { n: N });
    expect(okR).toEqual({ age: ok.p1Age, successRate: okR.plannedRate, rateBefore: null, plannedRate: calcMonteCarlo(ok, N)!.successRate, iterations: N, threshold: 0.85, retired: true });
    expect(okR.plannedRate!).toBeGreaterThanOrEqual(0.85);
    const short = retired({ annualSpend: 400_000 });
    const shortR = calcEarliestFIREMC(short, { n: N });
    expect(shortR).toMatchObject({ age: null, successRate: null, rateBefore: null, retired: true });
    expect(shortR.plannedRate).toBe(calcMonteCarlo(short, N)!.successRate);
    const p2Working = retired({ annualSpend: 400_000, p2Age: BASE.p1Age - 5, p2RetireAge: BASE.p1Age + 2 });
    expect(calcEarliestFIREMC(p2Working, { n: N }).plannedRate).toBe(calcMonteCarlo(p2Working, N)!.successRate);
    expect(calcSpectrumTier(short, 'lean', { n: N }).retired).toBe(true);
    expect(calcEarliestFIREMC(BASE, { n: N }).retired).toBeUndefined();
  });

  it('gives a retired plan with nothing to simulate no verdict, not 0%', () => {
    const zero = Object.fromEntries(Object.keys(BASE).filter(k => /Balance$/.test(k)).map(k => [k, 0]));
    const I: FireInputs = { ...BASE, ...zero, p1RetireAge: BASE.p1Age - 1, p1Salary: 0, p2Salary: 0 };
    expect(calcMonteCarlo(I, N)).toBeNull();
    expect(calcEarliestFIREMC(I, { n: N })).toMatchObject({ age: null, successRate: null, plannedRate: null, retired: true });
  });

  it('gives a plan whose money is gone by retirement 0%, not no result', () => {
    const zero = Object.fromEntries(Object.keys(BASE).filter(k => /Balance$/.test(k)).map(k => [k, 0]));
    const I: FireInputs = { ...BASE, ...zero, p1Salary: 0, p2Salary: 0 };
    expect(retirementRow(calcProjection(I), I.p1RetireAge).combined).toBe(0);
    expect(calcMonteCarlo(I, N)?.successRate).toBe(0);
    expect(calcEarliestFIREMC(I, { n: N }).plannedRate).toBe(0);
  });

  it('leaves a P2 who has already retired at their own age instead of putting them back to work', () => {
    const retired: FireInputs = { ...BASE, p2Age: BASE.p1Age + 3, p2RetireAge: BASE.p1Age + 1 };
    expect(alignedRetirement(retired, BASE.p1Age + 5)).toEqual({ p1RetireAge: BASE.p1Age + 5, p2RetireAge: BASE.p1Age + 1 });
    const working: FireInputs = { ...BASE, p2Age: BASE.p1Age + 3, p2RetireAge: BASE.p1Age + 10 };
    expect(alignedRetirement(working, BASE.p1Age + 5).p2RetireAge).toBe(BASE.p1Age + 8);
    expect(alignedRetirement({ ...retired, p2Enabled: 0 }, BASE.p1Age + 5).p2RetireAge).toBe(BASE.p1Age + 8);
    const r = calcEarliestFIREMC(retired, { n: N });
    expect(r.age).not.toBeNull();
    const at = (age: number) => calcMonteCarlo({ ...retired, p1RetireAge: age }, N)?.successRate ?? 0;
    expect(r.successRate).toBe(at(r.age!));
    expect(r.plannedRate).toBe(calcMonteCarlo(retired, N)?.successRate);
  });

  it('still finds an age when P2 is 10 years younger (the search never runs past the last projection row)', () => {
    const I: FireInputs = { ...BASE, p2Age: BASE.p1Age - 10, p2RetireAge: BASE.p1RetireAge - 10 };
    const r = calcEarliestFIREMC(I, { n: N });
    expect(r.age).not.toBeNull();
    expect(successAt(I, r.age!)).toBeGreaterThanOrEqual(0.85);
  });

  it('matches a linear scan from the survival age (bisection is valid on the shared seed)', () => {
    const r = calcEarliestFIREMC(BASE, { n: N });
    let age = calcEarliestFIRE(BASE)!;
    while (successAt(BASE, age) < 0.85) age++;
    expect(r.age).toBe(age);
  });

  it('moves later as the threshold rises and as a bequest target is added', () => {
    const lax = calcEarliestFIREMC(BASE, { n: N, threshold: 0.6 }).age!;
    const strict = calcEarliestFIREMC(BASE, { n: N, threshold: 0.95 }).age!;
    expect(strict).toBeGreaterThanOrEqual(lax);
    const bequest = calcEarliestFIREMC({ ...BASE, bequestTarget: 1_500_000 }, { n: N }).age;
    expect(bequest === null || bequest >= calcEarliestFIREMC(BASE, { n: N }).age!).toBe(true);
  });

  it('defaults to the same iteration count as calcMonteCarlo, so plannedRate equals Plan Success Rate', () => {
    const r = calcEarliestFIREMC(BASE);
    expect(r.iterations).toBe(MC_DEFAULT_ITERATIONS);
    expect(r.plannedRate).toBe(calcMonteCarlo(BASE)?.successRate);
  });

  it('plannedRate uses the plan\'s own staggered P2 retirement age, not the one aligned to P1', () => {
    const aligned = BASE.p1RetireAge + (BASE.p2Age - BASE.p1Age);
    const staggered = { ...BASE, p2RetireAge: aligned + 6 };
    const r = calcEarliestFIREMC(staggered, { n: N });
    expect(r.plannedRate).toBe(calcMonteCarlo(staggered, N)?.successRate);
    expect(r.plannedRate).not.toBe(successAt(staggered, staggered.p1RetireAge));
  });

  it('finds the first age that clears the bar for a household living on cash, at or after the survival age', () => {
    const cashRich: FireInputs = { ...BASE, p1CashBalance: 4_000_000, p1TaxableBalance: 0, p2TaxableBalance: 0, p1Trad401kBalance: 0, p2Trad401kBalance: 0 };
    const r = calcEarliestFIREMC(cashRich, { n: N });
    const survival = calcEarliestFIRE(cashRich)!;
    expect(survival).toBeLessThan(calcEarliestFIRE({ ...cashRich, p1CashBalance: 0 }) ?? Infinity);
    expect(r.age!).toBeGreaterThan(cashRich.p1Age);
    expect(r.age!).toBeGreaterThanOrEqual(survival);
    expect(successAt(cashRich, r.age!)).toBeGreaterThanOrEqual(0.85);
    expect(successAt(cashRich, r.age! - 1)).toBeLessThan(0.85);
  });

  it('spends cash once the invested accounts are empty, and a tax refund on a cash-paid year goes back to cash', () => {
    const cashRich: FireInputs = { ...BASE, p1CashBalance: 4_000_000, p1TaxableBalance: 0, p2TaxableBalance: 0, p1Trad401kBalance: 0, p2Trad401kBalance: 0, p1RetireAge: 45, p2RetireAge: 45 + BASE.p2Age - BASE.p1Age };
    const rows = calcProjection(cashRich);
    const dry = rows.findIndex(r => r.p1age > 45 && r.combined - r.p1Cash - r.p2Cash < 1);
    expect(dry).toBeGreaterThan(0);
    for (const r of rows.slice(dry)) {
      expect(r.unfunded ?? 0).toBeLessThanOrEqual(1);
      expect(r.combined - r.p1Cash - r.p2Cash, `age ${r.p1age}`).toBeLessThan(1);
    }
    expect(rows[rows.length - 1].p1Cash).toBeLessThan(rows[dry].p1Cash);
  });

  it('is deterministic for the same inputs and seed', () => {
    expect(calcEarliestFIREMC(BASE, { n: N })).toEqual(calcEarliestFIREMC(BASE, { n: N }));
  });

  it('returns no age when the threshold cannot be met or the plan never survives', () => {
    const unreachable = calcEarliestFIREMC(BASE, { n: N, threshold: 1.01 });
    expect(unreachable).toMatchObject({ age: null, successRate: null, rateBefore: null });
    expect(calcEarliestFIREMC({ ...BASE, annualSpend: 5_000_000 }, { n: N }).age).toBeNull();
  });

  it('ignores a stale partner life expectancy once partner 2 is turned off', () => {
    const solo = { ...BASE, p2Enabled: 0 as const, p2LifeExp: 110 };
    expect(calcEarliestFIREMC(solo, { n: N })).toEqual(calcEarliestFIREMC({ ...solo, p2LifeExp: solo.p1LifeExp }, { n: N }));
  });
});

describe('summarizeProjection (Compare tab metrics)', () => {
  it('reports a positive lifetime tax total for the funded base case', () => {
    const s = summarizeProjection(BASE);
    expect(s.lifetimeTaxes).toBeGreaterThan(0);
  });

  it('counts IRMAA under healthcare, not under lifetime taxes', () => {
    const proj = calcProjection(BASE);
    const s = summarizeProjection(BASE);
    const taxes = proj.reduce((t, r) => t + r.ordinaryTax + r.ltcgTax + r.ssTax + r.niit + r.convTaxCost + r.addlStateTax, 0);
    expect(s.lifetimeTaxes).toBeCloseTo(taxes, 6);
    expect(s.lifetimeHealthcare).toBeCloseTo(proj.reduce((t, r) => t + r.totalHC, 0), 6);
    expect(s.lifetimeHealthcare).toBeGreaterThanOrEqual(proj.reduce((t, r) => t + r.irmaaSurcharge, 0));
  });

  it('sums early-withdrawal penalties across the projection', () => {
    const proj = calcProjection(BASE);
    expect(summarizeProjection(BASE).earlyWithdrawalPenalties).toBeCloseTo(
      proj.reduce((t, r) => t + r.earlyWithdrawalPenalty, 0),
      6
    );
  });

  it('a higher state tax rate produces higher lifetime taxes', () => {
    const lowTax = summarizeProjection({ ...BASE, stateTaxRate: 0.0 }).lifetimeTaxes;
    const highTax = summarizeProjection({ ...BASE, stateTaxRate: 0.1 }).lifetimeTaxes;
    expect(highTax).toBeGreaterThan(lowTax);
  });

  it('derives a FIRE age within the projection window and matching yearsToFIRE', () => {
    const s = summarizeProjection(BASE);
    if (s.fireAge != null) {
      expect(s.fireAge).toBeGreaterThanOrEqual(BASE.p1Age);
      expect(s.yearsToFIRE).toBe(s.fireAge - BASE.p1Age);
    } else {
      expect(s.yearsToFIRE).toBeNull();
    }
  });

  it('a much higher spend pushes the FIRE age later (or never)', () => {
    const lean = summarizeProjection({ ...BASE, annualSpend: 60000 });
    const fat = summarizeProjection({ ...BASE, annualSpend: 200000 });
    if (lean.fireAge != null && fat.fireAge != null) {
      expect(fat.fireAge).toBeGreaterThanOrEqual(lean.fireAge);
    } else {
      // A high enough spend may never cross 100% in the window — that's a valid outcome.
      expect(fat.fireAge === null || lean.fireAge != null).toBe(true);
    }
  });
});

describe('earliestSearchHorizon', () => {
  it('is five years short of the longer life expectancy, ignoring a turned-off partner', () => {
    expect(earliestSearchHorizon({ ...BASE, p1LifeExp: 90, p2LifeExp: 90, p2Age: BASE.p1Age })).toBe(85);
    expect(earliestSearchHorizon({ ...BASE, p2Enabled: 0, p1LifeExp: 92, p2LifeExp: 99 })).toBe(87);
  });
});

describe('calcSensitivity (tornado)', () => {
  const D = withDerivedTaxRates(BASE);
  let success: SensitivityResult;
  let earliest: SensitivityResult;
  let portfolio: SensitivityResult;
  beforeAll(() => {
    success = calcSensitivity(D, 'successRate');
    earliest = calcSensitivity(D, 'earliestAge');
    portfolio = calcSensitivity(D, 'portfolio');
  }, 60000);
  const row = (r: SensitivityResult, id: string) => r.rows.find(x => x.id === id)!;

  it('uses the Dashboard\'s own numbers as its baseline', () => {
    expect(success.baseline).toBe(calcMonteCarloRate(D, MC_DEFAULT_ITERATIONS, MC_DEFAULT_SEED));
    expect(earliest.baseline).toBe(calcEarliestFIREMC(D).age);
    expect(portfolio.baseline).toBe(retirementRow(calcProjection(D, D.p1RetireAge, D.p2RetireAge), D.p1RetireAge).combined);
    expect(sensitivityBaseline(D, 'successRate')).toBe(success.baseline);
  });

  it('sorts rows by swing, widest first, and a swing is the gap between the two results', () => {
    for (const r of [success, earliest, portfolio]) {
      expect(r.rows.length).toBeGreaterThan(0);
      expect(r.rows.map(x => x.swing)).toEqual([...r.rows.map(x => x.swing)].sort((a, b) => b - a));
      for (const x of r.rows) expect(x.swing).toBe(Math.abs((x.up ?? r.horizonAge + 1) - (x.down ?? r.horizonAge + 1)));
    }
  });

  it('gives the same answer every time', () => {
    expect(calcSensitivity(D, 'portfolio')).toEqual(portfolio);
  });

  it('moves success the way the input would: more return, less spend, later retirement, shorter life, lower inflation', () => {
    expect(row(success, 'return').up!).toBeGreaterThanOrEqual(row(success, 'return').down!);
    expect(row(success, 'spend').down!).toBeGreaterThanOrEqual(row(success, 'spend').up!);
    expect(row(success, 'retireAge').up!).toBeGreaterThanOrEqual(row(success, 'retireAge').down!);
    expect(row(success, 'lifeExp').down!).toBeGreaterThanOrEqual(row(success, 'lifeExp').up!);
    expect(row(success, 'inflation').down!).toBeGreaterThanOrEqual(row(success, 'inflation').up!);
    expect(row(success, 'volatility').down!).toBeGreaterThanOrEqual(row(success, 'volatility').up!);
  });

  it('moves the earliest age the way the input would', () => {
    expect(row(earliest, 'return').up!).toBeLessThanOrEqual(row(earliest, 'return').down!);
    expect(row(earliest, 'spend').down!).toBeLessThanOrEqual(row(earliest, 'spend').up!);
  });

  it('leaves out what does not apply to a metric', () => {
    expect(earliest.notApplicable).toEqual(['Retirement age']);
    expect(portfolio.notApplicable).toEqual(['Return volatility', 'Life expectancy']);
    expect(success.notApplicable).toEqual([]);
    expect(earliest.rows.some(x => x.id === 'retireAge')).toBe(false);
  });

  it('lists an input that changes nothing instead of drawing it', () => {
    const noPay = calcSensitivity({ ...D, p1Salary: 0, p2Salary: 0 }, 'portfolio');
    expect(noPay.noEffect).toContain('Salary');
    expect(noPay.rows.some(x => x.id === 'salary')).toBe(false);
  });

  it('assembles the same result from per-driver runs as in one call', () => {
    const baseline = sensitivityBaseline(D, 'portfolio');
    const parts = [...SENSITIVITY_DRIVER_IDS].reverse().map(id => calcSensitivityDriver(D, 'portfolio', id, baseline));
    expect(assembleSensitivity(D, 'portfolio', baseline, parts)).toEqual(portfolio);
  });

  it('has nothing to say about success when there is nothing to simulate', () => {
    expect(calcSensitivityDriver(D, 'successRate', 'spend', null).status).toBe('notApplicable');
  });

  it('rejects an unknown driver', () => {
    expect(() => calcSensitivityDriver(D, 'portfolio', 'nope', 1)).toThrow('nope');
    expect(() => applySensitivityDriver(D, 'nope', 'up')).toThrow('nope');
  });

  it('survives a plan where no retirement age works', () => {
    const broke = withDerivedTaxRates({ ...BASE, annualSpend: 2_000_000 });
    const r = calcSensitivity(broke, 'earliestAge');
    expect(r.baseline).toBeNull();
    expect(r.rows.every(x => Number.isFinite(x.swing))).toBe(true);
  });

  describe('how each driver moves its inputs', () => {
    const up = (I: FireInputs, id: string) => applySensitivityDriver(I, id, 'up');
    const down = (I: FireInputs, id: string) => applySensitivityDriver(I, id, 'down');

    it('moves rates by a point and never below zero', () => {
      expect(up(BASE, 'inflation').inflation).toBeCloseTo(BASE.inflation + 0.01, 10);
      expect(down({ ...BASE, inflation: 0.004 }, 'inflation').inflation).toBe(0);
      expect(down({ ...BASE, healthcareInflationExcess: 0.005 }, 'healthcare').healthcareInflationExcess).toBe(0);
      expect(up(BASE, 'return').returnRetire).toBeCloseTo(BASE.returnRetire + 0.01, 10);
      expect(down({ ...BASE, returnStdDev: 0.02 }, 'volatility').returnStdDev).toBe(0);
    });

    it('scales spend phases with spend and salaries by ten percent', () => {
      const I = { ...BASE, annualSpend: 100000, spendPhases: [{ label: 'Late', amount: 50000, startAge: 75, endAge: 90 }] };
      expect(up(I, 'spend').annualSpend).toBe(110000);
      expect(up(I, 'spend').spendPhases[0].amount).toBeCloseTo(55000, 6);
      expect(down(BASE, 'salary').p1Salary).toBe(Math.round(BASE.p1Salary * 0.9));
      expect(up(BASE, 'salary').p2Salary).toBe(Math.round(BASE.p2Salary * 1.1));
    });

    it('keeps the claim age inside 62 to 70', () => {
      expect(up({ ...BASE, p1SSAge: 69, p2SSAge: 70 }, 'ssAge')).toMatchObject({ p1SSAge: 70, p2SSAge: 70 });
      expect(down({ ...BASE, p1SSAge: 63, p2SSAge: 62 }, 'ssAge')).toMatchObject({ p1SSAge: 62, p2SSAge: 62 });
      expect(down(BASE, 'ssAge')).toMatchObject({ p1SSAge: 65, p2SSAge: 65 });
    });

    it('does not touch a turned-off partner', () => {
      const solo: FireInputs = { ...BASE, p2Enabled: 0 };
      for (const id of ['retireAge', 'lifeExp', 'salary', 'ssAge']) {
        for (const side of ['down', 'up'] as const) {
          const out = applySensitivityDriver(solo, id, side);
          expect([out.p2RetireAge, out.p2LifeExp, out.p2Salary, out.p2SSAge]).toEqual([solo.p2RetireAge, solo.p2LifeExp, solo.p2Salary, solo.p2SSAge]);
        }
      }
    });

    it('moves retirement by two years but never to before today', () => {
      expect(up(BASE, 'retireAge')).toMatchObject({ p1RetireAge: BASE.p1RetireAge + 2, p2RetireAge: BASE.p2RetireAge + 2 });
      const soon = { ...BASE, p1Age: 59, p1RetireAge: 60, p2Age: 59, p2RetireAge: 60 };
      expect(down(soon, 'retireAge')).toMatchObject({ p1RetireAge: 59, p2RetireAge: 59 });
    });

    it('leaves a retired partner where they are, and skips what no longer applies', () => {
      const oneRetired = { ...BASE, p1Age: 66, p1RetireAge: 60, p1SSAge: 65 };
      expect(up(oneRetired, 'retireAge').p1RetireAge).toBe(60);
      expect(up(oneRetired, 'retireAge').p2RetireAge).toBe(oneRetired.p2RetireAge + 2);
      expect(up(oneRetired, 'ssAge').p1SSAge).toBe(65);

      const bothRetired = withDerivedTaxRates({ ...BASE, p1Age: 66, p1RetireAge: 60, p2Age: 66, p2RetireAge: 60, p1SSAge: 65, p2SSAge: 65 });
      for (const id of ['retireAge', 'salary', 'ssAge']) {
        expect(calcSensitivityDriver(bothRetired, 'portfolio', id, 1).status).toBe('notApplicable');
      }
    });

    it('moves life expectancy by five years, between five past retirement and 110', () => {
      expect(up(BASE, 'lifeExp')).toMatchObject({ p1LifeExp: BASE.p1LifeExp + 5, p2LifeExp: BASE.p2LifeExp + 5 });
      expect(up({ ...BASE, p1LifeExp: 108 }, 'lifeExp').p1LifeExp).toBe(110);
      expect(down({ ...BASE, p1LifeExp: 63, p1Age: 40, p1RetireAge: 60 }, 'lifeExp').p1LifeExp).toBe(63);
      expect(down({ ...BASE, p1LifeExp: 68, p1Age: 40, p1RetireAge: 60 }, 'lifeExp').p1LifeExp).toBe(65);
    });
  });
});

describe('no screen offers an age already past', () => {
  it('keeps retirement ages from today on, the planned age always, and none once retired', () => {
    expect(openRetireAges({ p1Age: 40, p1RetireAge: 60 }, [-5, 0, 5])).toEqual([55, 60, 65]);
    expect(openRetireAges({ p1Age: 57, p1RetireAge: 60 }, [-5, -2, 0, 2, 5])).toEqual([58, 60, 62, 65]);
    expect(openRetireAges({ p1Age: 60, p1RetireAge: 60 }, [-5, 0, 5])).toEqual([]);
    const near = { ...BASE, p1Age: 57, p1RetireAge: 60 } as FireInputs;
    expect(calcScenarios(near).map(r => r.p1Age)).toEqual([58, 60, 62, 65]);
  });

  const claimer = { ...BASE, p1SS: 30000, p1SSAge: 67, p1LifeExp: 90 } as FireInputs;

  it('starts the claim-age table at the next birthday once past 62, with breakevens against that row', () => {
    const rows = ssClaimSweepForPlan({ ...claimer, p1Age: 65, p1BirthYear: 1961 }, 'p1');
    expect(rows.map(r => r.age)).toEqual([65, 66, 67, 68, 69, 70]);
    expect(rows[0].breakeven).toBeNull();
    expect(rows[2].breakeven).toBe(Math.round((rows[2].annual * 67 - rows[0].annual * 65) / (rows[2].annual - rows[0].annual)));
    expect(ssClaimSweepForPlan({ ...claimer, p1Age: 50 }, 'p1')[0].age).toBe(62);
  });

  it('has nothing to suggest to someone collecting, past 70, or without a benefit or partner', () => {
    expect(earliestOpenClaim({ ...claimer, p1Age: 67 }, 'p1')).toBeNull();
    expect(ssClaimSweepForPlan({ ...claimer, p1Age: 72 }, 'p1')).toEqual([]);
    expect(earliestOpenClaim({ ...claimer, p1Age: 71, p1SSAge: 75 }, 'p1')).toBeNull();
    expect(earliestOpenClaim({ ...claimer, p1SS: 0 }, 'p1')).toBeNull();
    expect(earliestOpenClaim({ ...claimer, p2Enabled: 0, p2SS: 20000 }, 'p2')).toBeNull();
  });
});

describe('retireAgeRates — the What-If success column', () => {
  const couple: FireInputs = { ...BASE, p2Enabled: 1 };
  const N = 400;

  it.each(['normal', 'historicalBlock'] as const)('gives the plan\'s own age the headline rate (%s)', (mode) => {
    const headline = calcMonteCarlo(couple, N, MC_DEFAULT_SEED, mode)!.successRate;
    expect(retireAgeRates(couple, [couple.p1RetireAge], { n: N, mode })).toEqual([headline]);
  });

  it('moves only Person 1, and never does worse for a later age', () => {
    const ages = [couple.p1RetireAge - 5, couple.p1RetireAge, couple.p1RetireAge + 5];
    const rates = retireAgeRates(couple, ages, { n: N }) as number[];
    expect(rates[0]).toBe(calcMonteCarloRate({ ...couple, p1RetireAge: ages[0] }, N, MC_DEFAULT_SEED));
    expect(rates[1]).toBeGreaterThanOrEqual(rates[0]);
    expect(rates[2]).toBeGreaterThanOrEqual(rates[1]);
  });
});
