import { useCallback, useSyncExternalStore } from 'react'
import type { MonteCarloMode } from '../types/index'

export type ReturnModel = 'assumed' | 'historical' | 'both'

// An app preference, not part of the plan: it lives beside the other UI-only localStorage keys and
// is never written into FireInputs, scenarios or exports.
const KEY = 'corollary_return_model'
const DEFAULT: ReturnModel = 'assumed'
const VALUES: readonly ReturnModel[] = ['assumed', 'historical', 'both']

/** The tabs with a figure that moves with the choice. The rest show the button muted. */
export const TABS_USING_RETURNS: ReadonlySet<string> = new Set(['dashboard', 'inputs', 'scenarios', 'bullbear', 'compare', 'roth', 'tax', 'optimizer', 'sequence', 'variable', 'networth'])

const listeners = new Set<() => void>()

export function getReturnModel(): ReturnModel {
  try {
    const raw = localStorage.getItem(KEY)
    return VALUES.includes(raw as ReturnModel) ? (raw as ReturnModel) : DEFAULT
  } catch {
    return DEFAULT
  }
}

export function setReturnModel(model: ReturnModel): void {
  try {
    if (model === DEFAULT) localStorage.removeItem(KEY)
    else localStorage.setItem(KEY, model)
  } catch {
    // Storage is unavailable: the switch then lasts only until the next read, which is acceptable for a preference.
  }
  listeners.forEach((l) => l())
}

export function subscribeReturnModel(listener: () => void): () => void {
  listeners.add(listener)
  return () => { listeners.delete(listener) }
}

export function useReturnModel(): [ReturnModel, (model: ReturnModel) => void] {
  const model = useSyncExternalStore(subscribeReturnModel, getReturnModel, () => DEFAULT)
  const set = useCallback((m: ReturnModel) => setReturnModel(m), [])
  return [model, set]
}

/** Every Monte Carlo mode a surface has to run for this setting: both for "Show both". */
export function modesFor(model: ReturnModel): MonteCarloMode[] {
  return model === 'historical' ? ['historicalBlock'] : model === 'both' ? ['normal', 'historicalBlock'] : ['normal']
}

/** The single mode for a surface that cannot show two values: "Show both" falls back to assumed. */
export function singleModeFor(model: ReturnModel): MonteCarloMode {
  return model === 'historical' ? 'historicalBlock' : 'normal'
}
