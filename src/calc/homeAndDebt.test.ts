import { describe, it, expect } from 'vitest';
import { homeParts } from './debt.js';
import {
  annualDebtPayment, debtPayoffYears, monthlyMortgagePayment, mortgageBalance, mortgagePayoffMonths,
  totalMortgageInterest, homeLoanTerms, ownedHomeLoan, retirementHousing, pmiPaymentCount,
} from './debt.js';
import { withDerivedTaxRates } from './tax.js';
import { calcProjection } from './projection.js';
import { calcCashFlow } from './cashflow.js';
import type { FireInputs } from '../types/index.js';
import { BASE } from './__fixtures__/baseInputs.js';

// ── Debt / mortgage tests ────────────────────────────────────────────
describe('annualDebtPayment', () => {
  it('returns monthly × 12 when balance is large', () => {
    expect(annualDebtPayment(50000, 500)).toBe(6000);
  });

  it('caps at remaining balance', () => {
    expect(annualDebtPayment(1000, 500)).toBe(1000);
  });

  it('returns 0 when balance is 0', () => {
    expect(annualDebtPayment(0, 500)).toBe(0);
  });
});

describe('monthlyMortgagePayment', () => {
  it('calculates standard 30-year payment correctly', () => {
    // $400k @ 6.5% / 30 yr ≈ $2,528/mo
    const pmt = monthlyMortgagePayment(400000, 0.065, 30);
    expect(pmt).toBeCloseTo(2528, 0);
  });

  it('returns 0 when principal is 0', () => {
    expect(monthlyMortgagePayment(0, 0.065, 30)).toBe(0);
  });

  it('higher rate means higher payment', () => {
    const low = monthlyMortgagePayment(400000, 0.04, 30);
    const high = monthlyMortgagePayment(400000, 0.07, 30);
    expect(high).toBeGreaterThan(low);
  });
});

describe('mortgageBalance', () => {
  it('balance is 0 after all payments are made', () => {
    const bal = mortgageBalance(400000, 0.065, 30, 360);
    expect(bal).toBeCloseTo(0, 0);
  });

  it('balance decreases over time', () => {
    const early = mortgageBalance(400000, 0.065, 30, 60);
    const later = mortgageBalance(400000, 0.065, 30, 180);
    expect(later).toBeLessThan(early);
  });

  it('extra payments reduce balance faster', () => {
    const normal = mortgageBalance(400000, 0.065, 30, 120);
    const extra = mortgageBalance(400000, 0.065, 30, 120, 500);
    expect(extra).toBeLessThan(normal);
  });
});

describe('0% mortgages', () => {
  it('repays a 0% loan in equal monthly shares with no interest', () => {
    expect(monthlyMortgagePayment(360000, 0, 30)).toBe(1000);
    expect(mortgageBalance(360000, 0, 30, 120)).toBe(240000);
    expect(mortgageBalance(360000, 0, 30, 360)).toBe(0);
    expect(mortgagePayoffMonths(360000, 0, 30)).toBe(360);
    expect(totalMortgageInterest(360000, 0, 30)).toBe(0);
    expect(totalMortgageInterest(360000, 0, 30, 500)).toBe(0);
  });

  it('pays a 0% loan off early with extra principal', () => {
    expect(mortgagePayoffMonths(360000, 0, 30, 1000)).toBe(180);
    expect(mortgageBalance(360000, 0, 30, 60, 1000)).toBe(240000);
  });
});

