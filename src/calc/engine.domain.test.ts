import { describe, it, expect, vi, afterAll } from 'vitest';

// defaults.ts stamps several years from the clock at import time, so the clock is faked
// before the static imports below evaluate. Local noon: a date-only string is UTC midnight,
// which reads as the previous day (and on 1 January, the previous year) in US time zones.
const FILE_DATE = vi.hoisted(() => {
  const date = new Date(2026, 5, 1, 12);
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(date);
  return date;
});
import { calcProjection } from './projection.js';
import { calcMonteCarlo } from './montecarlo.js';
import { realRet, coastFIRE, grossFireNum, calcBridgeAdjustedFireTarget } from './fire.js';
import { calcEarliestFIRE } from './analysis.js';
import { RMD_TABLE, rmdStartAge } from './rmd.js';
import { projectionToCSV } from '../format/index.js';
import { DEF, AVERAGE_COUPLE_PRESET } from '../state/defaults.js';
import {
  RMD_AGE_PRE_1960,
  RMD_AGE_POST_1960,
  NIIT_RATE,
  MEDICARE_SURTAX_THRESHOLD_SINGLE,
  MEDICARE_SURTAX_THRESHOLD_MFJ,
  SECTION_121_EXCLUSION_MFJ,
  SECTION_121_EXCLUSION_SINGLE,
  GUARD_FLOOR_DEFAULT,
  GUARD_CEILING_DEFAULT,
  GK_SPEND_CUT,
  GK_SPEND_RAISE,
  GK_MIN_SPEND_MULTIPLE,
  GK_MAX_SPEND_MULTIPLE,
  IRMAA_MFJ_THRESHOLDS,
  IRMAA_SINGLE_THRESHOLDS,
  IRMAA_PART_B_MONTHLY,
  IRMAA_PART_D_MONTHLY,
} from '../constants/financial.js';
import { SHILLER_ANNUAL_REAL_RETURNS, SHILLER_START_YEAR } from '../data/shillerAnnualRealReturns.js';
import type { FireInputs, ProjectionRow } from '../types/index.js';

// These tests exercise the engine as a whole rather than one function at a time:
// a golden-master regression on the full year-by-year projection, cross-cutting
// invariants over a grid of scenarios, the constants the accuracy table documents,
// and the bundled Shiller dataset. calcProjection reads I.currentYear / I.p1Age /
// I.p2Age directly (deriveAges is not involved and uses the wall clock), so every
// scenario pins those explicitly to keep the golden fixtures stable year over year.

afterAll(() => {
  vi.useRealTimers();
});

const mk = (overrides: Partial<FireInputs>): FireInputs => ({ ...DEF, ...overrides });

const COUPLE: Partial<FireInputs> = {
  currentYear: 2026,
  p1Name: 'Alex',
  p2Name: 'Jordan',
  p1Age: 40,
  p2Age: 38,
  p1BirthYear: 1986,
  p2BirthYear: 1988,
  p1RetireAge: 60,
  p2RetireAge: 60,
  p1LifeExp: 90,
  p2LifeExp: 90,
  p1Salary: 120000,
  p2Salary: 100000,
  p1SalaryGrowth: 0.02,
  p2SalaryGrowth: 0.02,
  p1Trad401kBalance: 200000,
  p1RothIraBalance: 50000,
  p1TaxableBalance: 30000,
  p1HsaBalance: 10000,
  p1CashBalance: 30000,
  p2Trad401kBalance: 150000,
  p2RothIraBalance: 40000,
  p2TaxableBalance: 20000,
  p2HsaBalance: 8000,
  p2CashBalance: 0,
  p1ContribRate: 0.1,
  p1Match: 0.03,
  p1RothContrib: 7000,
  p1HSAEmployee: 3850,
  p2ContribRate: 0.1,
  p2Match: 0.03,
  p2RothContrib: 7000,
  p2HSAEmployee: 3850,
  p1SS: 28000,
  p2SS: 22000,
  p1SSAge: 67,
  p2SSAge: 67,
  p1HCCost: 12000,
  p2HCCost: 12000,
  p1MedicareCost: 4000,
  p2MedicareCost: 4000,
  annualSpend: 100000,
  swr: 0.04,
  currentAnnualSpend: 120000,
  returnAccum: 0.07,
  returnRetire: 0.05,
  inflation: 0.03,
  returnStdDev: 0.12,
  healthcareInflationExcess: 0,
  housingInflationExcess: 0,
  effectiveTaxRate: 0.25,
  guardFloor: 0.85,
  guardCeiling: 1.2,
};

