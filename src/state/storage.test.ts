import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { DEF, CURRENT_YEAR_DEFAULTS, DEFAULTS_VINTAGE } from './defaults'
import { materializeStateSnapshot, editStateTaxFigure } from './stateTaxSnapshot'
import { STATE_TAX_TABLE_YEAR } from '../constants/stateIncomeTax'
import type { FireInputs, StateTaxSnapshot } from '../types/index'
import { calcProjection } from '../calc/engine'
import { legitimatePlans, HOSTILE_SCENARIO_IDS, hostileScenarioFileText } from './__fixtures__/securityFixtures'
import { MAX_IMPORT_CHARS } from './sanitize'
import { addBaseline, emptyHistory, upsertCheckIn, withCheckInResults } from './checkInHistory'

const files = new Map<string, string>()
const fault: {
  readText?: (path: string) => boolean
  writeText?: (path: string) => boolean
  rename?: boolean
  remove?: boolean
} = {}
const dialog: { path: string | null } = { path: null }

vi.mock('@tauri-apps/plugin-fs', () => ({
  BaseDirectory: { AppData: 13 },
  exists: async (path: string) => (path === '' ? true : files.has(path)),
  mkdir: async () => {},
  readTextFile: async (path: string) => {
    if (fault.readText?.(path)) throw new Error('permission denied')
    const content = files.get(path)
    if (content === undefined) throw new Error(`no such file: ${path}`)
    return content
  },
  writeTextFile: async (path: string, content: string) => {
    if (fault.writeText?.(path)) throw new Error('disk full')
    files.set(path, content)
  },
  rename: async (from: string, to: string) => {
    if (fault.rename) throw new Error('rename failed')
    files.set(to, files.get(from)!)
    files.delete(from)
  },
  copyFile: async (from: string, to: string) => {
    files.set(to, files.get(from)!)
  },
  remove: async (path: string) => {
    if (fault.remove) throw new Error('remove failed')
    files.delete(path)
  },
  readDir: async () =>
    [...files.keys()].map((name) => ({ name, isFile: true, isDirectory: false, isSymlink: false })),
}))

vi.mock('@tauri-apps/plugin-dialog', () => ({
  save: async () => dialog.path,
}))

const {
  storage,
  migrateInputs,
  SCHEMA_VERSION,
  resetStorageSession,
  setNoticeHandler,
  StorageCorruptError,
  StorageUnavailableError,
  parseImportedPlan,
  CHECK_IN_HISTORY_KEY,
} = await import('./storage')

beforeEach(() => {
  resetStorageSession()
  fault.readText = undefined
  fault.writeText = undefined
  dialog.path = null
  fault.rename = false
  fault.remove = false
})

const INPUTS: FireInputs = { ...DEF, p1Name: 'Test' }

describe('storage (Tauri app-data JSON files)', () => {
  beforeEach(() => files.clear())

  it('returns null active state on first run', async () => {
    expect(await storage.loadActive()).toBeNull()
  })

  it('round-trips the active state through active.json', async () => {
    await storage.saveActive({ ...INPUTS, p1Salary: 99000 })
    expect(files.has('active.json')).toBe(true)
    expect((await storage.loadActive())?.p1Salary).toBe(99000)
  })

  it('lists no scenarios initially', async () => {
    expect(await storage.listScenarios()).toEqual([])
  })

  it('saves scenarios to scenarios.json with sequential ids', async () => {
    const id1 = await storage.saveScenario('first', INPUTS)
    const id2 = await storage.saveScenario('second', INPUTS)
    expect(id1).toBe(1)
    expect(id2).toBe(2)
    expect(files.has('scenarios.json')).toBe(true)
  })

  it('lists scenarios with meta only, newest first', async () => {
    await storage.saveScenario('older', INPUTS)
    await new Promise((r) => setTimeout(r, 5))
    await storage.saveScenario('newer', INPUTS)
    const list = await storage.listScenarios()
    expect(list.map((s) => s.name)).toEqual(['newer', 'older'])
    expect(list[0]).not.toHaveProperty('data')
  })

  it('loads a saved scenario by id', async () => {
    const id = await storage.saveScenario('mine', { ...INPUTS, p1Salary: 123456 })
    expect((await storage.loadScenario(id))?.p1Salary).toBe(123456)
  })

  it('keeps the Social Security benefit cut fields through a saved scenario', async () => {
    const id = await storage.saveScenario('cut', { ...INPUTS, ssCutYear: 2034, ssCutPayablePct: 0.8 })
    const loaded = await storage.loadScenario(id)
    expect(loaded?.ssCutYear).toBe(2034)
    expect(loaded?.ssCutPayablePct).toBe(0.8)
  })

  it('a scenario saved before the Social Security benefit cut existed merges to no cut', async () => {
    const id = await storage.saveScenario('old', INPUTS)
    const file = JSON.parse(files.get('scenarios.json')!)
    delete file.records[0].data.ssCutYear
    delete file.records[0].data.ssCutPayablePct
    files.set('scenarios.json', JSON.stringify(file))
    const loaded = await storage.loadScenario(id)
    expect(loaded).not.toHaveProperty('ssCutYear')
    const merged: FireInputs = { ...DEF, ...loaded }
    expect(merged.ssCutYear).toBe(0)
  })

  it('a scenario saved before a home could be entered as owned now keeps its purchase, and projects the same', async () => {
    const plan: FireInputs = { ...INPUTS, homeEnabled: 1, homePurchasePrice: 400000, homeDownPct: 0.2, homeMortgageRate: 0.05, homeMortgageTerm: 30, homePurchaseP1Age: 38 }
    const old = Object.fromEntries(Object.entries(plan).filter(([k]) => !['homeOwnedNow', 'homeValueToday', 'homeBalanceOwed', 'homeMonthlyPI', 'homeYearsLeft', 'homePmiMonthly'].includes(k))) as unknown as FireInputs
    const id = await storage.saveScenario('old', old)
    const loaded: FireInputs = { ...DEF, ...await storage.loadScenario(id) }
    expect(loaded.homeOwnedNow).toBe(0)
    expect(calcProjection(loaded)).toEqual(calcProjection({ ...DEF, ...plan }))
  })

  it('returns null for a missing scenario', async () => {
    expect(await storage.loadScenario(99)).toBeNull()
  })

  it('updates name and data', async () => {
    const id = await storage.saveScenario('old name', INPUTS)
    await storage.updateScenario(id, 'new name', { ...INPUTS, p1Salary: 777 })
    const list = await storage.listScenarios()
    expect(list[0].name).toBe('new name')
    expect((await storage.loadScenario(id))?.p1Salary).toBe(777)
  })

  it('renames a scenario without touching its saved data', async () => {
    const id = await storage.saveScenario('before', { ...INPUTS, p1Salary: 54321 })
    await storage.renameScenario(id, 'after')
    const list = await storage.listScenarios()
    expect(list[0].name).toBe('after')
    expect((await storage.loadScenario(id))?.p1Salary).toBe(54321)
  })

  it('persists a description when supplied, and omits it when not', async () => {
    const withDesc = await storage.saveScenario('with note', INPUTS, 'a helpful note')
    const withoutDesc = await storage.saveScenario('no note', INPUTS)
    const list = await storage.listScenarios()
    expect(list.find((s) => s.id === withDesc)?.description).toBe('a helpful note')
    expect(list.find((s) => s.id === withoutDesc)?.description).toBeUndefined()
  })

  it('stamps createdAt on save and leaves it untouched by update/rename', async () => {
    const id = await storage.saveScenario('stable', INPUTS)
    const before = (await storage.listScenarios()).find((s) => s.id === id)
    expect(before?.createdAt).toBeDefined()
    await new Promise((r) => setTimeout(r, 5))
    await storage.updateScenario(id, 'stable', { ...INPUTS, p1Salary: 1 })
    await storage.renameScenario(id, 'renamed')
    const after = (await storage.listScenarios()).find((s) => s.id === id)
    expect(after?.createdAt).toBe(before?.createdAt)
    expect(after?.updatedAt).not.toBe(before?.updatedAt)
  })

  it('backfills createdAt to updatedAt for records saved before the field existed', async () => {
    files.set(
      'scenarios.json',
      JSON.stringify({
        nextId: 2,
        records: [{ id: 1, name: 'pre-existing', updatedAt: '2026-01-01T00:00:00.000Z', data: INPUTS }],
      }),
    )
    const list = await storage.listScenarios()
    expect(list[0].createdAt).toBe('2026-01-01T00:00:00.000Z')
    expect(list[0].description).toBeUndefined()
  })

  it('duplicates a scenario with a new id, copying data and description, leaving the source untouched', async () => {
    const srcId = await storage.saveScenario('original', { ...INPUTS, p1Salary: 88888 }, 'original note')
    const newId = await storage.duplicateScenario(srcId, 'original copy')
    expect(newId).not.toBe(srcId)

    const list = await storage.listScenarios()
    const copy = list.find((s) => s.id === newId)
    expect(copy?.name).toBe('original copy')
    expect(copy?.description).toBe('original note')
    expect((await storage.loadScenario(newId))?.p1Salary).toBe(88888)

    const src = list.find((s) => s.id === srcId)
    expect(src?.name).toBe('original')
    expect((await storage.loadScenario(srcId))?.p1Salary).toBe(88888)
  })

  it('never reuses an id when duplicating, consistent with save', async () => {
    const first = await storage.saveScenario('first', INPUTS)
    const second = await storage.duplicateScenario(first, 'first copy')
    const third = await storage.saveScenario('third', INPUTS)
    expect(second).toBe(first + 1)
    expect(third).toBe(second + 1)
  })

  it('deletes a scenario', async () => {
    const id = await storage.saveScenario('gone', INPUTS)
    const keep = await storage.saveScenario('kept', INPUTS)
    await storage.deleteScenario(id)
    expect((await storage.listScenarios()).map((s) => s.id)).toEqual([keep])
  })

  it('survives a corrupted scenarios file, keeping the unreadable bytes', async () => {
    files.set('scenarios.json', '{not json')
    expect(await storage.listScenarios()).toEqual([])
    expect(await storage.saveScenario('fresh', INPUTS)).toBe(1)
    const kept = [...files.keys()].filter((k) => k.startsWith('scenarios.corrupt-'))
    expect(kept).toHaveLength(1)
    expect(files.get(kept[0])).toBe('{not json')
  })

  it('never reuses the id of a deleted scenario', async () => {
    const first = await storage.saveScenario('first', INPUTS)
    const second = await storage.saveScenario('second', INPUTS)
    await storage.deleteScenario(second)
    const third = await storage.saveScenario('third', INPUTS)
    expect(third).not.toBe(second)
    expect(third).toBe(second + 1)
    expect(first).toBe(1)
  })

  it('keeps the counter across a delete of every scenario', async () => {
    const only = await storage.saveScenario('only', INPUTS)
    await storage.deleteScenario(only)
    expect(await storage.listScenarios()).toEqual([])
    expect(await storage.saveScenario('next', INPUTS)).toBe(only + 1)
  })

  it('migrates a legacy bare-array scenarios file', async () => {
    files.set(
      'scenarios.json',
      JSON.stringify([
        { id: 1, name: 'legacy one', updatedAt: '2026-01-01T00:00:00.000Z', data: INPUTS },
        { id: 4, name: 'legacy two', updatedAt: '2026-01-02T00:00:00.000Z', data: INPUTS },
      ]),
    )
    expect((await storage.listScenarios()).map((s) => s.name)).toEqual(['legacy two', 'legacy one'])
    // Counter picks up after the highest legacy id, and persists in the new shape
    expect(await storage.saveScenario('new one', INPUTS)).toBe(5)
    expect(JSON.parse(files.get('scenarios.json')!)).toHaveProperty('nextId', 6)
  })

  it('folds a v0.1.x active.json into the list model on load', async () => {
    // A file written before spending phases and life expenses became lists
    const legacy = {
      ...INPUTS,
      spendPhases: undefined,
      lifeExpenses: undefined,
      spendPhase1Label: 'Go-go', spendPhase1Amount: 90000, spendPhase1StartAge: 60, spendPhase1EndAge: 70,
      spendPhase2Label: 'No-go', spendPhase2Amount: 70000, spendPhase2StartAge: 70, spendPhase2EndAge: 90,
      spendPhase3Label: 'Phase 3', spendPhase3Amount: 0, spendPhase3StartAge: 0, spendPhase3EndAge: 0,
      exp1Label: 'Roof', exp1Amount: 25000, exp1P1Age: 47,
      exp2Label: 'Major Expense 2', exp2Amount: 0, exp2P1Age: 0,
    }
    files.set('active.json', JSON.stringify(legacy))

    const loaded = await storage.loadActive()
    expect(loaded?.spendPhases).toEqual([
      { label: 'Go-go', amount: 90000, startAge: 60, endAge: 70 },
      { label: 'No-go', amount: 70000, startAge: 70, endAge: 90 },
    ])
    expect(loaded?.lifeExpenses).toEqual([{ label: 'Roof', amount: 25000, person: 'p1', age: 47 }])
  })

  it('drops the numbered scalars once folded, so the two cannot drift', async () => {
    files.set('active.json', JSON.stringify({
      ...INPUTS,
      spendPhases: undefined,
      spendPhase1Label: 'Go-go', spendPhase1Amount: 90000, spendPhase1StartAge: 60, spendPhase1EndAge: 70,
      exp1Label: 'Roof', exp1Amount: 25000, exp1P1Age: 47,
    }))
    const loaded = (await storage.loadActive()) as unknown as Record<string, unknown>
    expect(loaded).not.toHaveProperty('spendPhase1Amount')
    expect(loaded).not.toHaveProperty('exp1Amount')
  })

  it('migrates a legacy scenario when it is loaded', async () => {
    files.set('scenarios.json', JSON.stringify([
      {
        id: 1,
        name: 'legacy',
        updatedAt: '2026-01-01T00:00:00.000Z',
        data: {
          ...INPUTS,
          spendPhases: undefined,
          spendPhase1Label: 'Travel', spendPhase1Amount: 95000, spendPhase1StartAge: 62, spendPhase1EndAge: 72,
        },
      },
    ]))
    const loaded = await storage.loadScenario(1)
    expect(loaded?.spendPhases).toEqual([
      { label: 'Travel', amount: 95000, startAge: 62, endAge: 72 },
    ])
  })

  it('leaves an already-migrated plan untouched', async () => {
    const current = {
      ...INPUTS,
      spendPhases: [{ label: 'Kept', amount: 50000, startAge: 60, endAge: 70 }],
      lifeExpenses: [{ label: 'Kept', amount: 1000, person: 'p1', age: 50 }],
    }
    files.set('active.json', JSON.stringify(current))
    const loaded = await storage.loadActive()
    expect(loaded?.spendPhases).toEqual(current.spendPhases)
    expect(loaded?.lifeExpenses).toEqual(current.lifeExpenses)
  })

  it('stamps the schema version so future migrations can branch on it', () => {
    const migrated = migrateInputs({ ...INPUTS }) as unknown as Record<string, unknown>
    expect(migrated.schemaVersion).toBe(SCHEMA_VERSION)
  })

  it('v2 → v3: extends a pre-5-tier IRMAA plan to the shipped schedule', () => {
    const out = migrateInputs({
      ...INPUTS,
      irmaaMFJThresholds: [212_000, 266_000, 334_000, 750_000] as never,
      irmaaSingleThresholds: [106_000, 133_000, 167_000, 375_000] as never,
      irmaaPartBSurcharges: [0, 74, 187, 300, 413.4] as never,
      irmaaPartDSurcharges: [0, 12.9, 33.3, 53.8, 74.2] as never,
    })
    expect(out.irmaaMFJThresholds).toEqual(DEF.irmaaMFJThresholds)
    expect(out.irmaaSingleThresholds).toEqual(DEF.irmaaSingleThresholds)
    expect(out.irmaaPartBSurcharges).toEqual(DEF.irmaaPartBSurcharges)
    expect(out.irmaaPartDSurcharges).toEqual(DEF.irmaaPartDSurcharges)
  })

  it('v3: leaves a correctly-sized custom IRMAA schedule untouched', () => {
    const custom: Partial<FireInputs> = {
      irmaaMFJThresholds: [220_000, 275_000, 345_000, 415_000, 760_000],
      irmaaSingleThresholds: [110_000, 138_000, 172_000, 206_000, 505_000],
      irmaaPartBSurcharges: [0, 82, 203, 325, 447, 488],
      irmaaPartDSurcharges: [0, 15, 38, 61, 84, 92],
    }
    const out = migrateInputs({ ...INPUTS, ...custom })
    expect(out.irmaaMFJThresholds).toEqual(custom.irmaaMFJThresholds)
    expect(out.irmaaPartDSurcharges).toEqual(custom.irmaaPartDSurcharges)
  })

  it('is idempotent — migrating twice is the same as once', () => {
    const once = migrateInputs({
      ...INPUTS,
      spendPhases: undefined as never,
      spendPhase1Label: 'A', spendPhase1Amount: 1000, spendPhase1StartAge: 60, spendPhase1EndAge: 70,
    })
    expect(migrateInputs(once)).toEqual(once)
  })

  it('drops half-specified legacy phases rather than importing them broken', () => {
    const out = migrateInputs({
      ...INPUTS,
      spendPhases: undefined as never,
      spendPhase1Label: 'No ages', spendPhase1Amount: 50000, spendPhase1StartAge: 0, spendPhase1EndAge: 0,
      spendPhase2Label: 'Inverted', spendPhase2Amount: 50000, spendPhase2StartAge: 70, spendPhase2EndAge: 65,
    })
    expect(out.spendPhases).toEqual([])
  })

  it('loads a legacy scenario by its original id', async () => {
    files.set(
      'scenarios.json',
      JSON.stringify([
        { id: 7, name: 'legacy', updatedAt: '2026-01-01T00:00:00.000Z', data: { ...INPUTS, p1Salary: 4242 } },
      ]),
    )
    expect((await storage.loadScenario(7))?.p1Salary).toBe(4242)
  })
})

