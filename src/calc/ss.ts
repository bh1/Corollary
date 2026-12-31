import {
  RIB_LIM_PIA_SHARE, SURVIVOR_BENEFIT_MIN_AGE, SURVIVOR_BENEFIT_MIN_FACTOR,
  SS_EARNINGS_TEST_LOWER, SS_EARNINGS_TEST_HIGHER, SS_EARNINGS_TEST_RATIO_BEFORE_FRA, SS_EARNINGS_TEST_RATIO_FRA_YEAR,
} from '../constants/financial.js'
import type { CalcInputs } from '../types/index.js'
import { clampAge, projectionYears } from './bounds.js'
import { yearOf } from '../utils/calendar.js'

/** Full Retirement Age by birth year (in decimal years, e.g. 66.5 = 66yr 6mo) for a worker's
 *  own retirement benefit. Survivor benefits use calcSurvivorFRA, a different table. */
export function calcFRA(birthYear: number): number {
  if (birthYear <= 1937) return 65
  if (birthYear === 1938) return 65 + 2 / 12
  if (birthYear === 1939) return 65 + 4 / 12
  if (birthYear === 1940) return 65 + 6 / 12
  if (birthYear === 1941) return 65 + 8 / 12
  if (birthYear === 1942) return 65 + 10 / 12
  if (birthYear <= 1954) return 66
  if (birthYear === 1955) return 66 + 2 / 12
  if (birthYear === 1956) return 66 + 4 / 12
  if (birthYear === 1957) return 66 + 6 / 12
  if (birthYear === 1958) return 66 + 8 / 12
  if (birthYear === 1959) return 66 + 10 / 12
  return 67 // born 1960+
}

/** Full Retirement Age for a widow(er)'s benefit by the survivor's birth year (20 CFR
 *  404.409(b)): the worker schedule runs two birth years behind, so someone born in 1960 is
 *  66yr 8mo, not 67, and the table reaches 67 only for births in 1962 and later. */
export function calcSurvivorFRA(birthYear: number): number {
  if (birthYear <= 1939) return 65
  if (birthYear <= 1944) return 65 + (birthYear - 1939) * 2 / 12
  if (birthYear <= 1956) return 66
  if (birthYear <= 1961) return 66 + (birthYear - 1956) * 2 / 12
  return 67
}

/**
 * Fraction of the deceased's benefit a widow(er) receives, by the age the widow(er) benefit
 * starts relative to their own survivor FRA (POMS RS 00615.301), not their own retirement
 * claiming age. SSA's survivor reduction is linear in dollars per month from 71.5% at
 * age 60 (the earliest survivor benefits can start) up to 100% at FRA.
 */
export function survivorBenefitFactor(startAge: number, fra: number): number {
  if (startAge >= fra) return 1
  if (startAge <= SURVIVOR_BENEFIT_MIN_AGE) return SURVIVOR_BENEFIT_MIN_FACTOR
  const span = fra - SURVIVOR_BENEFIT_MIN_AGE
  return span > 0
    ? SURVIVOR_BENEFIT_MIN_FACTOR + (startAge - SURVIVOR_BENEFIT_MIN_AGE) / span * (1 - SURVIVOR_BENEFIT_MIN_FACTOR)
    : 1
}

/**
 * What a widow(er) receives once both benefits have started: the greater of their own benefit
 * or the deceased's benefit, reduced for starting the survivor benefit before the survivor's
 * own FRA. Never less than the survivor's own benefit: a survivor benefit tops up, it never
 * displaces.
 *
 * `deceased` (claiming age and FRA of the deceased) turns on the widow(er)'s limit (RIB-LIM,
 * POMS RS 00615.320). When the deceased claimed before FRA, the survivor's base is the
 * deceased's PIA, not their reduced benefit, and the result is capped at the greater of that
 * reduced benefit or 82.5% of PIA. Without it, or when the deceased claimed at or after FRA,
 * the base is the deceased's actual benefit (delayed credits pass through to the survivor).
 */
