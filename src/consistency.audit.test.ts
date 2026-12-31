import { describe, it, expect, vi, afterAll, beforeEach } from 'vitest';

// defaults.ts stamps several years from the clock at import time, so the clock is faked before
// the static imports below evaluate (same approach as engine.domain.test.ts). Local noon, since a
// date-only string is UTC midnight and reads as the previous day in US time zones.
vi.hoisted(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date(2026, 5, 1, 12));
});

import { BASE } from './calc/__fixtures__/baseInputs';
import {
  calcProjection, calcCashFlow, buildCashFlowSankey, calcNetWorth, calcBridgeAdjustedFireTarget, fireNum, planCoastFIRE,
  retirementRow, steadyStateNetDraw, withDerivedTaxRates, realRet, emergencyFund, rowAtAge, calcMonteCarlo, calcEarliestFIRE,
  calcEarliestFIREMC, retirementDrawPreSS, annualNeedPreSS,
} from './calc/engine';
import { runMonteCarloChunk, mergeMonteCarlo } from './calc/montecarlo';
import { TRACE_METRICS, type TraceId } from './calc/trace/metrics';
import { TRACES, sameValue } from './trace/registry';
import { tracePlanSuccess } from './calc/trace/successTree';
import { traceEarliestFire } from './calc/trace/earliestTree';
import type { TraceNode } from './calc/trace/types';
import { buildPlanReport, buildInputSections, isReportable } from './report/buildPlanReport';
import { INPUT_GROUPS, sectionKeys } from './tabs/inputs/sections';
import * as inputFields from './tabs/inputFields';
import { lookupFieldDef, type FieldDef } from './tabs/inputFields';
import { withPersonNames } from './tabs/inputs/shared';
import { summarizeProjection } from './tabs/Compare';
import {
  getPlanAlerts, getInputWarnings, getSetupWarning, computeSavingsRate, assumptionsWarning, homeInputsWarning,
  salaryGrowthWarning, hsaQualifiedMedicalSpendWarning,
} from './utils/planWarnings';
import { migrateFigures } from './state/figureMigration';
import {
  DEF, AVERAGE_COUPLE_PRESET, CURRENT_YEAR_DEFAULTS, DEFAULTS_BY_YEAR, DEFAULTS_VINTAGE, LEGALLY_SOURCED_DEFAULT_KEYS, valuesEqual,
} from './state/defaults';
import { stampOf } from './state/storage';
import { materializeStateSnapshot } from './state/stateTaxSnapshot';
import { STATE_INCOME_TAX_TABLE, STATE_TAX_TABLE_YEAR } from './constants/stateIncomeTax';
import { FLAGS } from './flags';
import { retiredRows, taxChartSeries } from './utils/taxChartSeries';
import { fmtApprox, fmtK, fmtSuccess, fmtWholePct } from './format/index';
import {
  SAVINGS_RATE_LOW, MC_CAUTION_THRESHOLD, FUNDED_FRACTION_OK, SWR_WIZARD_HIGH, ZERO_BALANCES_CHECK_AGE, SPEND_INCOME_RATIO_HIGH,
  MORTGAGE_RATE_SUSPECT, SEPP_AFR_SAFE_HARBOR, HSA_SPEND_VS_HC_COST_MULTIPLE, SALARY_GROWTH_SUSPECT, RETURN_ASSUMPTION_HIGH,
  INFLATION_SUSPECT_LOW, INFLATION_SUSPECT_HIGH, SWR_CAUTION, EARLY_WITHDRAWAL_AGE, MC_DEFAULT_ITERATIONS, MC_CHUNKS,
  MEDICARE_ELIGIBLE_AGE,
} from './constants/financial';
import type { FireInputs, ProjectionRow, MonteCarloResult, EarliestFireResult } from './types/index';

afterAll(() => {
  vi.useRealTimers();
});

// ---------------------------------------------------------------------------------------------
// Scenarios. The four golden scenarios are rebuilt exactly as engine.domain.test.ts builds them.
// ---------------------------------------------------------------------------------------------

const mk = (overrides: Partial<FireInputs>): FireInputs => ({ ...DEF, ...overrides });

const COUPLE: Partial<FireInputs> = {
  currentYear: 2026, p1Name: 'Alex', p2Name: 'Jordan', p1Age: 40, p2Age: 38, p1BirthYear: 1986, p2BirthYear: 1988,
  p1RetireAge: 60, p2RetireAge: 60, p1LifeExp: 90, p2LifeExp: 90, p1Salary: 120000, p2Salary: 100000,
  p1SalaryGrowth: 0.02, p2SalaryGrowth: 0.02, p1Trad401kBalance: 200000, p1RothIraBalance: 50000, p1TaxableBalance: 30000,
  p1HsaBalance: 10000, p1CashBalance: 30000, p2Trad401kBalance: 150000, p2RothIraBalance: 40000, p2TaxableBalance: 20000,
  p2HsaBalance: 8000, p2CashBalance: 0, p1ContribRate: 0.1, p1Match: 0.03, p1RothContrib: 7000, p1HSAEmployee: 3850,
  p2ContribRate: 0.1, p2Match: 0.03, p2RothContrib: 7000, p2HSAEmployee: 3850,
  p1SS: 28000, p2SS: 22000, p1SSAge: 67, p2SSAge: 67, p1HCCost: 12000, p2HCCost: 12000, p1MedicareCost: 4000,
  p2MedicareCost: 4000, annualSpend: 100000, swr: 0.04, currentAnnualSpend: 120000, returnAccum: 0.07, returnRetire: 0.05,
  inflation: 0.03, returnStdDev: 0.12, healthcareInflationExcess: 0, housingInflationExcess: 0, effectiveTaxRate: 0.25,
  guardFloor: 0.85, guardCeiling: 1.2,
};

const PRESET_PIN: Partial<FireInputs> = {
  ...AVERAGE_COUPLE_PRESET,
  currentYear: 2026,
  p1Age: 30,
  p2Age: 30,
  p1NqdcDeferrals: AVERAGE_COUPLE_PRESET.p1NqdcDeferrals?.map((d) => ({ ...d, payoutYear: 2034 })),
  p1InheritedIraEntries: AVERAGE_COUPLE_PRESET.p1InheritedIraEntries?.map((e) => ({ ...e, decedentDeathYear: 2024 })),
  p1RothFirstContributionYear: 2019,
  p2RothFirstContributionYear: 2021,
  p1RothConversions: AVERAGE_COUPLE_PRESET.p1RothConversions?.map((c) => ({ ...c, year: 2023 })),
  p1SimpleFirstContribYear: 2026,
  p2SimpleFirstContribYear: 2026,
};

const golden = {
  base: mk(COUPLE),
  'average-couple': mk(PRESET_PIN),
  'early-retiree': mk({
    ...PRESET_PIN, p1RetireAge: 52, p2RetireAge: 52, rothMode: 'fill' as const, rothConvertFillTarget: 40000, p1RothConvertOn: 1 as const, p1RothConvertStartAge: 52, p1RothConvertEndAge: 63,
    sepp72tEnabled: 1, sepp72tStartAge: 52, sepp72tAnnualAmount: 30000, sepp72tAccountBalance: 200000,
  }),
  'low-earner-spouse': mk({ ...COUPLE, p2Salary: 25000, p2SS: 3500, p2SSAge: 62, p1SS: 40000, p1SSAge: 67 }),
} satisfies Record<string, FireInputs>;
const GOLDEN: [string, FireInputs][] = Object.entries(golden);

