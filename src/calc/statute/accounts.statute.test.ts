// Independent statute oracle: retirement & tax-advantaged accounts, tax year 2026.
// Every expected value below is derived from the primary legal source quoted in the comment
// above each test, not from the engine. A failing test is a candidate finding, not a test to fix.
import { describe, it, expect } from 'vitest'
import {
  RMD_TABLE, rmdDivisor, rmdStartAge, singleLifeExpectancy,
  calcSEPPAmortization, calcSEPPRMD, eff401kLimit,
  traditionalIraRoom, tradIraContributionSplit, applyTradIraConversion, tradIraDeductionRoom,
  iraEarlyWithdrawalExemptAmount,
  ALL_ACCOUNT_KINDS, rmdApplicableKinds, groupByRmdFamily, isAggregatingRmdFamily,
  computeRmdAmount, requiredRmdByKind, isEarlyWithdrawalPenaltyExempt, earlyWithdrawalPenaltyRate,
  inheritedIraInitialDivisor, inheritedIraDistributionForYear,
} from '../engine.js'
import { eff457bLimit, rothEligible, iraDeductionBand } from '../contributions.js'
import { isRothIraQualified, withdrawFromRothIra, withdrawFromRoth401k } from '../rothOrdering.js'
import { solo401kContribution, sepIraContribution, effSimpleLimit, simpleIraPenaltyRate } from '../selfEmployed.js'
import { hsaContributionSplit, hsaWithdrawalSplit, type HsaContributionRequest } from '../hsa.js'
import { BASE } from '../__fixtures__/baseInputs.js'
import { DEF } from '../../state/defaults.js'
import type { FireInputs, InheritedIraEntry, AccountKind } from '../../types/index.js'

// 2026 statutory figures.
// Notice 2025-67 / IR-2025-111: §402(g) $24,500; §414(v)(2)(B)(i) $8,000; ages 60-63 $11,250;
// §219(b)(5)(A) IRA $7,500, catch-up $1,100; §415(c)(1)(A) $72,000; §401(a)(17) $360,000;
// §408(p) SIMPLE $17,000, catch-up $4,000, ages 60-63 $5,250; Roth §408A(c)(3) single
// $153,000-$168,000, MFJ $242,000-$252,000; §219(g) covered single $81,000-$91,000, covered MFJ
// $129,000-$149,000, not-covered-spouse-covered $242,000-$252,000.
// Rev. Proc. 2025-19: HSA self-only $4,400, family $8,750; §223(b)(3)(B) catch-up $1,000.
const LAW_2026 = {
  irs401kLimit: 24_500,
  irs401kCatchupLimit: 8_000,
  irs401kSuperCatchupLimit: 11_250,
  irsIraLimit: 7_500,
  irsIraCatchupLimit: 1_100,
  irs415cLimit: 72_000,
  irsHsaSelfLimit: 4_400,
  irsHsaFamilyLimit: 8_750,
  irsHsaCatchupLimit: 1_000,
  irsSimpleLimit: 17_000,
  irsSimpleCatchupLimit: 4_000,
  irsSimpleSuperCatchupLimit: 5_250,
  irs401aSeventeenLimit: 360_000,
  rothPhaseoutSingleLo: 153_000,
  rothPhaseoutSingleHi: 168_000,
  rothPhaseoutMFJLo: 242_000,
  rothPhaseoutMFJHi: 252_000,
  iraDeductionPhaseoutSingleLo: 81_000,
  iraDeductionPhaseoutSingleHi: 91_000,
  iraDeductionPhaseoutMFJLo: 129_000,
  iraDeductionPhaseoutMFJHi: 149_000,
  iraDeductionPhaseoutSpousalMFJLo: 242_000,
  iraDeductionPhaseoutSpousalMFJHi: 252_000,
} satisfies Partial<FireInputs>

const I: FireInputs = { ...BASE, ...LAW_2026 }

// 26 CFR §1.401(a)(9)-9(c), Table 2 — Uniform Lifetime Table (distribution years 2022+).
const UNIFORM_LIFETIME: Record<number, number> = {
  72: 27.4, 73: 26.5, 74: 25.5, 75: 24.6, 76: 23.7, 77: 22.9, 78: 22.0, 79: 21.1, 80: 20.2,
  81: 19.4, 82: 18.5, 83: 17.7, 84: 16.8, 85: 16.0, 86: 15.2, 87: 14.4, 88: 13.7, 89: 12.9,
  90: 12.2, 91: 11.5, 92: 10.8, 93: 10.1, 94: 9.5, 95: 8.9, 96: 8.4, 97: 7.8, 98: 7.3, 99: 6.8,
  100: 6.4, 101: 6.0, 102: 5.6, 103: 5.2, 104: 4.9, 105: 4.6, 106: 4.3, 107: 4.1, 108: 3.9,
  109: 3.7, 110: 3.5, 111: 3.4, 112: 3.3, 113: 3.1, 114: 3.0, 115: 2.9, 116: 2.8, 117: 2.7,
  118: 2.5, 119: 2.3, 120: 2.0,
}

// 26 CFR §1.401(a)(9)-9(b), Table 1 — Single Life Table (ages 0..120+).
const SINGLE_LIFE: number[] = [
  84.6, 83.7, 82.8, 81.8, 80.8, 79.8, 78.8, 77.9, 76.9, 75.9, // 0-9
  74.9, 73.9, 72.9, 71.9, 70.9, 69.9, 69.0, 68.0, 67.0, 66.0, // 10-19
  65.0, 64.1, 63.1, 62.1, 61.1, 60.2, 59.2, 58.2, 57.3, 56.3, // 20-29
  55.3, 54.4, 53.4, 52.5, 51.5, 50.5, 49.6, 48.6, 47.7, 46.7, // 30-39
  45.7, 44.8, 43.8, 42.9, 41.9, 41.0, 40.0, 39.0, 38.1, 37.1, // 40-49
  36.2, 35.3, 34.3, 33.4, 32.5, 31.6, 30.6, 29.8, 28.9, 28.0, // 50-59
  27.1, 26.2, 25.4, 24.5, 23.7, 22.9, 22.0, 21.2, 20.4, 19.6, // 60-69
  18.8, 18.0, 17.2, 16.4, 15.6, 14.8, 14.1, 13.3, 12.6, 11.9, // 70-79
  11.2, 10.5, 9.9, 9.3, 8.7, 8.1, 7.6, 7.1, 6.6, 6.1, // 80-89
  5.7, 5.3, 4.9, 4.6, 4.3, 4.0, 3.7, 3.4, 3.2, 3.0, // 90-99
  2.8, 2.6, 2.5, 2.3, 2.2, 2.1, 2.1, 2.1, 2.0, 2.0, // 100-109
  2.0, 2.0, 2.0, 1.9, 1.9, 1.8, 1.8, 1.6, 1.4, 1.1, // 110-119
  1.0, // 120+
]