export function survivorSSBenefit(
  deceasedBenefit: number,
  survivorOwnBenefit: number,
  survivorFRA: number,
  survivorStartAge: number,
  deceased?: { claimAge: number; fra: number },
): number {
  return survivorSSParts(deceasedBenefit, survivorOwnBenefit, survivorFRA, survivorStartAge, deceased).result
}

/** The steps `survivorSSBenefit` takes: the age factor, and, when the deceased claimed before FRA, the PIA and the RIB-LIM cap. */
export function survivorSSParts(
  deceasedBenefit: number,
  survivorOwnBenefit: number,
  survivorFRA: number,
  survivorStartAge: number,
  deceased?: { claimAge: number; fra: number },
) {
  const factor = survivorBenefitFactor(survivorStartAge, survivorFRA)
  if (!deceased || deceased.claimAge >= deceased.fra) {
    return { factor, rib: false as const, pia: null, limit: null, result: Math.max(survivorOwnBenefit, deceasedBenefit * factor) }
  }
  const pia = estimatePIA(deceasedBenefit, deceased.claimAge, deceased.fra)
  const limit = Math.max(deceasedBenefit, RIB_LIM_PIA_SHARE * pia)
  return { factor, rib: true as const, pia, limit, result: Math.max(survivorOwnBenefit, Math.min(pia * factor, limit)) }
}

export type SurvivorSSSchedule = ReturnType<typeof survivorSSSchedule>

/**
 * A widow(er)'s Social Security after the other partner dies, as two benefits that start
 * independently (POMS RS 00615.301): their own retirement benefit from their own claiming age,
 * and the widow(er) benefit from `startAge`. Each year pays the larger of the two that have
 * started (survivorSSAt).
 *
 * The widow(er) benefit is figured from the deceased's benefit if they had claimed by the
 * age they died, with the widow(er)'s limit when that claim was early. A deceased who never
 * claimed leaves their PIA, plus the delayed credits earned up to death (to 70 at most), with
 * no early reduction and no limit.
 *
 * The start age is the one, from the later of 60 and the age widowed up to the survivor's FRA,
 * that pays the most in total (undiscounted, in today's dollars) through the survivor's life
 * expectancy, own benefit included, so starting the survivor benefit early and switching to
 * one's own at 70 is found when it pays more. `widowAge` is the survivor's age in the first
 * year after the death; `deceasedDeathAge` is the deceased's age in their last year alive.
 */
export function survivorSSSchedule(I: CalcInputs, surv: 'p1' | 'p2', widowAge: number, deceasedDeathAge: number) {
  const dies = surv === 'p1' ? 'p2' : 'p1'
  const decBenefit = I[`${dies}SS`] || 0
  const decClaim = I[`${dies}SSAge`] || 67
  const decFRA = calcFRA(I[`${dies}BirthYear`])
  const claimed = deceasedDeathAge >= decClaim
  const decPIA = estimatePIA(decBenefit, decClaim, decFRA)
  const credit = claimed ? 1 : Math.max(1, ownBenefitFactor(Math.min(deceasedDeathAge, 70), decFRA))
  const base = claimed ? decBenefit : decPIA * credit
  const own = I[`${surv}SS`] || 0
  const ownClaimAge = I[`${surv}SSAge`] || 67
  const survivorFRA = calcSurvivorFRA(I[`${surv}BirthYear`])
  const life = clampAge(I[`${surv}LifeExp`] || 90, 90)
  const partsAt = (s: number) => survivorSSParts(base, 0, survivorFRA, s, claimed ? { claimAge: decClaim, fra: decFRA } : undefined)
  const lo = Math.max(SURVIVOR_BENEFIT_MIN_AGE, widowAge)
  const hi = Math.max(lo, Math.ceil(survivorFRA))
  const from = Math.max(widowAge, Math.min(lo, ownClaimAge), 0)
  let best = { startAge: lo, parts: partsAt(lo), total: -1 }
  for (let s = lo; s <= hi; s++) {
    const parts = partsAt(s)
    let total = 0
    for (let a = from; a <= life; a++) total += Math.max(a >= ownClaimAge ? own : 0, a >= s ? parts.result : 0)
    if (total > best.total) best = { startAge: s, parts, total }
  }
  const { parts, startAge } = best
  return {
    startAge, wib: parts.result, own, ownClaimAge, survivorFRA, widowAge,
    claimed, base, decBenefit, decClaim, decFRA, decPIA, credit, deceasedDeathAge,
    factor: parts.factor, rib: parts.rib, pia: parts.pia, limit: parts.limit,
    result: Math.max(own, parts.result),
  }
}

