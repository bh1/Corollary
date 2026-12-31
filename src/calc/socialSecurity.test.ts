import { describe, it, expect } from 'vitest';
import { fireNum, calcBridgeAdjustedFireTarget, fireNumParts, needAfterSS } from './fire.js';
import { survivorScenario, survivorTrajectory, survivorPortfolioAt, survivorYear, pretaxShare } from './survivor.js';
import {
  calcFRA, calcSurvivorFRA, survivorBenefitFactor, survivorSSBenefit, survivorSSSchedule, survivorSSAt,
  optimalClaimRow, ownBenefitFactor, estimatePIA, spousalBenefitFactor, spousalSSBenefit, householdSSBenefits,
  claimedSSBenefit, fraFor, ssClaimSweep, ssCutFactor, ssSteadyCutFactor, earningsTestWithheld,
  earningsTestYear, fraYearAge, rescaleSSBenefit,
} from './ss.js';
import { calcProjection } from './projection.js';
import { calcMonteCarlo, calcMonteCarloRate } from './montecarlo.js';
import { applySensitivityDriver } from './sensitivity.js';
import type { FireInputs, ProjectionRow } from '../types/index.js';
import { BASE } from './__fixtures__/baseInputs.js';
import { NO_EARNINGS_TEST } from './__fixtures__/testHelpers.js';

describe('rescaleSSBenefit', () => {
  it('moves a benefit from one claiming age to another by the engine\'s own factors', () => {
    expect(rescaleSSBenefit(30_000, 67, 70, 67)).toBe(37_200);
    expect(rescaleSSBenefit(30_000, 67, 62, 67)).toBe(21_000);
    expect(rescaleSSBenefit(21_000, 62, 67, 67)).toBe(30_000);
    expect(rescaleSSBenefit(30_000, 64, 66, 66)).toBe(Math.round(30_000 / ownBenefitFactor(64, 66)));
  });

  it('leaves the benefit alone when it or either age is blank, and holds ages to 62–70', () => {
    expect(rescaleSSBenefit(0, 67, 70, 67)).toBe(0);
    expect(rescaleSSBenefit(30_000, 0, 70, 67)).toBe(30_000);
    expect(rescaleSSBenefit(30_000, 67, 0, 67)).toBe(30_000);
    expect(rescaleSSBenefit(30_000, 67, 85, 67)).toBe(37_200);
    expect(rescaleSSBenefit(30_000, 67, 6, 67)).toBe(21_000);
    expect(rescaleSSBenefit(30_000.5, 75, 70, 67)).toBe(30_000.5);
  });
});

describe('calcFRA', () => {
  it('is 65 for birth years at or before 1937', () => {
    expect(calcFRA(1935)).toBe(65);
    expect(calcFRA(1937)).toBe(65);
  });

  it('phases in monthly increments for 1938-1942', () => {
    expect(calcFRA(1938)).toBeCloseTo(65 + 2 / 12, 6);
    expect(calcFRA(1942)).toBeCloseTo(65 + 10 / 12, 6);
  });

  it('is 66 for birth years 1943-1954', () => {
    expect(calcFRA(1943)).toBe(66);
    expect(calcFRA(1954)).toBe(66);
  });

  it('phases in monthly increments for 1955-1959', () => {
    expect(calcFRA(1955)).toBeCloseTo(66 + 2 / 12, 6);
    expect(calcFRA(1959)).toBeCloseTo(66 + 10 / 12, 6);
  });

  it('is 67 for birth years 1960 and later', () => {
    expect(calcFRA(1960)).toBe(67);
    expect(calcFRA(1990)).toBe(67);
  });
});

describe('survivorBenefitFactor', () => {
  it('is 1.0 (full) at or after FRA', () => {
    expect(survivorBenefitFactor(67, 67)).toBe(1);
    expect(survivorBenefitFactor(70, 67)).toBe(1);
  });

  it('is the minimum factor (71.5%) at the earliest claiming age of 60', () => {
    expect(survivorBenefitFactor(60, 67)).toBeCloseTo(0.715, 6);
  });

  it('is the minimum factor even if claimed before 60', () => {
    expect(survivorBenefitFactor(55, 67)).toBeCloseTo(0.715, 6);
  });

  it('interpolates linearly between 60 and FRA', () => {
    // Halfway between 60 and 67 (63.5) should be halfway between 0.715 and 1.0
    const halfway = 0.715 + (1 - 0.715) / 2;
    expect(survivorBenefitFactor(63.5, 67)).toBeCloseTo(halfway, 6);
  });
});

describe('calcSurvivorFRA', () => {
  it('runs two birth years behind the worker table and reaches 67 only for 1962+ (20 CFR 404.409(b))', () => {
    expect(calcSurvivorFRA(1960)).toBeCloseTo(66 + 8 / 12, 9);
    expect(calcFRA(1960)).toBe(67);
    expect(calcSurvivorFRA(1961)).toBeCloseTo(66 + 10 / 12, 9);
    expect(calcSurvivorFRA(1962)).toBe(67);
    expect(calcSurvivorFRA(1950)).toBe(66);
  });
  it('never exceeds the worker FRA for the same birth year', () => {
    for (let y = 1930; y <= 1990; y++) expect(calcSurvivorFRA(y)).toBeLessThanOrEqual(calcFRA(y) + 1e-9);
  });
});

describe('survivor taxed as a single filer', () => {
  const I = { ...BASE, p2Enabled: 1 as const, stateTaxSelection: null, stateTaxRate: 0 };
  const flows = { spend: 80000, hc: 8000, ss: 30000, pension: 20000, survAge: 70, year: 2035, yearsFromToday: 9, pretaxShare: 1, medicare: true };

  it('reads the pre-tax share off the account balances', () => {
    const row = calcProjection({ ...BASE, p2Enabled: 1 })[0];
    const zero = { ...row, p1k401: 0, p1TradIra: 0, p1457b: 0, p1Solo401k: 0, p1SepIra: 0, p1SimpleIra: 0, p1Roth: 0, p1Taxable: 0, p1HSA: 0, p1Cash: 0, p2k401: 0, p2TradIra: 0, p2457b: 0, p2Solo401k: 0, p2SepIra: 0, p2SimpleIra: 0, p2Roth: 0, p2Taxable: 0, p2HSA: 0, p2Cash: 0 };
    expect(pretaxShare(undefined)).toBe(0);
    expect(pretaxShare(zero)).toBe(0);
    expect(pretaxShare({ ...zero, p1k401: 300, p2TradIra: 100, p1Roth: 400, p2Taxable: 200 })).toBeCloseTo(0.4, 12);
    expect(pretaxShare({ ...zero, p1Roth: 500 })).toBe(0);
    expect(pretaxShare({ ...zero, p1TradIra: 500 })).toBe(1);
  });

  it('solves the draw so that it pays the spending, healthcare, IRMAA and tax', () => {
    const y = survivorYear(I, flows);
    expect(y.draw).toBeCloseTo(Math.max(0, flows.spend + flows.hc + y.irmaa + y.tax - flows.ss - flows.pension), 1);
    expect(y.tax).toBeGreaterThan(0);
    expect(y.draw).toBeGreaterThan(flows.spend + flows.hc - flows.ss - flows.pension);
  });

  it('costs more to file single than to file jointly on the same income', () => {
    expect(survivorYear(I, flows).extra).toBeGreaterThan(0);
  });

  it('taxes nothing when income stays under the standard deduction', () => {
    const y = survivorYear(I, { ...flows, spend: 15000, hc: 0, ss: 0, pension: 5000, pretaxShare: 1 });
    expect(y.tax).toBe(0);
    expect(y.irmaa).toBe(0);
    expect(y.draw).toBeCloseTo(10000, 6);
    expect(y.extra).toBe(0);
  });

  it('taxes less when more of the portfolio is Roth, taxable or cash', () => {
    const allPretax = survivorYear(I, flows);
    const allRoth = survivorYear(I, { ...flows, pretaxShare: 0 });
    expect(allRoth.tax).toBeLessThan(allPretax.tax);
    expect(allRoth.draw).toBeLessThan(allPretax.draw);
  });

  it('charges IRMAA only on Medicare, at the single-filer tiers', () => {
    const rich = { ...flows, spend: 250000, pension: 40000 };
    const on = survivorYear(I, rich);
    expect(on.irmaa).toBeGreaterThan(0);
    expect(survivorYear(I, { ...rich, medicare: false, survAge: 60 }).irmaa).toBe(0);
  });

  it('adds the state\'s tax, from the flat rate when no state is picked', () => {
    const none = survivorYear(I, flows);
    const flat = survivorYear({ ...I, stateTaxRate: 0.05 }, flows);
    expect(flat.tax).toBeGreaterThan(none.tax);
  });

  it('raises the scenario\'s year-1 draw above the untaxed need and exposes the tax split', () => {
    const J = { ...I, p1RetireAge: 60 };
    const proj = calcProjection(J);
    const S = survivorScenario(J, proj, 'p1');
    expect(S.pretaxShare).toBeGreaterThan(0);
    expect(S.draw).toBeGreaterThanOrEqual(Math.max(0, S.spend + S.hc - S.ssYear1 - S.ownPension - S.inheritedPension));
    expect(S.tax).toBeGreaterThanOrEqual(0);
    expect(S.extraVsJoint).toBeGreaterThanOrEqual(0);
  });

  it('starts the trajectory at the retirement portfolio plus life insurance and lasts to the end of the projection', () => {
    const J = { ...I, p1RetireAge: 60, p1LifeInsEnabled: 1 as const, p1LifeInsuranceBenefit: 400000 };
    const proj = calcProjection(J);
    const retRow = proj.find(r => r.p1age === 60)!;
    const traj = survivorTrajectory(J, proj, 'p1');
    expect(traj[0]).toBeCloseTo(retRow.combined + 400000 / (1 + J.inflation) ** 20, 4);
    // P1 is 40 today and P2, 38, lives to 90: 52 more years, so P1's retirement at 60 leaves rows 20 to 52.
    expect(traj.length).toBe(33);
    expect(traj.every(v => v >= 0)).toBe(true);
    expect(survivorTrajectory(J, [], 'p1')).toEqual([]);
  });
});