// ───────────────────────────── RMDs ─────────────────────────────

describe('RMD — Uniform Lifetime Table, 26 CFR §1.401(a)(9)-9(c)', () => {
  // §1.401(a)(9)-9(c) Table 2: every age 72..119 and "120+ 2.0".
  it.each(Object.entries(UNIFORM_LIFETIME).filter(([a]) => Number(a) !== 72).map(([a, d]) => [Number(a), d]))(
    'rmdDivisor(%i) = %f',
    (age, d) => {
      expect(rmdDivisor(age)).toBeCloseTo(d, 5)
    },
  )
  it('rmdDivisor(72) = 27.4', () => {
    expect(rmdDivisor(72)).toBeCloseTo(UNIFORM_LIFETIME[72], 5)
  })

  // §1.401(a)(9)-9(c): "120+ 2.0" — the last row applies to every age above 120.
  it.each([121, 125, 130])('rmdDivisor(%i) = 2.0 (120+ row)', (age) => {
    expect(rmdDivisor(age)).toBeCloseTo(2.0, 5)
  })

  // Same table, via the exported RMD_TABLE (compared at runtime, not used to derive).
  it('RMD_TABLE matches §1.401(a)(9)-9(c) for every age 73..120', () => {
    for (let age = 73; age <= 120; age++) expect(RMD_TABLE[age]).toBeCloseTo(UNIFORM_LIFETIME[age], 5)
  })

  // §1.401(a)(9)-5(a)/(b): RMD = account balance as of Dec 31 of the prior year ÷ applicable
  // denominator. $500,000 / 26.5 (age 73) = $18,867.92. The law sets no rounding rule; it only
  // requires distributing at least the quotient. The engine works in whole dollars, so these
  // expectations are the whole-dollar ceilings of the quotient (corrected from cent-exact values
  // when the engine was changed to round up rather than to nearest): 18,868 and 156,250.
  it('computeRmdAmount = prior year-end balance ÷ divisor, rounded up to whole dollars', () => {
    expect(computeRmdAmount(500_000, 26.5)).toBe(18_868)
    expect(computeRmdAmount(1_000_000, rmdDivisor(100))).toBe(156_250)
  })

  // Same rule, tolerant of whole-dollar rounding, so a rounding-only difference is visible as
  // such: the formula itself must hold to within $1.
  it('computeRmdAmount within $1 of balance ÷ divisor', () => {
    expect(Math.abs(computeRmdAmount(500_000, 26.5) - 500_000 / 26.5)).toBeLessThan(1)
  })
})

describe('Single Life Table, 26 CFR §1.401(a)(9)-9(b)', () => {
  // §1.401(a)(9)-9(b) Table 1, every age 0..120.
  it('singleLifeExpectancy(age) matches the regulation for ages 0..120', () => {
    for (let age = 0; age <= 120; age++) expect(singleLifeExpectancy(age), `age ${age}`).toBeCloseTo(SINGLE_LIFE[age], 5)
  })

  // §1.401(a)(9)-9(b): "120+ 1.0".
  it('singleLifeExpectancy above 120 = 1.0', () => {
    expect(singleLifeExpectancy(121)).toBeCloseTo(1.0, 5)
    expect(singleLifeExpectancy(130)).toBeCloseTo(1.0, 5)
  })
})

describe('Required beginning (applicable) age — §401(a)(9)(C)(v), 26 CFR §1.401(a)(9)-2(b)(2)', () => {
  // §1.401(a)(9)-2(b)(2)(iii): born 7/1/1949 – 12/31/1950 → age 72.
  it('born 1950 → 72', () => expect(rmdStartAge(1950)).toBe(72))
  // §1.401(a)(9)-2(b)(2)(iv): "born on or after January 1, 1951, but before January 1, 1959,
  // the applicable age is age 73".
  it.each([1951, 1955, 1958])('born %i → 73', (y) => expect(rmdStartAge(y)).toBe(73))
  // Final reg (b)(2)(v) is [Reserved]; the SECURE 2.0 drafting glitch makes 1959 both 73 and 75.
  // 2024 proposed reg §1.401(a)(9)-2(b)(2)(v) resolves it to 73.
  it('born 1959 → 73 (proposed reg resolution)', () => expect(rmdStartAge(1959)).toBe(73))
  // §1.401(a)(9)-2(b)(2)(vi): "born on or after January 1, 1960, the applicable age is age 75".
  it.each([1960, 1975, 1990])('born %i → 75', (y) => expect(rmdStartAge(y)).toBe(75))
})

describe('RMD applicability and aggregation by account kind', () => {
  const applicable = new Set(rmdApplicableKinds(ALL_ACCOUNT_KINDS as AccountKind[]))

  // §401(a)(9) via §408(a)(6) (IRA, incl. SEP §408(k) and SIMPLE §408(p) IRAs), §401(a)(9) for
  // 401(k)/solo 401(k), §457(d)(2) for governmental 457(b) ("a plan ... shall not be treated as an
  // eligible deferred compensation plan unless ... the requirements of section 401(a)(9)").
  it.each(['trad401k', 'tradIra', 'sepIra', 'simpleIra', 'solo401k', '457b'] as AccountKind[])(
    '%s is RMD-applicable',
    (k) => expect(applicable.has(k)).toBe(true),
  )

  // §408A(c)(5): §401(a)(9)(A) does not apply to a Roth IRA. §402A(d)(5) (SECURE 2.0 §325, 2024+):
  // no pre-death RMDs from designated Roth accounts. HSAs (§223) and taxable/cash have no RMD.
  it.each(['rothIra', 'roth401k', 'hsa', 'taxable', 'cash'] as AccountKind[])(
    '%s is not RMD-applicable',
    (k) => expect(applicable.has(k)).toBe(false),
  )

  // 26 CFR §1.408-8 Q&A-9: an IRA owner's RMDs are computed separately per IRA but may be totaled
  // and taken from any one or more IRAs (SEP and SIMPLE IRAs are IRAs). Each qualified plan
  // (401(k), 457(b)) must satisfy its own RMD (§1.401(a)(9)-8 / no cross-plan aggregation).
  it('IRA family aggregates; employer-plan family does not', () => {
    const fam = groupByRmdFamily(['trad401k', 'tradIra', 'sepIra', 'simpleIra', 'solo401k', '457b'])
    expect(new Set(fam.ira)).toEqual(new Set(['tradIra', 'sepIra', 'simpleIra']))
    expect(new Set(fam.employerPlan)).toEqual(new Set(['trad401k', 'solo401k', '457b']))
    expect(isAggregatingRmdFamily('ira')).toBe(true)
    expect(isAggregatingRmdFamily('employerPlan')).toBe(false)
  })

  // §1.401(a)(9)-5(a): per-account RMD = prior Dec-31 balance ÷ divisor. Divisor 25:
  // 401(k) $100,000/25 = $4,000; IRAs ($50k + $30k + $20k)/25 = $4,000 total (any attribution).
  it('requiredRmdByKind: per-plan for 401(k), total for the IRA family', () => {
    const r = requiredRmdByKind(
      ['trad401k', 'tradIra', 'sepIra', 'simpleIra'],
      { trad401k: 100_000, tradIra: 50_000, sepIra: 30_000, simpleIra: 20_000 },
      25,
    )
    expect(r.trad401k).toBeCloseTo(4_000, 2)
    expect((r.tradIra ?? 0) + (r.sepIra ?? 0) + (r.simpleIra ?? 0)).toBeCloseTo(4_000, 2)
  })
})