/** What the survivor collects at `survAge`: the larger of their own benefit and the widow(er) benefit, each only once it has started. */
export function survivorSSAt(s: SurvivorSSSchedule, survAge: number): number {
  return Math.max(survAge >= s.ownClaimAge ? s.own : 0, survAge >= s.startAge ? s.wib : 0)
}

/** The claiming age a benefit is priced at: retirement benefits can't start before 62, so an earlier entry counts as 62.
 *  A blank age (0) passes through. Ages past 70 need nothing here, since the delayed credits stop there. */
export const pricedClaimAge = (claimAge: number): number => (claimAge > 0 ? Math.max(SS_EARLIEST_CLAIM_AGE, claimAge) : claimAge)

/**
 * Benefit factor relative to PIA for a worker's own retirement benefit, by claiming age and
 * FRA. SSA's own-benefit schedule: early reduction in two tiers (5/9% per month for the first
 * 36 months, 5/12% per month beyond that), delayed credits of 2/3% per month capped at 70.
 */
export function ownBenefitFactor(claimAge: number, fra: number): number {
  const monthsFromFRA = Math.round((pricedClaimAge(claimAge) - fra) * 12)
  if (monthsFromFRA >= 0) {
    const creditMonths = Math.min(monthsFromFRA, Math.round((70 - fra) * 12))
    return 1 + creditMonths * (2 / 3 / 100)
  }
  const monthsEarly = -monthsFromFRA
  const tier1 = Math.min(monthsEarly, 36) * (5 / 9 / 100)
  const tier2 = Math.max(0, monthsEarly - 36) * (5 / 12 / 100)
  return 1 - tier1 - tier2
}

/**
 * A benefit entered for claiming at `fromAge`, restated in whole dollars for claiming at `toAge`. Ages outside 62–70 count
 * as the nearer end, the range benefits can start in. Unchanged when there is no benefit or either age is blank.
 */
export function rescaleSSBenefit(benefit: number, fromAge: number, toAge: number, fra: number): number {
  if (!(benefit > 0) || !(fromAge > 0) || !(toAge > 0)) return benefit
  const factorAt = (age: number): number => ownBenefitFactor(Math.min(SS_LATEST_CLAIM_AGE, Math.max(SS_EARLIEST_CLAIM_AGE, age)), fra)
  const ratio = factorAt(toAge) / factorAt(fromAge)
  return ratio === 1 ? benefit : Math.round(benefit * ratio)
}

/**
 * PIA back-calculated from a stored claiming-age benefit — SS inputs hold the benefit
 * already adjusted for the claiming age entered, not the raw age-67 PIA a spousal or
 * survivor calculation needs as its base.
 */
export function estimatePIA(benefitAtClaimAge: number, claimAge: number, fra: number): number {
  const factor = ownBenefitFactor(claimAge, fra)
  return factor > 0 ? benefitAtClaimAge / factor : benefitAtClaimAge
}

/**
 * Age-reduction multiplier applied to the spousal excess: 1.0 at or after the receiving
 * spouse's own FRA, falling as they claim earlier. It is not a share of PIA — the 50% of the
 * higher earner's PIA is applied separately in `spousalSSBenefit`. Unlike a worker's own
 * benefit, spousal benefits earn no delayed credit past FRA. SSA's reduction is steeper than
 * the worker schedule: 25/36% per month for the first 36 months early, 5/12% per month beyond
 * that (a max 25% cut at 36 months, vs. 20% for a worker's own).
 */
