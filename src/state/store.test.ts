import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { CURRENT_YEAR_DEFAULTS, DEF, DEFAULTS_VINTAGE } from './defaults'
import { STATE_TAX_TABLE_YEAR } from '../constants/stateIncomeTax'
import { RULE_CHANGE_NOTES } from './ruleChangeNotes'
import { editStateTaxFigure, materializeStateSnapshot } from './stateTaxSnapshot'
import type { FireInputs } from '../types/index'

vi.mock('./storage', async (orig) => {
  const actual = await orig<typeof import('./storage')>()
  return { ...actual, setNoticeHandler: vi.fn(actual.setNoticeHandler), storage: { loadActive: vi.fn(), saveActive: vi.fn() } }
})

const ls = vi.hoisted(() => new Map<string, string>())
const fakeLocalStorage = {
  getItem: (k: string) => ls.get(k) ?? null,
  setItem: (k: string, v: string) => void ls.set(k, v),
  removeItem: (k: string) => void ls.delete(k),
}

// zustand is loaded outside the test's global scope, so vi.stubGlobal never reaches its
// default storage; hand persist the same fake explicitly.
vi.mock('zustand/middleware', async (orig) => {
  const actual = await orig<typeof import('zustand/middleware')>()
  return {
    ...actual,
    persist: ((cfg: never, opts: { name: string }) =>
      actual.persist(cfg, { ...opts, storage: actual.createJSONStorage(() => fakeLocalStorage) })) as unknown as typeof actual.persist,
  }
})

const STORAGE_KEY = 'corollary_v1'
const DIRTY_KEY = 'corollary_dirty'

const withSalary = (p1Salary: number): FireInputs => ({ ...DEF, p1Salary })

function seedLocal(inputs: FireInputs): void {
  ls.set(STORAGE_KEY, JSON.stringify({ state: { inputs }, version: 5 }))
}

async function freshStore() {
  vi.resetModules()
  const store = await import('./store')
  const storageMod = await import('./storage')
  const storage = storageMod.storage as unknown as {
    loadActive: ReturnType<typeof vi.fn>
    saveActive: ReturnType<typeof vi.fn>
  }
  storage.loadActive.mockReset()
  storage.saveActive.mockReset().mockResolvedValue(undefined)
  return { ...store, storage, StorageCorruptError: storageMod.StorageCorruptError, StorageUnavailableError: storageMod.StorageUnavailableError }
}

const salary = (s: { useInputsStore: { getState: () => { inputs: FireInputs } } }) =>
  s.useInputsStore.getState().inputs.p1Salary