// ───────────────────────────── §72(t) ─────────────────────────────

describe('Early-withdrawal additional tax — §72(t), §223(f)(4)', () => {
  // §72(t)(1): "increased by an amount equal to 10 percent of the portion of such amount which is
  // includible in gross income" — applies to qualified retirement plans per §4974(c): §401(a)
  // plans (401(k), solo 401(k), Roth 401(k)), §408(a) IRAs incl. SEP/SIMPLE, §408A Roth IRAs.
  it.each(['trad401k', 'tradIra', 'sepIra', 'simpleIra', 'solo401k', 'roth401k', 'rothIra'] as AccountKind[])(
    '%s: 10% rate, not exempt',
    (k) => {
      expect(earlyWithdrawalPenaltyRate(k)).toBeCloseTo(0.1, 10)
      expect(isEarlyWithdrawalPenaltyExempt(k)).toBe(false)
    },
  )

  // §4974(c) does not list §457(b) plans, so §72(t)(1) does not reach a governmental 457(b)
  // distribution; §72(t)(9) pulls in only the portion attributable to a rollover from a
  // qualified plan.
  it('457b: no §72(t) additional tax', () => {
    expect(isEarlyWithdrawalPenaltyExempt('457b')).toBe(true)
    expect(earlyWithdrawalPenaltyRate('457b')).toBe(0)
  })

  // §223(f)(4)(A): "increased by 20 percent of the amount which is so includible";
  // (C): not after the account beneficiary attains the Medicare age (65).
  it('hsa: 20% additional tax on non-medical distributions (not §72(t)\'s 10%)', () => {
    expect(earlyWithdrawalPenaltyRate('hsa')).toBeCloseTo(0.2, 10)
    expect(isEarlyWithdrawalPenaltyExempt('hsa')).toBe(false)
  })

  // §72(t)(6)(A): "during the 2-year period beginning on the date such individual first
  // participated ... substituting '25 percent' for '10 percent'". First participation in 2026:
  // 2026 and 2027 are inside the window for any start date; 2029 is outside for any start date.
  it('SIMPLE IRA: 25% inside the 2-year window, 10% after', () => {
    expect(simpleIraPenaltyRate(2026, 2026)).toBeCloseTo(0.25, 10)
    expect(simpleIraPenaltyRate(2027, 2026)).toBeCloseTo(0.25, 10)
    expect(simpleIraPenaltyRate(2029, 2026)).toBeCloseTo(0.1, 10)
    expect(simpleIraPenaltyRate(2040, 2026)).toBeCloseTo(0.1, 10)
  })

  // §72(t)(2)(B),(D),(E),(F): each exception removes the additional tax only on the amount it
  // covers, never more than the taxable distribution. 3,000+2,000+1,000+500 = 6,500 ≤ 10,000.
  it('IRA exception amounts sum and are capped at the taxable distribution', () => {
    expect(iraEarlyWithdrawalExemptAmount(10_000, 3_000, 2_000, 1_000, 500)).toBeCloseTo(6_500, 2)
    expect(iraEarlyWithdrawalExemptAmount(5_000, 10_000, 0, 0, 0)).toBeCloseTo(5_000, 2)
  })
})

// ───────────────────────────── SEPP (Notice 2022-6) ─────────────────────────────

describe('SEPP — Notice 2022-6 §3.01', () => {
  // Notice 2022-6 §3.01(a) RMD method: "dividing the account balance for that distribution year
  // by the number of years from the chosen life expectancy table". IRS SEPP FAQ Q7 (Bob, age 50,
  // Single Life Table 36.2): $400,000 / 36.2 = $11,050; year 2: $408,304 / 35.3 = $11,567.
  it('RMD method matches the IRS worked example', () => {
    expect(calcSEPPRMD(400_000, singleLifeExpectancy(50))).toBeCloseTo(11_049.72, 1)
    expect(calcSEPPRMD(408_304, singleLifeExpectancy(51))).toBeCloseTo(11_566.69, 1)
  })

  // Notice 2022-6 §3.01(b) fixed amortization: "level amortization of the account balance over a
  // specified number of years". IRS SEPP FAQ Q7: factor for 36.2 years at 4.0% = 18.9559
  // (PV of $1/yr payable at end of each year); $400,000 / 18.9559 = $21,102.
  // = 400,000 × 0.04 / (1 − 1.04^−36.2) = 21,101.63.
  it('fixed amortization matches the IRS worked example ($21,102)', () => {
    expect(calcSEPPAmortization(400_000, 0.04, 36.2)).toBeCloseTo(21_101.63, 0)
  })

  // Same formula at the 5% ceiling of §3.02(c): $1,000,000 × 0.05 / (1 − 1.05^−36.2) = 60,312.23.
  it('fixed amortization at 5% over 36.2 years', () => {
    expect(calcSEPPAmortization(1_000_000, 0.05, 36.2)).toBeCloseTo(60_312.23, 0)
  })
})

// ───────────────────────────── Elective deferral limits ─────────────────────────────

describe('401(k) deferral ceiling — §402(g), §414(v)', () => {
  // §402(g)(1): $24,500 for 2026 (Notice 2025-67). No catch-up before age 50 (§414(v)(5)(A)).
  it.each([30, 40, 49])('age %i → $24,500', (age) => expect(eff401kLimit(age, I)).toBe(24_500))

  // §414(v)(2)(B)(i): $8,000 for 2026; 24,500 + 8,000 = 32,500. Ages 64+ revert to the regular
  // catch-up ("would attain age 60 but would not attain age 64").
  it.each([50, 55, 59, 64, 70])('age %i → $32,500', (age) => expect(eff401kLimit(age, I)).toBe(32_500))

  // §414(v)(2)(B)(i) parenthetical: for ages 60-63 the applicable dollar amount IS "the adjusted
  // dollar amount" (§414(v)(2)(E)(i): greater of $10,000 or 150% × 2024's $7,500 = $11,250) —
  // it replaces, not adds to, the $8,000. 24,500 + 11,250 = 35,750.
  it.each([60, 61, 62, 63])('age %i → $35,750 (super catch-up replaces regular)', (age) =>
    expect(eff401kLimit(age, I)).toBe(35_750))
})

