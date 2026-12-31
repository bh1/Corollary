import { r2, rRatio } from '../format/index'
import type { CalcInputs, ProjectionRow, SpectrumTier } from '../types/index.js'
import { householdSSBenefits, claimedSSBenefit, ssCutFactor, ssSteadyCutFactor } from './ss.js'
import { yearOf } from '../utils/calendar.js'
import { projectionYears } from './bounds.js'
import { calcEffectiveTaxRateParts, isRetiredAt, stateSnapshotOf, withDerivedTaxRates, withStateAt } from './tax.js'
import {
  SS_TAXABLE_FRACTION,
  DEFAULT_RETURN_ACCUM,
  DEFAULT_RETURN_RETIRE,
  DEFAULT_INFLATION,
  LEAN_FIRE_SPEND_MULT,
  CHUBBY_FIRE_SPEND_MULT,
  FAT_FIRE_SPEND_MULT,
  CONSERVATIVE_FIRE_SWR,
  BARISTA_FIRE_INCOME,
  MEDICARE_ELIGIBLE_AGE,
} from '../constants/financial.js'

export interface BridgeFireTarget {
  target: number
  bridgePremium: number
  bridgeYears: number
}

// SS carries the blended accumulation rate, minus its state share where the selected state
// exempts SS. effectiveNonStateTaxRate can be undefined in the store on first launch after
// upgrade, so it falls back to 0.
// `yearIdx` (years from today) picks the state in force; after a planned move the rates are
// re-derived from the moved-to state, the same accumulation-year approximation the home state uses.
function ssTaxRate(I: CalcInputs, yearIdx: number): number {
  const moved = withStateAt(I, yearIdx)
  if (moved !== I) return ssTaxRateIn(withDerivedTaxRates(moved))
  return ssTaxRateIn(I)
}

// The injected rates carry any self-employment tax, which falls on Schedule C profit only, never on benefits.
function ssTaxRateIn(I: CalcInputs): number {
  const snap = stateSnapshotOf(I)
  const hasSE = (I.p1NetSEEarnings || 0) > 0 || (I.p2Enabled !== 0 && (I.p2NetSEEarnings || 0) > 0)
  const seShare = hasSE ? (calcEffectiveTaxRateParts(I).sePayroll ?? 0) : 0
  return Math.max(0, (snap && !snap.figures.taxesSocialSecurity
    ? (I.effectiveNonStateTaxRate ?? 0)
    : I.effectiveTaxRate) - seShare)
}

export interface FireNumParts {
  spend: number
  p1Medicare: number
  p2Medicare: number
  /** Both benefits at the level they reach once both partners have filed, after any benefit cut. */
  ssIncome: number
  /** The share of benefits still paid in steady state: 1 with no cut (ssSteadyCutFactor). */
  ssCut: number
  ssTaxCost: number
  swr: number
  target: number
}

// The terms of the net portfolio target, so a trace can show them without re-deriving them.
export function fireNumParts(I: CalcInputs): FireNumParts {
  const p2on      = I.p2Enabled !== 0
  const spend     = I.annualSpend || 0
  const p1Medicare = I.p1MedicareCost || 0
  const p2Medicare = p2on ? (I.p2MedicareCost || 0) : 0
  const ssBenefits = householdSSBenefits(I)
  // Steady state is far enough out that both partners have filed, so each gets their
  // spousal-topped-up level (equal to their own benefit where no top-up applies).
  const ssCut     = ssSteadyCutFactor(I)
  const ssIncome  = ssCut * (ssBenefits.p1.spousal + ssBenefits.p2.spousal)
  const ssTaxCost = SS_TAXABLE_FRACTION * ssIncome * ssTaxRate(I, projectionYears(I))
  const netNeed   = Math.max(0, spend + p1Medicare + p2Medicare - ssIncome + ssTaxCost)
  return { spend, p1Medicare, p2Medicare, ssIncome, ssCut, ssTaxCost, swr: I.swr, target: I.swr > 0 ? netNeed / I.swr : 0 }
}

// Net portfolio target: steady-state draw after SS and Medicare.
export function fireNum(I: CalcInputs): number {
  return fireNumParts(I).target
}

// Gross portfolio target: full pre-SS, pre-Medicare need (spend + ACA/private HC).
export function grossFireNum(I: CalcInputs): number {
  const p2on      = I.p2Enabled !== 0
  const grossNeed = (I.annualSpend || 0) + (I.p1HCCost || 0) + (p2on ? (I.p2HCCost || 0) : 0)
  return I.swr > 0 ? grossNeed / I.swr : 0
}

