import { applyIraPhaseout, tradIraContributionSplit, tradIraDeductionRoom, type IraDeductionBands, type TradIraContributionSplit } from './ira.js'
import { hsaContributionSplit, hsaEmployeeDeductible } from './hsa.js'
import { usesSingleThresholds } from './filingStatus.js'
import {
  FALLBACK_401K_LIMIT, FALLBACK_401K_CATCHUP, FALLBACK_401K_SUPER_CATCHUP, FALLBACK_IRA_LIMIT, FALLBACK_IRA_CATCHUP,
  FALLBACK_HSA_SELF_LIMIT, FALLBACK_HSA_FAMILY_LIMIT, FALLBACK_HSA_CATCHUP,
  ROTH_PHASEOUT_SINGLE_LO, ROTH_PHASEOUT_SINGLE_HI, ROTH_PHASEOUT_MFJ_LO, ROTH_PHASEOUT_MFJ_HI,
  IRA_DEDUCTION_PHASEOUT_SINGLE_LO, IRA_DEDUCTION_PHASEOUT_SINGLE_HI, IRA_DEDUCTION_PHASEOUT_MFJ_LO, IRA_DEDUCTION_PHASEOUT_MFJ_HI,
  IRA_DEDUCTION_PHASEOUT_SPOUSAL_MFJ_LO, IRA_DEDUCTION_PHASEOUT_SPOUSAL_MFJ_HI,
} from '../constants/financial.js'
import type { CalcInputs } from '../types/index.js'

// ── SECURE 2.0 401k contribution limit by age ────────────────────────
// IRC §414(v)(2)(E): the ages-60–63 super catch-up REPLACES the standard age-50+
// catch-up, it does not stack on top of it — same rule effSimpleLimit (selfEmployed.ts)
// already applies to SIMPLE IRA's own catch-up tiers.
export function eff401kLimit(age: number, I: CalcInputs): number {
  const base = I.irs401kLimit || FALLBACK_401K_LIMIT
  if (age >= 60 && age <= 63) return base + (I.irs401kSuperCatchupLimit || FALLBACK_401K_SUPER_CATCHUP)
  if (age >= 50) return base + (I.irs401kCatchupLimit || FALLBACK_401K_CATCHUP)
  return base
}

// ── 457(b) contribution limit, incl. the IRC §457(b)(3) final-three-years special
// catch-up ───────────────────────────────────────────────────
// No separate 457(b) limit constants exist — §457(e)(15) defines the base/catch-up
// figures by reference to the same §402(g)/§414(v) amounts as the 401(k), so this reuses
// irs401kLimit/irs401kCatchupLimit/irs401kSuperCatchupLimit directly. Room stacks independently of eff401kLimit — this is a fully separate call,
// sharing nothing with it, so a household maxing both plans in the same year can
// contribute up to both limits' full sum, not a combined cap.
const P457B_FINAL_YEARS_WINDOW = 3

/** IRC §457(b)(3)'s "final three years" window: the 3 years ending immediately before the
 *  year the participant reaches the plan's normal retirement age (ages
 *  [normalRetirementAge-3, normalRetirementAge), since this engine advances exactly one
 *  age per projection year). Reaching or passing normalRetirementAge exits the window and
 *  reverts to the standard age-50+/age-60-63 catch-up tiers. */
function is457bFinalYearsWindow(age: number, normalRetirementAge: number): boolean {
  return age >= normalRetirementAge - P457B_FINAL_YEARS_WINDOW && age < normalRetirementAge
}

export function eff457bLimit(age: number, normalRetirementAge: number, underutilizedRoom: number, I: CalcInputs): number {
  const base = I.irs401kLimit || FALLBACK_401K_LIMIT
  // IRC §414(v)(2)(E) via §457(e)(15)'s cross-reference: the ages-60–63 super catch-up
  // replaces the standard age-50+ catch-up, it does not stack on top of it.
  const standardTiers = age >= 60 && age <= 63
    ? base + (I.irs401kSuperCatchupLimit || FALLBACK_401K_SUPER_CATCHUP)
    : age >= 50
      ? base + (I.irs401kCatchupLimit || FALLBACK_401K_CATCHUP)
      : base
  if (is457bFinalYearsWindow(age, normalRetirementAge)) {
    // IRC §457(b)(3): the final-three-years special catch-up is elected *in lieu of* the
    // standard age-50+/age-60-63 tiers only when it's larger — a participant doesn't lose
    // the standard catch-up they'd otherwise qualify for merely by being in this window.
    // Reduces to `standardTiers` whenever underutilizedRoom is 0 (its default), since the
    // special formula then collapses to `base`, which is never bigger than the standard
    // tiers for anyone 50+.
    const specialCatchup = Math.min(2 * base, base + Math.max(0, underutilizedRoom))
    return Math.max(standardTiers, specialCatchup)
  }
  return standardTiers
}

