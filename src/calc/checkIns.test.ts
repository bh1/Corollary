import { describe, expect, it } from 'vitest'
import { baselineData, compareCheckIn, headlineResults, resultsInYear, plannedSpend, inflationSince, nominalTotal, toBaselineDollars, yearsSinceBaseline } from './checkIns'
import { calcMonteCarlo, calcProjection, retirementRow } from './engine'
import { BASE } from './__fixtures__/baseInputs'
import type { Baseline, CheckIn } from '../types'

const B = (over: Partial<Baseline> = {}): Baseline => ({
  id: 'b', planId: 'p', createdAt: '2026-12-19T12:00:00.000Z', baselineYear: 2026, inflation: 0.03,
  projectedPath: [{ year: 2026, combined: 200_000 }, { year: 2027, combined: 260_000 }, { year: 2028, combined: 320_000 }],
  projectedSpend: [{ year: 2026, spend: 90_000 }, { year: 2027, spend: 92_000 }],
  mcBands: [], returnModel: 'assumed', ...over,
})
const C = (over: Partial<CheckIn> = {}): CheckIn => ({ id: 'c', date: '2027-12-19', balances: { p1Trad401kBalance: 200_000, p2CashBalance: 67_800 }, ...over })

describe('baselineData', () => {
  it('freezes the projection from today, with row 0 at the creation date, and the Monte Carlo bands when given', () => {
    const rows = calcProjection(BASE)
    const mc = calcMonteCarlo(BASE, 1000)!
    const b = baselineData(BASE, mc, { createdAt: '2026-12-19T12:00:00.000Z', returnModel: 'assumed', returnModelNote: 'Both selected; bands use Assumed returns' })
    expect(b.projectedPath[0]).toEqual({ year: rows[0]!.year, combined: rows[0]!.combined })
    expect(b.projectedPath).toHaveLength(rows.length)
    expect(b.mcBands[0]!.year).toBe(mc.rows[0]!.year)
    expect(b.mcBands[0]!.p10).toBeLessThanOrEqual(b.mcBands[0]!.p90)
    expect(b.returnModelNote).toContain('Assumed')
    expect(b.inflation).toBe(BASE.inflation)
  })

  it('later plan edits never move a baseline: the comparison reads only what was frozen', () => {
    const b = { id: 'b', planId: 'p', ...baselineData(BASE, null, { createdAt: '2026-12-19T12:00:00.000Z', returnModel: 'assumed' }) }
    const frozen = JSON.stringify(b)
    baselineData({ ...BASE, annualSpend: BASE.annualSpend * 2 }, null, { createdAt: '2027-01-01T00:00:00.000Z', returnModel: 'assumed' })
    expect(JSON.stringify(b)).toBe(frozen)
    expect(compareCheckIn(b, C()).projected).toBe(compareCheckIn(JSON.parse(frozen), C()).projected)
  })
})

describe('plannedSpend', () => {
  it('uses the retirement budget from the first retirement on, as the projection does', () => {
    const I = { ...BASE, p1Age: 60, p2Age: 50, p1RetireAge: 62, p2RetireAge: 60, currentAnnualSpend: 95_000, annualSpend: 70_000, spendPhases: [] } as unknown as typeof BASE
    const rows = calcProjection(I)
    expect(plannedSpend(rows.find(r => !r.p1ret && !r.p2ret)!)).toBe(95_000)
    expect(plannedSpend(rows.find(r => r.p1ret && !r.p2ret)!)).toBeCloseTo(70_000, -1)
    expect(plannedSpend(rows.find(r => r.p1ret && r.p2ret)!)).toBeCloseTo(70_000, -1)
  })
})

describe('nominal to real', () => {
  it("uses the plan's inflation compounded over the elapsed time, unless the check-in gives the actual figure", () => {
    expect(yearsSinceBaseline(B(), '2027-12-19')).toBe(1)
    expect(yearsSinceBaseline(B({ createdAt: '2028-02-29T09:00:00.000Z' }), '2029-02-28')).toBeLessThan(1)
    expect(yearsSinceBaseline(B(), '2027-06-19')).toBeCloseTo(182 / 365, 9)
    expect(inflationSince(B(), C())).toBeCloseTo(0.03, 3)
    expect(toBaselineDollars(103_000, B(), C())).toBeCloseTo(100_000, -1)
    expect(toBaselineDollars(104_000, B(), C({ inflationSinceBaseline: 0.04 }))).toBeCloseTo(100_000, 6)
  })

  it('a typed figure counts only against the baseline it was typed for', () => {
    const typed = C({ inflationSinceBaseline: 0.12, inflationBaselineId: 'b' })
    const sameDay = B({ id: 'new', createdAt: '2027-12-19T12:00:00.000Z', projectedPath: [{ year: 2027, combined: 267_800 }] })
    expect(compareCheckIn(B(), typed)).toMatchObject({ inflationUsed: 0.12, inflationTyped: true })
    expect(compareCheckIn(sameDay, typed)).toMatchObject({ inflationUsed: 0, inflationTyped: false, aheadPct: 0 })
    expect(compareCheckIn(B(), C()).inflationTyped).toBe(false)
  })

  it('a check-in dated before the baseline counts as zero years', () => {
    expect(yearsSinceBaseline(B(), '2020-01-01')).toBe(0)
  })
})

