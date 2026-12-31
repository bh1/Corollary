// @vitest-environment jsdom
import { MAX_IMPORT_CHARS } from './sanitize'
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { renderHook, act, waitFor, cleanup } from '@testing-library/react'
import { CURRENT_YEAR_DEFAULTS, DEF, DEFAULTS_VINTAGE, LEGALLY_SOURCED_DEFAULT_KEYS } from './defaults'
import { STATE_TAX_TABLE_YEAR } from '../constants/stateIncomeTax'
import type { FireInputs } from '../types/index'

const files = vi.hoisted(() => new Map<string, string>())

vi.mock('@tauri-apps/plugin-fs', () => ({
  BaseDirectory: { AppData: 13 },
  exists: async (path: string) => (path === '' ? true : files.has(path)),
  mkdir: async () => {},
  readTextFile: async (path: string) => {
    const content = files.get(path)
    if (content === undefined) throw new Error(`no such file: ${path}`)
    return content
  },
  writeTextFile: async (path: string, content: string) => {
    files.set(path, content)
  },
  rename: async (from: string, to: string) => {
    files.set(to, files.get(from)!)
    files.delete(from)
  },
  copyFile: async (from: string, to: string) => {
    files.set(to, files.get(from)!)
  },
  remove: async (path: string) => {
    files.delete(path)
  },
  readDir: async () =>
    [...files.keys()].map((name) => ({ name, isFile: true, isDirectory: false, isSymlink: false })),
}))

// loadScenario and parseImportedPlan stay real, so both arrive figure-migrated the way storage reads them.
vi.mock('./storage', async (orig) => {
  const actual = await orig<typeof import('./storage')>()
  return {
    ...actual,
    storage: {
      ...actual.storage,
      loadActive: vi.fn(async () => (await import('./defaults')).DEF),
      saveActive: vi.fn().mockResolvedValue(undefined),
      listScenarios: vi.fn().mockResolvedValue([]),
      backupBeforeImport: vi.fn().mockResolvedValue(undefined),
    },
  }
})

const FIGURE_KEY = 'corollary_figure_marker'

const PENDING = {
  entries: [{ key: 'irs401kLimit', oldValue: 23_000, newValue: CURRENT_YEAR_DEFAULTS.irs401kLimit!, replacedCustom: false }],
  ruleNotes: ['A rule changed.'],
  stateLine: null,
}

const MARKERS = [
  { name: 'nothing pending', marker: { vintage: DEFAULTS_VINTAGE, tableYear: STATE_TAX_TABLE_YEAR, pending: null, pendingVintage: null } },
  { name: 'pending entries', marker: { vintage: DEFAULTS_VINTAGE, tableYear: STATE_TAX_TABLE_YEAR, pending: PENDING, pendingVintage: DEFAULTS_VINTAGE } },
]

const stale = (v: unknown): unknown => (Array.isArray(v) ? v.map(stale) : (v as number) * 0.9)

function oldPlan(): Record<string, unknown> {
  const d: Record<string, unknown> = { ...DEF, p1Name: 'Old' }
  for (const key of LEGALLY_SOURCED_DEFAULT_KEYS) d[key] = stale(CURRENT_YEAR_DEFAULTS[key])
  delete d.lastAnnualUpdateYear
  return d
}

function expectMigrated(inputs: FireInputs): void {
  expect(inputs.p1Name).toBe('Old')
  for (const key of LEGALLY_SOURCED_DEFAULT_KEYS) expect([key, inputs[key]]).toEqual([key, CURRENT_YEAR_DEFAULTS[key]])
  expect(inputs.lastAnnualUpdateYear).toBe(DEFAULTS_VINTAGE)
}

// resetModules leaves the last test's store alive with its 500 ms save still pending. When that fires, the old store
// writes its own plan to the localStorage every test shares, so it has to finish before the next test starts.
const pendingSaves: (() => Promise<void>)[] = []

async function unmount() {
  cleanup()
  for (const flush of pendingSaves.splice(0)) await flush()
}

async function mount() {
  vi.resetModules()
  const { useAppStore } = await import('./useAppStore')
  const { useInputsStore, flushPendingSave } = await import('./store')
  pendingSaves.push(flushPendingSave)
  const { SCHEMA_VERSION } = await import('./storage')
  const hook = renderHook(() => useAppStore())
  await waitFor(() => expect(useInputsStore.getState().ready).toBe(true))
  return { result: hook.result, useInputsStore, SCHEMA_VERSION }
}

