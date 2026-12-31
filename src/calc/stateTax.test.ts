import { describe, it, expect } from 'vitest';
import { SECTION_121_EXCLUSION_MFJ } from '../constants/financial.js';
import { fireNum, calcBridgeAdjustedFireTarget } from './fire.js';
import { survivorYear } from './survivor.js';
import {
  calcLTCGTax, calcEffectiveTaxRate, calcEffectiveTaxRateParts, calcRetirementTaxRate,
  calcRetirementTaxRateParts, calcStateIncomeTax, isStateTaxSnapshot, withDerivedTaxRates,
} from './tax.js';
import { householdSSBenefits } from './ss.js';
import { calcProjection } from './projection.js';
import { calcMonteCarlo } from './montecarlo.js';
import { STATE_INCOME_TAX_TABLE } from '../constants/stateIncomeTax.js';
import { materializeStateSnapshot, selectState } from '../state/stateTaxSnapshot.js';
import type { FireInputs, ProjectionRow, StateCode, StateTaxFigures, StateTaxSnapshot } from '../types/index.js';
import { BASE } from './__fixtures__/baseInputs.js';
import { NO_EARNINGS_TEST } from './__fixtures__/testHelpers.js';

// Numeric oracle captured by running calcEffectiveTaxRate/calcRetirementTaxRate on the
// unedited tax.ts before state-tax selection touched it, re-derived by hand for each year's figures
// (2027: Rev. Proc. 2026-35). The state-selection tests compare
// Custom/unset results to these literals, never to the new code itself. The working-year ones charge the
// flat rate on pay after 401(k) and HSA deferrals: nonState + rate × (gross − deferrals) ÷ gross.
describe('Custom flat-rate parity oracle (pre-state-tax tax.ts)', () => {
  const ACC: [string, FireInputs, number][] = [
    ['BASE, MFJ, 5%', BASE, 0.22722727272727272],
    ['BASE, MFJ, 9.3%', { ...BASE, stateTaxRate: 0.093 }, 0.26442227272727276],
    ['BASE, MFJ, 0%', { ...BASE, stateTaxRate: 0 }, 0.18397727272727274],
    ['single, no partner, 5%', { ...BASE, filingStatus: 'single', p2Enabled: 0, p2Salary: 0, stateTaxRate: 0.05 }, 0.23491666666666666],
    ['high income MFJ, 7%', { ...BASE, p1Salary: 400000, p2Salary: 250000, stateTaxRate: 0.07 }, 0.3220295384615385],
  ];
  it.each(ACC)('calcEffectiveTaxRate: %s', (_name, I, expected) => {
    expect(calcEffectiveTaxRate(I)).toBe(expected);
  });

  const RET: [string, number, number, number][] = [
    ['mfj', 0, 40000, 0.017], ['mfj', 0, 120000, 0.08253333333333333], ['mfj', 0, 400000, 0.181875],
    ['mfj', 0.05, 40000, 0.067], ['mfj', 0.05, 120000, 0.13253333333333334], ['mfj', 0.05, 400000, 0.231875],
    ['mfj', 0.093, 40000, 0.11], ['mfj', 0.093, 120000, 0.17553333333333335], ['mfj', 0.093, 400000, 0.274875],
    ['single', 0, 40000, 0.0638], ['single', 0, 120000, 0.14407916666666667], ['single', 0, 400000, 0.25486625],
    ['single', 0.05, 40000, 0.1138], ['single', 0.05, 120000, 0.19407916666666666], ['single', 0.05, 400000, 0.30486625],
    ['single', 0.093, 40000, 0.1568], ['single', 0.093, 120000, 0.23707916666666667], ['single', 0.093, 400000, 0.34786625],
  ];
  it.each(RET)('calcRetirementTaxRate: %s, %d state rate, grossNeed %d', (fs, rate, gross, expected) => {
    expect(calcRetirementTaxRate(gross, fs, rate, 1, BASE)).toBe(expected);
  });

  const SELECTIONS: [string, FireInputs['stateTaxSelection']][] = [
    ['null', null],
    ['custom', 'custom'],
    ['undefined', undefined as unknown as null],
  ];

  describe.each(SELECTIONS)('selection %s', (_label, selection) => {
    it.each(ACC)('calcEffectiveTaxRate: %s', (_name, I, expected) => {
      expect(calcEffectiveTaxRate({ ...I, stateTaxSelection: selection })).toBe(expected);
    });

    it.each(ACC)('calcEffectiveTaxRateParts total: %s', (_name, I, expected) => {
      expect(calcEffectiveTaxRateParts({ ...I, stateTaxSelection: selection }).total).toBe(expected);
    });

    it.each(RET)('calcRetirementTaxRateParts total: %s, %d state rate, grossNeed %d', (fs, rate, gross, expected) => {
      const I = { ...BASE, filingStatus: fs, stateTaxRate: rate, stateTaxSelection: selection };
      expect(calcRetirementTaxRateParts(gross, I).total).toBe(expected);
    });

    it.each(RET.filter(r => r[1] === 0))('retirement nonState is the federal share: %s, grossNeed %d', (fs, _rate, gross, expected) => {
      const I = { ...BASE, filingStatus: fs, stateTaxRate: 0.093, stateTaxSelection: selection };
      expect(calcRetirementTaxRateParts(gross, I).nonState).toBe(expected);
    });

    it.each(ACC)('accumulation nonState equals the 0% Custom total: %s', (_name, I, _expected) => {
      const zero = calcEffectiveTaxRate({ ...I, stateTaxRate: 0 });
      expect(calcEffectiveTaxRateParts({ ...I, stateTaxSelection: selection }).nonState).toBe(zero);
    });
  });
});

describe('malformed persisted stateTaxSelection', () => {
  const good = materializeStateSnapshot('CA');
  const MALFORMED: [string, unknown][] = [
    ['an object with no figures', { state: 'CA', tableYear: 2026 }],
    ['figures that are not an object', { ...good, figures: 'oops' }],
    ['brackets that are not an array', { ...good, figures: { ...good.figures, mfj: { ...good.figures.mfj, brackets: 'x' } } }],
    ['a bracket with a non-numeric rate', { ...good, figures: { ...good.figures, single: { ...good.figures.single, brackets: [{ over: 0, rate: 'high' }] } } }],
    ['a missing schedule', { ...good, figures: { ...good.figures, mfj: undefined } }],
    ['a non-boolean Social Security flag', { ...good, figures: { ...good.figures, taxesSocialSecurity: 1 } }],
  ];
  const retiree: FireInputs = { ...BASE, p1TaxableBalance: 600_000, p1Trad401kBalance: 900_000, p1RothConvertAmt: 40_000, p1RothConvertOn: 1 as const, p1RothConvertStartAge: 61, p1RothConvertEndAge: 64 };

  it.each(MALFORMED)('%s computes as unset instead of throwing', (_name, sel) => {
    const bad = { ...retiree, stateTaxSelection: sel as FireInputs['stateTaxSelection'] };
    expect(() => calcEffectiveTaxRateParts(bad)).not.toThrow();
    expect(calcEffectiveTaxRateParts(bad)).toEqual(calcEffectiveTaxRateParts({ ...retiree, stateTaxSelection: null }));
    expect(calcRetirementTaxRateParts(120_000, bad)).toEqual(calcRetirementTaxRateParts(120_000, { ...retiree, stateTaxSelection: null }));
    expect(fireNum(bad)).toBe(fireNum({ ...retiree, stateTaxSelection: null }));
    expect(calcProjection(withDerivedTaxRates(bad))).toEqual(calcProjection(withDerivedTaxRates({ ...retiree, stateTaxSelection: null })));
  });

  it('a well-formed snapshot is still recognised', () => {
    expect(isStateTaxSnapshot(good)).toBe(true);
    expect(isStateTaxSnapshot(MALFORMED[0]![1])).toBe(false);
  });
});