function goldenScenarios(def: FireInputs, preset: Partial<FireInputs>) {
  const make = (overrides: Partial<FireInputs>): FireInputs => ({ ...def, ...overrides });
  const presetPin: Partial<FireInputs> = {
    ...preset,
    currentYear: 2026,
    p1Age: 30,
    p2Age: 30,
    p1NqdcDeferrals: preset.p1NqdcDeferrals?.map((d) => ({ ...d, payoutYear: 2034 })),
    p1InheritedIraEntries: preset.p1InheritedIraEntries?.map((e) => ({ ...e, decedentDeathYear: 2024 })),
    p1RothFirstContributionYear: 2019,
    p2RothFirstContributionYear: 2021,
    p1RothConversions: preset.p1RothConversions?.map((c) => ({ ...c, year: 2023 })),
    p1SimpleFirstContribYear: 2026,
    p2SimpleFirstContribYear: 2026,
  };
  return {
    presetPin,
    base: make(COUPLE),
    averageCouple: make(presetPin),
    earlyRetiree: make({
      ...presetPin,
      p1RetireAge: 52,
      p2RetireAge: 52,
      rothMode: 'fill' as const, rothConvertFillTarget: 40000,
      p1RothConvertOn: 1 as const, p1RothConvertStartAge: 52,
      p1RothConvertEndAge: 63,
      sepp72tEnabled: 1,
      sepp72tStartAge: 52,
      sepp72tAnnualAmount: 30000,
      sepp72tAccountBalance: 200000,
    }),
    // Fill-to-target conversions in a year that also draws pre-tax and starts Social Security: the sizing search
    // has to land on the target in every conversion year, including once benefits cover most of spending.
    rothFill: make({
      ...presetPin,
      p1RetireAge: 55,
      p2RetireAge: 55,
      rothMode: 'fill' as const, rothConvertFillTarget: 110000,
      p1RothConvertOn: 1 as const, p1RothConvertStartAge: 55,
      p1RothConvertEndAge: 70,
    }),
    // Exercises the SSA excess-spousal rule and its timing: Jordan (PIA 5,000) claims their own
    // benefit at 62 (3,500), but Alex (PIA 40,000) does not file until 67, when Jordan is 65 —
    // so the spousal excess (20,000 − 5,000) is paid reduced for age 65, not age 62.
    lowEarnerSpouse: make({
      ...COUPLE,
      p2Salary: 25000,
      p2SS: 3500,
      p2SSAge: 62,
      p1SS: 40000,
      p1SSAge: 67,
    }),
  };
}

const {
  presetPin: PRESET_PIN,
  base,
  averageCouple,
  earlyRetiree,
  rothFill,
  lowEarnerSpouse,
} = goldenScenarios(DEF, AVERAGE_COUPLE_PRESET);

const mcSummary = (mc: NonNullable<ReturnType<typeof calcMonteCarlo>>) => ({
  successRate: mc.successRate,
  flexSuccessRate: mc.flexSuccessRate,
  medianCutYears: mc.medianCutYears,
  startVal: mc.startVal,
  mode: mc.mode,
  p50First: mc.bands.p50[0],
  p50Last: mc.bands.p50[mc.bands.p50.length - 1],
});

