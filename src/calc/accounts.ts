import { EARLY_WITHDRAWAL_PENALTY, HSA_EARLY_WITHDRAWAL_PENALTY } from '../constants/financial.js'
import type { FireInputs, AccountKind, AccountKindMeta, DrawContext, RmdFamily } from '../types/index.js'

// ── Account kind registry ─────────────────────────────────────────────
// The seam every draw/RMD/penalty/income-routing concern reaches through instead of
// re-deriving a hard-coded kind list at each call site. AccountKind/AccountKindMeta/
// DrawContext/RmdFamily live in types/index.ts (the leaf types file) so this module can
// import FireInputs without a type-only cycle back through it — re-exported here for
// every existing consumer that imports them from this module.
export type { AccountKind, AccountKindMeta, DrawContext, RmdFamily }

/** Per-person running balances, keyed by kind. NQDC and inherited IRA (added by their own
 *  gap phases) are never members of this map — neither is ever drawn from a waterfall, so
 *  they don't belong to the same "current balance" shape. */
export type AccountBalances = Partial<Record<AccountKind, number>> & {
  /** The unrealised gain (balance less cost basis) carried on this person's `taxable`. Growth adds to it and a
   *  deposit leaves it alone, so deposited cash is pure basis. The couple's taxable money is one joint pool: a
   *  household draw realises gain at the pooled fraction (pooledGainFraction). Seeded and grown only by
   *  calcProjection; unset elsewhere. */
  taxableGain?: number
}

/** Both partners' unrealised taxable gain over both taxable balances, or null outside the projection's ledger. */
function pooledGainFraction(p1Bal: AccountBalances, p2Bal: AccountBalances): number | null {
  if (p1Bal.taxableGain === undefined && p2Bal.taxableGain === undefined) return null
  const t = (p1Bal.taxable ?? 0) + (p2Bal.taxable ?? 0)
  return t > 0 ? ((p1Bal.taxableGain ?? 0) + (p2Bal.taxableGain ?? 0)) / t : 0
}

