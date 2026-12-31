import type { CalcInputs, ProjectionRow } from '../types/index.js'
import { yearOf } from '../utils/calendar.js'
import { calcIRMAASurcharge } from './irmaa.js'
import { healthcareGrowthAt, inflationRate, realRet, retirementIndex, survivorSpendOf } from './fire.js'
import { potAt, potTotal, walkPot } from './pot.js'
import { calcProjection, pensionAnnualAmount } from './projection.js'
import { ssCutFactor, survivorSSAt, survivorSSSchedule } from './ss.js'
import { lifeInsPayoutAt, usesSingleThresholds, calcFederalIncomeTax, calcStateIncomeTax, calcTaxableSocialSecurity, stateSnapshotOf, withAgedDeductions, withStateAt } from './tax.js'

/** Share of the portfolio in pre-tax accounts (the part whose withdrawals are ordinary income). */
export function pretaxShare(row: ProjectionRow | undefined): number {
  if (!row) return 0
  const pre = row.p1k401 + row.p1TradIra + row.p1457b + row.p1Solo401k + row.p1SepIra + row.p1SimpleIra
    + row.p2k401 + row.p2TradIra + row.p2457b + row.p2Solo401k + row.p2SepIra + row.p2SimpleIra
  const post = row.p1Roth + row.p1Taxable + row.p1HSA + row.p1Cash + row.p2Roth + row.p2Taxable + row.p2HSA + row.p2Cash
  const total = pre + post
  return total > 0 ? Math.min(1, Math.max(0, pre / total)) : 0
}

export interface SurvivorYearFlows {
  spend: number
  hc: number
  ss: number
  pension: number
  survAge: number
  year: number
  yearsFromToday: number
  pretaxShare: number
  /** Whether Medicare (and so IRMAA) applies to the survivor this year. */
  medicare: boolean
}

/**
 * One survivor year, taxed as a single filer. The draw is solved so that the draw plus Social
 * Security and pensions pays the year's spending, healthcare, IRMAA and income tax: only the
 * pre-tax share of the draw is ordinary income, and Roth, taxable-account and cash withdrawals
 * are untaxed. `extra` is the cost of filing single against the same income taxed jointly
 * (income tax plus IRMAA), the widow(er)'s penalty.
 */
export function survivorYear(planI: CalcInputs, f: SurvivorYearFlows) {
  const I = withStateAt(planI, f.yearsFromToday)
  const snap = stateSnapshotOf(I)
  const stateTaxesSS = !snap || snap.figures.taxesSocialSecurity
  const inflation = inflationRate(I)
  const unindexed = Math.pow(1 + inflation, -f.yearsFromToday)
  const taxesAt = (draw: number, status: 'single' | 'mfj') => {
    const S = { ...I, filingStatus: status, p2Enabled: 0 as const }
    const ordinary = f.pension + f.pretaxShare * draw
    const taxableSS = calcTaxableSocialSecurity(f.ss, ordinary, status, unindexed)
    const agi = ordinary + taxableSS
    const federal = calcFederalIncomeTax(agi, status, 1, withAgedDeductions(S, f.survAge, 0, { year: f.year, unindexedThresholdFactor: unindexed }))
    const stateIncome = ordinary + (stateTaxesSS ? taxableSS : 0)
    const state = snap ? calcStateIncomeTax(stateIncome, status, snap.figures, I, { income: ordinary, ages: [f.survAge], socialSecurity: stateTaxesSS ? taxableSS : 0 }) : stateIncome * (I.stateTaxRate || 0)
    const irmaa = f.medicare ? calcIRMAASurcharge(agi, f.survAge, 0, S) : 0
    return { tax: federal + state, irmaa, taxableSS }
  }
  const need = f.spend + f.hc - f.ss - f.pension
  let draw = Math.max(0, need)
  let t = taxesAt(draw, 'single')
  for (let k = 0; k < 60; k++) {
    const next = Math.max(0, need + t.tax + t.irmaa)
    if (Math.abs(next - draw) < 0.005) { draw = next; break }
    draw = next
    t = taxesAt(draw, 'single')
  }
  const joint = taxesAt(draw, 'mfj')
  return { draw, tax: t.tax, irmaa: t.irmaa, taxableSS: t.taxableSS, extra: t.tax + t.irmaa - joint.tax - joint.irmaa }
}

/**
 * The ages at which `dies` can die on the Survivor Planning tab: from today to the last year the plan has both partners
 * alive. `usual` is the default, the household's retirement year (or that last year, when it comes first). Before
 * retirement the survivor's years come from the main projection, which models a death only for a married couple filing
 * jointly, so any other plan starts at retirement. Null when retirement is after the plan ends.
 */