describe('calcStateIncomeTax', () => {
  const flat = (rate: number, deduction: number): StateTaxFigures => ({
    mfj: { brackets: [{ over: 0, rate }], deduction },
    single: { brackets: [{ over: 0, rate }], deduction: deduction / 2 },
    usesFederalStdDeduction: false,
    taxesSocialSecurity: false,
  });
  const twoBand: StateTaxFigures = {
    mfj: { brackets: [{ over: 0, rate: 0.02 }, { over: 50_000, rate: 0.05 }], deduction: 10_000 },
    single: { brackets: [{ over: 0, rate: 0.03 }, { over: 25_000, rate: 0.06 }], deduction: 5_000 },
    usesFederalStdDeduction: false,
    taxesSocialSecurity: false,
  };
  const fig = (code: StateCode) => materializeStateSnapshot(code).figures;

  it('is zero for zero, negative and NaN income', () => {
    expect(calcStateIncomeTax(0, 'mfj', twoBand)).toBe(0);
    expect(calcStateIncomeTax(-5_000, 'mfj', twoBand)).toBe(0);
    expect(calcStateIncomeTax(NaN, 'mfj', twoBand)).toBe(0);
  });

  it('is zero at or below the deduction and taxes only the excess above it', () => {
    expect(calcStateIncomeTax(10_000, 'mfj', twoBand)).toBe(0);
    expect(calcStateIncomeTax(9_000, 'mfj', twoBand)).toBe(0);
    expect(calcStateIncomeTax(10_000 + 1_000, 'mfj', twoBand)).toBeCloseTo(20, 9);
  });

  it('taxes each slice at its own rate across a bracket boundary', () => {
    // taxable 70k: 50k at 2% + 20k at 5%
    expect(calcStateIncomeTax(80_000, 'mfj', twoBand)).toBeCloseTo(1_000 + 1_000, 9);
  });

  it('selects the single schedule for single and the MFJ schedule otherwise', () => {
    // single: taxable 45k = 25k at 3% + 20k at 6%
    expect(calcStateIncomeTax(50_000, 'single', twoBand)).toBeCloseTo(750 + 1_200, 9);
    expect(calcStateIncomeTax(50_000, 'mfj', twoBand)).toBeCloseTo(40_000 * 0.02, 9);
    expect(calcStateIncomeTax(50_000, 'anything-else', twoBand)).toBe(calcStateIncomeTax(50_000, 'mfj', twoBand));
  });

  it('is exactly the incremental difference across a bracket straddle, not marginal rate times amount', () => {
    // taxable goes 40k -> 60k: 10k at 2% then 10k at 5%
    const step = calcStateIncomeTax(70_000, 'mfj', twoBand) - calcStateIncomeTax(50_000, 'mfj', twoBand);
    expect(step).toBeCloseTo(200 + 500, 9);
    expect(step).not.toBeCloseTo(20_000 * 0.05, 2);
  });

  it('returns zero for a bracketless (no-tax) schedule', () => {
    expect(calcStateIncomeTax(1_000_000, 'mfj', fig('TX'))).toBe(0);
    expect(calcStateIncomeTax(1_000_000, 'single', fig('TX'))).toBe(0);
  });

  describe('deductions that shrink with income, and Arkansas', () => {
    const st = (code: StateCode, income: number, status: 'single' | 'mfj') => calcStateIncomeTax(income, status, materializeStateSnapshot(code).figures);

    it('Connecticut: $1 off the exemption per $1 over $48,000 joint / $30,000 single, then nothing', () => {
      // CT-1040 TCS Table A: $12,000 joint at $60,000 and $8,000 single at $37,000.
      expect(st('CT', 48_000, 'mfj')).toBeCloseTo(400 + 4_000 * 0.045, 9);
      expect(st('CT', 60_000, 'mfj')).toBeCloseTo(400 + 28_000 * 0.045, 9);
      expect(st('CT', 37_000, 'single')).toBeCloseTo(200 + 19_000 * 0.045, 9);
      expect(st('CT', 100_000, 'mfj')).toBeCloseTo(4_000, 9);
    });

    it('South Carolina: half the $30,000 is gone halfway from $80,000 to $190,000', () => {
      expect(st('SC', 80_000, 'mfj')).toBeCloseTo(597 + 20_000 * 0.0521, 9);
      expect(st('SC', 135_000, 'mfj')).toBeCloseTo(597 + 90_000 * 0.0521, 9);
      expect(st('SC', 190_000, 'mfj')).toBeCloseTo(597 + 160_000 * 0.0521, 9);
      expect(st('SC', 250_000, 'single')).toBeCloseTo(597 + 220_000 * 0.0521, 9);
    });

    it('Wisconsin: the standard deduction shrinks and the $700 exemptions stay', () => {
      const std = 25_840 - 0.19778 * (100_000 - 29_039);
      expect(st('WI', 100_000, 'mfj')).toBeCloseTo(2_866.09 + (100_000 - std - 1_400 - 69_260) * 0.053, 2);
      expect(st('WI', 200_000, 'mfj')).toBeCloseTo(2_866.09 + (200_000 - 1_400 - 69_260) * 0.053, 2);
      expect(st('WI', 200_000, 'single')).toBeCloseTo(2_149.81 + (200_000 - 700 - 51_950) * 0.053, 2);
    });

    it('Arkansas matches the state formula: net income x rate less the bracket adjustment, less $29 each', () => {
      const rows: [number, number, number][] = [[8_000, 0.02, 111.98], [23_050, 0.034, 287.97], [60_000, 0.037, 367.16], [120_000, 0.037, 79.9]];
      for (const [net, rate, adj] of rows) expect(Math.abs(st('AR', net + 2_470, 'single') - (net * rate - adj - 29))).toBeLessThan(0.1);
      expect(Math.abs(st('AR', 96_050 + 2_470, 'single') - (96_050 * 0.037 - 239.9 - 29))).toBeLessThan(10);
      expect(st('AR', 8_000, 'single')).toBe(0);
    });

    it('rises with income across every phase-out, and a malformed one reads as unset', () => {
      for (const code of ['CT', 'SC', 'WI', 'AR'] as StateCode[]) for (const status of ['single', 'mfj'] as const) {
        for (let x = 1_000; x <= 200_000; x += 1_000) expect(st(code, x, status)).toBeGreaterThanOrEqual(st(code, x - 1_000, status));
      }
      const snap = materializeStateSnapshot('CT');
      snap.figures.mfj.deductionPhaseOut = { over: NaN, rate: 1 };
      expect(isStateTaxSnapshot(snap)).toBe(false);
      const wi = materializeStateSnapshot('WI');
      wi.figures.mfj.deductionPhaseOut!.floor = 'x' as never;
      expect(isStateTaxSnapshot(wi)).toBe(false);
    });
  });

  describe('state credits', () => {
    const fed = {
      stdDeductionMFJ: 32_200, stdDeductionSingle: 16_100, stdDeductionHoH: 24_150,
      taxBracketsMFJ: [24_800, 100_800, 211_400, 403_550, 512_450, 768_700],
      taxBracketsSingle: [12_400, 50_400, 105_700, 201_775, 256_225, 640_600],
    };

    it('California: the exemption credit comes off the bracket tax, not the income', () => {
      // single 75k: taxable 69,100 = 114.56 + 314.02 + 628.16 + 998.22 + 768.16 = 2,823.12, less 158
      expect(calcStateIncomeTax(75_000, 'single', fig('CA'), fed)).toBeCloseTo(2_665.12, 2);
      // mfj 150k: taxable 138,200 = 229.12 + 628.04 + 1,256.32 + 1,996.44 + 1,536.32 = 5,646.24, less 316
      expect(calcStateIncomeTax(150_000, 'mfj', fig('CA'), fed)).toBeCloseTo(5_330.24, 2);
      // mfj 100k: taxable 88,200 = 229.12 + 628.04 + 1,256.32 + 0.06 x 2,478 = 2,262.16, less 316
      expect(calcStateIncomeTax(100_000, 'mfj', fig('CA'), fed)).toBeCloseTo(2_262.16 - 316, 2);
    });

    it('floors a credit at zero tax and gives nothing back once the deduction covers the income', () => {
      // single 6,100: taxable 200 -> 2.00, less the 158 credit would be negative
      expect(calcStateIncomeTax(6_100, 'single', fig('CA'), fed)).toBe(0);
      expect(calcStateIncomeTax(5_900, 'single', fig('CA'), fed)).toBe(0);
      // single 10,000: taxable 4,100 -> 41.00, still under 158
      expect(calcStateIncomeTax(10_000, 'single', fig('CA'), fed)).toBe(0);
      // single 22,000: taxable 16,100 -> 114.56 + 0.02 x 4,644 = 207.44 -> 49.44
      expect(calcStateIncomeTax(22_000, 'single', fig('CA'), fed)).toBeCloseTo(207.44 - 158, 2);
    });

    it('Utah: a flat 4.45% with a taxpayer credit that phases out at 1.3% of income over the base', () => {
      // single 75k: 3,337.50 less (966 - 0.013 x 56,787 = 227.77) = 3,109.73
      expect(calcStateIncomeTax(75_000, 'single', fig('UT'), fed)).toBeCloseTo(3_337.5 - (966 - 0.013 * 56_787), 6);
      // mfj 150k: 6,675 less (1,932 - 0.013 x 113,574 = 455.54)
      expect(calcStateIncomeTax(150_000, 'mfj', fig('UT'), fed)).toBeCloseTo(6_675 - (1_932 - 0.013 * 113_574), 6);
      // under the base the whole credit is allowed, and it exceeds the tax: single 18,213 owes 810.48 against 966
      // mfj 40k: tax 1,780 against a 1,885.50 credit
      expect(calcStateIncomeTax(18_213, 'single', fig('UT'), fed)).toBe(0);
      expect(calcStateIncomeTax(40_000, 'mfj', fig('UT'), fed)).toBe(0);
      // fully phased out at 18,213 + 966 / 0.013 = 92,521.15; above it the tax is the bare 4.45%
      expect(calcStateIncomeTax(100_000, 'single', fig('UT'), fed)).toBeCloseTo(4_450, 6);
      expect(calcStateIncomeTax(92_000, 'single', fig('UT'), fed)).toBeCloseTo(92_000 * 0.0445 - (966 - 0.013 * 73_787), 6);
    });

    it('Utah: the Social Security credit is 4.45% of taxable benefits, less 2.5 cents per dollar of income over $54,000 single / $90,000 joint', () => {
      // single 60k with 20k of taxable benefits: 2,670 less the taxpayer credit (966 - 0.013 x 41,787 = 422.77)
      // less the benefits credit (890 - 0.025 x 6,000 = 740)
      expect(calcStateIncomeTax(60_000, 'single', fig('UT'), fed, { income: 40_000, ages: [70], socialSecurity: 20_000 }))
        .toBeCloseTo(2_670 - (966 - 0.013 * 41_787) - 740, 6);
      // mfj 80k, under the $90k line: the credit is the full 4.45% x 30k = 1,335
      expect(calcStateIncomeTax(80_000, 'mfj', fig('UT'), fed, { income: 50_000, ages: [70, 68], socialSecurity: 30_000 }))
        .toBeCloseTo(3_560 - (1_932 - 0.013 * 43_574) - 1_335, 6);
      // phased out entirely: 890 - 0.025 x (100,000 - 54,000) < 0
      expect(calcStateIncomeTax(100_000, 'single', fig('UT'), fed, { income: 80_000, ages: [70], socialSecurity: 20_000 })).toBeCloseTo(4_450, 6);
      // never below zero, and no credit without benefits or outside Utah
      expect(calcStateIncomeTax(20_000, 'single', fig('UT'), fed, { income: 0, ages: [70], socialSecurity: 20_000 })).toBe(0);
      expect(calcStateIncomeTax(60_000, 'single', fig('UT'), fed, { income: 60_000, ages: [70] })).toBeCloseTo(2_670 - (966 - 0.013 * 41_787), 6);
      expect(calcStateIncomeTax(60_000, 'single', fig('MN'), fed, { income: 40_000, ages: [70], socialSecurity: 20_000 }))
        .toBe(calcStateIncomeTax(60_000, 'single', fig('MN'), fed));
    });

    it('Oregon: the exemption credit is lost above $100,000 single and $200,000 joint', () => {
      // single 100,000: federal tax 13,170 -> subtraction capped at 8,750; taxable 88,340
      // = 216.125 + 462.375 + 0.0875 x 76,940 = 7,410.75, less the 263 credit
      expect(calcStateIncomeTax(100_000, 'single', fig('OR'), fed)).toBeCloseTo(7_410.75 - 263, 6);
      // one dollar more: taxable 88,341, no credit
      expect(calcStateIncomeTax(100_001, 'single', fig('OR'), fed)).toBeCloseTo(7_410.75 + 0.0875, 6);
      // joint: 2 x 263 up to 200,000, nothing after
      const mfjAt = (income: number) => calcStateIncomeTax(income, 'mfj', fig('OR'), fed);
      expect(mfjAt(200_001) - mfjAt(200_000)).toBeCloseTo(526 + 0.0875 * 1, 3);
    });

    it('Oregon: the federal tax is subtracted up to $8,750 and steps down by a fifth every $5,000 over $125,000', () => {
      // single 75k: federal tax 7,670 (1,240 + 4,560 + 1,870); taxable 75,000 - 2,910 - 7,670 = 64,420
      // = 216.125 + 462.375 + 0.0875 x 53,020 = 5,317.75, less 263
      expect(calcStateIncomeTax(75_000, 'single', fig('OR'), fed)).toBeCloseTo(5_317.75 - 263, 6);
      const orSingle = (income: number, subtraction: number) => {
        const t = income - 2_910 - subtraction;
        return 216.125 + 462.375 + 0.0875 * (Math.min(t, 125_000) - 11_400) + 0.099 * Math.max(0, t - 125_000);
      };
      for (const [income, subtraction] of [
        [124_999, 8_750], [125_000, 7_000], [129_999, 7_000], [130_000, 5_250], [135_000, 3_500], [144_999, 1_750], [145_000, 0], [200_000, 0],
      ] as const) {
        expect(calcStateIncomeTax(income, 'single', fig('OR'), fed), `single ${income}`).toBeCloseTo(orSingle(income, subtraction), 6);
      }
      // joint steps are $10,000 wide from $250,000: taxable 250,000 - 5,820 - 7,000 = 237,180
      // = 432.25 + 924.75 + 0.0875 x 214,380 = 20,115.25
      expect(calcStateIncomeTax(250_000, 'mfj', fig('OR'), fed)).toBeCloseTo(20_115.25, 6);
      // 290,000: no subtraction; taxable 284,180 = 21,237 + 0.099 x 34,180
      expect(calcStateIncomeTax(290_000, 'mfj', fig('OR'), fed)).toBeCloseTo(21_237 + 0.099 * 34_180, 6);
    });

    it('Oregon: the subtraction is the federal tax itself when that is under the cap', () => {
      // single 30,000: federal tax 0.10 x 12,400 + 0.12 x 1,500 = 1,420 on 13,900; taxable 30,000 - 2,910 - 1,420 = 25,670
      // = 216.125 + 462.375 + 0.0875 x 14,270 = 1,926.75 (credit 263 -> 1,663.75)
      expect(calcStateIncomeTax(30_000, 'single', fig('OR'), fed)).toBeCloseTo(216.125 + 462.375 + 0.0875 * 14_270 - 263, 6);
    });

    it('Delaware and Nebraska: the personal credit comes off the tax', () => {
      // DE single 50k: taxable 46,750 = 66 + 195 + 480 + 260 + 0.0555 x 21,750 = 2,208.125, less 110
      expect(calcStateIncomeTax(50_000, 'single', fig('DE'), fed)).toBeCloseTo(2_208.125 - 110, 6);
      // NE single 60k: taxable 51,150 = 101.598 + 724.113 + 0.0455 x 26,390 = 2,026.456, less 176
      expect(calcStateIncomeTax(60_000, 'single', fig('NE'), fed)).toBeCloseTo(101.598 + 724.113 + 0.0455 * 26_390 - 176, 6);
    });

    it('a schedule with no credit fields computes as before', () => {
      // an old CA snapshot: the credit folded into a 21,006 deduction
      const old: StateTaxFigures = {
        ...fig('CA'),
        single: { brackets: fig('CA').single.brackets, deduction: 21_006 },
      };
      // taxable 53,994 = 114.56 + 314.02 + 628.16 + 0.06 x 11,133
      expect(calcStateIncomeTax(75_000, 'single', old, fed)).toBeCloseTo(114.56 + 314.02 + 628.16 + 667.98, 2);
    });

    it('rejects a snapshot whose credit fields are malformed', () => {
      const good = materializeStateSnapshot('OR');
      expect(isStateTaxSnapshot(good)).toBe(true);
      const bad = (mutate: (s: StateTaxSnapshot) => void): boolean => {
        const snap = structuredClone(good);
        mutate(snap);
        return isStateTaxSnapshot(snap);
      };
      expect(bad(s => { (s.figures.single as { credit: unknown }).credit = '263'; })).toBe(false);
      expect(bad(s => { (s.figures.mfj as { creditAgiCap: unknown }).creditAgiCap = NaN; })).toBe(false);
      expect(bad(s => { s.figures.single.federalTaxSubtraction = { cap: 8_750, phaseOutOver: 125_000 } as never; })).toBe(false);
    });
  });

  it('applies an implicit 0% band below the first bracket bound after the deduction', () => {
    const nd = flat(0.02, 0);
    nd.mfj.brackets = [{ over: 20_000, rate: 0.02 }];
    expect(calcStateIncomeTax(20_000, 'mfj', nd)).toBe(0);
    expect(calcStateIncomeTax(30_000, 'mfj', nd)).toBeCloseTo(200, 9);
  });

  it('reads the federal standard deduction inputs for a usesFederalStdDeduction state and ignores the row deduction', () => {
    const f: StateTaxFigures = { ...flat(0.04, 999_999), usesFederalStdDeduction: true };
    expect(calcStateIncomeTax(100_000, 'mfj', f, { stdDeductionMFJ: 30_000, stdDeductionSingle: 15_000 })).toBeCloseTo(70_000 * 0.04, 9);
    expect(calcStateIncomeTax(100_000, 'single', f, { stdDeductionMFJ: 30_000, stdDeductionSingle: 15_000 })).toBeCloseTo(85_000 * 0.04, 9);
    expect(calcStateIncomeTax(100_000, 'mfj', f, BASE)).toBeCloseTo((100_000 - BASE.stdDeductionMFJ) * 0.04, 9);
  });

  it('falls back to the constants when the federal deduction inputs are absent', () => {
    const f: StateTaxFigures = { ...flat(0.04, 0), usesFederalStdDeduction: true };
    const viaBase = calcStateIncomeTax(100_000, 'mfj', f, { stdDeductionMFJ: BASE.stdDeductionMFJ });
    expect(calcStateIncomeTax(100_000, 'mfj', f)).toBe(viaBase);
  });

  it('ignores the federal deduction inputs for a state with its own deduction', () => {
    expect(calcStateIncomeTax(80_000, 'mfj', twoBand, { stdDeductionMFJ: 1 })).toBe(calcStateIncomeTax(80_000, 'mfj', twoBand));
  });

  describe('bundled rows, MFJ at $190,300', () => {
    it.each<[StateCode, number]>([
      ['CA', 8_919.618],
      ['TX', 0],
      ['MN', 10_153.45],
      ['CO', 6_912.4],
      ['PA', 5_842.21],
      ['IL', 9_130.275],
      ['ND', 1_484.4375],
      ['OH', 4_384.875],
      ['UT', 8_468.35],
    ])('%s', (code, expected) => {
      expect(calcStateIncomeTax(190_300, 'mfj', fig(code), BASE)).toBeCloseTo(expected, 6);
    });
  });

  it('CA single differs from CA MFJ and matches the hand-summed brackets', () => {
    expect(calcStateIncomeTax(100_000, 'single', fig('CA'), BASE)).toBeCloseTo(4_910.859, 6);
    expect(calcStateIncomeTax(100_000, 'mfj', fig('CA'), BASE)).not.toBeCloseTo(4_910.859, 0);
  });

  it('CA marginal rate rises with income', () => {
    const t = (n: number) => calcStateIncomeTax(n, 'mfj', fig('CA'), BASE);
    const marginal = (n: number) => t(n + 1_000) - t(n);
    expect(marginal(70_000)).toBeLessThan(marginal(120_000));
    expect(marginal(120_000)).toBeLessThan(marginal(200_000));
    expect(marginal(200_000)).toBeLessThan(marginal(1_600_000));
  });

  it('CA conversion straddling a bracket equals the incremental difference', () => {
    const t = (n: number) => calcStateIncomeTax(n, 'mfj', fig('CA'), BASE);
    const base = 11_800 + 140_000;
    const conv = 20_000;
    const slice = t(base + conv) - t(base);
    // taxable 140k -> 160k straddles the 9.3% bound at 150,394
    expect(slice).toBeCloseTo((150_394 - 140_000) * 0.08 + (160_000 - 150_394) * 0.093, 6);
    expect(slice).not.toBeCloseTo(conv * 0.093, 0);
  });

  it('a flat state with a deduction is not the same as deduction-free income times the rate', () => {
    expect(calcStateIncomeTax(100_000, 'mfj', flat(0.05, 20_000))).toBeCloseTo(4_000, 9);
  });
});

