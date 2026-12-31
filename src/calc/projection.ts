import { r2, rRatio } from '../format/index'
import { realRet, inflationRate, fireTargetForYear, healthcareGrowthAt, survivorSpendOf } from './fire.js'
import {
  FALLBACK_415C_LIMIT,
  IRA_FIRST_HOME_BUYER_LIFETIME_CAP,
  MEDICARE_ELIGIBLE_AGE,
  EARLY_WITHDRAWAL_AGE,
  SS_WAGE_BASE,
  SE_NET_EARNINGS_FACTOR,
  SECTION_121_EXCLUSION_MFJ,
  SECTION_121_EXCLUSION_SINGLE,
  HSA_EARLY_WITHDRAWAL_PENALTY,
  ACA_FPL_CLIFF,
  FALLBACK_401K_LIMIT,
} from '../constants/financial.js'
// ROTH_PHASEOUT_* retained as fallbacks when inputs don't have user-set values
import { rmdDivisor, rmdStartAge } from './rmd.js'
import { calcIRMAASurcharge } from './irmaa.js'
import { householdSSBenefits, claimedSSBenefit, survivorSSSchedule, survivorSSAt, ssCutFactor, earningsTestYear, type SurvivorSSSchedule } from './ss.js'
import { annualDebtPayment, debtBalanceAfterYear, monthlyMortgagePayment, mortgagePayoffMonths, mortgageBalance, hasHome, homeLoanTerms, homeSaleAge, homeStartAge, pmiInYear } from './debt.js'
import {
  calcEffectiveTaxRateParts, calcRetirementTaxRateParts, calcStateIncomeTax, calcTaxableSocialSecurity, calcNIIT, calcLTCGTax,
  calcFederalIncomeTax, calcFederalIncomeTaxWithQbi, withAgedDeductions, stateSnapshotOf, stateMoveIndex, usesSingleThresholds, isRetiredAt, isOnBreakAt, breakStartOf, lifeInsPayoutAt, seppIsOn, taggedPerson, bridgeIncomeAt, getP1RSUGrants, getP2RSUGrants, activeRSU,
  type TaxRateParts, type StateRetirementIncome,
  seCompensation,
  calcSETax,
  taxableYieldRates, taxableYieldOn,
  gainHarvestOn, ltcgZeroBandRoom,
  currentGatedSalaries,
} from './tax.js'
import { acaNetPremiumForMagi, acaBenchmarkShare, acaScaleAt, calcFPL, acaContribCapPct, acaSubsidyEligible, medicaidEligibleAt, form8962FplPct, acaHouseholdSizeOf } from './aca.js'
import { solveRothConversionFill, rothFillTarget, rothConverters, allocateRothConversion } from './roth.js'
import {
  ALL_ACCOUNT_KINDS, ACCOUNT_KINDS, accountBalancesFor, drawByContext, drawFromPerson, refundToCash, outflowTally, drawPreference, drawContextKindOrder,
  rmdApplicableKinds, requiredRmdByKind, groupByRmdFamily, isAggregatingRmdFamily, routeIncome,
  isEarlyWithdrawalPenaltyExempt, earlyWithdrawalPenaltyRate, rule55Exempt, resolveSeppSourceKind,
  type AccountBalances, type AccountKind, type KindAmount, type RmdFamily,
} from './accounts.js'
import { applyTradIraConversion, iraEarlyWithdrawalExemptAmount, type IraDeductionBands, type TradIraContributionSplit, type TradIraConversionResult } from './ira.js'
import { eff401kLimit, iraDeductionBand, sizeContributions } from './contributions.js'
import { hsaWithdrawalSplit } from './hsa.js'
import { isRothIraQualified, withdrawFromRothIra, withdrawFromRoth401k } from './rothOrdering.js'
import { soloIfElected, sepIfElected, simpleEmployerIfElected, effSimpleLimit, simpleIraPenaltyRate, employerMatchDollars } from './selfEmployed.js'
import {
  getP1InheritedIraEntries, getP2InheritedIraEntries, inheritedIraInitialDivisor,
  inheritedIraDistributionForYear, ZERO_INHERITED_IRA_RESULT, type InheritedIraYearResult,
} from './inheritedIra.js'
import type { CalcInputs, DrawContext, ProjectionRow, SpendPhase, LifeExpense, Windfall, LongTermCareEvent, Pension, NqdcDeferral, LegacyNumberedInputs, RothConversionEntry, InheritedIraEntry, RSUGrant } from '../types/index.js'
import { yearOf } from '../utils/calendar.js'
import { capList, clampAge, projectionYears } from './bounds.js'

// ── Spend / life event helpers ───────────────────────────────────────

/** A phase only takes effect once it has an amount and a well-formed age range. */
const phaseIsUsable = (p: SpendPhase): boolean =>
  p.amount > 0 && p.startAge > 0 && p.endAge > 0 && p.endAge > p.startAge

export function getSpendPhases(I: CalcInputs): SpendPhase[] {
  if (Array.isArray(I.spendPhases)) return capList(I.spendPhases).filter(phaseIsUsable)
  // Fallback for v0.1.x JSON handed straight to the engine without going through storage.
  return legacySpendPhases(I).filter(phaseIsUsable)
}

/** The inputs with `annualSpend` replaced and every spend phase scaled by the same ratio, since a
 *  phase overrides `annualSpend` at the ages it covers. Healthcare is its own input and stays put. */
export function withScaledSpend(I: CalcInputs, annualSpend: number): CalcInputs {
  const spend = I.annualSpend || 0
  const ratio = spend > 0 ? annualSpend / spend : 1
  return { ...I, annualSpend, spendPhases: getSpendPhases(I).map(p => ({ ...p, amount: p.amount * ratio })) }
}

/** Folds the v0.1.x numbered scalars into the list model. Used by the storage migration. */
export function legacySpendPhases(I: LegacyNumberedInputs): SpendPhase[] {
  return [
    { label: I.spendPhase1Label || 'Phase 1', amount: I.spendPhase1Amount || 0, startAge: I.spendPhase1StartAge || 0, endAge: I.spendPhase1EndAge || 0 },
    { label: I.spendPhase2Label || 'Phase 2', amount: I.spendPhase2Amount || 0, startAge: I.spendPhase2StartAge || 0, endAge: I.spendPhase2EndAge || 0 },
    { label: I.spendPhase3Label || 'Phase 3', amount: I.spendPhase3Amount || 0, startAge: I.spendPhase3StartAge || 0, endAge: I.spendPhase3EndAge || 0 },
  ]
}

export function effectiveSpendForAge(I: CalcInputs, p1age: number): number {
  const phases = getSpendPhases(I)
  const active = phases.find(p => p1age >= p.startAge && p1age < p.endAge)
  return active ? active.amount : (I.currentAnnualSpend || 0)
}

/** An expense only takes effect once it has an amount and an age to land on. */
const expenseIsUsable = (e: LifeExpense): boolean => e.amount > 0 && e.age > 0

/** A second person's items are ignored on a solo plan. */
const ownedBySomeoneInPlan = (I: CalcInputs, e: { person: 'p1' | 'p2' }): boolean => e.person !== 'p2' || Number(I.p2Enabled) !== 0

export function getLifeExpenses(I: CalcInputs): LifeExpense[] {
  const list = Array.isArray(I.lifeExpenses) ? capList(I.lifeExpenses) : legacyLifeExpenses(I)
  return list.filter(e => expenseIsUsable(e) && ownedBySomeoneInPlan(I, e))
}

/** A windfall only takes effect once it has an amount and an age to land on — the
 *  structural mirror of expenseIsUsable. */
const windfallIsUsable = (w: Windfall): boolean => w.amount > 0 && w.age > 0

export function getWindfalls(I: CalcInputs): Windfall[] {
  return Array.isArray(I.windfalls) ? capList(I.windfalls).filter(w => windfallIsUsable(w) && ownedBySomeoneInPlan(I, w)) : []
}

/** Folds the v0.1.x numbered scalars into the list model. Used by the storage migration. */
export function legacyLifeExpenses(I: LegacyNumberedInputs): LifeExpense[] {
  return [
    { label: I.exp1Label || 'Expense 1', amount: I.exp1Amount || 0, person: 'p1', age: I.exp1P1Age || 0 },
    { label: I.exp2Label || 'Expense 2', amount: I.exp2Amount || 0, person: 'p1', age: I.exp2P1Age || 0 },
    { label: I.exp3Label || 'Expense 3', amount: I.exp3Amount || 0, person: 'p1', age: I.exp3P1Age || 0 },
  ]
}

/** An LTC episode only takes effect once it has a duration and a monthly cost. */
const ltcEventIsUsable = (e: LongTermCareEvent): boolean =>
  e.durationYears > 0 && e.monthlyCost > 0 && e.onsetAge > 0

export function getLongTermCareEvents(I: CalcInputs): LongTermCareEvent[] {
  return Array.isArray(I.longTermCareEvents) ? capList(I.longTermCareEvents).filter(e => ltcEventIsUsable(e) && ownedBySomeoneInPlan(I, e)) : []
}

/** One long-term care episode's net cost in one projection year, after insurance. Nothing once that person has died.
 *  The insurance benefit is a fixed dollar amount, so inflation shrinks it in today's dollars while the cost rises. */
export function longTermCareCostIn(
  I: Pick<CalcInputs, 'currentYear' | 'healthcareInflationExcess' | 'inflation'>,
  e: LongTermCareEvent,
  row: Pick<ProjectionRow, 'year' | 'p1age' | 'p2age' | 'deceased'>,
): number {
  const age = e.person === 'p1' ? row.p1age : row.p2age
  if (row.deceased === e.person || age < e.onsetAge || age >= e.onsetAge + e.durationYears) return 0
  const yearsFromToday = row.year - yearOf(I)
  const insurance = e.insuranceMonthlyBenefit * 12 * Math.pow(1 + inflationRate(I), -yearsFromToday)
  return Math.max(0, e.monthlyCost * 12 * healthcareGrowthAt(I, yearsFromToday) - insurance)
}

/** A pension only takes effect once it has a monthly amount and a start age. */
const pensionIsUsable = (p: Pension): boolean => p.monthlyAmount > 0 && p.startAge > 0

export function getPensions(I: CalcInputs): Pension[] {
  return Array.isArray(I.pensions) ? capList(I.pensions).filter(p => pensionIsUsable(p) && ownedBySomeoneInPlan(I, p)) : []
}

/**
 * A single pension's annual payment `yearsFromToday` years out — the same anchor every
 * other category-inflation figure uses, so a pension's COLA and healthcare's excess
 * inflation compound from the same reference point. 0 before the start age. Shared by the
 * main projection loop and Survivor Planning's independent what-if branches, so the two
 * cannot compute a different number for the same pension.
 */
export function pensionAnnualAmount(pension: Pension, personAge: number, yearsFromToday: number, inflation: number): number {
  if (personAge < pension.startAge) return 0
  const growth = Math.pow((1 + pension.colaPct * inflation) / (1 + inflation), yearsFromToday)
  return pension.monthlyAmount * 12 * growth
}

/** A deferral only takes effect once it has a positive amount and a payout year — the same
 *  usable-entry shape as pensionIsUsable/windfallIsUsable above. */
const nqdcIsUsable = (d: NqdcDeferral): boolean => d.amount > 0 && d.payoutYear > 0

export function getP1NqdcDeferrals(I: CalcInputs): NqdcDeferral[] {
  return Array.isArray(I.p1NqdcDeferrals) ? capList(I.p1NqdcDeferrals).filter(nqdcIsUsable) : []
}

export function getP2NqdcDeferrals(I: CalcInputs): NqdcDeferral[] {
  return Array.isArray(I.p2NqdcDeferrals) ? capList(I.p2NqdcDeferrals).filter(nqdcIsUsable) : []
}

/**
 * Sum of whichever deferrals are scheduled to pay out in exactly this calendar year — an
 * exact-year match, not an ongoing age-gated payment like pensionAnnualAmount, since a real
 * §409A election fixes its distribution year (or years, modeled here as one election per
 * payout year — see NqdcDeferral) at election time rather than an age the engine evaluates
 * every row. In the payout year's own dollars.
 */
export function nqdcPaymentForYear(deferrals: NqdcDeferral[], year: number): number {
  return deferrals.filter(d => d.payoutYear === year).reduce((s, d) => s + d.amount, 0)
}

/**
 * Invests `fraction` of the year's guaranteed income (Social Security, pension, NQDC, inherited IRA) in each owner's taxable
 * account: while everyone works, all of it after an estimate of its tax; once someone has retired, only what the year's need
 * (which already carries that estimate) left over. step7bSettleYear charges the real tax.
 */
function bankGuaranteedIncome(
  p1Bal: AccountBalances, p2Bal: AccountBalances, fraction: number,
  gi: Pick<GuaranteedIncome, 'p1ss' | 'p2ss' | 'p1PensionIncome' | 'p2PensionIncome' | 'p1NqdcIncome' | 'p2NqdcIncome' | 'p1InheritedIraDist' | 'p2InheritedIraDist'>,
): void {
  bankCash(p1Bal, fraction * (gi.p1ss + gi.p1PensionIncome + gi.p1NqdcIncome + gi.p1InheritedIraDist))
  bankCash(p2Bal, fraction * (gi.p2ss + gi.p2PensionIncome + gi.p2NqdcIncome + gi.p2InheritedIraDist))
}

// ── Steady-state net draw (post-SS) ──────────────────────────────────
// The portfolio draw once BOTH partners have started SS at their actual
// claiming ages — read from the projection so it reflects real claim ages,
// Medicare transitions, and SS taxation rather than assuming both SS incomes
// are already active. Falls back to the last retired row (e.g. a partner who
// never claims within the horizon) or 0 if retirement is never reached.
export function steadyStateRow(rows: readonly ProjectionRow[], I: CalcInputs): ProjectionRow | undefined {
  const p2on = I.p2Enabled !== 0
  const bothClaiming = (r: ProjectionRow): boolean =>
    r.p1age >= (I.p1SSAge || 67) && (!p2on || r.p2age >= (I.p2SSAge || 67))
  const retiredRows = rows.filter(r => r.p1ret || r.p2ret)
  if (retiredRows.length === 0) return undefined
  return retiredRows.find(bothClaiming) ?? retiredRows[retiredRows.length - 1]
}

export function steadyStateNetDraw(rows: ProjectionRow[], I: CalcInputs): number {
  return steadyStateRow(rows, I)?.netDraw ?? 0
}

/** Sums every kind's balance for a person — the AccountBalances-map equivalent of the old
 *  `p1k + p1r + p1t + p1h + p1cash` locals. */
const totalOf = (bal: AccountBalances): number =>
  ALL_ACCOUNT_KINDS.reduce((s, k) => s + (bal[k] ?? 0), 0)

/** How much of one kind a balance snapshot lost between `before` and `after` — the single
 *  measurement every "amount actually distributed this year" figure in Step 7 is built
 *  from, taken fresh at whatever point it's needed rather than reused from an earlier,
 *  now-stale snapshot. Never negative (growth/deposits aren't a draw). */
const drawnSince = (before: AccountBalances, after: AccountBalances, kind: AccountKind): number =>
  Math.max(0, (before[kind] ?? 0) - (after[kind] ?? 0))

/** Gain the household's taxable sales realised between two snapshots of both partners' balances: the fall in the
 *  pooled unrealised gain (AccountBalances.taxableGain). A deposit adds basis, not gain, so it never offsets a sale.
 *  Never negative: a realised loss is not deducted. */
const realizedTaxableGain = (p1Before: AccountBalances, p2Before: AccountBalances, p1After: AccountBalances, p2After: AccountBalances): number =>
  Math.max(0, (p1Before.taxableGain ?? 0) + (p2Before.taxableGain ?? 0) - (p1After.taxableGain ?? 0) - (p2After.taxableGain ?? 0))

/** Snapshot of just the RMD-applicable kinds' balances — what requiredRmdByKind's
 *  priorYearEndBalances/preRmdBal params need. Generic over `kinds` rather than a
 *  hand-listed `{ trad401k, tradIra }` object literal: a two-key literal silently reads 0
 *  (`?? 0` on a missing key) for any RMD-applicable kind added later, understating that
 *  kind's RMD every year rather than erroring — 457b, the employer-plan family's
 *  second member, is one it would bite. */
const snapshotRmdBal = (bal: AccountBalances, kinds: readonly AccountKind[]): AccountBalances => {
  const out: AccountBalances = {}
  for (const k of kinds) out[k] = bal[k] ?? 0
  return out
}

/** Per-kind taxable-share distribution since `before`, for whichever kinds `kinds` names —
 *  the registry-generic replacement for a `kind === 'tradIra' ? total : 0` ternary: a
 *  future capturesSameYearMagi kind is included automatically once it has a balance-field
 *  entry and (if it carries basis) a basisFractionByKind entry, no new call site required. */
const distributedTaxableByKind = (
  kinds: readonly AccountKind[],
  before: AccountBalances,
  after: AccountBalances,
  basisFractionByKind: Partial<Record<AccountKind, number>> = {},
): Partial<Record<AccountKind, number>> => {
  const out: Partial<Record<AccountKind, number>> = {}
  for (const kind of kinds) {
    out[kind] = drawnSince(before, after, kind) * (1 - (basisFractionByKind[kind] ?? 0))
  }
  return out
}

/** Pre-tax kinds a liquidityDraw-context draw can reach past `taxable` — 457b/trad401k/
 *  tradIra/solo401k/sepIra/simpleIra, derived from the registry (not hand-listed) so a
 *  future liquidityDraw-context kind is covered automatically. rothIra/roth401k's own
 *  narrower non-qualified-earnings exposure to the same gap is a deliberate, documented
 *  omission (see measureLiquidityDraw below) — fixing it needs the real FIFO/pro-rata
 *  ordering and a ledger mutation, not just a tax number, so it's tracked as a follow-up
 *  rather than folded in here. HSA never reaches liquidityDraw at all (no drawContexts entry
 *  for it, accounts.ts), so it needs no exclusion. */
const LIQUIDITY_DRAW_PRETAX_KINDS: AccountKind[] = drawContextKindOrder('liquidityDraw')
  .filter(k => ACCOUNT_KINDS[k].feedsOrdinaryIncome && k !== 'rothIra' && k !== 'roth401k')

/** RMD-applicable kinds the IRC §401(a)(9)(C) "still working" exception can NEVER apply to
 *  — an IRA (Traditional/SEP/SIMPLE) has no still-working exception at all, ever, at any
 *  age or employment status; `solo401k` is a self-employed person's own plan, and the
 *  exception explicitly excludes a 5%-or-greater owner of the plan sponsor, which a Solo
 *  401(k) participant always is by construction (it's their own business). Every other
 *  RMD-applicable kind (`trad401k`, `457b`) keeps the model's existing p1ret/p2ret gate
 *  below as a reasonable proxy for "still employed at the plan's sponsor" — the one case
 *  the real exception can actually apply to. Derived from rmdFamily === 'ira' plus the one
 *  hand-named exception rather than fully hardcoded, so a future ira-family kind is covered
 *  automatically. */
const RMD_ALWAYS_REQUIRED_KINDS: AccountKind[] = ALL_ACCOUNT_KINDS
  .filter(k => ACCOUNT_KINDS[k].rmdApplicable && (ACCOUNT_KINDS[k].rmdFamily === 'ira' || k === 'solo401k'))

/**
 * Measures the income and penalty of one liquidityDraw-context draw (a Roth-conversion
 * tax bill or a home-down-payment shortfall) that may have reached past `taxable` into a
 * pre-tax kind. These draws run before Step 7's own p1Step7StartBal/p2Step7StartBal
 * snapshot exists, so they're structurally invisible to every one of Step 7's own
 * drawnSince-based measurements (income tax, the early-withdrawal penalty and the
 * IRMAA/ACA/SS-provisional MAGI, step7bSettleYear) unless measured
 * here, at the point of the draw, against a snapshot bracketing just this one draw.
 *
 * Mirrors step7bSettleYear's kind-aware income and earlyPenalty (SIMPLE
 * IRA's own time-windowed 25%-then-10% rate included), but deliberately simpler in two ways:
 * (1) no 72(t)-SEPP-designated-account carve-out and no §72(t)(2) exception-pool offset —
 * always the kind's plain rate, a conservative (overstate, never understate) simplification
 * consistent with this file's existing convention (see rothIraFractions' own doc comment);
 * (2) rothIra/roth401k are excluded entirely (see LIQUIDITY_DRAW_PRETAX_KINDS above).
 *
 * Draws nothing itself: step7bSettleYear charges the tax and this penalty and draws both, so the
 * dollars that pay them are measured as income too (IRC §402(a)).
 *
 * Reduces `iraBasis` in place for whatever tradIra this draw reached, so Step 7's own later
 * basis reduction (which only measures draws since ITS OWN, later snapshot) doesn't
 * overstate the caller's remaining basis for future years.
 */
function measureLiquidityDraw(
  before: AccountBalances,
  after: AccountBalances,
  age: number,
  iraBasis: number,
  year: number,
  simpleFirstContribYear: number,
): { penalty: number; magiByKind: KindAmount[]; iraBasis: number } {
  let penalty = 0
  const magiByKind: KindAmount[] = []
  const iraBeforeDraw = before.tradIra ?? 0
  const iraBasisFraction = iraBeforeDraw > 0 ? Math.min(1, iraBasis / iraBeforeDraw) : 0
  const iraDrawn = drawnSince(before, after, 'tradIra')
  for (const kind of LIQUIDITY_DRAW_PRETAX_KINDS) {
    const drawn = drawnSince(before, after, kind)
    if (drawn <= 0) continue
    const taxable = kind === 'tradIra' ? drawn * (1 - iraBasisFraction) : drawn
    if (ACCOUNT_KINDS[kind].capturesSameYearMagi) magiByKind.push({ kind, amount: taxable })
    if (isEarlyWithdrawalPenaltyExempt(kind) || age >= EARLY_WITHDRAWAL_AGE) continue
    const rate = kind === 'simpleIra' ? simpleIraPenaltyRate(year, simpleFirstContribYear) : earlyWithdrawalPenaltyRate(kind)
    penalty += taxable * rate
  }
  const nextIraBasis = iraDrawn > 0 ? Math.max(0, iraBasis - iraDrawn * iraBasisFraction) : iraBasis
  return { penalty, magiByKind, iraBasis: nextIraBasis }
}

/** rothIra's tax-free fraction and penalty rate for a non-qualified distribution, freshly
 *  derived from the real FIFO ordering (withdrawFromRothIra) against whatever cumulative
 *  amount has actually been drawn at the point of the call — never reused across sites, the
 *  way HSA's threshold split (hsaWithdrawalSplit) is also always recomputed fresh rather than
 *  blended once. rothIra's ordering is sequential (basis, then conversions oldest-year-first,
 *  then earnings), so the tax-free share of "the next dollar drawn" depends on how much has
 *  already been drawn this row — unlike tradIra's Form-8606 pro-rata fraction, it is not a
 *  constant ratio a caller can compute once and reapply to a larger later total. `qualified`
 *  short-circuits to fully tax/penalty-free; a zero/undrawn amount defaults to fully taxable
 *  and the full penalty rate — the conservative direction (overstate exposure, never
 *  understate it) for a caller that ends up multiplying by a nonzero amount anyway. */
const rothIraFractions = (
  qualified: boolean,
  drawnAmount: number,
  contribBasis: number,
  ledger: readonly RothConversionEntry[],
  year: number,
): { taxFreeFraction: number; penaltyRate: number } => {
  if (qualified) return { taxFreeFraction: 1, penaltyRate: 0 }
  if (drawnAmount <= 0) return { taxFreeFraction: 0, penaltyRate: earlyWithdrawalPenaltyRate('rothIra') }
  const ordering = withdrawFromRothIra(drawnAmount, contribBasis, ledger, year)
  return {
    taxFreeFraction: (ordering.basisWithdrawn + ordering.conversionPrincipalWithdrawn) / drawnAmount,
    penaltyRate: (ordering.conversionRecapturePenalty + ordering.earningsWithdrawn * earlyWithdrawalPenaltyRate('rothIra')) / drawnAmount,
  }
}

/** Applies one person's Traditional IRA → Roth conversion: moves the converted dollars,
 *  updates cumulative basis, and returns the ledger entries — factored out since the p1/p2
 *  call sites otherwise duplicate the same five-line balance/basis mutation. */
function applyPersonTradIraConversion(
  bal: AccountBalances,
  conv: TradIraConversionResult | null,
): { basis: number; ledgerEntries: RothConversionEntry[] } | null {
  if (!conv || conv.converted <= 0) return null
  // Sized before the year's first tax draw, which may have taken from this account since.
  const moved = Math.min(conv.converted, Math.max(0, bal.tradIra ?? 0))
  bal.tradIra = (bal.tradIra ?? 0) - moved
  bal.rothIra = (bal.rothIra ?? 0) + moved
  const share = moved / conv.converted
  return { basis: conv.remainingBasis, ledgerEntries: share === 1 ? conv.ledgerEntries : conv.ledgerEntries.map(e => ({ ...e, amount: e.amount * share })) }
}

interface ProjectionContext {
  readonly p1Ret: number
  readonly p2Ret: number
  readonly rr: number
  readonly rrR: number
  readonly lifeExp: LifeExpense[]
  readonly spendPhases: SpendPhase[]
  readonly ltcEvents: LongTermCareEvent[]
  readonly pensions: Pension[]
  readonly windfalls: Windfall[]
  readonly p1NqdcDeferrals: NqdcDeferral[]
  readonly p2NqdcDeferrals: NqdcDeferral[]
  readonly p2on: boolean
  readonly stateTaxesSS: boolean
  /** The selected state's schedule for this filing status carries a Social Security credit */
  readonly stateSsCredit: boolean
  readonly incrementalStateTax: (base: number, add: number, retirement?: StateRetirementIncome) => number
  readonly p1InheritedIraEntries: InheritedIraEntry[]
  readonly p2InheritedIraEntries: InheritedIraEntry[]
  readonly p1InheritedIraDivisors: number[]
  readonly p2InheritedIraDivisors: number[]
  readonly p1RsuGrants: RSUGrant[]
  readonly p2RsuGrants: RSUGrant[]
  readonly extraMonthly: number
  readonly ssBenefits: ReturnType<typeof householdSSBenefits>
  readonly homeEnabled: boolean
  readonly downPayment: number
  /** Person 1's age when the home sells (homeSaleAge); Infinity when it is kept. */
  readonly homeSaleAge: number
  /** What the home was worth when its schedule starts: the purchase price, or today's value for a home owned now. */
  readonly homePrice: number
  /** What was paid for it, a sum fixed in the dollars of that day. */
  readonly homeBasis: number
  readonly mortgagePrin: number
  readonly mortRate: number
  readonly annualPnI: number
  readonly annualPropTax: number
  readonly annualInsMaint: number
  readonly pmiMonthly: number
  readonly pmiPayments: number
  readonly purchaseP1Age: number
  readonly mortTermYrs: number
  readonly payoffMonths: number
  readonly p1RmdAge: number
  readonly p2RmdAge: number
  /** First row index at which each partner is dead (Infinity: never, or survivors aren't modelled). */
  readonly death: { readonly p1Idx: number; readonly p2Idx: number }
  /** Each partner's own and widow(er) benefits as the survivor, each with its start age (null: never the survivor). */
  readonly survivorSS: { readonly p1: SurvivorSSSchedule | null; readonly p2: SurvivorSSSchedule | null }
  /** Share of couple spending the survivor needs (survivorSpendOf). */
  readonly survivorSpendPct: number
  readonly rmdKinds: AccountKind[]
  readonly laggedRmdKinds: AccountKind[]
  readonly sameYearMagiKinds: AccountKind[]
  readonly iraDedBand: IraDeductionBands
}

interface ProjectionState {
  p1Bal: AccountBalances
  p2Bal: AccountBalances
  /** Which draw order this row uses; reset each row once its pre-draw MAGI is known (acaTaxFreeFirstApplies). */
  waterfall: DrawContext
  p1sal: number
  p2sal: number
  /** Pay as if no career break happened: it keeps growing through a break, and pay resumes from it. */
  p1payPath: number
  p2payPath: number
  /** Whole months of Social Security benefit the earnings test has withheld so far; credited back after the FRA year. */
  p1WithheldMonths: number
  p2WithheldMonths: number
  p1debt: number
  p2debt: number
  v1debt: number
  v2debt: number
  p1InheritedIraBalances: number[]
  p2InheritedIraBalances: number[]
  prevP1RmdBal: AccountBalances
  prevP2RmdBal: AccountBalances
  p1TradIraBasis: number
  p2TradIraBasis: number
  p1RothContribBasis: number
  p2RothContribBasis: number
  p1RothConversionLedger: RothConversionEntry[]
  p2RothConversionLedger: RothConversionEntry[]
  p1Roth401kContribBasis: number
  p2Roth401kContribBasis: number
  prevP1RmdByKind: Partial<Record<AccountKind, number>>
  prevP2RmdByKind: Partial<Record<AccountKind, number>>
  p1HomeBuyerLifetimeRemaining: number
  /** Each processed year's settled own-year IRMAA MAGI, in order: the lookback source two years later. */
  readonly irmaaMagiHistory: number[]
  /** Whether each processed year filed on single thresholds: the lookback year's status prices a later IRMAA surcharge. */
  readonly irmaaSingleHistory: boolean[]
  /** Index of the first year everyone is retired (the SSA-44 window starts there), or null before that. */
  irmaaRetireIdx: number | null
  irmaaDeathIdx: number | null
  /** Housing cost in the first row, which the household's current spending already includes (-1 until set). */
  housingBaseline: number
  p2HomeBuyerLifetimeRemaining: number
  /** The 72(t) series' penalty-free payments so far (taxable part, real dollars): what §72(t)(4) recaptures if it breaks. */
  seppPaidPenaltyFree: number
  /** The series was modified (drawn beyond its payment) inside its window: it no longer shields anything. */
  seppBroken: boolean
}

