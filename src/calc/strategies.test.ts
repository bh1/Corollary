import { describe, expect, it } from 'vitest'
import { BASE } from './__fixtures__/baseInputs'
import { calcProjection } from './engine'
import {
  afterTaxWealth, bracketCeiling, columnLeader, dollarMargin, drawOrderVariants, rothStrategyVariants, strategyGuard, strategyOutcome, strategyVerdict, wealthLeader,
  type ScoredStrategy, type StrategyOutcome,
} from './strategies'
import { summarizeProjection } from '../tabs/Compare'
import type { FireInputs, ProjectionRow } from '../types'

const PLAN: FireInputs = {
  ...BASE,
  filingStatus: 'mfj', p2Enabled: 1, p1Age: 50, p2Age: 40, currentYear: 2026,
  taxBracketsMFJ: [25_000, 100_000, 200_000, 400_000, 500_000, 750_000],
  taxBracketsSingle: [12_500, 50_000, 100_000, 200_000, 250_000, 600_000],
  stdDeductionMFJ: 30_000, stdDeductionSingle: 15_000, stdDeductionAgedAddlMFJ: 1_650, stdDeductionAgedAddlSingle: 2_000,
  p1Trad401kBalance: 800_000, p2Trad401kBalance: 0, p1TradIraBalance: 0, p2TradIraBalance: 0,
  p1RothConvertOn: 1 as const, p1RothConvertStartAge: 56, p1RothConvertEndAge: 64, p1RothConvertAmt: 30_000, rothConvertFillTarget: 0,
  benchmarkPremium: 0,
}

const P2_CONVERTS = { p1RothConvertOn: 0 as const, p2RothConvertOn: 1 as const, p2RothConvertStartAge: 56, p2RothConvertEndAge: 64, p2RothConvertAmt: 30_000 }

describe('bracketCeiling', () => {
  it('is the top of the bracket plus the standard deduction when nobody is 65 at the start', () => {
    // p1 starts converting at 56, p2 is ten years younger: 12% top 100,000 + 30,000
    expect(bracketCeiling(PLAN, 12)).toBe(130_000)
    expect(bracketCeiling(PLAN, 22)).toBe(230_000)
    expect(bracketCeiling(PLAN, 24)).toBe(430_000)
  })

  it('adds the extra deduction for each spouse who is 65 when the window opens', () => {
    // p1 is 50 now and starts at 66 (16 years on): p1 is 66, p2 is 56 -> one 1,650 addition
    expect(bracketCeiling({ ...PLAN, p1RothConvertOn: 1 as const, p1RothConvertStartAge: 66, p1RothConvertEndAge: 72 }, 12)).toBe(131_650)
    // p2 is the owner and starts at 66: p2 is 66, p1 is 76 -> two additions
    expect(bracketCeiling({ ...PLAN, p1RothConvertOn: 0 as const, p2RothConvertOn: 1 as const, p2RothConvertStartAge: 66, p2RothConvertEndAge: 72 }, 12)).toBe(133_300)
  })

  it('uses the single schedule for a single filer', () => {
    const single = { ...PLAN, filingStatus: 'single' as const, p2Enabled: 0 as const }
    expect(bracketCeiling(single, 12)).toBe(65_000)
    expect(bracketCeiling({ ...single, p1RothConvertOn: 1 as const, p1RothConvertStartAge: 66, p1RothConvertEndAge: 70 }, 12)).toBe(67_000)
  })

  it('is zero when the schedule has no such bracket', () => {
    expect(bracketCeiling({ ...PLAN, taxBracketsMFJ: [25_000] as unknown as FireInputs['taxBracketsMFJ'] }, 22)).toBe(0)
  })
})

describe('strategyGuard', () => {
  it('needs a window that closes after it opens, and pre-tax money in the owner\'s accounts', () => {
    expect(strategyGuard(PLAN)).toBeNull()
    expect(strategyGuard({ ...PLAN, p1RothConvertEndAge: 56 })).toBe('noWindow')
    expect(strategyGuard({ ...PLAN, p1RothConvertOn: 1 as const, p1RothConvertStartAge: 0, p1RothConvertEndAge: 0 })).toBe('noWindow')
    expect(strategyGuard({ ...PLAN, p1Trad401kBalance: 0 })).toBe('noPretax')
    expect(strategyGuard({ ...PLAN, ...P2_CONVERTS })).toBe('noPretax')
    expect(strategyGuard({ ...PLAN, ...P2_CONVERTS, p2Trad401kBalance: 10_000 })).toBeNull()
  })

  it('does not count IRA money, which the ladder never converts', () => {
    const iraOnly = { ...PLAN, p1Trad401kBalance: 0, p1ContribRate: 0, p1Match: 0, p1TradIraBalance: 500_000 }
    expect(calcProjection(iraOnly).every(r => r.rothConvAmt === 0)).toBe(true)
    expect(strategyGuard(iraOnly)).toBe('noPretax')
  })
})

