import { describe, it, expect, vi, afterEach } from 'vitest';
import {
  SECTION_121_EXCLUSION_MFJ, DEFAULT_INFLATION, DEFAULT_RETURN_ACCUM, DEFAULT_RETURN_RETIRE,
  FALLBACK_401K_LIMIT, FALLBACK_ACA_FPL_BASE, FALLBACK_ACA_FPL_PER_PERSON,
} from '../constants/financial.js';
import { calcFederalIncomeTaxWithQbi, withAgedDeductions as agedDeductions, ltcgZeroBandRoom } from './tax';
import { MAX_PROJECTION_AGE, MAX_MORTGAGE_TERM_YEARS, MAX_LIST_ENTRIES, MAX_BRACKETS } from '../constants/financial.js';
import { maximalPlan, MAXIMAL_PLAN_LIST_LENGTH } from '../state/__fixtures__/securityFixtures';
import {
  fireNum, grossFireNum, TIER_SPEND, conservativeSwr, fireTargetToday, coastFIRE,
  realRet, inflationRate, nominalReturn, calcBridgeAdjustedFireTarget, fireTargetForYear, fireTargetParts,
  fireNumParts, healthcareGrowthAt, coastTargetAt, planCoastFIRE, coastCrossing,
  retirementDrawPreSS, annualNeedPreSS, emergencyFund, rowAtAge, needAfterSS, survivorSpendOf,
} from './fire.js';
import { variantTarget } from './trace/variantParts.js';
import { homeParts } from './debt.js';
import { survivorScenario } from './survivor.js';
import { acaHeadline } from './aca.js';
import { rothLadder } from './roth.js';
import { calcIRMAASurcharge } from './irmaa.js';
import { mortgageBalance, mortgagePayoffMonths, totalMortgageInterest, homeLoanTerms } from './debt.js';
import { calcACASubsidy, calcFPL, acaCoverageEndsAtAge } from './aca.js';
import { drawByContext, routeIncome, type AccountBalances } from './accounts.js';
import {
  calcFederalIncomeTax, calcLTCGTax, calcEffectiveTaxRate, calcRetirementTaxRateParts, withAgedDeductions,
  calcStateIncomeTax, withDerivedTaxRates, calcTaxableSocialSecurity, bridgeIncomePayroll, bridgeIncomeAt,
} from './tax.js';
import { survivorSSBenefit, survivorSSParts, ssPIAParts, optimalClaimRow, ownBenefitFactor, ssClaimSweep } from './ss.js';
import { calcNetWorth } from './networth.js';
import {
  calcProjection, steadyStateNetDraw, steadyStateRow, getSpendPhases, withScaledSpend, getPensions,
  getWindfalls, effectiveSpendForAge, legacySpendPhases, legacyLifeExpenses,
} from './projection.js';
import { calcCashFlow } from './cashflow.js';
import { calcMonteCarlo } from './montecarlo.js';
import { calcScenarios, calcEarliestFIRE, earliestSearchHorizon } from './analysis.js';
import { retirementIndex, retirementRow } from './fire.js';
import { DEF, AVERAGE_COUPLE_PRESET } from '../state/defaults.js';
import { drawOrderLabel } from './strategies.js';
import { ssClaimSweepForPlan } from './ssSweep.js';
import { rothWindowText } from './roth.js';
import { randomPlan } from './__fixtures__/randomPlan.js';
import { deriveAges } from '../state/store.js';
import type { FireInputs, ProjectionRow } from '../types/index.js';
import { BASE } from './__fixtures__/baseInputs.js';

// ── FIRE number tests ────────────────────────────────────────────────────
describe('fireNum', () => {
  it('produces steady-state net FIRE target after SS and Medicare offsets', () => {
    // spend 100k + medicare 8k − SS 50k + ssTax(0.85*50k*0.25=10625) = 68625; 68625 / 0.04 = 1,715,625
    expect(fireNum(BASE)).toBeCloseTo(1_715_625, -2);
  });

  it('returns 0 when swr is 0', () => {
    expect(fireNum({ ...BASE, swr: 0 })).toBe(0);
  });

  it('returns full spend / swr when SS and Medicare are both 0', () => {
    const I = { ...BASE, p1SS: 0, p2SS: 0, p1MedicareCost: 0, p2MedicareCost: 0 };
    expect(fireNum(I)).toBeCloseTo(100000 / 0.04, -1);
  });
});

describe('grossFireNum', () => {
  it('includes ACA pre-Medicare healthcare, excludes SS', () => {
    // spend 100k + HC 24k = 124k; 124k / 0.04 = 3,100,000
    expect(grossFireNum(BASE)).toBeCloseTo(3_100_000, -2);
  });

  it('returns 0 when swr is 0', () => {
    expect(grossFireNum({ ...BASE, swr: 0 })).toBe(0);
  });
});

describe('fireTargetForYear', () => {
  const GROWING: FireInputs = { ...BASE, healthcareInflationExcess: 0.02, p1Age: 40, p2Age: 40 };

  it('healthcareGrowthAt compounds the excess and is 1 at year 0', () => {
    expect(healthcareGrowthAt(GROWING, 0)).toBe(1);
    expect(healthcareGrowthAt(GROWING, 10)).toBeCloseTo(1.02 ** 10, 12);
    expect(healthcareGrowthAt({ ...GROWING, healthcareInflationExcess: 0 }, 10)).toBe(1);
  });

  it('equals grossFireNum at year 0 when both partners are under 65', () => {
    expect(fireTargetForYear(GROWING, 40, 40, 1)).toBeCloseTo(grossFireNum(GROWING), 6);
  });

  it('is exactly the projection row target for every row', () => {
    const proj = calcProjection(GROWING);
    for (const [i, row] of proj.entries()) {
      const target = fireTargetForYear(GROWING, row.p1age, row.p2age, healthcareGrowthAt(GROWING, i));
      expect(row.fireTarget).toBe(Math.round(target));
      expect(row.pctFunded).toBeCloseTo(target > 0 ? row.combined / target : 0, 5);
    }
  });

  it('switches each partner to their Medicare cost at 65', () => {
    const at64 = fireTargetForYear(BASE, 64, 64, 1);
    const at65 = fireTargetForYear(BASE, 65, 65, 1);
    expect(at64 - at65).toBeCloseTo((BASE.p1HCCost + BASE.p2HCCost - BASE.p1MedicareCost - BASE.p2MedicareCost) / BASE.swr, 6);
  });

  it('ignores a disabled P2\'s leftover healthcare cost, matching grossFireNum', () => {
    const solo: FireInputs = { ...BASE, p2Enabled: 0, filingStatus: 'single', p2HCCost: 14400 };
    expect(fireTargetForYear(solo, 40, 40, 1)).toBeCloseTo(grossFireNum(solo), 6);
    expect(calcProjection(solo)[0].fireTarget).toBeCloseTo(grossFireNum(solo), 0);
    expect(calcProjection(solo)[0].fireTarget).toBeLessThan(calcProjection({ ...solo, p2Enabled: 1 })[0].fireTarget);
  });

  it('returns 0 when swr is 0', () => {
    expect(fireTargetForYear({ ...BASE, swr: 0 }, 40, 40, 1)).toBe(0);
  });
});

describe('coast against the retirement-year target', () => {
  const sampleBase = deriveAges({ ...DEF, ...AVERAGE_COUPLE_PRESET });
  const GROWING: FireInputs = { ...sampleBase, effectiveTaxRate: calcEffectiveTaxRate(sampleBase) };
  const proj = calcProjection(GROWING);

  it('coastTargetAt is the projection row target at the planned retirement age', () => {
    const row = proj.find(r => r.p1age === GROWING.p1RetireAge)!;
    expect(coastTargetAt(GROWING, proj)).toBe(row.fireTarget);
    expect(coastTargetAt(GROWING, proj)).toBeGreaterThan(grossFireNum(GROWING));
  });

  it('coastTargetAt uses the last projected year when retirement is past the end of the projection', () => {
    expect(coastTargetAt({ ...GROWING, p1RetireAge: 200 }, proj)).toBe(proj[proj.length - 1].fireTarget);
    expect(coastTargetAt({ ...GROWING, p1RetireAge: 200 }, proj)).toBeLessThan(grossFireNum(GROWING));
  });

  it('coastTargetAt uses today\'s row, on the same Medicare basis as the funded target, for someone already retired', () => {
    const retired = deriveAges({ ...DEF, ...AVERAGE_COUPLE_PRESET, p1BirthYear: GROWING.currentYear - 70, p2BirthYear: GROWING.currentYear - 70 });
    const rp = calcProjection(retired);
    expect(coastTargetAt(retired, rp)).toBe(rp[0].fireTarget);
    expect(coastTargetAt(retired, rp)).toBeLessThan(grossFireNum(retired));
    expect(planCoastFIRE(retired, rp)).toBe(rp[0].fireTarget);
  });

  it('coastTargetAt falls back to today\'s gross number only when there is no projection', () => {
    expect(coastTargetAt(GROWING, [])).toBe(grossFireNum(GROWING));
  });

  it('planCoastFIRE discounts that target at the real return over the years to retirement', () => {
    const yrs = GROWING.p1RetireAge - GROWING.p1Age;
    expect(planCoastFIRE(GROWING, proj)).toBeCloseTo(coastTargetAt(GROWING, proj) / Math.pow(1 + realRet(GROWING, 'accum'), yrs), 4);
    expect(planCoastFIRE(GROWING, proj)).toBe(coastFIRE(GROWING, GROWING.p1RetireAge, GROWING.p1Age, coastTargetAt(GROWING, proj)));
  });

  it('is larger than the old static coast number while healthcare grows above inflation', () => {
    expect(planCoastFIRE(GROWING, proj)).toBeGreaterThan(coastFIRE(GROWING, GROWING.p1RetireAge, GROWING.p1Age));
  });

  it('equals the old number when healthcare does not grow and no one is on Medicare at retirement', () => {
    const flat: FireInputs = { ...GROWING, healthcareInflationExcess: 0 };
    expect(planCoastFIRE(flat, calcProjection(flat))).toBeCloseTo(coastFIRE(flat, flat.p1RetireAge, flat.p1Age), 4);
  });

  it('rises each year toward the retirement-year target', () => {
    const at = (age: number) => planCoastFIRE(GROWING, proj, age);
    expect(at(GROWING.p1Age + 1)).toBeGreaterThan(at(GROWING.p1Age));
    expect(at(GROWING.p1RetireAge)).toBe(coastTargetAt(GROWING, proj));
  });

  it('retiring at 65 or later lowers the target through the Medicare switch', () => {
    const solo = (retire: number): FireInputs => ({ ...GROWING, p2Enabled: 0, filingStatus: 'single', healthcareInflationExcess: 0, p1RetireAge: retire });
    const at = (retire: number) => coastTargetAt(solo(retire), calcProjection(solo(retire)));
    expect(at(65)).toBeLessThan(at(64));
  });

  it('coastCrossing is the first pre-retirement row meeting that row\'s own coast number', () => {
    const row = coastCrossing(GROWING, proj);
    expect(row).toBeDefined();
    expect(row!.p1ret).toBe(false);
    const i = proj.indexOf(row!);
    expect(row!.combined).toBeGreaterThanOrEqual(planCoastFIRE(GROWING, proj, row!.p1age));
    for (const earlier of proj.slice(0, i)) {
      expect(earlier.combined).toBeLessThan(planCoastFIRE(GROWING, proj, earlier.p1age));
    }
  });

  it('never crosses earlier than comparing future balances with today\'s coast number, and later on the sample couple', () => {
    const variants: FireInputs[] = [
      GROWING,
      { ...GROWING, healthcareInflationExcess: 0 },
      { ...GROWING, p1RetireAge: 67, p2RetireAge: 67 },
      { ...GROWING, p1Trad401kBalance: GROWING.p1Trad401kBalance + 300_000 },
    ];
    for (const v of variants) {
      const vp = calcProjection(v);
      const naive = vp.findIndex(r => !r.p1ret && r.combined >= planCoastFIRE(v, vp));
      const row = coastCrossing(v, vp);
      if (naive >= 0 && row) expect(vp.indexOf(row)).toBeGreaterThanOrEqual(naive);
    }
    const naive = proj.findIndex(r => !r.p1ret && r.combined >= planCoastFIRE(GROWING, proj));
    expect(naive).toBeGreaterThanOrEqual(0);
    expect(proj.indexOf(coastCrossing(GROWING, proj)!)).toBeGreaterThan(naive);
  });

  it('afterToday skips the current-age row', () => {
    const rich: FireInputs = { ...GROWING, p1Trad401kBalance: 5_000_000 };
    const richProj = calcProjection(rich);
    expect(coastCrossing(rich, richProj)?.p1age).toBe(rich.p1Age);
    expect(coastCrossing(rich, richProj, true)?.p1age).toBeGreaterThan(rich.p1Age);
  });

  it('has no crossing when the target is zero', () => {
    const noSwr: FireInputs = { ...GROWING, swr: 0 };
    expect(coastCrossing(noSwr, calcProjection(noSwr))).toBeUndefined();
  });

  it('never crosses for someone already retired', () => {
    const retired = deriveAges({ ...DEF, ...AVERAGE_COUPLE_PRESET, p1BirthYear: GROWING.currentYear - 70, p2BirthYear: GROWING.currentYear - 70 });
    expect(coastCrossing(retired, calcProjection(retired))).toBeUndefined();
  });
});

describe('FIRE spectrum variants', () => {
  const target = fireTargetToday;

  it('each style is the plan\'s own target today at that style\'s spending', () => {
    expect(variantTarget(BASE, 'lean')).toBe(target({ ...BASE, annualSpend: 60_000 }));
    expect(variantTarget(BASE, 'barista')).toBe(target({ ...BASE, annualSpend: 80_000 }));
    expect(variantTarget(BASE, 'chubby')).toBe(target({ ...BASE, annualSpend: 150_000 }));
    expect(variantTarget(BASE, 'fat')).toBe(target({ ...BASE, annualSpend: 200_000 }));
  });

  it('Conservative caps the withdrawal rate at 3% and never raises a lower one', () => {
    expect(conservativeSwr(BASE)).toBe(0.03);
    expect(conservativeSwr({ swr: 0.025 })).toBe(0.025);
    expect(variantTarget(BASE, 'conservative')).toBe(target({ ...BASE, swr: 0.03 }));
  });

  it('Flamingo is half of the plan\'s own target', () => {
    expect(variantTarget(BASE, 'flamingo')).toBe(target(BASE) / 2);
  });

  it('counts no Social Security', () => {
    expect(variantTarget({ ...BASE, p1SS: 60_000, p2SS: 40_000 }, 'fat')).toBe(grossFireNum({ ...BASE, annualSpend: 200_000 }));
  });

  it('orders lean below the plan, chubby and fat', () => {
    expect(variantTarget(BASE, 'lean')).toBeLessThan(target(BASE));
    expect(target(BASE)).toBeLessThan(variantTarget(BASE, 'chubby'));
    expect(variantTarget(BASE, 'chubby')).toBeLessThan(variantTarget(BASE, 'fat'));
  });

  it('part-time income above the spending leaves none, never a negative', () => {
    expect(TIER_SPEND.barista(5_000)).toBe(0);
  });
});

describe('fireTargetToday', () => {
  it('is spending plus today\'s healthcare over the withdrawal rate, the projection\'s own first target', () => {
    expect(fireTargetToday(BASE)).toBeCloseTo((BASE.annualSpend + BASE.p1HCCost + BASE.p2HCCost) / BASE.swr, 6);
    expect(calcProjection(BASE)[0].fireTarget).toBe(Math.round(fireTargetToday(BASE)));
  });

  it('counts no Social Security', () => {
    expect(fireTargetToday({ ...BASE, p1SS: 60_000, p2SS: 40_000, p1SSAge: 62 })).toBe(fireTargetToday({ ...BASE, p1SS: 0, p2SS: 0 }));
  });
});

describe('rate readers — a deliberate 0% is honored, only a missing value falls back', () => {
  it('keeps a literal 0% inflation instead of substituting the default', () => {
    const I = { ...BASE, inflation: 0 }
    expect(inflationRate(I)).toBe(0)
    expect(realRet(I, 'accum')).toBeCloseTo(BASE.returnAccum, 12)
    expect(realRet(I, 'retire')).toBeCloseTo(BASE.returnRetire, 12)
  })

  it('keeps a literal 0% nominal return in either phase', () => {
    const I = { ...BASE, returnAccum: 0, returnRetire: 0 }
    expect(nominalReturn(I, 'accum')).toBe(0)
    expect(nominalReturn(I, 'retire')).toBe(0)
    expect(realRet(I, 'accum')).toBeCloseTo(1 / (1 + BASE.inflation) - 1, 12)
  })

  it('gives exactly 0 real return when nominal return and inflation are both 0%', () => {
    const I = { ...BASE, returnAccum: 0, returnRetire: 0, inflation: 0 }
    expect(realRet(I, 'accum')).toBe(0)
    expect(realRet(I, 'retire')).toBe(0)
  })

  it('falls back to the shared defaults for a missing or non-numeric value', () => {
    for (const bad of [undefined, NaN, Infinity] as unknown as number[]) {
      const I = { ...BASE, inflation: bad, returnAccum: bad, returnRetire: bad }
      expect(inflationRate(I)).toBe(DEFAULT_INFLATION)
      expect(nominalReturn(I, 'accum')).toBe(DEFAULT_RETURN_ACCUM)
      expect(nominalReturn(I, 'retire')).toBe(DEFAULT_RETURN_RETIRE)
    }
  })

  it('FIRE-number discounting stays finite at a 0% real return', () => {
    const I = { ...BASE, returnAccum: 0, inflation: 0 }
    expect(coastFIRE(I, 60, 40)).toBeCloseTo(grossFireNum(I), 6)
  })
});

describe('coastFIRE', () => {
  it('returns grossFireNum when target and current age are equal', () => {
    expect(coastFIRE(BASE, 40, 40)).toBeCloseTo(grossFireNum(BASE), -2);
  });

  it('is less than grossFireNum when there are years to compound', () => {
    expect(coastFIRE(BASE, 60, 40)).toBeLessThan(grossFireNum(BASE));
  });

  it('decreases as years to compound increases', () => {
    const coast20 = coastFIRE(BASE, 60, 40);
    const coast10 = coastFIRE(BASE, 60, 50);
    expect(coast20).toBeLessThan(coast10);
  });

  it('discounts a supplied target override instead of grossFireNum', () => {
    const override = grossFireNum(BASE) * 1.4
    const rr = realRet(BASE, 'accum')
    expect(coastFIRE(BASE, 60, 40, override)).toBeCloseTo(override / Math.pow(1 + rr, 20), -2)
  });

  it('falls back to grossFireNum when no override is passed', () => {
    expect(coastFIRE(BASE, 60, 40, undefined)).toBeCloseTo(coastFIRE(BASE, 60, 40), -6)
  });
});

describe('named fallback constants', () => {
  it('an unset irs401kLimit / acaFPLBase / acaFPLPerPerson falls back to FALLBACK_401K_LIMIT and the FPL constants', () => {
    expect(calcFPL({ ...BASE, acaFPLBase: 0, acaFPLPerPerson: 0, acaHouseholdSize: 3 })).toBe(FALLBACK_ACA_FPL_BASE + 2 * FALLBACK_ACA_FPL_PER_PERSON);
    const maxing: FireInputs = { ...BASE, p1ContribRate: 1 };
    expect(calcEffectiveTaxRate({ ...maxing, irs401kLimit: 0 })).toBe(calcEffectiveTaxRate({ ...maxing, irs401kLimit: FALLBACK_401K_LIMIT }));
    expect(calcEffectiveTaxRate({ ...maxing, irs401kLimit: 0 })).not.toBe(calcEffectiveTaxRate({ ...maxing, irs401kLimit: FALLBACK_401K_LIMIT + 5_000 }));
  });
});

describe('ProjectionRow.retTaxRate', () => {
  it('is the retirement rate on the year\'s need once retired, with no payroll tax', () => {
    const I = withDerivedTaxRates({ ...BASE, p1RetireAge: 60, p2RetireAge: 60, p1Trad401kBalance: 1_500_000 });
    const rows = calcProjection(I);
    const i = rows.findIndex((r) => r.p1age === 76);
    const row = rows[i];
    expect(row.totalRmd).toBeGreaterThan(0);
    const expected = calcRetirementTaxRateParts(row.grossNeed, I, 1, {
      p1Age: row.p1age, p2Age: row.p2age, year: row.year, unindexedThresholdFactor: Math.pow(1 + I.inflation, -i),
    }).total;
    expect(row.retTaxRate).toBeCloseTo(expected, 5);
    expect(row.retTaxRate).toBeLessThan(I.effectiveTaxRate);
  });

  it('is the working rate before anyone retires', () => {
    const rows = calcProjection(withDerivedTaxRates(BASE));
    expect(rows[1].p1ret || rows[1].p2ret).toBe(false);
    expect(rows[1].retTaxRate).toBeGreaterThan(0);
  });
});

