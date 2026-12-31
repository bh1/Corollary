// Closed-form oracle: FIRE targets, guardrails, debt, Monte Carlo, earliest-FIRE search,
// sensitivity and net worth, checked against closed forms and published methods. Expected
// values are derived from the formulas cited beside each test, not from the implementation.
import { describe, it, expect, vi, afterAll } from 'vitest'
import { BASE } from '../__fixtures__/baseInputs'
import * as E from '../engine'
import { guardrailBands, guardrailStep, clampSpendMultiplier } from '../spending'
import { debtBalanceAfterYear } from '../debt'
import { monteCarloRows } from '../montecarlo'
import { applySensitivityDriver } from '../sensitivity'
import { variantTarget } from '../trace/variantParts'
import { SHILLER_ANNUAL_REAL_RETURNS as SHILLER, SHILLER_START_YEAR } from '../../data/shillerAnnualRealReturns'
import type { FireInputs, ProjectionRow } from '../../types'

// Set at module load: some inputs are derived while the describe blocks are collected.
vi.useFakeTimers()
vi.setSystemTime(new Date('2026-06-01T12:00:00Z'))
afterAll(() => {
  vi.useRealTimers()
})

const fisher = (n: number, i: number) => (1 + n) / (1 + i) - 1

// A single 60-year-old, already retired, all money in a seasoned Roth (tax-free, penalty-free
// draws), no Social Security, no healthcare, real return exactly 4% (6.08% nominal, 2% CPI).
const RETIREE: FireInputs = {
  ...BASE,
  p2Enabled: 0, p1Age: 60, p1BirthYear: 1966, p1RetireAge: 60, p1LifeExp: 90,
  p1Salary: 0, p2Salary: 0, p1SS: 0, p2SS: 0,
  p1HCCost: 0, p2HCCost: 0, p1MedicareCost: 0, p2MedicareCost: 0,
  p1Trad401kBalance: 0, p1RothIraBalance: 1_000_000, p1RothContribBasis: 1_000_000, p1RothFirstContributionYear: 2000,
  p1TaxableBalance: 0, p1HsaBalance: 0, p1CashBalance: 0,
  p2Trad401kBalance: 0, p2RothIraBalance: 0, p2TaxableBalance: 0, p2HsaBalance: 0,
  p1ContribRate: 0, p1Match: 0, p1RothContrib: 0, p1HSAEmployee: 0,
  p2ContribRate: 0, p2Match: 0, p2RothContrib: 0, p2HSAEmployee: 0,
  annualSpend: 40_000, currentAnnualSpend: 40_000,
  inflation: 0.02, returnAccum: 0.0608, returnRetire: 0.0608, returnStdDev: 1e-9,
}
const derived = (o: Partial<FireInputs> = {}) => E.withDerivedTaxRates({ ...RETIREE, ...o })

