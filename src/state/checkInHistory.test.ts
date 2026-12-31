import { describe, expect, it } from 'vitest'
import { DEF } from './defaults'
import {
  CHECK_IN_BALANCE_KEYS, MAX_CHECK_INS, addBaseline, balancesFromPlan, baselineFor, emptyHistory, isIsoDate,
  planChangedSince, removeCheckIn, sanitizeHistory, upsertCheckIn, baselineModelFor, withCheckInResults,
} from './checkInHistory'
import type { Baseline, CheckInHistory } from '../types/index'

const BASE: Omit<Baseline, 'id' | 'planId'> = {
  createdAt: '2026-12-19T12:00:00.000Z', baselineYear: 2026, inflation: 0.03,
  projectedPath: [{ year: 2026, combined: 248500 }, { year: 2027, combined: 262100 }],
  projectedSpend: [{ year: 2026, spend: 92000 }], mcBands: [{ year: 2027, p10: 230000, p50: 262000, p90: 300000 }], returnModel: 'assumed',
}

describe('sanitizeHistory', () => {
  it('a missing file is an empty history with nothing to report', () => {
    expect(sanitizeHistory(undefined)).toEqual({ history: emptyHistory(), changes: 0 })
  })

  it('keeps good entries as they are and round-trips', () => {
    const { history: h1 } = addBaseline(emptyHistory(), BASE)
    const { history } = upsertCheckIn(h1, { date: '2027-12-18', balances: { p1Trad401kBalance: 128400, p2CashBalance: 5000 }, spendLastYear: 88000, note: 'After bonus' })
    const again = sanitizeHistory(JSON.parse(JSON.stringify(history)))
    expect(again).toEqual({ history, changes: 0 })
  })

  it('drops unusable entries and fields, counts them, and never invents data', () => {
    const raw = {
      planId: 'plan-1',
      checkIns: [
        { id: 'a', date: '2027-02-30', balances: {} },
        { id: 'b', date: '2027-03-01', balances: { p1Trad401kBalance: -5, bogusBalance: 1, p1CashBalance: 'x' }, spendLastYear: -1 },
        { id: 'b', date: '2027-04-01', balances: {} },
        'junk',
      ],
      baselines: [{ ...BASE, id: 'x', planId: 'plan-1', projectedPath: [] }],
    }
    const { history, changes } = sanitizeHistory(raw)
    expect(history.checkIns).toEqual([{ id: 'b', date: '2027-03-01', balances: { p1Trad401kBalance: 0 } }])
    expect(history.baselines).toEqual([])
    expect(history.planId).toBe('plan-1')
    expect(changes).toBeGreaterThanOrEqual(5)
  })

  it('keeps the usable results of a check-in and drops the rest without losing the check-in', () => {
    const c = (results: unknown) => { const r = sanitizeHistory({ checkIns: [{ id: 'a', date: '2027-03-01', balances: {}, results }] }); return { results: r.history.checkIns[0]!.results, changes: r.changes } }
    const good = { year: 2027, successRate: 0.9, earliestAge: null, portfolioAtRetirement: 1000 }
    expect(c(good)).toEqual({ results: good, changes: 0 })
    expect(c({ ...good, appVersion: '1.2.3' })).toEqual({ results: { ...good, appVersion: '1.2.3' }, changes: 0 })
    expect(c({ ...good, appVersion: { x: 1 } }).results).toEqual(good)
    expect(c({ year: 2027, successRate: 0.9 })).toEqual({ results: { year: 2027, successRate: 0.9 }, changes: 0 })
    expect(c({ year: 2027, successRate: 90, earliestAge: 61 })).toEqual({ results: { year: 2027, earliestAge: 61 }, changes: 1 })
    for (const bad of ['x', null, { successRate: 0.9 }, { year: 2027 }]) expect(c(bad)).toEqual({ results: undefined, changes: 1 })
  })

  it('gives an old typed inflation figure the latest baseline from before its date, and does not call that a repair', () => {
    const on = (id: string, day: string) => ({ ...BASE, id, planId: 'p', createdAt: `${day}T12:00:00.000Z` })
    const baselines = [on('b1', '2026-12-19'), on('b2', '2027-06-01'), on('b3', '2027-12-19')]
    const at = (date: string, over = {}) => ({ id: date, date, balances: {}, inflationSinceBaseline: 0.12, ...over })
    const r = sanitizeHistory({ planId: 'p', baselines, checkIns: [at('2026-12-19'), at('2027-12-19'), at('2028-01-01', { inflationBaselineId: 'b1' }), at('2028-02-01', { inflationSinceBaseline: undefined })] })
    expect(r.history.checkIns.map(c => c.inflationBaselineId)).toEqual(['b1', 'b2', 'b1', undefined])
    expect(r.changes).toBe(0)
  })

  it("keeps the plan's balances from before a check-in, cleaned like its own", () => {
    const c = (planBalances: unknown) => { const r = sanitizeHistory({ checkIns: [{ id: 'a', date: '2027-03-01', balances: {}, planBalances }] }); return { kept: r.history.checkIns[0]!.planBalances, changes: r.changes } }
    expect(c({ p1CashBalance: 5 })).toEqual({ kept: { p1CashBalance: 5 }, changes: 0 })
    expect(c({ p1CashBalance: 5, bogus: 1 })).toEqual({ kept: { p1CashBalance: 5 }, changes: 1 })
    expect(c('x')).toEqual({ kept: undefined, changes: 1 })
  })

  it('caps the number of check-ins, keeping the latest', () => {
    const checkIns = Array.from({ length: MAX_CHECK_INS + 3 }, (_, i) => ({ id: `c${i}`, date: new Date(Date.UTC(2000, 0, 1 + i)).toISOString().slice(0, 10), balances: {} }))
    const { history, changes } = sanitizeHistory({ checkIns })
    expect(history.checkIns).toHaveLength(MAX_CHECK_INS)
    expect(history.checkIns[0]!.id).toBe('c3')
    expect(changes).toBeGreaterThan(0)
  })

  it('only real calendar dates count', () => {
    expect(isIsoDate('2028-02-29')).toBe(true)
    expect(isIsoDate('2027-02-29')).toBe(false)
    expect(isIsoDate('2027-1-01')).toBe(false)
  })
})