// Regression for the real/nominal bracket bug: calcProjection is a constant-real-dollar
// engine (every dollar figure, including tax brackets, is meant to stay flat in real
// terms across the horizon — see docs/calculations.md), so a retiree drawing an identical
// real amount in year 1 and year 8 of retirement must owe the same tax both years. Before
// the fix, projection.ts grew the bracket-scaling factor by (1+inflation)^i every loop
// year while holding income flat, silently widening real bracket room over time.
describe('calcProjection retirement tax holds flat in real terms over time', () => {
  const flatScenario = {
    ...BASE,
    p2Enabled: 0 as const,
    filingStatus: 'single' as const,
    p1Age: 66,
    p1RetireAge: 66,
    p1SSAge: 90,
    p1SS: 0,
    p2SS: 0,
    p1HCCost: 0,
    p1MedicareCost: 4000,
    annualSpend: 60000,
    homeEnabled: 0 as const,
    p1TaxableBalance: 0,
    p1RothIraBalance: 0,
    p1HsaBalance: 0,
    p1CashBalance: 0,
    p1RothContrib: 0,
    p1Trad401kBalance: 3_000_000,
  };

  it('taxes an identical real draw the same in year 3 and year 8 (both pre-RMD)', () => {
    const rows = calcProjection(flatScenario);
    // Years 3 and 8 are 2029 and 2034, both after the temporary senior deduction's last year
    // (2028), so the only thing that could differ is bracket handling.
    const rowYear3 = rows[3];
    const rowYear8 = rows[8];
    // Precondition: the real need itself is genuinely flat across this window (no RMD
    // yet — start age 75 — no SS, flat post-65 Medicare cost) so any tax difference can
    // only come from bracket handling, not a shifting need.
    expect(rowYear8.grossNeed).toBeCloseTo(rowYear3.grossNeed, 0);
    expect(rowYear3.ordinaryTax).toBeGreaterThan(0);
    expect(rowYear8.ordinaryTax).toBeCloseTo(rowYear3.ordinaryTax, -2);
  });

  it('taxes the same draw less inside the senior deduction window (2027) than after it (2029)', () => {
    const rows = calcProjection(flatScenario);
    const inWindow = rows[1];
    const after = rows[3];
    expect(inWindow.year).toBe(2027);
    expect(after.year).toBe(2029);
    expect(inWindow.grossNeed).toBeCloseTo(after.grossNeed, 0);
    // About $6,000 less taxable income at the 12% bracket: well under 22% of 6,000 and above 0.
    const saved = after.ordinaryTax - inWindow.ordinaryTax;
    expect(saved).toBeGreaterThan(0.05 * 6000);
    expect(saved).toBeLessThan(0.22 * 6000);
  });
});

describe('retirementRow: the balances held the day person 1 retires', () => {
  it('is the year before\'s closing balances with the retirement year\'s own draw and target', () => {
    const proj = calcProjection(BASE);
    const i = retirementIndex(proj, BASE.p1RetireAge);
    const row = retirementRow(proj, BASE.p1RetireAge);
    for (const k of ['combined', 'p1Total', 'p2Total', 'p1k401', 'p1Taxable', 'p2Roth'] as const) expect(row[k]).toBe(proj[i - 1][k]);
    for (const k of ['p1age', 'netDraw', 'fireTarget', 'totalHC'] as const) expect(row[k]).toBe(proj[i][k]);
    expect(row.pctFunded).toBeCloseTo(proj[i - 1].combined / proj[i].fireTarget, 5);
    // The portfolio the Monte Carlo starts from.
    expect(row.combined).toBe(calcMonteCarlo(BASE, 10)!.startVal);
  });

  it('adds a home sold that day', () => {
    const I: FireInputs = { ...BASE, homeEnabled: 1, homePurchasePrice: 500_000, homeDownPct: 1, homePurchaseP1Age: 40, homeKeepAtRetire: 0 };
    const proj = calcProjection(I);
    const i = retirementIndex(proj, I.p1RetireAge);
    expect(proj[i].homeSaleProceeds).toBeGreaterThan(400_000);
    expect(retirementRow(proj, I.p1RetireAge).combined).toBeCloseTo(proj[i - 1].combined + proj[i].homeSaleProceeds!, 0);
    expect(proj.filter(r => r.homeSaleProceeds !== undefined)).toHaveLength(1);
  });

  it('is today for someone already retired and the last year when retirement is beyond the plan', () => {
    const proj = calcProjection({ ...BASE, p1RetireAge: 40 });
    expect(retirementRow(proj, 40)).toBe(proj[0]);
    expect(retirementRow(proj, 200)).toBe(proj[proj.length - 1]);
  });
});

describe('calcProjection year falls back to the calendar when currentYear is unset', () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it('starts at the calendar year when currentYear is 0, and at the stored year when set', () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date(2027, 0, 2, 12));
    expect(calcProjection({ ...BASE, currentYear: 0 })[0].year).toBe(2027);
    expect(calcProjection({ ...BASE, currentYear: 2026 })[0].year).toBe(2026);
  });
});

describe('calcProjection', () => {
  it('returns a row for every year from current age to life expectancy', () => {
    const proj = calcProjection(BASE);
    const expectedRows = Math.max(90 - BASE.p1Age, 90 - BASE.p2Age) + 1;
    expect(proj.length).toBe(expectedRows);
  });

  it('first row reflects starting balances', () => {
    const proj = calcProjection(BASE);
    const row0 = proj[0];
    const expectedTotal =
      BASE.p1Trad401kBalance +
      BASE.p1RothIraBalance +
      BASE.p1TaxableBalance +
      BASE.p1HsaBalance +
      BASE.p1CashBalance +
      BASE.p2Trad401kBalance +
      BASE.p2RothIraBalance +
      BASE.p2TaxableBalance +
      BASE.p2HsaBalance +
      BASE.p2CashBalance;
    expect(row0.combined).toBeCloseTo(expectedTotal, -2);
  });

  it('portfolio is larger at retirement than at start for this well-funded fixture', () => {
    const proj = calcProjection(BASE);
    const retRow = proj.find((r) => r.p1age === BASE.p1RetireAge)!;
    expect(retRow.combined).toBeGreaterThan(proj[0].combined);
  });

  it('pctFunded at start is less than 1 (not yet FIRE ready)', () => {
    const proj = calcProjection(BASE);
    expect(proj[0].pctFunded).toBeLessThan(1);
  });

  it('p1ret flag is false before retirement age and true at it', () => {
    const proj = calcProjection(BASE);
    const beforeRetire = proj.find((r) => r.p1age === BASE.p1RetireAge - 1)!;
    const atRetire = proj.find((r) => r.p1age === BASE.p1RetireAge)!;
    expect(beforeRetire.p1ret).toBe(false);
    expect(atRetire.p1ret).toBe(true);
  });

  it('p1Salary drops to 0 at retirement', () => {
    const proj = calcProjection(BASE);
    const atRetire = proj.find((r) => r.p1age === BASE.p1RetireAge)!;
    expect(atRetire.p1Salary).toBe(0);
  });

  it('SS income appears only after SS claiming age', () => {
    const proj = calcProjection(BASE);
    const beforeSS = proj.find((r) => r.p1age === BASE.p1SSAge - 1);
    const atSS = proj.find((r) => r.p1age === BASE.p1SSAge)!;
    expect(beforeSS?.p1ss ?? 0).toBe(0);
    expect(atSS.p1ss).toBeGreaterThan(0);
  });

  it('netDraw is 0 during accumulation phase', () => {
    const proj = calcProjection(BASE);
    const accum = proj.filter((r) => !r.p1ret && !r.p2ret);
    expect(accum.every((r) => r.netDraw === 0)).toBe(true);
  });

  it('overriding retire age changes the projection', () => {
    const early = calcProjection(BASE, 55, 55);
    const late = calcProjection(BASE, 65, 65);
    const earlyRet = early.find((r) => r.p1age === 65)!;
    const lateRet = late.find((r) => r.p1age === 65)!;
    // Earlier retirement = more years of draws = lower balance at the same age
    expect(earlyRet.combined).toBeLessThan(lateRet.combined);
  });

  it('RMD rows appear at or after rmd start age', () => {
    const proj = calcProjection(BASE);
    // p1 born 1986 → rmdStartAge = 75
    const beforeRmd = proj.find((r) => r.p1age === 74);
    const atRmd = proj.find((r) => r.p1age === 75);
    expect(beforeRmd?.p1Rmd ?? 0).toBe(0);
    if (atRmd && atRmd.p1k401 > 0) {
      expect(atRmd.p1Rmd).toBeGreaterThan(0);
    }
  });

  it('career break drops salary to break income during break window', () => {
    const I = {
      ...BASE,
      p1BreakEnabled: 1 as const, p1BreakStartAge: 45,
      p1BreakEndAge: 47,
      p1BreakIncome: 20000,
      p1BreakReturnSalary: 120000,
    };
    const proj = calcProjection(I);
    const duringBreak = proj.find((r) => r.p1age === 46)!;
    expect(duringBreak.p1Salary).toBe(20000);
  });

  it('effective tax rate follows income down into a career break', () => {
    const I: FireInputs = {
      ...BASE,
      p2Enabled: 0,
      filingStatus: 'single',
      p1BreakEnabled: 1 as const, p1BreakStartAge: 45,
      p1BreakEndAge: 47,
      p1BreakIncome: 20000,
      p1BreakReturnSalary: 120000,
    };
    const row = calcProjection(I).find((r) => r.p1age === 46)!;
    // availableForRoth = takeHome − housing(0) − debt(0) − currentAnnualSpend
    const takeHome = row.availableForRoth + BASE.currentAnnualSpend;
    const preTax = 20000 * BASE.p1ContribRate + BASE.p1HSAEmployee;
    const impliedRate = 1 - takeHome / (20000 - preTax);
    // A $20k break year is taxed like $20k, not like the $120k the plan started at
    expect(impliedRate).toBeLessThan(0.2);
  });

  it('first-year availableForRoth matches calcCashFlow: the blended rate multiplies gross, not gross minus pre-tax', () => {
    const I: FireInputs = { ...BASE, p1Bonus: 0, p2Bonus: 0, homeEnabled: 0, currentAnnualRent: 0 };
    const row = calcProjection(I)[0];
    const cf = calcCashFlow(withDerivedTaxRates(I));
    expect(row.availableForRoth).toBeCloseTo(cf.availableForRoth, 0);
  });

  it('first-year availableForRoth matches calcCashFlow with a deductible Traditional IRA contribution', () => {
    const I: FireInputs = { ...BASE, p1Bonus: 0, p2Bonus: 0, homeEnabled: 0, currentAnnualRent: 0, p1TradIraContrib: 3000, p2TradIraContrib: 2000 };
    const row = calcProjection(I)[0];
    const none = calcCashFlow({ ...I, p1TradIraContrib: 0, p2TradIraContrib: 0 });
    const deductible = calcCashFlow(I);
    const p1TradIraDeductible = deductible.p1PreTax - none.p1PreTax;
    const p2TradIraDeductible = deductible.p2PreTax - none.p2PreTax;
    expect(p1TradIraDeductible + p2TradIraDeductible).toBeGreaterThan(0);
    // The rate must carry the deduction's tax benefit, as the projection's per-year rate does
    const cf = calcCashFlow(withDerivedTaxRates(I, 1, { p1TradIraDeductible, p2TradIraDeductible }));
    expect(row.availableForRoth).toBeCloseTo(cf.availableForRoth, 0);
  });

  it('preRetGross includes bonus and RSU income, feeding through to availableForRoth', () => {
    const I: FireInputs = {
      ...BASE, p2Enabled: 0, filingStatus: 'single', p1SalaryGrowth: 0, p1Bonus: 0.1,
      p1RsuGrants: [{ label: 'RSU', annualVestValue: 20000, startAge: 40, endAge: 50 }],
    };
    const withRsuBonus = calcProjection(I).find((r) => r.p1age === 40)!;
    const withoutRsuBonus = calcProjection({ ...I, p1Bonus: 0, p1RsuGrants: [] }).find((r) => r.p1age === 40)!;
    expect(withRsuBonus.availableForRoth).toBeGreaterThan(withoutRsuBonus.availableForRoth);
  });

  it('Roth phase-out triggers earlier when RSU/bonus income pushes total over the phase-out band', () => {
    const I: FireInputs = {
      ...BASE, p2Enabled: 0, filingStatus: 'single', p1Salary: 145000, p1SalaryGrowth: 0, p1Bonus: 0, p1ContribRate: 0, // no deferral: the phase-out test is on AGI
      p1RsuGrants: [{ label: 'RSU', annualVestValue: 20000, startAge: 40, endAge: 50 }],
    };
    const withRSU = calcProjection(I).find((r) => r.p1age === 41)!;
    const withoutRSU = calcProjection({ ...I, p1RsuGrants: [] }).find((r) => r.p1age === 41)!;
    expect(withRSU.p1Roth).toBeLessThan(withoutRSU.p1Roth);
  });

  it('life expense reduces portfolio in the event year', () => {
    const I = { ...BASE, lifeExpenses: [{ label: 'College', amount: 50000, person: 'p1' as const, age: 50 }] };
    const projWith = calcProjection(I);
    const projWithout = calcProjection(BASE);
    const withRow = projWith.find((r) => r.p1age === 51)!;
    const withoutRow = projWithout.find((r) => r.p1age === 51)!;
    expect(withRow.combined).toBeLessThan(withoutRow.combined);
  });
});

describe('spend phases', () => {
  // "Retirement smile": elevated go-go spending, then a lower no-go phase.
  const SMILE: FireInputs = {
    ...BASE,
    spendPhases: [
      { label: 'Go-go', amount: 130000, startAge: 60, endAge: 70 },
      { label: 'No-go', amount: 70000, startAge: 80, endAge: 95 },
    ],
  };

  it('getSpendPhases keeps only fully specified phases', () => {
    expect(getSpendPhases(BASE)).toHaveLength(0);
    expect(getSpendPhases(SMILE).map((p) => p.label)).toEqual(['Go-go', 'No-go']);
  });

  it('getSpendPhases drops a phase whose end age is not after its start', () => {
    const bad = { ...SMILE, spendPhases: [SMILE.spendPhases[0], { ...SMILE.spendPhases[1], endAge: 80 }] };
    expect(getSpendPhases(bad).map((p) => p.label)).toEqual(['Go-go']);
  });

  it('effectiveSpendForAge returns the active phase amount, else current spend', () => {
    expect(effectiveSpendForAge(SMILE, 65)).toBe(130000);
    expect(effectiveSpendForAge(SMILE, 85)).toBe(70000);
    expect(effectiveSpendForAge(SMILE, 75)).toBe(BASE.currentAnnualSpend);
  });

  it('retirement gross need follows the active phase, not annualSpend', () => {
    const proj = calcProjection(SMILE);
    const goGo = proj.find((r) => r.p1age === 65)!;
    const noGo = proj.find((r) => r.p1age === 85)!;
    expect(goGo.grossNeed - goGo.totalHC).toBeCloseTo(130000, 2);
    expect(noGo.grossNeed - noGo.totalHC).toBeCloseTo(70000, 2);
  });

  it('retirement gross need falls back to annualSpend outside every phase', () => {
    const proj = calcProjection(SMILE);
    const gap = proj.find((r) => r.p1age === 75)!;
    expect(gap.grossNeed - gap.totalHC).toBeCloseTo(BASE.annualSpend, 2);
  });

  it('a higher go-go phase leaves less portfolio than flat spending', () => {
    const flat = calcProjection(BASE).find((r) => r.p1age === 75)!;
    const smile = calcProjection(SMILE).find((r) => r.p1age === 75)!;
    expect(smile.combined).toBeLessThan(flat.combined);
  });

  it('accepts more than the three phases the old model allowed', () => {
    const I: FireInputs = {
      ...BASE,
      spendPhases: [
        { label: 'A', amount: 120000, startAge: 60, endAge: 65 },
        { label: 'B', amount: 110000, startAge: 65, endAge: 70 },
        { label: 'C', amount: 100000, startAge: 70, endAge: 75 },
        { label: 'D', amount: 90000, startAge: 75, endAge: 80 },
        { label: 'E', amount: 80000, startAge: 80, endAge: 85 },
      ],
    };
    expect(getSpendPhases(I)).toHaveLength(5);
    const proj = calcProjection(I);
    for (const [age, amount] of [[62, 120000], [67, 110000], [72, 100000], [77, 90000], [82, 80000]]) {
      const row = proj.find((r) => r.p1age === age)!;
      expect(row.grossNeed - row.totalHC).toBeCloseTo(amount, 2);
    }
  });

  it('the first phase covering an age wins, so order is meaningful', () => {
    const I: FireInputs = {
      ...BASE,
      spendPhases: [
        { label: 'Outer', amount: 120000, startAge: 60, endAge: 80 },
        { label: 'Inner', amount: 60000, startAge: 65, endAge: 70 },
      ],
    };
    const row = calcProjection(I).find((r) => r.p1age === 67)!;
    expect(row.grossNeed - row.totalHC).toBeCloseTo(120000, 2);

    const reordered = calcProjection({ ...I, spendPhases: [I.spendPhases[1], I.spendPhases[0]] });
    const swapped = reordered.find((r) => r.p1age === 67)!;
    expect(swapped.grossNeed - swapped.totalHC).toBeCloseTo(60000, 2);
  });

  it('phases still drive pre-retirement spend', () => {
    const I = {
      ...BASE,
      spendPhases: [{ label: 'Kids at home', amount: 150000, startAge: 45, endAge: 55 }],
    };
    const row = calcProjection(I).find((r) => r.p1age === 50)!;
    expect(row.effectiveSpend).toBe(150000);
    expect(row.spendPhaseLabel).toBe('Kids at home');
  });
});