describe('Governmental 457(b) ceiling — §457(b)(2)-(3), §457(e)(18)', () => {
  // §457(b)(2): $24,500; no 457(b)(3) window (NRA 65 → window = years at ages 62-64).
  it('age 40, outside window → $24,500', () => expect(eff457bLimit(40, 65, 50_000, I)).toBe(24_500))

  // §457(e)(18): outside the (b)(3) window, ceiling + §414(v)(2)(B)(i) amount. Age 61 is a
  // 60-63 year: 24,500 + 11,250 = 35,750.
  it('age 61, NRA 65 (window not yet open) → $35,750', () => expect(eff457bLimit(61, 65, 50_000, I)).toBe(35_750))

  // §457(b)(3): "for 1 or more of the participant's last 3 taxable years ending before he attains
  // normal retirement age ... the lesser of (A) twice the dollar amount ... or (B) [current ceiling
  // + unused prior ceiling]". NRA 65 → ages 62, 63, 64. min(49,000, 24,500 + 50,000) = 49,000.
  // §457(e)(18): greater of that and (24,500 + catch-up 11,250 = 35,750) → 49,000.
  it.each([62, 63, 64])('age %i in window, $50k unused → $49,000', (age) =>
    expect(eff457bLimit(age, 65, 50_000, I)).toBe(49_000))

  // Window, small unused room: (b)(3) = min(49,000, 24,500 + 5,000) = 29,500;
  // §457(e)(18)(A) = 24,500 + 11,250 = 35,750 at 62 → greater = 35,750 (no stacking).
  it('age 62 in window, $5k unused → greater-of = $35,750', () =>
    expect(eff457bLimit(62, 65, 5_000, I)).toBe(35_750))

  // Age 64: (b)(3) = min(49,000, 27,500) = 27,500; (e)(18)(A) = 24,500 + 8,000 = 32,500 → 32,500.
  it('age 64 in window, $3k unused → greater-of = $32,500', () =>
    expect(eff457bLimit(64, 65, 3_000, I)).toBe(32_500))

  // Year of attaining NRA is not a year "ending before he attains" NRA → no (b)(3): 24,500 + 8,000.
  it('age 65 (year NRA is attained) → $32,500', () => expect(eff457bLimit(65, 65, 50_000, I)).toBe(32_500))

  // NRA 48 → window ages 45-47, under 50 so no §414(v): min(49,000, 24,500 + 10,000) = 34,500.
  it('age 45, NRA 48, $10k unused → $34,500', () => expect(eff457bLimit(45, 48, 10_000, I)).toBe(34_500))
})

describe('SIMPLE IRA deferral ceiling — §408(p)(2)(E), §414(v)(2)(B)(ii)', () => {
  // §408(p)(2)(E): $17,000 for 2026.
  it('age 40 → $17,000', () => expect(effSimpleLimit(40, I)).toBe(17_000))
  // §414(v)(2)(B)(ii): $4,000 for 2026 → 21,000.
  it.each([50, 59, 64])('age %i → $21,000', (age) => expect(effSimpleLimit(age, I)).toBe(21_000))
  // §414(v)(2)(B)(ii) parenthetical + (E)(ii): ages 60-63 amount $5,250 (greater of $5,000 or
  // 150% × 2025's $3,500) replaces the $4,000 → 22,250.
  it.each([60, 63])('age %i → $22,250', (age) => expect(effSimpleLimit(age, I)).toBe(22_250))
})

// ───────────────────────────── SEP / Solo 401(k) ─────────────────────────────

describe('SEP-IRA, self-employed — §402(h), §404(a)(8)(D), Pub. 560 ch. 5 worksheet', () => {
  // Pub. 560 Deduction Worksheet for Self-Employed: step 5 = net earnings (after ½ SE tax) × 0.20
  // (Rate Table: 25% plan rate → 0.200000); step 6 = $360,000 × 25% "(not the reduced rate)"
  // = $90,000; step 7 = smaller; step 8 = §415(c) $72,000.
  it('net $100,000 → $20,000', () => expect(sepIraContribution(100_000, I)).toBeCloseTo(20_000, 2))
  it('net $300,000 → $60,000', () => expect(sepIraContribution(300_000, I)).toBeCloseTo(60_000, 2))
  // min(80,000, 90,000, 72,000) = 72,000.
  it('net $400,000 → $72,000 (§415(c))', () => expect(sepIraContribution(400_000, I)).toBeCloseTo(72_000, 2))

  // Structural check of the step-6 comp cap with a hypothetical §415(c) = $100,000 so it doesn't
  // mask the result: min(0.20 × 400,000 = 80,000, 0.25 × 360,000 = 90,000, 100,000) = 80,000.
  // The §401(a)(17) cap applies to compensation at the plan rate (25%), not at 20%.
  it('comp cap is 25% × $360,000, not 20% × $360,000 (hypothetical §415(c))', () => {
    expect(sepIraContribution(400_000, { ...I, irs415cLimit: 100_000 })).toBeCloseTo(80_000, 2)
  })
})

describe('Solo 401(k) — Pub. 560 Deduction Worksheet for Self-Employed (steps 5-19)', () => {
  // N = net earnings after ½ SE tax (step 3). E = min(step7, 72,000 − D, (N − D)/2) (step 13);
  // D allowed = min(D, N − E) (step 15); catch-up = min(N − E − D, catch-up) (step 18); total = 19.

  // Age 52, N 300,000, D 24,500: E = min(60,000, 47,500, 137,750) = 47,500; total =
  // 47,500 + 24,500 + 8,000 = 80,000.
  it('age 52, $300k, full deferral → $80,000', () => {
    expect(solo401kContribution(52, 300_000, 1, I).contribution).toBeCloseTo(80_000, 2)
  })

  // Age 61: same but catch-up = $11,250 (§414(v)(2)(E)) → 47,500 + 24,500 + 11,250 = 83,250.
  it('age 61, $300k, full deferral → $83,250 (60-63 catch-up)', () => {
    expect(solo401kContribution(61, 300_000, 1, I).contribution).toBeCloseTo(83_250, 2)
  })

  // Age 52, N 400,000, D = 1% = 4,000: step 7 = min(80,000, 90,000) = 80,000; step 10 = 68,000
  // → E = 68,000; total 72,000 (no catch-up used).
  it('age 52, $400k, 1% deferral → $72,000', () => {
    expect(solo401kContribution(52, 400_000, 0.01, I).contribution).toBeCloseTo(72_000, 2)
  })

  // Low earner, age 45, N 30,000, D 24,500: step 7 = 6,000; step 12 = (30,000 − 24,500)/2 = 2,750
  // → E = 2,750; step 14 = 27,250; step 15 = 24,500; total = 27,250. Total additions can never
  // exceed N (§415(c)(1)(B), 100% of compensation).
  it('age 45, $30k, full deferral → $27,250, never above net earnings', () => {
    const r = solo401kContribution(45, 30_000, 1, I)
    expect(r.contribution).toBeLessThanOrEqual(30_000)
    expect(r.contribution).toBeCloseTo(27_250, 2)
  })

  // §402(g)(1)(A): one $24,500 limit across all plans. W-2 deferral 20,000 → D = 4,500;
  // E = min(40,000, 67,500, 97,750) = 40,000 → 44,500.
  it('§402(g) shared with W-2 deferral: $200k, already $20k elsewhere → $44,500', () => {
    expect(solo401kContribution(45, 200_000, 1, I, 20_000).contribution).toBeCloseTo(44_500, 2)
  })

  // §402(g)(1)(C)/§414(v): base already used at the W-2 job; the $8,000 catch-up is still
  // available in the solo plan. E = 40,000, D = 0, catch-up 8,000 → 48,000.
  it('age 52, base used elsewhere, catch-up still available → $48,000', () => {
    expect(solo401kContribution(52, 200_000, 1, I, 24_500).contribution).toBeCloseTo(48_000, 2)
  })
})