// ── Roth IRA income phase-out ────────────────────────────────────────
export function rothEligible(income: number, status: string, limit: number, I: CalcInputs): number {
  const lo = usesSingleThresholds(status) ? (I.rothPhaseoutSingleLo || ROTH_PHASEOUT_SINGLE_LO) : (I.rothPhaseoutMFJLo || ROTH_PHASEOUT_MFJ_LO)
  const hi = usesSingleThresholds(status) ? (I.rothPhaseoutSingleHi || ROTH_PHASEOUT_SINGLE_HI) : (I.rothPhaseoutMFJHi || ROTH_PHASEOUT_MFJ_HI)
  return applyIraPhaseout(limit, income, lo, hi)
}

// ── Combined IRA limit, age-gated catch-up ─────────────────────────────
function effIraLimit(age: number, I: CalcInputs): number {
  const catchup = age >= 50 ? (I.irsIraCatchupLimit || FALLBACK_IRA_CATCHUP) : 0
  return (I.irsIraLimit || FALLBACK_IRA_LIMIT) + catchup
}

// ── Traditional IRA deduction phase-out bands ──────────────────────────
export function iraDeductionBand(status: string, I: CalcInputs): IraDeductionBands {
  const covered = usesSingleThresholds(status)
    ? { lo: I.iraDeductionPhaseoutSingleLo || IRA_DEDUCTION_PHASEOUT_SINGLE_LO, hi: I.iraDeductionPhaseoutSingleHi || IRA_DEDUCTION_PHASEOUT_SINGLE_HI }
    : { lo: I.iraDeductionPhaseoutMFJLo || IRA_DEDUCTION_PHASEOUT_MFJ_LO, hi: I.iraDeductionPhaseoutMFJHi || IRA_DEDUCTION_PHASEOUT_MFJ_HI }
  // No single-filer spousal case (no spouse) — the covered band stands in; it's never
  // selected for a single filer since spouseCoveredByWorkplacePlan is always false there.
  const spousalNotCovered = usesSingleThresholds(status)
    ? covered
    : { lo: I.iraDeductionPhaseoutSpousalMFJLo || IRA_DEDUCTION_PHASEOUT_SPOUSAL_MFJ_LO, hi: I.iraDeductionPhaseoutSpousalMFJHi || IRA_DEDUCTION_PHASEOUT_SPOUSAL_MFJ_HI }
  return { covered, spousalNotCovered }
}

/** One person's year, as far as sizing their contributions goes. */
export interface WorkingYear {
  readonly age: number
  /** Still working: not retired, and in the household. */
  readonly working: boolean
  /** The pay a 401(k) or 457(b) deferral comes out of. */
  readonly salary: number
  /** Salary, bonus and RSU vests. */
  readonly pay: number
  /** Self-employment compensation: net profit less the deductible half of SE tax. */
  readonly seComp: number
}

export interface PersonContributions {
  readonly c401k: number
  readonly c457b: number
  /** What income leaves of the Roth IRA limit, before asking how much was requested. */
  readonly rothRoom: number
  readonly rothIra: number
  readonly tradIra: TradIraContributionSplit
  readonly hsa: number
  readonly hsaDeductible: number
}

const NO_IRA: TradIraContributionSplit = { contributed: 0, deductible: 0, nondeductible: 0 }

