import { describe, it, expect } from 'vitest'
import { DEF } from './defaults'
import { STATE_INCOME_TAX_TABLE } from '../constants/stateIncomeTax'
import { parseImportedPlan } from './storage'
import {
  HOSTILE_IDS,
  HOSTILE_SCENARIO_IDS,
  hostilePlanText,
  hostileScenarioFileText,
  legitimatePlans,
  maximalPlan,
  MAXIMAL_LIST_KEYS,
  MAXIMAL_PLAN_LIST_LENGTH,
  MAXIMAL_PLAN_STATE,
} from './__fixtures__/securityFixtures'

describe('security fixtures', () => {
  it('every hostile plan and scenario file is parseable JSON the loaders will actually see', () => {
    for (const id of HOSTILE_IDS) expect(() => JSON.parse(hostilePlanText(id)), id).not.toThrow()
    for (const id of HOSTILE_SCENARIO_IDS) expect(() => JSON.parse(hostileScenarioFileText(id)), id).not.toThrow()
  })

  it('the __proto__ fixtures carry a real own "__proto__" key (JSON.stringify would lose it)', () => {
    const parsed = JSON.parse(hostilePlanText('protoPollutesStamp')) as object
    expect(Object.prototype.hasOwnProperty.call(parsed, '__proto__')).toBe(true)
  })

  it('the maximal plan lists are all real DEF list fields and all at the maximal length', () => {
    const plan = maximalPlan() as unknown as Record<string, unknown>
    for (const key of MAXIMAL_LIST_KEYS) {
      expect(Array.isArray((DEF as unknown as Record<string, unknown>)[key]), key).toBe(true)
      expect((plan[key] as unknown[]).length, key).toBe(MAXIMAL_PLAN_LIST_LENGTH)
    }
  })

  it('every list-typed DEF field is covered by the maximal plan', () => {
    const listFields = Object.entries(DEF as unknown as Record<string, unknown>)
      .filter(([, v]) => Array.isArray(v) && (v as unknown[]).length === 0)
      .map(([k]) => k)
    const uncovered = listFields.filter((k) => !MAXIMAL_LIST_KEYS.includes(k))
    expect(uncovered, 'an empty-list input has no maximal fixture, so a cap on it is untested').toEqual([])
  })

  it('the maximal plan carries the largest state snapshot in the bundled table', () => {
    const row = STATE_INCOME_TAX_TABLE[MAXIMAL_PLAN_STATE]
    const max = Math.max(...Object.values(STATE_INCOME_TAX_TABLE).map((r) => Math.max(r.figures.mfj.brackets.length, r.figures.single.brackets.length)))
    expect(Math.max(row.figures.mfj.brackets.length, row.figures.single.brackets.length)).toBe(max)
  })

  it('baseline: today every legitimate plan imports unchanged with nothing dropped', () => {
    for (const [name, plan] of Object.entries(legitimatePlans())) {
      const res = parseImportedPlan(JSON.stringify(plan))
      expect(res.ok, name).toBe(true)
      if (res.ok) expect(res.dropped, name).toEqual([])
    }
  })
})