// ───────────────────────────── IRA phase-outs ─────────────────────────────

describe('Roth IRA contribution phase-out — §408A(c)(3), §219(g)(2)(B)-(C)', () => {
  // §408A(c)(3)(A): limit reduced by limit × (MAGI − lo) / $15,000 (single) or $10,000 (joint).
  // "The rules of subparagraphs (B) and (C) of section 219(g)(2) shall apply": (C) the reduction
  // "shall be rounded to the next lowest $10"; (B) no reduction below $200 unless fully phased out.
  it.each([
    // single $153k-$168k, limit $7,500
    [150_000, 'single', 7_500, 7_500], // below band
    [153_000, 'single', 7_500, 7_500], // at floor
    [160_000, 'single', 7_500, 4_000], // 7,500 × 7,000/15,000 = 3,500 → 4,000
    [160_123, 'single', 7_500, 3_940], // 7,500 × 7,123/15,000 = 3,561.50 → 3,560 → 3,940
    [167_700, 'single', 7_500, 200], // reduction 7,350 → 150 → $200 floor
    [167_999, 'single', 7_500, 200], // 7,499.50 → 7,490 → 10 → $200 floor
    [168_000, 'single', 7_500, 0], // fully phased out
    [250_000, 'single', 7_500, 0],
    // MFJ $242k-$252k
    [245_000, 'mfj', 7_500, 5_250], // 7,500 × 3,000/10,000 = 2,250
    [247_777, 'mfj', 7_500, 3_170], // 7,500 × 0.5777 = 4,332.75 → 4,330 → 3,170
    [250_001, 'mfj', 8_600, 1_720], // age 50+: 8,600 × 0.8001 = 6,880.86 → 6,880 → 1,720
    [252_000, 'mfj', 7_500, 0],
  ] as const)('MAGI %i %s, limit %i → %i', (magi, status, limit, expected) => {
    expect(rothEligible(magi, status, limit, I)).toBe(expected)
  })
})

describe('Traditional IRA deduction phase-out — §219(g)', () => {
  const single = { covered: { lo: 81_000, hi: 91_000 }, spousalNotCovered: { lo: 242_000, hi: 252_000 } }
  const mfj = { covered: { lo: 129_000, hi: 149_000 }, spousalNotCovered: { lo: 242_000, hi: 252_000 } }

  // §219(g)(2)(A): reduction = limit × (AGI − lo)/(hi − lo); (C) round reduction down to $10;
  // (B) $200 floor.
  // Covered single: 7,500 × 4,555/10,000 = 3,416.25 → 3,410 → 4,090.
  it('covered single, $85,555 → $4,090', () => expect(tradIraDeductionRoom(7_500, 85_555, true, false, single)).toBe(4_090))
  // Covered MFJ ($20,000 band): 7,500 × 11,000/20,000 = 4,125 → 4,120 → 3,380.
  it('covered MFJ, $140,000 → $3,380', () => expect(tradIraDeductionRoom(7_500, 140_000, true, false, mfj)).toBe(3_380))
  // 7,500 × 19,900/20,000 = 7,462.50 → 7,460 → 40 → $200 floor.
  it('covered MFJ, $148,900 → $200 floor', () => expect(tradIraDeductionRoom(7_500, 148_900, true, true, mfj)).toBe(200))
  it('covered MFJ, $149,000 → $0', () => expect(tradIraDeductionRoom(7_500, 149_000, true, false, mfj)).toBe(0))
  // §219(g)(7): not covered, spouse covered → $242k-$252k: 7,500 × 3,000/10,000 = 2,250 → 5,250.
  it('not covered, spouse covered, $245,000 → $5,250', () =>
    expect(tradIraDeductionRoom(7_500, 245_000, false, true, mfj)).toBe(5_250))
  // §219(g)(1): applies only "if ... an individual or the individual's spouse is an active participant".
  it('neither covered → full deduction at any income', () =>
    expect(tradIraDeductionRoom(7_500, 1_000_000, false, false, mfj)).toBe(7_500))
  // Age 50+ limit $8,600: 8,600 × 5,000/10,000 = 4,300 → 4,300.
  it('covered single age 50+, $86,000 → $4,300', () => expect(tradIraDeductionRoom(8_600, 86_000, true, false, single)).toBe(4_300))

  // Notice 2025-67 bands, read through iraDeductionBand.
  it('iraDeductionBand returns the 2026 bands by filing status', () => {
    expect(iraDeductionBand('mfj', I)).toEqual(mfj)
    expect(iraDeductionBand('single', I).covered).toEqual(single.covered)
  })
})

