import { useCallback, useEffect, useSyncExternalStore } from 'react'
import type { CheckInHistory } from '../types/index'
import { storage } from '../state/storage'

// One copy of history.json for every screen that shows it (Net Worth, Dashboard), loaded once and
// replaced after each write, so the two never disagree.
interface HistoryState { history: CheckInHistory | null; error: string | null }
let state: HistoryState = { history: null, error: null }
let loading: Promise<void> | null = null
const listeners = new Set<() => void>()

function set(next: HistoryState): void {
  state = next
  listeners.forEach(l => l())
}

function load(): Promise<void> {
  // Started inside a promise, so even a synchronous failure lands in `error` rather than breaking a render.
  loading ??= Promise.resolve().then(() => storage.loadHistory()).then(
    history => set({ history, error: null }),
    e => {
      // The next screen that opens tries again, rather than waiting for a restart.
      loading = null
      set({ history: null, error: e instanceof Error ? e.message : String(e) })
    },
  )
  return loading
}

/** Test seam: forget the loaded copy. */
export function resetCheckInHistoryCache(): void {
  state = { history: null, error: null }
  loading = null
}

const subscribe = (l: () => void) => {
  listeners.add(l)
  return () => { listeners.delete(l) }
}

/** `enabled` false never touches history.json (the feature flag is off, or the screen doesn't need it). */
export function useCheckInHistory(enabled = true): {
  history: CheckInHistory | null
  error: string | null
  update: (fn: (h: CheckInHistory) => CheckInHistory) => Promise<void>
  deleteAll: () => Promise<void>
  replaceFromImport: (incoming: CheckInHistory) => Promise<void>
} {
  const snap = useSyncExternalStore(subscribe, () => state, () => state)
  useEffect(() => { if (enabled) void load() }, [enabled])
  const update = useCallback(async (fn: (h: CheckInHistory) => CheckInHistory) => {
    set({ history: await storage.updateHistory(fn), error: null })
  }, [])
  const deleteAll = useCallback(async () => {
    await storage.deleteHistory()
    set({ history: await storage.loadHistory(), error: null })
  }, [])
  const replaceFromImport = useCallback(async (incoming: CheckInHistory) => {
    await storage.replaceHistoryFromImport(incoming)
    set({ history: await storage.loadHistory(), error: null })
  }, [])
  return { history: enabled ? snap.history : null, error: enabled ? snap.error : null, update, deleteAll, replaceFromImport }
}
