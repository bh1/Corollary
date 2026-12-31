// @vitest-environment jsdom
import { describe, it, expect, beforeAll, vi, afterEach } from 'vitest'
import React from 'react'
import { render, screen, fireEvent, cleanup } from '@testing-library/react'
import { optimize, explainResult } from './calc/engine'
import type { FireInputs } from './types/index'
import { randomPlan } from './calc/__fixtures__/randomPlan'
import { BASE } from './calc/__fixtures__/baseInputs'
import { PlanOptimizer } from './tabs/PlanOptimizer'
import { useOptimizerWorker, type OptimizerRun } from './hooks/useOptimizerWorker'
import { useInputsStore } from './state/store'

vi.mock('./hooks/useOptimizerWorker', () => ({ useOptimizerWorker: vi.fn() }))
const hook = vi.mocked(useOptimizerWorker)

type HookValue = ReturnType<typeof useOptimizerWorker>
const idle: HookValue = { run: vi.fn(), cancel: vi.fn(), status: 'idle', progress: null, outcome: null, stale: false, stopped: null, error: null }
const props = (inputs: FireInputs, update = vi.fn()) =>
  ({ inputs, update, onNav: vi.fn(), reset: vi.fn(), onLaunchWizard: vi.fn() }) as unknown as React.ComponentProps<typeof PlanOptimizer>

