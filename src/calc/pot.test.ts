import { describe, expect, it } from 'vitest'
import { potAt, potTotal, walkPot, type Pot } from './pot'
import { monteCarloFrom, monteCarloSetup } from './montecarlo'
import { withDerivedTaxRates } from './tax'
import { calcProjection } from './projection'
import { featurePlan, PLAN_FEATURES, type PlanFeature } from './__fixtures__/featurePlan'
import type { FireInputs } from '../types'

describe('walkPot', () => {
  const year = (pot: Pot, ...rest: [number, number, number?]): [Pot, boolean] => {
    const p = { ...pot }
    const short = walkPot(p, ...rest)
    return [p, short]
  }
  it('grows only what is invested', () => {
    expect(year({ invested: 1000, cash: 500 }, 200, 1.1)).toEqual([{ invested: 880.0000000000001, cash: 500 }, false])
  })
  it('spends cash only once the invested money is gone', () => {
    expect(year({ invested: 100, cash: 500 }, 250, 1.1)).toEqual([{ invested: 0, cash: 350 }, false])
  })
  it('pays a down payment from cash first', () => {
    expect(year({ invested: 1000, cash: 300 }, 450, 1, 300)).toEqual([{ invested: 850, cash: 0 }, false])
  })
  it('invests money coming in, leaving cash alone', () => {
    expect(year({ invested: 0, cash: 40 }, -60, 2)).toEqual([{ invested: 120, cash: 40 }, false])
  })
  it('is short when both together cannot cover the year', () => {
    expect(year({ invested: 100, cash: 50 }, 152, 1.1)).toEqual([{ invested: 0, cash: 0 }, true])
    expect(year({ invested: 100, cash: 50 }, 150.5, 1.1)[1]).toBe(false)
  })
})

const quiet = (I: FireInputs): FireInputs => withDerivedTaxRates({ ...I, returnStdDev: 1e-9, bequestTarget: 0 })
const FEATURES = PLAN_FEATURES.filter(f => f !== 'outOfMoney')

describe('the simulation with no volatility is the projection', () => {
  it.each(FEATURES)('%s: every year of every path, with cash on hand', (feature: PlanFeature) => {
    const misses: string[] = []
    let years = 0
    for (let seed = 1; seed <= 10; seed++) {
      const I = quiet({ ...featurePlan(seed, [feature]), p1CashBalance: 40_000 * (1 + seed % 5), p2CashBalance: seed % 2 ? 25_000 : 0 })
      const setup = monteCarloSetup(I)
      if (!setup) continue
      const res = monteCarloFrom(I, setup, 8)!
      setup.rows.forEach((r, i) => {
        years++
        // Each row is rounded to the cent, and forty years of growth carry that to a few dollars.
        if (Math.abs(res.bands.p50[i]! - r.combined) > Math.max(10, 3e-6 * r.combined)) misses.push(`seed ${seed} age ${r.p1age}: ${res.bands.p50[i]!.toFixed(0)} vs ${r.combined}`)
      })
    }
    expect(misses.slice(0, 4), `${misses.length} of ${years} years`).toEqual([])
    expect(years).toBeGreaterThan(100)
  })
  it('starts from the invested money and the cash, in a plan that buys a home in retirement', () => {
    const I = quiet({
      ...featurePlan(3, ['single']), p1CashBalance: 90_000, homeEnabled: 1, homePurchasePrice: 400_000, homeDownPct: 0.25, homeMortgageRate: 0.05,
      homeMortgageTerm: 30, homeKeepAtRetire: 1,
    })
    const I2 = { ...I, homePurchaseP1Age: Math.max(I.p1Age, I.p1RetireAge) + 2 }
    const setup = monteCarloSetup(I2)!
    expect(setup.start.cash).toBe(90_000)
    expect(setup.cashFirst.reduce((a, b) => a + b, 0)).toBe(90_000)
    expect(potTotal(setup.start)).toBeCloseTo(setup.startVal, 6)
    const res = monteCarloFrom(I2, setup, 8)!
    setup.rows.forEach((r, i) => expect(Math.abs(res.bands.p50[i]! - r.combined), `age ${r.p1age}`).toBeLessThan(2))
    expect(potAt(calcProjection(I2)[0]!).cash).toBe(90_000)
  })
})