// Position ties (rothIra/roth401k both rank 4 in the retirement waterfall) are broken by
// this object's own key order — Object.keys is insertion-ordered for string keys, and
// Array#sort is a stable sort, so rothIra always precedes roth401k when both are present.
// This is a real, explicit decision now that both kinds can carry real money and real
// (different) tax treatment: rothIra is drawn first. rothIra's own ordering (basis, then
// conversions — often $0 tax and only a possible penalty) is at least as tax-advantageous
// per dollar as
// roth401k's pro-rata split (which always carries a taxable earnings slice once there's any
// balance growth), so preferring it first is the better default for a household holding
// both, and this app has no per-scenario manual reorder UI to let a
// user override it anyway.
export const ACCOUNT_KINDS: Record<AccountKind, AccountKindMeta> = {
  taxable: {
    label: 'Taxable',
    drawContexts: { retirementWaterfall: 1, retirementWaterfallAca: 2, retirementWaterfallPretaxFirst: 2, retirementWaterfallAcaTaxable: 1, liquidityDraw: 1 },
    rmdApplicable: false,
    rmdFamily: null,
    earlyWithdrawalPenaltyRate: 0,
    earlyWithdrawalExempt: true,
    // feedsOrdinaryIncome stays false — a realized capital gain is real AGI-equivalent
    // income for MAGI/provisional-income purposes (the three flags below), but it is
    // genuinely not "ordinary income" in the tax-rate sense (it's taxed via calcLTCGTax,
    // not the ordinary brackets) — and the one real consumer of feedsOrdinaryIncome
    // (the lagged-RMD carry-forward in otherIncomeExclConv) never reaches this kind anyway,
    // since taxable is never RMD-applicable.
    feedsOrdinaryIncome: false,
    // These three (and capturesSameYearMagi below) WERE false — the retirement-waterfall
    // draw's realized gain (its share of AccountBalances.taxableGain, step7bSettleYear in projection.ts)
    // is real AGI for ACA/PTC MAGI, IRMAA MAGI, and the SS provisional-income test alike
    // (all three ultimately key off AGI, which includes net capital gains under Schedule D
    // — no exception for gains taxed at preferential LTCG rates). Only the basis portion of
    // a taxable-account draw is correctly $0 income; the gain portion isn't, and this kind
    // was excluding the whole draw. Counted by the same year-end settlement
    // (step7bSettleYear) every other capturesSameYearMagi kind already uses —
    // see realizedTaxableGain's override of taxable's amount at each call site, which
    // extracts just the gain share the way tradIra's basis fraction already does for
    // that kind.
    feedsAcaMagi: true,
    feedsIrmaaMagi: true,
    feedsSsProvisionalIncome: true,
    capturesSameYearMagi: true,
    seppEligible: false,
  },
  // 457b draws ahead of trad401k/tradIra in both contexts — it carries no
  // early-withdrawal penalty at any age, while an otherwise economically identical
  // pre-tax dollar in trad401k/tradIra costs 10% pre-59½. Preferring the no-penalty
  // account first is harmless post-59½ (the two are then equivalent) and strictly
  // better pre-59½; this app has no per-scenario manual draw-order override, so the one
  // static rank has to make this call. liquidityDraw gets the same relative position for
  // the same reason — a conversion-tax-cost or home-down-payment draw is exactly the
  // pre-59½-relevant expense where the no-penalty account matters most.
  '457b': {
    label: '457(b)',
    drawContexts: { retirementWaterfall: 2, retirementWaterfallAca: 3, retirementWaterfallPretaxFirst: 1, retirementWaterfallAcaTaxable: 3, liquidityDraw: 2 },
    rmdApplicable: true,
    rmdFamily: 'employerPlan',
    earlyWithdrawalPenaltyRate: 0,
    earlyWithdrawalExempt: true,
    // Brand-new kind, no golden-master history to preserve — gets the full same-year
    // treatment trad401k is deliberately excluded from (see trad401k's own comment below).
    feedsOrdinaryIncome: true,
    feedsAcaMagi: true,
    feedsIrmaaMagi: true,
    feedsSsProvisionalIncome: true,
    capturesSameYearMagi: true,
    // Already has no penalty to work around — never a candidate for a 72(t) SEPP series.
    seppEligible: false,
  },
  trad401k: {
    label: '401(k) / 403(b)',
    drawContexts: { retirementWaterfall: 3, retirementWaterfallAca: 4, retirementWaterfallPretaxFirst: 1, retirementWaterfallAcaTaxable: 4, liquidityDraw: 3 },
    rmdApplicable: true,
    rmdFamily: 'employerPlan',
    earlyWithdrawalPenaltyRate: EARLY_WITHDRAWAL_PENALTY,
    earlyWithdrawalExempt: false,
    // A 401(k)/403(b) withdrawal is ordinary income, so it feeds ACA, IRMAA and SS-provisional
    // MAGI in the year it is drawn like every other pre-tax kind — settled in its own row by
    // step7bSettleYear, with its forced RMD measured the same way (so it is not also lagged
    // a year, see laggedRmdKinds). It used to be MAGI-blind (waterfall draws never counted),
    // which hid the ACA cliff for anyone living on a 401(k) before 65.
    feedsOrdinaryIncome: true,
    feedsAcaMagi: true,
    feedsIrmaaMagi: true,
    feedsSsProvisionalIncome: true,
    capturesSameYearMagi: true,
    seppEligible: true,
  },
  // Draw-context rank: shares trad401k's rank rather than a rank of its own. Both are
  // pre-tax, RMD-applicable, and carry the same 10% early-withdrawal penalty rate.
  // Tie-broken by this object's own key order, so trad401k draws before tradIra when both
  // are present.
  tradIra: {
    label: 'Traditional IRA',
    drawContexts: { retirementWaterfall: 3, retirementWaterfallAca: 4, retirementWaterfallPretaxFirst: 1, retirementWaterfallAcaTaxable: 4, liquidityDraw: 3 },
    rmdApplicable: true,
    rmdFamily: 'ira',
    earlyWithdrawalPenaltyRate: EARLY_WITHDRAWAL_PENALTY,
    earlyWithdrawalExempt: false,
    feedsOrdinaryIncome: true,
    feedsAcaMagi: true,
    feedsIrmaaMagi: true,
    feedsSsProvisionalIncome: true,
    capturesSameYearMagi: true,
    seppEligible: true,
  },
  // Solo 401(k) — structurally a 401(k) (no employer hands it to anyone;
  // self-employment brings it), so it joins the 'employerPlan' RMD family alongside
  // trad401k/457b, not the 'ira' family. Shares trad401k/tradIra's draw-context rank: it
  // carries the same standard 10% penalty as those two, with no 457(b)-style no-penalty
  // rationale to jump the tier, and no SIMPLE-style worse-than-standard penalty to argue
  // for a later one either.
  solo401k: {
    label: 'Solo 401(k)',
    drawContexts: { retirementWaterfall: 3, retirementWaterfallAca: 4, retirementWaterfallPretaxFirst: 1, retirementWaterfallAcaTaxable: 4, liquidityDraw: 3 },
    rmdApplicable: true,
    rmdFamily: 'employerPlan',
    earlyWithdrawalPenaltyRate: EARLY_WITHDRAWAL_PENALTY,
    earlyWithdrawalExempt: false,
    feedsOrdinaryIncome: true,
    feedsAcaMagi: true,
    feedsIrmaaMagi: true,
    feedsSsProvisionalIncome: true,
    capturesSameYearMagi: true,
    seppEligible: false,
  },
  // SEP-IRA — an IRA-family kind (aggregates with tradIra/simpleIra for RMD
  // purposes), same draw-context rank and standard 10% penalty as tradIra.
  sepIra: {
    label: 'SEP-IRA',
    drawContexts: { retirementWaterfall: 3, retirementWaterfallAca: 4, retirementWaterfallPretaxFirst: 1, retirementWaterfallAcaTaxable: 4, liquidityDraw: 3 },
    rmdApplicable: true,
    rmdFamily: 'ira',
    earlyWithdrawalPenaltyRate: EARLY_WITHDRAWAL_PENALTY,
    earlyWithdrawalExempt: false,
    feedsOrdinaryIncome: true,
    feedsAcaMagi: true,
    feedsIrmaaMagi: true,
    feedsSsProvisionalIncome: true,
    capturesSameYearMagi: true,
    seppEligible: false,
  },
  // SIMPLE IRA — an IRA-family kind, same draw-context rank as tradIra/sepIra.
  // Real rule doesn't fit this generic static-rate shape any better than rothIra/hsa's own
  // documented exceptions above: 25% within the account's first two years of
  // participation, 10% after (IRC §72(t)(6)) — strictly worse than the standard 10% during
  // that window, which if anything argues for a *later* draw rank, but this app has no
  // per-scenario manual reorder UI and the window is a temporary (2-year) condition, not a
  // permanent trait like 457(b)'s no-penalty status — so it shares the standard tier rather
  // than getting its own rank. earlyWithdrawalPenaltyRate below describes the *standard*
  // (post-window) 10% rate only; the 25% figure lives in its own dedicated function
  // (simpleIraPenaltyRate, src/calc/selfEmployed.ts), called at the actual penalty-check
  // site in projection.ts, the same "own function, not a bent generic field" treatment
  // eff457bLimit already established for 457(b)'s final-three-years catch-up.
  simpleIra: {
    label: 'SIMPLE IRA',
    drawContexts: { retirementWaterfall: 3, retirementWaterfallAca: 4, retirementWaterfallPretaxFirst: 1, retirementWaterfallAcaTaxable: 4, liquidityDraw: 3 },
    rmdApplicable: true,
    rmdFamily: 'ira',
    earlyWithdrawalPenaltyRate: EARLY_WITHDRAWAL_PENALTY,
    earlyWithdrawalExempt: false,
    feedsOrdinaryIncome: true,
    feedsAcaMagi: true,
    feedsIrmaaMagi: true,
    feedsSsProvisionalIncome: true,
    capturesSameYearMagi: true,
    seppEligible: false,
  },
  rothIra: {
    label: 'Roth IRA',
    drawContexts: { retirementWaterfall: 4, retirementWaterfallAca: 1, retirementWaterfallPretaxFirst: 3, retirementWaterfallAcaTaxable: 2, liquidityDraw: 4 },
    rmdApplicable: false,
    rmdFamily: null,
    // Real rule (src/calc/rothOrdering.ts) does not fit this generic static
    // rate/exempt shape — contribution basis is always exempt, a taxable (taxable:1)
    // conversion is exempt once its own 5-year clock has run, a nontaxable (taxable:0)
    // conversion is always exempt, and earnings are penalized (10%, same rate as
    // trad401k/tradIra) only pre-59½ on a non-qualified distribution. These two fields are
    // kept as accurate "modal" documentation (10% is the rate that actually applies to the
    // one bucket, earnings, that is ever penalized) but are not read by the generic
    // penalty-check mechanism — rothIra is deliberately never added to the p1PenaltyDraws
    // list in projection.ts, the same way tradIra's basis fraction and HSA's medical split
    // get their own dedicated branch instead.
    earlyWithdrawalPenaltyRate: EARLY_WITHDRAWAL_PENALTY,
    earlyWithdrawalExempt: false,
    // Describes the *non-qualified earnings* channel only (see rothOrdering.ts) — a
    // qualified distribution, or the contribution/conversion-principal share of a
    // non-qualified one, feeds none of the four bases at any age.
    feedsOrdinaryIncome: true,
    feedsAcaMagi: true,
    feedsIrmaaMagi: true,
    feedsSsProvisionalIncome: true,
    capturesSameYearMagi: true,
    seppEligible: false,
  },
  roth401k: {
    label: 'Roth 401(k)',
    // liquidityDraw at the same rank rothIra holds there: Mega Backdoor Roth deposits are a
    // real balance source now, so a conversion-tax-cost or home-down-payment draw (both
    // person-1-only, drawByContext(amt, 'liquidityDraw', ...)) needs somewhere to fall
    // through to once taxable/457b/trad401k/tradIra/rothIra are exhausted, the same way it
    // already could reach rothIra. Both Roth kinds tie-break the same way they already do above.
    drawContexts: { retirementWaterfall: 4, retirementWaterfallAca: 1, retirementWaterfallPretaxFirst: 3, retirementWaterfallAcaTaxable: 2, liquidityDraw: 4 },
    rmdApplicable: false,
    rmdFamily: null,
    // Same documentation-only convention as rothIra above — roth401k's real rule is a
    // pro-rata split (no FIFO), with the earnings share penalized at the standard 10% rate
    // pre-59½ on a non-qualified distribution. roth401k has no account-level
    // qualified-distribution clock of its own in this build (see rothOrdering.ts's header
    // comment for why) — every distribution is treated as non-qualified.
    earlyWithdrawalPenaltyRate: EARLY_WITHDRAWAL_PENALTY,
    earlyWithdrawalExempt: false,
    // Non-qualified earnings channel only, same as rothIra.
    feedsOrdinaryIncome: true,
    feedsAcaMagi: true,
    feedsIrmaaMagi: true,
    feedsSsProvisionalIncome: true,
    capturesSameYearMagi: true,
    seppEligible: false,
  },
  hsa: {
    label: 'HSA',
    // rank 5 (last) and rmdApplicable/rmdFamily are correct as-is; the penalty and
    // income-routing flags below carry the real HSA tax treatment.
    drawContexts: { retirementWaterfall: 5, retirementWaterfallAca: 5, retirementWaterfallPretaxFirst: 4, retirementWaterfallAcaTaxable: 5 },
    rmdApplicable: false,
    rmdFamily: null,
    // HSA's real penalty (20% non-medical, gated on age 65, medical always exempt) does
    // not fit this generic static rate/exempt-age-59½ shape — it has its own dedicated
    // branch in projection.ts's penalty-check block, the same way tradIra's basis fraction
    // is special-cased there rather than expressed through a generic field. These two
    // fields are kept accurate for documentation/any future generic consumer, but are not
    // read by that branch (HSA is deliberately never added to the generic
    // trad401k/tradIra penalty-draws list).
    earlyWithdrawalPenaltyRate: HSA_EARLY_WITHDRAWAL_PENALTY,
    earlyWithdrawalExempt: false,
    // Describes the *non-medical* channel only — a qualified medical withdrawal feeds none
    // of the four bases at any age (see hsaWithdrawalSplit, src/calc/hsa.ts, and the
    // same-year post-hoc correction in projection.ts, which feeds routeIncome only the
    // non-medical portion of this year's HSA distribution, not the whole draw).
    feedsOrdinaryIncome: true,
    feedsAcaMagi: true,
    feedsIrmaaMagi: true,
    feedsSsProvisionalIncome: true,
    capturesSameYearMagi: true,
    seppEligible: false,
  },
  cash: {
    label: 'Cash',
    // Drawn ahead of the waterfall for a home down payment, and after every member of any context once they are
    // empty (drawCash) — a member of neither context, so no draw order ever reaches it early.
    drawContexts: {},
    rmdApplicable: false,
    rmdFamily: null,
    earlyWithdrawalPenaltyRate: 0,
    earlyWithdrawalExempt: true,
    feedsOrdinaryIncome: false,
    feedsAcaMagi: false,
    feedsIrmaaMagi: false,
    feedsSsProvisionalIncome: false,
    capturesSameYearMagi: false,
    seppEligible: false,
  },
}

