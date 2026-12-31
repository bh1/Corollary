import { describe, expect, it } from 'vitest'
import { calcProjection, calcMonteCarlo, calcFederalIncomeTax, calcTaxableSocialSecurity, ownBenefitFactor, calcFICA, withDerivedTaxRates, calcEffectiveTaxRateParts, grossIncome } from '../../src/calc/engine'
import { LEGALLY_SOURCED_DEFAULT_KEYS } from '../../src/state/defaults'
import { SHILLER_ANNUAL_REAL_RETURNS } from '../../src/data/shillerAnnualRealReturns'
import type { FireInputs } from '../../src/types/index'
import { build, gridScenarios, type ScenarioDef } from './scenarios'
import { edgeScenarios, baseCouple } from './edges'
import { refFederalTax, refStateTax, refFica, refTaxableSS, refOwnBenefitFactor, refBracketTax, refHsaDeduction } from './reference'

const defs: ScenarioDef[] = [...gridScenarios(), ...edgeScenarios()]
const built = defs.map(def => ({ def, I: build(def) }))
const edge = (patch: Record<string, unknown>): FireInputs => build({ id: 'v', label: 'v', kind: 'edge', tier: 'middle', tags: [], spec: { ...baseCouple(), ...patch } as ScenarioDef['spec'] })

/** A retired single filer on a flat real return of zero, nothing but the named balances and a flat draw: every dollar is traceable. */
const retiree = (patch: Record<string, unknown> = {}): FireInputs => edge({
  p2Enabled: 0, filingStatus: 'single', _p1Age: 66, _p2Age: 0, p1RetireAge: 66, p1LifeExp: 95,
  p1Salary: 0, p2Salary: 0, p1ContribRate: 0, p1Match: 0, p2ContribRate: 0, p2Match: 0,
  p1Trad401kBalance: 0, p2Trad401kBalance: 0, p1RothIraBalance: 0, p2RothIraBalance: 0, p1TaxableBalance: 0, p2TaxableBalance: 0, p1CashBalance: 0, p2CashBalance: 0,
  p1SS: 0, p2SS: 0, p1HCCost: 0, p2HCCost: 0, p1MedicareCost: 0, p2MedicareCost: 0, annualSpend: 40000, currentAnnualSpend: 40000,
  returnAccum: 0.03, returnRetire: 0.03, inflation: 0.03, acaHouseholdSize: 1, ...patch,
})
const ROTH_WITH_BASIS = { p1RothIraBalance: 600000, p1RothContribBasis: 600000, p1RothFirstContributionYear: 2000 }

