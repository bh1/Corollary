import { describe, it, expect } from 'vitest';
import { BASE } from './__fixtures__/baseInputs.js';
import { calcProjection } from './projection.js';
import { calcMonteCarlo, calcMonteCarloRate } from './montecarlo.js';
import { SHILLER_ANNUAL_REAL_RETURNS, SHILLER_START_YEAR } from '../data/shillerAnnualRealReturns.js';
import type { FireInputs } from '../types/index.js';

// A plan with nothing in it but a $1M pot and a fixed real draw: single, already retired at 65,
// life expectancy 95 (the already-retired Monte Carlo holds row 0 at today's balance and simulates
// rows 1–30, so exactly 30 draws), no salary, Social Security, healthcare or tax rates, and the
// whole pot in a seasoned Roth IRA whose basis covers every draw, so no year carries a tax or penalty.
// Each retirement row's draw is then exactly `annualSpend`, the same flat real withdrawal the
// Trinity study tested.
const POT = 1_000_000;
const PLAIN: FireInputs = {
  ...BASE,
  p2Enabled: 0, filingStatus: 'single',
  p1Age: 65, p1BirthYear: 1961, p1RetireAge: 65, p1LifeExp: 95,
  p2Age: 65, p2RetireAge: 65, p2LifeExp: 95,
  p1Salary: 0, p2Salary: 0,
  p1SS: 0, p2SS: 0, ssCutEnabled: 0,
  p1HCCost: 0, p2HCCost: 0, p1MedicareCost: 0, p2MedicareCost: 0,
  p1Trad401kBalance: 0, p1RothIraBalance: POT, p1TaxableBalance: 0, p1HsaBalance: 0, p1CashBalance: 0,
  p2Trad401kBalance: 0, p2RothIraBalance: 0, p2TaxableBalance: 0, p2HsaBalance: 0,
  p1RothFirstContributionYear: 1990, p1RothContribBasis: POT,
  p1ContribRate: 0, p1Match: 0, p1RothContrib: 0, p1HSAEmployee: 0,
  p2ContribRate: 0, p2Match: 0, p2RothContrib: 0, p2HSAEmployee: 0,
  effectiveTaxRate: 0, stateTaxRate: 0,
  annualSpend: 40_000, currentAnnualSpend: 40_000,
  returnAccum: 0.05, returnRetire: 0.05, inflation: 0.03, returnStdDev: 0.12,
};
const HORIZON = 30;
const atRate = (w: number, over: Partial<FireInputs> = {}): FireInputs => ({ ...PLAIN, annualSpend: w * POT, ...over });

// Trinity-style rolling windows straight from the bundled data, independent of the engine: every
// start year with 30 years of data, a pot of 1, a real draw of `w` at the start of each year, then
// that year's real S&P 500 return. A window succeeds when no draw exceeds the pot.
function rollingSuccess(w: number, firstStart = SHILLER_START_YEAR, lastEnd = Infinity): { rate: number; windows: number } {
  const R = SHILLER_ANNUAL_REAL_RETURNS;
  let ok = 0;
  let windows = 0;
  for (let s = firstStart - SHILLER_START_YEAR; s + HORIZON <= R.length && SHILLER_START_YEAR + s + HORIZON - 1 <= lastEnd; s++) {
    let pot = 1;
    let failed = false;
    for (let y = 0; y < HORIZON; y++) {
      if (w > pot + 1e-12) failed = true;
      pot = Math.max(0, (pot - w) * (1 + R[s + y]));
    }
    windows++;
    if (!failed && pot > 0) ok++;
  }
  return { rate: ok / windows, windows };
}

describe('the benchmark plan', () => {
  it('draws exactly annualSpend in each of the 30 simulated years', () => {
    const proj = calcProjection(PLAIN);
    expect(proj).toHaveLength(HORIZON + 1);
    for (const r of proj.slice(1)) expect(r.mcFlow).toBe(-40_000);
    for (const r of proj) expect(r.ordinaryTax).toBe(0);
  });
});

