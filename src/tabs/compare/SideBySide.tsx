import React, { useMemo } from 'react';
import { useStickyState } from '../../hooks/useStickyState';
import type { ScenarioMeta } from '../../types/index';
import type { PlanReturnModel } from '../../state/compareReturnModels';
import { TipIcon } from '../../components/Tooltip';
import { personLabel } from './inputDiff';
import {
  COMPARE_ROWS,
  CURRENT_PLAN_ID,
  GROUPS,
  PLAN_LETTERS,
  evaluateRow,
  isOlderSnapshot,
  rowMatchesFilter,
  savedMonth,
  tallyByGroup,
  type Cell,
  type CompareRowDef,
  type PlanData,
  type RowFilter,
  type RowResult,
} from './rows';

const MODEL_LABEL: Record<PlanReturnModel, string> = { assumed: 'Assumed', historical: 'Hist.' };

function CellView({ row, cell, mode, tagged }: { row: CompareRowDef; cell: Cell; mode: PlanReturnModel; tagged: boolean }): React.JSX.Element {
  if (cell.state === 'pending') {
    return (
      <>
        <span className="cmp-skel" aria-hidden="true" />
        <span className="sr-only">Calculating</span>
      </>
    );
  }
  if (cell.state === 'failed') return <span className="cmp-fail">Failed</span>;
  if (cell.state === 'none') return <span className="cmp-na">{row.noneText ?? '—'}</span>;
  if (cell.state === 'note') return <span className="cmp-na">{cell.text}</span>;
  const badge = row.badge?.(cell.value) ?? null;
  return (
    <>
      {!row.badgeOnly && <span>{row.fmt(cell.value)}</span>}
      {badge && <span className={`badge ${badge.tone}`}>{badge.label}</span>}
      {tagged && row.modelDependent && <span className={`cmp-model-tag cmp-model-tag-${mode}`}>{mode}</span>}
    </>
  );
}

function AheadView({ r, plans }: { r: RowResult; plans: PlanData[] }): React.JSX.Element {
  if (!r.row.score) return <span className="badge mute">input</span>;
  if (!r.resolved) {
    return (
      <>
        <span className="cmp-na" aria-hidden="true">…</span>
        <span className="sr-only">Waiting for every plan</span>
      </>
    );
  }
  if (r.allTied) return <span className="cmp-muted">even</span>;
  const led = r.leaders.map((l, i) => (l ? i : -1)).filter((i) => i >= 0);
  if (led.length === 0) return <span className="cmp-muted">—</span>;
  return (
    <span className="cmp-ahead">
      {led.map((i) => (
        <span key={plans[i].id} className={`cmp-pl cmp-pl-${i}`} title={plans[i].name}>
          {PLAN_LETTERS[i]}
        </span>
      ))}
      {led.length > 1 ? <span className="cmp-muted">tie</span> : r.leadText && <span className="cmp-lead-text">{r.leadText}</span>}
      {r.mixedModels && <span className="cmp-lead-text" title="These plans are on different return models">*</span>}
    </span>
  );
}

