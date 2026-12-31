// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { cleanup, renderHook, waitFor } from '@testing-library/react'
import { AVERAGE_COUPLE_PRESET, DEF } from '../state/defaults'
import { clearScenarioMetrics } from '../state/scenarioMetricsCache'
import type { FireInputs, ScenarioMeta } from '../types/index'

const loadScenarios = vi.hoisted(() => vi.fn())
vi.mock('../state/storage', async (orig) => {
  const actual = await orig<typeof import('../state/storage')>()
  return { ...actual, storage: { ...actual.storage, loadScenarios } }
})
const { useScenarioMetrics } = await import('./scenarioMetrics')

const meta = (id: number, updatedAt = '2026-10-01T12:00:00.000Z'): ScenarioMeta => ({ id, name: `Plan ${id}`, updatedAt })
const file = new Map<number, FireInputs>()
const save = (id: number, annualSpend: number) => file.set(id, { ...DEF, ...AVERAGE_COUPLE_PRESET, annualSpend } as FireInputs)

/** Opens the dialog's figures and returns each scenario's yearly spend as shown. */
async function open(scenarios: ScenarioMeta[], expected: number) {
  const view = renderHook(() => useScenarioMetrics(scenarios))
  await waitFor(() => expect(view.result.current.size).toBe(expected))
  const spends = Object.fromEntries([...view.result.current].map(([id, m]) => [id, m.annualSpend]))
  view.unmount()
  return spends
}

beforeEach(() => {
  clearScenarioMetrics()
  file.clear()
  loadScenarios.mockReset().mockImplementation(async (ids: number[]) => new Map([...file].filter(([id]) => ids.includes(id))))
  save(1, 50_000)
  save(2, 60_000)
})
afterEach(() => { cleanup(); vi.useRealTimers() })

describe('useScenarioMetrics', () => {
  it('reads the file once for the whole list, and not at all the next time', async () => {
    const list = [meta(1), meta(2)]
    expect(await open(list, 2)).toEqual({ 1: 50_000, 2: 60_000 })
    expect(loadScenarios).toHaveBeenCalledExactlyOnceWith([1, 2])
    const again = renderHook(() => useScenarioMetrics(list))
    expect(again.result.current.size).toBe(2)
    expect(loadScenarios).toHaveBeenCalledTimes(1)
  })

  it('never shows an updated scenario its old figures, and reads only that one again', async () => {
    await open([meta(1), meta(2)], 2)
    save(2, 75_000)
    const updated = [meta(1), meta(2, '2026-10-02T12:00:00.000Z')]
    const view = renderHook(() => useScenarioMetrics(updated))
    expect(view.result.current.get(2)).toBeUndefined()
    await waitFor(() => expect(view.result.current.get(2)?.annualSpend).toBe(75_000))
    expect(loadScenarios).toHaveBeenLastCalledWith([2])
  })

  it('leaves out a deleted scenario, and does not hand its figures to a different one under the same id', async () => {
    await open([meta(1), meta(2)], 2)
    expect(await open([meta(1)], 1)).toEqual({ 1: 50_000 })
    // After an unreadable file is set aside, ids start again at 1.
    save(1, 90_000)
    expect(await open([meta(1, '2026-11-05T08:00:00.000Z')], 1)).toEqual({ 1: 90_000 })
  })

  it('works them out again in a new calendar year, when everyone is a year older', async () => {
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(new Date(2026, 11, 30))
    await open([meta(1)], 1)
    vi.setSystemTime(new Date(2027, 0, 2))
    await open([meta(1)], 1)
    expect(loadScenarios).toHaveBeenCalledTimes(2)
  })

  it('one unreadable scenario does not cost the others theirs', async () => {
    file.delete(1)
    expect(await open([meta(1), meta(2)], 1)).toEqual({ 2: 60_000 })
  })

  it('a failed read shows no figures and is tried again on the next opening', async () => {
    loadScenarios.mockRejectedValueOnce(new Error('locked'))
    const list = [meta(1)]
    const view = renderHook(() => useScenarioMetrics(list))
    await waitFor(() => expect(loadScenarios).toHaveBeenCalledTimes(1))
    expect(view.result.current.size).toBe(0)
    view.unmount()
    expect(await open(list, 1)).toEqual({ 1: 50_000 })
  })
})
