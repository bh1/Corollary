import { describe, it, expect } from 'vitest';
import {
  COMPARE_ROWS,
  asyncCell,
  comparisonNotes,
  evaluateRow,
  mixedModelsNote,
  isOlderSnapshot,
  repairSelection,
  rowMatchesFilter,
  tallyByGroup,
  type Async,
  type CompareRowDef,
  type PlanData,
} from './rows';
import { DEF } from '../../state/defaults';
import type { FireInputs, MonteCarloResult, ScenarioResult } from '../../types/index';
import type { ScenarioSummary } from '../Compare';

const row = (id: string): CompareRowDef => COMPARE_ROWS.find((r) => r.id === id)!;

const outcome = (o: Partial<ScenarioResult> = {}): ScenarioResult => ({
  label: 'x', p1Age: 40, p2Age: 40, portfolio: 1_000_000, pctFunded: 1, surplusOverFire: 0, coastToday: true,
  netDrawPreSS: 60_000, netDrawPostSS: 40_000, portfolioAt90: 500_000, at90Age: 90, isCurrent: false, ...o,
});
const summary = (s: Partial<ScenarioSummary> = {}): ScenarioSummary => ({
  lifetimeTaxes: 400_000, earlyWithdrawalPenalties: 0, lifetimeHealthcare: 300_000, fireAge: 58, yearsToFIRE: 18, ...s,
});
const done = <T,>(result: T | null): Async<T> => ({ result, loading: false, error: null });
const mcResult = (successRate: number, extra: Partial<MonteCarloResult> = {}): MonteCarloResult =>
  ({ rows: [], bands: { p10: [], p25: [], p50: [1_900_000], p75: [], p90: [] }, successRate, flexSuccessRate: successRate, medianCutYears: 0, startVal: 0, mode: 'normal', ...extra }) as MonteCarloResult;

function plan(id: number, p: Partial<PlanData> = {}): PlanData {
  return {
    id, name: `Plan ${id}`, load: 'ready', inputs: { ...DEF, p1RetireAge: 60 } as FireInputs,
    outcome: outcome(), summary: summary(), mc: done(mcResult(0.9)), earliest: done({ age: 58, successRate: 0.86, rateBefore: 0.8, plannedRate: 0.9, iterations: 10000, threshold: 0.85 }), ...p,
  };
}

describe('a loaded plan with no retirement age', () => {
  const draft = plan(2, { outcome: null });

  it('shows no answer rather than calculating forever, and lets the row name a leader', () => {
    expect(row('pctFunded').cell(draft)).toEqual({ state: 'none' });
    expect(evaluateRow(row('pctFunded'), [plan(1), draft]).leaders).toEqual([true, false]);
  });

  it('is still pending until its inputs have loaded', () => {
    expect(row('pctFunded').cell({ ...draft, load: 'loading', inputs: null, summary: null })).toEqual({ state: 'pending' });
  });
});

describe('asyncCell', () => {
  it('treats loading as pending even when the hook still holds the previous result', () => {
    const stale: Async<MonteCarloResult> = { result: mcResult(0.9), loading: true, error: null };
    expect(asyncCell(stale, (r) => r.successRate)).toEqual({ state: 'pending' });
  });

  it('is pending before the runner has reported anything', () => {
    expect(asyncCell(undefined, () => 1)).toEqual({ state: 'pending' });
  });

  it('reports a failure, and a finished run with no result or no value as none', () => {
    expect(asyncCell({ result: null, loading: false, error: 'boom' }, () => 1)).toEqual({ state: 'failed' });
    expect(asyncCell(done<MonteCarloResult>(null), () => 1)).toEqual({ state: 'none' });
    expect(asyncCell(done(mcResult(0.9)), () => null)).toEqual({ state: 'none' });
    expect(asyncCell(done(mcResult(0.9)), (r) => r.successRate)).toEqual({ state: 'ready', value: 0.9 });
  });
});

