import React, { useEffect, useMemo, useState } from 'react'
import { CloseButton } from '../components/Dialog'
import type { FireInputs } from '../types/index'
import { MC_DEFAULT_ITERATIONS } from '../constants/financial'
import { traceEarliestFire } from '../calc/trace/earliestTree'
import { traceFlexGain, traceFlexSuccess, tracePlanSuccess } from '../calc/trace/successTree'
import { traceSwing } from '../calc/trace/swingTree'
import { useEarliestFireWorker } from '../hooks/useEarliestFireWorker'
import { useMonteCarloWorker } from '../hooks/useMonteCarloWorker'
import { ASYNC_TRACES, isSyncId } from './asyncTraces'
import { useReturnModel, singleModeFor } from '../state/returnModel'
import { returnModelLabel } from './returnModelLabel'
import { Drawer } from './Drawer'
import { TRACES, sameValue } from './registry'
import { useTrace, type TraceRequest } from './TraceContext'
import { TraceTree } from './TraceTree'
import { fillFormula, formatEffect, formatNodeValue } from './sources'
import type { TraceFormat, TraceNode } from '../calc/trace/types'
import type { MonteCarloMode, MonteCarloResult } from '../types/index'

const show = (v: number, format: TraceFormat): string => formatNodeValue(v, format)
const yearsText = (n: number): string => `${Math.round(n)} yr${Math.round(n) === 1 ? '' : 's'}`

interface ShellProps {
  title: string
  big: React.ReactNode
  check: React.ReactNode
  children: React.ReactNode
}

function TraceDrawer({ request, title, big, check, children }: ShellProps & { request: TraceRequest }): React.JSX.Element {
  const t = useTrace()!
  return (
    <Drawer
      kicker="Why this number"
      title={title}
      big={big}
      check={check}
      ariaLabel={`How ${title} is calculated`}
      closeLabel="Close trace"
      onClose={t.close}
      focusKey={request}
    >
      {children}
    </Drawer>
  )
}

function Calculation({ tree, request, canEdit = true, compare }: { tree: TraceNode; request: TraceRequest; canEdit?: boolean; compare?: { name: string; root: TraceNode } }): React.JSX.Element {
  const t = useTrace()!
  return (
    <section className="trace-sec">
      <h3 className="trace-h">How it is calculated</h3>
      <div className="trace-eq">{fillFormula(tree) ?? formatNodeValue(tree.value, tree.format)} = <strong>{formatNodeValue(tree.value, tree.format)}</strong></div>
      {tree.note && <p className="trace-sub">{tree.note}.</p>}
      <TraceTree key={request.id} root={tree} inputs={request.I} onGo={t.goTo} canEdit={canEdit} compare={compare} />
    </section>
  )
}

const modelOf = (mode: MonteCarloMode): 'assumed' | 'historical' => (mode === 'historicalBlock' ? 'historical' : 'assumed')
const modeName = (mode: MonteCarloMode): string => (mode === 'historicalBlock' ? 'Historical' : 'Assumed')

/** With Returns: Both the two figures are the tabs, so each stays visible while one calculation is shown. */
function ModelTabs({ tab, onTab, values }: { tab: MonteCarloMode; onTab: (m: MonteCarloMode) => void; values: Record<MonteCarloMode, string> }): React.JSX.Element {
  return (
    <div className="trace-tabs" role="tablist" aria-label="Return model">
      {(['normal', 'historicalBlock'] as const).map(m => (
        <button key={m} type="button" role="tab" aria-selected={tab === m} className={`trace-tab ${modelOf(m)}`} onClick={() => onTab(m)}>
          <span className="trace-tab-k">{modeName(m)} returns</span>
          <span className="trace-tab-v">{values[m]}</span>
        </button>
      ))}
    </div>
  )
}

function SyncBody({ request, id }: { request: TraceRequest; id: keyof typeof TRACES }): React.JSX.Element {
  const t = useTrace()!
  const entry = TRACES[id]
  const traced = useMemo(() => entry.compute(request.I), [request, entry])
  const tree = useMemo(() => entry.tree(request.I), [request, entry])

  const matches = sameValue(traced, request.displayed, entry.epsilon)
  const stale = !sameValue(entry.compute(t.liveInputs), request.displayed, entry.epsilon)

  const check = (
    <>
      {!matches && <div className="trace-check bad">The screen shows {show(request.displayed, entry.format)}, but this trace computes {show(traced, entry.format)}.</div>}
      {matches && stale && (
        <div className="trace-check bad">
          Your inputs changed since this was opened.{' '}
          <button type="button" className="trace-link" onClick={t.refresh}>Refresh</button>
        </div>
      )}
    </>
  )
  return (
    <TraceDrawer request={request} title={entry.label} big={show(traced, entry.format)} check={check}>
      <Calculation tree={tree} request={request} />
    </TraceDrawer>
  )
}

