// Pure helpers for history.json (check-ins and their baselines): the empty value, the sanitizer every
// read and import goes through, and the transitions. storage.ts owns the file; nothing here touches it.
import type { Baseline, CheckIn, CheckInBalances, CheckInHistory, CheckInResults, FireInputs, MonteCarloMode } from '../types/index'
import { singleModeFor, type ReturnModel } from './returnModel'
import { ALL_ACCOUNT_KINDS, balanceFieldKey } from '../calc/accounts'
import { MAX_LABEL_CHARS } from '../constants/financial'

export const HISTORY_SCHEMA_VERSION = 1
export const MAX_CHECK_INS = 1000
export const MAX_BASELINES = 100
const MAX_SERIES = 200
const MAX_ID = 64
const MAX_AGE = 120

/** The plan's balance fields a check-in may record: every account kind with a balance field, for both people. */
export const CHECK_IN_BALANCE_KEYS: readonly (keyof FireInputs)[] = Object.freeze(
  (['p1', 'p2'] as const).flatMap(p => ALL_ACCOUNT_KINDS.map(k => balanceFieldKey(k, p)).filter((k): k is keyof FireInputs => k !== null)),
)
const BALANCE_KEY_SET: ReadonlySet<string> = new Set(CHECK_IN_BALANCE_KEYS)

/** Where a link to the check-ins lands: the card's id on Net Worth. */
export const CHECK_INS_TARGET = 'check-ins'

export const emptyHistory = (): CheckInHistory => ({ historySchemaVersion: HISTORY_SCHEMA_VERSION, planId: null, baselines: [], checkIns: [] })

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v)
const finite = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v)
const isId = (v: unknown): v is string => typeof v === 'string' && v.length > 0 && v.length <= MAX_ID
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/

/** A real calendar date in YYYY-MM-DD form (2027-02-30 is not). */
export function isIsoDate(v: unknown): v is string {
  if (typeof v !== 'string' || !DATE_RE.test(v)) return false
  const d = new Date(`${v}T00:00:00Z`)
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === v
}

function cleanBalances(raw: unknown): { balances: CheckInBalances; changed: boolean } {
  const balances: CheckInBalances = {}
  let changed = !isObj(raw)
  if (isObj(raw)) {
    for (const [k, v] of Object.entries(raw)) {
      if (!BALANCE_KEY_SET.has(k) || !finite(v)) { changed = true; continue }
      if (v < 0) changed = true
      balances[k as keyof FireInputs] = Math.max(0, v)
    }
  }
  return { balances, changed }
}

const isVersion = (v: unknown): v is string => typeof v === 'string' && /^\d+\.\d+\.\d+[\w.+-]{0,20}$/.test(v)

function cleanResults(raw: unknown): { results: CheckInResults | null; changed: boolean } {
  if (!isObj(raw) || !finite(raw.year)) return { results: null, changed: true }
  const { year, successRate, earliestAge, portfolioAtRetirement, appVersion } = raw
  const out: CheckInResults = { year }
  if (finite(successRate) && successRate >= 0 && successRate <= 1) out.successRate = successRate
  if (earliestAge === null || (finite(earliestAge) && earliestAge >= 0 && earliestAge <= MAX_AGE)) out.earliestAge = earliestAge
  if (finite(portfolioAtRetirement) && portfolioAtRetirement >= 0) out.portfolioAtRetirement = portfolioAtRetirement
  if (isVersion(appVersion)) out.appVersion = appVersion
  const kept = (['successRate', 'earliestAge', 'portfolioAtRetirement'] as const).filter(k => out[k] !== undefined).length
  const given = [successRate, earliestAge, portfolioAtRetirement].filter(v => v !== undefined).length
  return { results: kept > 0 ? out : null, changed: kept !== given || kept === 0 }
}

function cleanCheckIn(raw: unknown): { value: CheckIn | null; changed: boolean } {
  if (!isObj(raw) || !isId(raw.id) || !isIsoDate(raw.date)) return { value: null, changed: true }
  const { balances, changed } = cleanBalances(raw.balances)
  const out: CheckIn = { id: raw.id, date: raw.date, balances }
  let c = changed
  if (raw.planBalances !== undefined) {
    const plan = cleanBalances(raw.planBalances)
    if (isObj(raw.planBalances)) out.planBalances = plan.balances
    if (plan.changed) c = true
  }
  if (raw.spendLastYear !== undefined) {
    if (finite(raw.spendLastYear) && raw.spendLastYear >= 0) out.spendLastYear = raw.spendLastYear
    else c = true
  }
  if (raw.inflationSinceBaseline !== undefined) {
    // A cumulative fraction: −50% … +500% covers any plausible stretch of years.
    if (finite(raw.inflationSinceBaseline) && raw.inflationSinceBaseline > -0.5 && raw.inflationSinceBaseline < 5) out.inflationSinceBaseline = raw.inflationSinceBaseline
    else c = true
  }
  if (raw.inflationBaselineId !== undefined) {
    if (isId(raw.inflationBaselineId) && out.inflationSinceBaseline !== undefined) out.inflationBaselineId = raw.inflationBaselineId
    else c = true
  }
  if (raw.note !== undefined) {
    if (typeof raw.note === 'string') {
      out.note = raw.note.slice(0, MAX_LABEL_CHARS)
      if (out.note !== raw.note) c = true
    } else c = true
  }
  if (raw.results !== undefined) {
    const r = cleanResults(raw.results)
    if (r.results) out.results = r.results
    if (r.changed) c = true
  }
  return { value: out, changed: c }
}