describe('evaluateRow leaders', () => {
  it('badges success with the bar it clears or misses, in the screen-wide colours', () => {
    expect([0.85, 0.849, 0.7, 0.69].map((v) => row('mcSuccess').badge!(v))).toEqual([
      { label: 'clears 85%', tone: 'green' }, { label: 'below 85%', tone: 'amber' }, { label: 'below 85%', tone: 'amber' }, { label: 'below 70%', tone: 'red' },
    ]);
  });

  it('marks the single best plan and reports its lead over the next best', () => {
    const r = evaluateRow(row('mcSuccess'), [plan(1, { mc: done(mcResult(0.91)) }), plan(2, { mc: done(mcResult(0.78)) }), plan(3, { mc: done(mcResult(0.94)) })]);
    expect(r.leaders).toEqual([false, false, true]);
    expect(r.leadText).toBe('+3.0 pts');
    expect(r.allTied).toBe(false);
  });

  it('ties every plan within the margin of the best', () => {
    const r = evaluateRow(row('mcSuccess'), [plan(1, { mc: done(mcResult(0.89)) }), plan(2, { mc: done(mcResult(0.91)) }), plan(3, { mc: done(mcResult(0.78)) })]);
    expect(r.leaders).toEqual([true, true, false]);
    expect(r.leadText).toBeNull();
  });

  it('is fully tied, with no leader, when every plan is within the margin', () => {
    const r = evaluateRow(row('mcSuccess'), [plan(1, { mc: done(mcResult(0.9)) }), plan(2, { mc: done(mcResult(0.91)) })]);
    expect(r.allTied).toBe(true);
    expect(r.leaders).toEqual([false, false]);
  });

  it('prefers the lower value on lower-is-better rows and words the lead as years earlier', () => {
    const earliest = (age: number | null) => done({ age, successRate: 0.86, rateBefore: null, plannedRate: null, iterations: 1, threshold: 0.85 });
    const r = evaluateRow(row('earliest'), [plan(1, { earliest: earliest(58) }), plan(2, { earliest: earliest(56) })]);
    expect(r.leaders).toEqual([false, true]);
    expect(r.leadText).toBe('2 yrs earlier');
  });

  it('uses a percentage margin with a dollar floor on dollar rows', () => {
    const near = evaluateRow(row('portfolio'), [plan(1, { outcome: outcome({ portfolio: 2_410_000 }) }), plan(2, { outcome: outcome({ portfolio: 2_420_000 }) })]);
    expect(near.allTied).toBe(true);
    const far = evaluateRow(row('portfolio'), [plan(1, { outcome: outcome({ portfolio: 2_410_000 }) }), plan(2, { outcome: outcome({ portfolio: 2_660_000 }) })]);
    expect(far.leaders).toEqual([false, true]);
    expect(far.leadText).toBe('+$250,000');
    const tiny = evaluateRow(row('penalties'), [plan(1, { summary: summary({ earlyWithdrawalPenalties: 0 }) }), plan(2, { summary: summary({ earlyWithdrawalPenalties: 14_000 }) })]);
    expect(tiny.leaders).toEqual([true, false]);
    expect(tiny.leadText).toBe('−$14,000');
  });

  it('waits for every plan: a pending cell blocks the row from naming a leader', () => {
    const r = evaluateRow(row('mcSuccess'), [plan(1), plan(2, { mc: { result: mcResult(0.5), loading: true, error: null } })]);
    expect(r.resolved).toBe(false);
    expect(r.leaders).toEqual([false, false]);
  });

  it('leaves a failed plan out of the comparison without blocking the rest', () => {
    const r = evaluateRow(row('mcSuccess'), [plan(1, { mc: done(mcResult(0.91)) }), plan(2, { mc: { result: null, loading: false, error: 'x' } }), plan(3, { mc: done(mcResult(0.7)) })]);
    expect(r.resolved).toBe(true);
    expect(r.leaders).toEqual([true, false, false]);
  });

  it('ranks "no answer" worse than any number, and ties when nobody has one', () => {
    const earliest = (age: number | null) => done({ age, successRate: null, rateBefore: null, plannedRate: null, iterations: 1, threshold: 0.85 });
    const some = evaluateRow(row('earliest'), [plan(1, { earliest: earliest(null) }), plan(2, { earliest: earliest(60) })]);
    expect(some.leaders).toEqual([false, true]);
    const all = evaluateRow(row('earliest'), [plan(1, { earliest: earliest(null) }), plan(2, { earliest: earliest(null) })]);
    expect(all.allTied).toBe(true);
  });

  it('shows a retired plan as Retired and leaves it out of the earliest-age comparison', () => {
    const retired = done({ age: null, successRate: null, rateBefore: null, plannedRate: 0.7, iterations: 1, threshold: 0.85, retired: true as const });
    const r = evaluateRow(row('earliest'), [plan(1, { earliest: retired }), plan(2, { earliest: done({ age: 60, successRate: 0.86, rateBefore: null, plannedRate: null, iterations: 1, threshold: 0.85 }) })]);
    expect(r.cells[0]).toEqual({ state: 'note', text: 'Retired' });
    expect(r.leaders).toEqual([false, false]);
    expect(r.resolved).toBe(true);
  });

  it('never scores a plan input', () => {
    const r = evaluateRow(row('annualSpend'), [plan(1), plan(2, { inputs: { ...DEF, annualSpend: 1 } as FireInputs })]);
    expect(r.leaders).toEqual([false, false]);
    expect(r.resolved).toBe(true);
    expect(row('annualSpend').score).toBeUndefined();
    expect(row('retireAge').score).toBeUndefined();
  });

  it('marks the dollar rows that scale with spend with a dagger, surplus included', () => {
    expect(row('surplus').dagger).toBe(true);
    expect(row('pctFunded').dagger).toBeUndefined();
  });

  it('shows the person 2 retire age row only when a plan has a person 2, and dashes it for a solo plan', () => {
    const p2Row = row('p2RetireAge');
    const solo = plan(1, { inputs: { ...DEF, p2Enabled: 0 } as FireInputs });
    const couple = plan(2, { inputs: { ...DEF, p2Enabled: 1, p2RetireAge: 58 } as FireInputs });
    expect(p2Row.show!([solo, solo])).toBe(false);
    expect(p2Row.show!([solo, couple])).toBe(true);
    expect(p2Row.cell(solo)).toEqual({ state: 'none' });
    expect(p2Row.cell(couple)).toEqual({ state: 'ready', value: 58 });
    expect(p2Row.score).toBeUndefined();
  });

  it('treats Yes as ahead of No on Coast today', () => {
    const r = evaluateRow(row('coast'), [plan(1, { outcome: outcome({ coastToday: true }) }), plan(2, { outcome: outcome({ coastToday: false }) })]);
    expect(r.leaders).toEqual([true, false]);
  });

  it('reads the median ending balance off the last point of the simulated p50 band', () => {
    const r = evaluateRow(row('medianEnd'), [plan(1, { mc: done(mcResult(0.9, { bands: { p10: [], p25: [], p50: [1, 2_400_000], p75: [], p90: [] } })) }), plan(2)]);
    expect(r.cells[0]).toEqual({ state: 'ready', value: 2_400_000 });
    expect(r.leaders).toEqual([true, false]);
  });
});