// Frozen so a consumer calling the mutating Array#sort directly on this shared export
// (rather than on a copy) can't silently corrupt the tie-break order drawContextMembers
// depends on for every caller for the rest of the process.
export const ALL_ACCOUNT_KINDS: readonly AccountKind[] = Object.freeze(Object.keys(ACCOUNT_KINDS) as AccountKind[])

// ── Draw-context resolution ────────────────────────────────────────────

export interface DrawMember {
  person: 'p1' | 'p2'
  kind: AccountKind
}

/** The kind tier order a context draws in, independent of which person(s) it spans —
 *  shared by drawContextMembers below and by a single-person draw (drawFromPerson) for a
 *  context that's structurally one-person-only (liquidityDraw) but where the *other*
 *  person's own equivalent draw is still needed, e.g. each partner's own conversion tax
 *  cost. */
export function drawContextKindOrder(context: DrawContext): AccountKind[] {
  return ALL_ACCOUNT_KINDS
    .filter(k => ACCOUNT_KINDS[k].drawContexts[context] !== undefined)
    .sort((a, b) => ACCOUNT_KINDS[a].drawContexts[context]! - ACCOUNT_KINDS[b].drawContexts[context]!)
}

/** The exact interleaving today's two hard-coded call shapes use: kind-tier-major,
 *  person-minor — both people's taxable before either person's 401k, not one person's full
 *  stack then the other's. liquidityDraw is person-1-only (a conversion tax bill or a home
 *  down payment never touches the spouse's accounts or HSA). */