const numericFields = (row: ProjectionRow): [string, number][] =>
  Object.entries(row).filter(([, v]) => typeof v === 'number') as [string, number][];

// Balances and money amounts that can never legitimately be negative. Draw-order
// rounding (r2 on each component separately) can leave a cent or two of slack, so
// the assertion allows -1.
const NON_NEGATIVE_FIELDS = [
  'p1k401', 'p1Roth', 'p1Taxable', 'p1HSA', 'p1Cash',
  'p2k401', 'p2Roth', 'p2Taxable', 'p2HSA', 'p2Cash',
  'p1Total', 'p2Total', 'combined',
  'fireTarget', 'pctFunded', 'totalHC',
  'netDraw', 'grossNeed', 'totalRmd', 'p1Rmd', 'p2Rmd',
  'ltcgTax', 'ordinaryTax', 'ssTax', 'niit', 'irmaaSurcharge',
  'earlyWithdrawalPenalty', 'convTaxCost',
] as const;

// FIRE-number estimator vs. full-projection survival. `fundedAge` is the first retirement age
// whose portfolio at retirement reaches the bridge-adjusted target (spend ÷ SWR plus bridge
// costs); `survivalAge` is the first age whose projection still has drawable money (cash
// excluded: it sits outside the drawdown waterfall) at the end of both life expectancies.
// A positive gap means the target says "done" before the projection actually survives.
// These are measurements, not goals: a spend ÷ SWR number cannot see the 10% early-withdrawal
// penalty or tax on pre-tax draws before 59½, nor that a 40-year retirement outlasts the
// 30-year horizon the 4% rule was calibrated on, so long-horizon, pre-tax-heavy households
// land several years optimistic. The bounds fail loudly if either estimator drifts.
function retirementAges(I: FireInputs): { fundedAge: number | null; survivalAge: number | null } {
  const lifeEnd = Math.max(I.p1LifeExp || 90, I.p2LifeExp || 90);
  const diff = (I.p2Age || 0) - (I.p1Age || 0);
  let fundedAge: number | null = null;
  let survivalAge: number | null = null;
  for (let R = Math.max(I.p1Age || 30, 1); R <= lifeEnd - 5; R++) {
    const S = { ...I, p1RetireAge: R, p2RetireAge: R + diff };
    const proj = calcProjection(S, R, R + diff);
    const atRetirement = proj.find((r) => r.p1age === R) || proj[proj.length - 1];
    const last = proj[proj.length - 1];
    if (fundedAge === null && atRetirement.combined >= calcBridgeAdjustedFireTarget(S).target) fundedAge = R;
    if (survivalAge === null && last.combined - last.p1Cash - last.p2Cash > 0) survivalAge = R;
    if (fundedAge !== null && survivalAge !== null) break;
  }
  return { fundedAge, survivalAge };
}

describe('FIRE-number vs projection survival (consistency diagnostic)', () => {
  const pinned: [string, FireInputs, number, number][] = [
    ['base', base, 59, 59],
    ['low-earner-spouse', lowEarnerSpouse, 59, 59],
    ['average-couple', averageCouple, 48, 54],
    ['early-retiree', earlyRetiree, 48, 53],
  ];

  for (const [name, scenario, funded, survival] of pinned) {
    it(`${name}: target says ${funded}, projection survives from ${survival}`, () => {
      expect(retirementAges(scenario)).toEqual({ fundedAge: funded, survivalAge: survival });
    });

    it(`${name}: calcEarliestFIRE is the projection-survival age`, () => {
      expect(calcEarliestFIRE(scenario)).toBe(survival);
    });
  }

  it('stays within −3 / +7 years of the projection across swr and spend variations', () => {
    const variants: Partial<FireInputs>[] = [
      { ...COUPLE, swr: 0.03 }, { ...COUPLE, swr: 0.05 }, { ...COUPLE, p2Enabled: 0 },
      { ...COUPLE, annualSpend: 150000 }, { ...COUPLE, annualSpend: 60000 },
      { ...PRESET_PIN, swr: 0.03 }, { ...PRESET_PIN, swr: 0.05 },
      { ...PRESET_PIN, annualSpend: 60000 }, { ...PRESET_PIN, annualSpend: 120000 },
    ];
    for (const v of variants) {
      const { fundedAge, survivalAge } = retirementAges(mk(v));
      expect(fundedAge).not.toBeNull();
      expect(survivalAge).not.toBeNull();
      const gap = survivalAge! - fundedAge!;
      expect(gap, JSON.stringify(v).slice(0, 80)).toBeGreaterThanOrEqual(-3);
      expect(gap, JSON.stringify(v).slice(0, 80)).toBeLessThanOrEqual(7);
    }
  });
});

