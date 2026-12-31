import { describe, expect, it } from 'vitest'
import * as fc from 'fast-check'
import { calcMonteCarloRate, calcProjection, withDerivedTaxRates } from './engine'
import { BASE } from './__fixtures__/baseInputs'
import type { FireInputs, ProjectionRow } from '../types'

// Property-based checks with shrinking: a failure is reduced to the smallest plan that still breaks the
// property, so the report names a minimal counterexample. randomPlans.invariants.test.ts covers a fixed
// set of feature-rich seeded plans; these search a wider space of BASE-shaped plans instead.

const SEED = 20261223
const opts = (numRuns: number) => ({ seed: SEED, numRuns })

const run = (I: FireInputs): ProjectionRow[] => calcProjection(withDerivedTaxRates(I))
const last = (rows: ProjectionRow[]): ProjectionRow => rows[rows.length - 1] as ProjectionRow
const unfundedTotal = (rows: ProjectionRow[]): number => rows.reduce((s, r) => s + (r.unfunded ?? 0), 0)

const money = (max: number) => fc.integer({ min: 0, max: max / 1000 }).map(k => k * 1000)
const rate = (min: number, max: number) => fc.integer({ min: Math.round(min * 1000), max: Math.round(max * 1000) }).map(x => x / 1000)

const rawPlan = fc.record({
  p1Age: fc.integer({ min: 25, max: 62 }),
  ageGap: fc.integer({ min: -8, max: 8 }),
  retireIn: fc.integer({ min: 0, max: 25 }),
  p2RetireShift: fc.integer({ min: -3, max: 3 }),
  p1LifeExp: fc.integer({ min: 82, max: 98 }),
  p1Salary: money(300_000),
  p2Salary: money(200_000),
  p1Trad401kBalance: money(1_500_000),
  p2Trad401kBalance: money(1_000_000),
  p1RothIraBalance: money(500_000),
  p2RothIraBalance: money(500_000),
  p1TaxableBalance: money(1_500_000),
  p2TaxableBalance: money(500_000),
  p1CashBalance: money(200_000),
  p2CashBalance: money(100_000),
  annualSpend: fc.integer({ min: 30, max: 200 }).map(k => k * 1000),
  currentAnnualSpend: fc.integer({ min: 30, max: 200 }).map(k => k * 1000),
  returnAccum: rate(0, 0.1),
  returnRetire: rate(0, 0.08),
})
type RawPlan = typeof rawPlan extends fc.Arbitrary<infer T> ? T : never

function toPlan({ p1Age, ageGap, retireIn, p2RetireShift, p1LifeExp, ...rest }: RawPlan, extra: Partial<FireInputs> = {}): FireInputs {
  const p2Age = Math.max(25, p1Age + ageGap)
  const p1RetireAge = Math.min(70, p1Age + retireIn)
  const p2RetireAge = Math.max(p2Age, Math.min(70, p2Age + retireIn + p2RetireShift))
  const overrides = {
    ...rest,
    p1Age, p2Age, p1BirthYear: BASE.currentYear - p1Age, p2BirthYear: BASE.currentYear - p2Age,
    p1RetireAge, p2RetireAge,
    // Both partners die in the same calendar year: the survivor years have their own rules
    // (single filing, inherited accounts) that several properties below would have to model.
    p1LifeExp, p2LifeExp: p1LifeExp + p2Age - p1Age,
    ...extra,
  }
  // A counterexample prints as its overrides of BASE, not the whole 300-key input object. Non-enumerable,
  // so a spread copy of the plan drops it.
  return Object.defineProperty({ ...BASE, ...overrides }, fc.toStringMethod, { value: () => `{ ...BASE, ...${JSON.stringify(overrides)} }` })
}
const plan = rawPlan.map(r => toPlan(r))