describe('home loan terms', () => {
  const HOME = {
    homeEnabled: 1 as const, homePurchasePrice: 400000, homeDownPct: 0.2, homeMortgageRate: 0.06,
    homeMortgageTerm: 30, homePurchaseP1Age: 40, homePropertyTaxPct: 0.01, homeInsuranceMaint: 3000,
  };

  it('uses a 0% down payment, property tax and rate as entered', () => {
    const t = homeLoanTerms({ ...BASE, ...HOME, homeDownPct: 0, homePropertyTaxPct: 0, homeMortgageRate: 0 });
    expect(t.downPct).toBe(0);
    expect(t.principal).toBe(400000);
    expect(t.propTaxPct).toBe(0);
    expect(t.rate).toBe(0);
    const h = homeParts({ ...BASE, ...HOME, homeDownPct: 0, homePropertyTaxPct: 0 });
    expect(h.downAmt).toBe(0);
    expect(h.annualPropTax).toBe(0);
  });

  it('falls back only for a missing value, and treats a 0 term as 30 years', () => {
    const missing = { ...BASE, ...HOME, homeDownPct: undefined, homePropertyTaxPct: undefined, homeMortgageRate: undefined, homeMortgageTerm: 0 } as unknown as FireInputs;
    const t = homeLoanTerms(missing);
    expect(t.downPct).toBe(0.2);
    expect(t.propTaxPct).toBe(0.012);
    expect(t.rate).toBe(0);
    expect(t.termYrs).toBe(30);
  });

  it('charges the same housing cost for a 0 term as for a 30-year term, in the projection and Cash Flow', () => {
    const thirty: FireInputs = { ...BASE, ...HOME };
    const zero: FireInputs = { ...BASE, ...HOME, homeMortgageTerm: 0 };
    const row = (I: FireInputs) => calcProjection(I).find((r) => r.p1age === 45)!;
    expect(row(zero).annualHousingCost).toBeGreaterThan(HOME.homePurchasePrice * 0.01 + 3000);
    expect(row(zero).annualHousingCost).toBeCloseTo(row(thirty).annualHousingCost, 6);
    expect(row(zero).homeEquity).toBeCloseTo(row(thirty).homeEquity, 6);
    expect(calcCashFlow(withDerivedTaxRates(zero)).annualHousing).toBeCloseTo(calcCashFlow(withDerivedTaxRates(thirty)).annualHousing, 6);
    expect(calcCashFlow(withDerivedTaxRates(zero)).annualHousing).toBeCloseTo(homeParts(thirty).rawPayment * 12 + 4000 + 3000, 6);
  });

  it('charges a 0% loan its straight-line payment in the projection', () => {
    const I: FireInputs = { ...BASE, ...HOME, homeDownPct: 0.1, homeMortgageRate: 0, homePropertyTaxPct: 0, homeInsuranceMaint: 0 };
    const rows = calcProjection(I);
    const at = (age: number) => rows.find((r) => r.p1age === age)!;
    expect(at(41).annualHousingCost).toBeCloseTo(360000 / 360 * 12, 6);
    expect(at(41).homeEquity).toBeCloseTo(400000 - (360000 - 1000 * 12), 6);
    expect(at(51).homeEquity - at(41).homeEquity).toBeCloseTo(120000, 6);
  });
});

describe('a home bought after retirement', () => {
  const LATE = {
    homeEnabled: 1 as const, homePurchasePrice: 300000, homeDownPct: 0.2, homeMortgageRate: 0.06,
    homeMortgageTerm: 30, homePurchaseP1Age: 68, homePropertyTaxPct: 0.01, homeInsuranceMaint: 2000,
    homeKeepAtRetire: 0 as const, p1RetireAge: 65, p2RetireAge: 65,
  };

  it('is kept and charged even with "keep at retirement" off', () => {
    const rows = calcProjection({ ...BASE, ...LATE });
    const at = (age: number) => rows.find((r) => r.p1age === age)!;
    expect(at(67).homeEquity).toBe(0);
    expect(at(67).annualHousingCost).toBe(0);
    for (const age of [68, 70, 80]) {
      expect(at(age).annualHousingCost).toBeGreaterThan(0);
      expect(at(age).homeEquity).toBeGreaterThan(0);
    }
    expect(at(68).homeEquity).toBeCloseTo(60000, 0);
  });

  it('matches the same plan with "keep at retirement" on', () => {
    const off = calcProjection({ ...BASE, ...LATE });
    const on = calcProjection({ ...BASE, ...LATE, homeKeepAtRetire: 1 });
    expect(off.map((r) => r.combined)).toEqual(on.map((r) => r.combined));
  });

  it('still sells a home bought before retirement', () => {
    const rows = calcProjection({ ...BASE, ...LATE, homePurchaseP1Age: 50 });
    const at = (age: number) => rows.find((r) => r.p1age === age)!;
    expect(at(64).homeEquity).toBeGreaterThan(0);
    expect(at(65).homeEquity).toBe(0);
    expect(at(66).annualHousingCost).toBe(0);
  });
});

