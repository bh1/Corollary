import { useEffect, useMemo, useState } from 'react'
import { calcProjection, p1HasRetired, retirementRow } from '../calc/engine'
import { withDerivedTaxRates } from '../calc/tax'
import { MC_DEFAULT_ITERATIONS } from '../constants/financial'
import { fmtApprox, fmtSuccess } from '../format/index'
import { modesFor, useReturnModel, type ReturnModel } from '../state/returnModel'
import { useInputsStore } from '../state/store'
import type { AnyTraceId } from '../trace/asyncTraces'
import type { EarliestFireResult, FireInputs, MonteCarloMode, MonteCarloResult } from '../types/index'
import type { FundedTone } from '../utils/fundedTone'
import { missingBasics } from '../utils/planReady'
import { successTone } from '../utils/successTone'
import { DRAW_THIS_YEAR, PLAN_SUCCESS_RATE, PORTFOLIO_AT_END } from '../utils/terms'
import { useEarliestFireWorker } from './useEarliestFireWorker'
import { useMonteCarloWorker } from './useMonteCarloWorker'

/** How long the plan has to stay as it is before its simulations start. A result already in the cache doesn't wait. */
export const RESULTS_WAIT_MS = 400

export interface HeadlineValue {
  text: string
  /** Set with Returns: Both, where each value needs its model named. */
  model?: 'assumed' | 'historical'
  tone?: FundedTone
  /** What opening the value traces; unset while it is running or there is no value. */
  trace?: { id: AnyTraceId; displayed: number; startMode?: MonteCarloMode }
}

export interface Headline {
  id: 'success' | 'retireAge' | 'atRetirement' | 'drawNow' | 'atEnd'
  label: string
  values: HeadlineValue[]
  /** Beside the values: "was 89%", "no change", "updating, was 89%", or why there is no value. */
  status: string
  busy: boolean
}

interface Sim<T> { result: T | null; loading: boolean; error: string | null }
interface PlanSims { mc: Record<MonteCarloMode, Sim<MonteCarloResult>>; earliest: Record<MonteCarloMode, Sim<EarliestFireResult>> }

// The same hooks, with the same arguments, as the Dashboard, so a plan it has already run is read from the cache.
function usePlanSims(I: FireInputs, modes: readonly MonteCarloMode[], run: boolean): PlanSims {
  const age = !p1HasRetired(I)
  const on = (mode: MonteCarloMode): boolean => run && modes.includes(mode)
  return {
    mc: {
      normal: useMonteCarloWorker(I, MC_DEFAULT_ITERATIONS, undefined, 'normal', on('normal')),
      historicalBlock: useMonteCarloWorker(I, MC_DEFAULT_ITERATIONS, undefined, 'historicalBlock', on('historicalBlock')),
    },
    earliest: {
      normal: useEarliestFireWorker(I, age && on('normal'), 'normal'),
      historicalBlock: useEarliestFireWorker(I, age && on('historicalBlock'), 'historicalBlock'),
    },
  }
}

interface Reading extends HeadlineValue {
  state: 'running' | 'none' | 'done'
  /** Why there is no value. */
  note?: string
  /** How "was …" names it. */
  said: string
}
interface Figure { id: Headline['id']; label: string; readings: Reading[] }

const running: Reading = { text: '…', state: 'running', said: '' }
const none = (note: string): Reading => ({ text: '—', state: 'none', note, said: '' })

interface Dollars { atRetirement: number; drawNow: number; atEnd: number }

const dollarsOf = (I: FireInputs): Dollars => {
  const proj = calcProjection(I)
  return { atRetirement: retirementRow(proj, I.p1RetireAge).combined, drawNow: proj[0].netDraw, atEnd: proj[proj.length - 1].combined }
}