interface YearFrame {
  readonly year: number
  readonly p1age: number
  readonly p2age: number
  readonly p1ret: boolean
  readonly p2ret: boolean
  readonly bothRet: boolean
  readonly healthcareGrowth: number
  /** This year's multiplier on the ACA Applicable Percentage Table (acaScaleAt). */
  readonly capIndex: number
  readonly housingGrowth: number
  readonly phase: string
  readonly inflation: number
  readonly unindexedThresholdFactor: number
  /** Past this partner's life expectancy: the household is the other partner alone, filing single. */
  readonly p1Dead: boolean
  readonly p2Dead: boolean
  /** The ages the tax and IRMAA functions see: a single filer is read from the P1 slot, so a surviving P2 sits there. */
  readonly taxP1age: number
  readonly taxP2age: number
}

function yearFrame(
  I: Pick<CalcInputs, 'currentYear' | 'p1Age' | 'p2Age' | 'healthcareInflationExcess' | 'housingInflationExcess' | 'acaIndexingIncomeGrowth' | 'p1Name' | 'p2Name' | 'inflation'>,
  ctx: Pick<ProjectionContext, 'p1Ret' | 'p2Ret' | 'p2on' | 'death'>,
  i: number,
): YearFrame {
  const year  = yearOf(I) + i
  const p1age = (I.p1Age || 0) + i
  const p2age = (I.p2Age || 0) + i
  const p1Dead = i >= ctx.death.p1Idx
  const p2Dead = i >= ctx.death.p2Idx
  const p1ret = p1Dead || isRetiredAt(p1age, ctx.p1Ret)
  // A switched-off partner follows P1, so leftover ages in the form can neither keep a retired household "working"
  // nor start a working one drawing.
  const p2ret = ctx.p2on ? p2Dead || isRetiredAt(p2age, ctx.p2Ret) : p1ret
  const bothRet = p1ret && p2ret

  // Real growth for the cost categories that empirically outpace general inflation.
  // 0 excess (the default for anything not listed here) holds flat, same as every other
  // real-dollar figure in the model.
  const healthcareGrowth = healthcareGrowthAt(I, i)
  const capIndex         = acaScaleAt(I, i).capIndex
  const housingGrowth    = Math.pow(1 + (I.housingInflationExcess || 0), i)

  let phase = 'Accumulating'
  if (p1ret && !p2ret) phase = `${I.p1Name} Retired, ${I.p2Name} Working`
  else if (!p1ret && ctx.p2on && p2ret)   phase = `${I.p1Name} Working, ${I.p2Name} Retired`
  else if (bothRet)                   phase = ctx.p2on && !p1Dead && !p2Dead ? 'Both Retired' : 'Retired'

  const inflation = inflationRate(I)
  // IRC §86's SS provisional-income thresholds and IRC §1411's NIIT threshold are both
  // permanently fixed in nominal dollars (unlike the tax brackets/standard deduction,
  // which are indexed and so held flat in real terms across the whole projection) — same
  // "erodes in real terms" shrinkage as a colaPct: 0 pension above, at year i's inflation.
  // See calcTaxableSocialSecurity's/calcNIIT's own doc comments (tax.ts). The 72(t) SEPP
  // draw below uses this same real-dollar-decay concept, but relative to its own series
  // start (not this projection's day 0 — see its own local factor in step7RetirementDraw), since a
  // SEPP payment is fixed in nominal dollars from whenever the series itself begins.
  const unindexedThresholdFactor = Math.pow(1 + inflation, -i)

  const taxP1age = p1Dead ? p2age : p1age
  const taxP2age = !ctx.p2on || p1Dead || p2Dead ? 0 : p2age

  return { year, p1age, p2age, p1ret, p2ret, bothRet, healthcareGrowth, capIndex, housingGrowth, phase, inflation, unindexedThresholdFactor, p1Dead, p2Dead, taxP1age, taxP2age }
}

interface GuaranteedIncome {
  readonly p1ss: number
  readonly p2ss: number
  /** Benefit the retirement earnings test withheld this year (already taken out of p1ss / p2ss). */
  readonly p1ssWithheld: number
  readonly p2ssWithheld: number
  /** Wages and net self-employment earnings the earnings test counts, whether or not the person has claimed. */
  readonly p1TestEarnings: number
  readonly p2TestEarnings: number
  readonly phaseSuffix: string
  readonly p1PensionIncome: number
  readonly p2PensionIncome: number
  readonly pensionIncome: number
  readonly pensionLabels: string
  readonly p1NqdcIncome: number
  readonly p2NqdcIncome: number
  readonly nqdcIncome: number
  readonly nqdcLabels: string
  readonly p1InheritedIraResults: InheritedIraYearResult[]
  readonly p2InheritedIraResults: InheritedIraYearResult[]
  readonly p1InheritedIraDist: number
  readonly p2InheritedIraDist: number
  readonly p1InheritedIraTaxable: number
  readonly p2InheritedIraTaxable: number
  readonly inheritedIraIncome: number
  readonly inheritedIraDist: number
  readonly inheritedIraLabels: string
  readonly bridgeAmt: number
  /** The part of bridgeAmt that is ordinary income (after the self-employment tax deduction). */
  readonly bridgeTaxable: number
  /** Social Security and Medicare (or self-employment) tax on bridgeAmt. */
  readonly bridgePayrollTax: number
  /** Dividends and interest each person's taxable account pays this year (taxableYieldRates × the year-start balance).
   *  Reinvested: part of the return, not cash to spend. 0 while the yield is off. */
  readonly p1Yield: number
  readonly p2Yield: number
  /** The household's qualified-dividend and ordinary (interest, non-qualified) shares of that yield. */
  readonly qualYield: number
  readonly ordYield: number
  /** Each person's taxable balance the yield was paid on. */
  readonly p1YieldBase: number
  readonly p2YieldBase: number
}

function yieldIncome(I: CalcInputs, st: Pick<ProjectionState, 'p1Bal' | 'p2Bal'>): Pick<GuaranteedIncome, 'p1Yield' | 'p2Yield' | 'qualYield' | 'ordYield' | 'p1YieldBase' | 'p2YieldBase'> {
  const r = taxableYieldRates(I)
  const t1 = Math.max(0, st.p1Bal.taxable ?? 0)
  const t2 = Math.max(0, st.p2Bal.taxable ?? 0)
  const rate = r.qualified + r.ordinary
  return { p1Yield: rate * t1, p2Yield: rate * t2, qualYield: r.qualified * (t1 + t2), ordYield: r.ordinary * (t1 + t2), p1YieldBase: t1, p2YieldBase: t2 }
}

function guaranteedIncome(
  I: Pick<CalcInputs, 'p1SSAge' | 'p2SSAge' | 'ssCutEnabled' | 'ssCutYear' | 'ssCutPayablePct' | 'p1BridgeEnabled' | 'p2BridgeEnabled' | 'p1BridgeIncome' | 'p1BridgeType' | 'p1BridgeStartAge' | 'p1BridgeEndAge' | 'p2BridgeIncome' | 'p2BridgeType' | 'p2BridgeStartAge' | 'p2BridgeEndAge' | 'ssWageBase'>,
  ctx: Pick<ProjectionContext, 'p2on' | 'ssBenefits' | 'survivorSS' | 'pensions' | 'p1NqdcDeferrals' | 'p2NqdcDeferrals' | 'p1InheritedIraEntries' | 'p2InheritedIraEntries' | 'p1InheritedIraDivisors' | 'p2InheritedIraDivisors'>,
  st: Pick<ProjectionState, 'waterfall' | 'p1InheritedIraBalances' | 'p2InheritedIraBalances'>,
  yf: Pick<YearFrame, 'year' | 'p1age' | 'p2age' | 'inflation' | 'p1Dead' | 'p2Dead' | 'unindexedThresholdFactor'>,
  i: number,
): GuaranteedIncome {
  const { year, p1age, p2age, inflation } = yf
  let phaseSuffix = ''
  // Claiming is independent of retiring — a benefit can start at 62 while still working.
  // Once claimed, each partner gets their own benefit, or a spousal top-up (50% of the
  // other partner's PIA, reduced for claiming before their own FRA) once the other
  // partner has also filed — SSA cannot pay a spousal benefit before the primary worker
  // has claimed, so the top-up only kicks in the year both are claiming.
  const p1Filed = p1age >= I.p1SSAge
  const p2Filed = ctx.p2on && p2age >= I.p2SSAge
  // After a death the deceased's own benefit stops and the survivor collects the larger of their
  // own benefit (from their own claiming age) and the widow(er) benefit (from its own start age).
  const survSS = (s: SurvivorSSSchedule | null, age: number): number => (s ? survivorSSAt(s, age) : 0)
  const cut = ssCutFactor(I, year)
  const p1ss = cut * (yf.p1Dead ? 0 : yf.p2Dead ? survSS(ctx.survivorSS.p1, p1age) : claimedSSBenefit(ctx.ssBenefits.p1, p1Filed, p2Filed))
  const p2ss = cut * (yf.p2Dead ? 0 : yf.p1Dead ? survSS(ctx.survivorSS.p2, p2age) : claimedSSBenefit(ctx.ssBenefits.p2, p2Filed, p1Filed))
  if (p1ss > 0) phaseSuffix += ' + P1 SS'
  if (p2ss > 0) phaseSuffix += ' + P2 SS'

  // Pension income, per person. colaPct is the fraction of CPI the pension keeps up
  // with — 0 (the common case for private plans) means a fixed nominal payment that
  // erodes in real terms as inflation compounds; 1 fully tracks inflation and holds flat.
  // A deceased partner's pension continues to the survivor at its survivorContinuationPct.
  const pensionOf = (person: 'p1' | 'p2', alive: boolean): number => ctx.pensions.filter(p => p.person === person)
    .reduce((s, p) => s + pensionAnnualAmount(p, person === 'p1' ? p1age : p2age, i, inflation) * (alive ? 1 : (p.survivorContinuationPct || 0)), 0)
  const p1PensionIncome = (yf.p1Dead ? 0 : pensionOf('p1', true)) + (yf.p2Dead ? pensionOf('p2', false) : 0)
  const p2PensionIncome = (ctx.p2on && !yf.p2Dead ? pensionOf('p2', true) : 0) + (yf.p1Dead ? pensionOf('p1', false) : 0)
  const pensionIncome = p1PensionIncome + p2PensionIncome
  const pensionLabels = ctx.pensions
    .filter(p => (p.person === 'p1' ? p1age : p2age) >= p.startAge)
    .map(p => p.label).join(', ')
  if (p1PensionIncome > 0) phaseSuffix += ' + P1 Pension'
  if (p2PensionIncome > 0) phaseSuffix += ' + P2 Pension'

  // NQDC — fixed at election time (IRC §409A), so this is an exact-year match against
  // the current row's calendar year, not an age-gated ongoing payment like pension
  // income above. The amount is a fixed sum, so it is deflated to today's dollars like a
  // pension with no COLA. Never touched by the retirement waterfall (see Step 7 below).
  const p1NqdcIncome = nqdcPaymentForYear(ctx.p1NqdcDeferrals, year) * yf.unindexedThresholdFactor
  const p2NqdcIncome = ctx.p2on || yf.p2Dead ? nqdcPaymentForYear(ctx.p2NqdcDeferrals, year) * yf.unindexedThresholdFactor : 0
  const nqdcIncome = p1NqdcIncome + p2NqdcIncome
  const nqdcLabels = [...ctx.p1NqdcDeferrals, ...(ctx.p2on || yf.p2Dead ? ctx.p2NqdcDeferrals : [])]
    .filter(d => d.payoutYear === year)
    .map(d => d.label).join(', ')
  if (p1NqdcIncome > 0) phaseSuffix += ' + P1 NQDC'
  if (p2NqdcIncome > 0) phaseSuffix += ' + P2 NQDC'

  // Inherited IRA — each entry has its own tracked, compounding balance (unlike NQDC's
  // flat scheduled amount above), so its forced distribution is computed from the
  // balance as it stood at the end of last year and only takes effect once a full year
  // has elapsed (i > 0) — the same "nothing happens in the snapshot row" convention
  // every other balance-tracked required distribution in this engine already follows
  // (p1Rmd/p2Rmd are likewise 0 at i === 0, however old either partner already is).
  // Never touched by the retirement withdrawal waterfall — see
  // inheritedIraDistributionForYear (src/calc/inheritedIra.ts) for the two distribution
  // regimes and their citations.
  const p1InheritedIraResults = i > 0 && !yf.p1Dead
    ? ctx.p1InheritedIraEntries.map((entry, idx) =>
        inheritedIraDistributionForYear(entry, year, ctx.p1InheritedIraDivisors[idx], st.p1InheritedIraBalances[idx]))
    : ctx.p1InheritedIraEntries.map(() => ZERO_INHERITED_IRA_RESULT)
  const p2InheritedIraResults = (ctx.p2on && i > 0)
    ? ctx.p2InheritedIraEntries.map((entry, idx) =>
        inheritedIraDistributionForYear(entry, year, ctx.p2InheritedIraDivisors[idx], st.p2InheritedIraBalances[idx]))
    : ctx.p2InheritedIraEntries.map(() => ZERO_INHERITED_IRA_RESULT)
  const p1InheritedIraDist = p1InheritedIraResults.reduce((s, r) => s + r.distribution, 0)
  const p2InheritedIraDist = p2InheritedIraResults.reduce((s, r) => s + r.distribution, 0)
  const p1InheritedIraTaxable = p1InheritedIraResults.reduce((s, r) => s + r.taxableIncome, 0)
  const p2InheritedIraTaxable = p2InheritedIraResults.reduce((s, r) => s + r.taxableIncome, 0)
  // Combined ordinary-income-feeding portion — $0 for a Roth-sourced entry's
  // distribution even though that distribution still happened and still reduced its own
  // balance (see the per-entry taxableIncome/distribution split above).
  const inheritedIraIncome = p1InheritedIraTaxable + p2InheritedIraTaxable
  // Total cash actually distributed this year, all sources — what leaves the tracked
  // balance(s) and, below, what the household actually receives (netDraw offset,
  // pre-retirement banking).
  const inheritedIraDist = p1InheritedIraDist + p2InheritedIraDist
  const inheritedIraLabels = [
    ...ctx.p1InheritedIraEntries.filter((_, idx) => p1InheritedIraResults[idx].distribution > 0),
    ...(ctx.p2on ? ctx.p2InheritedIraEntries.filter((_, idx) => p2InheritedIraResults[idx].distribution > 0) : []),
  ].map(e => e.label).join(', ')
  if (p1InheritedIraDist > 0) phaseSuffix += ' + P1 Inherited IRA'
  if (p2InheritedIraDist > 0) phaseSuffix += ' + P2 Inherited IRA'

  // Bridge income — computed early so the ACA MAGI estimate below can see it.
  const bridge = bridgeIncomeAt(I, { p1age, p2age, p2on: ctx.p2on, p1Dead: yf.p1Dead, p2Dead: yf.p2Dead })
  const bridgeAmt = bridge.amount

  return {
    p1ss, p2ss, p1ssWithheld: 0, p2ssWithheld: 0, p1TestEarnings: 0, p2TestEarnings: 0, phaseSuffix,
    p1PensionIncome, p2PensionIncome, pensionIncome, pensionLabels,
    p1NqdcIncome, p2NqdcIncome, nqdcIncome, nqdcLabels,
    p1InheritedIraResults, p2InheritedIraResults, p1InheritedIraDist, p2InheritedIraDist,
    p1InheritedIraTaxable, p2InheritedIraTaxable, inheritedIraIncome, inheritedIraDist, inheritedIraLabels,
    bridgeAmt, bridgeTaxable: bridge.taxable, bridgePayrollTax: bridge.payrollTax,
    p1Yield: 0, p2Yield: 0, qualYield: 0, ordYield: 0, p1YieldBase: 0, p2YieldBase: 0,
  }
}

/**
 * The Social Security retirement earnings test, applied once the year's earnings are known. Runs after both
 * guaranteedIncome (the scheduled benefit) and earnedIncome (wages, bonus, RSU vests) so every later step reads the
 * benefit actually paid. Counted: wages before payroll deductions, net self-employment earnings and bridge income;
 * not counted: pensions, Social Security, investment income and account withdrawals. Skipped once either partner has
 * died, when the survivor's benefit replaces the claimed one (the survivor-benefit version is not modelled).
 */
function applyEarningsTest(
  gi: GuaranteedIncome,
  ei: Pick<EarnedIncome, 'p1bonusAmt' | 'p2bonusAmt' | 'p1RSUAmt' | 'p2RSUAmt'>,
  I: Pick<CalcInputs, 'p1SS' | 'p2SS' | 'p1SSAge' | 'p2SSAge' | 'p1NetSEEarnings' | 'p2NetSEEarnings' | 'ssCutEnabled' | 'ssCutYear' | 'ssCutPayablePct' | 'ssEarningsTestLower' | 'ssEarningsTestHigher'>
    & Parameters<typeof bridgeIncomeAt>[0] & Parameters<typeof earningsTestYear>[0]['I'],
  ctx: Pick<ProjectionContext, 'p2on'>,
  st: Pick<ProjectionState, 'p1sal' | 'p2sal' | 'p1WithheldMonths' | 'p2WithheldMonths'>,
  yf: Pick<YearFrame, 'year' | 'p1age' | 'p2age' | 'p1ret' | 'p2ret' | 'p1Dead' | 'p2Dead' | 'unindexedThresholdFactor'>,
): GuaranteedIncome {
  if (yf.p1Dead || yf.p2Dead) return gi
  const { p1age, p2age } = yf
  const bridgeOf = (who: 'p1' | 'p2'): number =>
    bridgeIncomeAt(I, { p1age, p2age, p2on: ctx.p2on, p1Dead: who === 'p2', p2Dead: who === 'p1' }).amount
  // The test counts net earnings from self-employment: 92.35% of Schedule C profit, none under the $400 floor.
  const seEarned = (profit: number): number => {
    const t = calcSETax(profit, 0, undefined, yf.unindexedThresholdFactor)
    return t.seTax > 0 ? t.netEarnings : 0
  }
  const earned1 = (yf.p1ret ? 0 : st.p1sal + ei.p1bonusAmt + ei.p1RSUAmt + seEarned(I.p1NetSEEarnings || 0)) + bridgeOf('p1')
  const earned2 = ctx.p2on ? (yf.p2ret ? 0 : st.p2sal + ei.p2bonusAmt + ei.p2RSUAmt + seEarned(I.p2NetSEEarnings || 0)) + bridgeOf('p2') : 0
  const cut = ssCutFactor(I, yf.year)
  const p1Filed = p1age >= I.p1SSAge
  const p2Filed = ctx.p2on && p2age >= I.p2SSAge
  const r1 = p1Filed ? earningsTestYear({ I, who: 'p1', age: p1age, scheduled: gi.p1ss, earned: earned1, priorMonths: st.p1WithheldMonths, cut, otherFiled: p2Filed }) : null
  const r2 = p2Filed ? earningsTestYear({ I, who: 'p2', age: p2age, scheduled: gi.p2ss, earned: earned2, priorMonths: st.p2WithheldMonths, cut, otherFiled: p1Filed }) : null
  if (r1) st.p1WithheldMonths = r1.months
  if (r2) st.p2WithheldMonths = r2.months
  const p1ss = r1 ? r1.paid : gi.p1ss
  const p2ss = r2 ? r2.paid : gi.p2ss
  let phaseSuffix = gi.phaseSuffix
  if (gi.p1ss > 0 && p1ss <= 0) phaseSuffix = phaseSuffix.replace(' + P1 SS', '')
  if (gi.p2ss > 0 && p2ss <= 0) phaseSuffix = phaseSuffix.replace(' + P2 SS', '')
  return { ...gi, p1ss, p2ss, p1ssWithheld: r1?.withheld ?? 0, p2ssWithheld: r2?.withheld ?? 0, p1TestEarnings: earned1, p2TestEarnings: earned2, phaseSuffix }
}

interface EarnedIncome {
  readonly p1InBreak: boolean
  readonly p2InBreak: boolean
  readonly p1RSUAmt: number
  readonly p2RSUAmt: number
  readonly p1bonusAmt: number
  readonly p2bonusAmt: number
}

function earnedIncome(
  I: Pick<CalcInputs,
    'p1BreakEnabled' | 'p1BreakStartAge' | 'p1BreakEndAge' | 'p1BreakReturnSalary' | 'p1BreakIncome' | 'p1SalaryGrowth' | 'p1SalaryCap' | 'p1Bonus' |
    'p2BreakEnabled' | 'p2BreakStartAge' | 'p2BreakEndAge' | 'p2BreakReturnSalary' | 'p2BreakIncome' | 'p2SalaryGrowth' | 'p2SalaryCap' | 'p2Bonus'>,
  ctx: Pick<ProjectionContext, 'p2on' | 'p1RsuGrants' | 'p2RsuGrants' | 'p1Ret' | 'p2Ret'>,
  st: Pick<ProjectionState, 'waterfall' | 'p1sal' | 'p2sal' | 'p1payPath' | 'p2payPath'>,
  yf: Pick<YearFrame, 'p1age' | 'p2age' | 'p1ret' | 'p2ret' | 'p1Dead'>,
  i: number,
): EarnedIncome {
  const { p1age, p2age, p1ret, p2ret } = yf
  const p1InBreak   = isOnBreakAt(p1age, breakStartOf(I, 'p1'), I.p1BreakEndAge)
  const p1Returning = Number(I.p1BreakEnabled) === 1 && (I.p1BreakReturnSalary > 0) && (I.p1BreakEndAge > 0) && p1age === I.p1BreakEndAge
  const p2InBreak   = isOnBreakAt(p2age, breakStartOf(I, 'p2'), I.p2BreakEndAge)
  const p2Returning = Number(I.p2BreakEnabled) === 1 && (I.p2BreakReturnSalary > 0) && (I.p2BreakEndAge > 0) && p2age === I.p2BreakEndAge

  if (i > 0) {
    if (!p1ret) {
      st.p1payPath = p1Returning ? I.p1BreakReturnSalary : Math.min(st.p1payPath * (1 + I.p1SalaryGrowth), I.p1SalaryCap > 0 ? I.p1SalaryCap : 1e9)
      st.p1sal = p1InBreak ? I.p1BreakIncome || 0 : st.p1payPath
    } else st.p1sal = 0
    if (ctx.p2on && !p2ret) {
      st.p2payPath = p2Returning ? I.p2BreakReturnSalary : Math.min(st.p2payPath * (1 + I.p2SalaryGrowth), I.p2SalaryCap > 0 ? I.p2SalaryCap : 1e9)
      st.p2sal = p2InBreak ? I.p2BreakIncome || 0 : st.p2payPath
    } else st.p2sal = 0
  }

  // RSU vesting — gated the same as salary/401k contributions: paused during an active
  // career break as well as retirement (real-world vesting schedules don't pause for
  // unpaid leave, but the model treats a break as "income-generating activity has
  // stopped" everywhere else).
  const p1RSUAmt = yf.p1Dead ? 0 : activeRSU(ctx.p1RsuGrants, p1age, ctx.p1Ret, breakStartOf(I, 'p1'), I.p1BreakEndAge)
  const p2RSUAmt = ctx.p2on ? activeRSU(ctx.p2RsuGrants, p2age, ctx.p2Ret, breakStartOf(I, 'p2'), I.p2BreakEndAge) : 0

  // Bonuses → taxable. Computed ahead of taxRate below since
  // combinedIraIncome — and so the deductible Traditional IRA contribution taxRate needs
  // to see — depends on it.
  const p1bonusAmt = p1ret ? 0 : st.p1sal * (I.p1Bonus || 0)
  const p2bonusAmt = p2ret ? 0 : st.p2sal * (I.p2Bonus || 0)

  return { p1InBreak, p2InBreak, p1RSUAmt, p2RSUAmt, p1bonusAmt, p2bonusAmt }
}

interface ContributionSizing {
  readonly p1rothC: number
  readonly p2rothC: number
  readonly p1TradIraSplit: TradIraContributionSplit
  readonly p2TradIraSplit: TradIraContributionSplit
  readonly p1hsaC: number
  readonly p2hsaC: number
  readonly p1HsaDeductible: number
  readonly p2HsaDeductible: number
  readonly p1c401: number
  readonly p2c401: number
  readonly p1match: number
  readonly p2match: number
  readonly p1c457b: number
  readonly p2c457b: number
  readonly p1NetSE: number
  readonly p2NetSE: number
  /** Net self-employment earnings less the deductible half of the self-employment tax. */
  readonly p1SEComp: number
  readonly p2SEComp: number
  readonly p1Solo401kContrib: number
  readonly p2Solo401kContrib: number
  readonly p1SepContrib: number
  readonly p2SepContrib: number
  readonly p1SimpleDeferral: number
  readonly p2SimpleDeferral: number
  readonly p1SimpleEmployerContrib: number
  readonly p2SimpleEmployerContrib: number
  readonly p1SelfEmployedContrib: number
  readonly p2SelfEmployedContrib: number
  readonly p1MegaBackdoor: number
  readonly p2MegaBackdoor: number
}