// ─────────────────────────────────────────────────────────────────────────────
// 1. FIRE number, SWR, coast FIRE, funded status
// ─────────────────────────────────────────────────────────────────────────────
describe('FIRE number / SWR / coast', () => {
  it('P01 realRet is the exact Fisher real rate (1+n)/(1+i)-1 for both phases', () => {
    for (const [ra, rr, inf] of [[0.07, 0.05, 0.03], [0.0608, 0.0608, 0.02], [0.1, 0.04, 0.0]]) {
      const I = { ...BASE, returnAccum: ra, returnRetire: rr, inflation: inf }
      expect(E.realRet(I, 'accum')).toBeCloseTo(fisher(ra, inf), 12)
      expect(E.realRet(I, 'retire')).toBeCloseTo(fisher(rr, inf), 12)
    }
  })

  // FIRE number = annual need / SWR (Bengen 1994; Trinity study). With no Social Security the
  // stub's FireNumParts reduce to need = spend + each partner's Medicare cost.
  const fireSets: { name: string; o: Partial<FireInputs>; need: number; swr: number }[] = [
    { name: 'couple 4%', o: { annualSpend: 100_000, p1MedicareCost: 4_000, p2MedicareCost: 4_000, swr: 0.04 }, need: 108_000, swr: 0.04 },
    { name: 'couple 3%', o: { annualSpend: 60_000, p1MedicareCost: 6_000, p2MedicareCost: 3_000, swr: 0.03 }, need: 69_000, swr: 0.03 },
    { name: 'couple 5%', o: { annualSpend: 150_000, p1MedicareCost: 0, p2MedicareCost: 0, swr: 0.05 }, need: 150_000, swr: 0.05 },
    { name: 'single 4%', o: { p2Enabled: 0, annualSpend: 50_000, p1MedicareCost: 5_000, p2MedicareCost: 9_999, swr: 0.04 }, need: 55_000, swr: 0.04 },
    { name: 'single 3.5%', o: { p2Enabled: 0, annualSpend: 35_000, p1MedicareCost: 0, swr: 0.035 }, need: 35_000, swr: 0.035 },
    { name: 'couple 3.25%', o: { annualSpend: 80_000, p1MedicareCost: 2_500, p2MedicareCost: 2_500, swr: 0.0325 }, need: 85_000, swr: 0.0325 },
  ]
  for (const [k, s] of fireSets.entries()) {
    it(`P02.${k + 1} fireNum = need / SWR (${s.name}, no SS)`, () => {
      const I = { ...BASE, p1SS: 0, p2SS: 0, ...s.o }
      expect(E.fireNum(I)).toBeCloseTo(s.need / s.swr, 4)
    })
  }

  it('P02.7 fireNum with SS: need less SS net of tax on the IRC §86 85% maximum inclusion, over SWR', () => {
    // 100k + 2×4k Medicare − 50k SS + 0.85×50k×25% tax = 68,625 → /0.04
    const I = { ...BASE, p1SS: 28_000, p2SS: 22_000, effectiveTaxRate: 0.25 }
    expect(E.fireNum(I)).toBeCloseTo((108_000 - 50_000 + 0.85 * 50_000 * 0.25) / 0.04, 4)
  })

  it('P02.8 fireNum is never negative when Social Security covers the whole need', () => {
    const I = { ...BASE, annualSpend: 10_000, p1MedicareCost: 0, p2MedicareCost: 0, p1SS: 40_000, p2SS: 40_000, effectiveTaxRate: 0 }
    expect(E.fireNum(I)).toBe(0)
  })

  it('P03 grossFireNum = (spend + pre-Medicare healthcare) / SWR, i.e. annualNeedPreSS / SWR', () => {
    for (const o of [{}, { p2Enabled: 0 as const }, { annualSpend: 70_000, p1HCCost: 9_000, p2HCCost: 7_000, swr: 0.035 }]) {
      const I = { ...BASE, ...o }
      const need = I.annualSpend + I.p1HCCost + (I.p2Enabled ? I.p2HCCost : 0)
      expect(E.grossFireNum(I)).toBeCloseTo(need / I.swr, 4)
      expect(E.annualNeedPreSS(I).total).toBeCloseTo(need, 6)
    }
  })

  it('P04 fireTargetForYear: Medicare cost from 65, pre-Medicare before, healthcare scaled by growth', () => {
    const I = { ...BASE }
    expect(E.fireTargetForYear(I, 60, 58, 1)).toBeCloseTo((100_000 + 12_000 + 12_000) / 0.04, 4)
    expect(E.fireTargetForYear(I, 65, 63, 1)).toBeCloseTo((100_000 + 4_000 + 12_000) / 0.04, 4)
    expect(E.fireTargetForYear(I, 66, 64, 1.1)).toBeCloseTo((100_000 + 4_000 * 1.1 + 12_000 * 1.1) / 0.04, 4)
    expect(E.fireTargetForYear(I, 70, 68, 1.25)).toBeCloseTo((100_000 + 8_000 * 1.25) / 0.04, 4)
    expect(E.fireTargetForYear({ ...I, p2Enabled: 0 }, 66, 64, 1)).toBeCloseTo(104_000 / 0.04, 4)
  })

  it('P05 healthcareGrowthAt compounds the real excess: (1+x)^n', () => {
    expect(E.healthcareGrowthAt({ healthcareInflationExcess: 0.02 }, 10)).toBeCloseTo(1.02 ** 10, 12)
    expect(E.healthcareGrowthAt({ healthcareInflationExcess: 0 }, 25)).toBeCloseTo(1, 12)
    expect(E.healthcareGrowthAt({ healthcareInflationExcess: 0.035 }, 0)).toBeCloseTo(1, 12)
  })

  it('P06 FIRE spectrum tiers apply the documented multipliers to spending, never to healthcare', () => {
    // Constants as documented: Lean 0.6× spend, Chubby 1.5×, Fat 2×, Barista −$20k part-time
    // income, Conservative caps SWR at 3%. No SS and Medicare-age costs throughout, so no bridge:
    // each target is (spend + 2 × 4k) / SWR.
    const I = { ...BASE, p1SS: 0, p2SS: 0, p1Age: 70, p2Age: 70, p1RetireAge: 66, p2RetireAge: 66 }
    expect(variantTarget(I, 'lean')).toBeCloseTo(68_000 / 0.04, 4)
    expect(variantTarget(I, 'chubby')).toBeCloseTo(158_000 / 0.04, 4)
    expect(variantTarget(I, 'fat')).toBeCloseTo(208_000 / 0.04, 4)
    expect(variantTarget(I, 'barista')).toBeCloseTo(88_000 / 0.04, 4)
    expect(variantTarget(I, 'conservative')).toBeCloseTo(108_000 / 0.03, 4)
    expect(variantTarget({ ...I, swr: 0.025 }, 'conservative')).toBeCloseTo(108_000 / 0.025, 4)
    expect(variantTarget(I, 'flamingo')).toBeCloseTo(108_000 / 0.04 / 2, 4)
  })

  // Coast FIRE: the balance today that grows, with no further contributions, to the target by
  // the retirement age: target / (1 + real accumulation return)^(years).
  const coastSets: [number, number, number, number, number][] = [
    // returnAccum, inflation, targetAge, currentAge, target
    [0.07, 0.03, 60, 40, 1_000_000],
    [0.0608, 0.02, 65, 30, 2_500_000],
    [0.05, 0.05, 55, 45, 800_000],
    [0.09, 0.02, 50, 25, 1_200_000],
    [0.07, 0.03, 40, 40, 1_500_000],
    [0.04, 0.01, 67, 50, 3_000_000],
  ]
  for (const [k, [ra, inf, ta, ca, tgt]] of coastSets.entries()) {
    it(`P07.${k + 1} coastFIRE(target override) = target / (1+real)^${ta - ca}`, () => {
      const I = { ...BASE, returnAccum: ra, inflation: inf }
      expect(E.coastFIRE(I, ta, ca, tgt)).toBeCloseTo(tgt / (1 + fisher(ra, inf)) ** (ta - ca), 4)
    })
  }

  it('P08 coastFIRE default target is today\'s gross FIRE number (no Social Security offset) discounted at the real accumulation return; app screens pass the retirement-year target', () => {
    const I = { ...BASE, returnAccum: 0.07, inflation: 0.03 }
    expect(E.coastFIRE(I, 60, 40)).toBeCloseTo(E.grossFireNum(I) / (1 + fisher(0.07, 0.03)) ** 20, 2)
  })

  it('P09 funded status on every projection row: pctFunded = combined / fireTarget', () => {
    const proj = E.calcProjection(E.withDerivedTaxRates(BASE))
    for (const r of proj) {
      // pctFunded is stored to six decimals, so compare at 1e-5.
      if (r.fireTarget > 0) expect(r.pctFunded).toBeCloseTo(r.combined / r.fireTarget, 5)
    }
  })
})