describe('calcEffectiveTaxRateParts / calcRetirementTaxRateParts with a selected state', () => {
  const snap = (code: StateCode) => materializeStateSnapshot(code);
  const withState = (code: StateCode, over: Partial<FireInputs> = {}): FireInputs =>
    ({ ...BASE, stateTaxSelection: snap(code), ...over });
  // BASE: gross 220,000; pre-tax 401k 12,000 + 10,000 and HSA 3,850 x 2 => federal AGI 190,300
  const GROSS = 220_000;
  const AGI = 190_300;

  it('Custom-0% and Texas have identical parts; state share is exactly 0', () => {
    const zero = calcEffectiveTaxRateParts({ ...BASE, stateTaxRate: 0 });
    const tx = calcEffectiveTaxRateParts(withState('TX'));
    expect(tx.total).toBe(zero.total);
    expect(tx.nonState).toBe(zero.nonState);
    expect(tx.state).toBe(0);
  });

  it('ignores stateTaxRate when a state is selected', () => {
    expect(calcEffectiveTaxRateParts(withState('CA', { stateTaxRate: 0.2 }))).toEqual(calcEffectiveTaxRateParts(withState('CA', { stateTaxRate: 0 })));
    expect(calcRetirementTaxRateParts(120_000, withState('CA', { stateTaxRate: 0.2 }))).toEqual(calcRetirementTaxRateParts(120_000, withState('CA', { stateTaxRate: 0 })));
  });

  it.each<[StateCode, number]>([
    ['CA', 8_919.618],
    ['MN', 10_153.45],
    ['CO', 6_912.4],
    ['PA', 5_842.21],
    ['IL', 9_130.275],
    ['ND', 1_484.4375],
    ['OH', 4_384.875],
    ['UT', 8_468.35],
  ])('accumulation %s: state share is the state tax on federal AGI over household gross', (code, stateTax) => {
    const parts = calcEffectiveTaxRateParts(withState(code));
    expect(parts.state).toBeCloseTo(stateTax / GROSS, 9);
    expect(parts.total).toBeCloseTo(parts.nonState + parts.state, 12);
    expect(parts.nonState).toBe(calcEffectiveTaxRateParts(withState('TX')).nonState);
  });

  it('accumulation state tax comes off AGI (after pre-tax deductions), not gross', () => {
    const parts = calcEffectiveTaxRateParts(withState('PA'));
    expect(parts.state * GROSS).toBeCloseTo(AGI * 0.0307, 6);
    expect(parts.state * GROSS).not.toBeCloseTo(GROSS * 0.0307, 0);
  });

  it('accumulation follows single filing status', () => {
    const I = withState('CA', { filingStatus: 'single', p2Enabled: 0, p2Salary: 0 });
    const parts = calcEffectiveTaxRateParts(I);
    // gross 120,000; AGI = 120,000 - 12,000 - 3,850 = 104,150; CA single deduction 21,006
    expect(parts.state * 120_000).toBeCloseTo(calcStateIncomeTax(104_150, 'single', snap('CA').figures), 6);
    expect(parts.state).toBeGreaterThan(0);
  });

  it('a federal-standard-deduction state tracks stdDeductionMFJ', () => {
    const a = calcEffectiveTaxRateParts(withState('CO'));
    const b = calcEffectiveTaxRateParts(withState('CO', { stdDeductionMFJ: 23_200 }));
    expect(b.state * GROSS - a.state * GROSS).toBeCloseTo(10_000 * 0.044, 6);
  });

  it('retirement: state share is the average rate over grossNeed', () => {
    // CA MFJ, grossNeed 120,000: taxable 108,200 = 22,912 @1% + 31,402 @2% + 31,408 @4% + 22,478 @6% = 3,462.16, less the 316 credit
    const parts = calcRetirementTaxRateParts(120_000, withState('CA'));
    expect(parts.state).toBeCloseTo(3_146.16 / 120_000, 9);
    expect(parts.nonState).toBe(0.08253333333333333);
    expect(parts.total).toBeCloseTo(0.08253333333333333 + 3_146.16 / 120_000, 12);
  });

  it('retirement: Texas equals the 0% Custom oracle exactly', () => {
    expect(calcRetirementTaxRateParts(120_000, withState('TX'))).toEqual({ total: 0.08253333333333333, state: 0, nonState: 0.08253333333333333 });
    expect(calcRetirementTaxRateParts(400_000, withState('TX', { filingStatus: 'single' })).total).toBe(0.25486625);
  });

  it('retirement: state share is below the deduction is zero and grows with grossNeed', () => {
    expect(calcRetirementTaxRateParts(30_000, withState('CA')).state).toBe(0);
    const low = calcRetirementTaxRateParts(80_000, withState('CA')).state;
    const high = calcRetirementTaxRateParts(300_000, withState('CA')).state;
    expect(high).toBeGreaterThan(low);
  });

  it('retirement: MFJ and single differ', () => {
    const mfj = calcRetirementTaxRateParts(120_000, withState('CA'));
    const single = calcRetirementTaxRateParts(120_000, withState('CA', { filingStatus: 'single' }));
    expect(single.state).toBeGreaterThan(mfj.state);
  });

  it('retirement: a flat state with no deduction taxes every dollar (PA)', () => {
    expect(calcRetirementTaxRateParts(50_000, withState('PA')).state).toBeCloseTo(0.0307, 12);
  });

  it('retirement: an implicit 0% band means low grossNeed pays no state tax (OH, ND)', () => {
    expect(calcRetirementTaxRateParts(30_000, withState('OH')).state).toBe(0);
    expect(calcRetirementTaxRateParts(100_000, withState('ND')).state).toBe(0);
    expect(calcRetirementTaxRateParts(200_000, withState('OH')).state).toBeGreaterThan(0);
  });

  it('the SS flag does not change the rate parts; it only tells consumers which share to use', () => {
    const mn = withState('MN');
    const mnExempt: FireInputs = {
      ...mn,
      stateTaxSelection: { ...snap('MN'), figures: { ...snap('MN').figures, taxesSocialSecurity: false } },
    };
    expect(calcEffectiveTaxRateParts(mnExempt)).toEqual(calcEffectiveTaxRateParts(mn));
    expect(calcRetirementTaxRateParts(150_000, mnExempt)).toEqual(calcRetirementTaxRateParts(150_000, mn));
    const parts = calcRetirementTaxRateParts(150_000, mn);
    expect(parts.state).toBeGreaterThan(0);
    expect(parts.nonState).toBeLessThan(parts.total);
  });

  it('nonState is federal only in retirement and federal + FICA in accumulation, independent of the state', () => {
    const acc = calcEffectiveTaxRateParts(BASE).nonState;
    const ret = calcRetirementTaxRateParts(150_000, BASE).nonState;
    for (const code of ['CA', 'MN', 'TX', 'UT'] as StateCode[]) {
      expect(calcEffectiveTaxRateParts(withState(code)).nonState).toBe(acc);
      expect(calcRetirementTaxRateParts(150_000, withState(code)).nonState).toBe(ret);
    }
    expect(acc).toBeGreaterThan(ret);
  });

  it('an edited snapshot figure changes the rate parts', () => {
    const s = snap('PA');
    const edited: FireInputs = {
      ...BASE,
      stateTaxSelection: { ...s, figures: { ...s.figures, mfj: { brackets: [{ over: 0, rate: 0.05 }], deduction: 0 } } },
    };
    expect(calcEffectiveTaxRateParts(edited).state * GROSS).toBeCloseTo(AGI * 0.05, 6);
    expect(calcRetirementTaxRateParts(100_000, edited).state).toBeCloseTo(0.05, 12);
  });

  it('a wrapper returns the parts total', () => {
    const I = withState('MN');
    expect(calcEffectiveTaxRate(I)).toBe(calcEffectiveTaxRateParts(I).total);
  });

  describe('zero-base guards', () => {
    const ZERO = { total: 0, state: 0, nonState: 0 };
    const noIncome: FireInputs = { ...BASE, p1Salary: 0, p2Salary: 0, p1NetSEEarnings: 0, p2NetSEEarnings: 0 };

    it.each([['null', null], ['custom', 'custom' as const], ['CA', snap('CA')]])('accumulation with no household income returns all zeros (%s)', (_l, selection) => {
      const parts = calcEffectiveTaxRateParts({ ...noIncome, stateTaxSelection: selection });
      expect(parts.total).toBe(0);
      expect(parts.state).toBe(0);
      expect(parts.nonState).toBe(0);
      expect(Object.is(parts.nonState, 0)).toBe(true);
    });

    it.each([['null', null], ['custom', 'custom' as const], ['CA', snap('CA')]])('retirement with zero or negative grossNeed returns all zeros (%s)', (_l, selection) => {
      const I: FireInputs = { ...BASE, stateTaxSelection: selection };
      expect(calcRetirementTaxRateParts(0, I)).toEqual(ZERO);
      expect(calcRetirementTaxRateParts(-1_000, I)).toEqual(ZERO);
      expect(calcRetirementTaxRateParts(0, I).state).toBe(0);
      expect(calcRetirementTaxRateParts(0, I).nonState).toBe(0);
    });

    it('returned zero parts are not shared mutable state', () => {
      const a = calcRetirementTaxRateParts(0, BASE);
      a.total = 5;
      expect(calcRetirementTaxRateParts(0, BASE).total).toBe(0);
    });
  });
});

