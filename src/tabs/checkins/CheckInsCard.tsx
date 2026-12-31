import React, { useEffect, useMemo, useRef, useState } from 'react'
import type { Baseline, CheckIn, FireInputs, OnNav } from '../../types/index'
import { baselineData, compareCheckIn, nominalTotal } from '../../calc/checkIns'
import { withDerivedTaxRates } from '../../calc/tax'
import { useCheckInHistory } from '../../hooks/useCheckInHistory'
import { useMonteCarloWorker } from '../../hooks/useMonteCarloWorker'
import { useReturnModel } from '../../state/returnModel'
import { CHECK_INS_TARGET, addBaseline, balancesFromPlan, baselineModelFor, planChangedSince, removeCheckIn, upsertCheckIn } from '../../state/checkInHistory'
import { balancesYearFrom, planText } from '../../state/balancesYear'
import { useInputsStore } from '../../state/store'
import { MC_DEFAULT_ITERATIONS } from '../../constants/financial'
import { fmtK } from '../../format/index'
import { yearOf } from '../../utils/calendar'
import { staleBalancesWarning } from '../../utils/planWarnings'
import { TipIcon } from '../../components/Tooltip'
import { CardTitle } from '../../components/CardTitle'
import { GlossaryLink } from '../../components/GlossaryLink'
import { CheckInFan } from './CheckInFan'
import { CheckInForm, type CheckInFormResult } from './CheckInForm'
import { ResultsTable } from './ResultsTable'
import { awaitResults, useCheckInResults } from './useCheckInResults'
import { balancesForPlan, checkInFields, fmtDate, fmtMonthYear, localToday, onProjection } from './fields'

const pctSigned = (v: number): string => onProjection(v) ? '0.0%' : `${v >= 0 ? '+' : '−'}${Math.abs(v * 100).toFixed(1)}%`

const tone = (aheadPct: number | null): string => aheadPct === null || onProjection(aheadPct) ? '' : aheadPct > 0 ? 'good' : 'bad'

/** A baseline's date, numbered when another was frozen the same day. */
function baselineName(b: Baseline, all: readonly Baseline[]): string {
  const sameDay = all.filter(x => x.createdAt.slice(0, 10) === b.createdAt.slice(0, 10))
  return `${fmtDate(b.createdAt)}${sameDay.length > 1 ? ` (${sameDay.indexOf(b) + 1})` : ''}`
}

/** 1st, 2nd, 3rd, 11th, 51st. */
export function ordinal(n: number): string {
  const suffix = n % 100 >= 11 && n % 100 <= 13 ? 'th' : ({ 1: 'st', 2: 'nd', 3: 'rd' } as Record<number, string>)[n % 10] ?? 'th'
  return `${n}${suffix}`
}

