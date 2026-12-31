import type { FireInputs, ScenarioResult, MonteCarloResult, EarliestFireResult } from '../../types/index';
import type { ScenarioSummary } from '../Compare';
import type { PlanWarning } from '../../utils/planWarnings';
import { fmtApprox, fmtK, fmtSuccess, fmtWholePct } from '../../format/index';
import { successTone } from '../../utils/successTone';
import type { PlanReturnModel } from '../../state/compareReturnModels';
import { PLAN_SUCCESS_RATE, YEARLY_DRAW, YEARLY_NEED } from '../../utils/terms';
import { MC_OK_THRESHOLD, MC_CAUTION_THRESHOLD, MC_DEFAULT_ITERATIONS } from '../../constants/financial';

// Bounds concurrent Monte Carlo workers (two per plan) and the side-by-side columns.
export const MAX_COMPARE = 3;

/** The plan on screen, chosen beside saved scenarios (their ids start at 1). Compared as it stands, never written to file. */
export const CURRENT_PLAN_ID = 0;

/** The scenario the plan on screen came from, and whether the plan has been edited since. */
export interface WorkingFrom {
  id: number;
  name: string;
  edited: boolean;
}

export const currentPlanName = (from: WorkingFrom | null): string => (from && !from.edited ? 'Current plan' : 'Current plan (unsaved)');

/** Everything Compare can show, in the order it fills empty slots: the scenario being worked from, then the edited plan
 *  itself, then the other scenarios. A plan with nothing new to compare comes last. */
export function compareChoices(sorted: { id: number }[], from: WorkingFrom | null): { id: number }[] {
  const current = { id: CURRENT_PLAN_ID };
  const base = from && sorted.find((s) => s.id === from.id);
  if (!base) return [...sorted, current];
  const others = sorted.filter((s) => s.id !== base.id);
  return from.edited ? [base, current, ...others] : [base, ...others, current];
}

export type GroupId ='safety' | 'timing' | 'funding' | 'spending' | 'taxes' | 'legacy';

export const GROUPS: { id: GroupId; label: string }[] = [
  { id: 'safety', label: 'Safety' },
  { id: 'timing', label: 'Timing' },
  { id: 'funding', label: 'Funding' },
  { id: 'spending', label: 'Spending' },
  { id: 'taxes', label: 'Taxes & health' },
  { id: 'legacy', label: 'Legacy' },
];

export interface Async<T> {
  result: T | null;
  loading: boolean;
  error: string | null;
}

export interface PlanData {
  id: number;
  name: string;
  load: 'loading' | 'failed' | 'ready';
  inputs: FireInputs | null;
  outcome: ScenarioResult | null;
  summary: ScenarioSummary | null;
  mc?: Async<MonteCarloResult>;
  earliest?: Async<EarliestFireResult>;
  /** Return model the plan's Monte Carlo figures were run on. Absent means assumed. */
  mode?: PlanReturnModel;
}

// 'none' is a finished calculation with no answer (e.g. no age clears the bar), which ranks worse
// than any number; 'failed' is excluded from the comparison; 'pending' blocks the row's leader;
// 'note' is a finished answer that is not a number (a retired plan has no earliest age), shown and not scored.
export type Cell =
  | { state: 'ready'; value: number }
  | { state: 'pending' }
  | { state: 'failed' }
  | { state: 'none' }
  | { state: 'note'; text: string };

type Margin = { abs: number } | { rel: number; floor: number };

export interface CompareRowDef {
  id: string;
  group: GroupId;
  label: string;
  sub: string;
  tip?: string;
  /** Scales with spend or retire date, so a lead is a fact rather than a verdict. */
  dagger?: boolean;
  /** Omit the row unless this holds for the plans being compared. */
  show?: (plans: PlanData[]) => boolean;
  fmt: (v: number) => string;
  badge?: (v: number) => { label: string; tone: 'green' | 'amber' | 'red' } | null;
  /** Show only the badge, not the formatted value. */
  badgeOnly?: boolean;
  noneText?: string;
  /** Changes with the return model, so a lead between plans on different models compares unlike figures. */
  modelDependent?: boolean;
  /** Absent for a plan input the user chose, which is shown but never scored. */
  score?: { direction: 'higher' | 'lower'; margin: Margin; lead: (d: number) => string };
  cell: (p: PlanData) => Cell;
}