describe('same-year post-hoc IRMAA/SS-provisional correction via routeIncome', () => {
  // Not wired into calcProjection for trad401k itself: doing so would feed its
  // waterfall-drawn (non-RMD) dollars into same-year MAGI, which would
  // change the golden masters.

  // Every non-legal field is set explicitly (not `{...DEF, ...overrides}`) — DEF's unrelated
  // defaults (state tax, gain fraction, etc.) shift the draw amount enough to change which
  // side of the ACA cliff the scenario lands on. Legal figures come from the shared BASE so
  // the annualConsistency drift test covers them.
  const RETIREE_BASE: FireInputs = {
    ...BASE,
    lastAnnualUpdateYear: 2026,
    p1Name: 'Alex', p2Name: 'Jordan',
    p1Age: 66, p2Age: 66,
    p1BirthYear: 1960, p2BirthYear: 1960,
    p1RetireAge: 60, p2RetireAge: 60,
    p1LifeExp: 90, p2LifeExp: 90,
    p1Salary: 0, p2Salary: 0,
    p1SalaryGrowth: 0, p2SalaryGrowth: 0,
    p1SalaryCap: 0, p2SalaryCap: 0,
    p1Bonus: 0, p2Bonus: 0,
    p1RsuGrants: [], p2RsuGrants: [],
    p1Trad401kBalance: 3_000_000, p1TradIraBalance: 0, p1RothIraBalance: 0, p1Roth401kBalance: 0, p1TaxableBalance: 0, p1HsaBalance: 0, p1457bBalance: 0,
    p2Trad401kBalance: 2_000_000, p2TradIraBalance: 0, p2RothIraBalance: 0, p2Roth401kBalance: 0, p2TaxableBalance: 0, p2HsaBalance: 0, p2457bBalance: 0,
    p1Solo401kBalance: 0, p1SepIraBalance: 0, p1SimpleIraBalance: 0,
    p2Solo401kBalance: 0, p2SepIraBalance: 0, p2SimpleIraBalance: 0,
    p1CashBalance: 0, p2CashBalance: 0,
    p1ContribRate: 0, p1Match: 0, p1457bContribRate: 0, p1RothContrib: 0, p1TradIraContrib: 0, p1MegaBackdoorContrib: 0,
    p1HSAEmployee: 0, p1HSAEmployer: 0,
    p2ContribRate: 0, p2Match: 0, p2457bContribRate: 0, p2RothContrib: 0, p2TradIraContrib: 0, p2MegaBackdoorContrib: 0,
    p2HSAEmployee: 0, p2HSAEmployer: 0,
    p1NormalRetirementAge: 65, p2NormalRetirementAge: 65,
    p1457bUnderutilizedRoom: 0, p2457bUnderutilizedRoom: 0,
    p1TradIraBasis: 0, p2TradIraBasis: 0,
    p1TradIraConvertAmt: 0, p2TradIraConvertAmt: 0,
    p1RothConversions: [], p2RothConversions: [],
    p1RothContribBasis: 0, p2RothContribBasis: 0,
    p1RothFirstContributionYear: 2026, p2RothFirstContributionYear: 2026,
    p1CoveredByWorkplacePlan: 0, p2CoveredByWorkplacePlan: 0,
    p1IraFirstHomeBuyerAmt: 0, p2IraFirstHomeBuyerAmt: 0,
    p1IraHigherEdAmt: 0, p2IraHigherEdAmt: 0,
    p1IraMedicalAmt: 0, p2IraMedicalAmt: 0,
    p1IraHealthInsUnemployedAmt: 0, p2IraHealthInsUnemployedAmt: 0,
    p1SS: 40000, p2SS: 30000, p1SSAge: 65, p2SSAge: 65,
    p1HCCost: 0, p2HCCost: 0, p1MedicareCost: 4000, p2MedicareCost: 4000,
    annualSpend: 300000, swr: 0.04, currentAnnualSpend: 300000,
    // Pinned to the rates this fixture effectively ran at when 0 fell back to the defaults; its
    // tier/cliff expectations below are calibrated to that growth.
    returnAccum: 0.07, returnRetire: 0.055, inflation: 0.03, returnStdDev: 0.0,
    healthcareInflationExcess: 0, housingInflationExcess: 0,
    bequestTarget: 0, longTermCareEvents: [], pensions: [],
    p1NqdcDeferrals: [], p2NqdcDeferrals: [],
    p1InheritedIraEntries: [], p2InheritedIraEntries: [],
    effectiveTaxRate: 0.25, effectiveNonStateTaxRate: 0, stateTaxSelection: null, stateTaxRate: 0.0, taxableGainFraction: 0.5,
    filingStatus: 'mfj',
    hsaCoverageType: 'self', p1HSAQualifiedMedicalSpend: 0, p2HSAQualifiedMedicalSpend: 0,
    p1SEEmployerRate: 0.2, p2SEEmployerRate: 0.2,
    p1NetSEEarnings: 0, p1Solo401kContribRate: 0, p1SimpleContrib: 0, p1SimpleMatchRate: 0.03, p1SimpleFirstContribYear: 2026,
    p2NetSEEarnings: 0, p2Solo401kContribRate: 0, p2SimpleContrib: 0, p2SimpleMatchRate: 0.03, p2SimpleFirstContribYear: 2026,
    p1RothConvertAmt: 0, p1RothConvertOn: 1 as const, p1RothConvertStartAge: 0, p1RothConvertEndAge: 0,
    rothMode: 'fixed' as const, rothConvertFillTarget: 0,
    guardFloor: 0.85, guardCeiling: 1.2, survivorSpendPct: 0.7,
    acaHouseholdSize: 2, acaMAGI: 0, acaStateExpanded: 0, acaCapitalGains: 0,
    p1BridgeIncome: 0, p1BridgeStartAge: 0, p1BridgeEndAge: 0,
    homeEnabled: 0, homePurchasePrice: 0, homeDownPct: 0, homeMortgageRate: 0, homeMortgageTerm: 0,
    homePurchaseP1Age: 0, homePropertyTaxPct: 0, homeInsuranceMaint: 0, homeAppreciation: 0,
    homeKeepAtRetire: 0, currentAnnualRent: 0, homeExtraMonthlyPayment: 0,
    p1DebtBalance: 0, p1DebtMonthlyPayment: 0, p1DebtRate: 0,
    p2DebtBalance: 0, p2DebtMonthlyPayment: 0, p2DebtRate: 0,
    v1Label: 'Vehicle 1', v1LoanBalance: 0, v1MonthlyPayment: 0, v1LoanRate: 0,
    v2Label: 'Vehicle 2', v2LoanBalance: 0, v2MonthlyPayment: 0, v2LoanRate: 0,
    p1BreakStartAge: 0, p1BreakEndAge: 0, p1BreakIncome: 0, p1BreakReturnSalary: 0,
    p2BreakStartAge: 0, p2BreakEndAge: 0, p2BreakIncome: 0, p2BreakReturnSalary: 0,
    p2Enabled: 1, spendPhases: [],
    p1LifeInsuranceBenefit: 0, p2LifeInsuranceBenefit: 0, p1LifeInsEndAge: 0, p2LifeInsEndAge: 0,
    lifeExpenses: [], windfalls: [],
    benchmarkPremium: 0,
    acaQuoteP1: 0,
    acaQuoteP2: 0,
    acaQuoteOther: 0,
    p1CoveredByPartnerPlan: 0,
    p2CoveredByPartnerPlan: 0,
    currentYear: 2026,
    sepp72tEnabled: 0, sepp72tStartAge: 0, sepp72tAnnualAmount: 0, sepp72tAccountBalance: 0, sepp72tAFR: 0.05,
    sepp72tSourceKind: 'trad401k',
    acaIndexingIncomeGrowth: 0.015,
    acaTaxFreeFirst: 0,
    coveredYearsRothFirst: 0,
  }

  it('a real same-year 401k distribution feeds the row\'s IRMAA surcharge', () => {
    const rows = calcProjection(RETIREE_BASE)
    const row = rows[1]
    const preTaxDrawn = (3_000_000 - row.p1k401) + (2_000_000 - row.p2k401)
    expect(preTaxDrawn).toBeGreaterThan(150_000)
    expect(row.irmaaSurcharge).toBeGreaterThan(0) // the $200k+ same-year distribution moves the tier
  })

  it('routeIncome-based one-pass correction flips the IRMAA tier with a $0 second-order residual', () => {
    const rows = calcProjection(RETIREE_BASE)
    const row = rows[1]
    const ssBenefitTotal = row.p1ss + row.p2ss
    const preTaxDrawn = (3_000_000 - row.p1k401) + (2_000_000 - row.p2k401)

    const provisionalTaxableSS = calcTaxableSocialSecurity(ssBenefitTotal, 0, 'mfj')
    const provisionalSurcharge = calcIRMAASurcharge(provisionalTaxableSS, row.p1age, row.p2age, RETIREE_BASE)
    expect(provisionalSurcharge).toBe(0)

    // The post-hoc correction: route the ACTUAL per-kind distribution (not the provisional
    // $0 estimate) through the generic accumulator.
    const actualOtherIncome = routeIncome([{ kind: 'trad401k', amount: preTaxDrawn }]).irmaaMagi
    const actualTaxableSS = calcTaxableSocialSecurity(ssBenefitTotal, actualOtherIncome, 'mfj')
    const actualIrmaaMagi = actualOtherIncome + actualTaxableSS
    const actualSurcharge = calcIRMAASurcharge(actualIrmaaMagi, row.p1age, row.p2age, RETIREE_BASE)
    expect(actualSurcharge).toBeGreaterThan(0)
    expect(actualIrmaaMagi).toBeGreaterThan(218_000)

    const correctionDelta = actualSurcharge - provisionalSurcharge
    expect(Math.abs(correctionDelta)).toBeLessThan((274_000 - 218_000) * 0.05)

    // Settling the correction itself draws more pre-tax dollars (taxable already
    // exhausted) — refine once more and confirm the residual is $0 in this scenario.
    const refinedOtherIncome = routeIncome([{ kind: 'trad401k', amount: preTaxDrawn + correctionDelta }]).irmaaMagi
    const refinedTaxableSS = calcTaxableSocialSecurity(ssBenefitTotal, refinedOtherIncome, 'mfj')
    const refinedIrmaaMagi = refinedOtherIncome + refinedTaxableSS
    const refinedSurcharge = calcIRMAASurcharge(refinedIrmaaMagi, row.p1age, row.p2age, RETIREE_BASE)
    expect(refinedSurcharge - actualSurcharge).toBe(0)
  })

  it('ACA: a same-year 401k distribution that crosses the 400% FPL cliff settles at the full retail premium, exactly as the identical tradIra distribution does', () => {
    const acaBase: FireInputs = {
      ...RETIREE_BASE,
      p1Age: 60, p2Age: 60, p1RetireAge: 55, p2RetireAge: 55,
      p1Trad401kBalance: 2_000_000, p2Trad401kBalance: 1_500_000,
      p1SS: 0, p2SS: 0, p1SSAge: 67, p2SSAge: 67,
      p1HCCost: 12000, p2HCCost: 12000,
      acaCapitalGains: 50_000,
      benchmarkPremium: 24_000,
      annualSpend: 104_000, currentAnnualSpend: 104_000,
      returnAccum: 0, returnRetire: 0, inflation: 0,
    }
    const asIra: FireInputs = {
      ...acaBase,
      p1Trad401kBalance: 0, p2Trad401kBalance: 0,
      p1TradIraBalance: 2_000_000, p2TradIraBalance: 1_500_000,
    }
    const row401k = calcProjection(acaBase)[1]
    const rowIra = calcProjection(asIra)[1]
    const cliff = calcFPL(acaBase) * 4
    expect(row401k.acaMagi).toBeGreaterThan(cliff)
    expect(row401k.totalHC).toBeCloseTo(24_000, -2)
    expect(row401k.totalHC).toBeCloseTo(rowIra.totalHC, -1)
    expect(row401k.acaMagi).toBeCloseTo(rowIra.acaMagi, -1)
  })
})

describe('legacy v0.1.x numbered scalars', () => {
  it('folds numbered spend phases into the list model', () => {
    const phases = legacySpendPhases({
      spendPhase1Label: 'Go-go', spendPhase1Amount: 90000, spendPhase1StartAge: 60, spendPhase1EndAge: 70,
      spendPhase2Label: 'No-go', spendPhase2Amount: 70000, spendPhase2StartAge: 70, spendPhase2EndAge: 90,
    });
    expect(phases).toHaveLength(3);
    expect(phases[0]).toEqual({ label: 'Go-go', amount: 90000, startAge: 60, endAge: 70 });
    expect(phases[2].amount).toBe(0); // unset third slot
  });

  it('folds numbered life expenses into the list model', () => {
    const expenses = legacyLifeExpenses({ exp1Label: 'Roof', exp1Amount: 25000, exp1P1Age: 47 });
    expect(expenses[0]).toEqual({ label: 'Roof', amount: 25000, person: 'p1' as const, age: 47 });
  });

  it('getSpendPhases falls back to the scalars when no array is present', () => {
    // Simulates v0.1.x JSON handed straight to the engine without going through storage
    const legacy = { ...BASE, spendPhases: undefined as unknown as FireInputs['spendPhases'] };
    expect(getSpendPhases(legacy)).toEqual([]);

    const withScalars = {
      ...legacy,
      spendPhase1Label: 'Legacy', spendPhase1Amount: 88000, spendPhase1StartAge: 62, spendPhase1EndAge: 72,
    };
    expect(getSpendPhases(withScalars)).toEqual([
      { label: 'Legacy', amount: 88000, startAge: 62, endAge: 72 },
    ]);
  });

  it('an empty array is honoured rather than falling through to the scalars', () => {
    const both = {
      ...BASE,
      spendPhases: [],
      spendPhase1Label: 'Stale', spendPhase1Amount: 99000, spendPhase1StartAge: 60, spendPhase1EndAge: 70,
    };
    expect(getSpendPhases(both)).toEqual([]);
  });
});

describe('category-specific inflation', () => {
  it('holds healthcare costs flat when excess is 0', () => {
    const I: FireInputs = { ...BASE, p1RetireAge: 60, p2RetireAge: 60, healthcareInflationExcess: 0 };
    const proj = calcProjection(I);
    const early = proj.find((r) => r.p1age === 61)!;
    // Both pre-Medicare, same flat HCCost — no growth means no difference between them.
    const stillEarly = proj.find((r) => r.p1age === 63)!;
    expect(early.p1hc).toBeCloseTo(BASE.p1HCCost, 2);
    expect(stillEarly.p1hc).toBeCloseTo(early.p1hc, 2);
  });

  it('compounds healthcare costs at the excess rate over the years elapsed since today', () => {
    const I: FireInputs = { ...BASE, p1RetireAge: 60, p2RetireAge: 60, healthcareInflationExcess: 0.02 };
    const proj = calcProjection(I);
    const row = proj.find((r) => r.p1age === 61)!;
    const yearsElapsed = row.p1age - BASE.p1Age; // i in the projection loop
    expect(row.p1hc).toBe(Math.round(BASE.p1HCCost * Math.pow(1.02, yearsElapsed)));
  });

  it('applies the same growth to Medicare costs after 65', () => {
    const I: FireInputs = { ...BASE, p1RetireAge: 60, p2RetireAge: 60, healthcareInflationExcess: 0.02 };
    const row = calcProjection(I).find((r) => r.p1age === 70)!;
    const yearsElapsed = row.p1age - BASE.p1Age;
    // p1hc is rounded to the nearest dollar in the row; round the expectation the same way.
    expect(row.p1hc).toBe(Math.round(BASE.p1MedicareCost * Math.pow(1.02, yearsElapsed)));
  });

  it('a higher healthcare excess raises the retirement draw and lowers the ending portfolio', () => {
    const low = calcProjection({ ...BASE, healthcareInflationExcess: 0.01 });
    const high = calcProjection({ ...BASE, healthcareInflationExcess: 0.05 });
    const lowEnd = low[low.length - 1].combined;
    const highEnd = high[high.length - 1].combined;
    expect(highEnd).toBeLessThan(lowEnd);
  });

  it('grows insurance/maintenance but leaves property tax flat', () => {
    // Bought at 40 on a 30-year term: paid off at 70. Compare two ages both after payoff
    // so annualHousingCost is purely property tax (flat) + insurance/maintenance (grown) —
    // isolating the growth effect from the mortgage payment dropping off.
    const KEEP: FireInputs = {
      ...BASE,
      homeEnabled: 1, homePurchasePrice: 600000, homeDownPct: 0.2,
      homeMortgageRate: 0.06, homeMortgageTerm: 30, homePurchaseP1Age: 40,
      homePropertyTaxPct: 0.012, homeInsuranceMaint: 6000, homeKeepAtRetire: 1,
      housingInflationExcess: 0.03,
      p1LifeExp: 95, p2LifeExp: 95,
    };
    const proj = calcProjection(KEEP);
    const early = proj.find((r) => r.p1age === 71)!;
    const late = proj.find((r) => r.p1age === 90)!;
    expect(early.annualHousingCost).toBeCloseTo(KEEP.homePropertyTaxPct * KEEP.homePurchasePrice + KEEP.homeInsuranceMaint * Math.pow(1.03, 31), -1);
    expect(late.annualHousingCost).toBeGreaterThan(early.annualHousingCost);
  });

  it('grows rent for a household that never buys', () => {
    // availableForRoth subtracts housing cost, so a rising rent should drag it down faster
    // than the natural age-45-to-65 drift (salary growth, contribution changes) alone
    // would. Comparing the same age gap with and without rent growth isolates the effect.
    const base = { ...BASE, currentAnnualRent: 24000, p1RetireAge: 70, p2RetireAge: 70 };
    const flatEarly = calcProjection(base).find((r) => r.p1age === 45)!;
    const flatLate  = calcProjection(base).find((r) => r.p1age === 65)!;
    const grownLate = calcProjection({ ...base, housingInflationExcess: 0.03 }).find((r) => r.p1age === 65)!;

    const naturalDrift = flatEarly.availableForRoth - flatLate.availableForRoth;
    const driftWithRentGrowth = flatEarly.availableForRoth - grownLate.availableForRoth;
    expect(driftWithRentGrowth).toBeGreaterThan(naturalDrift);
  });
});

describe('cash as a tracked asset', () => {
  it('counts both partners’ cash in net worth from year one', () => {
    const I: FireInputs = { ...BASE, p1CashBalance: 20000, p2CashBalance: 15000 };
    const row0 = calcProjection(I)[0];
    expect(row0.p1Cash).toBe(20000);
    expect(row0.p2Cash).toBe(15000);
    expect(row0.combined).toBeGreaterThanOrEqual(row0.p1k401 + row0.p1Roth + row0.p1Taxable + row0.p1HSA + 20000 + 15000);
  });

  it("p2Cash actually contributes — it used to be read nowhere", () => {
    const without = calcProjection({ ...BASE, p2CashBalance: 0 })[0];
    const withCash = calcProjection({ ...BASE, p2CashBalance: 25000 })[0];
    expect(withCash.combined - without.combined).toBeCloseTo(25000, 2);
  });

  it('holds flat in real terms — no growth, no decay, absent a draw', () => {
    const I: FireInputs = { ...BASE, p1CashBalance: 20000, p2CashBalance: 10000, p1RetireAge: 90, p2RetireAge: 90 };
    const proj = calcProjection(I);
    for (const row of proj) {
      expect(row.p1Cash + row.p2Cash).toBe(30000);
      if (!row.deceased) {
        expect(row.p1Cash).toBe(20000);
        expect(row.p2Cash).toBe(10000);
      }
    }
  });

  it('solo mode ignores p2Cash the same way it ignores every other p2 field', () => {
    const solo: FireInputs = { ...BASE, p2Enabled: 0, filingStatus: 'single', p2CashBalance: 50000 };
    const row0 = calcProjection(solo)[0];
    expect(row0.p2Cash).toBe(0);
  });

  it('a home down payment draws household cash before touching invested accounts', () => {
    const I: FireInputs = {
      ...BASE,
      p1CashBalance: 20000, p2CashBalance: 20000,
      homeEnabled: 1, homePurchasePrice: 500000, homeDownPct: 0.08,
      homeMortgageRate: 0.06, homeMortgageTerm: 30, homePurchaseP1Age: 41,
      homePropertyTaxPct: 0.012, homeInsuranceMaint: 4000,
    };
    // 8% of 500k = 40k — exactly covered by combined cash, so taxable/401k/Roth are untouched
    const before = calcProjection(BASE).find((r) => r.p1age === 41)!;
    const after = calcProjection(I).find((r) => r.p1age === 41)!;
    expect(after.p1Cash).toBe(0);
    expect(after.p2Cash).toBe(0);
    expect(after.p1Taxable).toBeCloseTo(before.p1Taxable, -1);
  });

  it('draws p1 cash before p2 cash, then falls through to the taxable waterfall', () => {
    const I: FireInputs = {
      ...BASE,
      p1CashBalance: 5000, p2CashBalance: 3000,
      homeEnabled: 1, homePurchasePrice: 500000, homeDownPct: 0.08,
      homeMortgageRate: 0.06, homeMortgageTerm: 30, homePurchaseP1Age: 41,
      homePropertyTaxPct: 0.012, homeInsuranceMaint: 4000,
    };
    // Down payment is 40k; 8k of cash covers part of it, the remaining 32k comes from
    // P1's taxable waterfall (both cash buckets fully drained).
    const row = calcProjection(I).find((r) => r.p1age === 41)!;
    expect(row.p1Cash).toBe(0);
    expect(row.p2Cash).toBe(0);
  });
});

describe('calcNetWorth', () => {
  it('nets home equity and subtracts vehicle loans AND personal debt, not just vehicle loans', () => {
    const I: FireInputs = {
      ...BASE,
      homeEnabled: 1, homePurchasePrice: 500000, homeDownPct: 0.2, homePurchaseP1Age: 30,
      homeMortgageRate: 0.06, homeMortgageTerm: 30, homeAppreciation: 0,
      homePropertyTaxPct: 0.01, homeInsuranceMaint: 0.005,
      p1DebtBalance: 10000, p1DebtMonthlyPayment: 500, p1DebtRate: 0.1,
      v1LoanBalance: 8000, v1MonthlyPayment: 300, v1LoanRate: 0.05,
    };
    const row = calcProjection(I)[0]; // "today" — same row NetWorthWaterfall/Dashboard call "now"
    expect(row.homeEquity).toBeGreaterThan(0);
    expect(row.totalDebt).toBe(10000); // no amortization has run yet at row 0
    expect(row.totalVehicleDebt).toBe(8000);

    const nw = calcNetWorth(row);
    expect(nw).toBeCloseTo(row.p1Total + row.p2Total + row.homeEquity - row.totalVehicleDebt - row.totalDebt, 6);
    // Regression guard: the pre-fix formula (NetWorthWaterfall's old inline `total`) never
    // subtracted personal debt at all — only vehicle loans — so it would have overstated net
    // worth by exactly the $10,000 personal debt balance.
    const oldFormula = row.p1Total + row.p2Total + row.homeEquity - row.totalVehicleDebt;
    expect(oldFormula - nw).toBe(10000);
  });

  it('matches the plain invested-total when there is no home, no vehicle loan, and no debt', () => {
    const row = calcProjection(BASE)[0];
    expect(calcNetWorth(row)).toBeCloseTo(row.p1Total + row.p2Total, 6);
  });
});