describe('v5 → v6 migration: life events name their person', () => {
  const old = (list: unknown) => ({ ...INPUTS, schemaVersion: 5, lifeExpenses: list, windfalls: list }) as unknown as FireInputs & { schemaVersion?: number }

  it('turns a Person 1 age into an owner and an age, on expenses and windfalls', () => {
    const out = migrateInputs(old([{ label: 'Roof', amount: 25_000, p1Age: 47 }]))
    expect(out.lifeExpenses).toEqual([{ label: 'Roof', amount: 25_000, person: 'p1', age: 47 }])
    expect(out.windfalls).toEqual([{ label: 'Roof', amount: 25_000, person: 'p1', age: 47 }])
  })

  it('leaves an entry that already names its owner alone, and is idempotent', () => {
    const entry = { label: 'Tuition', amount: 9_000, person: 'p2', age: 40 }
    const once = migrateInputs(old([entry]))
    expect(once.lifeExpenses).toEqual([entry])
    expect(migrateInputs(once as never)).toEqual(once)
  })
})

describe('v3 → v4 migration: legacy account-field rename-fold', () => {
  beforeEach(() => files.clear())

  // A genuinely pre-migration file never had the new field names at all — DEF/INPUTS
  // already reflect the v4 shape, so those keys must be dropped, not just
  // shadowed, or the guarded-by-presence rename-fold (new key present -> skip) never fires.
  const NEW_KEYS = [
    'p1Trad401kBalance', 'p1RothIraBalance', 'p1TaxableBalance', 'p1HsaBalance', 'p1CashBalance',
    'p2Trad401kBalance', 'p2RothIraBalance', 'p2TaxableBalance', 'p2HsaBalance', 'p2CashBalance',
    'irsIraLimit',
  ]
  const legacyActive = (overrides: Record<string, unknown> = {}) => {
    const base = { ...INPUTS } as Record<string, unknown>
    for (const k of NEW_KEYS) delete base[k]
    return {
      ...base,
      schemaVersion: 3,
      p1k401: 100000, p1Roth: 20000, p1Taxable: 30000, p1HSA: 5000, p1Cash: 1000,
      p2k401: 80000, p2Roth: 15000, p2Taxable: 25000, p2HSA: 4000, p2Cash: 500,
      irsRothLimit: 7500,
      ...overrides,
    }
  }

  it('renames all 5 balance fields + irsRothLimit on active.json, dollar-preserving', async () => {
    files.set('active.json', JSON.stringify(legacyActive()))
    const loaded = (await storage.loadActive()) as unknown as Record<string, unknown>
    expect(loaded.p1Trad401kBalance).toBe(100000)
    expect(loaded.p1RothIraBalance).toBe(20000)
    expect(loaded.p1TaxableBalance).toBe(30000)
    expect(loaded.p1HsaBalance).toBe(5000)
    expect(loaded.p1CashBalance).toBe(1000)
    expect(loaded.p2Trad401kBalance).toBe(80000)
    expect(loaded.p2RothIraBalance).toBe(15000)
    expect(loaded.p2TaxableBalance).toBe(25000)
    expect(loaded.p2HsaBalance).toBe(4000)
    expect(loaded.p2CashBalance).toBe(500)
    expect(loaded.irsIraLimit).toBe(7500)
    for (const oldKey of ['p1k401', 'p1Roth', 'p1Taxable', 'p1HSA', 'p1Cash', 'p2k401', 'p2Roth', 'p2Taxable', 'p2HSA', 'p2Cash', 'irsRothLimit']) {
      expect(loaded).not.toHaveProperty(oldKey)
    }
  })

  it('migrates 3 independent scenario records, each dollar-preserving', async () => {
    files.set('scenarios.json', JSON.stringify({
      nextId: 4,
      records: [
        { id: 1, name: 'A', updatedAt: '2026-01-01T00:00:00.000Z', data: legacyActive({ p1k401: 111, p1Roth: 222 }) },
        { id: 2, name: 'B', updatedAt: '2026-01-02T00:00:00.000Z', data: legacyActive({ p1k401: 0, p1Roth: 333 }) },
        { id: 3, name: 'C', updatedAt: '2026-01-03T00:00:00.000Z', data: legacyActive({ p2k401: 444, p2Cash: 0 }) },
      ],
    }))
    const one = (await storage.loadScenario(1)) as unknown as Record<string, unknown>
    const two = (await storage.loadScenario(2)) as unknown as Record<string, unknown>
    const three = (await storage.loadScenario(3)) as unknown as Record<string, unknown>
    expect(one.p1Trad401kBalance).toBe(111)
    expect(one.p1RothIraBalance).toBe(222)
    expect(two.p1Trad401kBalance).toBe(0)
    expect(two.p1RothIraBalance).toBe(333)
    expect(three.p2Trad401kBalance).toBe(444)
    expect(three.p2CashBalance).toBe(0)
  })

  it('is idempotent — migrating an already-migrated file changes nothing', async () => {
    files.set('active.json', JSON.stringify(legacyActive()))
    const once = await storage.loadActive()
    const twice = migrateInputs(once as unknown as FireInputs & { schemaVersion?: number })
    expect(twice).toEqual(once)
  })

  it('is null/undefined-safe through the zustand-persist migrate: callback shape', () => {
    // Mirrors store.ts's persist `migrate:` callback body exactly (src/state/store.ts:53-56).
    const migrateWithRenameFold = (persisted: unknown): { inputs?: FireInputs } => {
      const p = persisted as { inputs?: FireInputs } | null | undefined
      return p?.inputs ? { inputs: migrateInputs(p.inputs as never) } : (p ?? {})
    }
    expect(() => migrateWithRenameFold(null)).not.toThrow()
    expect(() => migrateWithRenameFold(undefined)).not.toThrow()
    expect(migrateWithRenameFold(null).inputs).toBeUndefined()
    expect(migrateWithRenameFold(undefined).inputs).toBeUndefined()
    const persisted = { inputs: legacyActive() as unknown as FireInputs }
    const result = migrateWithRenameFold(persisted) as unknown as Record<string, unknown>
    expect((result.inputs as unknown as Record<string, unknown>).p1Trad401kBalance).toBe(100000)
  })

  it('produces the same calcProjection output as an equivalent already-current file', async () => {
    const { calcProjection } = await import('../calc/projection')
    files.set('active.json', JSON.stringify(legacyActive()))
    const migrated = await storage.loadActive()
    const rowsFromMigrated = calcProjection(migrated as FireInputs)

    const equivalentCurrent: FireInputs = {
      ...INPUTS,
      p1Trad401kBalance: 100000, p1RothIraBalance: 20000, p1TaxableBalance: 30000, p1HsaBalance: 5000, p1CashBalance: 1000,
      p2Trad401kBalance: 80000, p2RothIraBalance: 15000, p2TaxableBalance: 25000, p2HsaBalance: 4000, p2CashBalance: 500,
      irsIraLimit: 7500,
    }
    const rowsFromCurrent = calcProjection(equivalentCurrent)
    expect(rowsFromMigrated[0].combined).toBeCloseTo(rowsFromCurrent[0].combined, 6)
    expect(rowsFromMigrated[0].p1Total).toBeCloseTo(rowsFromCurrent[0].p1Total, 6)
  })
})

// ── Migration safety: timestamped backup before the first migrating write ─────────────
describe('migration safety: backup before first migrating write', () => {
  beforeEach(() => files.clear())

  it('writes a timestamped backup of active.json before returning migrated data', async () => {
    const legacy = { ...INPUTS, schemaVersion: 3, p1k401: 55555 } as Record<string, unknown>
    delete legacy.p1Trad401kBalance
    files.set('active.json', JSON.stringify(legacy))
    await storage.loadActive()
    const backupKeys = [...files.keys()].filter((k) => /^active\..+\.json$/.test(k))
    expect(backupKeys.length).toBeGreaterThanOrEqual(1)
    const backupContent = JSON.parse(files.get(backupKeys[0])!)
    expect(backupContent.p1k401).toBe(55555)
    expect(backupContent).not.toHaveProperty('p1Trad401kBalance')
  })

  it('writes a timestamped backup of scenarios.json before returning a migrating record', async () => {
    const legacy = { ...INPUTS, schemaVersion: 3, p1Roth: 9999 } as Record<string, unknown>
    delete legacy.p1RothIraBalance
    files.set('scenarios.json', JSON.stringify({
      nextId: 2,
      records: [{ id: 1, name: 'legacy', updatedAt: '2026-01-01T00:00:00.000Z', data: legacy }],
    }))
    await storage.loadScenario(1)
    const backupKeys = [...files.keys()].filter((k) => /^scenarios\..+\.json$/.test(k))
    expect(backupKeys.length).toBeGreaterThanOrEqual(1)
    const backupContent = JSON.parse(files.get(backupKeys[0])!)
    expect(backupContent.records[0].data.p1Roth).toBe(9999)
  })

  it('does not back up a file already at the current schema version', async () => {
    files.set('active.json', JSON.stringify({ ...INPUTS, schemaVersion: SCHEMA_VERSION }))
    await storage.loadActive()
    const backupKeys = [...files.keys()].filter((k) => /^active\..+\.json$/.test(k))
    expect(backupKeys.length).toBe(0)
  })

  it('still backs up a v0.1.x file with no schemaVersion stamp at all (treated as needing migration)', async () => {
    // INPUTS itself carries no schemaVersion property — the same shape a v0.1.x file has.
    files.set('active.json', JSON.stringify(INPUTS))
    await storage.loadActive()
    const backupKeys = [...files.keys()].filter((k) => /^active\..+\.json$/.test(k))
    expect(backupKeys.length).toBeGreaterThanOrEqual(1)
  })

  it('loadScenario persists the migrated record back to disk, so a repeat read-only load does not re-back-up', async () => {
    const legacy = { ...INPUTS, schemaVersion: 3, p1Roth: 4444 } as Record<string, unknown>
    delete legacy.p1RothIraBalance
    files.set('scenarios.json', JSON.stringify({
      nextId: 2,
      records: [{ id: 1, name: 'legacy', updatedAt: '2026-01-01T00:00:00.000Z', data: legacy }],
    }))
    await storage.loadScenario(1)
    const afterFirstLoad = JSON.parse(files.get('scenarios.json')!)
    expect(afterFirstLoad.records[0].data.schemaVersion).toBe(SCHEMA_VERSION)
    expect(afterFirstLoad.records[0].data.p1RothIraBalance).toBe(4444)

    await storage.loadScenario(1)
    const backupKeys = [...files.keys()].filter((k) => /^scenarios\.\d{4}-.+\.json$/.test(k))
    expect(backupKeys.length).toBe(1)
  })
})