export function healthcareGrowthAt(I: Pick<CalcInputs, 'healthcareInflationExcess'>, yearsOut: number): number {
  return Math.pow(1 + (I.healthcareInflationExcess || 0), yearsOut)
}

export interface FireTargetParts {
  spend: number
  /** Each person's healthcare cost before growth, and whether the Medicare cost was the one used. */
  p1Base: number
  p2Base: number
  p1Medicare: boolean
  p2Medicare: boolean
  /** Healthcare after `healthcareGrowth`; P2's is 0 while P2 is off. */
  p1hc: number
  p2hc: number
  swr: number
  target: number
}

// The pieces of one year's gross FIRE target, so a caller that explains the number reads the
// same decomposition the engine adds up. Unrounded; the projection row rounds the target.
export function fireTargetParts(
  I: Pick<CalcInputs, 'p2Enabled' | 'p1HCCost' | 'p1MedicareCost' | 'p2HCCost' | 'p2MedicareCost' | 'swr' | 'annualSpend'>,
  p1age: number,
  p2age: number,
  healthcareGrowth: number,
): FireTargetParts {
  const p2on = I.p2Enabled !== 0
  const p1Medicare = p1age >= MEDICARE_ELIGIBLE_AGE
  const p2Medicare = p2age >= MEDICARE_ELIGIBLE_AGE
  const p1Base = p1Medicare ? (I.p1MedicareCost || 0) : (I.p1HCCost || 0)
  const p2Base = p2Medicare ? (I.p2MedicareCost || 0) : (I.p2HCCost || 0)
  const p1hc = p1Base * healthcareGrowth
  const p2hc = p2on ? p2Base * healthcareGrowth : 0
  const spend = I.annualSpend || 0
  return { spend, p1Base, p2Base, p1Medicare, p2Medicare, p1hc, p2hc, swr: I.swr, target: I.swr > 0 ? (spend + p1hc + p2hc) / I.swr : 0 }
}

// Gross FIRE target for one projection year: spend + that year's age-adjusted healthcare
// (Medicare cost from 65), grown by `healthcareGrowth`, / SWR. Unrounded; the projection row
// rounds it. P2's healthcare only counts while P2 is enabled, matching grossFireNum.
export function fireTargetForYear(
  I: Pick<CalcInputs, 'p2Enabled' | 'p1HCCost' | 'p1MedicareCost' | 'p2HCCost' | 'p2MedicareCost' | 'swr' | 'annualSpend'>,
  p1age: number,
  p2age: number,
  healthcareGrowth: number,
): number {
  return fireTargetParts(I, p1age, p2age, healthcareGrowth).target
}

/** Today's FIRE target: the plan's yearly spending plus today's healthcare, over the withdrawal rate. No Social Security is
 *  counted. The projection's first row holds the same figure rounded, so a screen without a projection can still match it. */
export const fireTargetToday = (I: CalcInputs): number => fireTargetForYear(I, I.p1Age || 0, I.p2Age || 0, 1)

// Index of the row where P1 retires: the first row at or after the planned retirement age. An
// already-retired household's projection starts past that age, so an exact age match never
// exists and this lands on today's row (0), the row the Monte Carlo starts from too. -1 only
// when retirement falls after the last projected year.
export function retirementIndex(proj: readonly ProjectionRow[], retireAge: number): number {
  return proj.findIndex(r => r.p1age >= retireAge)
}

const BALANCE_COLUMNS = (['p1', 'p2'] as const).flatMap(p => [
  `${p}k401`, `${p}TradIra`, `${p}Roth`, `${p}Taxable`, `${p}HSA`, `${p}Cash`, `${p}457b`, `${p}Solo401k`, `${p}SepIra`, `${p}SimpleIra`, `${p}Total`,
] as const)