function readFigures(I: FireInputs, $: Dollars, sims: PlanSims, model: ReturnModel): Figure[] {
  const modes = modesFor(model)
  const both = modes.length > 1
  // With Both, a trace checks itself against the assumed figure whichever tab it opens on, so neither opens until both are in.
  const perMode = (read: (mode: MonteCarloMode) => Reading): Reading[] => {
    const readings = modes.map(mode => ({ ...read(mode), ...(both && { model: mode === 'normal' ? 'assumed' as const : 'historical' as const }) }))
    return readings.some(r => r.state === 'running') ? readings.map(r => ({ ...r, trace: undefined })) : readings
  }
  const traced = (mode: MonteCarloMode, id: AnyTraceId, pick: (m: MonteCarloMode) => number | undefined): HeadlineValue['trace'] =>
    ({ id, displayed: pick(both ? 'normal' : mode) ?? pick(mode)!, ...(both && { startMode: mode }) })

  const rate = (mode: MonteCarloMode): Reading => {
    const { result, loading, error } = sims.mc[mode]
    if (loading) return running
    if (!result) return none(error ? 'the simulation could not run' : 'nothing to simulate')
    const text = fmtSuccess(result.successRate)
    return { text, state: 'done', said: text, tone: successTone(result.successRate), trace: traced(mode, 'planSuccess', m => sims.mc[m].result?.successRate) }
  }
  const age = (mode: MonteCarloMode): Reading => {
    const { result, error } = sims.earliest[mode]
    if (!result) return error ? none('the search could not run') : running
    if (result.age === null) return { text: '—', state: 'done', said: 'none', note: `no age reaches ${Math.round(result.threshold * 100)}% success` }
    const years = (m: MonteCarloMode): number | undefined => { const a = sims.earliest[m].result?.age; return a == null ? undefined : a - (I.p1Age || 0) }
    return { text: String(result.age), state: 'done', said: String(result.age), trace: traced(mode, 'earliestFire', years) }
  }
  const dollars = (id: AnyTraceId, value: number, tone?: FundedTone): Reading[] => {
    const text = fmtApprox(value)
    return [{ text, state: 'done', said: text, tone, trace: { id, displayed: value } }]
  }

  return [
    { id: 'success', label: PLAN_SUCCESS_RATE, readings: perMode(rate) },
    // Both of the usual pair look ahead to person 1's retirement, so they stop applying the day it is past.
    ...(p1HasRetired(I) ? [
      { id: 'drawNow' as const, label: DRAW_THIS_YEAR, readings: dollars('drawNow', $.drawNow) },
      { id: 'atEnd' as const, label: PORTFOLIO_AT_END, readings: dollars('portfolioAtEnd', $.atEnd, $.atEnd > 0 ? undefined : 'red') },
    ] : [
      { id: 'retireAge' as const, label: 'Can retire at', readings: perMode(age) },
      { id: 'atRetirement' as const, label: 'Portfolio at retirement', readings: dollars('portfolioAtRetirement', $.atRetirement) },
    ]),
  ]
}

const busy = (f: Figure): boolean => f.readings.some(r => r.state === 'running')
const saidOf = (f: Figure): string => f.readings.map(r => r.said).join(' and ')

function statusOf(now: Figure, before: Figure | undefined, changed: boolean): string {
  const was = before && before.readings.every(r => r.state === 'done') ? saidOf(before) : null
  if (busy(now)) return !changed ? 'calculating' : was ? `updating, was ${was}` : 'updating'
  const note = now.readings.find(r => r.note)
  const why = note && (now.readings.length > 1 && !now.readings.every(r => r.note === note.note) ? `${note.note} on ${note.model} returns` : note.note)
  const same = was !== null && was === saidOf(now)
  const change = was === null || now.readings.some(r => r.state === 'none') ? null : same ? (why ? null : 'no change') : `was ${was}`
  return [why, change].filter(Boolean).join(', ')
}

function useSettled<T>(value: T, ms: number): T {
  const [settled, setSettled] = useState(value)
  useEffect(() => {
    const t = setTimeout(() => setSettled(value), ms)
    return () => clearTimeout(t)
  }, [value, ms])
  return settled
}

/**
 * The plan's three headline results, each beside what it was before the last change. That is always the step Undo takes
 * back next, so after an undo the comparison moves to the change before it, and with nothing left to undo there is none.
 * The dollar figures follow the plan at once. A simulated one reads "…" until this plan's own run is in: the earlier
 * plan's figure is only ever shown as "was".
 */
export function useHeadlineResults(I: FireInputs): { headlines: Headline[]; settled: boolean } {
  const [model] = useReturnModel()
  const modes = modesFor(model)
  const sims = usePlanSims(I, modes, useSettled(I, RESULTS_WAIT_MS) === I)
  const now$ = useMemo(() => dollarsOf(I), [I])
  const figures = readFigures(I, now$, sims, model)
  const waiting = figures.some(busy)

  const previous = useInputsStore(s => s.lastChange?.previous)
  const before = useMemo(() => {
    const B = previous && withDerivedTaxRates(previous)
    return B && missingBasics(B).length === 0 ? { I: B, $: dollarsOf(B) } : null
  }, [previous])
  // The earlier plan was on screen a moment ago, so it is nearly always cached. When it isn't, its run waits its turn.
  const beforeSims = usePlanSims(before?.I ?? I, modes, before !== null && !waiting)
  const beforeFigures = before && readFigures(before.I, before.$, beforeSims, model)

  const headlines = figures.map((f): Headline => ({
    id: f.id, label: f.label, values: f.readings, busy: busy(f),
    status: statusOf(f, beforeFigures?.find(b => b.id === f.id), previous !== undefined),
  }))
  return { headlines, settled: !waiting && !beforeFigures?.some(b => busy(b) && figures.some(f => f.id === b.id)) }
}