const drawContextPersons = (context: DrawContext): ('p1' | 'p2')[] => (context === 'liquidityDraw' ? ['p1'] : ['p1', 'p2'])

export function drawContextMembers(context: DrawContext): DrawMember[] {
  const kinds = drawContextKindOrder(context)
  const persons = drawContextPersons(context)
  const members: DrawMember[] = []
  for (const kind of kinds) {
    const order = persons.filter(p => drawPreference.first.some(m => m.person === p && m.kind === kind))
    for (const person of [...order, ...persons.filter(p => !order.includes(p))]) members.push({ person, kind })
  }
  // Kinds that share a rank (401(k) and IRA, Roth IRA and Roth 401(k)) are one tier: within it, an account whose
  // withdrawal is penalty-free this year goes before one that owes the 10%, so the younger partner's 401(k) is not spent
  // while the older one's IRA sits untouched. Otherwise the order above stands.
  const free = drawPreference.penaltyFree
  if (!free) return members
  const rank = (k: AccountKind): number => ACCOUNT_KINDS[k].drawContexts[context]!
  return members
    .map((m, i) => ({ m, i, key: rank(m.kind) * 2 + (free(m) ? 0 : 1) }))
    .sort((a, b) => a.key - b.key || a.i - b.i)
    .map(x => x.m)
}

