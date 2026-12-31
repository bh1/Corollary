import { describe, it, expect } from 'vitest';
import { realRet } from './fire.js';
import { survivorDeathAges, survivorScenario, survivorTrajectory } from './survivor.js';
import { monteCarloSetup, calcMonteCarloRate } from './montecarlo.js';
import { singleLifeExpectancy } from './rmd.js';
import { calcEffectiveTaxRate, getP1RSUGrants, getP2RSUGrants, currentRSUIncome, activeRSU, withDerivedTaxRates } from './tax.js';
import {
  calcProjection, getLifeExpenses, getLongTermCareEvents, longTermCareCostIn, getPensions, pensionAnnualAmount,
  getWindfalls, getP1NqdcDeferrals, getP2NqdcDeferrals, nqdcPaymentForYear,
} from './projection.js';
import { getP1InheritedIraEntries, getP2InheritedIraEntries, inheritedIraInitialDivisor, inheritedIraDistributionForYear } from './inheritedIra.js';
import { calcCashFlow, buildCashFlowSankey, retiredCashFlow, buildRetiredSankey } from './cashflow.js';
import { splitDraw, flexedDraw } from './spending.js';
import type { FireInputs } from '../types/index.js';
import { BASE } from './__fixtures__/baseInputs.js';

/** A sum fixed in dollars, `years` from today, in today's dollars. */
const fixedSum = (amount: number, years: number): number => amount / (1 + BASE.inflation) ** years;

describe('life expense list', () => {
  it('accepts more than the three expenses the old model allowed', () => {
    const I: FireInputs = {
      ...BASE,
      lifeExpenses: [
        { label: 'Wedding', amount: 30000, person: 'p1' as const, age: 45 },
        { label: 'Roof', amount: 25000, person: 'p1' as const, age: 47 },
        { label: 'Car', amount: 40000, person: 'p1' as const, age: 50 },
        { label: 'Tuition', amount: 60000, person: 'p1' as const, age: 52 },
        { label: 'Sabbatical', amount: 35000, person: 'p1' as const, age: 55 },
      ],
    };
    expect(getLifeExpenses(I)).toHaveLength(5);
    const proj = calcProjection(I);
    for (const age of [45, 47, 50, 52, 55]) {
      expect(proj.find((r) => r.p1age === age)!.expThisYear).toBeGreaterThan(0);
    }
  });

  it('sums several expenses landing on the same age', () => {
    const I: FireInputs = {
      ...BASE,
      lifeExpenses: [
        { label: 'Wedding', amount: 30000, person: 'p1' as const, age: 50 },
        { label: 'Car', amount: 20000, person: 'p1' as const, age: 50 },
      ],
    };
    const row = calcProjection(I).find((r) => r.p1age === 50)!;
    expect(row.expThisYear).toBe(50000);
    expect(row.expLabels).toBe('Wedding, Car');
  });

  it('drops entries with no amount or no age', () => {
    const I: FireInputs = {
      ...BASE,
      lifeExpenses: [
        { label: 'Real', amount: 10000, person: 'p1' as const, age: 50 },
        { label: 'No amount', amount: 0, person: 'p1' as const, age: 50 },
        { label: 'No age', amount: 10000, person: 'p1' as const, age: 0 },
      ],
    };
    expect(getLifeExpenses(I).map((e) => e.label)).toEqual(['Real']);
  });
});

describe('life events belong to a person', () => {
  const rowAt = (I: FireInputs, who: 'p1' | 'p2', age: number) => calcProjection(I).find(r => (who === 'p1' ? r.p1age : r.p2age) === age)!;

  it('a Person 2 expense fires at Person 2\'s age, not Person 1\'s', () => {
    const I: FireInputs = { ...BASE, lifeExpenses: [{ label: 'Tuition', amount: 30_000, person: 'p2', age: 45 }] };
    expect(rowAt(I, 'p2', 45).expThisYear).toBe(30_000);
    expect(rowAt(I, 'p1', 45).expThisYear).toBe(0);
  });

  it('the same age number fires for each owner in their own year', () => {
    const I: FireInputs = {
      ...BASE,
      lifeExpenses: [
        { label: 'A', amount: 10_000, person: 'p1', age: 50 },
        { label: 'B', amount: 20_000, person: 'p2', age: 50 },
      ],
    };
    expect(rowAt(I, 'p1', 50).expThisYear).toBe(10_000);
    expect(rowAt(I, 'p2', 50).expThisYear).toBe(20_000);
  });

  it('a solo plan ignores Person 2 items', () => {
    const I: FireInputs = {
      ...BASE,
      p2Enabled: 0,
      lifeExpenses: [{ label: 'Tuition', amount: 30_000, person: 'p2', age: 45 }],
      windfalls: [{ label: 'Gift', amount: 30_000, person: 'p2', age: 45, taxable: 0 }],
    };
    expect(getLifeExpenses(I)).toEqual([]);
    expect(getWindfalls(I)).toEqual([]);
  });

  it('a windfall lands in its owner\'s taxable account', () => {
    const wf = (person: 'p1' | 'p2') => ({ ...BASE, windfalls: [{ label: 'Gift', amount: 100_000, person, age: 45, taxable: 0 as const }] });
    const none = calcProjection(BASE).find(r => r.p2age === 45)!;
    const toP2 = calcProjection(wf('p2')).find(r => r.p2age === 45)!;
    expect(toP2.windfallAmt).toBe(100_000);
    expect(toP2.p2Taxable - none.p2Taxable).toBeGreaterThan(90_000);
    expect(Math.abs(toP2.p1Taxable - none.p1Taxable)).toBeLessThan(1);
  });
});

describe('windfalls', () => {
  it('drops windfalls with no amount or no age', () => {
    const I: FireInputs = {
      ...BASE,
      windfalls: [
        { label: 'Real', amount: 50000, person: 'p1' as const, age: 55, taxable: 0 },
        { label: 'No amount', amount: 0, person: 'p1' as const, age: 55, taxable: 0 },
        { label: 'No age', amount: 50000, person: 'p1' as const, age: 0, taxable: 0 },
      ],
    };
    expect(getWindfalls(I).map((w) => w.label)).toEqual(['Real']);
  });

  it('lands the full amount in taxable in the year it occurs', () => {
    const I: FireInputs = {
      ...BASE,
      windfalls: [{ label: 'Inheritance', amount: 50000, person: 'p1' as const, age: 55, taxable: 0 }],
    };
    const before = calcProjection(I).find((r) => r.p1age === 54)!;
    const after = calcProjection(I).find((r) => r.p1age === 55)!;
    expect(after.windfallAmt).toBe(50000);
    expect(before.windfallAmt).toBe(0);
    expect(after.p1Taxable).toBeGreaterThan(before.p1Taxable + 40000); // grows too, so a loose bound
  });

  it('applies at any age, not gated on retirement', () => {
    const I: FireInputs = {
      ...BASE,
      p1RetireAge: 90, p2RetireAge: 90, // never retires within the window
      windfalls: [{ label: 'Inheritance', amount: 50000, person: 'p1' as const, age: 45, taxable: 0 }],
    };
    const row = calcProjection(I).find((r) => r.p1age === 45)!;
    expect(row.p1ret).toBe(false);
    expect(row.windfallAmt).toBe(50000);
  });

  it('a tax-free windfall (the default) deposits the full amount, before that year\'s growth', () => {
    const I: FireInputs = {
      ...BASE, p1RetireAge: 60, p2RetireAge: 60,
      windfalls: [{ label: 'Roth inheritance', amount: 50000, person: 'p1' as const, age: 61, taxable: 0 }],
    };
    const without: FireInputs = { ...I, windfalls: [] };
    const withIt = calcProjection(I).find((r) => r.p1age === 61)!;
    const withoutIt = calcProjection(without).find((r) => r.p1age === 61)!;
    // Deposited in Step 5, so it also earns that row's growth like every other deposit
    // (contributions, bonuses) — the difference should be a bit more than 50k, not exactly.
    const delta = withIt.p1Taxable - withoutIt.p1Taxable;
    expect(delta).toBeGreaterThan(50000);
    // The deposit grows, and so do the gains tax and NIIT it saves: the windfall is basis, so the year's sales realise
    // less gain. The partner still works, so the year grows at the working-years rate.
    const taxes = (r: typeof withIt): number => r.ltcgTax + r.niit + r.ordinaryTax + r.ssTax + r.addlStateTax;
    const saved = taxes(withoutIt) - taxes(withIt);
    expect(delta).toBeCloseTo((50_000 + saved) * (1 + realRet(I, 'accum')), -1);
  });

  it('a taxable windfall (e.g. an inherited taxable brokerage account) deposits net of tax', () => {
    const I: FireInputs = {
      ...BASE, p1RetireAge: 60, p2RetireAge: 60,
      windfalls: [{ label: 'Inherited brokerage account', amount: 50000, person: 'p1' as const, age: 61, taxable: 1 }],
    };
    const without: FireInputs = { ...I, windfalls: [] };
    const withIt = calcProjection(I).find((r) => r.p1age === 61)!;
    const withoutIt = calcProjection(without).find((r) => r.p1age === 61)!;
    expect(withIt.p1Taxable - withoutIt.p1Taxable).toBeLessThan(50000);
    expect(withIt.p1Taxable - withoutIt.p1Taxable).toBeGreaterThan(0);
  });

  it('counts a taxable windfall in IRMAA MAGI the year it lands, not a tax-free one', () => {
    const taxableI: FireInputs = {
      ...BASE, p1Age: 65, p2Age: 65, p1RetireAge: 65, p2RetireAge: 65,
      windfalls: [{ label: 'X', amount: 200000, person: 'p1' as const, age: 65, taxable: 1 }],
    };
    const freeI: FireInputs = { ...taxableI, windfalls: [{ ...taxableI.windfalls[0], taxable: 0 }] };
    const taxableRow = calcProjection(taxableI)[0];
    const freeRow = calcProjection(freeI)[0];
    expect(taxableRow.irmaaSurcharge).toBeGreaterThanOrEqual(freeRow.irmaaSurcharge);
  });

  it('sums multiple windfalls landing in the same year and lists both labels', () => {
    const I: FireInputs = {
      ...BASE,
      windfalls: [
        { label: 'Inheritance', amount: 30000, person: 'p1' as const, age: 55, taxable: 0 },
        { label: 'Gift', amount: 10000, person: 'p1' as const, age: 55, taxable: 0 },
      ],
    };
    const row = calcProjection(I).find((r) => r.p1age === 55)!;
    expect(row.windfallAmt).toBe(40000);
    expect(row.windfallLabels).toContain('Inheritance');
    expect(row.windfallLabels).toContain('Gift');
  });
});

describe('long-term care', () => {
  it('drops events with no duration, no cost, or no onset age', () => {
    const I: FireInputs = {
      ...BASE,
      longTermCareEvents: [
        { label: 'Real', person: 'p1', onsetAge: 80, durationYears: 2, monthlyCost: 6000, insuranceMonthlyBenefit: 0 },
        { label: 'No duration', person: 'p1', onsetAge: 80, durationYears: 0, monthlyCost: 6000, insuranceMonthlyBenefit: 0 },
        { label: 'No cost', person: 'p1', onsetAge: 80, durationYears: 2, monthlyCost: 0, insuranceMonthlyBenefit: 0 },
        { label: 'No onset', person: 'p1', onsetAge: 0, durationYears: 2, monthlyCost: 6000, insuranceMonthlyBenefit: 0 },
      ],
    };
    expect(getLongTermCareEvents(I).map((e) => e.label)).toEqual(['Real']);
  });

  it('adds the net monthly cost to the retirement draw during the onset window', () => {
    const I: FireInputs = {
      ...BASE,
      p1RetireAge: 60, p2RetireAge: 60,
      longTermCareEvents: [
        { label: 'Assisted living', person: 'p1', onsetAge: 80, durationYears: 3, monthlyCost: 6000, insuranceMonthlyBenefit: 0 },
      ],
    };
    const proj = calcProjection(I);
    const before = proj.find((r) => r.p1age === 79)!;
    const during = proj.find((r) => r.p1age === 81)!;
    const after = proj.find((r) => r.p1age === 84)!;
    expect(before.ltcCost).toBe(0);
    expect(during.ltcCost).toBeGreaterThan(0);
    expect(after.ltcCost).toBe(0);
    // grossNeed includes it, so the retirement draw is visibly higher during the episode
    expect(during.grossNeed - during.totalHC - during.annualHousingCost).toBeCloseTo(during.ltcCost + (I.annualSpend || 0), 0);
  });

  it('covers exactly [onsetAge, onsetAge + durationYears)', () => {
    const I: FireInputs = {
      ...BASE,
      p1RetireAge: 60, p2RetireAge: 60,
      longTermCareEvents: [
        { label: 'X', person: 'p1', onsetAge: 80, durationYears: 2, monthlyCost: 6000, insuranceMonthlyBenefit: 0 },
      ],
    };
    const proj = calcProjection(I);
    expect(proj.find((r) => r.p1age === 79)!.ltcCost).toBe(0);
    expect(proj.find((r) => r.p1age === 80)!.ltcCost).toBeGreaterThan(0);
    expect(proj.find((r) => r.p1age === 81)!.ltcCost).toBeGreaterThan(0);
    expect(proj.find((r) => r.p1age === 82)!.ltcCost).toBe(0);
  });

  it('nets out the insurance benefit, floored at 0', () => {
    const generous: FireInputs = {
      ...BASE, p1RetireAge: 60, p2RetireAge: 60,
      longTermCareEvents: [{ label: 'X', person: 'p1', onsetAge: 80, durationYears: 2, monthlyCost: 6000, insuranceMonthlyBenefit: 6000 }],
    };
    const uninsured: FireInputs = {
      ...BASE, p1RetireAge: 60, p2RetireAge: 60,
      longTermCareEvents: [{ label: 'X', person: 'p1', onsetAge: 80, durationYears: 2, monthlyCost: 6000, insuranceMonthlyBenefit: 0 }],
    };
    const overInsured: FireInputs = {
      ...BASE, p1RetireAge: 60, p2RetireAge: 60,
      longTermCareEvents: [{ label: 'X', person: 'p1', onsetAge: 80, durationYears: 2, monthlyCost: 6000, insuranceMonthlyBenefit: 90000 }],
    };
    // The benefit equals today's cost but is a fixed amount, so by then inflation has shrunk it below the cost.
    const cost = calcProjection(uninsured).find((r) => r.p1age === 80)!.ltcCost;
    expect(calcProjection(generous).find((r) => r.p1age === 80)!.ltcCost).toBeCloseTo(cost - fixedSum(72000, 40), -0.5);
    expect(calcProjection({ ...generous, inflation: 0, healthcareInflationExcess: 0 }).find((r) => r.p1age === 80)!.ltcCost).toBe(0);
    expect(calcProjection(uninsured).find((r) => r.p1age === 80)!.ltcCost).toBeGreaterThan(0);
    // A benefit larger than the cost floors at 0 rather than paying the household extra
    expect(calcProjection(overInsured).find((r) => r.p1age === 80)!.ltcCost).toBe(0);
  });

  it("gates on the tagged person's own age, not p1's", () => {
    const I: FireInputs = {
      ...BASE,
      p1RetireAge: 60, p2RetireAge: 60,
      longTermCareEvents: [
        { label: "P2's care", person: 'p2', onsetAge: 82, durationYears: 2, monthlyCost: 6000, insuranceMonthlyBenefit: 0 },
      ],
    };
    // BASE: p1Age 40, p2Age 38 — a 2-year gap, so p2 hits 82 two years after p1 does
    const proj = calcProjection(I);
    const whenP1Is82 = proj.find((r) => r.p1age === 82)!;
    const whenP2Is82 = proj.find((r) => r.p2age === 82)!;
    expect(whenP1Is82.ltcCost).toBe(0);
    expect(whenP2Is82.ltcCost).toBeGreaterThan(0);
  });

  it('grows the net cost with the healthcare inflation excess', () => {
    const flat: FireInputs = {
      ...BASE, p1RetireAge: 60, p2RetireAge: 60, healthcareInflationExcess: 0,
      longTermCareEvents: [{ label: 'X', person: 'p1', onsetAge: 80, durationYears: 5, monthlyCost: 6000, insuranceMonthlyBenefit: 0 }],
    };
    const grown: FireInputs = { ...flat, healthcareInflationExcess: 0.02 };
    const flatLate = calcProjection(flat).find((r) => r.p1age === 84)!;
    const grownLate = calcProjection(grown).find((r) => r.p1age === 84)!;
    expect(grownLate.ltcCost).toBeGreaterThan(flatLate.ltcCost);
  });

  it('sums multiple events active in the same year and lists both labels', () => {
    const I: FireInputs = {
      ...BASE,
      p1RetireAge: 60, p2RetireAge: 60,
      longTermCareEvents: [
        { label: 'Memory care', person: 'p1', onsetAge: 80, durationYears: 3, monthlyCost: 6000, insuranceMonthlyBenefit: 0 },
        { label: "Spouse's nursing home", person: 'p2', onsetAge: 78, durationYears: 3, monthlyCost: 8000, insuranceMonthlyBenefit: 0 },
      ],
    };
    // BASE gap: p1 80 <-> p2 78, both active simultaneously
    const row = calcProjection(I).find((r) => r.p1age === 80)!;
    expect(row.ltcLabels).toContain('Memory care');
    expect(row.ltcLabels).toContain("Spouse's nursing home");
  });

  it('does not apply before anyone has retired, same as the rest of the retirement draw', () => {
    const I: FireInputs = {
      ...BASE,
      p1RetireAge: 90, p2RetireAge: 90, // never retires within the projection window
      longTermCareEvents: [{ label: 'X', person: 'p1', onsetAge: 45, durationYears: 3, monthlyCost: 6000, insuranceMonthlyBenefit: 0 }],
    };
    const row = calcProjection(I).find((r) => r.p1age === 46)!;
    expect(row.p1ret).toBe(false);
    expect(row.grossNeed).toBe(0);
  });

  it('is treated as rigid, not discretionary, by the spending-flexibility split', () => {
    const I: FireInputs = {
      ...BASE, p1RetireAge: 60, p2RetireAge: 60,
      longTermCareEvents: [{ label: 'X', person: 'p1', onsetAge: 62, durationYears: 3, monthlyCost: 8000, insuranceMonthlyBenefit: 0 }],
    };
    const row = calcProjection(I).find((r) => r.p1age === 63)!;
    const split = splitDraw(row);
    // discretionary excludes HC, housing, and now LTC — flexedDraw at a cut multiple
    // should still fully fund the LTC portion, since it cannot be flexed away
    const cut = flexedDraw(split, 0.75);
    expect(cut).toBeGreaterThanOrEqual(split.total - split.discretionary);
  });
});