describe('Traditional IRA contribution split and conversion — §219, §408(o), §408(d)(2)', () => {
  // §408A(c)(2)/§219(b)(1): one $7,500 limit across traditional + Roth. Nothing to Roth → full
  // $7,500 traditional room.
  it('traditionalIraRoom with no Roth room → full limit', () => expect(traditionalIraRoom(7_500, 0)).toBe(7_500))

  // §219(g) deductible ceiling 4,090; §408(o)(2)(B): nondeductible = limit − deductible.
  it('7,500 requested, 4,090 deductible → 4,090 / 3,410', () => {
    const s = tradIraContributionSplit(7_500, 7_500, 0, 4_090)
    expect(s.contributed).toBe(7_500)
    expect(s.deductible).toBe(4_090)
    expect(s.nondeductible).toBe(3_410)
  })
  // Combined limit: $3,000 already to Roth → $4,500 left for traditional, all deductible.
  it('Roth used 3,000 → traditional capped at 4,500', () => {
    const s = tradIraContributionSplit(7_500, 7_500, 3_000, 7_500)
    expect(s.contributed).toBe(4_500)
    expect(s.deductible).toBe(4_500)
    expect(s.nondeductible).toBe(0)
  })
  // Deduction can't exceed what was contributed.
  it('3,000 requested, 4,090 room → all 3,000 deductible', () => {
    const s = tradIraContributionSplit(3_000, 7_500, 0, 4_090)
    expect(s).toMatchObject({ contributed: 3_000, deductible: 3_000, nondeductible: 0 })
  })

  // §408(d)(2) / §72(e)(8), Form 8606 pro-rata: $30,000 converted from $100,000 with $20,000 basis
  // → tax-free 30,000 × 0.2 = 6,000; taxable 24,000; basis left 14,000.
  it('pro-rata conversion', () => {
    const r = applyTradIraConversion(100_000, 20_000, 30_000, 2026)
    expect(r.converted).toBeCloseTo(30_000, 2)
    expect(r.taxFree).toBeCloseTo(6_000, 2)
    expect(r.taxable).toBeCloseTo(24_000, 2)
    expect(r.remainingBasis).toBeCloseTo(14_000, 2)
  })
  // Can't convert more than the balance; full conversion → all basis used.
  it('conversion capped at balance', () => {
    const r = applyTradIraConversion(10_000, 10_000, 50_000, 2026)
    expect(r.converted).toBeCloseTo(10_000, 2)
    expect(r.taxable).toBeCloseTo(0, 2)
    expect(r.remainingBasis).toBeCloseTo(0, 2)
  })
})

// ───────────────────────────── Roth distributions ─────────────────────────────

describe('Roth IRA qualified distribution — §408A(d)(2)', () => {
  // §408A(d)(2)(A)(i) age 59½ and (B) not "within the 5-taxable year period beginning with the
  // first taxable year for which the individual made a contribution". First contribution 2021 →
  // period 2021-2025 → 2026 qualifies. First 2022 → period 2022-2026 → 2026 does not.
  // (Age 61 is ≥59½ on every day of the year; age 58 is <59½ on every day.)
  it('first contribution 2021, age 61, in 2026 → qualified', () => expect(isRothIraQualified(61, 2021, 2026)).toBe(true))
  it('first contribution 2022, age 61, in 2026 → not qualified', () => expect(isRothIraQualified(61, 2022, 2026)).toBe(false))
  it('first contribution 2026, age 70: 2030 no, 2031 yes', () => {
    expect(isRothIraQualified(70, 2026, 2030)).toBe(false)
    expect(isRothIraQualified(70, 2026, 2031)).toBe(true)
  })
  it('age 58 → never qualified (pre-59½)', () => expect(isRothIraQualified(58, 2000, 2026)).toBe(false))
})

describe('Roth IRA ordering — §408A(d)(4)(B), 26 CFR §1.408A-6 Q&A-8, §408A(d)(3)(F)', () => {
  // A-8(a): "(1) From regular contributions; (2) From conversion contributions, on a
  // first-in-first-out basis; and (3) From earnings."
  // §408A(d)(3)(F): conversion dollars distributed "within the 5-taxable year period beginning
  // with the taxable year in which such contribution was made" → §72(t) as if includible,
  // limited to the taxable part. 2020 conversion: period 2020-2024, clear in 2026.
  // 2024 conversion: period 2024-2028, inside → 10%.
  // $20,000 from basis 10,000 + [2020 5,000 taxable, 2024 8,000 taxable]: basis 10,000;
  // conversions 5,000 (2020, no penalty) + 5,000 (2024, 10% = 500); earnings 0.
  it('basis, then oldest conversion, with per-conversion 5-year recapture', () => {
    const r = withdrawFromRothIra(20_000, 10_000, [
      { amount: 5_000, year: 2020, taxable: 1 },
      { amount: 8_000, year: 2024, taxable: 1 },
    ], 2026)
    expect(r.basisWithdrawn).toBeCloseTo(10_000, 2)
    expect(r.conversionPrincipalWithdrawn).toBeCloseTo(10_000, 2)
    expect(r.conversionRecapturePenalty).toBeCloseTo(500, 2)
    expect(r.earningsWithdrawn).toBeCloseTo(0, 2)
    expect(r.remainingBasis).toBeCloseTo(0, 2)
    expect(r.remainingLedger).toEqual([{ amount: 3_000, year: 2024, taxable: 1 }])
  })

  // Beyond all principal → earnings. 30,000 − 10,000 − 13,000 = 7,000 earnings.
  it('remainder after all principal is earnings', () => {
    const r = withdrawFromRothIra(30_000, 10_000, [
      { amount: 5_000, year: 2020, taxable: 1 },
      { amount: 8_000, year: 2024, taxable: 1 },
    ], 2026)
    expect(r.earningsWithdrawn).toBeCloseTo(7_000, 2)
    expect(r.conversionRecapturePenalty).toBeCloseTo(800, 2)
  })

  // FIFO is by conversion year, not by array position. Ledger given newest-first: $15,000 =
  // basis 10,000 + 5,000 from the 2020 conversion (clock run) → penalty $0.
  it('FIFO by year even when the ledger is not sorted', () => {
    const r = withdrawFromRothIra(15_000, 10_000, [
      { amount: 8_000, year: 2024, taxable: 1 },
      { amount: 5_000, year: 2020, taxable: 1 },
    ], 2026)
    expect(r.conversionRecapturePenalty).toBeCloseTo(0, 2)
  })

  // A-8(b): within one conversion, "treated as made first from the portion ... that was
  // includible in gross income". 2024 conversion = 3,000 nontaxable + 4,000 taxable; withdraw
  // 5,000 with no basis → 4,000 taxable first (10% = 400), then 1,000 nontaxable.
  it('taxable portion of a conversion comes out first', () => {
    const r = withdrawFromRothIra(5_000, 0, [
      { amount: 3_000, year: 2024, taxable: 0 },
      { amount: 4_000, year: 2024, taxable: 1 },
    ], 2026)
    expect(r.conversionRecapturePenalty).toBeCloseTo(400, 2)
  })

  // §408A(d)(3)(F)(ii): recapture "only to the extent of the amount ... includible in gross
  // income" → a backdoor (nontaxable) conversion inside its clock carries no penalty.
  it('nontaxable conversion carries no recapture', () => {
    const r = withdrawFromRothIra(6_000, 0, [{ amount: 6_000, year: 2025, taxable: 0 }], 2026)
    expect(r.conversionRecapturePenalty).toBeCloseTo(0, 2)
  })
})

describe('Roth 401(k) nonqualified distribution — §72(e)(8), §402A(d)', () => {
  // §72(e)(8)(B): the excludable portion = distribution × investment in the contract / account
  // balance. 10,000 × 40,000/100,000 = 4,000 basis, 6,000 earnings.
  it('pro-rata basis recovery', () => {
    const r = withdrawFromRoth401k(10_000, 40_000, 100_000)
    expect(r.contribWithdrawn).toBeCloseTo(4_000, 2)
    expect(r.earningsWithdrawn).toBeCloseTo(6_000, 2)
    expect(r.remainingContribBasis).toBeCloseTo(36_000, 2)
  })
})