// The Plan Success Rate comes from the simulation, run the way every screen runs it (the same
// hook, so a result the Dashboard already has is reused, not recomputed). It has no live strip
// or Edit links: the strip would need the rate on every keystroke.
type SimTraceId = 'planSuccess' | 'flexSuccess' | 'flexGain'
const SIM_TRACES: Record<SimTraceId, { build: (I: FireInputs, r: MonteCarloResult, n: number) => TraceNode; pick: (r: MonteCarloResult) => number }> = {
  planSuccess: { build: tracePlanSuccess, pick: r => r.successRate },
  flexSuccess: { build: traceFlexSuccess, pick: r => r.flexSuccessRate },
  flexGain: { build: traceFlexGain, pick: r => r.flexSuccessRate - r.successRate },
}

function PlanSuccessBody({ request, id }: { request: TraceRequest; id: SimTraceId }): React.JSX.Element {
  const meta = ASYNC_TRACES[id]
  const sim = SIM_TRACES[id]
  const [model] = useReturnModel()
  const both = !request.mode && model === 'both'
  const [tab, setTab] = useState<MonteCarloMode>(request.startMode ?? 'normal')
  const iterations = request.iterations ?? MC_DEFAULT_ITERATIONS
  const mode = request.mode ?? (both ? tab : singleModeFor(model))
  const otherMode: MonteCarloMode = both ? (tab === 'normal' ? 'historicalBlock' : 'normal') : mode
  const { result, loading, error } = useMonteCarloWorker(request.I, iterations, undefined, mode)
  const { result: otherResult } = useMonteCarloWorker(request.I, iterations, undefined, otherMode)
  const tree = useMemo(() => (result ? sim.build(request.I, result, iterations) : null), [request, result, iterations, sim])
  const otherTree = useMemo(() => (both && otherResult ? sim.build(request.I, otherResult, iterations) : null), [request, otherResult, both, iterations, sim])

  const rate = (r: typeof result): string => (r ? show(sim.pick(r), meta.format) : '…')
  const values = { [mode]: rate(result), [otherMode]: rate(otherResult) } as Record<MonteCarloMode, string>
  const big = both ? <ModelTabs tab={tab} onTab={setTab} values={values} /> : rate(result)
  let check: React.ReactNode = null
  // The screen's number is the assumed run, so the historical tab has nothing on screen to check against.
  if (result && !(both && tab === 'historicalBlock')) {
    if (!sameValue(sim.pick(result), request.displayed, meta.epsilon)) {
      check = <div className="trace-check bad">The screen shows {show(request.displayed, meta.format)}, but this trace computes {show(sim.pick(result), meta.format)}.</div>
    }
  }

  return (
    <TraceDrawer request={request} title={meta.label} big={big} check={check}>
      {request.note && <p className="trace-sub" data-testid="trace-note">{request.note}</p>}
      <p className="trace-sub" data-testid="trace-return-model">{returnModelLabel(both ? modelOf(mode) : request.mode ? modelOf(request.mode) : model)}</p>
      {tree && <Calculation tree={tree} request={request} canEdit={false} compare={otherTree ? { name: modeName(otherMode), root: otherTree } : undefined} />}
      {!tree && (
        <section className="trace-sec">
          <p className="trace-sub">
            {loading && 'Running the simulation…'}
            {!loading && error && `The simulation could not run: ${error}`}
            {!loading && !error && 'There is nothing to simulate: no balance is saved by retirement.'}
          </p>
        </section>
      )}
    </TraceDrawer>
  )
}

const MODE_NAME: Record<MonteCarloMode, string> = { normal: 'assumed returns', historicalBlock: 'historical returns' }
const swingText = (t: TraceNode | null): string => {
  if (!t) return 'none'
  if (t.format === 'pct') return `${parseFloat((t.value * 100).toFixed(1))} pts`
  return t.format === 'years' ? yearsText(t.value) : show(t.value, t.format)
}

// A tornado row from the chart's own results: nothing runs here, so it is ready the moment it opens.
function SwingBody({ request }: { request: TraceRequest }): React.JSX.Element {
  const sw = request.swing!
  const modes = (['normal', 'historicalBlock'] as const).filter(m => sw.results[m])
  const both = modes.length > 1
  const [tab, setTab] = useState<MonteCarloMode>(request.startMode && modes.includes(request.startMode) ? request.startMode : modes[0])
  const trees = Object.fromEntries(modes.map(m => [m, traceSwing(sw.results[m]!, sw.driverId)])) as Record<MonteCarloMode, TraceNode | null>
  const tree = trees[tab]
  const otherMode = modes.find(m => m !== tab)
  const otherTree = both && otherMode ? trees[otherMode] : null
  const values = { normal: swingText(trees.normal ?? null), historicalBlock: swingText(trees.historicalBlock ?? null) } as Record<MonteCarloMode, string>
  const result = sw.results[tab]!
  const title = `${sw.label}: swing in ${result.metric === 'successRate' ? 'plan success rate' : result.metric === 'earliestAge' ? 'the age you can retire at' : 'portfolio at retirement'}`
  const status = result.noEffect.includes(sw.label) ? 'Changing this input does not move the measure, so there is no swing to explain.' : 'This input does not apply to this measure or plan.'

  return (
    <TraceDrawer request={request} title={title} big={both ? <ModelTabs tab={tab} onTab={setTab} values={values} /> : swingText(tree)} check={null}>
      <p className="trace-sub" data-testid="trace-return-model">{returnModelLabel(modelOf(tab))}</p>
      {tree ? (
        <Calculation tree={tree} request={request} canEdit={false} compare={otherTree && otherMode ? { name: modeName(otherMode), root: otherTree } : undefined} />
      ) : (
        <section className="trace-sec"><p className="trace-sub">{status}{both ? ` (on ${MODE_NAME[tab]})` : ''}</p></section>
      )}
    </TraceDrawer>
  )
}