const app = (I: FireInputs): FireInputs => withDerivedTaxRates(I);

// "the average-couple preset" as the app loads it, with the ages pinned to the faked clock.
const AVG = app(golden['average-couple']);
const BASE_APP = app({ ...BASE });

const near = (a: number, b: number, tol: number) => (Number.isNaN(a) && Number.isNaN(b)) || Math.abs(a - b) <= tol;
const flatten = (n: TraceNode): TraceNode[] => [n, ...(n.children ?? []).flatMap(flatten)];

beforeEach(() => {
  vi.setSystemTime(new Date(2026, 5, 1, 12));
});

// ---------------------------------------------------------------------------------------------
// C01  Trace trees equal the engine number they explain
// ---------------------------------------------------------------------------------------------

const TRACE_SCENARIOS: [string, FireInputs][] = [
  ['BASE fixture', BASE_APP],
  ['golden base couple', app(golden.base)],
  ['golden average couple', AVG],
  ['golden early retiree (Roth ladder + SEPP)', app(golden['early-retiree'])],
  ['golden low-earner spouse', app(golden['low-earner-spouse'])],
  ['BASE with the partner off', app({ ...BASE, p2Enabled: 0 })],
];

// The engine number each tree root claims to explain, computed here straight from the engine
// (not through TRACE_METRICS.compute, which is what the tree is already built against).
// Ids absent from this table are checked against TRACE_METRICS.compute only. A node whose
// value comes out of the whole projection (flagged `opaque` in the tree) has no children-sum
// check; its root is still compared with the engine number below.
const ENGINE_NUMBER: Partial<Record<TraceId, (I: FireInputs, proj: ProjectionRow[]) => number>> = {
  fireTarget: (_I, p) => p[0].fireTarget,
  portfolioNow: (_I, p) => p[0].combined,
  fundedNow: (_I, p) => p[0].pctFunded,
  portfolioAtRetirement: (I, p) => retirementRow(p, I.p1RetireAge).combined,
  netWorth: (_I, p) => calcNetWorth(p[0]),
  ssTarget: (I) => fireNum(I),
  bridgeTarget: (I) => calcBridgeAdjustedFireTarget(I).target,
  coastFire: (I, p) => planCoastFIRE(I, p),
  netDrawPostSS: (I, p) => steadyStateNetDraw(p, I),
  realReturn: (I) => realRet(I, 'accum'),
  realReturnRetire: (I) => realRet(I, 'retire'),
  p1PortfolioNow: (_I, p) => p[0].p1Total,
  surplusNow: (_I, p) => p[0].combined - p[0].fireTarget,
  retFunded: (I, p) => retirementRow(p, I.p1RetireAge).pctFunded,
  retSurplus: (I, p) => { const r = retirementRow(p, I.p1RetireAge); return r.combined - r.fireTarget; },
  retTargetGross: (I, p) => retirementRow(p, I.p1RetireAge).fireTarget,
  portfolioAt90: (_I, p) => rowAtAge(p, 90).combined,
  drawNow: (_I, p) => p[0].netDraw,
  portfolioAtEnd: (_I, p) => p[p.length - 1].combined,
  grossDraw: (I) => retirementDrawPreSS(I).total,
  annualNeed: (I) => annualNeedPreSS(I).total,
  emergencyMonths: (I) => emergencyFund(I).months ?? NaN,
  emergencyCash: (I) => emergencyFund(I).totalCash,
  savingsRate: (I) => { const cf = calcCashFlow(I); return cf.householdGross > 0 ? cf.savingsRate : NaN; },
  withdrawalRate: (I, p) => { const r = retirementRow(p, I.p1RetireAge); return r.combined > 0 ? r.netDraw / r.combined : NaN; },
};

describe.each(TRACE_SCENARIOS)('C01 trace trees agree with the engine: %s', (_name, I) => {
  const ids = Object.keys(TRACES) as TraceId[];
  const proj = calcProjection(I);

  it('C01a every headline trace tree has the number its metric (the screen) shows at its root', () => {
    const bad: string[] = [];
    for (const id of ids) {
      const root = TRACES[id].tree(I).value;
      const screen = TRACE_METRICS[id].compute(I);
      if (!sameValue(root, screen, TRACE_METRICS[id].epsilon)) bad.push(`${id}: tree ${root} vs metric ${screen}`);
    }
    expect(bad).toEqual([]);
  });

  it('C01b the tree root equals the same number computed directly from the engine', () => {
    const bad: string[] = [];
    for (const [id, f] of Object.entries(ENGINE_NUMBER) as [TraceId, NonNullable<(typeof ENGINE_NUMBER)[TraceId]>][]) {
      const root = TRACES[id].tree(I).value;
      const direct = f(I, proj);
      if (!sameValue(root, direct, TRACE_METRICS[id].epsilon)) bad.push(`${id}: tree ${root} vs engine ${direct}`);
    }
    expect(bad).toEqual([]);
  });

  it('C01c every non-opaque node equals its own formula applied to its children (the total is the sum of its parts)', () => {
    const bad: string[] = [];
    for (const id of ids) {
      for (const n of flatten(TRACES[id].tree(I))) {
        if (!n.compute || n.opaque) continue; // opaque: value is built by the whole projection, no formula to apply
        const got = n.compute((n.children ?? []).map((c) => c.value));
        if (!near(got, n.value, n.tolerance ?? 1e-6 * Math.max(1, Math.abs(n.value)))) bad.push(`${id}/${n.id}: ${got} vs ${n.value}`);
      }
    }
    expect(bad).toEqual([]);
  });
});

describe('C01 the two simulation traces (Plan Success Rate, earliest FIRE)', () => {
  const N = 2000;
  for (const [name, I] of [['BASE fixture', BASE_APP], ['golden average couple', AVG], ['BASE with the partner off', app({ ...BASE, p2Enabled: 0 })]] as [string, FireInputs][]) {
    it(`C01d Plan Success Rate tree: root is the simulation's rate and survivors ÷ paths gives it back (${name})`, () => {
      const mc = calcMonteCarlo(I, N)!;
      const root = tracePlanSuccess(I, mc, N);
      expect(root.value).toBe(mc.successRate);
      const [survived, paths] = root.children!;
      expect(paths.value).toBe(N);
      expect(root.compute!([survived.value, paths.value])).toBeCloseTo(mc.successRate, 9);
      // survived node is `opaque` (the path count is the simulation's own output): only the count is checked
      expect(survived.value).toBe(Math.round(mc.successRate * N));
    });

    it(`C01e earliest-FIRE tree: years-to-FIRE is the search's age less today's age (${name})`, () => {
      const result = calcEarliestFIREMC(I, { n: 1000 });
      const root = traceEarliestFire(I, result);
      const age = result.age ?? (I.p1Age || 0);
      expect(root.value).toBe(age - (I.p1Age || 0));
      expect(root.children![0].value).toBe(age);
      expect(root.compute!(root.children!.map((c) => c.value))).toBe(root.value);
    });
  }
});