describe('pensionAnnualAmount', () => {
  const P = { label: 'X', person: 'p1' as const, monthlyAmount: 1000, startAge: 65, colaPct: 0, survivorContinuationPct: 0 };

  it('is 0 before the start age', () => {
    expect(pensionAnnualAmount(P, 64, 25, 0.03)).toBe(0);
  });

  it('pays the full monthly amount x 12 in year 0 (today), regardless of COLA', () => {
    expect(pensionAnnualAmount(P, 65, 0, 0.03)).toBeCloseTo(12000, 6);
    expect(pensionAnnualAmount({ ...P, colaPct: 1 }, 65, 0, 0.03)).toBeCloseTo(12000, 6);
  });

  it('a colaPct of 1 holds the real value flat no matter how many years out', () => {
    expect(pensionAnnualAmount({ ...P, colaPct: 1 }, 90, 25, 0.03)).toBeCloseTo(12000, 6);
    expect(pensionAnnualAmount({ ...P, colaPct: 1 }, 90, 50, 0.03)).toBeCloseTo(12000, 6);
  });

  it('a colaPct of 0 decays by the general inflation rate, compounded', () => {
    expect(pensionAnnualAmount(P, 90, 25, 0.03)).toBeCloseTo(12000 / Math.pow(1.03, 25), 6);
  });

  it('a fractional colaPct sits strictly between full decay and full preservation', () => {
    const decayed = pensionAnnualAmount(P, 90, 25, 0.03);
    const flat = pensionAnnualAmount({ ...P, colaPct: 1 }, 90, 25, 0.03);
    const half = pensionAnnualAmount({ ...P, colaPct: 0.5 }, 90, 25, 0.03);
    expect(half).toBeGreaterThan(decayed);
    expect(half).toBeLessThan(flat);
  });

  it('is insensitive to the general inflation rate when colaPct is 1', () => {
    const lowInfl = pensionAnnualAmount({ ...P, colaPct: 1 }, 90, 25, 0.02);
    const highInfl = pensionAnnualAmount({ ...P, colaPct: 1 }, 90, 25, 0.05);
    expect(lowInfl).toBeCloseTo(highInfl, 6);
    expect(lowInfl).toBeCloseTo(12000, 6);
  });
});

describe('pensions', () => {
  it('drops pensions with no monthly amount or no start age', () => {
    const I: FireInputs = {
      ...BASE,
      pensions: [
        { label: 'Real', person: 'p1', monthlyAmount: 1000, startAge: 65, colaPct: 0, survivorContinuationPct: 0 },
        { label: 'No amount', person: 'p1', monthlyAmount: 0, startAge: 65, colaPct: 0, survivorContinuationPct: 0 },
        { label: 'No start age', person: 'p1', monthlyAmount: 1000, startAge: 0, colaPct: 0, survivorContinuationPct: 0 },
      ],
    };
    expect(getPensions(I).map((p) => p.label)).toEqual(['Real']);
  });

  it('pays nothing before the start age and starts exactly at it', () => {
    const I: FireInputs = {
      ...BASE, p1RetireAge: 60, p2RetireAge: 60,
      pensions: [{ label: 'X', person: 'p1', monthlyAmount: 1000, startAge: 65, colaPct: 1, survivorContinuationPct: 0 }],
    };
    const proj = calcProjection(I);
    expect(proj.find((r) => r.p1age === 64)!.pensionIncome).toBe(0);
    expect(proj.find((r) => r.p1age === 65)!.pensionIncome).toBeGreaterThan(0);
  });

  it('reports the tax on pension income in ordinaryTax', () => {
    const I: FireInputs = {
      ...BASE, p1RetireAge: 60, p2RetireAge: 60,
      pensions: [{ label: 'X', person: 'p1', monthlyAmount: 3000, startAge: 65, colaPct: 1, survivorContinuationPct: 0 }],
    };
    const row = calcProjection(I).find((r) => r.p1age === 66)!;
    expect(row.pensionIncome).toBeGreaterThan(30_000);
    expect(row.ordinaryTax).toBeGreaterThanOrEqual(row.pensionIncome * row.retTaxRate - 1);
  });

  it('a fully-COLA pension (colaPct 1) holds its real value flat', () => {
    const I: FireInputs = {
      ...BASE, p1RetireAge: 60, p2RetireAge: 60,
      pensions: [{ label: 'X', person: 'p1', monthlyAmount: 1000, startAge: 65, colaPct: 1, survivorContinuationPct: 0 }],
    };
    const proj = calcProjection(I);
    const early = proj.find((r) => r.p1age === 65)!;
    const late = proj.find((r) => r.p1age === 80)!;
    expect(early.pensionIncome).toBeCloseTo(12000, 0);
    expect(late.pensionIncome).toBeCloseTo(12000, 0);
  });

  it('a fixed-nominal pension (colaPct 0) erodes in real terms', () => {
    const I: FireInputs = {
      ...BASE, p1RetireAge: 60, p2RetireAge: 60,
      pensions: [{ label: 'X', person: 'p1', monthlyAmount: 1000, startAge: 65, colaPct: 0, survivorContinuationPct: 0 }],
    };
    const proj = calcProjection(I);
    const early = proj.find((r) => r.p1age === 65)!;
    const late = proj.find((r) => r.p1age === 80)!;
    expect(late.pensionIncome).toBeLessThan(early.pensionIncome);
    // years elapsed since today (i), not since the pension's own start
    const i = 80 - BASE.p1Age;
    expect(late.pensionIncome).toBeCloseTo(12000 / Math.pow(1.03, i), 0);
  });

  it('a partial COLA sits between full erosion and full preservation', () => {
    const none: FireInputs = { ...BASE, p1RetireAge: 60, p2RetireAge: 60, pensions: [{ label: 'X', person: 'p1', monthlyAmount: 1000, startAge: 65, colaPct: 0, survivorContinuationPct: 0 }] };
    const half: FireInputs = { ...none, pensions: [{ ...none.pensions[0], colaPct: 0.5 }] };
    const full: FireInputs = { ...none, pensions: [{ ...none.pensions[0], colaPct: 1 }] };
    const at = (I: FireInputs) => calcProjection(I).find((r) => r.p1age === 80)!.pensionIncome;
    expect(at(none)).toBeLessThan(at(half));
    expect(at(half)).toBeLessThan(at(full));
  });

  it("gates on the tagged person's own age", () => {
    const I: FireInputs = {
      ...BASE, p1RetireAge: 60, p2RetireAge: 60,
      pensions: [{ label: "P2's pension", person: 'p2', monthlyAmount: 1000, startAge: 65, colaPct: 1, survivorContinuationPct: 0 }],
    };
    // BASE: p1Age 40, p2Age 38 — p2 turns 65 two years after p1 does
    const proj = calcProjection(I);
    expect(proj.find((r) => r.p1age === 65)!.pensionIncome).toBe(0);
    expect(proj.find((r) => r.p2age === 65)!.pensionIncome).toBeGreaterThan(0);
  });

  it('is taxed as fully ordinary income, not at the 85% SS inclusion', () => {
    // Same $36k/yr income, one from a fully-COLA pension (100% taxable), one from SS
    // (85% taxable). Full taxation needs a bigger gross-up to cover the same net need, so
    // the pension case must leave a *higher* netDraw for the identical income amount.
    const viaPension: FireInputs = {
      ...BASE, p1RetireAge: 60, p2RetireAge: 60, p1SS: 0, p2SS: 0,
      pensions: [{ label: 'X', person: 'p1', monthlyAmount: 3000, startAge: 60, colaPct: 1, survivorContinuationPct: 0 }],
    };
    const viaSS: FireInputs = {
      ...BASE, p1RetireAge: 60, p2RetireAge: 60, p1SS: 36000, p1SSAge: 60, p2SS: 0,
    };
    // BASE has a 2-year p1/p2 age gap, so p2 (retiring at 60) is only actually retired
    // once p1 reaches 62 — check a row where both are retired, or workingPartnerOffset
    // confounds the comparison.
    const pensionDraw = calcProjection(viaPension).find((r) => r.p1age === 63)!.netDraw;
    const ssDraw = calcProjection(viaSS).find((r) => r.p1age === 63)!.netDraw;
    expect(pensionDraw).toBeGreaterThan(ssDraw);
  });

  it('counts pension income in IRMAA MAGI', () => {
    const withPension: FireInputs = {
      ...BASE, p1RetireAge: 65, p2RetireAge: 65, p1Age: 65, p2Age: 65,
      pensions: [{ label: 'X', person: 'p1', monthlyAmount: 10000, startAge: 65, colaPct: 1, survivorContinuationPct: 0 }],
    };
    const withoutPension: FireInputs = { ...withPension, pensions: [] };
    const withRow = calcProjection(withPension)[0];
    const withoutRow = calcProjection(withoutPension)[0];
    // A large pension pushes MAGI up, which can only raise or hold the IRMAA surcharge
    expect(withRow.irmaaSurcharge).toBeGreaterThanOrEqual(withoutRow.irmaaSurcharge);
  });

  it('reduces the portfolio draw the same way Social Security does', () => {
    const noPension: FireInputs = { ...BASE, p1RetireAge: 60, p2RetireAge: 60 };
    const withPension: FireInputs = {
      ...noPension,
      pensions: [{ label: 'X', person: 'p1', monthlyAmount: 2000, startAge: 60, colaPct: 1, survivorContinuationPct: 0 }],
    };
    const without = calcProjection(noPension).find((r) => r.p1age === 61)!;
    const withIt = calcProjection(withPension).find((r) => r.p1age === 61)!;
    expect(withIt.netDraw).toBeLessThan(without.netDraw);
  });

  it('banks pension income claimed before anyone has retired, into the earner’s own account', () => {
    const I: FireInputs = {
      ...BASE,
      p1RetireAge: 70, p2RetireAge: 70, // neither retired yet at the pension's start age
      pensions: [{ label: 'X', person: 'p1', monthlyAmount: 2000, startAge: 55, colaPct: 1, survivorContinuationPct: 0 }],
    };
    const without: FireInputs = { ...I, pensions: [] };
    const withIt = calcProjection(I).find((r) => r.p1age === 56)!;
    const withoutIt = calcProjection(without).find((r) => r.p1age === 56)!;
    expect(withIt.p1ret).toBe(false);
    expect(withIt.p1Taxable).toBeGreaterThan(withoutIt.p1Taxable);
  });

  it('sums multiple simultaneous pensions and lists both labels', () => {
    const I: FireInputs = {
      ...BASE, p1RetireAge: 60, p2RetireAge: 60,
      pensions: [
        { label: "P1's pension", person: 'p1', monthlyAmount: 1000, startAge: 62, colaPct: 1, survivorContinuationPct: 0 },
        { label: "P2's pension", person: 'p2', monthlyAmount: 800, startAge: 60, colaPct: 1, survivorContinuationPct: 0 },
      ],
    };
    // BASE gap: p1 62 <-> p2 60, both active simultaneously
    const row = calcProjection(I).find((r) => r.p1age === 62)!;
    expect(row.pensionLabels).toContain("P1's pension");
    expect(row.pensionLabels).toContain("P2's pension");
    expect(row.pensionIncome).toBeGreaterThan(1000 * 12 * 0.9); // both contributing, roughly
  });
});