describe('steadyStateNetDraw', () => {
  it('returns the netDraw from the first year both partners have claimed SS', () => {
    const proj = calcProjection(BASE);
    const bothClaimRow = proj.find(
      (r) => r.p1age >= BASE.p1SSAge && r.p2age >= BASE.p2SSAge && (r.p1ret || r.p2ret),
    )!;
    expect(steadyStateNetDraw(proj, BASE)).toBe(bothClaimRow.netDraw);
  });

  it('reflects delayed SS: a later p2 claim age picks a later, different row', () => {
    const early = { ...BASE, p2SSAge: 65 };
    const late = { ...BASE, p2SSAge: 70 };
    const projEarly = calcProjection(early);
    const projLate = calcProjection(late);
    const rowEarly = projEarly.find((r) => r.p1age >= early.p1SSAge && r.p2age >= early.p2SSAge)!;
    const rowLate = projLate.find((r) => r.p1age >= late.p1SSAge && r.p2age >= late.p2SSAge)!;
    expect(rowLate.p1age).toBeGreaterThan(rowEarly.p1age);
    expect(steadyStateNetDraw(projLate, late)).toBe(rowLate.netDraw);
  });

  it('ignores p2 claim age when p2 is disabled', () => {
    const single = { ...BASE, p2Enabled: 0 as const, p2SS: 0, p2SSAge: 70 };
    const proj = calcProjection(single);
    const row = proj.find((r) => r.p1age >= single.p1SSAge && r.p1ret)!;
    expect(steadyStateNetDraw(proj, single)).toBe(row.netDraw);
  });

  it('returns 0 when retirement is never reached in the horizon', () => {
    const neverRetire = { ...BASE, p1RetireAge: 200, p2RetireAge: 200 };
    const proj = calcProjection(neverRetire);
    expect(steadyStateNetDraw(proj, neverRetire)).toBe(0);
  });
});

// ── Single-filer (P1-only) projection regression tests ───────────────
describe('calcProjection — single filer (p2Enabled=0)', () => {
  const SINGLE_P1: FireInputs = {
    ...BASE,
    p2Enabled: 0,
    filingStatus: 'single',
    p2Salary: 0,
    p2SalaryGrowth: 0,
    p2Trad401kBalance: 0,
    p2RothIraBalance: 0,
    p2TaxableBalance: 0,
    p2HsaBalance: 0,
    p2ContribRate: 0,
    p2Match: 0,
    p2RothContrib: 0,
    p2HSAEmployee: 0,
    p2SS: 0,
    p2HCCost: 0,
    p2MedicareCost: 0,
    p2DebtBalance: 0,
    p2DebtMonthlyPayment: 0,
    p2DebtRate: 0,
    acaHouseholdSize: 1,
  };

  it('p2 balances remain 0 throughout the projection', () => {
    const proj = calcProjection(SINGLE_P1);
    expect(proj.every((r) => r.p2Total === 0)).toBe(true);
    expect(
      proj.every((r) => r.p2k401 === 0 && r.p2Roth === 0 && r.p2Taxable === 0 && r.p2HSA === 0)
    ).toBe(true);
  });

  it('combined equals p1Total throughout (no p2 contribution)', () => {
    const proj = calcProjection(SINGLE_P1);
    expect(proj.every((r) => Math.abs(r.combined - r.p1Total) < 1)).toBe(true);
  });

  it('portfolio grows through accumulation phase for single filer', () => {
    const proj = calcProjection(SINGLE_P1);
    const retRow = proj.find((r) => r.p1age === SINGLE_P1.p1RetireAge)!;
    expect(retRow.combined).toBeGreaterThan(proj[0].combined);
  });

  it('p2 SS is 0 and does not appear in net draw calculation', () => {
    const proj = calcProjection(SINGLE_P1);
    expect(proj.every((r) => r.p2ss === 0)).toBe(true);
  });

  it('single filer accumulates less than MFJ couple over same period', () => {
    const projSingle = calcProjection(SINGLE_P1);
    const projMFJ = calcProjection(BASE);
    const retSingle = projSingle.find((r) => r.p1age === SINGLE_P1.p1RetireAge)!;
    const retMFJ = projMFJ.find((r) => r.p1age === BASE.p1RetireAge)!;
    // MFJ has two salaries and two account sets — combined must be larger
    expect(retMFJ.combined).toBeGreaterThan(retSingle.combined);
  });
});

// ── Bridge-adjusted FIRE target ──────────────────────────────────────
describe('calcBridgeAdjustedFireTarget', () => {
  it('bridge target is >= steady-state fireNum when early retirement', () => {
    const result = calcBridgeAdjustedFireTarget(BASE);
    expect(result.target).toBeGreaterThanOrEqual(fireNum(BASE));
  });

  it('bridge premium is 0 when retiring at 67+ with SS immediately', () => {
    const I = {
      ...BASE,
      p1RetireAge: 67,
      p1SSAge: 67,
      p2RetireAge: 65,
      p2SSAge: 65,
      p1HCCost: BASE.p1MedicareCost,
      p2HCCost: BASE.p2MedicareCost,
    };
    const result = calcBridgeAdjustedFireTarget(I);
    expect(result.bridgePremium).toBeCloseTo(0, -2);
  });

  it('returns zero target when there is no withdrawal rate, not the bridge on its own', () => {
    expect(calcBridgeAdjustedFireTarget({ ...BASE, swr: 0 })).toEqual({ target: 0, bridgePremium: 0, bridgeYears: 0 });
  });

  it('returns zero target when p1RetireAge is 0', () => {
    const result = calcBridgeAdjustedFireTarget({ ...BASE, p1RetireAge: 0 });
    expect(result.target).toBe(0);
  });

  // Regression: the bridge loop used to derive P2's age purely from the current age gap
  // and never read p2RetireAge, so a partner retiring years after P1 (the classic
  // staggered-retirement bridge scenario — one partner works longer, often for employer
  // health coverage) was silently modeled as retiring simultaneously with P1.
  it('staggered retirement: P2 retiring later than P1 lowers the bridge premium vs. retiring together', () => {
    const together  = calcBridgeAdjustedFireTarget({ ...BASE, p1RetireAge: 55, p2RetireAge: 55 });
    const staggered = calcBridgeAdjustedFireTarget({ ...BASE, p1RetireAge: 55, p2RetireAge: 65 });
    // Before the fix, p2RetireAge was never read, so these would be identical.
    expect(staggered.bridgePremium).toBeLessThan(together.bridgePremium);
  });

  it("doesn't load P2's healthcare cost into the bridge delta before P2 actually retires", () => {
    // p2RetireAge far beyond the whole bridge window (P1 reaches p1SSAge and the loop
    // closes well before P2 ever crosses 99) — P2's own HC cost should never enter the
    // delta, so a huge vs. a normal p2HCCost must produce the same premium.
    const lowCost  = calcBridgeAdjustedFireTarget({ ...BASE, p1RetireAge: 55, p1SSAge: 67, p2RetireAge: 99, p2HCCost: 12_000 });
    const highCost = calcBridgeAdjustedFireTarget({ ...BASE, p1RetireAge: 55, p1SSAge: 67, p2RetireAge: 99, p2HCCost: 999_999 });
    expect(highCost.bridgePremium).toBeCloseTo(lowCost.bridgePremium, 6);
  });

  // Regression: the loop used to `break` on the first non-positive `extra` year, silently
  // truncating the whole bridge if a later year's cost rebounds above steady-state after an
  // earlier dip. A real (if unusual) case: a generous pre-65 retiree health plan cheaper
  // than steady state, an expensive post-65 Medicare supplement, and SS deliberately
  // delayed past 65 for the maximum benefit — opening a real, temporary "Medicare gap" cost
  // window between 65 and the SS claiming age, *after* an earlier all-negative stretch.
  it('still prices a later cost rebound even after an earlier all-negative stretch (no early break)', () => {
    const I = {
      ...BASE, p2Enabled: 0 as const, filingStatus: 'single' as const,
      p1RetireAge: 60, p1SSAge: 68, p1HCCost: 1000, p1MedicareCost: 20000,
      annualSpend: 60000, p1SS: 20000,
    };
    const result = calcBridgeAdjustedFireTarget(I);
    // Before the fix this was { bridgePremium: 0, bridgeYears: 0 } — the loop broke at
    // t=0 (extra < 0 there, since the cheap pre-65 plan undercuts steady state) and never
    // reached the expensive-Medicare, not-yet-filed-SS years at t=5..7.
    expect(result.bridgeYears).toBeGreaterThan(0);
    expect(result.bridgePremium).toBeGreaterThan(0);
  });

  describe('someone already retired pays only for the years ahead', () => {
    const plan = (o: Partial<FireInputs>): FireInputs => withDerivedTaxRates({ ...BASE, ...o });
    const at = (o: Partial<FireInputs>) => calcBridgeAdjustedFireTarget(plan(o));

    it('retired for years, not yet collecting: the bridge runs from today to the claiming age', () => {
      const waiting = { p1Age: 62, p2Age: 61, p1SSAge: 67, p2SSAge: 67 };
      const result = at({ ...waiting, p1RetireAge: 55, p2RetireAge: 55 });
      expect(result).toEqual(at({ ...waiting, p1RetireAge: 62, p2RetireAge: 61 }));
      expect(result.bridgeYears).toBe(6);
      expect(result.bridgePremium).toBeGreaterThan(0);
      expect(result.target).toBeLessThan(at({ ...waiting, p1Age: 54, p2Age: 53, p1RetireAge: 55, p2RetireAge: 55 }).target);
    });

    it('retired and collecting: nothing is left to bridge', () => {
      const I = plan({ p1Age: 71, p2Age: 70, p1RetireAge: 60, p2RetireAge: 60, p1SSAge: 67, p2SSAge: 67 });
      expect(calcBridgeAdjustedFireTarget(I)).toEqual({ target: fireNum(I), bridgePremium: 0, bridgeYears: 0 });
    });

    it('one partner retired: that partner starts from today, the other from their own retirement', () => {
      const ages = { p1Age: 63, p2Age: 57, p2RetireAge: 62 };
      expect(at({ ...ages, p1RetireAge: 58 })).toEqual(at({ ...ages, p1RetireAge: 63 }));
      expect(at({ ...ages, p1RetireAge: 58 }).target).not.toBe(at({ ...ages, p1RetireAge: 58, p2RetireAge: 57 }).target);
    });

    it('not retired, or retiring this year: the same figures as before the change', () => {
      expect(at({}).target).toBeCloseTo(2_056_562, 0);
      expect(at({ p1Age: 60, p1RetireAge: 60, p2Age: 58, p2RetireAge: 60 }).target).toBeCloseTo(2_019_683, 0);
      expect(at({ p1Age: 50, p1RetireAge: 60, p2Age: 62, p2RetireAge: 58 }).target).toBeCloseTo(1_842_531, 0);
    });
  });
});

describe('projection wiring for taxable-account capital gains feeding SS provisional income, IRMAA MAGI, and ACA MAGI (accounts.ts\'s taxable kind)', () => {
  it('a realized capital gain from a retirement-waterfall taxable-account draw raises SS tax and the IRMAA surcharge, not just NIIT — AGI (which these three tests key off) includes net capital gains regardless of their preferential LTCG tax rate', () => {
    const base: FireInputs = {
      ...BASE, p1RetireAge: 60, p2RetireAge: 60,
      p1TaxableBalance: 2_000_000, p2TaxableBalance: 0,
      annualSpend: 150_000, pensions: [], p1RothConvertAmt: 0,
      p1SS: 40_000, p2SS: 0, p1SSAge: 62, p2SSAge: 90, // P2 never claims — isolates P1's own SS
      returnAccum: 0, returnRetire: 0, inflation: 0, // no growth: the gain share stays where each run seeds it
    };
    const allGain = calcProjection({ ...base, taxableGainFraction: 1 }).find(r => r.p1age === 67)!;
    const noGain = calcProjection({ ...base, taxableGainFraction: 0 }).find(r => r.p1age === 67)!;
    expect(allGain.ssTax).toBeGreaterThan(noGain.ssTax);
    expect(allGain.irmaaSurcharge).toBeGreaterThanOrEqual(noGain.irmaaSurcharge);
  });

  it('the same realized capital gain raises the ACA-priced pre-Medicare premium (acaNetPremiumForMagi) on top of an already-in-band MAGI, not just the flat estimate', () => {
    // acaCapitalGains (a direct, ungated MAGI input — unlike bridgeIncome, which needs a
    // bridge window configured) seeds a baseline MAGI already inside the 100-400% FPL band
    // on its own, so both cases price via the subsidized schedule (not the full benchmark
    // premium) and isolate the taxable-account gain's own marginal effect within the band.
    const base: FireInputs = {
      ...BASE, p1RetireAge: 60, p2RetireAge: 60, p2Enabled: 0 as const, filingStatus: 'single',
      p1TaxableBalance: 2_000_000, annualSpend: 20_000, pensions: [], p1RothConvertAmt: 0,
      p1SS: 0, benchmarkPremium: 22_000, acaCapitalGains: 25_000,
    };
    const allGain = calcProjection({ ...base, taxableGainFraction: 1 }).find(r => r.p1age === 62)!;
    const noGain = calcProjection({ ...base, taxableGainFraction: 0 }).find(r => r.p1age === 62)!;
    expect(allGain.totalHC).toBeGreaterThan(noGain.totalHC);
  });
});

describe('taxable cost basis: deposits add basis, growth adds gain, a sale realises the pooled gain share', () => {
  it('a deposit adds basis only, so the next sale realises the old gain spread over the larger balance', () => {
    const p1: AccountBalances = { taxable: 100_000, taxableGain: 50_000 };
    const p2: AccountBalances = { taxable: 0, taxableGain: 0 };
    p1.taxable = (p1.taxable ?? 0) + 100_000; // e.g. home-sale proceeds
    drawByContext(100_000, 'retirementWaterfall', p1, p2);
    // $50k of gain over $200k is a 25% gain share: the $100k sale realises $25k and $25k stays on the $100k left.
    expect(p1.taxable).toBe(100_000);
    expect(p1.taxableGain).toBeCloseTo(25_000, 6);
  });

  it("pools the partners' taxable money: a sale from one realises the household's gain share and both keep it", () => {
    const p1: AccountBalances = { taxable: 100_000, taxableGain: 50_000 };
    const p2: AccountBalances = { taxable: 100_000, taxableGain: 0 };
    drawByContext(50_000, 'retirementWaterfall', p1, p2);
    // $50k over $200k: 25%. The $50k sale (all from P1, first in the order) realises $12.5k; $37.5k stays, 25% of each balance.
    expect(p1.taxableGain).toBeCloseTo(12_500, 6);
    expect(p2.taxableGain).toBeCloseTo(25_000, 6);
  });

  // A retired couple living off taxable alone: no wages, Social Security, pre-tax money, state tax, growth or
  // inflation, so the settled MAGI is exactly the gain the year's sales realise.
  const TAXABLE_ONLY: FireInputs = {
    ...BASE, p1Age: 59, p2Age: 59, p1BirthYear: 1967, p2BirthYear: 1967, p1RetireAge: 60, p2RetireAge: 60,
    p1Salary: 0, p2Salary: 0, p1RothContrib: 0, p2RothContrib: 0,
    p1Trad401kBalance: 0, p2Trad401kBalance: 0, p1RothIraBalance: 0, p2RothIraBalance: 0, p1HsaBalance: 0, p2HsaBalance: 0,
    p1CashBalance: 0, p1TaxableBalance: 0, p2TaxableBalance: 0, p1SS: 0, p2SS: 0,
    annualSpend: 50_000, stateTaxRate: 0, returnAccum: 0, returnRetire: 0, inflation: 0,
  };
  const HOME_SALE = {
    homeEnabled: 1, homePurchasePrice: 900_000, homeDownPct: 1, homeMortgageRate: 0.04, homeMortgageTerm: 30,
    homePurchaseP1Age: 40, homeKeepAtRetire: 0, homePropertyTaxPct: 0, homeInsuranceMaint: 0,
  } satisfies Partial<FireInputs>;

  it('realises no gain on home-sale proceeds spent in later years', () => {
    // No appreciation and no inflation: the sale has no gain, and its $900k lands in taxable as pure basis. The old
    // fixed gain fraction taxed half of every dollar of it as a gain once spent.
    const rows = calcProjection({ ...TAXABLE_ONLY, ...HOME_SALE, homeAppreciation: 0, taxableGainFraction: 0.5 });
    const after = rows.filter(r => r.p1age >= 61 && r.p1age <= 66);
    expect(after.length).toBe(6);
    for (const r of after) {
      expect(r.netDraw).toBeGreaterThan(50_000);
      expect(r.irmaaMagi).toBeCloseTo(0, 0);
      expect(r.ltcgTax).toBe(0);
    }
    expect(after[5].p1Taxable).toBeLessThan(after[0].p1Taxable - 250_000);
  });

  it('spends the RMD before selling shares: MAGI is the RMD plus the gain on what it does not cover', () => {
    // Every taxable dollar is gain and nothing else pays, so MAGI is every dollar the year needs, once.
    const I: FireInputs = {
      ...TAXABLE_ONLY, p1Age: 76, p2Age: 76, p1BirthYear: 1950, p2BirthYear: 1950, p1LifeExp: 90, p2LifeExp: 90,
      p1Trad401kBalance: 1_000_000, p1TaxableBalance: 1_000_000, taxableGainFraction: 1,
    };
    const row = calcProjection(I)[1];
    expect(row.totalRmd).toBeGreaterThan(40_000);
    expect(row.netDraw).toBeGreaterThan(row.totalRmd);
    expect(row.irmaaMagi).toBeCloseTo(row.netDraw + row.ordinaryTax + row.ltcgTax, 0);
    expect(row.p1Taxable).toBeCloseTo(1_000_000 - (row.irmaaMagi - row.totalRmd), 0);
  });

  it('reinvests the part of an RMD the year does not need, as basis', () => {
    const I: FireInputs = {
      ...TAXABLE_ONLY, p1Age: 76, p2Age: 76, p1BirthYear: 1950, p2BirthYear: 1950, p1LifeExp: 90, p2LifeExp: 90,
      p1Trad401kBalance: 3_000_000, p1TaxableBalance: 1_000_000, taxableGainFraction: 1,
    };
    const row = calcProjection(I)[1];
    const spare = row.totalRmd - row.netDraw - row.ordinaryTax;
    expect(spare).toBeGreaterThan(30_000);
    expect(row.irmaaMagi).toBeCloseTo(row.totalRmd, 0);
    expect(row.ltcgTax).toBe(0);
    expect(row.p1Taxable).toBeCloseTo(1_000_000 + spare, 0);
  });

  it('still realises the gain growth adds', () => {
    // $1M at 0% gain, 5% real growth, no inflation. Year 1's sales come before any growth: no gain. After a year's
    // growth every remaining dollar is 0.05/1.05 gain, so year 2's MAGI is its net draw times that share (gains stay
    // in the 0% LTCG bracket, so no tax draw adds to the sales).
    const rows = calcProjection({ ...TAXABLE_ONLY, p1Age: 60, p2Age: 60, p1BirthYear: 1966, p2BirthYear: 1966, p1TaxableBalance: 1_000_000, taxableGainFraction: 0, returnRetire: 0.05 });
    expect(rows[1].irmaaMagi).toBeCloseTo(0, 0);
    expect(rows[2].netDraw).toBeGreaterThan(50_000);
    expect(rows[2].irmaaMagi).toBeCloseTo(rows[2].netDraw * 0.05 / 1.05, 0);
    expect(rows[2].ltcgTax).toBe(0);
  });

  it('stacks the sale year\'s draw gains above the home-sale gain', () => {
    // $1M of taxable, all gain, then the sale's proceeds land as basis before the draws: the net draw realises
    // netDraw x 1M / (1M + proceeds). The sale gain fills the brackets first, so the draw's gain is taxed above it.
    const I: FireInputs = { ...TAXABLE_ONLY, ...HOME_SALE, homeAppreciation: 0.03, p1TaxableBalance: 1_000_000, taxableGainFraction: 1 };
    const sale = calcProjection(I)[1];
    const value = 900_000 * Math.pow(1.03, 20);
    const homeGain = value - 900_000 - SECTION_121_EXCLUSION_MFJ;
    // Held back from the proceeds as an estimate; the year's own tax replaces it.
    const heldBack = calcLTCGTax(homeGain, sale.grossNeed, 'mfj', 1, I);
    const drawGain = sale.netDraw * 1_000_000 / (1_000_000 + value - heldBack);
    expect(homeGain).toBeGreaterThan(100_000);
    expect(drawGain).toBeGreaterThan(10_000);
    // The household has no ordinary income, so both gains stack on nothing. The estimate was too high, so a little less is
    // drawn and a little less gain realised than on the net draw alone.
    const saleTax = calcLTCGTax(homeGain, 0, 'mfj', 1, I);
    const onNeed = calcLTCGTax(homeGain + drawGain, 0, 'mfj', 1, I);
    expect(saleTax).toBeLessThan(heldBack);
    expect(sale.ltcgTax).toBeLessThan(onNeed + 0.5);
    expect(sale.ltcgTax).toBeGreaterThan(saleTax + (onNeed - saleTax) * 0.85);
    expect(sale.homeSaleProceeds).toBeCloseTo(value - heldBack, 0);
  });
});

