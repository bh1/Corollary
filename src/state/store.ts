import { create } from 'zustand'
import { persist } from 'zustand/middleware'
import { commitOpenDrafts } from '@corollary/ui'
import type { FireInputs, ScenarioMeta, SsDismissed } from '../types/index'
import { DEF, DEFAULTS_VINTAGE, LEGALLY_SOURCED_DEFAULT_KEYS, valuesEqual } from './defaults'
import { calendarYear } from '../utils/calendar'
import { earnsWithNoSelfEmployedPlan } from '../calc/selfEmployed'
import { fraFor, rescaleSSBenefit } from '../calc/ss'
import { STATE_TAX_TABLE_YEAR } from '../constants/stateIncomeTax'
import { dueRuleNotes, migrateFigures, stateLine, type FigureEntry, type FigureValue } from './figureMigration'
import { isStateTaxSnapshot } from './stateTaxSnapshot'
import { checkInputValue } from './sanitize'
import { planText, stampChangedBalances, withBalancesYear } from './balancesYear'
import {
  storage,
  migrateInputs,
  setNoticeHandler,
  stampOf,
  sanitizeLoaded,
  StorageCorruptError,
  StorageUnavailableError,
  SCHEMA_VERSION,
} from './storage'

const STORAGE_KEY = 'corollary_v1'
const DIRTY_KEY = 'corollary_dirty'
const SS_DISMISSED_KEY = 'corollary_ss_dismissed'
const FIGURE_MARKER_KEY = 'corollary_figure_marker'
const SE_PLAN_NOTICE_KEY = 'corollary_se_plan_notice'
// Set while the saved plan could not be read and nothing else stood in for it: the webview copy then holds
// defaults, not the plan, so the next launch must not prefer it over the file.
const NOT_THE_PLAN_KEY = 'corollary_plan_not_loaded'
// The id of the scenario the plan was working from, so the next launch can open it again (`reopenScenario`).
const OPEN_SCENARIO_KEY = 'corollary_open_scenario'

const NO_DISMISSALS: SsDismissed = { p1: false, p2: false }

function readSsDismissed(): SsDismissed {
  try {
    const raw = JSON.parse(localStorage.getItem(SS_DISMISSED_KEY) ?? 'null') as Partial<SsDismissed> | null
    return { p1: raw?.p1 === true, p2: raw?.p2 === true }
  } catch {
    return { ...NO_DISMISSALS }
  }
}

function writeSsDismissed(d: SsDismissed): void {
  try {
    localStorage.setItem(SS_DISMISSED_KEY, JSON.stringify(d))
  } catch {
    // best-effort UI preference
  }
}

function readOpenScenario(): number | null {
  try {
    const id = Number(localStorage.getItem(OPEN_SCENARIO_KEY) ?? NaN)
    return Number.isInteger(id) ? id : null
  } catch {
    return null
  }
}

function writeOpenScenario(id: number | null): void {
  try {
    if (id === null) localStorage.removeItem(OPEN_SCENARIO_KEY)
    else localStorage.setItem(OPEN_SCENARIO_KEY, String(id))
  } catch {
    // best-effort; without it the next launch opens the same plan with no scenario named
  }
}

type SePlanNotice = 'pending' | 'done'

function readSePlanNotice(): SePlanNotice | null {
  try {
    const v = localStorage.getItem(SE_PLAN_NOTICE_KEY)
    return v === 'pending' || v === 'done' ? v : null
  } catch {
    return null
  }
}

function writeSePlanNotice(v: SePlanNotice): void {
  try {
    localStorage.setItem(SE_PLAN_NOTICE_KEY, v)
  } catch {
    // best-effort; a lost marker shows the notice again
  }
}

export interface FigurePending {
  entries: FigureEntry[]
  ruleNotes: string[]
  stateLine: string | null
}

/** What the Dashboard banner shows: the pending changes and the vintage its heading names. */
export interface FigureNotice extends FigurePending {
  vintage: number
}

interface FigureMarker {
  vintage: number
  tableYear: number
  pending: FigurePending | null
  pendingVintage: number | null
}

const FIGURE_KEY_ORDER = LEGALLY_SOURCED_DEFAULT_KEYS as readonly string[]

const isFiniteNumber = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v)

const isFigureValue = (v: unknown): v is FigureValue =>
  isFiniteNumber(v) || (Array.isArray(v) && v.every(isFiniteNumber))