// ---------------------------------------------------------------------------------------------
// C02  Cash flow
// ---------------------------------------------------------------------------------------------

const CASHFLOW_PLANS: [string, FireInputs][] = [
  ['BASE fixture', BASE_APP],
  ['golden average couple', AVG],
  ['BASE with the partner off', app({ ...BASE, p2Enabled: 0 })],
  ['a surplus plan', app({ ...BASE, currentAnnualSpend: 60000 })],
  ['a deficit plan', app({ ...BASE, currentAnnualSpend: 260000 })],
  ['a plan with a home already bought', app({ ...BASE, homeEnabled: 1, homePurchasePrice: 450000, homeDownPct: 0.2, homeMortgageRate: 0.06, homeMortgageTerm: 30, homePurchaseP1Age: 35, homeExtraMonthlyPayment: 200 })],
  ['a plan with mega backdoor and a debt', app({ ...BASE, p1MegaBackdoorContrib: 12000, p1DebtBalance: 9000, p1DebtMonthlyPayment: 300, p1DebtRate: 0.07 })],
];

describe.each(CASHFLOW_PLANS)('C02 cash flow: %s', (_name, I) => {
  const cf = calcCashFlow(I);
  const model = buildCashFlowSankey(cf, { p2on: I.p2Enabled !== 0, p1Name: 'A', p2Name: 'B' });

  it('C02a Sankey: money in equals money out, to the dollar', () => {
    const sources = model.nodes.filter((n) => n.side === 'source').reduce((s, n) => s + n.value, 0);
    const sinks = model.nodes.filter((n) => n.side === 'sink').reduce((s, n) => s + n.value, 0);
    const trunk = model.nodes.find((n) => n.side === 'trunk')!.value;
    expect(Math.abs(sources - sinks)).toBeLessThan(0.5);
    expect(Math.abs(trunk - sources)).toBeLessThan(0.5);
    expect(Math.abs(trunk - sinks)).toBeLessThan(0.5);
    const linksIn = model.links.filter((l) => l.target === 'household').reduce((s, l) => s + l.value, 0);
    const linksOut = model.links.filter((l) => l.source === 'household').reduce((s, l) => s + l.value, 0);
    expect(Math.abs(linksIn - linksOut)).toBeLessThan(0.5);
  });

  it('C02b the model\'s pieces are the snapshot\'s pieces (pre-tax, taxes, Roth, housing, lifestyle)', () => {
    const node = (id: string) => model.nodes.find((n) => n.id === id)?.value ?? 0;
    expect(node('pretax')).toBeCloseTo(cf.p1PreTax + cf.p2PreTax, 6);
    expect(node('taxes')).toBeCloseTo(cf.p1Taxes + cf.p2Taxes, 6);
    expect(node('roth')).toBeCloseTo(cf.p1PostTax + cf.p2PostTax, 6);
    expect(node('housing')).toBeCloseTo(cf.annualHousing, 6);
    expect(node('lifestyle')).toBeCloseTo(cf.lifestyleSpend, 6);
    expect(node('loans')).toBeCloseTo(cf.loanPayments, 6);
  });

  it('C02c the snapshot\'s income, mega backdoor, Roth demand, available-for-Roth and savings gap equal the year-one projection row', () => {
    const row = calcProjection(I)[0];
    const bad: string[] = [];
    const cmp = (label: string, snap: number, proj: number, tol = 1) => { if (Math.abs(snap - proj) > tol) bad.push(`${label}: cash-flow tab ${snap} vs projection row ${proj}`); };
    cmp('p1 gross income', cf.p1Gross, row.p1Salary + row.p1bonusAmt + row.p1RSUAmt + (I.p1NetSEEarnings || 0));
    cmp('mega backdoor', cf.p1Parts.megaBackdoor + cf.p2Parts.megaBackdoor, row.p1MegaBackdoorAmt + row.p2MegaBackdoorAmt);
    cmp('Roth demand (after-tax savings)', cf.rothDemand, row.rothDemand);
    // The tab prices tax at the injected annual rate; the row re-derives the rate for the year's own income (RSU vests,
    // ages, a deductible IRA or 457(b) contribution), so the two can differ by a few hundred dollars. Anything larger is a
    // real disagreement.
    // The first row is a snapshot that charges no loan payments yet; the tab counts a year of them.
    cmp('available for Roth', cf.availableForRoth, row.availableForRoth - cf.loanPayments);
    cmp('savings gap', cf.savingsGap, Math.max(0, row.rothDemand - row.availableForRoth + cf.loanPayments));
    expect(bad).toEqual([]);
  });
});

// ---------------------------------------------------------------------------------------------
// C03  Plan report
// ---------------------------------------------------------------------------------------------

describe.each([['BASE fixture', BASE_APP], ['golden average couple', AVG], ['BASE with the partner off', app({ ...BASE, p2Enabled: 0 })]] as [string, FireInputs][])(
  'C03 plan report: %s',
  (_name, I) => {
    const mc = calcMonteCarlo(I, 2000)!;
    const earliestFire: EarliestFireResult = calcEarliestFIREMC(I, { n: 1000 });
    const report = buildPlanReport(I, { mc, earliestFire, now: new Date(2026, 5, 1) });
    const proj = calcProjection(I);
    const by = (rows: { label: string; value: string }[], label: string) => rows.find((r) => r.label === label)?.value;

    it('C03a headline KPIs equal the Dashboard KPIs (same engine calls, same formatters)', () => {
      const now = proj[0];
      const retRow = retirementRow(proj, I.p1RetireAge);
      const cf = calcCashFlow(I);
      // Dashboard.tsx: FIREHero (earliestFire.age, mc.successRate, cf.savingsRate, calcNetWorth(now)).
      expect(by(report.headline, 'Can retire at (85% success)')).toBe(earliestFire.age !== null ? String(earliestFire.age) : '—');
      expect(by(report.headline, 'Plan success rate')).toBe(fmtSuccess(mc.successRate));
      expect(by(report.headline, 'Retirement savings rate')).toBe(fmtWholePct(cf.savingsRate));
      expect(by(report.headline, 'Net worth today')).toBe(fmtK(calcNetWorth(now)));
      expect(by(report.headline, 'Portfolio at retirement')).toBe(fmtApprox(retRow.combined));
      expect(by(report.headline, 'Funded today')).toBe(fmtWholePct(now.pctFunded));
      expect(report.headline.find((k) => k.label === 'Portfolio at retirement')!.sub).toContain(`${fmtWholePct(retRow.pctFunded)} of the ${fmtApprox(retRow.fireTarget)} FIRE target before Social Security`);
    });

    it('C03b every report target and income line equals the engine/trace number a screen shows', () => {
      const bad: string[] = [];
      const metric = (id: TraceId) => TRACE_METRICS[id].compute(I);
      const expectK = (rows: { label: string; value: string }[], label: string, v: number, fmt = fmtApprox) => { if (by(rows, label) !== fmt(v)) bad.push(`${label}: report ${by(rows, label)} vs ${fmt(v)}`); };
      expectK(report.targets, 'Portfolio today', metric('portfolioNow'), fmtK);
      expectK(report.targets, 'FIRE target today, before Social Security', metric('fireTarget'));
      expectK(report.targets, `FIRE target at ${I.p1RetireAge}, before Social Security`, metric('retTargetGross'));
      expectK(report.targets, 'Once Social Security and Medicare have started', metric('ssTarget'));
      expectK(report.targets, `FIRE target at ${I.p1RetireAge}, after Social Security`, metric('bridgeTarget'));
      expectK(report.targets, 'CoastFIRE number, before Social Security', metric('coastFire'));
      expectK(report.targets, 'Portfolio at age 90', metric('portfolioAt90'));
      expectK(report.income, 'Yearly draw after Social Security', metric('netDrawPostSS'));
      // Yearly need before Social Security: the report and FIRE Summary both read retirementDrawPreSS.
      const reportGross = Number((by(report.income, 'Yearly need before Social Security') ?? '').replace(/[^0-9.-]/g, ''));
      if (Math.abs(reportGross - metric('grossDraw')) > 1) bad.push(`Yearly need before Social Security: report ${reportGross} vs trace/Dashboard ${metric('grossDraw')}`);
      expect(bad).toEqual([]);
    });

    it('C03c the report\'s trajectory is the projection, row for row', () => {
      expect(report.trajectory.ages).toEqual(proj.map((r) => r.p1age));
      expect(report.trajectory.portfolio).toEqual(proj.map((r) => r.combined));
      expect(report.trajectory.target).toEqual(proj.map((r) => r.fireTarget));
    });

    it('C03d every projection table row equals a calcProjection row (same year and the same formatted figures)', () => {
      const byYear = new Map(proj.map((r) => [r.year, r]));
      expect(report.projection.length).toBeGreaterThan(3);
      for (const row of report.projection) {
        const src = byYear.get(row.year)!;
        expect(src, `year ${row.year}`).toBeDefined();
        const money = src === proj[0] ? fmtK : fmtApprox;
        expect(row.portfolio).toBe(money(src.combined));
        expect(row.target).toBe(money(src.fireTarget));
        expect(row.funded).toBe(fmtWholePct(src.pctFunded));
        expect(row.netDraw).toBe(money(src.netDraw));
        expect(row.income).toBe(money((src.p1ss || 0) + (src.p2ss || 0) + (src.pensionIncome || 0)));
      }
    });
  },
);