describe('tallies and filters', () => {
  const plans = [
    plan(1, { mc: done(mcResult(0.91)), outcome: outcome({ pctFunded: 1.04 }) }),
    plan(2, { mc: done(mcResult(0.78)), outcome: outcome({ pctFunded: 0.88 }) }),
    plan(3, { mc: done(mcResult(0.94)), outcome: outcome({ pctFunded: 1.12 }) }),
  ];
  const results = COMPARE_ROWS.map((r) => evaluateRow(r, plans));

  it('counts rows led per plan in each group, ignoring inputs and fully tied rows', () => {
    const tally = tallyByGroup(results, plans.length);
    expect(tally.funding[2]).toBeGreaterThanOrEqual(1);
    const total = Object.values(tally).flat().reduce((a, b) => a + b, 0);
    const led = results.filter((r) => r.row.score).reduce((n, r) => n + r.leaders.filter(Boolean).length, 0);
    expect(total).toBe(led);
  });

  it('filters rows by plan, by inputs, or not at all', () => {
    expect(results.filter((r) => rowMatchesFilter(r, 'all'))).toHaveLength(COMPARE_ROWS.length);
    expect(results.filter((r) => rowMatchesFilter(r, 'inputs')).map((r) => r.row.id)).toEqual(['retireAge', 'p2RetireAge', 'annualSpend']);
    expect(results.filter((r) => rowMatchesFilter(r, 2)).every((r) => r.leaders[2])).toBe(true);
  });
});

describe('repairSelection', () => {
  const s = (...ids: number[]) => ids.map((id) => ({ id }));
  it('keeps order, drops missing and duplicate ids, tops up to two, caps at the max', () => {
    expect(repairSelection([], s(3, 1, 2))).toEqual([3, 1]);
    expect(repairSelection([2, 99], s(3, 1, 2))).toEqual([2, 3]);
    expect(repairSelection([2, 2], s(3, 1, 2))).toEqual([2, 3]);
    expect(repairSelection([1, 2, 3, 4], s(1, 2, 3, 4))).toEqual([1, 2, 3]);
    const same = [3, 1];
    expect(repairSelection(same, s(3, 1, 2))).toBe(same);
  });
});

describe('isOlderSnapshot', () => {
  it('flags a snapshot from an earlier calendar year only', () => {
    const now = new Date('2026-10-24T12:00:00Z');
    expect(isOlderSnapshot('2025-12-31T12:00:00Z', now)).toBe(true);
    expect(isOlderSnapshot('2026-01-02T12:00:00Z', now)).toBe(false);
    expect(isOlderSnapshot('not a date', now)).toBe(false);
  });
});