function isFigureEntry(v: unknown): v is FigureEntry {
  const e = v as Partial<FigureEntry> | null
  return typeof e === 'object' && e !== null && typeof e.key === 'string' && FIGURE_KEY_ORDER.includes(e.key) &&
    (e.oldValue === null || isFigureValue(e.oldValue)) && isFigureValue(e.newValue) && typeof e.replacedCustom === 'boolean'
}

function sanitizePending(v: unknown): FigurePending | null {
  const p = v as Partial<FigurePending> | null
  if (typeof p !== 'object' || p === null) return null
  const entries = Array.isArray(p.entries) ? p.entries.filter(isFigureEntry) : []
  const ruleNotes = Array.isArray(p.ruleNotes) ? p.ruleNotes.filter((n): n is string => typeof n === 'string') : []
  const line = typeof p.stateLine === 'string' ? p.stateLine : null
  if (entries.length === 0 && ruleNotes.length === 0 && line === null) return null
  return { entries, ruleNotes, stateLine: line }
}

function readFigureMarker(): FigureMarker | null {
  try {
    const m = JSON.parse(localStorage.getItem(FIGURE_MARKER_KEY) ?? 'null') as Partial<FigureMarker> | null
    if (typeof m !== 'object' || m === null || !isFiniteNumber(m.vintage) || !isFiniteNumber(m.tableYear)) return null
    const { vintage, tableYear, pendingVintage } = m
    const pending = isFiniteNumber(pendingVintage) ? sanitizePending(m.pending) : null
    return { vintage, tableYear, pending, pendingVintage: pending ? pendingVintage! : null }
  } catch {
    return null
  }
}

function writeFigureMarker(m: FigureMarker): void {
  try {
    localStorage.setItem(FIGURE_MARKER_KEY, JSON.stringify(m))
  } catch {
    // best-effort; a lost marker re-runs the migration on the next launch
  }
}

const noticeOf = (m: FigureMarker | null): FigureNotice | null =>
  m?.pending && m.pendingVintage !== null ? { ...m.pending, vintage: m.pendingVintage } : null

// Across launches an entry keeps its earliest old value and takes the latest new one, so a
// user who skipped vintages sees one cumulative change per field.
function mergePending(
  prev: FigurePending | null,
  entries: FigureEntry[],
  ruleNotes: string[],
  line: string | null,
): FigurePending | null {
  const byKey = new Map<string, FigureEntry>((prev?.entries ?? []).map(e => [e.key, e]))
  for (const e of entries) {
    const earliest = byKey.get(e.key)
    byKey.set(e.key, earliest ? { ...earliest, newValue: e.newValue, replacedCustom: earliest.replacedCustom || e.replacedCustom } : e)
  }
  const merged = [...byKey.values()]
    .filter(e => !valuesEqual(e.oldValue, e.newValue))
    .sort((a, b) => FIGURE_KEY_ORDER.indexOf(a.key) - FIGURE_KEY_ORDER.indexOf(b.key))
  const notes = [...(prev?.ruleNotes ?? [])]
  for (const n of ruleNotes) if (!notes.includes(n)) notes.push(n)
  const nextLine = line ?? prev?.stateLine ?? null
  if (merged.length === 0 && notes.length === 0 && nextLine === null) return null
  return { entries: merged, ruleNotes: notes, stateLine: nextLine }
}

export function deriveAges(data: FireInputs): FireInputs {
  const cy = calendarYear()
  let { p1BirthYear = 0, p2BirthYear = 0 } = data
  if (!p1BirthYear && data.p1Age) p1BirthYear = cy - data.p1Age
  if (!p2BirthYear && data.p2Age) p2BirthYear = cy - data.p2Age
  return {
    ...data,
    currentYear: cy,
    p1BirthYear,
    p2BirthYear,
    p1Age: p1BirthYear ? cy - p1BirthYear : (data.p1Age || 0),
    p2Age: p2BirthYear ? cy - p2BirthYear : (data.p2Age || 0),
  }
}

export interface LastChange {
  /** Counts up with every new step, so a message can offer to undo the change it names and no other. */
  id: number
  key: keyof FireInputs
  previous: FireInputs
  at: number
  /** Several settings applied together (a Plan Optimizer suggestion, a section reset): shown in place of the field and
   *  its values, and no later edit joins it. */
  summary?: string
  /** Set when the whole plan was replaced (import, sample, scenario load, reset): what Undo puts back beside the inputs. */
  replaced?: PlanContext
}

/** A step taken back, with what Redo needs to make it again. */
export interface UndoneChange {
  change: LastChange
  inputs: FireInputs
  /** For a replaced plan: what belonged to the replacement when it was taken back. */
  context?: PlanContext
}