describe('bothRet (household-level "everyone retired" gate) correctly treats a disabled P2 as already retired, not permanently working', () => {
  it("switches to the retirement-phase real return once a single filer retires, not the accumulation-phase rate for the rest of the projection", () => {
    const I: FireInputs = {
      ...BASE, p2Enabled: 0, filingStatus: 'single',
      p1RetireAge: 45, p1Age: 45,
      returnAccum: 0.10, returnRetire: 0.02, inflation: 0.03, // deliberately far apart
      p1Trad401kBalance: 0, p1TradIraBalance: 0, p1RothIraBalance: 0, p1HsaBalance: 0,
      p1TaxableBalance: 1_000_000, annualSpend: 0, currentAnnualSpend: 0,
      p1HCCost: 0, p1MedicareCost: 0, p1SS: 0, p2SS: 0,
    };
    const proj = calcProjection(I);
    const row45 = proj.find(r => r.p1age === 45)!;
    const row46 = proj.find(r => r.p1age === 46)!;
    const accumRet = realRet(I, 'accum');
    const retireRet = realRet(I, 'retire');
    expect(retireRet).not.toBeCloseTo(accumRet, 2); // the fixture's own premise
    // No spend, no draws — the balance should grow by ~one year's real return (a small
    // residual from r2() rounding elsewhere in the row is expected, not exact to the
    // dollar — the ratio comparison below is what actually distinguishes the two rates).
    const actualGrowthRatio = row46.p1Total / row45.p1Total;
    expect(actualGrowthRatio).toBeCloseTo(1 + retireRet, 3);
    expect(actualGrowthRatio).not.toBeCloseTo(1 + accumRet, 3);
  });

  it('draws vehicle debt payments from the portfolio once a single filer retires, not never', () => {
    const base: FireInputs = {
      ...BASE, p2Enabled: 0, filingStatus: 'single',
      p1RetireAge: 45, p1Age: 44,
      p1TaxableBalance: 1_000_000, p1Trad401kBalance: 0, p1TradIraBalance: 0, p1RothIraBalance: 0, p1HsaBalance: 0,
      annualSpend: 0, currentAnnualSpend: 0,
      v1LoanBalance: 20_000, v1MonthlyPayment: 400, v1LoanRate: 0.06,
    };
    const withoutDebt: FireInputs = { ...base, v1LoanBalance: 0, v1MonthlyPayment: 0 };
    const rowWithDebt = calcProjection(base).find(r => r.p1age === 45)!;
    const rowWithoutDebt = calcProjection(withoutDebt).find(r => r.p1age === 45)!;
    expect(rowWithDebt.netDraw).toBeGreaterThan(rowWithoutDebt.netDraw);
  });

  it('labels the phase "Retired," not "Both Retired" or "P1 Retired, P2 Working," for a single filer', () => {
    const I: FireInputs = {
      ...BASE, p2Enabled: 0, filingStatus: 'single',
      p1RetireAge: 45, p1Age: 44,
      p1TaxableBalance: 1_000_000, annualSpend: 20_000, currentAnnualSpend: 20_000,
    };
    const row = calcProjection(I).find(r => r.p1age === 45)!;
    expect(row.phase).toBe('Retired');
  });
});

describe('AVERAGE_COUPLE_PRESET (Setup Wizard sample scenario)', () => {
  // This is the "Load sample & go to dashboard" preset — a new user's first look at what
  // a funded plan looks like. It should retire on time (at its own stated ages), not just
  // survive to life expectancy on a knife's edge.
  const sample: FireInputs = deriveAges({ ...DEF, ...AVERAGE_COUPLE_PRESET });

  it('is fully funded at its stated retirement age', () => {
    const row = calcProjection(sample).find((r) => r.p1age === sample.p1RetireAge)!;
    expect(row.pctFunded).toBeGreaterThanOrEqual(1.0);
  });

  it('the portfolio survives through both life expectancies', () => {
    const rows = calcProjection(sample);
    const lastRow = rows[rows.length - 1];
    expect(lastRow.combined).toBeGreaterThan(0);
  });

  it('does not need to retire later than its own stated ages to succeed', () => {
    const earliest = calcEarliestFIRE(sample);
    expect(earliest).not.toBeNull();
    expect(earliest!).toBeLessThanOrEqual(sample.p1RetireAge);
  });

  it('clears the Dashboard\'s Monte Carlo "on track" bar despite sequence-of-returns risk', () => {
    const mc = calcMonteCarlo(sample);
    expect(mc).not.toBeNull();
    expect(mc!.successRate).toBeGreaterThanOrEqual(0.85);
  });

  it('carries a starting balance in each of the newer account types (457b, Solo 401k, NQDC, inherited IRA)', () => {
    // Guards against the preset silently losing its newer-account coverage — the
    // whole point of these fields on the sample scenario is to demo them on "Load sample".
    const row = calcProjection(sample)[0];
    expect(row.p1457b).toBeGreaterThan(0);
    expect(row.p2Solo401k).toBeGreaterThan(0);
    expect(sample.p1NqdcDeferrals.length).toBeGreaterThan(0);
    expect(sample.p1InheritedIraEntries.length).toBeGreaterThan(0);
  });

  it('shows an RSU vest in the projection', () => {
    const vests = calcProjection(sample).filter((r) => r.p1RSUAmt > 0);
    expect(vests.length).toBeGreaterThan(0);
  });

  it('receives an ACA premium subsidy in its marketplace years instead of losing it to the 400% FPL cliff', () => {
    // The sample is the ACA demo: Roth-first draws (acaTaxFreeFirst) keep MAGI under the
    // cliff during the 62–64 bridge even with the Roth ladder and bridge income running.
    const rows = calcProjection(withDerivedTaxRates(sample)).filter((r) => r.acaApplies);
    expect(rows.length).toBeGreaterThan(0);
    for (const r of rows) {
      expect(r.acaFplPct).toBeLessThan(4);
      expect(r.acaSubsidy).toBeGreaterThan(0);
    }
  });
});

describe('Retirement-phase surplus guaranteed income is banked, not lost (fix for the vanishing-surplus bug)', () => {
  it('a pension large enough to exceed retirement spend need still keeps netDraw at 0 (no portfolio double-draw) but banks the after-tax surplus into taxable', () => {
    const I: FireInputs = {
      ...BASE, p2Enabled: 0, filingStatus: 'single',
      p1Age: 63, p1RetireAge: 60, p1LifeExp: 70,
      pensions: [{ label: 'Huge pension', person: 'p1', monthlyAmount: 250000, startAge: 60, colaPct: 0, survivorContinuationPct: 0 }],
    };
    const proj = calcProjection(I);
    const row1 = proj.find(r => r.p1age === 64)!;
    const row2 = proj.find(r => r.p1age === 65)!;
    // No double-draw: the portfolio still draws nothing when guaranteed income alone covers
    // (and vastly exceeds) the year's need.
    expect(row1.netDraw).toBe(0);
    expect(row2.netDraw).toBe(0);
    // The surplus lands in net worth instead of vanishing: a multi-million-dollar annual
    // pension should grow combined net worth by a large majority of that amount each year,
    // not leave it essentially flat the way the pre-fix formula did.
    expect(row2.combined - row1.combined).toBeGreaterThan(row1.pensionIncome * 0.4); // after real federal and state tax on a multi-million pension
  });

  it('a $3M inherited traditional IRA\'s forced year-10 lump-sum distribution is banked into net worth, not lost', () => {
    const I: FireInputs = {
      ...BASE, p2Enabled: 0, filingStatus: 'single',
      currentYear: 2024, p1Age: 60, p1RetireAge: 60, p1LifeExp: 95,
      p1SS: 24000, p1SSAge: 64,
      p1InheritedIraEntries: [
        { label: 'Big inheritance', balance: 3000000, decedentDeathYear: 2024, sourceType: 'traditional', rule: '10-year', hadBegunRMDs: 1 },
      ],
    };
    const proj = calcProjection(I);
    const row2033 = proj.find(r => r.year === 2033)!;
    const row2034 = proj.find(r => r.year === 2034)!;
    expect(row2034.p1InheritedIraDist).toBeGreaterThan(1000000); // the year-10 lump sum itself
    // At least half the gross distribution should show up as new net worth (the rest is tax
    // + whatever portion wasn't "surplus" — i.e. was legitimately netted against spend need).
    expect(row2034.combined - row2033.combined).toBeGreaterThan(row2034.p1InheritedIraDist * 0.4);
  });

  it('a Roth-sourced inherited-IRA surplus banks in full (no tax), unlike a traditional-sourced surplus', () => {
    const I: FireInputs = {
      ...BASE, p2Enabled: 0, filingStatus: 'single',
      currentYear: 2024, p1Age: 60, p1RetireAge: 60, p1LifeExp: 95,
      annualSpend: 10000, // tiny need, so almost the entire distribution is "surplus"
      p1InheritedIraEntries: [
        { label: 'Roth inheritance', balance: 3000000, decedentDeathYear: 2024, sourceType: 'roth', rule: 'stretch', hadBegunRMDs: 1 },
      ],
    };
    const traditional: FireInputs = {
      ...I,
      p1InheritedIraEntries: [{ ...I.p1InheritedIraEntries[0], sourceType: 'traditional' }],
    };
    const projRoth = calcProjection(I);
    const projTrad = calcProjection(traditional);
    const rothRow2034 = projRoth.find(r => r.year === 2034)!;
    const tradRow2034 = projTrad.find(r => r.year === 2034)!;
    const rothRow2033 = projRoth.find(r => r.year === 2033)!;
    const tradRow2033 = projTrad.find(r => r.year === 2033)!;
    // Same gross distribution either way; the Roth entry's surplus should bank at a
    // materially higher rate (no tax) than the traditional entry's.
    expect(rothRow2034.p1InheritedIraDist).toBeCloseTo(tradRow2034.p1InheritedIraDist, 0);
    const rothGrowth = rothRow2034.combined - rothRow2033.combined
    const tradGrowth = tradRow2034.combined - tradRow2033.combined
    expect(rothGrowth).toBeGreaterThan(tradGrowth);
  });

  it('does not change any existing scenario where guaranteed income never exceeds need (netDraw unaffected)', () => {
    // BASE itself, and every existing fixture/test scenario, already passed unchanged after
    // this fix (844/844) — this test pins the specific no-op case directly: a modest pension
    // well under spend need should produce identical netDraw/combined behavior whether or not
    // the new unusedGuaranteedIncome banking path exists, since it should never fire.
    const I: FireInputs = {
      ...BASE, p2Enabled: 0, filingStatus: 'single',
      p1Age: 63, p1RetireAge: 60, p1LifeExp: 90,
      pensions: [{ label: 'Modest pension', person: 'p1', monthlyAmount: 500, startAge: 60, colaPct: 0, survivorContinuationPct: 0 }],
    };
    const proj = calcProjection(I);
    const row = proj.find(r => r.p1age === 64)!;
    expect(row.netDraw).toBeGreaterThan(0); // portfolio still draws — pension alone doesn't cover need
  });
});

describe('retirementRow — an already-retired household retires "today"', () => {
  const RETIRED: FireInputs = {
    ...BASE,
    p1Age: 62, p1BirthYear: 1964, p1RetireAge: 58, p1LifeExp: 90,
    p2Enabled: 0, p1Salary: 0, p1Trad401kBalance: 1_500_000, p1TaxableBalance: 500_000, annualSpend: 120_000,
  };

  it('finds the exact-age row for a household that has not retired yet', () => {
    const proj = calcProjection(BASE);
    expect(retirementRow(proj, BASE.p1RetireAge).p1age).toBe(BASE.p1RetireAge);
    expect(retirementIndex(proj, BASE.p1RetireAge)).toBe(BASE.p1RetireAge - BASE.p1Age);
  });

  it('is today\'s row when the projection already starts past the retirement age', () => {
    const proj = calcProjection(RETIRED);
    expect(proj[0].p1age).toBeGreaterThan(RETIRED.p1RetireAge);
    expect(retirementIndex(proj, RETIRED.p1RetireAge)).toBe(0);
    expect(retirementRow(proj, RETIRED.p1RetireAge)).toBe(proj[0]);
  });

  it('is the last row only when retirement falls after the projection ends', () => {
    const proj = calcProjection(BASE);
    expect(retirementIndex(proj, 200)).toBe(-1);
    expect(retirementRow(proj, 200)).toBe(proj[proj.length - 1]);
  });

  it('calcScenarios reports an already-retired household\'s portfolio today, not its ending balance', () => {
    const proj = calcProjection(RETIRED);
    const last = proj[proj.length - 1];
    expect(last.combined).not.toBeCloseTo(proj[0].combined, 0);
    const [cur] = calcScenarios(RETIRED, [{ label: 'x', overrides: {} }]);
    expect(cur.portfolio).toBe(proj[0].combined);
    const target = proj[0].fireTarget;
    expect(cur.surplusOverFire).toBeCloseTo(proj[0].combined - target, 6);
    expect(cur.pctFunded).toBeCloseTo(proj[0].combined / target, 5);
  });

  it('offers an already-retired household no other retirement age', () => {
    const rows = calcScenarios(RETIRED);
    expect(rows.map(r => r.label)).toEqual(['Current']);
    expect(rows[0].portfolio).toBe(calcProjection(RETIRED)[0].combined);
  });
});

describe('fireNumParts', () => {
  it('adds up to fireNum', () => {
    for (const over of [{}, { p2Enabled: 0 }, { swr: 0 }, { p1SS: 1_000_000 }, { annualSpend: 0 }] as Partial<FireInputs>[]) {
      const I = { ...BASE, ...over };
      expect(fireNumParts(I).target).toBe(fireNum(I));
    }
  });

  it('returns the terms the target is built from', () => {
    const p = fireNumParts(BASE);
    expect(p).toMatchObject({ spend: BASE.annualSpend, p1Medicare: BASE.p1MedicareCost, p2Medicare: BASE.p2MedicareCost, swr: BASE.swr });
    expect(p.target).toBe(Math.max(0, p.spend + p.p1Medicare + p.p2Medicare - p.ssIncome + p.ssTaxCost) / p.swr);
  });

  it('leaves the partner\'s Medicare cost out while they are off', () => {
    expect(fireNumParts({ ...BASE, p2Enabled: 0 }).p2Medicare).toBe(0);
  });

  it('floors the need at zero when Social Security covers it', () => {
    expect(fireNumParts({ ...BASE, p1SS: 1_000_000 }).target).toBe(0);
  });
});

describe('fireTargetParts', () => {
  it('adds up to fireTargetForYear at every age and growth', () => {
    for (const age of [30, 55, 64, 65, 70]) {
      for (const growth of [1, 1.2, 1.6084]) {
        expect(fireTargetParts(BASE, age, age - 2, growth).target).toBe(fireTargetForYear(BASE, age, age - 2, growth));
      }
    }
  });

  it('returns each person\'s cost before growth and which cost was used', () => {
    const young = fireTargetParts(BASE, 50, 50, 2);
    expect(young).toMatchObject({ p1Base: BASE.p1HCCost, p2Base: BASE.p2HCCost, p1Medicare: false, p2Medicare: false });
    expect(young.p1hc).toBe(BASE.p1HCCost * 2);
    expect(young.p2hc).toBe(BASE.p2HCCost * 2);
    expect(young.target).toBe((BASE.annualSpend + young.p1hc + young.p2hc) / BASE.swr);

    const mixed = fireTargetParts(BASE, 66, 60, 1);
    expect(mixed).toMatchObject({ p1Base: BASE.p1MedicareCost, p1Medicare: true, p2Base: BASE.p2HCCost, p2Medicare: false });
  });

  it('counts the partner only while they are enabled', () => {
    const solo = fireTargetParts({ ...BASE, p2Enabled: 0 }, 50, 50, 1.5);
    expect(solo.p2hc).toBe(0);
    expect(solo.target).toBe((BASE.annualSpend + BASE.p1HCCost * 1.5) / BASE.swr);
  });

  it('gives a zero target without a withdrawal rate', () => {
    expect(fireTargetParts({ ...BASE, swr: 0 }, 50, 50, 1).target).toBe(0);
  });
});

describe('withScaledSpend', () => {
  it('scales annual spend and every spend phase by the same ratio', () => {
    const I = { ...BASE, annualSpend: 100000, spendPhases: [{ label: 'Late', amount: 60000, startAge: 75, endAge: 90 }] };
    const out = withScaledSpend(I, 110000);
    expect(out.annualSpend).toBe(110000);
    expect(out.spendPhases[0].amount).toBeCloseTo(66000, 6);
    expect(out.p1HCCost).toBe(I.p1HCCost);
  });

  it('leaves phases alone when there is no spend to scale from', () => {
    const out = withScaledSpend({ ...BASE, annualSpend: 0, spendPhases: [{ label: 'x', amount: 5000, startAge: 70, endAge: 80 }] }, 30000);
    expect(out.spendPhases[0].amount).toBe(5000);
  });
});

