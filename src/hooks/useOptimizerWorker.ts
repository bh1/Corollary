import { useCallback, useEffect, useMemo, useState } from 'react'
import { withDerivedTaxRates } from '../calc/tax'
import type { Explanation, Objective, OptimizeProgress, OptimizeResult } from '../calc/engine'
import { getReturnModel, singleModeFor, subscribeReturnModel } from '../state/returnModel'
import { useInputsStore } from '../state/store'
import type { FireInputs, MonteCarloMode } from '../types/index'
import type { OptimizerHelpRequest, OptimizerRequest, OptimizerResponse } from '../workers/optimizer.worker'
import { cacheKey, getCached, setCached } from './resultCache'

export interface OptimizerRun {
  result: OptimizeResult
  explanation: Explanation
  /** The inputs the run was made on, to tell when the plan has changed since. */
  inputsKey: string
}

export type OptimizerProgress = OptimizeProgress
export type OptimizerStatus = 'idle' | 'running' | 'done' | 'error'
/** What changed under a run and stopped it. */
export type OptimizerStop = 'inputs' | 'returns'

const START: OptimizerProgress = { stage: 'screening', share: 0, count: 0, age: null }

interface Listener {
  progress: (p: OptimizerProgress) => void
  done: (run: OptimizerRun) => void
  fail: (message: string) => void
  stopped: (why: OptimizerStop) => void
}

interface Job {
  workers: Worker[]
  listeners: Set<Listener>
  progress: OptimizerProgress
  goal: string
  inputsKey: string
  mode: MonteCarloMode
}

/** The most helpers one run uses: past this each extra one saves almost nothing. */
const MAX_HELPERS = 6

/** Workers that score plans beside the one that runs the search: a core each, leaving one for the page. 0 when there is none to spare. */
export function optimizerHelpers(cores: number | undefined): number {
  const spare = Math.min(MAX_HELPERS, (cores || 2) - 1)
  return spare >= 2 ? spare : 0
}

// A run outlives the tab that started it: leaving the tab keeps it going, and it lands in the cache for when you return.
// A change of inputs or of the Returns setting stops it at once, wherever it is made.
const jobs = new Map<string, Job>()
// The last finished run for each goal, shown as stale once the inputs have moved on (never silently re-run).
const lastRuns = new Map<string, OptimizerRun>()
// The goal whose run was stopped by a change, until the next run, so the tab can say so on return.
let stoppedRun: { goal: string; why: OptimizerStop } | null = null

const goalOf = (objective: Objective, threshold: number): string => `${objective}|${threshold}`

function endJob(key: string, job: Job): void {
  job.workers.forEach(w => w.terminate())
  job.workers = []
  if (jobs.get(key) !== job) return
  jobs.delete(key)
  if (jobs.size === 0) unwatch()
}

function interrupt(key: string, job: Job, why: OptimizerStop): void {
  endJob(key, job)
  stoppedRun = { goal: job.goal, why }
  ;[...job.listeners].forEach(l => l.stopped(why))
}

let stopWatching: (() => void)[] = []

/** While a run is going, follows the plan and the Returns setting themselves, since the tab may be closed. */
function watch(): void {
  if (stopWatching.length > 0) return
  stopWatching = [
    useInputsStore.subscribe((s, prev) => {
      if (s.inputs === prev.inputs) return
      const inputsKey = JSON.stringify(withDerivedTaxRates(s.inputs))
      for (const [key, job] of [...jobs]) if (job.inputsKey !== inputsKey) interrupt(key, job, 'inputs')
    }),
    subscribeReturnModel(() => {
      const mode = singleModeFor(getReturnModel())
      for (const [key, job] of [...jobs]) if (job.mode !== mode) interrupt(key, job, 'returns')
    }),
  ]
}

function unwatch(): void {
  stopWatching.forEach(stop => stop())
  stopWatching = []
}

/** For tests: forget every run and stop every worker. */
export function resetOptimizerRuns(): void {
  for (const [key, job] of [...jobs]) endJob(key, job)
  lastRuns.clear()
  stoppedRun = null
}

const newWorker = (): Worker => new Worker(new URL('../workers/optimizer.worker.ts', import.meta.url), { type: 'module' })

/** Starts the workers of `job` and sends the search off. Throws when not even one worker can start. */
function startWorkers(job: Job, request: Omit<OptimizerRequest, 'kind' | 'helpers'>, helpers: number, on: {
  message: (m: OptimizerResponse) => void
  fail: (message: string) => void
}): void {
  const lead = newWorker()
  const workers = [lead]
  job.workers = workers
  const ports: MessagePort[] = []
  // A helper that can't start, or breaks, leaves the whole run to one worker.
  const alone = (): void => {
    if (job.workers !== workers) return
    workers.forEach(w => w.terminate())
    try {
      startWorkers(job, request, 0, on)
    } catch (e) {
      on.fail(e instanceof Error ? e.message : String(e))
    }
  }
  try {
    for (let i = 0; i < helpers; i++) {
      const helper = newWorker()
      workers.push(helper)
      const { port1, port2 } = new MessageChannel()
      helper.onerror = alone
      helper.onmessageerror = alone
      helper.postMessage({ kind: 'help', inputs: request.inputs, port: port2 } satisfies OptimizerHelpRequest, [port2])
      ports.push(port1)
    }
  } catch {
    alone()
    return
  }
  lead.onmessage = (e: MessageEvent<OptimizerResponse>) => on.message(e.data)
  lead.onerror = e => on.fail(e.message || 'The optimizer stopped unexpectedly.')
  lead.onmessageerror = () => on.fail('The optimizer result could not be read.')
  lead.postMessage({ kind: 'run', ...request, helpers: ports } satisfies OptimizerRequest, ports)
}

