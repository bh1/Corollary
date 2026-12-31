import type { CalcInputs, ProjectionRow, StateCode } from '../types/index.js'
import { ACA_MEDICAID_FPL, ACA_CAP_PCTS, ACA_INDEXING_INCOME_GROWTH_DEFAULT, ACA_AGE_CURVE, MEDICARE_ELIGIBLE_AGE, ACA_FPL_CLIFF, FALLBACK_ACA_FPL_BASE, FALLBACK_ACA_FPL_PER_PERSON, ACA_FPL_BY_STATE } from '../constants/financial.js'
import { rothConverters, rothFillTarget } from './roth.js'
import { applyTradIraConversion } from './ira.js'
import { breakStartOf, currentRSUIncome, isOnBreakAt, isRetiredAt, bridgeTaxableIgnoringWindows, stateSnapshotOf, taxableYieldRates, withStateAt } from './tax.js'
import { ssCutFactor } from './ss.js'
import { yearOf } from '../utils/calendar.js'

/** True when the household typed its own MAGI and left the auto switch off. */
export function acaMagiIsManual(I: Pick<CalcInputs, 'acaMAGI' | 'acaMagiAuto'>): boolean {
  return Number(I.acaMagiAuto) !== 1 && I.acaMAGI > 0
}

export interface ACATier {
  label: string
  maxMAGI: number | null
  capPct: number
}

export interface ACAMagiComponents {
  bridgeIncome: number
  rothConversions: number
  ssInMagi: number
  capitalGains: number
  p1Salary: number
  p2Salary: number
  p1RSU: number
  p2RSU: number
}

export interface ACAResult {
  magi: number
  magiComponents: ACAMagiComponents
  fpl: number
  fplPct: number
  maxContribPct: number
  maxContrib: number
  benchmarkPremium: number
  subsidy: number | null
  netPremium: number | null
  medicaidEligible: boolean
  tiers: ACATier[]
}

/** The HHS guideline behind the household's poverty line. Alaska and Hawaii have their own, read from the
 *  selected state; every other state (and Custom or no state) uses the plan's 48-state figures. */
export function povertyGuidelineOf(I: CalcInputs): { base: number; perPerson: number; state: keyof typeof ACA_FPL_BY_STATE | null } {
  const sel = I.stateTaxSelection
  const code = sel && typeof sel === 'object' ? sel.state : null
  if (code === 'AK' || code === 'HI') return { ...ACA_FPL_BY_STATE[code], state: code }
  return { base: I.acaFPLBase || FALLBACK_ACA_FPL_BASE, perPerson: I.acaFPLPerPerson || FALLBACK_ACA_FPL_PER_PERSON, state: null }
}

/** Household Federal Poverty Line for the configured household size — shared by every
 *  FPL-based calc in this file so they can't drift apart. HHS's own published guideline
 *  table stops printing individual rows at size 8, but its own instructions say to keep
 *  adding fplPerPerson for each additional member beyond that — the table's own formula
 *  (fplBase + (size-1)×fplPerPerson) is what implements that "add per additional person"
 *  rule, so there is no real upper bound to cap size at; an 8-person cap here silently
 *  understated FPL (and therefore the subsidy) for any 9+-person household. */
export function calcFPL(I: CalcInputs): number {
  const size = acaHouseholdSizeOf(I)
  const { base, perPerson } = povertyGuidelineOf(I)
  return base + (size - 1) * perPerson
}

const lerp = (x: number, x0: number, y0: number, x1: number, y1: number): number =>
  y0 + (y1 - y0) * (x - x0) / (x1 - x0)

/**
 * Household maximum premium contribution as a share of MAGI, by FPL ratio.
 * Original ACA schedule — the ARP enhancements expired at the end of 2025, so both the
 * 100% FPL floor and the 400% FPL cliff apply. Shared with the subsidy-cliff chart so the
 * chart and the numbers beside it cannot drift apart.
 * Per IRC §36B / 26 CFR 1.36B-3(g), only the two end bands (100–133%, 300–400%) are flat —
 * the four interior bands each ramp linearly from a low to a high endpoint, not a flat step.
 * Rates are the 2027 indexed Applicable Percentage Table (IRS Rev. Proc. 2026-26 §3.01) —
 * the "original ACA schedule" restored after ARP's expiration is NOT the unindexed 2014
 * statutory figures (2%/9.5%); §36B(b)(3)(A)(ii) has re-indexed this table for premium and
 * income growth every year since 2014, ARP enhancement or not. Rates come from
 * inputs.acaCapPcts (carried by the figure migration); the FPL band edges themselves (1.0, 1.33,
 * 1.5, 2.0, 2.5, 3.0, 4.0) are the ACA's structural schedule and don't move year to year.
 */