describe('useAppStore: the figure marker survives scenario load and import', () => {
  beforeEach(() => {
    localStorage.clear()
    files.clear()
  })
  afterEach(unmount)

  it.each(MARKERS)('$name: old scenario and old import come out migrated, marker and banner untouched', async ({ marker }) => {
    const seeded = JSON.stringify(marker)
    localStorage.setItem(FIGURE_KEY, seeded)
    const { result, useInputsStore, SCHEMA_VERSION } = await mount()

    expect(localStorage.getItem(FIGURE_KEY)).toBe(seeded)
    const notice = useInputsStore.getState().figureNotice
    expect(notice).toEqual(marker.pending ? { ...marker.pending, vintage: marker.pendingVintage } : null)

    const scenarioData = { ...oldPlan(), schemaVersion: SCHEMA_VERSION }
    files.set('scenarios.json', JSON.stringify({ nextId: 2, records: [{ id: 1, name: 'old', updatedAt: '2025-01-01T00:00:00.000Z', data: scenarioData }] }))
    await act(() => result.current.loadScenario(1))
    expectMigrated(result.current.inputs)
    expect(localStorage.getItem(FIGURE_KEY)).toBe(seeded)
    expect(JSON.parse(localStorage.getItem(FIGURE_KEY)!).pending).toEqual(marker.pending)
    expect(useInputsStore.getState().figureNotice).toBe(notice)

    act(() => useInputsStore.getState().reset())
    const exported = JSON.stringify({ ...oldPlan(), lastAnnualUpdateYear: DEFAULTS_VINTAGE - 1 })
    const parsed = await result.current.readImport(new File([exported], 'old.json', { type: 'application/json' }))
    if (!parsed.ok) throw new Error(parsed.error)
    await act(() => result.current.applyImport(parsed.inputs))
    expectMigrated(result.current.inputs)
    expect(localStorage.getItem(FIGURE_KEY)).toBe(seeded)
    expect(JSON.parse(localStorage.getItem(FIGURE_KEY)!).pending).toEqual(marker.pending)
    expect(useInputsStore.getState().figureNotice).toBe(notice)
  })
  it('a stale scenario and a stale import take the calendar year and ages, not the saved ones', async () => {
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(new Date(2027, 0, 2, 12))
    try {
      const { result, useInputsStore, SCHEMA_VERSION } = await mount()
      const aged = { ...oldPlan(), currentYear: 2026, p1BirthYear: 1980, p2BirthYear: 1982, p1Age: 46, p2Age: 44 }

      files.set('scenarios.json', JSON.stringify({ nextId: 2, records: [{ id: 1, name: 'old', updatedAt: '2026-01-01T00:00:00.000Z', data: { ...aged, schemaVersion: SCHEMA_VERSION } }] }))
      await act(() => result.current.loadScenario(1))
      expect(result.current.inputs.currentYear).toBe(2027)
      expect([result.current.inputs.p1Age, result.current.inputs.p2Age]).toEqual([47, 45])

      act(() => useInputsStore.getState().reset())
      const parsed = await result.current.readImport(new File([JSON.stringify(aged)], 'old.json', { type: 'application/json' }))
      if (!parsed.ok) throw new Error(parsed.error)
      await act(() => result.current.applyImport(parsed.inputs))
      expect(result.current.inputs.currentYear).toBe(2027)
      expect([result.current.inputs.p1Age, result.current.inputs.p2Age]).toEqual([47, 45])
    } finally {
      vi.useRealTimers()
    }
  })
})

describe('useAppStore: readImport size limit', () => {
  it('refuses a file over the limit without reading it', async () => {
    const { result } = await mount()
    const big = new File([new Uint8Array(MAX_IMPORT_CHARS + 1)], 'big.json', { type: 'application/json' })
    const text = vi.spyOn(big, 'text')
    const parsed = await result.current.readImport(big)
    expect(parsed.ok).toBe(false)
    if (!parsed.ok) expect(parsed.error).toContain('too large')
    expect(text).not.toHaveBeenCalled()
  })
})

