import React, { useState } from 'react'
import type { FireInputs, TabProps } from '../types/index'
import { applyCandidate, bracketCeiling, conversionAges, drawOrderLabel, earliestSearchHorizon } from '../calc/engine'
import type { Confirmed, Contribution, Explanation, Objective, OptimizeResult, SettingGroupId } from '../calc/engine'
import { SETTING_GROUPS } from '../calc/engine'
import { seppIsOn } from '../calc/tax'
import { MC_OK_THRESHOLD } from '../constants/financial'
import { fmt$, fmtK } from '../format/index'
import { KPI } from '../components/KPI'
import { CardTitle } from '../components/CardTitle'
import { TabDescription } from '../components/TabDescription'
import { useOptimizerWorker, type OptimizerProgress } from '../hooks/useOptimizerWorker'
import { singleModeFor, useReturnModel } from '../state/returnModel'
import { useInputsStore } from '../state/store'
import { SCENARIOS_CHANGED, storage } from '../state/storage'
import { undoShortcut } from '../utils/platform'

const GOALS: { id: Objective; label: string; sub: string }[] = [
  { id: 'earliest', label: 'Retire earliest', sub: 'earliest age at the target' },
  { id: 'spend', label: 'Spend the most', sub: 'at your retirement age' },
  { id: 'legacy', label: 'Leave the most', sub: 'after tax, to heirs' },
]
const TARGETS = [0.75, 0.8, 0.85, 0.9, 0.95]
// The goal and target outlive the tab for the session, so coming back finds the run you left (or the one still going).
const chosen: { objective: Objective; target: number } = { objective: 'earliest', target: MC_OK_THRESHOLD }
const remember = (patch: Partial<typeof chosen>): void => { Object.assign(chosen, patch) }

const pct = (v: number | null | undefined): string => (v == null ? '—' : `${(v * 100).toFixed(1)}%`)
const pts = (v: number): string => `${v >= 0 ? '+' : '−'}${Math.abs(v * 100).toFixed(1)} pts`
const signed$ = (v: number): string => `${v >= 0 ? '+' : '−'}${fmt$(Math.abs(v))}`
const name = (I: FireInputs, p: 'p1' | 'p2'): string => (p === 'p1' ? I.p1Name || 'Person 1' : I.p2Name || 'Person 2')
/** A candidate's engine label in the plan's own words: people by name. */
const named = (label: string, I: FireInputs): string => label.replace(/\bp1\b/g, name(I, 'p1')).replace(/\bp2\b/g, name(I, 'p2'))

const GROUP_LABEL: Record<SettingGroupId, string> = {
  retire: 'Retirement age', p1SS: 'Social Security claim', p2SS: 'Social Security claim', roth: 'Roth conversions',
  draw: 'Withdrawal order', harvest: 'Gain harvesting', sepp: '72(t) SEPP', spend: 'Annual spending',
}

function rothText(P: FireInputs): string {
  const on = (['p1', 'p2'] as const).filter(p => (p === 'p1' || P.p2Enabled !== 0) && P[`${p}RothConvertOn`] === 1)
  if (on.length === 0) return 'No conversions'
  const fill = P.rothMode === 'fill' && (P.rothConvertFillTarget || 0) > 0
  const bracket = fill ? ([12, 22, 24] as const).find(b => bracketCeiling(P, b) === P.rothConvertFillTarget) : undefined
  const how = !fill ? `Fixed ${fmt$(on.reduce((t, p) => t + (P[`${p}RothConvertAmt`] || 0), 0))}/yr`
    : bracket ? `Fill the ${bracket}% bracket` : `Fill to ${fmt$(P.rothConvertFillTarget)} of income`
  const irmaa = fill && P.rothConvertIrmaaCap === 1 ? ', under the first IRMAA tier' : ''
  const ages = on.map(p => `${on.length > 1 ? `${name(P, p)} ` : ''}${conversionAges({ startAge: P[`${p}RothConvertStartAge`], endAge: P[`${p}RothConvertEndAge`] })}`).join(', ')
  return `${how}${irmaa}, ${ages}`
}

