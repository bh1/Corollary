import { useCallback, useEffect, useState, useSyncExternalStore, type SetStateAction } from 'react'
import { onPlanReplaced } from '../state/planReplaced'

const kept = new Map<string, { value: unknown; perPlan: boolean }>()
const listeners = new Set<() => void>()
let planCount = 0

onPlanReplaced(() => {
  planCount += 1
  for (const [key, entry] of kept) if (entry.perPlan) kept.delete(key)
  listeners.forEach(l => l())
})

const subscribe = (listener: () => void): (() => void) => {
  listeners.add(listener)
  return () => { listeners.delete(listener) }
}

export function forgetStickyState(): void {
  kept.clear()
}

/**
 * useState that survives leaving the tab, for the rest of the session. Only a value the user picked is kept, so a default
 * worked out from the plan stays live. `perPlan` drops the choice when another plan is loaded, imported or reset to.
 */
export function useStickyState<T>(key: string, initial: T | (() => T), { perPlan = false }: { perPlan?: boolean } = {}): [T, (next: SetStateAction<T>) => void] {
  const count = (): number => (perPlan ? planCount : 0)
  const plan = useSyncExternalStore(subscribe, count, count)
  const id = `${key}@${plan}`
  const start = (): { id: string; value: T; picked: boolean } => {
    const entry = kept.get(key)
    if (entry) return { id, value: entry.value as T, picked: true }
    return { id, value: typeof initial === 'function' ? (initial as () => T)() : initial, picked: false }
  }
  const [held, setHeld] = useState(start)
  let current = held
  if (held.id !== id) {
    current = start()
    setHeld(current)
  }
  useEffect(() => {
    if (current.picked) kept.set(key, { value: current.value, perPlan })
  }, [key, current, perPlan])
  const set = useCallback((next: SetStateAction<T>) => {
    setHeld(h => ({ id: h.id, value: typeof next === 'function' ? (next as (prev: T) => T)(h.value) : next, picked: true }))
  }, [])
  return [current.value, set]
}