// ───────────────────────────── HSA ─────────────────────────────

describe('HSA contributions — §223(b), Rev. Proc. 2025-19', () => {
  const base: HsaContributionRequest = {
    coverageType: 'self', p1Age: 40, p2Age: 38, p2Enabled: true,
    p1Requested: 0, p2Requested: 0,
    selfLimit: 4_400, familyLimit: 8_750, catchupLimit: 1_000,
  }

  // §223(b)(2)(A) self-only $4,400; each spouse with self-only coverage has their own limit.
  it('self-only, under 55: capped at $4,400 each', () => {
    const r = hsaContributionSplit({ ...base, p1Requested: 5_000, p2Requested: 3_000 })
    expect(r.p1Contributed).toBe(4_400)
    expect(r.p2Contributed).toBe(3_000)
  })

  // §223(b)(3): "attained age 55 before the close of the taxable year" → +$1,000.
  it('self-only, age 56 → $5,400', () => {
    expect(hsaContributionSplit({ ...base, p1Age: 56, p1Requested: 6_000 }).p1Contributed).toBe(5_400)
  })

  // §223(b)(5): family limit "divided equally between them unless they agree on a different
  // division", "without regard to any additional contribution amount under paragraph (3)" —
  // catch-ups stay with each spouse. Both 55+: pool 8,750 + 1,000 + 1,000 = 10,750.
  it('family, both 55+: combined $10,750', () => {
    const r = hsaContributionSplit({ ...base, coverageType: 'family', p1Age: 56, p2Age: 56, p1Requested: 9_000, p2Requested: 2_000 })
    expect(r.p1Contributed + r.p2Contributed).toBe(10_750)
    expect(r.p1Contributed).toBeLessThanOrEqual(9_750)
    expect(r.p2Contributed).toBeLessThanOrEqual(9_750)
  })

  // Spouses may agree to put the whole family limit in one HSA: 8,750 + own 1,000 = 9,750.
  it('family, p1 57 takes everything → $9,750', () => {
    const r = hsaContributionSplit({ ...base, coverageType: 'family', p1Age: 57, p2Age: 50, p1Requested: 10_000 })
    expect(r.p1Contributed).toBe(9_750)
    expect(r.p2Contributed).toBe(0)
  })

  // Catch-up is not transferable: p2 (40) can take the 8,750 pool but not p1's $1,000.
  it('family, catch-up stays with the 55+ spouse', () => {
    const r = hsaContributionSplit({ ...base, coverageType: 'family', p1Age: 56, p2Age: 40, p2Requested: 9_750 })
    expect(r.p2Contributed).toBe(8_750)
  })

  // Single household on family coverage: 8,750 + 1,000.
  it('family, no spouse, age 56 → $9,750', () => {
    const r = hsaContributionSplit({ ...base, coverageType: 'family', p2Enabled: false, p1Age: 56, p1Requested: 20_000 })
    expect(r.p1Contributed).toBe(9_750)
  })

  // Equal division default fits exactly: 4,375 + 4,375 = 8,750.
  it('family, equal split $4,375 each', () => {
    const r = hsaContributionSplit({ ...base, coverageType: 'family', p1Requested: 4_375, p2Requested: 4_375 })
    expect(r).toEqual({ p1Contributed: 4_375, p2Contributed: 4_375 })
  })
})

describe('HSA distributions — §223(f)(1)-(2)', () => {
  // §223(f)(1): amounts "used exclusively to pay qualified medical expenses" are not includible;
  // (f)(2): any other amount is includible.
  it('medical up to the qualified spend, remainder non-medical', () => {
    expect(hsaWithdrawalSplit(10_000, 3_000)).toEqual({ medical: 3_000, nonMedical: 7_000 })
    expect(hsaWithdrawalSplit(2_000, 3_000)).toEqual({ medical: 2_000, nonMedical: 0 })
  })
})

// ───────────────────────────── Inherited IRA ─────────────────────────────