export function acaContribCapPct(fplPct: number, capPcts: readonly number[] = ACA_CAP_PCTS): number {
  // 26 CFR 1.36B-3(g)(1): the interpolated percentage is "rounded to the nearest one-hundredth
  // of one percent" (0.0001), which is what the credit is computed from.
  return Math.round(applicablePctUnrounded(fplPct, capPcts) * 10_000) / 10_000
}

function applicablePctUnrounded(fplPct: number, capPcts: readonly number[]): number {
  const [below, at100, at133, at150, at200, at250, at300, above] = capPcts
  if (fplPct < 1.0)  return below
  if (fplPct < 1.33) return at100                                  // flat
  if (fplPct < 1.5)  return lerp(fplPct, 1.33, at133, 1.5, at150)   // ramp
  if (fplPct < 2.0)  return lerp(fplPct, 1.5, at150, 2.0, at200)    // ramp
  if (fplPct < 2.5)  return lerp(fplPct, 2.0, at200, 2.5, at250)    // ramp
  if (fplPct < 3.0)  return lerp(fplPct, 2.5, at250, 3.0, at300)    // ramp
  if (fplPct <= ACA_FPL_CLIFF / 100) return at300                                  // flat — 400% itself is still in-band
  return above
}

/**
 * Premium tax credits require household income between 100% and 400% of FPL, inclusive of
 * the 400% endpoint itself (IRC §36B(c)(1)(A) — the credit is unavailable only when income
 * "exceeds" 400%, not at exactly 400%). Below 100% there is no credit at all — Medicaid in
 * expansion states, the coverage gap elsewhere.
 */
/**
 * Medicaid expansion covers income that does not exceed 133% of the coverage year's poverty guideline, plus the 5-point
 * disregard (42 USC 1396a(a)(10)(A)(i)(VIII), 1396a(e)(14)(I)(i); 42 CFR 435.119), so 138% itself qualifies. The
 * premium tax credit reads the prior year's guideline (`calcFPL`); Medicaid reads the coverage year's, estimated as that
 * guideline indexed one year by inflation, as HHS indexes it by CPI each January.
 */
export function medicaidMagiLimit(I: CalcInputs): number {
  return Math.round(ACA_MEDICAID_FPL * calcFPL(I) * (1 + Math.max(0, I.inflation || 0)) * 100) / 100
}

export function medicaidEligibleAt(magi: number, I: CalcInputs): boolean {
  const limit = medicaidMagiLimit(I)
  return !!I.acaStateExpanded && limit > 0 && magi <= limit
}

/** Form 8962 line 5: income as a percentage of the poverty line drops its decimals before the applicable percentage is
 *  read. Eligibility (the 100% floor, the 400% cliff) still compares the exact ratio. */
export function form8962FplPct(fplPct: number): number {
  return Math.floor(fplPct * 100 + 1e-9) / 100
}

export function acaSubsidyEligible(fplPct: number): boolean {
  return fplPct >= 1.0 && fplPct <= ACA_FPL_CLIFF / 100
}