describe('claim-age swing, claim sweep years, and the survivor\'s healthcare growth and horizon', () => {
  const swing = (I: FireInputs, side: 'down' | 'up') => applySensitivityDriver(I, 'ssAge', side);
  const lastBalance = (I: FireInputs) => calcProjection(I).slice(-1)[0].combined;

  it('the claim-age swing moves the benefit with the age', () => {
    // FRA 67 for both, claiming at 67, so the entered benefits are the PIAs. At 65: 24 × 5/9% off; at 69: 24 × 2/3% on.
    expect(swing(BASE, 'down')).toMatchObject({ p1SSAge: 65, p1SS: 24267, p2SSAge: 65, p2SS: 19067 });
    expect(swing(BASE, 'up')).toMatchObject({ p1SSAge: 69, p1SS: 32480, p2SSAge: 69, p2SS: 25520 });
  });

  it('delaying beats claiming early for someone who lives to 95', () => {
    const I: FireInputs = { ...BASE, p2Enabled: 0, filingStatus: 'single', p1LifeExp: 95, annualSpend: 60000 };
    expect(lastBalance(swing(I, 'up'))).toBeGreaterThan(lastBalance(I));
    expect(lastBalance(I)).toBeGreaterThan(lastBalance(swing(I, 'down')));
  });

  it('never swings a claim to an age already passed', () => {
    // At 66 the earliest claim left is 66: 12 months early, 12 × 5/9% off.
    const p1At66: FireInputs = { ...BASE, p1Age: 66, p1BirthYear: 1960, p1RetireAge: 66 };
    expect(swing(p1At66, 'down')).toMatchObject({ p1SSAge: 66, p1SS: 26133, p2SSAge: 65 });
    const p2At66: FireInputs = { ...BASE, p2Age: 66, p2BirthYear: 1960, p2RetireAge: 66 };
    expect(swing(p2At66, 'down')).toMatchObject({ p2SSAge: 66, p2SS: 20533, p1SSAge: 65 });
  });

  it('leaves the benefit alone where the claim age cannot move', () => {
    const claiming: FireInputs = { ...BASE, p1Age: 66, p1BirthYear: 1960, p1RetireAge: 60, p1SSAge: 65, p2Enabled: 0 };
    for (const side of ['down', 'up'] as const) {
      expect(swing(claiming, side)).toEqual(claiming);
    }
    const at70: FireInputs = { ...BASE, p1SSAge: 70 };
    expect(swing(at70, 'up')).toMatchObject({ p1SSAge: 70, p1SS: BASE.p1SS });
  });

  it('the claim sweep counts the year of life expectancy, as the projection pays it', () => {
    const solo: FireInputs = { ...BASE, p2Enabled: 0, filingStatus: 'single' };
    const at67 = ssClaimSweep(solo, 'p1').find((r) => r.age === 67)!;
    expect(at67.yearsCollecting).toBe(24); // 67..90
    expect(at67.lifetime).toBe(calcProjection(solo).reduce((sum, r) => sum + r.p1ss, 0));
    expect(ssClaimSweep({ ...solo, p1LifeExp: 62 }, 'p1').map((r) => r.yearsCollecting)).toEqual([1, 0, 0, 0, 0, 0, 0, 0, 0]);
  });

  it.each([
    // PIA multiples by hand: 79: 66 → .9333 × 14 = 13.07 beats 13.00 at 65 and 67. 80: 68 → 1.08 × 13 = 14.04 beats 14.00
    // at 67. 82: 69 → 1.16 × 14 = 16.24 beats 16.20 at 68. 84: 70 → 1.24 × 15 = 18.60 beats 18.56 at 69.
    [79, 66], [80, 68], [82, 69], [84, 70],
  ])('for a life expectancy of %i the best claim age is %i', (life, best) => {
    const I: FireInputs = { ...BASE, p2Enabled: 0, filingStatus: 'single', p1LifeExp: life };
    expect(optimalClaimRow(ssClaimSweep(I, 'p1'))!.age).toBe(best);
  });

  it.each(['p1', 'p2'] as const)('grows the survivor\'s healthcare like the projection when %s dies', (dies) => {
    const flat: FireInputs = { ...BASE, p1RetireAge: 60 };
    const growing: FireInputs = { ...flat, healthcareInflationExcess: 0.02 };
    const S = survivorScenario(growing, calcProjection(flat), dies);
    // The first full year after retiring at 60 is 21 years from now, before 65 for either survivor.
    expect(S.hc).toBeCloseTo(12000 * 1.02 ** 21, 6);
    expect(S.draw).toBeGreaterThan(survivorScenario(flat, calcProjection(flat), dies).draw);
    // The same couple's projection, so only the survivor's own costs differ.
    const slow = survivorTrajectory(flat, calcProjection(flat), dies);
    const fast = survivorTrajectory(growing, calcProjection(flat), dies);
    expect(fast[0]).toBe(slow[0]);
    expect(fast[5]).toBeLessThan(slow[5]);
  });

  it('reads the survivor\'s balance at a true 90 for a couple retiring at 50', () => {
    const I: FireInputs = { ...BASE, p1RetireAge: 50, p2RetireAge: 50, annualSpend: 40000 };
    const proj = calcProjection(I);
    const rows = proj.slice(10);
    for (const [dies, surv] of [['p1', 'p2'], ['p2', 'p1']] as const) {
      const traj = survivorTrajectory(I, proj, dies);
      expect(traj).toHaveLength(rows.length);
      const at90 = survivorPortfolioAt(rows, traj, surv, 90)!;
      expect(at90.age).toBe(90);
      expect(at90.portfolio).toBe(traj[surv === 'p1' ? 40 : 42]);
    }
  });

  it('reads the last year, at its real age, when the plan ends before 90, and the first year for someone already older', () => {
    const I: FireInputs = { ...BASE, p2Age: 40, p2BirthYear: 1986, p1LifeExp: 85, p2LifeExp: 85 };
    const proj = calcProjection(I);
    const traj = survivorTrajectory(I, proj, 'p1');
    expect(survivorPortfolioAt(proj.slice(20), traj, 'p2', 90)).toEqual({ age: 85, portfolio: traj[traj.length - 1] });
    expect(survivorPortfolioAt([{ ...proj[0], p2age: 92 }], [5], 'p2', 90)).toEqual({ age: 92, portfolio: 5 });
    expect(survivorPortfolioAt([], [], 'p2', 90)).toBeNull();
  });
});

describe('survivorSSBenefit', () => {
  it('widow(er)\'s limit: deceased claimed at 62 (FRA 67) → survivor at FRA gets 82.5% of PIA, not the reduced benefit; omitting `deceased` keeps the old behaviour', () => {
    expect(survivorSSBenefit(7000, 0, 67, 67, { claimAge: 62, fra: 67 })).toBeCloseTo(8250, 6);
    expect(survivorSSBenefit(7000, 0, 67, 67)).toBe(7000);
    expect(survivorSSBenefit(7000, 0, 67, 60, { claimAge: 62, fra: 67 })).toBeCloseTo(7150, 6);
    expect(survivorSSBenefit(30000, 0, 67, 67, { claimAge: 70, fra: 67 })).toBe(30000);
  });

  it('gives the full deceased benefit when the survivor claims at or after their FRA', () => {
    expect(survivorSSBenefit(30000, 15000, 67, 67)).toBe(30000);
  });

  it('reduces the deceased benefit when the survivor claims before their FRA', () => {
    // deceased = 30000, claimed at 62 with FRA 67: factor = 0.715 + 2/7*(0.285) ≈ 0.7964
    const result = survivorSSBenefit(30000, 10000, 67, 62);
    expect(result).toBeLessThan(30000);
    expect(result).toBeGreaterThan(30000 * 0.715);
  });

  it('never pays less than the survivor\'s own unreduced benefit', () => {
    // Survivor's own benefit (20000) already exceeds the reduced deceased benefit
    const result = survivorSSBenefit(15000, 20000, 67, 60);
    expect(result).toBe(20000);
  });

  it('is symmetric: whichever partner has the larger benefit becomes the "deceased" side', () => {
    const aDies = survivorSSBenefit(40000, 25000, 67, 67);
    const bDies = survivorSSBenefit(25000, 40000, 67, 67);
    expect(aDies).toBe(40000); // survivor's own (25000) is topped up to the larger (40000)
    expect(bDies).toBe(40000); // survivor's own (40000) already exceeds deceased's (25000)
  });
});

describe('ownBenefitFactor', () => {
  it('is 1.0 at FRA', () => {
    expect(ownBenefitFactor(67, 67)).toBe(1);
  });

  it('applies delayed credits past FRA, capped at 70', () => {
    const at70 = 1 + 36 * (2 / 3 / 100); // 3 years * 12 months * 2/3%/mo
    expect(ownBenefitFactor(70, 67)).toBeCloseTo(at70, 6);
    expect(ownBenefitFactor(72, 67)).toBeCloseTo(at70, 6); // no credit past 70
  });

  it('reduces for early claiming in two tiers', () => {
    // 62 vs FRA 67: 60 months early -> 36mo @ 5/9%/mo + 24mo @ 5/12%/mo
    const expected = 1 - (36 * (5 / 9 / 100) + 24 * (5 / 12 / 100));
    expect(ownBenefitFactor(62, 67)).toBeCloseTo(expected, 6);
  });
});

describe('estimatePIA', () => {
  it('returns the benefit unchanged when claimed exactly at FRA', () => {
    expect(estimatePIA(28000, 67, 67)).toBe(28000);
  });

  it('back-calculates a larger PIA from an early-claimed benefit', () => {
    expect(estimatePIA(20000, 62, 67)).toBeGreaterThan(20000);
  });

  it('inverts ownBenefitFactor exactly', () => {
    const claimAge = 64, fra = 67, pia = 30000;
    const atClaimAge = pia * ownBenefitFactor(claimAge, fra);
    expect(estimatePIA(atClaimAge, claimAge, fra)).toBeCloseTo(pia, 6);
  });
});