const stableFloats = (csv: string) =>
  csv.replace(/-?\d+\.\d{9,}(?:e[+-]?\d+)?/g, (n) => String(Number(Number(n).toPrecision(10))));

describe('golden master — deterministic projection regression', () => {
  const scenarios: [string, FireInputs][] = [
    ['base', base],
    ['average-couple', averageCouple],
    ['early-retiree', earlyRetiree],
    ['roth-fill', rothFill],
    ['low-earner-spouse', lowEarnerSpouse],
  ];

  for (const [name, scenario] of scenarios) {
    it(`${name} projection matches the committed fixture`, async () => {
      const csv = stableFloats(projectionToCSV(calcProjection(scenario)));
      await expect(csv).toMatchFileSnapshot(`./__fixtures__/golden-${name}.csv`);
    });
  }

  it('Monte Carlo summary is stable for the average-couple scenario', async () => {
    const mc = calcMonteCarlo(averageCouple);
    expect(mc).not.toBeNull();
    await expect(JSON.stringify(mcSummary(mc!), null, 2)).toMatchFileSnapshot(
      './__fixtures__/golden-montecarlo.json',
    );
  });

  it('produces the same projections and Monte Carlo summary at two different clock dates', async () => {
    const goldenAt = async (date: Date) => {
      vi.resetModules();
      vi.useFakeTimers({ toFake: ['Date'] });
      vi.setSystemTime(date);
      const defaults = await import('../state/defaults.js');
      const projection = await import('./projection.js');
      const montecarlo = await import('./montecarlo.js');
      const format = await import('../format/index.js');
      const s = goldenScenarios(defaults.DEF, defaults.AVERAGE_COUPLE_PRESET);
      const mc = montecarlo.calcMonteCarlo(s.averageCouple);
      expect(mc).not.toBeNull();
      return {
        csv: Object.fromEntries(
          ([['base', s.base], ['average-couple', s.averageCouple], ['early-retiree', s.earlyRetiree], ['roth-fill', s.rothFill], ['low-earner-spouse', s.lowEarnerSpouse]] as const)
            .map(([name, scenario]) => [name, format.projectionToCSV(projection.calcProjection(scenario))]),
        ),
        mc: mcSummary(mc!),
      };
    };
    try {
      const first = await goldenAt(new Date(2026, 5, 1, 12));
      const second = await goldenAt(new Date(2027, 0, 2, 12));
      expect(second).toEqual(first);
      expect(first).toEqual({
        csv: Object.fromEntries(scenarios.map(([name, scenario]) => [name, projectionToCSV(calcProjection(scenario))])),
        mc: mcSummary(calcMonteCarlo(averageCouple)!),
      });
    } finally {
      vi.setSystemTime(FILE_DATE);
    }
  });

  it('Monte Carlo is deterministic for a fixed seed', () => {
    expect(calcMonteCarlo(base, 200, 42)).toEqual(calcMonteCarlo(base, 200, 42));
  });

  it('the deterministic projection is a pure function of its input', () => {
    expect(calcProjection(base)).toEqual(calcProjection(base));
  });
});