describe('comparisonNotes', () => {
  const inp = (o: Partial<FireInputs>) => ({ inputs: { ...DEF, ...o } as FireInputs });

  it('says nothing when the plans share every assumption that matters', () => {
    expect(comparisonNotes([inp({}), inp({})])).toEqual([]);
    expect(comparisonNotes([inp({})])).toEqual([]);
  });

  it('lists what differs and why the dagger rows are a fact, not a verdict', () => {
    const [w] = comparisonNotes([inp({ p2Enabled: 0, p1RetireAge: 60, annualSpend: 90000 }), inp({ p2Enabled: 0, p1RetireAge: 55, annualSpend: 72000 })]);
    expect(w.message).toContain('planned retirement age (60, 55)');
    expect(w.message).toContain('annual spend ($90,000, $72,000)');
    expect(w.message).toContain('†');
    expect(w.message).not.toContain('Market assumptions');
  });

  it('does not report a life-expectancy difference when only the household differs', () => {
    const [w] = comparisonNotes([inp({ p2Enabled: 1, p1LifeExp: 90, p2LifeExp: 88 }), inp({ p2Enabled: 0, p1LifeExp: 90, p2LifeExp: 88 })]);
    expect(w.message).toContain('household (couple, solo)');
    expect(w.message).not.toContain('life expectancy');
    expect(w.message).not.toContain('retirement age');
  });

  it('folds a filing-status change that comes with the household into one entry', () => {
    const [w] = comparisonNotes([inp({ p2Enabled: 1, filingStatus: 'mfj' }), inp({ p2Enabled: 0, filingStatus: 'single' })]);
    expect(w.message).toContain('household (couple filing mfj, solo filing single)');
    expect(w.message).not.toContain('filing status');
  });

  it('still reports filing status when the household is the same', () => {
    const [w] = comparisonNotes([inp({ p2Enabled: 0, filingStatus: 'mfj' }), inp({ p2Enabled: 0, filingStatus: 'single' })]);
    expect(w.message).toContain('filing status (mfj, single)');
    expect(w.message).not.toContain('†');
  });

  it('compares person 2 life expectancy and retire age between two couples', () => {
    const [w] = comparisonNotes([
      inp({ p2Enabled: 1, p1RetireAge: 55, p2RetireAge: 55, p1LifeExp: 90, p2LifeExp: 88 }),
      inp({ p2Enabled: 1, p1RetireAge: 55, p2RetireAge: 60, p1LifeExp: 90, p2LifeExp: 95 }),
    ]);
    expect(w.message).toContain('planned retirement age (55/55, 55/60)');
    expect(w.message).toContain('life expectancy (90/88, 90/95)');
  });

  it('shows a solo plan next to a couple by person 1 alone when person 1 differs', () => {
    const [w] = comparisonNotes([inp({ p2Enabled: 1, p1RetireAge: 55, p2RetireAge: 55 }), inp({ p2Enabled: 0, p1RetireAge: 50 })]);
    expect(w.message).toContain('planned retirement age (55/55, 50)');
  });

  it('flags differing market assumptions separately', () => {
    const [w] = comparisonNotes([inp({ inflation: 0.025 }), inp({ inflation: 0.03 })]);
    expect(w.message).toContain('inflation (2.5%, 3.0%)');
    expect(w.message).toContain('Market assumptions differ too');
    expect(w.message).not.toContain('†');
  });
});

describe('mixed return models', () => {
  const mixed = [plan(1, { mc: done(mcResult(0.88)), mode: 'assumed' }), plan(2, { mc: done(mcResult(0.99)), mode: 'historical' })];

  it('still picks a leader and flags a model-dependent row', () => {
    const r = evaluateRow(row('mcSuccess'), mixed);
    expect(r.leaders).toEqual([false, true]);
    expect(r.mixedModels).toBe(true);
    expect(tallyByGroup([r], 2).safety).toEqual([0, 1]);
  });

  it('does not flag rows that ignore the return model', () => {
    expect(evaluateRow(row('portfolio'), mixed).mixedModels).toBe(false);
  });

  it('does not flag plans on the same model', () => {
    const same = mixed.map((p) => ({ ...p, mode: 'historical' as const }));
    expect(evaluateRow(row('mcSuccess'), same).mixedModels).toBe(false);
    expect(evaluateRow(row('mcSuccess'), [plan(1), plan(2)]).mixedModels).toBe(false);
  });

  it('marks exactly the model-dependent rows', () => {
    expect(COMPARE_ROWS.filter((r) => r.modelDependent).map((r) => r.id)).toEqual(['mcSuccess', 'mcFlex', 'mcCuts', 'earliest', 'medianEnd']);
  });

  it('names the plans on each model in the note', () => {
    expect(mixedModelsNote(mixed)).toMatch(/^B uses historical returns while A uses assumed returns\./);
    expect(mixedModelsNote([{ mode: 'historical' }, { mode: 'assumed' }, { mode: 'historical' }])).toMatch(/^A and C use historical returns while B uses assumed returns\./);
    expect(mixedModelsNote([{ mode: 'historical' }, { mode: 'historical' }])).toBeNull();
    expect(mixedModelsNote([{}, {}])).toBeNull();
  });
});