// ─────────────────────────────────────────────────────────────────────────────
// 2. Guyton-Klinger guardrails (Guyton & Klinger 2006, J. Financial Planning 19(3),
//    "Decision Rules and Maximum Initial Withdrawal Rates")
// ─────────────────────────────────────────────────────────────────────────────
const GK_I = { ...BASE, guardFloor: 0.8, guardCeiling: 1.2 }

/** The published rules, replayed in nominal dollars, returned as real withdrawals.
 *  Withdrawal at the start of each year; the inflation rule freezes the raise after a
 *  negative-return year when the current rate is above the initial rate; capital
 *  preservation (cut 10% when the rate is >20% above the initial rate) is not applied in the
 *  final 15 years; prosperity (raise 10% when >20% below) always applies. */
function gkPublished(realReturns: number[], infl: number, P0: number, W0: number,
  opts: { sunset: boolean; inflationRule: boolean; clamp?: [number, number] }): number[] {
  const N = realReturns.length
  const IR = W0 / P0
  let P = P0
  let W = W0
  const out: number[] = []
  for (let t = 0; t < N; t++) {
    if (t > 0) {
      const prevNominal = (1 + realReturns[t - 1]) * (1 + infl) - 1
      const freeze = opts.inflationRule && prevNominal < 0 && W / P > IR
      if (!freeze) W *= 1 + infl
      const rate = W / P
      const inSunset = opts.sunset && t >= N - 15
      if (rate > IR * 1.2 && !inSunset) W *= 0.9
      else if (rate < IR * 0.8) W *= 1.1
      if (opts.clamp) {
        const planned = W0 * (1 + infl) ** t
        W = Math.min(Math.max(W, planned * opts.clamp[0]), planned * opts.clamp[1])
      }
    }
    out.push(W / (1 + infl) ** t)
    P = (P - W) * (1 + (1 + realReturns[t]) * (1 + infl) - 1)
  }
  return out
}

/** The engine's documented composition, in real dollars: guardrailStep each year on the
 *  base spend times a running multiplier, clamped by clampSpendMultiplier. */
function gkEngine(realReturns: number[], P0: number, W0: number): number[] {
  const bands = guardrailBands(W0, P0, GK_I)
  let P = P0
  let m = 1
  const out: number[] = []
  for (let t = 0; t < realReturns.length; t++) {
    if (t > 0) {
      const s = guardrailStep(W0 * m, P, bands)
      m = clampSpendMultiplier(m * s.factor)
    }
    const W = W0 * m
    out.push(W)
    P = (P - W) * (1 + realReturns[t])
  }
  return out
}

// Flat real returns early push the rate up through the ceiling without any negative nominal
// year; a strong run then crosses the floor; no cut is due in the last 15 years.
const SEQ_A = [0, 0, 0, 0, 0, 0.20, 0.20, 0.15, 0.12, 0.10, 0.06, 0.05, 0.04, 0.04, 0.05,
  0.06, 0.05, 0.04, 0.03, 0.05, 0.06, 0.04, 0.03, 0.05, 0.04, 0.06, 0.05, 0.04, 0.03, 0.05]
// A crash with negative nominal years early (inflation rule) and a second crash in years
// 18-22 (capital preservation would fire but the 15-year sunset suppresses it).
const SEQ_B = [-0.15, -0.12, 0.05, 0.08, 0.10, 0.12, 0.10, 0.08, 0.06, 0.05, 0.05, 0.06, 0.04,
  0.05, 0.06, 0.05, 0.04, 0.05, -0.20, -0.15, -0.10, 0.02, 0.03, 0.05, 0.04, 0.03, 0.05, 0.04,
  0.03, 0.05]