/** How many steps Undo goes back. Kept in memory only. */
export const UNDO_STEPS = 20

/** What belongs to the plan on screen but is not one of its inputs. */
interface PlanContext {
  ssDismissed: SsDismissed
  activeScenario: ScenarioMeta | null
  scenarioBaseline: string | null
}

/** Edits this close together are one action (the partner switch also sets the filing status). */
const SAME_ACTION_MS = 50
/** Edits to one field join while they keep coming; after a pause the next one is a new step. */
const SAME_FIELD_MS = 2_000

let changeCount = 0
const nextChangeId = (): number => (changeCount += 1)

/** A step that undo or redo brought back is finished: `at: 0` keeps the next edit from joining it. */
const finished = (change: LastChange | undefined): LastChange | null => (change ? { ...change, at: 0 } : null)

const contextOf = (s: PlanContext): PlanContext => ({ ssDismissed: s.ssDismissed, activeScenario: s.activeScenario, scenarioBaseline: s.scenarioBaseline })

/** Retyping the same number is not a change, so it takes no step and leaves Redo alone. */
const samePlan = (a: FireInputs, b: FireInputs): boolean =>
  [...new Set([...Object.keys(a), ...Object.keys(b)] as (keyof FireInputs)[])].every(k => {
    const x = a[k], y = b[k]
    return Object.is(x, y) || (typeof x === 'object' && typeof y === 'object' && JSON.stringify(x) === JSON.stringify(y))
  })

const joinsLast = (last: LastChange, key: keyof FireInputs, at: number, current: unknown, value: unknown): boolean => {
  if (last.summary) return false
  if (at - last.at < SAME_ACTION_MS) return true
  // Adding or removing a list entry is always its own step, so Undo never takes back more than that entry.
  if (Array.isArray(value) && Array.isArray(current) && value.length !== current.length) return false
  return last.key === key && at - last.at < SAME_FIELD_MS
}

/** "No Social Security benefit" describes a person, so it carries over only to a plan with the same person in it. */
const keepDismissals = (d: SsDismissed, from: FireInputs, to: FireInputs): SsDismissed => ({
  p1: d.p1 && from.p1BirthYear > 0 && from.p1BirthYear === to.p1BirthYear,
  p2: d.p2 && from.p2BirthYear > 0 && from.p2BirthYear === to.p2BirthYear,
})

interface ClaimAndBenefit { age: number; benefit: number }
/** The claiming age and benefit a person's rescaled benefit was worked out from, and the pair that was written. While the
 *  plan still holds that pair, the next claiming age is worked out from `from` too, so trying ages never adds up rounding
 *  and going back to the first age gives the first benefit back exactly. */
type ClaimBasis = Partial<Record<'p1' | 'p2', { from: ClaimAndBenefit; wrote: ClaimAndBenefit }>>

/** The stored benefit is the one paid at the claiming age, so an edited age moves the benefit with it. Only typed edits
 *  come here: imports, scenarios, presets and the Plan Optimizer set both values themselves. */
function withRescaledBenefit(inputs: FireInputs, who: 'p1' | 'p2', age: number, basis: ClaimBasis): { inputs: FireInputs; basis: ClaimBasis } {
  const now: ClaimAndBenefit = { age: inputs[`${who}SSAge`], benefit: inputs[`${who}SS`] }
  const kept = basis[who]
  // A basis with no age (the first age typed after a benefit) has nothing to rescale from.
  const from = kept && kept.from.age > 0 && kept.wrote.age === now.age && kept.wrote.benefit === now.benefit ? kept.from : now
  const benefit = age > 0 ? rescaleSSBenefit(from.benefit, from.age, age, fraFor(inputs, who)) : now.benefit
  return {
    inputs: { ...inputs, [`${who}SSAge`]: age, [`${who}SS`]: benefit },
    basis: { ...basis, [who]: { from, wrote: { age, benefit } } },
  }
}