function contributionSizing(
  I: CalcInputs,
  ctx: Pick<ProjectionContext, 'p2on' | 'iraDedBand'>,
  st: Pick<ProjectionState, 'waterfall' | 'p1sal' | 'p2sal'>,
  yf: Pick<YearFrame, 'p1age' | 'p2age' | 'p1ret' | 'p2ret' | 'unindexedThresholdFactor'>,
  ei: Pick<EarnedIncome, 'p1RSUAmt' | 'p2RSUAmt' | 'p1bonusAmt' | 'p2bonusAmt'>,
): ContributionSizing {
  const { p1age, p2age, p1ret, p2ret } = yf
  const { p1RSUAmt, p2RSUAmt, p1bonusAmt, p2bonusAmt } = ei

  // Self-employed compensation is net profit less the deductible half of SE tax (Pub. 560, Pub. 590-A); a SIMPLE IRA
  // instead uses net earnings from self-employment, 92.35% of profit (§408(p)(6)(A)(ii)).
  const wageBase = I.ssWageBase || SS_WAGE_BASE
  const p1SEComp = p1ret ? 0 : seCompensation(I.p1NetSEEarnings || 0, st.p1sal + p1bonusAmt + p1RSUAmt, wageBase, yf.unindexedThresholdFactor)
  const p2SEComp = (!ctx.p2on || p2ret) ? 0 : seCompensation(I.p2NetSEEarnings || 0, st.p2sal + p2bonusAmt + p2RSUAmt, wageBase, yf.unindexedThresholdFactor)
  const sized = sizeContributions(I, {
    p1: { age: p1age, working: !p1ret, salary: st.p1sal, pay: st.p1sal + p1bonusAmt + p1RSUAmt, seComp: p1SEComp },
    p2: { age: p2age, working: ctx.p2on && !p2ret, salary: st.p2sal, pay: st.p2sal + p2bonusAmt + p2RSUAmt, seComp: p2SEComp },
  }, ctx.p2on, ctx.iraDedBand)
  const { c401k: p1c401, c457b: p1c457b, rothIra: p1rothC, tradIra: p1TradIraSplit, hsa: p1hsaC, hsaDeductible: p1HsaDeductible } = sized.p1
  const { c401k: p2c401, c457b: p2c457b, rothIra: p2rothC, tradIra: p2TradIraSplit, hsa: p2hsaC, hsaDeductible: p2HsaDeductible } = sized.p2
  const p1match = p1ret ? 0 : employerMatchDollars(st.p1sal, p1c401, I.p1Match || 0, I)
  const p2match = (!ctx.p2on || p2ret) ? 0 : employerMatchDollars(st.p2sal, p2c401, I.p2Match || 0, I)

  // Self-employed retirement plans — computed on net self-employment earnings,
  // never on salary (p1Salary is not a self-employment-income proxy).
  // Solo 401(k)'s two-part clamp and SEP-IRA's comp-cap-then-rate live in
  // selfEmployed.ts; SIMPLE's deferral is a flat dollar amount clamped by effSimpleLimit,
  // and its employer contribution is a required rate-of-earnings analogous to p1Match.
  //
  // IRC §402(g): a person's W-2 401(k) deferral (p1c401, computed above), Solo 401(k)
  // elective deferral, and SIMPLE elective deferral all draw from ONE combined annual
  // elective-deferral ceiling, not three independent ones — real law, not a modeling
  // nicety. p1c401 is the pre-existing/primary computation so it gets first claim on the
  // shared room (passed into solo401kContribution as alreadyDeferredElsewhere); Solo
  // 401(k) claims next; SIMPLE claims whatever combined room is left after both. SEP-IRA
  // has no elective-deferral component and is not part of this pool. SIMPLE's deferral is
  // additionally clamped to the person's own remaining net SE earnings (after Solo
  // 401(k)'s elective-deferral piece already claimed some), mirroring 457(b)'s
  // Math.max(0, p1sal - p1c401) salary clamp — SIMPLE's deferral is a flat dollar input,
  // not a rate-of-earnings one like 457(b)'s, so nothing else already forces it to zero
  // when net SE earnings are zero.
  const p1NetSE = p1ret ? 0 : (I.p1NetSEEarnings || 0)
  const p2NetSE = (!ctx.p2on || p2ret) ? 0 : (I.p2NetSEEarnings || 0)
  const p1Solo401kResult = p1ret ? undefined : soloIfElected('p1', p1age, p1SEComp, I, p1c401)
  const p2Solo401kResult = (!ctx.p2on || p2ret) ? undefined : soloIfElected('p2', p2age, p2SEComp, I, p2c401)
  const p1Solo401kContrib = p1Solo401kResult?.contribution ?? 0
  const p2Solo401kContrib = p2Solo401kResult?.contribution ?? 0
  const p1SepContrib = p1ret ? 0 : sepIfElected('p1', p1SEComp, I)
  const p2SepContrib = (!ctx.p2on || p2ret) ? 0 : sepIfElected('p2', p2SEComp, I)
  const p1CombinedDeferralUsed = p1c401 + (p1Solo401kResult?.electiveDeferral ?? 0)
  const p2CombinedDeferralUsed = p2c401 + (p2Solo401kResult?.electiveDeferral ?? 0)
  const p1SimpleDeferralRoom = Math.max(0, eff401kLimit(p1age, I) - p1CombinedDeferralUsed)
  const p2SimpleDeferralRoom = Math.max(0, eff401kLimit(p2age, I) - p2CombinedDeferralUsed)
  const p1SimpleDeferral = p1ret ? 0 : Math.min(
    I.p1SimpleContrib || 0, effSimpleLimit(p1age, I), p1SimpleDeferralRoom,
    Math.max(0, p1NetSE * SE_NET_EARNINGS_FACTOR - (p1Solo401kResult?.electiveDeferral ?? 0)),
  )
  const p2SimpleDeferral = (!ctx.p2on || p2ret) ? 0 : Math.min(
    I.p2SimpleContrib || 0, effSimpleLimit(p2age, I), p2SimpleDeferralRoom,
    Math.max(0, p2NetSE * SE_NET_EARNINGS_FACTOR - (p2Solo401kResult?.electiveDeferral ?? 0)),
  )
  const p1SimpleEmployerContrib = p1ret ? 0 : simpleEmployerIfElected('p1', p1NetSE * SE_NET_EARNINGS_FACTOR, p1SimpleDeferral, I)
  const p2SimpleEmployerContrib = (!ctx.p2on || p2ret) ? 0 : simpleEmployerIfElected('p2', p2NetSE * SE_NET_EARNINGS_FACTOR, p2SimpleDeferral, I)
  const p1SelfEmployedContrib = p1Solo401kContrib + p1SepContrib + p1SimpleDeferral + p1SimpleEmployerContrib
  const p2SelfEmployedContrib = p2Solo401kContrib + p2SepContrib + p2SimpleDeferral + p2SimpleEmployerContrib

  // Mega Backdoor Roth: after-tax 401(k) contribution, headroom bounded by IRC §415(c)
  // (elective deferral + employer match + after-tax, combined) rather than the
  // elective-deferral limit alone — a larger ceiling. Catch-up contributions are exempt
  // from 415(c), so only the non-catch-up portion of the elective deferral counts here.
  // §415(c)(1)(B) also limits total additions to pay (bonuses included), and the contribution itself comes out of pay.
  const p1Pay = st.p1sal + p1bonusAmt
  const p2Pay = st.p2sal + p2bonusAmt
  const p1415cUsed    = Math.min(p1c401, I.irs401kLimit || FALLBACK_401K_LIMIT) + p1match
  const p1MegaBackdoor = p1ret ? 0 : Math.min(I.p1MegaBackdoorContrib || 0, Math.max(0, Math.min(I.irs415cLimit || FALLBACK_415C_LIMIT, p1Pay) - p1415cUsed), Math.max(0, p1Pay - p1c401 - p1c457b))
  const p2415cUsed    = Math.min(p2c401, I.irs401kLimit || FALLBACK_401K_LIMIT) + p2match
  const p2MegaBackdoor = (!ctx.p2on || p2ret) ? 0 : Math.min(I.p2MegaBackdoorContrib || 0, Math.max(0, Math.min(I.irs415cLimit || FALLBACK_415C_LIMIT, p2Pay) - p2415cUsed), Math.max(0, p2Pay - p2c401 - p2c457b))

  return {
    p1rothC, p2rothC, p1TradIraSplit, p2TradIraSplit,
    p1hsaC, p2hsaC, p1HsaDeductible, p2HsaDeductible,
    p1c401, p2c401, p1match, p2match, p1c457b, p2c457b,
    p1NetSE, p2NetSE, p1SEComp, p2SEComp, p1Solo401kContrib, p2Solo401kContrib, p1SepContrib, p2SepContrib,
    p1SimpleDeferral, p2SimpleDeferral, p1SimpleEmployerContrib, p2SimpleEmployerContrib,
    p1SelfEmployedContrib, p2SelfEmployedContrib, p1MegaBackdoor, p2MegaBackdoor,
  }
}

function taxRateParts(
  I: CalcInputs,
  st: Pick<ProjectionState, 'waterfall' | 'p1sal' | 'p2sal'>,
  yf: Pick<YearFrame, 'p1age' | 'p2age' | 'taxP1age' | 'taxP2age' | 'p1ret' | 'p2ret' | 'year' | 'unindexedThresholdFactor'>,
  ei: Pick<EarnedIncome, 'p1RSUAmt' | 'p2RSUAmt'>,
  cs: Pick<ContributionSizing,
    'p1TradIraSplit' | 'p2TradIraSplit' | 'p1HsaDeductible' | 'p2HsaDeductible' | 'p1c457b' | 'p2c457b'
    | 'p1NetSE' | 'p2NetSE' | 'p1SelfEmployedContrib' | 'p2SelfEmployedContrib'>,
): TaxRateParts {
  const { p1age, p2age, taxP1age, taxP2age, p1ret, p2ret } = yf
  const { p1RSUAmt, p2RSUAmt } = ei
  const {
    p1TradIraSplit, p2TradIraSplit, p1HsaDeductible, p2HsaDeductible, p1c457b, p2c457b,
    p1NetSE, p2NetSE, p1SelfEmployedContrib, p2SelfEmployedContrib,
  } = cs

  // Computed after the salary/bonus/IRA-split/HSA-split/457b/self-employed figures above
  // so the rate tracks this year's earnings and reflects each deductible amount's real
  // tax benefit (EarningsContext.p1TradIraDeductible/p1HSADeductible/p1457bDeductible/
  // p1SelfEmployedDeductible), the same way it already reflects 401k.
  const taxParts = calcEffectiveTaxRateParts(I, 1, {
    year: yf.year,
    unindexedThresholdFactor: yf.unindexedThresholdFactor,
    p1Salary: p1ret ? 0 : st.p1sal,
    p2Salary: p2ret ? 0 : st.p2sal,
    p1Age: p1age,
    p2Age: p2age,
    p1DeductionAge: taxP1age,
    p2DeductionAge: taxP2age,
    p1RSUIncome: p1RSUAmt,
    p2RSUIncome: p2RSUAmt,
    p1TradIraDeductible: p1TradIraSplit.deductible,
    p2TradIraDeductible: p2TradIraSplit.deductible,
    p1HSADeductible: p1HsaDeductible,
    p2HSADeductible: p2HsaDeductible,
    p1457bDeductible: p1c457b,
    p2457bDeductible: p2c457b,
    p1NetSEEarnings: p1NetSE,
    p2NetSEEarnings: p2NetSE,
    p1SelfEmployedDeductible: p1SelfEmployedContrib,
    p2SelfEmployedDeductible: p2SelfEmployedContrib,
  })
  return taxParts
}

/** Retired people on a still-working partner's employer plan this year. At any age they pay no marketplace premium,
 *  Medicare cost or IRMAA surcharge until the partner retires (Medicare is secondary to a current employer's plan,
 *  42 USC 1395y(b)(1)(A); the under-20-employee exception is left to the tooltip). */
function partnerPlanCover(
  I: Pick<CalcInputs, 'p1CoveredByPartnerPlan' | 'p2CoveredByPartnerPlan'>,
  p2on: boolean, p1ret: boolean, p2ret: boolean, p1Dead = false,
): { p1: boolean; p2: boolean } {
  return {
    p1: I.p1CoveredByPartnerPlan === 1 && p2on && p1ret && !p1Dead && !p2ret,
    p2: I.p2CoveredByPartnerPlan === 1 && p2on && p2ret && !p1ret,
  }
}

/** Who is on a marketplace plan this year: retired, under 65, and not covered by a still-working
 *  partner's employer plan. A covered person's income doesn't price a subsidy until the partner retires. */
function marketplaceEnrollment(
  I: Pick<CalcInputs, 'p1CoveredByPartnerPlan' | 'p2CoveredByPartnerPlan'>,
  p2on: boolean, p1ret: boolean, p2ret: boolean, p1age: number, p2age: number, p1Dead = false,
): { p1: boolean; p2: boolean } {
  const covered = partnerPlanCover(I, p2on, p1ret, p2ret, p1Dead)
  return {
    p1: p1ret && !p1Dead && p1age < MEDICARE_ELIGIBLE_AGE && !covered.p1,
    p2: p2on && p2ret && p2age < MEDICARE_ELIGIBLE_AGE && !covered.p2,
  }
}

/** What a person may convert out of an account this year: its balance less the required distribution due from it, which
 *  comes out first and cannot be converted (Treas. Reg. §1.402(c)-2(j), §1.408A-4 Q&A-6). */
function convertibleBalance(
  ctx: Pick<ProjectionContext, 'p1RmdAge' | 'p2RmdAge'>,
  st: Pick<ProjectionState, 'prevP1RmdBal' | 'prevP2RmdBal'>,
  yf: Pick<YearFrame, 'p1age' | 'p2age' | 'p1ret' | 'p2ret'>,
  person: 'p1' | 'p2', kind: AccountKind, balance: number,
): number {
  const p1 = person === 'p1'
  const due = requiredRmd([kind], p1 ? st.prevP1RmdBal : st.prevP2RmdBal, yf[`${person}age`], ctx[`${person}RmdAge`], yf[`${person}ret`])[kind] ?? 0
  return Math.max(0, balance - due)
}

interface RothConversionSizing {
  readonly windfallAmt: number
  readonly windfallLabels: string
  readonly taxableWindfall: number
  /** The part of `windfallAmt` / `taxableWindfall` that is for the second person. */
  readonly windfallP2Amt: number
  readonly taxableWindfallP2: number
  readonly otherIncomeExclConv: number
  readonly ssBenefitTotal: number
  readonly acaMagiExclConv: number
  /** Qualified dividends: in every MAGI and in provisional income, but not ordinary income (LTCG rates). */
  readonly qualYield: number
  /** Everyone's pay after pre-tax deferrals: wages, bonuses and vests, plus self-employment profit after half its tax and its plan contributions. */
  readonly acaWages: number
  /** The self-employment part of acaWages, which earns the §199A deduction. */
  readonly qbi: number
  readonly acaApplies: boolean
  /** A conversion runs this year (inside the window, in either mode), even if it sizes to $0. */
  readonly doConv: boolean
  readonly rothConvAmt: number
  /** The part of rothConvAmt each person converts from their own pre-tax 401(k). */
  readonly convP1: number
  readonly convP2: number
  readonly convTaxCost: number
  readonly convStateTax: number
}

function rothConversionSizing(
  I: CalcInputs,
  ctx: Pick<ProjectionContext, 'windfalls' | 'p2on' | 'laggedRmdKinds' | 'incrementalStateTax' | 'p1RmdAge' | 'p2RmdAge'>,
  st: Pick<ProjectionState, 'waterfall' | 'p1sal' | 'p2sal' | 'prevP1RmdByKind' | 'prevP2RmdByKind' | 'p1Bal' | 'p2Bal' | 'prevP1RmdBal' | 'prevP2RmdBal'>,
  yf: Pick<YearFrame, 'p1age' | 'p2age' | 'p1ret' | 'p2ret' | 'p1Dead' | 'unindexedThresholdFactor'>,
  gi: Pick<GuaranteedIncome, 'p1ss' | 'p2ss' | 'pensionIncome' | 'nqdcIncome' | 'inheritedIraIncome' | 'bridgeTaxable' | 'qualYield' | 'ordYield'>,
  ei: Pick<EarnedIncome, 'p1RSUAmt' | 'p2RSUAmt' | 'p1bonusAmt' | 'p2bonusAmt'>,
  cs: Pick<ContributionSizing, 'p1c401' | 'p2c401' | 'p1c457b' | 'p2c457b' | 'p1HsaDeductible' | 'p2HsaDeductible' | 'p1TradIraSplit' | 'p2TradIraSplit' | 'p1SEComp' | 'p2SEComp' | 'p1SelfEmployedContrib' | 'p2SelfEmployedContrib'>,
  /** Sized against the settled year (sizeConversionAgainstYear): the amount to convert, and the ordinary income the
   *  year's own draws add with no conversion, which the conversion's tax cost stacks on. */
  plan?: { readonly amount: number; readonly drawOrdinary: number },
  /** The year's taxable IRA conversions, which take the fill's room first. Only the unsettled solve (row 0) needs telling. */
  iraConvTaxable = 0,
): RothConversionSizing {
  const { p1age, p2age, p1ret, p2ret, unindexedThresholdFactor } = yf
  const { p1ss, p2ss, pensionIncome, nqdcIncome, inheritedIraIncome, bridgeTaxable } = gi
  const { p1RSUAmt, p2RSUAmt, p1bonusAmt, p2bonusAmt } = ei

  // Windfalls — the structural mirror of life expenses: a one-time inflow instead of a
  // one-time draw. Applies at any age, not gated on retirement — an inheritance doesn't
  // wait for a FIRE date. Computed here, ahead of life expenses, because a taxable
  // windfall counts toward IRMAA MAGI the year it lands, and (moved up) so the Roth
  // conversion solver below can see it too.
  const windfallThisYear = ctx.windfalls.filter(w => w.age === (w.person === 'p2' ? p2age : p1age))
  const windfallAmt      = windfallThisYear.reduce((s, w) => s + w.amount, 0)
  const windfallP2Amt    = windfallThisYear.filter(w => w.person === 'p2').reduce((s, w) => s + w.amount, 0)
  const taxableWindfallP2 = windfallThisYear.filter(w => w.person === 'p2' && w.taxable === 1).reduce((s, w) => s + w.amount, 0)
  const windfallLabels   = windfallThisYear.map(w => w.label).join(', ')
  const taxableWindfall  = windfallThisYear.filter(w => w.taxable === 1).reduce((s, w) => s + w.amount, 0)

  // Ordinary income before any Roth conversion — the provisional-income base every
  // conversion-aware calc below needs, computed once so the fill-target solver and the
  // actual SS taxation later in this row can't drift apart. The trailing term routes the
  // prior row's forced RMD dollars, for whichever kinds still need a lagged carry
  // (laggedRmdKinds — a same-year-MAGI kind is corrected in its own row instead), through
  // the generic income-routing accumulator (routeIncome, src/calc/accounts.ts) instead of
  // reading a merged ProjectionRow.totalRmd back in.
  // Pre-tax payroll deferrals and deductible IRA contributions come out of every AGI-based
  // measure (Social Security taxation's provisional income, IRMAA and ACA MAGI, and the
  // bracket a conversion stacks on) exactly as they come out of AGI. Already 0 for anyone retired.
  const preTaxDeferrals = cs.p1c401 + cs.p2c401 + cs.p1c457b + cs.p2c457b
    + cs.p1HsaDeductible + cs.p2HsaDeductible + cs.p1TradIraSplit.deductible + cs.p2TradIraSplit.deductible
  const grossWages = (p1ret ? 0 : st.p1sal) + (ctx.p2on && !p2ret ? st.p2sal : 0)
    + p1bonusAmt + (ctx.p2on ? p2bonusAmt : 0)
    + p1RSUAmt + (ctx.p2on ? p2RSUAmt : 0)
  const seProfit = [cs.p1SEComp - cs.p1SelfEmployedContrib, cs.p2SEComp - cs.p2SelfEmployedContrib].map(v => Math.max(0, v))
  const qbi = seProfit[0] + seProfit[1]
  const acaWages = Math.max(0, grossWages + qbi - preTaxDeferrals)
  const otherIncomeExclConv = acaWages
    + pensionIncome
    + nqdcIncome
    + inheritedIraIncome
    + bridgeTaxable
    + taxableWindfall
    + gi.ordYield
    + routeIncome(ctx.laggedRmdKinds.map(k => ({ kind: k, amount: (st.prevP1RmdByKind[k] ?? 0) + (st.prevP2RmdByKind[k] ?? 0) }))).ordinary
  const ssBenefitTotal = p1ss + p2ss
  const enrolled = marketplaceEnrollment(I, ctx.p2on, p1ret, p2ret, p1age, p2age, yf.p1Dead)
  const acaApplies = enrolled.p1 || enrolled.p2

  // Household ACA/PTC "modified AGI" (IRC §36B(d)(2)(B); Form 8962 Worksheet 1-1) is the
  // filer's + spouse's combined MAGI on a joint return, full stop — it does not exempt a
  // spouse's income just because that spouse has aged onto Medicare and isn't the one
  // enrolled in the marketplace plan. A mixed-age couple (one 65+ on Medicare, one still
  // pre-Medicare on an ACA plan) still owes ACA MAGI on BOTH spouses' income while filing
  // jointly, so ssBenefitTotal is unconditional here — not gated per-spouse by
  // MEDICARE_ELIGIBLE_AGE the way it used to be.
  // A modelled taxable-account yield replaces the ACA-only capital gains estimate, so dividends count once.
  const yieldModelled = taxableYieldOn(I)
  const acaMagiExclConv = otherIncomeExclConv + (yieldModelled ? gi.qualYield : (I.acaCapitalGains || 0)) + ssBenefitTotal

  // Roth conversion. Fill-to-target mode (rothConvertFillTarget > 0) solves each year's
  // conversion fresh against that year's income instead of converting the same fixed dollar
  // amount regardless of context — see solveRothConversionFill in roth.ts for why this needs a
  // search rather than one line of algebra. That solve sees income before withdrawals; from
  // row 1 on, calcProjection re-sizes it against the settled year via `plan`.
  const fillTarget = rothFillTarget(I)
  const fillTargetActive = fillTarget > 0
  const mode = fillTargetActive ? 'fill' : 'fixed'
  const active = rothConverters(I)
    .filter(c => {
      const age = c.person === 'p2' ? p2age : p1age
      return age >= c.startAge && age < c.endAge
    })
    .map(c => ({ ...c, balance: convertibleBalance(ctx, st, yf, c.person === 'p2' ? 'p2' : 'p1', 'trad401k', (c.person === 'p2' ? st.p2Bal : st.p1Bal).trad401k ?? 0) }))
  const doConv = active.length > 0 && (fillTargetActive || active.some(c => c.amount > 0))
  const maxConversion = active.reduce((s, c) => s + c.balance, 0)
  const rothConvAmt = !doConv ? 0
    : plan ? Math.min(Math.max(0, plan.amount), maxConversion)
    : fillTargetActive
      ? solveRothConversionFill(I, fillTarget, otherIncomeExclConv + iraConvTaxable, ssBenefitTotal, maxConversion, acaMagiExclConv + iraConvTaxable, unindexedThresholdFactor, acaApplies)
      : active.reduce((s, c) => s + Math.min(c.amount, c.balance), 0)
  const { p1: convP1, p2: convP2 } = allocateRothConversion(rothConvAmt, mode, active)
  // Marginal federal cost of stacking the conversion on top of this year's other ordinary
  // income, including what the year's own draws add — real progressive brackets (same
  // calcFederalIncomeTax the LTCG sale-tax and fill-to-target's own bracket-fill logic already
  // assume), not a flat user-guessed rate.
  // Federal brackets are treated as fixed in today's real dollars throughout the
  // projection (inflationFactor 1), matching every other calcFederalIncomeTax/calcLTCGTax
  // call in this file — only the unindexed SS/NIIT provisional-income thresholds decay.
  const convTaxBase = otherIncomeExclConv + (plan?.drawOrdinary ?? 0)
  const convTaxCost = doConv
    ? calcFederalIncomeTax(convTaxBase + rothConvAmt, I.filingStatus || 'mfj', 1, I)
      - calcFederalIncomeTax(convTaxBase, I.filingStatus || 'mfj', 1, I)
    : 0
  const convStateTax = doConv ? ctx.incrementalStateTax(convTaxBase, rothConvAmt) : 0

  return {
    windfallAmt, windfallLabels, taxableWindfall, windfallP2Amt, taxableWindfallP2,
    otherIncomeExclConv, ssBenefitTotal, acaMagiExclConv, acaWages, qbi, acaApplies, qualYield: gi.qualYield,
    doConv, rothConvAmt, convP1, convP2, convTaxCost, convStateTax,
  }
}

interface TradIraConversionSizing {
  readonly p1TradIraConv: TradIraConversionResult | null
  readonly p2TradIraConv: TradIraConversionResult | null
  readonly tradIraConvTaxable: number
  readonly p1TradIraConvTaxCost: number
  readonly p2TradIraConvTaxCost: number
  readonly p1TradIraConvStateTax: number
  readonly p2TradIraConvStateTax: number
}

function tradIraConversionSizing(
  I: Pick<CalcInputs,
    'filingStatus' | 'p1TradIraConvertAmt' | 'p2TradIraConvertAmt'
    | 'stdDeductionMFJ' | 'stdDeductionSingle' | 'stdDeductionHoH' | 'taxBracketsMFJ' | 'taxBracketsSingle' | 'taxBracketsHoH'>,
  ctx: Pick<ProjectionContext, 'p2on' | 'incrementalStateTax' | 'p1RmdAge' | 'p2RmdAge'>,
  st: Pick<ProjectionState, 'waterfall' | 'p1Bal' | 'p2Bal' | 'p1TradIraBasis' | 'p2TradIraBasis' | 'prevP1RmdBal' | 'prevP2RmdBal'>,
  yf: Pick<YearFrame, 'year' | 'p1age' | 'p2age' | 'p1ret' | 'p2ret'>,
  cs: Pick<ContributionSizing, 'p1TradIraSplit' | 'p2TradIraSplit'>,
  rc: Pick<RothConversionSizing, 'otherIncomeExclConv' | 'rothConvAmt'>,
): TradIraConversionSizing {
  const { year } = yf
  const { p1TradIraSplit, p2TradIraSplit } = cs
  const { otherIncomeExclConv, rothConvAmt } = rc

  // Traditional IRA → Roth conversion (e.g. backdoor Roth) — a direct user-entered
  // amount, known before the waterfall runs, so it keeps the same pre-draw same-year MAGI
  // wiring the 401k conversion above already has, rather than the settlement
  // step7bSettleYear applies to tradIra's *waterfall-drawn* dollars (unknown until the
  // waterfall resolves). Pro-rata against basis per Form 8606 (src/calc/ira.ts) — computed
  // against this year's post-contribution balance/basis so a same-year contribution-then-
  // convert (the classic backdoor pattern) sees its own contribution's basis.
  const p1IraBalForConv = (st.p1Bal.tradIra ?? 0) + p1TradIraSplit.contributed
  const p1IraBasisForConv = st.p1TradIraBasis + p1TradIraSplit.nondeductible
  const p1TradIraConv = (I.p1TradIraConvertAmt || 0) > 0
    ? applyTradIraConversion(p1IraBalForConv, p1IraBasisForConv, Math.min(I.p1TradIraConvertAmt, convertibleBalance(ctx, st, yf, 'p1', 'tradIra', p1IraBalForConv)), year, (st.p1Bal.sepIra ?? 0) + (st.p1Bal.simpleIra ?? 0))
    : null
  const p2IraBalForConv = (st.p2Bal.tradIra ?? 0) + p2TradIraSplit.contributed
  const p2IraBasisForConv = st.p2TradIraBasis + p2TradIraSplit.nondeductible
  const p2TradIraConv = (ctx.p2on && (I.p2TradIraConvertAmt || 0) > 0)
    ? applyTradIraConversion(p2IraBalForConv, p2IraBasisForConv, Math.min(I.p2TradIraConvertAmt, convertibleBalance(ctx, st, yf, 'p2', 'tradIra', p2IraBalForConv)), year, (st.p2Bal.sepIra ?? 0) + (st.p2Bal.simpleIra ?? 0))
    : null
  const tradIraConvTaxable = (p1TradIraConv?.taxable ?? 0) + (p2TradIraConv?.taxable ?? 0)
  // Each person's own conversion tax cost, drawn from their own balances below — combined
  // only for the MAGI-facing uses (ssOtherIncome, acaMagi, …) further down, which don't
  // care whose balance eventually pays the bill. Both Trad IRA conversions and the 401k
  // conversion above land on the SAME joint (or single-filer) return, so there is only one
  // shared bracket schedule to stack against — not a separate one per person. Charged as
  // sequential marginal slices (401k conversion, then P1's Trad IRA, then P2's) rather than
  // splitting one combined marginal cost proportionally: simpler, and the three slices sum
  // to exactly the same total either way (calcFederalIncomeTax is piecewise-linear, so the
  // stacking order changes only the allocation between slices, never the total).
  const p1TradIraTaxable = p1TradIraConv?.taxable ?? 0
  const p2TradIraTaxable = p2TradIraConv?.taxable ?? 0
  const incomeAfterRothConv = otherIncomeExclConv + rothConvAmt
  const p1TradIraConvTaxCost = p1TradIraTaxable > 0
    ? calcFederalIncomeTax(incomeAfterRothConv + p1TradIraTaxable, I.filingStatus || 'mfj', 1, I)
      - calcFederalIncomeTax(incomeAfterRothConv, I.filingStatus || 'mfj', 1, I)
    : 0
  const p2TradIraConvTaxCost = p2TradIraTaxable > 0
    ? calcFederalIncomeTax(incomeAfterRothConv + p1TradIraTaxable + p2TradIraTaxable, I.filingStatus || 'mfj', 1, I)
      - calcFederalIncomeTax(incomeAfterRothConv + p1TradIraTaxable, I.filingStatus || 'mfj', 1, I)
    : 0
  const p1TradIraConvStateTax = p1TradIraTaxable > 0 ? ctx.incrementalStateTax(incomeAfterRothConv, p1TradIraTaxable) : 0
  const p2TradIraConvStateTax = p2TradIraTaxable > 0 ? ctx.incrementalStateTax(incomeAfterRothConv + p1TradIraTaxable, p2TradIraTaxable) : 0

  return {
    p1TradIraConv, p2TradIraConv, tradIraConvTaxable,
    p1TradIraConvTaxCost, p2TradIraConvTaxCost, p1TradIraConvStateTax, p2TradIraConvStateTax,
  }
}

interface MagiEstimate {
  readonly p1hc: number
  readonly p2hc: number
  readonly p1PreMedicareRetired: boolean
  readonly p2PreMedicareRetired: boolean
  readonly ssOtherIncome: number
  readonly taxableSS: number
  readonly irmaaMagi: number
  readonly irmaaSurcharge: number
  /** True when irmaaSurcharge was priced from an earlier year's MAGI (the two-year lookback), so the same-year settlement leaves it alone. */
  readonly irmaaLookback: boolean
  /** The surcharge the strict two-year lookback would charge: an SSA-44 is only filed to lower the charge, so a window year never pays more. Infinity when there is none. */
  readonly irmaaStrictCap: number
  /** The ages the surcharge is counted from: 0 for someone on a working partner's plan. */
  readonly irmaaP1age: number
  readonly irmaaP2age: number
  readonly totalHC: number
}