describe('useAppStore: activeScenarioEdited', () => {
  beforeEach(() => {
    localStorage.clear()
    files.clear()
  })
  afterEach(unmount)

  it('is false until the inputs drift from the scenario, and clears on update or when it is reloaded', async () => {
    const { result, SCHEMA_VERSION } = await mount()
    const { storage } = await import('./storage')
    const meta = { id: 1, name: 'Base', updatedAt: '2026-10-01T00:00:00.000Z', createdAt: '2026-10-01T00:00:00.000Z' }
    files.set('scenarios.json', JSON.stringify({ nextId: 2, records: [{ ...meta, data: { ...DEF, schemaVersion: SCHEMA_VERSION } }] }))
    vi.mocked(storage.listScenarios).mockResolvedValue([meta])
    await act(() => result.current.refreshScenarios())

    expect(result.current.activeScenarioEdited).toBe(false)
    await act(() => result.current.loadScenario(1))
    expect(result.current.activeScenario?.id).toBe(1)
    expect(result.current.activeScenarioEdited).toBe(false)

    act(() => result.current.update('annualSpend', result.current.inputs.annualSpend + 1000))
    expect(result.current.activeScenarioEdited).toBe(true)

    await act(() => result.current.updateScenario(1, 'Base'))
    expect(result.current.activeScenarioEdited).toBe(false)

    act(() => result.current.update('annualSpend', result.current.inputs.annualSpend + 1000))
    expect(result.current.activeScenarioEdited).toBe(true)
    await act(() => result.current.loadScenario(1))
    expect(result.current.activeScenarioEdited).toBe(false)
  })

  it('is false with no scenario loaded, however far the inputs move', async () => {
    const { result } = await mount()
    act(() => result.current.update('annualSpend', result.current.inputs.annualSpend + 1000))
    expect(result.current.activeScenario).toBeNull()
    expect(result.current.activeScenarioEdited).toBe(false)
  })
})

describe('useAppStore: replacing the whole plan', () => {
  beforeEach(() => {
    localStorage.clear()
    files.clear()
  })
  afterEach(unmount)

  const META = { id: 1, name: 'Base', updatedAt: '2026-10-01T00:00:00.000Z', createdAt: '2026-10-01T00:00:00.000Z' }

  async function mountWithScenario() {
    const mounted = await mount()
    const { storage } = await import('./storage')
    const backup = vi.mocked(storage.backupBeforeImport)
    backup.mockReset().mockResolvedValue(undefined)
    files.set('scenarios.json', JSON.stringify({ nextId: 2, records: [{ ...META, data: { ...DEF, annualSpend: 61_000, schemaVersion: mounted.SCHEMA_VERSION } }] }))
    vi.mocked(storage.listScenarios).mockResolvedValue([META])
    await act(() => mounted.result.current.refreshScenarios())
    return { ...mounted, backup }
  }

  const SAMPLE = { annualSpend: 88_000 }

  it.each([
    ['a sample', (s: import('../types/index').FireStore) => s.loadPreset(SAMPLE)],
    ['a reset', (s: import('../types/index').FireStore) => s.reset()],
    ['an import', (s: import('../types/index').FireStore) => s.applyImport({ ...DEF, ...SAMPLE })],
    ['a scenario load', (s: import('../types/index').FireStore) => s.loadScenario(1)],
  ])('%s keeps a copy first, and Undo puts the old plan back', async (_name, replace) => {
    const { result, useInputsStore, backup } = await mountWithScenario()
    act(() => result.current.update('annualSpend', 43_000))
    await act(async () => { await replace(result.current) })
    expect(backup).toHaveBeenCalledOnce()
    expect(backup.mock.calls[0][0].annualSpend).toBe(43_000)
    expect(result.current.inputs.annualSpend).not.toBe(43_000)
    act(() => useInputsStore.getState().undoLastChange())
    expect(result.current.inputs.annualSpend).toBe(43_000)
  })

  it.each([
    ['a sample', (s: import('../types/index').FireStore) => s.loadPreset(SAMPLE)],
    ['a reset', (s: import('../types/index').FireStore) => s.reset()],
    ['a scenario load', (s: import('../types/index').FireStore) => s.loadScenario(1)],
  ])('%s changes nothing when the copy fails, and the banner says so', async (_name, replace) => {
    const { result, useInputsStore, backup } = await mountWithScenario()
    act(() => result.current.update('annualSpend', 43_000))
    backup.mockRejectedValue(new Error('disk full'))
    await act(async () => { await expect(Promise.resolve(replace(result.current))).rejects.toThrow('disk full') })
    expect(result.current.inputs.annualSpend).toBe(43_000)
    expect(useInputsStore.getState().storageNotice).toContain('disk full')
  })

  it('a sample, import or reset stops "Working from" the old scenario, and Undo brings it back', async () => {
    const { result, useInputsStore } = await mountWithScenario()
    await act(() => result.current.loadScenario(1))
    expect(result.current.activeScenario?.name).toBe('Base')
    await act(async () => { await result.current.loadPreset(SAMPLE) })
    expect(result.current.activeScenario).toBeNull()
    expect(result.current.activeScenarioEdited).toBe(false)
    act(() => useInputsStore.getState().undoLastChange())
    expect(result.current.activeScenario?.name).toBe('Base')
    expect(result.current.activeScenarioEdited).toBe(false)
  })

  it('takes no copy of a blank plan, nor of a scenario that has not been edited', async () => {
    const { result, backup } = await mountWithScenario()
    await act(async () => { await result.current.reset() })
    backup.mockClear()
    await act(() => result.current.loadScenario(1))
    await act(async () => { await result.current.loadPreset(SAMPLE) })
    expect(backup).not.toHaveBeenCalled()
  })

  it('"no Social Security benefit" follows the person, not the slot', async () => {
    const { result, useInputsStore } = await mountWithScenario()
    act(() => { result.current.update('p1BirthYear', 1971); useInputsStore.getState().setSsDismissed('p1', true) })
    await act(() => result.current.applyImport({ ...DEF, p1BirthYear: 1971 }))
    expect(useInputsStore.getState().ssDismissed.p1).toBe(true)
    await act(() => result.current.applyImport({ ...DEF, p1BirthYear: 1985 }))
    expect(useInputsStore.getState().ssDismissed.p1).toBe(false)
    act(() => useInputsStore.getState().undoLastChange())
    expect(useInputsStore.getState().ssDismissed.p1).toBe(true)
  })
})