interface InputsStore {
  inputs: FireInputs
  ssClaimBasis: ClaimBasis
  ready: boolean
  setReady: (ready: boolean) => void
  firstRun: boolean
  setFirstRun: (firstRun: boolean) => void
  saveError: string | null
  storageNotice: string | null
  setSaveError: (message: string | null) => void
  setStorageNotice: (message: string | null) => void
  update: <K extends keyof FireInputs>(key: K, value: FireInputs[K]) => void
  /** Sets several inputs as one undoable change described by `summary`. */
  applyMany: (values: Partial<FireInputs>, summary: string) => void
  setInputs: (inputs: FireInputs) => void
  /** The scenario the inputs came from, and the inputs as it last saved or loaded them (`planText`). */
  activeScenario: ScenarioMeta | null
  scenarioBaseline: string | null
  /** Replaces the whole plan as one undoable step. Callers go through `replacePlan.ts`, which keeps a copy first. */
  replaceAll: (inputs: FireInputs, summary: string, scenario?: ScenarioMeta | null) => void
  reset: () => void
  loadPreset: (preset: Partial<FireInputs>) => void
  /** The step Undo takes back next: the inputs from before it and the key it touched. */
  lastChange: LastChange | null
  /** The steps below `lastChange`, oldest first, and the steps taken back since the last edit, latest last. */
  earlierChanges: LastChange[]
  undoneChanges: UndoneChange[]
  undoLastChange: () => void
  redoChange: () => void
  /** A scenario was saved over or renamed (`next`), or deleted (null): the plan on screen and every step in the history
   *  that names it follow, so Undo never brings back a scenario that is gone. */
  scenarioChanged: (id: number, next: { meta: ScenarioMeta; baseline?: string } | null) => void
  ssDismissed: SsDismissed
  setSsDismissed: (person: keyof SsDismissed, dismissed: boolean) => void
  figureNotice: FigureNotice | null
  dismissFigureNotice: () => void
  /** A saved plan had self-employment earnings and no plan entered when contributions stopped being assumed for it. */
  sePlanNotice: boolean
  dismissSePlanNotice: () => void
}

const pushed = (s: Pick<InputsStore, 'lastChange' | 'earlierChanges'>, change: LastChange): Pick<InputsStore, 'lastChange' | 'earlierChanges' | 'undoneChanges'> => ({
  lastChange: change,
  earlierChanges: s.lastChange ? [...s.earlierChanges, s.lastChange].slice(1 - UNDO_STEPS) : [],
  undoneChanges: [],
})