describe('history transitions', () => {
  it('the first baseline mints the plan id; later ones reuse it', () => {
    const one = addBaseline(emptyHistory(), BASE)
    expect(one.history.planId).toBeTruthy()
    const two = addBaseline(one.history, { ...BASE, createdAt: '2028-01-01T00:00:00.000Z' })
    expect(two.baseline.planId).toBe(one.history.planId)
    expect(two.history.baselines).toHaveLength(2)
  })

  it('a check-in is measured against the latest baseline on or before its date', () => {
    const a = addBaseline(emptyHistory(), BASE)
    const b = addBaseline(a.history, { ...BASE, createdAt: '2028-06-01T00:00:00.000Z' })
    expect(baselineFor(b.history, '2027-12-18')?.id).toBe(a.baseline.id)
    expect(baselineFor(b.history, '2028-06-01')?.id).toBe(b.baseline.id)
    expect(baselineFor(b.history, '2020-01-01')?.id).toBe(a.baseline.id)
    expect(baselineFor(emptyHistory(), '2027-01-01')).toBeNull()
  })

  it('upsert replaces by id and keeps date order; remove deletes one', () => {
    let h: CheckInHistory = emptyHistory()
    const first = upsertCheckIn(h, { date: '2028-01-01', balances: {} })
    h = upsertCheckIn(first.history, { date: '2027-01-01', balances: {} }).history
    h = upsertCheckIn(h, { ...first.checkIn, note: 'edited' }).history
    expect(h.checkIns.map(c => c.date)).toEqual(['2027-01-01', '2028-01-01'])
    expect(h.checkIns[1]!.note).toBe('edited')
    expect(removeCheckIn(h, first.checkIn.id).checkIns).toHaveLength(1)
  })

  it('results go only to a check-in that is still there and has none', () => {
    const { history, checkIn } = upsertCheckIn(emptyHistory(), { date: '2027-01-01', balances: {} })
    const once = withCheckInResults(history, checkIn.id, { year: 2027, successRate: 0.8 })
    expect(once.checkIns[0]!.results).toEqual({ year: 2027, successRate: 0.8 })
    expect(withCheckInResults(once, checkIn.id, { year: 2028, successRate: 0.1 })).toEqual(once)
    expect(withCheckInResults(history, 'gone', { year: 2027, successRate: 0.8 })).toEqual(history)
  })

  it('prefills a check-in from the plan: every balance it holds, the partner only when on', () => {
    const solo = balancesFromPlan({ ...DEF, p2Enabled: 0, p1RothIraBalance: 1000, p2RothIraBalance: 500 })
    expect(solo).toMatchObject({ p1RothIraBalance: 1000 })
    expect(Object.keys(solo).some(k => k.startsWith('p2'))).toBe(false)
    const couple = balancesFromPlan({ ...DEF, p2Enabled: 1, p2RothIraBalance: 500 })
    expect(couple.p2RothIraBalance).toBe(500)
    expect(Object.keys(couple).every(k => CHECK_IN_BALANCE_KEYS.includes(k as never))).toBe(true)
  })
})

describe('baseline bands follow the Returns switch', () => {
  it('assumed and historical run their own model; Both runs Assumed and says so', () => {
    expect(baselineModelFor('assumed')).toEqual({ mode: 'normal', returnModel: 'assumed' })
    expect(baselineModelFor('historical')).toEqual({ mode: 'historicalBlock', returnModel: 'historical' })
    expect(baselineModelFor('both')).toMatchObject({ mode: 'normal', returnModel: 'assumed', returnModelNote: expect.stringContaining('Assumed') })
  })
})

describe('planChangedSince', () => {
  const plan = { ...DEF, balancesYear: 2027, p1CashBalance: 8000, p1TaxableBalance: 500.4 }
  const c = { id: 'c', date: '2027-12-18', balances: { p1CashBalance: 9000 }, planBalances: { p1CashBalance: 8000, p1TaxableBalance: 500.4 } }
  it('is no while the plan holds the check-in, or still what it held before it', () => {
    expect(planChangedSince(plan, c)).toBe(false)
    expect(planChangedSince({ ...plan, p1CashBalance: 9000 }, c)).toBe(false)
  })
  it('is yes after an edit, including an account the check-in left blank, or a later balances year', () => {
    expect(planChangedSince({ ...plan, p1CashBalance: 9500 }, c)).toBe(true)
    expect(planChangedSince({ ...plan, p1CashBalance: 9000, p1TaxableBalance: 700 }, c)).toBe(true)
    expect(planChangedSince({ ...plan, p1CashBalance: 9000, p1TaxableBalance: 0 }, c)).toBe(true)
    expect(planChangedSince({ ...plan, balancesYear: 2028 }, c)).toBe(true)
  })
  it('is yes for an old check-in the plan no longer matches, and ignores a partner who is off', () => {
    expect(planChangedSince({ ...plan, p1TaxableBalance: 0 }, { ...c, planBalances: undefined })).toBe(true)
    expect(planChangedSince({ ...plan, p1CashBalance: 9000, p1TaxableBalance: 0 }, { ...c, planBalances: undefined })).toBe(false)
    expect(planChangedSince({ ...plan, p2Enabled: 0, p2CashBalance: 77 }, c)).toBe(false)
  })
})
