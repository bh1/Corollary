import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { TabProps, FireInputs, ScenarioResult, ProjectionRow, MonteCarloResult, EarliestFireResult } from '../types/index';
import { calcScenarios, calcProjection } from '../calc/engine';
import { useMonteCarloWorker } from '../hooks/useMonteCarloWorker';
import { useEarliestFireWorker } from '../hooks/useEarliestFireWorker';
import { MC_DEFAULT_ITERATIONS } from '../constants/financial';
import { storage } from '../state/storage';
import { DEF } from '../state/defaults';
import { deriveAges } from '../state/store';
import { withDerivedTaxRates } from '../calc/tax';
import { fmtAxis, fmtK } from '../format/index';
import { TabDescription } from '../components/TabDescription'
import { CardTitle } from '../components/CardTitle'
import { ChartCanvas, chartDefaults, getCC, type AnyChartConfig } from '../components/ChartCanvas';
import { getCompareWarning, type PlanWarning } from '../utils/planWarnings';
import { PlanAlerts } from './dashboard/PlanAlerts';
import { inputDiffLines } from './compare/inputDiff';
import { SideBySide } from './compare/SideBySide';
import { WhyTheyDiffer } from './compare/WhyTheyDiffer';
import { useCompareModels } from '../state/compareReturnModels';
import {
  CURRENT_PLAN_ID,
  MAX_COMPARE,
  PLAN_LETTERS,
  compareChoices,
  comparisonNotes,
  currentPlanName,
  mixedModelsNote,
  repairSelection,
  type Async,
  type PlanData,
} from './compare/rows';

export { MAX_COMPARE };

// Pure so it's unit-testable without mounting; the chosen ids live in App so they outlive the tab.
export const repairCompareSelection = repairSelection;

function loadAugmented(data: FireInputs): FireInputs {
  const merged = deriveAges({ ...DEF, ...data });
  return withDerivedTaxRates(merged);
}

function outcomeOf(inputs: FireInputs, name: string): ScenarioResult | null {
  return calcScenarios(inputs, [{ label: name, overrides: {} }])[0] ?? null;
}

export interface ScenarioSummary {
  /** Withdrawal-phase taxes only (no wage tax or FICA); IRMAA is counted under healthcare. */
  lifetimeTaxes: number;
  earlyWithdrawalPenalties: number;
  /** ACA and Medicare costs including the IRMAA surcharge. */
  lifetimeHealthcare: number;
  fireAge: number | null;
  yearsToFIRE: number | null;
}

// Derives lifetime-tax and years-to-FIRE from an already-computed projection — split out
// from summarizeProjection so callers holding a cached projection (Compare's own render)
// don't pay for a second calcProjection pass. fireAge crosses the target before
// Social Security, the same one the funded rows and the Dashboard use.
function summarizeFromProjection(proj: ProjectionRow[], inputs: FireInputs): ScenarioSummary {
  const lifetimeTaxes = proj.reduce(
    (sum, r) => sum + r.ordinaryTax + r.ltcgTax + r.ssTax + r.niit + r.convTaxCost + (r.iraConvTaxCost ?? 0) + r.addlStateTax,
    0
  );
  const earlyWithdrawalPenalties = proj.reduce((sum, r) => sum + r.earlyWithdrawalPenalty, 0);
  const lifetimeHealthcare = proj.reduce((sum, r) => sum + r.totalHC, 0);
  const startAge = inputs.p1Age || 0;
  const fireRow = proj.find((r) => r.pctFunded >= 1 && r.p1age > startAge);
  const fireAge = fireRow ? fireRow.p1age : null;
  const yearsToFIRE = fireRow ? fireRow.p1age - startAge : null;
  return { lifetimeTaxes, earlyWithdrawalPenalties, lifetimeHealthcare, fireAge, yearsToFIRE };
}

export function summarizeProjection(inputs: FireInputs): ScenarioSummary {
  return summarizeFromProjection(calcProjection(inputs), inputs);
}