// A. Published research. The bundled series is the S&P 500 alone (Shiller's real total return,
// 1872–2025): no bonds. Historical mode therefore models a 100%-stock portfolio whatever the plan's
// allocation, so the comparison is against the literature's 100%-stock rows.
// - Cooley, Hubbard & Walz (1998), "Trinity study", Table 3, inflation-adjusted withdrawals, 30 years,
//   1926–1995 windows, 100% stocks: 3% 100%, 4% 95%, 5% 85%, 6% 68%. Their 2011 update (windows to
//   2009) reads 100% stocks 4% ≈ 98%, 5% ≈ 80%. 50/50 and 75/25 mixes come out a few points
//   either side of 100% stocks at 4% (95–100%) and lower at 5% (≈ 67–83%).
// - Bengen (1994): 4% inflation-adjusted lasted every 30-year period from 1926 for 50–75% stocks;
//   100% stocks is not his safe range, and four all-stock windows (1929, 1966, 1968, 1969 starts) fail at 4%.
// The engine does not replay history: it block-bootstraps 5-year blocks from random start years
// (circular), so a path can chain several bad blocks history never strung together. Its success
// rates sit at or below the rolling-window rates, most visibly where history never failed (3%).
describe('A. historical returns against published safe-withdrawal research', () => {
  const RATES = [0.03, 0.04, 0.05, 0.06] as const;
  const TRINITY_1998_ALL_STOCK: Record<(typeof RATES)[number], number> = { 0.03: 1.0, 0.04: 0.95, 0.05: 0.85, 0.06: 0.68 };
  const engine = Object.fromEntries(
    RATES.map(w => [w, calcMonteCarloRate(atRate(w), 10_000, undefined, 'historicalBlock')!]),
  ) as Record<(typeof RATES)[number], number>;

  it('rolling windows over Trinity’s 1926–1995 period reproduce its 100%-stock table within 4 points', () => {
    for (const w of RATES) {
      const { rate, windows } = rollingSuccess(w, 1926, 1995);
      expect(windows).toBe(41);
      expect(Math.abs(rate - TRINITY_1998_ALL_STOCK[w])).toBeLessThanOrEqual(0.04);
    }
  });

  it('rolling windows over the full 1872–2025 series: 3% never fails, 4% ≈ 97%, 5% ≈ 82%', () => {
    expect(rollingSuccess(0.03)).toEqual({ rate: 1, windows: 125 });
    expect(rollingSuccess(0.035).rate).toBe(1);
    expect(rollingSuccess(0.04).rate).toBeCloseTo(0.968, 3);
    expect(rollingSuccess(0.05).rate).toBeCloseTo(0.816, 3);
    expect(rollingSuccess(0.06).rate).toBeCloseTo(0.696, 3);
  });

  it('the engine’s historical mode lands in the literature’s bands', () => {
    expect(engine[0.03]).toBeGreaterThanOrEqual(0.96);
    expect(engine[0.04]).toBeGreaterThanOrEqual(0.89);
    expect(engine[0.04]).toBeLessThanOrEqual(0.98);
    expect(engine[0.05]).toBeGreaterThanOrEqual(0.75);
    expect(engine[0.05]).toBeLessThanOrEqual(0.88);
    expect(engine[0.06]).toBeGreaterThanOrEqual(0.62);
    expect(engine[0.06]).toBeLessThanOrEqual(0.76);
  });

  it('the engine is within 5 points of the rolling windows and never above them by more than sampling noise', () => {
    for (const w of RATES) {
      const roll = rollingSuccess(w).rate;
      expect(Math.abs(engine[w] - roll)).toBeLessThanOrEqual(0.05);
      expect(engine[w] - roll).toBeLessThanOrEqual(0.02);
    }
  });

  it('a higher withdrawal rate never raises the success rate (same seed, same draws)', () => {
    for (let i = 1; i < RATES.length; i++) expect(engine[RATES[i]]).toBeLessThan(engine[RATES[i - 1]]);
  });
});