describe('bootstrapInputs precedence', () => {
  beforeEach(() => {
    ls.clear()
    vi.stubGlobal('localStorage', fakeLocalStorage)
    vi.useFakeTimers()
  })
  afterEach(() => {
    vi.useRealTimers()
    vi.unstubAllGlobals()
  })

  it('file ok, marker clear: the file wins over a different localStorage copy', async () => {
    seedLocal(withSalary(1))
    const s = await freshStore()
    s.storage.loadActive.mockResolvedValue(withSalary(2))
    await s.bootstrapInputs()
    expect(salary(s)).toBe(2)
    expect(s.useInputsStore.getState().ready).toBe(true)
    expect(s.useInputsStore.getState().storageNotice).toBeNull()
  })

  it('file ok, marker set and a local copy: the local copy is kept and written on ready', async () => {
    seedLocal(withSalary(1))
    ls.set(DIRTY_KEY, '1')
    const s = await freshStore()
    s.storage.loadActive.mockResolvedValue(withSalary(2))
    await s.bootstrapInputs()
    expect(salary(s)).toBe(1)
    await vi.advanceTimersByTimeAsync(500)
    expect(s.storage.saveActive).toHaveBeenCalledTimes(1)
    expect(s.storage.saveActive.mock.calls[0][0].p1Salary).toBe(1)
    expect(ls.has(DIRTY_KEY)).toBe(false)
  })

  it('a plan saved before the Social Security benefit cut existed loads with no cut', async () => {
    const legacy = withSalary(2) as Partial<FireInputs>
    delete legacy.ssCutYear
    delete legacy.ssCutPayablePct
    const s = await freshStore()
    s.storage.loadActive.mockResolvedValue(legacy)
    await s.bootstrapInputs()
    expect(s.useInputsStore.getState().inputs.ssCutYear).toBe(0)
    expect(s.useInputsStore.getState().inputs.ssCutPayablePct).toBe(DEF.ssCutPayablePct)
  })

  it('file missing: seeds active.json from the localStorage copy', async () => {
    seedLocal(withSalary(3))
    const s = await freshStore()
    s.storage.loadActive.mockResolvedValue(null)
    await s.bootstrapInputs()
    expect(s.storage.saveActive.mock.calls[0][0].p1Salary).toBe(3)
  })

  it('writes an edit straight away when the window is hidden or closing, without waiting out the debounce', async () => {
    const win = new EventTarget()
    vi.stubGlobal('window', win)
    vi.stubGlobal('document', new EventTarget())
    const s = await freshStore()
    s.storage.loadActive.mockResolvedValue(null)
    await s.bootstrapInputs()
    await vi.advanceTimersByTimeAsync(500)
    s.storage.saveActive.mockClear()
    s.useInputsStore.getState().update('p1Salary', 123)
    expect(s.storage.saveActive).not.toHaveBeenCalled()
    win.dispatchEvent(new Event('pagehide'))
    expect(s.storage.saveActive).toHaveBeenCalledTimes(1)
    expect(s.storage.saveActive.mock.calls[0][0].p1Salary).toBe(123)
    await vi.advanceTimersByTimeAsync(600)
    expect(s.storage.saveActive).toHaveBeenCalledTimes(1)
  })

  it('file missing and nothing stored: seeds defaults', async () => {
    const s = await freshStore()
    s.storage.loadActive.mockResolvedValue(null)
    await s.bootstrapInputs()
    expect(s.storage.saveActive.mock.calls[0][0].p1Salary).toBe(s.useInputsStore.getState().inputs.p1Salary)
    expect(s.useInputsStore.getState().inputs.p1Name).toBe(DEF.p1Name)
  })

  it('file corrupt with a localStorage copy: the copy wins over .bak, with a notice', async () => {
    seedLocal(withSalary(1))
    const s = await freshStore()
    s.storage.loadActive.mockRejectedValue(new s.StorageCorruptError('active.json', withSalary(9)))
    await s.bootstrapInputs()
    expect(salary(s)).toBe(1)
    expect(s.useInputsStore.getState().storageNotice).toMatch(/unreadable/)
  })

  it('file corrupt, no localStorage copy: falls back to the .bak payload, with a notice', async () => {
    const s = await freshStore()
    s.storage.loadActive.mockRejectedValue(new s.StorageCorruptError('active.json', withSalary(9)))
    await s.bootstrapInputs()
    expect(salary(s)).toBe(9)
    expect(s.useInputsStore.getState().storageNotice).toMatch(/backup/)
  })

  it('file corrupt, no copy and no .bak: defaults, with a notice', async () => {
    const s = await freshStore()
    s.storage.loadActive.mockRejectedValue(new s.StorageCorruptError('active.json', null))
    await s.bootstrapInputs()
    expect(salary(s)).toBe(DEF.p1Salary)
    expect(s.useInputsStore.getState().storageNotice).toMatch(/no backup/)
    expect(s.useInputsStore.getState().ready).toBe(true)
  })

  it('file unreadable: keeps the hydrated state, does not seed, and says so', async () => {
    seedLocal(withSalary(5))
    const s = await freshStore()
    s.storage.loadActive.mockRejectedValue(new s.StorageUnavailableError('active.json', new Error('locked')))
    await s.bootstrapInputs()
    expect(salary(s)).toBe(5)
    expect(s.storage.saveActive).not.toHaveBeenCalled()
    expect(s.useInputsStore.getState().storageNotice).toMatch(/couldn’t be read/)
  })

  it('an unreadable file with no local copy: the defaults shown meanwhile never replace it on the next launch', async () => {
    const s = await freshStore()
    s.storage.loadActive.mockRejectedValue(new s.StorageUnavailableError('active.json', new Error('locked')))
    await s.bootstrapInputs()
    s.useInputsStore.getState().update('p1Salary', 77)
    await vi.advanceTimersByTimeAsync(1000)
    const again = await freshStore()
    again.storage.loadActive.mockResolvedValue(withSalary(2))
    await again.bootstrapInputs()
    expect(salary(again)).toBe(2)
    again.useInputsStore.getState().update('p1Salary', 3)
    const third = await freshStore()
    third.storage.loadActive.mockResolvedValue(withSalary(2))
    await third.bootstrapInputs()
    expect(salary(third)).toBe(3)
  })

  it('an edit made before ready survives bootstrap instead of being clobbered by the file', async () => {
    const s = await freshStore()
    s.storage.loadActive.mockResolvedValue(withSalary(2))
    s.useInputsStore.getState().update('p1Salary', 77)
    expect(ls.get(DIRTY_KEY)).toBe('1')
    await s.bootstrapInputs()
    expect(salary(s)).toBe(77)
  })

  it('an edit made while the file is loading wins over the file', async () => {
    const s = await freshStore()
    let release!: (v: FireInputs) => void
    s.storage.loadActive.mockReturnValue(new Promise<FireInputs>((r) => (release = r)))
    const done = s.bootstrapInputs()
    s.useInputsStore.getState().update('p1Salary', 88)
    release(withSalary(2))
    await done
    expect(salary(s)).toBe(88)
  })

  it('flags a first run only when there is neither a file nor a local copy', async () => {
    const firstRun = (s: { useInputsStore: { getState: () => { firstRun: boolean } } }) =>
      s.useInputsStore.getState().firstRun

    let s = await freshStore()
    s.storage.loadActive.mockResolvedValue(null)
    await s.bootstrapInputs()
    expect(firstRun(s)).toBe(true)

    ls.clear()
    seedLocal(withSalary(3))
    s = await freshStore()
    s.storage.loadActive.mockResolvedValue(null)
    await s.bootstrapInputs()
    expect(firstRun(s)).toBe(false)

    ls.clear()
    s = await freshStore()
    s.storage.loadActive.mockResolvedValue(withSalary(2))
    await s.bootstrapInputs()
    expect(firstRun(s)).toBe(false)

    ls.clear()
    s = await freshStore()
    s.storage.loadActive.mockRejectedValue(new s.StorageCorruptError('active.json', null))
    await s.bootstrapInputs()
    expect(firstRun(s)).toBe(false)

    ls.clear()
    s = await freshStore()
    s.storage.loadActive.mockRejectedValue(new s.StorageUnavailableError('active.json', new Error('locked')))
    await s.bootstrapInputs()
    expect(firstRun(s)).toBe(false)
  })

  it('bootstrap applying the file does not mark the store dirty', async () => {
    seedLocal(withSalary(1))
    const s = await freshStore()
    s.storage.loadActive.mockResolvedValue(withSalary(2))
    await s.bootstrapInputs()
    expect(ls.has(DIRTY_KEY)).toBe(false)
  })
})