function cleanSeries<T>(raw: unknown, keys: readonly string[]): { value: T[]; changed: boolean } {
  if (!Array.isArray(raw)) return { value: [], changed: true }
  const out: T[] = []
  let changed = raw.length > MAX_SERIES
  for (const p of raw.slice(0, MAX_SERIES)) {
    if (isObj(p) && keys.every(k => finite(p[k]))) out.push(Object.fromEntries(keys.map(k => [k, p[k]])) as T)
    else changed = true
  }
  return { value: out, changed }
}

function cleanBaseline(raw: unknown): { value: Baseline | null; changed: boolean } {
  if (!isObj(raw) || !isId(raw.id) || !isId(raw.planId) || typeof raw.createdAt !== 'string' || Number.isNaN(Date.parse(raw.createdAt))
    || !finite(raw.baselineYear) || !finite(raw.inflation) || (raw.returnModel !== 'assumed' && raw.returnModel !== 'historical')) {
    return { value: null, changed: true }
  }
  const path = cleanSeries<Baseline['projectedPath'][number]>(raw.projectedPath, ['year', 'combined'])
  const spend = cleanSeries<Baseline['projectedSpend'][number]>(raw.projectedSpend, ['year', 'spend'])
  const bands = cleanSeries<Baseline['mcBands'][number]>(raw.mcBands, ['year', 'p10', 'p50', 'p90'])
  if (path.value.length === 0) return { value: null, changed: true }
  const out: Baseline = {
    id: raw.id, planId: raw.planId, createdAt: raw.createdAt, baselineYear: raw.baselineYear, inflation: raw.inflation,
    projectedPath: path.value, projectedSpend: spend.value, mcBands: bands.value, returnModel: raw.returnModel,
  }
  if (isVersion(raw.appVersion)) out.appVersion = raw.appVersion
  let changed = path.changed || spend.changed || bands.changed
  if (raw.returnModelNote !== undefined) {
    if (typeof raw.returnModelNote === 'string') out.returnModelNote = raw.returnModelNote.slice(0, MAX_LABEL_CHARS)
    else changed = true
  }
  return { value: out, changed }
}

/** Every history read, write and import passes through here. Unusable entries are dropped and counted,
 *  never repaired into something the user didn't enter; `changes` > 0 tells the caller to keep the original. */
export function sanitizeHistory(raw: unknown): { history: CheckInHistory; changes: number } {
  if (!isObj(raw)) return { history: emptyHistory(), changes: raw === undefined ? 0 : 1 }
  let changes = 0
  const checkIns: CheckIn[] = []
  const seen = new Set<string>()
  for (const c of Array.isArray(raw.checkIns) ? raw.checkIns : []) {
    const r = cleanCheckIn(c)
    if (r.changed) changes++
    if (r.value && !seen.has(r.value.id)) { seen.add(r.value.id); checkIns.push(r.value) } else if (r.value) changes++
  }
  const baselines: Baseline[] = []
  for (const b of Array.isArray(raw.baselines) ? raw.baselines : []) {
    const r = cleanBaseline(b)
    if (r.changed) changes++
    if (r.value && !seen.has(r.value.id)) { seen.add(r.value.id); baselines.push(r.value) } else if (r.value) changes++
  }
  if (raw.checkIns !== undefined && !Array.isArray(raw.checkIns)) changes++
  if (raw.baselines !== undefined && !Array.isArray(raw.baselines)) changes++
  checkIns.sort((a, b) => a.date.localeCompare(b.date))
  baselines.sort((a, b) => a.createdAt.localeCompare(b.createdAt))
  if (checkIns.length > MAX_CHECK_INS) { changes++; checkIns.splice(0, checkIns.length - MAX_CHECK_INS) }
  if (baselines.length > MAX_BASELINES) { changes++; baselines.splice(0, baselines.length - MAX_BASELINES) }
  // A figure typed before its baseline was recorded can only be from the one in use at the time: the latest from before the
  // check-in, since one made the same day was made after it. Filling that in is not a repair, so it isn't counted.
  if (baselines.length > 0) {
    for (const c of checkIns) {
      if (c.inflationSinceBaseline === undefined || c.inflationBaselineId !== undefined) continue
      c.inflationBaselineId = (baselines.filter(b => b.createdAt.slice(0, 10) < c.date).pop() ?? baselines[0]!).id
    }
  }
  let planId = isId(raw.planId) ? raw.planId : null
  if (raw.planId !== undefined && raw.planId !== null && planId === null) changes++
  if (planId === null && baselines.length > 0) planId = baselines[0]!.planId
  return { history: { historySchemaVersion: HISTORY_SCHEMA_VERSION, planId, baselines, checkIns }, changes }
}