/** Accounts a draw takes ahead of the other partner's account of the same kind, set by
 *  calcProjection for the run and emptied when it ends: today a one-sided Rule 55 election makes
 *  that person's 401(k) the penalty-free one, so it is spent before the 10%-penalised one.
 *  Empty means the fixed person-1-first order. `penaltyFree`, set each year, says which accounts that year's draw can
 *  take without the 10% (59½, Rule 55, a qualified Roth), so they go first within their rank. The projection is
 *  synchronous and never nests. */
export const drawPreference: { first: readonly DrawMember[]; penaltyFree?: (m: DrawMember) => boolean } = { first: [] }

/** Dollars asked of the portfolio that no account could cover. calcProjection resets it each
 *  year and reads it back: with the balance change it gives the year's true net flow, which a
 *  Monte Carlo run needs when the deterministic path has run dry. The projection is synchronous
 *  and never nests, so a shared counter is safe. */
export const outflowTally = { unfunded: 0, cashDrawn: 0 }

/** Cash pays what every account in the draw order could not, so a year is never left unfunded while cash is held. It
 *  comes last because it is the reserve: it earns nothing and carries no tax, so drawing it later costs the plan nothing. */
function drawCash(need: number, bals: readonly AccountBalances[]): number {
  let rem = need
  for (const bal of bals) {
    const drawn = Math.min(Math.max(0, bal.cash ?? 0), rem)
    rem -= drawn
    bal.cash = (bal.cash ?? 0) - drawn
    outflowTally.cashDrawn += drawn
  }
  return rem
}