describe('NQDC', () => {
  it('drops deferrals with no amount or no payout year', () => {
    const I: FireInputs = {
      ...BASE,
      p1NqdcDeferrals: [
        { label: 'Real', amount: 50000, payoutYear: 2030 },
        { label: 'No amount', amount: 0, payoutYear: 2030 },
        { label: 'No payout year', amount: 50000, payoutYear: 0 },
      ],
    };
    expect(getP1NqdcDeferrals(I).map((d) => d.label)).toEqual(['Real']);
    expect(getP2NqdcDeferrals(I)).toEqual([]);
  });

  it('nqdcPaymentForYear sums only elections scheduled for exactly that year', () => {
    const deferrals = [
      { label: 'A', amount: 10000, payoutYear: 2030 },
      { label: 'B', amount: 20000, payoutYear: 2030 },
      { label: 'C', amount: 30000, payoutYear: 2031 },
    ];
    expect(nqdcPaymentForYear(deferrals, 2030)).toBe(30000);
    expect(nqdcPaymentForYear(deferrals, 2031)).toBe(30000);
    expect(nqdcPaymentForYear(deferrals, 2032)).toBe(0);
  });

  it('two elections with different payout years each produce their own scheduled amount as ordinary income in exactly their own payout year, and $0 in every other year — independently', () => {
    const I: FireInputs = {
      ...BASE, p1RetireAge: 60, p2RetireAge: 60,
      p1NqdcDeferrals: [{ label: 'Election A', amount: 50000, payoutYear: 2030 }],
      p2NqdcDeferrals: [{ label: 'Election B', amount: 75000, payoutYear: 2035 }],
    };
    const proj = calcProjection(I);
    const row2030 = proj.find((r) => r.year === 2030)!;
    const row2035 = proj.find((r) => r.year === 2035)!;
    expect(row2030.nqdcIncome).toBeCloseTo(fixedSum(50000, 2030 - proj[0].year), -0.5);
    expect(row2030.nqdcLabels).toBe('Election A');
    expect(row2035.nqdcIncome).toBeCloseTo(fixedSum(75000, 2035 - proj[0].year), -0.5);
    expect(row2035.nqdcLabels).toBe('Election B');
    // Exactly $0 in every other row — both elections, independently.
    for (const r of proj) {
      if (r.year !== 2030 && r.year !== 2035) {
        expect(r.nqdcIncome).toBe(0);
      }
    }
  });

  it('is not touched by a cash-short retirement waterfall actively drawing other accounts in the payout year', () => {
    const cashRich: FireInputs = {
      ...BASE, p2Enabled: 0, filingStatus: 'single',
      p1RetireAge: 55, p1Age: 55,
      p1Trad401kBalance: 2_000_000, p1TaxableBalance: 500_000, p1RothIraBalance: 500_000,
      p1HsaBalance: 100_000, p1CashBalance: 100_000, p1SS: 0,
      p1NqdcDeferrals: [{ label: 'Big payout', amount: 40000, payoutYear: 2030 }],
    };
    const cashShort: FireInputs = {
      ...cashRich,
      p1Trad401kBalance: 5000, p1TaxableBalance: 1000, p1RothIraBalance: 0,
      p1HsaBalance: 0, p1CashBalance: 0,
      annualSpend: 400000, // forces the waterfall to exhaust every account in the payout year
    };
    const rowRich = calcProjection(cashRich).find((r) => r.year === 2030)!;
    const rowShort = calcProjection(cashShort).find((r) => r.year === 2030)!;
    // Confirm the waterfall really is under stress in the cash-short case — every
    // waterfall-eligible balance exhausted to (or toward) $0, unlike the cash-rich case.
    expect(rowShort.combined).toBeLessThan(rowRich.combined);
    expect(rowShort.p1Total).toBeLessThan(50000);
    // NQDC's own payment is identical in both — same dollar figure, same year — regardless
    // of how hard the waterfall had to work that year.
    expect(rowRich.nqdcIncome).toBeCloseTo(fixedSum(40000, 2030 - calcProjection(cashRich)[0].year), -0.5);
    expect(rowShort.nqdcIncome).toBe(rowRich.nqdcIncome);
  });

  it('is fully taxable ordinary income, netted into netDraw the same way pension income is', () => {
    const noNqdc: FireInputs = { ...BASE, p1RetireAge: 60, p2RetireAge: 60 };
    const withNqdc: FireInputs = {
      ...noNqdc,
      p1NqdcDeferrals: [{ label: 'X', amount: 24000, payoutYear: 2026 + (61 - BASE.p1Age) }],
    };
    const without = calcProjection(noNqdc).find((r) => r.p1age === 61)!;
    const withIt = calcProjection(withNqdc).find((r) => r.p1age === 61)!;
    expect(withIt.nqdcIncome).toBeCloseTo(fixedSum(24000, 61 - BASE.p1Age), -0.5);
    expect(withIt.netDraw).toBeLessThan(without.netDraw);
  });

  it('takes inflation off a payout until its year, and none off one paid this year or with no inflation', () => {
    const paid = (payoutYear: number, inflation: number): number =>
      calcProjection({ ...BASE, inflation, p1NqdcDeferrals: [{ label: 'X', amount: 100000, payoutYear }] }).find((r) => r.year === payoutYear)!.nqdcIncome;
    const now = calcProjection(BASE)[0].year;
    expect(paid(now, 0.03)).toBe(100000);
    expect(paid(now + 20, 0)).toBe(100000);
    expect(paid(now + 20, 0.03)).toBe(55368);
  });

  it('banks NQDC income claimed before anyone has retired, into the earner’s own account', () => {
    const payoutYear = 2026 + (50 - BASE.p1Age);
    const I: FireInputs = {
      ...BASE,
      p1RetireAge: 70, p2RetireAge: 70, // neither retired yet at the payout year
      p1NqdcDeferrals: [{ label: 'X', amount: 40000, payoutYear }],
    };
    const without: FireInputs = { ...I, p1NqdcDeferrals: [] };
    const withIt = calcProjection(I).find((r) => r.year === payoutYear)!;
    const withoutIt = calcProjection(without).find((r) => r.year === payoutYear)!;
    expect(withIt.p1ret).toBe(false);
    expect(withIt.p1Taxable).toBeGreaterThan(withoutIt.p1Taxable);
  });

  it('an NQDC payout while retired and pre-Medicare is counted in ACA MAGI and SS provisional income in its payout year, and excluded in every other year', () => {
    const payoutYear = 2028;
    const withNqdc: FireInputs = {
      ...BASE, p2Enabled: 0, filingStatus: 'single',
      p1Age: 60, p1RetireAge: 62, p1LifeExp: 90,
      p1SS: 30000, p1SSAge: 62,
      benchmarkPremium: 20000, p1HCCost: 15000,
      // Spending comes from a MAGI-free taxable balance, so the NQDC payout is the only income in the comparison.
      p1Trad401kBalance: 0, p1TaxableBalance: 3_000_000, taxableGainFraction: 0,
      p1NqdcDeferrals: [{ label: 'Big payout', amount: 150000, payoutYear }],
    };
    const withoutNqdc: FireInputs = { ...withNqdc, p1NqdcDeferrals: [] };

    const projWith = calcProjection(withNqdc);
    const rowWith = projWith.find((r) => r.year === payoutYear)!;
    const rowWithout = calcProjection(withoutNqdc).find((r) => r.year === payoutYear)!;

    // Payout year: p1 is retired, pre-Medicare (62 < 65), and has claimed SS.
    expect(rowWith.p1ret).toBe(true);
    expect(rowWith.p1age).toBeLessThan(65);
    expect(rowWith.nqdcIncome).toBeCloseTo(fixedSum(150000, payoutYear - projWith[0].year), -0.5);
    expect(rowWith.ssTax).toBeGreaterThan(rowWithout.ssTax); // SS provisional income
    expect(rowWith.totalHC).toBeGreaterThan(rowWithout.totalHC); // ACA MAGI (benchmark-priced)

    // Excluded everywhere else: the payment amount itself is exactly $0 in every other row.
    for (const r of projWith) {
      if (r.year !== payoutYear) expect(r.nqdcIncome).toBe(0);
    }
  });

  it('an NQDC payout while retired at 65+ is counted in IRMAA MAGI and SS provisional income in its payout year, and excluded in every other year', () => {
    const payoutYear = 2028;
    const withNqdc: FireInputs = {
      ...BASE, p2Enabled: 0, filingStatus: 'single',
      p1Age: 65, p1RetireAge: 62, p1LifeExp: 90,
      p1SS: 30000, p1SSAge: 62,
      p1NqdcDeferrals: [{ label: 'Big payout', amount: 150000, payoutYear }],
    };
    const withoutNqdc: FireInputs = { ...withNqdc, p1NqdcDeferrals: [] };

    const projWith = calcProjection(withNqdc);
    const rowWith = projWith.find((r) => r.year === payoutYear)!;
    const rowWithout = calcProjection(withoutNqdc).find((r) => r.year === payoutYear)!;

    // Payout year: p1 is retired, Medicare-eligible (65+), and has claimed SS.
    expect(rowWith.p1ret).toBe(true);
    expect(rowWith.p1age).toBeGreaterThanOrEqual(65);
    expect(rowWith.nqdcIncome).toBeCloseTo(fixedSum(150000, payoutYear - projWith[0].year), -0.5);
    expect(rowWith.ssTax).toBeGreaterThan(rowWithout.ssTax); // SS provisional income
    expect(rowWith.irmaaSurcharge).toBeGreaterThan(rowWithout.irmaaSurcharge); // IRMAA MAGI

    // Excluded everywhere else: the payment amount itself is exactly $0 in every other row.
    for (const r of projWith) {
      if (r.year !== payoutYear) expect(r.nqdcIncome).toBe(0);
    }
  });
});