describe('rothStrategyVariants', () => {
  it('starts with the plan itself, then the baseline and the three brackets', () => {
    const v = rothStrategyVariants(PLAN)
    expect(v.map(x => x.id)).toEqual(['current', 'none', 'bracket12', 'bracket22', 'bracket24', 'irmaa'])
    expect(v[0]!.inputs).toBe(PLAN)
    expect(v[0]!.label).toBe('Fixed $30,000 / yr')
  })

  it('changes only the two conversion inputs, and keeps the plan\'s own window', () => {
    for (const x of rothStrategyVariants(PLAN)) {
      expect(x.inputs).toEqual({ ...PLAN, ...x.set })
      expect(Object.keys(x.set).every(k => ['rothMode', 'p1RothConvertOn', 'p2RothConvertOn', 'p1RothConvertAmt', 'p2RothConvertAmt', 'rothConvertFillTarget', 'rothConvertIrmaaCap'].includes(k))).toBe(true)
      expect(x.inputs.p1RothConvertStartAge).toBe(PLAN.p1RothConvertStartAge)
      expect(x.inputs.p1RothConvertEndAge).toBe(PLAN.p1RothConvertEndAge)
    }
    const fill = rothStrategyVariants(PLAN).find(x => x.id === 'bracket22')!
    expect(fill.set).toEqual({ rothMode: 'fill' as const, rothConvertFillTarget: 230_000, rothConvertIrmaaCap: 0 })
    expect(fill.detail).toBe('ordinary income up to $230,000')
  })

  it('says a fill strategy stops at the ACA cliff only while a benchmark premium is on file, and has no strategy of its own for it', () => {
    const without = rothStrategyVariants(PLAN)
    const withAca = rothStrategyVariants({ ...PLAN, benchmarkPremium: 20_000 })
    expect(withAca.map(x => x.id)).toEqual(without.map(x => x.id))
    expect(without.find(x => x.id === 'bracket22')!.detail).toBe('ordinary income up to $230,000')
    expect(withAca.find(x => x.id === 'bracket22')!.detail).toBe('ordinary income up to $230,000, never past the ACA cliff')
  })

  it('names a fill target the way it was set, and drops the duplicate baseline when the plan converts nothing', () => {
    const fill = rothStrategyVariants({ ...PLAN, p1RothConvertAmt: 0, rothMode: 'fill' as const, rothConvertFillTarget: 90_000 })
    expect(fill[0]!.label).toBe('Fill to $90,000 of income')
    expect(fill.map(x => x.id)).toContain('none')
    const none = rothStrategyVariants({ ...PLAN, p1RothConvertAmt: 0, rothConvertFillTarget: 0 })
    expect(none[0]!.label).toBe('No conversions')
    expect(none.map(x => x.id)).toEqual(['current', 'bracket12', 'bracket22', 'bracket24', 'irmaa'])
  })

  it('adds the 24% bracket under the first IRMAA tier only when the window reaches an age that sets a premium', () => {
    const irmaa = rothStrategyVariants(PLAN).find(x => x.id === 'irmaa')!
    expect(irmaa.set).toEqual({ rothMode: 'fill' as const, rothConvertFillTarget: 430_000, rothConvertIrmaaCap: 1 })
    expect(irmaa.label).toBe('Fill the 24% bracket, under the first IRMAA tier')
    // p1 is 50 now, so a window ending before 62 stops at 61 and never reaches 63
    expect(rothStrategyVariants({ ...PLAN, p1RothConvertOn: 1 as const, p1RothConvertStartAge: 56, p1RothConvertEndAge: 60 }).some(x => x.id === 'irmaa')).toBe(false)
    // converting from the owner p2's age: p2 is 40, so ages 56-64 for p2 end with p1 at 74
    expect(rothStrategyVariants({ ...PLAN, ...P2_CONVERTS, p2Trad401kBalance: 100_000 }).some(x => x.id === 'irmaa')).toBe(true)
  })

  it('names a plan already running the cap, and keeps the uncapped 24% row beside it', () => {
    const v = rothStrategyVariants({ ...PLAN, p1RothConvertAmt: 0, rothMode: 'fill' as const, rothConvertFillTarget: 430_000, rothConvertIrmaaCap: 1 })
    expect(v[0]!.label).toBe('Fill to $430,000 of income, under the first IRMAA tier')
    expect(v.map(x => x.id)).toEqual(['current', 'none', 'bracket12', 'bracket22', 'bracket24'])
  })

  it('does not list a bracket the plan already fills a second time', () => {
    const v = rothStrategyVariants({ ...PLAN, p1RothConvertAmt: 0, rothMode: 'fill' as const, rothConvertFillTarget: 230_000 })
    expect(v.map(x => x.id)).toEqual(['current', 'none', 'bracket12', 'bracket24', 'irmaa'])
  })

  it('is empty when there is nothing to compare', () => {
    expect(rothStrategyVariants({ ...PLAN, p1Trad401kBalance: 0 })).toEqual([])
    expect(rothStrategyVariants({ ...PLAN, p1RothConvertEndAge: 0 })).toEqual([])
  })
})