describe('a claiming age below 62', () => {
  const couple = (p1SSAge: number, p2SSAge = 67) => householdSSBenefits({ ...BASE, p1SS: 24000, p2SS: 6000, p1SSAge, p2SSAge });

  it('reads the benefit back as if it were claimed at 62, the earliest it can start', () => {
    expect(ownBenefitFactor(55, 67)).toBe(ownBenefitFactor(62, 67));
    expect(estimatePIA(24000, 55, 67)).toBe(estimatePIA(24000, 62, 67));
  });

  it("gives the partner the same spousal amount as 62 does, and the person's own top-up too", () => {
    expect(couple(55).p2.spousal).toBe(couple(62).p2.spousal);
    expect(spousalBenefitFactor(55, 67)).toBe(spousalBenefitFactor(62, 67));
  });

  it('leaves a blank age and 62 to 70 alone', () => {
    expect(estimatePIA(24000, 0, 67)).toBe(24000);
    for (let age = 62; age < 70; age++) expect(ownBenefitFactor(age + 1, 67)).toBeGreaterThan(ownBenefitFactor(age, 67));
  });
});

describe('spousalBenefitFactor', () => {
  it('is 1.0 at or after FRA — no delayed credit past FRA for a spousal benefit', () => {
    expect(spousalBenefitFactor(67, 67)).toBe(1);
    expect(spousalBenefitFactor(70, 67)).toBe(1);
  });

  it('reduces up to 25% at 36 months early', () => {
    expect(spousalBenefitFactor(64, 67)).toBeCloseTo(0.75, 6);
  });

  it('reduces further beyond 36 months early, at a shallower rate', () => {
    const expected = 1 - (0.25 + 24 * (5 / 12 / 100));
    expect(spousalBenefitFactor(62, 67)).toBeCloseTo(expected, 6);
  });
});

describe('spousalSSBenefit (excess method)', () => {
  it('tops the lower earner up to 50% of the higher earner\'s PIA when the spousal benefit starts at FRA', () => {
    expect(spousalSSBenefit(40000, 10000, 10000, 67, 67)).toBe(20000);
  });

  it('adds nothing where 50% of the higher PIA does not exceed the own PIA', () => {
    expect(spousalSSBenefit(20000, 15000, 15000, 67, 67)).toBe(15000);
  });

  it('reduces only the excess for a spousal benefit starting before FRA', () => {
    // own benefit = PIA (claimed at FRA), excess = 20000 - 5000 = 15000, factor at 64 = 0.75
    expect(spousalSSBenefit(40000, 5000, 5000, 67, 64)).toBeCloseTo(5000 + 15000 * 0.75, 6);
  });

  it('does not let delayed credits on the own record absorb the excess', () => {
    // own PIA 10000 claimed at 70 -> own benefit 12400. Excess is PIA-based: 20000 - 10000.
    // The old max(own, half) rule paid 20000; the excess method pays 12400 + 10000.
    expect(spousalSSBenefit(40000, 12400, 10000, 67, 70)).toBeCloseTo(22400, 6);
  });

  it('does not let an early-reduced own benefit inflate the excess', () => {
    // own PIA 10000 claimed at 62 -> own benefit 7000; excess stays 10000, factor at 62 = 0.7
    const own62 = 10000 * ownBenefitFactor(62, 67);
    expect(spousalSSBenefit(40000, own62, 10000, 67, 62)).toBeCloseTo(own62 + 10000 * spousalBenefitFactor(62, 67), 6);
  });

  it('pays only the reduced half-PIA to a spouse with no record of their own', () => {
    expect(spousalSSBenefit(40000, 0, 0, 67, 67)).toBe(20000);
  });
});

describe('householdSSBenefits', () => {
  it('leaves both benefits unchanged when neither needs a spousal top-up', () => {
    // BASE: p1SS 28000, p2SS 22000, both claim at FRA 67 — PIA equals the entered benefit.
    // 50% of either PIA (14000 / 11000) is below the other partner's own benefit.
    const result = householdSSBenefits(BASE);
    expect(result.p1).toEqual({ own: 28000, spousal: 28000 });
    expect(result.p2).toEqual({ own: 22000, spousal: 22000 });
  });

  it('tops up the lower earner when 50% of the higher earner\'s PIA exceeds their own benefit', () => {
    const result = householdSSBenefits({ ...BASE, p1SS: 40000, p2SS: 5000 });
    expect(result.p1).toEqual({ own: 40000, spousal: 40000 }); // higher earner: unaffected
    expect(result.p2.own).toBe(5000);
    expect(result.p2.spousal).toBe(20000); // topped up to 50% of p1's PIA (40000 at FRA)
  });

  it('keeps the full excess for a lower earner who delays to 70, instead of letting delayed credits absorb it', () => {
    const p2Own70 = 5000 * ownBenefitFactor(70, 67);
    const result = householdSSBenefits({ ...BASE, p1SS: 40000, p2SS: p2Own70, p2SSAge: 70 });
    expect(result.p2.own).toBeCloseTo(p2Own70, 6);
    // excess = 20000 - 5000 = 15000, no reduction: the spousal benefit starts at 70 >= FRA 67
    expect(result.p2.spousal).toBeCloseTo(p2Own70 + 15000, 6);
  });

  it('evaluates the spousal reduction at the age the higher earner files, not the lower earner\'s own claiming age', () => {
    // p2 (38) claims own at 62, but p1 (40) does not file until 67 — when p2 is 65. The
    // spousal entitlement starts then, so the reduction is the 24-month one (age 65), not the 60-month one (age 62).
    const p2Own62 = 5000 * ownBenefitFactor(62, 67);
    const I = { ...BASE, p1SS: 40000, p1SSAge: 67, p2SS: p2Own62, p2SSAge: 62 };
    const result = householdSSBenefits(I);
    const startAge = I.p2Age + (I.p1SSAge - I.p1Age);
    expect(startAge).toBe(65);
    expect(result.p2.spousal).toBeCloseTo(p2Own62 + 15000 * spousalBenefitFactor(65, 67), 6);
    expect(result.p2.spousal).toBeGreaterThan(p2Own62 + 15000 * spousalBenefitFactor(62, 67));
  });

  it('uses the lower earner\'s own claiming age when it is the later filing', () => {
    // p1 files at 62 (p2 is 60 then); p2 files at 66 -> spousal starts at p2's own 66.
    const p2Own66 = 5000 * ownBenefitFactor(66, 67);
    const I = { ...BASE, p1SS: 40000 * ownBenefitFactor(62, 67), p1SSAge: 62, p2SS: p2Own66, p2SSAge: 66 };
    const p1PIA = 40000;
    const expectedExcess = Math.max(0, p1PIA * 0.5 - 5000);
    expect(householdSSBenefits(I).p2.spousal).toBeCloseTo(p2Own66 + expectedExcess * spousalBenefitFactor(66, 67), 6);
  });

  it('falls back to the own claiming age when a current age is unknown', () => {
    const p2Own62 = 5000 * ownBenefitFactor(62, 67);
    const I = { ...BASE, p1SS: 40000, p2SS: p2Own62, p2SSAge: 62, p2Age: 0 };
    expect(householdSSBenefits(I).p2.spousal).toBeCloseTo(p2Own62 + 15000 * spousalBenefitFactor(62, 67), 6);
  });

  it('gives p1 their own benefit and no spousal calc when p2 is disabled', () => {
    const result = householdSSBenefits({ ...BASE, p2Enabled: 0 as const });
    expect(result.p1).toEqual({ own: BASE.p1SS, spousal: BASE.p1SS });
    expect(result.p2).toEqual({ own: 0, spousal: 0 });
  });
});

describe('fraFor', () => {
  it('prefers the stored birth year', () => {
    expect(fraFor({ ...BASE, p1BirthYear: 1950, p1Age: 40 }, 'p1')).toBe(66);
  });

  it('falls back to currentYear − age instead of treating a missing birth year as 1937', () => {
    expect(fraFor({ ...BASE, p1BirthYear: 0, p1Age: 40, currentYear: 2026 }, 'p1')).toBe(67);
    expect(fraFor({ ...BASE, p2BirthYear: 0, p2Age: 38, currentYear: 2026 }, 'p2')).toBe(67);
  });
});