export function calcACASubsidy(
  I: CalcInputs,
  p1Retired = isRetiredAt(I.p1Age || 0, I.p1RetireAge),
  p2Retired = isRetiredAt(I.p2Age || 0, I.p2RetireAge),
): ACAResult {
  const fpl = calcFPL(I)

  // SS only counts toward ACA MAGI if it has started before Medicare age (65);
  // during a typical bridge, not-yet-claimed SS must be excluded or it wrongly
  // pushes MAGI over the 400% FPL cliff.
  const p1SSInAca = (I.p1SSAge || 67) < 65 ? (I.p1SS || 0) : 0
  const p2SSInAca = I.p2Enabled !== 0 && (I.p2SSAge || 67) < 65 ? (I.p2SS || 0) : 0
  // Unlike ordinary federal taxable income, ACA/PTC "modified AGI" is defined (IRC
  // §36B(d)(2)(B); Form 8962 instructions, Worksheet 1-1) as AGI plus the NONTAXABLE
  // portion of Social Security — since AGI already carries the taxable portion, the net
  // effect is that the FULL (100%) gross SS benefit counts toward ACA MAGI, never just the
  // ~0-85% fraction that's actually subject to federal income tax. Multiplying by
  // SS_TAXABLE_FRACTION (as this used to) imports the wrong rule from a different context.
  const ssInMagi = ssCutFactor(I, yearOf(I)) * (p1SSInAca + p2SSInAca)
  const p1InBreak = isOnBreakAt(I.p1Age || 0, breakStartOf(I, 'p1'), I.p1BreakEndAge)
  const p2InBreak = isOnBreakAt(I.p2Age || 0, breakStartOf(I, 'p2'), I.p2BreakEndAge)
  // A static one-time estimate, not an age-stepped loop like calcProjection — so unlike
  // that loop's break-return transition year, "in break → substitute, else → current
  // salary" is the correct simplification here.
  const p1WorkingSalary = p1Retired ? 0 : (p1InBreak ? (I.p1BreakIncome || 0) : (I.p1Salary || 0))
  const p2WorkingSalary = (p2Retired || I.p2Enabled === 0) ? 0 : (p2InBreak ? (I.p2BreakIncome || 0) : (I.p2Salary || 0))
  const p1RSU = p1Retired ? 0 : currentRSUIncome(I).p1
  const p2RSU = p2Retired ? 0 : currentRSUIncome(I).p2
  // A modelled taxable-account yield replaces the capital gains estimate: today's balance times the yield.
  const yr = taxableYieldRates(I)
  const yieldRate = yr.qualified + yr.ordinary
  const taxableNow = (I.p1TaxableBalance || 0) + (I.p2Enabled === 0 ? 0 : (I.p2TaxableBalance || 0))
  // The taxable part of each person's Traditional IRA conversion, capped at today's balance as the projection caps it.
  const iraConversion = (p: 'p1' | 'p2'): number => (p === 'p2' && I.p2Enabled === 0 ? 0
    : applyTradIraConversion(I[`${p}TradIraBalance`] || 0, I[`${p}TradIraBasis`] || 0, I[`${p}TradIraConvertAmt`] || 0, yearOf(I),
      (I[`${p}SepIraBalance`] || 0) + (I[`${p}SimpleIraBalance`] || 0)).taxable)
  // A fill-to-target plan ignores the fixed amounts, and its yearly solve has no static equivalent.
  const ladder = rothFillTarget(I) > 0 ? 0 : rothConverters(I).reduce((s, c) => s + c.amount, 0)
  const magiComponents: ACAMagiComponents = {
    bridgeIncome: bridgeTaxableIgnoringWindows(I),
    rothConversions: ladder + iraConversion('p1') + iraConversion('p2'),
    ssInMagi,
    capitalGains: yieldRate > 0 ? yieldRate * taxableNow : (I.acaCapitalGains || 0),
    p1Salary: p1WorkingSalary,
    p2Salary: p2WorkingSalary,
    p1RSU,
    p2RSU,
  }
  const magi = acaMagiIsManual(I)
    ? I.acaMAGI
    : Object.values(magiComponents).reduce((sum, v) => sum + v, 0)

  const fplPct = fpl > 0 ? magi / fpl : 0
  const medicaidEligible = medicaidEligibleAt(magi, I)

  const capPcts = I.acaCapPcts || ACA_CAP_PCTS
  const maxContribPct = acaContribCapPct(form8962FplPct(fplPct), capPcts)
  const maxContrib = magi * maxContribPct
  const benchmarkPremium = I.benchmarkPremium || 0
  const eligible   = acaSubsidyEligible(fplPct) && benchmarkPremium > 0
  const subsidy    = eligible ? Math.max(0, benchmarkPremium - maxContrib) : null
  const netPremium = eligible ? Math.max(0, benchmarkPremium - (subsidy || 0)) : null

  // capPct here is each tier's ENDING rate (the value at maxMAGI, its ceiling) — the four
  // interior bands ramp linearly, so this is what "Max out-of-pocket" (maxMAGI × capPct,
  // ACAHealthcare.tsx) needs to stay internally consistent, not the band's starting rate.
  const [, at100, , at150, at200, at250, at300] = capPcts
  const tiers: ACATier[] = [
    { label: 'Below 100% FPL — no subsidy', maxMAGI: fpl, capPct: 0 },
    { label: '100–133% FPL',  maxMAGI: fpl * 1.33, capPct: at100 },
    { label: '133–150% FPL',  maxMAGI: fpl * 1.5,  capPct: at150 },
    { label: '150–200% FPL',  maxMAGI: fpl * 2.0,  capPct: at200 },
    { label: '200–250% FPL',  maxMAGI: fpl * 2.5,  capPct: at250 },
    { label: '250–300% FPL',  maxMAGI: fpl * 3.0,  capPct: at300 },
    { label: '300–400% FPL',  maxMAGI: fpl * (ACA_FPL_CLIFF / 100),  capPct: at300 },
    { label: '400%+ FPL — no subsidy', maxMAGI: null, capPct: 0 },
  ]

  return { magi, magiComponents, fpl, fplPct, maxContribPct, maxContrib, benchmarkPremium, subsidy, netPremium, medicaidEligible, tiers }
}