const row = (over: Partial<ProjectionRow>): ProjectionRow => ({
  rothConvAmt: 0, ordinaryTax: 0, ltcgTax: 0, ssTax: 0, niit: 0, convTaxCost: 0, addlStateTax: 0, totalHC: 0, combined: 0, p1age: 0,
  p1k401: 0, p1TradIra: 0, p1457b: 0, p1Solo401k: 0, p1SepIra: 0, p1SimpleIra: 0,
  p2k401: 0, p2TradIra: 0, p2457b: 0, p2Solo401k: 0, p2SepIra: 0, p2SimpleIra: 0,
  ...over,
} as ProjectionRow)

describe('strategyOutcome', () => {
  it('sums conversions, withdrawal-phase taxes and healthcare, and reads what is left from the last row', () => {
    const o = strategyOutcome([
      row({ rothConvAmt: 100, ordinaryTax: 10, ltcgTax: 5, ssTax: 1, niit: 2, convTaxCost: 20, addlStateTax: 3, totalHC: 7, earlyWithdrawalPenalty: 8, combined: 5_000, p1age: 70 }),
      row({ rothConvAmt: 50, ordinaryTax: 4, convTaxCost: 6, totalHC: 3, earlyWithdrawalPenalty: 2, combined: 1_000, p1age: 95, p1k401: 300, p2TradIra: 200, p1457b: 40 }),
    ])
    expect(o.converted).toBe(150)
    expect(o.lifetimeTaxes).toBe(10 + 5 + 1 + 2 + 20 + 3 + 4 + 6)
    expect(o.lifetimeHealthcare).toBe(10)
    expect(o.penalties).toBe(10)
    expect(o.pretaxLeft).toBe(540)
    expect(o.endingBalance).toBe(1_000)
    expect(o.endAge).toBe(95)
  })

  it('agrees with the Compare tab on lifetime taxes and healthcare for a real projection', () => {
    const proj = calcProjection(PLAN)
    const o = strategyOutcome(proj)
    const s = summarizeProjection(PLAN)
    expect(o.lifetimeTaxes).toBeCloseTo(s.lifetimeTaxes, 6)
    expect(o.lifetimeHealthcare).toBeCloseTo(s.lifetimeHealthcare, 6)
  })

  it('is all zeros for an empty projection', () => {
    expect(strategyOutcome([])).toEqual({ converted: 0, lifetimeTaxes: 0, lifetimeHealthcare: 0, penalties: 0, pretaxLeft: 0, endingBalance: 0, endAge: 0 })
  })
})

describe('afterTaxWealth', () => {
  it('takes the heirs\' rate off the pre-tax money only', () => {
    expect(afterTaxWealth({ endingBalance: 1_000, pretaxLeft: 400 }, 0.25)).toBe(900)
    expect(afterTaxWealth({ endingBalance: 1_000, pretaxLeft: 400 }, 0)).toBe(1_000)
    expect(afterTaxWealth({ endingBalance: 1_000, pretaxLeft: 400 }, -0.5)).toBe(1_000)
  })
})