export function SideBySide({
  plans,
  metas,
  onRetry,
  onModel,
}: {
  plans: PlanData[];
  metas: (ScenarioMeta | undefined)[];
  onRetry: (id: number) => void;
  onModel: (id: number, model: PlanReturnModel) => void;
}): React.JSX.Element {
  // "Best in one plan" is kept by the plan's id, so it can't point at whichever plan takes that column next.
  const [picked, setPicked] = useStickyState<'all' | 'inputs' | { planId: number }>('compare.filter', 'all');
  const setFilter = (f: RowFilter): void => setPicked(typeof f === 'number' ? { planId: plans[f]!.id } : f);
  const results = useMemo(() => COMPARE_ROWS.filter((row) => !row.show || row.show(plans)).map((row) => evaluateRow(row, plans)), [plans]);
  const tallies = useMemo(() => tallyByGroup(results, plans.length), [results, plans.length]);
  const p2Label = personLabel(plans.flatMap((p) => p.inputs ?? []), 'p2');
  const pickedColumn = typeof picked === 'object' ? plans.findIndex((p) => p.id === picked.planId) : -1;
  const activeFilter: RowFilter = typeof picked !== 'object' ? picked : pickedColumn >= 0 ? pickedColumn : 'all';

  const visible = results.filter((r) => rowMatchesFilter(r, activeFilter));
  const simsDone = plans.filter((p) => p.mc && !p.mc.loading && p.earliest && !p.earliest.loading).length;
  const leadCount = (i: number): number => results.filter((r) => r.leaders[i]).length;
  const inputCount = results.filter((r) => !r.row.score).length;
  const colSpan = plans.length + 2;
  const anyHistorical = plans.some((p) => p.mode === 'historical');

  return (
    <>
      <div className="cmp-sims" role="status">
        Simulations: {simsDone} of {plans.length} {plans.length === 1 ? 'plan' : 'plans'} complete
      </div>

      <div className="sec">
        <div className="cmp-lab">Who is ahead, by part of the plan</div>
        <div className="cmp-parts">
          {GROUPS.map((g) => {
            const t = tallies[g.id];
            const ranked = t.map((n, i) => ({ n, i })).filter((x) => x.n > 0).sort((a, b) => b.n - a.n || a.i - b.i);
            return (
              <div className="cmp-part" key={g.id}>
                <div className="cmp-part-name">{g.label}</div>
                <div className="cmp-part-who">
                  {ranked.length === 0 ? (
                    <span className="cmp-muted">—</span>
                  ) : (
                    ranked.map((x) => (
                      <span key={x.i} className="cmp-part-item">
                        <span className={`cmp-pl cmp-pl-${x.i}`} title={plans[x.i].name}>{PLAN_LETTERS[x.i]}</span>
                        {x.n}
                      </span>
                    ))
                  )}
                </div>
              </div>
            );
          })}
        </div>
      </div>

      <div className="cmp-filters" role="group" aria-label="Filter rows">
        <button type="button" className={`btn pill${activeFilter === 'all' ? ' active' : ''}`} aria-pressed={activeFilter === 'all'} onClick={() => setFilter('all')}>
          All parts
        </button>
        {plans.map((p, i) => (
          <button key={p.id} type="button" className={`btn pill${activeFilter === i ? ' active' : ''}`} aria-pressed={activeFilter === i} onClick={() => setFilter(i)} title={p.name}>
            Ahead for {PLAN_LETTERS[i]} ({leadCount(i)})
          </button>
        ))}
        <button type="button" className={`btn pill${activeFilter === 'inputs' ? ' active' : ''}`} aria-pressed={activeFilter === 'inputs'} onClick={() => setFilter('inputs')}>
          Inputs only ({inputCount})
        </button>
      </div>

      <div className="card sec">
        <div>
          <table className="cmp-table">
            <caption className="sr-only">
              Plans side by side, grouped by part of the plan, with which one is ahead on each row.
            </caption>
            <thead>
              <tr>
                <th scope="col">Part of the plan</th>
                {plans.map((p, i) => {
                  const meta = metas[i];
                  return (
                    <th scope="col" key={p.id}>
                      <div className="cmp-ph">
                        <div className="cmp-ph-top">
                          <span className={`cmp-pl cmp-pl-${i}`}>{PLAN_LETTERS[i]}</span>
                          <span className="cmp-ph-name" title={p.name}>{p.id === CURRENT_PLAN_ID ? 'Current plan' : p.name}</span>
                        </div>
                        {p.load === 'failed' ? (
                          <div className="cmp-ph-meta">
                            <span className="cmp-fail">Couldn&apos;t load</span>{' '}
                            <button type="button" className="btn-link" onClick={() => onRetry(p.id)}>Retry</button>
                          </div>
                        ) : p.id === CURRENT_PLAN_ID ? (
                          <div className="cmp-ph-meta">{p.name === 'Current plan' ? 'as it stands now' : 'as it stands, unsaved'}</div>
                        ) : (
                          meta && (
                            <div className="cmp-ph-meta">
                              saved {savedMonth(meta.updatedAt)}
                              {isOlderSnapshot(meta.updatedAt) && (
                                <>
                                  {' '}
                                  <span className="badge amber" title="Saved in an earlier calendar year. Ages are recomputed to today, but balances and the tax year stay as saved.">older</span>
                                </>
                              )}
                            </div>
                          )
                        )}
                        <div className="cmp-model-seg" role="group" aria-label={`Return model for plan ${PLAN_LETTERS[i]}`}>
                          {(['assumed', 'historical'] as const).map((m) => (
                            <button
                              key={m}
                              type="button"
                              className={`cmp-model-btn cmp-model-btn-${m}`}
                              aria-pressed={(p.mode ?? 'assumed') === m}
                              aria-label={`Plan ${PLAN_LETTERS[i]}: ${m} returns`}
                              onClick={() => onModel(p.id, m)}
                            >
                              {MODEL_LABEL[m]}
                            </button>
                          ))}
                        </div>
                      </div>
                    </th>
                  );
                })}
                <th scope="col" className="cmp-ahead-head">Ahead</th>
              </tr>
            </thead>
            <tbody>
              {GROUPS.map((g) => {
                const rows = visible.filter((r) => r.row.group === g.id);
                if (rows.length === 0) return null;
                return (
                  <React.Fragment key={g.id}>
                    <tr className="cmp-grp">
                      <th scope="colgroup" colSpan={colSpan}>
                        <div className="cmp-grp-line">
                          <span>{g.label}</span>
                          <span className="cmp-tally">
                            {plans.map((p, i) => (
                              <span key={p.id}>
                                <span className={`cmp-pl cmp-pl-${i}`}>{PLAN_LETTERS[i]}</span>
                                {tallies[g.id][i]}
                              </span>
                            ))}
                          </span>
                        </div>
                      </th>
                    </tr>
                    {rows.map((r) => (
                      <tr key={r.row.id}>
                        <th scope="row">
                          {r.row.label.replace('Person 2', p2Label)}
                          {r.row.dagger && <span className="cmp-dagger" title="Scales with spend or retire date">†</span>}
                          {r.row.tip && <TipIcon text={r.row.tip} />}
                          {r.row.sub && <span className="cmp-sub">{r.row.sub}</span>}
                        </th>
                        {r.cells.map((cell, i) => (
                          <td key={plans[i].id} className={r.leaders[i] ? 'cmp-lead' : undefined}>
                            <div className="cmp-v">
                              <CellView row={r.row} cell={cell} mode={plans[i].mode ?? 'assumed'} tagged={anyHistorical} />
                              {r.leaders[i] && <span className="sr-only"> (ahead)</span>}
                            </div>
                          </td>
                        ))}
                        <td className="cmp-ahead-cell">
                          <AheadView r={r} plans={plans} />
                        </td>
                      </tr>
                    ))}
                  </React.Fragment>
                );
              })}
            </tbody>
          </table>
          {visible.length === 0 && <p className="cmp-muted">No rows match this filter.</p>}
        </div>
        <div className="cmp-legend">
          <span>Tinted cell = ahead on that row; plans within the tie margin are all tinted. The counts per part are not added into an overall winner.</span>
          {results.some((r) => r.mixedModels) && <span><b>*</b> compares plans on different return models, so &quot;ahead&quot; is not like for like.</span>}
          <span><b>†</b> scales with spend or retire date, so &quot;ahead&quot; is a fact, not a verdict.</span>
          <span>Results depend on your assumptions, not a recommendation.</span>
        </div>
      </div>
    </>
  );
}