describe('Guyton-Klinger guardrails', () => {
  it('P10 bands are ±20% of the actual initial withdrawal rate', () => {
    const b = guardrailBands(50_000, 1_000_000, GK_I)
    expect(b.initialRate).toBeCloseTo(0.05, 12)
    expect(b.upper).toBeCloseTo(0.06, 12)
    expect(b.lower).toBeCloseTo(0.04, 12)
    const b2 = guardrailBands(36_000, 900_000, GK_I)
    expect(b2.initialRate).toBeCloseTo(0.04, 12)
    expect(b2.upper).toBeCloseTo(0.048, 12)
    expect(b2.lower).toBeCloseTo(0.032, 12)
  })

  it('P11 one step: capital preservation cuts 10%, prosperity raises 10%, otherwise hold', () => {
    const b = guardrailBands(50_000, 1_000_000, GK_I)
    const cut = guardrailStep(50_000, 800_000, b)
    expect(cut.signal).toBe('cut')
    expect(cut.factor).toBeCloseTo(0.9, 12)
    expect(cut.spend).toBeCloseTo(45_000, 6)
    const raise = guardrailStep(50_000, 1_400_000, b)
    expect(raise.signal).toBe('raise')
    expect(raise.factor).toBeCloseTo(1.1, 12)
    expect(raise.spend).toBeCloseTo(55_000, 6)
    expect(guardrailStep(50_000, 1_000_000, b)).toEqual({ spend: 50_000, factor: 1, signal: 'hold' })
    expect(guardrailStep(50_000, 850_000, b).signal).toBe('hold') // 5.88% < 6%
    expect(guardrailStep(50_000, 1_240_000, b).signal).toBe('hold') // 4.03% > 4%
  })

  it('P12 30-year replay, sequence A (no inflation-rule or sunset event): every year matches', () => {
    const want = gkPublished(SEQ_A, 0.03, 1_000_000, 50_000, { sunset: true, inflationRule: true })
    // precondition: the cumulative multiplier stays inside the documented clamp
    const mult = want.map((w) => w / 50_000)
    expect(Math.min(...mult)).toBeGreaterThanOrEqual(0.75)
    expect(Math.max(...mult)).toBeLessThanOrEqual(1.5)
    // and the sequence does trigger both rules
    expect(mult.some((m) => m < 0.99)).toBe(true)
    expect(mult.some((m) => m > 1.01)).toBe(true)
    const got = gkEngine(SEQ_A, 1_000_000, 50_000)
    for (let t = 0; t < 30; t++) expect(got[t], `year ${t + 1}`).toBeCloseTo(want[t], 4)
  })

  it('P13v 30-year replay, sequence B, documented real-dollar variant: no inflation rule, cumulative clamp [0.75, 1.5], sunset kept', () => {
    // The stub documents real-dollar ±10% steps compounding into a multiplier bounded by
    // clampSpendMultiplier; nothing says the sunset is dropped, so it is kept here.
    const want = gkPublished(SEQ_B, 0.03, 1_000_000, 50_000, { sunset: true, inflationRule: false, clamp: [0.75, 1.5] })
    const got = gkEngine(SEQ_B, 1_000_000, 50_000)
    for (let t = 0; t < 30; t++) expect(got[t], `year ${t + 1}`).toBeCloseTo(want[t], 4)
  })

  it.fails('KNOWN F2 P13 30-year replay, sequence B with the published inflation rule and 15-year sunset', () => {
    const want = gkPublished(SEQ_B, 0.03, 1_000_000, 50_000, { sunset: true, inflationRule: true })
    const got = gkEngine(SEQ_B, 1_000_000, 50_000)
    for (let t = 0; t < 30; t++) expect(got[t], `year ${t + 1}`).toBeCloseTo(want[t], 4)
  })

  it('P14 cumulative clamp is the documented variant: [0.75, 1.5], identity inside', () => {
    expect(clampSpendMultiplier(0.9 ** 3)).toBeCloseTo(0.75, 12)
    expect(clampSpendMultiplier(1.1 ** 5)).toBeCloseTo(1.5, 12)
    for (const m of [0.75, 0.81, 1, 1.21, 1.4641, 1.5]) expect(clampSpendMultiplier(m)).toBeCloseTo(m, 12)
  })

  it.fails('KNOWN F2 P15 engine Monte Carlo applies the 15-year sunset: a deterministic path whose rate first breaches the ceiling in year 17 triggers no cut', () => {
    // 46k from 1M at 4% real, start-of-year draws: balance falls below 46k/(1.2×4.6%) = 833,333
    // first at year index 16 (after 15 years at 843k), inside the final 15 years of a 30-year plan.
    const I = derived({ annualSpend: 46_000, currentAnnualSpend: 46_000, guardFloor: 0.8, guardCeiling: 1.2 })
    const proj = E.calcProjection(I)
    const firstBreach = proj.findIndex((r) => 46_000 / r.combined > 0.046 * 1.2)
    expect(firstBreach).toBeGreaterThanOrEqual(15)
    const mc = E.calcMonteCarlo(I, 40, 1, 'normal')!
    expect(mc.medianCutYears).toBe(0)
  })
})

// ─────────────────────────────────────────────────────────────────────────────
// 3. Debt amortization (standard level-payment annuity; e.g. Brealey-Myers ch. 2,
//    CFPB amortization). i = annual/12.
// ─────────────────────────────────────────────────────────────────────────────
const pmt = (P: number, r: number, years: number) => {
  const n = years * 12
  if (r === 0) return P / n
  const i = r / 12
  return (P * i) / (1 - (1 + i) ** -n)
}
const balAfter = (P: number, r: number, M: number, k: number) => {
  if (r === 0) return Math.max(0, P - M * k)
  const i = r / 12
  return Math.max(0, P * (1 + i) ** k - (M * ((1 + i) ** k - 1)) / i)
}
const payoffMonths = (P: number, r: number, M: number) => {
  if (r === 0) return Math.ceil(P / M)
  const i = r / 12
  return Math.ceil(-Math.log(1 - (i * P) / M) / Math.log(1 + i) - 1e-9)
}
/** Exact interest over the life of the loan, the final payment being whatever is left. */
const totalInterest = (P: number, r: number, M: number) => {
  const n = payoffMonths(P, r, M)
  const i = r / 12
  const before = balAfter(P, r, M, n - 1)
  const paid = M * (n - 1) + before * (1 + i)
  return paid - P
}