describe('withDerivedTaxRates', () => {
  const ca: FireInputs = { ...BASE, stateTaxSelection: materializeStateSnapshot('CA') };

  it('sets both derived rates from one parts call', () => {
    const parts = calcEffectiveTaxRateParts(ca);
    const out = withDerivedTaxRates(ca);
    expect(out.effectiveTaxRate).toBe(parts.total);
    expect(out.effectiveNonStateTaxRate).toBe(parts.nonState);
  });

  it('for an exempt real state, the non-state rate is non-zero and below the total', () => {
    const out = withDerivedTaxRates(ca);
    expect(out.effectiveNonStateTaxRate).toBeGreaterThan(0);
    expect(out.effectiveNonStateTaxRate).toBeLessThan(out.effectiveTaxRate);
  });

  it('overwrites stale injected values and leaves every other field and the input untouched', () => {
    const stale: FireInputs = { ...ca, effectiveTaxRate: 0.99, effectiveNonStateTaxRate: 0 };
    const out = withDerivedTaxRates(stale);
    expect(out.effectiveTaxRate).not.toBe(0.99);
    expect(out.effectiveNonStateTaxRate).not.toBe(0);
    expect(stale.effectiveTaxRate).toBe(0.99);
    expect({ ...out, effectiveTaxRate: 0, effectiveNonStateTaxRate: 0 }).toEqual({ ...stale, effectiveTaxRate: 0, effectiveNonStateTaxRate: 0 });
  });

  it('under Custom, effectiveTaxRate is the oracle value and effectiveNonStateTaxRate the 0%-Custom total', () => {
    const out = withDerivedTaxRates(BASE);
    expect(out.effectiveTaxRate).toBe(0.22722727272727272);
    expect(out.effectiveNonStateTaxRate).toBe(0.18397727272727274);
  });

  it('is zero for both rates with no household income', () => {
    const out = withDerivedTaxRates({ ...ca, p1Salary: 0, p2Salary: 0 });
    expect(out.effectiveTaxRate).toBe(0);
    expect(out.effectiveNonStateTaxRate).toBe(0);
  });
});

