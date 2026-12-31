import { useCallback, useSyncExternalStore } from 'react'
import { getReturnModel, useReturnModel, type ReturnModel } from './returnModel'

export type PlanReturnModel = 'assumed' | 'historical'

interface Store {
  globalAtSet: ReturnModel
  byId: Record<number, PlanReturnModel>
}

// In memory only, like the compare selection: it survives tab switches and resets on restart.
let store: Store = { globalAtSet: getReturnModel(), byId: {} }
const listeners = new Set<() => void>()
let snapshot: Record<number, PlanReturnModel> = {}
let snapshotKey = ''

function globalDefault(global: ReturnModel): PlanReturnModel {
  return global === 'historical' ? 'historical' : 'assumed'
}

function emit(): void {
  listeners.forEach((l) => l())
}

/** Per-plan overrides are dropped the moment the global setting differs from the one they were set under. */
function liveOverrides(): Record<number, PlanReturnModel> {
  const global = getReturnModel()
  if (store.globalAtSet !== global) store = { globalAtSet: global, byId: {} }
  return store.byId
}

export function getCompareModel(id: number): PlanReturnModel {
  return liveOverrides()[id] ?? globalDefault(getReturnModel())
}

export function setCompareModel(id: number, model: PlanReturnModel): void {
  store = { globalAtSet: getReturnModel(), byId: { ...liveOverrides(), [id]: model } }
  emit()
}

export function setAllCompareModels(ids: number[], model: PlanReturnModel): void {
  store = { globalAtSet: getReturnModel(), byId: Object.fromEntries(ids.map((id) => [id, model])) }
  emit()
}

export function resetCompareModels(): void {
  store = { globalAtSet: getReturnModel(), byId: {} }
  emit()
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener)
  return () => { listeners.delete(listener) }
}

// useSyncExternalStore needs a referentially stable snapshot, and the global preference lives in another store.
function getSnapshot(): Record<number, PlanReturnModel> {
  const live = liveOverrides()
  const key = `${getReturnModel()}|${JSON.stringify(live)}`
  if (key !== snapshotKey) {
    snapshotKey = key
    snapshot = { ...live }
  }
  return snapshot
}

export function useCompareModels(): {
  modelOf: (id: number) => PlanReturnModel
  setModel: (id: number, model: PlanReturnModel) => void
  setAll: (ids: number[], model: PlanReturnModel) => void
} {
  const [global] = useReturnModel()
  const overrides = useSyncExternalStore(subscribe, getSnapshot, getSnapshot)
  const modelOf = useCallback((id: number): PlanReturnModel => overrides[id] ?? globalDefault(global), [overrides, global])
  return { modelOf, setModel: setCompareModel, setAll: setAllCompareModels }
}