describe('engine properties (fast-check, shrinking)', () => {
  it('every projection figure is finite and no balance goes negative', async () => {
    const BALANCES = ['p1k401', 'p1TradIra', 'p1Roth', 'p1Taxable', 'p1HSA', 'p1Cash', 'p2k401', 'p2Roth', 'p2Taxable', 'p2HSA', 'p2Cash', 'combined'] as const
    await fc.assert(fc.property(plan, I => {
      const rows = run(I)
      expect(rows.length).toBeGreaterThan(0)
      for (const row of rows) {
        for (const [k, v] of Object.entries(row)) if (typeof v === 'number') expect(Number.isFinite(v), `${k} in ${row.year}`).toBe(true)
        for (const k of BALANCES) expect(row[k], `${k} in ${row.year}`).toBeGreaterThanOrEqual(-0.5)
        expect(row.unfunded ?? 0, `unfunded in ${row.year}`).toBeGreaterThanOrEqual(-0.5)
      }
    }), opts(100))
  }, 30_000)

  it('higher returns never end poorer and never leave more spending unfunded', async () => {
    await fc.assert(fc.property(plan, rate(0.001, 0.03), (I, bump) => {
      const lo = run(I)
      const hi = run({ ...I, returnAccum: I.returnAccum + bump, returnRetire: I.returnRetire + bump })
      expect(last(hi).combined).toBeGreaterThanOrEqual(last(lo).combined - 1)
      expect(unfundedTotal(hi)).toBeLessThanOrEqual(unfundedTotal(lo) + 1)
    }), opts(75))
  }, 30_000)

  // Cash is the pair that is truly fungible: it earns nothing (flat in real terms), carries no gain, basis or
  // penalty, and a joint draw (accounts.ts drawCash) takes cash from both partners' balances in turn once
  // everything else is gone. Same-owner pre-tax and Roth pairs are not: moving $50k between 401(k) and IRA,
  // 401(k) and 457(b), or Roth IRA and Roth 401(k) shifted ending balances by tens of thousands on seeded
  // random plans (different early-access, ordering and RMD rules), and each partner's taxable keeps its own
  // gain. Holds only while both partners are alive and filing jointly, which the generator guarantees
  // (same death year; BASE files MFJ).
  it('moving cash from one partner to the other changes nothing at the household level', async () => {
    await fc.assert(fc.property(plan, fc.double({ min: 0, max: 1, noNaN: true }), (I, share) => {
      const moved = Math.round(I.p1CashBalance * share)
      const a = run(I)
      const b = run({ ...I, p1CashBalance: I.p1CashBalance - moved, p2CashBalance: I.p2CashBalance + moved })
      expect(b.length).toBe(a.length)
      a.forEach((row, i) => {
        const other = b[i] as ProjectionRow
        expect(Math.abs(other.combined - row.combined), `combined in ${row.year}`).toBeLessThan(1)
        expect(Math.abs((other.unfunded ?? 0) - (row.unfunded ?? 0)), `unfunded in ${row.year}`).toBeLessThan(1)
      })
    }), opts(75))
  }, 30_000)

  it('working one more year (salary well above spending) never lowers the balance in the original retirement year', async () => {
    // Three legitimate ways one more working year can end that year poorer, all taken out:
    // - it grows at returnAccum where the original plan grew at returnRetire, so returnRetire is capped at returnAccum;
    // - the extra wages can push MAGI into the Roth IRA phase-out (projection.ts p1rothC), cutting the Roth deposit,
    //   and take-home pay beyond the stated contributions is spent, not banked, so that money leaves the portfolio
    //   (shrunk counterexample: p1Salary 233000, p2Salary 17000, ages 25, retire 33/32, all balances 0, spend 30000).
    // - once one partner has retired, the other's unspent pay is saved, but while both work it is taken as spent, so both
    //   partners retire in the same year here.
    const working = rawPlan.map(r => toPlan({ ...r, returnRetire: Math.min(r.returnRetire, r.returnAccum) }, { p1RothContrib: 0, p2RothContrib: 0 }))
      .map(I => ({ ...I, p2RetireAge: I.p2Age + I.p1RetireAge - I.p1Age })).filter(I =>
      I.p1RetireAge > I.p1Age && I.p2RetireAge > I.p2Age && I.p1RetireAge < 70 && I.p2RetireAge < 70
      && I.p1Salary + I.p2Salary >= 2 * Math.max(I.annualSpend, I.currentAnnualSpend))
    await fc.assert(fc.property(working, I => {
      const early = run(I)
      const late = run({ ...I, p1RetireAge: I.p1RetireAge + 1, p2RetireAge: I.p2RetireAge + 1 })
      const year = BASE.currentYear + Math.min(I.p1RetireAge - I.p1Age, I.p2RetireAge - I.p2Age)
      const e = early.find(r => r.year === year)
      const l = late.find(r => r.year === year)
      expect(e && l).toBeTruthy()
      expect((l as ProjectionRow).combined).toBeGreaterThanOrEqual((e as ProjectionRow).combined - 1)
    }), opts(75))
  }, 30_000)

  it('spending $1,000 more never raises the Monte Carlo success rate or lowers lifetime unfunded spending', async () => {
    await fc.assert(fc.property(plan, I => {
      const more = { ...I, annualSpend: I.annualSpend + 1000 }
      const base = calcMonteCarloRate(withDerivedTaxRates(I), 300)
      const bumped = calcMonteCarloRate(withDerivedTaxRates(more), 300)
      if (base !== null && bumped !== null) expect(bumped).toBeLessThanOrEqual(base + 1e-9)
      expect(unfundedTotal(run(more))).toBeGreaterThanOrEqual(unfundedTotal(run(I)) - 1)
    }), opts(50))
  }, 30_000)
})