export function spousalBenefitFactor(claimAge: number, fra: number): number {
  if (claimAge >= fra) return 1
  const monthsEarly = Math.round((fra - pricedClaimAge(claimAge)) * 12)
  const tier1 = Math.min(monthsEarly, 36) * (25 / 36 / 100)
  const tier2 = Math.max(0, monthsEarly - 36) * (5 / 12 / 100)
  return 1 - tier1 - tier2
}

/**
 * What a spouse actually receives under SSA's excess method: their own benefit plus the
 * "excess" — half the higher earner's PIA minus the spouse's own PIA, floored at zero —
 * with only the excess reduced for the age the spousal entitlement starts. Comparing PIAs
 * (not benefits) matters: delayed credits and early reductions on the spouse's own record
 * neither absorb the excess nor inflate it. `spousalStartAge` is the spouse's age when both
 * partners have filed, not simply their own claiming age.
 */
export function spousalSSBenefit(
  higherEarnerPIA: number,
  ownBenefit: number,
  ownPIA: number,
  ownFRA: number,
  spousalStartAge: number,
): number {
  const excess = Math.max(0, higherEarnerPIA * 0.5 - ownPIA)
  return ownBenefit + excess * spousalBenefitFactor(spousalStartAge, ownFRA)
}

/**
 * The spouse's age at the moment a spousal entitlement can begin: the later of their own
 * filing and the other partner's filing, since SSA cannot pay a spousal benefit on a record
 * not yet claimed. Mirrors the projection's own "filed" test (current age + years elapsed).
 * With either current age unknown it falls back to the spouse's own claiming age.
 */
function spousalStartAge(selfClaimAge: number, selfAge: number, otherClaimAge: number, otherAge: number): number {
  if (!selfAge || !otherAge) return selfClaimAge
  return Math.max(selfClaimAge, selfAge + (otherClaimAge - otherAge))
}

export type SSPartner = 'p1' | 'p2'

/**
 * A partner's Full Retirement Age. The stored birth year wins; the current age is the
 * fallback, so every SS surface (the projection, FIRE number and the optimizer tab) derives
 * FRA the same way instead of one of them silently treating a missing birth year as 1937.
 */
export function fraFor(I: CalcInputs, who: SSPartner): number {
  const birthYear = who === 'p1' ? I.p1BirthYear : I.p2BirthYear
  const age = who === 'p1' ? I.p1Age : I.p2Age
  return calcFRA(birthYear || (I.currentYear || 0) - (age || 0))
}

/**
 * Each partner's two possible benefit levels once they claim: `own` (their own record
 * alone) and `spousal` (topped up to half the other partner's PIA where that is larger).
 * A spousal top-up is only actually payable once the other partner has filed for their own
 * benefit, so the choice between the two is made per projection year by claimedSSBenefit,
 * not here. Shared by calcProjection's per-year loop and the steady-state FIRE-number
 * estimates in fire.ts.
 */
export function householdSSBenefits(I: CalcInputs): {
  p1: { own: number; spousal: number }
  p2: { own: number; spousal: number }
} {
  const p2on  = I.p2Enabled !== 0
  const p1Own = I.p1SS || 0
  const p2Own = p2on ? (I.p2SS || 0) : 0
  const p1FRA = fraFor(I, 'p1')
  const p2FRA = p2on ? fraFor(I, 'p2') : 0
  const p1PIA = estimatePIA(p1Own, I.p1SSAge, p1FRA)
  const p2PIA = p2on ? estimatePIA(p2Own, I.p2SSAge, p2FRA) : 0
  return {
    p1: {
      own: p1Own,
      spousal: p2on
        ? spousalSSBenefit(p2PIA, p1Own, p1PIA, p1FRA, spousalStartAge(I.p1SSAge, I.p1Age, I.p2SSAge, I.p2Age))
        : p1Own,
    },
    p2: {
      own: p2Own,
      spousal: p2on
        ? spousalSSBenefit(p1PIA, p2Own, p2PIA, p2FRA, spousalStartAge(I.p2SSAge, I.p2Age, I.p1SSAge, I.p1Age))
        : p2Own,
    },
  }
}