describe('C03 inputs appendix covers every FieldDef key', () => {
  const allFieldDefs = (): FieldDef[] => {
    const out: FieldDef[] = [];
    for (const v of Object.values(inputFields) as unknown[]) {
      const items = Array.isArray(v) ? v : [v];
      for (const it of items) if (it && typeof it === 'object' && typeof (it as FieldDef).key === 'string' && 'label' in (it as object)) out.push(it as FieldDef);
    }
    return out;
  };
  const sectioned = new Set(INPUT_GROUPS.flatMap((g) => g.sections.flatMap((s) => sectionKeys(s, true).map(String))));

  it('C03e every key placed in a section is reportable (has a FieldDef, a formatter or a reasoned skip)', () => {
    const missing = [...sectioned].filter((k) => !isReportable(k));
    expect(missing).toEqual([]);
  });

  it('C03f every FieldDef key is placed in some Inputs section (so it can reach the appendix at all)', () => {
    const bare = new Set([...sectioned].map((k) => (/^(p[12]|v[12])/.test(k) ? k.slice(2) : k)));
    // Scalar FieldDefs only: list-row sub-fields ('Amount', 'StartAge', ...) are not FireInputs keys.
    const isInputKey = (k: string) => k in DEF || `p1${k}` in DEF || `v1${k}` in DEF;
    const orphans = allFieldDefs().filter((d) => !d.flag && isInputKey(d.key) && !sectioned.has(d.key) && !bare.has(d.key)).map((d) => d.key);
    expect(orphans).toEqual([]);
  });

  it('C03g with every field set to a non-default value, each visible sectioned FieldDef appears in the appendix by label', () => {
    // Every scalar FieldDef key the sections place is moved off its default and off zero so the
    // appendix's hide-untouched / hide-blank rules cannot hide it.
    const over: Record<string, unknown> = { p2Enabled: 1 };
    for (const k of sectioned) {
      const def = lookupFieldDef(k);
      if (!def || def.type === 'text') continue;
      const cur = (DEF as unknown as Record<string, unknown>)[k];
      if (typeof cur === 'number') over[k] = cur === 0 ? 0.0123 : cur * 1.37 + 1;
    }
    const I = app({ ...DEF, ...over } as FireInputs);
    const sections = buildInputSections(I);
    const labels = new Set(sections.flatMap((s) => s.rows.map((r) => r.label)));
    const missing: string[] = [];
    for (const g of INPUT_GROUPS) {
      for (const s of g.sections) {
        for (const e of s.household) {
          if (e.visible && !e.visible(I)) continue;
          const def = lookupFieldDef(e.key);
          if (!def || (def.flag && !FLAGS[def.flag])) continue;
          if (def.type === 'text') continue;
          const label = withPersonNames(def.label, I);
          if (!labels.has(label)) missing.push(`${s.id}:${String(e.key)} (${label})`);
        }
      }
    }
    expect(missing).toEqual([]);
  });
});

// ---------------------------------------------------------------------------------------------
// C04  Warnings fire just beyond their thresholds, not just inside, and not when inert
// ---------------------------------------------------------------------------------------------

const FUNDED_ALERT = /% of the .* target before Social Security/;