describe('stateTaxSelection persistence', () => {
  beforeEach(() => files.clear())

  const editedCA = (): StateTaxSnapshot =>
    editStateTaxFigure(materializeStateSnapshot('CA'), 'mfj', { kind: 'rate', index: 1 }, 0.03) as StateTaxSnapshot

  const withoutStateKeys = (): Record<string, unknown> => {
    const legacy = { ...INPUTS, schemaVersion: SCHEMA_VERSION } as Record<string, unknown>
    delete legacy.stateTaxSelection
    delete legacy.effectiveNonStateTaxRate
    return legacy
  }

  it('round-trips a snapshot (figures, tableYear, base) through active.json', async () => {
    const snap = editedCA()
    await storage.saveActive({ ...INPUTS, stateTaxSelection: snap })
    const loaded = await storage.loadActive()
    expect(loaded?.stateTaxSelection).toEqual(snap)
    expect((loaded?.stateTaxSelection as StateTaxSnapshot).figures.mfj.brackets[1]!.rate).toBe(0.03)
    expect((loaded?.stateTaxSelection as StateTaxSnapshot).base.mfj.brackets[1]!.rate).toBe(0.02)
  })

  it("round-trips 'custom' and null through active.json", async () => {
    await storage.saveActive({ ...INPUTS, stateTaxSelection: 'custom' })
    expect((await storage.loadActive())?.stateTaxSelection).toBe('custom')
    await storage.saveActive({ ...INPUTS, stateTaxSelection: null })
    expect((await storage.loadActive())?.stateTaxSelection).toBeNull()
  })

  it('round-trips a snapshot and custom through scenarios, independently per scenario', async () => {
    const snap = editedCA()
    const a = await storage.saveScenario('state', { ...INPUTS, stateTaxSelection: snap })
    const b = await storage.saveScenario('custom', { ...INPUTS, stateTaxSelection: 'custom' })
    expect((await storage.loadScenario(a))?.stateTaxSelection).toEqual(snap)
    expect((await storage.loadScenario(b))?.stateTaxSelection).toBe('custom')
  })

  it('an old active.json without the key needs no migration and gains null from the DEF merge', async () => {
    files.set('active.json', JSON.stringify(withoutStateKeys()))
    const loaded = await storage.loadActive()
    expect(loaded).not.toBeNull()
    expect(loaded).not.toHaveProperty('stateTaxSelection')
    expect([...files.keys()].filter((k) => /^active\..+\.json$/.test(k))).toEqual([])
    const merged: FireInputs = { ...DEF, ...loaded }
    expect(merged.stateTaxSelection).toBeNull()
    expect(merged.effectiveNonStateTaxRate).toBe(0)
  })

  it('an old active.json without the head-of-household figures gains the shipped ones from the DEF merge', async () => {
    const old: Record<string, unknown> = { ...INPUTS, schemaVersion: SCHEMA_VERSION }
    delete old.stdDeductionHoH
    delete old.taxBracketsHoH
    delete old.ltcgBracketsHoH
    files.set('active.json', JSON.stringify(old))
    const loaded = await storage.loadActive()
    expect(loaded).not.toBeNull()
    expect(loaded).not.toHaveProperty('stdDeductionHoH')
    const merged: FireInputs = { ...DEF, ...loaded }
    expect(merged.stdDeductionHoH).toBe(DEF.stdDeductionHoH)
    expect(merged.taxBracketsHoH).toEqual(DEF.taxBracketsHoH)
    expect(merged.ltcgBracketsHoH).toEqual(DEF.ltcgBracketsHoH)
  })

  it('bootstrapInputs loads an old active.json into the store with the key unset', async () => {
    files.set('active.json', JSON.stringify(withoutStateKeys()))
    const { bootstrapInputs, useInputsStore } = await import('./store')
    await bootstrapInputs()
    expect(useInputsStore.getState().inputs.stateTaxSelection).toBeNull()
    expect(useInputsStore.getState().inputs.p1Name).toBe('Test')
  })

  it('an old scenario without the key merges to unset and projects identically to custom', async () => {
    const { calcProjection } = await import('../calc/projection')
    const id = await storage.saveScenario('old', INPUTS)
    const file = JSON.parse(files.get('scenarios.json')!)
    delete file.records[0].data.stateTaxSelection
    files.set('scenarios.json', JSON.stringify(file))

    const loaded = await storage.loadScenario(id)
    expect(loaded).not.toHaveProperty('stateTaxSelection')
    const unset: FireInputs = { ...DEF, ...loaded }
    expect(unset.stateTaxSelection).toBeNull()
    expect(calcProjection(unset)).toEqual(calcProjection({ ...unset, stateTaxSelection: 'custom' }))
  })
})


// ── Persistence hardening ───────────────────────────────────────────────────────────────
const STAMP = (n: number) => `2025-01-${String(n).padStart(2, '0')}T00-00-00-000Z`
const names = () => [...files.keys()]

describe('atomic writes', () => {
  beforeEach(() => files.clear())

  it('leaves no .tmp file behind after a save', async () => {
    await storage.saveActive(INPUTS)
    expect(names().filter((k) => k.endsWith('.tmp'))).toEqual([])
    expect(JSON.parse(files.get('active.json')!).p1Name).toBe('Test')
  })

  it('reports a failed rename instead of writing the live file in place, and cleans up the tmp file', async () => {
    await storage.saveActive(INPUTS)
    const before = files.get('active.json')
    fault.rename = true
    await expect(storage.saveActive({ ...INPUTS, p1Name: 'Changed' })).rejects.toThrow('rename failed')
    expect(files.get('active.json')).toBe(before)
    expect(names().filter((k) => k.endsWith('.tmp'))).toEqual([])
  })

  it('stamps the schema version on the first save, so the next load takes no pre-upgrade backup', async () => {
    files.clear()
    await storage.saveActive(INPUTS)
    expect(JSON.parse(files.get('active.json')!).schemaVersion).toBe(SCHEMA_VERSION)
    await storage.loadActive()
    expect(names().filter((k) => /^active\.\d{4}/.test(k))).toEqual([])
  })
})

describe('read outcomes and session backup', () => {
  beforeEach(() => files.clear())

  it('keeps a corrupt active.json as .corrupt-*, and the good .bak survives the next save', async () => {
    files.set('active.json', '{garbage')
    files.set('active.bak.json', JSON.stringify({ ...INPUTS, p1Salary: 4242 }))

    const err = await storage.loadActive().catch((e) => e)
    expect(err).toBeInstanceOf(StorageCorruptError)
    expect((err.recovered as FireInputs).p1Salary).toBe(4242)
    const kept = names().filter((k) => k.startsWith('active.corrupt-'))
    expect(kept).toHaveLength(1)
    expect(files.get(kept[0])).toBe('{garbage')

    await storage.saveActive({ ...INPUTS, p1Salary: 1 })
    expect(JSON.parse(files.get('active.bak.json')!).p1Salary).toBe(4242)
    expect(JSON.parse(files.get('active.json')!).p1Salary).toBe(1)
  })

  it('treats a parseable non-object active.json as corrupt', async () => {
    files.set('active.json', '[]')
    await expect(storage.loadActive()).rejects.toBeInstanceOf(StorageCorruptError)
    expect(names().some((k) => k.startsWith('active.corrupt-'))).toBe(true)
  })

  it('copies a cleanly-read active.json to .bak before the first write only', async () => {
    files.set('active.json', JSON.stringify({ ...INPUTS, schemaVersion: SCHEMA_VERSION, p1Salary: 10 }))
    await storage.loadActive()
    await storage.saveActive({ ...INPUTS, p1Salary: 20 })
    await storage.saveActive({ ...INPUTS, p1Salary: 30 })
    expect(JSON.parse(files.get('active.bak.json')!).p1Salary).toBe(10)
    expect(JSON.parse(files.get('active.json')!).p1Salary).toBe(30)
  })

  it('does not treat an I/O error as a missing file, and refuses to overwrite it', async () => {
    files.set('active.json', JSON.stringify({ ...INPUTS, p1Salary: 7 }))
    fault.readText = (p) => p === 'active.json'
    await expect(storage.loadActive()).rejects.toBeInstanceOf(StorageUnavailableError)
    await expect(storage.saveActive(INPUTS)).rejects.toBeInstanceOf(StorageUnavailableError)
    expect(JSON.parse(files.get('active.json')!).p1Salary).toBe(7)
  })

  it('does not write over a corrupt file it failed to preserve', async () => {
    files.set('active.json', '{garbage')
    const real = files.set.bind(files)
    vi.spyOn(files, 'set').mockImplementation((k, v) => {
      if (k.includes('.corrupt-')) throw new Error('disk full')
      return real(k, v)
    })
    await expect(storage.loadActive()).rejects.toBeInstanceOf(StorageUnavailableError)
    await expect(storage.saveActive(INPUTS)).rejects.toBeInstanceOf(StorageUnavailableError)
    expect(files.get('active.json')).toBe('{garbage')
    vi.restoreAllMocks()
  })
})

describe('loadScenarios', () => {
  beforeEach(() => { files.clear(); setNoticeHandler(() => {}) })

  const reads = () => {
    const seen: string[] = []
    fault.readText = (path) => { seen.push(path); return false }
    return seen
  }

  it('returns each plan as loadScenario would, from one read of the file', async () => {
    const a = await storage.saveScenario('a', { ...INPUTS, p1Salary: 81_000 })
    const b = await storage.saveScenario('b', { ...INPUTS, p1Salary: 82_000 })
    const seen = reads()
    const plans = await storage.loadScenarios([a, b, 99])
    expect(seen).toEqual(['scenarios.json'])
    expect([...plans.keys()]).toEqual([a, b])
    expect(plans.get(b)).toEqual(await storage.loadScenario(b))
  })

  it('migrates several old records with one backup and one write, dropping nothing', async () => {
    const old = (v: number) => ({ ...INPUTS, p1RothIraBalance: undefined, schemaVersion: 3, p1Roth: v })
    const rec = (id: number, v: number) => ({ id, name: `s${id}`, updatedAt: '2026-01-02T00:00:00.000Z', data: old(v) })
    files.set('scenarios.json', JSON.stringify({ nextId: 4, records: [rec(1, 1000), rec(2, 2000), rec(3, 3000)] }))
    let writes = 0
    fault.writeText = (path) => { if (path === 'scenarios.json.tmp') writes++; return false }
    const plans = await storage.loadScenarios([1, 2])
    expect([plans.get(1)?.p1RothIraBalance, plans.get(2)?.p1RothIraBalance]).toEqual([1000, 2000])
    expect(writes).toBe(1)
    const kept = JSON.parse(files.get('scenarios.json')!)
    expect(kept.nextId).toBe(4)
    expect(kept.records).toHaveLength(3)
    expect(kept.records[2].data.p1Roth).toBe(3000)
    expect([...files.keys()].filter((n) => /^scenarios\.\d{4}-/.test(n))).toHaveLength(1)
  })

  it('leaves the file as it was when that write fails part-way', async () => {
    const before = JSON.stringify({ nextId: 2, records: [{ id: 1, name: 's', updatedAt: '2026-01-02T00:00:00.000Z', data: { ...INPUTS, schemaVersion: 3 } }] })
    files.set('scenarios.json', before)
    fault.rename = true
    await expect(storage.loadScenarios([1])).rejects.toThrow('rename failed')
    expect(files.get('scenarios.json')).toBe(before)
  })
})