describe('ssClaimSweep', () => {
  const rowAt = (rows: ReturnType<typeof ssClaimSweep>, age: number) => rows.find((r) => r.age === age)!;
  // Alex (40, PIA 40,000, files at 67) and Jordan (38, PIA 5,000, claims own at 62).
  const LOW_EARNER = { ...BASE, p1SS: 40000, p1SSAge: 67, p2SS: 5000 * ownBenefitFactor(62, 67), p2SSAge: 62 };

  it('returns nothing without a benefit, claiming age or life expectancy', () => {
    expect(ssClaimSweep({ ...BASE, p1SS: 0 }, 'p1')).toEqual([]);
    expect(ssClaimSweep({ ...BASE, p1SSAge: 0 }, 'p1')).toEqual([]);
    expect(ssClaimSweep({ ...BASE, p1LifeExp: 0 }, 'p1')).toEqual([]);
  });

  it('sweeps 62–70 and marks the current claiming age', () => {
    const rows = ssClaimSweep(BASE, 'p1');
    expect(rows.map((r) => r.age)).toEqual([62, 63, 64, 65, 66, 67, 68, 69, 70]);
    expect(rows.filter((r) => r.isCurrent).map((r) => r.age)).toEqual([67]);
  });

  it('is plain annual × years where no spousal top-up applies (unchanged from the old table)', () => {
    for (const r of ssClaimSweep(BASE, 'p1')) {
      expect(r.annualWithSpousal).toBe(r.annual);
      expect(r.lifetime).toBe(r.annual * (BASE.p1LifeExp - r.age + 1));
    }
    const at67 = rowAt(ssClaimSweep(BASE, 'p1'), 67);
    expect(at67.annual).toBe(28000);
  });

  it('is plain annual × years for a single person', () => {
    const single = { ...BASE, p2Enabled: 0 as const };
    for (const r of ssClaimSweep(single, 'p1')) expect(r.lifetime).toBe(r.annual * (single.p1LifeExp - r.age + 1));
  });

  it('gates the lower earner\'s top-up on the higher earner having filed', () => {
    // Jordan claims at 62: own 3,500 until Alex files (Jordan is 65), then 3,500 + 15,000 × factor(65).
    const r62 = rowAt(ssClaimSweep(LOW_EARNER, 'p2'), 62);
    const own = Math.round(5000 * ownBenefitFactor(62, 67));
    const topped = Math.round(own + 15000 * spousalBenefitFactor(65, 67));
    expect(r62.annual).toBe(own);
    expect(r62.annualWithSpousal).toBe(Math.round(own + 15000 * spousalBenefitFactor(65, 67)));
    // ages 62,63,64 own only; 65..90 topped up (life expectancy 90, that year included)
    expect(r62.lifetime).toBe(own * 3 + topped * 26);
  });

  it('keeps the full excess when the lower earner delays: delay no longer shrinks the top-up', () => {
    const rows = ssClaimSweep(LOW_EARNER, 'p2');
    expect(rowAt(rows, 67).annualWithSpousal - rowAt(rows, 67).annual).toBe(15000);
    expect(rowAt(rows, 70).annualWithSpousal - rowAt(rows, 70).annual).toBe(15000);
  });

  it('depends on when the other partner files: the spousal reduction is fixed by the age the entitlement starts', () => {
    const own = Math.round(5000 * ownBenefitFactor(62, 67));
    const early = { ...LOW_EARNER, p1SS: 40000 * ownBenefitFactor(62, 67), p1SSAge: 62 };
    const late = { ...LOW_EARNER, p1SSAge: 67 };
    // Alex files at 62 (Jordan is 60), so Jordan's entitlement starts at their own 62: 60 months early.
    const jordanEarly = rowAt(ssClaimSweep(early, 'p2'), 62);
    const earlyTopped = Math.round(own + 15000 * spousalBenefitFactor(62, 67));
    expect(jordanEarly.lifetime).toBe(earlyTopped * 29); // ages 62..90
    // Alex files at 67 (Jordan is 65): own-only for 3 years, then a top-up reduced only 24 months.
    const jordanLate = rowAt(ssClaimSweep(late, 'p2'), 62);
    const lateTopped = Math.round(own + 15000 * spousalBenefitFactor(65, 67));
    expect(jordanLate.lifetime).toBe(own * 3 + lateTopped * 26); // 62..64, then 65..90
    expect(jordanLate.lifetime).not.toBe(jordanEarly.lifetime);
  });

  it('does not charge the higher earner for the spousal excess (it only goes to the lower earner)', () => {
    for (const r of ssClaimSweep(LOW_EARNER, 'p1')) expect(r.annualWithSpousal).toBe(r.annual);
  });
});

describe('claimedSSBenefit', () => {
  const partner = { own: 8000, spousal: 20000 };

  it('pays nothing until the partner has filed', () => {
    expect(claimedSSBenefit(partner, false, false)).toBe(0);
    expect(claimedSSBenefit(partner, false, true)).toBe(0);
  });

  it('pays own benefit while the other partner has not yet filed', () => {
    expect(claimedSSBenefit(partner, true, false)).toBe(8000);
  });

  it('pays the spousal top-up only once both partners have filed', () => {
    expect(claimedSSBenefit(partner, true, true)).toBe(20000);
  });
});

describe('Spousal Social Security benefit — wired into the projection', () => {
  // Same current age and birth year for both partners so they hit their (identical) FRA
  // and claiming age in the same projection row.
  const TOPPED_UP: FireInputs = {
    ...BASE, p2Age: BASE.p1Age, p2BirthYear: BASE.p1BirthYear, p2SS: 5000, p1RetireAge: 67, p2RetireAge: 67,
  };

  it('tops up the lower earner\'s projection benefit once both are claiming', () => {
    const row = calcProjection(TOPPED_UP).find((r) => r.p1age === 67)!;
    expect(row.p2ss).toBeCloseTo(14000, 0); // 50% of p1's PIA (28000 at FRA)
    expect(row.p2ss).toBeGreaterThan(5000);
  });

  it('does not affect the higher earner\'s own benefit', () => {
    const row = calcProjection(TOPPED_UP).find((r) => r.p1age === 67)!;
    expect(row.p1ss).toBe(BASE.p1SS);
  });

  it('has no effect for a single-person household', () => {
    const solo: FireInputs = { ...BASE, p2Enabled: 0 as const, p1SS: 5000, p1RetireAge: 67 };
    const row = calcProjection(solo).find((r) => r.p1age === 67)!;
    expect(row.p1ss).toBe(5000);
  });

  it('feeds through to the household FIRE number so it matches the projection\'s effective SS income', () => {
    // p2's own benefit already equals what the top-up would have produced — fireNum should
    // treat TOPPED_UP (p2SS 5000, topped up to ~14000) the same as this household.
    const equivalent = { ...BASE, p2SS: 14000 };
    expect(fireNum(TOPPED_UP)).toBeCloseTo(fireNum(equivalent), 0);
  });

  it('withholds the spousal top-up until the higher earner has also filed', () => {
    // p2 (lower earner) claims at 62, p1 (higher earner) waits until 70. Same birth year,
    // so p2 turns 70 the year p1 does.
    const staggered: FireInputs = {
      ...BASE, p2Age: BASE.p1Age, p2BirthYear: BASE.p1BirthYear,
      p2SS: 5000, p2SSAge: 62, p1SSAge: 70, p1RetireAge: 62, p2RetireAge: 62,
    };
    const rows = calcProjection(staggered);
    const beforeP1Files = rows.find((r) => r.p2age === 65)!;
    const afterP1Files  = rows.find((r) => r.p2age === 70)!;

    expect(beforeP1Files.p2ss).toBe(5000);            // own benefit only
    expect(afterP1Files.p2ss).toBeGreaterThan(5000);  // spousal top-up kicks in
  });
});

describe('Social Security claimed while still working', () => {
  const EARLY_CLAIM: FireInputs = {
    ...BASE,
    ...NO_EARNINGS_TEST,
    p1SSAge: 62,
    p1RetireAge: 70,
    p2RetireAge: 70,
    p2SSAge: 70,
  };

  it('pays the benefit from the claiming age even before retirement', () => {
    const row = calcProjection(EARLY_CLAIM).find((r) => r.p1age === 64)!;
    expect(row.p1ret).toBe(false);
    expect(row.p1ss).toBe(BASE.p1SS);
  });

  it('banks the after-tax benefit into taxable during accumulation', () => {
    const early = calcProjection(EARLY_CLAIM).find((r) => r.p1age === 69)!;
    const late = calcProjection({ ...EARLY_CLAIM, p1SSAge: 70 }).find((r) => r.p1age === 69)!;
    expect(late.p1ss).toBe(0);
    expect(early.p1Taxable).toBeGreaterThan(late.p1Taxable);
  });

  it('labels the phase with the claim even while still accumulating', () => {
    const row = calcProjection(EARLY_CLAIM).find((r) => r.p1age === 64)!;
    expect(row.phase).toContain('P1 SS');
  });

  it('offsets the retirement draw when a working partner claims', () => {
    // Spend high enough that the working partner's income does not already cover it,
    // so netDraw is positive and the SS offset is observable.
    const gap: FireInputs = { ...BASE, ...NO_EARNINGS_TEST, p1RetireAge: 60, p2RetireAge: 70, annualSpend: 220000 };
    const claiming = calcProjection({ ...gap, p2SSAge: 65 }).find((r) => r.p1age === 68)!;
    const notYet = calcProjection({ ...gap, p2SSAge: 70 }).find((r) => r.p1age === 68)!;
    expect(claiming.p2ret).toBe(false);
    expect(claiming.p2ss).toBe(BASE.p2SS);
    expect(claiming.netDraw).toBeLessThan(notYet.netDraw);
  });
});