describe('state retirement-income exclusion', () => {
  const fig = (code: StateCode) => materializeStateSnapshot(code).figures;
  const fed = { stdDeductionMFJ: 32_200, stdDeductionSingle: 16_100, stdDeductionHoH: 24_150 };
  const tax = (code: StateCode, income: number, status: 'single' | 'mfj', retirement?: { income: number; ages: number[] }) =>
    calcStateIncomeTax(income, status, fig(code), fed, retirement);

  it('Pennsylvania: retirement distributions at 59.5 or older are not taxed, at any amount', () => {
    expect(tax('PA', 60_000, 'single', { income: 60_000, ages: [68] })).toBe(0);
    expect(tax('PA', 400_000, 'mfj', { income: 400_000, ages: [68, 66] })).toBe(0);
    // 35,000 of wages stay taxed at the flat 3.07%
    expect(tax('PA', 60_000, 'single', { income: 25_000, ages: [68] })).toBeCloseTo(35_000 * 0.0307, 9);
  });

  it('Pennsylvania: nothing is excluded before 59.5, or when no retirement income is passed', () => {
    expect(tax('PA', 60_000, 'single', { income: 60_000, ages: [58] })).toBeCloseTo(1_842, 9);
    expect(tax('PA', 60_000, 'single', { income: 60_000, ages: [59] })).toBeCloseTo(1_842, 9);
    expect(tax('PA', 60_000, 'single', { income: 60_000, ages: [60] })).toBe(0);
    expect(tax('PA', 60_000, 'single')).toBeCloseTo(1_842, 9);
    expect(tax('PA', 60_000, 'single', { income: 0, ages: [68] })).toBeCloseTo(1_842, 9);
    expect(tax('PA', 60_000, 'single', { income: -5, ages: [68] })).toBeCloseTo(1_842, 9);
  });

  it('a joint return needs only one filer past the age for an uncapped exclusion; a single filer counts once', () => {
    expect(tax('PA', 60_000, 'mfj', { income: 60_000, ages: [70, 55] })).toBe(0);
    expect(tax('PA', 60_000, 'mfj', { income: 60_000, ages: [58, 55] })).toBeCloseTo(1_842, 9);
    expect(tax('PA', 60_000, 'single', { income: 60_000, ages: [68, 68] })).toBe(0);
  });

  it('Illinois: retirement income is exempt at any age, and the exemption still shelters the rest', () => {
    expect(tax('IL', 60_000, 'single', { income: 60_000, ages: [45] })).toBe(0);
    // 20,000 of wages less the 2,925 exemption at 4.95%
    expect(tax('IL', 60_000, 'single', { income: 40_000, ages: [45] })).toBeCloseTo((20_000 - 2_925) * 0.0495, 9);
    expect(tax('IL', 60_000, 'single')).toBeCloseTo((60_000 - 2_925) * 0.0495, 9);
  });

  it('New York: $20,000 per qualifying filer at 59.5, taken before the standard deduction', () => {
    // single 60,000: 60,000 - 20,000 - 8,000 = 32,000 = 8,500 x 3.9% + 3,200 x 4.4% + 2,200 x 5.15% + 18,100 x 5.4%
    expect(tax('NY', 60_000, 'single', { income: 60_000, ages: [68] })).toBeCloseTo(331.5 + 140.8 + 113.3 + 977.4, 9);
    // unexcluded: 52,000 taxable, 18,100 -> 38,100 at 5.4%
    expect(tax('NY', 60_000, 'single')).toBeCloseTo(331.5 + 140.8 + 113.3 + 38_100 * 0.054, 9);
    // only 10,000 of it is retirement income: taxable 60,000 - 10,000 - 8,000 = 42,000
    expect(tax('NY', 60_000, 'single', { income: 10_000, ages: [68] })).toBeCloseTo(331.5 + 140.8 + 113.3 + 28_100 * 0.054, 9);
    // 58 years old: nothing
    expect(tax('NY', 60_000, 'single', { income: 60_000, ages: [58] })).toBeCloseTo(tax('NY', 60_000, 'single'), 9);
  });

  it('New York joint: $20,000 for each filer past 59.5, so $40,000 with two and $20,000 with one', () => {
    // both: 60,000 - 40,000 - 16,050 = 3,950 at 3.9%
    expect(tax('NY', 60_000, 'mfj', { income: 60_000, ages: [68, 66] })).toBeCloseTo(3_950 * 0.039, 9);
    // one: 60,000 - 20,000 - 16,050 = 23,950 = 17,150 x 3.9% + 6,450 x 4.4% + 350 x 5.15%
    expect(tax('NY', 60_000, 'mfj', { income: 60_000, ages: [68, 58] })).toBeCloseTo(668.85 + 283.8 + 18.025, 9);
  });

  it('Delaware: $12,500 per filer from age 60, ahead of the personal credit', () => {
    // single 60,000: 60,000 - 12,500 - 3,250 = 44,250 = 66 + 195 + 480 + 260 + 19,250 x 5.55%, less the 110 credit
    expect(tax('DE', 60_000, 'single', { income: 60_000, ages: [68] })).toBeCloseTo(66 + 195 + 480 + 260 + 19_250 * 0.0555 - 110, 9);
    expect(tax('DE', 60_000, 'single', { income: 60_000, ages: [59] })).toBeCloseTo(tax('DE', 60_000, 'single'), 9);
  });

  it('the exclusion never exceeds the income, and a state without one ignores the argument', () => {
    expect(tax('PA', 10_000, 'single', { income: 50_000, ages: [68] })).toBe(0);
    for (const code of ['TX', 'CA', 'CO'] as StateCode[]) {
      expect(tax(code, 60_000, 'single', { income: 60_000, ages: [68] })).toBe(tax(code, 60_000, 'single'));
    }
  });

  it('Arkansas excludes the first $6,000 of retirement income per qualifying spouse from 59½; Mississippi excludes all of it', () => {
    const ar = (income: number, status: string, r?: { income: number; ages: number[] }) => calcStateIncomeTax(income, status, fig('AR'), fed, r);
    expect(ar(60_000, 'single', { income: 60_000, ages: [68] })).toBeCloseTo(ar(54_000, 'single'), 9);
    expect(ar(60_000, 'single', { income: 3_000, ages: [68] })).toBeCloseTo(ar(57_000, 'single'), 9);
    expect(ar(60_000, 'single', { income: 60_000, ages: [58] })).toBeCloseTo(ar(60_000, 'single'), 9);
    expect(ar(100_000, 'mfj', { income: 100_000, ages: [68, 66] })).toBeCloseTo(ar(88_000, 'mfj'), 9);
    expect(ar(100_000, 'mfj', { income: 100_000, ages: [68, 58] })).toBeCloseTo(ar(94_000, 'mfj'), 9);
    const ms = (income: number, status: string, r?: { income: number; ages: number[] }) => calcStateIncomeTax(income, status, fig('MS'), fed, r);
    expect(ms(60_000, 'single', { income: 60_000, ages: [68] })).toBe(0);
    expect(ms(60_000, 'single', { income: 60_000, ages: [58] })).toBeCloseTo((60_000 - 8_300 - 10_000) * 0.04, 9);
    expect(ms(60_000, 'single', { income: 20_000, ages: [68] })).toBeCloseTo(ms(40_000, 'single'), 9);
  });

  it('Iowa excludes retirement income from 55 (each spouse), Georgia, Michigan and Wisconsin up to a limit per spouse', () => {
    const run = (code: StateCode, income: number, status: string, r?: { income: number; ages: number[] }) => calcStateIncomeTax(income, status, fig(code), fed, r);
    expect(run('IA', 80_000, 'mfj', { income: 80_000, ages: [57, 55] })).toBe(0);
    expect(run('IA', 80_000, 'single', { income: 80_000, ages: [54] })).toBeCloseTo((80_000 - 16_100) * 0.038, 9);
    expect(run('GA', 60_000, 'single', { income: 60_000, ages: [64] })).toBeCloseTo((60_000 - 15_000) * 0.0499, 9);
    expect(run('GA', 100_000, 'single', { income: 100_000, ages: [66] })).toBeCloseTo((35_000 - 15_000) * 0.0499, 9);
    expect(run('MI', 160_000, 'mfj', { income: 160_000, ages: [62, 61] })).toBeCloseTo(run('MI', 160_000 - 135_220, 'mfj'), 9);
    expect(run('WI', 100_000, 'mfj', { income: 100_000, ages: [70, 66] })).toBeCloseTo(run('WI', 76_000, 'mfj'), 9);
    expect(run('WI', 100_000, 'mfj', { income: 100_000, ages: [70, 67] })).toBeCloseTo(run('WI', 52_000, 'mfj'), 9);
  });

  it('only AR, DE, GA, IA, IL, MI, MS, NY, PA and WI carry a retirement exclusion', () => {
    const codes = (Object.keys(STATE_INCOME_TAX_TABLE) as StateCode[]).filter(c => STATE_INCOME_TAX_TABLE[c].figures.retirementExclusion);
    expect(codes.sort()).toEqual(['AR', 'DE', 'GA', 'IA', 'IL', 'MI', 'MS', 'NY', 'PA', 'WI']);
  });

  it('an older snapshot without the field computes as it always did', () => {
    const old = structuredClone(fig('PA'));
    delete old.retirementExclusion;
    expect(calcStateIncomeTax(60_000, 'single', old, fed, { income: 60_000, ages: [68] })).toBeCloseTo(1_842, 9);
  });

  it('rejects a snapshot whose retirementExclusion is malformed', () => {
    const good = materializeStateSnapshot('NY');
    expect(isStateTaxSnapshot(good)).toBe(true);
    const bad = (mutate: (f: StateTaxFigures) => void): boolean => {
      const snap = structuredClone(good);
      mutate(snap.figures);
      return isStateTaxSnapshot(snap);
    };
    expect(bad(f => { (f as { retirementExclusion: unknown }).retirementExclusion = 'all'; })).toBe(false);
    expect(bad(f => { f.retirementExclusion = { minAge: NaN }; })).toBe(false);
    expect(bad(f => { f.retirementExclusion = { minAge: 59.5, perPerson: '20000' as never }; })).toBe(false);
    expect(bad(f => { delete f.retirementExclusion; })).toBe(true);
  });

  describe('retirement-year rate and survivor year', () => {
    const withState = (code: StateCode, over: Partial<FireInputs> = {}): FireInputs =>
      ({ ...BASE, stateTaxSelection: materializeStateSnapshot(code), ...over });

    it('the retirement rate drops the state share once ages are passed and the filer qualifies', () => {
      const ages = { p1Age: 68, p2Age: 66 };
      expect(calcRetirementTaxRateParts(50_000, withState('PA'), 1, ages).state).toBe(0);
      expect(calcRetirementTaxRateParts(50_000, withState('PA'), 1, { p1Age: 58, p2Age: 56 }).state).toBeCloseTo(0.0307, 12);
      expect(calcRetirementTaxRateParts(50_000, withState('PA')).state).toBeCloseTo(0.0307, 12);
      // NY single 60,000 at 68: 1,563 of tax
      const ny = calcRetirementTaxRateParts(60_000, withState('NY', { filingStatus: 'single', p2Enabled: 0 }), 1, { p1Age: 68, p2Age: 0 });
      expect(ny.state).toBeCloseTo(1_563 / 60_000, 9);
    });

    it('a survivor of 70 pays no Pennsylvania tax on a pension and IRA draws; at 55 they do', () => {
      const flows = { spend: 80_000, hc: 8_000, ss: 30_000, pension: 20_000, survAge: 70, year: 2035, yearsFromToday: 9, pretaxShare: 1, medicare: true };
      const tx = survivorYear(withState('TX'), flows);
      const pa = survivorYear(withState('PA'), flows);
      expect(pa.tax).toBeCloseTo(tx.tax, 6);
      expect(pa.draw).toBeCloseTo(tx.draw, 6);
      expect(survivorYear(withState('PA'), { ...flows, survAge: 55, medicare: false }).tax).toBeGreaterThan(survivorYear(withState('TX'), { ...flows, survAge: 55, medicare: false }).tax);
    });
  });

  describe('in calcProjection', () => {
    // Everything is pre-tax IRA and 401(k) money, with no taxable account, conversions or windfalls, so each
    // retirement dollar the model draws is retirement income and the state tax is the exclusion's alone.
    const PRETAX: FireInputs = {
      ...BASE,
      p1TaxableBalance: 0, p2TaxableBalance: 0, p1CashBalance: 0, p2CashBalance: 0,
      p1Trad401kBalance: 900_000, p2Trad401kBalance: 600_000,
      p1RothIraBalance: 0, p2RothIraBalance: 0, p1HsaBalance: 0, p2HsaBalance: 0,
      p1SSAge: 70, p2SSAge: 70,
      p1Age: 62, p2Age: 60, p1BirthYear: 1964, p2BirthYear: 1966, p1RetireAge: 62, p2RetireAge: 60,
    };
    const rowsFor = (code: StateCode, edit?: (s: StateTaxSnapshot) => void, I: FireInputs = PRETAX) => {
      const sel = materializeStateSnapshot(code);
      edit?.(sel);
      return calcProjection(withDerivedTaxRates({ ...I, stateTaxSelection: sel }));
    };
    const taxOf = (r: ProjectionRow) => r.ordinaryTax + r.ltcgTax + r.ssTax + r.addlStateTax;
    // Row 0 has no draws, and the no-exclusion plan runs out of money first, so later rows are not comparable.
    const bothOld = (r: ProjectionRow) => r.p1ret && r.p2ret && r.p1age > 62 && r.p1age <= 75;

    it('a Pennsylvania household drawing only pre-tax money pays what a no-tax state charges once past 59.5', () => {
      const pa = rowsFor('PA');
      const tx = rowsFor('TX');
      const rows = pa.filter(bothOld);
      expect(rows.length).toBeGreaterThan(10);
      for (const r of rows) expect(taxOf(r)).toBeCloseTo(taxOf(tx[pa.indexOf(r)]), 2);
    });

    it('the same household without the exclusion pays the 3.07% on every drawn dollar', () => {
      const withEx = rowsFor('PA');
      const without = rowsFor('PA', s => { delete s.figures.retirementExclusion; });
      const rows = withEx.filter(bothOld);
      for (const r of rows) expect(taxOf(without[withEx.indexOf(r)])).toBeGreaterThan(taxOf(r) + 100);
      expect(withEx.find(r => r.p1age === 75)!.combined).toBeGreaterThan(without.find(r => r.p1age === 75)!.combined);
    });

    it('years before either spouse reaches 59.5 are unchanged by the exclusion', () => {
      const YOUNG: FireInputs = { ...PRETAX, p1Age: 55, p2Age: 53, p1BirthYear: 1971, p2BirthYear: 1973, p1RetireAge: 55, p2RetireAge: 53 };
      const withEx = rowsFor('PA', undefined, YOUNG);
      const without = rowsFor('PA', s => { delete s.figures.retirementExclusion; }, YOUNG);
      const early = withEx.filter(r => r.p1age < 59 && r.p1ret && r.p2ret);
      expect(early.length).toBeGreaterThan(2);
      for (const r of early) expect(taxOf(r)).toBe(taxOf(without[withEx.indexOf(r)]));
      expect(taxOf(withEx.find(r => r.p1age === 62)!)).toBeLessThan(taxOf(without.find(r => r.p1age === 62)!));
    });

    it("Utah's Social Security credit lowers the state tax of a household collecting benefits and never raises it", () => {
      const CLAIMING: FireInputs = { ...PRETAX, p1SSAge: 62, p2SSAge: 62, p1SS: 30_000, p2SS: 20_000, annualSpend: 70_000, currentAnnualSpend: 70_000 };
      const withCredit = rowsFor('UT', undefined, CLAIMING);
      const without = rowsFor('UT', s => { delete s.figures.mfj.socialSecurityCredit; delete s.figures.single.socialSecurityCredit; }, CLAIMING);
      const rows = withCredit.filter(bothOld);
      expect(rows.length).toBeGreaterThan(8);
      for (const r of rows) expect(taxOf(r)).toBeLessThanOrEqual(taxOf(without[withCredit.indexOf(r)]) + 0.01);
      expect(rows.some(r => taxOf(without[withCredit.indexOf(r)]) - taxOf(r) > 300)).toBe(true);
    });

    it('a Utah survivor with benefits pays less state tax than the same survivor without the credit', () => {
      const flows = { spend: 80_000, hc: 8_000, ss: 30_000, pension: 20_000, survAge: 70, year: 2035, yearsFromToday: 9, pretaxShare: 1, medicare: true };
      const sel = materializeStateSnapshot('UT');
      const noSel = materializeStateSnapshot('UT');
      delete noSel.figures.single.socialSecurityCredit;
      expect(survivorYear({ ...BASE, stateTaxSelection: sel }, flows).tax).toBeLessThan(survivorYear({ ...BASE, stateTaxSelection: noSel }, flows).tax);
    });

    it('New York takes at most $20,000 per spouse off the state base', () => {
      const withEx = rowsFor('NY');
      const without = rowsFor('NY', s => { delete s.figures.retirementExclusion; });
      const unlimited = rowsFor('NY', s => { delete s.figures.retirementExclusion!.perPerson; });
      for (const r of withEx.filter(bothOld)) {
        const gap = taxOf(without[withEx.indexOf(r)]) - taxOf(r);
        expect(gap).toBeGreaterThan(0);
        expect(gap).toBeLessThan(taxOf(without[withEx.indexOf(r)]) - taxOf(unlimited[withEx.indexOf(r)]));
      }
    });
  });
});

