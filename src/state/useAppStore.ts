import { useState, useEffect, useCallback, useMemo, useRef } from 'react'
import type { FireInputs, FireStore, ParsedImport, ScenarioMeta } from '../types/index'
import { DEF } from './defaults'
import { planText } from './balancesYear'
import { useInputsStore, bootstrapInputs, eraseAllData } from './store'
import { clearScenarioMetrics } from './scenarioMetricsCache'
import { replacePlan, samplePlan } from './replacePlan'
import { storage, parseImportedPlan, IMPORT_TOO_LARGE, CHECK_IN_HISTORY_KEY, SCENARIOS_CHANGED } from './storage'
import { MAX_IMPORT_CHARS } from './sanitize'

const workingFrom = (activeScenario: ScenarioMeta, inputs: FireInputs): void => {
  useInputsStore.setState({ activeScenario, scenarioBaseline: planText(inputs) })
}
const { scenarioChanged } = useInputsStore.getState()

/** Says in the banner why the plan was not replaced; the caller still sees the rejection. */
const reported = (replacing: Promise<void>): Promise<void> =>
  replacing.catch((e): never => {
    useInputsStore.getState().setStorageNotice(
      `Your plan was not replaced, because a copy of it couldn’t be kept first (${e instanceof Error ? e.message : String(e)}).`,
    )
    throw e
  })

export function useAppStore(): FireStore {
  const { inputs, update, activeScenario, scenarioBaseline: baseline } = useInputsStore()

  // Bootstrap persisted state once on mount
  useEffect(() => {
    bootstrapInputs()
  }, [])

  const inputsRef = useRef(inputs)
  useEffect(() => { inputsRef.current = inputs }, [inputs])

  // The check-in history rides along only when asked for (export leaves it out by default).
  const exportJSON = useCallback(async (includeHistory = false) => {
    const history = includeHistory ? await storage.loadHistory() : null
    const carried = history && (history.baselines.length > 0 || history.checkIns.length > 0) ? { [CHECK_IN_HISTORY_KEY]: history } : {}
    const json = JSON.stringify({ ...inputsRef.current, ...carried }, null, 2)
    const filename = `corollary-${new Date().toISOString().slice(0, 10)}.json`
    return storage.exportTextFile(json, filename, { name: 'JSON', extensions: ['json'] })
  }, [])

  const readImport = useCallback(
    async (file: File): Promise<ParsedImport> =>
      file.size > MAX_IMPORT_CHARS ? { ok: false, error: IMPORT_TOO_LARGE } : parseImportedPlan(await file.text()),
    [],
  )

  const applyImport = useCallback((imported: FireInputs) => replacePlan(imported, 'Plan imported'), [])
  const loadPreset = useCallback((preset: Partial<FireInputs>) => reported(replacePlan(samplePlan(preset), 'Sample plan loaded')), [])
  const reset = useCallback(() => reported(replacePlan({ ...DEF }, 'All inputs reset to defaults')), [])
  const eraseAll = useCallback(() => eraseAllData().then(clearScenarioMetrics), [])

  const clearBackups = useCallback(() => storage.clearBackups(), [])

  // ── Scenario persistence ──────────────────────────────────────────

  const [scenarios, setScenarios] = useState<ScenarioMeta[]>([])
  const scenariosRef = useRef<ScenarioMeta[]>(scenarios)
  useEffect(() => { scenariosRef.current = scenarios }, [scenarios])

  const activeScenarioEdited = useMemo(
    () => activeScenario !== null && baseline !== null && planText(inputs) !== baseline,
    [activeScenario, baseline, inputs],
  )

  const refreshScenarios = useCallback(async () => {
    try {
      setScenarios(await storage.listScenarios())
    } catch { /* storage unavailable */ }
  }, [])

  // Mount-time load from storage; state is set only after the awaited read resolves.
  // eslint-disable-next-line react-hooks/set-state-in-effect
  useEffect(() => { refreshScenarios() }, [refreshScenarios])
  // A screen that saves a scenario without going through this hook (the Plan Optimizer's "Save as scenario") announces it.
  useEffect(() => {
    const onChange = () => { void refreshScenarios() }
    window.addEventListener(SCENARIOS_CHANGED, onChange)
    return () => window.removeEventListener(SCENARIOS_CHANGED, onChange)
  }, [refreshScenarios])

  const saveScenario = useCallback(async (name: string, description?: string) => {
    const id = await storage.saveScenario(name, inputsRef.current, description)
    await refreshScenarios()
    const now = new Date().toISOString()
    workingFrom({ id, name, description, updatedAt: now, createdAt: now }, inputsRef.current)
  }, [refreshScenarios])

  const loadScenario = useCallback(async (id: number) => {
    const data: FireInputs | null = await storage.loadScenario(id)
    if (!data) return
    const meta = scenariosRef.current.find(s => s.id === id) ?? null
    await reported(replacePlan({ ...DEF, ...data }, meta ? `Scenario “${meta.name}” loaded` : 'Scenario loaded', meta))
  }, [])

  const updateScenario = useCallback(async (id: number, name: string, description?: string) => {
    await storage.updateScenario(id, name, inputsRef.current, description)
    await refreshScenarios()
    const meta: ScenarioMeta = { id, name, description, updatedAt: new Date().toISOString() }
    const active = useInputsStore.getState().activeScenario
    workingFrom({ ...meta, createdAt: active?.id === id ? active.createdAt : undefined }, inputsRef.current)
    scenarioChanged(id, { meta, baseline: planText(inputsRef.current) })
  }, [refreshScenarios])

  const renameScenario = useCallback(async (id: number, name: string, description?: string) => {
    await storage.renameScenario(id, name, description)
    await refreshScenarios()
    scenarioChanged(id, { meta: { id, name, description, updatedAt: new Date().toISOString() } })
  }, [refreshScenarios])

  const duplicateScenario = useCallback(async (id: number, name: string) => {
    const newId = await storage.duplicateScenario(id, name)
    await refreshScenarios()
    return newId
  }, [refreshScenarios])

  const deleteScenario = useCallback(async (id: number) => {
    await storage.deleteScenario(id)
    await refreshScenarios()
    scenarioChanged(id, null)
  }, [refreshScenarios])

  return { inputs, update, exportJSON, readImport, applyImport, clearBackups, eraseAll, reset, loadPreset, scenarios, activeScenario, activeScenarioEdited, saveScenario, loadScenario, updateScenario, renameScenario, duplicateScenario, deleteScenario, refreshScenarios }
}