describe('scenarios: corruption, recovery and serialization', () => {
  const notices: string[] = []
  beforeEach(() => {
    files.clear()
    notices.length = 0
    setNoticeHandler((m) => notices.push(m))
  })

  it('recovers from scenarios.bak.json, preserves the bad file, and says so once', async () => {
    const good = { nextId: 3, records: [{ id: 2, name: 'kept', updatedAt: '2026-01-01T00:00:00.000Z', data: INPUTS }] }
    files.set('scenarios.bak.json', JSON.stringify(good))
    files.set('scenarios.json', '{oops')
    expect((await storage.listScenarios()).map((s) => s.name)).toEqual(['kept'])
    await storage.listScenarios()
    expect(notices).toHaveLength(1)
    expect(names().filter((k) => k.startsWith('scenarios.corrupt-'))).toHaveLength(1)
    expect(await storage.saveScenario('next', INPUTS)).toBe(3)
    expect(JSON.parse(files.get('scenarios.bak.json')!).records).toHaveLength(1)
  })

  it('vets the backup it falls back to, so a null or partial record in it cannot break every scenario operation', async () => {
    const kept = { id: 2, name: 'kept', updatedAt: '2026-01-01T00:00:00.000Z', data: INPUTS }
    files.set('scenarios.bak.json', JSON.stringify({ nextId: 5, records: [kept, null, { id: 4, name: 'no date', data: INPUTS }] }))
    files.set('scenarios.json', '{truncat')
    expect((await storage.listScenarios()).map((s) => s.name)).toEqual(['kept'])
    expect(await storage.saveScenario('next', INPUTS)).toBe(5)
    expect((await storage.listScenarios()).map((s) => s.name).sort()).toEqual(['kept', 'next'])
  })

  it('starts empty with a notice when there is no usable backup', async () => {
    files.set('scenarios.json', '{oops')
    expect(await storage.listScenarios()).toEqual([])
    expect(notices).toHaveLength(1)
  })

  it('reports an unreadable scenarios file instead of treating it as empty', async () => {
    files.set('scenarios.json', JSON.stringify({ nextId: 2, records: [{ id: 1, name: 'x', updatedAt: 'a', data: INPUTS }] }))
    fault.readText = (p) => p === 'scenarios.json'
    await expect(storage.listScenarios()).rejects.toBeInstanceOf(StorageUnavailableError)
    expect(notices).toHaveLength(1)
    await expect(storage.saveScenario('y', INPUTS)).rejects.toBeInstanceOf(StorageUnavailableError)
    expect(JSON.parse(files.get('scenarios.json')!).records).toHaveLength(1)
  })

  it('serializes concurrent scenario writes: distinct ids, nothing lost', async () => {
    const ids = await Promise.all([1, 2, 3, 4, 5].map((n) => storage.saveScenario(`s${n}`, INPUTS)))
    expect(new Set(ids).size).toBe(5)
    expect(await storage.listScenarios()).toHaveLength(5)
  })

  it('rebuilds a missing nextId from the records, so new ids stay unique and usable', async () => {
    const rec = (id: number, name: string) => ({ id, name, updatedAt: '2026-01-01T00:00:00.000Z', data: INPUTS })
    files.set('scenarios.json', JSON.stringify({ records: [rec(3, 'three'), rec(1, 'one')] }))
    const id = await storage.saveScenario('new', INPUTS)
    expect(id).toBe(4)
    expect(JSON.parse(files.get('scenarios.json')!).nextId).toBe(5)
    await storage.renameScenario(id, 'renamed')
    expect((await storage.listScenarios()).find((s) => s.id === id)?.name).toBe('renamed')
    expect((await storage.loadScenario(id))?.p1Name).toBe('Test')
    await storage.deleteScenario(id)
    expect((await storage.listScenarios()).map((s) => s.id).sort()).toEqual([1, 3])
  })

  it('ignores a stale nextId that would reuse an existing id', async () => {
    files.set('scenarios.json', JSON.stringify({ nextId: 2, records: [{ id: 5, name: 'x', updatedAt: 'a', data: INPUTS }] }))
    expect(await storage.saveScenario('y', INPUTS)).toBe(6)
  })

  it('keeps a valid nextId above the records, so a deleted id is never reused', async () => {
    files.set('scenarios.json', JSON.stringify({ nextId: 9, records: [{ id: 2, name: 'x', updatedAt: 'a', data: INPUTS }] }))
    expect(await storage.saveScenario('y', INPUTS)).toBe(9)
  })

  it('serializes a delete racing a duplicate', async () => {
    const a = await storage.saveScenario('a', INPUTS)
    const b = await storage.saveScenario('b', INPUTS)
    await Promise.all([storage.deleteScenario(a), storage.duplicateScenario(b, 'b copy')])
    expect((await storage.listScenarios()).map((s) => s.name).sort()).toEqual(['b', 'b copy'])
  })
})

describe('backup retention', () => {
  beforeEach(() => files.clear())

  const decoys = [
    'active.json',
    'active.bak.json',
    'scenarios.json',
    'scenarios.bak.json',
    'active.json.tmp',
    'legacy-scenarios.db.bak',
    'active.corrupt-hand-made.json',
    'active.corrupt-2025-01-01.json',
    'my-active.corrupt-2025-01-01T00-00-00-000Z.json',
  ]

  it('keeps the newest 5 .corrupt-* files per file and touches nothing else', async () => {
    for (let n = 1; n <= 7; n++) files.set(`active.corrupt-${STAMP(n)}.json`, '{}')
    for (const d of decoys) files.set(d, 'keep')
    files.set('active.json', '{garbage')
    await storage.loadActive().catch(() => {})
    const corrupt = names().filter((k) => /^active\.corrupt-\d{4}-/.test(k))
    expect(corrupt.filter((k) => k.includes('T')).length).toBe(5)
    expect(names()).not.toContain(`active.corrupt-${STAMP(1)}.json`)
    expect(names()).not.toContain(`active.corrupt-${STAMP(2)}.json`)
    expect(names()).not.toContain(`active.corrupt-${STAMP(3)}.json`)
    expect(names()).toContain(`active.corrupt-${STAMP(4)}.json`)
    for (const d of decoys.filter((d) => d !== 'active.json')) expect(files.get(d)).toBe('keep')
  })

  it('keeps the newest 3 pre-migration backups', async () => {
    for (let n = 1; n <= 5; n++) files.set(`active.${STAMP(n)}.json`, '{}')
    for (const d of decoys) files.set(d, 'keep')
    files.set('active.json', JSON.stringify(INPUTS))
    await storage.loadActive()
    const stamped = names().filter((k) => /^active\.\d{4}-\d{2}-\d{2}T[\d-]+Z\.json$/.test(k))
    expect(stamped).toHaveLength(3)
    expect(names()).not.toContain(`active.${STAMP(1)}.json`)
    for (const d of decoys.filter((d) => d !== 'active.json')) expect(files.get(d)).toBe('keep')
  })

  it('a failing remove does not fail the operation that triggered the prune', async () => {
    for (let n = 1; n <= 7; n++) files.set(`scenarios.corrupt-${STAMP(n)}.json`, '{}')
    files.set('scenarios.json', '{oops')
    fault.remove = true
    await expect(storage.listScenarios()).resolves.toEqual([])
    expect(await storage.saveScenario('still works', INPUTS)).toBe(1)
  })

  it('takes at most one pre-migration backup of a file per session', async () => {
    vi.useFakeTimers({ toFake: ['Date'] })
    try {
      const legacy = (roth: number) => {
        const d = { ...INPUTS, schemaVersion: 3, p1Roth: roth } as Record<string, unknown>
        delete d.p1RothIraBalance
        return d
      }
      files.set('scenarios.json', JSON.stringify({
        nextId: 3,
        records: [
          { id: 1, name: 'a', updatedAt: '2026-01-01T00:00:00.000Z', data: legacy(1) },
          { id: 2, name: 'b', updatedAt: '2026-01-01T00:00:00.000Z', data: legacy(2) },
        ],
      }))
      vi.setSystemTime(new Date('2026-03-01T00:00:00.000Z'))
      await storage.loadScenario(1)
      vi.setSystemTime(new Date('2026-03-01T00:00:20.000Z'))
      await storage.loadScenario(2)
      expect(names().filter((k) => /^scenarios\.\d{4}-/.test(k))).toHaveLength(1)
    } finally {
      vi.useRealTimers()
    }
  })
})


describe('scenario load across a year boundary', () => {
  beforeEach(() => files.clear())

  it('storage.loadScenario then deriveAges (useAppStore.loadScenario) stamps the calendar year', async () => {
    const { deriveAges } = await import('./store')
    const id = await storage.saveScenario('stale', { ...INPUTS, currentYear: 2026, p1BirthYear: 1980 })
    vi.useFakeTimers({ toFake: ['Date'] })
    try {
      vi.setSystemTime(new Date(2027, 0, 2, 12))
      const data = await storage.loadScenario(id)
      const out = deriveAges({ ...DEF, ...data! })
      expect(out.currentYear).toBe(2027)
      expect(out.p1Age).toBe(2027 - 1980)
    } finally {
      vi.useRealTimers()
    }
  })
})

describe('the year a scenario or import has balances from', () => {
  beforeEach(() => {
    files.clear()
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(new Date(2029, 2, 1, 12))
  })
  afterEach(() => { vi.useRealTimers() })

  const saved = (o: Record<string, unknown>): Record<string, unknown> =>
    ({ ...INPUTS, p1CashBalance: 5_000, schemaVersion: SCHEMA_VERSION, ...o })
  const yearOfScenario = async (data: Record<string, unknown>, updatedAt = '2028-06-01T12:00:00.000Z') => {
    files.set('scenarios.json', JSON.stringify({ nextId: 2, records: [{ id: 1, name: 's', updatedAt, data }] }))
    return (await storage.loadScenario(1))!.balancesYear
  }
  const yearOfImport = (data: Record<string, unknown>) => {
    const r = parseImportedPlan(JSON.stringify(data))
    if (!r.ok) throw new Error(r.error)
    expect([r.dropped, r.changed]).toEqual([[], []])
    return r.inputs.balancesYear
  }

  it('its own stamp comes first', async () => {
    expect(await yearOfScenario(saved({ balancesYear: 2026, currentYear: 2027 }))).toBe(2026)
    expect(yearOfImport(saved({ balancesYear: 2026, currentYear: 2027 }))).toBe(2026)
  })

  it('without one, the year the plan was last open, which a later rename does not move', async () => {
    expect(await yearOfScenario(saved({ balancesYear: undefined, currentYear: 2026 }))).toBe(2026)
    expect(yearOfImport(saved({ balancesYear: undefined, currentYear: 2026 }))).toBe(2026)
  })

  it('then the date the scenario was saved', async () => {
    expect(await yearOfScenario(saved({ balancesYear: undefined, currentYear: undefined }))).toBe(2028)
    expect(await yearOfScenario(saved({ balancesYear: undefined, currentYear: undefined }), 'not a date')).toBe(2029)
  })
})

describe('figure migration on read (scenarios and imports)', () => {
  beforeEach(() => files.clear())

  const CUSTOM_LIMIT = 1234
  const unstamped = (overrides: Record<string, unknown> = {}): Record<string, unknown> => {
    const d = { ...INPUTS, schemaVersion: SCHEMA_VERSION, irs401kLimit: CUSTOM_LIMIT } as Record<string, unknown>
    delete d.lastAnnualUpdateYear
    return { ...d, ...overrides }
  }
  const seedScenario = (data: Record<string, unknown>): string => {
    const text = JSON.stringify({ nextId: 2, records: [{ id: 1, name: 's', updatedAt: '2026-01-01T00:00:00.000Z', data }] })
    files.set('scenarios.json', text)
    return text
  }
  const parsed = (text: string) => {
    const r = parseImportedPlan(text)
    if (!r.ok) throw new Error(`expected ok, got: ${r.error}`)
    return r.inputs
  }

  it('figure-migrates a scenario with no stamp (absent counts as 0)', async () => {
    seedScenario(unstamped())
    const loaded = await storage.loadScenario(1)
    expect(loaded?.irs401kLimit).toBe(CURRENT_YEAR_DEFAULTS.irs401kLimit)
    expect(loaded?.lastAnnualUpdateYear).toBe(DEFAULTS_VINTAGE)
  })

  it('treats a non-numeric scenario stamp as 0', async () => {
    seedScenario(unstamped({ lastAnnualUpdateYear: 'soon' }))
    expect((await storage.loadScenario(1))?.irs401kLimit).toBe(CURRENT_YEAR_DEFAULTS.irs401kLimit)
  })

  it('keeps a customised legally sourced field in a scenario stamped at the current vintage', async () => {
    seedScenario(unstamped({ lastAnnualUpdateYear: DEFAULTS_VINTAGE }))
    expect((await storage.loadScenario(1))?.irs401kLimit).toBe(CUSTOM_LIMIT)
  })

  it('does not write a figure-migrated scenario back to scenarios.json', async () => {
    const before = seedScenario(unstamped())
    await storage.loadScenario(1)
    expect(files.get('scenarios.json')).toBe(before)
  })

  it('a schema-migration write-back in the same load saves the old figures, not the migrated ones', async () => {
    seedScenario(unstamped({ schemaVersion: 3 }))
    const loaded = await storage.loadScenario(1)
    expect(loaded?.irs401kLimit).toBe(CURRENT_YEAR_DEFAULTS.irs401kLimit)
    const written = JSON.parse(files.get('scenarios.json')!).records[0].data
    expect(written.schemaVersion).toBe(SCHEMA_VERSION)
    expect(written.irs401kLimit).toBe(CUSTOM_LIMIT)
    expect(written).not.toHaveProperty('lastAnnualUpdateYear')
  })

  it('figure-migrates an import with no stamp (absent counts as 0)', () => {
    const inputs = parsed(JSON.stringify(unstamped()))
    expect(inputs.irs401kLimit).toBe(CURRENT_YEAR_DEFAULTS.irs401kLimit)
    expect(inputs.lastAnnualUpdateYear).toBe(DEFAULTS_VINTAGE)
  })

  it('keeps a customised legally sourced field in an import stamped at the current vintage', () => {
    expect(parsed(JSON.stringify(unstamped({ lastAnnualUpdateYear: DEFAULTS_VINTAGE }))).irs401kLimit).toBe(CUSTOM_LIMIT)
  })

  it('adopts a stale unedited state snapshot in an import', () => {
    const snap = materializeStateSnapshot('CA')
    const oldSchedule = { ...snap.figures.mfj, deduction: 1 }
    const stale: StateTaxSnapshot = {
      ...snap,
      tableYear: STATE_TAX_TABLE_YEAR - 1,
      figures: { ...snap.figures, mfj: oldSchedule },
      base: { ...snap.base, mfj: oldSchedule },
    }
    const inputs = parsed(JSON.stringify({ ...INPUTS, stateTaxSelection: stale }))
    expect(inputs.stateTaxSelection).toEqual(materializeStateSnapshot('CA'))
  })
})