/**
 * Share of the household benchmark premium that applies to whoever is actually enrolled.
 * The SLCSP is priced for every enrolled member, so a year where only one spouse is on a
 * marketplace plan (the other still working, or already on Medicare) is benchmarked on that
 * person alone — approximated by their share of the two flat HCCost estimates. MAGI and
 * FPL stay joint-household either way (a joint return). 1 when both are enrolled or P2 is
 * disabled.
 */
export function acaBenchmarkShare(I: CalcInputs, p1Enrolled: boolean, p2Enrolled: boolean): number {
  if ((p1Enrolled && p2Enrolled) || I.p2Enabled === 0) return 1
  const p1Cost = I.p1HCCost || 0
  const p2Cost = I.p2HCCost || 0
  const total = p1Cost + p2Cost
  if (total <= 0) return 0.5
  return (p1Enrolled ? p1Cost : p2Cost) / total
}

/** How a future year's premium schedule differs from the 2027 one. All 1 = today's dollars. */
export interface AcaScale {
  /** Share of the household benchmark that applies to whoever is enrolled (acaBenchmarkShare). */
  benchmarkShare?: number
  /** Premium growth to that year (healthcareInflationExcess compounded). Grows the benchmark only. */
  healthcareGrowth?: number
  /** Multiplier on the Applicable Percentage Table's caps for that year (acaScaleAt). */
  capIndex?: number
}

/**
 * Premium growth and Applicable Percentage indexing `yearsOut` years from now, in the model's
 * constant real dollars. Premiums grow healthcareInflationExcess a year above inflation; the
 * caps are indexed by premium growth over income growth (IRC §36B(b)(3)(A)(ii)), so they grow
 * by the gap between that excess and acaIndexingIncomeGrowth. Not floored — the statutory
 * ratio can fall too. FPL itself needs no scaling: it tracks inflation, as MAGI does here.
 */
export function acaScaleAt(I: Pick<CalcInputs, 'healthcareInflationExcess' | 'acaIndexingIncomeGrowth'>, yearsOut: number): Required<Pick<AcaScale, 'healthcareGrowth' | 'capIndex'>> {
  const premiumGrowth = 1 + (I.healthcareInflationExcess || 0)
  const incomeGrowth = 1 + (I.acaIndexingIncomeGrowth ?? ACA_INDEXING_INCOME_GROWTH_DEFAULT)
  return {
    healthcareGrowth: Math.pow(premiumGrowth, yearsOut),
    capIndex: Math.pow(premiumGrowth / incomeGrowth, yearsOut),
  }
}

/**
 * Net ACA premium for an explicit MAGI, reusing the same FPL/subsidy schedule as
 * calcACASubsidy. Used by the projection loop to price each year's actual income —
 * calcACASubsidy itself estimates one steady-state MAGI from static plan inputs, which
 * is what the ACA tab needs but not what a year-by-year simulation should price against.
 * Caller must confirm I.benchmarkPremium > 0 before calling — with no benchmark premium
 * there is nothing to discount from, so there is no useful number to return.
 */
export function acaNetPremiumForMagi(magi: number, I: CalcInputs, scale: AcaScale = {}): number {
  const { benchmarkShare = 1, healthcareGrowth = 1, capIndex = 1 } = scale
  const fpl = calcFPL(I)
  const fplPct = fpl > 0 ? magi / fpl : 0
  // Only the benchmark grows with premiums. What a subsidized household pays is a share of
  // MAGI, which is flat in real dollars, so the capped amount must not be grown again.
  const benchmarkPremium = (I.benchmarkPremium || 0) * benchmarkShare * healthcareGrowth

  if (medicaidEligibleAt(magi, I)) return 0
  if (!acaSubsidyEligible(fplPct)) return benchmarkPremium

  const maxContrib = magi * acaContribCapPct(form8962FplPct(fplPct), I.acaCapPcts || ACA_CAP_PCTS) * capIndex
  return Math.min(benchmarkPremium, maxContrib)
}