describe('C04 warnings at their thresholds', () => {
  // A quiet plan: nothing in it triggers an input warning, so a single change isolates one warning.
  const QUIET = app(mk({
    ...COUPLE, p2Enabled: 1, annualSpend: 60000, currentAnnualSpend: 70000, p1RetireAge: 65, p2RetireAge: 65,
    p1Match: 0, p2Match: 0, p1ContribRate: 0.15, p2ContribRate: 0.15, benchmarkPremium: 12000, acaHouseholdSize: 2,
    stateTaxSelection: materializeStateSnapshot('TX', STATE_INCOME_TAX_TABLE, STATE_TAX_TABLE_YEAR),
  }));
  const quietMessages = getInputWarnings(QUIET).map((w) => w.message);
  const has = (I: FireInputs, needle: RegExp) => getInputWarnings(I).some((w) => needle.test(w.message));
  const alertHas = (I: FireInputs, needle: RegExp, extra: Parameters<typeof getPlanAlerts>[1] = {}) => getPlanAlerts(I, extra).some((w) => needle.test(w.message));
  const eps = 1e-4;

  it('C04.0 the baseline plan is quiet on the warnings tested below (otherwise the pairs prove nothing)', () => {
    const unrelated = quietMessages.filter((m) => !/state|ACA|household size|benchmark/i.test(m));
    expect(unrelated).toEqual([]);
  });

  it('C04a MC_CAUTION_THRESHOLD: the success-rate alert fires just below it and not at or above it', () => {
    const mc = (r: number) => ({ successRate: r }) as unknown as MonteCarloResult;
    expect(alertHas(QUIET, /plan success rate/, { mc: mc(MC_CAUTION_THRESHOLD - eps) })).toBe(true);
    expect(alertHas(QUIET, /plan success rate/, { mc: mc(MC_CAUTION_THRESHOLD) })).toBe(false);
    expect(alertHas(QUIET, /plan success rate/, { mc: mc(MC_CAUTION_THRESHOLD + eps) })).toBe(false);
  });

  it('C04b FUNDED_FRACTION_OK: the underfunded alert fires just under the bar and not just over it', () => {
    // Bisect annual spend (more spend raises the target, so funded % falls) onto the bar.
    const funded = (spend: number) => {
      const I = app({ ...QUIET, annualSpend: spend });
      return retirementRow(calcProjection(I), I.p1RetireAge).pctFunded;
    };
    let lo = 60000, hi = 3_000_000; // lo: funded above the bar, hi: below it
    expect(funded(lo)).toBeGreaterThan(FUNDED_FRACTION_OK);
    expect(funded(hi)).toBeLessThan(FUNDED_FRACTION_OK);
    for (let i = 0; i < 60; i++) { const mid = (lo + hi) / 2; if (funded(mid) >= FUNDED_FRACTION_OK) lo = mid; else hi = mid; }
    const over = app({ ...QUIET, annualSpend: lo });
    const under = app({ ...QUIET, annualSpend: hi });
    expect(funded(lo)).toBeGreaterThanOrEqual(FUNDED_FRACTION_OK);
    expect(funded(hi)).toBeLessThan(FUNDED_FRACTION_OK);
    expect(alertHas(under, FUNDED_ALERT)).toBe(true);
    expect(alertHas(over, FUNDED_ALERT)).toBe(false);
  });

  it('C04c SWR_CAUTION: the withdrawal-rate alert fires just above it and not at it', () => {
    expect(alertHas(app({ ...QUIET, swr: SWR_CAUTION + eps }), /caution level/)).toBe(true);
    expect(alertHas(app({ ...QUIET, swr: SWR_CAUTION }), /caution level/)).toBe(false);
  });

  it('C04d SPEND_INCOME_RATIO_HIGH: the spending-vs-income alert fires just above 80% of gross and not at it', () => {
    const gross = calcCashFlow(QUIET).householdGross;
    expect(alertHas(app({ ...QUIET, currentAnnualSpend: gross * SPEND_INCOME_RATIO_HIGH + 1 }), /consuming over/)).toBe(true);
    expect(alertHas(app({ ...QUIET, currentAnnualSpend: gross * SPEND_INCOME_RATIO_HIGH - 1 }), /consuming over/)).toBe(false);
  });

  it('C04e SAVINGS_RATE_LOW: the setup savings-rate warning fires just under 10% and not just over it', () => {
    const solo = app(mk({
      ...COUPLE, p2Enabled: 0, p1Salary: 100000, p1Match: 0, p1RothContrib: 0, p1HSAEmployee: 0, p1HSAEmployer: 0, p1TradIraContrib: 0,
      p1MegaBackdoorContrib: 0, p1457bContribRate: 0, p1Bonus: 0, p1RsuGrants: [],
    }));
    const gross = calcCashFlow(solo).householdGross;
    const withRate = (target: number) => app({ ...solo, p1ContribRate: (target * gross) / solo.p1Salary });
    expect(computeSavingsRate(withRate(SAVINGS_RATE_LOW - 0.001))).toBeLessThan(SAVINGS_RATE_LOW);
    expect(getSetupWarning('savings', withRate(SAVINGS_RATE_LOW - 0.001))).toMatch(/savings rate is around/);
    expect(getSetupWarning('savings', withRate(SAVINGS_RATE_LOW + 0.001))).toBeNull();
  });

  it('C04f SWR_WIZARD_HIGH: the setup withdrawal-rate warning fires just above 5% and not at it', () => {
    expect(getSetupWarning('fire-target', app({ ...QUIET, swr: SWR_WIZARD_HIGH + eps }))).toMatch(/well above the 4% rule/);
    expect(getSetupWarning('fire-target', app({ ...QUIET, swr: SWR_WIZARD_HIGH }))).toBeNull();
  });

  it('C04g ZERO_BALANCES_CHECK_AGE: the all-zero-balances warning fires at the threshold age and not a year younger', () => {
    const zero = Object.fromEntries(Object.keys(BASE).filter((k) => /^p[12](Trad401k|Roth401k|TradIra|RothIra|Hsa|Taxable|Cash|457b|Solo401k|SepIra|SimpleIra)Balance$/.test(k)).map((k) => [k, 0]));
    const at = (age: number) => app({ ...QUIET, ...zero, p1Age: age } as FireInputs);
    expect(getSetupWarning('savings', at(ZERO_BALANCES_CHECK_AGE))).toMatch(/All balances are at \$0/);
    expect(getSetupWarning('savings', at(ZERO_BALANCES_CHECK_AGE - 1)) ?? '').not.toMatch(/All balances are at \$0/);
  });

  it('C04h MORTGAGE_RATE_SUSPECT: the whole-number mortgage rate warning fires just above 12% and not at it, and not with no home', () => {
    const home = (rate: number, enabled: 0 | 1 = 1) => app({ ...QUIET, homeEnabled: enabled, homePurchasePrice: 400000, homeDownPct: 0.2, homeMortgageRate: rate, homeMortgageTerm: 30, homePurchaseP1Age: 45 });
    expect(homeInputsWarning(home(MORTGAGE_RATE_SUSPECT + eps))).toMatch(/whole number/);
    expect(homeInputsWarning(home(MORTGAGE_RATE_SUSPECT))).toBeNull();
    expect(homeInputsWarning(home(0.5, 0))).toBeNull();
  });

  it('C04i SEPP_AFR_SAFE_HARBOR: the SEPP-rate warning fires just above 5% and not at it, and not with SEPP off', () => {
    expect(has(app({ ...QUIET, sepp72tEnabled: 1, sepp72tAFR: SEPP_AFR_SAFE_HARBOR + eps }), /SEPP calculator interest rate/)).toBe(true);
    expect(has(app({ ...QUIET, sepp72tEnabled: 1, sepp72tAFR: SEPP_AFR_SAFE_HARBOR }), /SEPP calculator interest rate/)).toBe(false);
    // The rate is off the screen while SEPP is off.
    expect(has(app({ ...QUIET, sepp72tEnabled: 0, sepp72tAFR: SEPP_AFR_SAFE_HARBOR + eps }), /SEPP calculator interest rate/)).toBe(false);
  });

  it('C04j SALARY_GROWTH_SUSPECT: the salary-growth warning fires just above 10% and not at it, and not for a partner who is off', () => {
    expect(salaryGrowthWarning({ ...QUIET, p1SalaryGrowth: SALARY_GROWTH_SUSPECT + eps }, 'p1')).toMatch(/aggressive/);
    expect(salaryGrowthWarning({ ...QUIET, p1SalaryGrowth: SALARY_GROWTH_SUSPECT }, 'p1')).toBeNull();
    expect(has(app({ ...QUIET, p2Enabled: 0, p2SalaryGrowth: 0.5 }), /aggressive/)).toBe(false);
  });

  it('C04k RETURN_ASSUMPTION_HIGH: the return warning fires just above 12% and not at it', () => {
    expect(assumptionsWarning({ ...QUIET, returnAccum: RETURN_ASSUMPTION_HIGH + eps })).toMatch(/nominal return assumption/);
    expect(assumptionsWarning({ ...QUIET, returnAccum: RETURN_ASSUMPTION_HIGH })).toBeNull();
  });

  it('C04l INFLATION_SUSPECT_LOW/HIGH: the inflation warning fires just outside the 1-6% band and not on its edges', () => {
    expect(assumptionsWarning({ ...QUIET, inflation: INFLATION_SUSPECT_HIGH + eps })).toMatch(/inflation assumption/);
    expect(assumptionsWarning({ ...QUIET, inflation: INFLATION_SUSPECT_HIGH })).toBeNull();
    expect(assumptionsWarning({ ...QUIET, inflation: INFLATION_SUSPECT_LOW - eps })).toMatch(/inflation assumption/);
    expect(assumptionsWarning({ ...QUIET, inflation: INFLATION_SUSPECT_LOW })).toBeNull();
  });

  it('C04m HSA_SPEND_VS_HC_COST_MULTIPLE: the HSA-spend warning fires just above the multiple of modeled healthcare and not at it', () => {
    const hc = QUIET.p1HCCost;
    const spend = (v: number) => ({ ...QUIET, p1HSAQualifiedMedicalSpend: v });
    expect(hsaQualifiedMedicalSpendWarning(spend(hc * HSA_SPEND_VS_HC_COST_MULTIPLE + 1), 'p1', 40)).toMatch(/well above/);
    expect(hsaQualifiedMedicalSpendWarning(spend(hc * HSA_SPEND_VS_HC_COST_MULTIPLE), 'p1', 40)).toBeNull();
    expect(hsaQualifiedMedicalSpendWarning(spend(0), 'p1', 40)).toBeNull();
  });

  it('C04n EARLY_WITHDRAWAL_AGE: a plan living on pre-tax money draws the penalty alert for a 59 retirement and not for a 60 one', () => {
    expect(Math.floor(EARLY_WITHDRAWAL_AGE)).toBe(59);
    const pretaxOnly = (age: number) => app({
      ...QUIET, p1RetireAge: age, p2RetireAge: age, sepp72tEnabled: 0,
      p1TaxableBalance: 0, p2TaxableBalance: 0, p1CashBalance: 0, p2CashBalance: 0, p1RothIraBalance: 0, p2RothIraBalance: 0,
      p1RothContrib: 0, p2RothContrib: 0, p2Age: 40, p2BirthYear: 1986,
    });
    expect(alertHas(pretaxOnly(59), /early-withdrawal penalties/)).toBe(true);
    expect(alertHas(pretaxOnly(60), /early-withdrawal penalties/)).toBe(false);
  });

  it('C04o inert inputs: a warning tied to an input that is irrelevant does not fire', () => {
    // Roth window set but no conversion amount -> no inert-window warning; with an amount and an empty window -> fires.
    expect(has(app({ ...QUIET, p1RothConvertAmt: 0, rothConvertFillTarget: 0, p1RothConvertOn: 1 as const, p1RothConvertStartAge: 0, p1RothConvertEndAge: 0 }), /Roth conversions are set up/)).toBe(false);
    expect(has(app({ ...QUIET, p1RothConvertAmt: 20000, p1RothConvertOn: 1 as const, p1RothConvertStartAge: 0, p1RothConvertEndAge: 0 }), /Roth conversions are set up/)).toBe(true);
    // Partner's debt with no payment: silent while the partner is off, fires when on.
    expect(has(app({ ...QUIET, p2Enabled: 0, p2DebtBalance: 5000, p2DebtMonthlyPayment: 0 }), /debt balance with a \$0 monthly payment/)).toBe(false);
    expect(has(app({ ...QUIET, p2Enabled: 1, p2DebtBalance: 5000, p2DebtMonthlyPayment: 0 }), /debt balance with a \$0 monthly payment/)).toBe(true);
    // SEPP "enabled but no amount" never fires while SEPP is off.
    expect(has(app({ ...QUIET, sepp72tEnabled: 0, sepp72tAnnualAmount: 0 }), /SEPP is enabled but no annual payment/)).toBe(false);
    expect(has(app({ ...QUIET, sepp72tEnabled: 1, sepp72tAnnualAmount: 0 }), /SEPP is enabled but no annual payment/)).toBe(true);
    // Home warnings are silent with the home switch off even for an absurd rate.
    expect(has(app({ ...QUIET, homeEnabled: 0, homeMortgageRate: 0.9 }), /whole number/)).toBe(false);
    // A partner's missing salary is silent while the partner is off.
    expect(has(app({ ...QUIET, p2Enabled: 0, p2Salary: 0 }), /No salary is entered for/)).toBe(false);
    // A partner-plan switch left on is silent while the partner is off, which also takes it off the screen.
    expect(has(app({ ...QUIET, p1CoveredByPartnerPlan: 1, p2Enabled: 0 }), /marked as covered by/)).toBe(false);
  });

  it('C04p the Medicare age used by the ACA warnings is the one the constants name', () => {
    expect(MEDICARE_ELIGIBLE_AGE).toBe(65);
  });
});

