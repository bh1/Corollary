import { legacySpendPhases, legacyLifeExpenses } from '../calc/engine'
import {
  IRMAA_MFJ_THRESHOLDS,
  IRMAA_SINGLE_THRESHOLDS,
  IRMAA_PART_B_MONTHLY,
  IRMAA_PART_D_MONTHLY,
  ACA_CAP_PCTS,
} from '../constants/financial'
import type { CheckInHistory, ClearBackupsResult, FireInputs, InputChange, ParsedImport, ScenarioMeta } from '../types/index'
import { HISTORY_SCHEMA_VERSION, emptyHistory, sanitizeHistory } from './checkInHistory'
import { withBalancesYear } from './balancesYear'
import { DEF, DEFAULTS_VINTAGE } from './defaults'
import { migrateFigures } from './figureMigration'
import {
  MAX_IMPORT_CHARS, MAX_SCENARIO_FILE_CHARS, describeFields, exceedsJsonLimits, ignoredFields, sanitizeInputs,
} from './sanitize'
import { MAX_LABEL_CHARS } from '../constants/financial'

// ── Storage ──────────────────────────────────────────────────────────
// JSON files in the Tauri app-data dir:
//   macOS:   ~/Library/Application Support/com.corollary.app/active.json
//            ~/Library/Application Support/com.corollary.app/scenarios.json
//   Windows: %APPDATA%\com.corollary.app\active.json
//            %APPDATA%\com.corollary.app\scenarios.json

export interface ScenarioRecord extends ScenarioMeta {
  data: FireInputs
}

const ACTIVE_FILE = 'active.json'
const SCENARIOS_FILE = 'scenarios.json'
const HISTORY_FILE = 'history.json'

/**
 * scenarios.json holds the id counter alongside the records so ids are never reused.
 * max(id) + 1 handed a deleted scenario's id to the next save, which made
 * ScenarioMeta.id unusable as a durable key.
 */
interface ScenarioFile {
  nextId: number
  records: ScenarioRecord[]
}

const toMeta = ({ id, name, updatedAt, createdAt, description }: ScenarioRecord): ScenarioMeta => ({
  id,
  name,
  updatedAt,
  // Best-effort backfill for records saved before createdAt existed.
  createdAt: createdAt ?? updatedAt,
  description,
})

/**
 * Bumped whenever a saved plan needs reshaping on load.
 *   1 — v0.1.x: spendPhase1..3 / exp1..3 numbered scalars
 *   2 — spendPhases / lifeExpenses as lists
 *   3 — IRMAA modelled with Medicare's full 5 surcharge tiers (was 4)
 *   4 — account balances renamed: p1k401→p1Trad401kBalance, p1Roth→
 *       p1RothIraBalance, p1Taxable→p1TaxableBalance, p1HSA→p1HsaBalance, p1Cash→
 *       p1CashBalance (+ p2 equivalents), irsRothLimit→irsIraLimit
 *   5 — acaCapPcts (ACA Applicable Percentage Table) gained a wizard field of its own,
 *       was previously hardcoded with no FireInputs field at all
 *   6 — life expenses and windfalls belong to a person: `p1Age` became `person` + `age`
 *   7 — career break and life insurance got explicit switches (`pNBreakEnabled`, `pNLifeInsEnabled`)
 *   8 — bridge income per person: `bridgeIncome` + `bridgePerson` + type and ages became `pNBridge*`
 *   9 — Roth conversions per person: `rothConvertAmt` / `Person` / ages became `pNRothConvert*` plus `rothMode`
 *  10 — Social Security cut and ACA MAGI got switches (`ssCutEnabled`, `acaMagiAuto`)
 *  11 — bridge income got a per-person switch (`pNBridgeEnabled`)
 *  12 — the HSA invest switch is gone (`pNInvestHSA`); no calculation ever read it
 */
export const SCHEMA_VERSION = 13

/** The exact v3 → v4 rename map — old key present,
 *  new key absent, guarded by presence like the existing v1→v2 step so it's safe against
 *  an already-migrated file. */
const V4_RENAMES: [string, string][] = [
  ['p1k401', 'p1Trad401kBalance'],
  ['p1Roth', 'p1RothIraBalance'],
  ['p1Taxable', 'p1TaxableBalance'],
  ['p1HSA', 'p1HsaBalance'],
  ['p1Cash', 'p1CashBalance'],
  ['p2k401', 'p2Trad401kBalance'],
  ['p2Roth', 'p2RothIraBalance'],
  ['p2Taxable', 'p2TaxableBalance'],
  ['p2HSA', 'p2HsaBalance'],
  ['p2Cash', 'p2CashBalance'],
  ['irsRothLimit', 'irsIraLimit'],
]

interface VersionedInputs extends FireInputs {
  schemaVersion?: number
}

/**
 * Brings a saved plan up to the current shape. Runs on every load, so it must be safe to
 * apply to an already-current file — each step is guarded by what is actually present
 * rather than by the stamped version, since v0.1.x files carry no stamp at all.
 */