describe('Debt amortization', () => {
  const loans: [number, number, number][] = [[300_000, 0.06, 30], [200_000, 0.045, 15], [450_000, 0.0725, 30], [120_000, 0, 10]]

  for (const [k, [P, r, y]] of loans.entries()) {
    it(`P20.${k + 1} monthly payment = P·i/(1−(1+i)^−n) (${P}, ${r}, ${y}y)`, () => {
      expect(E.monthlyMortgagePayment(P, r, y)).toBeCloseTo(pmt(P, r, y), 4)
    })
    it(`P21.${k + 1} balance after k payments (${P}, ${r}, ${y}y)`, () => {
      const M = pmt(P, r, y)
      for (const n of [1, 12, 60, 120]) expect(E.mortgageBalance(P, r, y, n)).toBeCloseTo(balAfter(P, r, M, n), 2)
      expect(E.mortgageBalance(P, r, y, y * 12)).toBeCloseTo(0, 2)
    })
    it(`P22.${k + 1} payoff months, with and without $500 extra (${P}, ${r}, ${y}y)`, () => {
      const M = pmt(P, r, y)
      expect(E.mortgagePayoffMonths(P, r, y)).toBe(y * 12)
      expect(E.mortgagePayoffMonths(P, r, y, 500)).toBe(payoffMonths(P, r, M + 500))
    })
    it(`P23.${k + 1} total interest, with and without extra (${P}, ${r}, ${y}y)`, () => {
      const M = pmt(P, r, y)
      expect(E.totalMortgageInterest(P, r, y)).toBeCloseTo(totalInterest(P, r, M), 1)
      expect(E.totalMortgageInterest(P, r, y, 500)).toBeCloseTo(r === 0 ? 0 : totalInterest(P, r, M + 500), 1)
    })
    it(`P24.${k + 1} balance after k payments with extra (${P}, ${r}, ${y}y)`, () => {
      const M = pmt(P, r, y) + 300
      for (const n of [12, 100]) expect(E.mortgageBalance(P, r, y, n, 300)).toBeCloseTo(balAfter(P, r, M, n), 2)
    })
  }

  it('P25 consumer debt: one year of monthly compounding and payments', () => {
    // B(1+i)^12 − M((1+i)^12−1)/i
    expect(debtBalanceAfterYear(10_000, 0.12, 300)).toBeCloseTo(balAfter(10_000, 0.12, 300, 12), 4)
    expect(debtBalanceAfterYear(25_000, 0.199, 700)).toBeCloseTo(balAfter(25_000, 0.199, 700, 12), 4)
    expect(debtBalanceAfterYear(5_000, 0, 250)).toBeCloseTo(2_000, 6)
    expect(debtBalanceAfterYear(2_000, 0.1, 500)).toBe(0) // cleared mid-year, payments stop
  })

  it('P26 debtPayoffYears = whole years of the documented yearly stepping: ceil(months/12); null if payment ≤ interest', () => {
    expect(E.debtPayoffYears(10_000, 300, 0.12)).toBe(Math.ceil(payoffMonths(10_000, 0.12, 300) / 12))
    expect(E.debtPayoffYears(25_000, 700, 0.199)).toBe(Math.ceil(payoffMonths(25_000, 0.199, 700) / 12))
    expect(E.debtPayoffYears(6_000, 250, 0)).toBe(2)
    expect(E.debtPayoffYears(10_000, 100, 0.12)).toBeNull() // interest = payment: never paid off
    expect(E.debtPayoffYears(10_000, 50, 0.12)).toBeNull()
  })

  it('P27 consumer debt total interest equals the exact amortization sum', () => {
    expect(E.totalInterestCost(10_000, 300, 0.12)).toBeCloseTo(totalInterest(10_000, 0.12, 300), 2)
    expect(E.totalInterestCost(25_000, 700, 0.199)).toBeCloseTo(totalInterest(25_000, 0.199, 700), 2)
    expect(E.totalInterestCost(6_000, 250, 0)).toBeCloseTo(0, 6)
  })

  it('P28 annual debt payment is twelve monthly payments while the balance lasts', () => {
    expect(E.annualDebtPayment(100_000, 500)).toBeCloseTo(6_000, 6)
    expect(E.annualDebtPayment(0, 500)).toBe(0)
  })
})

// ─────────────────────────────────────────────────────────────────────────────
// 4. Monte Carlo
// ─────────────────────────────────────────────────────────────────────────────
const deterministicSuccess = (proj: ProjectionRow[], bequest = 0) =>
  proj.every((r) => r.combined > 0) && proj[proj.length - 1].combined >= bequest