const PENDING: Cell = { state: 'pending' };
const FAILED: Cell = { state: 'failed' };
const NONE: Cell = { state: 'none' };

function syncCell(p: PlanData, pick: (o: ScenarioResult, s: ScenarioSummary, i: FireInputs) => number | null): Cell {
  if (p.load === 'failed') return FAILED;
  if (!p.summary || !p.inputs) return PENDING;
  // Loaded, but nothing can be projected until the plan has a retirement age.
  if (!p.outcome) return NONE;
  const v = pick(p.outcome, p.summary, p.inputs);
  return v == null ? NONE : { state: 'ready', value: v };
}

// The Monte Carlo hook keeps the previous result while it re-runs, so `loading` has to win over `result`.
export function asyncCell<T>(a: Async<T> | undefined, pick: (r: T) => number | null): Cell {
  if (!a || a.loading) return PENDING;
  if (a.error) return FAILED;
  if (!a.result) return NONE;
  const v = pick(a.result);
  return v == null ? NONE : { state: 'ready', value: v };
}

const PTS: Margin = { abs: 0.02 };
const YEAR: Margin = { abs: 1 };
const EXACT: Margin = { abs: 0 };
const DOLLAR: Margin = { rel: 0.01, floor: 1000 };

const pts = (d: number): string => `${(d * 100).toFixed(1)} pts`;
const plus = (d: number): string => `+${fmtApprox(d)}`;
const minus = (d: number): string => `−${fmtApprox(d)}`;
const yrs = (n: number): string => `${n} yr${n === 1 ? '' : 's'}`;
const okPct = Math.round(MC_OK_THRESHOLD * 100);
const SUCCESS_BADGE = { green: `clears ${okPct}%`, amber: `below ${okPct}%`, red: `below ${Math.round(MC_CAUTION_THRESHOLD * 100)}%` };