describe('debtPayoffYears', () => {
  it('returns null when monthly payment is 0', () => {
    expect(debtPayoffYears(10000, 0, 0.05)).toBeNull();
  });

  it('higher payment means faster payoff', () => {
    const slow = debtPayoffYears(10000, 200, 0.05);
    const fast = debtPayoffYears(10000, 400, 0.05);
    expect(fast).toBeLessThan(slow!);
  });
});

describe('home carry cost and sale at retirement', () => {
  const KEEP: FireInputs = {
    ...BASE,
    homeEnabled: 1,
    homePurchasePrice: 600000,
    homeDownPct: 0.2,
    homeMortgageRate: 0.06,
    homeMortgageTerm: 30,
    homePurchaseP1Age: 40,
    homePropertyTaxPct: 0.012,
    homeInsuranceMaint: 6000,
    homeKeepAtRetire: 1,
  };
  const SELL: FireInputs = { ...KEEP, homeKeepAtRetire: 0 };

  it('property tax and maintenance survive retirement when the home is kept', () => {
    const row = calcProjection(KEEP).find((r) => r.p1age === 65)!;
    expect(row.bothRet).toBe(true);
    // 600k x 1.2% property tax + 6k insurance/maintenance, mortgage long since started
    expect(row.annualHousingCost).toBeGreaterThanOrEqual(600000 * 0.012 + 6000);
  });

  it('retirement gross need carries the home cost on top of spend and healthcare', () => {
    const row = calcProjection(KEEP).find((r) => r.p1age === 65)!;
    expect(row.grossNeed - row.totalHC - row.annualHousingCost).toBeCloseTo(BASE.annualSpend, 2);
  });

  it('keeping the home costs more than having no home at all', () => {
    const kept = calcProjection(KEEP).find((r) => r.p1age === 65)!;
    const none = calcProjection(BASE).find((r) => r.p1age === 65)!;
    expect(kept.grossNeed).toBeGreaterThan(none.grossNeed);
  });

  it('selling at retirement ends the carry cost and clears reported equity', () => {
    const atRetire = calcProjection(SELL).find((r) => r.p1age === 60)!;
    expect(atRetire.annualHousingCost).toBe(0);
    expect(atRetire.homeEquity).toBe(0);
  });

  it('sale proceeds land in taxable instead of being double counted as equity', () => {
    const sold = calcProjection(SELL).find((r) => r.p1age === 60)!;
    const kept = calcProjection(KEEP).find((r) => r.p1age === 60)!;
    expect(kept.homeEquity).toBeGreaterThan(0);
    expect(sold.p1Taxable).toBeGreaterThan(kept.p1Taxable);
  });

  it('equity still accrues while working', () => {
    const row = calcProjection(KEEP).find((r) => r.p1age === 50)!;
    expect(row.homeEquity).toBeGreaterThan(0);
    expect(row.annualHousingCost).toBeGreaterThan(0);
  });

  it('a zero appreciation rate leaves the home value flat in real terms', () => {
    const row = calcProjection({ ...KEEP, homeAppreciation: 0 }).find((r) => r.p1age === 70)!;
    // Mortgage paid off by 70 (bought at 40, 30-year term), so equity is the full price
    expect(row.homeEquity).toBeCloseTo(600000, -2);
  });

  it('appreciation compounds the home value above the purchase price', () => {
    const row = calcProjection({ ...KEEP, homeAppreciation: 0.02 }).find((r) => r.p1age === 70)!;
    expect(row.homeEquity).toBeCloseTo(600000 * Math.pow(1.02, 30), -2);
  });

  it('a sale gain inside the §121 exclusion is untaxed', () => {
    // 30 years at 1% real ≈ $809k value, an ~$209k gain — well inside the $500k MFJ exclusion
    const I: FireInputs = { ...SELL, homeAppreciation: 0.01, p1RetireAge: 70, p2RetireAge: 70 };
    const proj = calcProjection(I);
    const beforeSale = proj.find((r) => r.p1age === 69)!;
    const atSale = proj.find((r) => r.p1age === 70)!;
    const expectedEquity = 600000 * Math.pow(1.01, 30);
    expect(atSale.p1Taxable - beforeSale.p1Taxable).toBeGreaterThan(expectedEquity * 0.9);
  });

  it('a sale gain above the §121 exclusion is taxed at the LTCG rate', () => {
    const modest: FireInputs = { ...SELL, homeAppreciation: 0.01, p1RetireAge: 70, p2RetireAge: 70 };
    const large: FireInputs = { ...modest, homeAppreciation: 0.05 };
    const sale = (I: FireInputs): number => {
      const proj = calcProjection(I);
      return proj.find((r) => r.p1age === 70)!.p1Taxable - proj.find((r) => r.p1age === 69)!.p1Taxable;
    };
    const modestValue = 600000 * Math.pow(1.01, 30);
    const largeValue = 600000 * Math.pow(1.05, 30);
    // The bigger sale keeps a smaller share of its equity because the excess gain is taxed
    expect(sale(large) / largeValue).toBeLessThan(sale(modest) / modestValue);
  });

  it('single filers get the smaller §121 exclusion', () => {
    const base: FireInputs = { ...SELL, homeAppreciation: 0.05, p1RetireAge: 70, p2RetireAge: 70 };
    const sale = (I: FireInputs): number => {
      const proj = calcProjection(I);
      return proj.find((r) => r.p1age === 70)!.p1Taxable - proj.find((r) => r.p1age === 69)!.p1Taxable;
    };
    const mfj = sale(base);
    const single = sale({ ...base, p2Enabled: 0, filingStatus: 'single' });
    // Same home, same gain — a single filer shelters $250k instead of $500k
    expect(single).toBeLessThan(mfj);
  });

  it('a modest-spend household keeps a larger share of the same sale gain than a high-spend one — the progressive-bracket signature a flat rate could not produce', () => {
    // Same home, same appreciation, same exclusion — only annualSpend (and so grossNeed,
    // the LTCG stacking base) differs. A flat rate would retain the identical fraction
    // regardless of spend level; real progressive brackets retain more for the household
    // whose stack sits lower against the 0/15/20% breakpoints.
    const modestSpend: FireInputs = { ...SELL, homeAppreciation: 0.05, p1RetireAge: 70, p2RetireAge: 70, annualSpend: 20000 };
    const highSpend: FireInputs = { ...modestSpend, annualSpend: 400000 };
    const sale = (I: FireInputs): number => {
      const proj = calcProjection(I);
      return proj.find((r) => r.p1age === 70)!.p1Taxable - proj.find((r) => r.p1age === 69)!.p1Taxable;
    };
    const equity = 600000 * Math.pow(1.05, 30);
    expect(sale(modestSpend) / equity).toBeGreaterThan(sale(highSpend) / equity);
  });
});