/** Returns a refund to cash, up to what cash paid this year, so money that came out of the flat reserve does not come
 *  back as invested money earning returns; gives back the rest for the caller to bank. */
export function refundToCash(amount: number, bal: AccountBalances): number {
  const back = Math.min(Math.max(0, amount), outflowTally.cashDrawn)
  outflowTally.cashDrawn -= back
  bal.cash = (bal.cash ?? 0) + back
  return amount - back
}

export function drawByContext(need: number, context: DrawContext, p1Bal: AccountBalances, p2Bal: AccountBalances): void {
  const gainFraction = pooledGainFraction(p1Bal, p2Bal)
  let rem = Math.max(0, need)
  for (const { person, kind } of drawContextMembers(context)) {
    const bal = person === 'p1' ? p1Bal : p2Bal
    const v = bal[kind] ?? 0
    const drawn = Math.min(Math.max(0, v), rem)
    rem -= drawn
    bal[kind] = v - drawn
  }
  if (rem > 0) rem = drawCash(rem, drawContextPersons(context).map(p => (p === 'p1' ? p1Bal : p2Bal)))
  outflowTally.unfunded += rem
  // Taxable sales carry out the pool's gain fraction; what stays behind keeps it, on both partners alike.
  if (gainFraction !== null) {
    p1Bal.taxableGain = (p1Bal.taxable ?? 0) * gainFraction
    p2Bal.taxableGain = (p2Bal.taxable ?? 0) * gainFraction
  }
}

/** Draws `need` from one person's own balances only, in a context's kind order — for a
 *  context whose membership (drawContextMembers) is structurally scoped to one person, but
 *  where the other person's own equivalent draw is still needed. */
export function drawFromPerson(need: number, kinds: readonly AccountKind[], bal: AccountBalances): void {
  let rem = Math.max(0, need)
  for (const kind of kinds) {
    const v = bal[kind] ?? 0
    const drawn = Math.min(Math.max(0, v), rem)
    rem -= drawn
    bal[kind] = v - drawn
    if (kind === 'taxable' && drawn > 0 && v > 0 && bal.taxableGain !== undefined) bal.taxableGain *= 1 - drawn / v
  }
  if (rem > 0) rem = drawCash(rem, [bal])
  outflowTally.unfunded += rem
}