export function migrateInputs(raw: VersionedInputs): FireInputs {
  const out: VersionedInputs = { ...raw }

  // v1 → v2: fold the numbered scalars into lists, then drop them so the two cannot drift.
  if (!Array.isArray(out.spendPhases)) {
    out.spendPhases = legacySpendPhases(out).filter(
      p => p.amount > 0 && p.startAge > 0 && p.endAge > 0 && p.endAge > p.startAge,
    )
  }
  if (!Array.isArray(out.lifeExpenses)) {
    out.lifeExpenses = legacyLifeExpenses(out).filter(e => e.amount > 0 && e.age > 0)
  }
  for (const n of [1, 2, 3] as const) {
    delete out[`spendPhase${n}Label`]
    delete out[`spendPhase${n}Amount`]
    delete out[`spendPhase${n}StartAge`]
    delete out[`spendPhase${n}EndAge`]
    delete out[`exp${n}Label`]
    delete out[`exp${n}Amount`]
    delete out[`exp${n}P1Age`]
  }

  // v2 → v3: the IRMAA model gained Medicare's top surcharge tier (thresholds 4 → 5,
  // surcharge levels 5 → 6). A file from before the change carries short arrays; a length
  // mismatch means the old shape, so reset to the shipped schedule — the figure
  // migration refreshes these with each release anyway.
  const irmaaDefaults = {
    irmaaMFJThresholds: IRMAA_MFJ_THRESHOLDS,
    irmaaSingleThresholds: IRMAA_SINGLE_THRESHOLDS,
    irmaaPartBSurcharges: IRMAA_PART_B_MONTHLY,
    irmaaPartDSurcharges: IRMAA_PART_D_MONTHLY,
  } as const
  for (const [key, def] of Object.entries(irmaaDefaults) as [keyof typeof irmaaDefaults, readonly number[]][]) {
    const cur = out[key]
    if (!Array.isArray(cur) || cur.length !== def.length) {
      out[key] = [...def] as never
    }
  }

  // v3 → v4: fold the 5 legacy account-balance fields plus irsRothLimit onto the
  // per-account-kind names. Guarded by presence, not by the stamped
  // version, same as every step above — safe against an already-migrated file and against
  // a file that only has some of the old keys.
  const rec = out as unknown as Record<string, unknown>
  for (const [oldKey, newKey] of V4_RENAMES) {
    if (rec[newKey] === undefined && rec[oldKey] !== undefined) {
      rec[newKey] = rec[oldKey]
    }
    delete rec[oldKey]
  }

  // v4 → v5: acaCapPcts is a new field with no prior shape to migrate from — any file
  // missing it (or carrying a mismatched-length array from some future revert) gets the
  // shipped table, same guard style as the v2→v3 IRMAA backfill above.
  if (!Array.isArray(out.acaCapPcts) || out.acaCapPcts.length !== ACA_CAP_PCTS.length) {
    out.acaCapPcts = [...ACA_CAP_PCTS] as never
  }

  // v5 → v6: a life expense or windfall was keyed to Person 1's age; it now names its owner.
  // Guarded per entry, so an already-migrated entry (or one a user just added) is untouched.
  for (const key of ['lifeExpenses', 'windfalls'] as const) {
    const list = out[key] as unknown
    if (!Array.isArray(list)) continue
    out[key] = list.map((entry: unknown) => {
      if (typeof entry !== 'object' || entry === null) return entry
      const { p1Age, ...rest } = entry as Record<string, unknown>
      if (p1Age === undefined) return entry
      return { ...rest, person: rest.person ?? 'p1', age: rest.age ?? p1Age }
    }) as never
  }

  // v6 → v7: the break and life-insurance switches. A plan that already had a break start
  // age or a death benefit keeps counting it; a flag a file already carries is left alone.
  const flags = out as unknown as Record<string, unknown>
  for (const p of ['p1', 'p2'] as const) {
    if (flags[`${p}BreakEnabled`] === undefined) flags[`${p}BreakEnabled`] = Number(flags[`${p}BreakStartAge`]) > 0 ? 1 : 0
    if (flags[`${p}LifeInsEnabled`] === undefined) flags[`${p}LifeInsEnabled`] = Number(flags[`${p}LifeInsuranceBenefit`]) > 0 ? 1 : 0
  }

  // v9 → v10: the Social Security cut and the manual ACA MAGI got switches. A plan that already
  // had a cut year or a typed MAGI keeps using it; a flag a file already carries is left alone.
  if (flags.ssCutEnabled === undefined) flags.ssCutEnabled = Number(flags.ssCutYear) > 0 ? 1 : 0
  if (flags.acaMagiAuto === undefined) flags.acaMagiAuto = Number(flags.acaMAGI) > 0 ? 0 : 1

  // v7 → v8: one household bridge income tagged to a person became one per person. The old
  // income moves to its owner (Person 1 for an old file with no tag or no partner, as the
  // engine read it); the other person starts with none.
  const legacy = ['bridgeIncome', 'bridgePerson', 'bridgeIncomeType', 'bridgeStartAge', 'bridgeEndAge']
  if (legacy.some(k => flags[k] !== undefined)) {
    const owner = flags.bridgePerson === 'p2' && Number(flags.p2Enabled) !== 0 ? 'p2' : 'p1'
    const other = owner === 'p1' ? 'p2' : 'p1'
    const type = flags.bridgeIncomeType === 'wage' ? 'wage' : 'selfEmployed'
    const seed: Record<string, unknown> = {
      [`${owner}BridgeIncome`]: flags.bridgeIncome ?? 0,
      [`${owner}BridgeType`]: type,
      [`${owner}BridgeStartAge`]: flags.bridgeStartAge ?? 0,
      [`${owner}BridgeEndAge`]: flags.bridgeEndAge ?? 0,
      [`${other}BridgeIncome`]: 0,
      [`${other}BridgeType`]: type,
      [`${other}BridgeStartAge`]: 0,
      [`${other}BridgeEndAge`]: 0,
    }
    for (const [k, v] of Object.entries(seed)) if (flags[k] === undefined) flags[k] = v
    for (const k of legacy) delete flags[k]
  }

  // v8 → v9: one household Roth conversion tagged to a person became one per person, with the
  // fixed-vs-fill choice explicit. The old conversion moves to its owner (Person 1 for an old
  // file with no tag or no partner, as the engine read it) and counts as on when it had a fixed
  // amount or a fill target, as the engine read it; fill mode was "target above 0".
  const rothLegacy = ['rothConvertAmt', 'rothConvertPerson', 'rothConvertStartAge', 'rothConvertEndAge']
  if (rothLegacy.some(k => flags[k] !== undefined)) {
    const owner = flags.rothConvertPerson === 'p2' && Number(flags.p2Enabled) !== 0 ? 'p2' : 'p1'
    const other = owner === 'p1' ? 'p2' : 'p1'
    const fill = Number(flags.rothConvertFillTarget) > 0
    const seed: Record<string, unknown> = {
      rothMode: fill ? 'fill' : 'fixed',
      [`${owner}RothConvertOn`]: fill || Number(flags.rothConvertAmt) > 0 ? 1 : 0,
      [`${owner}RothConvertStartAge`]: flags.rothConvertStartAge ?? 0,
      [`${owner}RothConvertEndAge`]: flags.rothConvertEndAge ?? 0,
      [`${owner}RothConvertAmt`]: flags.rothConvertAmt ?? 0,
      [`${other}RothConvertOn`]: 0,
      [`${other}RothConvertStartAge`]: 0,
      [`${other}RothConvertEndAge`]: 0,
      [`${other}RothConvertAmt`]: 0,
    }
    for (const [k, v] of Object.entries(seed)) if (flags[k] === undefined) flags[k] = v
    for (const k of rothLegacy) delete flags[k]
  }

  // v10 → v11: bridge income got a switch per person. It runs after the v7 → v8 step so a
  // migrated amount counts; a plan with an amount keeps it on.
  for (const p of ['p1', 'p2'] as const) {
    if (flags[`${p}BridgeEnabled`] === undefined) flags[`${p}BridgeEnabled`] = Number(flags[`${p}BridgeIncome`]) > 0 ? 1 : 0
  }

  // v11 → v12: the HSA invest switch changed no number. Dropped here so an older export doesn't
  // report it as an ignored field.
  delete flags.p1InvestHSA
  delete flags.p2InvestHSA
  // v12 → v13: the dismissal of a Roth balance notice that no longer exists.
  delete flags.rothReclassificationNoticeDismissed

  out.schemaVersion = SCHEMA_VERSION
  return out
}