/**
 * What each person puts into a 401(k), 457(b), IRA and HSA in one year, after every IRS limit. The projection, the
 * Cash Flow snapshot and the tax-rate estimate all size contributions here, so they cannot disagree.
 *
 * - The 457(b) limit is separate from the 401(k) one, but both come out of the same paycheck: the 401(k) claims pay first.
 * - The IRA income tests are on AGI (IRC §408A(c)(3)(C), §219(g)(3)): compensation less those deferrals.
 * - An IRA contribution is capped at compensation (§219(b)(1)(B)); a joint filer may count the spouse's (§219(c)).
 * - Roth takes the shared IRA limit first; the deduction phase-out depends on workplace-plan coverage (Pub. 590-A).
 */
export function sizeContributions(
  I: CalcInputs, year: { p1: WorkingYear; p2: WorkingYear }, p2on: boolean, band = iraDeductionBand(I.filingStatus || 'mfj', I),
): { p1: PersonContributions; p2: PersonContributions; iraIncome: number } {
  const status = I.filingStatus || 'mfj'
  const deferrals = (p: 'p1' | 'p2') => {
    const { age, working, salary } = year[p]
    if (!working) return { c401k: 0, c457b: 0 }
    const c401k = Math.min(salary * (I[`${p}ContribRate`] || 0), eff401kLimit(age, I))
    const limit457b = eff457bLimit(age, I[`${p}NormalRetirementAge`] || 65, I[`${p}457bUnderutilizedRoom`] || 0, I)
    return { c401k, c457b: Math.min(salary * (I[`${p}457bContribRate`] || 0), limit457b, Math.max(0, salary - c401k)) }
  }
  const d = { p1: deferrals('p1'), p2: deferrals('p2') }
  const comp = {
    p1: year.p1.working ? year.p1.pay + year.p1.seComp : 0,
    p2: year.p2.working ? year.p2.pay + year.p2.seComp : 0,
  }
  const iraIncome = Math.max(0, comp.p1 + comp.p2 - d.p1.c401k - d.p2.c401k - d.p1.c457b - d.p2.c457b)
  const joint = !usesSingleThresholds(status)

  const ira = (p: 'p1' | 'p2', other: 'p1' | 'p2') => {
    const limit = effIraLimit(year[p].age, I)
    const rothRoom = rothEligible(iraIncome, status, limit, I)
    if (!year[p].working) return { rothRoom, rothIra: 0, tradIra: NO_IRA }
    const compCap = joint ? comp.p1 + comp.p2 : comp[p]
    const rothIra = Math.min(I[`${p}RothContrib`] || 0, rothRoom, compCap)
    const deductionRoom = tradIraDeductionRoom(
      limit, iraIncome, I[`${p}CoveredByWorkplacePlan`] === 1, p2on && I[`${other}CoveredByWorkplacePlan`] === 1, band)
    const tradIra = tradIraContributionSplit(
      Math.min(I[`${p}TradIraContrib`] || 0, Math.max(0, compCap - rothIra)), limit, rothIra, deductionRoom)
    return { rothRoom, rothIra, tradIra }
  }

  const hsaRequested = (p: 'p1' | 'p2'): number => year[p].working ? (I[`${p}HSAEmployee`] || 0) + (I[`${p}HSAEmployer`] || 0) : 0
  const hsaSplit = hsaContributionSplit({
    coverageType: I.hsaCoverageType || 'self',
    p1Age: year.p1.age, p2Age: year.p2.age, p2Enabled: p2on,
    p1Requested: hsaRequested('p1'), p2Requested: hsaRequested('p2'),
    selfLimit: I.irsHsaSelfLimit || FALLBACK_HSA_SELF_LIMIT,
    familyLimit: I.irsHsaFamilyLimit || FALLBACK_HSA_FAMILY_LIMIT,
    catchupLimit: I.irsHsaCatchupLimit || FALLBACK_HSA_CATCHUP,
  })
  const hsa = (p: 'p1' | 'p2', landed: number) => ({
    hsa: landed,
    hsaDeductible: year[p].working ? hsaEmployeeDeductible(I[`${p}HSAEmployee`] || 0, I[`${p}HSAEmployer`] || 0, landed) : 0,
  })

  return {
    p1: { ...d.p1, ...ira('p1', 'p2'), ...hsa('p1', hsaSplit.p1Contributed) },
    p2: { ...d.p2, ...ira('p2', 'p1'), ...hsa('p2', hsaSplit.p2Contributed) },
    iraIncome,
  }
}