describe('Plan Optimizer tab', () => {
  const plan = randomPlan(5)
  let beats: OptimizerRun
  let kept: OptimizerRun
  const single = { ...BASE, p1Age: 55, p1BirthYear: 1971, p1RetireAge: 60, p2Enabled: 0, filingStatus: 'single', annualSpend: 400000 } as FireInputs
  beforeAll(() => {
    const result = optimize(plan, { objective: 'spend', mode: 'normal', paths: 500, confirmPaths: 2000 })
    beats = { result, explanation: explainResult(plan, result, { mode: 'normal', paths: 2000 }), inputsKey: '' }
    const keep = optimize(single, { objective: 'legacy', mode: 'normal', paths: 200, confirmPaths: 1000 })
    kept = { result: keep, explanation: explainResult(single, keep, { mode: 'normal', paths: 1000 }), inputsKey: '' }
  }, 60_000)
  afterEach(() => { cleanup(); hook.mockReset() })

  it('starts idle: the goal picker and the run button, no result', () => {
    const run = vi.fn()
    hook.mockReturnValue({ ...idle, run })
    render(<PlanOptimizer {...props(plan)} />)
    expect(screen.getByRole('radio', { name: /Retire earliest/ }).getAttribute('aria-checked')).toBe('true')
    fireEvent.click(screen.getByRole('button', { name: 'Find my best plan' }))
    expect(run).toHaveBeenCalledOnce()
    expect(screen.queryByText('WHAT CHANGES')).toBeNull()
  })

  it('a winner: headline, what changes with effects, robustness, and Apply writes its settings as one action', () => {
    expect(beats.result.beatsCurrent).toBe(true)
    hook.mockReturnValue({ ...idle, status: 'done', outcome: beats })
    const update = vi.fn()
    render(<PlanOptimizer {...props(plan, update)} />)
    expect(screen.getByText('SUSTAINABLE SPENDING')).toBeTruthy()
    expect(screen.getByText('WHAT CHANGES')).toBeTruthy()
    expect(screen.getByText('HOW SOLID IS IT')).toBeTruthy()
    expect(screen.getByText('Total')).toBeTruthy()
    expect(screen.getByText(/RUN RECORD/).textContent).toMatch(/2,000 confirming/)
    useInputsStore.setState({ inputs: plan, lastChange: null })
    fireEvent.click(screen.getByRole('button', { name: 'Apply these changes' }))
    const set = beats.result.winner.candidate.set
    const store = useInputsStore.getState()
    for (const [k, v] of Object.entries(set)) expect(store.inputs[k as keyof FireInputs]).toEqual(v)
    expect(store.lastChange?.summary).toMatch(/^Plan Optimizer suggestion applied/)
    expect(update).not.toHaveBeenCalled()
    expect(screen.getByRole('status').textContent).toMatch(/Undo it with (⌘Z|Ctrl\+Z)/)
  })

  it('a stale result stays on screen with Apply off until the next run', () => {
    const run = vi.fn()
    hook.mockReturnValue({ ...idle, run, status: 'idle', outcome: beats, stale: true })
    render(<PlanOptimizer {...props(plan)} />)
    expect(screen.getByText('Inputs changed since this run.')).toBeTruthy()
    expect((screen.getByRole('button', { name: 'Apply these changes' }) as HTMLButtonElement).disabled).toBe(true)
    expect((screen.getByRole('button', { name: 'Save as scenario' }) as HTMLButtonElement).disabled).toBe(true)
    fireEvent.click(screen.getByRole('button', { name: 'Run again' }))
    expect(run).toHaveBeenCalledOnce()
  })

  it('nothing to suggest: says why, offers no Apply', () => {
    expect(kept.result.beatsCurrent).toBe(false)
    hook.mockReturnValue({ ...idle, status: 'done', outcome: kept })
    render(<PlanOptimizer {...props(single)} />)
    expect(screen.getByText(/spends its accounts down/)).toBeTruthy()
    expect(screen.queryByRole('button', { name: 'Apply these changes' })).toBeNull()
  })

  it('while running: progress with stage names, and Cancel', () => {
    const cancel = vi.fn()
    hook.mockReturnValue({ ...idle, cancel, status: 'running', progress: { stage: 'confirming', share: 0.62, count: 3, age: null } })
    render(<PlanOptimizer {...props(plan)} />)
    expect(screen.getByText(/Confirming the 5 best/)).toBeTruthy()
    expect(screen.getByRole('progressbar').getAttribute('aria-valuenow')).toBe('62')
    expect((screen.getByRole('button', { name: 'Find my best plan' }) as HTMLButtonElement).disabled).toBe(true)
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }))
    expect(cancel).toHaveBeenCalledOnce()
  })

  it('names the age being tested, and counts the checks at the end', () => {
    hook.mockReturnValue({ ...idle, status: 'running', progress: { stage: 'screening', share: 0.3, count: 1204, age: 58 } })
    const { rerender } = render(<PlanOptimizer {...props(plan)} />)
    expect(screen.getByText('Testing age 58: every combination at 1,000 paths… 1,204 plans scored.')).toBeTruthy()
    hook.mockReturnValue({ ...idle, status: 'running', progress: { stage: 'explaining', share: 0.97, count: 12, age: null } })
    rerender(<PlanOptimizer {...props(plan)} />)
    expect(screen.getByText('Checking how solid the answer is… 12 checks done.')).toBeTruthy()
  })

  it('a run stopped by a change says so and offers another, with or without an earlier result', () => {
    const run = vi.fn()
    hook.mockReturnValue({ ...idle, run, stopped: 'inputs' })
    const { rerender } = render(<PlanOptimizer {...props(plan)} />)
    expect(screen.getByRole('status').textContent).toBe('Your inputs changed, so the run was stopped.')
    fireEvent.click(screen.getByRole('button', { name: 'Run again' }))
    expect(run).toHaveBeenCalledOnce()
    hook.mockReturnValue({ ...idle, stopped: 'returns', outcome: beats, stale: true })
    rerender(<PlanOptimizer {...props(plan)} />)
    expect(screen.getByText('The Returns setting changed, so the run was stopped.')).toBeTruthy()
    expect((screen.getByRole('button', { name: 'Apply these changes' }) as HTMLButtonElement).disabled).toBe(true)
    // A finished run that answers the plan on screen: nothing more to say.
    hook.mockReturnValue({ ...idle, status: 'done', stopped: 'inputs', outcome: beats })
    rerender(<PlanOptimizer {...props(plan)} />)
    expect(screen.queryByText(/so the run was stopped/)).toBeNull()
  })
})