export const stampOf = (v: unknown): number => (typeof v === 'number' && Number.isFinite(v) ? v : 0)

/** Scenarios and imports advance their legally sourced figures by their own stamp, once per
 *  vintage; the entries are discarded and nothing is written back. */
const migrateFiguresOnRead = (inputs: FireInputs, stampValue: unknown): FireInputs =>
  migrateFigures(inputs, { figures: stampOf(stampValue) < DEFAULTS_VINTAGE, baselineVintage: null }).inputs

/** Every plan read back from disk or the webview copy goes through this before the app uses it:
 *  unusable values become defaults or are pulled into range, and nothing is merged over DEF, so an
 *  absent `lastAnnualUpdateYear` stays absent and the figure migration still runs. */
export function sanitizeLoaded(inputs: FireInputs): { inputs: FireInputs; changes: InputChange[] } {
  const { inputs: clean, changes } = sanitizeInputs(inputs as unknown as Record<string, unknown>, 'load')
  return { inputs: clean as unknown as FireInputs, changes }
}

const isMigratingWrite = (raw: { schemaVersion?: number } | null | undefined): boolean =>
  !!raw && (raw.schemaVersion ?? 0) < SCHEMA_VERSION

/** Written by a later build than this one. It is still opened, but only after a copy is kept: what this build saves over it
 *  carries this build's stamp, and a field a later build renamed reads as blank here. */
const isFromNewerVersion = (stamp: unknown, current: number): boolean => stampOf(stamp) > current

const NEWER_VERSION = 'saved by a newer version of Corollary'
const MAY_BE_MISSING = 'Anything this version doesn’t know may be missing here.'

type FsModule = typeof import('@tauri-apps/plugin-fs')

let fsModule: Promise<FsModule> | null = null
const fs = (): Promise<FsModule> => (fsModule ??= import('@tauri-apps/plugin-fs'))

let dirReady: Promise<void> | null = null
async function ensureDir(): Promise<void> {
  dirReady ??= (async () => {
    const { exists, mkdir, BaseDirectory } = await fs()
    if (!(await exists('', { baseDir: BaseDirectory.AppData }))) {
      await mkdir('', { baseDir: BaseDirectory.AppData, recursive: true })
    }
  })()
  return dirReady
}

/** A file existed but its contents are not usable. `recovered` is the parsed `.bak` payload
 *  when one survives, so the caller can choose between it and other sources. */
export class StorageCorruptError extends Error {
  constructor(readonly file: string, readonly recovered: unknown | null) {
    super(`${file} could not be parsed`)
    this.name = 'StorageCorruptError'
  }
}

/** The file could not be read at all (permissions, a lock) — distinct from "missing", which
 *  means seed it. Never collapse this into null: the caller would overwrite real data. */
export class StorageUnavailableError extends Error {
  constructor(readonly file: string, reason: unknown) {
    super(`${file} could not be read: ${reason instanceof Error ? reason.message : String(reason)}`)
    this.name = 'StorageUnavailableError'
  }
}

let noticeHandler: (message: string) => void = () => {}
/** The store registers itself here; going through a callback avoids a store ↔ storage cycle. */
export const setNoticeHandler = (fn: (message: string) => void): void => {
  noticeHandler = fn
}

// Session state. `lastReadOk` is what keeps a garbage file from ever being copied over the
// only good backup: a `.bak` is taken only from a file whose last read parsed (or was
// confirmed missing). `blocked` stops us writing over a file we could not read or could not
// preserve.
const lastReadOk = new Set<string>()
const sessionBackedUp = new Set<string>()
const migrationBackedUp = new Set<string>()
const corruptPreserved = new Set<string>()
const blocked = new Set<string>()
const scenarioChangeNoticed = new Set<number>()
const scenarioNewerNoticed = new Set<number>()

/** Test seam: module state otherwise leaks between tests. */
export function resetStorageSession(): void {
  lastReadOk.clear()
  sessionBackedUp.clear()
  migrationBackedUp.clear()
  corruptPreserved.clear()
  blocked.clear()
  scenarioChangeNoticed.clear()
  scenarioNewerNoticed.clear()
}

let queue: Promise<unknown> = Promise.resolve()
/** Every storage operation runs through one chain, so scenario read-modify-write cycles
 *  and the debounced active.json write can never interleave. */
function enqueue<T>(fn: () => Promise<T>): Promise<T> {
  const run = queue.then(fn)
  queue = run.catch(() => {})
  return run
}

type ReadResult<T> =
  | { status: 'missing' }
  | { status: 'ok'; value: T }
  | { status: 'corrupt'; raw: string }

const isPlainObject = (v: unknown): boolean => typeof v === 'object' && v !== null && !Array.isArray(v)
const isScenarioShape = (v: unknown): boolean =>
  Array.isArray(v) || (isPlainObject(v) && Array.isArray((v as { records?: unknown }).records))

async function readFile<T>(file: string, isShape: (v: unknown) => boolean): Promise<ReadResult<T>> {
  let text: string
  try {
    const { exists, readTextFile, BaseDirectory } = await fs()
    await ensureDir()
    if (!(await exists(file, { baseDir: BaseDirectory.AppData }))) {
      lastReadOk.add(file)
      blocked.delete(file)
      return { status: 'missing' }
    }
    text = await readTextFile(file, { baseDir: BaseDirectory.AppData })
  } catch (e) {
    lastReadOk.delete(file)
    blocked.add(file)
    throw new StorageUnavailableError(file, e)
  }
  // Oversize is "unavailable", never "corrupt": corrupt would replace the file with its backup or an empty list.
  const limit = file.startsWith('scenarios') ? MAX_SCENARIO_FILE_CHARS : MAX_IMPORT_CHARS
  if (text.length > limit) {
    lastReadOk.delete(file)
    blocked.add(file)
    throw new StorageUnavailableError(file, `the file is larger than ${limit / 1_000_000} MB`)
  }
  let value: unknown
  try {
    value = JSON.parse(text)
  } catch {
    value = undefined
  }
  if (value === undefined || !isShape(value)) {
    lastReadOk.delete(file)
    return { status: 'corrupt', raw: text }
  }
  lastReadOk.add(file)
  blocked.delete(file)
  return { status: 'ok', value: value as T }
}