/** Age-rating factor (federal default curve, age 21 = 1.000). Ages clamp to the curve's ends. */
export function acaAgeFactor(age: number): number {
  const i = Math.min(Math.max(Math.floor(age || 0), 0), ACA_AGE_CURVE.length - 1)
  return ACA_AGE_CURVE[i]!
}

/** A premium quoted at `ageNow`, restated for the same plan at `ageAtEnroll`, in today's real
 *  dollars. Identity in a community-rated state, where premiums don't vary by age. */
export function acaBenchmarkAtAge(quote: number, ageNow: number, ageAtEnroll: number, ageRated = true): number {
  if (!ageRated || quote <= 0) return Math.max(0, quote)
  return quote * acaAgeFactor(ageAtEnroll) / acaAgeFactor(ageNow)
}

/** Tax-household size: the filer, plus a partner when enabled, plus dependents. */
export function acaHouseholdSizeFor(p2Enabled: boolean, dependents: number): number {
  return (p2Enabled ? 2 : 1) + Math.max(0, Math.floor(dependents || 0))
}

/** The household size the poverty line uses: the entered size, or — while it is blank — the
 *  filer plus a partner when one is on the plan. */
export function acaHouseholdSizeOf(I: Pick<CalcInputs, 'acaHouseholdSize' | 'p2Enabled'>): number {
  return Math.max(1, I.acaHouseholdSize || acaHouseholdSizeFor(I.p2Enabled !== 0, 0))
}

/**
 * The age a person reaches in the year their working partner retires, when they are covered by
 * that partner's employer plan until then; 0 when they aren't covered (flag off, partner not in
 * the plan, or the partner has already retired). Before this age they cost nothing and are not
 * on the marketplace, so their enrollment age is the later of this, their retire age and today's age.
 */
export function acaCoverageEndsAtAge(
  I: Pick<CalcInputs, 'p1CoveredByPartnerPlan' | 'p2CoveredByPartnerPlan' | 'p2Enabled' | 'p1Age' | 'p2Age' | 'p1RetireAge' | 'p2RetireAge'>,
  person: 'p1' | 'p2',
): number {
  const covered = person === 'p1' ? I.p1CoveredByPartnerPlan === 1 && I.p2Enabled !== 0 : I.p2CoveredByPartnerPlan === 1 && I.p2Enabled !== 0
  if (!covered) return 0
  const [age, partnerAge, partnerRetire] = person === 'p1' ? [I.p1Age, I.p2Age, I.p2RetireAge] : [I.p2Age, I.p1Age, I.p1RetireAge]
  const yearsToPartnerRetire = (partnerRetire || 0) - (partnerAge || 0)
  return yearsToPartnerRetire > 0 ? (age || 0) + yearsToPartnerRetire : 0
}

type EnrollInputs = Parameters<typeof acaCoverageEndsAtAge>[0]

/** Age a person first buys a marketplace plan, or null when they never do (Medicare by then, or not in the plan). */
export function acaEnrollAge(I: EnrollInputs, person: 'p1' | 'p2'): number | null {
  if (person === 'p2' && I.p2Enabled === 0) return null
  const at = Math.max(I[`${person}Age`] || 0, I[`${person}RetireAge`] || 0, acaCoverageEndsAtAge(I, person))
  return at < MEDICARE_ELIGIBLE_AGE ? at : null
}

/** Years from today to the first year anyone is on a marketplace plan, or null when nobody ever is. */
export function acaFirstYearIndex(I: EnrollInputs): number | null {
  const waits = (['p1', 'p2'] as const).flatMap(p => {
    const at = acaEnrollAge(I, p)
    return at === null ? [] : [at - (I[`${p}Age`] || 0)]
  })
  return waits.length > 0 ? Math.min(...waits) : null
}

/** The state lived in when marketplace cover starts, after any planned move; today's when nobody enrolls. */
export function acaStateCodeOf(I: CalcInputs): StateCode | null {
  return stateSnapshotOf(withStateAt(I, acaFirstYearIndex(I) ?? 0))?.state ?? null
}

/** Whether being on their partner's employer plan would keep this person off the marketplace for a year or more. */
export function partnerPlanCanCover(I: EnrollInputs, person: 'p1' | 'p2'): boolean {
  if (I.p2Enabled === 0) return false
  const own = acaEnrollAge({ ...I, p1CoveredByPartnerPlan: 0, p2CoveredByPartnerPlan: 0 }, person)
  return own !== null && acaCoverageEndsAtAge({ ...I, p1CoveredByPartnerPlan: 1, p2CoveredByPartnerPlan: 1 }, person) > own
}