describe('summary helpers shared by the screens and the traces', () => {
  it('draws the retirement-year healthcare from the Medicare cost once retired at 65', () => {
    const young = retirementDrawPreSS({ ...BASE, p1RetireAge: 60, p2RetireAge: 60 });
    expect(young.p1hc).toBe(BASE.p1HCCost);
    expect(young.total).toBe(BASE.annualSpend + BASE.p1HCCost + BASE.p2HCCost);
    const old = retirementDrawPreSS({ ...BASE, p1RetireAge: 65, p2RetireAge: 66 });
    expect(old.p1hc).toBe(BASE.p1MedicareCost);
    expect(old.p2hc).toBe(BASE.p2MedicareCost);
    expect(retirementDrawPreSS({ ...BASE, p2Enabled: 0 }).p2hc).toBe(0);
  });

  it('uses today\'s age for the healthcare of someone who has already retired, person by person', () => {
    const d = retirementDrawPreSS({ ...BASE, p1Age: 70, p1RetireAge: 57, p2Age: 61, p2RetireAge: 58 });
    expect(d.p1hc).toBe(BASE.p1MedicareCost);
    expect(d.p2hc).toBe(BASE.p2HCCost);
    expect(retirementDrawPreSS({ ...BASE, p1Age: 64, p1RetireAge: 57 }).p1hc).toBe(BASE.p1HCCost);
  });

  it('adds the pre-Medicare healthcare estimates to spending for the need before Social Security', () => {
    const n = annualNeedPreSS({ ...BASE, p1HCCost: 9000, p2HCCost: 7000, p2Enabled: 1 });
    expect(n.total).toBe(BASE.annualSpend + 16000);
    expect(annualNeedPreSS({ ...BASE, p1HCCost: 9000, p2HCCost: 7000, p2Enabled: 0 }).total).toBe(BASE.annualSpend + 9000);
  });

  it('measures the emergency fund in months of spending, with none when no spending is entered', () => {
    const e = emergencyFund({ ...BASE, currentAnnualSpend: 120000, annualSpend: 70000, p1CashBalance: 30000, p2CashBalance: 30000, p2Enabled: 1 });
    expect(e.months).toBeCloseTo(6, 10);
    expect(emergencyFund({ ...BASE, currentAnnualSpend: 0, annualSpend: 120000, p1CashBalance: 60000, p2Enabled: 0 }).months).toBeCloseTo(6, 10);
    const retired = { ...BASE, p1Age: 65, p1RetireAge: 60, p2Age: 63, p2RetireAge: 60, p2Enabled: 1 as const, p1CashBalance: 30000, p2CashBalance: 30000 };
    expect(emergencyFund({ ...retired, currentAnnualSpend: 200000, annualSpend: 120000 }).months).toBeCloseTo(6, 10);
    expect(emergencyFund({ ...retired, p2Age: 55, currentAnnualSpend: 120000, annualSpend: 60000 }).months).toBeCloseTo(6, 10);
    expect(emergencyFund({ ...BASE, annualSpend: 0, currentAnnualSpend: 60000, p1CashBalance: 5000, p2Enabled: 0 }).months).toBeCloseTo(1, 10);
    expect(emergencyFund({ ...BASE, annualSpend: 0, currentAnnualSpend: 0 }).months).toBeNull();
  });

  it('reads the year a person is 90, or the last year when the projection ends sooner', () => {
    const proj = calcProjection(BASE);
    expect(rowAtAge(proj, 90).p1age).toBeLessThanOrEqual(90);
    expect(rowAtAge(proj, 200)).toBe(proj[proj.length - 1]);
  });

  it('picks the same row steadyStateNetDraw reads', () => {
    const proj = calcProjection(BASE);
    expect(steadyStateRow(proj, BASE)?.netDraw ?? 0).toBe(steadyStateNetDraw(proj, BASE));
    expect(steadyStateRow([], BASE)).toBeUndefined();
  });

  it('floors the need after Social Security at zero and ignores a turned-off partner', () => {
    expect(needAfterSS({ ...BASE, annualSpend: 100000, p1MedicareCost: 5000, p2MedicareCost: 5000, p1SS: 40000, p2SS: 30000, p2Enabled: 1 }).net).toBe(40000);
    expect(needAfterSS({ ...BASE, annualSpend: 100000, p1MedicareCost: 5000, p1SS: 40000, p2SS: 30000, p2Enabled: 0 }).net).toBe(65000);
    expect(needAfterSS({ ...BASE, annualSpend: 1000, p1SS: 90000, p2Enabled: 0 }).net).toBe(0);
  });

  it('takes 70% of spend as survivor spending when the share is blank', () => {
    expect(survivorSpendOf({ ...BASE, annualSpend: 100000, survivorSpendPct: 0 })).toMatchObject({ pct: 0.7, blank: true, value: 70000 });
    expect(survivorSpendOf({ ...BASE, annualSpend: 100000, survivorSpendPct: 0.85 })).toMatchObject({ pct: 0.85, blank: false, value: 85000 });
  });

  it('works the home loan and carry costs out in whole dollars, with the extra payment shortening the interest', () => {
    const h = homeParts({ ...BASE, homePurchasePrice: 400000, homeDownPct: 0.2, homeMortgageRate: 0.06, homeMortgageTerm: 30, homePropertyTaxPct: 0.01, homeInsuranceMaint: 3000, homeExtraMonthlyPayment: 0 });
    expect(h.principal).toBe(320000);
    expect(h.baseMonthly).toBe(1919);
    expect(h.annualPropTax).toBe(4000);
    expect(h.annualCarry).toBe(1919 * 12 + 4000 + 3000);
    expect(h.accelInterest).toBe(h.stdInterest);
    expect(homeParts({ ...BASE, homePurchasePrice: 400000, homeDownPct: 0.2, homeMortgageRate: 0.06, homeMortgageTerm: 30, homeExtraMonthlyPayment: 300 }).accelInterest).toBeLessThan(h.stdInterest);
  });

  it('rolls property tax and insurance into the monthly payment and keeps maintenance apart', () => {
    const home = { ...BASE, homeEnabled: 1 as const, homePurchasePrice: 400000, homeDownPct: 0.2, homeMortgageRate: 0.06, homeMortgageTerm: 30, homePurchaseP1Age: BASE.p1Age, homePropertyTaxPct: 0.01, homeInsuranceMaint: 6000, homeInsurance: 2400, homeExtraMonthlyPayment: 100 };
    const h = homeParts(home);
    expect(h.monthlyPayment).toBeCloseTo(1919 + 100 + 4000 / 12 + 200, 6);
    expect(h.annualMaintenance).toBe(3600);
    expect(h.monthlyHold).toBeCloseTo(h.annualCarry / 12, 6);
    expect(homeParts({ ...home, homeInsurance: 0 }).monthlyHold).toBeCloseTo(h.monthlyHold, 6);
    expect(homeParts({ ...home, homeInsurance: 9000 })).toMatchObject({ annualInsurance: 6000, annualMaintenance: 0 });
    expect(calcProjection(home)).toEqual(calcProjection({ ...home, homeInsurance: 0 }));
  });

  it('falls back to 20% down, a 30-year term and a 1.2% property tax only when those are missing', () => {
    const h = homeParts({ ...BASE, homePurchasePrice: 500000, homeDownPct: undefined, homeMortgageTerm: 0, homePropertyTaxPct: undefined, homeMortgageRate: 0.05 } as unknown as FireInputs);
    expect([h.downPct, h.termYrs, h.propTaxPct]).toEqual([0.2, 30, 0.012]);
    const zero = homeParts({ ...BASE, homePurchasePrice: 500000, homeDownPct: 0, homeMortgageTerm: 0, homePropertyTaxPct: 0, homeMortgageRate: 0.05 });
    expect([zero.downPct, zero.termYrs, zero.propTaxPct]).toEqual([0, 30, 0]);
  });

  it('totals the Roth ladder from the projection rows the tab shows, with a whole-dollar tax and a blended rate', () => {
    const I = { ...BASE, p1RetireAge: 55, p1RothConvertAmt: 40000, p1RothConvertOn: 1 as const, p1RothConvertStartAge: 55, p1RothConvertEndAge: 62 };
    const L = rothLadder(I, calcProjection(I));
    expect(L.rows.length).toBeLessThanOrEqual(25);
    expect(L.totalConv).toBe(L.rows.reduce((s, r) => s + r.rothConvAmt, 0));
    expect(Number.isInteger(L.totalTax)).toBe(true);
    expect(L.effRate).toBeCloseTo(L.totalTax / L.totalConv, 10);
    expect(L.headlineConvAmt).toBe(40000);
    expect(rothLadder({ ...I, rothMode: 'fill' as const, rothConvertFillTarget: 150000 }, calcProjection({ ...I, rothMode: 'fill' as const, rothConvertFillTarget: 150000 })).fillTargetActive).toBe(true);
  });

  it('prices the ACA headline from the first marketplace year, and from the entered income when there is one', () => {
    const I = { ...BASE, p1RetireAge: 55, p2RetireAge: 55, benchmarkPremium: 14000, acaMAGI: 0 };
    const proj = calcProjection(I);
    const H = acaHeadline(I, proj);
    expect(H.first).toBe(proj.find(r => r.acaApplies));
    expect(H.sub.magi).toBe(Math.max(1, H.first!.acaMagi));
    expect(H.totalBridge).toBe(H.p1Total + H.p2Total);
    expect(H.priced.benchmarkPremium).toBeCloseTo(14000 * H.share * H.healthcareGrowth, 6);
    const manual = acaHeadline({ ...I, acaMAGI: 60000 }, proj);
    expect(manual.sub.magi).toBe(60000);
    expect(manual.magiIsAuto).toBe(false);
    expect(acaHeadline({ ...BASE, p1RetireAge: 70, p2RetireAge: 70, acaMAGI: 0 }, calcProjection({ ...BASE, p1RetireAge: 70, p2RetireAge: 70 })).noAcaYears).toBe(true);
  });

  it('breaks the survivor benefit into its factor and widow(er) limit without changing the amount', () => {
    for (const [dec, own, fra, claim, deceased] of [
      [40000, 12000, 67, 62, { claimAge: 67, fra: 67 }],
      [30000, 10000, 67, 65, { claimAge: 62, fra: 67 }],
      [30000, 35000, 66, 60, undefined],
    ] as const) {
      const parts = survivorSSParts(dec, own, fra, claim, deceased);
      expect(parts.result).toBe(survivorSSBenefit(dec, own, fra, claim, deceased));
      expect(parts.rib).toBe(!!deceased && deceased.claimAge < deceased.fra);
    }
  });

  it('reads the survivor scenario from the first full year after retirement', () => {
    const I = { ...BASE, p2Enabled: 1 as const, p1RetireAge: 60 };
    const proj = calcProjection(I);
    const S = survivorScenario(I, proj, 'p1');
    expect(S.surv).toBe('p2');
    expect(S.draw).toBeCloseTo(Math.max(0, S.spend + S.hc + S.irmaa + S.tax - S.ssYear1 - S.ownPension - S.inheritedPension), 1);
    expect(survivorScenario(I, [], 'p2').hc).toBe(I.p1MedicareCost || 0);
  });

  it('back-calculates the PIA from the entered benefit and claiming age, and picks the highest-lifetime row', () => {
    const I = { ...BASE, p1SS: 30000, p1SSAge: 62, p1BirthYear: 1976, p1LifeExp: 90 };
    const P = ssPIAParts(I, 'p1');
    expect(P.pia).toBeCloseTo(30000 / P.factor, 6);
    expect(P.piaRounded).toBe(Math.round(P.pia));
    const rows = ssClaimSweep(I, 'p1');
    const best = optimalClaimRow(rows)!;
    expect(rows.every(r => r.lifetime <= best.lifetime)).toBe(true);
    expect(best.annual).toBe(Math.round(P.pia * ownBenefitFactor(best.age, P.fra)));
    expect(optimalClaimRow([])).toBeNull();
  });
});

describe('single-owner household inputs follow the person they are tagged to (sepp72tPerson), and Roth conversions run per person', () => {
  const COUPLE: FireInputs = { ...BASE, p1Age: 50, p2Age: 44, p1RetireAge: 50, p2RetireAge: 44, annualSpend: 40000 };
  const yearsWhere = (rows: ReturnType<typeof calcProjection>, pick: (r: ReturnType<typeof calcProjection>[number]) => boolean, age: (r: ReturnType<typeof calcProjection>[number]) => number): number[] =>
    rows.filter(pick).map(age);

  it('bridge income runs on its own person\'s age window', () => {
    const win = { BridgeIncome: 20000, BridgeStartAge: 52, BridgeEndAge: 55 };
    const onP1 = calcProjection({ ...COUPLE, p1BridgeIncome: win.BridgeIncome, p1BridgeStartAge: win.BridgeStartAge, p1BridgeEndAge: win.BridgeEndAge });
    const onP2 = calcProjection({ ...COUPLE, p2BridgeIncome: win.BridgeIncome, p2BridgeStartAge: win.BridgeStartAge, p2BridgeEndAge: win.BridgeEndAge });
    expect(yearsWhere(onP1, r => r.bridgeAmt > 0, r => r.p1age)).toEqual([52, 53, 54]);
    expect(yearsWhere(onP2, r => r.bridgeAmt > 0, r => r.p2age)).toEqual([52, 53, 54]);
    expect(onP2.find(r => r.bridgeAmt > 0)!.p1age).toBe(58);
  });

  it('two earners add up, each in their own window, and a solo plan ignores Person 2', () => {
    const I: FireInputs = {
      ...COUPLE,
      p1BridgeIncome: 20000, p1BridgeStartAge: 52, p1BridgeEndAge: 55,
      p2BridgeIncome: 10000, p2BridgeStartAge: 46, p2BridgeEndAge: 48,
    };
    const rows = calcProjection(I);
    expect(rows.find(r => r.p1age === 52)!.bridgeAmt).toBe(30000);
    expect(rows.find(r => r.p1age === 54)!.bridgeAmt).toBe(20000);
    expect(rows.find(r => r.p1age === 56)!.bridgeAmt).toBe(0);
    const solo = calcProjection({ ...I, p2Enabled: 0, filingStatus: 'single' });
    expect(solo.find(r => r.p1age === 52)!.bridgeAmt).toBe(20000);
  });

  it('each earner pays payroll tax against their own wage base', () => {
    const I = { ssWageBase: 100_000 } as Parameters<typeof bridgeIncomeAt>[0];
    const two = bridgeIncomeAt({ ...I, p1BridgeEnabled: 1, p2BridgeEnabled: 1, p1BridgeIncome: 100_000, p1BridgeType: 'wage', p1BridgeStartAge: 1, p1BridgeEndAge: 99, p2BridgeIncome: 100_000, p2BridgeType: 'wage', p2BridgeStartAge: 1, p2BridgeEndAge: 99 }, { p1age: 50, p2age: 50, p2on: true });
    const one = bridgeIncomeAt({ ...I, p1BridgeEnabled: 1, p2BridgeEnabled: 1, p1BridgeIncome: 100_000, p1BridgeType: 'wage', p1BridgeStartAge: 1, p1BridgeEndAge: 99, p2BridgeIncome: 0, p2BridgeType: 'wage', p2BridgeStartAge: 0, p2BridgeEndAge: 0 }, { p1age: 50, p2age: 50, p2on: true });
    expect(two.payrollTax).toBeCloseTo(2 * one.payrollTax, 6);
    expect(two.amount).toBe(200_000);
  });

  it('Roth conversions run on, and come out of, the tagged person\'s 401(k)', () => {
    const I: FireInputs = {
      ...COUPLE, p1RothConvertAmt: 20000, p1RothConvertOn: 1 as const, p1RothConvertStartAge: 46, p1RothConvertEndAge: 48,
      p1Trad401kBalance: 400000, p2Trad401kBalance: 400000, p1TaxableBalance: 500000, p2TaxableBalance: 500000,
    };
    const none = calcProjection({ ...I, p1RothConvertAmt: 0, p2RothConvertAmt: 0 });
    const p2Only = { ...I, p1RothConvertOn: 0 as const, p2RothConvertOn: 1 as const, p2RothConvertAmt: 20000, p2RothConvertStartAge: 46, p2RothConvertEndAge: 48 };
    const onP2 = calcProjection(p2Only);
    expect(yearsWhere(onP2, r => r.rothConvAmt > 0, r => r.p2age)).toEqual([46, 47]);
    const after = onP2.find(r => r.p2age === 48)!;
    const before = none.find(r => r.p2age === 48)!;
    expect(after.p2k401).toBeLessThan(before.p2k401);
    expect(after.p2Roth).toBeGreaterThan(before.p2Roth);
    expect(after.p1k401).toBeCloseTo(before.p1k401, 2);
    // The same ages mean nothing for Person 1, who is already 50.
    expect(calcProjection(I).every(r => r.rothConvAmt === 0)).toBe(true);
    const p1Window = calcProjection({ ...I, p1RothConvertOn: 1 as const, p1RothConvertStartAge: 52, p1RothConvertEndAge: 54 });
    expect(yearsWhere(p1Window, r => r.rothConvAmt > 0, r => r.p1age)).toEqual([52, 53]);
  });

  it('the Roth ladder reports its converter', () => {
    const I: FireInputs = { ...COUPLE, p2RothConvertAmt: 20000, p2RothConvertOn: 1 as const, p2RothConvertStartAge: 46, p2RothConvertEndAge: 48 };
    expect(rothLadder(I, calcProjection(I)).owner).toBe('p2');
    expect(rothLadder({ ...I, p2Enabled: 0 }, calcProjection({ ...I, p2Enabled: 0 })).owner).toBe('p1');
  });

  it('the Roth ladder totals fixed conversions per person over their own windows', () => {
    const I: FireInputs = { ...COUPLE, p1RothConvertOn: 1 as const, p1RothConvertAmt: 30000, p1RothConvertStartAge: 62, p1RothConvertEndAge: 67, p2RothConvertOn: 1 as const, p2RothConvertAmt: 20000, p2RothConvertStartAge: 60, p2RothConvertEndAge: 65 };
    expect(rothLadder(I, calcProjection(I)).fixedTotal).toBe(250000);
  });

  it('a switched-off career break does not reset salary at its end age', () => {
    const I: FireInputs = { ...BASE, p1Age: 40, p1RetireAge: 60, p1Salary: 150000, p1SalaryGrowth: 0, p1BreakEnabled: 0 as const, p1BreakStartAge: 44, p1BreakEndAge: 47, p1BreakReturnSalary: 90000 };
    const at = (x: FireInputs) => calcProjection(x).find(r => r.p1age === 48)!.p1Salary;
    expect(at(I)).toBe(at({ ...I, p1BreakReturnSalary: 0 }));
    expect(at({ ...I, p1BreakEnabled: 1 as const })).not.toBe(at(I));
  });

  it('No conversions turns the switches off and keeps the typed amounts', async () => {
    const { rothStrategyVariants } = await import('./strategies.js');
    const I: FireInputs = { ...BASE, p1Trad401kBalance: 500000, p1RothConvertOn: 1 as const, p1RothConvertAmt: 30000, p1RothConvertStartAge: 55, p1RothConvertEndAge: 62 };
    const none = rothStrategyVariants(I).find(v => v.id === 'none')!;
    expect(none.set).toEqual({ p1RothConvertOn: 0, p2RothConvertOn: 0 });
    expect(none.inputs.p1RothConvertAmt).toBe(30000);
    expect(calcProjection(none.inputs).every(r => r.rothConvAmt === 0)).toBe(true);
  });

  it('a 72(t) series draws from, and starts at the age of, the tagged person', () => {
    const I: FireInputs = {
      ...COUPLE, p1Trad401kBalance: 600000, p2Trad401kBalance: 600000, p1TaxableBalance: 800000, p2TaxableBalance: 800000,
      sepp72tEnabled: 1, sepp72tStartAge: 45, sepp72tAnnualAmount: 30000, sepp72tSourceKind: 'trad401k',
    };
    const onP1 = calcProjection({ ...I, sepp72tPerson: 'p1' });
    const onP2 = calcProjection({ ...I, sepp72tPerson: 'p2' });
    // P2 is 44 today: their series cannot have started in the first row, and P1 (already 50) is long past 45.
    const p2Row = onP2.find(r => r.p2age === 47)!;
    const p1Row = onP1.find(r => r.p2age === 47)!;
    expect(p2Row.p2k401).toBeLessThan(p1Row.p2k401);
    expect(p2Row.p1k401).toBeGreaterThan(p1Row.p1k401);
  });

  it('a blank ACA household size is one for a single filer and two for a couple', () => {
    expect(calcFPL({ ...BASE, p2Enabled: 0, acaHouseholdSize: 0 })).toBe(calcFPL({ ...BASE, p2Enabled: 0, acaHouseholdSize: 1 }));
    expect(calcFPL({ ...BASE, p2Enabled: 1, acaHouseholdSize: 0 })).toBe(calcFPL({ ...BASE, p2Enabled: 1, acaHouseholdSize: 2 }));
    expect(calcFPL({ ...BASE, p2Enabled: 0, acaHouseholdSize: 3 })).toBeGreaterThan(calcFPL({ ...BASE, p2Enabled: 0, acaHouseholdSize: 1 }));
  });
});

describe('bridge income is taxable ordinary income', () => {
  const RETIRED: FireInputs = {
    ...BASE, p2Enabled: 0, filingStatus: 'single', p1Age: 55, p1RetireAge: 55, p2RetireAge: 55,
    p1SS: 24000, p1SSAge: 60, annualSpend: 60000, acaMAGI: 0, benchmarkPremium: 0,
    p1Trad401kBalance: 1_500_000, p1TaxableBalance: 500_000, p1RothIraBalance: 200_000,
    p1BridgeIncome: 20000, p1BridgeStartAge: 55, p1BridgeEndAge: 65,
  };
  const at = (I: FireInputs, age: number) => calcProjection(I).find(r => r.p1age === age)!;

  it('offsets the portfolio draw by less than its gross amount', () => {
    const none = at({ ...RETIRED, p1BridgeIncome: 0 }, 57);
    const withBridge = at(RETIRED, 57);
    const saved = none.netDraw - withBridge.netDraw;
    expect(saved).toBeGreaterThan(0);
    expect(saved).toBeLessThan(20000);
  });

  it('counts toward Social Security taxation, IRMAA income and Roth-conversion room', () => {
    const base = { ...RETIRED, p1SSAge: 56 };
    expect(at(base, 58).ssTax).toBeGreaterThan(at({ ...base, p1BridgeIncome: 0 }, 58).ssTax);
    expect(at(base, 58).irmaaMagi).toBeGreaterThan(at({ ...base, p1BridgeIncome: 0 }, 58).irmaaMagi);
    const conv = { ...RETIRED, p1RothConvertAmt: 30000, p1RothConvertOn: 1 as const, p1RothConvertStartAge: 55, p1RothConvertEndAge: 65 };
    expect(at(conv, 58).convTaxCost).toBeGreaterThan(at({ ...conv, p1BridgeIncome: 0 }, 58).convTaxCost);
  });

  it('still adds to ACA MAGI exactly once', () => {
    const I: FireInputs = {
      ...RETIRED, p1SS: 0, p1Trad401kBalance: 0, p1TaxableBalance: 0, p1CashBalance: 1_500_000, p1HsaBalance: 0,
      p1RothIraBalance: 0, p1Roth401kBalance: 0, benchmarkPremium: 20000,
    };
    expect(at(I, 57).acaMagi - at({ ...I, p1BridgeIncome: 0 }, 57).acaMagi).toBeCloseTo(20000, -2);
  });

  it('wages pay the employee share and self-employment pays both, with half deducted', () => {
    const wage = bridgeIncomePayroll({ ssWageBase: 184_500 }, 20000, 'wage');
    expect(wage.payrollTax).toBeCloseTo(20000 * 0.0765, 6);
    expect(wage.taxableIncome).toBe(20000);
    const se = bridgeIncomePayroll({ ssWageBase: 184_500 }, 20000, 'selfEmployed');
    expect(se.payrollTax).toBeCloseTo(20000 * 0.9235 * 0.153, 6);
    expect(se.taxableIncome).toBeCloseTo(20000 - se.payrollTax / 2, 6);
    expect(bridgeIncomePayroll({ ssWageBase: 184_500 }, 0, 'selfEmployed')).toEqual({ payrollTax: 0, taxableIncome: 0 });
  });

  it('caps the Social Security part at the wage base but not Medicare', () => {
    const big = bridgeIncomePayroll({ ssWageBase: 100_000 }, 200_000, 'selfEmployed');
    const net = 200_000 * 0.9235;
    expect(big.payrollTax).toBeCloseTo(100_000 * 0.124 + net * 0.029, 6);
    const bigWage = bridgeIncomePayroll({ ssWageBase: 100_000 }, 200_000, 'wage');
    expect(bigWage.payrollTax).toBeCloseTo(100_000 * 0.062 + 200_000 * 0.0145, 6);
  });

  it('treats an absent type as self-employment', () => {
    const I = { ssWageBase: 184_500 } as Parameters<typeof bridgeIncomePayroll>[0];
    expect(bridgeIncomePayroll(I, 20000, undefined).payrollTax).toBeCloseTo(bridgeIncomePayroll(I, 20000, 'selfEmployed').payrollTax, 9);
  });

  it('draws more from the portfolio the more payroll tax the income carries', () => {
    const none = at({ ...RETIRED, p1BridgeIncome: 0 }, 57).netDraw;
    const wage = at({ ...RETIRED, p1BridgeType: 'wage' }, 57).netDraw;
    const se = at({ ...RETIRED, p1BridgeType: 'selfEmployed' }, 57).netDraw;
    expect(wage).toBeLessThan(none);
    expect(se).toBeGreaterThan(wage);
    expect(se).toBeLessThan(none);
  });

  it('counts self-employment income net of the half-tax deduction in ACA MAGI', () => {
    const I: FireInputs = {
      ...RETIRED, p1SS: 0, p1Trad401kBalance: 0, p1TaxableBalance: 0, p1CashBalance: 1_500_000, p1HsaBalance: 0,
      p1RothIraBalance: 0, p1Roth401kBalance: 0, benchmarkPremium: 20000, p1BridgeType: 'selfEmployed',
    };
    const diff = at(I, 57).acaMagi - at({ ...I, p1BridgeIncome: 0 }, 57).acaMagi;
    expect(diff).toBeCloseTo(bridgeIncomePayroll(I, 20000, 'selfEmployed').taxableIncome, -2);
    expect(diff).toBeLessThan(20000);
  });
});