async function writeFileAtomic(file: string, text: string): Promise<void> {
  const { writeTextFile, rename, remove, BaseDirectory } = await fs()
  await ensureDir()
  const baseDir = BaseDirectory.AppData
  const tmp = `${file}.tmp`
  await writeTextFile(tmp, text, { baseDir })
  try {
    await rename(tmp, file, { oldPathBaseDir: baseDir, newPathBaseDir: baseDir })
  } catch (e) {
    await remove(tmp, { baseDir }).catch(() => {})
    throw e
  }
}

const writeJSON = (file: string, value: unknown): Promise<void> =>
  writeFileAtomic(file, JSON.stringify(value, null, 2))

const bakName = (file: string): string => file.replace(/\.json$/, '.bak.json')

const STAMP_RE = '\\d{4}-\\d{2}-\\d{2}T\\d{2}-\\d{2}-\\d{2}-\\d{3}Z'
const KEEP_CORRUPT = 5
const KEEP_MIGRATION = 3
const KEEP_IMPORT = 10

/** Best-effort. Matches only `<base>.<tag><stamp>.json` with a strict anchored stamp and
 *  orders by the stamp in the name (never mtime), so active.json, scenarios.json, *.bak.json,
 *  *.tmp, legacy-scenarios.db.bak and any hand-named file are structurally unreachable. */
async function pruneBackups(file: string, tag: string, keep: number): Promise<number> {
  let removed = 0
  try {
    const { readDir, remove, BaseDirectory } = await fs()
    const baseDir = BaseDirectory.AppData
    const re = new RegExp(`^${file.replace(/\.json$/, '')}\\.${tag}(${STAMP_RE})\\.json$`)
    const stamped = (await readDir('', { baseDir }))
      .filter((e) => e.isFile && re.test(e.name))
      .sort((a, b) => b.name.localeCompare(a.name))
    for (const e of stamped.slice(keep)) {
      await remove(e.name, { baseDir }).then(() => removed++, () => {})
    }
  } catch {
    // Pruning must never fail the write that triggered it.
  }
  return removed
}

/** Backup files with a fixed name, which pruneBackups's stamped patterns can't reach. Listed by exact name,
 *  never matched, so a hand-named file next to them is structurally out of reach. */
const BACKUP_FILE_NAMES = ['active.bak.json', 'scenarios.bak.json', 'history.bak.json', 'legacy-scenarios.db.bak', 'active.json.tmp', 'scenarios.json.tmp', 'history.json.tmp']

async function removeIfPresent(name: string): Promise<boolean> {
  try {
    const { exists, remove, BaseDirectory } = await fs()
    const baseDir = BaseDirectory.AppData
    if (!(await exists(name, { baseDir }))) return false
    await remove(name, { baseDir })
    return true
  } catch {
    return false
  }
}

const stamp = (): string => new Date().toISOString().replace(/[:.]/g, '-')

/** Timestamped, best-effort backup of the pre-migration file — written once per session,
 *  before the first migrating write at a raised SCHEMA_VERSION, so a bad migration is
 *  recoverable rather than destructive (there is no downgrade path).
 *  Failure to back up must never block the load itself. */
async function backupBeforeMigration(file: string, raw: unknown): Promise<boolean> {
  if (migrationBackedUp.has(file)) return true
  try {
    await writeJSON(file.replace(/\.json$/, `.${stamp()}.json`), raw)
    // Recorded only once the copy exists, so a failed attempt is retried and never reported as kept.
    migrationBackedUp.add(file)
    await pruneBackups(file, '', KEEP_MIGRATION)
    return true
  } catch {
    // Best-effort — a failed backup must not prevent the migrating load from proceeding.
    return false
  }
}

/** Keeps the unparseable bytes before anything can overwrite them. Returns true when this
 *  call preserved them (false: already done this session). Throws, and blocks the file,
 *  if they could not be saved. */
async function preserveCorrupt(file: string, raw: string): Promise<boolean> {
  if (corruptPreserved.has(file)) return false
  try {
    await writeFileAtomic(file.replace(/\.json$/, `.corrupt-${stamp()}.json`), raw)
  } catch (e) {
    blocked.add(file)
    throw new StorageUnavailableError(file, e)
  }
  corruptPreserved.add(file)
  await pruneBackups(file, 'corrupt-', KEEP_CORRUPT)
  return true
}

async function readBak(file: string, isShape: (v: unknown) => boolean): Promise<unknown | null> {
  try {
    const res = await readFile<unknown>(bakName(file), isShape)
    return res.status === 'ok' ? res.value : null
  } catch {
    return null
  }
}

/** Single write path for the two live files: refuses a file we could not read or preserve,
 *  and takes the once-per-session `.bak` first (only from a file that last read cleanly). */
async function commit(file: string, value: unknown): Promise<void> {
  if (blocked.has(file)) {
    throw new StorageUnavailableError(file, 'not overwriting a file that could not be read — restart the app')
  }
  if (lastReadOk.has(file) && !sessionBackedUp.has(file)) {
    try {
      const { exists, copyFile, BaseDirectory } = await fs()
      const baseDir = BaseDirectory.AppData
      if (await exists(file, { baseDir })) {
        await copyFile(file, bakName(file), { fromPathBaseDir: baseDir, toPathBaseDir: baseDir })
      }
      sessionBackedUp.add(file)
    } catch {
      // Best-effort — the write itself still proceeds.
    }
  }
  await writeJSON(file, value)
  corruptPreserved.delete(file)
}

const isSameScenario = (candidate: unknown, gone: ScenarioRecord): boolean => {
  if (!isPlainObject(candidate)) return false
  const c = candidate as Partial<ScenarioRecord>
  if (c.id !== gone.id) return false
  // After a corrupt-file reset ids restart at 1, so an older backup can hold a different record with the same id.
  return c.createdAt !== undefined && gone.createdAt !== undefined ? c.createdAt === gone.createdAt : c.name === gone.name
}