export const COMPARE_ROWS: CompareRowDef[] = [
  {
    id: 'mcSuccess', modelDependent: true, group: 'safety', label: PLAN_SUCCESS_RATE,
    sub: 'Higher is better. Within 2 pts is a tie.',
    tip: `Share of ${MC_DEFAULT_ITERATIONS.toLocaleString('en-US')} random market sequences that end above the bequest target. Each plan is run at its own planned retirement age. The bar is ${okPct}%.`,
    fmt: fmtSuccess,
    badge: (v) => ({ label: SUCCESS_BADGE[successTone(v)], tone: successTone(v) }),
    score: { direction: 'higher', margin: PTS, lead: (d) => `+${pts(d)}` },
    cell: (p) => asyncCell(p.mc, (r) => r.successRate),
  },
  {
    id: 'mcFlex', modelDependent: true, group: 'safety', label: 'Success with each plan’s spending rule', sub: 'Higher is better',
    tip: 'The same simulated paths, but discretionary spending is trimmed when the portfolio falls behind.',
    fmt: fmtSuccess,
    score: { direction: 'higher', margin: PTS, lead: (d) => `+${pts(d)}` },
    cell: (p) => asyncCell(p.mc, (r) => r.flexSuccessRate),
  },
  {
    id: 'mcCuts', modelDependent: true, group: 'safety', label: 'Typical years of spending cuts', sub: 'Lower is better',
    tip: 'How many retirement years a typical simulated path triggers a guardrail spending cut.',
    fmt: (v) => yrs(Math.round(v)),
    score: { direction: 'lower', margin: EXACT, lead: (d) => `${Math.round(d)} fewer` },
    cell: (p) => asyncCell(p.mc, (r) => r.medianCutYears),
  },
  {
    id: 'coast', group: 'safety', label: 'CoastFIRE today?', sub: '',
    fmt: (v) => (v ? 'Yes' : 'No'),
    badge: (v) => ({ label: v ? 'Yes' : 'No', tone: v ? 'green' : 'red' }),
    badgeOnly: true,
    score: { direction: 'higher', margin: EXACT, lead: () => '' },
    cell: (p) => syncCell(p, (o) => (o.coastToday ? 1 : 0)),
  },
  {
    id: 'earliest', modelDependent: true, group: 'timing', label: `Can retire at (${okPct}% success)`, sub: 'Lower is better. Within 1 yr is a tie.',
    tip: `Earliest retirement age where at least ${okPct}% of 10,000 random market sequences end with money left. It searches each plan's finances and ignores its planned retirement age, so two plans that differ only in that tie here.`,
    fmt: String, noneText: 'Not found',
    score: { direction: 'lower', margin: YEAR, lead: (d) => `${yrs(d)} earlier` },
    cell: (p) => (p.earliest?.result?.retired && !p.earliest.loading ? { state: 'note', text: 'Retired' } : asyncCell(p.earliest, (r) => r.age)),
  },
  {
    id: 'fundedAge', group: 'timing', label: 'Age the FIRE target is reached', sub: 'Before Social Security. Lower is better.',
    tip: "First age the portfolio reaches the plan's FIRE target before Social Security, at that plan's own withdrawal rate.",
    fmt: String, noneText: 'Not reached',
    score: { direction: 'lower', margin: YEAR, lead: (d) => `${yrs(d)} earlier` },
    cell: (p) => syncCell(p, (_o, s) => s.fireAge),
  },
  {
    id: 'retireAge', group: 'timing', label: 'Planned retirement age', sub: 'Your choice, not scored',
    fmt: String,
    cell: (p) => syncCell(p, (_o, _s, i) => i.p1RetireAge),
  },
  {
    id: 'pctFunded', group: 'funding', label: 'Funded at retirement', sub: 'Before Social Security, at each plan’s own withdrawal rate. Higher is better.',
    tip: "Portfolio at retirement against that plan's own FIRE target before Social Security, so it already adjusts for spending.",
    fmt: fmtWholePct,
    score: { direction: 'higher', margin: PTS, lead: (d) => `+${pts(d)}` },
    cell: (p) => syncCell(p, (o) => o.pctFunded),
  },
  {
    id: 'surplus', group: 'funding', label: 'Over or under the FIRE target', sub: 'Before Social Security. Higher is better.', dagger: true,
    fmt: fmtApprox,
    score: { direction: 'higher', margin: DOLLAR, lead: plus },
    cell: (p) => syncCell(p, (o) => o.surplusOverFire),
  },
  {
    id: 'portfolio', group: 'funding', label: 'Portfolio at retirement', sub: 'Higher is better', dagger: true,
    fmt: fmtApprox,
    score: { direction: 'higher', margin: DOLLAR, lead: plus },
    cell: (p) => syncCell(p, (o) => o.portfolio),
  },
  {
    id: 'portfolio90', group: 'funding', label: 'Portfolio at age 90', sub: 'Average returns every year. Higher is better.', tip: 'Or in the plan’s last year, when it ends before 90.', dagger: true,
    fmt: fmtApprox,
    score: { direction: 'higher', margin: DOLLAR, lead: plus },
    cell: (p) => syncCell(p, (o) => o.portfolioAt90),
  },
  {
    id: 'p2RetireAge', group: 'timing', label: 'Person 2 planned retirement age', sub: 'Your choice, not scored',
    fmt: String,
    show: (plans) => plans.some((p) => p.inputs?.p2Enabled),
    cell: (p) => syncCell(p, (_o, _s, i) => (i.p2Enabled ? i.p2RetireAge : null)),
  },
  {
    id: 'annualSpend', group: 'spending', label: 'Annual spend', sub: 'Your choice, not scored',
    fmt: fmtK,
    cell: (p) => syncCell(p, (_o, _s, i) => i.annualSpend),
  },
  {
    id: 'drawPre', group: 'spending', label: YEARLY_NEED, sub: 'Lower is better', dagger: true,
    fmt: fmtApprox,
    score: { direction: 'lower', margin: DOLLAR, lead: minus },
    cell: (p) => syncCell(p, (o) => o.netDrawPreSS),
  },
  {
    id: 'drawPost', group: 'spending', label: YEARLY_DRAW, sub: 'Lower is better', dagger: true,
    fmt: fmtApprox,
    score: { direction: 'lower', margin: DOLLAR, lead: minus },
    cell: (p) => syncCell(p, (o) => o.netDrawPostSS),
  },
  {
    id: 'taxes', group: 'taxes', label: 'Lifetime taxes on withdrawals', sub: 'Lower is better. Excludes wage tax.', dagger: true,
    tip: 'Income, capital-gains, Social Security, NIIT, Roth-conversion and state tax over the whole projection. Wage tax and FICA are not included. Medicare IRMAA is counted under healthcare instead.',
    fmt: fmtApprox,
    score: { direction: 'lower', margin: DOLLAR, lead: minus },
    cell: (p) => syncCell(p, (_o, s) => s.lifetimeTaxes),
  },
  {
    id: 'penalties', group: 'taxes', label: 'Early-withdrawal penalties', sub: 'Lower is better',
    fmt: fmtApprox,
    score: { direction: 'lower', margin: { abs: 1 }, lead: minus },
    cell: (p) => syncCell(p, (_o, s) => s.earlyWithdrawalPenalties),
  },
  {
    id: 'healthcare', group: 'taxes', label: 'Healthcare incl. IRMAA (lifetime)', sub: 'Lower is better', dagger: true,
    tip: 'ACA premiums, Medicare costs and the IRMAA surcharge, summed over the projection.',
    fmt: fmtApprox,
    score: { direction: 'lower', margin: DOLLAR, lead: minus },
    cell: (p) => syncCell(p, (_o, s) => s.lifetimeHealthcare),
  },
  {
    id: 'medianEnd', modelDependent: true, group: 'legacy', label: 'Median ending balance', sub: 'Simulated markets, end of the plan. Higher is better.', dagger: true,
    tip: 'The middle simulated outcome for the portfolio at the end of the plan horizon.',
    fmt: fmtApprox,
    score: { direction: 'higher', margin: DOLLAR, lead: plus },
    cell: (p) => asyncCell(p.mc, (r) => r.bands.p50[r.bands.p50.length - 1] ?? null),
  },
];