// Renders nothing — exists only to host one pair of worker hooks per selected scenario, since
// hooks can't be called in a loop. Reports both results up as they resolve and clears them when
// the scenario is deselected, so re-selecting one never flashes its previous run.
function PlanRunner({
  id,
  inputs,
  model,
  onUpdate,
  onRemove,
}: {
  id: number;
  inputs: FireInputs;
  model: 'assumed' | 'historical';
  onUpdate: (id: number, mc: Async<MonteCarloResult>, earliest: Async<EarliestFireResult>) => void;
  onRemove: (id: number) => void;
}): null {
  const mode = model === 'historical' ? 'historicalBlock' : 'normal';
  const { result: mcResult, loading: mcLoading, error: mcError } = useMonteCarloWorker(inputs, MC_DEFAULT_ITERATIONS, undefined, mode);
  const { result: efResult, loading: efLoading, error: efError } = useEarliestFireWorker(inputs, true, mode);
  useEffect(() => {
    onUpdate(
      id,
      { result: mcResult, loading: mcLoading, error: mcError },
      { result: efResult, loading: efLoading, error: efError }
    );
  }, [id, mcResult, mcLoading, mcError, efResult, efLoading, efError, onUpdate]);
  useEffect(() => () => onRemove(id), [id, onRemove]);
  return null;
}

interface TrajectorySeries {
  name: string;
  proj: ProjectionRow[];
  retireAge: number;
}

const PLAN_DASH: number[][] = [[], [7, 4], [10, 3, 2, 3]];

function planColors(): string[] {
  const s = getComputedStyle(document.documentElement);
  const cc = getCC();
  return [
    s.getPropertyValue('--plan-a').trim() || cc.blue,
    s.getPropertyValue('--plan-b').trim() || cc.purple,
    s.getPropertyValue('--plan-c').trim() || cc.accent,
  ];
}

function buildCompareTrajectoryConfig(series: TrajectorySeries[], _canvas: HTMLCanvasElement): AnyChartConfig {
  const ages = Array.from(new Set(series.flatMap((s) => s.proj.map((r) => r.p1age)))).sort((a, b) => a - b);
  const byAge = series.map((s) => new Map(s.proj.map((r) => [r.p1age, r.combined])));
  const colors = planColors();

  const d = chartDefaults();
  (d.plugins!.tooltip as Record<string, unknown>).callbacks = {
    title: (items: { label: string }[]) => `Age ${items[0]?.label}`,
    label: (c: { dataset: { label: string }; raw: number | null }) =>
      c.raw == null ? '' : ` ${c.dataset.label}: ${fmtK(c.raw)}`,
  };
  const y = d.scales?.y as { ticks?: Record<string, unknown> } | undefined;
  if (y) y.ticks = { ...(y.ticks ?? {}), callback: (v: string | number) => fmtAxis(Number(v)) };

  const retireMarkers = {
    id: 'retireMarkers',
    afterDatasetsDraw(chart: { ctx: CanvasRenderingContext2D; chartArea: { top: number; bottom: number }; scales: Record<string, { getPixelForValue: (v: number) => number }> }) {
      const { ctx, chartArea, scales } = chart;
      ctx.save();
      ctx.setLineDash([2, 3]);
      ctx.lineWidth = 1;
      series.forEach((s, i) => {
        const idx = ages.indexOf(s.retireAge);
        if (idx < 0) return;
        const x = scales.x.getPixelForValue(idx);
        ctx.strokeStyle = colors[i % colors.length];
        ctx.beginPath();
        ctx.moveTo(x, chartArea.top);
        ctx.lineTo(x, chartArea.bottom);
        ctx.stroke();
      });
      ctx.restore();
    },
  };

  return {
    type: 'line',
    data: {
      labels: ages,
      datasets: series.map((s, i) => ({
        label: `${PLAN_LETTERS[i]} · ${s.name}`,
        data: ages.map((age) => byAge[i].get(age) ?? null),
        borderColor: colors[i % colors.length],
        borderDash: PLAN_DASH[i % PLAN_DASH.length],
        borderWidth: 2.4,
        pointRadius: 0,
        tension: 0.2,
        spanGaps: false,
      })),
    },
    options: d,
    plugins: [retireMarkers],
  } as AnyChartConfig;
}