/** A deleted scenario would otherwise live on in the once-per-session backup. Runs inside the same queued
 *  operation as the delete, after its write, so a delete that is the session's first write (which takes that
 *  backup from the pre-delete file) is covered too. Reads the file directly so the live-file read state is left alone. */
async function removeFromScenarioBackup(gone: ScenarioRecord): Promise<void> {
  const name = bakName(SCENARIOS_FILE)
  try {
    const { exists, readTextFile, BaseDirectory } = await fs()
    const baseDir = BaseDirectory.AppData
    if (!(await exists(name, { baseDir }))) return
    let parsed: unknown
    try {
      parsed = JSON.parse(await readTextFile(name, { baseDir }))
    } catch {
      parsed = undefined
    }
    if (!isScenarioShape(parsed)) {
      noticeHandler(`The scenario was deleted, but its backup file (${name}) couldn’t be read, so it may still hold a copy.`)
      return
    }
    const raw = parsed as ScenarioFile | ScenarioRecord[]
    const records: unknown[] = Array.isArray(raw) ? raw : raw.records
    const kept = records.filter((r) => !isSameScenario(r, gone))
    if (kept.length === records.length) return
    await writeJSON(name, Array.isArray(raw) ? kept : { ...raw, records: kept })
  } catch (e) {
    noticeHandler(`The scenario was deleted, but it couldn’t be removed from its backup file (${name}): ${e instanceof Error ? e.message : String(e)}`)
  }
}

/** A hand-edited or partly written file can lack a usable `nextId`; it is then rebuilt from
 *  the records, so a new scenario never gets an undefined or reused id. */
function normalizeScenarios(raw: ScenarioFile | ScenarioRecord[]): ScenarioFile {
  const records = Array.isArray(raw) ? raw : raw.records
  const maxId = records.reduce((max, r) => (Number.isFinite(r.id) ? Math.max(max, r.id) : max), 0)
  const stored = Array.isArray(raw) ? NaN : raw.nextId
  return { nextId: Number.isFinite(stored) && stored > maxId ? stored : maxId + 1, records }
}

const capLabel = (s: string | undefined): string | undefined => (s !== undefined && s.length > MAX_LABEL_CHARS ? s.slice(0, MAX_LABEL_CHARS) : s)

/** A record every scenario operation can safely read: a hand-edited or partly written file can
 *  hold `null`, a missing `updatedAt` or a non-object `data`, which would make each of them throw. */
function isUsableRecord(r: unknown): r is ScenarioRecord {
  if (!isPlainObject(r)) return false
  const rec = r as Record<string, unknown>
  return (
    typeof rec.id === 'number' && Number.isFinite(rec.id) &&
    typeof rec.name === 'string' && typeof rec.updatedAt === 'string' &&
    isPlainObject(rec.data) &&
    (rec.description === undefined || typeof rec.description === 'string')
  )
}

/** The records every scenario operation can read, labels capped, and how many had to be dropped or shortened. */
function usableScenarios(raw: ScenarioFile | ScenarioRecord[]): { file: ScenarioFile; adjusted: number } {
  const records: unknown[] = Array.isArray(raw) ? raw : raw.records
  const kept: ScenarioRecord[] = []
  let adjusted = 0
  for (const r of records) {
    if (!isUsableRecord(r)) {
      adjusted++
      continue
    }
    const name = capLabel(r.name) as string
    const description = capLabel(r.description)
    if (name !== r.name || description !== r.description) adjusted++
    kept.push(name === r.name && description === r.description ? r : { ...r, name, description })
  }
  return { file: normalizeScenarios(Array.isArray(raw) ? kept : { nextId: raw.nextId, records: kept }), adjusted }
}

/** Keeps the usable records. If any had to be set aside or shortened, the file as it was is kept
 *  first as a `.corrupt-` copy, so the next write can't destroy what the user could still recover. */
async function vetScenarioRecords(raw: ScenarioFile | ScenarioRecord[]): Promise<ScenarioFile> {
  const { file, adjusted } = usableScenarios(raw)
  if (adjusted > 0 && !corruptPreserved.has(SCENARIOS_FILE) && (await preserveCorrupt(SCENARIOS_FILE, JSON.stringify(raw)))) {
    noticeHandler(
      `${adjusted} saved scenario${adjusted === 1 ? ' was' : 's were'} unreadable or too long and ${adjusted === 1 ? 'was' : 'were'} set aside or shortened. The original file was kept in the app-data folder.`,
    )
  }
  return file
}

/** Reads either the current { nextId, records } shape or the original bare array. A corrupt
 *  file is preserved first, then replaced in memory by `scenarios.bak.json` if that parses,
 *  else by an empty list — the write that follows can then no longer destroy anything. */
async function readScenarioFile(): Promise<ScenarioFile> {
  const res = await readFile<ScenarioFile | ScenarioRecord[]>(SCENARIOS_FILE, isScenarioShape)
  if (res.status === 'ok') return vetScenarioRecords(res.value)
  if (res.status === 'missing') return { nextId: 1, records: [] }
  const newlyPreserved = await preserveCorrupt(SCENARIOS_FILE, res.raw)
  const bak = (await readBak(SCENARIOS_FILE, isScenarioShape)) as ScenarioFile | ScenarioRecord[] | null
  if (newlyPreserved) {
    noticeHandler(
      bak
        ? 'Saved scenarios could not be read. Restored from the last session’s backup; the unreadable file was kept next to it.'
        : 'Saved scenarios could not be read and no backup was found. The unreadable file was kept in the app-data folder.',
    )
  }
  // The backup is a raw copy of a file that may only have read cleanly after vetting, so it gets the same vetting.
  return bak ? usableScenarios(bak).file : { nextId: 1, records: [] }
}

const writeScenarioFile = (file: ScenarioFile): Promise<void> => commit(SCENARIOS_FILE, file)

/** The plans saved under `ids`, brought up to the current shape and checked. Reads the file once, and writes it at most
 *  once: only when a record had to be migrated. */