/**
 * The benefit a partner actually receives in a given year: nothing until they have filed,
 * their own benefit until the other partner has also filed, and the spousal top-up only
 * once both have filed — SSA cannot pay a spousal benefit on a record the primary worker
 * has not yet claimed.
 */
export function claimedSSBenefit(
  partner: { own: number; spousal: number },
  selfFiled: boolean,
  otherFiled: boolean,
): number {
  if (!selfFiled) return 0
  return otherFiled ? partner.spousal : partner.own
}

/**
 * The share of every Social Security payment made in calendar `year` under the optional benefit
 * cut: 1 before `ssCutYear`, with the switch off or with no cut, `ssCutPayablePct` (held to [0, 1]) from then on. A
 * cut year of 0, or a non-finite or negative stored value in either field, means no cut.
 */
export function ssCutFactor(I: Pick<CalcInputs, 'ssCutEnabled' | 'ssCutYear' | 'ssCutPayablePct'>, year: number): number {
  const cutYear = I.ssCutYear
  const pct = I.ssCutPayablePct
  if (Number(I.ssCutEnabled) !== 1 || !Number.isFinite(cutYear) || !(cutYear > 0) || !Number.isFinite(pct) || pct < 0 || year < cutYear) return 1
  return Math.min(1, pct)
}

/** The cut factor for the steady-state estimates (fire.ts), which stand for every year once both
 *  partners have filed: the cut counts if it starts by the projection's last year. */
export function ssSteadyCutFactor(I: CalcInputs): number {
  return ssCutFactor(I, yearOf(I) + projectionYears(I))
}

/**
 * Benefit withheld under the retirement earnings test (42 U.S.C. §403(b), (f)): $1 for every `ratio` dollars of
 * `earned` above `exempt`, never more than `payable` (the benefit actually payable in the months the test covers).
 */
export function earningsTestWithheld(earned: number, exempt: number, ratio: number, payable: number): number {
  if (!(payable > 0) || !(earned > exempt) || !(ratio > 0)) return 0
  return Math.min(payable, (earned - exempt) / ratio)
}

/** The FRA is rarely a whole number of years and the engine steps whole ages, so the "FRA year" is the one in which the
 *  person's age first reaches the FRA rounded up (66 and 8 months → the year they turn 67). */
export const fraYearAge = (fra: number): number => Math.ceil(fra - 1e-9)

/** The birth month is not an input, so in the FRA year the FRA month is taken to fall mid-year: half the year's earnings
 *  and half the year's benefit fall before it. */
const FRA_YEAR_SHARE_BEFORE_FRA = 0.5

/** A partner's benefit levels after the months withheld by the earnings test are credited back at FRA: the benefit is
 *  recomputed as if it had been claimed `withheldMonths` later. */
export function creditedBenefits(I: CalcInputs, who: SSPartner, withheldMonths: number): { own: number; spousal: number } {
  const { pia, claimAge, fra } = ssPIAParts(I, who)
  const effectiveAge = claimAge + withheldMonths / 12
  const swept = { ...I, [`${who}SS`]: pia * ownBenefitFactor(effectiveAge, fra), [`${who}SSAge`]: effectiveAge } as CalcInputs
  return householdSSBenefits(swept)[who]
}

export const SS_EARLIEST_CLAIM_AGE = 62
export const SS_LATEST_CLAIM_AGE = 70

export interface EarningsTestYear {
  /** What is actually paid this year, after withholding (or, after the FRA year, with the withheld months credited back). */
  paid: number
  withheld: number
  /** Cumulative whole months of benefit withheld so far. */
  months: number
}