// Years to the earliest age that clears the bar, from the search the Dashboard already ran (the same
// hook and cache). Like the success rate it has no live strip or Edit links.
function EarliestBody({ request }: { request: TraceRequest }): React.JSX.Element {
  const meta = ASYNC_TRACES.earliestFire
  const [model] = useReturnModel()
  const both = !request.mode && model === 'both'
  const [tab, setTab] = useState<MonteCarloMode>(request.startMode ?? 'normal')
  const mode = request.mode ?? (both ? tab : singleModeFor(model))
  const otherMode: MonteCarloMode = both ? (tab === 'normal' ? 'historicalBlock' : 'normal') : mode
  const { result, loading, error } = useEarliestFireWorker(request.I, true, mode)
  const { result: otherResult } = useEarliestFireWorker(request.I, true, otherMode)
  const tree = useMemo(() => (result && result.age !== null ? traceEarliestFire(request.I, result, mode) : null), [request, result, mode])
  const otherTree = useMemo(() => (both && otherResult && otherResult.age !== null ? traceEarliestFire(request.I, otherResult, otherMode) : null), [request, otherResult, otherMode, both])

  const years = (t: TraceNode | null): string => (t ? yearsText(t.value) : '…')
  const values = { [mode]: years(tree), [otherMode]: years(otherTree) } as Record<MonteCarloMode, string>
  const big = both ? <ModelTabs tab={tab} onTab={setTab} values={values} /> : years(tree)
  let check: React.ReactNode = null
  // The screen's number is the assumed run, so the historical tab has nothing on screen to check against.
  if (tree && !(both && tab === 'historicalBlock')) {
    if (!sameValue(tree.value, request.displayed, meta.epsilon)) {
      check = <div className="trace-check bad">The screen shows {yearsText(request.displayed)}, but this trace computes {yearsText(tree.value)}.</div>
    }
  }

  return (
    <TraceDrawer request={request} title={meta.label} big={big} check={check}>
      <p className="trace-sub" data-testid="trace-return-model">{returnModelLabel(both ? modelOf(mode) : request.mode ? modelOf(request.mode) : model)}</p>
      {tree && <Calculation tree={tree} request={request} canEdit={false} compare={otherTree ? { name: modeName(otherMode), root: otherTree } : undefined} />}
      {!tree && (
        <section className="trace-sec">
          <p className="trace-sub">
            {loading && 'Searching for the earliest age…'}
            {!loading && error && `The search could not run: ${error}`}
            {!loading && !error && 'No retirement age reaches the bar, so there is nothing to show.'}
          </p>
        </section>
      )}
    </TraceDrawer>
  )
}

export function TracePanel(): React.JSX.Element | null {
  const t = useTrace()
  if (!t?.request || t.minimized) return null
  const { request } = t
  if (isSyncId(request.id)) return <SyncBody request={request} id={request.id} />
  if (request.id === 'swing') return request.swing ? <SwingBody request={request} /> : null
  return request.id === 'earliestFire' ? <EarliestBody request={request} /> : <PlanSuccessBody request={request} id={request.id} />
}

/** Stays under the top bar, on every tab, after "Edit" folds the drawer away. */
export function TraceStrip(): React.JSX.Element | null {
  const t = useTrace()
  if (!t?.request || !t.minimized || !isSyncId(t.request.id)) return null
  const entry = TRACES[t.request.id]
  const live = entry.compute(t.liveInputs)
  const delta = live - t.request.opened
  const same = sameValue(live, t.request.opened, entry.epsilon)
  const changeText = Number.isFinite(delta) ? formatEffect(delta, 0, entry.format).replace(/ \(.*\)$/, '') : 'changed'
  return (
    <div className="trace-strip" role="status">
      <span className="trace-kicker">Tracing</span>
      <span className="trace-strip-name">{entry.label}</span>
      <span className="trace-strip-val">{show(live, entry.format)}</span>
      <span className="trace-strip-delta">
        {same ? 'unchanged since opened' : `${changeText} since opened (was ${show(t.request.opened, entry.format)})`}
      </span>
      <span className="trace-strip-sp" />
      <button type="button" className="trace-link" onClick={t.refresh}>Open trace</button>
      <CloseButton onClick={t.close} label="Close trace" />
    </div>
  )
}

/** Closes any open trace when another dialog opens, so two overlays are never stacked. The Tab inputs panel is no overlay and stays. */
export function TraceDismissWhen({ when }: { when: boolean }): null {
  const t = useTrace()
  const dismiss = t?.dismiss
  useEffect(() => { if (when) dismiss?.() }, [when, dismiss])
  return null
}