describe('Inherited IRA — §401(a)(9)(B),(H); 26 CFR §1.401(a)(9)-5(d),(e)', () => {
  const entry = (o: Partial<InheritedIraEntry>): InheritedIraEntry => ({
    label: 'x', balance: 100_000, decedentDeathYear: 2024,
    sourceType: 'traditional', rule: 'stretch', hadBegunRMDs: 0, ...o,
  })

  // §1.401(a)(9)-5(d)(3)(iii): non-spouse beneficiary LE "determined initially using the
  // beneficiary's age as of the beneficiary's birthday in the calendar year following the
  // calendar year of the employee's death", Single Life Table. Died 2024, age 50 in 2026 →
  // age 49 in 2025 → 37.1.
  it('initial divisor = SLT at beneficiary age in year after death', () => {
    expect(inheritedIraInitialDivisor(entry({}), 50, 2026)).toBeCloseTo(37.1, 5)
    // Died 2025, age 30 in 2026 (= year after death) → 55.3.
    expect(inheritedIraInitialDivisor(entry({ decedentDeathYear: 2025 }), 30, 2026)).toBeCloseTo(55.3, 5)
    // Died 2020: §1.401(a)(9)-9(f)(2) resets with the new table at the age in 2021 (55) → 31.6.
    expect(inheritedIraInitialDivisor(entry({ decedentDeathYear: 2020 }), 60, 2026)).toBeCloseTo(31.6, 5)
  })

  // §1.401(a)(9)-5(d)(3)(iii): "reducing that initial life expectancy by one for each calendar
  // year that has elapsed". 2025: 100,000/37.1 = 2,695.42; 2026: /36.1 = 2,770.08;
  // 2030: /32.1 = 3,115.26. Nothing for the year of death (2024).
  // Whole-dollar ceilings of those quotients (see the rounding note on computeRmdAmount above):
  // 2,696 / 2,771 / 3,116.
  it('stretch: balance ÷ (initial LE − years elapsed), rounded up to whole dollars', () => {
    const e = entry({ rule: 'stretch' })
    expect(inheritedIraDistributionForYear(e, 2024, 37.1, 100_000).distribution).toBe(0)
    expect(inheritedIraDistributionForYear(e, 2025, 37.1, 100_000).distribution).toBe(2_696)
    expect(inheritedIraDistributionForYear(e, 2026, 37.1, 100_000).distribution).toBe(2_771)
    expect(inheritedIraDistributionForYear(e, 2030, 37.1, 100_000).distribution).toBe(3_116)
  })

  // Same rule, tolerant of whole-dollar rounding (isolates the regime math from rounding).
  it('stretch: within $1 of balance ÷ (initial LE − years elapsed)', () => {
    const e = entry({ rule: 'stretch' })
    expect(Math.abs(inheritedIraDistributionForYear(e, 2025, 37.1, 100_000).distribution - 100_000 / 37.1)).toBeLessThan(1)
    expect(Math.abs(inheritedIraDistributionForYear(e, 2026, 37.1, 100_000).distribution - 100_000 / 36.1)).toBeLessThan(1)
    expect(Math.abs(inheritedIraDistributionForYear(e, 2030, 37.1, 100_000).distribution - 100_000 / 32.1)).toBeLessThan(1)
  })

  // §1.401(a)(9)-5(e)(2): entire interest by end of "the calendar year that includes the tenth
  // anniversary of the date of the employee's death" (death 2024 → 2034). Death before RBD:
  // §1.401(a)(9)-3 — no annual amount required in years 1-9.
  it('10-year, decedent had not begun RMDs: $0 in 2025-2033, all in 2034', () => {
    const e = entry({ rule: '10-year', hadBegunRMDs: 0 })
    for (let y = 2025; y <= 2033; y++) expect(inheritedIraDistributionForYear(e, y, 37.1, 100_000).distribution).toBeCloseTo(0, 2)
    expect(inheritedIraDistributionForYear(e, 2034, 37.1, 100_000).distribution).toBeCloseTo(100_000, 2)
  })

  // §1.401(a)(9)-5(d)(1)(i): death on/after RBD → annual RMDs continue (at-least-as-rapidly),
  // plus (e)(2) full distribution in 2034. 2027: 100,000 / (37.1 − 2) = 2,849.00.
  it('10-year, decedent had begun RMDs: annual RMDs then all in year 10', () => {
    const e = entry({ rule: '10-year', hadBegunRMDs: 1 })
    expect(inheritedIraDistributionForYear(e, 2027, 37.1, 100_000).distribution).toBe(2_850) // ceil(100,000 / 35.1 = 2,849.00…); whole-dollar rounding, see computeRmdAmount
    expect(inheritedIraDistributionForYear(e, 2034, 37.1, 100_000).distribution).toBeCloseTo(100_000, 2)
  })

  // Traditional distributions are includible (§408(d)(1) / §72).
  it('traditional: taxableIncome = distribution', () => {
    const r = inheritedIraDistributionForYear(entry({}), 2025, 37.1, 100_000)
    expect(r.taxableIncome).toBeCloseTo(r.distribution, 6)
  })

  // §1.408A-6 Q&A-14(b): Roth IRA minimum distribution rules apply "as though the Roth IRA owner
  // died before his or her required beginning date" — so under the 10-year rule there is no
  // annual RMD in years 1-9 regardless of the owner's age. Q&A-14(a): the at-least-as-rapidly
  // rule of §401(a)(9)(B)(i) does not apply to Roth IRAs.
  it('inherited Roth, 10-year: no annual RMD in years 1-9 even if hadBegunRMDs is set', () => {
    const e = entry({ rule: '10-year', hadBegunRMDs: 1, sourceType: 'roth' })
    const r = inheritedIraDistributionForYear(e, 2026, 37.1, 100_000)
    expect(r.distribution).toBeCloseTo(0, 2)
    expect(r.taxableIncome).toBe(0)
    expect(inheritedIraDistributionForYear(e, 2034, 37.1, 100_000).distribution).toBeCloseTo(100_000, 2)
  })

  // Once the reduced LE reaches ≤ 1 the RMD is the whole balance (it can never exceed it).
  it('stretch: exhausted divisor distributes the whole balance, never more', () => {
    const e = entry({ decedentDeathYear: 2020, rule: 'stretch' })
    const r = inheritedIraDistributionForYear(e, 2025, 4.5, 100_000) // 4.5 − 4 = 0.5
    expect(r.distribution).toBeCloseTo(100_000, 2)
  })
})

// ───────────────────────────── Default path (shipped 2026 figures) ─────────────────────────────

// 2027 statutory figures, typed from Notice 2026-66 and Rev. Proc. 2026-24.
const LAW_2027 = {
  irs401kLimit: 25_500,
  irs401kCatchupLimit: 8_500,
  irs401kSuperCatchupLimit: 11_750,
  irsIraLimit: 7_500,
  irsIraCatchupLimit: 1_100,
  irs415cLimit: 75_000,
  irsHsaSelfLimit: 4_500,
  irsHsaFamilyLimit: 9_000,
  irsHsaCatchupLimit: 1_000,
  irsSimpleLimit: 17_500,
  irsSimpleCatchupLimit: 4_000,
  irsSimpleSuperCatchupLimit: 5_250,
  irs401aSeventeenLimit: 375_000,
  rothPhaseoutSingleLo: 158_000,
  rothPhaseoutSingleHi: 173_000,
  rothPhaseoutMFJLo: 250_000,
  rothPhaseoutMFJHi: 260_000,
  iraDeductionPhaseoutSingleLo: 83_000,
  iraDeductionPhaseoutSingleHi: 93_000,
  iraDeductionPhaseoutMFJLo: 133_000,
  iraDeductionPhaseoutMFJHi: 153_000,
  iraDeductionPhaseoutSpousalMFJLo: 250_000,
  iraDeductionPhaseoutSpousalMFJHi: 260_000,
} satisfies Partial<FireInputs>

describe('Defaults carry the 2027 statutory figures', () => {
  // Notice 2026-66, Rev. Proc. 2026-24 (see LAW_2027 above).
  it('DEF limit fields equal the 2027 statutory values', () => {
    for (const [k, v] of Object.entries(LAW_2027)) expect((DEF as FireInputs)[k as keyof FireInputs], k).toBe(v)
  })

  // Through the functions, using DEF only.
  it('eff401kLimit on defaults: 25,500 / 34,000 / 37,250', () => {
    expect(eff401kLimit(40, DEF)).toBe(25_500)
    expect(eff401kLimit(55, DEF)).toBe(34_000)
    expect(eff401kLimit(62, DEF)).toBe(37_250)
  })
  it('effSimpleLimit on defaults: 17,500 / 21,500 / 22,750', () => {
    expect(effSimpleLimit(40, DEF)).toBe(17_500)
    expect(effSimpleLimit(55, DEF)).toBe(21_500)
    expect(effSimpleLimit(62, DEF)).toBe(22_750)
  })
  it('rothEligible on defaults: single $165,000 → $4,000; MFJ $255,000 → $3,750', () => {
    // Single: 7,500 × (1 − 7,000/15,000) = 4,000. MFJ: 7,500 × 5,000/10,000 = 3,750.
    expect(rothEligible(165_000, 'single', 7_500, DEF)).toBe(4_000)
    expect(rothEligible(255_000, 'mfj', 7_500, DEF)).toBe(3_750)
  })
  it('sepIraContribution on defaults: $400,000 → $75,000', () => {
    expect(sepIraContribution(400_000, DEF)).toBeCloseTo(75_000, 2)
  })
})