// persist keeps a webview-localStorage copy for instant hydration on
// launch; active.json (loaded in bootstrapInputs) is the source of truth
export const useInputsStore = create<InputsStore>()(
  persist(
    (set, get) => ({
      inputs: deriveAges({ ...DEF }),
      ssClaimBasis: {},
      ready: false,
      setReady: (ready) => set({ ready }),
      firstRun: false,
      setFirstRun: (firstRun) => set({ firstRun }),
      saveError: null,
      storageNotice: null,
      setSaveError: (saveError) => set({ saveError }),
      setStorageNotice: (storageNotice) => set({ storageNotice }),
      // A typed number is held to the range a load would accept, so the field shows what will persist;
      // an implausible birth year is refused and the previous value stays.
      update: (key, value) =>
        set((s) => {
          let next: FireInputs
          let ssClaimBasis = s.ssClaimBasis
          if (typeof value !== 'number') next = deriveAges({ ...s.inputs, [key]: value })
          else {
            const check = checkInputValue(key, value)
            if (check.outcome === 'rejected') return s
            const edited: FireInputs = { ...s.inputs, [key]: check.value }
            // deriveAges would rebuild a cleared birth year from the age left behind.
            if (check.value === 0 && key === 'p1BirthYear') edited.p1Age = 0
            if (check.value === 0 && key === 'p2BirthYear') edited.p2Age = 0
            next = deriveAges(edited)
            if (key === 'p1SSAge' || key === 'p2SSAge') {
              const moved = withRescaledBenefit(deriveAges(s.inputs), key === 'p1SSAge' ? 'p1' : 'p2', check.value, ssClaimBasis)
              next = moved.inputs
              ssClaimBasis = moved.basis
            }
          }
          next = stampChangedBalances(s.inputs, next)
          if (samePlan(s.inputs, next)) return s
          // Repeated edits to one field, or several set in one action, undo together.
          const at = Date.now()
          const last = s.lastChange
          if (last === null || !joinsLast(last, key, at, s.inputs[key], value)) {
            return { inputs: next, ssClaimBasis, ...pushed(s, { id: nextChangeId(), key, previous: s.inputs, at }) }
          }
          // Typed back to where it started: there is nothing left to undo.
          if (samePlan(last.previous, next)) {
            return { inputs: next, ssClaimBasis, lastChange: finished(s.earlierChanges[s.earlierChanges.length - 1]), earlierChanges: s.earlierChanges.slice(0, -1), undoneChanges: [] }
          }
          return { inputs: next, ssClaimBasis, lastChange: { ...last, at }, undoneChanges: [] }
        }),
      applyMany: (values, summary) =>
        set((s) => {
          const keys = Object.keys(values) as (keyof FireInputs)[]
          if (keys.length === 0) return s
          const next: Record<string, unknown> = { ...s.inputs }
          for (const key of keys) {
            const value = values[key]
            if (typeof value !== 'number') { next[key] = value; continue }
            const check = checkInputValue(key, value)
            if (check.outcome !== 'rejected') next[key] = check.value
          }
          if (next.p1BirthYear === 0 && 'p1BirthYear' in values) next.p1Age = 0
          if (next.p2BirthYear === 0 && 'p2BirthYear' in values) next.p2Age = 0
          let inputs = stampChangedBalances(s.inputs, deriveAges(next as unknown as FireInputs))
          if (values.balancesYear !== undefined) inputs = { ...inputs, balancesYear: next.balancesYear as number }
          if (samePlan(s.inputs, inputs)) return s
          return { inputs, ...pushed(s, { id: nextChangeId(), key: keys[0]!, previous: s.inputs, at: Date.now(), summary }) }
        }),
      lastChange: null,
      earlierChanges: [],
      undoneChanges: [],
      undoLastChange: () =>
        set((s) => {
          const change = s.lastChange
          if (!change) return s
          if (change.replaced) writeSsDismissed(change.replaced.ssDismissed)
          return {
            inputs: change.previous,
            ...change.replaced,
            lastChange: finished(s.earlierChanges[s.earlierChanges.length - 1]),
            earlierChanges: s.earlierChanges.slice(0, -1),
            undoneChanges: [...s.undoneChanges, { change, inputs: s.inputs, ...(change.replaced ? { context: contextOf(s) } : {}) }],
          }
        }),
      redoChange: () =>
        set((s) => {
          const undone = s.undoneChanges[s.undoneChanges.length - 1]
          if (!undone) return s
          const { change, inputs, context } = undone
          if (context) writeSsDismissed(context.ssDismissed)
          return {
            inputs,
            ...context,
            lastChange: finished({ ...change, ...(context ? { replaced: contextOf(s) } : {}) }),
            earlierChanges: s.lastChange ? [...s.earlierChanges, s.lastChange] : [],
            undoneChanges: s.undoneChanges.slice(0, -1),
          }
        }),
      scenarioChanged: (id, next) =>
        set((s) => {
          const follow = <C extends PlanContext>(c: C): C => (c.activeScenario?.id !== id ? c : {
            ...c, activeScenario: next && { ...c.activeScenario, ...next.meta }, ...(next?.baseline !== undefined ? { scenarioBaseline: next.baseline } : {}),
          })
          const step = (c: LastChange): LastChange => (c.replaced ? { ...c, replaced: follow(c.replaced) } : c)
          const { activeScenario, scenarioBaseline } = follow(contextOf(s))
          return {
            activeScenario,
            scenarioBaseline,
            lastChange: s.lastChange && step(s.lastChange),
            earlierChanges: s.earlierChanges.map(step),
            undoneChanges: s.undoneChanges.map(u => ({ ...u, change: step(u.change), ...(u.context ? { context: follow(u.context) } : {}) })),
          }
        }),
      setInputs: (inputs) => set({ inputs, lastChange: null, earlierChanges: [], undoneChanges: [] }),
      activeScenario: null,
      scenarioBaseline: null,
      replaceAll: (replacement, summary, scenario = null) =>
        set((s) => {
          const inputs = withBalancesYear(replacement)
          const ssDismissed = keepDismissals(s.ssDismissed, s.inputs, inputs)
          writeSsDismissed(ssDismissed)
          return {
            inputs,
            ssDismissed,
            activeScenario: scenario,
            scenarioBaseline: scenario ? planText(inputs) : null,
            ...pushed(s, { id: nextChangeId(), key: 'p1Name', previous: s.inputs, at: Date.now(), summary, replaced: contextOf(s) }),
          }
        }),
      reset: () => get().replaceAll(deriveAges({ ...DEF }), 'All inputs reset to defaults'),
      loadPreset: (preset) => get().replaceAll(deriveAges({ ...DEF, ...preset }), 'Sample plan loaded'),
      ssDismissed: readSsDismissed(),
      setSsDismissed: (person, dismissed) =>
        set((s) => {
          const ssDismissed = { ...s.ssDismissed, [person]: dismissed }
          writeSsDismissed(ssDismissed)
          return { ssDismissed }
        }),
      // Read here, not in a component effect: loading it in an effect trips react-hooks/set-state-in-effect.
      figureNotice: noticeOf(readFigureMarker()),
      dismissFigureNotice: () => {
        const marker = readFigureMarker()
        if (marker) writeFigureMarker({ ...marker, pending: null, pendingVintage: null })
        set({ figureNotice: null })
      },
      sePlanNotice: readSePlanNotice() === 'pending',
      dismissSePlanNotice: () => {
        writeSePlanNotice('done')
        set({ sePlanNotice: false })
      },
    }),
    {
      name: STORAGE_KEY,
      // The hydration copy can predate a schema change, so it migrates like a saved file.
      version: SCHEMA_VERSION,
      partialize: (s) => ({ inputs: s.inputs }),
      migrate: (persisted) => {
        const p = persisted as { inputs?: FireInputs } | null
        return p?.inputs ? { inputs: migrateInputs(p.inputs) } : (p ?? {})
      },
      // `migrate` only runs when the stored version differs, so a same-version copy must be checked here.
      merge: (persisted, current) => {
        const stored = (persisted as { inputs?: unknown } | undefined)?.inputs
        if (typeof stored !== 'object' || stored === null || Array.isArray(stored)) return current
        const clean = sanitizeLoaded(stored as FireInputs).inputs
        // An older build's copy can lack fields; DEF fills them, but an absent stamp stays absent so the migration still runs.
        return { ...current, inputs: { ...DEF, ...clean, lastAnnualUpdateYear: clean.lastAnnualUpdateYear } }
      },
    }
  )
)