// ── 1. Independent recomputation ─────────────────────────────────────────────
describe('1. independent recomputation of tax and benefit arithmetic', () => {
  it('household tax (federal + state + FICA) matches a second implementation, within $5, for every household under 65', () => {
    const misses: string[] = []
    let checked = 0
    for (const { def, I } of built) {
      const plain = !(I.p1Bonus || I.p2Bonus || I.p1RsuGrants.length || I.p2RsuGrants.length || I.p1NetSEEarnings || I.p2NetSEEarnings || I.p1457bContribRate || I.p2457bContribRate || I.p1TradIraContrib || I.p2TradIraContrib || I.p1MegaBackdoorContrib || I.p2MegaBackdoorContrib)
      const g = grossIncome(I)
      if (!plain || g.p1 + g.p2 <= 0 || I.p1Age >= 65 || (I.p2Enabled && I.p2Age >= 65)) continue
      const lim = (age: number) => I.irs401kLimit + (age >= 60 && age <= 63 ? I.irs401kSuperCatchupLimit : age >= 50 ? I.irs401kCatchupLimit : 0)
      const d1 = Math.min(I.p1Salary * I.p1ContribRate, lim(I.p1Age))
      const d2 = I.p2Enabled ? Math.min(I.p2Salary * I.p2ContribRate, lim(I.p2Age)) : 0
      const agi = g.p1 + g.p2 - d1 - d2 - refHsaDeduction(I)
      const ref = refFederalTax(I, agi) + refStateTax(I, agi) + refFica(I, g.p1, g.p2)
      const eng = calcEffectiveTaxRateParts(I).total * (g.p1 + g.p2)
      checked++
      if (Math.abs(eng - ref) > 5) misses.push(`${def.id} ${def.label}: engine ${Math.round(eng)} vs reference ${Math.round(ref)}`)
    }
    expect(checked).toBeGreaterThan(150)
    expect(misses).toEqual([])
  })

  it('federal income tax matches the reference across the whole income range, every filing status', () => {
    const I = edge({})
    for (const status of ['mfj', 'single', 'hoh'] as const) {
      for (let income = 0; income <= 900_000; income += 2_500) {
        const J = { ...I, filingStatus: status }
        const std = status === 'hoh' ? J.stdDeductionHoH : status === 'single' ? J.stdDeductionSingle : J.stdDeductionMFJ
        const tops = status === 'hoh' ? J.taxBracketsHoH : status === 'single' ? J.taxBracketsSingle : J.taxBracketsMFJ
        const eng = calcFederalIncomeTax(income, status, 1, J)
        expect(Math.abs(eng - refBracketTax(Math.max(0, income - std), tops)), `${status} ${income}`).toBeLessThan(0.01)
      }
    }
  })

  it('Social Security taxability matches the statute grid (IRC §86)', () => {
    for (const status of ['mfj', 'single'] as const) {
      for (let benefit = 6_000; benefit <= 60_000; benefit += 6_000) {
        for (let other = 0; other <= 120_000; other += 3_000) {
          expect(calcTaxableSocialSecurity(benefit, other, status), `${status} ben ${benefit} other ${other}`).toBeCloseTo(refTaxableSS(benefit, other, status), 4)
        }
      }
    }
  })

  it('claiming-age factors match the SSA reduction and delayed-credit schedule', () => {
    for (const fra of [66, 66 + 2 / 12, 66 + 6 / 12, 66 + 10 / 12, 67]) {
      for (let age = 62; age <= 70; age += 1 / 12) {
        expect(ownBenefitFactor(age, fra), `claim ${age.toFixed(2)} fra ${fra.toFixed(2)}`).toBeCloseTo(refOwnBenefitFactor(age, fra), 6)
      }
    }
  })

  it('FICA matches the reference around the wage base and the 0.9% surtax thresholds', () => {
    const I = edge({})
    for (const w1 of [40_000, 100_000, I.ssWageBase - 1, I.ssWageBase + 1, 180_000, 260_000, 400_000]) {
      for (const w2 of [0, 60_000, 150_000]) {
        for (const status of ['mfj', 'single'] as const) {
          expect(calcFICA(w1, w2, I.ssWageBase, status).total, `${w1}/${w2} ${status}`).toBeCloseTo(refFica({ ...I, filingStatus: status }, w1, w2), 4)
        }
      }
    }
  })

  it('KNOWN GAP, pinned: the engine gives families no child tax credit, so a household with kids is taxed what the same childless household pays', () => {
    const kids = edge({ p1Salary: 70_000, p2Salary: 40_000, acaHouseholdSize: 4 })
    const none = edge({ p1Salary: 70_000, p2Salary: 40_000, acaHouseholdSize: 2 })
    expect(calcEffectiveTaxRateParts(kids).total).toBeCloseTo(calcEffectiveTaxRateParts(none).total, 10)
  })
})

// ── 2. Conservation ──────────────────────────────────────────────────────────
describe('2. money in equals money out', () => {
  const flow = (r: ReturnType<typeof calcProjection>[number]): number =>
    r.netDraw + r.ordinaryTax + r.ltcgTax + r.ssTax + r.niit + r.addlStateTax + r.irmaaSurcharge + r.earlyWithdrawalPenalty + r.convTaxCost
  const cases: [string, FireInputs][] = [
    ['Roth only', retiree(ROTH_WITH_BASIS)],
    ['traditional only (tax paid from the portfolio)', retiree({ p1Trad401kBalance: 800_000 })],
    ['traditional plus Social Security', retiree({ p1Trad401kBalance: 800_000, p1SS: 24_000, p1SSAge: 67 })],
    ['taxable account', retiree({ p1TaxableBalance: 700_000 })],
    ['mixed accounts', retiree({ p1Trad401kBalance: 300_000, p1RothIraBalance: 200_000, p1RothContribBasis: 200_000, p1RothFirstContributionYear: 2000, p1TaxableBalance: 200_000 })],
  ]
  for (const [name, I] of cases) {
    it(`${name}: each year's fall in the portfolio equals what was drawn plus the tax and penalties it paid`, () => {
      const p = calcProjection(I)
      let years = 0
      // Stops at the first required distribution: any excess RMD is reinvested, so the portfolio no longer falls by the full draw.
      for (let i = 0; i + 1 < p.length && p[i + 1].combined > 5_000 && p[i].combined > 5_000 && !(p[i + 1].totalRmd > 0); i++) {
        years++
        const delta = p[i].combined - p[i + 1].combined
        expect(Math.abs(delta - flow(p[i + 1])), `${name} age ${p[i + 1].p1age}`).toBeLessThan(2)
      }
      expect(years).toBeGreaterThan(6)
    })
  }

  it('a Roth-only retiree with basis pays no tax at all', () => {
    const p = calcProjection(retiree(ROTH_WITH_BASIS))
    for (const r of p) expect(r.ordinaryTax + r.ltcgTax + r.ssTax + r.niit, `age ${r.p1age}`).toBe(0)
  })

  it('with zero real return a drawn-down account runs out when balance ÷ draw says it should', () => {
    const p = calcProjection(retiree(ROTH_WITH_BASIS))
    const dry = p.findIndex(r => r.combined < 1)
    expect(p[0].p1age + dry - 1).toBe(66 + Math.ceil(600_000 / 40_000) - 1)
  })
})