function settingText(id: SettingGroupId, P: FireInputs): string {
  switch (id) {
    case 'retire': return P.p2Enabled !== 0 ? `${name(P, 'p1')} ${P.p1RetireAge}, ${name(P, 'p2')} ${P.p2RetireAge}` : `${P.p1RetireAge}`
    case 'p1SS': return `${P.p1SSAge} · ${fmt$(P.p1SS)}/yr`
    case 'p2SS': return `${P.p2SSAge} · ${fmt$(P.p2SS)}/yr`
    case 'roth': return rothText(P)
    case 'draw': return drawOrderLabel(P)
    case 'harvest': return P.gainHarvestOn === 1 ? 'Harvest gains at 0%' : 'No gain harvesting'
    case 'sepp': return seppIsOn(P)
      ? `${fmt$(P.sepp72tAnnualAmount)}/yr from ${name(P, P.sepp72tPerson === 'p2' ? 'p2' : 'p1')}'s ${P.sepp72tSourceKind === 'tradIra' ? 'IRA' : '401(k)'}, from ${P.sepp72tStartAge}`
      : 'No SEPP'
    case 'spend': return fmt$(P.annualSpend)
  }
}

function settingNote(id: SettingGroupId, P: FireInputs, effect: Contribution | undefined, total: number): string | null {
  if (id === 'p1SS' || id === 'p2SS') return `Apply rewrites the stored benefit to the age-${id === 'p1SS' ? P.p1SSAge : P.p2SSAge} amount.`
  if (id === 'roth' && P.rothMode === 'fill' && (P.rothConvertFillTarget || 0) > 0) return `Converts up to ${fmt$(P.rothConvertFillTarget)} of income each year.`
  if (id === 'spend' && (P.spendPhases ?? []).length > 0) return 'Your spend phases scale by the same ratio.'
  if (effect && Math.sign(effect.value) !== Math.sign(total) && total !== 0) return 'Works against the goal on its own; pays off together with the other changes.'
  return null
}

/** The plan the winner is measured against: the plan as entered moved to the answer (its age, or the most it can spend). */
const comparedWith = (r: OptimizeResult): Confirmed =>
  r.losers.map(l => l.candidate).find(c => c.current && c.candidate.id !== r.winner.candidate.id) ?? r.current

const STAGES: { id: OptimizerProgress['stage']; label: string }[] = [
  { id: 'screening', label: 'Screening' },
  { id: 'confirming', label: 'Confirming' },
  { id: 'explaining', label: 'Robustness' },
]

function doing({ stage, age, count }: OptimizerProgress): string {
  const n = count.toLocaleString()
  if (stage === 'screening') return `${age === null ? 'Screening' : `Testing age ${age}:`} every combination at 1,000 paths…${count > 0 ? ` ${n} plans scored.` : ''}`
  if (stage === 'confirming') return `Confirming the 5 best${age === null ? '' : ` at age ${age}`} at 10,000 paths…`
  return `Checking how solid the answer is…${count > 0 ? ` ${n} checks done.` : ''}`
}

function Progress({ progress, onCancel }: { progress: OptimizerProgress; onCancel: () => void }): React.JSX.Element {
  const at = STAGES.findIndex(s => s.id === progress.stage)
  const percent = progress.share * 100
  return (
    <div className="card">
      <CardTitle>WORKING</CardTitle>
      <p className="po-text">{doing(progress)}</p>
      <div className="po-prog" role="progressbar" aria-label="Progress" aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(percent)}><i style={{ width: `${percent}%` }} /></div>
      <div className="po-stages">{STAGES.map((s, i) => <span key={s.id} className={i < at ? 'done' : i === at ? 'on' : ''}>{i < at ? '✓ ' : i === at ? '● ' : ''}{s.label}</span>)}</div>
      <button type="button" className="btn sm" style={{ marginTop: 10 }} onClick={onCancel}>Cancel</button>
    </div>
  )
}