/**
 * One year of the earnings test for one partner who has filed. `scheduled` is the benefit the plan would pay with no test
 * (own or spousal level, after any benefit cut); `earned` is the year's wages and net self-employment earnings.
 * Before the FRA year: $1 per $2 over the lower exempt amount. In the FRA year: $1 per $3 over the higher amount, on the
 * half of the year's earnings before the FRA month, out of the half-year of benefit payable before it. After the FRA
 * year: nothing is withheld and the withheld months raise the benefit.
 */
export function earningsTestYear(a: {
  I: CalcInputs
  who: SSPartner
  age: number
  scheduled: number
  earned: number
  priorMonths: number
  cut: number
  otherFiled: boolean
}): EarningsTestYear {
  const { I, who, age, scheduled, earned, priorMonths, cut, otherFiled } = a
  const claimAge = who === 'p1' ? I.p1SSAge : I.p2SSAge
  // Retirement benefits cannot start before 62 or earn credits past 70, so a claiming age outside that range is unset or
  // invalid input: pay it as scheduled rather than build a negative credit-back from it.
  if (!(claimAge >= SS_EARLIEST_CLAIM_AGE && claimAge <= SS_LATEST_CLAIM_AGE)) return { paid: scheduled, withheld: 0, months: priorMonths }
  const fra = fraFor(I, who)
  const fraYear = fraYearAge(fra)
  if (age > fraYear) {
    if (priorMonths <= 0 || !(scheduled > 0)) return { paid: scheduled, withheld: 0, months: priorMonths }
    return { paid: cut * claimedSSBenefit(creditedBenefits(I, who, priorMonths), true, otherFiled), withheld: 0, months: priorMonths }
  }
  if (!(scheduled > 0)) return { paid: scheduled, withheld: 0, months: priorMonths }
  const inFraYear = age === fraYear
  const withheld = inFraYear
    ? earningsTestWithheld(earned * FRA_YEAR_SHARE_BEFORE_FRA, I.ssEarningsTestHigher ?? SS_EARNINGS_TEST_HIGHER, SS_EARNINGS_TEST_RATIO_FRA_YEAR, scheduled * FRA_YEAR_SHARE_BEFORE_FRA)
    : earningsTestWithheld(earned, I.ssEarningsTestLower ?? SS_EARNINGS_TEST_LOWER, SS_EARNINGS_TEST_RATIO_BEFORE_FRA, scheduled)
  if (withheld <= 0) return { paid: scheduled, withheld: 0, months: priorMonths }
  return { paid: scheduled - withheld, withheld, months: priorMonths + Math.ceil(withheld / (scheduled / 12) - 1e-9) }
}

export interface SSClaimRow {
  age: number
  /** The partner's own benefit if they claim at this age. */
  annual: number
  /** Own benefit plus the spousal excess, once both partners have filed. Equals `annual` when no top-up applies. */
  annualWithSpousal: number
  /** Total this partner collects from this age through the year they reach their life expectancy, which the projection also pays — own benefit, then the spousal level once both have filed. */
  lifetime: number
  yearsCollecting: number
  /** Own-benefit factor relative to PIA. */
  factor: number
  isCurrent: boolean
  breakeven: number | null
  /** Benefit the retirement earnings test withholds over the whole claim, before the withheld months are credited back; 0 with no earnings. */
  withheld: number
}

/** The first age someone can still start Social Security: 62 or their next birthday, whichever is later. Null when there
 *  is nothing left to choose: no partner, no benefit or claiming age entered, already claiming, or past 70. Every screen
 *  that suggests a claiming age starts here. */
export function earliestOpenClaim(I: CalcInputs, who: SSPartner): number | null {
  if (who === 'p2' && I.p2Enabled === 0) return null
  const claimAge = I[`${who}SSAge`] || 0
  const age = I[`${who}Age`] || 0
  if (!I[`${who}SS`] || !claimAge || age >= claimAge) return null
  const from = Math.max(62, Math.ceil(age))
  return from <= 70 ? from : null
}