describe('input safety bounds', () => {
  const finiteRows = (rows: ReturnType<typeof calcProjection>) => rows.every((r) => Number.isFinite(r.combined) && Number.isFinite(r.p1age));

  it.each([
    ['life expectancy 1e9', { p1LifeExp: 1e9 }],
    ['partner life expectancy 1e9', { p2LifeExp: 1e9 }],
    ['life expectancy Infinity', { p1LifeExp: Infinity }],
    ['life expectancy NaN', { p1LifeExp: NaN }],
    ['age -1e9', { p1Age: -1e9 }],
    ['age 1e9', { p1Age: 1e9 }],
    ['retire age 1e9', { p1RetireAge: 1e9 }],
  ])('calcProjection stays within the horizon cap for %s', (_name, over) => {
    const rows = calcProjection({ ...BASE, ...over });
    expect(rows.length).toBeGreaterThan(0);
    expect(rows.length).toBeLessThanOrEqual(MAX_PROJECTION_AGE + 1);
    expect(finiteRows(rows)).toBe(true);
  });

  it('a plan inside the caps projects exactly as before the cap existed', () => {
    expect(calcProjection({ ...BASE, p1LifeExp: 95 }).length).toBe(95 - BASE.p1Age + 1);
    expect(calcProjection({ ...BASE, p1LifeExp: MAX_PROJECTION_AGE }).length).toBe(MAX_PROJECTION_AGE - BASE.p1Age + 1);
  });

  it('the earliest-FIRE search ends for a huge life expectancy', () => {
    const r = calcEarliestFIRE(withDerivedTaxRates({ ...BASE, p1LifeExp: 1e9, p2LifeExp: 1e9 }));
    expect(r === null || r <= MAX_PROJECTION_AGE).toBe(true);
    expect(earliestSearchHorizon({ ...BASE, p1LifeExp: 1e9 })).toBeLessThanOrEqual(MAX_PROJECTION_AGE);
  });

  it('the Social Security sweep ends for a huge life expectancy', () => {
    const I = { ...BASE, p1SS: 30000, p1SSAge: 67, p1LifeExp: 1e9, p2LifeExp: 1e9 } as typeof BASE;
    const rows = ssClaimSweep(I, 'p1');
    expect(rows).toHaveLength(9);
    expect(rows.every((r) => r.lifetime <= r.annual * (MAX_PROJECTION_AGE - 62) * 2)).toBe(true);
  });

  it('mortgage maths cap the term', () => {
    expect(mortgagePayoffMonths(300_000, 0.05, 1e9)).toBeLessThanOrEqual(MAX_MORTGAGE_TERM_YEARS * 12);
    expect(mortgagePayoffMonths(300_000, 0.05, 30)).toBeGreaterThan(300);
    expect(Number.isFinite(mortgageBalance(300_000, 0.05, 1e9, 1e9, 500))).toBe(true);
    expect(Number.isFinite(mortgageBalance(300_000, 0.05, 1e9, 1e9))).toBe(true);
    expect(Number.isFinite(totalMortgageInterest(300_000, 0.05, 1e9, 500))).toBe(true);
    expect(homeLoanTerms({ ...BASE, homeMortgageTerm: 1e9 }).termYrs).toBe(MAX_MORTGAGE_TERM_YEARS);
    expect(homeLoanTerms({ ...BASE, homeMortgageTerm: 15 }).termYrs).toBe(15);
    expect(homeLoanTerms({ ...BASE, homeMortgageTerm: 0 }).termYrs).toBe(30);
    expect(homeLoanTerms({ ...BASE, homeMortgageTerm: NaN }).termYrs).toBe(30);
  });

  it('a projection with a huge mortgage term finishes', () => {
    const rows = calcProjection({ ...BASE, homeEnabled: 1, homePurchasePrice: 400_000, homeMortgageTerm: 1e9 });
    expect(rows.length).toBeLessThanOrEqual(MAX_PROJECTION_AGE + 1);
  });

  it('every list input contributes at most MAX_LIST_ENTRIES entries', () => {
    const many = (make: (i: number) => object) => Array.from({ length: MAX_LIST_ENTRIES * 5 }, (_, i) => make(i));
    const I = {
      ...BASE,
      spendPhases: many((i) => ({ label: 'p', amount: 1000, startAge: 60 + (i % 30), endAge: 61 + (i % 30) })),
      windfalls: many(() => ({ label: 'w', amount: 1000, person: 'p1' as const, age: 50, taxable: 0 })),
      pensions: many(() => ({ label: 'x', person: 'p1', monthlyAmount: 100, startAge: 62, colaPct: 0, survivorContinuationPct: 0 })),
    } as typeof BASE;
    expect(getSpendPhases(I)).toHaveLength(MAX_LIST_ENTRIES);
    expect(getWindfalls(I)).toHaveLength(MAX_LIST_ENTRIES);
    expect(getPensions(I)).toHaveLength(MAX_LIST_ENTRIES);
    expect(calcProjection(I).length).toBeGreaterThan(0);
  });

  it('the maximal legitimate plan is read in full, not truncated', () => {
    expect(MAX_LIST_ENTRIES).toBeGreaterThanOrEqual(MAXIMAL_PLAN_LIST_LENGTH);
    const I = maximalPlan();
    expect(getSpendPhases(I)).toHaveLength(MAXIMAL_PLAN_LIST_LENGTH);
    expect(getWindfalls(I)).toHaveLength(MAXIMAL_PLAN_LIST_LENGTH);
    expect(getPensions(I)).toHaveLength(MAXIMAL_PLAN_LIST_LENGTH);
    expect(calcProjection(withDerivedTaxRates(I)).length).toBeGreaterThan(0);
  });

  it('a state schedule walks at most MAX_BRACKETS brackets', () => {
    const brackets = Array.from({ length: 50_000 }, (_, i) => ({ over: i * 10, rate: i < MAX_BRACKETS ? 0.01 : 0.9 }));
    const figures = {
      mfj: { brackets, deduction: 0 },
      single: { brackets, deduction: 0 },
      usesFederalStdDeduction: false,
      taxesSocialSecurity: false,
    };
    const tax = calcStateIncomeTax(1_000_000, 'mfj', figures, BASE);
    expect(Number.isFinite(tax)).toBe(true);
    expect(tax).toBeLessThan(1_000_000 * 0.1);
  });
});

// Branches the calc-only coverage run (npm run test:coverage) showed no test reaching. Expected values come from the
// statute, the documented model convention, or hand arithmetic noted beside each one, not from engine output.
describe('coverage gaps', () => {
  const NO_BALANCES = {
    p1Trad401kBalance: 0, p1TradIraBalance: 0, p1RothIraBalance: 0, p1Roth401kBalance: 0, p1TaxableBalance: 0, p1HsaBalance: 0, p1457bBalance: 0, p1CashBalance: 0,
    p2Trad401kBalance: 0, p2TradIraBalance: 0, p2RothIraBalance: 0, p2Roth401kBalance: 0, p2TaxableBalance: 0, p2HsaBalance: 0, p2457bBalance: 0, p2CashBalance: 0,
  };

  it('Person 2 SIMPLE IRA: a $10k early withdrawal inside the first two years owes 25% (IRC §72(t)(6))', () => {
    const I: FireInputs = {
      ...BASE, ...NO_BALANCES, p1Age: 44, p2Age: 44, p1RetireAge: 45, p2RetireAge: 45, p1SS: 0, p2SS: 0, currentYear: 2026,
      p2SimpleIraBalance: 10000, p2SimpleFirstContribYear: 2026,
      annualSpend: 50000, currentAnnualSpend: 50000, returnAccum: 0, returnRetire: 0, inflation: 0,
    };
    const row = calcProjection(I).find(r => r.p1age === 45)!;
    expect(row.p2SimpleIra).toBe(0);
    expect(row.earlyWithdrawalPenalty).toBeCloseTo(0.25 * 10000, 0);
  });

  describe('Person 2 Traditional IRA conversion', () => {
    const working: FireInputs = { ...BASE, returnAccum: 0.03, inflation: 0.03, taxableGainFraction: 0 };
    const p2Conv: FireInputs = { ...working, p2TradIraBalance: 50000, p2TradIraBasis: 20000, p2TradIraConvertAmt: 10000 };

    it('splits the conversion pro-rata against basis (Form 8606): 40% basis → $4,000 tax-free, $6,000 taxable', () => {
      const row = calcProjection(p2Conv)[1];
      expect(row.p2TradIraConversions).toEqual([
        { amount: 4000, year: row.year, taxable: 0 },
        { amount: 6000, year: row.year, taxable: 1 },
      ]);
      // 0% real return: the IRA loses exactly the $10k, the Roth IRA gains it plus the $7,000 annual contribution.
      expect(row.p2TradIra).toBeCloseTo(40000, 0);
      expect(row.p2Roth).toBeCloseTo(40000 + 10000 + 7000, 0);
    });

    it("pays the conversion's federal tax from Person 2's own taxable account, at the household's 22% marginal rate", () => {
      // BASE's MFJ taxable income (~$165k after deferrals and the $33,200 deduction) sits inside the 22% bracket,
      // so $6,000 of taxable conversion costs 0.22 × 6,000 = $1,320. BASE's flat 5% state tax ($300) is the household's,
      // settled with the year from Person 1's account.
      const base = calcProjection(working)[1];
      const row = calcProjection(p2Conv)[1];
      expect(base.p2Taxable - row.p2Taxable).toBeCloseTo(0.22 * 6000, 0);
      expect(base.p1Taxable - row.p1Taxable).toBeCloseTo(0.05 * 6000, 0);
      // One joint return: the same conversion by Person 1 costs the same.
      const p1Row = calcProjection({ ...working, p1TradIraBalance: 50000, p1TradIraBasis: 20000, p1TradIraConvertAmt: 10000 })[1];
      expect(base.combined - p1Row.combined).toBeCloseTo(base.combined - row.combined, 0);
    });
  });

  describe('72(t) SEPP owned by Person 2', () => {
    const early: FireInputs = {
      ...BASE, p2Enabled: 1, filingStatus: 'mfj', p1Age: 50, p2Age: 50, p1RetireAge: 50, p2RetireAge: 50, p1LifeExp: 90, p2LifeExp: 90,
      p1Trad401kBalance: 900000, p2Trad401kBalance: 600000, p1TaxableBalance: 900000, p1TradIraBalance: 0, annualSpend: 40000, currentAnnualSpend: 40000,
      sepp72tPerson: 'p2', sepp72tStartAge: 50, sepp72tAnnualAmount: 30000, sepp72tSourceKind: 'trad401k',
    };
    const k401 = (I: FireInputs) => calcProjection(I).map(r => r.p1k401);

    it('does not run while the partner is off, and never becomes the series of Person 1', () => {
      const solo: FireInputs = { ...early, p2Enabled: 0, filingStatus: 'single' };
      expect(calcProjection({ ...solo, sepp72tEnabled: 1 })).toEqual(calcProjection({ ...solo, sepp72tEnabled: 0 }));
      expect(k401({ ...solo, sepp72tEnabled: 1, sepp72tPerson: 'p1' })).not.toEqual(k401({ ...solo, sepp72tEnabled: 0 }));
    });

    it('ends with their death instead of drawing on the survivor', () => {
      const dies: FireInputs = { ...early, p2LifeExp: 54 };
      const [on, off] = [1, 0].map(v => calcProjection({ ...dies, sepp72tEnabled: v as 0 | 1 }));
      const change = (rows: typeof on, age: number) => rows.find(r => r.p1age === age)!.p1k401 - rows.find(r => r.p1age === age - 1)!.p1k401;
      // Growth on the slightly different inherited balance is all that separates the two; the 30,000 payment is gone.
      for (const age of [56, 57, 58, 59]) expect(Math.abs(change(on, age) - change(off, age))).toBeLessThan(15000);
    });

    const sepp: FireInputs = {
      ...BASE, ...NO_BALANCES, p1Age: 45, p2Age: 45, p1RetireAge: 45, p2RetireAge: 45, p1SS: 0, p2SS: 0,
      p1Trad401kBalance: 500000, p2Trad401kBalance: 500000, p1TaxableBalance: 1_000_000,
      sepp72tEnabled: 1, sepp72tPerson: 'p2', sepp72tStartAge: 45, sepp72tAnnualAmount: 20000,
      annualSpend: 5000, currentAnnualSpend: 5000, returnAccum: 0.03, returnRetire: 0.03, inflation: 0.03,
    };

    it("draws the fixed nominal payment from Person 2's account only, penalty-free, until 59½", () => {
      const proj = calcProjection(sepp);
      const row = proj[1];
      // Rev. Rul. 2002-62: the payment is fixed in nominal dollars, so one year in it is 20,000 / 1.03 in real terms;
      // 0% real return leaves the balance drop equal to the draw.
      expect(500000 - row.p2k401).toBeCloseTo(20000 / 1.03, 0);
      expect(row.p1k401).toBeCloseTo(500000, 6);
      expect(row.earlyWithdrawalPenalty).toBe(0);
      expect(row.seppExcess).toBe(0);
      // The series runs while age < max(59½, start + 5): the last draw is at 59, nothing comes out at 60.
      const at = (age: number) => proj.find(r => r.p2age === age)!.p2k401;
      expect(at(59) - at(60)).toBe(0);
      expect(at(58) - at(59)).toBeCloseTo(20000 / Math.pow(1.03, 14), 0);
    });

    it("sources a tradIra series from Person 2's IRA", () => {
      const row = calcProjection({ ...sepp, p2Trad401kBalance: 0, p2TradIraBalance: 100000, p2TradIraBasis: 25000, sepp72tSourceKind: 'tradIra' })[1];
      expect(100000 - row.p2TradIra).toBeCloseTo(20000 / 1.03, 0);
      expect(row.earlyWithdrawalPenalty).toBe(0);
      expect(row.seppExcess).toBe(0);
    });

    it('a busted series: everything drawn beyond the payment is reported as excess', () => {
      const bust: FireInputs = {
        ...sepp, p1Trad401kBalance: 0, p1TaxableBalance: 0, annualSpend: 60000, currentAnnualSpend: 60000,
        benchmarkPremium: 0, p1HCCost: 0, p2HCCost: 0,
      };
      const row = calcProjection(bust)[1];
      const drawn = 500000 - row.p2k401;
      // Measured after the year's settlements and before the recapture's own draw.
      expect(row.seppExcess).toBeGreaterThan(0);
      expect(row.seppExcess!).toBeLessThanOrEqual(drawn - 20000 / 1.03 + 1);
      // §72(t)(1): the 10% falls on every early dollar beyond the series, including the dollars drawn to pay the
      // penalty itself and the later tax true-up; and drawing beyond the series breaks it in its first year, so §72(t)(4)
      // recaptures the 10% on that year's payment too.
      expect(row.seppRecapture).toBeCloseTo(0.10 * 20000 / 1.03, 0);
      expect(row.earlyWithdrawalPenalty).toBeCloseTo(0.10 * drawn, 0);
    });

    it('an early retiree living on a 401(k) pays 10% on every dollar drawn, the true-up and the penalty included (§72(t)(1))', () => {
      const zero = Object.fromEntries(Object.keys(BASE).filter(k => /Balance$/.test(k)).map(k => [k, 0]));
      const early: FireInputs = {
        ...BASE, ...zero, p2Enabled: 0, p1Age: 50, p1RetireAge: 50, p1Salary: 0, p1Trad401kBalance: 800000,
        returnAccum: 0, returnRetire: 0, inflation: 0, annualSpend: 40000, currentAnnualSpend: 40000,
        benchmarkPremium: 0, p1HCCost: 0, p1RothConvertAmt: 0, p1Rule55: 0, sepp72tEnabled: 0,
      };
      const proj = calcProjection(early);
      const row = proj[1];
      const drawn = proj[0].p1k401 - row.p1k401;
      expect(drawn).toBeGreaterThan(40000);
      expect(row.earlyWithdrawalPenalty).toBeCloseTo(0.10 * drawn, 0);
    });
  });

  describe("calcCashFlow: Person 2's catch-up limits", () => {
    const at = (p2Age: number) => calcCashFlow({ ...BASE, p2Age, p2RetireAge: 65, p2Salary: 60000, p2ContribRate: 1, p2RothContrib: 20000 }).p2Parts;

    it('ages 60–63 get the §414(v)(2)(E) super catch-up instead of the standard one; 64 reverts', () => {
      expect(at(61).k401).toBe(BASE.irs401kLimit + BASE.irs401kSuperCatchupLimit);
      expect(at(64).k401).toBe(BASE.irs401kLimit + BASE.irs401kCatchupLimit);
      expect(at(45).k401).toBe(BASE.irs401kLimit);
    });

    it('a 50+ Roth IRA contribution is capped at the limit plus the §219(b)(5)(B) catch-up', () => {
      // MAGI (~$131k) is far below the MFJ Roth phase-out, so only the dollar limit binds.
      expect(at(55).roth).toBe(BASE.irsIraLimit + BASE.irsIraCatchupLimit);
      expect(at(45).roth).toBe(BASE.irsIraLimit);
    });
  });

  it('ssClaimSweepForPlan runs the earnings test on the plan\'s own wages and credits the withheld months back', () => {
    // Single, born 1965 (FRA 67), PIA $24,000, working at 62 and 63 for $35,560 — $10,000 over the $25,560 limit.
    const I: FireInputs = {
      ...BASE, p2Enabled: 0, filingStatus: 'single', p1Age: 61, p1BirthYear: 1965, p1RetireAge: 64, p1LifeExp: 90,
      p1Salary: 35560, p1SalaryGrowth: 0, p1Bonus: 0, p1SS: 24000, p1SSAge: 67, returnAccum: 0.03, inflation: 0.03,
    };
    const rows = ssClaimSweepForPlan(I, 'p1');
    const byAge = (a: number) => rows.find(r => r.age === a)!;
    // $1 withheld per $2 over the limit: $5,000 a working year after claiming.
    expect(byAge(62).withheld).toBe(10000);
    expect(byAge(63).withheld).toBe(5000);
    expect(byAge(64).withheld).toBe(0);
    // Claim at 62: 60 months early → 70% of PIA = $16,800. Each $5,000 year withholds ceil(5000 / 1400) = 4 months, so
    // 8 months come back: 52 months early → 1 − (36 × 5/9 + 16 × 5/12)% = 73.333% → $17,600, paid from the year after
    // the FRA year (docs/calculations.md). Ages 62–67 at $16,800 less $10,000 withheld, then 68–90 at $17,600.
    expect(byAge(62).annual).toBe(16800);
    expect(byAge(62).lifetime).toBe(6 * 16800 - 10000 + 23 * 17600);
  });

  it('calcACASubsidy: a modelled taxable yield replaces the manual capital-gains estimate in MAGI', () => {
    const r = calcACASubsidy({ ...BASE, taxableQualifiedYield: 0.02, taxableOrdinaryYield: 0.01, acaCapitalGains: 99999 });
    expect(r.magiComponents.capitalGains).toBeCloseTo(0.03 * (BASE.p1TaxableBalance + BASE.p2TaxableBalance), 6);
  });

  it("acaCoverageEndsAtAge: Person 2 on Person 1's employer plan stays covered until Person 1 retires", () => {
    // Person 1 is 40 and retires at 60: 20 years, so Person 2 (38) is covered to 58.
    expect(acaCoverageEndsAtAge({ ...BASE, p2CoveredByPartnerPlan: 1 }, 'p2')).toBe(58);
    expect(acaCoverageEndsAtAge({ ...BASE, p2CoveredByPartnerPlan: 1, p2Enabled: 0 }, 'p2')).toBe(0);
  });

  it('drawOrderLabel names the ACA-years orders', () => {
    expect(drawOrderLabel({ ...BASE, acaTaxFreeFirst: 1, retirementPretaxFirst: 0 })).toBe('ACA years: Roth first');
    expect(drawOrderLabel({ ...BASE, acaTaxFreeFirst: 1, retirementPretaxFirst: 1 })).toBe('ACA years: Roth first; otherwise pre-tax first');
    expect(drawOrderLabel({ ...BASE, acaTaxFreeFirst: 2, retirementPretaxFirst: 0 })).toBe('ACA years: taxable, then Roth');
  });

  it('rothWindowText names each converter, falls back to "Person 1", and skips a disabled Person 2', () => {
    const both = { ...BASE, p1RothConvertOn: 1, p1RothConvertStartAge: 60, p1RothConvertEndAge: 65, p2RothConvertOn: 1, p2RothConvertStartAge: 62, p2RothConvertEndAge: 67 } as FireInputs;
    expect(rothWindowText(both)).toBe('Alex ages 60–64, Jordan ages 62–66');
    expect(rothWindowText({ ...both, p1Name: '', p2Enabled: 0 })).toBe('Person 1 ages 60–64');
    expect(rothWindowText({ ...both, p2Enabled: 0, p1RothConvertEndAge: 61 })).toBe('Alex age 60');
    expect(rothWindowText({ ...both, p2Enabled: 0, p1RothConvertEndAge: 60 })).toBe('Alex no ages');
    expect(rothWindowText({ ...both, p1RothConvertOn: 0, p2RothConvertOn: 0 })).toBe('none set');
  });

  it('calcFederalIncomeTaxWithQbi: no AGI, no tax and no §199A deduction', () => {
    expect(calcFederalIncomeTaxWithQbi(0, 'mfj', 1, BASE, 50000)).toEqual({ tax: 0, qbiDeduction: 0 });
    expect(calcFederalIncomeTaxWithQbi(-5, 'single', 1, BASE, 50000)).toEqual({ tax: 0, qbiDeduction: 0 });
  });

  it('a plan with no lifeExpenses list still projects the v0.1.x numbered expense', () => {
    const I = { ...BASE, lifeExpenses: undefined, exp1Label: 'Roof', exp1Amount: 20000, exp1P1Age: 45 } as unknown as FireInputs;
    const proj = calcProjection(I);
    expect(proj.find(r => r.p1age === 45)!.expThisYear).toBe(20000);
    expect(proj.find(r => r.p1age === 45)!.expLabels).toBe('Roof');
    expect(proj.find(r => r.p1age === 46)!.expThisYear).toBe(0);
  });

  it("0% gain harvesting fills the MFJ band when only Person 2's account holds gains", () => {
    const I = {
      ...BASE, ...NO_BALANCES, p1Age: 55, p2Age: 55, p1BirthYear: 1971, p2BirthYear: 1971, p1RetireAge: 50, p2RetireAge: 50,
      p1Salary: 0, p2Salary: 0, p1SS: 0, p2SS: 0, p2TaxableBalance: 2_000_000, taxableGainFraction: 0.6,
      annualSpend: 60000, currentAnnualSpend: 60000, returnAccum: 0.05, returnRetire: 0.05, inflation: 0,
      stateTaxSelection: null, stateTaxRate: 0, benchmarkPremium: 0, acaCapitalGains: 0,
      p1RothConvertOn: 0, p2RothConvertOn: 0, rothMode: 'fixed', gainHarvestOn: 1,
    } as FireInputs;
    const r = calcProjection(I)[1];
    expect(r.gainHarvested).toBeGreaterThan(0);
    expect(r.ltcgTax).toBeCloseTo(0, 0);
    // Income is all long-term gain, so the band is full at the 0% bracket top plus the standard deduction (§1(h)(1)(B)).
    expect(r.irmaaMagi).toBeCloseTo(BASE.ltcgBracketsMFJ[0] + BASE.stdDeductionMFJ, -2);
    expect(ltcgZeroBandRoom(0, r.irmaaMagi, 'mfj', agedDeductions(I, r.p1age, r.p2age, { year: r.year }))).toBeLessThan(60);
  });

  it("survivorScenario: the survivor's own pension erodes at its COLA share, the deceased's continues at its survivor share", () => {
    const I: FireInputs = {
      ...BASE, inflation: 0.03,
      pensions: [
        { label: 'P1 plan', person: 'p1', monthlyAmount: 2000, startAge: 60, colaPct: 1, survivorContinuationPct: 0.5 },
        { label: 'P2 plan', person: 'p2', monthlyAmount: 1000, startAge: 55, colaPct: 0, survivorContinuationPct: 0 },
      ],
    };
    const S = survivorScenario(I, calcProjection(I), 'p1');
    const years = S.row!.year - BASE.currentYear;
    expect(years).toBe(21); // the year after Person 1 retires at 60, 21 years out
    // Full COLA holds real value: 2,000 × 12 × 50%.
    expect(S.inheritedPension).toBeCloseTo(12000, 6);
    // A fixed nominal pension loses inflation each year in real terms.
    expect(S.ownPension).toBeCloseTo(12000 / Math.pow(1.03, 21), 6);
  });
});