async function readScenarioPlans(ids: readonly number[]): Promise<Map<number, FireInputs | Error>> {
  const file = await readScenarioFile()
  const records = file.records.filter((r) => ids.includes(r.id))
  const stamps = new Map(records.map((r) => [r.id, r.data.lastAnnualUpdateYear as unknown]))
  const out = new Map<number, FireInputs | Error>()
  const attempt = (rec: ScenarioRecord, fn: () => void): void => {
    try {
      fn()
    } catch (e) {
      out.set(rec.id, e instanceof Error ? e : new Error(String(e)))
    }
  }
  const newer = new Set(records.filter((r) => isFromNewerVersion((r.data as VersionedInputs).schemaVersion, SCHEMA_VERSION)))
  if (newer.size > 0 || records.some((r) => isMigratingWrite(r.data as VersionedInputs))) await backupBeforeMigration(SCENARIOS_FILE, file)
  const plans = new Map<number, FireInputs>()
  let migrated = false
  for (const rec of records) {
    attempt(rec, () => {
      const current = migrateInputs(rec.data as VersionedInputs)
      migrated ||= isMigratingWrite(rec.data as VersionedInputs)
      plans.set(rec.id, current)
      // A newer build's record is only read: writing it back would stamp it as this build's.
      if (!newer.has(rec)) rec.data = current
    })
  }
  if (migrated) await writeScenarioFile(file)
  const unannounced = [...newer].filter((r) => !scenarioNewerNoticed.has(r.id))
  if (unannounced.length > 0) {
    for (const r of unannounced) scenarioNewerNoticed.add(r.id)
    const which = unannounced.map((r) => `“${capLabel(r.name)}”`).join(', ')
    noticeHandler(`${unannounced.length === 1 ? `Scenario ${which} was` : `Scenarios ${which} were`} ${NEWER_VERSION}. ${MAY_BE_MISSING} ${unannounced.length === 1 ? 'The saved scenario is' : 'The saved scenarios are'} unchanged unless you update ${unannounced.length === 1 ? 'it' : 'them'}.`)
  }
  for (const rec of records) {
    if (out.has(rec.id)) continue
    attempt(rec, () => {
      const { inputs, changes } = sanitizeLoaded(plans.get(rec.id)!)
      if (changes.length > 0 && !scenarioChangeNoticed.has(rec.id)) {
        scenarioChangeNoticed.add(rec.id)
        noticeHandler(
          `Scenario “${capLabel(rec.name)}” had values that can’t be used (${describeFields(changes.map((c) => c.key))}), so they were reset or adjusted when it loaded. The saved scenario is unchanged unless you update it.`,
        )
      }
      // Without a stamp, the year the plan was open when it was saved comes before the record's date, which a rename moves.
      out.set(rec.id, migrateFiguresOnRead(withBalancesYear(inputs, inputs.currentYear, new Date(rec.updatedAt).getFullYear()), stamps.get(rec.id)))
    })
  }
  return out
}

/** history.json, sanitized. Missing is an empty history. A corrupt file is kept first, then replaced in memory by
 *  `history.bak.json` if that parses, else by an empty history; entries that had to be dropped keep the original
 *  file as a `.corrupt-` copy. Either way the next write can no longer destroy anything the user could recover. */
async function readHistoryFile(): Promise<CheckInHistory> {
  const res = await readFile<unknown>(HISTORY_FILE, isPlainObject)
  if (res.status === 'missing') return emptyHistory()
  if (res.status === 'ok') {
    const { history, changes } = sanitizeHistory(res.value)
    if (isFromNewerVersion((res.value as { historySchemaVersion?: unknown }).historySchemaVersion, HISTORY_SCHEMA_VERSION) && !migrationBackedUp.has(HISTORY_FILE)) {
      if (!(await backupBeforeMigration(HISTORY_FILE, res.value))) {
        lastReadOk.delete(HISTORY_FILE)
        blocked.add(HISTORY_FILE)
        throw new StorageUnavailableError(HISTORY_FILE, 'a copy of the newer version’s file could not be kept')
      }
      noticeHandler(`Your check-in history was ${NEWER_VERSION}. A copy of the file is kept in the app-data folder. ${MAY_BE_MISSING}`)
    }
    if (changes > 0 && (await preserveCorrupt(HISTORY_FILE, JSON.stringify(res.value)))) {
      noticeHandler(`${changes} check-in ${changes === 1 ? 'entry was' : 'entries were'} unreadable and set aside. The original file was kept in the app-data folder.`)
    }
    return history
  }
  const newlyPreserved = await preserveCorrupt(HISTORY_FILE, res.raw)
  const bak = await readBak(HISTORY_FILE, isPlainObject)
  if (newlyPreserved) {
    noticeHandler(
      bak
        ? 'Your check-in history could not be read. Restored from the last session’s backup; the unreadable file was kept next to it.'
        : 'Your check-in history could not be read and no backup was found. The unreadable file was kept in the app-data folder.',
    )
  }
  return bak ? sanitizeHistory(bak).history : emptyHistory()
}

/** A stamped copy of history.json beside it (`history.<tag><stamp>.json`), before an import or a delete replaces it. */
async function backupHistory(tag: 'pre-import-' | 'pre-delete-'): Promise<void> {
  const current = await readHistoryFile()
  if (current.baselines.length === 0 && current.checkIns.length === 0) return
  await writeJSON(`history.${tag}${stamp()}.json`, current)
  await pruneBackups(HISTORY_FILE, tag, KEEP_IMPORT)
}

/** History operations report failures to the banner, like scenarios. */
function historyOp<T>(fn: () => Promise<T>): Promise<T> {
  return enqueue(fn).catch((e) => {
    noticeHandler(`Couldn’t access your check-in history: ${e instanceof Error ? e.message : String(e)}`)
    throw e
  })
}

/** Scenario operations also report to the banner: callers (ScenarioManager) don't catch. */
function scenarioOp<T>(fn: () => Promise<T>): Promise<T> {
  return enqueue(fn).catch((e) => {
    noticeHandler(`Couldn’t access saved scenarios: ${e instanceof Error ? e.message : String(e)}`)
    throw e
  })
}

const LEGACY_KEY = /^(spendPhase|exp)\d(Label|Amount|StartAge|EndAge|P1Age)$/
const LEGACY_RENAMED = new Set(V4_RENAMES.map(([oldKey]) => oldKey))
const hasOwn = (obj: object, key: string): boolean => Object.prototype.hasOwnProperty.call(obj, key)

/** The top-level key an exported plan carries its check-in history under, when the user includes it. */
export const CHECK_IN_HISTORY_KEY = 'checkInHistory'

export const IMPORT_TOO_LARGE = `That file is too large to be a Corollary plan (over ${MAX_IMPORT_CHARS / 1_000_000} MB).`

/**
 * Validates an exported plan. Order matters: migrate FIRST, filter second — the legacy keys
 * the migration consumes (p1k401, spendPhaseN*, expN*) are not in DEF, so filtering first
 * would drop them and silently reset balances on any pre-v4 export. (The old import also
 * merged over DEF before migrating, which had the same effect.) Unknown and unusable fields
 * are named in `dropped`, and anything pulled into range or cut short in `changed`, so the
 * caller can say what was ignored or adjusted.
 */