/**
 * Claim-age sweep (62–70) for one partner, holding the other partner's claim age at their
 * planned age. Each row is a full household calculation — the partner's stored benefit is
 * replaced by PIA × the row's factor, then `householdSSBenefits` and `claimedSSBenefit` run
 * year by year — so a lower earner's top-up is gated on the other partner actually having
 * filed, and a later filing by either partner delays it. Counts only this partner's own
 * payments; survivor benefits and the other partner's lifespan are not modeled. With `earnedAtAge` (the person's earnings at
 * each of their ages) each row also runs the retirement earnings test and its credit-back. `from` drops the ages before it
 * and becomes the claim every breakeven is measured against.
 */
export function ssClaimSweep(I: CalcInputs, who: SSPartner, earnedAtAge?: (age: number) => number, from = 62): SSClaimRow[] {
  const other: SSPartner = who === 'p1' ? 'p2' : 'p1'
  const get = (w: SSPartner) =>
    w === 'p1'
      ? { ss: I.p1SS || 0, ssAge: I.p1SSAge, life: clampAge(I.p1LifeExp, 0), age: I.p1Age || 0 }
      : { ss: I.p2SS || 0, ssAge: I.p2SSAge, life: clampAge(I.p2LifeExp, 0), age: I.p2Age || 0 }
  const me = get(who)
  const them = get(other)
  if (!me.ss || !me.ssAge || !me.life) return []

  const otherEnabled = other === 'p1' || I.p2Enabled !== 0
  const fra = fraFor(I, who)
  const pia = estimatePIA(me.ss, me.ssAge, fra)
  const benefitFrom = Math.round(pia * ownBenefitFactor(from, fra))

  const rows: SSClaimRow[] = []
  for (let age = from; age <= 70; age++) {
    const factor = ownBenefitFactor(age, fra)
    const annual = Math.round(pia * factor)
    const swept = { ...I, [`${who}SS`]: pia * factor, [`${who}SSAge`]: age } as CalcInputs
    const level = householdSSBenefits(swept)[who]

    let lifetime = 0
    let withheld = 0
    let months = 0
    for (let a = age; a <= me.life; a++) {
      const otherAge = me.age && them.age ? them.age + (a - me.age) : a
      const otherFiled = otherEnabled && otherAge >= them.ssAge
      const scheduled = claimedSSBenefit(level, true, otherFiled)
      if (!earnedAtAge) { lifetime += Math.round(scheduled); continue }
      const year = earningsTestYear({ I: swept, who, age: a, scheduled, earned: earnedAtAge(a), priorMonths: months, cut: 1, otherFiled })
      lifetime += Math.round(year.paid)
      withheld += year.withheld
      months = year.months
    }

    let breakeven: number | null = null
    if (age > from && annual !== benefitFrom) {
      const be = (annual * age - benefitFrom * from) / (annual - benefitFrom)
      breakeven = be > from && be <= 120 ? Math.round(be) : null
    }

    rows.push({
      age,
      annual,
      annualWithSpousal: Math.round(level.spousal),
      lifetime,
      yearsCollecting: Math.max(0, me.life - age + 1),
      factor,
      isCurrent: age === me.ssAge,
      breakeven,
      withheld: Math.round(withheld),
    })
  }
  return rows
}

/** A partner's entered benefit, claiming age and FRA, with the PIA the optimizer back-calculates from them. */
export function ssPIAParts(I: CalcInputs, who: SSPartner) {
  const stored = (who === 'p1' ? I.p1SS : I.p2SS) || 0
  const claimAge = who === 'p1' ? I.p1SSAge : I.p2SSAge
  const fra = fraFor(I, who)
  const factor = ownBenefitFactor(claimAge, fra)
  const pia = estimatePIA(stored, claimAge, fra)
  return { stored, claimAge, fra, factor, pia, piaRounded: Math.round(pia) }
}

/** The sweep row with the highest lifetime total, the first of any tie, or null with no rows. */
export function optimalClaimRow(rows: readonly SSClaimRow[]): SSClaimRow | null {
  return rows.length ? rows.reduce((best, r) => (r.lifetime > best.lifetime ? r : best), rows[0]) : null
}