export interface HistoryEvent {
  how: 'new' | 'undo' | 'redo'
  change: LastChange
  /** The inputs with the change in place. */
  after: FireInputs
}

type History = Pick<InputsStore, 'inputs' | 'lastChange' | 'undoneChanges'>

/** What just happened to the history between two states of the store, or null when no step was added, taken back or redone. */
export function historyEvent(s: History, prev: History): HistoryEvent | null {
  const undone = s.undoneChanges[s.undoneChanges.length - 1]
  if (undone && s.undoneChanges.length > prev.undoneChanges.length) return { how: 'undo', change: undone.change, after: undone.inputs }
  const change = s.lastChange
  if (!change || change.id === prev.lastChange?.id) return null
  if (change.id === prev.undoneChanges[prev.undoneChanges.length - 1]?.change.id) return { how: 'redo', change, after: s.inputs }
  return change.id > (prev.lastChange?.id ?? 0) ? { how: 'new', change, after: s.inputs } : null
}

// A later notice is added to an earlier one, not swapped for it: two files can each report in one launch.
setNoticeHandler((message) => {
  const { storageNotice, setStorageNotice } = useInputsStore.getState()
  if (storageNotice?.includes(message)) return
  setStorageNotice(storageNotice ? `${storageNotice} ${message}` : message)
})

// The dirty marker is how an edit survives Cmd+Q, a crash or a force-kill inside the 500 ms
// debounce: persist writes the localStorage copy synchronously, the marker says the file
// is behind it. It is cleared only by a successful write with no newer edit queued.
const markerWrite = (fn: () => void): void => {
  try {
    fn()
  } catch {
    // localStorage can be absent or blocked; the file write still happens.
  }
}
const setDirty = (): void => markerWrite(() => localStorage.setItem(DIRTY_KEY, '1'))
const clearDirty = (): void => markerWrite(() => localStorage.removeItem(DIRTY_KEY))
const isDirty = (): boolean => {
  try {
    return localStorage.getItem(DIRTY_KEY) !== null
  } catch {
    return false
  }
}
// persist.hasHydrated() is true even when nothing was stored, so test the key itself.
const hasLocalCopy = (): boolean => {
  try {
    return localStorage.getItem(STORAGE_KEY) !== null && localStorage.getItem(NOT_THE_PLAN_KEY) === null
  } catch {
    return false
  }
}

let editVersion = 0
let applyingBootstrap = false
let erased = false

// Debounced save of active inputs to disk
let syncTimer: ReturnType<typeof setTimeout> | null = null

useInputsStore.subscribe((state, prev) => {
  if (applyingBootstrap || erased) return
  if (state.activeScenario?.id !== prev.activeScenario?.id) writeOpenScenario(state.activeScenario?.id ?? null)
  const edited = state.inputs !== prev.inputs
  if (edited) {
    editVersion++
    setDirty()
  }
  if (!state.ready || !(edited || !prev.ready)) return
  if (syncTimer) clearTimeout(syncTimer)
  syncTimer = setTimeout(() => {
    syncTimer = null
    void saveNow()
  }, 500)
})