describe('every way a plan reaches the store is sanitized', () => {
  beforeEach(() => {
    ls.clear()
    vi.stubGlobal('localStorage', fakeLocalStorage)
    vi.useFakeTimers()
  })
  afterEach(() => {
    vi.useRealTimers()
    vi.unstubAllGlobals()
  })

  const hostile = (): FireInputs =>
    ({ ...DEF, p1LifeExp: 1e9, lifeExpenses: [null, { label: 'ok', amount: 5, person: 'p1', age: 50 }] }) as unknown as FireInputs

  it('a same-version webview copy is sanitized as it hydrates, before bootstrap runs', async () => {
    seedLocal(hostile())
    const s = await freshStore()
    const { inputs } = s.useInputsStore.getState()
    expect(inputs.p1LifeExp).toBe(120)
    expect(inputs.lifeExpenses).toEqual([{ label: 'ok', amount: 5, person: 'p1', age: 50 }])
  })

  it('a webview copy whose inputs are not an object is ignored', async () => {
    ls.set(STORAGE_KEY, JSON.stringify({ state: { inputs: 'nope' }, version: 5 }))
    const s = await freshStore()
    expect(salary(s)).toBe(DEF.p1Salary)
  })

  it('a hostile local copy that wins over the file is saved sanitized', async () => {
    seedLocal(hostile())
    ls.set(DIRTY_KEY, '1')
    const s = await freshStore()
    s.storage.loadActive.mockResolvedValue(withSalary(2))
    await s.bootstrapInputs()
    await vi.advanceTimersByTimeAsync(600)
    expect(s.storage.saveActive.mock.calls[0][0].p1LifeExp).toBe(120)
  })

  it('a .bak payload recovered after a corrupt file is sanitized', async () => {
    const s = await freshStore()
    s.storage.loadActive.mockRejectedValue(new s.StorageCorruptError('active.json', hostile()))
    await s.bootstrapInputs()
    const { inputs } = s.useInputsStore.getState()
    expect(inputs.p1LifeExp).toBe(120)
    expect(inputs.lifeExpenses).toEqual([{ label: 'ok', amount: 5, person: 'p1', age: 50 }])
  })

  it('a plan from the file is sanitized again on apply, whoever read it', async () => {
    const s = await freshStore()
    s.storage.loadActive.mockResolvedValue(hostile())
    await s.bootstrapInputs()
    expect(s.useInputsStore.getState().inputs.p1LifeExp).toBe(120)
  })
})

describe('a claiming age typed in the Inputs tab', () => {
  beforeEach(() => {
    ls.clear()
    vi.stubGlobal('localStorage', fakeLocalStorage)
    vi.useFakeTimers()
  })
  afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals() })
  const start = async (over: Partial<FireInputs> = {}) => {
    const s = await freshStore()
    const store = s.useInputsStore
    store.getState().setInputs(s.deriveAges({ ...store.getState().inputs, p1BirthYear: 1975, p2BirthYear: 1980, p2Enabled: 1, p1SS: 31_333, p1SSAge: 67, p2SS: 18_000, p2SSAge: 67, ...over }))
    const now = () => { const { p1SS, p1SSAge, p2SS, p2SSAge } = store.getState().inputs; return { p1SS, p1SSAge, p2SS, p2SSAge } }
    const type = (key: keyof FireInputs, v: number) => { store.getState().update(key, v as never); vi.advanceTimersByTime(5_000) }
    return { store, now, type }
  }

  it('rescales that person\'s benefit only, and one Undo puts both values back', async () => {
    const { store, now, type } = await start()
    type('p1SSAge', 70)
    expect(now()).toEqual({ p1SS: Math.round(31_333 * 1.24), p1SSAge: 70, p2SS: 18_000, p2SSAge: 67 })
    store.getState().undoLastChange()
    expect(now()).toMatchObject({ p1SS: 31_333, p1SSAge: 67 })
    type('p2SSAge', 62)
    expect(now()).toMatchObject({ p1SS: 31_333, p2SS: 12_600, p2SSAge: 62 })
  })

  it('gives the first benefit back exactly after any detour, blank and out-of-range ages included', async () => {
    for (const detour of [[70], [62, 70, 63, 69], [6, 70], [0, 70], [85, 62], [0]]) {
      const { now, type } = await start()
      for (const age of detour) type('p1SSAge', age)
      type('p1SSAge', 67)
      expect(now().p1SS, detour.join(' → ')).toBe(31_333)
    }
  })

  it('a benefit typed after the age changed is the new starting point', async () => {
    const { now, type } = await start()
    type('p1SSAge', 70)
    type('p1SS', 40_000)
    type('p1SSAge', 67)
    expect(now().p1SS).toBe(Math.round(40_000 / 1.24))
  })

  it('leaves a blank benefit blank and a benefit with no age as typed', async () => {
    const blank = await start({ p1SS: 0 })
    blank.type('p1SSAge', 70)
    expect(blank.now()).toMatchObject({ p1SS: 0, p1SSAge: 70 })
    const noAge = await start({ p1SSAge: 0 })
    noAge.type('p1SSAge', 70)
    expect(noAge.now()).toMatchObject({ p1SS: 31_333, p1SSAge: 70 })
    noAge.type('p1SSAge', 67)
    expect(noAge.now()).toMatchObject({ p1SS: Math.round(31_333 / 1.24), p1SSAge: 67 })
  })

  it('never rescales values set together: an optimizer suggestion, a loaded plan, a preset', async () => {
    const { store, now } = await start()
    store.getState().applyMany({ p1SSAge: 70, p1SS: 38_853 }, 'Applied')
    expect(now()).toMatchObject({ p1SS: 38_853, p1SSAge: 70 })
    store.getState().replaceAll({ ...store.getState().inputs, p1SSAge: 62, p1SS: 20_000 }, 'Loaded')
    expect(now()).toMatchObject({ p1SS: 20_000, p1SSAge: 62 })
    store.getState().loadPreset({ p1SSAge: 68, p1SS: 25_000 })
    expect(now()).toMatchObject({ p1SS: 25_000, p1SSAge: 68 })
  })
})