describe('Inherited IRA', () => {
  it('drops entries with no balance or no decedent death year', () => {
    const I: FireInputs = {
      ...BASE,
      p1InheritedIraEntries: [
        { label: 'Real', balance: 500000, decedentDeathYear: 2024, sourceType: 'traditional', rule: '10-year', hadBegunRMDs: 1 },
        { label: 'No balance', balance: 0, decedentDeathYear: 2024, sourceType: 'traditional', rule: '10-year', hadBegunRMDs: 1 },
        { label: 'No death year', balance: 500000, decedentDeathYear: 0, sourceType: 'traditional', rule: '10-year', hadBegunRMDs: 1 },
      ],
    };
    expect(getP1InheritedIraEntries(I).map((e) => e.label)).toEqual(['Real']);
    expect(getP2InheritedIraEntries(I)).toEqual([]);
  });

  it('inheritedIraInitialDivisor anchors on the beneficiary\'s own age in the first distribution year (decedentDeathYear + 1)', () => {
    const entry: FireInputs['p1InheritedIraEntries'][number] =
      { label: 'X', balance: 500000, decedentDeathYear: 2024, sourceType: 'traditional', rule: '10-year', hadBegunRMDs: 1 };
    // Beneficiary is 40 as of currentYear 2024 -> 41 in the first distribution year, 2025.
    expect(inheritedIraInitialDivisor(entry, 40, 2024)).toBe(singleLifeExpectancy(41));
  });

  it('inheritedIraDistributionForYear: 10-year Roth never owes annual RMDs, even with hadBegunRMDs; stretch Roth still does', () => {
    const roth10: FireInputs['p1InheritedIraEntries'][number] =
      { label: 'R', balance: 100000, decedentDeathYear: 2024, sourceType: 'roth', rule: '10-year', hadBegunRMDs: 1 };
    for (let year = 2025; year <= 2033; year++) {
      expect(inheritedIraDistributionForYear(roth10, year, 36.1, 100000).distribution).toBe(0);
    }
    expect(inheritedIraDistributionForYear(roth10, 2034, 36.1, 100000).distribution).toBe(100000);
    const rothStretch = { ...roth10, rule: 'stretch' as const };
    expect(inheritedIraDistributionForYear(rothStretch, 2025, 36.1, 100000).distribution).toBeGreaterThan(0);
  });

  it('inheritedIraDistributionForYear: 10-year + hadBegunRMDs — nonzero annual RMD in years 1-9, then year 10 empties whatever remains, satisfying (not adding to) that year\'s RMD', () => {
    const entry: FireInputs['p1InheritedIraEntries'][number] =
      { label: 'X', balance: 500000, decedentDeathYear: 2024, sourceType: 'traditional', rule: '10-year', hadBegunRMDs: 1 };
    const divisor = inheritedIraInitialDivisor(entry, 40, 2024);
    let bal = 500000;
    for (let year = 2025; year <= 2033; year++) {
      const r = inheritedIraDistributionForYear(entry, year, divisor, bal);
      expect(r.distribution).toBeGreaterThan(0);
      expect(r.taxableIncome).toBe(r.distribution);
      bal -= r.distribution;
    }
    expect(bal).toBeGreaterThan(0); // still money left going into year 10
    const yr10 = inheritedIraDistributionForYear(entry, 2034, divisor, bal);
    expect(yr10.distribution).toBeCloseTo(bal, 6); // the whole remainder, not RMD + remainder
    // Once the tracked balance is actually exhausted (the real projection loop's own
    // state), nothing more is ever distributed again.
    expect(inheritedIraDistributionForYear(entry, 2035, divisor, 0).distribution).toBe(0);
    // Any year >= 10 sweeps out whatever balance remains immediately (not just exactly
    // year 10) — a defensive property, not a scenario the real projection loop reaches
    // (its own balance is already 0 by year 11 in the normal case above).
    expect(inheritedIraDistributionForYear(entry, 2036, divisor, 10000).distribution).toBe(10000);
  });

  it('inheritedIraDistributionForYear: a payout that would leave under $1 takes the whole balance, so no cents stay behind to grow', () => {
    const entry: FireInputs['p1InheritedIraEntries'][number] =
      { label: 'X', balance: 1000, decedentDeathYear: 2024, sourceType: 'traditional', rule: '10-year', hadBegunRMDs: 1 };
    for (const left of [1000.37, 1000.62, 0.4]) {
      expect(inheritedIraDistributionForYear(entry, 2034, 40, left)).toEqual({ distribution: left, taxableIncome: left });
    }
    expect(inheritedIraDistributionForYear({ ...entry, rule: 'stretch' }, 2064, 40, 250.3).distribution).toBe(250.3);
    expect(inheritedIraDistributionForYear(entry, 2030, 40, 1000.37).distribution).toBe(Math.round(1000.37 / 35));
  });

  it('projection: an emptied inherited IRA never comes back, in the balance, the payout or the phase', () => {
    for (const balance of [20000, 20123, 47777]) for (const sourceType of ['traditional', 'roth'] as const) {
      const proj = calcProjection({
        ...BASE, currentYear: 2026, p1Age: 40, p1LifeExp: 95,
        p1InheritedIraEntries: [{ label: 'X', balance, decedentDeathYear: 2024, sourceType, rule: '10-year', hadBegunRMDs: 1 }],
      });
      const after = proj.filter((r) => r.year > 2034);
      expect(after.length).toBeGreaterThan(20);
      expect(after.every((r) => r.p1InheritedIraBalance === 0 && r.p1InheritedIraDist === 0 && !r.phase.includes('Inherited IRA'))).toBe(true);
    }
  });

  it('inheritedIraDistributionForYear: 10-year + hadBegunRMDs false — $0 in years 1-9, full remaining balance in year 10', () => {
    const entry: FireInputs['p1InheritedIraEntries'][number] =
      { label: 'X', balance: 500000, decedentDeathYear: 2024, sourceType: 'traditional', rule: '10-year', hadBegunRMDs: 0 };
    const divisor = inheritedIraInitialDivisor(entry, 40, 2024);
    for (let year = 2025; year <= 2033; year++) {
      expect(inheritedIraDistributionForYear(entry, year, divisor, 500000).distribution).toBe(0);
    }
    expect(inheritedIraDistributionForYear(entry, 2034, divisor, 500000).distribution).toBe(500000);
  });

  it('inheritedIraDistributionForYear: stretch — fixed-then-decremented single-life-expectancy divisor, no forced final-year emptying', () => {
    const entry: FireInputs['p1InheritedIraEntries'][number] =
      { label: 'X', balance: 500000, decedentDeathYear: 2024, sourceType: 'traditional', rule: 'stretch', hadBegunRMDs: 0 };
    const divisor = inheritedIraInitialDivisor(entry, 40, 2024); // singleLifeExpectancy(41)
    const y1 = inheritedIraDistributionForYear(entry, 2025, divisor, 500000);
    expect(y1.distribution).toBeCloseTo(500000 / divisor, 0);
    const balAfterY1 = 500000 - y1.distribution;
    const y2 = inheritedIraDistributionForYear(entry, 2026, divisor, balAfterY1);
    // Divisor decremented by exactly 1.0 — not a fresh table lookup at the (older) current age.
    expect(y2.distribution).toBeCloseTo(balAfterY1 / (divisor - 1), 0);
    // Far beyond a 10-year window (but before the divisor would hit its floor): still a
    // partial (not full) distribution.
    const farOut = inheritedIraDistributionForYear(entry, 2025 + 30, divisor, 10000);
    expect(farOut.distribution).toBeGreaterThan(0);
    expect(farOut.distribution).toBeLessThan(10000);
    // Once decades of decrementing would drive the divisor below 1.0, it floors at 1.0 (the
    // decrementing single-life-expectancy method's own floor, independent of RMD_TABLE) —
    // at that floor the "RMD" is the entire balance, not a bug.
    const atFloor = inheritedIraDistributionForYear(entry, 2025 + 60, divisor, 10000);
    expect(atFloor.distribution).toBe(10000);
  });

  it('inheritedIraDistributionForYear: a malformed hadBegunRMDs/sourceType value (only reachable via hand-edited/migrated data, never through the UI\'s own dropdowns) defaults to the conservative (more-taxed) branch, not the permissive one', () => {
    // hadBegunRMDs is 0|1 and sourceType is 'traditional'|'roth' at the TypeScript level —
    // `as any` below simulates the one way either could ever hold anything else: a
    // hand-edited or migrated active.json/scenarios.json bypassing TypeScript entirely
    // (same reachability shape as accounts.ts's resolveSeppSourceKind, already documented
    // as accepted elsewhere in this codebase).
    const divisor = inheritedIraInitialDivisor(
      { label: 'X', balance: 500000, decedentDeathYear: 2024, sourceType: 'traditional', rule: '10-year', hadBegunRMDs: 1 },
      40, 2024,
    );
    const malformedHadBegunRMDs: FireInputs['p1InheritedIraEntries'][number] = {
      label: 'X', balance: 500000, decedentDeathYear: 2024, sourceType: 'traditional', rule: '10-year',
      hadBegunRMDs: 2 as unknown as 0 | 1,
    };
    // A well-typed `hadBegunRMDs: 0` produces $0 in years 1-9 (see the test above) — the
    // malformed value must NOT silently fall into that same permissive treatment.
    const malformed = inheritedIraDistributionForYear(malformedHadBegunRMDs, 2025, divisor, 500000);
    expect(malformed.distribution).toBeGreaterThan(0);

    const malformedSourceType: FireInputs['p1InheritedIraEntries'][number] = {
      label: 'X', balance: 500000, decedentDeathYear: 2024, rule: '10-year', hadBegunRMDs: 1,
      sourceType: 'inherited' as unknown as 'traditional' | 'roth',
    };
    const r = inheritedIraDistributionForYear(malformedSourceType, 2025, divisor, 500000);
    // A well-typed `sourceType: 'roth'` produces taxableIncome 0 — the malformed value
    // must NOT silently fall into that same tax-free treatment.
    expect(r.distribution).toBeGreaterThan(0);
    expect(r.taxableIncome).toBe(r.distribution);
  });

  it('projection: $500k traditional 10-year-with-RMDs entry (decedent died 2024) produces a nonzero RMD in 2025-2033 and empties fully in 2034 — every distribution feeding ordinary income and the MAGI/provisional-income bases', () => {
    const I: FireInputs = {
      ...BASE, p2Enabled: 0, filingStatus: 'single',
      currentYear: 2024, p1Age: 63, p1RetireAge: 60, p1LifeExp: 95,
      p1SS: 24000, p1SSAge: 64,
      benchmarkPremium: 20000, p1HCCost: 15000,
      // Spending comes from a MAGI-free taxable balance, so the inherited IRA is the only income in the comparison.
      p1Trad401kBalance: 0, p1TaxableBalance: 6_000_000, taxableGainFraction: 0,
      p1InheritedIraEntries: [
        // Large enough that its own RMD alone pushes 2027's MAGI over the lowest IRMAA
        // tier ($109,000 single) — the worked example's own $500k is plenty to prove
        // "nonzero" and "empties in year 10", but IRMAA needs a bigger base to cross.
        { label: 'Inherited from Dad', balance: 3000000, decedentDeathYear: 2024, sourceType: 'traditional', rule: '10-year', hadBegunRMDs: 1 },
      ],
    };
    const without: FireInputs = { ...I, p1InheritedIraEntries: [] };
    const proj = calcProjection(I);
    const projWithout = calcProjection(without);

    for (let year = 2025; year <= 2033; year++) {
      const row = proj.find((r) => r.year === year)!;
      expect(row.p1InheritedIraDist).toBeGreaterThan(0);
      // 100% traditional -> the entire distribution is ordinary income.
      expect(row.inheritedIraIncome).toBeCloseTo(row.p1InheritedIraDist, 2);
    }

    const row2033 = proj.find((r) => r.year === 2033)!;
    const row2034 = proj.find((r) => r.year === 2034)!;
    // Year 10 distributes exactly what remained at the end of year 9 — not RMD + remainder.
    expect(row2034.p1InheritedIraDist).toBeCloseTo(row2033.p1InheritedIraBalance, 2);
    expect(row2034.p1InheritedIraBalance).toBeCloseTo(0, 2);
    const row2035 = proj.find((r) => r.year === 2035)!;
    expect(row2035.p1InheritedIraDist).toBe(0);

    // Pre-Medicare, claiming SS (age 64, 2025): SS provisional income and ACA MAGI.
    const rowAcaWith = proj.find((r) => r.year === 2025)!;
    const rowAcaWithout = projWithout.find((r) => r.year === 2025)!;
    expect(rowAcaWith.p1age).toBeLessThan(65);
    expect(rowAcaWith.ssTax).toBeGreaterThan(rowAcaWithout.ssTax);
    expect(rowAcaWith.totalHC).toBeGreaterThan(rowAcaWithout.totalHC);

    // Medicare-eligible (age 66, 2027): IRMAA MAGI, still claiming SS.
    const rowIrmaaWith = proj.find((r) => r.year === 2027)!;
    const rowIrmaaWithout = projWithout.find((r) => r.year === 2027)!;
    expect(rowIrmaaWith.p1age).toBeGreaterThanOrEqual(65);
    expect(rowIrmaaWith.irmaaSurcharge).toBeGreaterThan(rowIrmaaWithout.irmaaSurcharge);
    // NIIT is priced on the settled irmaaMagi (projection.ts) — it inherits
    // this same otherIncomeExclConv addition automatically, as nqdcIncome does,
    // rather than a dedicated NIIT-triggering fixture.
  });

  it('projection: stretch (EDB) entry produces single-life-expectancy annual distributions with no year-10 (or any other) forced emptying', () => {
    const I: FireInputs = {
      ...BASE, p2Enabled: 0, filingStatus: 'single',
      currentYear: 2024, p1Age: 40, p1RetireAge: 60, p1LifeExp: 95,
      p1InheritedIraEntries: [
        { label: 'Spousal stretch', balance: 500000, decedentDeathYear: 2024, sourceType: 'traditional', rule: 'stretch', hadBegunRMDs: 0 },
      ],
    };
    const proj = calcProjection(I);
    for (let year = 2025; year <= 2040; year++) {
      const row = proj.find((r) => r.year === year)!;
      expect(row.p1InheritedIraDist).toBeGreaterThan(0);
    }
    const row2033 = proj.find((r) => r.year === 2033)!;
    const row2034 = proj.find((r) => r.year === 2034)!; // would be the 10-year rule's forced-emptying year
    // No forced full payout at year 10 — the distribution is still a small fraction of the
    // balance, and a substantial balance remains afterward.
    expect(row2034.p1InheritedIraDist).toBeLessThan(row2033.p1InheritedIraBalance * 0.5);
    expect(row2034.p1InheritedIraBalance).toBeGreaterThan(0);
  });

  it('no cross-contamination: two entries (10-year and stretch) on the same person sum independently, and split across p1/p2 stay independent', () => {
    const tenYear: FireInputs['p1InheritedIraEntries'][number] =
      { label: 'Ten year', balance: 300000, decedentDeathYear: 2024, sourceType: 'traditional', rule: '10-year', hadBegunRMDs: 1 };
    const stretch: FireInputs['p1InheritedIraEntries'][number] =
      { label: 'Stretch', balance: 200000, decedentDeathYear: 2024, sourceType: 'traditional', rule: 'stretch', hadBegunRMDs: 0 };
    const base: FireInputs = {
      ...BASE, p2Enabled: 0, filingStatus: 'single',
      currentYear: 2024, p1Age: 40, p1RetireAge: 60, p1LifeExp: 95,
    };
    const soloTenYear = calcProjection({ ...base, p1InheritedIraEntries: [tenYear] });
    const soloStretch = calcProjection({ ...base, p1InheritedIraEntries: [stretch] });
    const both = calcProjection({ ...base, p1InheritedIraEntries: [tenYear, stretch] });
    for (let year = 2025; year <= 2034; year++) {
      const a = soloTenYear.find((r) => r.year === year)!.p1InheritedIraDist;
      const b = soloStretch.find((r) => r.year === year)!.p1InheritedIraDist;
      const combined = both.find((r) => r.year === year)!.p1InheritedIraDist;
      expect(combined).toBeCloseTo(a + b, 2);
    }

    // Split across p1/p2: p1's 10-year entry empties by year 10; p2's stretch entry doesn't
    // — and neither person's aggregate is affected by the other's entry/rule.
    const p2on: FireInputs = {
      ...base, p2Enabled: 1, p2Age: 40, p2RetireAge: 60, p2LifeExp: 95,
      p1InheritedIraEntries: [tenYear],
      p2InheritedIraEntries: [stretch],
    };
    const projSplit = calcProjection(p2on);
    const row2034 = projSplit.find((r) => r.year === 2034)!;
    expect(row2034.p1InheritedIraBalance).toBeCloseTo(0, 2);
    expect(row2034.p2InheritedIraBalance).toBeGreaterThan(0);
    // p1's own distribution total across the window matches the solo 10-year-only run.
    for (let year = 2025; year <= 2034; year++) {
      expect(projSplit.find((r) => r.year === year)!.p1InheritedIraDist)
        .toBeCloseTo(soloTenYear.find((r) => r.year === year)!.p1InheritedIraDist, 2);
    }
  });

  it('inherited Roth: balance still depletes on the forced schedule, but contributes exactly $0 to ordinary income, ACA MAGI, IRMAA MAGI, SS provisional income, and NIIT MAGI', () => {
    const I: FireInputs = {
      ...BASE, p2Enabled: 0, filingStatus: 'single',
      currentYear: 2024, p1Age: 63, p1RetireAge: 60, p1LifeExp: 95,
      p1SS: 24000, p1SSAge: 64,
      benchmarkPremium: 20000, p1HCCost: 15000,
      // Zero every same-year-MAGI-capturing balance (rothIra, hsa, roth401k, 457b,
      // solo401k, sepIra, simpleIra — accounts.ts's capturesSameYearMagi) so the
      // retirement waterfall's own year-end settlement (step7bSettleYear,
      // projection.ts) has nothing to correct regardless of how much cash this entry's
      // distribution frees up — isolating the comparison below to exactly the pre-draw
      // MAGI/provisional-income wiring this test means to check, not an indirect,
      // legitimate side effect of avoided pre-tax withdrawals elsewhere.
      p1RothIraBalance: 0, p1HsaBalance: 0, p1Roth401kBalance: 0, p1457bBalance: 0,
      p1Solo401kBalance: 0, p1SepIraBalance: 0, p1SimpleIraBalance: 0, p1Trad401kBalance: 0, taxableGainFraction: 0,
      p1InheritedIraEntries: [
        { label: 'Inherited Roth', balance: 500000, decedentDeathYear: 2024, sourceType: 'roth', rule: 'stretch', hadBegunRMDs: 1 },
      ],
    };
    const without: FireInputs = { ...I, p1InheritedIraEntries: [] };
    const proj = calcProjection(I);
    const projWithout = calcProjection(without);

    for (let year = 2025; year <= 2034; year++) {
      const row = proj.find((r) => r.year === year)!;
      expect(row.p1InheritedIraDist).toBeGreaterThan(0); // still depletes on schedule
      expect(row.inheritedIraIncome).toBe(0); // but $0 of it is ordinary income
    }

    for (let year = 2025; year <= 2033; year++) {
      const w = proj.find((r) => r.year === year)!;
      const wo = projWithout.find((r) => r.year === year)!;
      expect(w.ssTax).toBeCloseTo(wo.ssTax, 6); // SS provisional income unaffected
      expect(w.totalHC).toBeCloseTo(wo.totalHC, 6); // ACA MAGI unaffected
      expect(w.irmaaSurcharge).toBeCloseTo(wo.irmaaSurcharge, 6); // IRMAA MAGI unaffected
      expect(w.niit).toBeCloseTo(wo.niit, 6); // NIIT MAGI unaffected
      // ordinaryTax itself is not asserted here — it also reflects how much the waterfall
      // drew from other pre-tax accounts, which a Roth entry's cash can legitimately
      // reduce (less pre-tax withdrawal needed to cover the same spending need); that's a
      // real, correct side effect of the extra cash arriving, not a MAGI-wiring question.
      // inheritedIraIncome === 0 above is the direct, unambiguous proof this entry
      // contributes nothing to ordinary income itself.
    }
    // The money still lands in the household — banked into taxable pre-retirement, or (once
    // retired, as here) netting against the portfolio draw.
    const row2025 = proj.find((r) => r.year === 2025)!;
    const row2025Without = projWithout.find((r) => r.year === 2025)!;
    expect(row2025.netDraw).toBeLessThan(row2025Without.netDraw);
  });

  it('growth: the tracked balance compounds between distributions, not flat/undiscounted', () => {
    const I: FireInputs = {
      ...BASE, p2Enabled: 0, filingStatus: 'single',
      currentYear: 2024, p1Age: 40, p1RetireAge: 60, p1LifeExp: 95,
      returnAccum: 0.07,
      p1InheritedIraEntries: [
        { label: 'Stretch', balance: 500000, decedentDeathYear: 2024, sourceType: 'traditional', rule: 'stretch', hadBegunRMDs: 0 },
      ],
    };
    const proj = calcProjection(I);
    const row2025 = proj.find((r) => r.year === 2025)!;
    const row2026 = proj.find((r) => r.year === 2026)!;
    // Without growth, row2026's balance would equal exactly row2025's balance minus
    // row2026's own distribution — with growth applied, it's strictly greater...
    expect(row2026.p1InheritedIraBalance).toBeGreaterThan(row2025.p1InheritedIraBalance - row2026.p1InheritedIraDist);
    // ...and matches the same real-return assumption every other balance in this
    // projection compounds at (neither person is retired here, so realRet('accum')),
    // applied to the balance after row2026's own distribution is taken out — the same
    // subtract-then-compound order every RMD-applicable balance already uses.
    const rr = realRet(I, 'accum');
    const expected2026 = (row2025.p1InheritedIraBalance - row2026.p1InheritedIraDist) * (1 + rr);
    // Precision 0 (not 2): each intermediate figure in the loop is itself r2-rounded, so
    // small cent-level rounding accumulates by 2026 — the point here is confirming the
    // real-return compounding mechanism, not exact-cent reproduction.
    expect(row2026.p1InheritedIraBalance).toBeCloseTo(expected2026, 0);
  });
});