/**
 * The plan optimizer, run on request in workers (`optimize` then `explainResult`). Nothing starts until `run()`; the
 * result is cached on the inputs, goal, success target and Returns mode. When the inputs change, a run in progress is
 * stopped (`stopped` says so until the next run) and the last result stays on screen marked stale, so Apply can be
 * disabled until then.
 */
export function useOptimizerWorker(
  inputs: FireInputs, objective: Objective, threshold: number, mode: MonteCarloMode,
): {
  run: () => void
  cancel: () => void
  status: OptimizerStatus
  progress: OptimizerProgress | null
  outcome: OptimizerRun | null
  stale: boolean
  stopped: OptimizerStop | null
  error: string | null
} {
  const inputsKey = useMemo(() => JSON.stringify(inputs), [inputs])
  const goal = goalOf(objective, threshold)
  const params = `${goal}|${mode}`
  const key = useMemo(() => cacheKey('optimizer', inputsKey, params), [inputsKey, params])

  const [outcome, setOutcome] = useState<OptimizerRun | null>(() => getCached<OptimizerRun>('optimizer', key) ?? lastRuns.get(params) ?? null)
  const [status, setStatus] = useState<OptimizerStatus>(() => (jobs.has(key) ? 'running' : getCached('optimizer', key) ? 'done' : 'idle'))
  const [progress, setProgress] = useState<OptimizerProgress | null>(() => jobs.get(key)?.progress ?? null)
  const [stopped, setStopped] = useState<OptimizerStop | null>(null)
  const [error, setError] = useState<string | null>(null)
  // Bumped by run() so the effect below attaches to the job it just started.
  const [started, setStarted] = useState(0)

  // `watch` stops a run as soon as the plan changes. This catches a screen given other inputs than the stored plan.
  useEffect(() => {
    for (const [k, job] of [...jobs]) {
      if (k === key) continue
      if (job.inputsKey !== inputsKey) interrupt(k, job, 'inputs')
      else if (job.mode !== mode) interrupt(k, job, 'returns')
      else endJob(k, job)
    }
  }, [key, inputsKey, mode])

  // Show this key's cached result, else the goal's last run (stale), and follow a run in progress for it.
  useEffect(() => {
    const cached = getCached<OptimizerRun>('optimizer', key)
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setOutcome(cached ?? lastRuns.get(params) ?? null)
    const job = jobs.get(key)
    setStopped(stoppedRun?.goal === goal ? stoppedRun.why : null)
    if (!job) {
      setStatus(cached ? 'done' : 'idle')
      setError(null)
      setProgress(null)
      return
    }
    setStatus('running')
    setProgress(job.progress)
    const listener: Listener = {
      progress: p => setProgress(p),
      done: r => { setOutcome(r); setStatus('done'); setProgress(null) },
      fail: message => { setError(message); setStatus('error'); setProgress(null) },
      stopped: why => { setStopped(why); setStatus(getCached('optimizer', key) ? 'done' : 'idle'); setProgress(null) },
    }
    job.listeners.add(listener)
    return () => { job.listeners.delete(listener) }
  }, [key, goal, params, started])

  const run = useCallback(() => {
    if (jobs.has(key)) return
    const job: Job = { workers: [], listeners: new Set(), progress: START, goal, inputsKey, mode }
    const finish = (notify: (l: Listener) => void) => {
      if (jobs.get(key) !== job) return
      endJob(key, job)
      ;[...job.listeners].forEach(notify)
    }
    const fail = (message: string) => finish(l => l.fail(message))
    const message = (m: OptimizerResponse) => {
      if (jobs.get(key) !== job) return
      if (m.kind === 'progress') {
        // A run restarted on one worker counts from the beginning again; the bar waits for it to catch up.
        const { stage, share, count, age } = m
        if (share < job.progress.share) return
        job.progress = { stage, share, count, age }
        job.listeners.forEach(l => l.progress(job.progress))
        return
      }
      if (m.kind === 'failed') { fail(m.message); return }
      const r: OptimizerRun = { result: m.result, explanation: m.explanation, inputsKey }
      setCached('optimizer', key, r)
      lastRuns.set(params, r)
      finish(l => l.done(r))
    }
    stoppedRun = null
    setStopped(null)
    jobs.set(key, job)
    try {
      startWorkers(job, { inputs, objective, threshold, mode, engineVersion: __APP_VERSION__ }, optimizerHelpers(navigator.hardwareConcurrency), { message, fail })
    } catch (e) {
      endJob(key, job)
      setError(e instanceof Error ? e.message : String(e))
      setStatus('error')
      return
    }
    watch()
    setError(null)
    setProgress(START)
    setStarted(n => n + 1)
  }, [key, goal, params, inputs, inputsKey, objective, threshold, mode])

  const cancel = useCallback(() => {
    const job = jobs.get(key)
    if (!job) return
    endJob(key, job)
    setStatus(getCached('optimizer', key) ? 'done' : 'idle')
    setProgress(null)
  }, [key])

  return { run, cancel, status, progress, outcome, stale: outcome !== null && outcome.inputsKey !== inputsKey, stopped, error }
}