describe('private mortgage insurance', () => {
  const HOME: FireInputs = {
    ...BASE, p1Age: 40, p1BirthYear: BASE.p1BirthYear + (BASE.p1Age - 40), homeEnabled: 1, homePurchasePrice: 400_000, homeDownPct: 0.1, homeMortgageRate: 0.06,
    homeMortgageTerm: 30, homePurchaseP1Age: 40, homePropertyTaxPct: 0.01, homeInsuranceMaint: 3_000, homeKeepAtRetire: 1, homePmiPct: 0.006,
  };
  const count = pmiPaymentCount(400_000, 360_000, 0.06, 30);

  it('ends at the payment that brings the loan to 80% of the price', () => {
    expect(mortgageBalance(360_000, 0.06, 30, count)).toBeLessThanOrEqual(320_001);
    expect(mortgageBalance(360_000, 0.06, 30, count - 1)).toBeGreaterThan(320_001);
    expect(pmiPaymentCount(400_000, 360_000, 0.06, 30, 500)).toBeLessThan(count);
    expect(pmiPaymentCount(400_000, 320_000, 0.06, 30)).toBe(0);
    expect(pmiPaymentCount(400_000, 360_000, 0, 30)).toBe(40);
  });

  it('is in the monthly payment, and gone from it once an owner has passed the end', () => {
    const h = homeParts(HOME);
    expect(h.pmiMonthly).toBe(180);
    expect(h.monthlyPayment - homeParts({ ...HOME, homePmiPct: 0 }).monthlyPayment).toBeCloseTo(180, 6);
    expect(h.annualCarry / 12).toBeCloseTo(h.monthlyHold, 6);
    expect(homeParts({ ...HOME, homePurchaseP1Age: 40 - Math.ceil(count / 12) }).pmiMonthly).toBe(0);
    expect(homeParts({ ...HOME, homeDownPct: 0.2 }).pmiMonthly).toBe(0);
  });

  it('is charged by the projection only for the months owed, and by cash flow this year', () => {
    const withPmi = calcProjection(HOME), without = calcProjection({ ...HOME, homePmiPct: 0 });
    const extra = withPmi.map((r, i) => r.annualHousingCost - without[i].annualHousingCost);
    expect(extra[0]).toBeCloseTo(180 * 12, 0);
    expect(Math.abs(extra.reduce((a, b) => a + b, 0) - 180 * count)).toBeLessThan(12);
    expect(extra[Math.ceil(count / 12)]).toBe(0);
    expect(calcCashFlow(HOME).annualHousing - calcCashFlow({ ...HOME, homePmiPct: 0 }).annualHousing).toBeCloseTo(2160, 0);
    expect(calcProjection({ ...HOME, homeDownPct: 0.2 })).toEqual(calcProjection({ ...HOME, homeDownPct: 0.2, homePmiPct: 0 }));
  });
});