describe('RSU grants', () => {
  it('drops grants with no vest value, no start age, or a malformed age window', () => {
    const I: FireInputs = {
      ...BASE,
      p1RsuGrants: [
        { label: 'Real', annualVestValue: 20000, startAge: 45, endAge: 49 },
        { label: 'No value', annualVestValue: 0, startAge: 45, endAge: 49 },
        { label: 'No start age', annualVestValue: 20000, startAge: 0, endAge: 49 },
        { label: 'End at start', annualVestValue: 20000, startAge: 45, endAge: 45 },
        { label: 'End before start', annualVestValue: 20000, startAge: 45, endAge: 40 },
      ],
    };
    expect(getP1RSUGrants(I).map((g) => g.label)).toEqual(['Real']);
  });

  it('sums multiple usable grants for the same person', () => {
    const I: FireInputs = {
      ...BASE,
      p2RsuGrants: [
        { label: 'A', annualVestValue: 10000, startAge: 38, endAge: 45 },
        { label: 'B', annualVestValue: 15000, startAge: 40, endAge: 50 },
      ],
    };
    expect(getP2RSUGrants(I).reduce((s, g) => s + g.annualVestValue, 0)).toBe(25000);
  });

  it('is inactive before startAge and lands net of tax once active', () => {
    const I: FireInputs = {
      ...BASE, p1RetireAge: 90, p2RetireAge: 90,
      p1RsuGrants: [{ label: 'RSU', annualVestValue: 40000, startAge: 45, endAge: 50 }],
    };
    const without: FireInputs = { ...I, p1RsuGrants: [] };
    const before = calcProjection(I).find((r) => r.p1age === 44)!;
    const beforeWithout = calcProjection(without).find((r) => r.p1age === 44)!;
    expect(before.p1Taxable).toBeCloseTo(beforeWithout.p1Taxable, 6);

    const active = calcProjection(I).find((r) => r.p1age === 45)!;
    const activeWithout = calcProjection(without).find((r) => r.p1age === 45)!;
    const delta = active.p1Taxable - activeWithout.p1Taxable;
    expect(delta).toBeGreaterThan(0);
    expect(delta).toBeLessThan(40000); // net of tax, less than the gross vest
  });

  it('P2: is inactive before startAge and lands net of tax once active', () => {
    const I: FireInputs = {
      ...BASE, p1RetireAge: 90, p2RetireAge: 90,
      p2RsuGrants: [{ label: 'RSU', annualVestValue: 40000, startAge: 43, endAge: 48 }],
    };
    const without: FireInputs = { ...I, p2RsuGrants: [] };
    const before = calcProjection(I).find((r) => r.p2age === 42)!;
    const beforeWithout = calcProjection(without).find((r) => r.p2age === 42)!;
    expect(before.p2Taxable).toBeCloseTo(beforeWithout.p2Taxable, 6);

    const active = calcProjection(I).find((r) => r.p2age === 43)!;
    const activeWithout = calcProjection(without).find((r) => r.p2age === 43)!;
    const delta = active.p2Taxable - activeWithout.p2Taxable;
    expect(delta).toBeGreaterThan(0);
    expect(delta).toBeLessThan(40000); // net of tax, less than the gross vest
  });

  it('halts exactly at endAge (half-open) — only compounds the earlier deposit, no new one', () => {
    const I: FireInputs = {
      ...BASE, p1RetireAge: 90, p2RetireAge: 90,
      p1RsuGrants: [{ label: 'RSU', annualVestValue: 40000, startAge: 45, endAge: 46 }],
    };
    const without: FireInputs = { ...I, p1RsuGrants: [] };
    const proj = calcProjection(I);
    const projWithout = calcProjection(without);
    const delta45 = proj.find((r) => r.p1age === 45)!.p1Taxable - projWithout.find((r) => r.p1age === 45)!.p1Taxable;
    const delta46 = proj.find((r) => r.p1age === 46)!.p1Taxable - projWithout.find((r) => r.p1age === 46)!.p1Taxable;
    expect(delta45).toBeGreaterThan(0);
    expect(delta46).toBeGreaterThan(delta45); // still compounds
    expect(delta46).toBeLessThan(delta45 * 1.2); // growth only, not a second deposit
  });

  it('P2: halts exactly at endAge (half-open) — only compounds the earlier deposit, no new one', () => {
    const I: FireInputs = {
      ...BASE, p1RetireAge: 90, p2RetireAge: 90,
      p2RsuGrants: [{ label: 'RSU', annualVestValue: 40000, startAge: 43, endAge: 44 }],
    };
    const without: FireInputs = { ...I, p2RsuGrants: [] };
    const proj = calcProjection(I);
    const projWithout = calcProjection(without);
    const delta43 = proj.find((r) => r.p2age === 43)!.p2Taxable - projWithout.find((r) => r.p2age === 43)!.p2Taxable;
    const delta44 = proj.find((r) => r.p2age === 44)!.p2Taxable - projWithout.find((r) => r.p2age === 44)!.p2Taxable;
    expect(delta43).toBeGreaterThan(0);
    expect(delta44).toBeGreaterThan(delta43); // still compounds
    expect(delta44).toBeLessThan(delta43 * 1.2); // growth only, not a second deposit
  });

  it('halts when that person retires', () => {
    const I: FireInputs = {
      ...BASE, p1RetireAge: 46, p2RetireAge: 90, p1TaxableBalance: 500000, p2TaxableBalance: 500000,
      p1RsuGrants: [{ label: 'RSU', annualVestValue: 40000, startAge: 45, endAge: 55 }],
    };
    const without: FireInputs = { ...I, p1RsuGrants: [] };
    const activeRow = calcProjection(I).find((r) => r.p1age === 45)!;
    const activeRowWithout = calcProjection(without).find((r) => r.p1age === 45)!;
    expect(activeRow.p1Taxable).toBeGreaterThan(activeRowWithout.p1Taxable);

    const retiredRow = calcProjection(I).find((r) => r.p1age === 46)!;
    expect(retiredRow.p1ret).toBe(true);
    const retiredRowWithout = calcProjection(without).find((r) => r.p1age === 46)!;
    // netDraw no longer includes RSU at all (see the working-partner-offset tests below),
    // so this holds trivially either way — kept as a sanity check, not the discriminator.
    expect(retiredRow.netDraw).toBeCloseTo(retiredRowWithout.netDraw, 0);

    // The discriminator: once retired, no further RSU deposits land, so the "with" and
    // "without" scenarios grow their taxable balance by the same *rate* — the pre-retirement
    // gap simply compounds (a larger balance grows by more dollars at the same rate), it
    // doesn't keep widening from fresh deposits. Taxable balances are overridden above to be
    // large relative to the annual draw — subtracting a near-identical dollar-amount draw
    // from two different starting balances is not itself scale-invariant (a fixed dollar draw
    // eats a bigger fraction of a smaller balance), which would swamp the RSU signal this
    // test is actually after if the draw were a large fraction of either balance.
    const nextRow = calcProjection(I).find((r) => r.p1age === 47)!;
    const nextRowWithout = calcProjection(without).find((r) => r.p1age === 47)!;
    const growthRateWith    = nextRow.p1Taxable / retiredRow.p1Taxable;
    const growthRateWithout = nextRowWithout.p1Taxable / retiredRowWithout.p1Taxable;
    expect(growthRateWith).toBeCloseTo(growthRateWithout, 2);
  });

  it('P2: halts when that person retires', () => {
    const I: FireInputs = {
      ...BASE, p1RetireAge: 90, p2RetireAge: 44,
      p2RsuGrants: [{ label: 'RSU', annualVestValue: 40000, startAge: 43, endAge: 53 }],
    };
    const without: FireInputs = { ...I, p2RsuGrants: [] };
    const activeRow = calcProjection(I).find((r) => r.p2age === 43)!;
    const activeRowWithout = calcProjection(without).find((r) => r.p2age === 43)!;
    expect(activeRow.p2Taxable).toBeGreaterThan(activeRowWithout.p2Taxable);

    const retiredRow = calcProjection(I).find((r) => r.p2age === 44)!;
    expect(retiredRow.p2ret).toBe(true);
    const retiredRowWithout = calcProjection(without).find((r) => r.p2age === 44)!;
    // netDraw no longer includes RSU at all (see the working-partner-offset tests below),
    // so this holds trivially either way — kept as a sanity check, not the discriminator.
    expect(retiredRow.netDraw).toBeCloseTo(retiredRowWithout.netDraw, 0);

    // The discriminator: once retired, no further RSU deposits land, so the "with" and
    // "without" scenarios grow their taxable balance by the same *rate* — the pre-retirement
    // gap simply compounds (a larger balance grows by more dollars at the same rate), it
    // doesn't keep widening from fresh deposits.
    const nextRow = calcProjection(I).find((r) => r.p2age === 45)!;
    const nextRowWithout = calcProjection(without).find((r) => r.p2age === 45)!;
    // Draws are dollar amounts, not shares of the balance, so compare the gap itself: a fresh $40k
    // vest would widen it by far more than a year of growth.
    const gapAtRetire = retiredRow.p2Taxable - retiredRowWithout.p2Taxable;
    const gapNext = nextRow.p2Taxable - nextRowWithout.p2Taxable;
    expect(gapNext).toBeGreaterThan(0);
    expect(gapNext).toBeLessThan(gapAtRetire * 1.1);
  });

  it('halts during an active career break', () => {
    const I: FireInputs = {
      ...BASE, p1RetireAge: 90, p2RetireAge: 90,
      p1BreakEnabled: 1 as const, p1BreakStartAge: 45, p1BreakEndAge: 47, p1BreakIncome: 0, p1BreakReturnSalary: 120000,
      p1RsuGrants: [{ label: 'RSU', annualVestValue: 40000, startAge: 44, endAge: 50 }],
    };
    const without: FireInputs = { ...I, p1RsuGrants: [] };
    const proj = calcProjection(I);
    const projWithout = calcProjection(without);
    const delta44 = proj.find((r) => r.p1age === 44)!.p1Taxable - projWithout.find((r) => r.p1age === 44)!.p1Taxable;
    expect(delta44).toBeGreaterThan(0);

    const breakRow = proj.find((r) => r.p1age === 45)!;
    expect(breakRow.p1InBreak).toBe(true);
    const delta45 = breakRow.p1Taxable - projWithout.find((r) => r.p1age === 45)!.p1Taxable;
    expect(delta45).toBeLessThan(delta44 * 1.2); // no new deposit during the break
  });

  it('P2: halts during an active career break', () => {
    const I: FireInputs = {
      ...BASE, p1RetireAge: 90, p2RetireAge: 90,
      p2BreakEnabled: 1 as const, p2BreakStartAge: 43, p2BreakEndAge: 45, p2BreakIncome: 0, p2BreakReturnSalary: 100000,
      p2RsuGrants: [{ label: 'RSU', annualVestValue: 40000, startAge: 42, endAge: 48 }],
    };
    const without: FireInputs = { ...I, p2RsuGrants: [] };
    const proj = calcProjection(I);
    const projWithout = calcProjection(without);
    const delta42 = proj.find((r) => r.p2age === 42)!.p2Taxable - projWithout.find((r) => r.p2age === 42)!.p2Taxable;
    expect(delta42).toBeGreaterThan(0);

    const breakRow = proj.find((r) => r.p2age === 43)!;
    expect(breakRow.p2InBreak).toBe(true);
    const delta43 = breakRow.p2Taxable - projWithout.find((r) => r.p2age === 43)!.p2Taxable;
    expect(delta43).toBeLessThan(delta42 * 1.2); // no new deposit during the break
  });

  it('zeroes P2 grants when p2Enabled is 0', () => {
    const I: FireInputs = {
      ...BASE, p2Enabled: 0, filingStatus: 'single', p1RetireAge: 90, p2RetireAge: 90,
      p2RsuGrants: [{ label: 'RSU', annualVestValue: 40000, startAge: 39, endAge: 50 }],
    };
    const without: FireInputs = { ...I, p2RsuGrants: [] };
    const withIt = calcProjection(I).find((r) => r.p1age === 42)!;
    const withoutIt = calcProjection(without).find((r) => r.p1age === 42)!;
    expect(withIt.combined).toBeCloseTo(withoutIt.combined, 6);
  });

  it("moves the year's effective tax rate — the deposit is smaller than a rate blind to the RSU dollars would predict", () => {
    const rateWithout = calcEffectiveTaxRate(BASE, 1, { p1Salary: BASE.p1Salary, p2Salary: BASE.p2Salary });
    const I: FireInputs = {
      ...BASE, p1RetireAge: 90, p2RetireAge: 90,
      p1RsuGrants: [{ label: 'RSU', annualVestValue: 300000, startAge: 41, endAge: 45 }],
    };
    const without: FireInputs = { ...I, p1RsuGrants: [] };
    const row = calcProjection(I).find((r) => r.p1age === 41)!;
    const rowWithout = calcProjection(without).find((r) => r.p1age === 41)!;
    const delta = row.p1Taxable - rowWithout.p1Taxable;
    expect(delta).toBeLessThan(300000 * (1 - rateWithout));
  });

  it("does not net a still-working partner's active RSU vest out of the retirement-account draw — RSU is banked (like bonus), not spent (like salary)", () => {
    // P1 retires immediately; P2 keeps working (and vesting) for years afterward. RSU is
    // deposited net-of-tax into taxable (Step 1) the same way bonus is — neither should
    // reduce netDraw, or the same dollars count once as an avoided draw and again as a
    // deposit. Salary is the only working-partner income that offsets the draw, since it's
    // never itself deposited anywhere.
    const I: FireInputs = {
      ...BASE, p1RetireAge: 41, p2RetireAge: 90,
      p2RsuGrants: [{ label: 'RSU', annualVestValue: 60000, startAge: 30, endAge: 60 }],
    };
    const without: FireInputs = { ...I, p2RsuGrants: [] };
    const withRow = calcProjection(I).find((r) => r.p1age === 42)!;
    const withoutRow = calcProjection(without).find((r) => r.p1age === 42)!;
    expect(withRow.p1ret).toBe(true);
    expect(withRow.p2ret).toBe(false);

    // netDraw is essentially unaffected by the grant — parity with how bonus is treated.
    // Not exact: RSU raises the household's effective tax rate, which slightly shrinks the
    // salary-only offset — a second-order effect, not RSU itself feeding the draw. Bounded
    // well below what a $60k grant flowing directly into the offset would produce.
    const netDrawDelta = Math.abs(withoutRow.netDraw - withRow.netDraw);
    expect(netDrawDelta).toBeLessThan(60000 * 0.1);

    // The grant still lands net-of-tax in P2's taxable account — it isn't lost, just not
    // double-credited. An RSU dollar can raise net worth once, not twice: the taxable
    // deposit alone (not deposit + avoided draw) should account for the grant. Upper bound
    // is looser than a naive "1 year, net of a ~15% flat LTCG guess" would suggest: with
    // progressive LTCG brackets, this household's grossNeed net of the standard deduction
    // sits partly under the 0% breakpoint, so a real slice of the draw's gain is now
    // correctly untaxed rather than flatly taxed at 15% — more of the grant survives in
    // both scenarios, and disproportionately more in the larger "with" balance.
    const taxableDelta = withRow.p2Taxable - withoutRow.p2Taxable;
    expect(taxableDelta).toBeGreaterThan(60000 * 0.5);
    expect(taxableDelta).toBeLessThan(60000 * 1.15);
  });

  it('exposes p1RSUAmt/p2RSUAmt on ProjectionRow, gated the same as the internal deposit', () => {
    const I: FireInputs = {
      ...BASE, p1RetireAge: 90, p2RetireAge: 90,
      p1RsuGrants: [{ label: 'A', annualVestValue: 30000, startAge: 45, endAge: 50 }],
      p2RsuGrants: [{ label: 'B', annualVestValue: 20000, startAge: 43, endAge: 48 }],
    };
    const proj = calcProjection(I);
    expect(proj.find((r) => r.p1age === 44)!.p1RSUAmt).toBe(0);
    expect(proj.find((r) => r.p1age === 45)!.p1RSUAmt).toBe(30000);
    expect(proj.find((r) => r.p1age === 49)!.p1RSUAmt).toBe(30000);
    expect(proj.find((r) => r.p1age === 50)!.p1RSUAmt).toBe(0);
    expect(proj.find((r) => r.p2age === 43)!.p2RSUAmt).toBe(20000);
  });

  it('sums multiple concurrent grants into p1RSUAmt', () => {
    const I: FireInputs = {
      ...BASE, p1RetireAge: 90,
      p1RsuGrants: [
        { label: 'A', annualVestValue: 30000, startAge: 45, endAge: 50 },
        { label: 'B', annualVestValue: 10000, startAge: 47, endAge: 52 },
      ],
    };
    expect(calcProjection(I).find((r) => r.p1age === 47)!.p1RSUAmt).toBe(40000);
  });

  it('zeroes p1RSUAmt once retired even mid-grant-window', () => {
    const I: FireInputs = {
      ...BASE, p1RetireAge: 47,
      p1RsuGrants: [{ label: 'A', annualVestValue: 30000, startAge: 45, endAge: 50 }],
    };
    const row = calcProjection(I).find((r) => r.p1age === 47)!;
    expect(row.p1ret).toBe(true);
    expect(row.p1RSUAmt).toBe(0);
  });

  it('zeroes p2RSUAmt when p2Enabled is 0 regardless of p2RsuGrants', () => {
    const I: FireInputs = {
      ...BASE, p2Enabled: 0,
      p2RsuGrants: [{ label: 'B', annualVestValue: 20000, startAge: 40, endAge: 50 }],
    };
    expect(calcProjection(I).find((r) => r.p1age === 45)!.p2RSUAmt).toBe(0);
  });

  it('per-grant activeRSU sums match row.p1RSUAmt — the derivation the RSU tab chart relies on', () => {
    const grants = [
      { label: 'A', annualVestValue: 30000, startAge: 45, endAge: 50 },
      { label: 'B', annualVestValue: 10000, startAge: 47, endAge: 52 },
    ];
    const I: FireInputs = { ...BASE, p1RetireAge: 90, p1RsuGrants: grants };
    const row = calcProjection(I).find((r) => r.p1age === 48)!;
    const perGrantSum = grants.reduce(
      (s, g) => s + activeRSU([g], row.p1age, I.p1RetireAge, I.p1BreakStartAge, I.p1BreakEndAge), 0
    );
    expect(perGrantSum).toBe(row.p1RSUAmt);
  });
});