describe('typed numbers are held to what will persist', () => {
  beforeEach(() => {
    ls.clear()
    vi.stubGlobal('localStorage', fakeLocalStorage)
  })
  afterEach(() => vi.unstubAllGlobals())

  it('clamps ages, life expectancy, birth year and mortgage term as they are typed, and nothing else', async () => {
    const s = await freshStore()
    const { update } = s.useInputsStore.getState()
    update('p1LifeExp', 500)
    update('p2RetireAge', -3)
    update('homeMortgageTerm', 1e9)
    update('p1Salary', 5e9)
    const { inputs } = s.useInputsStore.getState()
    expect(inputs.p1LifeExp).toBe(120)
    expect(inputs.p2RetireAge).toBe(0)
    expect(inputs.homeMortgageTerm).toBe(50)
    expect(inputs.p1Salary).toBe(5e9)
    update('p1LifeExp', 95)
    expect(s.useInputsStore.getState().inputs.p1LifeExp).toBe(95)
  })

  it('refuses an implausible birth year and keeps the one already there', async () => {
    const s = await freshStore()
    const { update } = s.useInputsStore.getState()
    update('p1BirthYear', 1986)
    const before = s.useInputsStore.getState().inputs
    for (const bad of [85, 20000, 1500, -1986]) update('p1BirthYear', bad)
    const after = s.useInputsStore.getState().inputs
    expect(after).toBe(before)
    expect(after.p1BirthYear).toBe(1986)
  })

  it.each(['p1', 'p2'] as const)('clearing the %s birth year clears the age too, and undo restores both', async (p) => {
    const s = await freshStore()
    const { update } = s.useInputsStore.getState()
    const year = `${p}BirthYear` as const
    const age = `${p}Age` as const
    s.useInputsStore.getState().setInputs(s.deriveAges({ ...DEF, [year]: 1980 }))
    const before = s.useInputsStore.getState().inputs
    expect(before[age]).toBeGreaterThan(0)
    update(year, 0)
    expect(s.useInputsStore.getState().inputs[year]).toBe(0)
    expect(s.useInputsStore.getState().inputs[age]).toBe(0)
    s.useInputsStore.getState().undoLastChange()
    expect(s.useInputsStore.getState().inputs[year]).toBe(1980)
    expect(s.useInputsStore.getState().inputs[age]).toBe(before[age])
  })

  it('resetting the Person 1 section field by field clears the birth year and the age', async () => {
    const s = await freshStore()
    const { TAB_KEYS } = await import('../tabs/inputFields')
    s.useInputsStore.getState().setInputs(s.deriveAges({ ...DEF, p1BirthYear: 1980 }))
    const { update } = s.useInputsStore.getState()
    for (const key of TAB_KEYS.p1!) update(key as keyof FireInputs, DEF[key as keyof FireInputs])
    expect(s.useInputsStore.getState().inputs.p1BirthYear).toBe(0)
    expect(s.useInputsStore.getState().inputs.p1Age).toBe(0)
  })

  it('a file holding only an age still gets a birth year', async () => {
    const s = await freshStore()
    const derived = s.deriveAges({ ...DEF, p1BirthYear: 0, p1Age: 40 })
    expect(derived.p1BirthYear).toBe(derived.currentYear! - 40)
    expect(derived.p1Age).toBe(40)
  })

  it('leaves non-number values alone', async () => {
    const s = await freshStore()
    s.useInputsStore.getState().update('p1Name', 'Alex')
    expect(s.useInputsStore.getState().inputs.p1Name).toBe('Alex')
  })
})

describe('storage notices', () => {
  beforeEach(() => {
    ls.clear()
    vi.stubGlobal('localStorage', fakeLocalStorage)
  })
  afterEach(() => vi.unstubAllGlobals())

  it('a second notice is added to the first instead of replacing it, and a repeat is not doubled', async () => {
    const s = await freshStore()
    const storageMod = (await import('./storage')) as unknown as { setNoticeHandler: { mock: { calls: ((m: string) => void)[][] } } }
    const calls = storageMod.setNoticeHandler.mock.calls
    const handler = calls[calls.length - 1][0]
    handler('First notice.')
    handler('Second notice.')
    handler('Second notice.')
    expect(s.useInputsStore.getState().storageNotice).toBe('First notice. Second notice.')
  })
})

describe('currentYear follows the calendar across a year boundary', () => {
  const STALE: FireInputs = { ...DEF, currentYear: 2026, p1BirthYear: 1980, p2BirthYear: 1982, p1Age: 46, p2Age: 44 }

  beforeEach(() => {
    ls.clear()
    vi.stubGlobal('localStorage', fakeLocalStorage)
    vi.useFakeTimers()
    vi.setSystemTime(new Date(2027, 0, 2, 12))
  })
  afterEach(() => {
    vi.useRealTimers()
    vi.unstubAllGlobals()
  })

  async function expectRefreshed(s: Awaited<ReturnType<typeof freshStore>>) {
    const inputs = s.useInputsStore.getState().inputs
    expect(inputs.currentYear).toBe(2027)
    expect(inputs.p1Age).toBe(2027 - 1980)
    expect(inputs.p2Age).toBe(2027 - 1982)
    await vi.advanceTimersByTimeAsync(600)
    const calls = s.storage.saveActive.mock.calls
    expect(calls.length).toBeGreaterThan(0)
    expect(calls[calls.length - 1][0].currentYear).toBe(2027)
    expect(ls.has(DIRTY_KEY)).toBe(false)
  }

  it('file wins: a stale file is stamped with the calendar year and written back', async () => {
    const s = await freshStore()
    s.storage.loadActive.mockResolvedValue({ ...STALE })
    await s.bootstrapInputs()
    await expectRefreshed(s)
  })

  it('local copy wins (marker set): the stale copy is stamped and written back', async () => {
    seedLocal({ ...STALE, p1Salary: 1 })
    ls.set(DIRTY_KEY, '1')
    const s = await freshStore()
    s.storage.loadActive.mockResolvedValue({ ...STALE, p1Salary: 2 })
    await s.bootstrapInputs()
    expect(salary(s)).toBe(1)
    await expectRefreshed(s)
  })

  it('persist only (file missing): the hydrated stale copy is stamped and written', async () => {
    seedLocal({ ...STALE })
    const s = await freshStore()
    s.storage.loadActive.mockResolvedValue(null)
    await s.bootstrapInputs()
    await expectRefreshed(s)
  })
})