export interface RowResult {
  row: CompareRowDef;
  cells: Cell[];
  /** True where the plan is within the tie margin of the best resolved value. */
  leaders: boolean[];
  /** Every compared plan is within the margin, so nobody is ahead. */
  allTied: boolean;
  /** No cell is still pending. */
  resolved: boolean;
  /** How far the single leader is ahead of the next-best plan, formatted. */
  leadText: string | null;
  /** A model-dependent row whose plans are not all on the same return model. */
  mixedModels: boolean;
}

export function evaluateRow(row: CompareRowDef, plans: PlanData[]): RowResult {
  const cells = plans.map(row.cell);
  const mixedModels = !!row.modelDependent && new Set(plans.map((p) => p.mode ?? 'assumed')).size > 1;
  const empty: RowResult = { row, cells, leaders: cells.map(() => false), allTied: false, resolved: false, leadText: null, mixedModels };
  if (!row.score) return { ...empty, resolved: true };
  if (cells.some((c) => c.state === 'pending')) return empty;
  const { direction, margin, lead } = row.score;
  const worst = direction === 'higher' ? -Infinity : Infinity;
  const vals = cells.map((c) => (c.state === 'ready' ? c.value : c.state === 'none' ? worst : null));
  const compared = vals.filter((v): v is number => v != null);
  if (compared.length < 2) return { ...empty, resolved: true };
  const best = direction === 'higher' ? Math.max(...compared) : Math.min(...compared);
  const tol = 'abs' in margin ? margin.abs : Math.max(margin.rel * Math.abs(best), margin.floor);
  // The epsilon keeps a margin of exactly 2 pts a tie: 0.91 - 0.89 is 0.0200000000000000178.
  const near = (v: number): boolean => (Number.isFinite(best) ? Math.abs(v - best) <= tol + 1e-9 : v === best);
  const leaders = vals.map((v) => v != null && near(v));
  const allTied = compared.every(near);
  let leadText: string | null = null;
  if (!allTied && leaders.filter(Boolean).length === 1) {
    const rest = vals.filter((v, i): v is number => v != null && !leaders[i] && Number.isFinite(v));
    if (rest.length > 0) {
      const next = direction === 'higher' ? Math.max(...rest) : Math.min(...rest);
      const d = Math.abs(best - next);
      leadText = d > 0 ? lead(d) || null : null;
    }
  }
  return { row, cells, leaders: allTied ? leaders.map(() => false) : leaders, allTied, resolved: true, leadText, mixedModels };
}