// ---------------------------------------------------------------------------------------------
// C05  Figure migration
// ---------------------------------------------------------------------------------------------

describe('C05 figure migration (previous vintage -> current)', () => {
  const years = Object.keys(DEFAULTS_BY_YEAR).map(Number).sort((a, b) => a - b);
  const PREV = years[years.length - 2];
  const prevDefaults = DEFAULTS_BY_YEAR[PREV] as Partial<FireInputs>;
  const legal = new Set<string>(LEGALLY_SOURCED_DEFAULT_KEYS as string[]);

  const stored = (over: Partial<FireInputs> = {}): FireInputs => ({ ...DEF, ...prevDefaults, lastAnnualUpdateYear: PREV, ...over }) as FireInputs;
  const changedKeys = (a: FireInputs, b: FireInputs) =>
    (Object.keys(b) as (keyof FireInputs)[]).filter((k) => JSON.stringify(a[k]) !== JSON.stringify(b[k])).map(String);

  it('C05a there is a previous vintage to migrate from', () => {
    expect(years.length).toBeGreaterThanOrEqual(2);
    expect(PREV).toBeLessThan(DEFAULTS_VINTAGE);
  });

  it('C05b only legally sourced fields (plus the vintage stamp and the state snapshot) change', () => {
    const before = stored({ p1Salary: 123456, annualSpend: 77777, returnAccum: 0.081, inflation: 0.027, p1Name: 'Zed' });
    const { inputs } = migrateFigures(before, { figures: true, baselineVintage: PREV });
    const extra = changedKeys(before, inputs).filter((k) => !legal.has(k) && k !== 'lastAnnualUpdateYear' && k !== 'stateTaxSelection');
    expect(extra).toEqual([]);
    expect(inputs.lastAnnualUpdateYear).toBe(DEFAULTS_VINTAGE);
  });

  it('C05c a figure the user customised is replaced by the new vintage AND tagged as replaced (the migration\'s documented behaviour)', () => {
    const before = stored({ irs401kLimit: 30_000 });
    const { inputs, entries } = migrateFigures(before, { figures: true, baselineVintage: PREV });
    expect(inputs.irs401kLimit).toBe(CURRENT_YEAR_DEFAULTS.irs401kLimit);
    const custom = entries.find((e) => e.key === 'irs401kLimit')!;
    expect(custom.replacedCustom).toBe(true);
    for (const e of entries.filter((x) => x.key !== 'irs401kLimit')) expect(e.replacedCustom, String(e.key)).toBe(false);
  });

  it('C05d an untouched previous-vintage plan ends with exactly the current figures and no customised tags', () => {
    const { inputs, entries } = migrateFigures(stored(), { figures: true, baselineVintage: PREV });
    for (const k of LEGALLY_SOURCED_DEFAULT_KEYS) expect(valuesEqual(inputs[k], CURRENT_YEAR_DEFAULTS[k]), String(k)).toBe(true);
    expect(entries.some((e) => e.replacedCustom)).toBe(false);
  });

  it('C05e running the migration twice is identical to running it once, and the second run reports nothing', () => {
    for (const before of [stored(), stored({ irs401kLimit: 30_000, taxBracketsMFJ: [1, 2, 3, 4, 5, 6] })]) {
      const once = migrateFigures(before, { figures: true, baselineVintage: PREV });
      const twice = migrateFigures(once.inputs, { figures: true, baselineVintage: PREV });
      expect(twice.inputs).toEqual(once.inputs);
      expect(twice.entries).toEqual([]);
      const again = migrateFigures(once.inputs, { figures: stampOf(once.inputs.lastAnnualUpdateYear) < DEFAULTS_VINTAGE, baselineVintage: null });
      expect(again.inputs).toEqual(once.inputs);
    }
  });

  it('C05f an import and a scenario-style read migrate to the same plan as the active plan', async () => {
    // The active plan goes through migrateFigures with a baseline (store.ts finalizeBootstrapInputs); imports and
    // scenarios go through migrateFiguresOnRead = migrateFigures(figures: stamp < vintage, baselineVintage: null).
    const before = stored({ irs401kLimit: 30_000, p1Salary: 98765 });
    const active = migrateFigures(before, { figures: true, baselineVintage: PREV }).inputs;
    const onRead = migrateFigures(before, { figures: stampOf(before.lastAnnualUpdateYear) < DEFAULTS_VINTAGE, baselineVintage: null }).inputs;
    expect(onRead).toEqual(active);

    const { parseImportedPlan } = await import('./state/storage');
    const parsed = parseImportedPlan(JSON.stringify(before));
    expect(parsed.ok).toBe(true);
    if (parsed.ok) {
      for (const k of LEGALLY_SOURCED_DEFAULT_KEYS) expect(valuesEqual(parsed.inputs[k], active[k]), `import ${String(k)}`).toBe(true);
      expect(parsed.inputs.lastAnnualUpdateYear).toBe(active.lastAnnualUpdateYear);
      expect(parsed.inputs.p1Salary).toBe(98765);
      expect(calcProjection(app(parsed.inputs))).toEqual(calcProjection(app(active)));
    }
  });

  it('C05g a plan already at the current vintage is left exactly as it is', () => {
    const current = stored({ lastAnnualUpdateYear: DEFAULTS_VINTAGE, ...CURRENT_YEAR_DEFAULTS, irs401kLimit: 31_000 });
    const { inputs, entries } = migrateFigures(current, { figures: false, baselineVintage: DEFAULTS_VINTAGE });
    expect(entries).toEqual([]);
    expect(inputs.irs401kLimit).toBe(31_000);
  });
});