// ── Balance hydration (FireInputs → internal AccountBalances) ─────────

const BALANCE_FIELD_SUFFIX: Partial<Record<AccountKind, string>> = {
  taxable: 'TaxableBalance',
  trad401k: 'Trad401kBalance',
  tradIra: 'TradIraBalance',
  rothIra: 'RothIraBalance',
  roth401k: 'Roth401kBalance',
  hsa: 'HsaBalance',
  cash: 'CashBalance',
  '457b': '457bBalance',
  solo401k: 'Solo401kBalance',
  sepIra: 'SepIraBalance',
  simpleIra: 'SimpleIraBalance',
}

/** The stored balance field for a kind/person, or null for a kind with no backing balance
 *  field at all (nqdc/inheritedIra, once those gap phases land — array-valued, never in
 *  this map). */
export function balanceFieldKey(kind: AccountKind, person: 'p1' | 'p2'): keyof FireInputs | null {
  const suffix = BALANCE_FIELD_SUFFIX[kind]
  return suffix ? (`${person}${suffix}` as keyof FireInputs) : null
}

export function accountBalance(I: FireInputs, kind: AccountKind, person: 'p1' | 'p2'): number {
  const key = balanceFieldKey(kind, person)
  return key ? (Number(I[key]) || 0) : 0
}

export function accountBalancesFor(I: FireInputs, person: 'p1' | 'p2'): AccountBalances {
  const bal: AccountBalances = {}
  for (const kind of ALL_ACCOUNT_KINDS) bal[kind] = accountBalance(I, kind, person)
  return bal
}

export function sumAllAccounts(I: FireInputs, person: 'p1' | 'p2'): number {
  return ALL_ACCOUNT_KINDS.reduce((s, k) => s + accountBalance(I, k, person), 0)
}

/** Same as `sumAllAccounts` but excludes `cash` — for call sites (Coast FIRE,
 *  life-event affordability) that treat cash as separate from investable net worth. */
export function sumInvestableAccounts(I: FireInputs, person: 'p1' | 'p2'): number {
  return ALL_ACCOUNT_KINDS.filter(k => k !== 'cash').reduce((s, k) => s + accountBalance(I, k, person), 0)
}

// ── RMD applicability (family-scoped) ──────────────────────────────────

export function rmdApplicableKinds(candidates: readonly AccountKind[] = ALL_ACCOUNT_KINDS): AccountKind[] {
  return candidates.filter(k => ACCOUNT_KINDS[k].rmdApplicable)
}

/** Groups RMD-applicable kinds by family — the IRA family may pool a divisor across
 *  members; the employer-plan family may not, so each of its members must be treated
 *  independently downstream even when only one member exists. */
export function groupByRmdFamily(kinds: AccountKind[]): Partial<Record<RmdFamily, AccountKind[]>> {
  const groups: Partial<Record<RmdFamily, AccountKind[]>> = {}
  for (const k of kinds) {
    const fam = ACCOUNT_KINDS[k].rmdFamily
    if (!fam) continue
    ;(groups[fam] ??= []).push(k)
  }
  return groups
}

/** Only the IRA family aggregates (one pooled divisor, satisfiable from any member); the
 *  employer-plan family does not, no matter how many members it eventually gains. */
export function isAggregatingRmdFamily(family: RmdFamily): boolean {
  return family === 'ira'
}

export function computeRmdAmount(priorYearEndBalance: number, divisor: number): number {
  // The engine works in whole dollars; rounding up (not to nearest) means the modeled RMD is
  // never below balance ÷ divisor, since distributing less than the quotient is a shortfall
  // (§4974). The epsilon keeps a floating-point sliver above an exact whole dollar from
  // adding one.
  return divisor > 0 ? Math.ceil(priorYearEndBalance / divisor - 1e-9) : 0
}