describe('state income tax in calcProjection', () => {
  const snap = (code: StateCode) => materializeStateSnapshot(code);
  const exemptSS = (s: StateTaxSnapshot): StateTaxSnapshot => ({ ...s, figures: { ...s.figures, taxesSocialSecurity: false } });
  const withSel = (I: FireInputs, sel: FireInputs['stateTaxSelection']): FireInputs =>
    withDerivedTaxRates({ ...I, stateTaxSelection: sel });
  const sum = (rows: ReturnType<typeof calcProjection>, k: 'addlStateTax' | 'convStateTax') =>
    rows.reduce((t, r) => t + r[k], 0);

  // Both retire at 60 with large taxable balances (realised gains), a 401(k) ladder inside retirement,
  // and SS not claimed until 67.
  const RETIREE: FireInputs = {
    ...BASE,
    p1TaxableBalance: 600_000, p2TaxableBalance: 400_000,
    p1Trad401kBalance: 900_000, p2Trad401kBalance: 600_000,
    p1RothConvertAmt: 60_000, p1RothConvertOn: 1 as const, p1RothConvertStartAge: 61, p1RothConvertEndAge: 66,
  };

  describe('CA against TX against Custom', () => {
    const ca = calcProjection(withSel(RETIREE, snap('CA')));
    const tx = calcProjection(withSel(RETIREE, snap('TX')));
    const custom = calcProjection(withSel(RETIREE, 'custom'));

    it('CA carries addlStateTax; every TX and Custom row is exactly 0', () => {
      expect(sum(ca, 'addlStateTax')).toBeGreaterThan(0);
      for (const r of [...tx, ...custom]) {
        expect(r.addlStateTax).toBe(0);
        expect(r.convStateTax).toBe(0);
      }
    });

    it('ending combined balance is lower under CA than TX', () => {
      expect(ca[ca.length - 1].combined).toBeLessThan(tx[tx.length - 1].combined);
    });

    it('convStateTax is > 0 in CA ladder years and 0 outside the window', () => {
      const ladder = ca.filter(r => r.rothConvAmt > 0);
      expect(ladder.length).toBeGreaterThan(0);
      for (const r of ladder) expect(r.convStateTax).toBeGreaterThan(0);
      for (const r of ca.filter(r => r.rothConvAmt === 0)) expect(r.convStateTax).toBe(0);
    });

    it('a ladder row without other income is the state tax on the conversion alone, and convStateTax never exceeds addlStateTax', () => {
      const figures = snap('CA').figures;
      const bothRetired = ca.filter(r => r.rothConvAmt > 0 && r.bothRet);
      expect(bothRetired.length).toBeGreaterThan(0);
      for (const r of bothRetired) {
        expect(r.convStateTax).toBeCloseTo(calcStateIncomeTax(r.rothConvAmt, 'mfj', figures, BASE), 0);
      }
      for (const r of ca.filter(r => r.rothConvAmt > 0)) expect(r.convStateTax).toBeLessThanOrEqual(r.addlStateTax);
    });

    it('taxable-draw gains carry state tax in years with no conversion', () => {
      const gainRows = ca.filter(r => r.p1ret && r.rothConvAmt === 0 && r.addlStateTax > 0);
      expect(gainRows.length).toBeGreaterThan(0);
      for (const r of gainRows) expect(r.addlStateTax).toBeGreaterThan(r.convStateTax);
    });

    it('state tax on a taxable draw is levied on the year\'s whole settled income, gains included (the true-up)', () => {
      const base = { ...RETIREE, p1RothConvertAmt: 0, p1TaxableBalance: 3_000_000, p2TaxableBalance: 0 };
      const figures = snap('CA').figures;
      const ca = calcProjection(withSel(base, snap('CA'))).find(r => r.p1ret && r.bothRet && r.p1ss === 0)!;
      const tx = calcProjection(withSel(base, snap('TX'))).find(r => r.year === ca.year)!;
      const total = (r: typeof ca) => r.ordinaryTax + r.ltcgTax + r.ssTax + r.addlStateTax;
      const stateOnSettledIncome = calcStateIncomeTax(ca.irmaaMagi, 'mfj', figures, base);
      expect(stateOnSettledIncome).toBeGreaterThan(0);
      expect(Math.abs((total(ca) - total(tx)) - stateOnSettledIncome)).toBeLessThan(0.05 * stateOnSettledIncome + 1);
    });

    it('ladder conversions cost more all-in under CA than TX (Roth Ladder total)', () => {
      const total = (rows: typeof ca) => rows.reduce((t, r) => t + r.convTaxCost + r.convStateTax, 0);
      expect(total(ca)).toBeGreaterThan(total(tx));
    });

    it('Custom matches a one-bracket state at the same rate while one partner works and defers pay', () => {
      const schedule = { brackets: [{ over: 0, rate: 0.05 }], deduction: 0 };
      const figures: StateTaxFigures = { mfj: schedule, single: schedule, usesFederalStdDeduction: false, taxesSocialSecurity: true };
      const oneBracket: StateTaxSnapshot = { state: 'CO', tableYear: 2026, figures, base: figures };
      const staggered: FireInputs = { ...BASE, p1Age: 59, p2Age: 50, p1RetireAge: 60, p2RetireAge: 62 };
      const project = (sel: FireInputs['stateTaxSelection']) => calcProjection(withDerivedTaxRates(withSel(staggered, sel)));
      const flat = project('custom');
      const state = project(oneBracket);
      expect(flat.some(r => r.p1ret && !r.p2ret)).toBe(true);
      flat.forEach((r, i) => expect(Math.abs(r.combined - state[i].combined)).toBeLessThan(1));
    });

    it('Custom taxes a Roth conversion at the flat rate', () => {
      const converting: FireInputs = {
        ...BASE, p1Age: 66, p2Age: 66, p1RetireAge: 60, p2RetireAge: 60, p1Salary: 0, p2Salary: 0, p1TaxableBalance: 2_000_000, taxableGainFraction: 0,
        returnAccum: 0, returnRetire: 0, inflation: 0, p1SS: 0, p2SS: 0, stateTaxSelection: 'custom',
        p1RothConvertOn: 1, p1RothConvertAmt: 80_000, p1RothConvertStartAge: 60, p1RothConvertEndAge: 70,
      };
      const taxAt = (stateTaxRate: number) => {
        const r = calcProjection({ ...converting, stateTaxRate })[1];
        return r.ordinaryTax + r.ltcgTax + r.ssTax + r.niit + r.addlStateTax + r.convTaxCost;
      };
      expect(taxAt(0.05) - taxAt(0)).toBeCloseTo(4_000, 0);
    });

    it('Custom and unset project identically', () => {
      expect(calcProjection(withSel(RETIREE, null))).toEqual(custom);
    });
  });

  describe('Custom/unset parity with a real-state-free ladder', () => {
    it('an unset selection leaves every additive column exactly 0 with a ladder, backdoor and taxable draws', () => {
      const I: FireInputs = {
        ...RETIREE, p1TradIraBalance: 100_000, p1TradIraConvertAmt: 20_000,
      };
      for (const sel of [null, 'custom' as const]) {
        for (const r of calcProjection(withSel(I, sel))) {
          expect(r.addlStateTax).toBe(0);
          expect(r.convStateTax).toBe(0);
        }
      }
    });
  });

  describe('backdoor conversions', () => {
    const BACKDOOR: FireInputs = {
      // Shares with no gain: paying the conversion's tax from them adds no income of its own.
      ...BASE, taxableGainFraction: 0, returnAccum: 0, inflation: 0, p1TradIraBalance: 100_000, p1TradIraConvertAmt: 20_000,
    };
    const ca = calcProjection(withSel(BACKDOOR, snap('CA')));

    it('are state-taxed as the incremental slice over the conversion base and appear only in addlStateTax', () => {
      const row = ca.find(r => r.rothConvAmt === 0 && r.p1TradIraConversions.length > 0)!;
      expect(row.p1ret).toBe(false);
      expect(row.convStateTax).toBe(0);
      const wages = row.p1Salary + row.p2Salary;
      const figures = snap('CA').figures;
      const expected = calcStateIncomeTax(wages + 20_000, 'mfj', figures, BASE) - calcStateIncomeTax(wages, 'mfj', figures, BASE);
      expect(expected).toBeGreaterThan(0);
      expect(row.addlStateTax).toBeCloseTo(expected, 0);
    });

    it('never populate convStateTax in any row, and are 0 under TX', () => {
      expect(sum(ca, 'convStateTax')).toBe(0);
      expect(sum(calcProjection(withSel(BACKDOOR, snap('TX'))), 'addlStateTax')).toBe(0);
    });

    it('a pre-retirement 401(k) ladder is covered by the same rule', () => {
      const pre = calcProjection(withSel({ ...BASE, taxableGainFraction: 0, returnAccum: 0, inflation: 0, p1RothConvertAmt: 30_000, p1RothConvertOn: 1 as const, p1RothConvertStartAge: 45, p1RothConvertEndAge: 50 }, snap('CA')));
      const row = pre.find(r => r.p1age === 46)!;
      expect(row.p1ret).toBe(false);
      expect(row.convStateTax).toBeGreaterThan(0);
      expect(row.addlStateTax).toBe(row.convStateTax);
      const wages = row.p1Salary + row.p2Salary;
      const figures = snap('CA').figures;
      const expected = calcStateIncomeTax(wages + 30_000, 'mfj', figures, BASE) - calcStateIncomeTax(wages, 'mfj', figures, BASE);
      expect(row.convStateTax).toBeCloseTo(expected, 0);
    });
  });

  describe('home sale (Step 4)', () => {
    const HOME: FireInputs = {
      ...BASE,
      homeEnabled: 1, homePurchasePrice: 1_500_000, homeDownPct: 0.2, homeMortgageRate: 0.04,
      homeMortgageTerm: 30, homePurchaseP1Age: 40, homeAppreciation: 0.03, homeKeepAtRetire: 0,
    };

    it('the gain above the §121 exclusion is state-taxed in the sale row under CA but not TX', () => {
      const caRows = calcProjection(withSel(HOME, snap('CA')));
      const txRows = calcProjection(withSel(HOME, snap('TX')));
      const kept = calcProjection(withSel({ ...HOME, homeKeepAtRetire: 1 }, snap('CA')));
      const sale = caRows.find(r => r.p1age === 60)!;
      expect(sale.addlStateTax).toBeGreaterThan(kept.find(r => r.p1age === 60)!.addlStateTax);
      expect(txRows.find(r => r.p1age === 60)!.addlStateTax).toBe(0);
    });

    it('stacks the sale gain net of the §121 exclusion on the year\'s ordinary income', () => {
      // No taxable balance today: the sale year's draws sell only the proceeds, pure basis, so the state tax is the sale's alone.
      const I = withSel({ ...HOME, taxableGainFraction: 0, p1TaxableBalance: 0, p2TaxableBalance: 0 }, snap('CA'));
      const figures = snap('CA').figures;
      const sale = calcProjection(I).find(r => r.p1age === 60)!;
      // §121(b) is not indexed and the basis is a fixed nominal sum, so after 20 years of inflation both are worth less in real dollars.
      const f = Math.pow(1 + I.inflation, -20);
      const taxableGain = 1_500_000 * (Math.pow(1.03, 20) - f) - SECTION_121_EXCLUSION_MFJ * f;
      expect(taxableGain).toBeGreaterThan(0);
      const ordinary = sale.irmaaMagi - taxableGain;
      const expected = calcStateIncomeTax(ordinary + taxableGain, 'mfj', figures, I) - calcStateIncomeTax(ordinary, 'mfj', figures, I);
      expect(sale.addlStateTax).toBeCloseTo(expected, 0);
    });
  });

  describe('home sale net investment income tax', () => {
    const BIG: FireInputs = {
      ...BASE,
      homeEnabled: 1, homePurchasePrice: 3_000_000, homeDownPct: 0.5, homeMortgageRate: 0.04,
      homeMortgageTerm: 30, homePurchaseP1Age: 40, homeAppreciation: 0.04, homeKeepAtRetire: 0,
    };
    it('charges the 3.8% tax on a sale gain above the exclusion once income passes the threshold', () => {
      const sold = calcProjection(BIG).find(r => r.p1age === 60)!;
      const kept = calcProjection({ ...BIG, homeKeepAtRetire: 1 }).find(r => r.p1age === 60)!;
      expect(sold.niit).toBeGreaterThan(kept.niit);
    });

    it('charges it once, on the sale gain plus the settled MAGI', () => {
      const I: FireInputs = { ...BIG, taxableGainFraction: 0 };
      const sold = calcProjection(I).find(r => r.p1age === 60)!;
      const factor = Math.pow(1 + I.inflation, -20);
      const saleGain = 3_000_000 * (Math.pow(1.04, 20) - factor) - SECTION_121_EXCLUSION_MFJ * factor;
      expect(saleGain).toBeGreaterThan(0);
      expect(sold.niit).toBeCloseTo(0.038 * Math.min(saleGain, sold.irmaaMagi - 250_000 * factor), 0);
    });
  });

  describe('home sale basis, MAGI and capital-gains tax', () => {
    const SALE: FireInputs = {
      ...BASE,
      homeEnabled: 1, homePurchasePrice: 900_000, homeDownPct: 1, homeMortgageRate: 0.04,
      homeMortgageTerm: 30, homePurchaseP1Age: 40, homeAppreciation: 0.03, homeKeepAtRetire: 0,
      taxableGainFraction: 0, homePropertyTaxPct: 0, homeInsuranceMaint: 0,
      // No taxable balance today: the sale year's draws sell only the proceeds, pure basis, so ltcgTax is the sale's alone.
      p1TaxableBalance: 0, p2TaxableBalance: 0,
    };
    const expectedGain = (I: FireInputs, filing: 'mfj' | 'single' = 'mfj'): number => {
      const yrs = I.p1RetireAge - I.homePurchaseP1Age;
      const t = I.p1RetireAge - I.p1Age;
      const f = Math.pow(1 + I.inflation, -t);
      const value = I.homePurchasePrice * Math.pow(1 + I.homeAppreciation, yrs);
      const basis = I.homePurchasePrice * Math.pow(1 + I.inflation, -Math.min(t, yrs));
      const excl = filing === 'single' ? 250_000 : SECTION_121_EXCLUSION_MFJ;
      return Math.max(0, value - basis - excl * f);
    };
    const saleRow = (I: FireInputs) => calcProjection(I).find(r => r.p1age === I.p1RetireAge)!;

    for (const [when, purchaseAge] of [['bought in the past', 30], ['bought today', 40], ['bought in the future', 50]] as const) {
      for (const appr of [0, 0.03, 0.06]) {
        it(`${when} at ${appr * 100}% real appreciation: taxable gain and capital-gains tax match the hand computation`, () => {
          const I: FireInputs = { ...SALE, homePurchaseP1Age: purchaseAge, homeAppreciation: appr };
          const gain = expectedGain(I);
          const row = saleRow(I);
          expect(row.ltcgTax).toBeCloseTo(calcLTCGTax(gain, row.irmaaMagi - gain, 'mfj', 1, I), 0);
          if (gain > 0) expect(row.ltcgTax).toBeGreaterThan(0);
          else expect(row.ltcgTax).toBe(0);
        });
      }
    }

    it('shelters the deflated basis the way it shelters the exclusion: a 0% real gain is taxable once inflation shrinks both', () => {
      const I: FireInputs = { ...SALE, homePurchaseP1Age: 30, homeAppreciation: 0 };
      const f = Math.pow(1.03, -20);
      expect(expectedGain(I)).toBeCloseTo(900_000 * (1 - f) - SECTION_121_EXCLUSION_MFJ * f, 6);
      expect(expectedGain(I)).toBeGreaterThan(100_000);
      expect(saleRow(I).ltcgTax).toBeGreaterThan(0);
    });

    it('single filers use the smaller exclusion against the same deflated basis', () => {
      const I: FireInputs = { ...SALE, p2Enabled: 0, filingStatus: 'single', homeAppreciation: 0.03 };
      const gain = expectedGain(I, 'single');
      expect(gain).toBeGreaterThan(expectedGain(SALE));
      const row = saleRow(I);
      expect(row.ltcgTax).toBeCloseTo(calcLTCGTax(gain, row.irmaaMagi - gain, 'single', 1, I), 0);
    });

    it('records the sale tax in ltcgTax beside the NIIT and state tax', () => {
      const I = withSel({ ...SALE, homeAppreciation: 0.06 }, snap('CA'));
      const sold = saleRow(I);
      const kept = saleRow({ ...I, homeKeepAtRetire: 1 });
      expect(sold.ltcgTax).toBeCloseTo(calcLTCGTax(expectedGain(I), sold.irmaaMagi - expectedGain(I), 'mfj', 1, I), 0);
      expect(kept.ltcgTax).toBe(0);
      expect(sold.addlStateTax).toBeGreaterThan(0);
    });

    it('counts the gain in the sale year\'s IRMAA MAGI and prices the surcharge from it two years later', () => {
      const I: FireInputs = { ...SALE, homePurchasePrice: 3_000_000, homeAppreciation: 0.04, irmaaLifeChangeAppeal: 0, p1RetireAge: 63, p2RetireAge: 61 };
      const gain = expectedGain(I);
      expect(gain).toBeGreaterThan(1_000_000);
      const sold = calcProjection(I);
      const kept = calcProjection({ ...I, homeKeepAtRetire: 1 });
      const at = (rows: typeof sold, age: number) => rows.find(r => r.p1age === age)!;
      expect(at(sold, 63).irmaaMagi).toBeGreaterThan(gain);
      expect(at(kept, 63).irmaaMagi).toBeLessThan(gain / 4);
      expect(at(kept, 65).irmaaSurcharge).toBe(0);
      expect(at(sold, 65).irmaaSurcharge).toBeGreaterThan(0);
    });

    it('counts the gain in the sale year\'s ACA MAGI', () => {
      const I: FireInputs = { ...SALE, homePurchasePrice: 3_000_000, homeAppreciation: 0.04, benchmarkPremium: 12_000 };
      const gain = expectedGain(I);
      const sold = saleRow(I);
      const kept = saleRow({ ...I, homeKeepAtRetire: 1 });
      expect(sold.acaMagi - kept.acaMagi).toBeGreaterThan(gain * 0.9);
      expect(sold.acaSubsidy).toBeLessThanOrEqual(kept.acaSubsidy);
    });

    it('prices the NIIT on a MAGI that already carries the gain, once', () => {
      const I: FireInputs = { ...SALE, homePurchasePrice: 3_000_000, homeAppreciation: 0.04 };
      const gain = expectedGain(I);
      const sold = saleRow(I);
      const threshold = 250_000 * Math.pow(1 + I.inflation, -20);
      expect(sold.niit).toBeCloseTo(0.038 * Math.min(gain, sold.irmaaMagi - threshold), 0);
    });
  });

  describe('taxable windfalls', () => {
    // SS is unclaimed at 62 and the ladder window is later, so the windfall changes neither the
    // draw mix nor any conversion stacking base that year.
    const at = (I: FireInputs, age: number) => calcProjection(withSel(I, snap('CA'))).find(r => r.p1age === age)!;
    const WF = { label: 'Sale', amount: 150_000, person: 'p1' as const, age: 62, taxable: 1 as const };
    const LATE_LADDER: FireInputs = { ...RETIREE, p1RothConvertOn: 1 as const, p1RothConvertStartAge: 64, p1RothConvertEndAge: 68 };

    it('are taxed in the year they land (the true-up) without touching the conversion state tax', () => {
      const without = at(LATE_LADDER, 62);
      const withWf = at({ ...LATE_LADDER, windfalls: [WF] }, 62);
      expect(withWf.windfallAmt).toBe(150_000);
      const total = (r: typeof without) => r.ordinaryTax + r.ltcgTax + r.ssTax + r.addlStateTax;
      expect(total(withWf)).toBeGreaterThan(total(without));
      expect(withWf.convStateTax).toBe(0);
    });

    it('are taxed on top of the pay in a pre-retirement year too', () => {
      const without = at(LATE_LADDER, 50);
      const withWf = at({ ...LATE_LADDER, windfalls: [{ ...WF, age: 50 }] }, 50);
      const total = (r: typeof without) => r.ordinaryTax + r.ltcgTax + r.ssTax + r.addlStateTax;
      // At least the 22% bracket the pay already fills plus California's 9.3%, not the pay's average rate.
      expect(total(withWf) - total(without)).toBeGreaterThan(150_000 * 0.3);
      expect(withWf.convStateTax).toBe(0);
    });

    it('are taxed as the year\'s ordinary income, so the deposit is net of federal and state tax at the margin', () => {
      const withWf = at({ ...LATE_LADDER, windfalls: [WF] }, 62);
      const without = at(LATE_LADDER, 62);
      const netRate = 1 - (calcRetirementTaxRateParts(withWf.grossNeed, withSel(LATE_LADDER, snap('CA'))).total);
      // The average rate on spending understated the tax on a large windfall; the marginal rates on it are higher.
      expect(withWf.p1Taxable - without.p1Taxable).toBeLessThan(150_000 * netRate);
      expect(withWf.p1Taxable - without.p1Taxable).toBeGreaterThan(150_000 * 0.5);
    });
  });

  describe('Social Security state share', () => {
    const SS_RETIRED: FireInputs = { ...BASE, p1SSAge: 60, p2SSAge: 60 };
    const SS_WORKING: FireInputs = { ...BASE, ...NO_EARNINGS_TEST, p1SSAge: 62, p1RetireAge: 70, p2RetireAge: 70, p2SSAge: 70 };
    const rowAt = (I: FireInputs, sel: FireInputs['stateTaxSelection'], age: number) =>
      calcProjection(withSel(I, sel)).find(r => r.p1age === age)!;
    const mn = snap('MN');

    it('an SS-taxing state charges more ssTax than the same state with only taxesSocialSecurity flipped (retired)', () => {
      const taxed = rowAt(SS_RETIRED, mn, 60);
      const exempt = rowAt(SS_RETIRED, exemptSS(mn), 60);
      expect(taxed.p1ret).toBe(true);
      expect(exempt.ssTax).toBeGreaterThan(0);
      expect(taxed.ssTax).toBeGreaterThan(exempt.ssTax);
      const parts = calcRetirementTaxRateParts(taxed.grossNeed, withSel(SS_RETIRED, mn));
      expect(exempt.ssTax / taxed.ssTax).toBeCloseTo(parts.nonState / parts.total, 3);
    });

    it('the exempt clone charges exactly the non-state (federal) share, i.e. what a no-tax state charges (retired)', () => {
      expect(rowAt(SS_RETIRED, exemptSS(mn), 60).ssTax).toBe(rowAt(SS_RETIRED, snap('TX'), 60).ssTax);
    });

    it('same-year MAGI settlement of SS also uses the split rate', () => {
      const IRA: FireInputs = {
        ...SS_RETIRED, p2RetireAge: 58, p2SSAge: 58, p1TaxableBalance: 0, p2TaxableBalance: 0, p1CashBalance: 0,
        p1Trad401kBalance: 0, p2Trad401kBalance: 0, p1TradIraBalance: 900_000, p2TradIraBalance: 600_000,
        p1RothIraBalance: 0, p2RothIraBalance: 0, p1HsaBalance: 0, p2HsaBalance: 0,
        p1ContribRate: 0, p2ContribRate: 0, p1Match: 0, p2Match: 0, p1HSAEmployee: 0, p2HSAEmployee: 0, p1RothContrib: 0, p2RothContrib: 0,
      };
      const taxed = rowAt(IRA, mn, 60);
      const exempt = rowAt(IRA, exemptSS(mn), 60);
      expect(exempt.bothRet).toBe(true);
      expect(exempt.netDraw).toBeGreaterThan(0);
      expect(exempt.ssTax).toBe(rowAt(IRA, snap('TX'), 60).ssTax);
      expect(taxed.ssTax).toBeGreaterThan(exempt.ssTax);
    });

    it('holds in pre-retirement rows too: the fallback non-state share is federal plus FICA, not federal-only', () => {
      const taxed = rowAt(SS_WORKING, mn, 64);
      const exempt = rowAt(SS_WORKING, exemptSS(mn), 64);
      expect(taxed.p1ret).toBe(false);
      expect(exempt.ssTax).toBeGreaterThan(0);
      expect(taxed.ssTax).toBeGreaterThan(exempt.ssTax);
      // A no-tax state's accumulation total is exactly federal + FICA over gross.
      expect(exempt.ssTax).toBe(rowAt(SS_WORKING, snap('TX'), 64).ssTax);
    });

    it('banks pre-retirement SS at the split rate: exempt lands where a no-tax state does, taxed lands lower', () => {
      const taxed = rowAt(SS_WORKING, mn, 64);
      const exempt = rowAt(SS_WORKING, exemptSS(mn), 64);
      // Within a few dollars a year: selling shares to settle the year realises gain, which Minnesota taxes and Texas does not.
      expect(Math.abs(exempt.p1Taxable - rowAt(SS_WORKING, snap('TX'), 64).p1Taxable)).toBeLessThan(100);
      expect(taxed.p1Taxable).toBeLessThan(exempt.p1Taxable - 100);
    });

    it('Custom charges SS at the full blended rate, unchanged', () => {
      const custom = rowAt(SS_RETIRED, 'custom', 60);
      const unset = rowAt(SS_RETIRED, null, 60);
      expect(custom.ssTax).toBe(unset.ssTax);
      expect(custom.ssTax).toBeGreaterThan(rowAt(SS_RETIRED, snap('TX'), 60).ssTax);
    });
  });

  describe('Monte Carlo', () => {
    // Pre-retirement ladder years charge state tax out of the accumulating balances, so the
    // CA starting balance is strictly lower rather than equal.
    const PRE: FireInputs = { ...RETIREE, p1RothConvertAmt: 60_000, p1RothConvertOn: 1 as const, p1RothConvertStartAge: 45, p1RothConvertEndAge: 55 };

    it('CA success rate is at most TX with the same seed, from a strictly lower start balance', () => {
      const ca = calcMonteCarlo(withSel(PRE, snap('CA')), 300, 42)!;
      const tx = calcMonteCarlo(withSel(PRE, snap('TX')), 300, 42)!;
      expect(ca.startVal).toBeLessThan(tx.startVal);
      expect(ca.successRate).toBeLessThanOrEqual(tx.successRate);
    });
  });

  describe('snapshot is the only input the calc reads', () => {
    it('a newer bundle leaves the snapshot and calcProjection output unchanged until adopted', () => {
      const s2026 = snap('CA');
      const newerTable = {
        ...STATE_INCOME_TAX_TABLE,
        CA: { ...STATE_INCOME_TAX_TABLE.CA, figures: {
          ...STATE_INCOME_TAX_TABLE.CA.figures,
          mfj: { ...STATE_INCOME_TAX_TABLE.CA.figures.mfj, brackets: [{ over: 0, rate: 0.2 }] },
        } },
      };
      const before = calcProjection(withSel(RETIREE, s2026));
      const reselected = selectState(s2026, 'CA', newerTable, 2027);
      expect(reselected).toBe(s2026);
      expect(calcProjection(withSel(RETIREE, reselected))).toEqual(before);
      const adopted = materializeStateSnapshot('CA', newerTable, 2027);
      expect(calcProjection(withSel(RETIREE, adopted))).not.toEqual(before);
    });

    it('an edited snapshot figure flows into the projection', () => {
      const s = snap('CA');
      const edited: StateTaxSnapshot = { ...s, figures: { ...s.figures, mfj: { ...s.figures.mfj, brackets: [{ over: 0, rate: 0.2 }] } } };
      const a = calcProjection(withSel(RETIREE, s));
      const b = calcProjection(withSel(RETIREE, edited));
      expect(sum(b, 'addlStateTax')).toBeGreaterThan(sum(a, 'addlStateTax'));
    });
  });
});

