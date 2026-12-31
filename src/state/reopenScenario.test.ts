// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { AVERAGE_COUPLE_PRESET, DEF } from './defaults'
import type { FireInputs } from '../types/index'

const files = vi.hoisted(() => new Map<string, string>())
const fault = vi.hoisted(() => ({ read: '' }))

vi.mock('@tauri-apps/plugin-fs', () => ({
  BaseDirectory: { AppData: 13 },
  exists: async (path: string) => (path === '' ? true : files.has(path)),
  mkdir: async () => {},
  readTextFile: async (path: string) => {
    if (path === fault.read) throw new Error('permission denied')
    return files.get(path)!
  },
  writeTextFile: async (path: string, content: string) => { files.set(path, content) },
  rename: async (from: string, to: string) => { files.set(to, files.get(from)!); files.delete(from) },
  copyFile: async (from: string, to: string) => { files.set(to, files.get(from)!) },
  remove: async (path: string) => { files.delete(path) },
  readDir: async () => [...files.keys()].map((name) => ({ name, isFile: true, isDirectory: false, isSymlink: false })),
}))

const KEY = 'corollary_open_scenario'

/** A launch: new modules over the same files and localStorage. */
async function launch() {
  vi.resetModules()
  const { useInputsStore, bootstrapInputs, flushPendingSave } = await import('./store')
  const { storage } = await import('./storage')
  const { replacePlan } = await import('./replacePlan')
  await bootstrapInputs()
  const state = () => useInputsStore.getState()
  return {
    state,
    storage,
    open: () => state().activeScenario?.name ?? null,
    load: async (id: number) => {
      const meta = (await storage.listScenarios()).find((s) => s.id === id)!
      await replacePlan({ ...DEF, ...(await storage.loadScenario(id))! }, 'Scenario loaded', meta)
    },
    quit: () => flushPendingSave(),
  }
}

const PLAN: FireInputs = { ...DEF, ...AVERAGE_COUPLE_PRESET }

async function withScenarioLoaded() {
  const app = await launch()
  const id = await app.storage.saveScenario('Early exit', PLAN)
  await app.load(id)
  return { app, id }
}

describe('the open scenario across launches', () => {
  beforeEach(() => {
    files.clear()
    localStorage.clear()
    fault.read = ''
  })

  it('opens again when the plan was not changed, and only its id is remembered', async () => {
    const { app, id } = await withScenarioLoaded()
    expect(localStorage.getItem(KEY)).toBe(String(id))
    await app.quit()
    const next = await launch()
    expect(next.open()).toBe('Early exit')
    next.state().update('annualSpend', 12_345)
    expect(next.state().scenarioBaseline).not.toBeNull()
    expect(next.state().inputs.annualSpend).toBe(12_345)
  })

  it('does not open again when the plan was changed, and keeps the changes', async () => {
    const { app } = await withScenarioLoaded()
    app.state().update('annualSpend', 12_345)
    await app.quit()
    const next = await launch()
    expect(next.open()).toBeNull()
    expect(next.state().inputs.annualSpend).toBe(12_345)
    expect(localStorage.getItem(KEY)).toBeNull()
  })

  it('opens again after a change that was typed back or saved into it', async () => {
    const { app, id } = await withScenarioLoaded()
    const before = app.state().inputs.annualSpend
    app.state().update('annualSpend', 12_345)
    app.state().update('annualSpend', before)
    await app.quit()
    const second = await launch()
    expect(second.open()).toBe('Early exit')
    second.state().update('annualSpend', 54_321)
    await second.storage.updateScenario(id, 'Early exit', second.state().inputs)
    await second.quit()
    expect((await launch()).open()).toBe('Early exit')
  })

  it('opens again in a later year', async () => {
    vi.useFakeTimers({ toFake: ['Date'] })
    try {
      vi.setSystemTime(new Date(2026, 11, 30))
      const { app } = await withScenarioLoaded()
      await app.quit()
      vi.setSystemTime(new Date(2027, 0, 2))
      const next = await launch()
      expect(next.state().inputs.currentYear).toBe(2027)
      expect(next.open()).toBe('Early exit')
    } finally {
      vi.useRealTimers()
    }
  })

  it('opens again after a quit that came before the plan file was written', async () => {
    const { app } = await withScenarioLoaded()
    const next = await launch()
    expect(next.open()).toBe('Early exit')
    await app.quit()
  })

  it('uses the new name after a rename, and opens nothing once the scenario is deleted', async () => {
    const { app, id } = await withScenarioLoaded()
    await app.storage.renameScenario(id, 'Leave at 55')
    await app.quit()
    const next = await launch()
    expect(next.open()).toBe('Leave at 55')
    await next.storage.deleteScenario(id)
    expect((await launch()).open()).toBeNull()
  })

  it('forgets the scenario when another plan replaces it, and remembers it again on undo', async () => {
    const { app, id } = await withScenarioLoaded()
    app.state().reset()
    expect(localStorage.getItem(KEY)).toBeNull()
    app.state().undoLastChange()
    expect(localStorage.getItem(KEY)).toBe(String(id))
  })

  it('leaves the plan alone when the scenarios cannot be read, and tries again next time', async () => {
    const { app } = await withScenarioLoaded()
    await app.quit()
    fault.read = 'scenarios.json'
    const blocked = await launch()
    expect(blocked.open()).toBeNull()
    expect(blocked.state().ready).toBe(true)
    fault.read = ''
    expect((await launch()).open()).toBe('Early exit')
  })
})