function keepMessage(r: OptimizeResult, I: FireInputs, target: number): string {
  if (r.objective === 'earliest') {
    const age = r.earliest?.age
    if (age == null) return (I.p1Age || 0) >= (I.p1RetireAge || 0)
      ? 'You have already retired, so there is no retirement age to choose. Try Spend the most or Leave the most.'
      : `No combination reaches ${pct(target)} success by age ${earliestSearchHorizon(I)}. Try a lower success target, or Spend the most to see what spending would.`
    const alt = r.runnerUp
    return `Nothing beats your plan: you can retire at ${age} (${pct(r.winner.rate)} success).${alt ? ` The best alternative at ${age} (${named(alt.candidate.label.replace(/^Retire at \d+; /, ''), I)}) gets ${pct(alt.rate)}: within the margin, so your plan stands.` : ''}`
  }
  if (r.objective === 'spend') {
    if (r.spending?.spend == null) return 'No combination reaches the success target even with no spending: the plan needs more savings or a later retirement first.'
    return `Your current settings already sustain the most: ${fmt$(r.spending.spend)} a year at ${pct(target)} success. Nothing else beats it by the margin.`
  }
  if (r.legacy?.saturated) return 'This plan spends its accounts down: after-tax legacy barely moves between the options, so there is nothing to optimize.'
  if (r.current.rate < (r.legacy?.floor ?? target)) return `No option reaches ${pct(target)} success at your current retirement age and spending, so there is no legacy to compare. Try Spend the most or Retire earliest first.`
  return 'Nothing leaves more after tax than your plan by the margin without giving up success: your plan stands.'
}

function WorstDecile({ c, base }: { c: Confirmed; base: Confirmed }): React.JSX.Element {
  const baseText = base.p10Age === null ? `lasts, ${fmtK(base.p10End)} left` : `age ${base.p10Age}`
  return c.p10Age === null
    ? <KPI label="WORST 10% OF MARKETS" value="Lasts" color="green" sub={`${fmtK(c.p10End)} left at the end (compared plan: ${baseText})`} />
    : <KPI label="WORST 10% OF MARKETS" value={`Age ${c.p10Age}`} color="amber" sub={`money runs out (compared plan: ${baseText})`} />
}

function Headline({ r, I }: { r: OptimizeResult; I: FireInputs }): React.JSX.Element {
  const w = r.winner
  const base = comparedWith(r)
  const tax = w.outcome.lifetimeTaxes - base.outcome.lifetimeTaxes
  const taxKpi = <KPI label="LIFETIME TAX" value={fmt$(w.outcome.lifetimeTaxes)} sub={`${signed$(tax)} vs the compared plan${tax > 0 && w.outcome.converted > base.outcome.converted ? ': conversions pay tax earlier' : ''}`} />
  if (r.objective === 'earliest') {
    return (
      <div className="kpis po-kpis">
        <KPI label="CAN RETIRE AT" value={String(r.earliest?.age ?? '—')} color="green" sub={`the Dashboard's: ${r.earliest?.currentAge ?? 'none by the horizon'}`} />
        <KPI label="PLAN SUCCESS RATE" value={pct(w.rate)} sub={`at ${r.earliest?.age} · your plan today: ${pct(r.current.rate)}`} />
        <WorstDecile c={w} base={base} />
        {taxKpi}
      </div>
    )
  }
  if (r.objective === 'spend') {
    const s = r.spending!
    return (
      <div className="kpis po-kpis">
        <KPI label="SUSTAINABLE SPENDING" value={fmt$(s.spend ?? 0)} color="green" sub={`a year · ${signed$((s.spend ?? 0) - (s.currentSpend ?? 0))} vs ${fmt$(s.currentSpend ?? 0)} with your current settings`} />
        <KPI label="PLAN SUCCESS RATE" value={pct(w.rate)} sub={`at ${fmt$(s.spend ?? 0)} · your ${fmt$(I.annualSpend)} today: ${pct(r.current.rate)}`} />
        <WorstDecile c={w} base={base} />
        {taxKpi}
      </div>
    )
  }
  return (
    <div className="kpis po-kpis">
      <KPI label="AFTER-TAX LEGACY" value={fmtK(w.legacyWealth)} color="green" sub={`${signed$(w.legacyWealth - r.current.legacyWealth)} vs your plan (heirs pay 22% on pre-tax money)`} />
      <KPI label="PLAN SUCCESS RATE" value={pct(w.rate)} sub={`your plan: ${pct(r.current.rate)} · floor ${pct(r.legacy?.floor)}`} />
      <WorstDecile c={w} base={base} />
      {taxKpi}
    </div>
  )
}