const outcome = (endingBalance: number, pretaxLeft: number, healthcare = 100_000): StrategyOutcome =>
  ({ converted: 0, lifetimeTaxes: 0, lifetimeHealthcare: healthcare, penalties: 0, pretaxLeft, endingBalance, endAge: 95 })
const scored = (id: ScoredStrategy['id'], label: string, endingBalance: number, pretaxLeft: number, success: number | null, healthcare?: number): ScoredStrategy =>
  ({ id, label, outcome: outcome(endingBalance, pretaxLeft, healthcare), success })

describe('columnLeader', () => {
  const m = (b: number) => dollarMargin(b)
  it('picks the lowest or highest value only when it clearly leads', () => {
    expect(columnLeader([400_000, 380_000, 420_000], 'lower', m)).toBe(1)
    expect(columnLeader([400_000, 600_000, 420_000], 'higher', m)).toBe(1)
    expect(columnLeader([400_000, 398_000], 'lower', m)).toBeNull()
  })

  it('skips values still pending and needs two to compare', () => {
    expect(columnLeader([0.86, null, 0.9], 'higher', b => 0.02 * (b > 0 ? 1 : 1))).toBe(2)
    expect(columnLeader([0.86, null, null], 'higher', () => 0.02)).toBeNull()
    expect(columnLeader([], 'higher', () => 0)).toBeNull()
  })
})

describe('wealthLeader', () => {
  it('names the richest strategy, and nobody when the top two are within the margin', () => {
    const a = scored('current', 'Your plan', 3_000_000, 1_000_000, 0.8)
    const b = scored('bracket22', 'Fill the 22% bracket', 3_100_000, 500_000, 0.8)
    expect(wealthLeader([a, b], 0.22)).toBe('bracket22')
    const tie = scored('bracket12', 'Fill the 12% bracket', 3_005_000, 1_000_000, 0.8)
    expect(wealthLeader([a, tie], 0.22)).toBeNull()
    expect(wealthLeader([], 0.22)).toBeNull()
  })

  it('moves with the heirs\' rate', () => {
    const heavy = scored('current', 'Your plan', 3_000_000, 2_000_000, 0.8)
    const light = scored('bracket24', 'Fill the 24% bracket', 2_700_000, 200_000, 0.8)
    expect(wealthLeader([heavy, light], 0.1)).toBe('current')
    expect(wealthLeader([heavy, light], 0.4)).toBe('bracket24')
  })
})

describe('strategyVerdict', () => {
  const current = scored('current', 'Fixed $30,000 / yr', 3_000_000, 1_900_000, 0.86)
  const none = scored('none', 'No conversions', 2_900_000, 2_300_000, 0.85)
  const leader = scored('bracket22', 'Fill the 22% bracket', 3_100_000, 1_200_000, 0.88, 113_000)

  it('waits for every success rate', () => {
    expect(strategyVerdict([current, none, { ...leader, success: null }], 0.22)).toBeNull()
  })

  it('names a clear leader with its gain over the plan and its healthcare cost', () => {
    // after tax at 22%: plan 3.0M - 418K = 2.582M; leader 3.1M - 264K = 2.836M -> +$254K
    const text = strategyVerdict([current, none, leader], 0.22)!
    expect(text).toContain('Fill the 22% bracket ends with the most after-tax wealth ($2.84M, +$254,000 over your plan)')
    expect(text).toContain('healthcare up $13,000')
  })

  it('says nothing when the plan itself leads, the lead is a tie, or success drops', () => {
    expect(strategyVerdict([scored('current', 'Plan', 3_200_000, 0, 0.9), none, leader], 0.22)).toBeNull()
    expect(strategyVerdict([current, none, scored('bracket12', 'x', 3_001_000, 1_900_000, 0.9)], 0.22)).toBeNull()
    expect(strategyVerdict([current, none, { ...leader, success: 0.80 }], 0.22)).toBeNull()
  })

  it('says nothing when the baseline is nearly as good', () => {
    expect(strategyVerdict([current, scored('none', 'No conversions', 3_090_000, 1_200_000, 0.88), leader], 0.22)).toBeNull()
  })

  it('adds the heirs\' rate sensitivity when another strategy leads at 12% or 32%', () => {
    const lowTax = scored('bracket24', 'Fill the 24% bracket', 2_800_000, 100_000, 0.88)
    const high = scored('bracket22', 'Fill the 22% bracket', 3_100_000, 1_200_000, 0.88)
    const text = strategyVerdict([current, none, lowTax, high], 0.22)
    expect(text).toContain("At a 32% heirs' rate, fill the 24% bracket leads instead.")
  })
})

