import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { cacheKey, getCached, setCached, clearResultCache, subscribeShared } from './resultCache'

const STORAGE_KEY = 'corollary_result_cache'

describe('resultCache', () => {
  beforeEach(() => {
    localStorage.clear()
    clearResultCache()
    vi.stubEnv('DEV', false)
  })
  afterEach(() => vi.unstubAllEnvs())

  it('keys differ by kind, params and inputs', () => {
    const base = cacheKey('mc', '{"a":1}', '10000')
    expect(cacheKey('mc', '{"a":1}', '10000')).toBe(base)
    expect(cacheKey('earliest', '{"a":1}', '10000')).not.toBe(base)
    expect(cacheKey('mc', '{"a":1}', '5000')).not.toBe(base)
    expect(cacheKey('mc', '{"a":2}', '10000')).not.toBe(base)
  })

  it('misses are undefined and a cached null is a hit', () => {
    const k = cacheKey('mc', 'x')
    expect(getCached('mc', k)).toBeUndefined()
    setCached('mc', k, null)
    expect(getCached('mc', k)).toBeNull()
  })

  it('persists every kind', () => {
    setCached('mc', cacheKey('mc', 'x'), { successRate: 1 })
    expect(localStorage.getItem(STORAGE_KEY)).toContain('"successRate":1')
    setCached('earliest', cacheKey('earliest', 'x'), { age: 50 })
    expect(localStorage.getItem(STORAGE_KEY)).toContain('"age":50')
  })

  it('serves a persisted entry after the in-memory tier is lost', () => {
    const k = cacheKey('spectrum', 'x')
    setCached('spectrum', k, { lean: 1 })
    const saved = localStorage.getItem(STORAGE_KEY)!
    clearResultCache()
    localStorage.setItem(STORAGE_KEY, saved)
    expect(getCached('spectrum', k)).toEqual({ lean: 1 })
  })

  it('treats a persisted entry from another build as a miss', () => {
    const k = cacheKey('earliest', 'x')
    setCached('earliest', k, { age: 50 })
    const file = JSON.parse(localStorage.getItem(STORAGE_KEY)!)
    file.stamp = 'older-build'
    clearResultCache()
    localStorage.setItem(STORAGE_KEY, JSON.stringify(file))
    expect(getCached('earliest', k)).toBeUndefined()
  })

  it('treats a persisted entry from a rebuild of the same version as a miss', () => {
    const k = cacheKey('mc', 'x')
    setCached('mc', k, { successRate: 0.83 })
    const file = JSON.parse(localStorage.getItem(STORAGE_KEY)!)
    expect(file.stamp.startsWith(`${__APP_VERSION__}.${__BUILD_ID__}/`)).toBe(true)
    file.stamp = file.stamp.replace(`.${__BUILD_ID__}/`, '.otherbuild/')
    clearResultCache()
    localStorage.setItem(STORAGE_KEY, JSON.stringify(file))
    expect(getCached('mc', k)).toBeUndefined()
  })

  it('caps the persisted entries, dropping the oldest', () => {
    for (let i = 0; i < 45; i++) setCached('earliest', cacheKey('earliest', String(i)), { age: i })
    const saved = localStorage.getItem(STORAGE_KEY)!
    expect(JSON.parse(saved).entries).toHaveLength(40)
    clearResultCache()
    localStorage.setItem(STORAGE_KEY, saved)
    expect(getCached('earliest', cacheKey('earliest', '0'))).toBeUndefined()
    expect(getCached('earliest', cacheKey('earliest', '44'))).toEqual({ age: 44 })
  })

  it('does not persist in dev builds', () => {
    vi.stubEnv('DEV', true)
    setCached('earliest', cacheKey('earliest', 'x'), { age: 50 })
    expect(localStorage.getItem(STORAGE_KEY)).toBeNull()
  })

  it('survives blocked or corrupt localStorage', () => {
    localStorage.setItem(STORAGE_KEY, '{not json')
    const k = cacheKey('earliest', 'x')
    expect(getCached('earliest', k)).toBeUndefined()
    const spy = vi.spyOn(localStorage, 'setItem').mockImplementation(() => { throw new Error('quota') })
    expect(() => setCached('earliest', k, { age: 50 })).not.toThrow()
    expect(getCached('earliest', k)).toEqual({ age: 50 })
    spy.mockRestore()
  })
})

describe('subscribeShared', () => {
  beforeEach(() => clearResultCache())

  const job = () => {
    const api = { cancel: vi.fn(), done: null as ((v: number) => void) | null, fail: null as ((m: string) => void) | null }
    const start = vi.fn((done: (v: number) => void, fail: (m: string) => void) => {
      api.done = done
      api.fail = fail
      return api.cancel
    })
    return { api, start }
  }
  const listener = () => ({ done: vi.fn(), fail: vi.fn() })

  it('runs one job for listeners on the same key and tells them all', () => {
    const { api, start } = job()
    const a = listener()
    const b = listener()
    subscribeShared('k', start, a)
    subscribeShared('k', start, b)
    expect(start).toHaveBeenCalledTimes(1)
    api.done!(7)
    expect(a.done).toHaveBeenCalledWith(7)
    expect(b.done).toHaveBeenCalledWith(7)
  })

  it('keeps different keys apart', () => {
    const { start } = job()
    subscribeShared('k1', start, listener())
    subscribeShared('k2', start, listener())
    expect(start).toHaveBeenCalledTimes(2)
  })

  it('cancels only when the last listener leaves', () => {
    const { api, start } = job()
    const leaveA = subscribeShared('k', start, listener())
    const leaveB = subscribeShared('k', start, listener())
    leaveA()
    expect(api.cancel).not.toHaveBeenCalled()
    leaveB()
    expect(api.cancel).toHaveBeenCalledTimes(1)
    leaveB()
    expect(api.cancel).toHaveBeenCalledTimes(1)
  })

  it('does not notify a listener that left, and a later subscriber starts a fresh job', () => {
    const { api, start } = job()
    const a = listener()
    const b = listener()
    const leaveA = subscribeShared('k', start, a)
    subscribeShared('k', start, b)
    leaveA()
    api.done!(1)
    expect(a.done).not.toHaveBeenCalled()
    expect(b.done).toHaveBeenCalledWith(1)
    subscribeShared('k', start, listener())
    expect(start).toHaveBeenCalledTimes(2)
  })

  it('leaving after the job finished does not cancel it', () => {
    const { api, start } = job()
    const leave = subscribeShared('k', start, listener())
    api.done!(1)
    leave()
    expect(api.cancel).not.toHaveBeenCalled()
  })

  it('a failure reaches every listener and frees the key', () => {
    const { api, start } = job()
    const a = listener()
    const b = listener()
    subscribeShared('k', start, a)
    subscribeShared('k', start, b)
    api.fail!('boom')
    expect(a.fail).toHaveBeenCalledWith('boom')
    expect(b.fail).toHaveBeenCalledWith('boom')
    subscribeShared('k', start, listener())
    expect(start).toHaveBeenCalledTimes(2)
  })

  it('a start that throws fails the listener and frees the key', () => {
    const a = listener()
    subscribeShared('k', () => { throw new Error('no worker') }, a)
    expect(a.fail).toHaveBeenCalledWith('no worker')
    const { start } = job()
    subscribeShared('k', start, listener())
    expect(start).toHaveBeenCalledTimes(1)
  })
})