export function parseImportedPlan(text: string): ParsedImport {
  if (text.length > MAX_IMPORT_CHARS) return { ok: false, error: IMPORT_TOO_LARGE }
  let raw: unknown
  try {
    raw = JSON.parse(text)
  } catch {
    return { ok: false, error: 'That file is not valid JSON.' }
  }
  // An export may carry the check-in history beside the plan. It is set aside before the size check, which
  // is sized for a plan (sanitizeHistory caps the history on its own), and never reported as an ignored field;
  // whether it replaces the current history is the user's choice.
  let history: CheckInHistory | undefined
  if (isPlainObject(raw) && hasOwn(raw as object, CHECK_IN_HISTORY_KEY)) {
    const { [CHECK_IN_HISTORY_KEY]: carried, ...rest } = raw as Record<string, unknown>
    const h = sanitizeHistory(carried).history
    if (h.baselines.length > 0 || h.checkIns.length > 0) history = h
    raw = rest
  }
  if (exceedsJsonLimits(raw)) return { ok: false, error: 'That file is nested too deeply or holds too many entries to be a Corollary plan.' }
  if (!isPlainObject(raw)) return { ok: false, error: 'That file is not a Corollary plan (expected a JSON object).' }
  const keys = Object.keys(raw as object)
  const recognized = keys.some((k) => hasOwn(DEF, k) || LEGACY_RENAMED.has(k) || LEGACY_KEY.test(k))
  if (!recognized) return { ok: false, error: 'That file has no fields Corollary recognizes.' }

  // Migrate the raw file alone: merged over DEF first, the zeroed new-name balances would
  // shadow the legacy keys and the guarded rename would never fire.
  const migrated = migrateInputs(raw as VersionedInputs) as unknown as Record<string, unknown>
  const { inputs: accepted, changes } = sanitizeInputs(migrated, 'import')
  // An export from before balances carried a year was last open in its `currentYear`, so they can't be newer than that.
  const merged = withBalancesYear({ ...DEF, ...accepted, schemaVersion: SCHEMA_VERSION } as FireInputs, accepted.currentYear)
  return {
    ok: true,
    inputs: migrateFiguresOnRead(merged, accepted.lastAnnualUpdateYear),
    dropped: ignoredFields(changes),
    changed: changes.filter((c) => c.reason !== 'unrecognized' && c.reason !== 'dropped'),
    ...(history ? { history } : {}),
    ...(isFromNewerVersion((raw as VersionedInputs).schemaVersion, SCHEMA_VERSION) ? { newer: true as const } : {}),
  }
}

/** Dispatched on `window` after a scenario is saved outside the app store hook, so the Scenarios list reloads. */
export const SCENARIOS_CHANGED = 'corollary:scenarios-changed'

/** Plans in memory are always the current shape, but one built from defaults carries no version; unstamped, it would
 *  look old on its next read and leave a needless pre-upgrade copy. */
const stamped = (data: FireInputs): FireInputs => ({ ...data, schemaVersion: SCHEMA_VERSION }) as FireInputs