describe('currentRSUIncome', () => {
  it('is active when the current age is inside the grant window', () => {
    const I: FireInputs = {
      ...BASE, p1Age: 45,
      p1RsuGrants: [{ label: 'RSU', annualVestValue: 40000, startAge: 45, endAge: 50 }],
    };
    expect(currentRSUIncome(I).p1).toBe(40000);
  });

  it('is zero before startAge', () => {
    const I: FireInputs = {
      ...BASE, p1Age: 44,
      p1RsuGrants: [{ label: 'RSU', annualVestValue: 40000, startAge: 45, endAge: 50 }],
    };
    expect(currentRSUIncome(I).p1).toBe(0);
  });

  it('is zero at and after endAge (half-open)', () => {
    const I: FireInputs = {
      ...BASE, p1Age: 50,
      p1RsuGrants: [{ label: 'RSU', annualVestValue: 40000, startAge: 45, endAge: 50 }],
    };
    expect(currentRSUIncome(I).p1).toBe(0);
  });

  it('is zero once already retired', () => {
    const I: FireInputs = {
      ...BASE, p1Age: 62, p1RetireAge: 60,
      p1RsuGrants: [{ label: 'RSU', annualVestValue: 40000, startAge: 45, endAge: 65 }],
    };
    expect(currentRSUIncome(I).p1).toBe(0);
  });

  it('is zero during an active career break', () => {
    const I: FireInputs = {
      ...BASE, p1Age: 46, p1BreakEnabled: 1 as const, p1BreakStartAge: 45, p1BreakEndAge: 47,
      p1RsuGrants: [{ label: 'RSU', annualVestValue: 40000, startAge: 40, endAge: 55 }],
    };
    expect(currentRSUIncome(I).p1).toBe(0);
  });

  it('zeroes P2 when p2Enabled is 0, even inside the grant window', () => {
    const I: FireInputs = {
      ...BASE, p2Enabled: 0, p2Age: 45,
      p2RsuGrants: [{ label: 'RSU', annualVestValue: 30000, startAge: 40, endAge: 50 }],
    };
    expect(currentRSUIncome(I).p2).toBe(0);
  });

  it('is zero once P2 already retired', () => {
    const I: FireInputs = {
      ...BASE, p2Age: 62, p2RetireAge: 60,
      p2RsuGrants: [{ label: 'RSU', annualVestValue: 40000, startAge: 45, endAge: 65 }],
    };
    expect(currentRSUIncome(I).p2).toBe(0);
  });

  it('is zero during an active P2 career break', () => {
    const I: FireInputs = {
      ...BASE, p2Age: 46, p2BreakEnabled: 1 as const, p2BreakStartAge: 45, p2BreakEndAge: 47,
      p2RsuGrants: [{ label: 'RSU', annualVestValue: 40000, startAge: 40, endAge: 55 }],
    };
    expect(currentRSUIncome(I).p2).toBe(0);
  });

  it('is zero at and after P2 endAge (half-open)', () => {
    const I: FireInputs = {
      ...BASE, p2Age: 50,
      p2RsuGrants: [{ label: 'RSU', annualVestValue: 40000, startAge: 45, endAge: 50 }],
    };
    expect(currentRSUIncome(I).p2).toBe(0);
  });

  it('returns both persons at once', () => {
    // Non-overlapping windows: a p1age-for-p2age copy-paste swap would zero out whichever
    // side got the wrong age, so this pair can actually catch it (unlike overlapping windows
    // where both ages would satisfy both grants).
    // P2's window is set so p2Age === startAge (the inclusive-start boundary, mirroring
    // the dedicated P1 boundary test above) — still non-overlapping with P1's window so
    // a P1/P2 age-swap bug would still be caught here too.
    const I: FireInputs = {
      ...BASE, p1Age: 45, p2Age: 42,
      p1RsuGrants: [{ label: 'P1 RSU', annualVestValue: 40000, startAge: 45, endAge: 50 }],
      p2RsuGrants: [{ label: 'P2 RSU', annualVestValue: 30000, startAge: 42, endAge: 44 }],
    };
    expect(currentRSUIncome(I)).toEqual({ p1: 40000, p2: 30000 });
  });
});

describe('calcCashFlow pre-tax total — ages 60-63 REPLACE, not stack with, the standard 401(k) catch-up (IRC §414(v)(2)(E))', () => {
  it("a 62-year-old's pre-tax total reflects base+super-catchup room, not base+catchup+super-catchup", () => {
    const I: FireInputs = {
      ...BASE, p2Enabled: 0, filingStatus: 'single', p1RetireAge: 90,
      p1Age: 62, p1Salary: 300000, p1ContribRate: 1,
      p1HSAEmployee: 0, p1457bContribRate: 0, p1TradIraContrib: 0,
    };
    const cf = calcCashFlow(I);
    expect(cf.p1PreTax).toBeCloseTo(BASE.irs401kLimit + BASE.irs401kSuperCatchupLimit, 0);
    expect(cf.p1PreTax).not.toBeCloseTo(BASE.irs401kLimit + BASE.irs401kCatchupLimit + BASE.irs401kSuperCatchupLimit, 0);
  });
});

describe('calcCashFlow – a retired person earns and contributes nothing this year, as in the projection', () => {
  const working: FireInputs = { ...BASE, p2NetSEEarnings: 9000, p1HSAEmployee: 3000, p2HSAEmployee: 2000, p1MegaBackdoorContrib: 5000, p2MegaBackdoorContrib: 5000, p1RothContrib: 7000, p2RothContrib: 7000 };
  const retired: FireInputs = { ...working, p1RetireAge: BASE.p1Age - 1, p2RetireAge: BASE.p2Age - 1 };

  it('drops self-employment income, HSA, IRA and mega-backdoor contributions once both have retired', () => {
    const cf = calcCashFlow(retired);
    expect(cf.householdGross).toBe(0);
    expect(cf.totalContribs).toBe(0);
    expect(cf.savingsRate).toBe(0);
    expect(cf.savingsGap).toBe(0);
  });

  it('keeps a partner who still works: their income and contributions count, the retired person adds none', () => {
    const p1Only: FireInputs = { ...working, p1RetireAge: BASE.p1Age - 1 };
    const cf = calcCashFlow(p1Only);
    expect(cf.p1Gross).toBe(0);
    expect(cf.p1Parts.hsa + cf.p1Parts.megaBackdoor + cf.p1Parts.roth + cf.p1Parts.tradIra).toBe(0);
    expect(cf.p2Parts.roth).toBeGreaterThan(0);
    expect(cf.p2Gross).toBe(calcCashFlow(working).p2Gross);
    expect(cf.p2Parts.megaBackdoor).toBe(calcCashFlow(working).p2Parts.megaBackdoor);
  });
});

describe('calcCashFlow – RSU', () => {
  it('folds active RSU vest income into gross, taxes, net income, and savings gap — not gross alone', () => {
    const withoutRSU: FireInputs = {
      ...BASE, p2Enabled: 0, filingStatus: 'single', p1RetireAge: 90, p2RetireAge: 90,
      p1Age: 45, p1Salary: 90000, p1Bonus: 0, p1RothContrib: 30000, currentAnnualSpend: 60000,
    };
    const withRSU: FireInputs = {
      ...withoutRSU,
      p1RsuGrants: [{ label: 'RSU', annualVestValue: 60000, startAge: 45, endAge: 50 }],
    };

    const inputsWithout = { ...withoutRSU, effectiveTaxRate: calcEffectiveTaxRate(withoutRSU) };
    const inputsWith = { ...withRSU, effectiveTaxRate: calcEffectiveTaxRate(withRSU) };

    const cfWithout = calcCashFlow(inputsWithout);
    const cfWith = calcCashFlow(inputsWith);

    expect(cfWith.p1Gross).toBeCloseTo(cfWithout.p1Gross + 60000, 6);
    expect(cfWith.p1Taxes).toBeGreaterThan(cfWithout.p1Taxes);
    expect(cfWith.p1Net).toBeGreaterThan(cfWithout.p1Net);
    expect(cfWithout.savingsGap).toBeGreaterThan(0); // gap exists pre-RSU, so the drop below is meaningful
    expect(cfWith.savingsGap).toBeLessThan(cfWithout.savingsGap);
    // RSU dollars never touch the salary-only 401k/HSA pre-tax estimate.
    expect(cfWith.p1PreTax).toBeCloseTo(cfWithout.p1PreTax, 6);
  });

  it('P2: folds active RSU vest income into p2Gross only — not p1Gross, and not either pre-tax estimate', () => {
    const withoutRSU: FireInputs = {
      ...BASE, p1RetireAge: 90, p2RetireAge: 90,
      p1Age: 45, p2Age: 43, p1Salary: 90000, p2Salary: 80000, p1Bonus: 0, p2Bonus: 0,
      p1RothContrib: 0, p2RothContrib: 0, currentAnnualSpend: 60000,
    };
    const withRSU: FireInputs = {
      ...withoutRSU,
      p2RsuGrants: [{ label: 'RSU', annualVestValue: 50000, startAge: 43, endAge: 48 }],
    };

    const cfWithout = calcCashFlow(withoutRSU);
    const cfWith = calcCashFlow(withRSU);

    expect(cfWith.p2Gross).toBeCloseTo(cfWithout.p2Gross + 50000, 6);
    // Pins P2's RSU landing in p2Gross specifically, not a P1/P2 copy-paste swap where
    // p2Gross silently equals p1Gross's (RSU-free) value instead of its own.
    expect(cfWith.p1Gross).toBeCloseTo(cfWithout.p1Gross, 6);
    expect(cfWith.p2PreTax).toBeCloseTo(cfWithout.p2PreTax, 6);
  });

  it('ignores an active P2 grant when p2Enabled is 0', () => {
    const withoutRSU: FireInputs = {
      ...BASE, p2Enabled: 0, filingStatus: 'single', p1RetireAge: 90, p2RetireAge: 90,
      p1Age: 45, p2Age: 43,
    };
    const withRSU: FireInputs = {
      ...withoutRSU,
      p2RsuGrants: [{ label: 'RSU', annualVestValue: 50000, startAge: 43, endAge: 48 }],
    };
    expect(calcCashFlow(withRSU).p2Gross).toBe(calcCashFlow(withoutRSU).p2Gross);
  });

  it('is a no-op when the grant window has not started yet', () => {
    const I: FireInputs = {
      ...BASE, p1Age: 44,
      p1RsuGrants: [{ label: 'RSU', annualVestValue: 40000, startAge: 45, endAge: 50 }],
    };
    const without: FireInputs = { ...I, p1RsuGrants: [] };
    expect(calcCashFlow(I).p1Gross).toBeCloseTo(calcCashFlow(without).p1Gross, 6);
  });
});