describe('debounced save and the dirty marker', () => {
  beforeEach(() => {
    ls.clear()
    vi.stubGlobal('localStorage', fakeLocalStorage)
    vi.useFakeTimers()
  })
  afterEach(() => {
    vi.useRealTimers()
    vi.unstubAllGlobals()
  })

  async function readyStore() {
    const s = await freshStore()
    s.storage.loadActive.mockResolvedValue(null)
    await s.bootstrapInputs()
    await vi.advanceTimersByTimeAsync(500)
    s.storage.saveActive.mockClear()
    return s
  }

  it('sets the marker synchronously on an edit and clears it after a successful save', async () => {
    const s = await readyStore()
    s.useInputsStore.getState().update('p1Salary', 10)
    expect(ls.get(DIRTY_KEY)).toBe('1')
    await vi.advanceTimersByTimeAsync(500)
    expect(s.storage.saveActive).toHaveBeenCalledTimes(1)
    expect(ls.has(DIRTY_KEY)).toBe(false)
  })

  it('keeps the marker and raises saveError when the write fails, clearing it on a later success', async () => {
    const s = await readyStore()
    s.storage.saveActive.mockRejectedValueOnce(new Error('disk full'))
    s.useInputsStore.getState().update('p1Salary', 10)
    await vi.advanceTimersByTimeAsync(500)
    expect(ls.get(DIRTY_KEY)).toBe('1')
    expect(s.useInputsStore.getState().saveError).toBe('disk full')

    s.useInputsStore.getState().update('p1Salary', 11)
    await vi.advanceTimersByTimeAsync(500)
    expect(ls.has(DIRTY_KEY)).toBe(false)
    expect(s.useInputsStore.getState().saveError).toBeNull()
  })

  it('keeps the marker when a newer edit lands while the save is in flight', async () => {
    const s = await readyStore()
    let finish!: () => void
    s.storage.saveActive.mockReturnValueOnce(new Promise<void>((r) => (finish = r)))
    s.useInputsStore.getState().update('p1Salary', 10)
    await vi.advanceTimersByTimeAsync(500)
    s.useInputsStore.getState().update('p1Salary', 11)
    finish()
    await vi.advanceTimersByTimeAsync(0)
    expect(ls.get(DIRTY_KEY)).toBe('1')
    await vi.advanceTimersByTimeAsync(500)
    expect(s.storage.saveActive).toHaveBeenCalledTimes(2)
    expect(ls.has(DIRTY_KEY)).toBe(false)
  })

  it('does not re-save when only saveError or the notice changes', async () => {
    const s = await readyStore()
    s.useInputsStore.getState().setSaveError('x')
    s.useInputsStore.getState().setStorageNotice('y')
    await vi.advanceTimersByTimeAsync(1000)
    expect(s.storage.saveActive).not.toHaveBeenCalled()
  })
})

describe('Inputs mode and Social Security dismissals', () => {
  const SS_KEY = 'corollary_ss_dismissed'

  beforeEach(() => {
    ls.clear()
    vi.stubGlobal('localStorage', fakeLocalStorage)
    vi.useFakeTimers()
  })
  afterEach(() => {
    vi.useRealTimers()
    vi.unstubAllGlobals()
  })

  it('a throwing localStorage never throws', async () => {
    vi.stubGlobal('localStorage', {
      getItem: () => { throw new Error('denied') },
      setItem: () => { throw new Error('denied') },
      removeItem: () => { throw new Error('denied') },
    })
    const s = await freshStore()
    expect(s.useInputsStore.getState().ssDismissed).toEqual({ p1: false, p2: false })
    expect(() => s.useInputsStore.getState().setSsDismissed('p1', true)).not.toThrow()
  })

  it('a dismissal survives re-creating the store', async () => {
    const s = await freshStore()
    expect(s.useInputsStore.getState().ssDismissed).toEqual({ p1: false, p2: false })
    s.useInputsStore.getState().setSsDismissed('p2', true)
    const again = await freshStore()
    expect(again.useInputsStore.getState().ssDismissed).toEqual({ p1: false, p2: true })
  })

  it('reset clears dismissals, in state and in localStorage', async () => {
    ls.set(SS_KEY, JSON.stringify({ p1: true, p2: true }))
    const s = await freshStore()
    expect(s.useInputsStore.getState().ssDismissed).toEqual({ p1: true, p2: true })
    s.useInputsStore.getState().reset()
    expect(s.useInputsStore.getState().ssDismissed).toEqual({ p1: false, p2: false })
    const again = await freshStore()
    expect(again.useInputsStore.getState().ssDismissed).toEqual({ p1: false, p2: false })
  })

  it('a dismissal change triggers no file save and no dirty marker', async () => {
    const s = await freshStore()
    s.storage.loadActive.mockResolvedValue(null)
    await s.bootstrapInputs()
    await vi.advanceTimersByTimeAsync(500)
    s.storage.saveActive.mockClear()
    s.useInputsStore.getState().setSsDismissed('p1', true)
    expect(ls.has(DIRTY_KEY)).toBe(false)
    await vi.advanceTimersByTimeAsync(1000)
    expect(s.storage.saveActive).not.toHaveBeenCalled()
  })
})