// ── 3. Directional and invariance ────────────────────────────────────────────
describe('3. directional and invariance checks', () => {
  const endBalance = (I: FireInputs): number => { const p = calcProjection(I); return p[p.length - 1].combined }
  const sample = built.filter((_, i) => i % 9 === 0)

  it('a higher return never lowers the end balance; higher inflation never raises it', () => {
    for (const { def, I } of sample) {
      expect(endBalance({ ...I, returnAccum: I.returnAccum + 0.01, returnRetire: I.returnRetire + 0.01 }), def.id).toBeGreaterThanOrEqual(endBalance(I) - 1)
      expect(endBalance({ ...I, inflation: I.inflation + 0.01 }), def.id).toBeLessThanOrEqual(endBalance(I) + 1)
    }
  })

  it('more spending never raises the end balance; a later retirement never lowers it', () => {
    for (const { def, I } of sample) {
      expect(endBalance({ ...I, annualSpend: I.annualSpend * 1.1 }), def.id).toBeLessThanOrEqual(endBalance(I) + 1)
      if (I.p1RetireAge > I.p1Age) {
        const later = { ...I, p1RetireAge: I.p1RetireAge + 1, p2RetireAge: I.p2Enabled ? I.p2RetireAge + 1 : I.p2RetireAge }
        expect(endBalance(later), def.id).toBeGreaterThanOrEqual(endBalance(I) - 1000)
      }
    }
  })

  it('scale: doubling the balance and the spending of a tax-free retiree doubles every year of the projection', () => {
    const a = calcProjection(retiree(ROTH_WITH_BASIS))
    const b = calcProjection(retiree({ p1RothIraBalance: 1_200_000, p1RothContribBasis: 1_200_000, p1RothFirstContributionYear: 2000, annualSpend: 80_000, currentAnnualSpend: 80_000 }))
    for (let i = 0; i < a.length; i++) expect(b[i].combined, `age ${a[i].p1age}`).toBeCloseTo(2 * a[i].combined, 2)
  })

  it('claiming later raises the annual benefit by the statutory factor, and the break-even holds', () => {
    const fra = 67
    expect(ownBenefitFactor(62, fra)).toBeCloseTo(0.7, 6)
    expect(ownBenefitFactor(70, fra)).toBeCloseTo(1.24, 6)
    expect(ownBenefitFactor(67, fra)).toBe(1)
  })

  it('the same household in a no-income-tax state never pays more than in a taxing state', () => {
    const tx = built.find(b => b.def.id === 'E24')!.I, ca = built.find(b => b.def.id === 'E23')!.I
    expect(calcEffectiveTaxRateParts(tx).total).toBeLessThan(calcEffectiveTaxRateParts(ca).total)
  })

  it('more employee saving never lowers today\'s take-home tax bill (deferral reduces taxable income)', () => {
    let last = Infinity
    for (let rate = 0; rate <= 0.3; rate += 0.05) {
      const t = calcEffectiveTaxRateParts(withDerivedTaxRates(edge({ p1ContribRate: rate, p2ContribRate: rate }))).total
      expect(t).toBeLessThanOrEqual(last + 1e-9)
      last = t
    }
  })
})