function magiEstimate(
  I: CalcInputs,
  ctx: Pick<ProjectionContext, 'p2on'>,
  yf: Pick<YearFrame, 'p1age' | 'p2age' | 'p1ret' | 'p2ret' | 'p1Dead' | 'taxP1age' | 'taxP2age' | 'healthcareGrowth' | 'capIndex' | 'unindexedThresholdFactor'>,
  rc: Pick<RothConversionSizing, 'otherIncomeExclConv' | 'ssBenefitTotal' | 'acaMagiExclConv' | 'rothConvAmt' | 'qualYield'>,
  tc: Pick<TradIraConversionSizing, 'tradIraConvTaxable'>,
  /** The MAGI Medicare prices this year's IRMAA from (an earlier year's), or null to price it from this year's own. */
  lookbackMagi: number | null,
  /** Whether the lookback year filed on single thresholds; null prices on this year's own status. */
  lookbackSingle: boolean | null = null,
  /** In an SSA-44 window: the strict two-year lookback figure, which caps the own-year charge. */
  strictAlt: { magi: number; single: boolean } | null = null,
  /** The year's home-sale gain above the §121 exclusion: a realised long-term gain, so it counts in every MAGI. */
  homeSaleGain = 0,
): MagiEstimate {
  const { p1age, p2age, p1ret, p2ret, healthcareGrowth, capIndex, unindexedThresholdFactor } = yf
  const { otherIncomeExclConv, ssBenefitTotal, acaMagiExclConv, rothConvAmt } = rc
  const { tradIraConvTaxable } = tc

  // Healthcare — grown by the excess rate, since a flat real dollar figure understates
  // healthcare's historical tendency to outpace general inflation. Pre-Medicare figures
  // are a flat user estimate by default; overridden below by the ACA subsidy calculation
  // once a benchmark premium is on file, so the projection prices each year's actual
  // income against the real subsidy cliff instead of one number fixed for the whole plan.
  const enrolled = marketplaceEnrollment(I, ctx.p2on, p1ret, p2ret, p1age, p2age, yf.p1Dead)
  const covered = partnerPlanCover(I, ctx.p2on, p1ret, p2ret, yf.p1Dead)
  let p1hc = p1ret && !yf.p1Dead && !covered.p1 ? (enrolled.p1 ? I.p1HCCost : I.p1MedicareCost) * healthcareGrowth : 0
  let p2hc = ctx.p2on && p2ret && !covered.p2 ? (enrolled.p2 ? I.p2HCCost : I.p2MedicareCost) * healthcareGrowth : 0
  // calcIRMAASurcharge counts whoever is 65 or older; someone on the partner's plan pays no Medicare premium to surcharge.
  const irmaaP1age = covered.p1 ? 0 : yf.taxP1age
  const irmaaP2age = covered.p2 ? 0 : yf.taxP2age

  // "PreMedicareRetired" now means on the marketplace: retired, under 65 and not covered by a
  // working partner's plan.
  const p1PreMedicareRetired = enrolled.p1
  const p2PreMedicareRetired = enrolled.p2

  // Provisional-income test (IRS Pub. 915): how much of SS is actually taxable depends
  // on other ordinary income, not a flat 85% — someone living mostly on tax-free Roth
  // draws can owe tax on none of their SS, while a high earner owes tax on nearly all of it.
  const ssOtherIncome = otherIncomeExclConv + rc.qualYield + rothConvAmt + tradIraConvTaxable + homeSaleGain
  const taxableSS = calcTaxableSocialSecurity(ssBenefitTotal, ssOtherIncome, I.filingStatus || 'mfj', unindexedThresholdFactor)

  const irmaaMagi = ssOtherIncome + taxableSS
  const irmaaStrictCap = strictAlt ? calcIRMAASurcharge(strictAlt.magi, irmaaP1age, irmaaP2age, I, strictAlt.single) : Infinity
  // While everyone works, a premium already sits in current spending, so no surcharge is added to it.
  const irmaaSurcharge = !p1ret && !p2ret ? 0 : Math.min(calcIRMAASurcharge(lookbackMagi ?? irmaaMagi, irmaaP1age, irmaaP2age, I, lookbackSingle ?? undefined), irmaaStrictCap)

  // ACA subsidy: once a benchmark premium is on file (ACA tab), price the pre-Medicare
  // premium from this year's actual MAGI against the real 100–400% FPL subsidy schedule
  // instead of the flat estimate above — the same schedule the ACA tab itself uses, just
  // fed this year's income rather than one steady-state guess. No benchmark premium on
  // file means no pricing data to discount from, so the flat estimate stands unchanged.
  if ((p1PreMedicareRetired || p2PreMedicareRetired) && (I.benchmarkPremium || 0) > 0) {
    const acaMagi = acaMagiExclConv + rothConvAmt + tradIraConvTaxable + homeSaleGain
    const acaCost = acaNetPremiumForMagi(acaMagi, I, { benchmarkShare: acaBenchmarkShare(I, p1PreMedicareRetired, p2PreMedicareRetired), healthcareGrowth, capIndex })
    if (p1PreMedicareRetired && p2PreMedicareRetired) {
      const p1FlatShare = (p1hc + p2hc) > 0 ? p1hc / (p1hc + p2hc) : 0.5
      p1hc = acaCost * p1FlatShare
      p2hc = acaCost * (1 - p1FlatShare)
    } else if (p1PreMedicareRetired) {
      p1hc = acaCost
    } else {
      p2hc = acaCost
    }
  }

  const totalHC = p1hc + p2hc + irmaaSurcharge

  return {
    p1hc, p2hc, p1PreMedicareRetired, p2PreMedicareRetired,
    ssOtherIncome, taxableSS, irmaaMagi, irmaaSurcharge, irmaaLookback: lookbackMagi !== null, irmaaStrictCap, irmaaP1age, irmaaP2age, totalHC,
  }
}

interface DebtAndHome {
  readonly p1debtPmt: number
  readonly p2debtPmt: number
  readonly v1debtPmt: number
  readonly v2debtPmt: number
  /** The home sells this year. */
  readonly homeSelling: boolean
  /** The down payment due this year. */
  readonly downPayment: number
  readonly saleEquity: number
  readonly saleGain: number
  /** The sale's gain above the §121 exclusion, in the one year the sale settles (0 in every other row). */
  readonly taxableGain: number
  readonly homeEquity: number
  readonly annualHousingCost: number
}

function debtAndHome(
  I: Pick<CalcInputs,
    'p1DebtMonthlyPayment' | 'p2DebtMonthlyPayment' | 'v1MonthlyPayment' | 'v2MonthlyPayment' |
    'p1DebtRate' | 'p2DebtRate' | 'v1LoanRate' | 'v2LoanRate' |
    'homeAppreciation' | 'filingStatus'>,
  ctx: Pick<ProjectionContext,
    'homeEnabled' | 'purchaseP1Age' | 'payoffMonths' | 'homePrice' | 'homeBasis' | 'mortgagePrin' | 'mortRate' | 'mortTermYrs' | 'extraMonthly' |
    'annualPnI' | 'annualPropTax' | 'annualInsMaint' | 'pmiMonthly' | 'pmiPayments' | 'homeSaleAge' | 'downPayment'>,
  st: Pick<ProjectionState, 'waterfall' | 'p1debt' | 'p2debt' | 'v1debt' | 'v2debt'>,
  yf: Pick<YearFrame, 'p1age' | 'housingGrowth' | 'inflation' | 'unindexedThresholdFactor'>,
  i: number,
): DebtAndHome {
  const { p1age, housingGrowth } = yf
  // Debt payments
  const p1debtPmt = i > 0 ? annualDebtPayment(st.p1debt, I.p1DebtMonthlyPayment) : 0
  const p2debtPmt = i > 0 ? annualDebtPayment(st.p2debt, I.p2DebtMonthlyPayment) : 0
  const v1debtPmt = i > 0 ? annualDebtPayment(st.v1debt, I.v1MonthlyPayment) : 0
  const v2debtPmt = i > 0 ? annualDebtPayment(st.v2debt, I.v2MonthlyPayment) : 0
  if (i > 0) {
    st.p1debt = debtBalanceAfterYear(st.p1debt, I.p1DebtRate || 0, I.p1DebtMonthlyPayment)
    st.p2debt = debtBalanceAfterYear(st.p2debt, I.p2DebtRate || 0, I.p2DebtMonthlyPayment)
    st.v1debt = debtBalanceAfterYear(st.v1debt, I.v1LoanRate || 0, I.v1MonthlyPayment)
    st.v2debt = debtBalanceAfterYear(st.v2debt, I.v2LoanRate || 0, I.v2MonthlyPayment)
  }

  // Home mechanics
  const homeSold = p1age >= ctx.homeSaleAge
  const homeSelling = homeSold && p1age - 1 < ctx.homeSaleAge
  // Row 0 is today's snapshot and moves no money, so a home bought at today's age is paid for in the first projected year.
  const buyIdx = ctx.homeEnabled ? i - (p1age - ctx.purchaseP1Age) : -1
  const downPayment = i > 0 && i === Math.max(1, buyIdx) && buyIdx >= 0 ? ctx.downPayment : 0
  let saleEquity = 0        // equity the sale would release, whether or not it has happened
  let saleGain   = 0        // appreciation over the inflation-deflated purchase price, for §121
  let taxableGain = 0
  let homeEquity = 0        // equity still on the balance sheet — 0 once sold
  let annualHousingCost = 0
  if (ctx.homeEnabled) {
    const yrs = p1age - ctx.purchaseP1Age
    if (yrs >= 0) {
      const pmtsMade = Math.min(yrs * 12, ctx.payoffMonths)
      const remBal = mortgageBalance(ctx.mortgagePrin, ctx.mortRate, ctx.mortTermYrs, pmtsMade, ctx.extraMonthly)
      // Real appreciation over the starting value; 0 leaves the old flat-value behaviour.
      const homeValue = ctx.homePrice * Math.pow(1 + (I.homeAppreciation || 0), yrs)
      saleEquity = homeValue - remBal
      // The basis is a nominal sum fixed at purchase, so in the projection's real dollars it shrinks with
      // inflation from today (or from the purchase, for a home bought later), the same way the exclusion does.
      const basis = ctx.homeBasis * Math.pow(1 + yf.inflation, -Math.min(i, yrs))
      saleGain   = Math.max(0, homeValue - basis)
      if (homeSelling) {
        // §121(b) is a fixed $250k / $500k with no inflation indexing, so in real dollars it shrinks
        // with the same factor as the other unindexed thresholds.
        const exclusion = (usesSingleThresholds(I.filingStatus || 'mfj')
          ? SECTION_121_EXCLUSION_SINGLE
          : SECTION_121_EXCLUSION_MFJ) * yf.unindexedThresholdFactor
        taxableGain = Math.max(0, saleGain - exclusion)
      }
      const mortgageActive = pmtsMade < ctx.payoffMonths
      if (!homeSold) {
        homeEquity = i === 0 && yrs === 0 ? saleEquity - ctx.downPayment : saleEquity
        // Property tax and insurance/maintenance are owed for as long as the home is
        // owned, retired or not. Only selling ends them. Insurance/maintenance is grown
        // by the housing excess rate; property tax is deliberately left flat — it is
        // pegged to the purchase price (or today's value, for a home owned now), a separate simplification, not this one.
        annualHousingCost = (mortgageActive ? ctx.annualPnI : 0) + ctx.annualPropTax + ctx.annualInsMaint * housingGrowth
          + pmiInYear(ctx.pmiMonthly, ctx.pmiPayments, yrs)
      }
    }
  }

  return {
    p1debtPmt, p2debtPmt, v1debtPmt, v2debtPmt,
    homeSelling, downPayment, saleEquity, saleGain, taxableGain, homeEquity, annualHousingCost,
  }
}

interface SpendingAndGap {
  readonly expThisYear: number
  readonly expLabels: string
  readonly ltcCostThisYear: number
  readonly ltcLabels: string
  readonly effectiveSpend: number
  readonly spendPhaseLabel: string
  readonly retirementSpend: number
  readonly availableForRoth: number
  readonly rothDemand: number
  readonly savingsGap: number
  /** Living costs of a year nobody has retired in, housing included. */
  readonly workingLiving: number
}

function spendingAndGap(
  I: Pick<CalcInputs, 'currentAnnualSpend' | 'annualSpend' | 'currentAnnualRent' | 'p1RothContrib' | 'p2RothContrib' | 'currentYear' | 'healthcareInflationExcess' | 'inflation'>,
  ctx: Pick<ProjectionContext, 'lifeExp' | 'ltcEvents' | 'spendPhases' | 'homeEnabled' | 'purchaseP1Age' | 'survivorSpendPct'>,
  st: Pick<ProjectionState, 'waterfall' | 'p1sal' | 'p2sal' | 'housingBaseline'>,
  yf: Pick<YearFrame, 'year' | 'p1age' | 'p2age' | 'p1ret' | 'p2ret' | 'p1Dead' | 'p2Dead' | 'housingGrowth'>,
  taxRate: number,
  ei: Pick<EarnedIncome, 'p1RSUAmt' | 'p2RSUAmt' | 'p1bonusAmt' | 'p2bonusAmt'>,
  cs: Pick<ContributionSizing,
    'p1c401' | 'p2c401' | 'p1c457b' | 'p2c457b' | 'p1HsaDeductible' | 'p2HsaDeductible' | 'p1NetSE' | 'p2NetSE' |
    'p1SelfEmployedContrib' | 'p2SelfEmployedContrib' | 'p1MegaBackdoor' | 'p2MegaBackdoor' |
    'p1TradIraSplit' | 'p2TradIraSplit' | 'p1rothC' | 'p2rothC'>,
  dh: Pick<DebtAndHome, 'p1debtPmt' | 'p2debtPmt' | 'v1debtPmt' | 'v2debtPmt' | 'annualHousingCost'>,
): SpendingAndGap {
  const { p1age, p2age, p1ret, p2ret, housingGrowth } = yf
  const { p1RSUAmt, p2RSUAmt, p1bonusAmt, p2bonusAmt } = ei
  const {
    p1c401, p2c401, p1c457b, p2c457b, p1HsaDeductible, p2HsaDeductible, p1NetSE, p2NetSE,
    p1SelfEmployedContrib, p2SelfEmployedContrib, p1MegaBackdoor, p2MegaBackdoor,
    p1TradIraSplit, p2TradIraSplit,
  } = cs
  const { p1debtPmt, p2debtPmt, v1debtPmt, v2debtPmt, annualHousingCost } = dh

  // Life expenses
  const expsThisYear = ctx.lifeExp.filter(e => e.age === (e.person === 'p2' ? p2age : p1age))
  const expThisYear = expsThisYear.reduce((s, e) => s + e.amount, 0)
  const expLabels   = expsThisYear.map(e => e.label).join(', ')

  // Long-term care — a recurring cost over a duration, not a one-time expense, so it
  // is folded into grossNeed rather than the life-expense waterfall. That subjects it
  // to the same tax gross-up as regular retirement spending, which is realistic: LTC is
  // typically paid by drawing pre-tax retirement accounts, a taxable event.
  const deceased = yf.p1Dead ? 'p1' : yf.p2Dead ? 'p2' : undefined
  const activeLtc = ctx.ltcEvents.filter(e => {
    const age = e.person === 'p1' ? p1age : p2age
    return deceased !== e.person && age >= e.onsetAge && age < e.onsetAge + e.durationYears
  })
  const ltcCostThisYear = activeLtc.reduce((s, e) => s + longTermCareCostIn(I, e, { year: yf.year, p1age, p2age, deceased }), 0)
  const ltcLabels = activeLtc.map(e => e.label).join(', ')

  // Current spending (pre-retirement)
  const activePhase    = ctx.spendPhases.find(p => p1age >= p.startAge && p1age < p.endAge)
  // The survivor needs a share of couple spending: housing and healthcare are modelled apart.
  const spendShare     = yf.p1Dead || yf.p2Dead ? ctx.survivorSpendPct : 1
  const effectiveSpend = (!p1ret || !p2ret)
    ? (activePhase ? activePhase.amount : (I.currentAnnualSpend || 0)) * spendShare
    : 0
  const spendPhaseLabel = activePhase ? activePhase.label : ''
  // A spend phase covering this age also overrides retirement spending, which is what
  // makes a go-go / slow-go / no-go smile reach the portfolio draw.
  const retirementSpend = (activePhase ? activePhase.amount : (I.annualSpend || 0)) * spendShare

  // Pre-retirement savings gap
  const housingForCF    = (ctx.homeEnabled && p1age >= ctx.purchaseP1Age) ? annualHousingCost : (I.currentAnnualRent || 0) * housingGrowth
  // Net self-employment earnings are added to gross the same way salary is —
  // without this, the Solo 401(k)/SEP/SIMPLE contributions deposited in Step 1 below
  // would be balance growth with no corresponding income/pre-tax-deduction anywhere in
  // cash flow, fabricating net worth from nothing.
  const preRetGross     = (!p1ret ? st.p1sal + p1bonusAmt + p1RSUAmt + p1NetSE : 0) + (!p2ret ? st.p2sal + p2bonusAmt + p2RSUAmt + p2NetSE : 0)
  const preRetPreTax    = (!p1ret ? p1c401 + p1c457b + p1HsaDeductible + p1TradIraSplit.deductible + p1SelfEmployedContrib : 0) + (!p2ret ? p2c401 + p2c457b + p2HsaDeductible + p2TradIraSplit.deductible + p2SelfEmployedContrib : 0)
  // taxRate is total tax over gross and already reflects the pre-tax deferrals in its
  // numerator, so it multiplies gross — not gross minus pre-tax, which would subtract the
  // deferral twice (same convention as calcCashFlow). Mega Backdoor is post-tax and comes off directly.
  const preRetMegaBackdoor = (!p1ret ? p1MegaBackdoor : 0) + (!p2ret ? p2MegaBackdoor : 0)
  const preRetTakeHome  = preRetGross * (1 - taxRate) - preRetPreTax
  const preRetDebt      = (!p1ret ? p1debtPmt : 0) + (!p2ret ? p2debtPmt : 0) + v1debtPmt + v2debtPmt
  // Current household spending already includes today's housing (the Cash Flow tab splits it into housing and
  // lifestyle), so only a change in housing from the first row is added on top of it.
  if (st.housingBaseline < 0) st.housingBaseline = housingForCF
  const workingLiving = Math.max(0, effectiveSpend - st.housingBaseline) + housingForCF
  const availableForRoth = preRetTakeHome - preRetDebt - workingLiving
  // What Step 1 actually deposits after-tax: the Roth amount the income limit allows, any nondeductible Traditional
  // IRA money and the mega backdoor, the same grouping the Cash Flow tab uses.
  const rothDemand      = (!p1ret ? cs.p1rothC + cs.p1TradIraSplit.nondeductible : 0) + (!p2ret ? cs.p2rothC + cs.p2TradIraSplit.nondeductible : 0) + preRetMegaBackdoor
  const savingsGap      = (p1ret && p2ret) ? 0 : Math.max(0, rothDemand - availableForRoth)

  return {
    expThisYear, expLabels, ltcCostThisYear, ltcLabels, effectiveSpend, spendPhaseLabel,
    retirementSpend, availableForRoth, rothDemand, savingsGap, workingLiving,
  }
}

interface RetirementNeed {
  readonly grossNeed: number
  readonly retTaxRate: number
  readonly ssRate: number
  readonly ssTaxCost: number
  readonly guaranteedIncomeGross: number
  readonly netDraw: number
  readonly unusedGuaranteedIncome: number
  /** After-tax pay and bridge income beyond the year's need, once someone has retired: saved. */
  readonly unusedPay: number
  /** An ordinary working year: bridge income counts as pay, so its tax comes out of it like the tax on wages. */
  readonly bridgeIsPay: boolean
  /** Income tax estimated at retTaxRate that the year's need already carries; Step 7b charges the real tax against it. */
  readonly incomeTaxFunded: number
  readonly ret: number
}

function retirementNeed(
  I: CalcInputs,
  ctx: Pick<ProjectionContext, 'stateTaxesSS' | 'p2on' | 'rr' | 'rrR'>,
  st: Pick<ProjectionState, 'waterfall' | 'p1sal' | 'p2sal'>,
  yf: Pick<YearFrame, 'p1ret' | 'p2ret' | 'bothRet' | 'taxP1age' | 'taxP2age' | 'year' | 'unindexedThresholdFactor'>,
  gi: Pick<GuaranteedIncome, 'p1ss' | 'p2ss' | 'pensionIncome' | 'nqdcIncome' | 'inheritedIraIncome' | 'inheritedIraDist' | 'bridgeAmt' | 'bridgeTaxable' | 'bridgePayrollTax'>,
  cs: Pick<ContributionSizing,
    'p1c401' | 'p2c401' | 'p1c457b' | 'p2c457b' | 'p1HsaDeductible' | 'p2HsaDeductible' | 'p1NetSE' | 'p2NetSE' |
    'p1SelfEmployedContrib' | 'p2SelfEmployedContrib' | 'p1MegaBackdoor' | 'p2MegaBackdoor' |
    'p1rothC' | 'p2rothC' | 'p1TradIraSplit' | 'p2TradIraSplit'>,
  taxParts: Pick<TaxRateParts, 'total' | 'nonState' | 'sePayroll'>,
  ma: Pick<MagiEstimate, 'taxableSS' | 'totalHC'>,
  dh: Pick<DebtAndHome, 'p1debtPmt' | 'p2debtPmt' | 'v1debtPmt' | 'v2debtPmt' | 'annualHousingCost'>,
  sg: Pick<SpendingAndGap, 'retirementSpend' | 'ltcCostThisYear' | 'workingLiving'>,
  ei: Pick<EarnedIncome, 'p1InBreak' | 'p2InBreak'>,
): RetirementNeed {
  const { p1ret, p2ret, bothRet } = yf
  const { p1ss, p2ss, pensionIncome, nqdcIncome, inheritedIraIncome, inheritedIraDist, bridgeAmt, bridgeTaxable, bridgePayrollTax } = gi
  const {
    p1c401, p2c401, p1c457b, p2c457b, p1HsaDeductible, p2HsaDeductible, p1NetSE, p2NetSE,
    p1SelfEmployedContrib, p2SelfEmployedContrib, p1MegaBackdoor, p2MegaBackdoor,
  } = cs
  const { taxableSS, totalHC } = ma
  const { p1debtPmt, p2debtPmt, v1debtPmt, v2debtPmt, annualHousingCost } = dh
  const { retirementSpend, ltcCostThisYear, workingLiving } = sg
  const nobodyRetired = !p1ret && !p2ret
  // Retirement draw
  // Every loan the household is paying: a working partner's pay is counted in full below, so their loans are too.
  const debtPayments = p1debtPmt + p2debtPmt + v1debtPmt + v2debtPmt
  // annualSpend is lifestyle spend; the home's carry cost is modelled separately and
  // has to be funded too once anyone has stopped working.
  const grossNeed   = (p1ret || p2ret) ? retirementSpend + totalHC + annualHousingCost + ltcCostThisYear : 0
  const seShare     = taxParts.sePayroll ?? 0
  const retParts    = (p1ret || p2ret) ? calcRetirementTaxRateParts(grossNeed, I, 1, { p1Age: yf.taxP1age, p2Age: yf.taxP2age, year: yf.year, unindexedThresholdFactor: yf.unindexedThresholdFactor })
    : { total: taxParts.total - seShare, nonState: taxParts.nonState - seShare }
  const retTaxRate  = retParts.total
  // Pre-retirement retParts is taxParts less its self-employment tax share (that tax falls on Schedule C profit
  // only), so the fallback SS rate keeps W-2 FICA in its non-state share; every SS site (ssTaxCost, banking,
  // the year's settlement) reads this one rate.
  const ssRate      = ctx.stateTaxesSS ? retTaxRate : retParts.nonState
  const ssTaxCost   = taxableSS * ssRate
  // Pension income is fully taxable ordinary income, unlike SS's 85% inclusion.
  const pensionTaxCost = pensionIncome * retTaxRate
  // NQDC distributions are fully taxable ordinary income too — same treatment as pension.
  const nqdcTaxCost = nqdcIncome * retTaxRate
  // Inherited IRA — only the traditional-sourced portion is taxable; a Roth-sourced
  // distribution is tax-free but still counted in full in netDraw's offset below, since
  // it's still real cash the household receives on the same forced schedule.
  const inheritedIraTaxCost = inheritedIraIncome * retTaxRate
  // Bridge income is ordinary income, less the deduction for half of any self-employment tax. The payroll-style tax comes on
  // top, as a flat dollar amount (see bridgeIncomePayroll in tax.ts).
  const bridgeIncomeTax = bridgeTaxable * retTaxRate
  // Take-home pay of whoever still works, after every contribution they make from it. RSUs and bonuses are left out: Step 1
  // puts them in the taxable account, so counting them here too would credit the same dollars twice.
  // taxParts.total is tax over gross with the deferrals already netted out of the tax, so take-home is
  // gross × (1 − rate) minus the deferrals once. Mega backdoor and IRA contributions are after-tax money.
  const keep = 1 - taxParts.total
  const iraContributions = cs.p1rothC + cs.p1TradIraSplit.contributed + cs.p2rothC + cs.p2TradIraSplit.contributed
  const takeHome = (p1ret ? 0 : (st.p1sal + p1NetSE) * keep - p1c401 - p1c457b - p1HsaDeductible - p1SelfEmployedContrib
      - p1MegaBackdoor)
    + (p2ret || !ctx.p2on ? 0 : (st.p2sal + p2NetSE) * keep - p2c401 - p2c457b - p2HsaDeductible - p2SelfEmployedContrib
      - p2MegaBackdoor)
    - iraContributions
  // While nobody has retired, current spending is what the pay has to cover, and guaranteed income is invested after its tax (Step 1b).
  const guaranteedTax = ssTaxCost + pensionTaxCost + nqdcTaxCost + inheritedIraTaxCost
  const costs = (nobodyRetired ? workingLiving + ltcCostThisYear : grossNeed + guaranteedTax) + debtPayments + bridgeIncomeTax + bridgePayrollTax
  // The need before guaranteed income is kept apart from that income, so whatever goes unused of either can be saved.
  const beforeGuaranteed = costs - bridgeAmt - takeHome
  const preGuaranteedIncomeNeed = Math.max(0, beforeGuaranteed)
  const guaranteedIncomeGross = p1ss + p2ss + pensionIncome + nqdcIncome + inheritedIraDist
  // In a career break the portfolio pays what the pay does not. In any other working year the living costs are assumed to be met
  // from the pay (the savings gap shows when they aren't); care costs are drawn, as one-time expenses are, and so are
  // payroll contributions larger than the pay.
  const onBreak = ei.p1InBreak || (ctx.p2on && ei.p2InBreak)
  const bridgeIsPay = nobodyRetired && !onBreak
  const netDraw = !nobodyRetired ? Math.max(0, preGuaranteedIncomeNeed - guaranteedIncomeGross) : onBreak ? preGuaranteedIncomeNeed : ltcCostThisYear + Math.max(0, -(takeHome + iraContributions))
  const unusedGuaranteedIncome = Math.max(0, guaranteedIncomeGross - (nobodyRetired ? guaranteedTax : preGuaranteedIncomeNeed))
  // Before anyone retires, pay left over is taken as spent: what the household saves then is what it enters as contributions.
  const unusedPay = nobodyRetired ? 0 : Math.max(0, -beforeGuaranteed)

  const ret = bothRet ? ctx.rrR : ctx.rr

  return {
    grossNeed, retTaxRate, ssRate, ssTaxCost, guaranteedIncomeGross, netDraw, unusedGuaranteedIncome, unusedPay,
    bridgeIsPay, incomeTaxFunded: guaranteedTax + (bridgeIsPay ? 0 : bridgeIncomeTax), ret,
  }
}

interface YearAccum {
  p1Rmd: number
  p2Rmd: number
  p1RmdByKindThisYear: Partial<Record<AccountKind, number>>
  p2RmdByKindThisYear: Partial<Record<AccountKind, number>>
  rowLtcgTax: number
  rowOrdinaryTax: number
  rowEarlyPenalty: number
  rowNiit: number
  /** Gain above the §121 exclusion on this year's home sale: net investment income, priced with the year's draws. */
  rowHomeSaleGain: number
  /** Estimated tax held back from this year's home-sale proceeds and taxable windfall, credited against the year's real tax in Step 7b. */
  taxWithheld: number
  /** Home-sale proceeds invested this year, after that estimate. */
  rowHomeSaleProceeds: number
  /** Net portfolio flow of the year (deposits less every draw, shortfalls included), before growth. */
  rowMcFlow: number
  rowDownPaymentCash: number
  /** Spending and taxes the accounts could not cover this year. */
  rowUnfunded: number
  /** Taxable dollars drawn from the 72(t) series' account beyond the series this year (0 outside the window). */
  rowSeppExcess: number
  rowSeppRecapture: number
  /** Long-term gain realised this year by 0% gain harvesting. */
  rowGainHarvested: number
  readonly liquidityMagiByKind: KindAmount[]
  readonly p1TradIraConversionsThisYear: RothConversionEntry[]
  readonly p2TradIraConversionsThisYear: RothConversionEntry[]
  rowSsTaxCost: number
  rowConvTaxCost: number
  rowIraConvTaxCost: number
  rowAddlStateTax: number
  rowIrmaaSurcharge: number
  rowIrmaaMagi: number
  rowTotalHC: number
  rowAcaCorrectionDelta: number
  /** The row's final ACA MAGI after the year is settled. Starts at the pre-draw figure. */
  rowAcaMagi: number
  p1hc: number
  p2hc: number
}