describe('useAppStore: delete all my data', () => {
  beforeEach(() => {
    localStorage.clear()
    files.clear()
  })
  afterEach(unmount)

  it('empties the app-data files and the webview copy, and nothing is written back', async () => {
    const { result } = await mount()
    act(() => result.current.update('annualSpend', 43_000))
    for (const name of ['active.json', 'scenarios.json', 'history.json', 'active.bak.json', 'active.json.tmp']) files.set(name, '{}')
    files.set('my notes.txt', 'mine')
    expect(localStorage.getItem('corollary_v1')).not.toBeNull()
    const { cachedMetrics, keepMetrics } = await import('./scenarioMetricsCache')
    const scenario = { id: 1, name: 'Old', updatedAt: '2026-10-01T12:00:00.000Z' }
    keepMetrics(scenario, { retireAge: 60, annualSpend: 50_000, pctFunded: 1 })
    await act(() => result.current.eraseAll())
    expect(cachedMetrics(scenario)).toBeUndefined()
    act(() => result.current.update('annualSpend', 44_000))
    expect([...files.keys()]).toEqual(['my notes.txt'])
    expect(localStorage.getItem('corollary_v1')).toBeNull()
    expect(localStorage.getItem('corollary_dirty')).toBeNull()
  })
})

describe('useAppStore: a scenario and the year its balances are from', () => {
  beforeEach(() => {
    localStorage.clear()
    files.clear()
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(new Date(2027, 0, 2, 12))
  })
  afterEach(async () => {
    await unmount()
    vi.useRealTimers()
  })

  it('loads the scenario\'s own year, confirming it is not an edit, and Update keeps it', async () => {
    const { result, useInputsStore, SCHEMA_VERSION } = await mount()
    const data = { ...DEF, p1CashBalance: 5_000, balancesYear: 2026, currentYear: 2026, schemaVersion: SCHEMA_VERSION }
    files.set('scenarios.json', JSON.stringify({ nextId: 2, records: [{ id: 1, name: 'Base', updatedAt: '2026-10-01T00:00:00.000Z', data }] }))
    const { storage } = await import('./storage')
    vi.mocked(storage.listScenarios).mockResolvedValue([{ id: 1, name: 'Base', updatedAt: '2026-10-01T00:00:00.000Z' }])
    await act(() => result.current.refreshScenarios())
    await act(() => result.current.loadScenario(1))
    expect(result.current.inputs.balancesYear).toBe(2026)

    act(() => useInputsStore.getState().applyMany({ balancesYear: 2027 }, 'Confirmed'))
    expect(result.current.inputs.balancesYear).toBe(2027)
    expect(result.current.activeScenarioEdited).toBe(false)

    await act(() => result.current.updateScenario(1, 'Base'))
    expect((await storage.loadScenario(1))!.balancesYear).toBe(2027)
  })
})