describe('calcCashFlow – tax base', () => {
  it('applies effectiveTaxRate to gross income, not gross minus pre-tax deferrals', () => {
    // taxRate already nets federal tax against AGI (gross - pre-tax) in its numerator
    // (calcEffectiveTaxRate); applying it again to (gross - preTax) here would double-count
    // the deferral and understate the estimate.
    const I: FireInputs = { ...BASE, effectiveTaxRate: 0.25 };
    const cf = calcCashFlow(I);
    expect(cf.p1Taxes).toBeCloseTo(cf.p1Gross * 0.25, 6);
    expect(cf.p2Taxes).toBeCloseTo(cf.p2Gross * 0.25, 6);
  });
});

describe('calcCashFlow – 457(b) pre-tax deduction', () => {
  it('includes a 457(b) contribution in p1PreTax, stacking independently of the 401k deduction', () => {
    const I: FireInputs = {
      ...BASE, p1Salary: 200000, p1ContribRate: 0.1, p1457bContribRate: 0.1, p1Match: 0,
    };
    const with457b = calcCashFlow(I);
    const without457b = calcCashFlow({ ...I, p1457bContribRate: 0 });
    expect(with457b.p1PreTax - without457b.p1PreTax).toBeGreaterThan(0);
    // Same 401k-only deduction either way — the 457(b) room doesn't reduce the 401k's own.
    expect(with457b.p1PreTax - without457b.p1PreTax).toBeCloseTo(200000 * 0.1, 0);
  });

  it('clamps the 457(b) deduction to eff457bLimit, including the final-three-years special catch-up', () => {
    const I: FireInputs = {
      ...BASE, p1Age: 62, p1RetireAge: 70, p1Salary: 500000, p1ContribRate: 0, p1Match: 0,
      p1HSAEmployee: 0, p1HSAEmployer: 0, p1TradIraContrib: 0,
      p1457bContribRate: 1, p1NormalRetirementAge: 65, p1457bUnderutilizedRoom: 30_000,
    };
    const cf = calcCashFlow(I);
    expect(cf.p1PreTax).toBeCloseTo(51_000, 0);
  });

  it('does not change p1PreTax when p1457bContribRate is 0 (default)', () => {
    const cf = calcCashFlow(BASE);
    const withZero457b = calcCashFlow({ ...BASE, p1457bContribRate: 0 });
    expect(cf.p1PreTax).toBe(withZero457b.p1PreTax);
  });
});

describe('calcCashFlow – Mega Backdoor Roth', () => {
  it('adds the mega backdoor amount to post-tax contributions when there is 415(c) headroom', () => {
    const I: FireInputs = { ...BASE, p1ContribRate: 0, p1Match: 0, p1MegaBackdoorContrib: 10000, irs415cLimit: 72000 };
    const withIt = calcCashFlow(I);
    const without = calcCashFlow({ ...I, p1MegaBackdoorContrib: 0 });
    expect(withIt.p1PostTax - without.p1PostTax).toBe(10000);
  });

  it('is capped by 415(c) headroom above elective deferral and match', () => {
    const I: FireInputs = {
      ...BASE,
      p1Salary: 500000, p1ContribRate: 1, p1Match: 0.06,
      p1MegaBackdoorContrib: 1_000_000,
      irs401kLimit: 24500, irs415cLimit: 72000,
    };
    const cf = calcCashFlow(I);
    const megaBackdoorPortion = cf.p1Parts.megaBackdoor;
    expect(megaBackdoorPortion).toBeGreaterThan(0);
    // match is paid on pay up to the §401(a)(17) limit, not on the full $500k
    expect(megaBackdoorPortion).toBeCloseTo(72000 - 24500 - 0.06 * Math.min(500000, I.irs401aSeventeenLimit || 0), 0);
  });

  it('does not change p1PostTax when p1MegaBackdoorContrib is 0 (default)', () => {
    const cf = calcCashFlow(BASE);
    expect(cf.p1PostTax).toBe(BASE.p1RothContrib);
  });
});

describe('calcCashFlow – retirement/break gating', () => {
  it('shows $0 salary-derived gross/pre-tax for an already-retired household, not the stale stored salary', () => {
    const I: FireInputs = { ...BASE, p2Enabled: 0, filingStatus: 'single', p1Age: 65, p1RetireAge: 60, p1HSAEmployee: 0 };
    const cf = calcCashFlow(I);
    expect(cf.p1Gross).toBe(0);
    expect(cf.p1PreTax).toBe(0);
  });

  it('uses p1BreakIncome, not the stale p1Salary, for an on-break household', () => {
    const I: FireInputs = {
      ...BASE, p2Enabled: 0, filingStatus: 'single', p1Age: 45,
      p1BreakEnabled: 1 as const, p1BreakStartAge: 44, p1BreakEndAge: 46, p1BreakIncome: 20000,
    };
    const viaBreak = calcCashFlow(I);
    const viaExplicitSalary = calcCashFlow({ ...BASE, p2Enabled: 0, filingStatus: 'single', p1Salary: 20000 });
    expect(viaBreak.p1Gross).toBeCloseTo(viaExplicitSalary.p1Gross, 6);
    expect(viaBreak.p1PreTax).toBeCloseTo(viaExplicitSalary.p1PreTax, 6);
  });
});

describe('loan payments in this year\'s cash flow', () => {
  const quiet: FireInputs = { ...BASE, p1Bonus: 0, p2Bonus: 0 };
  const loans = { p1DebtBalance: 20_000, p1DebtMonthlyPayment: 500, p2DebtBalance: 2_000, p2DebtMonthlyPayment: 300, v1LoanBalance: 30_000, v1MonthlyPayment: 400 };

  it('takes a year of each payment off what is left, and no more than is owed', () => {
    const [w, wo] = [calcCashFlow({ ...quiet, ...loans }), calcCashFlow(quiet)];
    // The $2,000 debt is cleared before a year of $300 payments; the vehicle is shared.
    expect([w.p1Loans, w.p2Loans, w.loanPayments]).toEqual([8_400, 4_400, 12_800]);
    expect(wo.loanPayments).toBe(0);
    expect(w.availableForRoth).toBeCloseTo(wo.availableForRoth - 12_800, 6);
    expect(w.p1Net + w.p2Net).toBeCloseTo(wo.p1Net + wo.p2Net - 12_800, 6);
    expect(w.savingsRate).toBe(wo.savingsRate);
  });

  it('adds to the shortfall what the projection charges the year after', () => {
    const short = { ...quiet, currentAnnualSpend: 260_000 };
    const extra = (f: (I: FireInputs) => number): number => f({ ...short, ...loans }) - f(short);
    expect(extra((I) => calcCashFlow(I).savingsGap)).toBeCloseTo(12_800, 6);
    expect(extra((I) => calcProjection(I)[1].savingsGap)).toBeCloseTo(12_800, -1);
  });

  it('leaves a partner who is not in the plan out, and gives the vehicle to the one who is', () => {
    const cf = calcCashFlow({ ...quiet, ...loans, p2Enabled: 0, filingStatus: 'single' });
    expect([cf.p1Loans, cf.p2Loans]).toEqual([10_800, 0]);
  });

  it('is a flow of its own in the Sankey, which still balances', () => {
    const m = buildCashFlowSankey(calcCashFlow({ ...quiet, ...loans }), { p2on: true, p1Name: 'A', p2Name: 'B' });
    const total = (side: string): number => m.nodes.filter((n) => n.side === side).reduce((s, n) => s + n.value, 0);
    expect(m.nodes.find((n) => n.id === 'loans')!.value).toBe(12_800);
    expect(total('source')).toBeCloseTo(total('sink'), 6);
  });
});

describe('buildCashFlowSankey', () => {
  const sum = (links: { value: number }[]) => links.reduce((s, l) => s + l.value, 0);

  it('conserves flow: inflow into the trunk equals outflow, for a surplus household', () => {
    const base: FireInputs = {
      ...BASE, p1Salary: 200000, p2Salary: 160000, p1Bonus: 0, p2Bonus: 0,
      p1RothContrib: 7000, p2RothContrib: 7000, currentAnnualSpend: 90000,
    };
    const I: FireInputs = { ...base, effectiveTaxRate: calcEffectiveTaxRate(base) };
    const cf = calcCashFlow(I);
    expect(cf.p1Net + cf.p2Net).toBeGreaterThan(0);
    const m = buildCashFlowSankey(cf, { p2on: true, p1Name: 'A', p2Name: 'B' });

    const trunk = m.nodes.find(n => n.side === 'trunk')!;
    const inflow = sum(m.links.filter(l => l.target === trunk.id));
    const outflow = sum(m.links.filter(l => l.source === trunk.id));
    expect(inflow).toBeCloseTo(trunk.value, 6);
    expect(outflow).toBeCloseTo(trunk.value, 6);
    expect(m.deficit).toBe(0);
    expect(m.nodes.some(n => n.id === 'draw')).toBe(false);
    expect(m.nodes.find(n => n.id === 'p1')!.label).toBe('A');
  });

  it('balances a deficit year with a portfolio-draw source instead of a surplus sink', () => {
    const base: FireInputs = {
      ...BASE, p2Enabled: 0, filingStatus: 'single', p1RetireAge: 90,
      p1Age: 45, p1Salary: 90000, p1Bonus: 0, p1RothContrib: 30000, currentAnnualSpend: 70000,
    };
    const I = { ...base, effectiveTaxRate: calcEffectiveTaxRate(base) };
    const cf = calcCashFlow(I);
    expect(cf.p1Net).toBeLessThan(0);

    const m = buildCashFlowSankey(cf, { p2on: false, p1Name: 'A', p2Name: 'B' });
    const draw = m.nodes.find(n => n.id === 'draw')!;
    expect(draw.value).toBeCloseTo(-cf.p1Net, 6);
    expect(m.deficit).toBeCloseTo(-cf.p1Net, 6);
    expect(m.nodes.some(n => n.id === 'surplus')).toBe(false);

    const trunk = m.nodes.find(n => n.side === 'trunk')!;
    expect(sum(m.links.filter(l => l.target === trunk.id))).toBeCloseTo(trunk.value, 6);
    expect(sum(m.links.filter(l => l.source === trunk.id))).toBeCloseTo(trunk.value, 6);
  });

  it('uses a single income source in solo mode and drops zero-value sinks', () => {
    const base: FireInputs = {
      ...BASE, p2Enabled: 0, filingStatus: 'single', p1Age: 45, p1Name: 'A',
      p1Salary: 200000, p1Bonus: 0, currentAnnualSpend: 60000,
      p1ContribRate: 0, p1HSAEmployee: 0, p1RothContrib: 0, p1MegaBackdoorContrib: 0,
    };
    const I = { ...base, effectiveTaxRate: calcEffectiveTaxRate(base) };
    const cf = calcCashFlow(I);
    expect(cf.p1Net).toBeGreaterThan(0);
    const m = buildCashFlowSankey(cf, { p2on: false, p1Name: 'A', p2Name: 'B' });
    const srcs = m.nodes.filter(n => n.side === 'source');
    expect(srcs.map(n => n.id)).toEqual(['income']);
    expect(srcs[0].label).toBe('A');
    expect(srcs[0].value).toBeCloseTo(cf.householdGross, 6);
    expect(m.nodes.some(n => n.id === 'p1' || n.id === 'p2')).toBe(false);
    expect(m.nodes.some(n => n.id === 'pretax')).toBe(false);
    expect(m.nodes.some(n => n.id === 'roth')).toBe(false);
  });
});

describe('career break and life insurance switches', () => {
  const brk = { ...BASE, p1BreakStartAge: 40, p1BreakEndAge: 42, p1BreakIncome: 0 };
  const salaryAt = (I: FireInputs, age: number) => calcProjection(I).find((r) => r.p1age === age)!.p1Salary;

  it('a career break counts only while its switch is on, and off keeps the typed values', () => {
    const on = salaryAt({ ...brk, p1BreakEnabled: 1 as const }, 41);
    const off = salaryAt({ ...brk, p1BreakEnabled: 0 as const }, 41);
    expect(on).toBe(0);
    expect(off).toBeGreaterThan(0);
  });

  it('a death benefit is paid to the survivor only while its switch is on', () => {
    const traj = (enabled: 0 | 1) => survivorTrajectory({ ...BASE, p1LifeInsEnabled: enabled, p1LifeInsuranceBenefit: 400_000 }, calcProjection(BASE), 'p1')[0];
    expect(traj(1) - traj(0)).toBeCloseTo(fixedSum(400_000, 20), 4);
  });
});

describe('life insurance in the projection', () => {
  const insured: FireInputs = { ...BASE, p1LifeExp: 50, p1LifeInsEnabled: 1, p1LifeInsuranceBenefit: 300_000 };
  const uninsured: FireInputs = { ...insured, p1LifeInsEnabled: 0 };
  const payouts = (I: FireInputs) => calcProjection(I).filter((r) => r.lifeInsurance !== undefined).map((r) => [r.p1age, r.lifeInsurance]);

  // Dies at 50, ten years from today.
  const paid = fixedSum(300_000, 10);

  it('takes inflation off the fixed benefit until the death', () => {
    expect(payouts(insured)).toEqual([[51, 223_228]]);
    expect(payouts({ ...insured, inflation: 0 })).toEqual([[51, 300_000]]);
  });

  it('pays the survivor once, in the first row after the death, into their taxable account', () => {
    const [w, wo] = [calcProjection(insured), calcProjection(uninsured)];
    expect(payouts(insured)).toHaveLength(1);
    const i = w.findIndex((r) => r.p1age === 51);
    expect(w[i - 1]).toEqual(wo[i - 1]);
    const growth = 1 + realRet(BASE, 'accum');
    expect(w[i].p2Taxable - wo[i].p2Taxable).toBeCloseTo(paid * growth, -2);
    expect((w[i].mcFlow ?? 0) - (wo[i].mcFlow ?? 0)).toBeCloseTo(paid, -1);
  });

  it('is not taxable income: the payout year owes what it owes without it', () => {
    const at = (I: FireInputs) => calcProjection(I).find((r) => r.p1age === 51)!;
    const [w, wo] = [at(insured), at(uninsured)];
    for (const k of ['ordinaryTax', 'niit', 'irmaaMagi', 'addlStateTax', 'acaMagi'] as const) expect(w[k], k).toBeCloseTo(wo[k] as number, 0);
  });

  it('covers a death at the end age itself and none after it; a blank end age is the retirement age', () => {
    const paidWhen = (over: Partial<FireInputs>) => payouts({ ...insured, ...over }).length;
    expect(paidWhen({ p1LifeInsEndAge: 50 })).toBe(1);
    expect(paidWhen({ p1LifeInsEndAge: 49 })).toBe(0);
    expect(BASE.p1RetireAge).toBe(60);
    expect(paidWhen({ p1LifeExp: 60 })).toBe(1);
    expect(paidWhen({ p1LifeExp: 61 })).toBe(0);
    expect(paidWhen({ p1LifeExp: 80, p1LifeInsEndAge: 120 })).toBe(1);
    expect(calcProjection({ ...insured, p1LifeExp: 58 }, 55).some((r) => r.lifeInsurance)).toBe(false);
  });

  it('pays Person 1 when Person 2 dies covered', () => {
    const I: FireInputs = { ...BASE, p2LifeExp: 50, p2LifeInsEnabled: 1, p2LifeInsuranceBenefit: 200_000 };
    const w = calcProjection(I).find((r) => r.lifeInsurance)!;
    const wo = calcProjection({ ...I, p2LifeInsEnabled: 0 }).find((r) => r.year === w.year)!;
    expect(w.p2age).toBe(51);
    expect(w.p1Taxable - wo.p1Taxable).toBeGreaterThan(fixedSum(200_000, 50 - (BASE.p2Age || 0)));
  });

  it('changes nothing where no death is modelled: a solo plan, or partners who die in the same year', () => {
    for (const over of [{ p2Enabled: 0, filingStatus: 'single' }, { p1LifeExp: 90, p2LifeExp: 88, p1LifeInsEndAge: 120 }] as Partial<FireInputs>[]) {
      expect(calcProjection({ ...insured, ...over })).toEqual(calcProjection({ ...uninsured, ...over }));
    }
  });

  it('reaches the simulation in the same year, and raises the success rate', () => {
    const late = { p1RetireAge: 50, p2RetireAge: 48, p1LifeExp: 55, p1LifeInsEndAge: 65, annualSpend: 90_000 };
    const flows = (I: FireInputs) => monteCarloSetup(I)!;
    const [w, wo] = [flows({ ...insured, ...late }), flows({ ...uninsured, ...late })];
    const year = w.rows.findIndex((r) => r.lifeInsurance);
    expect(w.rows[year].p1age).toBe(56);
    // The payout also spares the year's taxed, penalised withdrawal.
    const spared = (wo.rows[year].ordinaryTax ?? 0) + (wo.rows[year].earlyWithdrawalPenalty ?? 0);
    expect(wo.draws[year].total - w.draws[year].total).toBeCloseTo(fixedSum(300_000, 15) + spared, -1);
    expect(w.startVal).toBe(wo.startVal);
    expect(calcMonteCarloRate({ ...insured, ...late }, 200)!).toBeGreaterThan(calcMonteCarloRate({ ...uninsured, ...late }, 200)!);
  });
});