// A row as its year opens. A row's balances are the year's end, after its withdrawals and growth; what the
// household holds going in is the row before's, plus the proceeds of a home sold as the year starts. Every other column
// (the year's draw, its target, its taxes) is the year's own. Row 0 is today, so it is returned as it is.
export function openingRow(proj: readonly ProjectionRow[], i: number): ProjectionRow {
  const row = proj[i]
  if (i <= 0) return row
  const before = proj[i - 1]
  const out: ProjectionRow = { ...row, combined: before.combined }
  for (const k of BALANCE_COLUMNS) out[k] = before[k]
  if (row.homeSaleProceeds) {
    const who = row.deceased === 'p1' ? 'p2' : 'p1'
    for (const k of [`${who}Taxable`, `${who}Total`, 'combined'] as const) out[k] = r2(out[k] + row.homeSaleProceeds)
  }
  out.pctFunded = rRatio(row.fireTarget > 0 ? out.combined / row.fireTarget : 0)
  return out
}

// The retirement year with the balances held the day P1 retires, before that year's withdrawals: the portfolio the
// Monte Carlo starts from (plus a home sold that day). When retirement is beyond the projection, the last row as it ends,
// so every caller gets a row to read. Matching on age with `===` and falling back to the last row read an
// already-retired household's ending balance as its "portfolio at retirement".
export function retirementRow(proj: readonly ProjectionRow[], retireAge: number): ProjectionRow {
  const i = retirementIndex(proj, retireAge)
  return i < 0 ? proj[proj.length - 1] : openingRow(proj, i)
}

// The row a retirement balance is read from: the year before retirement, today's row for someone already retired, or the
// last one when retirement is beyond the projection.
export function retirementBalanceIndex(proj: readonly ProjectionRow[], retireAge: number): number {
  const i = retirementIndex(proj, retireAge)
  return i < 0 ? proj.length - 1 : Math.max(0, i - 1)
}

// A rate falls back to its default only when it is missing or non-numeric (a hand-edited or
// pre-migration file). A deliberate 0% is a real assumption, so `||` would be wrong here.
const rateOr = (value: number | undefined, fallback: number): number =>
  Number.isFinite(value) ? (value as number) : fallback

export function inflationRate(I: Pick<CalcInputs, 'inflation'>): number {
  return rateOr(I.inflation, DEFAULT_INFLATION)
}

export function nominalReturn(I: Pick<CalcInputs, 'returnAccum' | 'returnRetire'>, phase: 'accum' | 'retire'): number {
  return phase === 'accum' ? rateOr(I.returnAccum, DEFAULT_RETURN_ACCUM) : rateOr(I.returnRetire, DEFAULT_RETURN_RETIRE)
}

export function realRet(I: Pick<CalcInputs, 'inflation' | 'returnAccum' | 'returnRetire'>, phase: 'accum' | 'retire'): number {
  return (1 + nominalReturn(I, phase)) / (1 + inflationRate(I)) - 1
}

// Without a `targetOverride` this coasts toward today's gross FIRE number (spend + pre-Medicare
// HC, no SS offset). App screens pass the retirement-year target from coastTargetAt instead.
export function coastFIRE(I: CalcInputs, targetAge: number, currentAge: number, targetOverride?: number): number {
  const fn  = targetOverride ?? grossFireNum(I)
  const yrs = targetAge - currentAge
  const rr  = realRet(I, 'accum')
  return yrs > 0 ? fn / Math.pow(1 + rr, yrs) : fn
}

// The target a coasting portfolio has to reach by the planned retirement age: that year's own
// fireTarget from the projection (healthcare grown, Medicare cost from 65), not today's
// number. A planned age before today (already retired) or past the last projected year uses
// the nearest row, so the target stays on the same basis as the funded target.
export function coastTargetAt(I: CalcInputs, proj: readonly ProjectionRow[]): number {
  return (proj.find(r => r.p1age >= I.p1RetireAge) ?? proj[proj.length - 1])?.fireTarget ?? grossFireNum(I)
}

export function planCoastFIRE(I: CalcInputs, proj: readonly ProjectionRow[], age = I.p1Age || 0): number {
  return coastFIRE(I, I.p1RetireAge, age, coastTargetAt(I, proj))
}

// First projection row before retirement whose portfolio already meets the CoastFIRE # for
// that row's own age — from there, growth alone reaches the target. The # rises as retirement
// nears, so this is later than comparing future balances with today's #. `afterToday` skips
// the current-age row (the timeline only marks future milestones).
export function coastCrossing(I: CalcInputs, proj: readonly ProjectionRow[], afterToday = false): ProjectionRow | undefined {
  const target = coastTargetAt(I, proj)
  const currentAge = I.p1Age || 0
  return proj.find(r => {
    if (r.p1ret || (afterToday && r.p1age <= currentAge)) return false
    const coast = coastFIRE(I, I.p1RetireAge, r.p1age, target)
    return coast > 0 && r.combined >= coast
  })
}