describe('compareCheckIn', () => {
  it('ahead/behind is actual over the projection on that date, both in baseline dollars', () => {
    const r = compareCheckIn(B(), C())
    expect(nominalTotal(C())).toBe(267_800)
    expect(r.actual).toBeCloseTo(267_800 / 1.03, -1)
    expect(r.projected).toBeCloseTo(260_000, -2)
    expect(r.aheadPct!).toBeCloseTo(r.actual / r.projected - 1, 9)
  })

  it('interpolates between yearly points and holds the last one past the end', () => {
    expect(compareCheckIn(B(), C({ date: '2027-06-19' })).projected).toBeGreaterThan(220_000)
    expect(compareCheckIn(B(), C({ date: '2027-06-19' })).projected).toBeLessThan(240_000)
    expect(compareCheckIn(B(), C({ date: '2040-01-01' })).projected).toBe(320_000)
  })

  it('places the actual in the baseline band only inside the years the band covers', () => {
    const band = [{ year: 2027, p10: 200_000, p50: 260_000, p90: 340_000 }, { year: 2028, p10: 210_000, p50: 280_000, p90: 380_000 }]
    const mid = compareCheckIn(B({ mcBands: band }), C({ balances: { p1CashBalance: 260_000 * 1.03 } }))
    expect(mid.percentile!).toBeCloseTo(50, 0)
    expect(compareCheckIn(B({ mcBands: band }), C({ balances: { p1CashBalance: 1 } })).percentile).toBe(5)
    expect(compareCheckIn(B({ mcBands: band }), C({ balances: { p1CashBalance: 1e9 } })).percentile).toBe(95)
    expect(compareCheckIn(B(), C()).percentile).toBeNull()
    expect(compareCheckIn(B({ mcBands: band }), C({ date: '2026-12-20' })).percentile).toBeNull()
  })

  it("sets last year's spending, in baseline dollars, against the plan's for that stretch", () => {
    const r = compareCheckIn(B(), C({ spendLastYear: 92_700 }))
    expect(r.spend!.actual).toBeCloseTo(92_700 / 1.03, -1)
    expect(r.spend!.planned).toBeGreaterThan(90_000)
    expect(r.spend!.planned).toBeLessThan(92_000)
    expect(compareCheckIn(B(), C()).spend).toBeNull()
  })

  it('an empty projection reports no ahead/behind', () => {
    expect(compareCheckIn(B({ projectedPath: [] }), C()).aheadPct).toBeNull()
  })
})

describe('headline results', () => {
  it("holds the simulation's rate, the age and the portfolio at retirement", () => {
    const rows = calcProjection(BASE)
    expect(headlineResults(BASE, { successRate: 0.87 }, { age: 55 })).toEqual({ year: rows[0]!.year, successRate: 0.87, earliestAge: 55, portfolioAtRetirement: Math.round(retirementRow(rows, BASE.p1RetireAge).combined) })
  })

  it('leaves out what no longer applies once Person 1 has retired, and a rate there is no simulation for', () => {
    const retired = { ...BASE, p1RetireAge: BASE.p1Age - 1 }
    expect(headlineResults(retired, { successRate: 0.87 }, { age: BASE.p1Age })).toEqual({ year: calcProjection(retired)[0]!.year, successRate: 0.87 })
    expect(headlineResults(retired, null, null)).toBeNull()
  })

  it('restates only the dollars in a later year', () => {
    const r = { year: 2026, successRate: 0.8, earliestAge: 60, portfolioAtRetirement: 100_000 }
    expect(resultsInYear(r, 2028, 0.1)).toEqual({ ...r, year: 2028, portfolioAtRetirement: expect.closeTo(121_000, 5) as number })
    expect(resultsInYear(r, 2026, 0.1)).toEqual(r)
  })
})