describe('Monte Carlo', () => {
  it('P40 zero volatility (returnStdDev = 0) reproduces the deterministic path and success', () => {
    const I = derived({ returnStdDev: 0 })
    const proj = E.calcProjection(I)
    const mc = E.calcMonteCarlo(I, 100, 1, 'normal')!
    expect(mc.successRate).toBe(deterministicSuccess(proj) ? 1 : 0)
    expect(mc.bands.p10[mc.bands.p10.length - 1]).toBeCloseTo(mc.bands.p90[mc.bands.p90.length - 1], 0)
  })

  it('P41 near-zero volatility: every band year equals the projection balance for the same year', () => {
    const I = derived()
    const proj = E.calcProjection(I)
    const rows = monteCarloRows(I)!
    const mc = E.calcMonteCarlo(I, 50, 1, 'normal')!
    expect(mc.startVal).toBeCloseTo(1_000_000, 2)
    for (let k = 0; k < rows.length; k++) {
      const pr = proj.find((r) => r.year === rows[k].year)!
      expect(mc.bands.p50[k]).toBeCloseTo(pr.combined, 0)
    }
  })

  // The projection runs to the life-expectancy row; Monte Carlo success is "money left at life
  // expectancy" (MonteCarloResult.successRate doc), so a no-risk path must end where it does.
  for (const [tag, spend] of [['a', 40_000], ['b', 56_000]] as const) {
    it(`P42${tag} near-zero volatility, spend ${spend}: Monte Carlo end balance equals the projection's final (life-expectancy) row`, () => {
      const I = derived({ annualSpend: spend, currentAnnualSpend: spend })
      const proj = E.calcProjection(I)
      const mc = E.calcMonteCarlo(I, 50, 1, 'normal')!
      expect(mc.bands.p50[mc.bands.p50.length - 1]).toBeCloseTo(proj[proj.length - 1].combined, 0)
    })
    it(`P42${tag}2 near-zero volatility, spend ${spend}: Monte Carlo success equals deterministic success`, () => {
      const I = derived({ annualSpend: spend, currentAnnualSpend: spend })
      const proj = E.calcProjection(I)
      const mc = E.calcMonteCarlo(I, 50, 1, 'normal')!
      expect(mc.successRate).toBe(deterministicSuccess(proj) ? 1 : 0)
    })
  }

  it('P43 a fixed seed is reproducible; a different seed differs', () => {
    const I = E.withDerivedTaxRates(BASE)
    for (const mode of ['normal', 'historicalBlock'] as const) {
      const a = E.calcMonteCarlo(I, 400, 12345, mode)!
      const b = E.calcMonteCarlo(I, 400, 12345, mode)!
      const c = E.calcMonteCarlo(I, 400, 54321, mode)!
      expect(b.successRate).toBe(a.successRate)
      expect(b.bands).toEqual(a.bands)
      expect(c.bands.p50).not.toEqual(a.bands.p50)
      expect(E.calcMonteCarloRate(I, 400, 12345, mode)).toBe(a.successRate)
    }
  })

  it('P44 success rate is non-decreasing in starting balance and non-increasing in spending', () => {
    for (const mode of ['normal', 'historicalBlock'] as const) {
      const base = { returnStdDev: 0.15 }
      const byBal = [600_000, 800_000, 1_000_000, 1_200_000, 1_600_000].map((b) =>
        E.calcMonteCarloRate(derived({ ...base, p1RothIraBalance: b, p1RothContribBasis: b, annualSpend: 50_000, currentAnnualSpend: 50_000 }), 400, 99, mode)!)
      for (let k = 1; k < byBal.length; k++) expect(byBal[k], `${mode} bal ${k}`).toBeGreaterThanOrEqual(byBal[k - 1])
      const bySpend = [30_000, 40_000, 50_000, 60_000, 70_000].map((s) =>
        E.calcMonteCarloRate(derived({ ...base, annualSpend: s, currentAnnualSpend: s }), 400, 99, mode)!)
      for (let k = 1; k < bySpend.length; k++) expect(bySpend[k], `${mode} spend ${k}`).toBeLessThanOrEqual(bySpend[k - 1])
      expect(byBal[byBal.length - 1]).toBeGreaterThan(byBal[0])
      expect(bySpend[0]).toBeGreaterThan(bySpend[bySpend.length - 1])
    }
  })

  /** One path, no draws: year-over-year balance ratios are the drawn real returns. */
  const historicalDraws = (seed: number) => {
    const mc = E.calcMonteCarlo(derived({ annualSpend: 0, currentAnnualSpend: 0 }), 1, seed, 'historicalBlock')!
    const p = mc.bands.p50
    return p.slice(1).map((v, k) => v / p[k] - 1)
  }
  const indexOf = (r: number) => SHILLER.findIndex((s) => Math.abs(s - r) < 1e-9)

  it('P45 historical mode draws only returns that exist in the bundled Shiller series, in 5-year blocks contiguous modulo the series', () => {
    for (let seed = 1; seed <= 20; seed++) {
      const idx = historicalDraws(seed).map(indexOf)
      expect(idx.every((i) => i >= 0), `seed ${seed}`).toBe(true)
      for (let b = 0; b < idx.length; b += 5) {
        for (let j = b + 1; j < Math.min(b + 5, idx.length); j++) {
          expect(idx[j], `seed ${seed} pos ${j}`).toBe((idx[j - 1] + 1) % SHILLER.length)
        }
      }
    }
  })

  it.fails('KNOWN F3 P46 historical blocks are chronologically contiguous (no block wraps from 2025 back to 1872)', () => {
    const wraps: string[] = []
    for (let seed = 1; seed <= 20; seed++) {
      const idx = historicalDraws(seed).map(indexOf)
      for (let b = 0; b < idx.length; b += 5) {
        for (let j = b + 1; j < Math.min(b + 5, idx.length); j++) {
          if (idx[j] !== idx[j - 1] + 1) wraps.push(`seed ${seed}: ${SHILLER_START_YEAR + idx[j - 1]}→${SHILLER_START_YEAR + idx[j]}`)
        }
      }
    }
    expect(wraps).toEqual([])
  })

  it('P47 Shiller series covers 1872–2025 (154 years)', () => {
    expect(SHILLER_START_YEAR).toBe(1872)
    expect(SHILLER.length).toBe(2025 - 1872 + 1)
  })

  // Published: Damodaran, "Historical Returns on Stocks, Bonds and Bills" (histretSP, S&P 500
  // incl. dividends, calendar year), deflated by BLS CPI-U December-to-December
  // (usinflationcalculator.com historical table). Real = (1+n)/(1+cpi)−1. Shiller's series
  // uses December monthly-average prices, not year-end closes, so ±6 points is allowed.
  const PUBLISHED: [number, number, number][] = [
    [1929, -0.0830, 0.006], [1930, -0.2512, -0.064], [1931, -0.4384, -0.093], [1932, -0.0864, -0.103],
    [1973, -0.1431, 0.087], [1974, -0.2590, 0.123],
    [1995, 0.3720, 0.025], [1996, 0.2268, 0.033], [1997, 0.3310, 0.017], [1998, 0.2834, 0.016], [1999, 0.2089, 0.027],
    [2008, -0.3655, 0.001],
  ]
  for (const [y, nom, cpi] of PUBLISHED) {
    it(`P48.${y} Shiller real total return for ${y} within 6 pts of Damodaran/BLS (${(fisher(nom, cpi) * 100).toFixed(1)}%)`, () => {
      const v = SHILLER[y - SHILLER_START_YEAR]
      const want = fisher(nom, cpi)
      expect(Math.abs(v - want)).toBeLessThan(0.06)
      if (Math.abs(want) > 0.05) expect(Math.sign(v)).toBe(Math.sign(want))
    })
  }

  it('P49 success rates lie in [0,1] and percentile bands are ordered every year', () => {
    for (const mode of ['normal', 'historicalBlock'] as const) {
      for (const I of [E.withDerivedTaxRates(BASE), derived({ returnStdDev: 0.18, annualSpend: 60_000 })]) {
        const mc = E.calcMonteCarlo(I, 500, 7, mode)!
        expect(mc.mode).toBe(mode)
        for (const s of [mc.successRate, mc.flexSuccessRate]) {
          expect(s).toBeGreaterThanOrEqual(0)
          expect(s).toBeLessThanOrEqual(1)
        }
        const { p10, p25, p50, p75, p90 } = mc.bands
        for (let t = 0; t < p50.length; t++) {
          expect(p10[t]).toBeLessThanOrEqual(p25[t])
          expect(p25[t]).toBeLessThanOrEqual(p50[t])
          expect(p50[t]).toBeLessThanOrEqual(p75[t])
          expect(p75[t]).toBeLessThanOrEqual(p90[t])
        }
      }
    }
  })
})