function saveNow(): Promise<void> {
  const version = editVersion
  return storage.saveActive(useInputsStore.getState().inputs).then(
    () => {
      if (editVersion === version) clearDirty()
      useInputsStore.getState().setSaveError(null)
    },
    (e) => {
      useInputsStore.getState().setSaveError(e instanceof Error ? e.message : String(e))
    },
  )
}

/** Writes an edit that is still waiting out its 500 ms debounce now. Called when the window is
 *  hidden or closing, so a quit between an edit and its save leaves less to the localStorage copy. */
export function flushPendingSave(): Promise<void> {
  if (!syncTimer) return Promise.resolve()
  clearTimeout(syncTimer)
  syncTimer = null
  return saveNow()
}

/** "Delete all my data": every file, then the webview's own copy of the plan, the app's preferences and cached results.
 *  The caller reloads straight after. If a file can't be deleted, the webview's copy stays and the rejection names the file. */
export async function eraseAllData(): Promise<void> {
  if (syncTimer) clearTimeout(syncTimer)
  syncTimer = null
  // Set first, so nothing saves behind the deletion.
  erased = true
  try {
    await storage.eraseAll()
  } catch (e) {
    erased = false
    throw e
  }
  // Clearing before the reload: anything written to the store from here on would put the copy back.
  useInputsStore.persist.setOptions({ storage: { getItem: () => null, setItem: () => {}, removeItem: () => {} } })
  localStorage.clear()
}

// A figure still being typed counts as entered, as it would on leaving the field: confirm it before saving.
const saveBeforeLeaving = (): void => {
  commitOpenDrafts()
  void flushPendingSave()
}

if (typeof document !== 'undefined' && typeof window !== 'undefined') {
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'hidden') saveBeforeLeaving()
  })
  window.addEventListener('pagehide', saveBeforeLeaving)
  window.addEventListener('beforeunload', saveBeforeLeaving)
}

// The stored stamp is kept through the merge over DEF (an absent one stays absent) so the
// closing step can see it; DEF's would pass a plan with no stamp off as current.
function applyInputs(inputs: FireInputs): void {
  applyingBootstrap = true
  try {
    const clean = sanitizeLoaded(inputs).inputs
    const loaded = deriveAges({ ...DEF, ...clean, lastAnnualUpdateYear: clean.lastAnnualUpdateYear })
    // The file's own `currentYear` is when the plan was last open, so balances with no year are from then at the latest.
    useInputsStore.getState().setInputs(withBalancesYear(loaded, clean.currentYear))
  } finally {
    applyingBootstrap = false
  }
}

// Whichever inputs won get their legally sourced figures migrated and are re-derived once
// before ready (persist hydration and the kept-local-copy branch skip deriveAges). Not counted
// as an edit; save-on-ready writes them. The figure marker is written now, the file 500 ms
// later, which is why the plan's own stamp also gates the migration.
function finalizeBootstrapInputs(firstRun: boolean): void {
  applyingBootstrap = true
  try {
    const { inputs, setInputs } = useInputsStore.getState()
    if (firstRun) {
      setInputs(deriveAges(inputs))
      writeFigureMarker({ vintage: DEFAULTS_VINTAGE, tableYear: STATE_TAX_TABLE_YEAR, pending: null, pendingVintage: null })
      writeSePlanNotice('done')
      useInputsStore.setState({ figureNotice: null, sePlanNotice: false })
      return
    }
    if (readSePlanNotice() === null) {
      const relied = earnsWithNoSelfEmployedPlan('p1', inputs) || earnsWithNoSelfEmployedPlan('p2', inputs)
      writeSePlanNotice(relied ? 'pending' : 'done')
      useInputsStore.setState({ sePlanNotice: relied })
    }
    const marker = readFigureMarker()
    const stamp = stampOf(inputs.lastAnnualUpdateYear)
    // A missing marker (a reset webview profile, a restored app-data folder) falls back to the plan's
    // own stamp: a plan already stamped current has been migrated and keeps its customised figures.
    const figures = (marker ? marker.vintage < DEFAULTS_VINTAGE : false) || stamp < DEFAULTS_VINTAGE
    const baselineVintage = marker ? Math.min(marker.vintage, stamp) : stamp
    const before = inputs.stateTaxSelection
    const previousTableYear = marker ? marker.tableYear : isStateTaxSnapshot(before) ? before.tableYear : null
    const { inputs: migrated, entries } = migrateFigures(inputs, { figures, baselineVintage })
    setInputs(withBalancesYear(deriveAges(migrated), inputs.currentYear))
    const pending = mergePending(
      marker?.pending ?? null,
      entries,
      dueRuleNotes(marker ? marker.vintage : stamp, DEFAULTS_VINTAGE),
      stateLine(before, previousTableYear),
    )
    const next: FigureMarker = {
      vintage: DEFAULTS_VINTAGE,
      tableYear: STATE_TAX_TABLE_YEAR,
      pending,
      pendingVintage: pending ? DEFAULTS_VINTAGE : null,
    }
    writeFigureMarker(next)
    useInputsStore.setState({ figureNotice: noticeOf(next) })
  } finally {
    applyingBootstrap = false
  }
}