describe('parseImportedPlan', () => {
  const ok = (text: string) => {
    const r = parseImportedPlan(text)
    if (!r.ok) throw new Error(`expected ok, got: ${r.error}`)
    return r
  }

  it('imports a current-shape export unchanged, with nothing dropped', () => {
    const r = ok(JSON.stringify({ ...INPUTS, p1Salary: 123456, schemaVersion: SCHEMA_VERSION }))
    expect(r.inputs.p1Salary).toBe(123456)
    expect(r.dropped).toEqual([])
    expect((r.inputs as { schemaVersion?: number }).schemaVersion).toBe(SCHEMA_VERSION)
  })

  it('holds negative balances and spending at 0 and lists them as changed', () => {
    const r = ok(JSON.stringify({ ...INPUTS, p1Trad401kBalance: -500_000, annualSpend: -40_000, schemaVersion: SCHEMA_VERSION }))
    expect(r.inputs.p1Trad401kBalance).toBe(0)
    expect(r.inputs.annualSpend).toBe(0)
    expect(r.changed?.map(c => c.key)).toEqual(expect.arrayContaining(['p1Trad401kBalance', 'annualSpend']))
  })

  it('keeps the Social Security benefit cut fields of a current export', () => {
    const r = ok(JSON.stringify({ ...INPUTS, ssCutYear: 2034, ssCutPayablePct: 0.8, schemaVersion: SCHEMA_VERSION }))
    expect(r.inputs.ssCutYear).toBe(2034)
    expect(r.inputs.ssCutPayablePct).toBe(0.8)
    expect(r.dropped).toEqual([])
  })

  it('turns the new switches on for a plan that already used a cut year or a typed MAGI', () => {
    const old = { ...INPUTS, ssCutYear: 2034, acaMAGI: 30000, schemaVersion: 9 } as Record<string, unknown>
    delete old.ssCutEnabled
    delete old.acaMagiAuto
    const r = ok(JSON.stringify(old))
    expect(r.inputs.ssCutEnabled).toBe(1)
    expect(r.inputs.acaMagiAuto).toBe(0)
    const none = { ...INPUTS, ssCutYear: 0, acaMAGI: 0, schemaVersion: 9 } as Record<string, unknown>
    delete none.ssCutEnabled
    delete none.acaMagiAuto
    const n = ok(JSON.stringify(none))
    expect(n.inputs.ssCutEnabled).toBe(0)
    expect(n.inputs.acaMagiAuto).toBe(1)
  })

  it('turns bridge income on for a plan that already had an amount', () => {
    const old = { ...INPUTS, p1BridgeIncome: 20000, p2BridgeIncome: 0, schemaVersion: 10 } as Record<string, unknown>
    delete old.p1BridgeEnabled
    delete old.p2BridgeEnabled
    const r = ok(JSON.stringify(old))
    expect(r.inputs.p1BridgeEnabled).toBe(1)
    expect(r.inputs.p2BridgeEnabled).toBe(0)
  })

  it('imports an export from before the Social Security benefit cut existed with no cut', () => {
    const old = { ...INPUTS, schemaVersion: SCHEMA_VERSION } as Record<string, unknown>
    delete old.ssCutYear
    delete old.ssCutPayablePct
    const r = ok(JSON.stringify(old))
    expect(r.inputs.ssCutYear).toBe(0)
    expect(r.inputs.ssCutPayablePct).toBe(DEF.ssCutPayablePct)
    expect(r.dropped).toEqual([])
  })

  it('keeps balances and spend phases of a v1-shaped export (legacy keys are migrated before filtering)', () => {
    const v1 = { ...INPUTS } as Record<string, unknown>
    for (const k of ['p1Trad401kBalance', 'p1RothIraBalance', 'p1TaxableBalance', 'p1HsaBalance', 'p1CashBalance', 'irsIraLimit', 'spendPhases', 'lifeExpenses', 'schemaVersion']) delete v1[k]
    Object.assign(v1, {
      p1k401: 111000, p1Roth: 22000, p1Taxable: 33000, p1HSA: 4400, p1Cash: 550, irsRothLimit: 7000,
      spendPhase1Label: 'Go-go', spendPhase1Amount: 90000, spendPhase1StartAge: 60, spendPhase1EndAge: 70,
      exp1Label: 'Roof', exp1Amount: 25000, exp1P1Age: 47,
    })
    const r = ok(JSON.stringify(v1))
    expect(r.inputs.p1Trad401kBalance).toBe(111000)
    expect(r.inputs.p1RothIraBalance).toBe(22000)
    expect(r.inputs.p1TaxableBalance).toBe(33000)
    expect(r.inputs.p1HsaBalance).toBe(4400)
    expect(r.inputs.p1CashBalance).toBe(550)
    expect(r.inputs.irsIraLimit).toBe(7000)
    expect(r.inputs.spendPhases).toEqual([{ label: 'Go-go', amount: 90000, startAge: 60, endAge: 70 }])
    expect(r.inputs.lifeExpenses).toEqual([{ label: 'Roof', amount: 25000, person: 'p1', age: 47 }])
    expect(r.dropped).toEqual([])
  })

  it('keeps balances of a v3-shaped export', () => {
    const v3 = { ...INPUTS, schemaVersion: 3 } as Record<string, unknown>
    for (const k of ['p1Trad401kBalance', 'p2RothIraBalance', 'irsIraLimit']) delete v3[k]
    Object.assign(v3, { p1k401: 200000, p2Roth: 12000, irsRothLimit: 7500 })
    const r = ok(JSON.stringify(v3))
    expect(r.inputs.p1Trad401kBalance).toBe(200000)
    expect(r.inputs.p2RothIraBalance).toBe(12000)
    expect(r.dropped).toEqual([])
  })

  it('rejects non-JSON, arrays, scalars and objects with no recognized keys', () => {
    for (const bad of ['{nope', '[]', '[{"p1Salary":1}]', '5', 'null', '"x"', '{}', '{"foo":1,"bar":2}']) {
      expect(parseImportedPlan(bad).ok, bad).toBe(false)
    }
  })

  it('names unknown fields, and drops wrong-typed ones back to their defaults', () => {
    const r = ok(JSON.stringify({ ...INPUTS, mystery: 1, p1Salary: 'lots', p1Name: 42, pensions: 'none', swr: [4] }))
    expect(r.dropped.sort()).toEqual(['mystery', 'p1Name', 'p1Salary', 'pensions', 'swr'])
    expect(r.inputs.p1Salary).toBe(DEF.p1Salary)
    expect(r.inputs.p1Name).toBe(DEF.p1Name)
    expect(r.inputs.pensions).toEqual(DEF.pensions)
    expect(r.inputs).not.toHaveProperty('mystery')
  })

  it('coerces numeric strings and rejects NaN/Infinity-like values', () => {
    const r = ok(JSON.stringify({ ...INPUTS, p1Salary: '85000', p2Salary: '', p1Bonus: 'abc' }))
    expect(r.inputs.p1Salary).toBe(85000)
    expect(r.dropped.sort()).toEqual(['p1Bonus', 'p2Salary'])
  })

  it('accepts stateTaxSelection as null, custom, or a snapshot, and rejects other shapes', () => {
    expect(ok(JSON.stringify({ ...INPUTS, stateTaxSelection: 'custom' })).inputs.stateTaxSelection).toBe('custom')
    expect(ok(JSON.stringify({ ...INPUTS, stateTaxSelection: null })).inputs.stateTaxSelection).toBeNull()
    const snapshot = materializeStateSnapshot('GA')
    const kept = ok(JSON.stringify({ ...INPUTS, stateTaxSelection: snapshot }))
    expect(kept.dropped).toEqual([])
    expect(kept.inputs.stateTaxSelection).toEqual(snapshot)
    expect(ok(JSON.stringify({ ...INPUTS, stateTaxSelection: { code: 'GA' } })).dropped).toEqual(['stateTaxSelection'])
    expect(ok(JSON.stringify({ ...INPUTS, stateTaxSelection: 7 })).dropped).toEqual(['stateTaxSelection'])
  })

  it('accepts the real shape of every legitimate plan unchanged, with nothing dropped or adjusted', () => {
    for (const [name, plan] of Object.entries(legitimatePlans())) {
      const res = parseImportedPlan(JSON.stringify({ ...plan, schemaVersion: SCHEMA_VERSION }))
      expect(res.ok, name).toBe(true)
      if (!res.ok) continue
      expect(res.dropped, name).toEqual([])
      expect(res.changed, name).toEqual([])
      // The year the balances are from is filled in on the way in, not kept as absent.
      const keys = (Object.keys(plan) as (keyof FireInputs)[]).filter(k => k !== 'balancesYear')
      for (const k of keys) expect(res.inputs[k], `${name}.${String(k)}`).toEqual(plan[k])
    }
  })
})

describe('backupBeforeImport', () => {
  beforeEach(() => files.clear())

  it('writes the supplied in-memory plan, not the file on disk', async () => {
    files.set('active.json', JSON.stringify({ ...INPUTS, p1Salary: 1 }))
    await storage.backupBeforeImport({ ...INPUTS, p1Salary: 999 })
    const kept = names().filter((k) => k.startsWith('active.pre-import-'))
    expect(kept).toHaveLength(1)
    expect(JSON.parse(files.get(kept[0])!).p1Salary).toBe(999)
  })

  it('keeps the newest 10 and leaves similarly-named files alone', async () => {
    for (let n = 1; n <= 12; n++) files.set(`active.pre-import-${STAMP(n)}.json`, '{}')
    files.set('active.pre-import-mine.json', 'keep')
    files.set('active.bak.json', 'keep')
    await storage.backupBeforeImport(INPUTS)
    expect(names().filter((k) => /^active\.pre-import-\d{4}-/.test(k))).toHaveLength(10)
    expect(names()).not.toContain(`active.pre-import-${STAMP(3)}.json`)
    expect(names()).toContain(`active.pre-import-${STAMP(4)}.json`)
    expect(files.get('active.pre-import-mine.json')).toBe('keep')
    expect(files.get('active.bak.json')).toBe('keep')
  })
})

describe('exportTextFile', () => {
  beforeEach(() => files.clear())

  it('writes the text to the path the save dialog returns', async () => {
    dialog.path = '/Users/me/plan.csv'
    expect(await storage.exportTextFile('a,b\n1,2', 'plan.csv', { name: 'CSV', extensions: ['csv'] })).toBe('saved')
    expect(files.get('/Users/me/plan.csv')).toBe('a,b\n1,2')
  })

  it('reports a cancelled dialog without writing', async () => {
    expect(await storage.exportTextFile('x', 'plan.csv', { name: 'CSV', extensions: ['csv'] })).toBe('cancelled')
    expect(files.size).toBe(0)
  })

  it('throws a write failure for the caller to report', async () => {
    dialog.path = '/Volumes/full/plan.csv'
    fault.writeText = (p) => p === '/Volumes/full/plan.csv'
    await expect(storage.exportTextFile('x', 'plan.csv', { name: 'CSV', extensions: ['csv'] })).rejects.toThrow('disk full')
  })
})

describe('hostile files on disk', () => {
  beforeEach(() => {
    files.clear()
    setNoticeHandler(() => {})
  })

  it('a bad scenario record never makes the scenario operations throw, and the original file is kept', async () => {
    for (const id of HOSTILE_SCENARIO_IDS) {
      files.clear()
      resetStorageSession()
      const notices: string[] = []
      setNoticeHandler((m) => notices.push(m))
      files.set('scenarios.json', hostileScenarioFileText(id))
      const list = await storage.listScenarios()
      expect(Array.isArray(list), id).toBe(true)
      expect(names().some((n) => n.startsWith('scenarios.corrupt-')), id).toBe(true)
      expect(notices, id).toHaveLength(1)
      expect(list.every((m) => typeof m.name === 'string' && typeof m.updatedAt === 'string'), id).toBe(true)
    }
  })

  it('keeps the usable records next to a bad one and never reuses an id', async () => {
    files.set('scenarios.json', hostileScenarioFileText('missingUpdatedAt'))
    expect((await storage.listScenarios()).map((m) => m.id)).toEqual([2])
    expect(await storage.saveScenario('next', INPUTS)).toBe(3)
  })

  it('shortens an over-long scenario name and keeps the original file', async () => {
    files.set('scenarios.json', hostileScenarioFileText('hugeName'))
    const [meta] = await storage.listScenarios()
    expect(meta.name).toHaveLength(200)
    expect(names().some((n) => n.startsWith('scenarios.corrupt-'))).toBe(true)
  })

  it('does not touch a clean scenario file', async () => {
    await storage.saveScenario('ok', INPUTS)
    resetStorageSession()
    await storage.listScenarios()
    expect(names().some((n) => n.startsWith('scenarios.corrupt-'))).toBe(false)
  })

  it('treats an oversize active.json as unavailable, not corrupt, and leaves it alone', async () => {
    const big = JSON.stringify({ ...INPUTS, p1Name: 'x'.repeat(MAX_IMPORT_CHARS + 100_000) })
    files.set('active.json', big)
    await expect(storage.loadActive()).rejects.toBeInstanceOf(StorageUnavailableError)
    expect(files.get('active.json')).toBe(big)
    expect(names().some((n) => n.startsWith('active.corrupt-'))).toBe(false)
    await expect(storage.saveActive(INPUTS)).rejects.toBeInstanceOf(StorageUnavailableError)
    expect(files.get('active.json')).toBe(big)
  })

  it('allows a scenarios.json far larger than the plan-file limit', async () => {
    const record = { id: 1, name: 'big', updatedAt: '2026-01-01T00:00:00.000Z', data: { ...INPUTS, p1Name: 'x'.repeat(MAX_IMPORT_CHARS + 500_000) } }
    files.set('scenarios.json', JSON.stringify({ nextId: 2, records: [record] }))
    expect((await storage.listScenarios()).map((m) => m.name)).toEqual(['big'])
  })

  it('treats a scenarios.json over its limit as unavailable', async () => {
    const big = JSON.stringify({ nextId: 1, records: [], pad: 'x'.repeat(20_000_001) })
    files.set('scenarios.json', big)
    await expect(storage.listScenarios()).rejects.toBeInstanceOf(StorageUnavailableError)
    expect(files.get('scenarios.json')).toBe(big)
  })
})