/** Net Worth's "Check-ins · plan vs. actual": start tracking, record balances, see ahead/behind against the frozen baseline. */
export function CheckInsCard({ inputs, onNav }: { inputs: FireInputs; onNav: OnNav }): React.JSX.Element {
  const { history, error, update, deleteAll } = useCheckInHistory()
  const [model] = useReturnModel()
  const bm = baselineModelFor(model)
  const mc = useMonteCarloWorker(inputs, MC_DEFAULT_ITERATIONS, undefined, bm.mode)
  // The yearly check-in, or today's balances on the way to a baseline: the first one, or a new one after a big change.
  const [form, setForm] = useState<'checkIn' | 'baseline' | null>(null)
  const [confirmDelete, setConfirmDelete] = useState(false)
  const [baselineId, setBaselineId] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const applyMany = useInputsStore(s => s.applyMany)
  const undoLastChange = useInputsStore(s => s.undoLastChange)
  const lastChangeId = useInputsStore(s => s.lastChange?.id)
  // The change a check-in made to the plan: its message and Undo stay until another change replaces it as the last one.
  const [updated, setUpdated] = useState<{ changeId: number; date: string; kept: string[] } | null>(null)
  const applied = updated && updated.changeId === lastChangeId ? updated : null
  // Tracking starts as soon as the plan just updated has its simulation.
  const [starting, setStarting] = useState(false)
  const plan = useInputsStore(s => s.inputs)
  const openForm = useRef<HTMLButtonElement>(null)
  const openBaseline = useRef<HTMLButtonElement>(null)

  const baselines = history?.baselines ?? []
  const baseline: Baseline | undefined = baselines.find(b => b.id === baselineId) ?? baselines[baselines.length - 1]
  const checkIns = useMemo(() => (history?.checkIns ?? []).filter(c => !baseline || c.date >= baseline.createdAt.slice(0, 10)), [history, baseline])
  const last = history?.checkIns[history.checkIns.length - 1]
  const latest = checkIns[checkIns.length - 1]
  const now = useCheckInResults(inputs, (history?.checkIns.length ?? 0) > 0, update)
  const cmp = baseline && latest ? compareCheckIn(baseline, latest) : null

  // A run for an earlier version of the plan must never be frozen into a baseline, so starting waits for the
  // current one. A plan the Monte Carlo can't run on (nothing at retirement) still tracks, just without a range.
  const canStart = !mc.loading && !busy
  async function startTracking(withCheckIn = true) {
    if (!canStart) return
    setBusy(true)
    try {
      // The creation date is the user's calendar date (check-in dates are too), pinned to noon UTC so every zone reads the same day.
      const data = baselineData(inputs, mc.result, { createdAt: `${localToday()}T12:00:00.000Z`, returnModel: bm.returnModel, returnModelNote: bm.returnModelNote })
      let first: string | null = null
      await update(h => {
        const next = addBaseline(h, { ...data, appVersion: __APP_VERSION__ }).history
        if (!withCheckIn) return next
        // One check-in a day: today's, when there is one, takes these balances and gets its results afresh.
        const today = h.checkIns.filter(c => c.date === localToday()).pop()
        const added = upsertCheckIn(next, {
          note: h.baselines.length > 0 ? 'New baseline' : 'Start tracking', ...today, results: undefined,
          date: localToday(), balances: balancesFromPlan(inputs), planBalances: balancesFromPlan(inputs),
        })
        first = added.checkIn.id
        return added.history
      })
      if (first) awaitResults(first)
      setBaselineId(null)
      setUpdated(null)
    } catch {
      // Storage has already said why; nothing was saved, so the button is there to try again.
    } finally {
      setBusy(false)
      setStarting(false)
    }
  }

  // The check-in's balances, and whatever else the form changed, as one change to the plan. The balances are then from the
  // check-in's own year, which is not always this one.
  function updatePlan(c: Pick<CheckIn, 'date' | 'balances'>, extra: Partial<FireInputs> = {}) {
    const { inputs: plan, lastChange: before } = useInputsStore.getState()
    const balances = balancesForPlan(plan, c.balances)
    const values: Partial<FireInputs> = { ...extra, ...balances }
    if (Object.keys(balances).length > 0) values.balancesYear = balancesYearFrom(Number(c.date.slice(0, 4)))
    applyMany(values, `Plan updated from your ${c.date.slice(0, 4)} check-in`)
    const { lastChange } = useInputsStore.getState()
    // The plan already held every one of them, so there was nothing to change.
    if (!lastChange || lastChange.id === before?.id) return
    // Accounts the plan holds that the check-in left blank keep their plan values; say which.
    const kept = checkInFields(plan, undefined).filter(f => c.balances[f.key] === undefined && (Number(plan[f.key]) || 0) > 0).map(f => f.label)
    setUpdated({ changeId: lastChange.id, date: c.date, kept: [...new Set(kept)] })
  }

  function closeForm() {
    const opener = form === 'baseline' && baselines.length > 0 ? openBaseline : openForm
    setForm(null)
    // The button comes back as the form goes, so focus has somewhere to return to.
    requestAnimationFrame(() => opener.current?.focus())
  }

  // The check-in is on disk before the plan changes, so a failed write leaves both as they were.
  async function saveCheckIn({ checkIn, plan: changes }: CheckInFormResult): Promise<string | null> {
    let id = ''
    const entry = {
      ...checkIn, planBalances: balancesFromPlan(useInputsStore.getState().inputs),
      ...(checkIn.inflationSinceBaseline !== undefined && baseline ? { inflationBaselineId: baseline.id } : {}),
    }
    try {
      await update(h => {
        const added = upsertCheckIn(h, entry)
        id = added.checkIn.id
        return added.history
      })
    } catch {
      return 'The check-in couldn’t be saved, so nothing has changed. Try again.'
    }
    if (changes) updatePlan(checkIn, changes)
    awaitResults(id)
    closeForm()
    return null
  }

  // Old balances would freeze an old baseline: bring the plan up to date first, then track from its new projection.
  function updateThenStart({ checkIn, plan: changes }: CheckInFormResult): Promise<null> {
    updatePlan(checkIn, changes ?? {})
    setStarting(true)
    setForm(null)
    requestAnimationFrame(() => openForm.current?.focus())
    return Promise.resolve(null)
  }
  const startNow = starting && canStart && planText(inputs) === planText(withDerivedTaxRates(plan))
  // eslint-disable-next-line react-hooks/exhaustive-deps, react-hooks/set-state-in-effect -- once, when the updated plan's simulation is in
  useEffect(() => { if (startNow) void startTracking() }, [startNow])

  // Offered while the latest check-in says something newer than the plan does. An older check-in can't say whether the plan
  // was edited after it, so there the user decides.
  const planIsNewer = !!latest && (latest.planBalances ? planChangedSince(inputs, latest) : inputs.balancesYear > Number(latest.date.slice(0, 4)))
  const offerUpdate = !!latest && latest === last && !applied && !planIsNewer
    && (Object.entries(balancesForPlan(inputs, latest.balances)) as [keyof FireInputs, number][]).some(([k, v]) => v !== Math.round(Number(inputs[k]) || 0))

  if (error) return <div id={CHECK_INS_TARGET} tabIndex={-1} className="card sec"><CardTitle>Check-ins</CardTitle><div className="note">{`Your check-in history couldn't be opened: ${error}`}</div></div>
  if (!history) return <div id={CHECK_INS_TARGET} tabIndex={-1} className="card sec" aria-busy="true"><CardTitle>Check-ins</CardTitle></div>

  if (baselines.length === 0) {
    const old = staleBalancesWarning(inputs) !== null && Object.keys(balancesFromPlan(inputs)).length > 0
    return (
      <div id={CHECK_INS_TARGET} tabIndex={-1} className="card sec ci">
        <CardTitle>Check-ins · plan vs. actual</CardTitle>
        <p className="ci-intro">Freeze today's projection as a baseline, then record your balances once a year, when your year-end statements arrive, to see whether you're ahead of it or behind. Your first check-in is filled in from your plan's balances.</p>
        {old && !form && <p className="ci-intro">{`Your balances are from ${inputs.balancesYear}. Bring them up to date first, so the baseline starts from what you have now.`}</p>}
        {form
          ? <CheckInForm start="Save and start tracking" inputs={inputs} onSave={updateThenStart} onCancel={closeForm} />
          : (
            <button ref={openForm} type="button" className="btn primary" onClick={old ? () => setForm('baseline') : () => void startTracking()} disabled={starting || (!old && !canStart)}>
              {starting || (!old && mc.loading) ? 'Preparing the projection…' : old ? 'Update balances and start tracking' : 'Start tracking'}
            </button>
          )}
        {!form && !mc.loading && !mc.result && <div className="note">{"This plan has no range of simulated markets to freeze (nothing is projected at retirement), so the baseline will hold the projected path only."}</div>}
        <div className="ci-foot"><GlossaryLink id="checkins" onNav={onNav}>How check-ins work →</GlossaryLink></div>
      </div>
    )
  }

  return (
    <div id={CHECK_INS_TARGET} tabIndex={-1} className="card sec ci">
      <CardTitle className="ci-head" tip="Your recorded balances against the projection frozen when you started tracking. Later edits to the plan don't move that target. Amounts are converted to the baseline year's dollars with the plan's inflation, unless a check-in gives the actual figure. Taxes in the bands are computed on the average-return path." extra={
        <span className="ci-head-actions">
          {baselines.length > 1 && (
            <select aria-label="Baseline" value={baseline?.id} onChange={e => setBaselineId(e.target.value)}>
              {baselines.map(b => <option key={b.id} value={b.id}>{`Baseline: ${baselineName(b, baselines)}`}</option>)}
            </select>
          )}
          {baselines.length === 1 && <span className="ci-baseline">{`Baseline: ${fmtDate(baseline!.createdAt)}`}</span>}
          {!form && (
            <>
              <button ref={openBaseline} type="button" className="btn sm" disabled={starting} onClick={() => setForm('baseline')}>{starting ? 'Preparing the projection…' : 'New baseline…'}</button>
              <button ref={openForm} type="button" className="btn sm primary" onClick={() => setForm('checkIn')}>+ New check-in</button>
            </>
          )}
        </span>
      }>Check-ins · plan vs. actual</CardTitle>

      {form === 'baseline' && (
        <>
          <p className="ci-intro">Use this after a big change to your plan, such as a new retirement age. It measures you against the plan as it is now, starting from today's balances. Your earlier baseline is kept, and you can switch back to it.</p>
          <CheckInForm start="Save and start new baseline" inputs={inputs} onCancel={closeForm} onSave={updateThenStart} />
        </>
      )}
      {form === 'checkIn' && (
        <CheckInForm inputs={inputs} last={last} earliest={baselines[0]!.createdAt.slice(0, 10)} baselineFrom={baseline!.createdAt} nameBaseline={baselines.length > 1} onCancel={closeForm} onSave={saveCheckIn} />
      )}

      <div className="ci-grid">
        <CheckInFan baseline={baseline!} checkIns={checkIns} />
        <div className="ci-stats">
          {latest && cmp && (
            <>
              <div className="ci-stat"><span>Last check-in</span><span className="v">{fmtDate(latest.date)}</span></div>
              <div className="ci-stat"><span>{`Investments, ${fmtMonthYear(baseline!.createdAt)} $`}</span><span className="v">{fmtK(cmp.actual)}</span></div>
              <div className="ci-stat"><span>Projected for that date</span><span className="v">{fmtK(cmp.projected)}</span></div>
              {cmp.aheadPct !== null && (
                <div className="ci-stat"><span>Versus the projection</span>
                  <span className={`v ${tone(cmp.aheadPct)}`}>{onProjection(cmp.aheadPct) ? 'On the projection' : `${cmp.aheadPct > 0 ? 'Ahead' : 'Behind'} by ${Math.abs(cmp.aheadPct * 100).toFixed(1)}%`}</span></div>
              )}
              {cmp.percentile !== null && <div className="ci-stat"><span>Within the baseline's range</span><span className="v">{`${ordinal(Math.round(cmp.percentile))} percentile`}</span></div>}
              {cmp.spend && (
                <div className="ci-stat"><span>Spending last year <TipIcon text="Your entry in the baseline's dollars, against your plan's spending for that stretch. While everyone works, that is today's spending, with rent or the mortgage payment in it. From the first retirement on it is the retirement spending, without healthcare or the costs of a home you own." /></span>
                  <span className="v">{fmtK(cmp.spend.actual)} <span className="muted">{`vs ${fmtK(cmp.spend.planned)} planned`}</span></span></div>
              )}
            </>
          )}
          {baseline!.returnModelNote && <div className="ci-model-note">{baseline!.returnModelNote}</div>}
          {offerUpdate && (
            <button type="button" className="btn sm ci-apply" onClick={() => updatePlan(latest)}>Update my plan from this check-in</button>
          )}
          {applied && (
            <div className="note" role="status">
              {`Your plan was updated from the ${fmtDate(applied.date)} check-in${applied.kept.length === 0 ? '' : `, except ${applied.kept.join(', ')}, which it left blank`}. `}
              <button type="button" className="btn-link" onClick={undoLastChange}>Undo</button>
              {' · '}
              <button type="button" className="btn-link" disabled={!canStart} onClick={() => { void startTracking(false) }}>Start a new baseline from the updated plan</button>
            </div>
          )}
        </div>
      </div>

      <ResultsTable checkIns={history.checkIns} now={now} year={yearOf(inputs)} inflation={inputs.inflation} />

      <table className="ci-table">
        <thead><tr><th>Date</th><th>Entered (nominal)</th><th>Inflation since baseline</th><th>{`${fmtMonthYear(baseline!.createdAt)} $`}</th><th>Vs. projection</th><th>Note</th><th aria-label="Actions" /></tr></thead>
        <tbody>
          {[...checkIns].reverse().map(c => {
            const r = compareCheckIn(baseline!, c)
            return (
              <tr key={c.id}>
                <td>{fmtDate(c.date)}</td>
                <td>{fmtK(nominalTotal(c))}</td>
                <td>{`${(r.inflationUsed * 100).toFixed(1)}%${r.inflationTyped ? '' : ' (plan)'}`}</td>
                <td>{fmtK(r.actual)}</td>
                <td className={tone(r.aheadPct)}>{r.aheadPct === null ? '—' : pctSigned(r.aheadPct)}</td>
                <td className="ci-note-cell">{c.note ?? ''}</td>
                <td><button type="button" className="btn-link danger" aria-label={`Delete the check-in of ${fmtDate(c.date)}`} onClick={() => void update(h => removeCheckIn(h, c.id))}>Delete</button></td>
              </tr>
            )
          })}
        </tbody>
      </table>

      <div className="ci-foot ci-danger">
        <GlossaryLink id="checkins" onNav={onNav}>How check-ins work →</GlossaryLink>
        {!confirmDelete
          ? <button type="button" className="btn-link danger" onClick={() => setConfirmDelete(true)}>Delete all check-ins…</button>
          : (
            <span role="alert">
              {`Delete all ${history.checkIns.length} check-ins and ${baselines.length === 1 ? 'the baseline' : `all ${baselines.length} baselines`}? A copy is kept in the app-data folder.`}
              <button type="button" className="btn sm" onClick={() => setConfirmDelete(false)}>Keep them</button>
              <button type="button" className="btn sm danger" onClick={() => { setConfirmDelete(false); void deleteAll() }}>Delete all check-ins</button>
            </span>
          )}
      </div>
    </div>
  )
}