describe('Social Security retirement earnings test', () => {
  // BASE's p1 is born 1986 (FRA 67). Their entered benefit is the amount at the claiming age, so claiming at 62 pays
  // BASE.p1SS and the benefit at 67 would be BASE.p1SS / 0.7.
  const SINGLE_WORKER: FireInputs = { ...BASE, p2Enabled: 0, p1SSAge: 62, p1RetireAge: 64 };
  const B = BASE.p1SS;
  const PIA = estimatePIA(B, 62, 67);
  const rowAt = (I: FireInputs, age: number) => calcProjection(I).find((r) => r.p1age === age)!;

  describe('earningsTestWithheld', () => {
    it('withholds $1 for every ratio dollars above the exempt amount', () => {
      expect(earningsTestWithheld(45_560, 25_560, 2, 15_400)).toBe(10_000);
      expect(earningsTestWithheld(85_560, 67_920, 3, 15_400)).toBeCloseTo(5_880, 6);
    });
    it('is zero at or below the exempt amount and never exceeds what is payable', () => {
      expect(earningsTestWithheld(25_560, 25_560, 2, 15_400)).toBe(0);
      expect(earningsTestWithheld(10_000, 25_560, 2, 15_400)).toBe(0);
      expect(earningsTestWithheld(500_000, 25_560, 2, 15_400)).toBe(15_400);
      expect(earningsTestWithheld(500_000, 25_560, 2, 0)).toBe(0);
    });
  });

  describe('earningsTestYear', () => {
    const base = { I: SINGLE_WORKER, who: 'p1' as const, age: 63, scheduled: 15_400, priorMonths: 0, cut: 1, otherFiled: false };
    it('withholds the whole benefit when earnings are far above the limit, and counts 12 months', () => {
      expect(earningsTestYear({ ...base, earned: 118_000 })).toEqual({ paid: 0, withheld: 15_400, months: 12 });
    });
    it('withholds half the excess and rounds the months up', () => {
      const r = earningsTestYear({ ...base, earned: 40_000 });
      expect(r.withheld).toBeCloseTo(7_220, 6);
      expect(r.paid).toBeCloseTo(8_180, 6);
      expect(r.months).toBe(6);
    });
    it('uses the higher limit, a $1-per-$3 rate and half the year in the full-retirement-age year', () => {
      const r = earningsTestYear({ ...base, age: 67, earned: 140_000, scheduled: 22_000 });
      expect(r.withheld).toBeCloseTo((70_000 - 67_920) / 3, 6);
    });
    it('withholds nothing without earnings, or once past the full-retirement-age year', () => {
      expect(earningsTestYear({ ...base, earned: 0 }).withheld).toBe(0);
      expect(earningsTestYear({ ...base, age: 68, earned: 500_000, scheduled: 22_000 }).withheld).toBe(0);
    });
    it('credits the withheld months back after the full-retirement-age year', () => {
      const r = earningsTestYear({ ...base, age: 68, earned: 0, scheduled: B, priorMonths: 24 });
      expect(r.paid).toBeCloseTo(PIA * ownBenefitFactor(64, 67), 6);
    });
    it('leaves a claiming age outside 62-70 alone', () => {
      const r = earningsTestYear({ ...base, I: { ...SINGLE_WORKER, p1SSAge: 0 }, earned: 118_000 });
      expect(r).toEqual({ paid: 15_400, withheld: 0, months: 0 });
    });
    it('treats the year someone turns 67 as the full-retirement-age year for a 66-and-8-months FRA', () => {
      expect(fraYearAge(66 + 8 / 12)).toBe(67);
      expect(fraYearAge(67)).toBe(67);
      expect(fraYearAge(66)).toBe(66);
    });
  });

  describe('in the projection', () => {
    const NO_TEST = { ...SINGLE_WORKER, ...NO_EARNINGS_TEST };
    it('withholds the whole benefit while earning, pays it once retired, then pays the credited-back amount after FRA', () => {
      for (const age of [62, 63]) {
        const r = rowAt(SINGLE_WORKER, age);
        expect(r.p1ret).toBe(false);
        expect(r.p1ss).toBe(0);
        expect(r.p1ssWithheld).toBe(B);
        expect(r.p1TestEarnings).toBeGreaterThan(SINGLE_WORKER.ssEarningsTestLower);
        expect(r.phase).not.toContain('P1 SS');
      }
      for (const age of [64, 65, 66, 67]) expect(rowAt(SINGLE_WORKER, age).p1ss).toBe(B);
      expect(rowAt(SINGLE_WORKER, 68).p1ss).toBeCloseTo(PIA * ownBenefitFactor(64, 67), 0);
      expect(rowAt(SINGLE_WORKER, 85).p1ss).toBeCloseTo(PIA * 0.8, 0);
    });
    it('keeps paid plus withheld equal to the benefit the plan would pay with no test', () => {
      for (const age of [62, 63]) expect(rowAt(SINGLE_WORKER, age).p1ss + rowAt(SINGLE_WORKER, age).p1ssWithheld).toBe(rowAt(NO_TEST, age).p1ss);
    });
    it('changes nothing for someone who claims at or after retiring', () => {
      const retired = { ...SINGLE_WORKER, p1RetireAge: 62 };
      expect(calcProjection(retired).map((r) => r.p1ss)).toEqual(calcProjection({ ...retired, ...NO_EARNINGS_TEST }).map((r) => r.p1ss));
      expect(calcProjection(retired).every((r) => r.p1ssWithheld === 0)).toBe(true);
    });
    it('counts net self-employment earnings and bridge income as earnings', () => {
      const se = { ...SINGLE_WORKER, p1Salary: 0, p1Bonus: 0, p1RsuGrants: [], p1NetSEEarnings: 60_000 };
      expect(rowAt(se, 63).p1ssWithheld).toBeCloseTo((60_000 * 0.9235 - 25_560) / 2, 0);
      const bridged = { ...SINGLE_WORKER, p1RetireAge: 62, p1BridgeEnabled: 1 as const, p1BridgeIncome: 60_000, p1BridgeType: 'wage' as const, p1BridgeStartAge: 62, p1BridgeEndAge: 66 };
      expect(rowAt(bridged, 63).p1ssWithheld).toBeCloseTo((60_000 - 25_560) / 2, 0);
      expect(rowAt(bridged, 66).p1ssWithheld).toBe(0);
    });
    it('does not count pension income as earnings', () => {
      const pensioned = { ...SINGLE_WORKER, p1RetireAge: 62, pensions: [{ label: 'p', person: 'p1' as const, monthlyAmount: 6_000, startAge: 62, colaPct: 1, survivorContinuationPct: 0 }] };
      expect(calcProjection(pensioned).every((r) => r.p1ssWithheld === 0)).toBe(true);
    });
  });

  describe('SS claim sweep', () => {
    const earnedUntil64 = (age: number) => (age < 64 ? 118_000 : 0);
    const at = (rows: ReturnType<typeof ssClaimSweep>, age: number) => rows.find((r) => r.age === age)!;
    it('without an earnings function is unchanged and reports no withholding', () => {
      for (const r of ssClaimSweep(SINGLE_WORKER, 'p1')) expect(r.withheld).toBe(0);
    });
    it('withholds an early claim, credits it back at FRA, and leaves later claims alone', () => {
      const plain = ssClaimSweep(SINGLE_WORKER, 'p1');
      const net = ssClaimSweep(SINGLE_WORKER, 'p1', earnedUntil64);
      const at62 = Math.round(PIA * ownBenefitFactor(62, 67));
      const credited = Math.round(PIA * ownBenefitFactor(64, 67));
      expect(at(net, 62).withheld).toBe(2 * at62);
      // Claimed 62..90: 62 and 63 fully withheld, 64..67 as claimed, 68..90 with the withheld months credited back.
      expect(at(net, 62).lifetime).toBe(4 * at62 + 23 * credited);
      expect(at(plain, 62).lifetime).toBe(29 * at62);
      expect(at(net, 63).withheld).toBe(Math.round(PIA * ownBenefitFactor(63, 67)));
      for (const age of [64, 65, 66, 67, 68, 69, 70]) expect(at(net, age)).toEqual(at(plain, age));
    });
  });
});

describe('survivor Social Security after the first death (POMS RS 00615.301)', () => {
  // P1 PIA $38,000 (born 1964, FRA 67), P2 PIA $14,000 (born 1966, survivor FRA 67); stored
  // benefits are PIA × the own-claim factor (62 → 0.70, 70 → 1.24).
  const sweep = (over: Partial<FireInputs> = {}): FireInputs => ({
    ...BASE, p1Age: 62, p2Age: 60, p1BirthYear: 1964, p2BirthYear: 1966, p1RetireAge: 62, p2RetireAge: 60,
    p1SS: 38_000, p1SSAge: 67, p2SS: 14_000 * 0.7, p2SSAge: 62, p1LifeExp: 72, p2LifeExp: 95,
    stateTaxSelection: null, stateTaxRate: 0, spendPhases: [], ...over,
  });
  const p2After = (I: FireInputs) => calcProjection(I).filter((r) => r.deceased === 'p1');
  const at = (rows: ProjectionRow[], age: number, who: 'p1ss' | 'p2ss' = 'p2ss') => rows.find((r) => (who === 'p2ss' ? r.p2age : r.p1age) === age)![who];

  it('reduces the widow(er) benefit for its own start age, not the survivor\'s early own claim', () => {
    const rows = p2After(sweep());
    expect(rows[0].p2age).toBe(71);
    for (const r of rows) expect(r.p2ss).toBeCloseTo(38_000, 6);
  });

  it('applies the widow(er) limit when the deceased claimed early: max(26,600, 0.825 × 38,000)', () => {
    for (const r of p2After(sweep({ p1SS: 38_000 * 0.7, p1SSAge: 62 }))) expect(r.p2ss).toBeCloseTo(31_350, 6);
  });

  it('starts the survivor benefit before the survivor files for their own, at the start age that pays most', () => {
    // Widowed at 64 with own claim at 70 ($17,360): starting at 67 pays 38,000 × 29 = 1,102,000,
    // more than 64 (33,358.57 × 32), 65 (34,905.71 × 31) or 66 (36,452.86 × 30).
    const rows = p2After(sweep({ p1LifeExp: 65, p2SS: 14_000 * 1.24, p2SSAge: 70 }));
    expect(rows[0].p2age).toBe(64);
    for (const age of [64, 65, 66]) expect(at(rows, age)).toBe(0);
    for (const age of [67, 69, 70, 90]) expect(at(rows, age)).toBeCloseTo(38_000, 6);
  });

  it('bases the benefit on the PIA when the deceased dies before claiming, without delayed credits not yet earned', () => {
    const rows = p2After(sweep({ p1LifeExp: 65, p1SS: 38_000 * 1.24, p1SSAge: 70, p2SS: 14_000, p2SSAge: 67 }));
    for (const age of [64, 65, 66]) expect(at(rows, age)).toBe(0);
    for (const age of [67, 80]) expect(at(rows, age)).toBeCloseTo(38_000, 6);
  });

  it('keeps the delayed credits a deceased earned past full retirement age before dying unclaimed', () => {
    // Planned 70, died in the year of age 68: one year of credits, 38,000 × 1.08.
    const rows = p2After(sweep({ p1LifeExp: 68, p1SS: 38_000 * 1.24, p1SSAge: 70, p2SS: 14_000, p2SSAge: 67 }));
    expect(rows[0].p2age).toBe(67);
    for (const r of rows) expect(r.p2ss).toBeCloseTo(41_040, 6);
  });

  it('pays a survivor delaying their own benefit to 70 the widow(er) benefit until then', () => {
    // P2 (PIA 14,000, never claimed) dies at 65; P1, widowed at 68 past survivor FRA, gets
    // 14,000 at 68 and 69, then their own 47,120 from 70.
    const rows = calcProjection(sweep({ p1SS: 38_000 * 1.24, p1SSAge: 70, p1LifeExp: 95, p2SS: 14_000, p2SSAge: 67, p2LifeExp: 65 }))
      .filter((r) => r.deceased === 'p2');
    expect(rows[0].p1age).toBe(68);
    expect(at(rows, 68, 'p1ss')).toBeCloseTo(14_000, 6);
    expect(at(rows, 69, 'p1ss')).toBeCloseTo(14_000, 6);
    expect(at(rows, 70, 'p1ss')).toBeCloseTo(47_120, 6);
  });

  it('starts a reduced survivor benefit at 60 and switches to the own benefit at 70 when that pays more', () => {
    // Widowed at 60 (survivor FRA 67), deceased's benefit 30,000 claimed at 67, own 40,000 at 70, life to 95:
    // from 60 pays 21,450 × 10 + 40,000 × 26 = 1,254,500; from 67, 30,000 × 3 + 1,040,000 = 1,130,000.
    const I = sweep({ p1SS: 30_000, p1SSAge: 67, p2SS: 40_000, p2SSAge: 70 });
    const s = survivorSSSchedule(I, 'p2', 60, 67);
    expect(s.claimed).toBe(true);
    expect(s.startAge).toBe(60);
    expect(s.wib).toBeCloseTo(21_450, 6);
    expect(survivorSSAt(s, 59)).toBe(0);
    expect(survivorSSAt(s, 65)).toBeCloseTo(21_450, 6);
    expect(survivorSSAt(s, 70)).toBe(40_000);
    expect(s.result).toBe(40_000);
  });

  it('never starts before 60 and gives the full benefit when widowed past survivor full retirement age', () => {
    const young = survivorSSSchedule(sweep(), 'p2', 52, 54);
    expect(young.startAge).toBeGreaterThanOrEqual(60);
    expect(survivorSSAt(young, 59)).toBe(0);
    const old = survivorSSSchedule(sweep(), 'p2', 71, 73);
    expect(old.startAge).toBe(71);
    expect(old.factor).toBe(1);
    expect(old.wib).toBeCloseTo(38_000, 6);
  });
});