// Bridge-adjusted FIRE target: adds PV of extra bridge-period costs to steady-state fireNum. Valued at P1's retirement, or today once retired.
export function calcBridgeAdjustedFireTarget(I: CalcInputs): BridgeFireTarget {
  const p2on  = I.p2Enabled !== 0
  const p1Ret = I.p1RetireAge || 0
  // With no withdrawal rate there is no steady-state target either; the bridge alone would pass for one.
  if (!p1Ret || !(I.swr > 0)) return { target: 0, bridgePremium: 0, bridgeYears: 0 }

  const fn  = fireNum(I)
  const rrR = realRet(I, 'retire')

  // Someone already retired is charged only for the years still ahead, not for those since they stopped work.
  const p1Start = Math.max(p1Ret, I.p1Age || 0)
  const p2ageAtStart = (I.p2Age || 0) + (p1Start - (I.p1Age || 0))
  const p2Ret = I.p2RetireAge || 0

  const bridgeSsBenefits = householdSSBenefits(I)
  const steadySsIncome = ssSteadyCutFactor(I) * (bridgeSsBenefits.p1.spousal + bridgeSsBenefits.p2.spousal)
  const steadySsTaxCost = SS_TAXABLE_FRACTION * steadySsIncome * ssTaxRate(I, projectionYears(I))
  const steadyDraw = Math.max(0,
    (I.annualSpend || 0) + (I.p1MedicareCost || 0) + (p2on ? (I.p2MedicareCost || 0) : 0)
    - steadySsIncome + steadySsTaxCost
  )

  let bridgePV = 0
  let bridgeYears = 0
  // The loop runs past the projection's end; those years take the last year's cut, as the steady draw does.
  const year0 = yearOf(I)
  const lastYear = year0 + projectionYears(I)

  for (let t = 0; t <= 50; t++) {
    const p1age = p1Start + t
    const p2age = p2ageAtStart + t
    // P2 may retire well after P1 (a canonical bridge scenario — one partner works longer,
    // often specifically for employer health coverage). Until P2 actually retires, their
    // own income covers their own costs, so they contribute nothing to the bridge delta —
    // same convention projection.ts uses for a still-working partner.
    const p2Retired = p2on && isRetiredAt(p2age, p2Ret)

    const p1hc = p1age < 65 ? (I.p1HCCost || 0) : (I.p1MedicareCost || 0)
    const p2hc = p2Retired ? (p2age < 65 ? (I.p2HCCost || 0) : (I.p2MedicareCost || 0)) : 0
    const p1Filed = p1age >= (I.p1SSAge || 67)
    const p2Filed = p2Retired && p2age >= (I.p2SSAge || 67)
    const p1ss = claimedSSBenefit(bridgeSsBenefits.p1, p1Filed, p2Filed)
    const p2ss = claimedSSBenefit(bridgeSsBenefits.p2, p2Filed, p1Filed)

    const ssThisYear = ssCutFactor(I, Math.min(year0 + p1age - (I.p1Age || 0), lastYear)) * (p1ss + p2ss)
    const ssTaxCostThisYear = SS_TAXABLE_FRACTION * ssThisYear * ssTaxRate(I, p1age - (I.p1Age || 0))
    const drawThisYear = Math.max(0, (I.annualSpend || 0) + p1hc + p2hc - ssThisYear + ssTaxCostThisYear)
    const extra = drawThisYear - steadyDraw

    // Not a break-on-first-non-positive-year loop: extra normally only shrinks over time
    // (SS/Medicare phasing in), but if p1HCCost/p2HCCost is entered lower than the
    // corresponding Medicare cost — backwards from the intended pre-/post-65 fields, but
    // not prevented by the UI — extra could dip non-positive early and rebound later.
    // Summing every positive year over the full window (instead of stopping at the first
    // non-positive one) means that case is still priced instead of silently truncated.
    if (extra > 0) {
      bridgePV += extra / Math.pow(1 + rrR, t)
      bridgeYears = t + 1
    }
  }

  return {
    target:        r2(fn + bridgePV),
    bridgePremium: r2(bridgePV),
    bridgeYears,
  }
}