describe('retirementHousing', () => {
  const HOME: FireInputs = {
    ...BASE, homeEnabled: 1, homePurchasePrice: 420_000, homeDownPct: 0.2, homeMortgageRate: 0.06, homeMortgageTerm: 30,
    homePurchaseP1Age: 46, homePropertyTaxPct: 0.011, homeInsuranceMaint: 5_200, homeExtraMonthlyPayment: 150,
    homeKeepAtRetire: 1, housingInflationExcess: 0.01,
  };
  const cases: [string, Partial<FireInputs>, string[]][] = [
    ['kept, mortgage outlasts retirement', {}, ['mortgage', 'paidOff']],
    ['paid off before retirement', { homeMortgageTerm: 15 }, ['paidOff']],
    ['sold at retirement', { homeKeepAtRetire: 0 }, ['sold']],
    ['partner retires first, then sold', { homeKeepAtRetire: 0, p2RetireAge: 57 }, ['mortgage', 'sold']],
    ['bought after retirement', { homePurchaseP1Age: 63 }, ['none', 'mortgage', 'paidOff']],
    ['already owned', { homePurchaseP1Age: 30 }, ['paidOff']],
    ['PMI still owed at retirement', { homeDownPct: 0.05, homePurchaseP1Age: 57, homePmiPct: 0.006 }, ['mortgagePmi', 'mortgage', 'paidOff']],
    ['no home', { homeEnabled: 0, currentAnnualRent: 30_000 }, ['none']],
    ['solo', { p2Enabled: 0, p2RetireAge: 45 }, ['mortgage', 'paidOff']],
  ];
  it.each(cases)('matches the projection at every stage: %s', (_name, over, kinds) => {
    const I = { ...HOME, ...over };
    const stages = retirementHousing(I);
    expect(stages.map((s) => s.kind)).toEqual(kinds);
    const rows = calcProjection(I);
    expect(stages[0].p1Age).toBe(rows.find((r) => r.p1ret || (I.p2Enabled && r.p2ret))!.p1age);
    for (const s of stages) expect(rows.find((r) => r.p1age === s.p1Age)!.annualHousingCost).toBeCloseTo(s.annual, 1);
  });
});