// ---------------------------------------------------------------------------------------------
// C06  Persistence round trip
// ---------------------------------------------------------------------------------------------

const files = new Map<string, string>();
vi.mock('@tauri-apps/plugin-fs', () => ({
  BaseDirectory: { AppData: 13 },
  exists: async (path: string) => (path === '' ? true : files.has(path)),
  mkdir: async () => {},
  readTextFile: async (path: string) => {
    const content = files.get(path);
    if (content === undefined) throw new Error(`no such file: ${path}`);
    return content;
  },
  writeTextFile: async (path: string, content: string) => { files.set(path, content); },
  rename: async (from: string, to: string) => { files.set(to, files.get(from)!); files.delete(from); },
  copyFile: async (from: string, to: string) => { files.set(to, files.get(from)!); },
  remove: async (path: string) => { files.delete(path); },
  readDir: async () => [...files.keys()].map((name) => ({ name, isFile: true, isDirectory: false, isSymlink: false })),
}));
vi.mock('@tauri-apps/plugin-dialog', () => ({ save: async () => null }));

describe.each([
  ['BASE fixture', { ...BASE } as FireInputs],
  ['average-couple preset', mk(PRESET_PIN)],
])('C06 persistence round trip: %s', (_name, plan) => {
  const rows = (I: FireInputs) => calcProjection(app(I));

  it('C06a export JSON -> import parse gives an identical projection', async () => {
    const { parseImportedPlan } = await import('./state/storage');
    const parsed = parseImportedPlan(JSON.stringify(plan, null, 2));
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;
    expect(rows(parsed.inputs)).toEqual(rows(plan));
  });

  it('C06b saveActive -> loadActive (file, sanitize, migration) gives an identical projection and reports no adjustments', async () => {
    files.clear();
    const { storage, resetStorageSession, setNoticeHandler } = await import('./state/storage');
    resetStorageSession();
    const notices: string[] = [];
    setNoticeHandler((m) => notices.push(m));
    await storage.saveActive(plan);
    const loaded = await storage.loadActive();
    expect(notices).toEqual([]);
    expect(loaded).not.toBeNull();
    expect(rows(loaded!)).toEqual(rows(plan));
  });

  it('C06c saveScenario -> loadScenario gives an identical projection', async () => {
    files.clear();
    const { storage, resetStorageSession } = await import('./state/storage');
    resetStorageSession();
    const id = await storage.saveScenario('audit', plan);
    const loaded = await storage.loadScenario(id);
    expect(loaded).not.toBeNull();
    expect(rows(loaded!)).toEqual(rows(plan));
  });

  it('C06d a second round trip changes nothing (stable under repeat saves)', async () => {
    const { parseImportedPlan } = await import('./state/storage');
    const once = parseImportedPlan(JSON.stringify(plan));
    expect(once.ok).toBe(true);
    if (!once.ok) return;
    const twice = parseImportedPlan(JSON.stringify(once.inputs));
    expect(twice.ok).toBe(true);
    if (twice.ok) expect(twice.inputs).toEqual(once.inputs);
  });
});

// ---------------------------------------------------------------------------------------------
// C07  Tax-column coherence
// ---------------------------------------------------------------------------------------------

const TAX_COLUMNS = ['ordinaryTax', 'ltcgTax', 'ssTax', 'niit', 'addlStateTax', 'convTaxCost'] as const;