function step1Contributions(
  st: Pick<ProjectionState,
    'waterfall' | 'p1Bal' | 'p2Bal' | 'p1RothContribBasis' | 'p2RothContribBasis' |
    'p1Roth401kContribBasis' | 'p2Roth401kContribBasis' | 'p1TradIraBasis' | 'p2TradIraBasis'>,
  taxRate: number,
  ei: Pick<EarnedIncome, 'p1RSUAmt' | 'p2RSUAmt' | 'p1bonusAmt' | 'p2bonusAmt'>,
  cs: Pick<ContributionSizing,
    'p1c401' | 'p2c401' | 'p1match' | 'p2match' | 'p1c457b' | 'p2c457b' |
    'p1Solo401kContrib' | 'p2Solo401kContrib' | 'p1SepContrib' | 'p2SepContrib' |
    'p1SimpleDeferral' | 'p2SimpleDeferral' | 'p1SimpleEmployerContrib' | 'p2SimpleEmployerContrib' |
    'p1rothC' | 'p2rothC' | 'p1MegaBackdoor' | 'p2MegaBackdoor' | 'p1TradIraSplit' | 'p2TradIraSplit' | 'p1hsaC' | 'p2hsaC'>,
): void {
  const { p1RSUAmt, p2RSUAmt, p1bonusAmt, p2bonusAmt } = ei
  const {
    p1c401, p2c401, p1match, p2match, p1c457b, p2c457b,
    p1Solo401kContrib, p2Solo401kContrib, p1SepContrib, p2SepContrib,
    p1SimpleDeferral, p2SimpleDeferral, p1SimpleEmployerContrib, p2SimpleEmployerContrib,
    p1rothC, p2rothC, p1MegaBackdoor, p2MegaBackdoor, p1TradIraSplit, p2TradIraSplit, p1hsaC, p2hsaC,
  } = cs
  // Step 1 — add contributions and bonuses (bonus net of income tax)
  st.p1Bal.trad401k = (st.p1Bal.trad401k ?? 0) + p1c401 + p1match
  st.p1Bal['457b'] = (st.p1Bal['457b'] ?? 0) + p1c457b
  st.p1Bal.solo401k = (st.p1Bal.solo401k ?? 0) + p1Solo401kContrib
  st.p1Bal.sepIra = (st.p1Bal.sepIra ?? 0) + p1SepContrib
  st.p1Bal.simpleIra = (st.p1Bal.simpleIra ?? 0) + p1SimpleDeferral + p1SimpleEmployerContrib
  // Ordinary Roth IRA contribution grows the contribution-basis running total — always
  // tax/penalty-free on withdrawal, so it's tracked separately from conversions.
  st.p1Bal.rothIra = (st.p1Bal.rothIra ?? 0) + p1rothC
  st.p1RothContribBasis += p1rothC
  // Mega Backdoor Roth is an in-plan conversion (already after-tax dollars, assumed
  // promptly converted, so no separate conversion tax draw the way the Roth Ladder's
  // pre-tax conversions need), so it lands in roth401k as pro-rata contribution-equivalent
  // money, not rothIra's ordered ledger — a prior version of this engine deposited it into
  // rothIra instead (a documented bug at the time).
  st.p1Bal.roth401k = (st.p1Bal.roth401k ?? 0) + p1MegaBackdoor
  st.p1Roth401kContribBasis += p1MegaBackdoor
  st.p1Bal.tradIra = (st.p1Bal.tradIra ?? 0) + p1TradIraSplit.contributed
  st.p1TradIraBasis += p1TradIraSplit.nondeductible
  st.p1Bal.taxable = (st.p1Bal.taxable ?? 0) + p1bonusAmt * (1 - taxRate)
  st.p1Bal.taxable = (st.p1Bal.taxable ?? 0) + p1RSUAmt * (1 - taxRate)
  st.p1Bal.hsa = (st.p1Bal.hsa ?? 0) + p1hsaC
  st.p2Bal.trad401k = (st.p2Bal.trad401k ?? 0) + p2c401 + p2match
  st.p2Bal['457b'] = (st.p2Bal['457b'] ?? 0) + p2c457b
  st.p2Bal.solo401k = (st.p2Bal.solo401k ?? 0) + p2Solo401kContrib
  st.p2Bal.sepIra = (st.p2Bal.sepIra ?? 0) + p2SepContrib
  st.p2Bal.simpleIra = (st.p2Bal.simpleIra ?? 0) + p2SimpleDeferral + p2SimpleEmployerContrib
  st.p2Bal.rothIra = (st.p2Bal.rothIra ?? 0) + p2rothC
  st.p2RothContribBasis += p2rothC
  st.p2Bal.roth401k = (st.p2Bal.roth401k ?? 0) + p2MegaBackdoor
  st.p2Roth401kContribBasis += p2MegaBackdoor
  st.p2Bal.tradIra = (st.p2Bal.tradIra ?? 0) + p2TradIraSplit.contributed
  st.p2TradIraBasis += p2TradIraSplit.nondeductible
  st.p2Bal.taxable = (st.p2Bal.taxable ?? 0) + p2bonusAmt * (1 - taxRate)
  st.p2Bal.taxable = (st.p2Bal.taxable ?? 0) + p2RSUAmt * (1 - taxRate)
  st.p2Bal.hsa = (st.p2Bal.hsa ?? 0) + p2hsaC
}

/** Step 1b — invests income the year did not need: guaranteed income (all of it while everyone works), and pay or bridge
 *  income beyond the need once someone has retired, which goes to whoever still works. */
function step1bBankUnusedIncome(
  st: Pick<ProjectionState, 'p1Bal' | 'p2Bal'>,
  yf: Pick<YearFrame, 'p1ret' | 'p2ret' | 'p1Dead'>,
  gi: Parameters<typeof bankGuaranteedIncome>[3],
  rn: Pick<RetirementNeed, 'guaranteedIncomeGross' | 'unusedGuaranteedIncome' | 'unusedPay'>,
): void {
  if (rn.unusedGuaranteedIncome > 0) bankGuaranteedIncome(st.p1Bal, st.p2Bal, rn.unusedGuaranteedIncome / rn.guaranteedIncomeGross, gi)
  bankCash(yf.p1Dead || (yf.p1ret && !yf.p2ret) ? st.p2Bal : st.p1Bal, rn.unusedPay)
}

function step2RothConversion(
  I: Pick<CalcInputs, 'p1SimpleFirstContribYear' | 'p2SimpleFirstContribYear'>,
  st: Pick<ProjectionState, 'p1Bal' | 'p2Bal' | 'p1RothConversionLedger' | 'p2RothConversionLedger' | 'p1TradIraBasis' | 'p2TradIraBasis'>,
  acc: Pick<YearAccum, 'rowEarlyPenalty' | 'liquidityMagiByKind'>,
  yf: Pick<YearFrame, 'year' | 'p1age' | 'p2age'>,
  rc: Pick<RothConversionSizing, 'rothConvAmt' | 'convP1' | 'convP2' | 'convTaxCost' | 'convStateTax'>,
): { p1: number; p2: number } {
  const { year, p1age, p2age } = yf
  const { rothConvAmt, convTaxCost, convStateTax } = rc
  // Step 2 — Roth conversion: 401k → Roth, tax cost from taxable waterfall. A pre-tax
  // conversion (100% taxable at conversion time), so it appends a single taxable: 1
  // ledger entry — the same running ledger applyTradIraConversion's own entries (Step 2b
  // below) feed, so a later non-qualified rothIra withdrawal's FIFO ordering can find both
  // pathways' conversions regardless of which one produced them. The converter is the
  // people converting, each from their own pre-tax 401(k) (the year's tax is split by amount).
  const deltas = { p1: 0, p2: 0 }
  for (const owner of ['p1', 'p2'] as const) {
    const sized = owner === 'p2' ? rc.convP2 : rc.convP1
    const bal = owner === 'p2' ? st.p2Bal : st.p1Bal
    const amt = Math.min(sized, Math.max(0, bal.trad401k ?? 0))
    if (!(amt > 0)) continue
    const share = rothConvAmt > 0 ? (sized / rothConvAmt) * (convTaxCost + convStateTax) : 0
    bal.trad401k = (bal.trad401k ?? 0) - amt
    bal.rothIra = (bal.rothIra ?? 0) + amt
    ;(owner === 'p2' ? st.p2RothConversionLedger : st.p1RothConversionLedger).push({ amount: amt, year, taxable: 1 })
    // KNOWN GAP: if this draw reaches rothIra/roth401k after every pre-tax kind is
    // exhausted, its earnings share still escapes tax/penalty/ledger tracking — a
    // deliberate follow-up, not this fix (see LIQUIDITY_DRAW_PRETAX_KINDS above).
    const beforeConvLiquidityDraw: AccountBalances = { ...bal }
    // liquidityDraw is structurally P1-only (accounts.ts), so a partner's conversion tax is
    // drawn from the partner's own balances, as Step 2b does for the partner's backdoor tax.
    if (owner === 'p2') drawFromPerson(share, drawContextKindOrder('liquidityDraw'), st.p2Bal)
    else drawByContext(share, 'liquidityDraw', st.p1Bal, st.p2Bal)
    const iraBasis = owner === 'p2' ? st.p2TradIraBasis : st.p1TradIraBasis
    const convLiquidityIncome = measureLiquidityDraw(
      beforeConvLiquidityDraw, bal, owner === 'p2' ? p2age : p1age, iraBasis,
      year, (owner === 'p2' ? I.p2SimpleFirstContribYear : I.p1SimpleFirstContribYear) || (year - 2),
    )
    acc.rowEarlyPenalty += convLiquidityIncome.penalty
    acc.liquidityMagiByKind.push(...convLiquidityIncome.magiByKind)
    // Not assigned to the TradIraBasis directly — Step 2b below (if a backdoor-Roth
    // conversion is also configured this year) unconditionally overwrites
    // that basis from its own, earlier-computed result, which would silently
    // discard this reduction. Carried as a delta and applied after Step 2b instead, so
    // both this draw's and Step 2b's own basis consumption compose correctly regardless
    // of which one the household actually has configured.
    deltas[owner] = convLiquidityIncome.iraBasis - iraBasis
  }
  return deltas
}

function step2bTradIraConversion(
  I: Pick<CalcInputs, 'p1SimpleFirstContribYear' | 'p2SimpleFirstContribYear'>,
  st: Pick<ProjectionState,
    'p1Bal' | 'p2Bal' | 'p1TradIraBasis' | 'p2TradIraBasis' | 'p1RothConversionLedger' | 'p2RothConversionLedger'>,
  acc: Pick<YearAccum,
    'p1TradIraConversionsThisYear' | 'p2TradIraConversionsThisYear' | 'rowAddlStateTax' |
    'rowEarlyPenalty' | 'liquidityMagiByKind'>,
  yf: Pick<YearFrame, 'year' | 'p1age' | 'p2age'>,
  tc: Pick<TradIraConversionSizing,
    'p1TradIraConv' | 'p2TradIraConv' | 'p1TradIraConvTaxCost' | 'p2TradIraConvTaxCost' |
    'p1TradIraConvStateTax' | 'p2TradIraConvStateTax'>,
  convLiquidityBasisDelta: { p1: number; p2: number },
): void {
  const { year, p1age, p2age } = yf
  const {
    p1TradIraConv, p2TradIraConv, p1TradIraConvTaxCost, p2TradIraConvTaxCost,
    p1TradIraConvStateTax, p2TradIraConvStateTax,
  } = tc
  // Step 2b — Traditional IRA → Roth conversion (backdoor Roth). p1TradIraConv/
  // p2TradIraConv were computed above from the post-contribution balance/basis, so
  // applying them here (after Step 1's contribution already landed) is consistent —
  // Step 1 already left p1Bal.tradIra/p1TradIraBasis exactly equal to the inputs those
  // conversion results were computed from.
  const p1Applied = applyPersonTradIraConversion(st.p1Bal, p1TradIraConv)
  if (p1Applied) {
    st.p1TradIraBasis = p1Applied.basis
    acc.p1TradIraConversionsThisYear.push(...p1Applied.ledgerEntries)
    // Feed the same entries into the running Roth conversion ledger — previously these
    // only reached ProjectionRow for CSV/reporting and were never accumulated for
    // withdrawal-ordering purposes.
    st.p1RothConversionLedger.push(...p1Applied.ledgerEntries)
  }
  // Layers Step 2's own liquidity-draw basis consumption (if any) on top of whatever
  // p1TradIraBasis holds now — see the KNOWN GAP-adjacent comment at Step 2 above.
  st.p1TradIraBasis = Math.max(0, st.p1TradIraBasis + convLiquidityBasisDelta.p1)
  const p2Applied = applyPersonTradIraConversion(st.p2Bal, p2TradIraConv)
  if (p2Applied) {
    st.p2TradIraBasis = p2Applied.basis
    acc.p2TradIraConversionsThisYear.push(...p2Applied.ledgerEntries)
    st.p2RothConversionLedger.push(...p2Applied.ledgerEntries)
  }
  st.p2TradIraBasis = Math.max(0, st.p2TradIraBasis + convLiquidityBasisDelta.p2)
  // Each person's own conversion tax cost comes from their own balances — liquidityDraw
  // is structurally P1-only (accounts.ts), so P2's share must be drawn separately from
  // P2's own balances rather than through the shared drawByContext call, which would
  // either leave it unfunded (P1 has no liquidity) or wrongly charge it to P1's assets.
  const liquidityKinds = drawContextKindOrder('liquidityDraw')
  // KNOWN GAP: same rothIra/roth401k earnings-share omission as Step 2 above — see
  // LIQUIDITY_DRAW_PRETAX_KINDS' own doc comment.
  if (p1TradIraConvTaxCost + p1TradIraConvStateTax > 0) {
    const p1BeforeBackdoorLiquidityDraw: AccountBalances = { ...st.p1Bal }
    drawFromPerson(p1TradIraConvTaxCost + p1TradIraConvStateTax, liquidityKinds, st.p1Bal)
    acc.rowAddlStateTax += p1TradIraConvStateTax
    const p1BackdoorLiquidityIncome = measureLiquidityDraw(
      p1BeforeBackdoorLiquidityDraw, st.p1Bal, p1age, st.p1TradIraBasis,
      year, I.p1SimpleFirstContribYear || (year - 2),
    )
    acc.rowEarlyPenalty += p1BackdoorLiquidityIncome.penalty
    acc.liquidityMagiByKind.push(...p1BackdoorLiquidityIncome.magiByKind)
    st.p1TradIraBasis = p1BackdoorLiquidityIncome.iraBasis
  }
  if (p2TradIraConvTaxCost + p2TradIraConvStateTax > 0) {
    const p2BeforeBackdoorLiquidityDraw: AccountBalances = { ...st.p2Bal }
    drawFromPerson(p2TradIraConvTaxCost + p2TradIraConvStateTax, liquidityKinds, st.p2Bal)
    acc.rowAddlStateTax += p2TradIraConvStateTax
    const p2BackdoorLiquidityIncome = measureLiquidityDraw(
      p2BeforeBackdoorLiquidityDraw, st.p2Bal, p2age, st.p2TradIraBasis,
      year, I.p2SimpleFirstContribYear || (year - 2),
    )
    acc.rowEarlyPenalty += p2BackdoorLiquidityIncome.penalty
    acc.liquidityMagiByKind.push(...p2BackdoorLiquidityIncome.magiByKind)
    st.p2TradIraBasis = p2BackdoorLiquidityIncome.iraBasis
  }
}

function step3DownPayment(
  I: Pick<CalcInputs, 'p1SimpleFirstContribYear' | 'p2SimpleFirstContribYear'>,
  st: Pick<ProjectionState, 'p1Bal' | 'p2Bal' | 'p1TradIraBasis' | 'p2TradIraBasis'>,
  acc: Pick<YearAccum, 'rowEarlyPenalty' | 'liquidityMagiByKind' | 'rowDownPaymentCash'>,
  yf: Pick<YearFrame, 'year' | 'p1age' | 'p2age'>,
  { downPayment }: Pick<DebtAndHome, 'downPayment'>,
): void {
  const { year, p1age, p2age } = yf
  // Step 3 — down payment (household cash first, then person 1's accounts, then person 2's)
  if (downPayment > 0) {
    const p1cash = st.p1Bal.cash ?? 0
    const p2cash = st.p2Bal.cash ?? 0
    const p1CashUsed = Math.min(p1cash, downPayment)
    st.p1Bal.cash = Math.max(0, p1cash - p1CashUsed)
    const p2CashUsed = Math.min(p2cash, downPayment - p1CashUsed)
    st.p2Bal.cash = Math.max(0, p2cash - p2CashUsed)
    acc.rowDownPaymentCash = p1CashUsed + p2CashUsed
    // KNOWN GAP: same rothIra/roth401k earnings-share omission as Step 2 above — see
    // LIQUIDITY_DRAW_PRETAX_KINDS' own doc comment.
    // Person 1's accounts, then what they cannot cover from person 2's, each taxed as its owner's withdrawal.
    let owed = Math.max(0, downPayment - p1CashUsed - p2CashUsed)
    for (const owner of ['p1', 'p2'] as const) {
      if (!(owed > 0)) break
      const bal = owner === 'p2' ? st.p2Bal : st.p1Bal
      const before: AccountBalances = { ...bal }
      const unfundedBefore = outflowTally.unfunded
      drawFromPerson(owed, drawContextKindOrder('liquidityDraw'), bal)
      owed = outflowTally.unfunded - unfundedBefore
      if (owner === 'p1') outflowTally.unfunded = unfundedBefore
      const basisKey = owner === 'p2' ? 'p2TradIraBasis' : 'p1TradIraBasis'
      const settled = measureLiquidityDraw(
        before, bal, owner === 'p2' ? p2age : p1age, st[basisKey],
        year, (owner === 'p2' ? I.p2SimpleFirstContribYear : I.p1SimpleFirstContribYear) || (year - 2),
      )
      acc.rowEarlyPenalty += settled.penalty
      acc.liquidityMagiByKind.push(...settled.magiByKind)
      st[basisKey] = settled.iraBasis
    }
  }
}

function step4HomeSale(
  I: Pick<CalcInputs, 'filingStatus' | 'stdDeductionMFJ' | 'stdDeductionSingle' | 'stdDeductionHoH' | 'ltcgBracketsMFJ' | 'ltcgBracketsSingle' | 'ltcgBracketsHoH' | 'taxBracketsMFJ' | 'taxBracketsSingle' | 'taxBracketsHoH'>,
  ctx: Pick<ProjectionContext, 'incrementalStateTax'>,
  st: Pick<ProjectionState, 'waterfall' | 'p1Bal' | 'p2Bal'>,
  acc: Pick<YearAccum, 'rowHomeSaleGain' | 'taxWithheld' | 'rowHomeSaleProceeds'>,
  yf: Pick<YearFrame, 'p1Dead'>,
  dh: Pick<DebtAndHome, 'homeSelling' | 'saleEquity' | 'taxableGain'>,
  rn: Pick<RetirementNeed, 'grossNeed'>,
): void {
  const { homeSelling, saleEquity, taxableGain } = dh
  const { grossNeed } = rn
  // Step 4 — sell house at retirement (one-time equity unlock → P1's taxable account, or the survivor's).
  // The tax on the gain above the IRC §121 exclusion depends on the year's income, which isn't known until its
  // withdrawals are. An estimate stacked on the year's spending need is held back from the proceeds, and Step 7b
  // charges the real tax and settles the difference.
  if (homeSelling) {
    const saleTax = calcLTCGTax(taxableGain, grossNeed, I.filingStatus || 'mfj', 1, I)
    const saleStateTax = ctx.incrementalStateTax(grossNeed, taxableGain)
    const proceeds = Math.max(0, saleEquity - saleTax - saleStateTax)
    acc.taxWithheld += Math.max(0, saleEquity) - proceeds
    acc.rowHomeSaleGain = taxableGain
    acc.rowHomeSaleProceeds = proceeds
    bankCash(yf.p1Dead ? st.p2Bal : st.p1Bal, proceeds)
  }
}

function step5Windfalls(
  st: Pick<ProjectionState, 'waterfall' | 'p1Bal' | 'p2Bal'>,
  acc: Pick<YearAccum, 'taxWithheld'>,
  rc: Pick<RothConversionSizing, 'windfallAmt' | 'taxableWindfall' | 'windfallP2Amt' | 'taxableWindfallP2'>,
  rn: Pick<RetirementNeed, 'retTaxRate'>,
  yf: Pick<YearFrame, 'p1Dead' | 'p2Dead'>,
): void {
  const { windfallAmt, taxableWindfall, windfallP2Amt, taxableWindfallP2 } = rc
  const { retTaxRate } = rn
  // Step 5 — windfalls (one-time inflow → the owner's taxable account, less an estimate of the tax if marked taxable).
  // Step 7b charges the real tax and settles the difference. An owner who has died by then leaves it to the survivor.
  const net = (amt: number, taxable: number) => amt - taxable * retTaxRate
  acc.taxWithheld += taxableWindfall * retTaxRate
  const p1Net = net(windfallAmt - windfallP2Amt, taxableWindfall - taxableWindfallP2)
  const p2Net = net(windfallP2Amt, taxableWindfallP2)
  const toP2 = (yf.p1Dead ? p1Net : 0) + (yf.p2Dead ? 0 : p2Net)
  const toP1 = (yf.p1Dead ? 0 : p1Net) + (yf.p2Dead ? p2Net : 0)
  if (windfallAmt > 0) {
    if (toP1 !== 0) st.p1Bal.taxable = (st.p1Bal.taxable ?? 0) + toP1
    if (toP2 !== 0) st.p2Bal.taxable = (st.p2Bal.taxable ?? 0) + toP2
  }
}


interface Step7Snapshot {
  /** Balances before any of the year's withdrawals: what every "drawn this year" figure is measured against. */
  readonly p1Step7StartBal: AccountBalances
  readonly p2Step7StartBal: AccountBalances
  /** Balances before the year's first draw of any kind (conversion tax and a down payment included): shares sold from here
   *  on realise the year's gain. */
  readonly beforeDraws: { readonly p1: AccountBalances; readonly p2: AccountBalances }
  /** Balances once the forced withdrawals (72(t) series, RMDs) are out, with what no account could cover and what cash paid
   *  by then: each settling pass redraws the year from here. */
  readonly afterForced: { readonly p1: AccountBalances; readonly p2: AccountBalances; readonly unfunded: number; readonly cashDrawn: number }
  /** The forced withdrawals' cash, by owner: it pays the year's needs before any account is drawn. */
  readonly p1Forced: number
  readonly p2Forced: number
  /** What the year has to draw before the taxes on its withdrawals: one-time expenses and the retirement net draw. */
  readonly need: number
  readonly p1IraBasisFraction: number
  readonly p2IraBasisFraction: number
  readonly p1RothIraQualified: boolean
  readonly p2RothIraQualified: boolean
  readonly p1Roth401kBeforeDraw: number
  readonly p2Roth401kBeforeDraw: number
  /** The 72(t) series' taxable amount drawn this year (0 outside the window): the only dollars of its account the penalty spares. */
  readonly seppPenaltyFree: number
  /** The series account's balance before the year's first draw of any kind (conversions and a down payment included). */
  readonly seppAccountStart: number
}

/** A draw beyond the series by more than rounding modifies it (§72(t)(4)). */
const SEPP_BREAK_TOLERANCE = 1

/** Whether this year is inside the 72(t) series, whose person it is, and which account it draws from. */
function seppScope(
  I: Pick<CalcInputs, 'sepp72tEnabled' | 'sepp72tPerson' | 'sepp72tAnnualAmount' | 'sepp72tStartAge' | 'sepp72tSourceKind'>,
  ctx: Pick<ProjectionContext, 'p2on'>,
  yf: Pick<YearFrame, 'p1age' | 'p2age'>,
  broken: boolean,
): { inWindow: boolean; owner: 'p1' | 'p2'; kind: AccountKind; age: number } {
  const owner = taggedPerson(ctx.p2on, I.sepp72tPerson)
  const age = owner === 'p2' ? yf.p2age : yf.p1age
  const inWindow = !broken
    && seppIsOn(I, ctx.p2on)
    && I.sepp72tAnnualAmount > 0
    && age >= I.sepp72tStartAge
    && age < Math.max(EARLY_WITHDRAWAL_AGE, I.sepp72tStartAge + 5)
  // A 72(t) SEPP series is a single-designated-account commitment (busting it carries
  // its own retroactive-penalty consequence) — sepp72tSourceKind names which pre-tax
  // account, owned by the person sepp72tPerson tags (Person 1 by default). Falls back to trad401k so old saved
  // data (no sourceKind stamped) keeps its original behavior.
  return { inWindow, owner, kind: resolveSeppSourceKind(I), age }
}

/** (Re)draws the year: its needs plus `settlement`, the charges (or, negative, the over-charge) the net draw was not sized
 *  for. The forced withdrawals' cash pays first and the draw order the rest; cash left over is reinvested in its owner's
 *  taxable account. A year that over-charged more than it needs hands the difference back: first against what no account
 *  could cover (those dollars were never paid), then to cash as far as cash paid it, then to the taxable account.
 *  Returns the gain harvested. */
function drawYear(
  s7: Pick<Step7Snapshot, 'afterForced' | 'p1Forced' | 'p2Forced' | 'need'>,
  st: Pick<ProjectionState, 'waterfall' | 'p1Bal' | 'p2Bal'>,
  settlement: number,
  harvest: number,
  survivorIsP2: boolean,
): number {
  const { afterForced, p1Forced, p2Forced, need } = s7
  st.p1Bal = { ...afterForced.p1 }
  st.p2Bal = { ...afterForced.p2 }
  outflowTally.unfunded = afterForced.unfunded
  outflowTally.cashDrawn = afterForced.cashDrawn
  const total = Math.max(0, need + settlement)
  const p1Used = Math.min(p1Forced, total)
  const p2Used = Math.min(p2Forced, total - p1Used)
  if (total > p1Used + p2Used) drawByContext(total - p1Used - p2Used, st.waterfall, st.p1Bal, st.p2Bal)
  const harvested = harvest > 0 ? harvestGain(st, harvest) : 0
  bankCash(st.p1Bal, p1Forced - p1Used)
  bankCash(st.p2Bal, p2Forced - p2Used)
  const over = -Math.min(0, need + settlement)
  if (over > 0) {
    const forgiven = Math.min(over, outflowTally.unfunded)
    outflowTally.unfunded -= forgiven
    const bal = survivorIsP2 ? st.p2Bal : st.p1Bal
    bankCash(bal, refundToCash(over - forgiven, bal))
  }
  return harvested
}

/** Invests cash in the taxable account, as basis. */
function bankCash(bal: AccountBalances, amount: number): void {
  if (amount > 0) bal.taxable = (bal.taxable ?? 0) + amount
}

/** Takes one person's required distributions out of their accounts (net of what already left them this year) without
 *  spending the cash. The IRA family's requirement can come from any member, in registry order; an employer plan's only
 *  from that plan. `total` and `byKind` are the requirement itself, whatever the accounts could cover. */
function forcePersonRmd(
  bal: AccountBalances, before: AccountBalances, requiredByKind: Partial<Record<AccountKind, number>>,
): { total: number; byKind: Partial<Record<AccountKind, number>>; forced: number } {
  let total = 0
  let forced = 0
  const byKind: Partial<Record<AccountKind, number>> = {}
  const take = (kind: AccountKind, amount: number): number => {
    const out = Math.min(bal[kind] ?? 0, Math.max(0, amount))
    if (out <= 0) return 0
    bal[kind] = (bal[kind] ?? 0) - out
    forced += out
    return out
  }
  for (const [family, members] of Object.entries(groupByRmdFamily(Object.keys(requiredByKind) as AccountKind[])) as [RmdFamily, AccountKind[]][]) {
    for (const k of members) {
      byKind[k] = requiredByKind[k] ?? 0
      total += byKind[k] ?? 0
    }
    if (isAggregatingRmdFamily(family)) {
      let short = members.reduce((s, k) => s + (requiredByKind[k] ?? 0) - drawnSince(before, bal, k), 0)
      for (const k of members) short -= take(k, short)
    } else {
      for (const k of members) take(k, (requiredByKind[k] ?? 0) - drawnSince(before, bal, k))
    }
  }
  return { total, byKind, forced }
}

/** Each RMD-applicable kind's requirement for one person this year. IRC §401(a)(9)(C)'s "still working" exception defers
 *  a current employer's plan only: it has no IRA equivalent and excludes a 5%-or-greater owner, so RMD_ALWAYS_REQUIRED_KINDS
 *  goes by age alone and trad401k/457b use retirement as the proxy for having left that employer. */
function requiredRmd(
  kinds: readonly AccountKind[], prevBal: AccountBalances, age: number, rmdAge: number, retired: boolean,
): Partial<Record<AccountKind, number>> {
  const divisor = age >= rmdAge ? rmdDivisor(age) : 0
  return {
    ...requiredRmdByKind(kinds.filter(k => RMD_ALWAYS_REQUIRED_KINDS.includes(k)), prevBal, divisor),
    ...requiredRmdByKind(kinds.filter(k => !RMD_ALWAYS_REQUIRED_KINDS.includes(k)), prevBal, retired ? divisor : 0),
  }
}

/**
 * Step 7 — the year's withdrawals before the taxes on them. The forced ones come out first, the 72(t) series and then the
 * required minimum distributions, and pay the year's needs whatever the draw order: a household spends its RMD before it
 * sells shares. drawYear then takes the rest of the year's needs (one-time life expenses, the retirement net draw) from the waterfall.
 */