describe('projection invariants', () => {
  const grid: [string, FireInputs][] = [
    ['average-couple', averageCouple],
    ['early-retiree', earlyRetiree],
    ['roth-fill', rothFill],
    ...([0.02, 0.05, 0.07, 0.1] as const).map(
      (r): [string, FireInputs] => [`returnAccum=${r}`, mk({ ...COUPLE, returnAccum: r })],
    ),
    ...([60000, 100000, 160000] as const).map(
      (s): [string, FireInputs] => [`annualSpend=${s}`, mk({ ...COUPLE, annualSpend: s })],
    ),
    ...([50, 55, 60, 67] as const).map(
      (a): [string, FireInputs] => [`retireAge=${a}`, mk({ ...COUPLE, p1RetireAge: a, p2RetireAge: a })],
    ),
    ...([0.01, 0.03, 0.06] as const).map(
      (i): [string, FireInputs] => [`inflation=${i}`, mk({ ...COUPLE, inflation: i })],
    ),
    ['single-filer', mk({ ...COUPLE, p2Enabled: 0, filingStatus: 'single' })],
  ];

  for (const [name, scenario] of grid) {
    const rows = calcProjection(scenario);

    it(`${name}: every numeric field of every row is finite`, () => {
      for (const row of rows) {
        for (const [key, value] of numericFields(row)) {
          expect(Number.isFinite(value), `${name} year ${row.year} field ${key}`).toBe(true);
        }
      }
    });

    it(`${name}: balances and money amounts never go negative`, () => {
      for (const row of rows) {
        for (const key of NON_NEGATIVE_FIELDS) {
          expect(row[key], `${name} year ${row.year} field ${key}`).toBeGreaterThanOrEqual(-1);
        }
      }
    });

    it(`${name}: net-worth totals are internally consistent`, () => {
      for (const row of rows) {
        const p1Parts = row.p1k401 + row.p1TradIra + row.p1Roth + row.p1Taxable + row.p1HSA + row.p1Cash + row.p1457b + row.p1Solo401k + row.p1SepIra + row.p1SimpleIra;
        const p2Parts = row.p2k401 + row.p2TradIra + row.p2Roth + row.p2Taxable + row.p2HSA + row.p2Cash + row.p2457b + row.p2Solo401k + row.p2SepIra + row.p2SimpleIra;
        expect(Math.abs(row.p1Total - p1Parts)).toBeLessThanOrEqual(3);
        expect(Math.abs(row.p2Total - p2Parts)).toBeLessThanOrEqual(3);
        expect(Math.abs(row.combined - (row.p1Total + row.p2Total))).toBeLessThanOrEqual(1);
      }
    });

    it(`${name}: ages and years advance by exactly one per row`, () => {
      for (let i = 1; i < rows.length; i++) {
        expect(rows[i].year - rows[i - 1].year).toBe(1);
        expect(rows[i].p1age - rows[i - 1].p1age).toBe(1);
        expect(rows[i].p2age - rows[i - 1].p2age).toBe(1);
      }
      const yearsLeft = Math.max(scenario.p1LifeExp - scenario.p1Age, scenario.p2Enabled !== 0 ? scenario.p2LifeExp - scenario.p2Age : 0);
      expect(rows.length).toBe(yearsLeft + 1);
    });

    it(`${name}: no RMD before the SECURE 2.0 start age`, () => {
      const p1Start = rmdStartAge(scenario.p1BirthYear);
      const p2Start = rmdStartAge(scenario.p2BirthYear);
      for (const row of rows) {
        if (row.p1age < p1Start && row.p2age < p2Start) {
          expect(row.totalRmd, `${name} year ${row.year}`).toBe(0);
        }
      }
    });

    it(`${name}: Social Security does not pay out before the claim age`, () => {
      for (const row of rows) {
        if (scenario.p1SS > 0 && row.p1age < scenario.p1SSAge) expect(row.p1ss).toBe(0);
        if (scenario.p2SS > 0 && scenario.p2Enabled !== 0 && row.p2age < scenario.p2SSAge) {
          expect(row.p2ss).toBe(0);
        }
      }
    });
  }

  it('BASE (no early draw, SEPP off) never charges an early-withdrawal penalty', () => {
    for (const row of calcProjection(base)) {
      expect(row.earlyWithdrawalPenalty).toBe(0);
    }
  });

  it('retiring at 50 with a pre-59½ pre-tax draw does charge the penalty at least once', () => {
    const rows = calcProjection(mk({ ...COUPLE, p1RetireAge: 50, p2RetireAge: 50 }));
    expect(rows.some((r) => r.earlyWithdrawalPenalty > 0)).toBe(true);
  });

  it('BASE accumulates RMDs somewhere after age 73', () => {
    const total = calcProjection(base).reduce((sum, r) => sum + r.totalRmd, 0);
    expect(total).toBeGreaterThan(0);
  });

  it('higher accumulation return never leaves less money at the end', () => {
    const ending = ([0.02, 0.05, 0.07, 0.1] as const).map((r) => {
      const rows = calcProjection(mk({ ...COUPLE, returnAccum: r }));
      return rows[rows.length - 1].combined;
    });
    // Two low-return plans can both run to the same floor once the younger partner's last years are projected.
    for (let i = 1; i < ending.length; i++) {
      expect(ending[i]).toBeGreaterThanOrEqual(ending[i - 1]);
    }
    expect(ending[ending.length - 1]).toBeGreaterThan(ending[0]);
  });

  it('higher spending never leaves more money at the end', () => {
    const ending = ([60000, 100000, 160000] as const).map((s) => {
      const rows = calcProjection(mk({ ...COUPLE, annualSpend: s }));
      return rows[rows.length - 1].combined;
    });
    for (let i = 1; i < ending.length; i++) {
      expect(ending[i]).toBeLessThanOrEqual(ending[i - 1]);
    }
  });

  it('retiring later never leaves less money at the end', () => {
    const ending = ([55, 60, 65] as const).map((a) => {
      const rows = calcProjection(mk({ ...COUPLE, p1RetireAge: a, p2RetireAge: a }));
      return rows[rows.length - 1].combined;
    });
    for (let i = 1; i < ending.length; i++) {
      expect(ending[i]).toBeGreaterThanOrEqual(ending[i - 1]);
    }
  });

  it('with a zero real return and no contributions, pre-retirement balances stay flat', () => {
    // returnAccum === inflation makes the Fisher real return exactly 0.
    const frozen = mk({
      ...COUPLE,
      p1Salary: 0,
      p2Salary: 0,
      p1ContribRate: 0,
      p2ContribRate: 0,
      p1RothContrib: 0,
      p2RothContrib: 0,
      p1HSAEmployee: 0,
      p2HSAEmployee: 0,
      p1Match: 0,
      p2Match: 0,
      returnAccum: 0.03,
      returnRetire: 0.03,
      inflation: 0.03,
      healthcareInflationExcess: 0,
      housingInflationExcess: 0,
    });
    const preRetire = calcProjection(frozen).filter((r) => !r.p1ret && !r.p2ret);
    for (let i = 1; i < preRetire.length; i++) {
      expect(Math.abs(preRetire[i].combined - preRetire[0].combined)).toBeLessThanOrEqual(5);
    }
  });

  it('honors literal 0% return and 0% inflation — pre-retirement balances stay flat, not grown at the defaults', () => {
    const frozen = mk({
      ...COUPLE,
      p1Salary: 0,
      p2Salary: 0,
      p1ContribRate: 0,
      p2ContribRate: 0,
      p1RothContrib: 0,
      p2RothContrib: 0,
      p1HSAEmployee: 0,
      p2HSAEmployee: 0,
      p1Match: 0,
      p2Match: 0,
      returnAccum: 0,
      returnRetire: 0,
      inflation: 0,
      healthcareInflationExcess: 0,
      housingInflationExcess: 0,
    });
    const preRetire = calcProjection(frozen).filter((r) => !r.p1ret && !r.p2ret);
    expect(preRetire.length).toBeGreaterThan(2);
    for (let i = 1; i < preRetire.length; i++) {
      expect(Math.abs(preRetire[i].combined - preRetire[0].combined)).toBeLessThanOrEqual(5);
    }
  });
});