describe('FIRE number under a selected state', () => {
  const snap = (code: StateCode) => materializeStateSnapshot(code);
  const withSel = (sel: FireInputs['stateTaxSelection'], over: Partial<FireInputs> = {}): FireInputs =>
    withDerivedTaxRates({ ...BASE, stateTaxSelection: sel, ...over });
  const noBrackets = (s: StateTaxSnapshot): StateTaxSnapshot => ({
    ...s,
    figures: { ...s.figures, mfj: { ...s.figures.mfj, brackets: [] }, single: { ...s.figures.single, brackets: [] } },
  });

  it('an SS-exempt state is unaffected by its brackets: CA equals CA with zero brackets', () => {
    expect(snap('CA').figures.taxesSocialSecurity).toBe(false);
    expect(fireNum(withSel(snap('CA')))).toBe(fireNum(withSel(noBrackets(snap('CA')))));
    expect(calcBridgeAdjustedFireTarget(withSel(snap('CA'))).target).toBe(calcBridgeAdjustedFireTarget(withSel(noBrackets(snap('CA')))).target);
  });

  it('an SS-exempt state equals the no-tax state', () => {
    expect(fireNum(withSel(snap('CA')))).toBe(fireNum(withSel(snap('TX'))));
  });

  it.each<StateCode>(['MN', 'UT'])('an SS-taxing state (%s) raises the FIRE number above a no-tax state', (code) => {
    expect(snap(code).figures.taxesSocialSecurity).toBe(true);
    expect(fireNum(withSel(snap(code)))).toBeGreaterThan(fireNum(withSel(snap('TX'))));
    expect(calcBridgeAdjustedFireTarget(withSel(snap(code))).target)
      .toBeGreaterThan(calcBridgeAdjustedFireTarget(withSel(snap('TX'))).target);
  });

  it('an SS-taxing state charges the blended accumulation rate on SS, the same expression as Custom', () => {
    const I = withSel(snap('MN'));
    const ss = householdSSBenefits(I);
    const ssIncome = ss.p1.spousal + ss.p2.spousal;
    const expected = Math.max(0, (I.annualSpend + I.p1MedicareCost + I.p2MedicareCost) - ssIncome + 0.85 * ssIncome * I.effectiveTaxRate) / I.swr;
    expect(fireNum(I)).toBe(expected);
  });

  it('an exempt state charges SS at exactly the injected non-state rate', () => {
    const I = withSel(snap('CA'));
    const ss = householdSSBenefits(I);
    const ssIncome = ss.p1.spousal + ss.p2.spousal;
    const expected = Math.max(0, (I.annualSpend + I.p1MedicareCost + I.p2MedicareCost) - ssIncome + 0.85 * ssIncome * I.effectiveNonStateTaxRate) / I.swr;
    expect(fireNum(I)).toBe(expected);
  });

  it('Custom and unset read effectiveTaxRate and ignore effectiveNonStateTaxRate', () => {
    for (const sel of [null, 'custom' as const]) {
      const I = withSel(sel);
      expect(fireNum({ ...I, effectiveNonStateTaxRate: 0 })).toBe(fireNum(I));
      expect(fireNum({ ...I, effectiveNonStateTaxRate: undefined as unknown as number })).toBe(fireNum(I));
    }
  });

  it('withDerivedTaxRates gives the real exempt-state FIRE number; a stale 0 silently understates it', () => {
    const derived = withSel(snap('CA'));
    const stale: FireInputs = { ...derived, effectiveNonStateTaxRate: 0 };
    expect(derived.effectiveNonStateTaxRate).toBeGreaterThan(0);
    expect(fireNum(derived)).toBeGreaterThan(fireNum(stale));
    expect(calcBridgeAdjustedFireTarget(derived).target).toBeGreaterThan(calcBridgeAdjustedFireTarget(stale).target);
  });

  it('a missing effectiveNonStateTaxRate (first launch after upgrade) reads as 0, never NaN', () => {
    const I = { ...withSel(snap('CA')), effectiveNonStateTaxRate: undefined as unknown as number };
    expect(Number.isFinite(fireNum(I))).toBe(true);
    expect(fireNum(I)).toBe(fireNum({ ...I, effectiveNonStateTaxRate: 0 }));
  });
});