describe('legally sourced figures migrate once at bootstrap', () => {
  const FIGURE_KEY = 'corollary_figure_marker'
  const OLD = DEFAULTS_VINTAGE - 1
  const CUSTOM_401K = 12_345
  const DEFAULT_401K = CURRENT_YEAR_DEFAULTS.irs401kLimit!
  const CURRENT_MARKER = { vintage: DEFAULTS_VINTAGE, tableYear: STATE_TAX_TABLE_YEAR, pending: null, pendingVintage: null }

  const plan = (overrides: Partial<FireInputs> = {}): FireInputs => ({ ...DEF, irs401kLimit: CUSTOM_401K, ...overrides })
  const seedMarker = (m: unknown): void => void ls.set(FIGURE_KEY, JSON.stringify(m))
  const storedMarker = () => JSON.parse(ls.get(FIGURE_KEY) ?? 'null')

  beforeEach(() => {
    ls.clear()
    vi.stubGlobal('localStorage', fakeLocalStorage)
    vi.useFakeTimers()
  })
  afterEach(() => {
    vi.useRealTimers()
    vi.unstubAllGlobals()
  })

  async function boot(file: FireInputs | null) {
    const s = await freshStore()
    s.storage.loadActive.mockResolvedValue(file)
    await s.bootstrapInputs()
    return s
  }

  async function savedPlan(s: Awaited<ReturnType<typeof freshStore>>): Promise<FireInputs> {
    await vi.advanceTimersByTimeAsync(500)
    const calls = s.storage.saveActive.mock.calls
    expect(calls.length).toBeGreaterThan(0)
    return calls[calls.length - 1][0] as FireInputs
  }

  async function expectMigrated(s: Awaited<ReturnType<typeof freshStore>>) {
    const saved = await savedPlan(s)
    expect(saved.irs401kLimit).toBe(DEFAULT_401K)
    expect(saved.lastAnnualUpdateYear).toBe(DEFAULTS_VINTAGE)
    expect(storedMarker()).toMatchObject({ vintage: DEFAULTS_VINTAGE, tableYear: STATE_TAX_TABLE_YEAR })
  }

  it('a current marker beside a stale stamp migrates', async () => {
    seedMarker(CURRENT_MARKER)
    const s = await boot(plan({ lastAnnualUpdateYear: OLD }))
    await expectMigrated(s)
    expect(s.useInputsStore.getState().figureNotice).toEqual({
      vintage: DEFAULTS_VINTAGE,
      entries: [{ key: 'irs401kLimit', oldValue: CUSTOM_401K, newValue: DEFAULT_401K, replacedCustom: true }],
      ruleNotes: [],
      stateLine: null,
    })
  })

  it('a current marker beside a plan with no stamp migrates', async () => {
    seedMarker(CURRENT_MARKER)
    const unstamped: Partial<FireInputs> = plan()
    delete unstamped.lastAnnualUpdateYear
    const s = await boot(unstamped as FireInputs)
    await expectMigrated(s)
  })

  it('no marker, or an unreadable one, migrates a plan whose stamp is stale', async () => {
    let s = await boot(plan({ lastAnnualUpdateYear: OLD }))
    await expectMigrated(s)
    expect(s.useInputsStore.getState().figureNotice?.entries.map(e => e.key)).toEqual(['irs401kLimit'])

    ls.clear()
    ls.set(FIGURE_KEY, '{"vintage":"soon","pending":7}')
    s = await freshStore()
    expect(s.useInputsStore.getState().figureNotice).toBeNull()
    s.storage.loadActive.mockResolvedValue(plan({ lastAnnualUpdateYear: OLD }))
    await s.bootstrapInputs()
    await expectMigrated(s)
  })

  it('a lost marker keeps the customised figures of a plan already stamped current', async () => {
    const s = await boot(plan())
    expect((await savedPlan(s)).irs401kLimit).toBe(CUSTOM_401K)
    expect(s.useInputsStore.getState().figureNotice).toBeNull()
    expect(storedMarker()).toMatchObject({ vintage: DEFAULTS_VINTAGE })
  })

  it('a hydration copy from an older build is filled from the defaults, with no replaced-custom entries invented', async () => {
    const older: Partial<FireInputs> = plan({ lastAnnualUpdateYear: OLD })
    delete older.swr
    delete older.inflation
    seedLocal(older as FireInputs)
    const s = await freshStore()
    s.storage.loadActive.mockResolvedValue(null)
    await s.bootstrapInputs()
    const got = s.useInputsStore.getState().inputs
    expect(got.swr).toBe(DEF.swr)
    expect(got.inflation).toBe(DEF.inflation)
  })

  it('a current marker and a current stamp skip the migration and keep a customised figure', async () => {
    seedMarker(CURRENT_MARKER)
    const s = await boot(plan())
    expect((await savedPlan(s)).irs401kLimit).toBe(CUSTOM_401K)
    expect(s.useInputsStore.getState().figureNotice).toBeNull()
    expect(storedMarker()).toEqual(CURRENT_MARKER)
  })

  it('an unreadable file migrates nothing and writes no marker', async () => {
    seedLocal(plan({ lastAnnualUpdateYear: OLD }))
    const s = await freshStore()
    s.storage.loadActive.mockRejectedValue(new s.StorageUnavailableError('active.json', new Error('locked')))
    await s.bootstrapInputs()
    expect(s.useInputsStore.getState().inputs.irs401kLimit).toBe(CUSTOM_401K)
    expect(ls.has(FIGURE_KEY)).toBe(false)
  })

  it('a first run writes the marker current with nothing pending', async () => {
    const s = await boot(null)
    expect(s.useInputsStore.getState().firstRun).toBe(true)
    expect(storedMarker()).toEqual(CURRENT_MARKER)
    expect(s.useInputsStore.getState().figureNotice).toBeNull()
  })

  it('merges into pending across launches: earliest old value, latest new one, equal pairs dropped', async () => {
    const A = 11_000
    const B = CUSTOM_401K
    const IRA_DEFAULT = CURRENT_YEAR_DEFAULTS.irsIraLimit!
    seedMarker({
      vintage: OLD,
      tableYear: STATE_TAX_TABLE_YEAR,
      pending: {
        entries: [
          { key: 'irs401kLimit', oldValue: A, newValue: B, replacedCustom: false },
          { key: 'irsIraLimit', oldValue: IRA_DEFAULT, newValue: 9_999, replacedCustom: false },
        ],
        ruleNotes: ['An earlier note.'],
        stateLine: null,
      },
      pendingVintage: OLD,
    })
    const s = await boot(plan({ lastAnnualUpdateYear: OLD, irs401kLimit: B, irsIraLimit: 9_999 }))
    await expectMigrated(s)
    expect((await savedPlan(s)).irsIraLimit).toBe(IRA_DEFAULT)
    const expected = {
      vintage: DEFAULTS_VINTAGE,
      entries: [{ key: 'irs401kLimit', oldValue: A, newValue: DEFAULT_401K, replacedCustom: true }],
      ruleNotes: ['An earlier note.', ...RULE_CHANGE_NOTES[DEFAULTS_VINTAGE]!],
      stateLine: null,
    }
    expect(s.useInputsStore.getState().figureNotice).toEqual(expected)
    expect(storedMarker()).toEqual({
      vintage: DEFAULTS_VINTAGE,
      tableYear: STATE_TAX_TABLE_YEAR,
      pending: { entries: expected.entries, ruleNotes: expected.ruleNotes, stateLine: null },
      pendingVintage: DEFAULTS_VINTAGE,
    })
  })

  it('keeps a marker whose pending holds an unknown key, dropping only the invalid entry', async () => {
    const A = 11_000
    seedMarker({
      vintage: DEFAULTS_VINTAGE,
      tableYear: STATE_TAX_TABLE_YEAR,
      pending: {
        entries: [
          { key: 'retiredFigure', oldValue: 1, newValue: 2, replacedCustom: false },
          { key: 'irs401kLimit', oldValue: A, newValue: CUSTOM_401K, replacedCustom: false },
        ],
        ruleNotes: ['Kept note.'],
        stateLine: null,
      },
      pendingVintage: OLD,
    })
    const s = await boot(plan({ lastAnnualUpdateYear: DEFAULTS_VINTAGE }))
    expect((await savedPlan(s)).irs401kLimit).toBe(CUSTOM_401K)
    expect(s.useInputsStore.getState().figureNotice).toEqual({
      vintage: DEFAULTS_VINTAGE,
      entries: [{ key: 'irs401kLimit', oldValue: A, newValue: CUSTOM_401K, replacedCustom: false }],
      ruleNotes: ['Kept note.'],
      stateLine: null,
    })
    expect(storedMarker()).toMatchObject({ vintage: DEFAULTS_VINTAGE, tableYear: STATE_TAX_TABLE_YEAR })
  })

  it('keeps replacedCustom once any merged vintage replaced a custom value', async () => {
    const A = 11_000
    seedMarker({
      vintage: OLD,
      tableYear: STATE_TAX_TABLE_YEAR,
      pending: { entries: [{ key: 'irs401kLimit', oldValue: A, newValue: CUSTOM_401K, replacedCustom: false }], ruleNotes: [], stateLine: null },
      pendingVintage: OLD,
    })
    const s = await boot(plan({ lastAnnualUpdateYear: OLD }))
    expect(s.useInputsStore.getState().figureNotice?.entries).toEqual([
      { key: 'irs401kLimit', oldValue: A, newValue: DEFAULT_401K, replacedCustom: true },
    ])
  })

  describe('rule notes and the state line at bootstrap', () => {
    const NOTES = { [OLD - 1]: ['Older note.'], [OLD]: ['Mid note.'], [DEFAULTS_VINTAGE]: ['Newest note.'] }
    const staleCA = () => materializeStateSnapshot('CA', undefined, STATE_TAX_TABLE_YEAR - 1)
    const tableBumpMarker = { ...CURRENT_MARKER, tableYear: STATE_TAX_TABLE_YEAR - 1 }

    afterEach(() => {
      vi.doUnmock('./ruleChangeNotes')
    })

    it('queues only the rule notes newer than the marker vintage', async () => {
      vi.doMock('./ruleChangeNotes', () => ({ RULE_CHANGE_NOTES: NOTES }))
      seedMarker({ ...CURRENT_MARKER, vintage: OLD })
      const s = await boot(plan({ lastAnnualUpdateYear: DEFAULTS_VINTAGE }))
      expect(s.useInputsStore.getState().figureNotice?.ruleNotes).toEqual(['Newest note.'])
    })

    it('does not re-queue notes for a current marker beside a stamp that is behind', async () => {
      vi.doMock('./ruleChangeNotes', () => ({ RULE_CHANGE_NOTES: NOTES }))
      seedMarker(CURRENT_MARKER)
      const s = await boot(plan({ lastAnnualUpdateYear: OLD - 1 }))
      expect(s.useInputsStore.getState().figureNotice?.ruleNotes).toEqual([])
    })

    it('queues notes from the stamp when there is no marker', async () => {
      vi.doMock('./ruleChangeNotes', () => ({ RULE_CHANGE_NOTES: NOTES }))
      const s = await boot(plan({ lastAnnualUpdateYear: OLD }))
      expect(s.useInputsStore.getState().figureNotice?.ruleNotes).toEqual(['Newest note.'])
    })

    it('adopts an unedited stale snapshot on a table-only bump and lists no figures', async () => {
      seedMarker(tableBumpMarker)
      const s = await boot(plan({ lastAnnualUpdateYear: DEFAULTS_VINTAGE, stateTaxSelection: staleCA() }))
      const saved = await savedPlan(s)
      expect(saved.stateTaxSelection).toMatchObject({ state: 'CA', tableYear: STATE_TAX_TABLE_YEAR })
      expect(saved.irs401kLimit).toBe(CUSTOM_401K)
      const notice = s.useInputsStore.getState().figureNotice
      expect(notice?.entries).toEqual([])
      expect(notice?.stateLine).toContain(`changed for ${STATE_TAX_TABLE_YEAR}`)
      expect(notice?.stateLine).not.toContain('left as they are')
    })

    it('leaves an edited snapshot as it is on a table-only bump and says so', async () => {
      const edited = editStateTaxFigure(staleCA(), 'single', { kind: 'deduction' }, 9_999)
      seedMarker(tableBumpMarker)
      const s = await boot(plan({ lastAnnualUpdateYear: DEFAULTS_VINTAGE, stateTaxSelection: edited }))
      expect((await savedPlan(s)).stateTaxSelection).toEqual(edited)
      expect(s.useInputsStore.getState().figureNotice?.stateLine).toContain('Your edited state tax figures were left as they are.')
    })

    it('with no marker takes the previous table year from the snapshot', async () => {
      const s = await boot(plan({ lastAnnualUpdateYear: DEFAULTS_VINTAGE, stateTaxSelection: staleCA() }))
      expect(s.useInputsStore.getState().figureNotice?.stateLine).toContain(`changed for ${STATE_TAX_TABLE_YEAR}`)
      expect(storedMarker().tableYear).toBe(STATE_TAX_TABLE_YEAR)
    })
  })

  it('keeps the banner across restarts until it is dismissed', async () => {
    const s = await boot(plan({ lastAnnualUpdateYear: OLD }))
    await savedPlan(s)
    const notice = s.useInputsStore.getState().figureNotice
    expect(notice?.entries).toHaveLength(1)

    const restarted = await freshStore()
    expect(restarted.useInputsStore.getState().figureNotice).toEqual(notice)

    restarted.useInputsStore.getState().dismissFigureNotice()
    expect(restarted.useInputsStore.getState().figureNotice).toBeNull()
    expect(storedMarker()).toEqual(CURRENT_MARKER)

    const again = await freshStore()
    expect(again.useInputsStore.getState().figureNotice).toBeNull()
  })

  it('a first-run start shows nothing, now or after a restart', async () => {
    seedMarker({ ...CURRENT_MARKER, pending: { entries: [], ruleNotes: ['Stale.'], stateLine: null }, pendingVintage: OLD })
    const s = await boot(null)
    expect(s.useInputsStore.getState().figureNotice).toBeNull()
    expect((await freshStore()).useInputsStore.getState().figureNotice).toBeNull()
  })
})