interface LoadedScenario {
  updatedAt: string;
  inputs: FireInputs;
}

const NO_SELECTION: number[] = [];

export function Compare({
  inputs,
  onNav,
  scenarios = [],
  workingFrom = null,
  compareSelection = NO_SELECTION,
  onCompareSelectionChange,
  onOpenComparePicker,
}: TabProps): React.JSX.Element {
  const sorted = useMemo(
    () => [...scenarios].sort((x, y) => y.updatedAt.localeCompare(x.updatedAt)),
    [scenarios]
  );

  const nameOf = useCallback(
    (id: number): string =>
      id === CURRENT_PLAN_ID ? currentPlanName(workingFrom) : sorted.find((s) => s.id === id)?.name ?? `Scenario ${id}`,
    [sorted, workingFrom]
  );

  // Derived on every render so a deleted scenario drops out and the pick tops back up to two
  // without a flash. A repaired pick is written back to App so it outlives this tab; with nothing picked the
  // default isn't, so slot A keeps following the scenario being worked from.
  const choices = useMemo(() => compareChoices(sorted, workingFrom), [sorted, workingFrom]);
  const ids = useMemo(() => repairCompareSelection(compareSelection, choices), [compareSelection, choices]);
  useEffect(() => {
    if (sorted.length > 0 && compareSelection.length > 0 && ids !== compareSelection) onCompareSelectionChange?.(ids);
  }, [ids, compareSelection, sorted.length, onCompareSelectionChange]);

  const { modelOf, setModel, setAll } = useCompareModels();
  const [removedNotice, setRemovedNotice] = useState(false);
  const hadRemoved = sorted.length > 0 && compareSelection.some((id) => !choices.some((s) => s.id === id));
  if (hadRemoved && !removedNotice) setRemovedNotice(true);

  // id -> loaded inputs, keyed by the updatedAt it was fetched at so an edit made
  // elsewhere (e.g. "Update" in the Scenario Manager) is detected and refetched.
  const [saved, setSaved] = useState<Map<number, LoadedScenario>>(new Map());
  const [failed, setFailed] = useState<Set<number>>(new Set());
  const savedRef = useRef(saved);
  useEffect(() => {
    savedRef.current = saved;
  }, [saved]);
  // The current plan is already in memory, with its derived rates, so it is compared as it stands and never read from file.
  const data = useMemo(() => new Map(saved).set(CURRENT_PLAN_ID, { updatedAt: '', inputs }), [saved, inputs]);

  useEffect(() => {
    let live = true;
    const stale = ids.filter((id) => {
      if (id === CURRENT_PLAN_ID || failed.has(id)) return false;
      const meta = sorted.find((s) => s.id === id);
      const cached = savedRef.current.get(id);
      return !cached || cached.updatedAt !== meta?.updatedAt;
    });
    if (stale.length === 0) return;
    storage.loadScenarios(stale).catch(() => new Map<number, FireInputs>()).then((plans) => {
      if (!live) return;
      const bad = stale.filter((id) => !plans.has(id));
      if (bad.length > 0) setFailed((prev) => new Set([...prev, ...bad]));
      setSaved((prev) => {
        const next = new Map(prev);
        for (const [id, d] of plans) {
          const meta = sorted.find((s) => s.id === id);
          if (meta) next.set(id, { updatedAt: meta.updatedAt, inputs: loadAugmented(d) });
        }
        return next;
      });
    });
    return () => {
      live = false;
    };
  }, [ids, sorted, failed]);

  const retry = useCallback((id: number) => {
    setFailed((prev) => {
      const next = new Set(prev);
      next.delete(id);
      return next;
    });
  }, []);

  const outcomes = useMemo(() => {
    const m = new Map<number, ScenarioResult | null>();
    for (const id of ids) {
      const entry = data.get(id);
      m.set(id, entry ? outcomeOf(entry.inputs, nameOf(id)) : null);
    }
    return m;
  }, [ids, data, nameOf]);

  const projections = useMemo(() => {
    const m = new Map<number, ProjectionRow[]>();
    for (const id of ids) {
      const entry = data.get(id);
      if (entry) m.set(id, calcProjection(entry.inputs));
    }
    return m;
  }, [ids, data]);

  const summaries = useMemo(() => {
    const m = new Map<number, ScenarioSummary | null>();
    for (const id of ids) {
      const proj = projections.get(id);
      const entry = data.get(id);
      m.set(id, proj && entry ? summarizeFromProjection(proj, entry.inputs) : null);
    }
    return m;
  }, [ids, projections, data]);

  const [runs, setRuns] = useState<Map<number, { mc: Async<MonteCarloResult>; earliest: Async<EarliestFireResult> }>>(new Map());
  const handleRunUpdate = useCallback((id: number, mc: Async<MonteCarloResult>, earliest: Async<EarliestFireResult>) => {
    setRuns((prev) => {
      const e = prev.get(id);
      if (
        e &&
        e.mc.result === mc.result && e.mc.loading === mc.loading && e.mc.error === mc.error &&
        e.earliest.result === earliest.result && e.earliest.loading === earliest.loading && e.earliest.error === earliest.error
      ) {
        return prev;
      }
      const next = new Map(prev);
      next.set(id, { mc, earliest });
      return next;
    });
  }, []);
  const handleRunRemove = useCallback((id: number) => {
    setRuns((prev) => {
      if (!prev.has(id)) return prev;
      const next = new Map(prev);
      next.delete(id);
      return next;
    });
  }, []);

  const plans = useMemo<PlanData[]>(
    () =>
      ids.map((id) => {
        const entry = data.get(id);
        const run = runs.get(id);
        return {
          id,
          name: nameOf(id),
          load: failed.has(id) ? 'failed' : entry ? 'ready' : 'loading',
          inputs: entry?.inputs ?? null,
          outcome: outcomes.get(id) ?? null,
          summary: summaries.get(id) ?? null,
          mc: run?.mc,
          earliest: run?.earliest,
          mode: modelOf(id),
        };
      }),
    [ids, data, runs, failed, nameOf, outcomes, summaries, modelOf]
  );

  const alerts = useMemo(() => {
    const out: PlanWarning[] = [];
    for (let i = 0; i < ids.length; i++) {
      for (let j = i + 1; j < ids.length; j++) {
        const a = outcomes.get(ids[i]);
        const b = outcomes.get(ids[j]);
        if (!a || !b) continue;
        const w = getCompareWarning({ name: nameOf(ids[i]), outcome: a }, { name: nameOf(ids[j]), outcome: b });
        if (w) out.push(w);
      }
    }
    return out;
  }, [ids, outcomes, nameOf]);

  const mixedNote = useMemo(() => mixedModelsNote(plans), [plans]);

  const notes = useMemo(
    () => comparisonNotes(plans.filter((p): p is PlanData & { inputs: FireInputs } => p.inputs != null)),
    [plans]
  );

  const trajectorySeries = useMemo<TrajectorySeries[]>(
    () =>
      ids.flatMap((id) => {
        const proj = projections.get(id);
        const entry = data.get(id);
        return proj && entry ? [{ name: nameOf(id), proj, retireAge: entry.inputs.p1RetireAge }] : [];
      }),
    [ids, projections, data, nameOf]
  );

  if (sorted.length === 0) {
    return (
      <div>
        <TabDescription tab="compare" />
        <div className="card sec cmp-empty">
          <h3>Compare needs a saved scenario</h3>
          <p>
            You have none yet. Save your plan from <b>☰ Scenarios</b> in the top bar, then change something.
            Compare lines up the plan on screen with the one you saved.
          </p>
        </div>
      </div>
    );
  }

  const allReady = plans.length >= 2 && plans.every((p) => p.load === 'ready');
  const diffLines = allReady ? inputDiffLines(plans.map((p) => p.inputs!)) : [];
  const diffSections = Array.from(new Set(diffLines.map((l) => l.section)));

  return (
    <div>
      <TabDescription tab="compare" />

      {plans.map((p) => {
        const entry = data.get(p.id);
        return entry && <PlanRunner key={p.id} id={p.id} inputs={entry.inputs} model={modelOf(p.id)} onUpdate={handleRunUpdate} onRemove={handleRunRemove} />;
      })}

      <div className="cmp-pick">
        <div className="cmp-lab">Comparing</div>
        <div className="cmp-summary">
          {ids.map((id, i) => (
            <span key={id} className="cmp-summary-plan" title={nameOf(id)}>
              <span className={`cmp-pl cmp-pl-${i}`}>{PLAN_LETTERS[i]}</span>
              <span>{nameOf(id)}</span>
            </span>
          ))}
          {onOpenComparePicker && (
            <button type="button" className="btn" onClick={() => { setRemovedNotice(false); onOpenComparePicker(); }}>
              Change…
            </button>
          )}
        </div>
        {removedNotice && <div className="note">A scenario you had selected was deleted and removed from this comparison.</div>}
      </div>

      <PlanAlerts alerts={alerts} onNav={onNav} />
      <PlanAlerts alerts={notes} onNav={onNav} title="Worth knowing before you compare" />

      {mixedNote && (
        <div className="cmp-model-note" role="status">
          <span className="cmp-model-note-icon" aria-hidden="true">⚠</span>
          <div>
            <div className="cmp-model-note-title">Worth knowing before you compare</div>
            <div>{mixedNote}</div>
            <button type="button" className="cmp-model-note-btn" onClick={() => setAll(ids, plans[0]?.mode ?? 'assumed')}>
              Match all to A
            </button>
          </div>
        </div>
      )}

      <SideBySide
        plans={plans}
        onModel={setModel}
        metas={ids.map((id) => sorted.find((s) => s.id === id))}
        onRetry={retry}
      />

      {<WhyTheyDiffer plans={plans} />}

      {trajectorySeries.length > 0 && (
        <div className="card sec">
          <CardTitle tip="Portfolio by age for each plan you are comparing. Dotted vertical lines mark each plan's retirement age. A saved scenario stays as it was saved; the current plan moves with your edits. The side-by-side table above has the exact numbers.">Portfolio trajectory</CardTitle>
          <ChartCanvas
            buildConfig={(canvas) => buildCompareTrajectoryConfig(trajectorySeries, canvas)}
            deps={[trajectorySeries]}
            height={260}
            ariaLabel={`Portfolio value by age for ${trajectorySeries.map((s, i) => `${PLAN_LETTERS[i]} ${s.name}`).join(', ')}. Dotted verticals mark each plan's retirement age. The side-by-side table above has the numbers.`}
          />
        </div>
      )}

      {allReady && (
        <div className="card sec">
          <CardTitle>Inputs that differ</CardTitle>
          {diffLines.length === 0 ? (
            <p>These plans have the same inputs.</p>
          ) : (
            <div>
              <table className="cmp-table cmp-diff">
                <thead>
                  <tr>
                    <th scope="col">Input</th>
                    {plans.map((p, i) => (
                      <th scope="col" key={p.id} title={p.name}>
                        <span className={`cmp-pl cmp-pl-${i}`}>{PLAN_LETTERS[i]}</span>
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {diffSections.map((section) => (
                    <React.Fragment key={section}>
                      <tr className="cmp-grp">
                        <th scope="colgroup" colSpan={plans.length + 1}>{section}</th>
                      </tr>
                      {diffLines
                        .filter((l) => l.section === section)
                        .map((l) => (
                          <tr key={l.key}>
                            <th scope="row">{l.label}</th>
                            {l.cells.map((c, i) => (
                              <td key={plans[i].id}>{c}</td>
                            ))}
                          </tr>
                        ))}
                    </React.Fragment>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