// B. Statistical properties of the normal-mode simulation.
describe('B. Monte Carlo statistics (normal mode)', () => {
  const unfundedYears = (I: FireInputs) => calcProjection(I).filter(r => (r.unfunded ?? 0) > 0).length;

  describe('zero volatility collapses every path onto the deterministic projection', () => {
    const funded = atRate(0.04, { returnStdDev: 0 });
    const underfunded = atRate(0.06, { returnStdDev: 0 });

    it('the funded plan never runs short and succeeds on every path', () => {
      expect(unfundedYears(funded)).toBe(0);
      expect(calcMonteCarloRate(funded, 2_000, 1)).toBe(1);
      expect(calcMonteCarloRate(funded, 2_000, 99)).toBe(1);
    });

    it('the underfunded plan runs short and fails on every path', () => {
      expect(unfundedYears(underfunded)).toBeGreaterThan(0);
      expect(calcMonteCarloRate(underfunded, 2_000, 1)).toBe(0);
      expect(calcMonteCarloRate(underfunded, 2_000, 99)).toBe(0);
    });

    it('every band is the projection’s own balance, year by year', () => {
      const proj = calcProjection(funded);
      const mc = calcMonteCarlo(funded, 1_000, 3)!;
      expect(mc.bands.p50).toHaveLength(proj.length);
      proj.forEach((r, i) => {
        for (const b of [mc.bands.p10, mc.bands.p50, mc.bands.p90]) expect(Math.abs(b[i] - r.combined)).toBeLessThanOrEqual(1);
      });
    });
  });

  // A 3.5% draw on a 7% nominal (≈ 3.9% real) return with a 12% std dev lands near the app's 85% bar,
  // where the binomial standard error at 10,000 paths is √(p(1−p)/n) ≈ 0.36 points.
  const NEAR_BAR = atRate(0.035, { returnRetire: 0.07 });

  it('10,000-path success rates across five seeds stay within ±1.5 points of their mean', () => {
    const rates = [1, 2, 3, 4, 5].map(seed => calcMonteCarloRate(NEAR_BAR, 10_000, seed)!);
    const mean = rates.reduce((a, b) => a + b, 0) / rates.length;
    expect(mean).toBeGreaterThan(0.75);
    expect(mean).toBeLessThan(0.95);
    for (const r of rates) expect(Math.abs(r - mean)).toBeLessThanOrEqual(0.015);
  });

  it('the spread between seeds matches the binomial standard error', () => {
    const n = 2_000;
    const rates = Array.from({ length: 30 }, (_, k) => calcMonteCarloRate(NEAR_BAR, n, 1_000 + k)!);
    const mean = rates.reduce((a, b) => a + b, 0) / rates.length;
    const sd = Math.sqrt(rates.reduce((a, r) => a + (r - mean) ** 2, 0) / (rates.length - 1));
    const binomial = Math.sqrt((mean * (1 - mean)) / n);
    // 30 samples put the sample sd within about ±25% of the true sd at 95% confidence.
    expect(sd / binomial).toBeGreaterThan(0.6);
    expect(sd / binomial).toBeLessThan(1.4);
  });

  // With the mean return fixed, more volatility drags the typical compounded path down (the
  // geometric mean is about μ − σ²/2), so a plan the average path funds comfortably loses success as σ
  // rises. The converse holds for a plan the average path does not fund: there volatility is the
  // only way to succeed, and success rises from 0. Same seed throughout, so the paths share their z-draws.
  // The 3% plan's average path ends with about $550k of its $1M; the 6% plan's runs dry years before the end.
  it('more volatility lowers the success of a plan the average path funds', () => {
    const rates = [0, 0.05, 0.1, 0.15, 0.2, 0.25].map(std => calcMonteCarloRate(atRate(0.03, { returnStdDev: std }), 5_000, 11)!);
    expect(rates[0]).toBe(1);
    for (let i = 1; i < rates.length; i++) expect(rates[i]).toBeLessThanOrEqual(rates[i - 1] + 0.005);
    expect(rates[1]).toBeGreaterThan(0.95);
    expect(rates[rates.length - 1]).toBeLessThan(0.6);
  });

  it('…and raises it from 0 for a plan the average path does not fund', () => {
    const rates = [0, 0.1, 0.2].map(std => calcMonteCarloRate(atRate(0.06, { returnStdDev: std }), 5_000, 11)!);
    expect(rates[0]).toBe(0);
    expect(rates[1]).toBeGreaterThan(0);
    expect(rates[2]).toBeGreaterThan(rates[1]);
  });

  it('the median ending balance falls below the zero-volatility ending balance as volatility rises', () => {
    const end = (std: number) => {
      const mc = calcMonteCarlo(atRate(0.03, { returnStdDev: std }), 4_000, 5)!;
      return mc.bands.p50[mc.bands.p50.length - 1];
    };
    const flat = end(0);
    const low = end(0.05);
    const high = end(0.2);
    expect(flat).toBeGreaterThan(0);
    expect(Math.abs(low - flat) / flat).toBeLessThan(0.1);
    expect(high).toBeLessThan(low);
  });
});