describe('a home owned now', () => {
  const at = (I: FireInputs, age: number) => calcProjection(I).find((r) => r.p1age === age)!;
  const AGED: FireInputs = { ...BASE, p1Age: 46, p1BirthYear: BASE.p1BirthYear + (BASE.p1Age - 46), p1RetireAge: 60 };
  const OWNED: FireInputs = {
    ...AGED, homeEnabled: 1, homeOwnedNow: 1, homeValueToday: 560_000, homeBalanceOwed: 253_000, homeMonthlyPI: 1_398, homeYearsLeft: 21,
    homePurchasePrice: 385_000, homePropertyTaxPct: 0.01, homeInsuranceMaint: 5_000, homeKeepAtRetire: 1,
  };
  // The same home entered as a purchase, and as it stands nine years on.
  const BOUGHT: FireInputs = {
    ...AGED, homeEnabled: 1, homePurchasePrice: 385_000, homeDownPct: 0.2, homeMortgageRate: 0.0325, homeMortgageTerm: 30,
    homePurchaseP1Age: 37, homePropertyTaxPct: 0.01, homeInsuranceMaint: 5_000, homeKeepAtRetire: 1,
  };
  const asOwned = (I: FireInputs): FireInputs => {
    const t = homeLoanTerms(I);
    const yrs = I.p1Age - I.homePurchaseP1Age;
    const value = t.price * Math.pow(1 + I.homeAppreciation, yrs);
    return {
      ...I, homeOwnedNow: 1, homeValueToday: value, homePropertyTaxPct: I.homePropertyTaxPct * t.price / value,
      homeBalanceOwed: mortgageBalance(t.principal, t.rate, t.termYrs, yrs * 12),
      homeMonthlyPI: monthlyMortgagePayment(t.principal, t.rate, t.termYrs), homeYearsLeft: t.termYrs - yrs,
    };
  };

  it('counts the value today less the balance owed, not the price paid', () => {
    expect(calcProjection(OWNED)[0].homeEquity).toBe(307_000);
    expect(homeParts(OWNED)).toMatchObject({ price: 560_000, principal: 253_000, downAmt: 0, baseMonthly: 1_398 });
    expect(calcProjection(OWNED)[0].annualHousingCost).toBeCloseTo(1_398 * 12 + 5_600 + 5_000, 0);
    expect(calcCashFlow(withDerivedTaxRates(OWNED)).annualHousing).toBeCloseTo(1_398 * 12 + 5_600 + 5_000, 0);
  });

  it('takes nothing from savings for a down payment', () => {
    const noHome = calcProjection({ ...OWNED, homeEnabled: 0 });
    const owned = calcProjection(OWNED);
    expect(owned[0].combined).toBe(noHome[0].combined);
    expect(owned.every((r) => r.downPaymentCash === undefined)).toBe(true);
  });

  it.each([
    ['kept', {}],
    ['kept, growing', { homeAppreciation: 0.015 }],
    ['sold at retirement', { homeKeepAtRetire: 0 as const, homeAppreciation: 0.02 }],
    ['sold at a taxable gain, filing single', { homeKeepAtRetire: 0 as const, homeAppreciation: 0.05, p2Enabled: 0 as const, filingStatus: 'single' as const }],
  ])('matches the same home entered as a purchase: %s', (_name, over) => {
    const bought: FireInputs = { ...BOUGHT, ...over };
    const a = calcProjection(bought), b = calcProjection(asOwned(bought));
    expect(b).toHaveLength(a.length);
    a.forEach((r, i) => {
      expect(Math.abs(b[i].homeEquity - r.homeEquity), `equity at ${r.p1age}`).toBeLessThanOrEqual(1);
      expect(Math.abs(b[i].annualHousingCost - r.annualHousingCost), `cost at ${r.p1age}`).toBeLessThanOrEqual(1);
      expect(Math.abs(b[i].combined - r.combined), `portfolio at ${r.p1age}`).toBeLessThanOrEqual(2);
    });
    expect(retirementHousing(asOwned(bought)).map((s) => [s.p1Age, s.kind])).toEqual(retirementHousing(bought).map((s) => [s.p1Age, s.kind]));
  });

  it('ignores the purchase terms, and a purchase ignores the owned figures', () => {
    const stale: Partial<FireInputs> = { homeDownPct: 0.05, homeMortgageRate: 0.09, homeMortgageTerm: 15, homePmiPct: 0.01, homePurchaseP1Age: 70 };
    expect(calcProjection({ ...OWNED, ...stale })).toEqual(calcProjection(OWNED));
    expect(calcProjection({ ...BOUGHT, homeValueToday: 900_000, homeBalanceOwed: 1, homeMonthlyPI: 9_999, homeYearsLeft: 3, homePmiMonthly: 200 })).toEqual(calcProjection(BOUGHT));
  });

  it('works the rate out from the balance, payment and years left', () => {
    const pmt = monthlyMortgagePayment(253_000, 0.0325, 21.5);
    const loan = ownedHomeLoan({ homeBalanceOwed: 253_000, homeMonthlyPI: pmt, homeYearsLeft: 21.5 });
    expect(loan.rate).toBeCloseTo(0.0325, 8);
    expect(loan.termYrs).toBe(21.5);
  });

  it('ends the payment in mid-plan and keeps the tax and upkeep', () => {
    expect(at(OWNED, 66).annualHousingCost).toBeCloseTo(1_398 * 12 + 10_600, 0);
    expect(at(OWNED, 67).annualHousingCost).toBe(10_600);
    expect(at(OWNED, 67).homeEquity).toBe(560_000);
    const extra: FireInputs = { ...OWNED, homeExtraMonthlyPayment: 400 };
    expect(at(extra, 62).annualHousingCost).toBe(10_600);
  });

  it('charges a paid-off home its tax and upkeep only, even with an extra payment left over', () => {
    const paid: FireInputs = { ...OWNED, homeBalanceOwed: 0, homeMonthlyPI: 1_398, homeExtraMonthlyPayment: 300, homePmiMonthly: 90 };
    expect(calcProjection(paid)[0].homeEquity).toBe(560_000);
    expect(calcProjection(paid)[0].annualHousingCost).toBe(10_600);
    expect(homeParts(paid)).toMatchObject({ principal: 0, totalMonthly: 0, pmiMonthly: 0, payoffMonths: 0, annualCarry: 10_600 });
    expect(retirementHousing(paid).map((s) => s.kind)).toEqual(['paidOff']);
  });

  it('keeps charging a payment too small for the years left, with no interest', () => {
    const slow = ownedHomeLoan({ homeBalanceOwed: 240_000, homeMonthlyPI: 1_000, homeYearsLeft: 10 });
    expect(slow).toMatchObject({ rate: 0, termYrs: 20, yearsLeft: 10 });
    const I: FireInputs = { ...OWNED, homeBalanceOwed: 240_000, homeMonthlyPI: 1_000, homeYearsLeft: 10 };
    expect(at(I, 65).annualHousingCost).toBe(22_600);
    expect(at(I, 66).annualHousingCost).toBe(10_600);
  });

  it('treats a 0% loan with a rounded payment as ending on time', () => {
    expect(ownedHomeLoan({ homeBalanceOwed: 100_000, homeMonthlyPI: 277.77, homeYearsLeft: 30 })).toMatchObject({ rate: 0, termYrs: 30 });
  });

  it('keeps a payment that implies an impossible rate, and ends the loan sooner', () => {
    const loan = ownedHomeLoan({ homeBalanceOwed: 100_000, homeMonthlyPI: 3_000, homeYearsLeft: 20 });
    expect(loan.rate).toBe(0.12);
    expect(loan.termYrs).toBeLessThan(4);
    expect(monthlyMortgagePayment(100_000, loan.rate, loan.termYrs)).toBeCloseTo(3_000, 6);
  });

  it('stays finite for any balance, payment and years', () => {
    for (const homeBalanceOwed of [1, 5_000, 2_000_000]) for (const homeMonthlyPI of [0, 0.01, 500, 90_000]) for (const homeYearsLeft of [0, 0.1, 7.3, 50, 400]) {
      const rows = calcProjection({ ...OWNED, homeBalanceOwed, homeMonthlyPI, homeYearsLeft });
      expect(rows.every((r) => Number.isFinite(r.homeEquity) && Number.isFinite(r.annualHousingCost))).toBe(true);
    }
  });

  it('charges PMI until the loan is down to 80% of the price paid, or of the value today without one', () => {
    const pmi: FireInputs = { ...OWNED, homeValueToday: 400_000, homePurchasePrice: 385_000, homeBalanceOwed: 340_000, homeMonthlyPI: 2_100, homeYearsLeft: 28, homePmiMonthly: 150 };
    const t = homeLoanTerms(pmi);
    expect(mortgageBalance(t.principal, t.rate, t.termYrs, t.pmiPayments)).toBeLessThanOrEqual(385_000 * 0.8 + 1);
    expect(mortgageBalance(t.principal, t.rate, t.termYrs, t.pmiPayments - 1)).toBeGreaterThan(385_000 * 0.8 + 1);
    expect(homeLoanTerms({ ...pmi, homePurchasePrice: 0 }).pmiPayments).toBeLessThan(t.pmiPayments);
    expect(calcProjection(pmi)[0].annualHousingCost - calcProjection({ ...pmi, homePmiMonthly: 0 })[0].annualHousingCost).toBeCloseTo(1_800, 0);
    expect(homeParts(pmi).pmiMonthly).toBe(150);
  });

  it('taxes a sale on the price paid, and only on growth from today when it is blank', () => {
    const sell: FireInputs = { ...OWNED, homeKeepAtRetire: 0, homeValueToday: 1_100_000, homePurchasePrice: 300_000 };
    const kept = at({ ...sell, homeKeepAtRetire: 1 }, 60).homeEquity;
    const paid = at(sell, 60), blank = at({ ...sell, homePurchasePrice: 0 }, 60), full = at({ ...sell, homePurchasePrice: 1_100_000 }, 60);
    expect(paid.homeEquity).toBe(0);
    expect(paid.homeSaleProceeds!).toBeLessThan(blank.homeSaleProceeds!);
    expect(blank).toEqual(full);
    expect(blank.homeSaleProceeds!).toBeLessThanOrEqual(kept);
    // Inside the exclusion the price paid changes nothing.
    const small: FireInputs = { ...OWNED, homeKeepAtRetire: 0, homeValueToday: 300_000 };
    expect(at({ ...small, homePurchasePrice: 0 }, 60).homeSaleProceeds).toBe(at({ ...small, homePurchasePrice: 100_000 }, 60).homeSaleProceeds);
  });

  it('is left out of the plan until a value is entered', () => {
    const blank: FireInputs = { ...OWNED, homeValueToday: 0 };
    expect(calcProjection(blank).every((r) => r.homeEquity === 0 && r.annualHousingCost === 0)).toBe(true);
    expect(retirementHousing(blank)).toEqual([{ p1Age: 60, kind: 'none', annual: 0 }]);
  });
});