export interface AcaSuggestion {
  /** Age each person first buys a marketplace plan, or null when they never do (Medicare by then, or disabled). */
  enrollAge: { p1: number | null; p2: number | null }
  benchmarkP1: number
  benchmarkP2: number
  /** Everyone's benchmark summed — the value for FireInputs.benchmarkPremium. */
  benchmarkPremium: number
  /** Household net premium at `magi`, after the credit. */
  netPremium: number
  p1HCCost: number
  p2HCCost: number
}

/**
 * Turns the entered quotes (acaQuoteP1/P2/Other, each as of today) into the numbers the engine
 * reads: a benchmark aged to each person's enrollment year, and flat per-person premiums split by
 * those same age-rated benchmarks, so the engine's single-enrollee share (acaBenchmarkShare)
 * follows the age curve instead of a hand-typed split.
 */
export function acaSuggest(I: CalcInputs, magi: number, ageRated = true): AcaSuggestion {
  const p1 = acaEnrollAge(I, 'p1')
  const p2 = acaEnrollAge(I, 'p2')
  const benchmarkP1 = p1 === null ? 0 : acaBenchmarkAtAge(I.acaQuoteP1 || 0, I.p1Age, p1, ageRated)
  const benchmarkP2 = p2 === null ? 0 : acaBenchmarkAtAge(I.acaQuoteP2 || 0, I.p2Age, p2, ageRated)
  const own = benchmarkP1 + benchmarkP2
  // Others on the plan (dependents) ride on an adult's marketplace plan: the projection prices them only in years an
  // adult is enrolled, so with no adult enrolling there is no premium to suggest.
  const benchmarkPremium = own > 0 ? Math.round(own + Math.max(0, I.acaQuoteOther || 0)) : 0
  const netPremium = benchmarkPremium > 0 ? acaNetPremiumForMagi(magi, { ...I, benchmarkPremium }) : 0
  const share1 = own > 0 ? benchmarkP1 / own : 0
  return {
    enrollAge: { p1, p2 },
    benchmarkP1: Math.round(benchmarkP1),
    benchmarkP2: Math.round(benchmarkP2),
    benchmarkPremium,
    netPremium: Math.round(netPremium),
    p1HCCost: Math.round(netPremium * share1),
    p2HCCost: Math.round(netPremium * (own > 0 ? 1 - share1 : 0)),
  }
}

/**
 * The ACA tab's headline: the first year anyone is on a marketplace plan, priced by the same engine
 * rows as the by-year table. `priced` is the plan restated in that year's real dollars: the benchmark
 * scaled to who is enrolled and grown with premiums, the caps indexed (acaScaleAt). A MAGI of 0 means
 * "no override" to calcACASubsidy, so the row's MAGI is floored at $1.
 */
export function acaHeadline(I: CalcInputs, proj: readonly ProjectionRow[]) {
  const p2on = I.p2Enabled !== 0
  const acaRows = proj.filter(r => r.acaApplies)
  const first: ProjectionRow | undefined = acaRows[0]
  const firstIndex = first ? proj.indexOf(first) : 0
  const share = first ? acaBenchmarkShare(I, first.p1OnAca, p2on && first.p2OnAca) : 1
  const { healthcareGrowth, capIndex } = acaScaleAt(I, firstIndex)
  const priced: CalcInputs = {
    ...withStateAt(I, firstIndex),
    benchmarkPremium: (I.benchmarkPremium || 0) * share * healthcareGrowth,
    acaCapPcts: (I.acaCapPcts || ACA_CAP_PCTS).map(p => p * capIndex) as CalcInputs['acaCapPcts'],
  }
  const sub = calcACASubsidy(acaMagiIsManual(I) || !first ? priced : { ...priced, acaMagiAuto: 0 as const, acaMAGI: Math.max(1, first.acaMagi) })
  const p1Total = acaRows.reduce((s, r) => s + (r.p1OnAca ? r.p1hc : 0), 0)
  const p2Total = acaRows.reduce((s, r) => s + (p2on && r.p2OnAca ? r.p2hc : 0), 0)
  return {
    p2on, acaRows, first, firstIndex, share, healthcareGrowth, capIndex, priced, sub,
    p1Total, p2Total, totalBridge: p1Total + p2Total,
    magiIsAuto: !acaMagiIsManual(I), noAcaYears: !first && !acaMagiIsManual(I),
  }
}
