import { DEFAULTS_VINTAGE } from '../state/defaults'
import { calendarYear } from '../utils/calendar'

export type CacheKind = 'mc' | 'earliest' | 'retireAges' | 'spectrum' | 'sensitivity' | 'attribution' | 'optimizer'

// The searches are deterministic (fixed seed), so identical inputs give identical results and a
// hit is exact. Every kind is persisted; the Monte Carlo hook caches its summary without the
// projection rows, which it rebuilds.
const PERSISTED: ReadonlySet<CacheKind> = new Set(['mc', 'earliest', 'retireAges', 'spectrum', 'sensitivity', 'attribution', 'optimizer'])
const STORAGE_KEY = 'corollary_result_cache'
const MAX_PERSISTED = 40

const memory = new Map<string, unknown>()

// A result is only valid for the code that computed it. The build id changes with every build, so
// a rebuild that changes the engine without a version bump cannot serve the old build's answers.
// The calendar year is in the stamp because the engine falls back to the wall clock when
// `currentYear` is unset.
const buildStamp = (): string => `${__APP_VERSION__}.${__BUILD_ID__}/${DEFAULTS_VINTAGE}/${calendarYear()}`

// Dev edits to the engine never reload this module, so a stale result would outlive them.
if (import.meta.hot) import.meta.hot.on('vite:beforeUpdate', () => memory.clear())

// Dev builds keep the in-memory tier (a page reload clears it) but skip the persisted one.
const persistEnabled = (): boolean => !import.meta.env.DEV

// cyrb53: a short non-cryptographic hash, so the key is not the ~10 KB inputs string itself.
function hash(str: string): string {
  let h1 = 0xdeadbeef
  let h2 = 0x41c6ce57
  for (let i = 0; i < str.length; i++) {
    const c = str.charCodeAt(i)
    h1 = Math.imul(h1 ^ c, 2654435761)
    h2 = Math.imul(h2 ^ c, 1597334677)
  }
  h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909)
  h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909)
  return (4294967296 * (2097151 & h2) + (h1 >>> 0)).toString(36)
}

export function cacheKey(kind: CacheKind, inputsKey: string, params = ''): string {
  return `${kind}|${params}|${hash(inputsKey)}`
}

interface PersistedFile {
  stamp: string
  entries: [string, unknown][]
}

function readPersisted(): [string, unknown][] {
  try {
    const raw = JSON.parse(localStorage.getItem(STORAGE_KEY) ?? 'null') as Partial<PersistedFile> | null
    if (raw?.stamp !== buildStamp() || !Array.isArray(raw.entries)) return []
    return raw.entries
  } catch {
    return []
  }
}

/** `undefined` is a miss; `null` is a cached "no result". */
export function getCached<T>(kind: CacheKind, key: string): T | undefined {
  if (memory.has(key)) return memory.get(key) as T
  if (!PERSISTED.has(kind) || !persistEnabled()) return undefined
  const hit = readPersisted().find(([k]) => k === key)
  if (!hit) return undefined
  memory.set(key, hit[1])
  return hit[1] as T
}

export function setCached(kind: CacheKind, key: string, value: unknown): void {
  memory.set(key, value)
  if (!PERSISTED.has(kind) || !persistEnabled()) return
  try {
    const entries = readPersisted().filter(([k]) => k !== key)
    entries.push([key, value])
    const file: PersistedFile = { stamp: buildStamp(), entries: entries.slice(-MAX_PERSISTED) }
    localStorage.setItem(STORAGE_KEY, JSON.stringify(file))
  } catch {
    // localStorage can be absent, blocked or full; the in-memory copy still serves this session.
  }
}

interface SharedListener<T> {
  done: (value: T) => void
  fail: (message: string) => void
}

interface SharedJob {
  listeners: Set<SharedListener<never>>
  cancel: () => void
}

const inflight = new Map<string, SharedJob>()

/**
 * Joins the run already in progress for `key`, or starts one with `start`, so two screens that
 * mount the same inputs together share one set of workers. `start` reports through `done` /
 * `fail`, stops its own workers, and returns a cancel function; a synchronous throw from it
 * fails the listener. The returned function leaves the run, and the last one to leave cancels it.
 */
export function subscribeShared<T>(
  key: string,
  start: (done: (value: T) => void, fail: (message: string) => void) => () => void,
  listener: SharedListener<T>,
): () => void {
  let job = inflight.get(key)
  if (job) {
    job.listeners.add(listener as SharedListener<never>)
  } else {
    const created: SharedJob = { listeners: new Set([listener as SharedListener<never>]), cancel: () => {} }
    job = created
    inflight.set(key, created)
    // A run that already ended (or was cancelled and replaced) must not notify or delete anything.
    const settle = (notify: (l: SharedListener<T>) => void) => {
      if (inflight.get(key) !== created) return
      inflight.delete(key)
      ;[...created.listeners].forEach(l => notify(l as SharedListener<T>))
    }
    try {
      created.cancel = start(value => settle(l => l.done(value)), message => settle(l => l.fail(message)))
    } catch (e) {
      settle(l => l.fail(e instanceof Error ? e.message : String(e)))
      return () => {}
    }
  }
  const joined = job
  return () => {
    if (!joined.listeners.delete(listener as SharedListener<never>)) return
    if (joined.listeners.size === 0 && inflight.get(key) === joined) {
      inflight.delete(key)
      joined.cancel()
    }
  }
}

export function clearResultCache(): void {
  memory.clear()
  inflight.clear()
  try {
    localStorage.removeItem(STORAGE_KEY)
  } catch {
    // see setCached
  }
}