/** Each RMD-applicable kind's own required distribution for the year, grouped by family
 *  per the aggregation rule above. For a non-aggregating family this is just each kind's
 *  own priorYearEndBalance / divisor. For an aggregating family with
 *  more than one member (the IRA family: tradIra/sepIra/simpleIra), the pooled requirement is attributed entirely to the first member here — this
 *  is a reporting-only attribution, mathematically equivalent in total to summing each
 *  member's own unpooled amount (same divisor for every member a person owns), and does
 *  not by itself determine which member's balance is actually force-sold to satisfy a
 *  shortfall. Real per-kind force-sale fairness across an aggregating family's members —
 *  don't require the specific member this function happened to attribute the pool to be
 *  the one with money — is handled by forcePersonRmd's own family-scoped loop
 *  (projection.ts), which sums this function's output back across the family before
 *  deciding where to force-sell from. */
export function requiredRmdByKind(
  kinds: AccountKind[],
  priorYearEndBalances: AccountBalances,
  divisor: number,
): Partial<Record<AccountKind, number>> {
  const out: Partial<Record<AccountKind, number>> = {}
  const families = groupByRmdFamily(kinds)
  for (const [family, members] of Object.entries(families) as [RmdFamily, AccountKind[]][]) {
    if (isAggregatingRmdFamily(family)) {
      const pooled = members.reduce((s, k) => s + (priorYearEndBalances[k] ?? 0), 0)
      const pooledRequired = computeRmdAmount(pooled, divisor)
      members.forEach((k, i) => { out[k] = i === 0 ? pooledRequired : 0 })
    } else {
      for (const k of members) out[k] = computeRmdAmount(priorYearEndBalances[k] ?? 0, divisor)
    }
  }
  return out
}

// ── Early-withdrawal penalty ────────────────────────────────────────────

export function isEarlyWithdrawalPenaltyExempt(kind: AccountKind): boolean {
  return ACCOUNT_KINDS[kind].earlyWithdrawalExempt
}

/** Rule of 55 (IRC §72(t)(2)(A)(v)): distributions from the plan of the employer a person left in
 *  or after the year they turned 55 skip the 10% penalty. Opt-in per person, and only for the
 *  employer-plan kinds; an IRA, SEP or SIMPLE never qualifies. The engine can't tell which
 *  employer's plan holds the money, so the whole 401(k) balance is treated as that plan. */
export function rule55Exempt(kind: AccountKind, optedIn: boolean, retireAge: number): boolean {
  return optedIn && retireAge >= 55 && (kind === 'trad401k' || kind === 'roth401k')
}

export function earlyWithdrawalPenaltyRate(kind: AccountKind): number {
  return ACCOUNT_KINDS[kind].earlyWithdrawalPenaltyRate
}

/** Which pre-tax account a 72(t) SEPP series actually draws from — falls back to
 *  trad401k when the stored kind isn't SEPP-eligible, which is also how old saved data
 *  (no sourceKind stamped, or stamped before a kind lost eligibility) keeps its original
 *  behavior. One place for this fallback rule instead of the same ternary
 *  copy-pasted at every call site that needs to know the real source. */
export function resolveSeppSourceKind(I: Pick<FireInputs, 'sepp72tSourceKind'>): AccountKind {
  return ACCOUNT_KINDS[I.sepp72tSourceKind]?.seppEligible ? I.sepp72tSourceKind : 'trad401k'
}

// ── Income/MAGI routing ──────────────────────────────────────────────────

export interface KindAmount {
  kind: AccountKind
  amount: number
}

export interface IncomeRouting {
  ordinary: number
  acaMagi: number
  irmaaMagi: number
  ssProvisional: number
}

export function routeIncome(distributions: KindAmount[]): IncomeRouting {
  const out: IncomeRouting = { ordinary: 0, acaMagi: 0, irmaaMagi: 0, ssProvisional: 0 }
  for (const { kind, amount } of distributions) {
    const meta = ACCOUNT_KINDS[kind]
    if (meta.feedsOrdinaryIncome) out.ordinary += amount
    if (meta.feedsAcaMagi) out.acaMagi += amount
    if (meta.feedsIrmaaMagi) out.irmaaMagi += amount
    if (meta.feedsSsProvisionalIncome) out.ssProvisional += amount
  }
  return out
}