describe('documented constants & formulas (docs/features.md accuracy table)', () => {
  it('ships the current-year IRS defaults the table documents', () => {
    expect(DEF.irs401kLimit).toBe(25500);
    expect(DEF.irs401kCatchupLimit).toBe(8500);
    expect(DEF.irs401kSuperCatchupLimit).toBe(11750);
    expect(DEF.irsIraLimit).toBe(7500);
    expect(DEF.stdDeductionMFJ).toBe(33200);
    expect(DEF.stdDeductionSingle).toBe(16600);
    expect(DEF.stdDeductionAgedAddlMFJ).toBe(1700);
    expect(DEF.stdDeductionAgedAddlSingle).toBe(2100);
    expect(DEF.ssWageBase).toBe(192300);
    expect(DEF.ssEarningsTestLower).toBe(25560);
    expect(DEF.ssEarningsTestHigher).toBe(67920);
    expect(DEF.rothPhaseoutMFJLo).toBe(250000);
    expect(DEF.rothPhaseoutMFJHi).toBe(260000);
    expect(DEF.rothPhaseoutSingleLo).toBe(158000);
    expect(DEF.rothPhaseoutSingleHi).toBe(173000);
    expect(DEF.acaFPLBase).toBe(15960);
    expect(DEF.acaFPLPerPerson).toBe(5680);
    expect(DEF.irsHsaSelfLimit).toBe(4500);
    expect(DEF.irsHsaFamilyLimit).toBe(9000);
    expect(DEF.irsHsaCatchupLimit).toBe(1000);
    expect(DEF.irsSimpleLimit).toBe(17500);
    expect(DEF.irsSimpleCatchupLimit).toBe(4000);
    expect(DEF.irsSimpleSuperCatchupLimit).toBe(5250);
    expect(DEF.irs401aSeventeenLimit).toBe(375000);
    expect(DEF.taxBracketsMFJ).toEqual([25_600, 104_050, 218_250, 416_650, 529_100, 793_650]);
    expect(DEF.taxBracketsSingle).toEqual([12_800, 52_025, 109_125, 208_325, 264_550, 661_375]);
    expect(DEF.ltcgBracketsMFJ).toEqual([102_100, 633_600]);
    expect(DEF.ltcgBracketsSingle).toEqual([51_050, 563_200]);
    expect(DEF.irmaaMFJThresholds).toEqual(IRMAA_MFJ_THRESHOLDS);
    expect(DEF.irmaaSingleThresholds).toEqual(IRMAA_SINGLE_THRESHOLDS);
    expect(DEF.irmaaPartBSurcharges).toEqual(IRMAA_PART_B_MONTHLY);
    expect(DEF.irmaaPartDSurcharges).toEqual(IRMAA_PART_D_MONTHLY);
  });

  it('ships the statutory figures the table documents', () => {
    expect(RMD_AGE_PRE_1960).toBe(73);
    expect(RMD_AGE_POST_1960).toBe(75);
    expect(NIIT_RATE).toBe(0.038);
    expect(MEDICARE_SURTAX_THRESHOLD_SINGLE).toBe(200000);
    expect(MEDICARE_SURTAX_THRESHOLD_MFJ).toBe(250000);
    expect(SECTION_121_EXCLUSION_MFJ).toBe(500000);
    expect(SECTION_121_EXCLUSION_SINGLE).toBe(250000);
    expect(GUARD_FLOOR_DEFAULT).toBe(0.8);
    expect(GUARD_CEILING_DEFAULT).toBe(1.2);
    expect(GK_SPEND_CUT).toBe(0.9);
    expect(GK_SPEND_RAISE).toBe(1.1);
    expect(GK_MIN_SPEND_MULTIPLE).toBe(0.75);
    expect(GK_MAX_SPEND_MULTIPLE).toBe(1.5);
  });

  it('RMD Uniform Lifetime divisors match IRS Pub. 590-B, no clamp — bottoms out at 2.0 at 120+', () => {
    expect(RMD_TABLE[73]).toBe(26.5);
    expect(RMD_TABLE[75]).toBe(24.6);
    expect(RMD_TABLE[100]).toBe(6.4);
    expect(RMD_TABLE[104]).toBe(4.9);
    expect(RMD_TABLE[110]).toBe(3.5);
    expect(RMD_TABLE[120]).toBe(2.0);
  });

  it('rmdStartAge respects the 1960 birth-year boundary', () => {
    expect(rmdStartAge(1959)).toBe(73);
    expect(rmdStartAge(1960)).toBe(75);
  });

  it('realRet is the Fisher equation', () => {
    for (const [n, i] of [
      [0.07, 0.03],
      [0.05, 0.03],
      [0.1, 0.02],
    ] as const) {
      const I = mk({ returnAccum: n, inflation: i });
      expect(realRet(I, 'accum')).toBeCloseTo((1 + n) / (1 + i) - 1, 12);
    }
  });

  it('coastFIRE discounts the gross FIRE number at the real return', () => {
    const yrs = 20;
    const expected = grossFireNum(base) / Math.pow(1 + realRet(base, 'accum'), yrs);
    expect(coastFIRE(base, base.p1Age + yrs, base.p1Age)).toBeCloseTo(expected, 6);
  });
});