describe('plans read back from disk are sanitized, never written back', () => {
  beforeEach(() => {
    files.clear()
    setNoticeHandler(() => {})
  })

  const hostile = { ...INPUTS, schemaVersion: SCHEMA_VERSION, p1LifeExp: 1e9, homeMortgageTerm: 1e9, lifeExpenses: [null, { label: 'ok', amount: 5, person: 'p1', age: 50 }] }

  it('loadActive pulls values into range and removes bad list entries, leaving the file as it was', async () => {
    const text = JSON.stringify(hostile)
    files.set('active.json', text)
    const loaded = await storage.loadActive()
    expect(loaded?.p1LifeExp).toBe(120)
    expect(loaded?.homeMortgageTerm).toBe(50)
    expect(loaded?.lifeExpenses).toEqual([{ label: 'ok', amount: 5, person: 'p1', age: 50 }])
    expect(files.get('active.json')).toBe(text)
  })

  it('loadActive leaves a legitimate plan exactly as it is', async () => {
    for (const [name, plan] of Object.entries(legitimatePlans())) {
      files.set('active.json', JSON.stringify({ ...plan, schemaVersion: SCHEMA_VERSION }))
      const loaded = await storage.loadActive()
      for (const k of Object.keys(plan) as (keyof FireInputs)[]) expect(loaded?.[k], `${name}.${String(k)}`).toEqual(plan[k])
    }
  })

  it('loadActive keeps unknown fields from a newer build', async () => {
    files.set('active.json', JSON.stringify({ ...INPUTS, schemaVersion: SCHEMA_VERSION, fromTheFuture: { a: 1 } }))
    expect((await storage.loadActive() as unknown as Record<string, unknown>).fromTheFuture).toEqual({ a: 1 })
  })

  it('loadActive does not hand an absent or invalid stamp the current vintage', async () => {
    const noStamp = { ...INPUTS, schemaVersion: SCHEMA_VERSION } as Record<string, unknown>
    delete noStamp.lastAnnualUpdateYear
    files.set('active.json', JSON.stringify(noStamp))
    expect('lastAnnualUpdateYear' in ((await storage.loadActive()) as object)).toBe(false)
    files.set('active.json', JSON.stringify({ ...noStamp, lastAnnualUpdateYear: 'soon' }))
    expect('lastAnnualUpdateYear' in ((await storage.loadActive()) as object)).toBe(false)
  })

  it('loadScenario returns a sanitized plan but leaves the saved record untouched', async () => {
    const text = JSON.stringify({ nextId: 2, records: [{ id: 1, name: 's', updatedAt: '2026-01-01T00:00:00.000Z', data: hostile }] })
    files.set('scenarios.json', text)
    const loaded = await storage.loadScenario(1)
    expect(loaded?.p1LifeExp).toBe(120)
    expect(loaded?.lifeExpenses).toEqual([{ label: 'ok', amount: 5, person: 'p1', age: 50 }])
    expect(files.get('scenarios.json')).toBe(text)
  })

  it('a sanitized scenario with no stamp still gets the yearly figure migration', async () => {
    const data = { ...hostile, irs401kLimit: 1234 } as Record<string, unknown>
    delete data.lastAnnualUpdateYear
    files.set('scenarios.json', JSON.stringify({ nextId: 2, records: [{ id: 1, name: 's', updatedAt: '2026-01-01T00:00:00.000Z', data }] }))
    const loaded = await storage.loadScenario(1)
    expect(loaded?.p1LifeExp).toBe(120)
    expect(loaded?.irs401kLimit).toBe(CURRENT_YEAR_DEFAULTS.irs401kLimit)
  })

  it('a scenario written at an older schema is migrated and written back migrated, not sanitized', async () => {
    const old = { ...hostile, schemaVersion: 4, lifeExpenses: [null, { label: 'ok', amount: 5, person: 'p1', age: 50 }] }
    files.set('scenarios.json', JSON.stringify({ nextId: 2, records: [{ id: 1, name: 's', updatedAt: '2026-01-01T00:00:00.000Z', data: old }] }))
    const loaded = await storage.loadScenario(1)
    expect(loaded?.p1LifeExp).toBe(120)
    const stored = JSON.parse(files.get('scenarios.json')!).records[0].data
    expect(stored.schemaVersion).toBe(SCHEMA_VERSION)
    expect(stored.p1LifeExp).toBe(1e9)
    expect(stored.lifeExpenses).toEqual([null, { label: 'ok', amount: 5, person: 'p1', age: 50 }])
  })
})

describe('the original is kept before a sanitized plan can overwrite it', () => {
  beforeEach(() => {
    files.clear()
    setNoticeHandler(() => {})
  })

  const badPlan = { ...INPUTS, schemaVersion: SCHEMA_VERSION, p1LifeExp: 1e9, lifeExpenses: [null, { label: 'ok', amount: 5, person: 'p1', age: 50 }] }
  const copies = () => names().filter((n) => /^active\.\d{4}-/.test(n))

  it('writes a timestamped copy of the original and tells the user which fields changed', async () => {
    const notices: string[] = []
    setNoticeHandler((m) => notices.push(m))
    files.set('active.json', JSON.stringify(badPlan))
    await storage.loadActive()
    expect(copies()).toHaveLength(1)
    expect(JSON.parse(files.get(copies()[0])!)).toEqual(badPlan)
    expect(notices).toHaveLength(1)
    expect(notices[0]).toContain('Person 1: Plan to age')
    expect(notices[0]).toContain('life expenses')
    expect(notices[0]).toContain('kept in the app-data folder')
  })

  it('the original is still there after the autosave and a second session', async () => {
    files.set('active.json', JSON.stringify(badPlan))
    const loaded = await storage.loadActive()
    await storage.saveActive(loaded!)
    expect(JSON.parse(files.get('active.json')!).p1LifeExp).toBe(120)

    resetStorageSession()
    const notices: string[] = []
    setNoticeHandler((m) => notices.push(m))
    await storage.saveActive((await storage.loadActive())!)
    expect(notices).toEqual([])
    expect(copies()).toHaveLength(1)
    expect(JSON.parse(files.get(copies()[0])!)).toEqual(badPlan)
  })

  it('writes no copy and shows no notice for a plan that needed nothing', async () => {
    const notices: string[] = []
    setNoticeHandler((m) => notices.push(m))
    for (const plan of Object.values(legitimatePlans())) {
      resetStorageSession()
      files.set('active.json', JSON.stringify({ ...plan, schemaVersion: SCHEMA_VERSION }))
      await storage.loadActive()
    }
    expect(copies()).toEqual([])
    expect(notices).toEqual([])
  })

  it('keeps a copy of a plan from a newer version, says so once, and still saves', async () => {
    const notices: string[] = []
    setNoticeHandler((m) => notices.push(m))
    const newer = { ...INPUTS, schemaVersion: SCHEMA_VERSION + 1, p1RenamedLater: 7_000 }
    files.set('active.json', JSON.stringify(newer))
    await storage.saveActive((await storage.loadActive())!)
    expect(JSON.parse(files.get('active.json')!).schemaVersion).toBe(SCHEMA_VERSION)
    expect(copies()).toHaveLength(1)
    expect(JSON.parse(files.get(copies()[0])!)).toEqual(newer)
    expect(notices).toHaveLength(1)
    expect(notices[0]).toContain('saved by a newer version of Corollary')
    resetStorageSession()
    await storage.loadActive()
    expect(notices).toHaveLength(1)
  })

  it('does not load or overwrite a newer plan when the copy cannot be written', async () => {
    const text = JSON.stringify({ ...INPUTS, schemaVersion: SCHEMA_VERSION + 1 })
    files.set('active.json', text)
    fault.writeText = (path) => /^active\.\d{4}-/.test(path)
    await expect(storage.loadActive()).rejects.toBeInstanceOf(StorageUnavailableError)
    fault.writeText = undefined
    await expect(storage.saveActive(INPUTS)).rejects.toBeInstanceOf(StorageUnavailableError)
    expect(files.get('active.json')).toBe(text)
  })

  it('reads a newer version’s scenario without writing it back, even beside one that is migrated', async () => {
    const notices: string[] = []
    setNoticeHandler((m) => notices.push(m))
    const newer = { ...INPUTS, schemaVersion: SCHEMA_VERSION + 1, p1RenamedLater: 7_000 }
    const record = (id: number, name: string, data: object) => ({ id, name, updatedAt: '2026-01-01T00:00:00.000Z', data })
    files.set('scenarios.json', JSON.stringify({ nextId: 3, records: [record(1, 'Later', newer), record(2, 'Old', { ...INPUTS, schemaVersion: 4 })] }))
    const plans = await storage.loadScenarios([1, 2])
    expect(plans.get(1)?.annualSpend).toBe(INPUTS.annualSpend)
    const stored = JSON.parse(files.get('scenarios.json')!).records
    expect(stored[0].data).toEqual(newer)
    expect(stored[1].data.schemaVersion).toBe(SCHEMA_VERSION)
    await storage.loadScenario(1)
    expect(notices.filter((n) => n.includes('newer version'))).toHaveLength(1)
    expect(notices[0]).toContain('“Later”')
  })

  it('keeps a copy of a newer version’s check-in history before anything is saved over it', async () => {
    const notices: string[] = []
    setNoticeHandler((m) => notices.push(m))
    const newer = { historySchemaVersion: 99, planId: null, baselines: [], checkIns: [{ id: 'a', date: '2027-01-05', balances: {}, addedLater: 1 }] }
    files.set('history.json', JSON.stringify(newer))
    expect((await storage.loadHistory()).checkIns).toHaveLength(1)
    await storage.loadHistory()
    const copy = names().filter((n) => /^history\.\d{4}-/.test(n))
    expect(copy).toHaveLength(1)
    expect(JSON.parse(files.get(copy[0])!)).toEqual(newer)
    expect(notices).toHaveLength(1)
    expect(notices[0]).toContain('check-in history was saved by a newer version')
  })

  it('an import says when its file is from a newer version, and not otherwise', () => {
    const parse = (v: number) => parseImportedPlan(JSON.stringify({ ...INPUTS, schemaVersion: v }))
    expect(parse(SCHEMA_VERSION + 1)).toMatchObject({ ok: true, newer: true })
    expect(parse(SCHEMA_VERSION)).not.toHaveProperty('newer')
  })

  it('does not load, and does not overwrite the file, when the copy cannot be written', async () => {
    const text = JSON.stringify(badPlan)
    files.set('active.json', text)
    fault.writeText = (path) => /^active\.\d{4}-/.test(path)
    await expect(storage.loadActive()).rejects.toBeInstanceOf(StorageUnavailableError)
    fault.writeText = undefined
    await expect(storage.saveActive(INPUTS)).rejects.toBeInstanceOf(StorageUnavailableError)
    expect(files.get('active.json')).toBe(text)
  })

  describe('when a plan is also being migrated to the current schema', () => {
    const olderBad = { ...badPlan, schemaVersion: 4 }

    it('a failed first copy is retried before the load goes ahead, so the original is never left unprotected', async () => {
      let attempts = 0
      files.set('active.json', JSON.stringify(olderBad))
      fault.writeText = (path) => /^active\.\d{4}-/.test(path) && ++attempts === 1
      await storage.loadActive()
      fault.writeText = undefined
      expect(attempts).toBeGreaterThan(1)
      expect(copies()).toHaveLength(1)
      expect(JSON.parse(files.get(copies()[0])!)).toEqual(olderBad)
    })

    it('if no copy can be written at all, the file is left alone and nothing loads', async () => {
      const text = JSON.stringify(olderBad)
      files.set('active.json', text)
      fault.writeText = (path) => /^active\.\d{4}-/.test(path)
      await expect(storage.loadActive()).rejects.toBeInstanceOf(StorageUnavailableError)
      fault.writeText = undefined
      await expect(storage.saveActive(INPUTS)).rejects.toBeInstanceOf(StorageUnavailableError)
      expect(files.get('active.json')).toBe(text)
      expect(copies()).toEqual([])
    })
  })

  it('a damaged scenario record is serialized once for the kept copy, not on every read', async () => {
    files.set('scenarios.json', hostileScenarioFileText('missingUpdatedAt'))
    await storage.listScenarios()
    const spy = vi.spyOn(JSON, 'stringify')
    try {
      await storage.listScenarios()
      await storage.listScenarios()
      expect(spy).not.toHaveBeenCalled()
    } finally {
      spy.mockRestore()
    }
  })

  it('a scenario with unusable values is reported once per session and left as saved', async () => {
    const notices: string[] = []
    setNoticeHandler((m) => notices.push(m))
    const text = JSON.stringify({ nextId: 2, records: [{ id: 1, name: 'Early retire', updatedAt: '2026-01-01T00:00:00.000Z', data: badPlan }] })
    files.set('scenarios.json', text)
    await storage.loadScenario(1)
    await storage.loadScenario(1)
    expect(notices).toHaveLength(1)
    expect(notices[0]).toContain('Early retire')
    expect(notices[0]).toContain('Person 1: Plan to age')
    expect(files.get('scenarios.json')).toBe(text)
    expect(copies()).toEqual([])
  })
})