function step7RetirementDraw(
  I: Pick<CalcInputs,
    'p1RothFirstContributionYear' | 'p2RothFirstContributionYear' |
    'sepp72tEnabled' | 'sepp72tPerson' | 'sepp72tAnnualAmount' | 'sepp72tStartAge' | 'sepp72tSourceKind'>,
  ctx: Pick<ProjectionContext, 'p2on' | 'p1RmdAge' | 'p2RmdAge' | 'rmdKinds'>,
  st: Pick<ProjectionState, 'waterfall' | 'p1Bal' | 'p2Bal' | 'seppBroken' | 'p1TradIraBasis' | 'p2TradIraBasis' | 'prevP1RmdBal' | 'prevP2RmdBal'>,
  acc: Pick<YearAccum, 'p1Rmd' | 'p2Rmd' | 'p1RmdByKindThisYear' | 'p2RmdByKindThisYear'>,
  yf: Pick<YearFrame, 'year' | 'p1age' | 'p2age' | 'p1ret' | 'p2ret' | 'inflation'>,
  rn: Pick<RetirementNeed, 'netDraw'>,
  sg: Pick<SpendingAndGap, 'expThisYear'>,
  beforeDraws: Step7Snapshot['beforeDraws'],
): Step7Snapshot {
  const { year, p1age, p2age } = yf
  const p1Step7StartBal: AccountBalances = { ...st.p1Bal }
  const p2Step7StartBal: AccountBalances = { ...st.p2Bal }
  // Form 8606 pro-rata fraction for this year's Traditional IRA distributions: one aggregate fraction from the balance
  // and basis at the top of the step (after Step 1's contribution and Step 2b's conversion), applied to every tradIra
  // dollar the year distributes.
  const basisFraction = (basis: number, before: number): number => (before > 0 ? Math.min(1, basis / before) : 0)
  const p1IraBasisFraction = basisFraction(st.p1TradIraBasis, p1Step7StartBal.tradIra ?? 0)
  const p2IraBasisFraction = basisFraction(st.p2TradIraBasis, p2Step7StartBal.tradIra ?? 0)

  let p1Forced = 0
  let p2Forced = 0
  let seppPenaltyFree = 0
  const sepp = seppScope(I, ctx, yf, st.seppBroken)
  if (sepp.inWindow) {
    // Under the fixed amortization/annuitization method (Rev. Rul. 2002-62; Notice 2022-6 — the only two methods this
    // build's calculator supports, EarlyWithdrawal.tsx) the payment is the identical nominal figure every year.
    // I.sepp72tAnnualAmount is in today's dollars as of the series' own start, so it is deflated for each year since then.
    const seppInflationFactor = Math.pow(1 + yf.inflation, -(sepp.age - I.sepp72tStartAge))
    const seppBal = sepp.owner === 'p2' ? st.p2Bal : st.p1Bal
    const avail = seppBal[sepp.kind] ?? 0
    const paid = Math.min(avail, I.sepp72tAnnualAmount * seppInflationFactor)
    seppBal[sepp.kind] = avail - paid
    if (sepp.owner === 'p2') p2Forced += paid
    else p1Forced += paid
    seppPenaltyFree = sepp.kind === 'tradIra' ? paid * (1 - (sepp.owner === 'p2' ? p2IraBasisFraction : p1IraBasisFraction)) : paid
  }

  const p1Rmd = forcePersonRmd(st.p1Bal, p1Step7StartBal, requiredRmd(ctx.rmdKinds, st.prevP1RmdBal, p1age, ctx.p1RmdAge, yf.p1ret))
  acc.p1Rmd = p1Rmd.total
  acc.p1RmdByKindThisYear = p1Rmd.byKind
  p1Forced += p1Rmd.forced
  const p2Rmd = forcePersonRmd(st.p2Bal, p2Step7StartBal, requiredRmd(ctx.rmdKinds, st.prevP2RmdBal, p2age, ctx.p2on ? ctx.p2RmdAge : Infinity, yf.p2ret))
  acc.p2Rmd = p2Rmd.total
  acc.p2RmdByKindThisYear = p2Rmd.byKind
  p2Forced += p2Rmd.forced

  return {
    p1Step7StartBal, p2Step7StartBal, beforeDraws,
    afterForced: { p1: { ...st.p1Bal }, p2: { ...st.p2Bal }, unfunded: outflowTally.unfunded, cashDrawn: outflowTally.cashDrawn },
    p1Forced, p2Forced,
    need: Math.max(0, sg.expThisYear) + Math.max(0, rn.netDraw),
    p1IraBasisFraction, p2IraBasisFraction,
    p1RothIraQualified: isRothIraQualified(p1age, I.p1RothFirstContributionYear || year, year),
    p2RothIraQualified: ctx.p2on && isRothIraQualified(p2age, I.p2RothFirstContributionYear || year, year),
    p1Roth401kBeforeDraw: p1Step7StartBal.roth401k ?? 0,
    p2Roth401kBeforeDraw: ctx.p2on ? (p2Step7StartBal.roth401k ?? 0) : 0,
    seppPenaltyFree,
    seppAccountStart: beforeDraws[sepp.owner][sepp.kind] ?? 0,
  }
}

/** What one person's withdrawals since Step 7 began come to under the ordering, basis and penalty rules. */
interface PersonDraws {
  readonly age: number
  readonly before: AccountBalances
  readonly after: AccountBalances
  readonly iraBasisFraction: number
  readonly hsaMedical: number
  readonly rothQualified: boolean
  readonly rothBasis: number
  readonly rothLedger: readonly RothConversionEntry[]
  readonly roth401kBasis: number
  readonly roth401kBefore: number
}

function personDraws(
  person: 'p1' | 'p2',
  I: Pick<CalcInputs, 'p1HSAQualifiedMedicalSpend' | 'p2HSAQualifiedMedicalSpend'>,
  st: Pick<ProjectionState,
    'p1Bal' | 'p2Bal' | 'p1RothContribBasis' | 'p2RothContribBasis' | 'p1RothConversionLedger' | 'p2RothConversionLedger' |
    'p1Roth401kContribBasis' | 'p2Roth401kContribBasis'>,
  yf: Pick<YearFrame, 'p1age' | 'p2age'>,
  s7: Step7Snapshot,
): PersonDraws {
  return {
    age: yf[`${person}age`],
    before: s7[`${person}Step7StartBal`],
    after: st[`${person}Bal`],
    iraBasisFraction: s7[`${person}IraBasisFraction`],
    hsaMedical: I[`${person}HSAQualifiedMedicalSpend`] || 0,
    rothQualified: s7[`${person}RothIraQualified`],
    rothBasis: st[`${person}RothContribBasis`],
    rothLedger: st[`${person}RothConversionLedger`],
    roth401kBasis: st[`${person}Roth401kContribBasis`],
    roth401kBefore: s7[`${person}Roth401kBeforeDraw`],
  }
}

/** The taxable part of what a person drew, by kind. A Form 8606 basis share, qualified-medical HSA spending, and Roth
 *  contributions and conversions are not income; `taxable` is left at 0 because only its realised gain is, and that is a
 *  household figure (realizedTaxableGain). */
function taxableDraws(d: PersonDraws, kinds: readonly AccountKind[], year: number): Partial<Record<AccountKind, number>> {
  const out = distributedTaxableByKind(kinds, d.before, d.after, { tradIra: d.iraBasisFraction })
  const drawn = (k: AccountKind): number => drawnSince(d.before, d.after, k)
  out.taxable = 0
  out.hsa = hsaWithdrawalSplit(drawn('hsa'), d.hsaMedical).nonMedical
  out.rothIra = drawn('rothIra') * (1 - rothIraFractions(d.rothQualified, drawn('rothIra'), d.rothBasis, d.rothLedger, year).taxFreeFraction)
  out.roth401k = withdrawFromRoth401k(drawn('roth401k'), d.roth401kBasis, d.roth401kBefore, d.rothQualified).earningsWithdrawn
  return out
}

/** The year's income once its withdrawals are in it. */
interface YearIncome {
  /** Gain every taxable sale of the year realised, the ones paying conversion tax or a down payment included. A reinvested
   *  deposit adds basis, so it never nets against it. */
  readonly gain: number
  /** Ordinary income the year's withdrawals added (pre-tax liquidity draws excluded: they were taxed where they were made). */
  readonly pretax: number
  readonly taxableSS: number
  readonly irmaaMagi: number
  readonly acaMagi: number
}

function measureIncome(
  I: CalcInputs,
  ctx: Pick<ProjectionContext, 'sameYearMagiKinds'>,
  st: ProjectionState,
  acc: Pick<YearAccum, 'liquidityMagiByKind'>,
  yf: YearFrame,
  rc: Pick<RothConversionSizing, 'ssBenefitTotal' | 'acaMagiExclConv' | 'rothConvAmt'>,
  tc: Pick<TradIraConversionSizing, 'tradIraConvTaxable'>,
  ma: Pick<MagiEstimate, 'ssOtherIncome'>,
  dh: Pick<DebtAndHome, 'taxableGain'>,
  s7: Step7Snapshot,
): YearIncome {
  const p1 = taxableDraws(personDraws('p1', I, st, yf, s7), ctx.sameYearMagiKinds, yf.year)
  const p2 = taxableDraws(personDraws('p2', I, st, yf, s7), ctx.sameYearMagiKinds, yf.year)
  const drawn: KindAmount[] = ctx.sameYearMagiKinds.map(kind => ({ kind, amount: (p1[kind] ?? 0) + (p2[kind] ?? 0) }))
  const pretax = drawn.reduce((s, k) => s + k.amount, 0)
  const gain = realizedTaxableGain(s7.beforeDraws.p1, s7.beforeDraws.p2, st.p1Bal, st.p2Bal)
  const routed = routeIncome([...drawn, { kind: 'taxable', amount: gain }, ...acc.liquidityMagiByKind])
  const other = ma.ssOtherIncome + routed.ssProvisional
  const taxableSS = calcTaxableSocialSecurity(rc.ssBenefitTotal, other, I.filingStatus || 'mfj', yf.unindexedThresholdFactor)
  return {
    gain, pretax, taxableSS,
    irmaaMagi: other + taxableSS,
    acaMagi: rc.acaMagiExclConv + rc.rothConvAmt + tc.tradIraConvTaxable + dh.taxableGain + routed.acaMagi,
  }
}

/**
 * The early-withdrawal penalty on everything drawn this year, the draws that pay taxes and the penalty itself included
 * (IRC §72(t)(1)). Each partner's own age governs their penalty. The 72(t) series is spared, and only the series.
 * - IRAs (Traditional, SEP, SIMPLE) share one pool of §72(t)(2) exceptions, taken in that order. The first-home exception
 *   is a lifetime allowance, consumed only in a year with a taxable early IRA distribution.
 * - SIMPLE: 25% in the account's first two years, 10% after. A blank first year falls back to year − 2 (the 10% rate);
 *   falling back to the current year would hold the 25% rate for ever.
 * - HSA (Pub. 969): 20% on the non-medical share before 65.
 * - Roth: the 59½ exception is separate from the qualified-distribution test, so this goes by age alone.
 */
function earlyPenalty(
  I: Pick<CalcInputs,
    'sepp72tEnabled' | 'sepp72tPerson' | 'sepp72tAnnualAmount' | 'sepp72tStartAge' | 'sepp72tSourceKind' |
    'p1IraFirstHomeBuyerAmt' | 'p2IraFirstHomeBuyerAmt' | 'p1IraHigherEdAmt' | 'p2IraHigherEdAmt' |
    'p1IraMedicalAmt' | 'p2IraMedicalAmt' | 'p1IraHealthInsUnemployedAmt' | 'p2IraHealthInsUnemployedAmt' |
    'p1SimpleFirstContribYear' | 'p2SimpleFirstContribYear' | 'p1HSAQualifiedMedicalSpend' | 'p2HSAQualifiedMedicalSpend' |
    'p1Rule55' | 'p2Rule55'>,
  ctx: Pick<ProjectionContext, 'p2on' | 'p1Ret' | 'p2Ret'>,
  st: ProjectionState,
  yf: YearFrame,
  s7: Step7Snapshot,
): { penalty: number; seppExcess: number; seppRecapture: number; p1HomeBuyer: number; p2HomeBuyer: number } {
  const { year } = yf
  const sepp = seppScope(I, ctx, yf, st.seppBroken)
  const used = { p1: 0, p2: 0 }
  let penalty = 0
  for (const person of ctx.p2on ? ['p1', 'p2'] as const : ['p1'] as const) {
    const d = personDraws(person, I, st, yf, s7)
    const drawn = (k: AccountKind): number => drawnSince(d.before, d.after, k)
    if (d.age < MEDICARE_ELIGIBLE_AGE) penalty += hsaWithdrawalSplit(drawn('hsa'), d.hsaMedical).nonMedical * HSA_EARLY_WITHDRAWAL_PENALTY
    if (d.age >= EARLY_WITHDRAWAL_AGE) continue
    const rule55 = I[`${person}Rule55`] === 1
    const shield = (k: AccountKind): number => (sepp.inWindow && sepp.owner === person && sepp.kind === k ? s7.seppPenaltyFree : 0)
    for (const kind of ['trad401k', 'solo401k'] as const) {
      if (!rule55Exempt(kind, rule55, ctx[`${person}Ret`])) penalty += Math.max(0, drawn(kind) - shield(kind)) * earlyWithdrawalPenaltyRate(kind)
    }
    const ira = [
      { kind: 'tradIra' as const, taxable: drawn('tradIra') * (1 - d.iraBasisFraction), rate: earlyWithdrawalPenaltyRate('tradIra') },
      { kind: 'sepIra' as const, taxable: drawn('sepIra'), rate: earlyWithdrawalPenaltyRate('sepIra') },
      { kind: 'simpleIra' as const, taxable: drawn('simpleIra'), rate: simpleIraPenaltyRate(year, I[`${person}SimpleFirstContribYear`] || (year - 2)) },
    ]
    const family = ira.reduce((s, k) => s + k.taxable, 0)
    if (family > 0) {
      used[person] = Math.min(Math.max(0, I[`${person}IraFirstHomeBuyerAmt`] || 0), st[`${person}HomeBuyerLifetimeRemaining`])
      let pool = iraEarlyWithdrawalExemptAmount(family, used[person], I[`${person}IraHigherEdAmt`] || 0, I[`${person}IraMedicalAmt`] || 0, I[`${person}IraHealthInsUnemployedAmt`] || 0)
      for (const { kind, taxable, rate } of ira) {
        const exempt = Math.min(taxable, pool)
        pool -= exempt
        penalty += Math.max(0, taxable - shield(kind) - exempt) * rate
      }
    }
    penalty += drawn('rothIra') * rothIraFractions(d.rothQualified, drawn('rothIra'), d.rothBasis, d.rothLedger, year).penaltyRate
    if (!rule55Exempt('roth401k', rule55, ctx[`${person}Ret`])) {
      penalty += withdrawFromRoth401k(drawn('roth401k'), d.roth401kBasis, d.roth401kBefore).earningsWithdrawn * earlyWithdrawalPenaltyRate('roth401k')
    }
  }
  // §72(t)(4): drawing beyond the series inside its window modifies it, and the 10% it spared on every payment so far (this
  // year's included) is due this year; interest for the deferral is not modelled. Death ends a series without breaking it,
  // and an account emptied by the method itself is not a modification (Rev. Rul. 2002-62), so neither triggers it.
  let seppExcess = 0
  let seppRecapture = 0
  if (sepp.inWindow) {
    const basis = sepp.kind === 'tradIra' ? s7[`${sepp.owner}IraBasisFraction`] : 0
    seppExcess = Math.max(0, (s7.seppAccountStart - (st[`${sepp.owner}Bal`][sepp.kind] ?? 0)) * (1 - basis) - s7.seppPenaltyFree)
    if (seppExcess > SEPP_BREAK_TOLERANCE && !yf[`${sepp.owner}Dead`]) {
      seppRecapture = (st.seppPaidPenaltyFree + s7.seppPenaltyFree) * earlyWithdrawalPenaltyRate(sepp.kind)
    }
  }
  return { penalty: penalty + seppRecapture, seppExcess, seppRecapture, p1HomeBuyer: used.p1, p2HomeBuyer: used.p2 }
}

/** The years 0% gain harvesting runs in: everyone retired, no bridge income. */
const harvestYear = (yf: Pick<YearFrame, 'bothRet'>, gi: Pick<GuaranteedIncome, 'bridgeAmt'>): boolean =>
  yf.bothRet && gi.bridgeAmt <= 0

/**
 * 0% gain harvesting: sell and rebuy taxable shares, realising `amount` of the household's unrealised gain
 * (each partner's share in proportion to their own gain). No cash moves; only the pooled gain falls, so basis rises by
 * the gain realised. Part of drawYear, so the harvest reaches every MAGI and tax. Returns the gain realised.
 */
function harvestGain(st: Pick<ProjectionState, 'p1Bal' | 'p2Bal'>, amount: number): number {
  const g1 = Math.max(0, st.p1Bal.taxableGain ?? 0)
  const g2 = Math.max(0, st.p2Bal.taxableGain ?? 0)
  const take = Math.min(amount, g1 + g2)
  if (take <= 0) return 0
  if (g1 > 0) st.p1Bal.taxableGain = g1 - take * g1 / (g1 + g2)
  if (g2 > 0) st.p2Bal.taxableGain = g2 - take * g2 / (g1 + g2)
  return take
}

/** The state side of a year: the federally taxable Social Security a state that exempts it leaves out, and the retirement
 *  income its exclusions read. Pay, bridge income, conversions, windfalls, NQDC and inherited-IRA income stay taxable: no state's exclusion was
 *  verified to cover them. */
function stateSettlementParts(
  ctx: Pick<ProjectionContext, 'stateTaxesSS' | 'stateSsCredit'>,
  yf: Pick<YearFrame, 'taxP1age' | 'taxP2age'>,
  taxableSS: number,
  ordinary: number,
  gi: Pick<GuaranteedIncome, 'nqdcIncome' | 'inheritedIraIncome' | 'bridgeTaxable'>,
  rc: Pick<RothConversionSizing, 'taxableWindfall' | 'rothConvAmt' | 'acaWages'>,
  tc: Pick<TradIraConversionSizing, 'tradIraConvTaxable'>,
): { ssExempt: number; retirement: StateRetirementIncome } {
  const ssExempt = ctx.stateTaxesSS ? 0 : taxableSS
  return {
    ssExempt,
    retirement: {
      income: Math.max(0, ordinary - ssExempt - rc.acaWages - gi.bridgeTaxable - rc.rothConvAmt - tc.tradIraConvTaxable - rc.taxableWindfall - gi.nqdcIncome - gi.inheritedIraIncome),
      ages: [yf.taxP1age, yf.taxP2age],
      socialSecurity: ctx.stateTaxesSS && ctx.stateSsCredit ? taxableSS : 0,
    },
  }
}

interface YearCharges {
  readonly ordinary: number
  readonly ss: number
  readonly ltcg: number
  readonly addlState: number
  /** Tax paid at a conversion beyond what the whole year came to: handed back. */
  readonly refund: number
  readonly niit: number
  readonly penalty: number
  readonly irmaa: number
  /** Marketplace premium at the settled MAGI less the one the net draw was sized on. */
  readonly acaDelta: number
  readonly seppExcess: number
  readonly seppRecapture: number
  readonly p1HomeBuyer: number
  readonly p2HomeBuyer: number
}

const chargeTotal = (c: YearCharges): number => c.ordinary + c.ss + c.ltcg + c.addlState + c.niit + c.penalty + c.irmaa + c.acaDelta - c.refund

/** Below this the year counts as settled; the bound on passes is only a stop, since each one shrinks the gap by about the marginal rate. */
const SETTLE_TOLERANCE = 0.01
const SETTLE_MAX_PASSES = 80
const SETTLE_RAISE_ONLY_AFTER = 40

/**
 * Step 7b — settle the year. Every tax, penalty and income-tested premium depends on the year's income; the withdrawals that
 * pay them are themselves income. So price them all on the year as drawn, redraw it with the difference, and measure again
 * until nothing moves.
 *
 * Income tax is the return's own: federal and state tax on the year's actual ordinary income, gains and dividends stacked on
 * it. The tax on pay alone was already taken out of take-home pay, so only the rest is charged here.
 *
 * More income normally means more to pay, so the passes move one way and stop. Just under 100% FPL outside an expansion state
 * more income makes the premium cheaper, which could cycle: late passes only raise what is charged.
 */
function step7bSettleYear(
  I: CalcInputs,
  fedI: CalcInputs,
  ctx: ProjectionContext,
  st: ProjectionState,
  acc: YearAccum,
  yf: YearFrame,
  gi: GuaranteedIncome,
  rc: RothConversionSizing,
  tc: TradIraConversionSizing,
  ma: MagiEstimate,
  dh: DebtAndHome,
  rn: RetirementNeed,
  s7: Step7Snapshot,
  /** Long-term gain to realise by 0% harvesting; 0 outside a harvestYear. */
  harvest: number,
): YearIncome {
  const status = fedI.filingStatus || 'mfj'
  const { unindexedThresholdFactor } = yf
  const stateSnapshotOn = !!stateSnapshotOf(I)
  const homeGain = acc.rowHomeSaleGain
  const q = gi.qualYield
  const o = gi.ordYield
  const liquidity = { addlState: acc.rowAddlStateTax, penalty: acc.rowEarlyPenalty }
  const onMarketplace = (ma.p1PreMedicareRetired || ma.p2PreMedicareRetired) && (I.benchmarkPremium || 0) > 0
  const acaScale = { benchmarkShare: acaBenchmarkShare(I, ma.p1PreMedicareRetired, ma.p2PreMedicareRetired), healthcareGrowth: yf.healthcareGrowth, capIndex: yf.capIndex }
  const premiumAt = (magi: number): number => (onMarketplace ? acaNetPremiumForMagi(magi, I, acaScale) : 0)
  const sizedPremium = premiumAt(rc.acaMagiExclConv + rc.rothConvAmt + tc.tradIraConvTaxable + dh.taxableGain)
  const federalOn = (ordinary: number, magi: number): number => calcFederalIncomeTaxWithQbi(ordinary, status, 1, fedI, rc.qbi, magi).tax
  const stateOn = (income: number, retirement?: StateRetirementIncome): number =>
    (stateSnapshotOn ? ctx.incrementalStateTax(0, income, retirement) : (I.stateTaxRate || 0) * income)
  const pay = rc.acaWages + (rn.bridgeIsPay ? gi.bridgeTaxable : 0)
  // Income tax on conversions was paid where they happened, and the tax on pay came out of the pay.
  const paidAtSource = rc.convTaxCost + tc.p1TradIraConvTaxCost + tc.p2TradIraConvTaxCost
    + (pay > 0 ? federalOn(pay, pay) + stateOn(pay) : 0)

  const incomeTax = (y: YearIncome): Pick<YearCharges, 'ordinary' | 'ss' | 'ltcg' | 'addlState' | 'refund'> => {
    const ordinary = Math.max(0, y.irmaaMagi - y.gain - homeGain - q - o)
    const { ssExempt, retirement } = stateSettlementParts(ctx, yf, y.taxableSS, ordinary, gi, rc, tc)
    const stateOrdinary = Math.max(0, ordinary - ssExempt)
    const ss = y.taxableSS * rn.ssRate
    const gains = y.gain + homeGain
    const stateBase = Math.max(0, ordinary + gains - ssExempt) + q + o
    let ltcg = calcLTCGTax(gains + q, ordinary + o, status, 1, fedI)
    const whole = federalOn(ordinary + o, y.irmaaMagi) + ltcg + stateOn(stateBase, retirement)
    let ssTax = ss
    let addlState = liquidity.addlState + ctx.incrementalStateTax(stateOrdinary, gains + q + o, retirement)
    // The columns name what each part of the income costs at its own rate; the ordinary column takes up the difference to
    // the whole, and when that is negative the others shrink in turn.
    let excess = paidAtSource + ltcg + ssTax + addlState - whole
    const ordinaryTax = Math.max(0, -excess)
    const take = (v: number): number => { const t = Math.min(Math.max(0, excess), v); excess -= t; return v - t }
    ltcg = take(ltcg)
    ssTax = take(ssTax)
    addlState = take(addlState)
    return { ordinary: ordinaryTax, ss: ssTax, ltcg, addlState, refund: Math.max(0, excess) }
  }

  const price = (y: YearIncome): YearCharges => {
    const early = earlyPenalty(I, ctx, st, yf, s7)
    return {
      ...incomeTax(y),
      niit: calcNIIT(y.gain + homeGain + q + o, y.irmaaMagi, status, unindexedThresholdFactor),
      penalty: liquidity.penalty + early.penalty,
      irmaa: ma.irmaaLookback || (!yf.p1ret && !yf.p2ret) ? ma.irmaaSurcharge : Math.min(calcIRMAASurcharge(y.irmaaMagi, ma.irmaaP1age, ma.irmaaP2age, I), ma.irmaaStrictCap),
      acaDelta: premiumAt(y.acaMagi) - sizedPremium,
      seppExcess: early.seppExcess, seppRecapture: early.seppRecapture,
      p1HomeBuyer: early.p1HomeBuyer, p2HomeBuyer: early.p2HomeBuyer,
    }
  }

  // Already funded: the conversions' state tax, the tax held back from a home sale or windfall, and what the net draw was sized to cover.
  const funded = acc.taxWithheld + liquidity.addlState + rn.incomeTaxFunded + ma.irmaaSurcharge
  // The subsidy cliff can leave two answers that both hold: a small draw that keeps the credit, or a larger one that pays
  // full price. Starting from no premium at all and working up finds the first.
  let settlement = -sizedPremium
  const pass = (): { income: YearIncome; charges: YearCharges; due: number } => {
    acc.rowGainHarvested = drawYear(s7, st, settlement, harvest, yf.p1Dead)
    const income = measureIncome(I, ctx, st, acc, yf, rc, tc, ma, dh, s7)
    const charges = price(income)
    return { income, charges, due: chargeTotal(charges) - funded - settlement }
  }
  let year = pass()
  for (let k = 1; k < SETTLE_MAX_PASSES && Math.abs(year.due) >= SETTLE_TOLERANCE; k++) {
    if (k > SETTLE_RAISE_ONLY_AFTER && year.due < 0) break
    settlement += year.due
    year = pass()
  }
  const { income, charges } = year
  // Drawn but not owed: only a year whose draw is what earns its premium credit ends this way, and it keeps the money.
  if (year.due <= -SETTLE_TOLERANCE) bankCash(yf.p1Dead ? st.p2Bal : st.p1Bal, -year.due)

  acc.rowOrdinaryTax = charges.ordinary
  acc.rowSsTaxCost = charges.ss
  acc.rowLtcgTax = charges.ltcg
  acc.rowAddlStateTax = charges.addlState
  acc.rowNiit = charges.niit
  acc.rowConvTaxCost = Math.max(0, rc.convTaxCost - charges.refund)
  acc.rowIraConvTaxCost = Math.max(0, tc.p1TradIraConvTaxCost + tc.p2TradIraConvTaxCost - Math.max(0, charges.refund - rc.convTaxCost))
  acc.rowEarlyPenalty = charges.penalty
  acc.rowIrmaaSurcharge = charges.irmaa
  acc.rowIrmaaMagi = income.irmaaMagi
  acc.rowAcaMagi = income.acaMagi
  acc.rowAcaCorrectionDelta = charges.acaDelta
  const p1Share = !ma.p2PreMedicareRetired ? 1 : !ma.p1PreMedicareRetired ? 0 : ma.p1hc + ma.p2hc > 0 ? ma.p1hc / (ma.p1hc + ma.p2hc) : 0.5
  acc.p1hc = ma.p1hc + charges.acaDelta * p1Share
  acc.p2hc = ma.p2hc + charges.acaDelta * (1 - p1Share)
  acc.rowTotalHC = acc.p1hc + acc.p2hc + acc.rowIrmaaSurcharge
  acc.rowSeppExcess = charges.seppExcess
  acc.rowSeppRecapture = charges.seppRecapture
  if (charges.seppRecapture > 0) st.seppBroken = true
  else st.seppPaidPenaltyFree += s7.seppPenaltyFree
  st.p1HomeBuyerLifetimeRemaining -= charges.p1HomeBuyer
  st.p2HomeBuyerLifetimeRemaining -= charges.p2HomeBuyer
  return income
}

/** Carries the year's withdrawals into the running tax basis: Form 8606 basis pro rata, and the Roth ordering re-run on
 *  the year's total. Runs after the year's last draw, so every dollar counts once. A qualified Roth owner's basis no
 *  longer affects any later year, so it is left alone. */
function step7cCarryBasis(
  I: CalcInputs,
  st: ProjectionState,
  yf: YearFrame,
  s7: Step7Snapshot,
): void {
  for (const person of ['p1', 'p2'] as const) {
    const d = personDraws(person, I, st, yf, s7)
    st[`${person}TradIraBasis`] = Math.max(0, st[`${person}TradIraBasis`] - drawnSince(d.before, d.after, 'tradIra') * d.iraBasisFraction)
    const roth = drawnSince(d.before, d.after, 'rothIra')
    if (!d.rothQualified && roth > 0) {
      const { remainingBasis, remainingLedger } = withdrawFromRothIra(roth, d.rothBasis, d.rothLedger, yf.year)
      st[`${person}RothContribBasis`] = remainingBasis
      st[`${person}RothConversionLedger`] = remainingLedger
    }
    st[`${person}Roth401kContribBasis`] = withdrawFromRoth401k(drawnSince(d.before, d.after, 'roth401k'), d.roth401kBasis, d.roth401kBefore).remainingContribBasis
  }
}

function step8Growth(
  st: Pick<ProjectionState, 'waterfall' | 'p1Bal' | 'p2Bal' | 'p1InheritedIraBalances' | 'p2InheritedIraBalances'>,
  gi: Pick<GuaranteedIncome, 'p1InheritedIraResults' | 'p2InheritedIraResults' | 'p1Yield' | 'p2Yield' | 'p1YieldBase' | 'p2YieldBase'>,
  rn: Pick<RetirementNeed, 'ret'>,
  yf: Pick<YearFrame, 'inflation'>,
): void {
  const { p1InheritedIraResults, p2InheritedIraResults } = gi
  const { ret } = rn
  // Taxable growth is gain. Cost basis is fixed in nominal dollars, so in this real-dollar model it shrinks by a year's
  // inflation, the inflation part of the nominal gain the IRS taxes (as the home-sale basis does).
  // Reinvested dividends and interest were taxed this year, so they add basis: the share still held after the year's
  // sales (the rest left with the shares sold), so basis never runs ahead of the balance.
  for (const [bal, yld, start] of [[st.p1Bal, gi.p1Yield, gi.p1YieldBase], [st.p2Bal, gi.p2Yield, gi.p2YieldBase]] as const) {
    if (bal.taxableGain === undefined) continue
    const t = bal.taxable ?? 0
    const kept = yld > 0 && start > 0 ? yld * Math.min(1, Math.max(0, t) / start) : 0
    const grown = Math.max(0, t * (1 + ret))
    bal.taxableGain = grown > 0 ? grown - (t - bal.taxableGain + kept) / (1 + yf.inflation) : 0
  }
  // Step 8 — growth on remaining balances (cash is flat in real terms — no growth)
  for (const kind of ALL_ACCOUNT_KINDS) {
    if (kind === 'cash') continue
    st.p1Bal[kind] = Math.max(0, (st.p1Bal[kind] ?? 0) * (1 + ret))
    st.p2Bal[kind] = Math.max(0, (st.p2Bal[kind] ?? 0) * (1 + ret))
  }

  // Inherited IRA balances — same subtract-then-compound order as every other balance
  // above: this year's distribution comes off the balance as it stood at the *start*
  // of this row (already grown through last year — the same prior-year-end basis this
  // year's distribution was itself computed from, above), then the remainder compounds
  // at the same real-return assumption every other balance in this projection uses.
  st.p1InheritedIraBalances = st.p1InheritedIraBalances.map((bal, idx) =>
    Math.max(0, bal - p1InheritedIraResults[idx].distribution) * (1 + ret))
  st.p2InheritedIraBalances = st.p2InheritedIraBalances.map((bal, idx) =>
    Math.max(0, bal - p2InheritedIraResults[idx].distribution) * (1 + ret))
}