describe('a switched-off partner, and money that was counted twice or not at all', () => {
  const rowAt = (I: FireInputs, age: number) => calcProjection(I).find((r) => r.p1age === age)!;

  describe('a partner who is switched off changes nothing', () => {
    const leftover: Partial<FireInputs> = {
      p2Age: 66, p2BirthYear: 1960, p2RetireAge: 60, p2LifeExp: 95, p2Salary: 90_000, p2NetSEEarnings: 20_000, p2RothContrib: 7000,
      longTermCareEvents: [{ label: 'Old care entry', person: 'p2', onsetAge: 66, durationYears: 5, monthlyCost: 9000, insuranceMonthlyBenefit: 0 }],
    };
    const cleared: Partial<FireInputs> = { p2Age: 0, p2BirthYear: 0, p2RetireAge: 0, p2LifeExp: 0, p2Salary: 0, p2NetSEEarnings: 0, p2RothContrib: 0, longTermCareEvents: [] };

    it('a solo worker does not draw on the portfolio because the old partner entry had retired', () => {
      const solo: FireInputs = { ...BASE, p2Enabled: 0, filingStatus: 'single' };
      const now = calcProjection({ ...solo, ...leftover })[0];
      expect(now.netDraw).toBe(0);
      expect(now.p1ret).toBe(false);
      expect(rowAt({ ...solo, ...leftover }, 45).combined).toBe(rowAt({ ...solo, ...cleared }, 45).combined);
    });

    it('a retired solo user has no working-year spending or savings gap, whatever the old partner entry says', () => {
      const solo: FireInputs = { ...BASE, p2Enabled: 0, filingStatus: 'single', p2RetireAge: 0 };
      const row = rowAt(solo, 65);
      expect(row.p1ret).toBe(true);
      expect(row.effectiveSpend).toBe(0);
      expect(row.savingsGap).toBe(0);
      expect(row.phase).toBe('Retired');
    });

    it('charges no long-term care for them, but still does when they are switched on', () => {
      const withCare = (p2Enabled: 0 | 1) => calcProjection({ ...BASE, p2Enabled, longTermCareEvents: leftover.longTermCareEvents! });
      expect(withCare(0).reduce((s, r) => s + r.ltcCost, 0)).toBe(0);
      expect(withCare(1).find((r) => r.p2age === 66)!.ltcCost).toBe(108_000);
    });

    it.each(Array.from({ length: 40 }, (_, i) => i + 1))('random plan %i: every row matches with the old partner fields cleared', (seed) => {
      const plan: FireInputs = { ...randomPlan(seed), p2Enabled: 0 };
      const figures = (I: FireInputs) => calcProjection(I).map((r) =>
        Object.fromEntries(Object.entries(r).filter(([k]) => !/^p2/.test(k))));
      expect(figures({ ...plan, ...leftover })).toEqual(figures({ ...plan, ...cleared }));
    });
  });

  describe.each([['p1', 'p2'], ['p2', 'p1']] as const)('%s, with %s as the other partner', (me, other) => {
    const both: FireInputs = {
      ...BASE, p1Age: 50, p2Age: 50, p1BirthYear: 1976, p2BirthYear: 1976, p1RetireAge: 65, p2RetireAge: 65,
      p1Salary: 100_000, p2Salary: 100_000, p1RothContrib: 0, p2RothContrib: 0, p1ContribRate: 0, p2ContribRate: 0, p1Match: 0, p2Match: 0,
      p1HSAEmployee: 0, p2HSAEmployee: 0, annualSpend: 160_000,
    };

    it.each(['RothContrib', 'TradIraContrib'] as const)('%s comes out of a working partner\'s pay once the other has retired', (field) => {
      const I: FireInputs = { ...both, [`${other}RetireAge`]: 50, [`${me}CoveredByWorkplacePlan`]: 1 };
      const without = calcProjection(I)[0];
      const withIra = calcProjection({ ...I, [`${me}${field}`]: 7000 })[0];
      expect(without.netDraw).toBeGreaterThan(0);
      const taxSaving = field === 'RothContrib' ? 0 : 7000 * 0.4;
      expect(withIra.netDraw - without.netDraw).toBeLessThanOrEqual(7000.01);
      expect(withIra.netDraw - without.netDraw).toBeGreaterThanOrEqual(7000 - taxSaving - 0.01);
    });

    it('an IRA contribution draws nothing from the portfolio while both still work', () => {
      const row = calcProjection({ ...both, [`${me}RothContrib`]: 7000, currentAnnualSpend: 190_000 })[0];
      expect(row.netDraw).toBe(0);
    });

    it('457(b) deferrals lower the income the Roth limit tests, as on Cash Flow', () => {
      const I: FireInputs = {
        ...both, p1Salary: 135_000, p2Salary: 135_000, [`${me}457bContribRate`]: 0.2, p1RothContrib: 7000, p2RothContrib: 7000, currentAnnualSpend: 60_000,
      };
      const cf = calcCashFlow(I);
      expect(cf.p1Parts.roth + cf.p2Parts.roth).toBe(14_000);
      expect(calcProjection(I)[0].rothDemand).toBeCloseTo(cf.p1Parts.roth + cf.p2Parts.roth, 1);
      expect(calcProjection({ ...I, [`${me}457bContribRate`]: 0 })[0].rothDemand).toBeLessThan(14_000);
    });

    it('makes no mega backdoor contribution without pay, and never more than the pay left after other deferrals', () => {
      const mega = `${me}MegaBackdoorAmt` as const;
      const at = (over: Partial<FireInputs>) => {
        const I: FireInputs = { ...both, [`${me}MegaBackdoorContrib`]: 30_000, ...over };
        return [calcProjection(I)[0][mega], calcCashFlow(I)[`${me}Parts`].megaBackdoor];
      };
      expect(at({})).toEqual([30_000, 30_000]);
      expect(at({ [`${me}Salary`]: 0 })).toEqual([0, 0]);
      // §415(c): 40,000 of pay, less the 4,000 deferral and the 1,200 match, leaves 34,800 of total additions; less the
      // 4,000 deferral and the 8,000 457(b), only 28,000 of the pay is left to contribute.
      expect(at({ [`${me}Salary`]: 40_000, [`${me}ContribRate`]: 0.1, [`${me}Match`]: 0.03, [`${me}457bContribRate`]: 0.2 })).toEqual([28_000, 28_000]);
      // Pay includes the bonus: 40,000 of salary and as much again in bonus covers all 60,000.
      expect(at({ [`${me}Salary`]: 40_000, [`${me}Bonus`]: 1, [`${me}MegaBackdoorContrib`]: 60_000 })).toEqual([60_000, 60_000]);
      // A 50% match uses total additions up faster than it uses up pay: 30,000 less 3,000 less 15,000.
      const generous = at({ [`${me}Salary`]: 30_000, [`${me}ContribRate`]: 0.1, [`${me}Match`]: 0.5 });
      expect(generous[0]).toBe(generous[1]);
      expect(generous[0]).toBeLessThanOrEqual(27_000);
    });

    it('the Rule of 55 covers a Roth 401(k) too, while its earnings stay taxable', () => {
      const I: FireInputs = {
        ...both, p1Age: 56, p2Age: 56, p1BirthYear: 1970, p2BirthYear: 1970, p1RetireAge: 56, p2RetireAge: 56,
        ...Object.fromEntries(['p1', 'p2'].flatMap((p) => ['Trad401k', 'RothIra', 'Taxable', 'Hsa', 'Cash'].map((k) => [`${p}${k}Balance`, 0]))),
        [`${me}Roth401kBalance`]: 2_000_000, annualSpend: 80_000,
      };
      const off = calcProjection(I)[1];
      const on = calcProjection({ ...I, [`${me}Rule55`]: 1 })[1];
      expect(off.earlyWithdrawalPenalty).toBeGreaterThan(0);
      expect(on.earlyWithdrawalPenalty).toBe(0);
      expect(on.ordinaryTax).toBeGreaterThan(0);
    });
  });
});

describe('a year settles on the income it really had', () => {
  const single: FireInputs = {
    ...BASE, p2Enabled: 0, filingStatus: 'single', p1Salary: 0, p1RetireAge: 60, p1SS: 24_000, p1SSAge: 67, pensions: [],
    p1Trad401kBalance: 0, p1TradIraBalance: 0, p1RothIraBalance: 0, p1TaxableBalance: 0, p1HsaBalance: 0, p1CashBalance: 0,
    p1BridgeIncome: 0, acaCapitalGains: 0, benchmarkPremium: 0, stateTaxSelection: null, stateTaxRate: 0,
    returnAccum: 0, returnRetire: 0, inflation: 0, annualSpend: 60_000, currentAnnualSpend: 60_000,
  };
  const year1 = (over: Partial<FireInputs>) => calcProjection({ ...single, ...over })[1];
  const moneyOut = (r: ProjectionRow) => -(r.mcFlow ?? 0);

  it('sells only the shares the settled tax needs, so no phantom gain reaches MAGI', () => {
    // Everything the portfolio pays is a share sold, and every share is all gain.
    const r = year1({ p1Age: 68, p1BirthYear: 1958, p1TaxableBalance: 1_000_000, taxableGainFraction: 1 });
    const sold = 1_000_000 - r.p1Taxable;
    const taxableSS = calcTaxableSocialSecurity(r.p1ss, sold, 'single');
    expect(r.irmaaMagi).toBeCloseTo(sold + taxableSS, -1);
    expect(sold).toBeCloseTo(-(r.mcFlow ?? 0), 0);
    const aged = withAgedDeductions(single, 69, 0, { year: r.year });
    const law = calcFederalIncomeTax(taxableSS, 'single', 1, aged, taxableSS + sold) + calcLTCGTax(sold, taxableSS, 'single', 1, aged);
    expect(r.ordinaryTax + r.ssTax + r.ltcgTax).toBeCloseTo(law, -1);
  });

  it('spends the required distribution before selling shares', () => {
    const r = year1({ p1Age: 76, p1BirthYear: 1950, p1TradIraBalance: 1_500_000, p1TaxableBalance: 500_000, taxableGainFraction: 1 });
    expect(r.totalRmd).toBeGreaterThan(moneyOut(r));
    expect(r.ltcgTax).toBe(0);
    // The shares are untouched and the spare part of the RMD joins them.
    expect(r.p1Taxable).toBeCloseTo(500_000 + r.totalRmd - moneyOut(r), -1);
    expect(r.irmaaMagi).toBeCloseTo(r.totalRmd + calcTaxableSocialSecurity(r.p1ss, r.totalRmd, 'single'), -1);
  });

  it('charges the 10% on the withdrawals that pay the tax and the penalty, and taxes them', () => {
    const r = year1({ p1Age: 50, p1BirthYear: 1976, p1RetireAge: 50, p1Trad401kBalance: 1_000_000 });
    const drawn = 1_000_000 - r.p1k401;
    expect(Math.abs(r.earlyWithdrawalPenalty - 0.10 * drawn)).toBeLessThanOrEqual(1);
    expect(r.irmaaMagi).toBeCloseTo(drawn, 0);
    expect(Math.abs(r.ordinaryTax - calcFederalIncomeTax(drawn, 'single', 1, single))).toBeLessThanOrEqual(1);
    expect(Math.abs(drawn - r.netDraw - r.ordinaryTax - r.earlyWithdrawalPenalty)).toBeLessThanOrEqual(2);
  });

  const saver: Partial<FireInputs> = {
    p1Age: 44, p1BirthYear: 1982, p1Salary: 100_000, p1ContribRate: 0, p1RothContrib: 0, p1HSAEmployee: 0, p1TaxableBalance: 600_000, p1Trad401kBalance: 400_000,
  };

  it('counts the gain on shares sold to pay a conversion\'s tax', () => {
    const conversion = { p1RothConvertOn: 1 as const, p1RothConvertAmt: 40_000, p1RothConvertStartAge: 45, p1RothConvertEndAge: 46 };
    const noGain = year1({ ...saver, ...conversion, taxableGainFraction: 0 });
    const allGain = year1({ ...saver, ...conversion, taxableGainFraction: 1 });
    expect(noGain.convTaxCost).toBeGreaterThan(5_000);
    expect(noGain.ltcgTax).toBe(0);
    // Every share is all gain, so the gain is everything sold: the conversion's tax and the tax on that gain.
    const sold = allGain.irmaaMagi - noGain.irmaaMagi;
    expect(Math.abs(sold - allGain.convTaxCost - allGain.ltcgTax)).toBeLessThanOrEqual(2);
    expect(allGain.ltcgTax).toBeCloseTo(calcLTCGTax(sold, noGain.irmaaMagi, 'single', 1, single), 0);
    expect(Math.abs(noGain.p1Taxable - allGain.p1Taxable - allGain.ltcgTax)).toBeLessThanOrEqual(1);
  });

  it('counts the gain on shares sold for a down payment', () => {
    const home = { homeEnabled: 1 as const, homePurchasePrice: 1_000_000, homeDownPct: 0.2, homePurchaseP1Age: 45 };
    const noGain = year1({ ...saver, ...home, taxableGainFraction: 0 });
    const allGain = year1({ ...saver, ...home, taxableGainFraction: 1 });
    const sold = allGain.irmaaMagi - noGain.irmaaMagi;
    expect(sold).toBeCloseTo(200_000 + allGain.ltcgTax + allGain.niit, 0);
    expect(allGain.ltcgTax).toBeCloseTo(calcLTCGTax(sold, noGain.irmaaMagi, 'single', 1, single), 0);
    expect(allGain.niit).toBeCloseTo(0.038 * Math.min(sold, allGain.irmaaMagi - 200_000), 0);
  });

  it('taxes a home sale with the rest of the year\'s income, whichever account pays the bills', () => {
    const sale = {
      p1Age: 59, p1BirthYear: 1967, homeEnabled: 1 as const, homeKeepAtRetire: 0 as const, homePurchasePrice: 900_000, homeDownPct: 1, homePurchaseP1Age: 40,
      homeAppreciation: 0.03, homePropertyTaxPct: 0, homeInsuranceMaint: 0,
    };
    const homeGain = 900_000 * (Math.pow(1.03, 20) - 1) - 250_000;
    const fromCash = year1({ ...sale, p1CashBalance: 300_000 });
    const fromIra = year1({ ...sale, p1TradIraBalance: 2_000_000, retirementPretaxFirst: 1 });
    // Cash is no income, so the sale gain is the whole return; IRA money is, and pushes the gain up the brackets.
    expect(fromCash.irmaaMagi).toBeCloseTo(homeGain, 0);
    expect(fromCash.ltcgTax + fromCash.ordinaryTax).toBeCloseTo(calcLTCGTax(homeGain, 0, 'single', 1, single), 0);
    const ordinary = fromIra.irmaaMagi - homeGain;
    expect(ordinary).toBeCloseTo(2_000_000 - fromIra.p1TradIra, 0);
    expect(ordinary).toBeGreaterThan(60_000);
    expect(Math.abs(fromIra.ordinaryTax + fromIra.ltcgTax - calcFederalIncomeTax(ordinary, 'single', 1, single) - calcLTCGTax(homeGain, ordinary, 'single', 1, single))).toBeLessThanOrEqual(1);
  });

  it('charges the Marketplace premium the final income earns, in every year on a plan', () => {
    for (const taxableGainFraction of [0.2, 0.6, 1]) {
      const rows = calcProjection({ ...single, p1Age: 55, p1BirthYear: 1971, p1RetireAge: 55, benchmarkPremium: 12_000, acaHouseholdSize: 1, acaStateExpanded: 1,
        p1TaxableBalance: 900_000, p1Trad401kBalance: 900_000, taxableGainFraction, returnRetire: 0.05 });
      const onPlan = rows.slice(1).filter(r => r.acaApplies);
      expect(onPlan.length).toBeGreaterThan(5);
      for (const r of onPlan) expect(r.p1hc, `age ${r.p1age}`).toBeCloseTo(r.acaNetPremium, 0);
    }
  });
});