describe('the projection after the first death', () => {
  const farAway: [number, number, number, number, number] = [1e9, 2e9, 3e9, 4e9, 5e9];
  const noIrmaa = { irmaaMFJThresholds: farAway, irmaaSingleThresholds: farAway };
  const noHealthcare = { p1HCCost: 0, p2HCCost: 0, p1MedicareCost: 0, p2MedicareCost: 0 };
  const couple = (over: Partial<FireInputs> = {}): FireInputs => ({
    ...BASE, ...noIrmaa, p1Age: 60, p2Age: 60, p1BirthYear: 1966, p2BirthYear: 1966, p1RetireAge: 60, p2RetireAge: 60,
    p1LifeExp: 80, p2LifeExp: 90, spendPhases: [], ...over,
  });
  const survivorRows = (I: FireInputs) => calcProjection(I).filter((r) => r.deceased);

  it('marks every row after the earlier life expectancy and runs to the later one', () => {
    const proj = calcProjection(couple());
    expect(proj).toHaveLength(31);
    expect(proj.filter((r) => r.deceased).map((r) => r.p1age)).toEqual([81, 82, 83, 84, 85, 86, 87, 88, 89, 90]);
    expect(proj.every((r) => r.p1age <= 80 || r.deceased === 'p1')).toBe(true);
    expect(proj.find((r) => r.p1age === 80)!.phase).toContain('Both Retired');
    expect(proj.find((r) => r.p1age === 81)!.phase).toBe('Retired + P2 SS');
  });

  it('leaves no income, healthcare, required distribution or balance on the deceased', () => {
    for (const r of survivorRows(couple())) {
      expect(r.p1Total).toBe(0);
      expect(r.p1ss).toBe(0);
      expect(r.p1hc).toBe(0);
      expect(r.p1Rmd).toBe(0);
      expect(r.p1Salary).toBe(0);
      expect(r.p2ss).toBeGreaterThan(0);
    }
  });

  it('works the same way when P2 is the first to die', () => {
    const rows = survivorRows(couple({ p1LifeExp: 90, p2LifeExp: 80 }));
    expect(rows.length).toBe(10);
    for (const r of rows) {
      expect(r.deceased).toBe('p2');
      expect(r.p2Total).toBe(0);
      expect(r.p2ss).toBe(0);
      expect(r.p2hc).toBe(0);
      expect(r.p1ss).toBeGreaterThan(0);
    }
  });

  it("passes the deceased's accounts to the survivor without gaining or losing a dollar", () => {
    const still = couple({
      annualSpend: 0, ...noHealthcare, p1SS: 0, p2SS: 0, returnAccum: 0, returnRetire: 0, inflation: 0,
      p1Trad401kBalance: 0, p2Trad401kBalance: 0, p1TradIraBalance: 0, p2TradIraBalance: 0, p1HsaBalance: 0, p2HsaBalance: 0,
      p1TaxableBalance: 120_000, p1RothIraBalance: 80_000, p2TaxableBalance: 30_000, p2RothIraBalance: 20_000,
    });
    const proj = calcProjection(still);
    const before = proj.find((r) => r.p1age === 80)!;
    const after = proj.find((r) => r.p1age === 81)!;
    expect(before.combined).toBeCloseTo(250_000 + (BASE.p1CashBalance || 0) + (BASE.p2CashBalance || 0), -2);
    expect(after.p1Total).toBe(0);
    expect(after.p2Total).toBeCloseTo(before.combined, 0);
    expect(after.combined).toBeCloseTo(before.combined, 0);
  });

  it('steps half of the pooled taxable gain up to market value at the first death (IRC §1014, §2040(b)), whichever partner held the balance', () => {
    const base = couple({
      ...noHealthcare, annualSpend: 40_000, survivorSpendPct: 1, p1SS: 0, p2SS: 0, pensions: [], p1BridgeIncome: 0, returnAccum: 0, returnRetire: 0, inflation: 0,
      p1Trad401kBalance: 0, p2Trad401kBalance: 0, p1TradIraBalance: 0, p2TradIraBalance: 0, p1HsaBalance: 0, p2HsaBalance: 0, p1RothIraBalance: 0, p2RothIraBalance: 0,
      p1CashBalance: 0, p2CashBalance: 0, taxableGainFraction: 0.8,
    });
    const gainAt = (I: FireInputs, age: number) => calcProjection(I).find((r) => r.p1age === age)!.irmaaMagi;
    const heldByP1 = { ...base, p1TaxableBalance: 1_500_000, p2TaxableBalance: 0 };
    const heldByP2 = { ...base, p1TaxableBalance: 0, p2TaxableBalance: 1_500_000 };
    for (const I of [heldByP1, heldByP2]) {
      // 80% gain on 40,000 of spending and on the 5% state tax of that gain, itself paid by selling: 32,000 / (1 − 0.05 × 0.8).
      expect(gainAt(I, 80)).toBeCloseTo(32_000 / 0.96, -1);
      expect(gainAt(I, 81)).toBeCloseTo(16_000, -3);
    }
    expect(gainAt(heldByP1, 81)).toBeCloseTo(gainAt(heldByP2, 81), 0);
  });

  it('scales spending to the survivor share and leaves the couple years alone', () => {
    const I = couple({ annualSpend: 80_000, survivorSpendPct: 0.6, ...noHealthcare });
    const proj = calcProjection(I);
    expect(proj.find((r) => r.p1age === 80)!.grossNeed).toBeCloseTo(80_000, 0);
    expect(proj.find((r) => r.p1age === 81)!.grossNeed).toBeCloseTo(48_000, 0);
  });

  it('uses the default survivor share when none is set', () => {
    const I = couple({ annualSpend: 80_000, survivorSpendPct: 0, ...noHealthcare });
    expect(calcProjection(I).find((r) => r.p1age === 81)!.grossNeed).toBeCloseTo(56_000, 0);
  });

  it("pays the survivor the larger of their own and the deceased's benefit", () => {
    const I = couple({ p1SS: 40_000, p2SS: 20_000 });
    const proj = calcProjection(I);
    expect(proj.find((r) => r.p1age === 80)!.p1ss + proj.find((r) => r.p1age === 80)!.p2ss).toBeGreaterThan(40_000);
    for (const r of survivorRows(I)) expect(r.p2ss).toBeCloseTo(40_000, 0);
    const reverse = couple({ p1SS: 20_000, p2SS: 40_000, p1LifeExp: 90, p2LifeExp: 80 });
    for (const r of survivorRows(reverse)) expect(r.p1ss).toBeCloseTo(40_000, 0);
  });

  it("keeps the survivor's own benefit when it is the larger one", () => {
    const I = couple({ p1SS: 15_000, p2SS: 30_000 });
    for (const r of survivorRows(I)) expect(r.p2ss).toBeCloseTo(30_000, 0);
  });

  it('taxes the survivor as a single filer', () => {
    const I = couple({ annualSpend: 120_000, survivorSpendPct: 1, ...noHealthcare });
    const proj = calcProjection(I);
    const couplesRate = proj.find((r) => r.p1age === 80)!.retTaxRate;
    const survivorsRate = proj.find((r) => r.p1age === 81)!.retTaxRate;
    expect(survivorsRate).toBeGreaterThan(couplesRate);
  });

  it("continues the deceased's pension at its survivor share and leaves the survivor's own", () => {
    const pension = (person: 'p1' | 'p2', pct: number) => ({ label: `${person} pension`, person, monthlyAmount: 1000, startAge: 60, colaPct: 1, survivorContinuationPct: pct });
    const I = couple({ pensions: [pension('p1', 0.5), pension('p2', 0)] });
    const proj = calcProjection(I);
    expect(proj.find((r) => r.p1age === 80)!.pensionIncome).toBeCloseTo(24_000, 0);
    for (const r of survivorRows(I)) expect(r.pensionIncome).toBeCloseTo(12_000 + 6_000, 0);
  });

  it('stops long-term care for the person who has died', () => {
    const I = couple({ longTermCareEvents: [{ label: 'Care', person: 'p1', onsetAge: 78, durationYears: 10, monthlyCost: 5_000, insuranceMonthlyBenefit: 0 }] });
    const proj = calcProjection(I);
    expect(proj.find((r) => r.p1age === 79)!.ltcCost).toBeGreaterThan(0);
    for (const r of survivorRows(I)) expect(r.ltcCost).toBe(0);
  });

  it('stops the deceased\'s bridge income', () => {
    const I = couple({ p1LifeExp: 70, p1BridgeIncome: 20_000, p1BridgeStartAge: 60, p1BridgeEndAge: 90 });
    const proj = calcProjection(I);
    expect(proj.find((r) => r.p1age === 70)!.bridgeAmt).toBe(20_000);
    for (const r of survivorRows(I)) expect(r.bridgeAmt).toBe(0);
  });

  it("folds the deceased's inherited IRA into the survivor's portfolio as a deposit", () => {
    const entry = { label: 'Inherited', balance: 100_000, decedentDeathYear: 2026, sourceType: 'traditional' as const, rule: '10-year' as const, hadBegunRMDs: 0 as const };
    const I = couple({
      p1LifeExp: 62, annualSpend: 0, ...noHealthcare, p1SS: 0, p2SS: 0, returnAccum: 0, returnRetire: 0, inflation: 0,
      p1InheritedIraEntries: [entry],
    });
    const proj = calcProjection(I);
    const before = proj.find((r) => r.p1age === 62)!;
    const after = proj.find((r) => r.p1age === 63)!;
    expect(before.p1InheritedIraBalance).toBeGreaterThan(0);
    expect(after.p1InheritedIraBalance).toBe(0);
    expect(after.mcFlow).toBeGreaterThan(0);
    expect(after.p2Total - before.p2Total).toBeGreaterThan(0);
  });

  it('is not modelled for a single person, an unmarried couple or partners with the same life expectancy', () => {
    const none = (I: FireInputs) => calcProjection(I).every((r) => r.deceased === undefined);
    expect(none(couple({ p2Enabled: 0, filingStatus: 'single' }))).toBe(true);
    expect(none(couple({ filingStatus: 'single' }))).toBe(true);
    expect(none(couple({ p1LifeExp: 85, p2LifeExp: 85 }))).toBe(true);
    expect(calcProjection(couple({ filingStatus: 'single' }))).toHaveLength(31);
  });

  it('keeps both partners until the end when the life expectancies are the same age but the ages differ', () => {
    const I = couple({ p2Age: 50, p1LifeExp: 90, p2LifeExp: 90 });
    const proj = calcProjection(I);
    expect(proj.filter((r) => r.deceased).map((r) => r.deceased)).toEqual(Array(10).fill('p1'));
    expect(proj).toHaveLength(41);
  });

  it('feeds the Monte Carlo the same net flow: with no volatility it follows the projection through the death', () => {
    const I = { ...couple({ annualSpend: 110_000 }), returnStdDev: 1e-9 };
    const proj = calcProjection(I);
    const mc = calcMonteCarlo(I, 20, 5)!;
    const last = mc.bands.p50[mc.bands.p50.length - 1];
    const deterministic = proj[proj.length - 1].combined;
    expect(Math.abs(last - deterministic)).toBeLessThan(Math.max(50_000, deterministic * 0.06));
  });

  it('lifts the success rate when the survivor needs less than the couple did', () => {
    const lean = couple({
      p2Age: 50, p2BirthYear: 1976, annualSpend: 110_000, survivorSpendPct: 0.5,
      p1Trad401kBalance: 1_500_000, p1TaxableBalance: 800_000, p1RothIraBalance: 400_000, p2RothIraBalance: 100_000,
    });
    const asCouple = { ...lean, survivorSpendPct: 1 };
    expect(calcMonteCarloRate(lean)!).toBeGreaterThan(calcMonteCarloRate(asCouple)! + 0.1);
  });
});