// ─────────────────────────────────────────────────────────────────────────────
// 5. Earliest-FIRE search
// ─────────────────────────────────────────────────────────────────────────────
describe('Earliest-FIRE search', () => {
  const I = E.withDerivedTaxRates(BASE)
  // The search retires P2 on the same calendar date as P1 at every candidate age.
  const rateAt = (age: number, n: number, seed: number) => E.calcMonteCarloRate({ ...I, p1RetireAge: age, p2RetireAge: age + ((I.p2Age || 0) - (I.p1Age || 0)) }, n, seed)!

  for (const seed of [3, 4]) {
    it(`P50.${seed} the returned age's rate is the Monte Carlo rate of the plan retiring P1 at that age`, () => {
      const r = E.calcEarliestFIREMC(I, { n: 200, seed })
      expect(r.age).not.toBeNull()
      expect(r.successRate).toBeGreaterThanOrEqual(r.threshold)
      expect(r.successRate).toBe(rateAt(r.age!, 200, seed))
      expect(r.plannedRate).toBe(E.calcMonteCarloRate(I, 200, seed))
    })
    it(`P51.${seed} the plan retiring P1 at age−1 fails the threshold`, () => {
      const r = E.calcEarliestFIREMC(I, { n: 200, seed })
      expect(rateAt(r.age! - 1, 200, seed)).toBeLessThan(r.threshold)
    })
    it(`P51b.${seed} rateBefore is the Monte Carlo rate of the plan retiring P1 at age−1`, () => {
      const r = E.calcEarliestFIREMC(I, { n: 200, seed })
      expect(r.rateBefore).toBe(rateAt(r.age! - 1, 200, seed))
    })
  }

  it('P52 no younger P1 retirement age clears the bar', () => {
    const r = E.calcEarliestFIREMC(I, { n: 200, seed: 3 })
    const passing: number[] = []
    for (let a = BASE.p1Age + 1; a < r.age!; a++) if (rateAt(a, 200, 3) >= r.threshold) passing.push(a)
    expect(passing).toEqual([])
  })

  const ageOr = (a: number | null) => (a === null ? Infinity : a)

  it('P53 Monte Carlo search is monotone: more spending never gives an earlier age, more money never a later one', () => {
    const bySpend = [80_000, 100_000, 120_000].map((s) => ageOr(E.calcEarliestFIREMC(E.withDerivedTaxRates({ ...BASE, annualSpend: s }), { n: 200, seed: 5 }).age))
    for (let k = 1; k < bySpend.length; k++) expect(bySpend[k]).toBeGreaterThanOrEqual(bySpend[k - 1])
    const byBal = [100_000, 200_000, 400_000].map((b) => ageOr(E.calcEarliestFIREMC(E.withDerivedTaxRates({ ...BASE, p1Trad401kBalance: b }), { n: 200, seed: 5 }).age))
    for (let k = 1; k < byBal.length; k++) expect(byBal[k]).toBeLessThanOrEqual(byBal[k - 1])
  })

  it('P54 deterministic calcEarliestFIRE is monotone in spending and starting balance', () => {
    const bySpend = [60_000, 80_000, 100_000, 120_000, 140_000].map((s) => ageOr(E.calcEarliestFIRE(E.withDerivedTaxRates({ ...BASE, annualSpend: s }))))
    for (let k = 1; k < bySpend.length; k++) expect(bySpend[k]).toBeGreaterThanOrEqual(bySpend[k - 1])
    const byBal = [50_000, 200_000, 400_000, 800_000].map((b) => ageOr(E.calcEarliestFIRE(E.withDerivedTaxRates({ ...BASE, p1Trad401kBalance: b }))))
    for (let k = 1; k < byBal.length; k++) expect(byBal[k]).toBeLessThanOrEqual(byBal[k - 1])
  })
})