function Changes({ r, ex, I }: { r: OptimizeResult; ex: Explanation; I: FireInputs }): React.JSX.Element {
  const winner = applyCandidate(I, r.winner.candidate.set)
  const fx = ex.effects
  const total = fx?.total ?? 0
  const unit = r.objective === 'earliest' ? `EFFECT ON SUCCESS AT ${r.earliest?.age}` : r.objective === 'spend' ? 'EFFECT ON SPENDING' : 'EFFECT ON LEGACY'
  const show = (v: number): string => (r.objective === 'earliest' ? pts(v) : signed$(v))
  const widest = Math.max(1e-9, ...(fx?.contributions ?? []).map(c => Math.abs(c.value)))
  const answer = r.objective === 'earliest' ? 'retire' : r.objective === 'spend' ? 'spend' : null
  const order = SETTING_GROUPS.map(g => g.id).filter(id => ex.changes.includes(id))
  return (
    <div className="card">
      <CardTitle>WHAT CHANGES</CardTitle>
      <div tabIndex={0} role="region" aria-label="What changes table" className="tw">
        <table className="po-changes">
          <thead><tr><th>SETTING</th><th>NOW → SUGGESTED</th><th className="num">{fx ? unit : ''}</th></tr></thead>
          <tbody>
            {order.map(id => {
              const effect = fx?.contributions.find(c => c.id === id)
              const note = settingNote(id, winner, effect, total)
              return (
                <tr key={id}>
                  <td>{GROUP_LABEL[id]}{(id === 'p1SS' || id === 'p2SS') && <small>{name(I, id === 'p1SS' ? 'p1' : 'p2')}</small>}</td>
                  <td><span className="po-from">{settingText(id, I)}</span><span className="po-arrow" aria-hidden="true">→</span><span className="sr-only">changes to</span>{settingText(id, winner)}{note && <small>{note}</small>}</td>
                  <td className="num">{id === answer ? <span className="po-muted">the result</span> : effect ? (
                    <span className={effect.value >= 0 ? 'po-pos' : 'po-neg'}>{show(effect.value)}<span className="po-bar" style={{ width: `${Math.round(60 * Math.abs(effect.value) / widest)}px`, background: effect.value >= 0 ? 'var(--green)' : 'var(--red)' }} /></span>
                  ) : null}</td>
                </tr>
              )
            })}
            {fx && fx.contributions.length > 0 && (
              <tr className="po-total"><td><b>Total</b></td><td className="po-muted">{fx.contributions.length > 1 ? 'Effects share out how the changes interact; they add up to the total.' : ''}</td><td className={`num ${total >= 0 ? 'po-pos' : 'po-neg'}`}><b>{show(total)}</b></td></tr>
            )}
          </tbody>
        </table>
      </div>
    </div>
  )
}

function Solid({ r, ex, I }: { r: OptimizeResult; ex: Explanation; I: FireInputs }): React.JSX.Element | null {
  const rob = ex.robustness
  if (!rob) return null
  const ssChanges = ex.changes.includes('p1SS') || ex.changes.includes('p2SS')
  const flips = rob.life.some(l => (r.objective === 'legacy' ? l.flipsOnWealth : l.flipsOnSuccess))
  const [less, more] = rob.life
  const lifeLine = ssChanges
    ? flips ? 'the Social Security suggestion flips: at one of these, your plan does better' : `the Social Security suggestion still wins: ${pct(less?.winner?.rate)} / ${pct(more?.winner?.rate)}`
    : `${pct(less?.winner?.rate)} / ${pct(more?.winner?.rate)} success`
  const runner = r.runnerUp
  // Matched by id, not identity: a result read back from the persisted cache has lost its shared references.
  const runnerWhy = runner ? r.losers.find(l => l.candidate.candidate.id === runner.candidate.id)?.why : undefined
  return (
    <div className="g2 po-solid">
      <div className="card" style={{ margin: 0 }}>
        <CardTitle>HOW SOLID IS IT</CardTitle>
        <div className="po-rob">
          <div>Retire a year earlier / later</div><div><b>{pct(rob.retireShift.earlier)}</b> / <b>{pct(rob.retireShift.later)}</b> success</div>
          <div>Two bad years right after retiring</div><div>{rob.stress.winner === null ? 'money lasts the whole plan' : <>money lasts to <b className="po-amb">{rob.stress.winner}</b></>} <span className="po-muted">(compared plan: {rob.stress.base === null ? 'the whole plan' : rob.stress.base})</span></div>
          <div>Live 5 years less / more</div><div>{lifeLine} <span className="po-muted">vs {pct(less?.current?.rate)} / {pct(more?.current?.rate)}</span></div>
        </div>
        {runner && <p className="po-muted po-text" style={{ marginTop: 12 }}>Runner-up: {named(runner.candidate.label, I)}, {pct(runner.rate)}{runnerWhy === 'withinMargin' ? ', within the margin' : ''}.</p>}
      </div>
      <Caveat />
    </div>
  )
}