export function survivorDeathAges(I: CalcInputs, proj: readonly ProjectionRow[], dies: 'p1' | 'p2'): { min: number; usual: number; max: number } | null {
  const retIdx = retirementIndex(proj, I.p1RetireAge)
  if (retIdx < 0) return null
  const surv = dies === 'p1' ? 'p2' : 'p1'
  const age = I[`${dies}Age`] || 0
  const yearsLeft = (p: 'p1' | 'p2'): number => Math.floor((I[`${p}LifeExp`] || 90) - (I[`${p}Age`] || 0))
  const last = Math.min(yearsLeft(dies), yearsLeft(surv) - 1, proj.length - 2)
  if (usesSingleThresholds(I.filingStatus || 'mfj') || last < 0) return { min: age + retIdx, usual: age + retIdx, max: age + Math.max(retIdx, last) }
  return { min: age, usual: age + Math.min(retIdx, last), max: age + last }
}

/** The projection year of the death: the entered age held to survivorDeathAges, else the usual year. */
function deathYearIndex(I: CalcInputs, proj: readonly ProjectionRow[], dies: 'p1' | 'p2', deathAge: number | undefined): number {
  const ages = survivorDeathAges(I, proj, dies)
  if (!ages) return -1
  return Math.min(ages.max, Math.max(ages.min, Math.round(deathAge ?? ages.usual))) - (I[`${dies}Age`] || 0)
}

/**
 * One survivor scenario on the Survivor Planning tab: `dies` passes at `deathAge` (retirement when not given) and the
 * other partner lives on. A death before retirement runs the main projection with that life expectancy up to the
 * retirement year (pay, contributions, survivor spending and the insurance payout included), and `row`, the draw and
 * the taxes below are then for the first full year after retirement. The headline benefit is what the survivor collects once both their own and the widow(er)
 * benefit have started (survivorSSSchedule), before any benefit cut; the year-1 draw is the first full
 * year after, where each counts only from its own start age and the cut (ssCutFactor) applies.
 * Pensions are the survivor's own plus the deceased's, continued at their survivor share. The draw
 * is grossed up for the survivor's income tax and IRMAA as a single filer (see survivorYear).
 */
export function survivorScenario(I: CalcInputs, plan: readonly ProjectionRow[], dies: 'p1' | 'p2', deathAge?: number) {
  const surv: 'p1' | 'p2' = dies === 'p1' ? 'p2' : 'p1'
  const survSS = I[`${surv}SS`] || 0
  const decSS = I[`${dies}SS`] || 0
  const retIdx = retirementIndex(plan, I.p1RetireAge)
  const deathIdx = deathYearIndex(I, plan, dies, deathAge)
  const yearsToDeath = deathIdx >= 0 ? deathIdx : Math.max(0, (I.p1RetireAge || 0) - (I.p1Age || 0))
  const ss = survivorSSSchedule(I, surv, (I[`${surv}Age`] || 0) + yearsToDeath + 1, (I[`${dies}Age`] || 0) + yearsToDeath)
  const survClaim = ss.ownClaimAge
  const decClaim = ss.decClaim
  const survFRA = ss.survivorFRA
  const decFRA = ss.decFRA
  const early = deathIdx < retIdx
  const proj = early ? calcProjection({ ...I, [`${dies}LifeExp`]: (I[`${dies}Age`] || 0) + deathIdx }) : plan
  const baseIdx = Math.max(deathIdx, retIdx)
  const row = retIdx < 0 ? undefined : proj[baseIdx + 1]
  const inflation = inflationRate(I)
  const usable = (person: 'p1' | 'p2') => (I.pensions || []).filter(p => p.person === person && p.monthlyAmount > 0 && p.startAge > 0)
  const survAge = row ? row[`${surv}age`] : undefined
  const decAge = row ? row[`${dies}age`] : undefined
  const yearsFromToday = row ? row.year - yearOf(I) : 0

  const medicare = survAge === undefined ? true : survAge >= 65
  const hcCost = medicare ? (I[`${surv}MedicareCost`] || 0) : (I[`${surv}HCCost`] || 0)
  const hcGrowth = healthcareGrowthAt(I, yearsFromToday)
  const hc = hcCost * hcGrowth
  const ssYear1 = survAge === undefined || !row ? 0 : ssCutFactor(I, row.year) * survivorSSAt(ss, survAge)
  const claiming = ssYear1 > 0
  const ownPension = row ? usable(surv).reduce((s, p) => s + pensionAnnualAmount(p, survAge as number, yearsFromToday, inflation), 0) : 0
  const inheritedPension = row ? usable(dies).reduce((s, p) => s + pensionAnnualAmount(p, decAge as number, yearsFromToday, inflation) * (p.survivorContinuationPct || 0), 0) : 0
  const spend = survivorSpendOf(I).value
  const share = pretaxShare(proj[baseIdx])
  // The working-year draw is the year's net flow out of the accounts, without the money the death itself brought in.
  const next = proj[deathIdx + 1]
  const earlyDraw = early ? Math.max(0, (next?.lifeInsurance ?? 0) + proj[deathIdx][`${dies}InheritedIraBalance`] - (next?.mcFlow ?? 0)) : null
  const taxed = row
    ? survivorYear(I, { spend, hc, ss: ssYear1, pension: ownPension + inheritedPension, survAge: survAge as number, year: row.year, yearsFromToday, pretaxShare: share, medicare })
    : { draw: Math.max(0, spend + hc - ssYear1 - ownPension - inheritedPension), tax: 0, irmaa: 0, taxableSS: 0, extra: 0 }
  return {
    surv, survSS, decSS, survClaim, decClaim, survFRA, decFRA, ss, row, survAge, yearsFromToday, medicare, hc, hcCost, hcGrowth, claiming,
    ssYear1, ownPension, inheritedPension, spend,
    draw: taxed.draw, tax: taxed.tax, irmaa: taxed.irmaa, extraVsJoint: taxed.extra, pretaxShare: share,
    proj, baseIdx, deathIdx, deathAge: (I[`${dies}Age`] || 0) + yearsToDeath, payout: lifeInsPayoutAt(I, dies, (I[`${dies}Age`] || 0) + yearsToDeath), earlyDraw,
    ownPensionCount: usable(surv).length, inheritedPensionCount: usable(dies).length,
  }
}