/** Rows each plan leads, per group. Unscored rows and fully tied rows count for nobody. */
export function tallyByGroup(results: RowResult[], planCount: number): Record<GroupId, number[]> {
  const out = Object.fromEntries(GROUPS.map((g) => [g.id, new Array<number>(planCount).fill(0)])) as Record<GroupId, number[]>;
  for (const r of results) {
    if (!r.row.score) continue;
    r.leaders.forEach((led, i) => {
      if (led) out[r.row.group][i] += 1;
    });
  }
  return out;
}

export type RowFilter = 'all' | 'inputs' | number;

export function rowMatchesFilter(r: RowResult, filter: RowFilter): boolean {
  if (filter === 'all') return true;
  if (filter === 'inputs') return !r.row.score;
  return r.leaders[filter] === true;
}

/** The chosen ids, kept in order, minus any that no longer exist, topped up to 2 from the
 *  front of `choices` and capped at `max`. Returns `prev` itself when nothing changes. */
export function repairSelection(prev: number[], choices: { id: number }[], max: number = MAX_COMPARE): number[] {
  const valid = prev.filter((id, i) => choices.some((s) => s.id === id) && prev.indexOf(id) === i).slice(0, max);
  const extra = choices
    .filter((s) => !valid.includes(s.id))
    .slice(0, Math.max(0, 2 - valid.length))
    .map((s) => s.id);
  const next = [...valid, ...extra];
  return next.length === prev.length && next.every((id, i) => id === prev[i]) ? prev : next;
}

export function isOlderSnapshot(updatedAt: string, now: Date = new Date()): boolean {
  const saved = new Date(updatedAt);
  return !Number.isNaN(saved.getTime()) && saved.getFullYear() < now.getFullYear();
}

const pct1 = (v: number): string => (v * 100).toFixed(1) + '%';

/** Which assumptions differ among the selected plans, as one note. It explains the comparison;
 *  it never suppresses a leader. */