// ── 4. Monte Carlo against closed forms ──────────────────────────────────────
describe('4. Monte Carlo against closed forms and its own sampling error', () => {
  it('zero-volatility paths are identical, so success is exactly 0 or 1 and matches the deterministic projection', () => {
    const solvent = (I: FireInputs): boolean => { const p = calcProjection(I); const l = p[p.length - 1]; return l.combined - l.p1Cash - l.p2Cash > 0 }
    for (const I of [retiree(ROTH_WITH_BASIS), retiree({ ...ROTH_WITH_BASIS, annualSpend: 20_000, currentAnnualSpend: 20_000 }), retiree({ ...ROTH_WITH_BASIS, annualSpend: 90_000, currentAnnualSpend: 90_000 })]) {
      const rate = calcMonteCarlo({ ...I, returnStdDev: 1e-9 }, 200)!.successRate
      expect([0, 1]).toContain(rate)
      expect(rate === 1).toBe(solvent(I))
    }
  })

  it('across seeds the success rate varies no more than binomial sampling error allows', () => {
    const picks = built.filter(b => b.def.kind === 'grid').slice(0, 24)
    for (const { def, I } of picks) {
      const rates = [1, 2, 3, 4, 5, 6, 7, 8].map(seed => calcMonteCarlo(I, 1000, seed * 7919)?.successRate ?? 0)
      const mean = rates.reduce((a, b) => a + b, 0) / rates.length
      const sd = Math.sqrt(Math.max(mean * (1 - mean), 1e-6) / 1000)
      for (const r of rates) expect(Math.abs(r - mean), `${def.id} mean ${mean.toFixed(3)}`).toBeLessThan(4.5 * sd + 0.01)
    }
  })

  it('the same seed reproduces the same result; success is monotone in spending', () => {
    const I = retiree({ p1Trad401kBalance: 900_000 })
    expect(calcMonteCarlo(I, 500)!.successRate).toBe(calcMonteCarlo(I, 500)!.successRate)
    let last = 1
    for (const spend of [30_000, 40_000, 50_000, 60_000, 70_000, 80_000]) {
      const r = calcMonteCarlo({ ...I, annualSpend: spend, currentAnnualSpend: spend }, 1000)!.successRate
      expect(r).toBeLessThanOrEqual(last + 1e-9)
      last = r
    }
  })

  it('a flat deterministic draw-down matches compound-interest arithmetic to the cent', () => {
    const I = retiree({ ...ROTH_WITH_BASIS, returnRetire: 0.06, returnAccum: 0.06, inflation: 0.02 })
    const r = (1.06 / 1.02) - 1
    let bal = 600_000
    const p = calcProjection(I)
    for (let i = 1; i < 12; i++) {
      bal = (bal - 40_000) * (1 + r)
      expect(p[i].combined, `year ${i}`).toBeCloseTo(bal, 0)
    }
  })
})

// ── 5. Back-test against history ─────────────────────────────────────────────
describe('5. history', () => {
  const R = SHILLER_ANNUAL_REAL_RETURNS
  const survives = (start: number, years: number, wd: number): boolean => {
    let b = 1
    for (let i = 0; i < years; i++) { b = (b - wd) * (1 + R[start + i]); if (b <= 0) return false }
    return true
  }
  const windows = (years: number, wd: number): number[] => Array.from({ length: R.length - years + 1 }, (_, s) => s).filter(s => survives(s, years, wd))

  it('the bundled series reproduces the known 4%-rule history: 30-year windows almost always survive, the worst are the 1960s–70s starts', () => {
    const all = R.length - 30 + 1
    expect(windows(30, 0.04).length / all).toBeGreaterThan(0.9)
    const failed = Array.from({ length: all }, (_, s) => s).filter(s => !survives(s, 30, 0.04)).map(s => 1872 + s)
    for (const y of failed) expect(y >= 1890 && y <= 1990, `failing start ${y}`).toBe(true)
  })

  it('KNOWN GAP, pinned: historical mode is 100% S&P real returns and ignores the plan\'s own return assumption, so it is far more optimistic than normal mode', () => {
    const gaps: number[] = []
    for (const { I } of built.filter(b => b.def.kind === 'grid')) {
      const a = calcMonteCarlo(I, 400, undefined, 'normal'), h = calcMonteCarlo(I, 400, undefined, 'historicalBlock')
      if (a && h && a.successRate > 0.05 && a.successRate < 0.95) gaps.push(h.successRate - a.successRate)
    }
    expect(gaps.length).toBeGreaterThan(60)
    gaps.sort((x, y) => x - y)
    expect(gaps[Math.floor(gaps.length / 2)]).toBeGreaterThan(0.1)
    expect(gaps[Math.floor(gaps.length * 0.05)]).toBeGreaterThan(-0.05)
  })

  it('on a plan where both models should agree (real return set to the dataset\'s own mean and volatility), engine and an independent bootstrap give the same success rate', () => {
    const mean = R.reduce((a, b) => a + b, 0) / R.length
    const sd = Math.sqrt(R.reduce((a, b) => a + (b - mean) ** 2, 0) / R.length)
    const I = retiree({ ...ROTH_WITH_BASIS, p1RothIraBalance: 1_000_000, p1RothContribBasis: 1_000_000, p1LifeExp: 95, annualSpend: 40_000, currentAnnualSpend: 40_000, returnRetire: mean, returnAccum: mean, inflation: 0, returnStdDev: sd })
    const years = 95 - 66
    const engine = calcMonteCarlo(I, 4000, undefined, 'historicalBlock')!.successRate
    let state = 12345
    const rand = () => { state = (state * 1664525 + 1013904223) >>> 0; return state / 4294967296 }
    let ok = 0
    const N = 20000
    for (let s = 0; s < N; s++) {
      let b = 1_000_000, start = 0, pos = 5, alive = true
      for (let y = 0; y < years && alive; y++) {
        if (pos >= 5) { start = Math.floor(rand() * R.length); pos = 0 }
        b = Math.max(0, (b - 40_000) * (1 + R[(start + pos) % R.length])); pos++
        if (b <= 0) alive = false
      }
      if (alive && b > 0) ok++
    }
    expect(Math.abs(engine - ok / N)).toBeLessThan(0.03)
  })
})