describe('strategies end to end on a real projection', () => {
  const plan: FireInputs = { ...PLAN, p1RetireAge: 56, p2RetireAge: 46, p1RothConvertAmt: 0 }

  it('converts more as the bracket gets taller, and the baseline converts nothing', () => {
    const totals = Object.fromEntries(rothStrategyVariants(plan).map(v => [v.id, strategyOutcome(calcProjection(v.inputs)).converted]))
    expect(totals.none ?? totals.current).toBe(0)
    expect(totals.bracket12!).toBeGreaterThan(0)
    expect(totals.bracket22!).toBeGreaterThan(totals.bracket12!)
    expect(totals.bracket24!).toBeGreaterThanOrEqual(totals.bracket22!)
  })

  it('leaves the plan\'s own row identical to the live projection', () => {
    const current = rothStrategyVariants(plan)[0]!
    expect(calcProjection(current.inputs)).toEqual(calcProjection(plan))
  })
})

describe('drawOrderVariants', () => {
  it('lists the plan, the standard order and pre-tax first, each setting both order inputs', () => {
    const v = drawOrderVariants({ ...PLAN, acaTaxFreeFirst: 0, retirementPretaxFirst: 0 })
    expect(v.map(x => x.id)).toEqual(['current', 'pretaxFirst'])
    expect(v[0]!.label).toBe('Standard order (taxable first)')
    expect(v[1]!.set).toEqual({ acaTaxFreeFirst: 0, retirementPretaxFirst: 1 })
    expect(v[1]!.inputs).toEqual({ ...PLAN, acaTaxFreeFirst: 0, retirementPretaxFirst: 1 })
  })

  it('adds the two ACA-year orders only while a benchmark premium is on file', () => {
    expect(drawOrderVariants({ ...PLAN, benchmarkPremium: 0 }).some(x => x.id === 'acaRoth')).toBe(false)
    const v = drawOrderVariants({ ...PLAN, benchmarkPremium: 20_000 })
    expect(v.map(x => x.id)).toEqual(['current', 'acaRoth', 'acaTaxable', 'pretaxFirst'])
    expect(v.find(x => x.id === 'acaTaxable')!.set).toEqual({ acaTaxFreeFirst: 2, retirementPretaxFirst: 0 })
  })

  it('names the plan\'s own order, drops the matching candidate, and lets standard clear the other settings', () => {
    const pretax = drawOrderVariants({ ...PLAN, retirementPretaxFirst: 1 })
    expect(pretax[0]!.label).toBe('Pre-tax accounts first')
    expect(pretax.map(x => x.id)).toEqual(['current', 'standard'])
    const aca = drawOrderVariants({ ...PLAN, benchmarkPremium: 20_000, acaTaxFreeFirst: 1, retirementPretaxFirst: 1 })
    expect(aca[0]!.label).toBe('ACA years: Roth first; otherwise pre-tax first')
    expect(aca.find(x => x.id === 'standard')!.set).toEqual({ acaTaxFreeFirst: 0, retirementPretaxFirst: 0 })
  })

  it('changes the projection only through the two order inputs', () => {
    for (const x of drawOrderVariants({ ...PLAN, benchmarkPremium: 20_000 })) {
      expect(Object.keys(x.set).every(k => k === 'acaTaxFreeFirst' || k === 'retirementPretaxFirst')).toBe(true)
      expect(x.inputs).toEqual({ ...PLAN, benchmarkPremium: 20_000, ...x.set })
    }
  })

  it('pre-tax first changes the lifetime tax of a real projection', () => {
    const retired: FireInputs = { ...PLAN, p1RetireAge: 56, p2RetireAge: 46, p1Age: 62, p2Age: 60, p1BirthYear: 1964, p2BirthYear: 1966, p1RothConvertAmt: 0, p1TaxableBalance: 600_000, p1RothIraBalance: 400_000, annualSpend: 90_000 }
    const std = strategyOutcome(calcProjection(retired))
    const pre = strategyOutcome(calcProjection({ ...retired, retirementPretaxFirst: 1 }))
    expect(pre.lifetimeTaxes).not.toBeCloseTo(std.lifetimeTaxes, 0)
  })
})