function Caveat(): React.JSX.Element {
  return (
    <div className="note" style={{ margin: 0 }}>
      Success rates replay your plan's average-return taxes on every simulated market, so the taxes of a conversion-heavy plan are approximate. A year you can't cover counts as a failure. This is the plan success rate: no spending rule is applied. Differences under 2 points of success, or under 1% of a dollar figure, count as a tie, and a tie keeps your plan. A model result for comparison, not tax or legal advice.
    </div>
  )
}

export function PlanOptimizer({ inputs: I }: TabProps): React.JSX.Element {
  const applyMany = useInputsStore(s => s.applyMany)
  const [objective, setObjectiveState] = useState<Objective>(chosen.objective)
  const [target, setTargetState] = useState(chosen.target)
  const setObjective = (o: Objective): void => { remember({ objective: o }); setObjectiveState(o) }
  const setTarget = (t: number): void => { remember({ target: t }); setTargetState(t) }
  const [returnModel] = useReturnModel()
  const mode = singleModeFor(returnModel)
  const opt = useOptimizerWorker(I, objective, target, mode)
  const [notice, setNotice] = useState<string | null>(null)
  const r = opt.outcome?.result ?? null
  const ex = opt.outcome?.explanation ?? null
  const running = opt.status === 'running'
  // A stopped run no longer matters once a finished one answers the plan on screen.
  const stopped = opt.stopped !== null && (!r || opt.stale)
  const set = r?.winner.candidate.set ?? {}
  const settingCount = ex ? ex.changes.length : 0

  const apply = (): void => {
    // One undo step of its own: Undo reverts exactly these settings.
    applyMany(set as Partial<FireInputs>, `Plan Optimizer suggestion applied (${settingCount} setting${settingCount === 1 ? '' : 's'})`)
    setNotice(`Applied ${settingCount} setting${settingCount === 1 ? '' : 's'} to your plan. Undo it with ${undoShortcut()}.`)
  }
  const save = async (): Promise<void> => {
    const goal = GOALS.find(g => g.id === objective)!.label
    const label = `Plan Optimizer: ${goal}`
    try {
      await storage.saveScenario(label, { ...useInputsStore.getState().inputs, ...set }, r ? named(r.winner.candidate.label, I) : undefined)
      window.dispatchEvent(new Event(SCENARIOS_CHANGED))
      setNotice(`Saved as the scenario “${label}”. Your plan is unchanged.`)
    } catch {
      setNotice('The scenario could not be saved.')
    }
  }
  const copyRecord = (text: string): void => {
    void navigator.clipboard?.writeText(text).then(() => setNotice('Run record copied.'), () => setNotice('Copy is not available here.'))
  }

  const rec = r?.record
  const recordText = rec
    ? `seed 0x${rec.seed.toString(16).toUpperCase()} · ${rec.stage1Paths.toLocaleString()} paths screening, ${rec.confirmPaths.toLocaleString()} confirming · ${rec.mode === 'normal' ? 'Assumed' : 'Historical'} returns · target ${Math.round(rec.threshold * 100)}% · ${rec.evaluated.toLocaleString()} plans scored${rec.engineVersion ? ` · v${rec.engineVersion}` : ''}`
    : ''

  return (
    <div>
      <TabDescription tab="optimizer" />

      <div className="card" style={{ marginBottom: 16 }}>
        <CardTitle>GOAL</CardTitle>
        <div className="po-goalrow">
          <div className="po-goals" role="radiogroup" aria-label="Goal">
            {GOALS.map(g => (
              <button key={g.id} type="button" role="radio" aria-checked={objective === g.id} className={`btn pill${objective === g.id ? ' active' : ''}`} onClick={() => { setObjective(g.id); setNotice(null) }} disabled={running}>
                {g.label}<small>{g.sub}</small>
              </button>
            ))}
          </div>
          <div className="po-run">
            <label className="po-field">Success target
              <select value={target} onChange={e => { setTarget(Number(e.target.value)); setNotice(null) }} disabled={running}>
                {TARGETS.map(t => <option key={t} value={t}>{Math.round(t * 100)}%</option>)}
              </select>
            </label>
            <button type="button" className="btn primary" onClick={() => { setNotice(null); opt.run() }} disabled={running}>Find my best plan</button>
          </div>
        </div>
        {r && !running && <div className="po-status">{r.truncated ? 'Stopped at the 8,000-plan limit: the answer is the best found. ' : ''}{rec?.evaluated.toLocaleString()} plans scored · Returns: {mode === 'normal' ? 'Assumed' : 'Historical'}{returnModel === 'both' ? ' (Show both runs the optimizer on Assumed)' : ''}</div>}
        {opt.error && <div className="po-status po-neg">The optimizer stopped: {opt.error}</div>}
      </div>

      {running && opt.progress && <Progress progress={opt.progress} onCancel={opt.cancel} />}

      {!running && (stopped || (opt.stale && r)) && (
        <div className="po-stale">{stopped
          ? <span role="status"><b className="po-amb">{opt.stopped === 'returns' ? 'The Returns setting changed' : 'Your inputs changed'}, so the run was stopped.</b>{r && ' The result below is from an earlier run, and Apply stays off.'}</span>
          : <span><b className="po-amb">Inputs changed since this run.</b> Run again to see an up-to-date answer; Apply stays off until then.</span>}<button type="button" className="btn sm" onClick={() => { setNotice(null); opt.run() }}>Run again</button></div>
      )}

      {r && ex && !running && (r.beatsCurrent ? (
        <>
          <Headline r={r} I={I} />
          <Changes r={r} ex={ex} I={I} />
          {r.winner.unfundedAges.length > 0 && (
            <div className="note">The year-by-year projection leaves {r.winner.unfundedAges.length} year{r.winner.unfundedAges.length === 1 ? '' : 's'} unfunded from age {r.winner.unfundedAges[0]} while cash sits outside the withdrawal order; the success rate counts that cash as spendable.</div>
          )}
          <Solid r={r} ex={ex} I={I} />
          <div className="po-actions">
            <button type="button" className="btn primary" onClick={apply} disabled={opt.stale}>Apply these changes</button>
            <button type="button" className="btn" onClick={() => { void save() }} disabled={opt.stale}>Save as scenario</button>
            <span className="po-muted">{opt.stale ? 'Run again before applying or saving: the suggestion was found for your earlier inputs.' : `Apply writes ${settingCount} setting${settingCount === 1 ? '' : 's'} to your plan; undo it with ${undoShortcut()}.`}</span>
          </div>
        </>
      ) : (
        <>
          <div className="card"><CardTitle>{r.objective === 'earliest' && r.earliest?.age != null ? 'NOTHING BEATS YOUR PLAN' : 'NO CHANGE SUGGESTED'}</CardTitle><p className="po-text">{keepMessage(r, I, target)}</p></div>
          <Caveat />
        </>
      ))}

      {notice && <div className="po-status" role="status">{notice}</div>}
      {r && !running && (
        <div className="po-record">RUN RECORD · {recordText} <button type="button" className="btn-link" onClick={() => copyRecord(`Plan Optimizer · ${r.objective} · ${recordText}`)}>Copy</button></div>
      )}
    </div>
  )
}