describe('deleting a scenario also removes it from the backup', () => {
  beforeEach(() => {
    files.clear()
    resetStorageSession()
    setNoticeHandler(() => {})
  })

  const bakRecords = () => {
    const bak = JSON.parse(files.get('scenarios.bak.json')!)
    return (Array.isArray(bak) ? bak : bak.records) as { id: number; name: string }[]
  }

  it('a delete that is the first write of the session leaves no copy in the backup it just took', async () => {
    await storage.saveScenario('keep', INPUTS)
    const doomed = await storage.saveScenario('divorce what-if', INPUTS)
    resetStorageSession()
    await storage.deleteScenario(doomed)
    expect(JSON.parse(files.get('scenarios.json')!).records.map((r: { name: string }) => r.name)).toEqual(['keep'])
    expect(bakRecords().map((r) => r.name)).toEqual(['keep'])
    expect(files.get('scenarios.bak.json')).not.toContain('divorce')
  })

  it('removes it from a backup taken earlier in the session', async () => {
    const a = await storage.saveScenario('a', INPUTS)
    await storage.saveScenario('b', INPUTS)
    resetStorageSession()
    await storage.saveScenario('c', INPUTS)
    expect(bakRecords().map((r) => r.name)).toEqual(['a', 'b'])
    await storage.deleteScenario(a)
    expect(bakRecords().map((r) => r.name)).toEqual(['b'])
  })

  it('leaves a different record that happens to share the id', async () => {
    const id = await storage.saveScenario('current', INPUTS)
    const live = JSON.parse(files.get('scenarios.json')!).records[0]
    files.set('scenarios.bak.json', JSON.stringify({ nextId: 9, records: [{ ...live, name: 'older lineage', createdAt: '2020-01-01T00:00:00.000Z', updatedAt: '2020-01-01T00:00:00.000Z' }] }))
    await storage.deleteScenario(id)
    expect(bakRecords().map((r) => r.name)).toEqual(['older lineage'])
  })

  it('keeps the shape of a bare-array backup, and the nextId of an object one', async () => {
    const id = await storage.saveScenario('x', INPUTS)
    const live = JSON.parse(files.get('scenarios.json')!).records[0]
    files.set('scenarios.bak.json', JSON.stringify([live, { ...live, id: 99, name: 'other' }]))
    await storage.deleteScenario(id)
    const bare = JSON.parse(files.get('scenarios.bak.json')!)
    expect(Array.isArray(bare)).toBe(true)
    expect(bare.map((r: { name: string }) => r.name)).toEqual(['other'])

    const id2 = await storage.saveScenario('y', INPUTS)
    const live2 = JSON.parse(files.get('scenarios.json')!).records.find((r: { id: number }) => r.id === id2)
    files.set('scenarios.bak.json', JSON.stringify({ nextId: 41, records: [live2] }))
    await storage.deleteScenario(id2)
    expect(JSON.parse(files.get('scenarios.bak.json')!)).toEqual({ nextId: 41, records: [] })
  })

  it('does nothing when there is no backup, or the id is not there', async () => {
    const id = await storage.saveScenario('x', INPUTS)
    files.delete('scenarios.bak.json')
    await storage.deleteScenario(id)
    expect(files.has('scenarios.bak.json')).toBe(false)
    const bakBefore = JSON.stringify({ nextId: 2, records: [] })
    files.set('scenarios.bak.json', bakBefore)
    await storage.deleteScenario(12345)
    expect(files.get('scenarios.bak.json')).toBe(bakBefore)
  })

  it('never rewrites a backup it cannot parse, and says so', async () => {
    const notices: string[] = []
    setNoticeHandler((m) => notices.push(m))
    const id = await storage.saveScenario('x', INPUTS)
    files.set('scenarios.bak.json', '{not json')
    await storage.deleteScenario(id)
    expect(files.get('scenarios.bak.json')).toBe('{not json')
    expect(notices).toHaveLength(1)
    expect(notices[0]).toContain('may still hold a copy')
  })

  it('says so when the backup could not be rewritten, and the delete itself still happened', async () => {
    const notices: string[] = []
    setNoticeHandler((m) => notices.push(m))
    const id = await storage.saveScenario('x', INPUTS)
    await storage.saveScenario('y', INPUTS)
    resetStorageSession()
    await storage.saveScenario('z', INPUTS)
    fault.writeText = (path) => path.startsWith('scenarios.bak.json')
    await storage.deleteScenario(id)
    fault.writeText = undefined
    expect(notices).toHaveLength(1)
    expect(notices[0]).toContain('couldn’t be removed from its backup file')
    expect(JSON.parse(files.get('scenarios.json')!).records.map((r: { name: string }) => r.name)).toEqual(['y', 'z'])
  })
})

describe('Delete all my data', () => {
  beforeEach(() => {
    files.clear()
    resetStorageSession()
    setNoticeHandler(() => {})
  })
  afterEach(() => { fault.remove = undefined })

  const OURS = ['active.json', 'scenarios.json', 'history.json', 'active.bak.json', 'history.bak.json', 'active.json.tmp',
    'active.pre-import-2026-01-01T00-00-00-000Z.json', 'history.pre-delete-2026-01-01T00-00-00-000Z.json', 'scenarios.corrupt-2026-01-01T00-00-00-000Z.json']

  it('removes every file the app writes, damaged or not, and leaves the user’s own', async () => {
    for (const n of OURS) files.set(n, '{broken')
    files.set('my-plan.json', '{}')
    await storage.eraseAll()
    expect([...files.keys()]).toEqual(['my-plan.json'])
    expect(await storage.loadActive()).toBeNull()
  })

  it('rejects, naming the files, when some are still there', async () => {
    files.set('active.json', '{}')
    fault.remove = true
    await expect(storage.eraseAll()).rejects.toThrow('active.json')
  })
})

describe('saved scenarios carry the current version', () => {
  it('so reading them back leaves no pre-upgrade copy', async () => {
    files.clear()
    resetStorageSession()
    const id = await storage.saveScenario('a', INPUTS)
    await storage.updateScenario(id, 'a', INPUTS)
    resetStorageSession()
    await storage.loadScenario(id)
    expect(JSON.parse(files.get('scenarios.json')!).records[0].data.schemaVersion).toBe(SCHEMA_VERSION)
    expect([...files.keys()].filter((n) => /^scenarios\.\d/.test(n))).toEqual([])
  })
})

describe('Delete backup copies', () => {
  beforeEach(() => {
    files.clear()
    resetStorageSession()
    setNoticeHandler(() => {})
  })

  const STAMPED = ['active.2026-01-01T00-00-00-000Z.json', 'scenarios.2026-01-01T00-00-00-000Z.json', 'active.corrupt-2026-01-01T00-00-00-000Z.json', 'scenarios.corrupt-2026-01-01T00-00-00-000Z.json', 'active.pre-import-2026-01-01T00-00-00-000Z.json']
  const FIXED = ['active.bak.json', 'scenarios.bak.json', 'legacy-scenarios.db.bak']
  const DECOYS = ['active.corrupt-hand-made.json', 'notes.json', 'scenarios.bak.json.old', 'my-plan.json', 'active.2026-01-01.json']

  const seed = async () => {
    await storage.saveActive(INPUTS)
    await storage.saveScenario('s', INPUTS)
    for (const n of [...STAMPED, ...FIXED, ...DECOYS]) files.set(n, '{}')
    resetStorageSession()
  }

  it('removes the backup copies, counts them, and touches nothing else', async () => {
    await seed()
    const live = { active: files.get('active.json'), scenarios: files.get('scenarios.json') }
    const res = await storage.clearBackups()
    expect(res).toEqual({ ok: true, removed: STAMPED.length + FIXED.length })
    for (const n of [...STAMPED, ...FIXED]) expect(files.has(n), n).toBe(false)
    for (const n of DECOYS) expect(files.has(n), n).toBe(true)
    expect(files.get('active.json')).toBe(live.active)
    expect(files.get('scenarios.json')).toBe(live.scenarios)
  })

  it('refuses, and removes nothing, when the saved plan is damaged', async () => {
    await seed()
    files.set('active.json', '{broken')
    const res = await storage.clearBackups()
    expect(res.ok).toBe(false)
    for (const n of [...STAMPED, ...FIXED]) expect(files.has(n), n).toBe(true)
    expect(files.get('active.json')).toBe('{broken')
  })

  it('refuses when the scenarios file is damaged', async () => {
    await seed()
    files.set('scenarios.json', '[[[')
    expect((await storage.clearBackups()).ok).toBe(false)
    for (const n of [...STAMPED, ...FIXED]) expect(files.has(n), n).toBe(true)
  })

  it('refuses when a live file cannot be read at all', async () => {
    await seed()
    fault.readText = (path) => path === 'active.json'
    expect((await storage.clearBackups()).ok).toBe(false)
    fault.readText = undefined
    for (const n of [...STAMPED, ...FIXED]) expect(files.has(n), n).toBe(true)
  })

  it('works with no live files and no copies', async () => {
    expect(await storage.clearBackups()).toEqual({ ok: true, removed: 0 })
  })

  it('the next save takes a fresh backup of the plan as it is now', async () => {
    await seed()
    await storage.clearBackups()
    expect(files.has('active.bak.json')).toBe(false)
    await storage.loadActive()
    await storage.saveActive({ ...INPUTS, p1Salary: 77 })
    expect(JSON.parse(files.get('active.bak.json')!).p1Salary).toBe(INPUTS.p1Salary)
  })

  it('does not run in the middle of a save', async () => {
    await seed()
    const save = storage.saveActive({ ...INPUTS, p1Salary: 5 })
    const clear = storage.clearBackups()
    await Promise.all([save, clear])
    expect(JSON.parse(files.get('active.json')!).p1Salary).toBe(5)
  })
})


describe('v6 → v7 migration: career break and life insurance switches', () => {
  const old = (patch: Record<string, unknown>) => {
    const { p1BreakEnabled, p2BreakEnabled, p1LifeInsEnabled, p2LifeInsEnabled, ...rest } = INPUTS as unknown as Record<string, unknown>
    void p1BreakEnabled; void p2BreakEnabled; void p1LifeInsEnabled; void p2LifeInsEnabled
    return { ...rest, schemaVersion: 6, ...patch } as unknown as FireInputs & { schemaVersion?: number }
  }

  it('turns the switches on where an age or a benefit was already set', () => {
    const out = migrateInputs(old({ p1BreakStartAge: 40, p2BreakStartAge: 0, p1LifeInsuranceBenefit: 100_000, p2LifeInsuranceBenefit: 0 }))
    expect([out.p1BreakEnabled, out.p2BreakEnabled, out.p1LifeInsEnabled, out.p2LifeInsEnabled]).toEqual([1, 0, 1, 0])
  })

  it('keeps a switch the file already carries', () => {
    const out = migrateInputs(old({ p1BreakStartAge: 40, p1BreakEnabled: 0 }))
    expect(out.p1BreakEnabled).toBe(0)
  })
})

describe('v7 → v8 migration: bridge income per person', () => {
  const legacy = (patch: Record<string, unknown>) => {
    const rest = { ...(INPUTS as unknown as Record<string, unknown>) }
    for (const p of ['p1', 'p2']) for (const k of ['Income', 'Type', 'StartAge', 'EndAge']) delete rest[`${p}Bridge${k}`]
    return { ...rest, schemaVersion: 7, bridgeIncome: 12_000, bridgeIncomeType: 'wage', bridgeStartAge: 62, bridgeEndAge: 65, ...patch } as unknown as FireInputs & { schemaVersion?: number }
  }
  const bridgeOf = (out: FireInputs, p: 'p1' | 'p2') => [out[`${p}BridgeIncome`], out[`${p}BridgeType`], out[`${p}BridgeStartAge`], out[`${p}BridgeEndAge`]]

  it('moves the household income to Person 1 when untagged, and leaves Person 2 empty', () => {
    const out = migrateInputs(legacy({ bridgePerson: 'p1' }))
    expect(bridgeOf(out, 'p1')).toEqual([12_000, 'wage', 62, 65])
    expect(bridgeOf(out, 'p2')[0]).toBe(0)
    expect((out as unknown as Record<string, unknown>).bridgeIncome).toBeUndefined()
  })

  it('moves it to Person 2 when tagged to them on a plan with a partner, and to Person 1 on a solo plan', () => {
    expect(bridgeOf(migrateInputs(legacy({ bridgePerson: 'p2', p2Enabled: 1 })), 'p2')).toEqual([12_000, 'wage', 62, 65])
    expect(bridgeOf(migrateInputs(legacy({ bridgePerson: 'p2', p2Enabled: 0 })), 'p1')[0]).toBe(12_000)
  })

  it('is idempotent', () => {
    const once = migrateInputs(legacy({}))
    expect(migrateInputs(once as never)).toEqual(once)
  })
})

describe('v8 → v9 migration: Roth conversions per person', () => {
  const legacy = (patch: Record<string, unknown>) => {
    const rest = { ...(INPUTS as unknown as Record<string, unknown>) }
    for (const p of ['p1', 'p2']) for (const k of ['On', 'StartAge', 'EndAge', 'Amt']) delete rest[`${p}RothConvert${k}`]
    delete rest.rothMode
    return { ...rest, schemaVersion: 8, rothConvertAmt: 30_000, rothConvertPerson: 'p1', rothConvertStartAge: 62, rothConvertEndAge: 67, rothConvertFillTarget: 0, ...patch } as unknown as FireInputs & { schemaVersion?: number }
  }

  it('moves a fixed conversion to its owner, switched on, in fixed mode', () => {
    const out = migrateInputs(legacy({}))
    expect([out.rothMode, out.p1RothConvertOn, out.p1RothConvertAmt, out.p1RothConvertStartAge, out.p1RothConvertEndAge]).toEqual(['fixed', 1, 30_000, 62, 67])
    expect([out.p2RothConvertOn, out.p2RothConvertAmt]).toEqual([0, 0])
    expect((out as unknown as Record<string, unknown>).rothConvertPerson).toBeUndefined()
  })

  it('goes to fill mode when a target was set, and to Person 2 when tagged to them on a couple', () => {
    const fill = migrateInputs(legacy({ rothConvertAmt: 0, rothConvertFillTarget: 90_000 }))
    expect([fill.rothMode, fill.p1RothConvertOn]).toEqual(['fill', 1])
    const p2 = migrateInputs(legacy({ rothConvertPerson: 'p2', p2Enabled: 1 }))
    expect([p2.p2RothConvertOn, p2.p2RothConvertAmt, p2.p1RothConvertOn]).toEqual([1, 30_000, 0])
  })

  it('leaves conversions off when nothing was set, and is idempotent', () => {
    const none = migrateInputs(legacy({ rothConvertAmt: 0 }))
    expect(none.p1RothConvertOn).toBe(0)
    expect(migrateInputs(none as never)).toEqual(none)
  })
})