describe('bundled dataset sanity — Shiller real returns', () => {
  const data = SHILLER_ANNUAL_REAL_RETURNS;

  it('covers 1872 through 2025 with no gaps', () => {
    expect(SHILLER_START_YEAR).toBe(1872);
    expect(data.length).toBe(154);
    expect(SHILLER_START_YEAR + data.length - 1).toBe(2025);
  });

  it('every entry is a finite number in a plausible annual range', () => {
    for (let idx = 0; idx < data.length; idx++) {
      const v = data[idx];
      expect(typeof v, `year ${SHILLER_START_YEAR + idx}`).toBe('number');
      expect(Number.isFinite(v), `year ${SHILLER_START_YEAR + idx}`).toBe(true);
      expect(v).toBeGreaterThan(-0.6);
      expect(v).toBeLessThan(0.7);
    }
  });

  it('the long-run arithmetic mean matches historical real equity returns', () => {
    const mean = data.reduce((sum, v) => sum + v, 0) / data.length;
    expect(mean).toBeGreaterThan(0.04);
    expect(mean).toBeLessThan(0.11);
  });

  it('the series sum is unchanged (guards against an accidental edit to the data)', () => {
    const sum = data.reduce((acc, v) => acc + v, 0);
    expect(sum).toBeCloseTo(13.304137, 4);
  });
});

describe('rate fallbacks — source guard', () => {
  const sources = import.meta.glob(['../**/*.ts', '../**/*.tsx', '!../**/*.test.*', '!../**/*.d.ts'], {
    query: '?raw',
    import: 'default',
    eager: true,
  }) as Record<string, string>;

  it('never falls back a rate with `||` to a nonzero default, which would swallow a deliberate 0%', () => {
    const offenders = Object.entries(sources).flatMap(([file, text]) =>
      text.split('\n').flatMap((line, i) =>
        /\.(inflation|returnAccum|returnRetire)\s*\|\|\s*[A-Za-z0-9_.]*[1-9A-Z]/.test(line) ? [`${file}:${i + 1}`] : [],
      ),
    );
    expect(offenders).toEqual([]);
  });
});