const newId = (): string => (globalThis.crypto?.randomUUID?.() ?? `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`)

/** Adds a baseline; the first one mints the plan id that every later baseline carries. */
export function addBaseline(h: CheckInHistory, b: Omit<Baseline, 'id' | 'planId'>): { history: CheckInHistory; baseline: Baseline } {
  const planId = h.planId ?? newId()
  const baseline: Baseline = { ...b, id: newId(), planId }
  return { history: { ...h, planId, baselines: [...h.baselines, baseline] }, baseline }
}

/** Adds a check-in, or replaces the one with the same id; kept in date order. */
export function upsertCheckIn(h: CheckInHistory, c: Omit<CheckIn, 'id'> & { id?: string }): { history: CheckInHistory; checkIn: CheckIn } {
  const checkIn: CheckIn = { ...c, id: c.id ?? newId() }
  const rest = h.checkIns.filter(x => x.id !== checkIn.id)
  const checkIns = [...rest, checkIn].sort((a, b) => a.date.localeCompare(b.date))
  return { history: { ...h, checkIns }, checkIn }
}

/** Adds the plan's results to a check-in that has none; one deleted in the meantime stays deleted. */
export function withCheckInResults(h: CheckInHistory, id: string, results: CheckInResults): CheckInHistory {
  return { ...h, checkIns: h.checkIns.map(c => (c.id === id && !c.results ? { ...c, results } : c)) }
}

export function removeCheckIn(h: CheckInHistory, id: string): CheckInHistory {
  return { ...h, checkIns: h.checkIns.filter(x => x.id !== id) }
}

/** The baseline a check-in is measured against: the latest one created on or before its date (the first one when all are later). */
export function baselineFor(h: CheckInHistory, date: string): Baseline | null {
  if (h.baselines.length === 0) return null
  const onOrBefore = h.baselines.filter(b => b.createdAt.slice(0, 10) <= date)
  return onOrBefore[onOrBefore.length - 1] ?? h.baselines[0]!
}

/** A check-in's balances prefilled from the plan: every balance field the plan holds a value in. */
export function balancesFromPlan(inputs: FireInputs): CheckInBalances {
  const p2on = Number(inputs.p2Enabled) !== 0
  const out: CheckInBalances = {}
  for (const k of CHECK_IN_BALANCE_KEYS) {
    if (!p2on && String(k).startsWith('p2')) continue
    const v = inputs[k]
    if (typeof v === 'number' && Number.isFinite(v) && v > 0) out[k] = v
  }
  return out
}

/** Whether the plan's balances were changed after a check-in was saved. They were not while the plan still holds what it
 *  held before (the check-in was left out of it, or undone) or what the check-in recorded. An older check-in doesn't say
 *  what the plan held, so any difference counts as a change: starting from the plan can't undo an edit. */
export function planChangedSince(inputs: FireInputs, c: Pick<CheckIn, 'date' | 'balances' | 'planBalances'>): boolean {
  if (inputs.balancesYear > Number(c.date.slice(0, 4))) return true
  const plan = balancesFromPlan(inputs)
  const p2on = Number(inputs.p2Enabled) !== 0
  const holds = (b: CheckInBalances): boolean =>
    CHECK_IN_BALANCE_KEYS.every(k => (!p2on && String(k).startsWith('p2')) || Math.round(plan[k] ?? 0) === Math.round(b[k] ?? 0))
  if (c.planBalances && holds(c.planBalances)) return false
  // Accounts the check-in left blank keep their plan values when it is applied.
  return !holds({ ...c.planBalances, ...c.balances })
}

/** The Monte Carlo a new baseline's bands run on: the active Returns model; under Both, Assumed, said so. */
export function baselineModelFor(model: ReturnModel): { mode: MonteCarloMode; returnModel: Baseline['returnModel']; returnModelNote?: string } {
  const mode = singleModeFor(model)
  const returnModel = mode === 'historicalBlock' ? 'historical' : 'assumed'
  return model === 'both' ? { mode, returnModel, returnModelNote: 'Returns set to Both: these bands use Assumed returns.' } : { mode, returnModel }
}