describe('the notice that self-employment earnings no longer fund a plan by themselves', () => {
  const NOTICE_KEY = 'corollary_se_plan_notice'
  const earning: FireInputs = { ...DEF, p1NetSEEarnings: 90_000 }

  beforeEach(() => {
    ls.clear()
    vi.stubGlobal('localStorage', fakeLocalStorage)
    vi.useFakeTimers()
  })
  afterEach(() => {
    vi.useRealTimers()
    vi.unstubAllGlobals()
  })

  async function boot(file: FireInputs | null) {
    const s = await freshStore()
    s.storage.loadActive.mockResolvedValue(file)
    await s.bootstrapInputs()
    return s
  }

  it('shows for a saved plan that relied on it, until dismissed', async () => {
    let s = await boot(earning)
    expect(s.useInputsStore.getState().sePlanNotice).toBe(true)
    s = await boot(earning)
    expect(s.useInputsStore.getState().sePlanNotice).toBe(true)
    s.useInputsStore.getState().dismissSePlanNotice()
    expect(s.useInputsStore.getState().sePlanNotice).toBe(false)
    s = await boot(earning)
    expect(s.useInputsStore.getState().sePlanNotice).toBe(false)
  })

  it('stays away from a plan with a plan entered or no such earnings, now and later', async () => {
    let s = await boot({ ...earning, p1Solo401kContribRate: 0.05 })
    expect(s.useInputsStore.getState().sePlanNotice).toBe(false)
    s = await boot(earning)
    expect(s.useInputsStore.getState().sePlanNotice).toBe(false)
  })

  it('never shows on a first run', async () => {
    const s = await boot(null)
    expect(s.useInputsStore.getState().sePlanNotice).toBe(false)
    expect(ls.get(NOTICE_KEY)).toBe('done')
  })
})