/** Spending at each FIRE Spectrum level. Healthcare is its own input, so every level carries it in full. */
export const TIER_SPEND: Record<SpectrumTier, (spend: number) => number> = {
  lean:    spend => spend * LEAN_FIRE_SPEND_MULT,
  barista: spend => Math.max(0, spend - BARISTA_FIRE_INCOME),
  chubby:  spend => spend * CHUBBY_FIRE_SPEND_MULT,
  fat:     spend => spend * FAT_FIRE_SPEND_MULT,
}

/** The withdrawal rate Conservative FIRE uses: the plan's own, never above the conservative cap. */
export const conservativeSwr = (I: Pick<CalcInputs, 'swr'>): number =>
  Math.min(I.swr > 0 ? I.swr : CONSERVATIVE_FIRE_SWR, CONSERVATIVE_FIRE_SWR)

/** Spending plus each person's healthcare in their retirement year, or today once they have retired: the Medicare cost from 65, else the pre-Medicare cost. */
export function retirementDrawPreSS(I: CalcInputs) {
  const p2on = I.p2Enabled !== 0
  const p1Medicare = Math.max(I.p1RetireAge || 0, I.p1Age || 0) >= MEDICARE_ELIGIBLE_AGE
  const p2Medicare = Math.max(I.p2RetireAge || 0, I.p2Age || 0) >= MEDICARE_ELIGIBLE_AGE
  const p1hc = p1Medicare ? I.p1MedicareCost : I.p1HCCost
  const p2hc = p2on ? (p2Medicare ? I.p2MedicareCost : I.p2HCCost) : 0
  return { spend: I.annualSpend, p1Medicare, p2Medicare, p1hc, p2hc, total: I.annualSpend + p1hc + p2hc }
}

/** Spending plus each person's pre-Medicare healthcare estimate: the need before Social Security starts. */
export function annualNeedPreSS(I: CalcInputs) {
  const p2on = I.p2Enabled !== 0
  const p1hc = I.p1HCCost || 0
  const p2hc = p2on ? (I.p2HCCost || 0) : 0
  return { spend: I.annualSpend, p1hc, p2hc, total: I.annualSpend + p1hc + p2hc }
}

/** Cash on hand against a month of what the household spends today; `months` is null when no spending is entered. Retirement spending stands in only once everyone is retired, or when current spending is blank. */
export function emergencyFund(I: CalcInputs) {
  const p2on = I.p2Enabled !== 0
  const p1Cash = I.p1CashBalance || 0
  const p2Cash = p2on ? (I.p2CashBalance || 0) : 0
  const totalCash = p1Cash + p2Cash
  const allRetired = isRetiredAt(I.p1Age || 0, I.p1RetireAge || 0) && (!p2on || isRetiredAt(I.p2Age || 0, I.p2RetireAge || 0))
  const annualSpend = allRetired
    ? (I.annualSpend || 0) || (I.currentAnnualSpend || 0)
    : (I.currentAnnualSpend || 0) || (I.annualSpend || 0)
  const monthly = annualSpend / 12
  return { p1Cash, p2Cash, totalCash, annualSpend, monthly, months: monthly > 0 ? totalCash / monthly : null }
}

/** The projection year a person of that age is in, or the last year when the projection ends sooner. */
export const rowAtAge = (proj: readonly ProjectionRow[], age: number): ProjectionRow =>
  proj.find(r => r.p1age === age) || proj[proj.length - 1]

/** The need after Social Security, from the inputs alone: spending plus Medicare, less each person's benefit once any benefit cut applies (the steady-state share), never below zero. */
export function needAfterSS(I: CalcInputs) {
  const p2on = I.p2Enabled !== 0
  const spend = I.annualSpend || 0
  const p1Medicare = I.p1MedicareCost || 0
  const p2Medicare = p2on ? (I.p2MedicareCost || 0) : 0
  const ssCut = ssSteadyCutFactor(I)
  const p1SS = ssCut * (I.p1SS || 0)
  const p2SS = ssCut * (p2on ? (I.p2SS || 0) : 0)
  return { spend, p1Medicare, p2Medicare, p1SS, p2SS, ssCut, net: Math.max(0, spend + p1Medicare + p2Medicare - p1SS - p2SS) }
}

/** The couple's survivor spending: a share of annual spend, 70% when the share is blank. */
export function survivorSpendOf(I: CalcInputs) {
  const pct = I.survivorSpendPct || 0.70
  return { pct, blank: !I.survivorSpendPct, value: r2(I.annualSpend * pct) }
}