describe('v12 → v13 migration: the Roth notice flag is gone', () => {
  it('drops the key, changes nothing else, and is idempotent', () => {
    const once = migrateInputs({ ...INPUTS, rothReclassificationNoticeDismissed: 1, schemaVersion: 12 } as never)
    expect(once).not.toHaveProperty('rothReclassificationNoticeDismissed')
    expect(once).toEqual(migrateInputs(INPUTS))
    expect(migrateInputs(once)).toEqual(once)
  })
})

describe('v11 → v12 migration: the HSA invest switch is gone', () => {
  beforeEach(() => {
    files.clear()
    resetStorageSession()
  })

  const HSA_SWITCH = ['p1InvestHSA', 'p2InvestHSA']
  const v11 = { ...INPUTS, p1InvestHSA: 1, p2InvestHSA: 0, schemaVersion: 11 }

  it('drops both keys, changes nothing else, and is idempotent', () => {
    const once = migrateInputs(v11)
    for (const k of HSA_SWITCH) expect(once).not.toHaveProperty(k)
    expect(once).toEqual(migrateInputs(INPUTS))
    expect(migrateInputs(once)).toEqual(once)
  })

  it('a v11 plan file loads without the keys', async () => {
    files.set('active.json', JSON.stringify(v11))
    const loaded = await storage.loadActive()
    for (const k of HSA_SWITCH) expect(loaded).not.toHaveProperty(k)
    expect(loaded?.p1Salary).toBe(INPUTS.p1Salary)
  })

  it('a v11 scenario loads without the keys and is written back without them', async () => {
    files.set('scenarios.json', JSON.stringify({ nextId: 2, records: [{ id: 1, name: 'old', updatedAt: '2026-12-01T00:00:00.000Z', data: v11 }] }))
    const loaded = await storage.loadScenario(1)
    const stored = JSON.parse(files.get('scenarios.json')!).records[0].data
    for (const k of HSA_SWITCH) {
      expect(loaded).not.toHaveProperty(k)
      expect(stored).not.toHaveProperty(k)
    }
  })

  it('a v11 export imports with no ignored or changed fields', () => {
    const r = parseImportedPlan(JSON.stringify(v11))
    if (!r.ok) throw new Error(r.error)
    expect(r.dropped).toEqual([])
    expect(r.changed).toEqual([])
    for (const k of HSA_SWITCH) expect(r.inputs).not.toHaveProperty(k)
  })
})

describe('planned state move', () => {
  beforeEach(() => files.clear())

  it('an older plan without the move fields loads with no move', () => {
    const old = { ...INPUTS, schemaVersion: SCHEMA_VERSION } as Record<string, unknown>
    delete old.stateMoveAge
    delete old.stateMoveSelection
    const r = parseImportedPlan(JSON.stringify(old))
    if (!r.ok) throw new Error(r.error)
    expect(r.inputs.stateMoveAge).toBe(0)
    expect(r.inputs.stateMoveSelection).toBeNull()
  })

  it('a move round-trips through export, import and a saved scenario', async () => {
    const plan: FireInputs = { ...INPUTS, stateMoveAge: 62, stateMoveSelection: materializeStateSnapshot('FL') }
    const r = parseImportedPlan(JSON.stringify(plan))
    if (!r.ok) throw new Error(r.error)
    expect(r.inputs.stateMoveAge).toBe(62)
    expect(r.inputs.stateMoveSelection).toEqual(plan.stateMoveSelection)
    const id = await storage.saveScenario('move', plan)
    const loaded = await storage.loadScenario(id)
    expect(loaded?.stateMoveSelection).toEqual(plan.stateMoveSelection)
    expect(loaded?.stateMoveAge).toBe(62)
  })
})

describe('check-in history (history.json)', () => {
  const notices: string[] = []
  beforeEach(() => {
    files.clear()
    resetStorageSession()
    notices.length = 0
    setNoticeHandler((m) => notices.push(m))
  })

  const BASELINE = {
    createdAt: '2026-12-19T12:00:00.000Z', baselineYear: 2026, inflation: 0.03,
    projectedPath: [{ year: 2026, combined: 248500 }], projectedSpend: [], mcBands: [], returnModel: 'assumed' as const,
  }
  const seedHistory = () =>
    storage.updateHistory((h) => {
      const b = addBaseline(h, BASELINE).history
      return upsertCheckIn(b, { date: '2027-12-18', balances: { p1Trad401kBalance: 128400 } }).history
    })

  it('a missing file is an empty history, and nothing is written by reading it', async () => {
    expect(await storage.loadHistory()).toEqual(emptyHistory())
    expect(files.has('history.json')).toBe(false)
  })

  it('round-trips through the file, with its own schema version and a plan id', async () => {
    const saved = await seedHistory()
    resetStorageSession()
    const loaded = await storage.loadHistory()
    expect(loaded).toEqual(saved)
    expect(loaded.historySchemaVersion).toBe(1)
    expect(loaded.planId).toBe(loaded.baselines[0]!.planId)
    expect(JSON.parse(files.get('history.json')!).checkIns[0].balances).toEqual({ p1Trad401kBalance: 128400 })
  })

  it('keeps a once-per-session .bak of the file as it was before the first write', async () => {
    await seedHistory()
    resetStorageSession()
    await storage.loadHistory()
    await storage.updateHistory((h) => upsertCheckIn(h, { date: '2028-12-18', balances: {} }).history)
    expect(JSON.parse(files.get('history.bak.json')!).checkIns).toHaveLength(1)
  })

  it('a file from before results were kept loads unchanged, and adding results to one check-in leaves the rest alone', async () => {
    const old = {
      historySchemaVersion: 1, planId: 'plan-1', baselines: [{ ...BASELINE, id: 'b1', planId: 'plan-1' }],
      checkIns: [
        { id: 'c1', date: '2026-12-19', balances: { p1CashBalance: 5000 }, note: 'Start tracking' },
        { id: 'c2', date: '2027-12-18', balances: { p1CashBalance: 6000 }, spendLastYear: 40000, inflationSinceBaseline: 0.02 },
      ],
    }
    files.set('history.json', JSON.stringify(old))
    // Its typed inflation figure is given the baseline it can only have meant; nothing else moves.
    const loaded = { ...old, checkIns: [old.checkIns[0], { ...old.checkIns[1], inflationBaselineId: 'b1' }] }
    expect(await storage.loadHistory()).toEqual(loaded)
    expect(notices).toEqual([])
    const results = { year: 2027, successRate: 0.88, earliestAge: null, portfolioAtRetirement: 900000 }
    await storage.updateHistory((h) => withCheckInResults(h, 'c2', results))
    resetStorageSession()
    expect(await storage.loadHistory()).toEqual({ ...loaded, checkIns: [loaded.checkIns[0], { ...loaded.checkIns[1], results }] })
  })

  it("round-trips the plan's balances from before a check-in and the baseline its inflation was typed for", async () => {
    await seedHistory()
    const id = (await storage.loadHistory()).baselines[0]!.id
    const c = { date: '2028-12-18', balances: { p1CashBalance: 6000 }, planBalances: { p1CashBalance: 5000 }, inflationSinceBaseline: 0.05, inflationBaselineId: id }
    await storage.updateHistory((h) => upsertCheckIn(h, c).history)
    resetStorageSession()
    const { checkIns } = await storage.loadHistory()
    expect(checkIns[checkIns.length - 1]).toMatchObject(c)
    expect(notices).toEqual([])
  })

  it('a write that fails partway leaves every earlier check-in on disk and says so', async () => {
    await seedHistory()
    const before = files.get('history.json')
    fault.rename = true
    await expect(storage.updateHistory((h) => upsertCheckIn(h, { date: '2028-12-18', balances: {} }).history)).rejects.toThrow('rename failed')
    expect(files.get('history.json')).toBe(before)
    expect(notices.some((n) => n.includes('check-in history'))).toBe(true)
  })

  it('a corrupt file is kept, the backup restores it, and the user is told', async () => {
    await seedHistory()
    resetStorageSession()
    await storage.loadHistory()
    await storage.updateHistory((h) => h)
    files.set('history.json', '{broken')
    resetStorageSession()
    const h = await storage.loadHistory()
    expect(h.checkIns).toHaveLength(1)
    expect([...files.keys()].some((n) => /^history\.corrupt-.*\.json$/.test(n))).toBe(true)
    expect(notices.some((n) => n.includes('Restored from the last session’s backup'))).toBe(true)
  })

  it('a corrupt file with no backup reads as empty, and the bytes are kept', async () => {
    files.set('history.json', '[[[')
    expect(await storage.loadHistory()).toEqual(emptyHistory())
    expect([...files.values()]).toContain('[[[')
    expect(notices.some((n) => n.includes('no backup was found'))).toBe(true)
  })

  it('entries that had to be dropped keep the original file first', async () => {
    files.set('history.json', JSON.stringify({ planId: null, baselines: [], checkIns: [{ id: 'x', date: 'nope', balances: {} }] }))
    expect((await storage.loadHistory()).checkIns).toEqual([])
    expect([...files.keys()].some((n) => /^history\.corrupt-/.test(n))).toBe(true)
  })

  it('Delete all check-ins keeps a stamped copy, then empties the history and its plan id', async () => {
    await seedHistory()
    await storage.deleteHistory()
    expect(await storage.loadHistory()).toEqual(emptyHistory())
    const copy = [...files.keys()].find((n) => /^history\.pre-delete-.*\.json$/.test(n))
    expect(copy && JSON.parse(files.get(copy)!).checkIns).toHaveLength(1)
  })

  it('an import that brings a history keeps a copy of the current one, then replaces it', async () => {
    await seedHistory()
    const incoming = { ...emptyHistory(), checkIns: [{ id: 'imp', date: '2030-01-01', balances: {} }] }
    await storage.replaceHistoryFromImport(incoming)
    expect((await storage.loadHistory()).checkIns.map((c) => c.id)).toEqual(['imp'])
    expect([...files.keys()].some((n) => /^history\.pre-import-/.test(n))).toBe(true)
  })

  it('Delete backup copies also removes the history copies, and refuses while history.json is damaged', async () => {
    await storage.saveActive(INPUTS)
    await seedHistory()
    const copies = ['history.bak.json', 'history.corrupt-2026-01-01T00-00-00-000Z.json', 'history.pre-delete-2026-01-01T00-00-00-000Z.json', 'history.pre-import-2026-01-01T00-00-00-000Z.json']
    for (const n of copies) files.set(n, '{}')
    files.set('history.notes.json', '{}')
    resetStorageSession()
    const live = files.get('history.json')
    files.set('history.json', '{bad')
    expect((await storage.clearBackups()).ok).toBe(false)
    files.set('history.json', live!)
    const res = await storage.clearBackups()
    expect(res.ok).toBe(true)
    for (const n of copies) expect(files.has(n), n).toBe(false)
    expect(files.has('history.notes.json')).toBe(true)
    expect(files.get('history.json')).toBe(live)
  })
})

describe('plan export/import with check-in history', () => {
  const H = { ...emptyHistory(), planId: 'p', checkIns: [{ id: 'c1', date: '2027-12-18', balances: { p1CashBalance: 8000 } }] }

  it('an import carrying a history returns it apart from the inputs and never lists it as ignored', () => {
    const r = parseImportedPlan(JSON.stringify({ ...INPUTS, [CHECK_IN_HISTORY_KEY]: H }))
    if (!r.ok) throw new Error(r.error)
    expect(r.history?.checkIns.map((c) => c.id)).toEqual(['c1'])
    expect(r.dropped).not.toContain(CHECK_IN_HISTORY_KEY)
    expect((r.inputs as unknown as Record<string, unknown>)[CHECK_IN_HISTORY_KEY]).toBeUndefined()
  })

  it('a large history never pushes the plan over the import size check', () => {
    const series = Array.from({ length: 200 }, (_, i) => ({ year: 2026 + i, combined: 1, spend: 1, p10: 1, p50: 1, p90: 1 }))
    const baselines = Array.from({ length: 100 }, (_, i) => ({
      id: `b${i}`, planId: 'p', createdAt: '2026-12-19T12:00:00.000Z', baselineYear: 2026, inflation: 0.03, returnModel: 'assumed',
      projectedPath: series, projectedSpend: series, mcBands: series,
    }))
    const r = parseImportedPlan(JSON.stringify({ ...INPUTS, [CHECK_IN_HISTORY_KEY]: { ...H, baselines } }))
    if (!r.ok) throw new Error(r.error)
    expect(r.history?.baselines).toHaveLength(100)
  })

  it('a plan without one, or with an empty or junk one, carries none', () => {
    for (const carried of [undefined, emptyHistory(), 'junk']) {
      const r = parseImportedPlan(JSON.stringify(carried === undefined ? INPUTS : { ...INPUTS, [CHECK_IN_HISTORY_KEY]: carried }))
      if (!r.ok) throw new Error(r.error)
      expect(r.history).toBeUndefined()
    }
  })
})