describe('the year the balances are from', () => {
  const plan = (o: Partial<FireInputs> = {}): FireInputs => ({ ...DEF, p1BirthYear: 1980, p1Trad401kBalance: 90_000, currentYear: 2026, ...o })

  beforeEach(() => {
    ls.clear()
    vi.stubGlobal('localStorage', fakeLocalStorage)
    vi.useFakeTimers()
    vi.setSystemTime(new Date(2027, 0, 2, 12))
  })
  afterEach(() => {
    vi.useRealTimers()
    vi.unstubAllGlobals()
  })

  async function boot(saved: Partial<FireInputs>) {
    const s = await freshStore()
    s.storage.loadActive.mockResolvedValue(saved)
    await s.bootstrapInputs()
    const { getState } = s.useInputsStore
    return { ...s, get: getState, year: () => getState().inputs.balancesYear }
  }

  it('a plan with none gets the year it was last open, saved without counting as an edit', async () => {
    const s = await boot(plan({ balancesYear: undefined }))
    expect(s.year()).toBe(2026)
    expect(ls.has(DIRTY_KEY)).toBe(false)
    await vi.advanceTimersByTimeAsync(600)
    expect(s.storage.saveActive.mock.lastCall![0]).toMatchObject({ balancesYear: 2026, currentYear: 2027 })
    expect((await boot(plan({ balancesYear: undefined, currentYear: 2027 }))).year()).toBe(2027)
  })

  it('does the same when the webview copy is newer than the file', async () => {
    seedLocal(plan({ balancesYear: undefined, p1Salary: 70_000 }))
    ls.set(DIRTY_KEY, '1')
    const s = await boot(plan({ balancesYear: undefined, currentYear: 2025 }))
    expect(s.get().inputs).toMatchObject({ p1Salary: 70_000, balancesYear: 2026, currentYear: 2027 })
  })

  it('a stamped plan keeps its year across the new year, whatever else is edited', async () => {
    const s = await boot(plan({ balancesYear: 2026 }))
    expect(s.year()).toBe(2026)
    s.get().update('p1Salary', 100_000)
    s.get().applyMany({ annualSpend: 50_000 }, 'Applied')
    expect(s.year()).toBe(2026)
  })

  it('an edited balance moves it, and Undo brings the earlier year back', async () => {
    const s = await boot(plan({ balancesYear: 2026 }))
    s.get().update('p1Trad401kBalance', 95_000)
    expect(s.year()).toBe(2027)
    s.get().undoLastChange()
    expect(s.get().inputs).toMatchObject({ p1Trad401kBalance: 90_000, balancesYear: 2026 })
  })

  it('balances written with the year they are from keep that year', async () => {
    const s = await boot(plan({ balancesYear: 2025 }))
    s.get().applyMany({ p1Trad401kBalance: 95_000, balancesYear: 2026 }, 'Plan updated from your 2026 check-in')
    expect(s.year()).toBe(2026)
    s.get().applyMany({ p1Trad401kBalance: 96_000 }, 'Applied')
    expect(s.year()).toBe(2027)
  })

  it('a blank plan has no year until a balance is entered', async () => {
    const s = await boot({ ...DEF })
    expect(s.year()).toBe(0)
    s.get().update('p1CashBalance', 5_000)
    expect(s.year()).toBe(2027)
  })

  it('a sample counts as current and a reset as blank; undoing either restores the old year', async () => {
    const s = await boot(plan({ balancesYear: 2026 }))
    s.get().loadPreset({ p1CashBalance: 5_000 })
    expect(s.year()).toBe(2027)
    s.get().undoLastChange()
    expect(s.year()).toBe(2026)
    s.get().reset()
    expect(s.year()).toBe(0)
    s.get().undoLastChange()
    expect(s.year()).toBe(2026)
  })
})