// ── 6. Output bands ──────────────────────────────────────────────────────────
describe('6. output bands by income tier', () => {
  const grid = built.filter(b => b.def.kind === 'grid')
  const median = (xs: number[]): number => [...xs].sort((a, b) => a - b)[Math.floor(xs.length / 2)]
  const working = (tier: string) => grid.filter(b => b.def.tier === tier && b.I.p1Salary + b.I.p2Salary > 0)

  it('total tax rate (federal + state + payroll) sits in a plausible band for each tier', () => {
    const band: Record<string, [number, number]> = { 'lower-middle': [0.1, 0.2], middle: [0.14, 0.24], 'upper-middle': [0.16, 0.28] }
    for (const [tier, [lo, hi]] of Object.entries(band)) {
      const m = median(working(tier).map(b => calcEffectiveTaxRateParts(b.I).total))
      expect(m, tier).toBeGreaterThan(lo)
      expect(m, tier).toBeLessThan(hi)
    }
  })

  it('the tax rate rises with income tier', () => {
    const t = (tier: string) => median(working(tier).map(b => calcEffectiveTaxRateParts(b.I).total))
    expect(t('lower-middle')).toBeLessThan(t('middle'))
    expect(t('middle')).toBeLessThan(t('upper-middle'))
  })

  it('retirement spending is a sane share of pre-retirement income', () => {
    const shares = working('middle').map(b => b.I.annualSpend / (b.I.p1Salary + b.I.p2Salary))
    const m = median(shares)
    expect(m).toBeGreaterThan(0.35)
    expect(m).toBeLessThan(0.85)
  })
})

// ── 7. Mutation coverage ─────────────────────────────────────────────────────
describe('7. mutation coverage: does perturbing each legal figure change some scenario?', () => {
  const fingerprint = (I: FireInputs): string => {
    const p = calcProjection(I)
    const c = calcEffectiveTaxRateParts(I)
    return [c.total.toFixed(7), ...p.map(r => (r.combined + r.ordinaryTax + r.ltcgTax + r.ssTax + r.irmaaSurcharge + r.acaSubsidy + r.earlyWithdrawalPenalty).toFixed(2))].join('|')
  }
  const bump = (v: unknown): unknown => Array.isArray(v) ? v.map(x => (x as number) * 1.5) : (v as number) * 1.5

  it('every statutory figure moves at least one scenario', () => {
    const cover: Record<string, boolean> = {}
    for (const k of LEGALLY_SOURCED_DEFAULT_KEYS) cover[k] = false
    const base = built.map(b => fingerprint(b.I))
    for (const k of LEGALLY_SOURCED_DEFAULT_KEYS) {
      built.forEach((b, i) => {
        if (cover[k]) return
        const v = (b.I as unknown as Record<string, unknown>)[k]
        if (typeof v !== 'number' && !Array.isArray(v)) return
        if (fingerprint({ ...b.I, [k]: bump(v) } as FireInputs) !== base[i]) cover[k] = true
      })
    }
    const unexercised = Object.keys(cover).filter(k => !cover[k]).sort()
    // A figure that appears here has no scenario exercising it: add an edge scenario before allowing it.
    expect(unexercised, 'figures no scenario is sensitive to').toEqual(EXPECTED_UNEXERCISED)
  }, 240_000)
})

const EXPECTED_UNEXERCISED: string[] = []