/**
 * The survivor's portfolio from the year of the death (retirement when no age is given), one value per projection year to
 * the end of the plan: the couple's portfolio at the end of that year plus any life insurance still in force, then each
 * year's taxed draw (survivorYear) taken off before growth at the retirement return. Cash earns nothing and is spent
 * last. Years before retirement are the main projection's own (see survivorScenario).
 */
export function survivorTrajectory(I: CalcInputs, plan: readonly ProjectionRow[], dies: 'p1' | 'p2', deathAge?: number): number[] {
  const S = survivorScenario(I, plan, dies, deathAge)
  if (S.deathIdx < 0) return []
  const rows = plan.slice(S.baseIdx)
  const rr = realRet(I, 'retire')
  const inflation = inflationRate(I)
  const usable = (person: 'p1' | 'p2') => (I.pensions || []).filter(p => p.person === person && p.monthlyAmount > 0 && p.startAge > 0)
  const year0 = yearOf(I)
  const pot = potAt(S.proj[S.baseIdx])
  const early = S.deathIdx < S.baseIdx
  if (!early) pot.invested += S.payout
  const out = early
    ? S.proj.slice(S.deathIdx, S.baseIdx + 1).map((r, i) => (i === 0 ? r.combined + S.payout : r.combined))
    : [potTotal(pot)]
  for (let i = 1; i < rows.length; i++) {
    const survAge = rows[i][`${S.surv}age`]
    const decAge = rows[i][`${dies}age`]
    const yearsFromToday = rows[i].year - year0
    const medicare = survAge >= 65
    const ss = ssCutFactor(I, rows[i].year) * survivorSSAt(S.ss, survAge)
    const pension = usable(S.surv).reduce((s, p) => s + pensionAnnualAmount(p, survAge, yearsFromToday, inflation), 0)
      + usable(dies).reduce((s, p) => s + pensionAnnualAmount(p, decAge, yearsFromToday, inflation) * (p.survivorContinuationPct || 0), 0)
    const hc = healthcareGrowthAt(I, yearsFromToday) * (medicare ? (I[`${S.surv}MedicareCost`] || 0) : (I[`${S.surv}HCCost`] || 0))
    const { draw } = survivorYear(I, { spend: S.spend, hc, ss, pension, survAge, year: rows[i].year, yearsFromToday, pretaxShare: S.pretaxShare, medicare })
    walkPot(pot, draw, 1 + rr)
    out.push(potTotal(pot))
  }
  return out
}

/**
 * The survivor's balance in the first year they are `age` or older, or the plan's last year when it ends sooner, with
 * their actual age that year. `rows` start at the row of the death, matching `trajectory`; null with no rows.
 */
export function survivorPortfolioAt(rows: readonly ProjectionRow[], trajectory: readonly number[], surv: 'p1' | 'p2', age: number): { age: number; portfolio: number } | null {
  if (!rows.length) return null
  const found = rows.findIndex(r => r[`${surv}age`] >= age)
  const i = found < 0 ? rows.length - 1 : found
  return { age: rows[i][`${surv}age`], portfolio: trajectory[i] }
}
