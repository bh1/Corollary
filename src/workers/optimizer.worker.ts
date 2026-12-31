import { createMeter, explainSteps, optimizeSteps, runSteps, runStepsAsync } from '../calc/engine'
import type { Explanation, Objective, OptimizeProgress, OptimizeResult, Steps } from '../calc/engine'
import type { FireInputs, MonteCarloMode } from '../types/index'
import { serveTasks, shareTasks } from './optimizerPool'

export interface OptimizerRequest {
  kind: 'run'
  inputs: FireInputs
  objective: Objective
  threshold: number
  mode: MonteCarloMode
  engineVersion: string
  /** One port per helper. With none, this worker does all the work itself. */
  helpers: MessagePort[]
}

/** Makes the worker a helper: it scores the plans the run at the other end of `port` sends it. */
export interface OptimizerHelpRequest {
  kind: 'help'
  inputs: FireInputs
  port: MessagePort
}

export type OptimizerResponse =
  | ({ kind: 'progress' } & OptimizeProgress)
  | { kind: 'done'; result: OptimizeResult; explanation: Explanation }
  | { kind: 'failed'; message: string }

// Plans finish thousands of times a second; a tenth of a second between messages is plenty for a bar.
const PROGRESS_MS = 100

const post = (m: OptimizerResponse) => self.postMessage(m)

function* findAndExplain({ inputs, objective, threshold, mode, engineVersion }: OptimizerRequest, meter: ReturnType<typeof createMeter>): Steps<OptimizerResponse> {
  const result = yield* optimizeSteps(inputs, { objective, threshold, mode, engineVersion }, meter)
  return { kind: 'done', result, explanation: yield* explainSteps(inputs, result, { mode, threshold }, meter) }
}

self.onmessage = (e: MessageEvent<OptimizerRequest | OptimizerHelpRequest>) => {
  const m = e.data
  if (m.kind === 'help') {
    serveTasks(m.inputs, m.port)
    return
  }
  let last = 0
  let said = ''
  const meter = createMeter(p => {
    const now = Date.now()
    const saying = `${p.stage}|${p.age}`
    if (saying === said && now - last < PROGRESS_MS) return
    last = now
    said = saying
    post({ kind: 'progress', ...p })
  })
  const steps = findAndExplain(m, meter)
  if (m.helpers.length === 0) {
    post(runSteps(m.inputs, steps, meter.tick))
    return
  }
  // A rejected promise never reaches the page as a worker error, so it is reported by hand.
  runStepsAsync(steps, shareTasks(m.helpers, meter.tick)).then(post, (err: unknown) => post({ kind: 'failed', message: err instanceof Error ? err.message : String(err) }))
}