export const storage = {
  /** Writes a user-chosen export (plan JSON, projection CSV) through the save dialog. A write
   *  failure is thrown for the caller to report; cancelling the dialog is not an error. */
  exportTextFile: async (text: string, filename: string, filter: { name: string; extensions: string[] }): Promise<'saved' | 'cancelled'> => {
    const { save } = await import('@tauri-apps/plugin-dialog')
    const path = await save({ defaultPath: filename, filters: [filter] })
    if (!path) return 'cancelled'
    const { writeTextFile } = await fs()
    await writeTextFile(path, text)
    return 'saved'
  },
  /** Snapshot of the plan about to be replaced (import, sample, scenario load, reset). Taken from the caller's
   *  in-memory state, not the file, which can lag an edit by up to the 500 ms debounce. */
  backupBeforeImport: (current: FireInputs): Promise<void> =>
    enqueue(async () => {
      await writeJSON(`active.pre-import-${stamp()}.json`, current)
      await pruneBackups(ACTIVE_FILE, 'pre-import-', KEEP_IMPORT)
    }),
  loadActive: (): Promise<FireInputs | null> =>
    enqueue(async () => {
      const res = await readFile<VersionedInputs>(ACTIVE_FILE, isPlainObject)
      if (res.status === 'missing') return null
      if (res.status === 'corrupt') {
        await preserveCorrupt(ACTIVE_FILE, res.raw)
        throw new StorageCorruptError(ACTIVE_FILE, await readBak(ACTIVE_FILE, isPlainObject))
      }
      if (isMigratingWrite(res.value)) await backupBeforeMigration(ACTIVE_FILE, res.value)
      const { inputs, changes } = sanitizeLoaded(migrateInputs(res.value))
      const newer = isFromNewerVersion(res.value.schemaVersion, SCHEMA_VERSION)
      if (newer || changes.length > 0) {
        // The next autosave overwrites the file with the plan as this build reads it, so the original is kept first.
        // If it can't be kept, the file is left alone rather than overwritten.
        if (!(await backupBeforeMigration(ACTIVE_FILE, res.value))) {
          lastReadOk.delete(ACTIVE_FILE)
          blocked.add(ACTIVE_FILE)
          throw new StorageUnavailableError(ACTIVE_FILE, 'a copy of the original could not be kept before changing it')
        }
        const adjusted = `had values that can’t be used (${describeFields(changes.map((c) => c.key))}), so they were reset or adjusted when it loaded.`
        noticeHandler(
          newer
            ? `This plan was ${NEWER_VERSION}. A copy of the file is kept in the app-data folder. ${MAY_BE_MISSING}${changes.length > 0 ? ` It also ${adjusted}` : ''}`
            : `Your saved plan ${adjusted} A copy of the file as it was is kept in the app-data folder.`,
        )
      }
      return inputs
    }),
  saveActive: (data: FireInputs): Promise<void> => enqueue(() => commit(ACTIVE_FILE, { ...data, schemaVersion: SCHEMA_VERSION })),
  listScenarios: (): Promise<ScenarioMeta[]> =>
    scenarioOp(async () => {
      const { records } = await readScenarioFile()
      return records.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt)).map(toMeta)
    }),
  loadScenario: (id: number): Promise<FireInputs | null> =>
    scenarioOp(async () => {
      const plan = (await readScenarioPlans([id])).get(id)
      if (plan instanceof Error) throw plan
      return plan ?? null
    }),
  /** Several scenarios from one read of the file. A missing or unusable one is left out, so it can't cost the rest. */
  loadScenarios: (ids: number[]): Promise<Map<number, FireInputs>> =>
    scenarioOp(async () => new Map([...(await readScenarioPlans(ids))].filter((e): e is [number, FireInputs] => !(e[1] instanceof Error)))),
  saveScenario: (name: string, data: FireInputs, description?: string): Promise<number> =>
    scenarioOp(async () => {
      const file = await readScenarioFile()
      const id = file.nextId
      const now = new Date().toISOString()
      file.records.push({ id, name, description, updatedAt: now, createdAt: now, data: stamped(data) })
      file.nextId = id + 1
      await writeScenarioFile(file)
      return id
    }),
  updateScenario: (id: number, name: string, data: FireInputs, description?: string): Promise<void> =>
    scenarioOp(async () => {
      const file = await readScenarioFile()
      const rec = file.records.find((r) => r.id === id)
      if (!rec) return
      rec.name = name
      rec.description = description
      rec.data = stamped(data)
      rec.updatedAt = new Date().toISOString()
      await writeScenarioFile(file)
    }),
  renameScenario: (id: number, name: string, description?: string): Promise<void> =>
    scenarioOp(async () => {
      const file = await readScenarioFile()
      const rec = file.records.find((r) => r.id === id)
      if (!rec) return
      rec.name = name
      rec.description = description
      rec.updatedAt = new Date().toISOString()
      await writeScenarioFile(file)
    }),
  duplicateScenario: (id: number, name: string): Promise<number> =>
    scenarioOp(async () => {
      const file = await readScenarioFile()
      const src = file.records.find((r) => r.id === id)
      if (!src) throw new Error('scenario not found')
      const newId = file.nextId
      const now = new Date().toISOString()
      file.records.push({ id: newId, name, description: src.description, updatedAt: now, createdAt: now, data: src.data })
      file.nextId = newId + 1
      await writeScenarioFile(file)
      return newId
    }),
  deleteScenario: (id: number): Promise<void> =>
    scenarioOp(async () => {
      const file = await readScenarioFile()
      const gone = file.records.find((r) => r.id === id)
      file.records = file.records.filter((r) => r.id !== id)
      await writeScenarioFile(file)
      if (gone) await removeFromScenarioBackup(gone)
    }),
  /** The check-in history (history.json): baselines and check-ins, kept apart from the plan's inputs. */
  loadHistory: (): Promise<CheckInHistory> => historyOp(readHistoryFile),
  /** Read-modify-write in one queued step, so two quick edits can never lose one another. */
  updateHistory: (fn: (h: CheckInHistory) => CheckInHistory): Promise<CheckInHistory> =>
    historyOp(async () => {
      const next = sanitizeHistory(fn(await readHistoryFile())).history
      await commit(HISTORY_FILE, next)
      return next
    }),
  /** "Delete all check-ins": a stamped copy first, then an empty history (the plan id goes too). */
  deleteHistory: (): Promise<void> =>
    historyOp(async () => {
      await backupHistory('pre-delete-')
      await commit(HISTORY_FILE, emptyHistory())
    }),
  /** Replaces the history with one carried in by an import, keeping a stamped copy of the current one first. */
  replaceHistoryFromImport: (incoming: CheckInHistory): Promise<void> =>
    historyOp(async () => {
      await backupHistory('pre-import-')
      await commit(HISTORY_FILE, sanitizeHistory(incoming).history)
    }),
  /** Deletes every file the app writes: the live files, their backups and copies, and half-written temporary files.
   *  Anything else in the folder is left alone. Rejects with the names of files that are still there. */
  eraseAll: (): Promise<void> =>
    enqueue(async () => {
      for (const file of [ACTIVE_FILE, SCENARIOS_FILE, HISTORY_FILE]) {
        for (const tag of ['', 'corrupt-', 'pre-import-', 'pre-delete-']) await pruneBackups(file, tag, 0)
      }
      const live = [ACTIVE_FILE, SCENARIOS_FILE, HISTORY_FILE]
      const names = [...BACKUP_FILE_NAMES, ...live]
      for (const name of names) await removeIfPresent(name)
      const { readDir, BaseDirectory } = await fs()
      const ours = new RegExp(`^(?:(?:active|scenarios|history)\\.(?:(?:corrupt-|pre-import-|pre-delete-)?${STAMP_RE}\\.)?json(?:\\.tmp)?)$`)
      const left = (await readDir('', { baseDir: BaseDirectory.AppData })).map((e) => e.name).filter((n) => ours.test(n) || names.includes(n))
      if (left.length > 0) throw new Error(`these files couldn’t be deleted: ${left.join(', ')}`)
      resetStorageSession()
    }),
  /** Deletes the previous-session backups, the pre-upgrade and pre-repair copies, kept-unreadable files and
   *  pre-import copies. Refuses unless both live files read cleanly right now: after a damaged read those copies
   *  are exactly what recovery needs. Never touches active.json or scenarios.json. */
  clearBackups: (): Promise<ClearBackupsResult> =>
    enqueue(async () => {
      const refuse = (): ClearBackupsResult => ({
        ok: false,
        reason: 'your saved plan, scenarios or check-in history weren’t read cleanly this launch, and these copies are what recovery would use',
      })
      try {
        const active = await readFile(ACTIVE_FILE, isPlainObject)
        const scenarios = await readFile(SCENARIOS_FILE, isScenarioShape)
        const history = await readFile(HISTORY_FILE, isPlainObject)
        if (active.status === 'corrupt' || scenarios.status === 'corrupt' || history.status === 'corrupt') return refuse()
      } catch {
        return refuse()
      }
      let removed = 0
      for (const file of [ACTIVE_FILE, SCENARIOS_FILE, HISTORY_FILE]) {
        for (const tag of ['', 'corrupt-', 'pre-import-', 'pre-delete-']) removed += await pruneBackups(file, tag, 0)
      }
      for (const name of BACKUP_FILE_NAMES) if (await removeIfPresent(name)) removed++
      // The next save takes a fresh backup of the file as it is now, which holds only what is still in your plan.
      sessionBackedUp.clear()
      migrationBackedUp.clear()
      corruptPreserved.clear()
      return { ok: true, removed }
    }),
}