describe('survivor scenarios at a chosen age of death', () => {
  const proj = calcProjection(BASE);
  const insured: FireInputs = { ...BASE, p1LifeInsEnabled: 1, p1LifeInsuranceBenefit: 300_000 };

  it('offers today to the last year both are alive, and starts at the retirement year', () => {
    expect(survivorDeathAges(BASE, proj, 'p1')).toEqual({ min: 40, usual: 60, max: 90 });
    expect(survivorDeathAges(BASE, proj, 'p2')).toEqual({ min: 38, usual: 58, max: 87 });
    // Only a married couple's death is modelled in the working years.
    expect(survivorDeathAges({ ...BASE, filingStatus: 'single' }, proj, 'p1')).toMatchObject({ min: 60, usual: 60 });
    expect(survivorDeathAges({ ...BASE, p1LifeExp: 47 }, proj, 'p1')).toEqual({ min: 40, usual: 47, max: 47 });
  });

  it('gives the same result for the usual age whether it is typed or left alone', () => {
    for (const [dies, age] of [['p1', 60], ['p2', 58]] as const) {
      expect(survivorTrajectory(insured, proj, dies, age)).toEqual(survivorTrajectory(insured, proj, dies));
      expect(survivorScenario(insured, proj, dies, age)).toEqual(survivorScenario(insured, proj, dies));
    }
  });

  it('holds an age outside the range to it', () => {
    expect(survivorScenario(BASE, proj, 'p1', 12).deathAge).toBe(40);
    expect(survivorScenario(BASE, proj, 'p1', 119).deathAge).toBe(90);
  });

  it('runs a death before retirement as the main projection does, up to the retirement year', () => {
    const path = survivorTrajectory(insured, proj, 'p1', 50);
    const plan = calcProjection({ ...insured, p1LifeExp: 50 });
    expect(path).toHaveLength(proj.length - 10);
    expect(path[0]).toBeCloseTo(proj[10].combined + fixedSum(300_000, 10), 0);
    expect(path.slice(1, 11)).toEqual(plan.slice(11, 21).map((r) => r.combined));
    expect(survivorScenario(insured, proj, 'p1', 50).payout).toBeCloseTo(plan.find((r) => r.lifeInsurance)!.lifeInsurance!, -0.5);
  });

  it('pays the insurance only for a death inside the cover', () => {
    const at = (age: number, end = 0) => survivorScenario({ ...insured, p1LifeInsEndAge: end }, proj, 'p1', age).payout;
    expect([at(59), at(60), at(61), at(61, 61), at(62, 61), at(50, 49)].map((v) => v > 0)).toEqual([true, true, false, true, false, false]);
    expect(at(60)).toBeCloseTo(fixedSum(300_000, 20), 4);
  });

  it('moves smoothly from one age to the next across the retirement year', () => {
    const end = (age: number) => { const t = survivorTrajectory(BASE, proj, 'p1', age); return t[t.length - 1]; };
    for (const age of [57, 58, 59, 60]) expect(Math.abs(end(age + 1) / end(age) - 1), `${age}`).toBeLessThan(0.25);
  });
});

describe('longTermCareCostIn: one episode in one projection year', () => {
  const event = (over: Partial<FireInputs['longTermCareEvents'][number]>) => ({ label: 'Care', person: 'p1' as const, onsetAge: 80, durationYears: 3, monthlyCost: 5000, insuranceMonthlyBenefit: 0, ...over });

  it('overlapping episodes add up to the projection, year by year', () => {
    const events = [event({}), event({ person: 'p2', onsetAge: 79, monthlyCost: 9000, insuranceMonthlyBenefit: 1000 })];
    const I: FireInputs = { ...BASE, healthcareInflationExcess: 0.02, longTermCareEvents: events };
    const rows = calcProjection(I);
    expect(rows.some((r) => events.every((e) => longTermCareCostIn(I, e, r) > 0))).toBe(true);
    for (const r of rows) expect(events.reduce((s, e) => s + longTermCareCostIn(I, e, r), 0)).toBeCloseTo(r.ltcCost, -1);
  });

  it('costs nothing in a year after that person has died', () => {
    const e = event({ person: 'p2', onsetAge: 79, durationYears: 5 });
    const I: FireInputs = { ...BASE, p2LifeExp: 80, longTermCareEvents: [e] };
    const rows = calcProjection(I);
    expect(rows.filter((r) => longTermCareCostIn(I, e, r) > 0).map((r) => r.p2age)).toEqual([79, 80]);
  });
});

describe('pay through a career break', () => {
  const pay = (over: Partial<FireInputs>): number[] =>
    calcProjection({ ...BASE, p1Age: 40, p1RetireAge: 60, p1Salary: 100000, p1SalaryGrowth: 0.02, p1SalaryCap: 0,
      p1BreakEnabled: 1, p1BreakStartAge: 42, p1BreakEndAge: 44, p1BreakIncome: 5000, p1BreakReturnSalary: 0, ...over } as FireInputs)
      .slice(0, 6).map(r => r.p1Salary);

  it('resumes on the pre-break growth path when no return salary is set', () => {
    const got = pay({});
    [100000, 102000, 5000, 5000, 100000 * 1.02 ** 4, 100000 * 1.02 ** 5].forEach((v, i) => expect(got[i]).toBeCloseTo(v, -1));
  });

  it('resumes at the return salary when one is set, and grows from there', () => {
    const got = pay({ p1BreakReturnSalary: 80000 });
    expect(got[4]).toBeCloseTo(80000, -1);
    expect(got[5]).toBeCloseTo(81600, -1);
  });

  it('shows break income today for a plan that starts mid-break, then resumes', () => {
    const got = pay({ p1BreakStartAge: 39, p1BreakEndAge: 42 });
    [5000, 5000, 100000 * 1.02 ** 2].forEach((v, i) => expect(got[i]).toBeCloseTo(v, -1));
  });

  it('keeps the salary cap on the growth path', () => {
    expect(pay({ p1SalaryCap: 103000 })[5]).toBeCloseTo(103000, -1);
  });
});

describe('retiredCashFlow', () => {
  const retired = (over: Partial<FireInputs> = {}): FireInputs => ({
    ...BASE, p1Age: 68, p1RetireAge: 64, p2Age: 66, p2RetireAge: 62, p1Salary: 0, p2Salary: 0,
    p1Trad401kBalance: 900000, p1TaxableBalance: 300000,
    p1SS: 24000, p1SSAge: 67, p2SS: 0, annualSpend: 60000, currentAnnualSpend: 95000,
    p1HCCost: 9000, p2HCCost: 9000, p1MedicareCost: 4000, p2MedicareCost: 4000, ...over,
  } as FireInputs);
  const run = (over: Partial<FireInputs> = {}, i = 0) => {
    const I = retired(over);
    const row = calcProjection(I)[i];
    return { row, rc: retiredCashFlow(I, row) };
  };
  const pension = (monthlyAmount: number) => ({ label: 'Plan', person: 'p1' as const, monthlyAmount, startAge: 65, colaPct: 1, survivorContinuationPct: 0 });
  const line = (lines: { id: string; value: number }[], id: string) => lines.find((l) => l.id === id)?.value;

  it('counts Social Security, and pays the rest from the portfolio as the projection does', () => {
    const { row, rc } = run();
    expect(line(rc.income, 'p1ss')).toBe(24000);
    expect(line(rc.costs, 'spending')).toBe(60000);
    expect(line(rc.costs, 'healthcare')).toBe(8000);
    expect(rc.netDraw).toBe(row.netDraw);
    expect(rc.totalCosts - rc.totalIncome).toBeCloseTo(row.netDraw, -1);
  });

  it('adds pensions, with the tax on them, and loan payments once the projection charges them', () => {
    const over = { pensions: [pension(1000)], p1DebtBalance: 20000, p1DebtMonthlyPayment: 300, p1DebtRate: 0.05 };
    const { row, rc } = run(over, 1);
    expect(line(rc.income, 'pension')).toBe(12000);
    expect(line(rc.costs, 'loans')).toBe(3600);
    expect(rc.loansFromNextYear).toBe(false);
    expect(run(over).rc.loansFromNextYear).toBe(true);
    expect(line(rc.costs, 'taxes')).toBeGreaterThan(0);
    expect(rc.totalCosts - rc.totalIncome).toBeCloseTo(row.netDraw, -1);
  });

  it('uses the spending phase that covers today', () => {
    const { rc } = run({ spendPhases: [{ label: 'Go-go', amount: 72000, startAge: 65, endAge: 75 }] });
    expect(line(rc.costs, 'spending')).toBe(72000);
  });

  it('shows no tax line when there is no income to tax', () => {
    const { rc } = run({ p1SS: 0 });
    expect(rc.income).toEqual([]);
    expect(line(rc.costs, 'taxes')).toBeUndefined();
  });

  it('draws nothing and reports what is left when income covers the year', () => {
    const { row, rc } = run({ pensions: [pension(12000)] });
    expect(row.netDraw).toBe(0);
    expect(rc.netDraw).toBe(0);
    expect(rc.leftOver).toBe(24000 + 144000 - 68000);
  });

  describe('while one partner still works', () => {
    const partRetired = (over: Partial<FireInputs> = {}): FireInputs => withDerivedTaxRates(retired({
      p2Age: 58, p2RetireAge: 64, p2Salary: 57000, p2ContribRate: 0.08, p2RothContrib: 3000, p2HCCost: 9000, ...over,
    }));
    const look = (over: Partial<FireInputs> = {}) => {
      const I = partRetired(over);
      const row = calcProjection(I)[0];
      return { I, row, rc: retiredCashFlow(I, row), cf: calcCashFlow(I) };
    };

    it('counts the retired partner\'s Social Security beside the pay, and draws what the projection draws', () => {
      const { row, rc, cf } = look();
      expect(rc.working).toBe(true);
      expect(line(rc.income, 'p2pay')).toBe(cf.p2Gross);
      expect(line(rc.income, 'p1ss')).toBe(24000);
      expect(row.netDraw).toBeGreaterThan(0);
      expect(rc.netDraw).toBe(row.netDraw);
      expect(rc.totalCosts - rc.totalIncome).toBeCloseTo(row.netDraw, -1);
      // The tax line is what is left of the row, so check it against the projection's own tax on the benefit.
      expect(line(rc.costs, 'taxes')).toBeCloseTo(row.ssTax, -1);
      expect(line(rc.costs, 'paytax')).toBeCloseTo(cf.p2Taxes, 6);
    });

    it('needs that income: without it the draw is larger by the benefit less its tax', () => {
      const withSS = look(), without = look({ p1SS: 0 });
      expect(without.rc.income.map((l) => l.id)).toEqual(['p2pay']);
      expect(line(without.rc.costs, 'taxes')).toBeUndefined();
      expect(without.row.netDraw - withSS.row.netDraw).toBeCloseTo(24000 - withSS.row.ssTax, -1);
    });

    it.each<[string, Partial<FireInputs>]>([
      ['a pension', { pensions: [pension(700)] }],
      ['bridge income', { p1BridgeEnabled: 1, p1BridgeIncome: 9000, p1BridgeStartAge: 64, p1BridgeEndAge: 72 }],
      ['a bonus and RSUs, which the projection invests', { p2Bonus: 0.1, p2RsuGrants: [{ label: 'Grant', annualVestValue: 12000, startAge: 55, endAge: 61 }] }],
      ['self-employment', { p2NetSEEarnings: 21000, p2Solo401kContribRate: 0.1 }],
      ['the first person as the one at work', { p1RetireAge: 71, p1Salary: 48000, p2Age: 66, p2RetireAge: 62, p2Salary: 0, p2SS: 11000, p2SSAge: 65 }],
    ])('adds up to the projection\'s draw with %s', (_name, over) => {
      const { row, rc } = look({ annualSpend: 84000, ...over });
      expect(row.netDraw).toBeGreaterThan(0);
      expect(rc.totalCosts - rc.totalIncome).toBeCloseTo(row.netDraw, -1);
      const tax = line(rc.costs, 'taxes') ?? 0;
      expect(tax).toBeGreaterThan(0);
      expect(tax).toBeLessThan(0.35 * rc.income.filter((l) => !l.id.endsWith('pay')).reduce((s, l) => s + l.value, 0));
    });

    it('shows what is left over when pay and income cover the year', () => {
      const { row, rc } = look({ p2Salary: 170000 });
      expect(row.netDraw).toBe(0);
      expect(rc.leftOver).toBeGreaterThan(0);
      expect(rc.leftOverLabel).toBe('Left over, before tax on the other income');
      expect(look({ p2Salary: 170000, p1SS: 0 }).rc.leftOverLabel).toBe('Left over');
    });

    it('leaves the savings rate on pay alone, and reports no savings gap', () => {
      const { cf } = look(), none = look({ p1SS: 0 }).cf;
      expect(cf.savingsRate).toBe(none.savingsRate);
      expect(cf.householdGross).toBe(57000);
      expect(cf.savingsGap).toBe(0);
    });
  });

  it('balances the flow chart, including one-time expenses kept apart', () => {
    const { rc } = run({ lifeExpenses: [{ label: 'Roof', amount: 15000, person: 'p1', age: 68 }] });
    expect(rc.oneTime).toBe(15000);
    const m = buildRetiredSankey(rc);
    const total = (side: string) => m.nodes.filter((n) => n.side === side).reduce((s, n) => s + n.value, 0);
    expect(total('source')).toBeCloseTo(total('sink'), -1);
    expect(total('source')).toBeCloseTo(total('trunk'), 0);
  });
});