function carryForward(
  ctx: Pick<ProjectionContext, 'rmdKinds'>,
  st: Pick<ProjectionState, 'waterfall' | 'p1Bal' | 'p2Bal' | 'prevP1RmdBal' | 'prevP2RmdBal' | 'prevP1RmdByKind' | 'prevP2RmdByKind'>,
  acc: Pick<YearAccum, 'p1RmdByKindThisYear' | 'p2RmdByKindThisYear'>,
): void {
  st.prevP1RmdBal = snapshotRmdBal(st.p1Bal, ctx.rmdKinds)
  st.prevP2RmdBal = snapshotRmdBal(st.p2Bal, ctx.rmdKinds)
  st.prevP1RmdByKind = acc.p1RmdByKindThisYear
  st.prevP2RmdByKind = acc.p2RmdByKindThisYear
}

/** Whether this row draws MAGI-free money first (acaTaxFreeFirst): only in a year someone is
 *  on a marketplace plan with a benchmark premium on file, and only while the income already
 *  fixed for the year (wages, SS, bridge, conversions) sits under the 400% FPL cliff — over
 *  it there is no credit left to protect, so the ordinary order stands. Outside a Medicaid-
 *  expansion state MAGI under 100% FPL is the coverage gap (full price, no credit), so
 *  drawing nothing taxable would backfire there; the ordinary order stands too. */
function acaTaxFreeFirstApplies(
  I: CalcInputs,
  rc: Pick<RothConversionSizing, 'acaMagiExclConv' | 'rothConvAmt' | 'acaApplies'>,
  tc: Pick<TradIraConversionSizing, 'tradIraConvTaxable'>,
  homeSaleGain: number,
): boolean {
  if (!I.acaTaxFreeFirst || !rc.acaApplies || (I.benchmarkPremium || 0) <= 0) return false
  const preDrawMagi = rc.acaMagiExclConv + rc.rothConvAmt + tc.tradIraConvTaxable + homeSaleGain
  const fpl = calcFPL(I)
  if (preDrawMagi >= fpl * (ACA_FPL_CLIFF / 100)) return false
  return !!I.acaStateExpanded || preDrawMagi >= fpl
}

type AcaRowFigures = Pick<ProjectionRow,
  'acaApplies' | 'p1OnAca' | 'p2OnAca' | 'acaWages' | 'acaMagi' | 'acaFplPct' | 'acaCapPct' | 'acaSubsidy' | 'acaNetPremium'>

/** The row's final ACA picture — MAGI once the year is settled, and the premium
 *  schedule applied to it. Zeroed in a year nobody is on a marketplace plan; the premium
 *  fields also need a benchmark premium on file. Premium figures carry the same healthcare
 *  growth as the row's p1hc/p2hc so they read against the Healthcare column. */
function acaRowFigures(
  I: CalcInputs,
  rc: Pick<RothConversionSizing, 'acaWages' | 'acaApplies'>,
  ma: Pick<MagiEstimate, 'p1PreMedicareRetired' | 'p2PreMedicareRetired'>,
  magi: number,
  healthcareGrowth: number,
  capIndex: number,
): AcaRowFigures {
  if (!rc.acaApplies) return { acaApplies: false, p1OnAca: false, p2OnAca: false, acaWages: 0, acaMagi: 0, acaFplPct: 0, acaCapPct: 0, acaSubsidy: 0, acaNetPremium: 0 }
  const fpl = calcFPL(I)
  const fplPct = fpl > 0 ? magi / fpl : 0
  const eligible = acaSubsidyEligible(fplPct) && !medicaidEligibleAt(magi, I)
  const capPct = eligible ? acaContribCapPct(form8962FplPct(fplPct), I.acaCapPcts) * capIndex : 0
  const share = acaBenchmarkShare(I, ma.p1PreMedicareRetired, ma.p2PreMedicareRetired)
  const benchmark = (I.benchmarkPremium || 0) * share * healthcareGrowth
  const priced = benchmark > 0
  return {
    acaApplies: true,
    p1OnAca: ma.p1PreMedicareRetired,
    p2OnAca: ma.p2PreMedicareRetired,
    acaWages: r2(rc.acaWages),
    acaMagi: r2(magi),
    acaFplPct: fplPct,
    acaCapPct: capPct,
    acaSubsidy: priced && eligible ? r2(Math.max(0, benchmark - magi * capPct)) : 0,
    acaNetPremium: priced ? r2(acaNetPremiumForMagi(magi, I, { benchmarkShare: share, healthcareGrowth, capIndex })) : 0,
  }
}

function buildRow(
  I: CalcInputs,
  st: Pick<ProjectionState, 'waterfall' | 'p1Bal' | 'p2Bal' | 'p1sal' | 'p2sal' | 'p1InheritedIraBalances' | 'p2InheritedIraBalances' | 'p1debt' | 'p2debt' | 'v1debt' | 'v2debt'>,
  acc: Pick<YearAccum,
    | 'p1hc' | 'p2hc' | 'rowTotalHC' | 'p1TradIraConversionsThisYear' | 'p2TradIraConversionsThisYear' | 'p1Rmd' | 'p2Rmd'
    | 'rowLtcgTax' | 'rowOrdinaryTax' | 'rowSsTaxCost' | 'rowConvTaxCost' | 'rowIraConvTaxCost' | 'rowNiit' | 'rowHomeSaleProceeds' | 'rowDownPaymentCash' | 'rowMcFlow' | 'rowUnfunded' | 'rowSeppExcess' | 'rowSeppRecapture' | 'rowGainHarvested' | 'rowIrmaaSurcharge' | 'rowIrmaaMagi' | 'rowEarlyPenalty'
    | 'rowAcaCorrectionDelta' | 'rowAcaMagi' | 'rowAddlStateTax'>,
  yf: Pick<YearFrame, 'year' | 'p1age' | 'p2age' | 'p1ret' | 'p2ret' | 'p1Dead' | 'p2Dead' | 'bothRet' | 'healthcareGrowth' | 'capIndex' | 'phase'>,
  gi: Pick<GuaranteedIncome,
    | 'p1ss' | 'p2ss' | 'p1ssWithheld' | 'p2ssWithheld' | 'p1TestEarnings' | 'p2TestEarnings' | 'phaseSuffix' | 'pensionIncome' | 'pensionLabels' | 'nqdcIncome' | 'nqdcLabels'
    | 'p1InheritedIraDist' | 'p2InheritedIraDist' | 'inheritedIraIncome' | 'inheritedIraLabels' | 'bridgeAmt' | 'qualYield' | 'ordYield'>,
  ei: Pick<EarnedIncome, 'p1InBreak' | 'p2InBreak' | 'p1RSUAmt' | 'p2RSUAmt' | 'p1bonusAmt' | 'p2bonusAmt'>,
  cs: Pick<ContributionSizing, 'p1MegaBackdoor' | 'p2MegaBackdoor'>,
  rc: Pick<RothConversionSizing, 'windfallAmt' | 'windfallLabels' | 'rothConvAmt' | 'convStateTax' | 'acaWages' | 'acaApplies'>,
  ma: Pick<MagiEstimate, 'p1PreMedicareRetired' | 'p2PreMedicareRetired'>,
  dh: Pick<DebtAndHome, 'p1debtPmt' | 'p2debtPmt' | 'v1debtPmt' | 'v2debtPmt' | 'homeEquity' | 'annualHousingCost'>,
  sg: Pick<SpendingAndGap,
    | 'expThisYear' | 'expLabels' | 'ltcCostThisYear' | 'ltcLabels' | 'effectiveSpend' | 'spendPhaseLabel'
    | 'availableForRoth' | 'rothDemand' | 'savingsGap'>,
  rn: Pick<RetirementNeed, 'grossNeed' | 'netDraw' | 'retTaxRate'>,
  iraConvTaxable: number,
): ProjectionRow {
  const { year, p1age, p2age, p1ret, p2ret, bothRet, healthcareGrowth, capIndex } = yf
  let { phase } = yf
  const {
    p1ss, p2ss, p1ssWithheld, p2ssWithheld, p1TestEarnings, p2TestEarnings, phaseSuffix,
    pensionIncome, pensionLabels,
    nqdcIncome, nqdcLabels,
    p1InheritedIraDist, p2InheritedIraDist,
    inheritedIraIncome, inheritedIraLabels,
    bridgeAmt,
  } = gi
  phase += phaseSuffix
  const { p1InBreak, p2InBreak, p1RSUAmt, p2RSUAmt, p1bonusAmt, p2bonusAmt } = ei
  const { p1MegaBackdoor, p2MegaBackdoor } = cs
  const {
    windfallAmt, windfallLabels,
    rothConvAmt, convStateTax,
  } = rc
  const {
    p1debtPmt, p2debtPmt, v1debtPmt, v2debtPmt,
    homeEquity, annualHousingCost,
  } = dh
  const {
    expThisYear, expLabels, ltcCostThisYear, ltcLabels, effectiveSpend, spendPhaseLabel,
    availableForRoth, rothDemand, savingsGap,
  } = sg
  const { grossNeed, netDraw, retTaxRate } = rn
  const p1total  = totalOf(st.p1Bal)
  const p2total  = totalOf(st.p2Bal)
  const combined = p1total + p2total

  // Age-adjusted HC cost so pctFunded reflects Medicare eligibility per row, with the same
  // growth applied to the actual draw above so this year's displayed FIRE target is not
  // quietly understated relative to what the plan will really need.
  const fnThisYear = fireTargetForYear(I, p1age, p2age, healthcareGrowth)
  const pctFunded = rRatio(fnThisYear > 0 ? combined / fnThisYear : 0)

  return {
    year, p1age, p2age, phase,
    p1Salary: r2(st.p1sal), p2Salary: r2(st.p2sal),
    p1k401: r2(st.p1Bal.trad401k ?? 0),
    p1TradIra: r2(st.p1Bal.tradIra ?? 0),
    p1Roth: r2((st.p1Bal.rothIra ?? 0) + (st.p1Bal.roth401k ?? 0)),
    p1Taxable: r2(st.p1Bal.taxable ?? 0),
    p1HSA: r2(st.p1Bal.hsa ?? 0),
    p1Cash: r2(st.p1Bal.cash ?? 0),
    p1457b: r2(st.p1Bal['457b'] ?? 0),
    p1Solo401k: r2(st.p1Bal.solo401k ?? 0),
    p1SepIra: r2(st.p1Bal.sepIra ?? 0),
    p1SimpleIra: r2(st.p1Bal.simpleIra ?? 0),
    p2k401: r2(st.p2Bal.trad401k ?? 0),
    p2TradIra: r2(st.p2Bal.tradIra ?? 0),
    p2Roth: r2((st.p2Bal.rothIra ?? 0) + (st.p2Bal.roth401k ?? 0)),
    p2Taxable: r2(st.p2Bal.taxable ?? 0),
    p2HSA: r2(st.p2Bal.hsa ?? 0),
    p2Cash: r2(st.p2Bal.cash ?? 0),
    p2457b: r2(st.p2Bal['457b'] ?? 0),
    p2Solo401k: r2(st.p2Bal.solo401k ?? 0),
    p2SepIra: r2(st.p2Bal.sepIra ?? 0),
    p2SimpleIra: r2(st.p2Bal.simpleIra ?? 0),
    p1Total: r2(p1total), p2Total: r2(p2total), combined: r2(combined), ...(acc.rowHomeSaleProceeds > 0 ? { homeSaleProceeds: r2(acc.rowHomeSaleProceeds) } : {}), ...(acc.rowDownPaymentCash > 0 ? { downPaymentCash: r2(acc.rowDownPaymentCash) } : {}), mcFlow: r2(acc.rowMcFlow), unfunded: r2(acc.rowUnfunded), seppExcess: r2(acc.rowSeppExcess), ...(acc.rowSeppRecapture > 0 ? { seppRecapture: r2(acc.rowSeppRecapture) } : {}),
    fireTarget: r2(fnThisYear), pctFunded,
    netDraw: r2(netDraw), grossNeed: r2(grossNeed),
    p1ss: r2(p1ss), p2ss: r2(p2ss),
    p1ssWithheld: r2(p1ssWithheld), p2ssWithheld: r2(p2ssWithheld),
    p1TestEarnings: r2(p1TestEarnings), p2TestEarnings: r2(p2TestEarnings),
    pensionIncome: r2(pensionIncome), pensionLabels,
    nqdcIncome: r2(nqdcIncome), nqdcLabels,
    inheritedIraIncome: r2(inheritedIraIncome), inheritedIraLabels,
    p1InheritedIraDist: r2(p1InheritedIraDist), p2InheritedIraDist: r2(p2InheritedIraDist),
    p1InheritedIraBalance: r2(st.p1InheritedIraBalances.reduce((s, b) => s + b, 0)),
    p2InheritedIraBalance: r2(st.p2InheritedIraBalances.reduce((s, b) => s + b, 0)),
    p1hc: r2(acc.p1hc), p2hc: r2(acc.p2hc), totalHC: r2(acc.rowTotalHC),
    rothConvAmt: r2(rothConvAmt), convTaxCost: r2(acc.rowConvTaxCost),
    ...(iraConvTaxable > 0 ? { iraConvTaxable: r2(iraConvTaxable), iraConvTaxCost: r2(acc.rowIraConvTaxCost) } : {}),
    p1TradIraConversions: acc.p1TradIraConversionsThisYear, p2TradIraConversions: acc.p2TradIraConversionsThisYear,
    p1ret, p2ret, bothRet, p1InBreak, p2InBreak,
    p1debt: r2(st.p1debt), p2debt: r2(st.p2debt), totalDebt: r2(st.p1debt + st.p2debt),
    p1debtPmt: r2(p1debtPmt), p2debtPmt: r2(p2debtPmt),
    totalDebtPmt: r2(p1debtPmt + p2debtPmt),
    v1debt: r2(st.v1debt), v2debt: r2(st.v2debt), totalVehicleDebt: r2(st.v1debt + st.v2debt),
    v1debtPmt: r2(v1debtPmt), v2debtPmt: r2(v2debtPmt),
    totalVehiclePmt: r2(v1debtPmt + v2debtPmt),
    expThisYear: r2(expThisYear), expLabels,
    windfallAmt: r2(windfallAmt), windfallLabels,
    ltcCost: r2(ltcCostThisYear), ltcLabels,
    homeEquity: r2(homeEquity), annualHousingCost: r2(annualHousingCost),
    bridgeAmt: r2(bridgeAmt),
    p1bonusAmt: r2(p1bonusAmt), p2bonusAmt: r2(p2bonusAmt),
    p1RSUAmt: r2(p1RSUAmt), p2RSUAmt: r2(p2RSUAmt),
    p1MegaBackdoorAmt: r2(p1MegaBackdoor), p2MegaBackdoorAmt: r2(p2MegaBackdoor),
    effectiveSpend: r2(effectiveSpend), spendPhaseLabel,
    availableForRoth: r2(availableForRoth), rothDemand: r2(rothDemand), savingsGap: r2(savingsGap),
    p1Rmd: r2(acc.p1Rmd), p2Rmd: r2(acc.p2Rmd), totalRmd: r2(acc.p1Rmd + acc.p2Rmd), retTaxRate: rRatio(retTaxRate),
    ltcgTax: r2(acc.rowLtcgTax), ordinaryTax: r2(acc.rowOrdinaryTax), ssTax: r2(acc.rowSsTaxCost), niit: r2(acc.rowNiit),
    irmaaSurcharge: r2(acc.rowIrmaaSurcharge), irmaaMagi: r2(acc.rowIrmaaMagi), earlyWithdrawalPenalty: r2(acc.rowEarlyPenalty),
    acaCorrectionDelta: r2(acc.rowAcaCorrectionDelta),
    ...acaRowFigures(I, rc, ma, acc.rowAcaMagi, healthcareGrowth, capIndex),
    acaTaxFreeFirst: st.waterfall === 'retirementWaterfallAca' || st.waterfall === 'retirementWaterfallAcaTaxable',
    addlStateTax: r2(acc.rowAddlStateTax), convStateTax: r2(convStateTax),
    ...(yf.p1Dead ? { deceased: 'p1' as const } : yf.p2Dead ? { deceased: 'p2' as const } : {}),
    ...(taxableYieldOn(I) ? { qualifiedDividends: r2(gi.qualYield), ordinaryYield: r2(gi.ordYield) } : {}),
    ...(gainHarvestOn(I) ? { gainHarvested: r2(acc.rowGainHarvested) } : {}),
  }
}

/** The first row at which each partner is dead: the year after reaching their own life expectancy.
 *  Only a married-filing-jointly couple is modelled, and only when the two differ; otherwise both are
 *  Infinity and the projection keeps treating the household as two people to the end. */
function deathIndexes(I: CalcInputs): { p1Idx: number; p2Idx: number } {
  const never = { p1Idx: Infinity, p2Idx: Infinity }
  if (I.p2Enabled === 0 || usesSingleThresholds(I.filingStatus || 'mfj')) return never
  const idx = (life: number | undefined, age: number | undefined): number =>
    Math.max(1, clampAge(life || 90, 90) - clampAge(age || 30, 30) + 1)
  const p1Idx = idx(I.p1LifeExp, I.p1Age)
  const p2Idx = idx(I.p2LifeExp, I.p2Age)
  return p1Idx === p2Idx ? never : { p1Idx, p2Idx }
}

/** The household's inputs and context once one partner has died: a single filer, one fewer in the
 *  ACA household, and (when P2 is the one who died) the same shape as a plan with P2 switched off. */
function survivorViews(I: CalcInputs, ctx: ProjectionContext, p2Gone: boolean) {
  const stateSnap = stateSnapshotOf(I)
  const inputs: CalcInputs = {
    ...I,
    filingStatus: 'single',
    p2Enabled: p2Gone ? 0 : I.p2Enabled,
    acaHouseholdSize: Math.max(1, acaHouseholdSizeOf(I) - 1),
    benchmarkPremium: p2Gone ? (I.benchmarkPremium || 0) * acaBenchmarkShare(I, true, false) : I.benchmarkPremium,
  }
  const context: ProjectionContext = {
    ...ctx,
    p2on: ctx.p2on && !p2Gone,
    iraDedBand: iraDeductionBand('single', I),
    incrementalStateTax: (base: number, add: number, retirement?: StateRetirementIncome): number => stateSnap
      ? calcStateIncomeTax(base + add, 'single', stateSnap.figures, I, retirement) - calcStateIncomeTax(base, 'single', stateSnap.figures, I, retirement)
      : 0,
  }
  return { inputs, context }
}

/** The spousal rollover at a death: the deceased's accounts, basis records and inherited IRAs pass to the survivor. */
function inheritFromSpouse(ctx: Pick<ProjectionContext, 'p1InheritedIraEntries' | 'p2InheritedIraEntries'>, st: ProjectionState, from: 'p1' | 'p2'): void {
  const p1 = from === 'p1'
  const gone = p1 ? st.p1Bal : st.p2Bal
  const heir = p1 ? st.p2Bal : st.p1Bal
  const entries = p1 ? ctx.p1InheritedIraEntries : ctx.p2InheritedIraEntries
  const entryBalances = p1 ? st.p1InheritedIraBalances : st.p2InheritedIraBalances
  for (const kind of ALL_ACCOUNT_KINDS) {
    heir[kind] = (heir[kind] ?? 0) + (gone[kind] ?? 0)
    gone[kind] = 0
  }
  // IRC §1014 and §2040(b): the couple's taxable money is one joint pool, and half of it (the deceased's share) takes a
  // market-value basis, so half of the pooled unrealised gain disappears. Halving the pool keeps the result independent of
  // which partner's balance the draw order happened to empty first.
  if (gone.taxableGain !== undefined || heir.taxableGain !== undefined) {
    heir.taxableGain = ((gone.taxableGain ?? 0) + (heir.taxableGain ?? 0)) / 2
    gone.taxableGain = 0
  }
  entries.forEach((entry, idx) => {
    const kind: AccountKind = entry.sourceType === 'roth' ? 'rothIra' : 'tradIra'
    heir[kind] = (heir[kind] ?? 0) + (entryBalances[idx] ?? 0)
  })
  const goneRmd = p1 ? st.prevP1RmdBal : st.prevP2RmdBal
  const heirRmd = p1 ? st.prevP2RmdBal : st.prevP1RmdBal
  for (const kind of Object.keys(goneRmd) as AccountKind[]) heirRmd[kind] = (heirRmd[kind] ?? 0) + (goneRmd[kind] ?? 0)
  if (p1) {
    st.p2TradIraBasis += st.p1TradIraBasis; st.p1TradIraBasis = 0
    st.p2RothContribBasis += st.p1RothContribBasis; st.p1RothContribBasis = 0
    st.p2Roth401kContribBasis += st.p1Roth401kContribBasis; st.p1Roth401kContribBasis = 0
    st.p2RothConversionLedger = [...st.p2RothConversionLedger, ...st.p1RothConversionLedger]; st.p1RothConversionLedger = []
    st.p1InheritedIraBalances = st.p1InheritedIraBalances.map(() => 0)
    st.prevP1RmdBal = {}; st.prevP1RmdByKind = {}
    st.p1sal = 0
  } else {
    st.p1TradIraBasis += st.p2TradIraBasis; st.p2TradIraBasis = 0
    st.p1RothContribBasis += st.p2RothContribBasis; st.p2RothContribBasis = 0
    st.p1Roth401kContribBasis += st.p2Roth401kContribBasis; st.p2Roth401kContribBasis = 0
    st.p1RothConversionLedger = [...st.p1RothConversionLedger, ...st.p2RothConversionLedger]; st.p2RothConversionLedger = []
    st.p2InheritedIraBalances = st.p2InheritedIraBalances.map(() => 0)
    st.prevP2RmdBal = {}; st.prevP2RmdByKind = {}
    st.p2sal = 0
  }
}

/** The draw order this row uses, once its pre-draw MAGI (conversions included) is known. */
function yearWaterfall(
  Iy: CalcInputs,
  cy: Pick<ProjectionContext, 'p2on'>,
  yf: Pick<YearFrame, 'p1ret' | 'p2ret' | 'p1age' | 'p2age' | 'p1Dead'>,
  rc: Pick<RothConversionSizing, 'acaMagiExclConv' | 'rothConvAmt' | 'acaApplies'>,
  tc: Pick<TradIraConversionSizing, 'tradIraConvTaxable'>,
  homeSaleGain: number,
): DrawContext {
  const enrolled = marketplaceEnrollment(Iy, cy.p2on, yf.p1ret, yf.p2ret, yf.p1age, yf.p2age, yf.p1Dead)
  const onPartnerPlan = (yf.p1ret && yf.p1age < MEDICARE_ELIGIBLE_AGE && !enrolled.p1)
    || (cy.p2on && yf.p2ret && yf.p2age < MEDICARE_ELIGIBLE_AGE && !enrolled.p2)
  return acaTaxFreeFirstApplies(Iy, rc, tc, homeSaleGain)
    ? (Iy.acaTaxFreeFirst === 2 ? 'retirementWaterfallAcaTaxable' : 'retirementWaterfallAca')
    : Iy.coveredYearsRothFirst === 1 && onPartnerPlan ? 'retirementWaterfallAca' : Iy.retirementPretaxFirst === 1 ? 'retirementWaterfallPretaxFirst' : 'retirementWaterfall'
}

/** The year from its Roth conversion on, through its settlement: everything the conversion's size feeds. Mutates `st`, so
 *  sizeConversionAgainstYear runs it on a copy to measure a trial conversion, optionally in a given draw order. */
function simulateYear(
  I: CalcInputs, Iy: CalcInputs, fedI: CalcInputs, cy: ProjectionContext, st: ProjectionState, yf: YearFrame, i: number,
  gi: GuaranteedIncome, ei: EarnedIncome, cs: ContributionSizing, taxParts: TaxRateParts, rc: RothConversionSizing,
  balanceAtYearStart: number, waterfall?: DrawContext,
  /** Long-term gain to realise by 0% harvesting this year (sized by sizeHarvestAgainstYear); 0 outside a harvestYear. */
  harvest = 0,
) {
  const taxRate = taxParts.total
  const tc = tradIraConversionSizing(fedI, cy, st, yf, cs, rc)

  // Medicare prices year Y's IRMAA from year Y-2's MAGI (42 USC 1395r(i)(4)(B)(i)). Year 0 is
  // today's snapshot and takes no withdrawals, so its MAGI is not a usable source and years 0-2
  // use their own. With the SSA-44 appeal assumed, the retirement year and the year after also
  // use their own: the two years whose lookback year still holds working income.
  if (st.irmaaRetireIdx === null && yf.bothRet) st.irmaaRetireIdx = i
  if (st.irmaaDeathIdx === null && (yf.p1Dead || yf.p2Dead)) st.irmaaDeathIdx = i
  const ssa44Window = I.irmaaLifeChangeAppeal !== 0
    && ((st.irmaaRetireIdx !== null && i < st.irmaaRetireIdx + 2) || (st.irmaaDeathIdx !== null && i < st.irmaaDeathIdx + 2))
  const useLookback = i >= 3 && !ssa44Window
  const lookbackMagi = useLookback ? st.irmaaMagiHistory[i - 2] : null
  const lookbackSingle = useLookback ? st.irmaaSingleHistory[i - 2] : null
  const strictAlt = ssa44Window && i >= 3 ? { magi: st.irmaaMagiHistory[i - 2], single: st.irmaaSingleHistory[i - 2] } : null
  const dh = debtAndHome(Iy, cy, st, yf, i)
  const ma = magiEstimate(Iy, cy, yf, rc, tc, lookbackMagi, lookbackSingle, strictAlt, dh.taxableGain)

  st.waterfall = waterfall ?? yearWaterfall(Iy, cy, yf, rc, tc, dh.taxableGain)

  const sg = spendingAndGap(Iy, cy, st, yf, taxRate, ei, cs, dh)

  const rn = retirementNeed(Iy, cy, st, yf, gi, cs, taxParts, ma, dh, sg, ei)

  const acc: YearAccum = {
    p1Rmd: 0, p2Rmd: 0,
    p1RmdByKindThisYear: {},
    p2RmdByKindThisYear: {},
    rowLtcgTax: 0, rowOrdinaryTax: 0, rowEarlyPenalty: 0, rowNiit: 0, rowHomeSaleGain: 0, taxWithheld: 0, rowHomeSaleProceeds: 0, rowDownPaymentCash: 0, rowMcFlow: 0, rowUnfunded: 0, rowSeppExcess: 0, rowSeppRecapture: 0, rowGainHarvested: 0,
    // Populated by measureLiquidityDraw at Steps 2/2b/3: income step7bSettleYear counts with the year's own draws.
    liquidityMagiByKind: [],
    p1TradIraConversionsThisYear: [],
    p2TradIraConversionsThisYear: [],
    // Row-output figures for ssTax/irmaaSurcharge/totalHC — start equal to the provisional
    // values netDraw was already sized against, replaced by step7bSettleYear once the year's
    // withdrawals are known. netDraw itself is not resized: the difference is a settlement draw.
    rowSsTaxCost: rn.ssTaxCost,
    rowConvTaxCost: rc.convTaxCost,
    rowIraConvTaxCost: tc.p1TradIraConvTaxCost + tc.p2TradIraConvTaxCost,
    // The ladder share is counted here, not at its draw, so it mirrors convTaxCost (which the
    // row also reports on a row where the draw doesn't run) and convStateTax <= addlStateTax.
    rowAddlStateTax: rc.convStateTax,
    rowIrmaaSurcharge: ma.irmaaSurcharge,
    rowIrmaaMagi: ma.irmaaMagi,
    rowTotalHC: ma.totalHC,
    rowAcaCorrectionDelta: 0,
    rowAcaMagi: rc.acaMagiExclConv + rc.rothConvAmt + tc.tradIraConvTaxable + dh.taxableGain,
    p1hc: ma.p1hc, p2hc: ma.p2hc,
  }

  let realizedGain = 0
  if (i > 0) {
    outflowTally.unfunded = 0
    outflowTally.cashDrawn = 0
    step1Contributions(st, taxRate, ei, cs)

    step1bBankUnusedIncome(st, yf, gi, rn)

    // Before the first step that can draw from a pre-tax account (conversions, their tax, a down payment): the reference
    // for everything the 72(t) series' account pays out this year beyond the series.
    const beforeDraws = { p1: { ...st.p1Bal }, p2: { ...st.p2Bal } }

    const convLiquidityBasisDelta = step2RothConversion(Iy, st, acc, yf, rc)

    step2bTradIraConversion(Iy, st, acc, yf, tc, convLiquidityBasisDelta)

    step3DownPayment(Iy, st, acc, yf, dh)

    step4HomeSale(fedI, cy, st, acc, yf, dh, rn)

    step5Windfalls(st, acc, rc, rn, yf)

    const s7 = step7RetirementDraw(fedI, cy, st, acc, yf, rn, sg, beforeDraws)

    realizedGain = step7bSettleYear(Iy, fedI, cy, st, acc, yf, gi, rc, tc, ma, dh, rn, s7, harvest).gain

    step7cCarryBasis(Iy, st, yf, s7)

    acc.rowMcFlow = totalOf(st.p1Bal) + totalOf(st.p2Bal) - balanceAtYearStart - outflowTally.unfunded
    acc.rowUnfunded = outflowTally.unfunded
  }

  return { tc, ma, dh, sg, rn, acc, realizedGain, waterfall: st.waterfall }
}