describe('Social Security benefit cut', () => {
  // BASE: currentYear 2026, both live to 90, so the last projected year is 2078 (P2, 38 today, at 90).
  const CUT: FireInputs = { ...BASE, ssCutYear: 2060, ssCutPayablePct: 0.79 };
  const base = calcProjection(BASE);

  it('ssCutFactor is 1 before the cut year and the payable share from it on', () => {
    expect(ssCutFactor(CUT, 2059)).toBe(1);
    expect(ssCutFactor(CUT, 2060)).toBe(0.79);
    expect(ssCutFactor(CUT, 2090)).toBe(0.79);
  });

  it('holds the payable share to [0, 1] and treats unusable stored values as no cut', () => {
    expect(ssCutFactor({ ssCutEnabled: 1, ssCutYear: 2030, ssCutPayablePct: 1.5 }, 2040)).toBe(1);
    expect(ssCutFactor({ ssCutEnabled: 1, ssCutYear: 2030, ssCutPayablePct: 0 }, 2040)).toBe(0);
    for (const [ssCutYear, ssCutPayablePct] of [[0, 0.5], [-2030, 0.5], [NaN, 0.5], [Infinity, 0.5], [2030, NaN], [2030, -0.2], [2030, Infinity]]) {
      expect(ssCutFactor({ ssCutEnabled: 1, ssCutYear, ssCutPayablePct }, 2040)).toBe(1);
    }
    const legacy = { ...BASE } as Partial<FireInputs>;
    delete legacy.ssCutYear;
    delete legacy.ssCutPayablePct;
    expect(ssCutFactor(legacy as FireInputs, 2040)).toBe(1);
  });

  it('applies no cut while the switch is off, and keeps the typed year and share', () => {
    expect(ssCutFactor({ ...CUT, ssCutEnabled: 0 }, 2070)).toBe(1);
    expect(calcProjection({ ...CUT, ssCutEnabled: 0 })).toEqual(calcProjection({ ...BASE, ssCutYear: 0 }));
    expect(ssCutFactor({ ...CUT, ssCutEnabled: 1 }, 2070)).toBe(0.79);
  });

  it('leaves the projection, FIRE targets and survivor figures unchanged when off', () => {
    const legacy = { ...BASE } as Partial<FireInputs>;
    delete legacy.ssCutYear;
    delete legacy.ssCutPayablePct;
    for (const off of [
      { ...BASE, ssCutYear: 0, ssCutPayablePct: 0.5 },
      { ...BASE, ssCutYear: NaN, ssCutPayablePct: 0.5 },
      { ...BASE, ssCutYear: -1, ssCutPayablePct: 0.5 },
      { ...BASE, ssCutYear: 2040, ssCutPayablePct: NaN },
      { ...BASE, ssCutYear: 2040, ssCutPayablePct: -0.3 },
      { ...BASE, ssCutYear: 2040, ssCutPayablePct: 1 },
      { ...BASE, ssCutYear: 2040, ssCutPayablePct: 1.4 },
      legacy as FireInputs,
    ]) {
      expect(calcProjection(off)).toEqual(base);
      expect(fireNum(off)).toBe(fireNum(BASE));
      expect(calcBridgeAdjustedFireTarget(off)).toEqual(calcBridgeAdjustedFireTarget(BASE));
      expect(survivorScenario(off, calcProjection(off), 'p1').ssYear1).toBe(survivorScenario(BASE, base, 'p1').ssYear1);
    }
  });

  it('cuts both benefits from the cut year on and not before', () => {
    const cut = calcProjection(CUT);
    expect(cut).toHaveLength(base.length);
    cut.forEach((r, i) => {
      const b = base[i];
      if (r.year < 2060) {
        expect(r.p1ss).toBe(b.p1ss);
        expect(r.p2ss).toBe(b.p2ss);
      } else {
        expect(r.p1ss).toBeCloseTo(b.p1ss * 0.79, 1);
        expect(r.p2ss).toBeCloseTo(b.p2ss * 0.79, 1);
      }
    });
    expect(cut.some(r => r.year >= 2060 && r.p1ss > 0 && r.p2ss > 0)).toBe(true);
    expect(cut[cut.length - 1].combined).toBeLessThan(base[base.length - 1].combined);
  });

  it('cuts from the first row when the cut year is already past, including people already collecting', () => {
    const retired: FireInputs = { ...BASE, p1Age: 70, p2Age: 70, p1BirthYear: 1956, p2BirthYear: 1956, p1RetireAge: 65, p2RetireAge: 65, p1SSAge: 67, p2SSAge: 67 };
    const before = calcProjection(retired);
    const after = calcProjection({ ...retired, ssCutYear: 2020, ssCutPayablePct: 0.5 });
    expect(before[0].p1ss).toBeGreaterThan(0);
    after.forEach((r, i) => {
      expect(r.p1ss).toBeCloseTo(before[i].p1ss * 0.5, 1);
      expect(r.p2ss).toBeCloseTo(before[i].p2ss * 0.5, 1);
    });
  });

  it('a payable share of 0 stops every payment from the cut year', () => {
    const cut = calcProjection({ ...BASE, ssCutYear: 2060, ssCutPayablePct: 0 });
    expect(cut.filter(r => r.year >= 2060).every(r => r.p1ss === 0 && r.p2ss === 0)).toBe(true);
  });

  it('a cut year after the projection ends changes nothing', () => {
    const late: FireInputs = { ...BASE, ssCutYear: 2079, ssCutPayablePct: 0.79 };
    expect(ssSteadyCutFactor(late)).toBe(1);
    expect(calcProjection(late)).toEqual(base);
    expect(fireNum(late)).toBe(fireNum(BASE));
    expect(calcBridgeAdjustedFireTarget(late)).toEqual(calcBridgeAdjustedFireTarget(BASE));
    expect(ssSteadyCutFactor({ ...BASE, ssCutYear: 2078, ssCutPayablePct: 0.79 })).toBe(0.79);
  });

  it('cuts the survivor benefit after the first death', () => {
    const couple: FireInputs = { ...BASE, p1Age: 60, p2Age: 60, p1BirthYear: 1966, p2BirthYear: 1966, p1RetireAge: 60, p2RetireAge: 60, p1LifeExp: 80, p2LifeExp: 90, spendPhases: [] };
    const before = calcProjection(couple);
    const after = calcProjection({ ...couple, ssCutYear: 2040, ssCutPayablePct: 0.79 });
    const widowed = after.filter(r => r.deceased === 'p1');
    expect(widowed.length).toBeGreaterThan(0);
    for (const r of widowed) {
      const b = before.find(x => x.year === r.year)!;
      expect(b.p2ss).toBeGreaterThan(0);
      expect(r.p2ss).toBeCloseTo(b.p2ss * 0.79, 1);
    }
  });

  it('applies to the steady-state FIRE target and the bridge so they agree with the projection', () => {
    const parts = fireNumParts(CUT);
    const uncut = fireNumParts(BASE);
    expect(parts.ssCut).toBe(0.79);
    expect(uncut.ssCut).toBe(1);
    expect(parts.ssIncome).toBeCloseTo(uncut.ssIncome * 0.79, 6);
    expect(fireNum(CUT)).toBeGreaterThan(fireNum(BASE));
    expect(calcBridgeAdjustedFireTarget(CUT).target).toBeGreaterThan(calcBridgeAdjustedFireTarget(BASE).target);
  });

  it('applies to the Survivor Planning year-1 draw and trajectory, not the headline benefit', () => {
    const I: FireInputs = { ...BASE, p1Age: 64, p2Age: 64, p1BirthYear: 1962, p2BirthYear: 1962, p1RetireAge: 65, p2RetireAge: 65, p1SSAge: 62, p2SSAge: 62 };
    const cutI: FireInputs = { ...I, ssCutYear: 2026, ssCutPayablePct: 0.79 };
    const S0 = survivorScenario(I, calcProjection(I), 'p1');
    const S1 = survivorScenario(cutI, calcProjection(cutI), 'p1');
    expect(S0.ssYear1).toBeGreaterThan(0);
    expect(S1.ssYear1).toBeCloseTo(S0.ssYear1 * 0.79, 6);
    expect(S1.ss.result).toBe(S0.ss.result);
    expect(S1.draw).toBeGreaterThan(S0.draw);
    const t0 = survivorTrajectory(I, calcProjection(I), 'p1');
    const t1 = survivorTrajectory(cutI, calcProjection(cutI), 'p1');
    const sum = (t: number[]) => t.reduce((a, b) => a + b, 0);
    expect(t1.length).toBe(t0.length);
    expect(sum(t1)).toBeLessThan(sum(t0));
  });

  it('leaves the SS Optimizer claim sweep uncut', () => {
    expect(ssClaimSweep(CUT, 'p1')).toEqual(ssClaimSweep(BASE, 'p1'));
  });

  const COVERED: FireInputs = {
    ...BASE,
    p1Age: 62, p2Age: 62, p1BirthYear: 1964, p2BirthYear: 1964, p1RetireAge: 62, p2RetireAge: 62,
    p1Salary: 0, p2Salary: 0, p1Bonus: 0, p2Bonus: 0, pensions: [],
    p1SS: 30000, p2SS: 20000, p1SSAge: 62, p2SSAge: 62,
    p1BridgeIncome: 20000, p1BridgeStartAge: 50, p1BridgeEndAge: 70,
    benchmarkPremium: 20000, acaStateExpanded: 1, acaHouseholdSize: 2,
    p1Trad401kBalance: 0, p2Trad401kBalance: 0, p1TradIraBalance: 0, p2TradIraBalance: 0,
    p1RothIraBalance: 2_000_000, p2RothIraBalance: 0, p1TaxableBalance: 0, p2TaxableBalance: 0,
    p1HsaBalance: 0, p2HsaBalance: 0, p1CashBalance: 0, p2CashBalance: 0,
    annualSpend: 20000, currentAnnualSpend: 20000, returnAccum: 0, returnRetire: 0, inflation: 0, p1RothConvertAmt: 0,
  };

  it('moves taxable Social Security, ACA MAGI and the subsidy in the cut years and not before', () => {
    // The 20k of bridge income covers the 20k spend, so no account is drawn and the only moving part is Social Security.
    // Before the cut: 50k benefits, provisional income 20k + 25k = 45k, so taxable SS = 0.5 x (44k - 32k) + 0.85 x (45k - 44k) = 6,850 and ACA MAGI = 20k + 50k = 70k.
    // From 2028 at 50% payable: 25k benefits, provisional income 32.5k, taxable SS = 0.5 x 500 = 250 and ACA MAGI = 45k.
    const before = calcProjection(COVERED);
    const after = calcProjection({ ...COVERED, ssCutYear: 2028, ssCutPayablePct: 0.5 });
    const at = (rows: ProjectionRow[], year: number) => rows.find(r => r.year === year)!;
    for (const year of [2026, 2027]) {
      expect(at(after, year).acaMagi).toBe(at(before, year).acaMagi);
      expect(at(after, year).ssTax).toBe(at(before, year).ssTax);
      expect(at(after, year).acaSubsidy).toBe(at(before, year).acaSubsidy);
    }
    expect(at(before, 2028).acaMagi).toBeCloseTo(70000, 0);
    expect(at(before, 2028).irmaaMagi).toBeCloseTo(26850, 0);
    expect(at(after, 2028).p1ss + at(after, 2028).p2ss).toBeCloseTo(25000, 0);
    expect(at(after, 2028).acaMagi).toBeCloseTo(45000, 0);
    expect(at(after, 2028).irmaaMagi).toBeCloseTo(20250, 0);
    expect(at(after, 2028).ssTax).toBeLessThan(at(before, 2028).ssTax);
    expect(at(after, 2028).acaSubsidy).toBeGreaterThan(at(before, 2028).acaSubsidy);
  });

  it('keeps Roth fill-to-target conversions at the target with the cut on', () => {
    const target = 137250;
    const FILL: FireInputs = {
      ...BASE,
      p1Age: 66, p2Age: 64, p1BirthYear: 1960, p2BirthYear: 1962, p1RetireAge: 60, p2RetireAge: 60,
      p1Salary: 0, p2Salary: 0, p1Bonus: 0, p2Bonus: 0, pensions: [], p1BridgeIncome: 0, benchmarkPremium: 0,
      p1SS: 36000, p2SS: 0, p1SSAge: 66, p2SSAge: 64,
      p1Trad401kBalance: 2_000_000, p2Trad401kBalance: 0, p1TradIraBalance: 0, p2TradIraBalance: 0,
      p1RothIraBalance: 0, p2RothIraBalance: 0, p1TaxableBalance: 0, p2TaxableBalance: 0,
      p1HsaBalance: 0, p2HsaBalance: 0, p1CashBalance: 0, p2CashBalance: 0,
      annualSpend: 100000, currentAnnualSpend: 100000, taxableGainFraction: 0.4,
      p1RothConvertOn: 1 as const, p1RothConvertStartAge: 67, p1RothConvertEndAge: 68, rothMode: 'fill' as const, rothConvertFillTarget: target,
    };
    const at67 = (I: FireInputs) => calcProjection(I).find(r => r.p1age === 67)!;
    const uncut = at67(FILL);
    const cut = at67({ ...FILL, ssCutYear: 2026, ssCutPayablePct: 0.6 });
    for (const row of [uncut, cut]) {
      expect(row.rothConvAmt).toBeGreaterThan(0);
      expect(row.irmaaMagi).toBeLessThanOrEqual(target);
      expect(row.irmaaMagi).toBeGreaterThan(target - 100);
    }
    expect(cut.p1ss).toBeCloseTo(uncut.p1ss * 0.6, 1);
    expect(cut.ssTax).toBeLessThan(uncut.ssTax);
  });

  it('cuts a single filer with no partner and leaves the partner rows at zero', () => {
    const solo: FireInputs = {
      ...BASE, p2Enabled: 0, filingStatus: 'single', p1Age: 60, p1BirthYear: 1966, p1RetireAge: 60, p1LifeExp: 90,
      p1SS: 36000, p1SSAge: 67, p1Salary: 0, p1Bonus: 0, spendPhases: [],
    };
    const cutSolo: FireInputs = { ...solo, ssCutYear: 2040, ssCutPayablePct: 0.79 };
    const before = calcProjection(solo);
    const after = calcProjection(cutSolo);
    expect(after.every(r => r.p2ss === 0)).toBe(true);
    const cutRows = after.filter(r => r.year >= 2040 && r.p1ss > 0);
    expect(cutRows.length).toBeGreaterThan(0);
    for (const r of cutRows) expect(r.p1ss).toBeCloseTo(before.find(b => b.year === r.year)!.p1ss * 0.79, 1);
    expect(after.filter(r => r.year < 2040).map(r => r.p1ss)).toEqual(before.filter(r => r.year < 2040).map(r => r.p1ss));
    expect(fireNumParts(cutSolo).ssIncome).toBeCloseTo(fireNumParts(solo).ssIncome * 0.79, 6);
    expect(fireNum(cutSolo)).toBeGreaterThan(fireNum(solo));
    expect(calcBridgeAdjustedFireTarget(cutSolo).target).toBeGreaterThan(calcBridgeAdjustedFireTarget(solo).target);
  });

  it('takes the cut in the Withdrawal Sequencing net draw (needAfterSS) from the steady-state share', () => {
    const I: FireInputs = { ...BASE, annualSpend: 100000, p1MedicareCost: 5000, p2MedicareCost: 5000, p1SS: 40000, p2SS: 30000, p2Enabled: 1 };
    expect(needAfterSS(I).ssCut).toBe(1);
    const cut = needAfterSS({ ...I, ssCutYear: 2060, ssCutPayablePct: 0.5 });
    expect(cut.ssCut).toBe(0.5);
    expect(cut.p1SS).toBe(20000);
    expect(cut.p2SS).toBe(15000);
    expect(cut.net).toBe(75000);
    expect(needAfterSS({ ...I, ssCutYear: 2079, ssCutPayablePct: 0.5 }).net).toBe(40000);
    expect(needAfterSS({ ...I, p2Enabled: 0, ssCutYear: 2060, ssCutPayablePct: 0.5 }).net).toBe(85000);
  });
});