// ─────────────────────────────────────────────────────────────────────────────
// 6. Sensitivity / tornado
// ─────────────────────────────────────────────────────────────────────────────
describe('Sensitivity', () => {
  const I = E.withDerivedTaxRates(BASE)

  it('P60 each driver moves only its own inputs by the documented step', () => {
    const steps: Record<string, Partial<Record<keyof FireInputs, number>>> = {
      inflation: { inflation: 0.01 },
      return: { returnAccum: 0.01, returnRetire: 0.01 },
      volatility: { returnStdDev: 0.03 },
      spend: { annualSpend: 0.1 * BASE.annualSpend },
      salary: { p1Salary: 0.1 * BASE.p1Salary, p2Salary: 0.1 * BASE.p2Salary },
    }
    for (const [id, d] of Object.entries(steps)) {
      for (const [side, sgn] of [['down', -1], ['up', 1]] as const) {
        const m = applySensitivityDriver(I, id, side)
        for (const [k, v] of Object.entries(d)) {
          expect((m as unknown as Record<string, unknown>)[k], `${id} ${side} ${k}`).toBeCloseTo((I as unknown as Record<string, number>)[k] + sgn * v!, 9)
        }
        const changed = Object.keys(m).filter((k) => JSON.stringify((m as unknown as Record<string, unknown>)[k]) !== JSON.stringify((I as unknown as Record<string, unknown>)[k]))
        expect(changed.sort(), `${id} ${side}`).toEqual(Object.keys(d).sort())
      }
    }
  })

  it('P61 portfolio metric: baseline is the combined balance at the planned retirement row', () => {
    expect(E.sensitivityBaseline(I, 'portfolio')).toBeCloseTo(E.retirementRow(E.calcProjection(I), BASE.p1RetireAge).combined, 4)
  })

  it('P62 portfolio metric: each bar end equals re-running with that one driver moved; swing = |up − down|; sorted widest first', () => {
    const res = E.calcSensitivity(I, 'portfolio')
    expect(res.rows.length).toBeGreaterThan(3)
    for (const row of res.rows) {
      const down = E.sensitivityBaseline(E.withDerivedTaxRates(applySensitivityDriver(I, row.id, 'down')), 'portfolio')
      const up = E.sensitivityBaseline(E.withDerivedTaxRates(applySensitivityDriver(I, row.id, 'up')), 'portfolio')
      expect(row.down, row.id).toBeCloseTo(down!, 4)
      expect(row.up, row.id).toBeCloseTo(up!, 4)
      expect(row.swing).toBeCloseTo(Math.abs(row.up! - row.down!), 4)
    }
    for (let k = 1; k < res.rows.length; k++) expect(res.rows[k].swing).toBeLessThanOrEqual(res.rows[k - 1].swing)
    // Volatility and life expectancy cannot move a deterministic pre-retirement balance.
    expect(res.rows.find((r) => r.id === 'volatility')).toBeUndefined()
    expect(res.rows.find((r) => r.id === 'lifeExp')).toBeUndefined()
  })

  it('P63 success-rate metric: inflation and spend bars equal re-running the Monte Carlo baseline', () => {
    const base = E.sensitivityBaseline(I, 'successRate')
    for (const id of ['inflation', 'spend']) {
      const o = E.calcSensitivityDriver(I, 'successRate', id, base)
      expect(o.status).toBe('row')
      const down = E.sensitivityBaseline(E.withDerivedTaxRates(applySensitivityDriver(I, id, 'down')), 'successRate')
      const up = E.sensitivityBaseline(E.withDerivedTaxRates(applySensitivityDriver(I, id, 'up')), 'successRate')
      expect(o.row!.down).toBeCloseTo(down!, 9)
      expect(o.row!.up).toBeCloseTo(up!, 9)
    }
    // inflation up lowers success; spend up lowers success
    const inf = E.calcSensitivityDriver(I, 'successRate', 'inflation', base).row!
    expect(inf.up!).toBeLessThan(inf.down!)
  })
})

// ─────────────────────────────────────────────────────────────────────────────
// 7. Net worth: all assets minus all liabilities
// ─────────────────────────────────────────────────────────────────────────────
describe('Net worth', () => {
  const row0 = E.calcProjection(E.withDerivedTaxRates(BASE))[5]
  const make = (o: Partial<ProjectionRow>): ProjectionRow => ({ ...row0, ...o })

  // ProjectionRow.p1Total/p2Total are the invested accounts plus cash (the field doc); combined
  // is their sum. Each partner's debts roll up into totalDebt and vehicle loans into
  // totalVehicleDebt; homeEquity is already value less mortgage.
  it('P70 net worth = account totals (incl. cash) + home equity − personal debts − vehicle loans', () => {
    const r = make({ p1Total: 700_000, p2Total: 300_000, combined: 1_000_000, homeEquity: 300_000, totalDebt: 50_000, totalVehicleDebt: 20_000, p1InheritedIraBalance: 0, p2InheritedIraBalance: 0 })
    expect(E.calcNetWorth(r)).toBeCloseTo(1_230_000, 2)
  })

  it('P71 net worth counts an inherited IRA balance (an asset the household owns)', () => {
    const r = make({ p1Total: 700_000, p2Total: 300_000, combined: 1_000_000, homeEquity: 0, totalDebt: 0, totalVehicleDebt: 0, p1InheritedIraBalance: 40_000, p2InheritedIraBalance: 10_000 })
    expect(E.calcNetWorth(r)).toBeCloseTo(1_050_000, 2)
  })

  it('P72 net worth on real projection rows (no inherited IRA) equals the same identity, to rounding of the stored totals', () => {
    for (const r of E.calcProjection(E.withDerivedTaxRates({ ...BASE, p1DebtBalance: 20_000, p1DebtMonthlyPayment: 400, p1DebtRate: 0.08, v1LoanBalance: 15_000, v1MonthlyPayment: 350, v1LoanRate: 0.05 })).slice(0, 10)) {
      expect(Math.abs(E.calcNetWorth(r) - (r.combined + r.homeEquity - r.totalDebt - r.totalVehicleDebt))).toBeLessThanOrEqual(1.5)
    }
  })
})