/**
 * The MAGI a fill-to-target year may not pass when `rothConvertIrmaaCap` is on: the first IRMAA tier for the year's filing
 * status. Medicare prices a year's surcharge from the MAGI two years earlier, so the cap matters only while someone alive
 * will be 65 or older by then; before that a conversion cannot raise anyone's premium. Infinity means no cap.
 */
function irmaaConversionLimit(Iy: CalcInputs, yf: Pick<YearFrame, 'p1age' | 'p2age' | 'p1Dead' | 'p2Dead'>, p2on: boolean): number {
  if (Iy.rothConvertIrmaaCap !== 1) return Infinity
  const ages = [yf.p1Dead ? null : yf.p1age, p2on && !yf.p2Dead ? yf.p2age : null].filter((a): a is number => a !== null)
  if (ages.length === 0 || Math.max(...ages) + 2 < MEDICARE_ELIGIBLE_AGE) return Infinity
  const tiers = usesSingleThresholds(Iy.filingStatus || 'mfj') ? Iy.irmaaSingleThresholds : Iy.irmaaMFJThresholds
  return tiers[0] ?? Infinity
}

/** How far under the fill target or the ACA cliff a gain harvest may land before its search stops. */
const FILL_TOLERANCE = 50
const FILL_MAX_TRIALS = 8
/** The conversion's own search. The slack is what a tiny input change can move a conversion by, so it is a dollar; the trial
 *  cap is a backstop that must not decide the answer (a search it cuts short stops at an arbitrary amount). */
const CONVERSION_TOLERANCE = 1
const CONVERSION_MAX_TRIALS = 16

/**
 * Sizes the year's Roth conversion against the year as it settles. The draws that fund spending (pre-tax
 * withdrawals, gains on taxable sales) and the draws that pay the conversion's own tax are income too, but they only
 * exist once the year has run, so the pre-draw base solveRothConversionFill sees leaves them out. This runs the year
 * on a copy of the state with no conversion, then with trial conversions (a bracketing search on the settled overshoot),
 * and keeps the largest one whose settled ordinary income (MAGI less realised gains) stays at or under the fill
 * target, whose ACA MAGI stays at or under the 400% FPL cliff while a marketplace plan is priced, and whose MAGI stays at
 * or under the first IRMAA tier when `irmaaLimit` is set. A fixed
 * amount is kept as entered. Either way the conversion's tax cost stacks on the ordinary income the year's draws add
 * without it, drawn in the order the converting year uses (a conversion can switch an ACA year to Roth first).
 */
function sizeConversionAgainstYear(
  I: CalcInputs,
  rc: RothConversionSizing,
  size: (plan: { amount: number; drawOrdinary: number }) => RothConversionSizing,
  waterfallOf: (rc: RothConversionSizing) => DrawContext,
  run: (rc: RothConversionSizing, waterfall?: DrawContext) => ReturnType<typeof simulateYear>,
  /** The MAGI the year may not exceed so Medicare's first surcharge tier is not triggered two years on; Infinity when no cap applies. */
  irmaaLimit = Infinity,
): RothConversionSizing {
  const settled = (r: RothConversionSizing, waterfall?: DrawContext) => {
    const y = run(r, waterfall)
    // Qualified dividends sit in MAGI but are not ordinary income, so the fill target does not count them.
    const q = r.qualYield
    return { ordinary: y.acc.rowIrmaaMagi - y.realizedGain - y.acc.rowHomeSaleGain - q, acaMagi: y.acc.rowAcaMagi, irmaaMagi: y.acc.rowIrmaaMagi, preDraw: y.ma.irmaaMagi - y.acc.rowHomeSaleGain - q, waterfall: y.waterfall }
  }
  const zero = size({ amount: 0, drawOrdinary: 0 })
  const none = settled(zero)
  const drawOrdinaryBy = new Map<DrawContext, number>()
  const sized = (amount: number): RothConversionSizing => {
    const w = waterfallOf(size({ amount, drawOrdinary: 0 }))
    let drawOrdinary = drawOrdinaryBy.get(w)
    if (drawOrdinary === undefined) {
      const m = w === none.waterfall ? none : settled(zero, w)
      drawOrdinary = Math.max(0, m.ordinary - m.preDraw)
      drawOrdinaryBy.set(w, drawOrdinary)
    }
    return size({ amount, drawOrdinary })
  }
  const target = rothFillTarget(I)
  if (target <= 0) return sized(rc.rothConvAmt)

  const cliff = rc.acaApplies && (I.benchmarkPremium || 0) > 0 ? calcFPL(I) * (ACA_FPL_CLIFF / 100) : Infinity
  const over = (m: { ordinary: number; acaMagi: number; irmaaMagi: number }): number => Math.max(m.ordinary - target, m.acaMagi - cliff, m.irmaaMagi - irmaaLimit)
  let lo = 0
  let overLo = over(none)
  let hi = Infinity
  let overHi = 0
  let width = Infinity
  let reach = 1
  let amount = -overLo
  for (let k = 0; overLo < -CONVERSION_TOLERANCE && k < CONVERSION_MAX_TRIALS; k++) {
    const r = sized(amount)
    const o = over(settled(r))
    // How fast the overshoot rises per dollar converted, measured between two conversions that fit.
    let slope = 0
    if (o <= 0) {
      slope = (o - overLo) / (r.rothConvAmt - lo)
      lo = r.rothConvAmt
      overLo = o
      if (r.rothConvAmt < amount) break
    } else {
      hi = r.rothConvAmt
      overHi = o
    }
    const left = hi - lo
    if (left < CONVERSION_TOLERANCE) break
    const aim = overLo + CONVERSION_TOLERANCE / 10
    const climb = slope > 0 ? lo - aim / slope : Infinity
    if (hi === Infinity) {
      // Nothing has gone over yet. A conversion can replace the year's own draws and leave income flat, so the steps double.
      reach *= 2
      amount = Math.max(lo - overLo, Math.min(climb, lo - reach * overLo))
      continue
    }
    // Crossing the ACA cliff makes the overshoot jump. A chord to the far side of the jump then creeps up on the limit in
    // ever smaller steps, so the bracket is halved unless the slope below the jump leads inside it.
    const jumps = overHi - overLo > 2 * left
    amount = climb < hi ? climb : jumps || left > width / 2 ? lo + left / 2 : lo + left * -aim / (overHi - overLo)
    width = left
  }
  return sized(lo)
}

/**
 * Sizes the year's 0% gain harvest against the year as it settles: the largest harvest that keeps taxable income
 * (settled ordinary income, Social Security the gain makes taxable included, with every long-term gain stacked above
 * it) inside the 0% LTCG band and, while a marketplace plan is priced, ACA MAGI at or under the 400% FPL cliff. It runs
 * after the conversion is sized, so a conversion takes the band's room first, and in a fill-to-target conversion year the
 * Social Security the harvest makes taxable may not lift ordinary income past the fill target. Trials run the year on a
 * copy of the state (false position on the settled room), capped by the gain the taxable account holds.
 */
function sizeHarvestAgainstYear(
  fedI: CalcInputs,
  rc: Pick<RothConversionSizing, 'acaApplies' | 'qualYield' | 'rothConvAmt'>,
  run: (harvest: number) => ReturnType<typeof simulateYear>,
): number {
  const status = fedI.filingStatus || 'mfj'
  const cliff = rc.acaApplies && (fedI.benchmarkPremium || 0) > 0 ? calcFPL(fedI) * (ACA_FPL_CLIFF / 100) : Infinity
  const gainsOf = (y: ReturnType<typeof simulateYear>): number => y.realizedGain + y.acc.rowHomeSaleGain + rc.qualYield
  const base = run(0)
  const target = rc.rothConvAmt > 0 ? rothFillTarget(fedI) : 0
  // The conversion lands within FILL_TOLERANCE under the target, so the ceiling is measured from where it landed.
  const ordinaryCap = target > 0 ? Math.max(target, base.acc.rowIrmaaMagi - gainsOf(base)) + FILL_TOLERANCE : Infinity
  const room = (y: ReturnType<typeof simulateYear>): number => {
    const gains = gainsOf(y)
    const ordinary = y.acc.rowIrmaaMagi - gains
    return Math.min(ltcgZeroBandRoom(ordinary, gains, status, fedI), cliff - y.acc.rowAcaMagi, ordinaryCap - ordinary)
  }
  const none = room(base)
  if (none < FILL_TOLERANCE) return 0
  // Illinois false position: Social Security the gain makes taxable shrinks the room faster than the harvest grows,
  // so plain false position would creep up on the top from one side.
  let lo = 0
  let roomLo = none
  let hi = Infinity
  let roomHi = 0
  let amount = none
  let lastSide = 0
  for (let k = 0; k < FILL_MAX_TRIALS; k++) {
    const y = run(amount)
    const harvested = y.acc.rowGainHarvested
    const r = room(y)
    if (r >= 0) {
      lo = harvested
      roomLo = r
      if (harvested < amount || r < FILL_TOLERANCE) break
      if (lastSide === -1) roomHi /= 2
      lastSide = -1
    } else {
      hi = harvested
      roomHi = r
      if (lastSide === 1) roomLo /= 2
      lastSide = 1
    }
    if (hi - lo < FILL_TOLERANCE) break
    amount = Number.isFinite(hi) ? lo + (hi - lo) * roomLo / (roomLo - roomHi) : lo + roomLo
  }
  return lo
}

// ── Main projection ──────────────────────────────────────────────────
// All values in constant real dollars anchored to I.currentYear.
// Retirement draws follow a tax-efficient waterfall: taxable → 401k → Roth.
/** The context fields that depend on the state the household lives in. */
function stateTaxFields(I: CalcInputs): Pick<ProjectionContext, 'stateTaxesSS' | 'stateSsCredit' | 'incrementalStateTax'> {
  const stateSnap = stateSnapshotOf(I)
  return {
    stateTaxesSS: !stateSnap || stateSnap.figures.taxesSocialSecurity,
    stateSsCredit: !!stateSnap?.figures[usesSingleThresholds(I.filingStatus || 'mfj') ? 'single' : 'mfj'].socialSecurityCredit,
    // Marginal-stack state tax on `add` over `base`, the state twin of the federal
    // calcFederalIncomeTax(base + add) - calcFederalIncomeTax(base) slices.
    incrementalStateTax: (base: number, add: number, retirement?: StateRetirementIncome): number => stateSnap
      ? calcStateIncomeTax(base + add, I.filingStatus || 'mfj', stateSnap.figures, I, retirement)
        - calcStateIncomeTax(base, I.filingStatus || 'mfj', stateSnap.figures, I, retirement)
      : 0,
  }
}

interface ProbedYear {
  readonly i: number
  readonly yf: YearFrame
  readonly gi: GuaranteedIncome
  readonly ei: EarnedIncome
  readonly cs: ContributionSizing
  readonly rc: RothConversionSizing
  readonly tc: TradIraConversionSizing
  readonly dh: DebtAndHome
  readonly sg: SpendingAndGap
  readonly rn: RetirementNeed
  readonly acc: Readonly<YearAccum>
  readonly taxRate: number
  readonly salaries: { readonly p1: number; readonly p2: number }
  /** Balances as the year opens (after a spousal rollover), once its money has moved, and after its growth. */
  readonly start: Readonly<Record<'p1' | 'p2', AccountBalances>>
  readonly beforeGrowth: Readonly<Record<'p1' | 'p2', AccountBalances>>
  readonly end: Readonly<Record<'p1' | 'p2', AccountBalances>>
}

/** Lets householdLedger.test.ts see each year's money flows before the row rounds them. Never set in the app. */
export const projectionProbe: { onYear?: (y: ProbedYear) => void } = {}

export function calcProjection(I: CalcInputs, overrideP1Retire: number | null = null, overrideP2Retire: number | null = null): ProjectionRow[] {
  const p2on = I.p2Enabled !== 0
  const years  = projectionYears(I)
  // Inherited IRA — each entry's own tracked balance, seeded from its entered
  // starting balance and mutated by step8Growth as it grows and depletes; each
  // entry's own initial stretch/RMD divisor is fixed once here (anchored to the
  // beneficiary's age in the entry's first distribution year — inheritedIraInitialDivisor)
  // rather than re-derived per row, mirroring the real "fix once, decrement" IRS method.
  const p1InheritedIraEntries = getP1InheritedIraEntries(I)
  // Gated on p2on (unlike p1's own getter) — p2Bal itself is forced to all-zero when the
  // partner is disabled (accountBalancesFor below), so a disabled partner's own inherited
  // IRA balance must not silently keep compounding in the background either.
  const p2InheritedIraEntries = p2on ? getP2InheritedIraEntries(I) : []

  // Home purchase pre-computation
  const home           = homeLoanTerms(I)
  const extraMonthly   = home.extra
  const homeEnabled    = hasHome(I)
  const downPayment    = homeEnabled ? home.price * home.downPct : 0
  const mortgagePrin   = homeEnabled ? home.principal : 0
  const mortRate       = home.rate
  const mortTermYrs    = home.termYrs
  const basePnI        = homeEnabled ? monthlyMortgagePayment(mortgagePrin, mortRate, mortTermYrs) : 0

  // Pure function of the static ACCOUNT_KINDS table, not of any per-row state — the same
  // answer applies to both people every year, so this runs once rather than per row.
  const rmdKinds = rmdApplicableKinds()

  const overrides = { p1: overrideP1Retire ?? I.p1RetireAge, p2: overrideP2Retire ?? I.p2RetireAge }
  drawPreference.first = (['p1', 'p2'] as const)
    .filter(p => p === 'p1' || p2on)
    .flatMap(p => (['trad401k', 'roth401k'] as const).filter(kind => rule55Exempt(kind, I[`${p}Rule55`] === 1, overrides[p])).map(kind => ({ person: p, kind })))
  const death = deathIndexes(I)
  const ctx: ProjectionContext = {
    p1Ret: overrideP1Retire ?? I.p1RetireAge,
    p2Ret: overrideP2Retire ?? I.p2RetireAge,
    rr: realRet(I, 'accum'),
    rrR: realRet(I, 'retire'),
    lifeExp: getLifeExpenses(I),
    spendPhases: getSpendPhases(I),
    ltcEvents: getLongTermCareEvents(I),
    pensions: getPensions(I),
    windfalls: getWindfalls(I),
    p1NqdcDeferrals: getP1NqdcDeferrals(I),
    p2NqdcDeferrals: getP2NqdcDeferrals(I),
    p2on,
    ...stateTaxFields(I),
    p1InheritedIraEntries,
    p2InheritedIraEntries,
    p1InheritedIraDivisors: p1InheritedIraEntries.map(e => inheritedIraInitialDivisor(e, I.p1Age || 0, yearOf(I))),
    p2InheritedIraDivisors: p2InheritedIraEntries.map(e => inheritedIraInitialDivisor(e, I.p2Age || 0, yearOf(I))),
    p1RsuGrants: getP1RSUGrants(I),
    p2RsuGrants: getP2RSUGrants(I),
    extraMonthly,
    // Each partner's own / spousal-topped-up benefit levels — computed once since they
    // depend only on birth years and claiming ages, both fixed for the projection. Which
    // level actually applies is decided per year in guaranteedIncome (a spousal top-up needs the other
    // partner to have filed too).
    ssBenefits: householdSSBenefits(I),
    homeEnabled,
    downPayment,
    homeSaleAge: homeEnabled ? homeSaleAge(I, overrides.p1) : Infinity,
    homePrice: home.price,
    homeBasis: home.basis,
    mortgagePrin,
    mortRate,
    annualPnI: homeEnabled ? (basePnI + extraMonthly) * 12 : 0,
    annualPropTax: homeEnabled ? home.price * home.propTaxPct : 0,
    annualInsMaint: homeEnabled ? home.insMaint : 0,
    pmiMonthly: homeEnabled ? home.pmiMonthly : 0,
    pmiPayments: homeEnabled ? home.pmiPayments : 0,
    purchaseP1Age: homeEnabled ? homeStartAge(I) : 0,
    mortTermYrs,
    payoffMonths: homeEnabled
      ? mortgagePayoffMonths(mortgagePrin, mortRate, mortTermYrs, extraMonthly)
      : 0,
    p1RmdAge: rmdStartAge(I.p1BirthYear),
    p2RmdAge: rmdStartAge(I.p2BirthYear),
    death,
    survivorSS: {
      p1: Number.isFinite(death.p2Idx) ? survivorSSSchedule(I, 'p1', (I.p1Age || 0) + death.p2Idx, (I.p2Age || 0) + death.p2Idx - 1) : null,
      p2: Number.isFinite(death.p1Idx) ? survivorSSSchedule(I, 'p2', (I.p2Age || 0) + death.p1Idx, (I.p1Age || 0) + death.p1Idx - 1) : null,
    },
    survivorSpendPct: survivorSpendOf(I).pct,
    rmdKinds,
    // RMD-applicable kinds whose distributions still need the lagged one-year carry below —
    // a same-year-MAGI kind (tradIra) is counted in the same row by step7bSettleYear
    // instead, so lagging it too would double-count.
    laggedRmdKinds: rmdKinds.filter(k => !ACCOUNT_KINDS[k].capturesSameYearMagi),
    // Pure function of the static ACCOUNT_KINDS table — the amount computation these kinds
    // feed (measureIncome) is generic over this list rather than a 'tradIra' literal.
    sameYearMagiKinds: ALL_ACCOUNT_KINDS.filter(k => ACCOUNT_KINDS[k].capturesSameYearMagi),
    // Loop-invariant — depends only on filingStatus, fixed for the whole projection.
    iraDedBand: iraDeductionBand(I.filingStatus || 'mfj', I),
  }

  // Running balances — one AccountBalances map per person, replacing the 10 named locals
  // (p1k/p1r/p1t/p1h/p1cash, p2 equivalents) so a generic drawByContext can iterate the
  // members of a draw context instead of every call site naming them positionally.
  const p1Bal: AccountBalances = accountBalancesFor(I, 'p1')
  const p2Bal: AccountBalances = p2on ? accountBalancesFor(I, 'p2') : Object.fromEntries(ALL_ACCOUNT_KINDS.map(k => [k, 0])) as AccountBalances
  // taxableGainFraction describes today's balance; from here the ledger carries it (AccountBalances.taxableGain).
  const gainFraction = Math.min(1, Math.max(0, I.taxableGainFraction ?? 0.5))
  p1Bal.taxableGain = (p1Bal.taxable ?? 0) * gainFraction
  p2Bal.taxableGain = (p2Bal.taxable ?? 0) * gainFraction

  const salaryToday = currentGatedSalaries(I)
  const st: ProjectionState = {
    p1Bal,
    p2Bal,
    p1sal: salaryToday.p1, p2sal: p2on ? salaryToday.p2 : 0,
    p1payPath: I.p1Salary || 0, p2payPath: p2on ? I.p2Salary || 0 : 0,
    p1WithheldMonths: 0, p2WithheldMonths: 0,
    p1debt: I.p1DebtBalance || 0, p2debt: p2on ? (I.p2DebtBalance || 0) : 0,
    v1debt: I.v1LoanBalance || 0, v2debt: I.v2LoanBalance || 0,
    p1InheritedIraBalances: p1InheritedIraEntries.map(e => e.balance || 0),
    p2InheritedIraBalances: p2InheritedIraEntries.map(e => e.balance || 0),
    waterfall: 'retirementWaterfall',
    // Prior 31 December RMD-applicable balances, one AccountBalances map per person instead
    // of a named scalar per kind — mirrors p1Bal/p2Bal's own shape, and (via snapshotRmdBal)
    // is generic over rmdKinds so a future RMD-applicable kind is a registry addition, not a
    // new loop-local or a silently-stale two-key object literal.
    prevP1RmdBal: snapshotRmdBal(p1Bal, rmdKinds),
    prevP2RmdBal: snapshotRmdBal(p2Bal, rmdKinds),
    // Cumulative Form 8606 nondeductible basis — a single aggregate figure per person (not
    // per-contribution lots), mutated by contributions (Step 1) and reduced pro-rata by
    // conversions (Step 2b) and ordinary distributions (step7cCarryBasis).
    p1TradIraBasis: I.p1TradIraBasis || 0,
    p2TradIraBasis: I.p2TradIraBasis || 0,
    // Roth IRA withdrawal ordering — a running contribution-basis total and conversion ledger,
    // the same "seed from the input, mutate in the loop" pattern as p1TradIraBasis above.
    // Seeded from the user-entered figures; grown each loop year by Step 1's ordinary Roth
    // contribution (basis) and both conversion pathways — rothConvAmt's Step 2 Roth
    // Ladder conversion and applyTradIraConversion's own ledgerEntries (ledger) — and consumed
    // FIFO by withdrawFromRothIra at withdrawal time (the shared draw helper, reached from
    // Step 7 and the other draw sites, and step7cCarryBasis's write-back).
    p1RothContribBasis: I.p1RothContribBasis || 0,
    p2RothContribBasis: I.p2RothContribBasis || 0,
    p1RothConversionLedger: Array.isArray(I.p1RothConversions) ? capList(I.p1RothConversions) : [],
    p2RothConversionLedger: Array.isArray(I.p2RothConversions) ? capList(I.p2RothConversions) : [],
    // roth401k's own running contribution-equivalent total (Mega Backdoor deposits) — never
    // seeded from a FireInputs field (none exists; a user-entered starting p1Roth401kBalance
    // is conservatively 100% earnings, see types/index.ts) and grown only by this loop's own
    // Mega Backdoor deposits (Step 1).
    p1Roth401kContribBasis: 0,
    p2Roth401kContribBasis: 0,
    // Each person's own RMD requirement by kind from the PRIOR row — replaces the old
    // `rows[rows.length-1].totalRmd` carry-forward (which mixed every RMD-applicable kind's
    // dollars together and would double-count a same-year-corrected kind). Only a kind that
    // is not captured same-year (capturesSameYearMagi: false) needs to keep lagging a
    // full year this way — see laggedRmdKinds above.
    prevP1RmdByKind: {},
    prevP2RmdByKind: {},
    // First-time-homebuyer early-withdrawal exception (IRC §72(t)(2)(F)) is a $10,000
    // *lifetime* allowance, not a per-year one — p1IraFirstHomeBuyerAmt/p2… are flat annual
    // inputs, so this running remaining-balance tracker (not the flat input itself) is what
    // actually enforces "once, ever" across the whole multi-decade loop.
    p1HomeBuyerLifetimeRemaining: IRA_FIRST_HOME_BUYER_LIFETIME_CAP,
    p2HomeBuyerLifetimeRemaining: IRA_FIRST_HOME_BUYER_LIFETIME_CAP,
    seppPaidPenaltyFree: 0,
    seppBroken: false,
    irmaaMagiHistory: [],
    irmaaSingleHistory: [],
    irmaaRetireIdx: null,
    irmaaDeathIdx: null,
    housingBaseline: -1,
  }

  const rows: ProjectionRow[] = []

  // A partner past their own life expectancy is dead: the survivor files single from the next row,
  // inherits the deceased's accounts, and the household runs on the survivor's own and survivor
  // benefits. Each view is built only when a death falls inside the run.
  const views = (J: CalcInputs, c: ProjectionContext) => ({
    inputs: J,
    context: c,
    p1Gone: Number.isFinite(c.death.p1Idx) && c.death.p1Idx <= years ? survivorViews(J, c, false) : null,
    p2Gone: Number.isFinite(c.death.p2Idx) && c.death.p2Idx <= years ? survivorViews(J, c, true) : null,
  })
  const stay = views(I, ctx)
  // A state move swaps in the moved-to state from its year on, for the couple and for a survivor alike.
  const moveIdx = stateMoveIndex(I)
  const movedI: CalcInputs | null = moveIdx === null ? null : { ...I, stateTaxSelection: I.stateMoveSelection }
  const moved = movedI ? views(movedI, { ...ctx, ...stateTaxFields(movedI) }) : null

  for (let i = 0; i <= years; i++) {
    const yf = yearFrame(I, ctx, i)
    drawPreference.penaltyFree = ({ person, kind }) => {
      const age = person === 'p2' ? yf.p2age : yf.p1age
      if (ACCOUNT_KINDS[kind].earlyWithdrawalExempt || age >= EARLY_WITHDRAWAL_AGE) return true
      if (kind === 'rothIra' || kind === 'roth401k') return isRothIraQualified(age, I[`${person}RothFirstContributionYear`] || yf.year, yf.year)
      return rule55Exempt(kind, I[`${person}Rule55`] === 1, overrides[person])
    }
    const place = moved && moveIdx !== null && i >= moveIdx ? moved : stay
    const view = yf.p2Dead ? place.p2Gone : yf.p1Dead ? place.p1Gone : null
    const Iy = view?.inputs ?? place.inputs
    const cy = view?.context ?? place.context

    // Measured before any inheritance below, so an inherited IRA folded into the portfolio shows as a deposit.
    const balanceAtYearStart = totalOf(st.p1Bal) + totalOf(st.p2Bal)
    const dies = i === ctx.death.p1Idx ? 'p1' : i === ctx.death.p2Idx ? 'p2' : null
    let insurancePaid = 0
    if (dies) {
      inheritFromSpouse(ctx, st, dies)
      insurancePaid = lifeInsPayoutAt(I, dies, (I[`${dies}Age`] || 0) + i - 1, overrides[dies])
      const heir = dies === 'p1' ? st.p2Bal : st.p1Bal
      heir.taxable = (heir.taxable ?? 0) + insurancePaid
    }

    const start = { p1: { ...st.p1Bal }, p2: { ...st.p2Bal } }

    const giScheduled = guaranteedIncome(Iy, cy, st, yf, i)

    const ei = earnedIncome(Iy, cy, st, yf, i)

    const gi: GuaranteedIncome = { ...applyEarningsTest(giScheduled, ei, Iy, cy, st, yf), ...yieldIncome(Iy, st) }

    const cs = contributionSizing(Iy, cy, st, yf, ei)

    const taxParts = taxRateParts(Iy, st, yf, ei, cs)

    const fedI = withAgedDeductions(Iy, yf.taxP1age, yf.taxP2age, { year: yf.year, unindexedThresholdFactor: yf.unindexedThresholdFactor })
    const iraConvTaxable = tradIraConversionSizing(fedI, cy, st, yf, cs, { otherIncomeExclConv: 0, rothConvAmt: 0 }).tradIraConvTaxable
    let rc = rothConversionSizing(fedI, cy, st, yf, gi, ei, cs, undefined, iraConvTaxable)
    // Row 0 is today's snapshot and runs no draws, so only later rows have a settled year to size against.
    if (i > 0 && rc.doConv) {
      rc = sizeConversionAgainstYear(fedI, rc,
        plan => rothConversionSizing(fedI, cy, st, yf, gi, ei, cs, plan),
        trial => yearWaterfall(Iy, cy, yf, trial, tradIraConversionSizing(fedI, cy, st, yf, cs, trial), debtAndHome(Iy, cy, { ...st }, yf, i).taxableGain),
        (trial, waterfall) => simulateYear(I, Iy, fedI, cy, structuredClone(st), yf, i, gi, ei, cs, taxParts, trial, balanceAtYearStart, waterfall),
        irmaaConversionLimit(Iy, yf, cy.p2on))
    }

    let harvest = 0
    if (i > 0 && gainHarvestOn(Iy) && harvestYear(yf, gi) && (st.p1Bal.taxableGain ?? 0) + (st.p2Bal.taxableGain ?? 0) > 0) {
      harvest = sizeHarvestAgainstYear(fedI, rc,
        h => simulateYear(I, Iy, fedI, cy, structuredClone(st), yf, i, gi, ei, cs, taxParts, rc, balanceAtYearStart, undefined, h))
    }

    const { tc, ma, dh, sg, rn, acc } = simulateYear(I, Iy, fedI, cy, st, yf, i, gi, ei, cs, taxParts, rc, balanceAtYearStart, undefined, harvest)
    const beforeGrowth = { p1: { ...st.p1Bal }, p2: { ...st.p2Bal } }
    if (i > 0) step8Growth(st, gi, rn, yf)
    projectionProbe.onYear?.({
      i, yf, gi, ei, cs, rc, tc, dh, sg, rn, acc, taxRate: taxParts.total, salaries: { p1: st.p1sal, p2: st.p2sal },
      start, beforeGrowth, end: { p1: { ...st.p1Bal }, p2: { ...st.p2Bal } },
    })

    st.irmaaMagiHistory.push(acc.rowIrmaaMagi)
    st.irmaaSingleHistory.push(usesSingleThresholds(Iy.filingStatus || 'mfj'))
    carryForward(cy, st, acc)

    rows.push({ ...buildRow(Iy, st, acc, yf, gi, ei, cs, rc, ma, dh, sg, rn, tc.tradIraConvTaxable), ...(insurancePaid > 0 ? { lifeInsurance: r2(insurancePaid) } : {}) })
  }

  drawPreference.first = []
  drawPreference.penaltyFree = undefined
  return rows
}