export function comparisonNotes(plans: { inputs: FireInputs; mode?: PlanReturnModel }[]): PlanWarning[] {
  if (plans.length < 2) return [];
  const diffs: { label: string; values: string[]; scales: boolean; assumption: boolean }[] = [];
  const add = (label: string, values: string[], kind: 'scales' | 'assumption' | 'other'): void => {
    diffs.push({ label, values, scales: kind === 'scales', assumption: kind === 'assumption' });
  };
  const check = (label: string, get: (i: FireInputs) => string, kind: 'scales' | 'assumption' | 'other'): void => {
    const values = plans.map((p) => get(p.inputs));
    if (new Set(values).size > 1) add(label, values, kind);
  };
  // Person 2's value only counts among plans that have a person 2, so a solo plan next to a couple
  // is a household difference, not a life-expectancy or retire-age one.
  const checkPerPerson = (label: string, p1: (i: FireInputs) => number, p2: (i: FireInputs) => number): void => {
    const couples = plans.filter((p) => p.inputs.p2Enabled);
    const differs = new Set(plans.map((p) => p1(p.inputs))).size > 1 || new Set(couples.map((p) => p2(p.inputs))).size > 1;
    if (differs) add(label, plans.map((p) => (p.inputs.p2Enabled ? `${p1(p.inputs)}/${p2(p.inputs)}` : String(p1(p.inputs)))), 'scales');
  };
  checkPerPerson('planned retirement age', (i) => i.p1RetireAge, (i) => i.p2RetireAge);
  check('annual spend', (i) => fmtK(i.annualSpend), 'scales');
  checkPerPerson('life expectancy', (i) => i.p1LifeExp, (i) => i.p2LifeExp);
  check('bequest target', (i) => fmtK(i.bequestTarget), 'scales');
  check('withdrawal rate', (i) => pct1(i.swr), 'scales');
  const household = (i: FireInputs): string => (i.p2Enabled ? 'couple' : 'solo');
  // Filing status usually follows household, so when both differ they read as one difference.
  const householdDiffers = new Set(plans.map((p) => household(p.inputs))).size > 1;
  const filingDiffers = new Set(plans.map((p) => String(p.inputs.filingStatus))).size > 1;
  if (householdDiffers) {
    add('household', plans.map((p) => (filingDiffers ? `${household(p.inputs)} filing ${String(p.inputs.filingStatus)}` : household(p.inputs))), 'scales');
  }
  check('retirement return', (i) => pct1(i.returnRetire), 'assumption');
  check('inflation', (i) => pct1(i.inflation), 'assumption');
  check('return volatility', (i) => pct1(i.returnStdDev), 'assumption');
  if (!householdDiffers) check('filing status', (i) => String(i.filingStatus), 'other');
  if (diffs.length === 0) return [];
  let message = `Plans differ in ${diffs.map((d) => `${d.label} (${d.values.join(', ')})`).join('; ')}.`;
  if (diffs.some((d) => d.scales)) message += ' Rows marked † scale with these, so "ahead" there is a fact, not a verdict.';
  if (diffs.some((d) => d.assumption)) message += ' Market assumptions differ too, so success rates reflect them as well.';
  return [{ message }];
}

/** The note shown when plans sit on different return models; null when they all match. */
export function mixedModelsNote(plans: { mode?: PlanReturnModel }[]): string | null {
  const letters = (m: PlanReturnModel): string[] => plans.flatMap((p, i) => ((p.mode ?? 'assumed') === m ? [PLAN_LETTERS[i]] : []));
  const hist = letters('historical');
  const assumed = letters('assumed');
  if (hist.length === 0 || assumed.length === 0) return null;
  const list = (l: string[]): string => (l.length === 2 ? `${l[0]} and ${l[1]}` : l.join(', '));
  const verb = (l: string[]): string => (l.length === 1 ? 'uses' : 'use');
  return `${list(hist)} ${verb(hist)} historical returns while ${list(assumed)} ${verb(assumed)} assumed returns. Winners are still calculated, but on the rows marked * they compare figures from different models, and a plan on historical returns will usually lead. Put the plans on the same model for a like-for-like ranking.`;
}

export function savedMonth(updatedAt: string): string {
  const d = new Date(updatedAt);
  return Number.isNaN(d.getTime()) ? '' : d.toLocaleDateString(undefined, { month: 'short', year: 'numeric' });
}

export const PLAN_LETTERS = ['A', 'B', 'C'] as const;