describe.each(GOLDEN)('C07 tax columns: %s', (_name, I) => {
  for (const [label, plan] of [['as the golden test builds it', I], ['with derived tax rates, as the app runs it', app(I)]] as [string, FireInputs][]) {
    const proj = calcProjection(plan);
    const retired = proj.filter((r) => r.p1ret || r.p2ret);

    it(`C07a every retired row has non-negative tax columns (${label})`, () => {
      expect(retired.length).toBeGreaterThan(5);
      const bad: string[] = [];
      for (const r of retired) for (const c of TAX_COLUMNS) if (!(r[c] >= -0.005)) bad.push(`${r.year} ${c}=${r[c]}`);
      for (const r of proj) for (const c of ['irmaaSurcharge', 'earlyWithdrawalPenalty'] as const) if (!(r[c] >= -0.005)) bad.push(`${r.year} ${c}=${r[c]}`);
      expect(bad).toEqual([]);
    });

    it(`C07b Compare's lifetime taxes equal the sum of the tax columns over the projection rows (${label})`, () => {
      const sum = proj.reduce((s, r) => s + TAX_COLUMNS.reduce((t, c) => t + r[c], 0), 0);
      expect(summarizeProjection(plan).lifetimeTaxes).toBeCloseTo(sum, 6);
    });

    it(`C07c the tax chart's series over every retired row, plus tax on rows nobody is retired, equal Compare's lifetime taxes (${label})`, () => {
      const sum = (a: number[]) => a.reduce((x, y) => x + y, 0);
      const series = taxChartSeries(retiredRows(proj));
      const chart = sum(series.ltcg) + sum(series.ordinary) + sum(series.ss) + sum(series.niit) + sum(series.conversion) + sum(series.addlState);
      const earlier = proj.filter((r) => !r.p1ret && !r.p2ret).reduce((s, r) => s + TAX_COLUMNS.reduce((t, c) => t + r[c], 0), 0);
      expect(chart + earlier).toBeCloseTo(summarizeProjection(plan).lifetimeTaxes, 6);
    });

    it(`C07e the chart plots every retired year, so no later tax is hidden (${label})`, () => {
      expect(taxChartSeries(retiredRows(proj)).labels.length).toBe(retired.length);
    });

    it(`C07d no Social Security or conversion tax appears on a row where nobody is retired: pay carries its own tax, so what is left there is tax on investment income, deferred pay and inherited accounts (${label})`, () => {
      const stray = proj.filter((r) => !r.p1ret && !r.p2ret && (r.ssTax > 0.5 || r.convTaxCost > 0.5)).map((r) => `${r.year}: ssTax=${r.ssTax} convTaxCost=${r.convTaxCost}`);
      expect(stray).toEqual([]);
    });
  }
});

// ---------------------------------------------------------------------------------------------
// C08  Dashboard vs the underlying engine calls and the other tabs
// ---------------------------------------------------------------------------------------------

describe.each([['BASE fixture', BASE_APP], ['golden average couple', AVG]] as [string, FireInputs][])('C08 Dashboard vs projection and tabs: %s', (_name, I) => {
  // The Dashboard's Plan Success Rate is useMonteCarloWorker: MC_CHUNKS worker chunks merged by mergeMonteCarlo.
  const viaWorkerPath = (): MonteCarloResult | null => {
    const chunks = Array.from({ length: MC_CHUNKS }, (_, c) => runMonteCarloChunk(I, MC_DEFAULT_ITERATIONS, undefined, 'normal', c));
    return mergeMonteCarlo(I, MC_DEFAULT_ITERATIONS, 'normal', chunks);
  };

  it('C08a the Dashboard\'s Plan Success Rate (worker path) equals the in-process calcMonteCarlo rate other tabs and the report use', () => {
    const a = viaWorkerPath()!;
    const b = calcMonteCarlo(I)!;
    expect(a.successRate).toBe(b.successRate);
    expect(a.flexSuccessRate).toBe(b.flexSuccessRate);
  }, 60000);

  it('C08b the success rate at the planned age inside the earliest-FIRE result equals the Plan Success Rate on the same Dashboard', () => {
    const mc = calcMonteCarlo(I)!;
    const e = calcEarliestFIREMC(I);
    expect(e.plannedRate).not.toBeNull();
    expect(e.plannedRate).toBe(mc.successRate);
  }, 120000);

  it('C08c the hero age: the success rate shown at the earliest age is the simulation rate for a plan retiring then, and the age before it is below the bar', () => {
    const e = calcEarliestFIREMC(I);
    if (e.age === null) return;
    const diff = (I.p2Age || 0) - (I.p1Age || 0);
    const at = (age: number) => calcMonteCarlo({ ...I, p1RetireAge: age, p2RetireAge: age + diff })!.successRate;
    expect(at(e.age)).toBe(e.successRate);
    expect(at(e.age)).toBeGreaterThanOrEqual(e.threshold);
    if (e.age > (I.p1Age || 0)) expect(at(e.age - 1)).toBeLessThan(e.threshold);
  }, 120000);

  it('C08d the hero age is at or after the average-return survival age the projection gives (the search starts there)', () => {
    // calcEarliestFIREMC's own comment allows a cash-heavy household to clear the bar before the survival age,
    // so a failure here is a finding to read, not necessarily a bug.
    const e = calcEarliestFIREMC(I, { n: 2000 });
    const survival = calcEarliestFIRE(I);
    expect(survival).not.toBeNull();
    expect(e.age).not.toBeNull();
    expect(e.age!).toBeGreaterThanOrEqual(survival!);
  }, 120000);

  it('C08e the Dashboard\'s savings rate equals the savings rate the setup wizard / Inputs warning is judged on', () => {
    // Dashboard.tsx: cf.savingsRate. planWarnings.computeSavingsRate documents "matching Dashboard.tsx/FIREHero.tsx's convention".
    expect(computeSavingsRate(I)).toBeCloseTo(calcCashFlow(I).savingsRate, 9);
  });

  // The target counts no Social Security, so a plan can be safe to retire on (the simulation counts the benefits) before it is reached, or without ever reaching it.
  it('C08g Compare\'s age the FIRE target is reached is the first later year the projection covers its own target', () => {
    for (const over of [{}, { p1Trad401kBalance: 1_500_000 }]) {
      const J = app({ ...I, ...over });
      const row = calcProjection(J).find((r) => r.p1age > J.p1Age && r.combined >= r.fireTarget);
      expect(summarizeProjection(J).fireAge).toBe(row?.p1age ?? null);
    }
  });

  it('C08h the Tax tab\'s spending need after Social Security is labelled apart from the Dashboard\'s projected net draw', () => {
    expect(TRACE_METRICS.taxNet.label).not.toBe(TRACE_METRICS.netDrawPostSS.label);
    // The first is spend plus Medicare less full benefits from the inputs; the second is the projected portfolio draw.
    expect(steadyStateNetDraw(calcProjection(I), I)).toBeGreaterThan(0);
  });
});

describe('C08 partner switched off with a different partner life expectancy', () => {
  it('C08i the success rate inside the earliest-FIRE result equals the Dashboard Plan Success Rate when the partner is off', () => {
    const I = app({ ...BASE, p2Enabled: 0, p2LifeExp: 70 });
    const mc = calcMonteCarlo(I)!;
    const e = calcEarliestFIREMC(I);
    expect(e.plannedRate).toBe(mc.successRate);
  }, 120000);
});