// The two files are stamped separately, and the balances' year is not a difference between plans.
const comparable = (inputs: FireInputs): FireInputs =>
  ({ ...inputs, balancesYear: undefined, schemaVersion: undefined }) as unknown as FireInputs

/** Opens the last session's scenario again if the plan still matches what is saved in it. The saved scenario decides, not a
 *  remembered "edited" flag, so a crash or a changed file can't put a scenario's name on a different plan. */
async function reopenScenario(): Promise<void> {
  const id = readOpenScenario()
  if (id === null) return
  const { inputs } = useInputsStore.getState()
  try {
    const meta = (await storage.listScenarios()).find((s) => s.id === id)
    const saved = meta ? await storage.loadScenario(id) : null
    const now = useInputsStore.getState()
    if (now.activeScenario) return
    if (meta && saved && now.inputs === inputs && samePlan(comparable(inputs), comparable(deriveAges({ ...DEF, ...saved })))) {
      useInputsStore.setState({ activeScenario: meta, scenarioBaseline: planText(inputs) })
    } else writeOpenScenario(null)
  } catch {
    // The scenarios file couldn't be read this time; the id stays for the next launch.
  }
}

// Bootstrap: load active state from disk on first use; merge over defaults.
//   file ok, no marker       → the file (source of truth)
//   file ok, marker + local  → the file is behind: keep the localStorage copy, saved on ready
//   file missing             → the localStorage copy if any, else defaults (first run: firstRun set)
//   file corrupt             → localStorage copy → .bak payload → defaults, with a notice
//   file unreadable          → keep what persist hydrated, don't seed, with a notice
// An edit made while the file was loading is newer than either, so it also wins.
let bootstrapped = false

export async function bootstrapInputs(): Promise<void> {
  if (bootstrapped) return
  bootstrapped = true
  const { setReady, setStorageNotice, setFirstRun } = useInputsStore.getState()
  const dirty = isDirty()
  const hasLocal = hasLocalCopy()
  const versionBefore = editVersion
  let planLoaded = true
  try {
    const data = await storage.loadActive()
    markerWrite(() => localStorage.removeItem(NOT_THE_PLAN_KEY))
    const editedDuringLoad = editVersion !== versionBefore
    if (!data) {
      if (!hasLocal && !editedDuringLoad) setFirstRun(true)
      await storage.saveActive(useInputsStore.getState().inputs).catch(() => {})
    } else if (!((dirty && hasLocal) || editedDuringLoad)) {
      applyInputs(data)
    }
  } catch (e) {
    planLoaded = e instanceof StorageCorruptError
    if (e instanceof StorageCorruptError) {
      const editedDuringLoad = editVersion !== versionBefore
      if (hasLocal || editedDuringLoad) {
        setStorageNotice(
          'Your saved plan file was unreadable. It was kept in the app-data folder, and your last session’s plan was restored from this app’s own copy.',
        )
      } else if (e.recovered) {
        applyInputs(migrateInputs(e.recovered as FireInputs))
        setStorageNotice(
          'Your saved plan file was unreadable. It was kept in the app-data folder, and the plan was restored from the previous session’s backup.',
        )
      } else {
        setStorageNotice(
          'Your saved plan file was unreadable and no backup was found, so defaults are loaded. The unreadable file was kept in the app-data folder.',
        )
      }
    } else if (e instanceof StorageUnavailableError) {
      if (!hasLocal) {
        markerWrite(() => localStorage.setItem(NOT_THE_PLAN_KEY, '1'))
        clearDirty()
      }
      setStorageNotice(`Your saved plan couldn’t be read (${e.message}). Changes won’t be saved to disk until the app is restarted.`)
    }
  } finally {
    if (planLoaded) finalizeBootstrapInputs(useInputsStore.getState().firstRun)
    setReady(true)
  }
  if (planLoaded) await reopenScenario()
}
