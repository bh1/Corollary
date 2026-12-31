// ── Primitive aliases ────────────────────────────────────────────────────────

/** Boolean flags stored as 0/1 for JSON serialization in active.json. */
export type BoolNum = 0 | 1

/** Field format types used by FieldRow, ToggleRow, and format utilities. */
export type FieldType = 'text' | 'pct' | 'num' | 'dollar'

// ── Account kind registry types ───────────────────────────────────────────────
// Live here (the leaf types file), not in calc/accounts.ts, so the registry there can
// import FireInputs without a type-only import cycle back through this file. The
// ACCOUNT_KINDS registry object itself — the actual per-kind data — stays in
// calc/accounts.ts, which re-exports these types for its existing consumers.
export type AccountKind =
  | 'taxable' | 'trad401k' | 'tradIra' | 'rothIra' | 'roth401k' | 'hsa' | 'cash' | '457b'
  | 'solo401k' | 'sepIra' | 'simpleIra'

/** Named withdrawal shapes projection.ts actually has today — not one generic "waterfall
 *  position," since the two shapes draw different account sets in different orders
 *  (retirementWaterfall spans both people and all 5 waterfall-eligible kinds; liquidityDraw
 *  is person-1-only and HSA-excluded). More may be named later if a real third shape
 *  emerges; adding one is additive, not a rename of these two. retirementWaterfallAca is the
 *  retirementWaterfall's members re-ranked to draw MAGI-free Roth money first, and
 *  retirementWaterfallAcaTaxable draws taxable first and then Roth, both before any pre-tax
 *  account — used only in a year the ACA credit is reachable and acaTaxFreeFirst picks one.
 *  retirementWaterfallPretaxFirst draws every pre-tax account, then taxable, then Roth, then HSA — chosen by retirementPretaxFirst
 *  in a year no ACA or partner-plan order applies. */
export type DrawContext = 'retirementWaterfall' | 'retirementWaterfallAca' | 'retirementWaterfallAcaTaxable' | 'retirementWaterfallPretaxFirst' | 'liquidityDraw'

/** Real IRS RMD mechanics group applicable kinds into two families: the IRA family may
 *  aggregate (one pooled divisor, satisfiable from any member) while the employer-plan
 *  family may not (each plan independently satisfies its own RMD). */
export type RmdFamily = 'ira' | 'employerPlan'

export interface AccountKindMeta {
  /** Short display name for this kind — the one place a per-kind label lives, so a UI
   *  call site (a <select> option) reads it from the registry instead of
   *  hand-listing its own copy that can drift or omit a kind. */
  label: string
  /** Which named draw contexts this kind is a member of, and at what position — order is
   *  part of membership, not a separate concern. Absent from a context's map = not drawn
   *  in that context at all (e.g. `cash`, a reserve no retirement draw touches; only a home down payment spends it). */
  drawContexts: Partial<Record<DrawContext, number>>
  rmdApplicable: boolean
  rmdFamily: RmdFamily | null
  earlyWithdrawalPenaltyRate: number
  earlyWithdrawalExempt: boolean
  feedsOrdinaryIncome: boolean
  feedsAcaMagi: boolean
  feedsIrmaaMagi: boolean
  feedsSsProvisionalIncome: boolean
  /** Whether this kind's *waterfall-drawn* (non-RMD) dollars are captured in the same year's
   *  IRMAA / SS-provisional / ACA MAGI via projection.ts's post-hoc correction, rather than
   *  only as a lagged RMD. True for every pre-tax kind, taxable (its gain share) and, for hsa,
   *  the non-medical portion only (see hsaWithdrawalSplit, src/calc/hsa.ts). */
  capturesSameYearMagi: boolean
  seppEligible: boolean
}

// ── Domain slice interfaces ──────────────────────────────────────────────────
// FireInputs extends all slices and remains a flat interface — calc functions
// and tab props are unchanged. Slices exist for organization and Zustand typing.

export interface IdentityInputs {
  currentYear: number
  lastAnnualUpdateYear: number
  /** The year the account balances were last entered or confirmed; 0 when not known. See `src/state/balancesYear.ts`. */
  balancesYear: number
  p1Name: string
  p2Name: string
  p2Enabled: BoolNum
  p1BirthYear: number
  p1Age: number
  p1RetireAge: number
  p1LifeExp: number
  p2BirthYear: number
  p2Age: number
  p2RetireAge: number
  p2LifeExp: number
}

export interface IncomeInputs {
  p1Salary: number
  p1SalaryGrowth: number
  p1SalaryCap: number
  p1Bonus: number
  /** Recurring RSU vests, per grant. No fixed maximum. */
  p1RsuGrants: RSUGrant[]
  p2Salary: number
  p2SalaryGrowth: number
  p2SalaryCap: number
  p2Bonus: number
  /** Recurring RSU vests, per grant. No fixed maximum. */
  p2RsuGrants: RSUGrant[]
  /** The career-break switch: off keeps the typed ages and income but the plan ignores them. */
  p1BreakEnabled: BoolNum
  p1BreakStartAge: number
  p1BreakEndAge: number
  p1BreakIncome: number
  p1BreakReturnSalary: number
  p2BreakEnabled: BoolNum
  p2BreakStartAge: number
  p2BreakEndAge: number
  p2BreakIncome: number
  p2BreakReturnSalary: number
}

/** A recurring RSU vest, per person — no `person` field, since the list itself
 *  (p1RsuGrants / p2RsuGrants) is already per-person. */
export interface RSUGrant {
  label: string
  /** Today's dollars — flat for the life of the grant, no growth/COLA. */
  annualVestValue: number
  startAge: number
  endAge: number
}

export interface BalanceInputs {
  p1Trad401kBalance: number
  p1TradIraBalance: number
  p1RothIraBalance: number
  /** Roth 401(k) balance. Earlier account-model versions split the legacy merged Roth
   *  balance entirely into p1RothIraBalance and gave roth401k no balance field at all, since
   *  it was universally $0 until Mega Backdoor deposits started populating it. Defaults to
   *  0 — a nonzero starting balance a user enters here is treated as 100% earnings for
   *  pro-rata purposes (no contribution-equivalent history exists for it), the same
   *  conservative direction as every other unclassified-balance default in this feature. */
  p1Roth401kBalance: number
  p1TaxableBalance: number
  p1HsaBalance: number
  p1CashBalance: number
  /** Governmental 457(b) balance — its own draw-context rank ahead of
   *  trad401k/tradIra (accounts.ts) since it carries no early-withdrawal penalty at any
   *  age, unlike those two. */
  p1457bBalance: number
  /** Solo 401(k) balance — shares trad401k/tradIra's draw-context rank and joins
   *  the 'employerPlan' RMD family (accounts.ts). */
  p1Solo401kBalance: number
  /** SEP-IRA balance — joins the 'ira' RMD family alongside tradIra. */
  p1SepIraBalance: number
  /** SIMPLE IRA balance — joins the 'ira' RMD family alongside tradIra. Its
   *  early-withdrawal penalty is time-windowed (25% in the account's first two years, 10%
   *  after) rather than the flat rate every other pre-tax kind uses — see
   *  simpleIraPenaltyRate, src/calc/selfEmployed.ts. */
  p1SimpleIraBalance: number
  p2Trad401kBalance: number
  p2TradIraBalance: number
  p2RothIraBalance: number
  p2Roth401kBalance: number
  p2TaxableBalance: number
  p2HsaBalance: number
  p2CashBalance: number
  p2457bBalance: number
  p2Solo401kBalance: number
  p2SepIraBalance: number
  p2SimpleIraBalance: number
}

export interface ContributionInputs {
  p1ContribRate: number
  p1Match: number
  /** Governmental 457(b) elective-deferral rate — a rate-of-salary field, the
   *  same shape as p1ContribRate, rather than a flat dollar amount like
   *  p1TradIraContrib: a 457(b) is a salary-deferral plan structurally identical to a
   *  401(k) (same §402(g)-referenced limit and "how much of my paycheck" mental model),
   *  not a self-directed annual deposit like a Traditional IRA. Its own limit function
   *  (eff457bLimit, projection.ts) is entirely independent of eff401kLimit's own call and
   *  result — the two plans' room stacks, it is not a shared/combined cap. */
  p1457bContribRate: number
  p1RothContrib: number
  /** Annual Traditional IRA contribution. Shares the combined irsIraLimit room with
   *  p1RothContrib — see traditionalIraRoom in src/calc/ira.ts. */
  p1TradIraContrib: number
  p1HSAEmployee: number
  p1HSAEmployer: number
  /** After-tax 401(k) contribution, promptly in-plan-converted to Roth ("Mega Backdoor
   *  Roth") — bounded by IRC §415(c) headroom above elective deferral + employer match,
   *  not the elective-deferral limit itself. See the headroom calc in calcProjection
   *  (src/calc/projection.ts) and its calcCashFlow (src/calc/cashflow.ts) mirror. */
  p1MegaBackdoorContrib: number
  p2ContribRate: number
  p2Match: number
  p2457bContribRate: number
  p2RothContrib: number
  p2TradIraContrib: number
  p2HSAEmployee: number
  p2HSAEmployer: number
  p2MegaBackdoorContrib: number
  irs401kLimit: number
  irs401kCatchupLimit: number
  irs401kSuperCatchupLimit: number
  /** Combined annual Traditional + Roth IRA contribution limit (2027: $7,500 base). Not
   *  Roth-only. */
  irsIraLimit: number
  /** IRA catch-up contribution limit, age 50+ (2027: $1,100), layered on top of
   *  irsIraLimit the same way irs401kCatchupLimit layers on irs401kLimit. */
  irsIraCatchupLimit: number
  /** IRC §415(c) combined annual-additions limit (elective deferral + employer match +
   *  after-tax contributions) — larger than irs401kLimit alone, and what actually bounds
   *  Mega Backdoor Roth headroom. */
  irs415cLimit: number
  /** HSA self-only annual contribution limit (2027: $4,500) — applied independently to
   *  each spouse when hsaCoverageType is 'self' (never shared/pooled, unlike the family
   *  limit below). See hsaContributionSplit (src/calc/hsa.ts). */
  irsHsaSelfLimit: number
  /** HSA family annual contribution limit (2027: $9,000) — the pool base when
   *  hsaCoverageType is 'family', shared across both spouses' own HSAs rather than an
   *  independent limit each. */
  irsHsaFamilyLimit: number
  /** HSA age-55+ catch-up contribution (2027: $1,000, flat and statutory — not
   *  inflation-indexed). Each spouse's own catch-up may only be contributed to that
   *  spouse's own HSA, never pooled with the shared limit above. */
  irsHsaCatchupLimit: number
}

export interface SpendingInputs {
  currentAnnualSpend: number
  /** Age-ranged spending overrides. No fixed maximum. */
  spendPhases: SpendPhase[]
  annualSpend: number
  swr: number
  guardFloor: number
  guardCeiling: number
  /** The flexible-spending rule the Monte Carlo's "with a spending rule" path runs. */
  spendRule: 'guytonKlinger' | 'abw' | 'vanguard'
  /** Real return the amortization rule assumes; 0 = each year's expected return from the plan. */
  abwReturn: number
  /** Vanguard dynamic spending: largest real raise from one year to the next; 0 = the default. */
  vanguardRaiseCap: number
  /** Vanguard dynamic spending: largest real cut from one year to the next; 0 = the default. */
  vanguardCutCap: number
}

export interface DebtInputs {
  p1DebtBalance: number
  p1DebtMonthlyPayment: number
  p1DebtRate: number
  p2DebtBalance: number
  p2DebtMonthlyPayment: number
  p2DebtRate: number
  v1Label: string
  v1LoanBalance: number
  v1MonthlyPayment: number
  v1LoanRate: number
  v2Label: string
  v2LoanBalance: number
  v2MonthlyPayment: number
  v2LoanRate: number
  homeEnabled: BoolNum
  /** 1 = the home is entered as it stands today (value, balance owed, payment, years left) instead of as a purchase.
   *  homePurchasePrice is then only the tax basis for a sale, and the down payment, rate, term, PMI % and purchase age are unused. */
  homeOwnedNow: BoolNum
  homeValueToday: number
  homeBalanceOwed: number
  /** Monthly principal and interest on a home owned now. */
  homeMonthlyPI: number
  homeYearsLeft: number
  /** Monthly private mortgage insurance on a home owned now. 0 = none. */
  homePmiMonthly: number
  homePurchasePrice: number
  homeDownPct: number
  homeMortgageRate: number
  homeMortgageTerm: number
  /** Yearly private mortgage insurance as a share of the original loan. 0 = none. */
  homePmiPct: number
  homePurchaseP1Age: number
  homePropertyTaxPct: number
  homeInsuranceMaint: number
  /** The share of homeInsuranceMaint that is homeowner's insurance. Splits the total for display; never adds to it. */
  homeInsurance: number
  homeAppreciation: number
  homeKeepAtRetire: BoolNum
  homeExtraMonthlyPayment: number
  currentAnnualRent: number
}

export type StateCode =
  | 'AL' | 'AK' | 'AZ' | 'AR' | 'CA' | 'CO' | 'CT' | 'DE' | 'DC' | 'FL'
  | 'GA' | 'HI' | 'ID' | 'IL' | 'IN' | 'IA' | 'KS' | 'KY' | 'LA' | 'ME'
  | 'MD' | 'MA' | 'MI' | 'MN' | 'MS' | 'MO' | 'MT' | 'NE' | 'NV' | 'NH'
  | 'NJ' | 'NM' | 'NY' | 'NC' | 'ND' | 'OH' | 'OK' | 'OR' | 'PA' | 'RI'
  | 'SC' | 'SD' | 'TN' | 'TX' | 'UT' | 'VT' | 'VA' | 'WA' | 'WV' | 'WI'
  | 'WY'

/** Brackets are lower bounds ("rate applies above `over`"); income below the first bound is untaxed. */
export interface StateSchedule {
  brackets: { over: number; rate: number }[]
  deduction: number
  /** The deduction shrinks by `rate` for every dollar of income over `over`, never below `floor` (default 0) */
  deductionPhaseOut?: { over: number; rate: number; floor?: number }
  /** Nonrefundable credit (dollars per return) taken off the bracket tax, floored at 0 */
  credit?: number
  /** The credit shrinks by `rate` for every dollar of income over `over` */
  creditPhaseOut?: { over: number; rate: number }
  /** The credit is lost once income passes this */
  creditAgiCap?: number
  /** Oregon's federal-tax subtraction: the federal tax liability up to `cap`, stepped down by a fifth for each `stepWidth` of income from `phaseOutOver` (zero after five steps) */
  federalTaxSubtraction?: { cap: number; phaseOutOver: number; stepWidth: number }
  /** Utah's Social Security credit: the schedule's lowest rate times the federally taxable Social Security in state income, reduced by `phaseOutRate` for every dollar of income over `phaseOutOver`; nonrefundable */
  socialSecurityCredit?: { phaseOutOver: number; phaseOutRate: number }
}

export interface StateRetirementExclusion {
  /** Age a filer must reach for their retirement income to qualify */
  minAge: number
  /** Dollars excluded per qualifying filer; unset means all of it */
  perPerson?: number
}

export interface StateTaxFigures {
  mfj: StateSchedule
  single: StateSchedule
  usesFederalStdDeduction: boolean
  taxesSocialSecurity: boolean
  /** Pension, IRA and 401(k) distributions a state leaves out of income */
  retirementExclusion?: StateRetirementExclusion
}

export interface StateTaxSnapshot {
  state: StateCode
  tableYear: number
  figures: StateTaxFigures
  base: StateTaxFigures
}

export interface TaxInputs {
  effectiveTaxRate: number
  effectiveNonStateTaxRate: number
  stateTaxRate: number
  stateTaxSelection: StateTaxSnapshot | 'custom' | null
  /** Primary's age in the year the household starts paying the state in `stateMoveSelection`; 0 = no move. */
  stateMoveAge: number
  /** The state moved to (a full snapshot, edited the same way as `stateTaxSelection`); null = no move. */
  stateMoveSelection: StateTaxSnapshot | null
  taxableGainFraction: number
  /** Qualified dividend yield on the taxable account, a share of its balance each year (part of the total return,
   *  not on top of it). Taxed at long-term capital gains rates. */
  taxableQualifiedYield: number
  /** Interest and non-qualified dividend yield on the taxable account, taxed as ordinary income. */
  taxableOrdinaryYield: number
  filingStatus: string
  stdDeductionMFJ: number
  stdDeductionSingle: number
  stdDeductionHoH: number
  /** Additional standard deduction per qualifying spouse age 65+ on a joint return (§63(f)) */
  stdDeductionAgedAddlMFJ: number
  /** Additional standard deduction for an unmarried individual age 65+ (§63(f)) */
  stdDeductionAgedAddlSingle: number
  ssWageBase: number
  /** Social Security earnings test: annual exempt amount before the full-retirement-age year */
  ssEarningsTestLower: number
  /** Social Security earnings test: annual exempt amount in the full-retirement-age year (earnings before the FRA month) */
  ssEarningsTestHigher: number
  /** MFJ bracket upper bounds (6 values; 37% bracket is always Infinity) */
  taxBracketsMFJ: [number, number, number, number, number, number]
  /** Single bracket upper bounds (6 values; 37% bracket is always Infinity) */
  taxBracketsSingle: [number, number, number, number, number, number]
  /** Head of household bracket upper bounds (6 values; 37% bracket is always Infinity) */
  taxBracketsHoH: [number, number, number, number, number, number]
  /** MFJ LTCG breakpoints [0%→15%, 15%→20%] */
  ltcgBracketsMFJ: [number, number]
  /** Single LTCG breakpoints [0%→15%, 15%→20%] */
  ltcgBracketsSingle: [number, number]
  /** Head of household LTCG breakpoints [0%→15%, 15%→20%] */
  ltcgBracketsHoH: [number, number]
  rothPhaseoutSingleLo: number
  rothPhaseoutSingleHi: number
  rothPhaseoutMFJLo: number
  rothPhaseoutMFJHi: number
  /** Traditional IRA deduction phase-out (Pub 590-A), owner covered by a workplace plan —
   *  a separate band from the Roth phase-out above; an owner not covered by a workplace
   *  plan (and whose spouse also isn't) is fully deductible regardless of income (see
   *  p1CoveredByWorkplacePlan). */
  iraDeductionPhaseoutSingleLo: number
  iraDeductionPhaseoutSingleHi: number
  iraDeductionPhaseoutMFJLo: number
  iraDeductionPhaseoutMFJHi: number
  /** Traditional IRA deduction phase-out (Pub 590-A) for an owner NOT covered by a
   *  workplace plan whose spouse IS covered — a separate, higher MFJ-only band. No
   *  single-filer equivalent. */
  iraDeductionPhaseoutSpousalMFJLo: number
  iraDeductionPhaseoutSpousalMFJHi: number
}

export interface HealthcareInputs {
  p1HCCost: number
  p1MedicareCost: number
  /** 1 = while the partner is still working, this person is covered by the partner's employer
   *  plan once retired, so they are not on the marketplace and cost nothing until the partner
   *  retires. Needs the partner enabled and still working. */
  p1CoveredByPartnerPlan: BoolNum
  p2CoveredByPartnerPlan: BoolNum
  p2HCCost: number
  p2MedicareCost: number
  acaHouseholdSize: number
  acaMAGI: number
  /** 1 = the ACA estimate uses the plan's own income; 0 = it uses the typed acaMAGI (when above 0). */
  acaMagiAuto: BoolNum
  acaStateExpanded: BoolNum
  benchmarkPremium: number
  /** Annual benchmark (SLCSP) quote for Person 1 alone at their age today, as entered in the ACA
   *  setup helper. benchmarkPremium is derived from it, aged to the enrollment year. */
  acaQuoteP1: number
  acaQuoteP2: number
  /** Annual benchmark quote for any other household members on the plan (e.g. dependents). */
  acaQuoteOther: number
  acaCapitalGains: number
  acaFPLBase: number
  acaFPLPerPerson: number
  /** Applicable Percentage Table (IRC §36B(b)(3)(A)(ii)) — household contribution cap as a
   *  share of MAGI, indexed by FPL band: [below 100%, 100–133% flat, 133% ramp start, 150%
   *  ramp end, 200% ramp end, 250% ramp end, 300–400% flat, above 400%]. See
   *  acaContribCapPct (src/calc/aca.ts) for how the 8 values map to the ramp. */
  acaCapPcts: [number, number, number, number, number, number, number, number]
  /** Real income growth assumed when indexing acaCapPcts into future years. The caps rise by
   *  premium growth (healthcareInflationExcess) ÷ this growth — set it equal to the excess to
   *  hold them at today's values. */
  acaIndexingIncomeGrowth: number
  /** Withdrawal order in a year the ACA credit is reachable. 0 = the ordinary order (taxable,
   *  pre-tax, Roth). 1 = Roth before taxable and pre-tax, so withdrawals add nothing to MAGI.
   *  2 = taxable, then Roth, ahead of any pre-tax account: only the gain share of a taxable
   *  sale counts toward MAGI. */
  acaTaxFreeFirst: 0 | 1 | 2
  /** 1 = in a year a retired person under 65 is on a working partner's employer plan (p1/p2CoveredByPartnerPlan), draw Roth before taxable and pre-tax accounts, so nothing is sold. 0 = the ordinary order. */
  coveredYearsRothFirst: BoolNum
  /** Draw pre-tax accounts before taxable and Roth in a year no ACA or partner-plan order applies. 0 (default) draws taxable first. */
  retirementPretaxFirst: BoolNum
  /** 1 = assume the Form SSA-44 "work stoppage" appeal is filed at retirement, so IRMAA for the retirement year and the year after is priced on that year's own income instead of Medicare's two-years-prior figure. 0 = strict two-year lookback. */
  irmaaLifeChangeAppeal: BoolNum
  /** Long-term care episodes — an onset age, duration, monthly cost and optional insurance offset, per person. No fixed maximum. */
  longTermCareEvents: LongTermCareEvent[]
}

/** A modelled long-term care episode: assisted living, memory care, or a nursing facility. */
export interface LongTermCareEvent {
  label: string
  /** Whose age gates the onset window. */
  person: 'p1' | 'p2'
  /** The tagged person's age when care begins. */
  onsetAge: number
  durationYears: number
  /** Today's dollars; grows with healthcareInflationExcess like every other healthcare cost. */
  monthlyCost: number
  /** A fixed policy benefit — most LTC insurance has no inflation rider, so this does not grow. */
  insuranceMonthlyBenefit: number
}

export interface InvestmentInputs {
  returnAccum: number
  returnRetire: number
  inflation: number
  returnStdDev: number
  /** Healthcare cost growth above general inflation (real, %/yr). 0 holds costs flat, same as every other real-dollar figure in the model. */
  healthcareInflationExcess: number
  /** Insurance, maintenance and rent growth above general inflation (real, %/yr). Property tax is unaffected — it is pegged to the purchase price for a separate reason. */
  housingInflationExcess: number
  /** Desired minimum portfolio value at life expectancy, in today's dollars. Monte Carlo
   *  "success" means finishing at or above this, not merely above zero — 0 (the default)
   *  reproduces the old "any money left" definition. */
  bequestTarget: number
}

export interface LifeEventInputs {
  /** One-time expenses keyed to a Person 1 age. No fixed maximum. */
  lifeExpenses: LifeExpense[]
  /** One-time inflows — inheritances, gifts, a business sale — keyed to a Person 1 age.
   *  The structural mirror of lifeExpenses. No fixed maximum. */
  windfalls: Windfall[]
  survivorSpendPct: number
  /** Life-insurance switch: off keeps the typed benefit but no payout is modelled. */
  p1LifeInsEnabled: BoolNum
  p2LifeInsEnabled: BoolNum
  p1LifeInsuranceBenefit: number
  p2LifeInsuranceBenefit: number
  /** The last age the cover pays at, that age included. 0 means the person's retirement age. */
  p1LifeInsEndAge: number
  p2LifeInsEndAge: number
}

/** A one-time inflow — an inheritance, a gift, a business sale. */
export interface Windfall {
  label: string
  amount: number
  /** Whose age `age` is, and whose taxable account the money lands in. */
  person: 'p1' | 'p2'
  age: number
  /** Most inheritances of after-tax assets are not themselves taxable income (the
   *  decedent's estate, if any, settles that separately). Default false; check the box for
   *  a taxable inflow — e.g. an inherited taxable brokerage account without a full basis
   *  step-up. An inherited traditional or Roth IRA/401(k)/other retirement account should
   *  use `InheritedIraEntry` instead (below), which models its real forced distribution
   *  schedule rather than a one-time inflow. */
  taxable: BoolNum
}

/**
 * Numbered scalars written by v0.1.x. Read once when an old file is loaded, folded into
 * `spendPhases` / `lifeExpenses`, and never written back. Optional so legacy JSON still
 * type-checks; nothing in the app should read these directly.
 *
 * @deprecated use `spendPhases` and `lifeExpenses`
 */
export interface LegacyNumberedInputs {
  spendPhase1Label?: string
  spendPhase1Amount?: number
  spendPhase1StartAge?: number
  spendPhase1EndAge?: number
  spendPhase2Label?: string
  spendPhase2Amount?: number
  spendPhase2StartAge?: number
  spendPhase2EndAge?: number
  spendPhase3Label?: string
  spendPhase3Amount?: number
  spendPhase3StartAge?: number
  spendPhase3EndAge?: number
  exp1Label?: string
  exp1Amount?: number
  exp1P1Age?: number
  exp2Label?: string
  exp2Amount?: number
  exp2P1Age?: number
  exp3Label?: string
  exp3Amount?: number
  exp3P1Age?: number
}

export interface SocialSecurityInputs {
  p1SS: number
  p1SSAge: number
  p2SS: number
  p2SSAge: number
  /** Calendar year a trust-fund shortfall starts cutting every Social Security payment (own,
   *  spousal and survivor, already collecting or not). No cut when ssCutEnabled is off or the
   *  year is 0; a non-finite or negative value is also treated as no cut. */
  ssCutYear: number
  /** Switch for the benefit cut: off keeps the typed year and share but the plan applies no cut. */
  ssCutEnabled: BoolNum
  /** Share of each benefit still paid from ssCutYear on, a 0-1 fraction held to [0, 1].
   *  Only read when ssCutYear is set; a non-finite or negative value means no cut. */
  ssCutPayablePct: number
  /** Defined-benefit pensions, annuities the household already holds, or any other fixed
   *  income stream. No fixed maximum. */
  pensions: Pension[]
}

/** A defined-benefit pension or other fixed income stream, per person. */
export interface Pension {
  label: string
  /** Whose age gates the start date. */
  person: 'p1' | 'p2'
  /** Today's dollars — what this pension would pay if it started this year. */
  monthlyAmount: number
  /** The tagged person's age when payments begin. */
  startAge: number
  /**
   * Fraction of CPI the pension keeps up with (0–1+). 0 is a fixed nominal pension —
   * the common case for private plans — which erodes in real terms as inflation compounds.
   * 1 fully tracks inflation and holds its real value flat, matching the "today's dollars"
   * convention used everywhere else in this model.
   */
  colaPct: number
  /** Share (0–1) continuing to the surviving partner after this person's death. Used by the
   *  main projection from the year after the first partner passes their life expectancy, and
   *  by Survivor Planning for a death at retirement. */
  survivorContinuationPct: number
}

export interface RothConversionInputs {
  /** How a converting year is sized. 'fixed' converts each person's own amount; 'fill' solves the
   *  household's year against `rothConvertFillTarget` and splits it, larger pre-tax balance first. */
  rothMode: 'fill' | 'fixed'
  /** Each person's own conversion: a switch, a window on their own age and (in 'fixed' mode) the
   *  amount converted from their pre-tax 401(k) each year. Off keeps the typed values unused. */
  p1RothConvertOn: BoolNum
  p1RothConvertStartAge: number
  p1RothConvertEndAge: number
  p1RothConvertAmt: number
  p2RothConvertOn: BoolNum
  p2RothConvertStartAge: number
  p2RothConvertEndAge: number
  p2RothConvertAmt: number
  /** Fill-to-target mode: each year converts up to this much ordinary income (same basis as
   *  the provisional-income test, before the standard deduction), capped by the ACA
   *  subsidy cliff if a benchmark premium is on file. Used only when `rothMode` is 'fill'. */
  rothConvertFillTarget: number
  /** With fill-to-target on, also keep each year's MAGI at or under the first IRMAA tier in any year that would set a
   *  Medicare premium (someone alive is 65 or older two years later). 0 (default) leaves IRMAA out of the search. */
  rothConvertIrmaaCap: BoolNum
  /** 0% long-term gain harvesting: in a retired year the engine settles exactly, sell and rebuy taxable shares to
   *  realise gain up to the top of the 0% LTCG band (stopping at the ACA 400% FPL cliff while a marketplace plan is
   *  priced), after the year's conversions. Resets basis; no cash moves. */
  gainHarvestOn: BoolNum
}

/** One dated entry in a person's Roth conversion ledger — written when a conversion happens
 *  (backdoor Roth included) and consumed for FIFO per-conversion 5-year-clock ordering.
 *  `taxable: 0` = converted nondeductible basis (backdoor Roth) — no 5-year recapture
 *  penalty regardless of the clock. `taxable: 1` = converted pre-tax IRA/401(k) money — the
 *  standard recapture penalty applies. A single pro-rata conversion can produce one entry of
 *  each kind (see applyTradIraConversion in src/calc/ira.ts) since a mixed-basis dollar
 *  amount can't be described by one flag. */
export interface RothConversionEntry {
  amount: number
  year: number
  taxable: BoolNum
}

export interface TraditionalIraInputs {
  /** Cumulative nondeductible basis (Form 8606), user-entered from their own filing
   *  history. Defaults to 0 — understates the tax-free portion of a distribution rather
   *  than overstating it, the same conservative-default direction used throughout this
   *  feature. */
  p1TradIraBasis: number
  p2TradIraBasis: number
  /** Annual amount converted from Traditional IRA to Roth IRA (e.g. a backdoor Roth
   *  conversion) — distinct from rothConvertAmt, which converts from trad401k only. */
  p1TradIraConvertAmt: number
  p2TradIraConvertAmt: number
  p1RothConversions: RothConversionEntry[]
  p2RothConversions: RothConversionEntry[]
  /** Whether this person is an active participant in a workplace retirement plan (401k,
   *  403b, etc.) this year — gates the Traditional IRA deduction phase-out (Pub 590-A),
   *  a separate rule from the Roth contribution phase-out. Not covered AND the spouse
   *  isn't either = fully deductible regardless of income; not covered but the spouse IS
   *  covered uses a separate, higher spousal band instead. Defaults to covered (1) — the
   *  conservative direction, same as basis defaulting to $0. */
  p1CoveredByWorkplacePlan: BoolNum
  /** Rule of 55 (§72(t)(2)(A)(v)): left the employer in or after the year they turn 55, so the 401(k) skips the 10% penalty. Needs a retirement age of 55 or later. */
  p1Rule55: BoolNum
  p2CoveredByWorkplacePlan: BoolNum
  p2Rule55: BoolNum
  /** Amount of this year's Traditional IRA distribution attributed to the first-time-
   *  homebuyer early-withdrawal exception (IRC §72(t)(2)(F)) — a flat per-year input
   *  (mirrors the flat-scalar-per-year shape of sepp72tAnnualAmount), but the underlying
   *  exception is a $10,000 *lifetime* allowance: projection.ts tracks a running
   *  remaining-balance across loop years so it is actually enforced once, not once per
   *  year this field is set. */
  p1IraFirstHomeBuyerAmt: number
  p2IraFirstHomeBuyerAmt: number
  /** Amount attributed to qualified higher-education expenses (IRC §72(t)(2)(E)) — no cap. */
  p1IraHigherEdAmt: number
  p2IraHigherEdAmt: number
  /** Amount attributed to unreimbursed medical expenses exceeding 7.5% of AGI (IRC
   *  §72(t)(2)(B)) — self-certified; the app does not cross-check against a modeled AGI. */
  p1IraMedicalAmt: number
  p2IraMedicalAmt: number
  /** Amount attributed to health insurance premiums while collecting unemployment
   *  compensation for 12+ consecutive weeks (IRC §72(t)(2)(D)). */
  p1IraHealthInsUnemployedAmt: number
  p2IraHealthInsUnemployedAmt: number
}

/** HSA real tax treatment. hsaCoverageType is genuinely household-level (not
 *  p1.../p2... prefixed, unlike every other field in this file) — the family contribution
 *  limit is shared across both spouses' own HSAs, so a single flag governs both (see
 *  hsaContributionSplit, src/calc/hsa.ts). The qualified-medical-spend fields are
 *  per-person, matching p1HCCost/p1MedicareCost's convention — and are genuinely new, not
 *  derived from either: pre-65 ACA premiums (p1HCCost) are never HSA-qualified, while
 *  post-65 Medicare premiums (p1MedicareCost) are, so deriving from one field alone would
 *  misrepresent the pre-65 window this app is built around. */
export interface HsaInputs {
  hsaCoverageType: 'self' | 'family'
  /** This year's expected qualified-medical spending intended to be reimbursed from this
   *  person's own HSA — the threshold hsaWithdrawalSplit (src/calc/hsa.ts) uses to split
   *  an HSA distribution into tax/penalty-free medical vs. ordinary-income non-medical.
   *  Defaults to 0 (conservative — treats a withdrawal as fully non-medical until the user
   *  says otherwise), same direction as p1TradIraBasis defaulting to 0. */
  p1HSAQualifiedMedicalSpend: number
  p2HSAQualifiedMedicalSpend: number
}

/** Governmental 457(b) plan inputs beyond the balance/contribution-rate fields
 *  already on BalanceInputs/ContributionInputs. Both anchor the IRC §457(b)(3)
 *  final-three-years special catch-up (eff457bLimit, projection.ts) — the three years
 *  ending immediately before the year the participant reaches normalRetirementAge, in
 *  lieu of (not stacked with) the standard age-50+/age-60-63 catch-up tiers in those
 *  years. */
export interface Plan457bInputs {
  /** Plan-defined normal retirement age — distinct from p1RetireAge/p2RetireAge (the
   *  user's own planned FIRE date), since the two rarely coincide and only the plan's own
   *  NRA anchors the special-catch-up window. Defaults to 65 (the common governmental-plan
   *  NRA) — safe even for a user who never sets this, since the ceiling formula
   *  (min(2 × irs401kLimit, irs401kLimit + underutilizedRoom)) reduces to the standard
   *  limit regardless of NRA whenever underutilizedRoom is 0, its own default. */
  p1NormalRetirementAge: number
  p2NormalRetirementAge: number
  /** Cumulative historical underutilized 457(b) deferral room, user-entered — the real
   *  basis IRC §457(b)(3)'s special catch-up is capped by. Defaults to 0: no special
   *  catch-up boost is available until the user enters a real figure, the same
   *  conservative/understating-the-lever direction as every other historical-basis field
   *  this feature introduced (p1TradIraBasis, p1RothContribBasis, …). */
  p1457bUnderutilizedRoom: number
  p2457bUnderutilizedRoom: number
}

/** Self-employed retirement plan inputs (Solo 401(k), SEP-IRA, SIMPLE IRA) beyond
 *  the balance fields already on BalanceInputs. `p1NetSEEarnings`/`p2NetSEEarnings` is
 *  net earnings from
 *  self-employment (§1402(a), after the SE-tax deduction), the common compensation basis
 *  all three kinds compute their contribution ceilings from. Deliberately **not** derived
 *  from `p1Salary`: reusing salary as a self-employment-income
 *  proxy would silently misstate every downstream contribution-limit calculation for a
 *  number this codebase has no way to compute from an existing field (analogous to why
 *  `sepp72tSourceKind` is its own input rather than an inferred one). A flat dollar amount
 *  the user reports directly, defaulting to 0 — no contribution from any of the three
 *  kinds below until a real figure is entered. */
export interface SelfEmployedInputs {
  p1NetSEEarnings: number
  p2NetSEEarnings: number
  /** Solo 401(k) employee elective-deferral rate, of p1NetSEEarnings — the same
   *  rate-of-earnings shape as p1ContribRate/p1457bContribRate, since a Solo 401(k)'s
   *  employee side is structurally identical to any other 401(k). Capped by the standard
   *  401k limit (eff401kLimit); the employer side is p1SEEmployerRate below. */
  p1Solo401kContribRate: number
  p2Solo401kContribRate: number
  /** Employer contribution to a Solo 401(k) or SEP-IRA, as a share of net self-employment
   *  earnings after half the SE tax. 0 means none; absent means the 20% legal maximum
   *  (seEmployerRate, src/calc/selfEmployed.ts). */
  p1SEEmployerRate: number
  p2SEEmployerRate: number
  /** SIMPLE IRA elective deferral, a flat dollar amount rather than a rate — real-world
   *  SIMPLE plan documents express the deferral election this way, unlike a 401(k)'s
   *  percent-of-salary convention. Capped by effSimpleLimit (src/calc/selfEmployed.ts). */
  p1SimpleContrib: number
  p2SimpleContrib: number
  /** SIMPLE IRA's mandatory employer contribution rate, applied to p1NetSEEarnings — a
   *  required plan feature (3% match or 2% nonelective, employer's choice annually), not
   *  an optional benefit, so this defaults to SIMPLE_DEFAULT_MATCH_RATE (3%) rather than
   *  $0, the same way a real SIMPLE plan cannot simply omit an employer contribution.
   *  Modeled as one overridable rate (mirroring p1Match's own unconditional
   *  rate-times-compensation shape) rather than a match-vs-nonelective toggle — both real
   *  options are "apply a rate to compensation," and the app has no per-scenario manual
   *  employer-election UI for any other kind either. */
  p1SimpleMatchRate: number
  p2SimpleMatchRate: number
  /** Year of this person's first contribution to their SIMPLE IRA — anchors the 2-year
   *  window during which the early-withdrawal penalty is 25% instead of the standard 10%
   *  (IRC §72(t)(6); see simpleIraPenaltyRate, src/calc/selfEmployed.ts). Defaults to the
   *  current year, i.e. "still inside the 2-year window" until the user enters their real
   *  first-contribution year — the conservative direction, same as every other
   *  first-contribution-year default in this feature (p1RothFirstContributionYear). */
  p1SimpleFirstContribYear: number
  p2SimpleFirstContribYear: number
  /** SIMPLE IRA base elective-deferral limit (2027: $17,500) — genuinely new fields, not a
   *  reuse of irs401kLimit or any other existing constant; SIMPLE's figures are
   *  statutorily distinct. */
  irsSimpleLimit: number
  /** SIMPLE IRA standard age-50+ catch-up (2027: $4,000). */
  irsSimpleCatchupLimit: number
  /** SIMPLE IRA ages-60–63 catch-up (2027: $5,250) — replaces, rather than stacks with,
   *  the standard catch-up above for that age band (effSimpleLimit,
   *  src/calc/selfEmployed.ts) — unlike eff401kLimit's own super catch-up, which stacks. */
  irsSimpleSuperCatchupLimit: number
  /** IRC §401(a)(17) annual compensation limit (2027: $375,000) — caps the earnings figure
   *  a SEP-IRA's employer-contribution percentage is applied to, before the §415(c) dollar
   *  limit (irs415cLimit, already present, reused directly — no separate SEP-only cap
   *  field) is applied a second time. */
  irs401aSeventeenLimit: number
}

/** Non-qualified deferred comp (NQDC) — an array of deferral elections per person,
 *  each with its own fixed distribution schedule set at election time (real IRC §409A
 *  constraint: no early access, no employer- or engine-chosen timing). Modeled the same
 *  way as `pensions`/`windfalls` above — a per-year income term computed directly from the
 *  array (`nqdcPaymentForYear`, src/calc/projection.ts) — deliberately **not** a member of
 *  `AccountKind`/`ACCOUNT_KINDS`: that registry exists for kinds whose distribution timing
 *  the engine itself resolves mid-row from a waterfall, which is exactly what NQDC's
 *  fixed, user-set schedule is not. No IRS contribution limit
 *  and no vesting/forfeiture modeling — both explicit scope exclusions, not
 *  omissions; deferred amounts are assumed fully vested/committed once contributed. */
export interface NqdcInputs {
  p1NqdcDeferrals: NqdcDeferral[]
  p2NqdcDeferrals: NqdcDeferral[]
}

/** Inherited IRA — an array of inherited accounts per person, each with its own
 *  tracked, compounding balance and a legally-forced distribution schedule the beneficiary
 *  has no discretion over. Deliberately **not** a member of `AccountKind`/`ACCOUNT_KINDS`
 *  for the same reason NQDC isn't (accounts.ts's own AccountBalances doc comment names
 *  both): the registry exists for kinds whose distribution timing the engine itself
 *  resolves mid-row from a waterfall, and an inherited account's year-N required amount is
 *  computable at the start of the row from the entry's own balance and divisor — no
 *  waterfall-timing ambiguity to resolve. Modeled like NqdcDeferral (a per-year term
 *  computed directly from the array, summed into the same accumulator pensionIncome/
 *  windfallAmt/nqdcIncome already feed) but with its own tracked balance layered on top —
 *  see inheritedIraDistributionForYear, src/calc/inheritedIra.ts, for the two distribution
 *  regimes' math and citations. Never subject to the beneficiary's own 10%
 *  early-withdrawal penalty regardless of age — falls out for free from never being a
 *  waterfall member, so no penalty-exemption flag is needed anywhere for this kind. */
export interface InheritedIraInputs {
  p1InheritedIraEntries: InheritedIraEntry[]
  p2InheritedIraEntries: InheritedIraEntry[]
}

/** A single inherited IRA (or inherited employer-plan rollover) — one decedent's account,
 *  one beneficiary. `hadBegunRMDs` is the required switch between the 10-year rule's two
 *  materially different income profiles (annual RMDs during the window vs. free-form until
 *  year 10) — a required part of the shape, not an inference. */
export interface InheritedIraEntry {
  label: string
  /** Current balance — the beneficiary's own starting point for this projection, already
   *  net of any real-world distributions taken before today (this app has no historical
   *  per-year ledger for this kind, the same convention every other current-balance field
   *  in this app already uses). Compounds forward each year at the same real-return
   *  assumption every other account balance uses, minus that year's required distribution. */
  balance: number
  /** Calendar year the original owner (decedent) died — anchors the distribution window.
   *  The first required distribution falls in decedentDeathYear + 1 (real law: the
   *  calendar year after death), so died 2024 -> first distribution 2025. */
  decedentDeathYear: number
  /** Traditional distributions feed ordinary income (and therefore all 5 income/MAGI
   *  bases); Roth distributions feed none of them, though the balance still depletes on
   *  the same forced schedule either way. */
  sourceType: 'traditional' | 'roth'
  /** '10-year': the SECURE Act's default for most non-spouse beneficiaries — full
   *  distribution by year 10, with annual RMDs during the window too if hadBegunRMDs.
   *  'stretch': eligible-designated-beneficiary treatment (spouse, minor child,
   *  disabled/chronically-ill beneficiary, or a beneficiary <10 years younger) — ordinary
   *  single-life-expectancy RMDs indefinitely, no forced final-year emptying. */
  rule: '10-year' | 'stretch'
  /** Whether the decedent had reached their own required beginning date before death —
   *  the switch between annual-RMDs-plus-year-10-emptying (true) and free-form-by-year-10
   *  (false) under the 10-year rule. Ignored for the stretch rule (always annual RMDs).
   *  Defaults to 1 (true) — the more restrictive, earlier-taxation assumption (annual RMDs
   *  required rather than 9 years of assumed $0 distributions), the same "assume the
   *  less-favorable case until told otherwise" direction as p1CoveredByWorkplacePlan
   *  defaulting to covered, so an unset entry doesn't silently understate years 1-9 tax
   *  exposure the way the free-form case's own modeled simplification would (see
   *  inheritedIraDistributionForYear's doc comment). */
  hadBegunRMDs: BoolNum
}

/** A single non-qualified deferred comp election: one deferred amount, paid out in full in
 *  one calendar year. Real §409A elections specify a distribution *year*, not an age
 *  (unlike Pension's age-anchored `startAge` or Windfall's `p1Age`), so this anchors on
 *  `payoutYear` instead — the natural convention for how an executive's own comp documents
 *  already describe the election. Modeled as a single lump-sum payout (mirroring
 *  `Windfall`), not a multi-year installment schedule: a multi-year payout is modeled as
 *  one election per payout year. */
export interface NqdcDeferral {
  label: string
  amount: number
  payoutYear: number
}

/** Roth withdrawal-ordering inputs. rothIra's real ordering rule (contributions, then
 *  conversions oldest-year-first, then earnings) needs a cumulative contribution-basis
 *  figure and an account-level first-contribution year on top of the conversion ledger
 *  (p1RothConversions) — roth401k needs neither, since its pro-rata
 *  split is derived entirely from its own running contribution-equivalent total, tracked
 *  internally by the projection loop rather than as a user-entered figure (Mega Backdoor
 *  deposits are the only source of roth401k contribution-equivalent dollars, and the engine
 *  already knows every dollar it itself deposits). */
export interface RothOrderingInputs {
  /** Cumulative Roth IRA contribution basis (ordinary contributions, not conversions),
   *  user-entered from their own contribution history. Defaults to 0 — until set, the
   *  engine treats the whole balance as unclassified (conversions/earnings only) for
   *  ordering purposes, the conservative direction: it overstates tax/penalty exposure on
   *  an early non-qualified withdrawal rather than understating it. */
  p1RothContribBasis: number
  p2RothContribBasis: number
  /** Year of the owner's first-ever Roth IRA contribution — anchors the account-level 5-year
   *  qualified-distribution clock (distinct from each conversion's own 5-year clock in the
   *  ledger). Defaults to the current year, i.e. "not yet satisfied" until the user enters
   *  their real first-contribution year — the same conservative default direction as the
   *  basis field above. */
  p1RothFirstContributionYear: number
  p2RothFirstContributionYear: number
}

export interface BridgeInputs {
  /** Part-time or consulting income between retirement and Social Security, per person. The
   *  start/end ages are that person's own age. */
  /** Switch per person: off keeps the amount and ages typed but the plan counts no bridge income. */
  p1BridgeEnabled: BoolNum
  p1BridgeIncome: number
  /** 'wage' = W-2 employee (6.2% + 1.45% payroll tax). Anything else, including absent on old
   *  saved data, is self-employment (consulting, freelance, 1099): 15.3% on 92.35% of the
   *  amount, with half deducted from income. Either way the income is ordinary income. */
  p1BridgeType: 'selfEmployed' | 'wage'
  p1BridgeStartAge: number
  p1BridgeEndAge: number
  p2BridgeEnabled: BoolNum
  p2BridgeIncome: number
  p2BridgeType: 'selfEmployed' | 'wage'
  p2BridgeStartAge: number
  p2BridgeEndAge: number
}

export interface SEPPInputs {
  /** Whether 72(t) SEPP is active */
  sepp72tEnabled: BoolNum
  /** Whose pre-tax account the series draws from and whose age gates it. Anything but 'p2'
   *  (including absent on old saved data) means Person 1. */
  sepp72tPerson: 'p1' | 'p2'
  /** Age at which SEPP payments begin (must be < 59.5) — the owner's age */
  sepp72tStartAge: number
  /** Annual SEPP payment amount (Fixed Amortization method — user-computed) */
  sepp72tAnnualAmount: number
  /** Account balance at SEPP start (reference only — used in calculator panel) */
  sepp72tAccountBalance: number
  /** Applicable federal rate used in SEPP calculator */
  sepp72tAFR: number
  /** Which pre-tax account the SEPP series is designated against — a 72(t) series is a
   *  single-account commitment (busting it carries a retroactive-penalty consequence), so
   *  the source is a selector, not "whichever account has money." Restricted at runtime to
   *  SEPP-eligible kinds (accounts.ts, seppEligible); defaults (absent/undefined on old
   *  saved data) to 'trad401k'. */
  sepp72tSourceKind: AccountKind
}

export interface IRMAAInputs {
  /** MAGI thresholds for MFJ that trigger each IRMAA tier — 5 values, matching Medicare's 5 surcharge tiers */
  irmaaMFJThresholds: [number, number, number, number, number]
  /** MAGI thresholds for Single that trigger each IRMAA tier — 5 values */
  irmaaSingleThresholds: [number, number, number, number, number]
  /** Monthly Part B surcharge per person for each of the 6 levels (base + 5 surcharge tiers) */
  irmaaPartBSurcharges: [number, number, number, number, number, number]
  /** Monthly Part D surcharge per person for each of the 6 levels (base + 5 surcharge tiers) */
  irmaaPartDSurcharges: [number, number, number, number, number, number]
}

// ── Core state ───────────────────────────────────────────────────────────────

/** Complete flat state object for a FIRE plan. Extends all domain slices. */
export interface FireInputs extends
  IdentityInputs,
  IncomeInputs,
  BalanceInputs,
  ContributionInputs,
  SpendingInputs,
  DebtInputs,
  TaxInputs,
  HealthcareInputs,
  InvestmentInputs,
  LifeEventInputs,
  SocialSecurityInputs,
  RothConversionInputs,
  TraditionalIraInputs,
  HsaInputs,
  Plan457bInputs,
  SelfEmployedInputs,
  NqdcInputs,
  InheritedIraInputs,
  RothOrderingInputs,
  BridgeInputs,
  SEPPInputs,
  IRMAAInputs,
  LegacyNumberedInputs {}

/** Read-only view of FireInputs passed to all pure calc functions. */
export type CalcInputs = Readonly<FireInputs>

// ── Calc return types ────────────────────────────────────────────────────────

/** One row of the year-by-year projection returned by calcProjection(). */
export interface ProjectionRow {
  year: number
  p1age: number
  p2age: number
  phase: string

  p1Salary: number
  p2Salary: number

  p1k401: number
  p1TradIra: number
  p1Roth: number
  p1Taxable: number
  p1HSA: number
  p1Cash: number
  p1457b: number
  p1Solo401k: number
  p1SepIra: number
  p1SimpleIra: number
  p2k401: number
  p2TradIra: number
  p2Roth: number
  p2Taxable: number
  p2HSA: number
  p2Cash: number
  p2457b: number
  p2Solo401k: number
  p2SepIra: number
  p2SimpleIra: number
  /** Sums the four invested accounts plus cash — includes cash, unlike the FireInputs field of the same name. */
  p1Total: number
  p2Total: number
  combined: number

  fireTarget: number
  pctFunded: number

  netDraw: number
  grossNeed: number

  p1ss: number
  p2ss: number
  /** Benefit the Social Security retirement earnings test withheld this year (not included in p1ss / p2ss). */
  p1ssWithheld: number
  p2ssWithheld: number
  /** Earnings the earnings test counts for each person this year, claimed or not. */
  p1TestEarnings: number
  p2TestEarnings: number
  /** Sum of all active pensions this year, before tax. */
  pensionIncome: number
  pensionLabels: string
  /** Sum of all NQDC elections scheduled to pay out in exactly this calendar year — fixed
   *  at election time (see NqdcDeferral), unlike pensionIncome's ongoing per-age payment.
   *  $0 in every other year for a given election. */
  nqdcIncome: number
  nqdcLabels: string
  /** Combined ordinary-income-feeding (traditional-source only) inherited IRA distribution
   *  this year, across both people and every entry — 0 for a Roth-sourced entry's own
   *  distribution even though that distribution still happened (see p1InheritedIraDist/
   *  p2InheritedIraDist below, which report the total regardless of source). */
  inheritedIraIncome: number
  inheritedIraLabels: string
  /** Total inherited IRA distribution this year, all entries and all source types
   *  (taxable + tax-free) — what actually left each person's own tracked balance. */
  p1InheritedIraDist: number
  p2InheritedIraDist: number
  /** Combined remaining inherited IRA balance across all of this person's entries, as of
   *  this row's end. Reported separately from p1Total/p2Total/combined, not folded into
   *  them — this kind deliberately bypasses the tracked AccountBalances map (see
   *  InheritedIraInputs), so its balance isn't part of the waterfall's own net-worth sum;
   *  once distributed, the after-tax proceeds land in the taxable balance and are counted
   *  there as normal. */
  p1InheritedIraBalance: number
  p2InheritedIraBalance: number
  p1hc: number
  p2hc: number
  totalHC: number

  /** The 401(k) ladder's conversion this year, and its federal tax. IRA conversions are in iraConvTaxable / iraConvTaxCost. */
  rothConvAmt: number
  convTaxCost: number
  /** The taxable part of the year's Traditional IRA → Roth conversions (both people), and its federal tax. Present only in
   *  a year with some, so other plans' rows and CSV export are unchanged. */
  iraConvTaxable?: number
  iraConvTaxCost?: number

  /** This row's own Traditional IRA → Roth conversion ledger entries (empty most years) —
   *  the engine's actual simulated backdoor-Roth conversions, as opposed to
   *  p1RothConversions/p2RothConversions on FireInputs, which is the user's entered
   *  history. */
  p1TradIraConversions: RothConversionEntry[]
  p2TradIraConversions: RothConversionEntry[]

  p1ret: boolean
  p2ret: boolean
  bothRet: boolean
  p1InBreak: boolean
  p2InBreak: boolean

  p1debt: number
  p2debt: number
  totalDebt: number
  p1debtPmt: number
  p2debtPmt: number
  totalDebtPmt: number

  v1debt: number
  v2debt: number
  totalVehicleDebt: number
  v1debtPmt: number
  v2debtPmt: number
  totalVehiclePmt: number

  expThisYear: number
  expLabels: string

  /** Gross, before any tax owed on a taxable windfall. */
  windfallAmt: number
  windfallLabels: string

  /** Net of any insurance offset. Included in grossNeed/netDraw, unlike one-time life expenses. */
  ltcCost: number
  ltcLabels: string

  homeEquity: number
  annualHousingCost: number

  bridgeAmt: number
  p1bonusAmt: number
  p2bonusAmt: number
  p1RSUAmt: number
  p2RSUAmt: number
  p1MegaBackdoorAmt: number
  p2MegaBackdoorAmt: number

  effectiveSpend: number
  spendPhaseLabel: string

  availableForRoth: number
  rothDemand: number
  savingsGap: number

  p1Rmd: number
  p2Rmd: number
  totalRmd: number
  /** The blended federal + state rate this row taxes ordinary draws and RMDs at: the
   *  retirement rate on this year's need once anyone is retired, else the working rate. */
  retTaxRate: number

  ltcgTax: number
  ordinaryTax: number
  ssTax: number
  /** Net Investment Income Tax (IRC §1411), 3.8% on investment income above the MAGI threshold. */
  niit: number
  /** Qualified dividends and ordinary yield (interest, non-qualified dividends) the taxable account paid this year.
   *  Present only on a plan with a yield set, so other plans' rows and CSV export are unchanged. */
  qualifiedDividends?: number
  ordinaryYield?: number
  /** Long-term gain realised this year by 0% gain harvesting (shares sold and rebought). Present only on a plan with
   *  harvesting on, so other plans' rows and CSV export are unchanged. */
  gainHarvested?: number
  /** Set from the year after this partner passes their life expectancy: the household is the other partner alone, filing single. Absent while both are alive and on every row of a plan whose partners are not modelled as a married couple. */
  deceased?: 'p1' | 'p2'
  /** Life insurance paid to the survivor, in the first row after the death. Present only in that row. */
  lifeInsurance?: number
  /** Home-sale proceeds invested when the first person retires, after the tax held back. Present only in the sale year. */
  homeSaleProceeds?: number
  /** Cash that paid part or all of a home's down payment. Present only in the purchase year. */
  downPaymentCash?: number
  /** Net change in the portfolio from the year's flows before growth (deposits minus every draw, unfunded shortfalls included); what the Monte Carlo run replays. Absent on rows built by hand. */
  mcFlow?: number
  /** Spending and taxes the accounts could not cover this year (a shortfall the plan leaves unfunded, e.g. while cash sits outside the draw order). Absent on rows built by hand. */
  unfunded?: number
  /** Taxable dollars drawn from the 72(t) series' account beyond the series this year, which in real life would break the series; 0 outside the window. Absent on rows built by hand. */
  seppExcess?: number
  /** §72(t)(4) recapture charged in the year the 72(t) series breaks: the 10% on every earlier penalty-free payment (in earlyWithdrawalPenalty too). */
  seppRecapture?: number
  irmaaSurcharge: number
  /** This row's own-year MAGI as Medicare sees it, after the same-year settlement
   *  (projection.ts step7bSettleYear) — the settled figure, not the
   *  first estimate. Medicare prices IRMAA two years later from it, so a row's
   *  irmaaSurcharge is priced from the irmaaMagi two rows earlier (the retirement year and the
   *  year after use their own year's figure when irmaaLifeChangeAppeal is on, as do the
   *  first two years of the projection, which have no earlier history). */
  irmaaMagi: number
  earlyWithdrawalPenalty: number
  /** Marketplace premium at the year's settled MAGI less the one the net draw was sized on: positive when the year's own
   *  withdrawals cost credit, negative when they earn it. */
  acaCorrectionDelta: number
  /** True when at least one person is retired and under 65 this row, i.e. on (or shopping
   *  for) a marketplace plan. Every aca* figure below is 0 when false. */
  acaApplies: boolean
  /** Per person: retired, under 65 and not covered by the partner's employer plan, so on the
   *  marketplace this row. */
  p1OnAca: boolean
  p2OnAca: boolean
  /** Wages, bonuses and RSU vesting still counted in this row's ACA MAGI (both people, each
   *  zeroed from their own retirement age). */
  acaWages: number
  /** This row's household ACA MAGI after the same-year settlement: the figure the premium
   *  schedule was applied to. */
  acaMagi: number
  /** acaMagi ÷ the household poverty line (1.0 = 100% FPL). */
  acaFplPct: number
  /** Required-contribution share of MAGI at that FPL; 0 outside the 100–400% credit range. */
  acaCapPct: number
  /** Premium tax credit, healthcare-growth adjusted. 0 with no benchmark premium on file or
   *  outside the credit range. */
  acaSubsidy: number
  /** Net marketplace premium after the credit (0 for Medicaid-zone incomes in an expansion
   *  state), healthcare-growth adjusted. 0 with no benchmark premium on file. */
  acaNetPremium: number
  /** True when this row drew in the ACA-protecting order chosen by acaTaxFreeFirst (Roth first, or taxable then Roth, ahead of pre-tax accounts), or Roth first on a partner's plan (coveredYearsRothFirst). */
  acaTaxFreeFirst: boolean
  /** Additive-only state income tax from the five paths no other column contains: the 401(k)
   *  ladder conversion, per-person Traditional IRA → Roth conversions, taxable-draw gains,
   *  and the home-sale gain above §121. State tax on ordinary income/SS/pensions/draws stays
   *  inside ordinaryTax/ssTax etc. $0 under Custom or unset. */
  addlStateTax: number
  /** The 401(k) conversion ladder's share of addlStateTax — the state twin of convTaxCost,
   *  which is ladder-only. A breakdown; never added to addlStateTax. */
  convStateTax: number
}

/** A pre-retirement spending phase with age bounds. */
export interface SpendPhase {
  label: string
  amount: number
  startAge: number
  endAge: number
}

/** A one-time life expense keyed to its owner's age. */
export interface LifeExpense {
  label: string
  amount: number
  /** Whose age `age` is. */
  person: 'p1' | 'p2'
  age: number
}

/** 'normal' draws i.i.d. returns from a normal distribution (mean/std from plan inputs).
 *  'historicalBlock' resamples MC_BOOTSTRAP_BLOCK_LENGTH-year contiguous blocks from real
 *  Shiller S&P 500 real-return history (1872–2025) instead, preserving multi-year
 *  autocorrelation an i.i.d. draw can't. Exposed as a toggle, not a default — both are
 *  defensible, and comparing them is itself informative. */
export type MonteCarloMode = 'normal' | 'historicalBlock'

/** Result returned by calcMonteCarlo(). Null when retirement row is not found. */
export interface MonteCarloResult {
  rows: ProjectionRow[]
  bands: {
    p10: number[]
    p25: number[]
    p50: number[]
    p75: number[]
    p90: number[]
  }
  /** Share of paths that cover every year's draw and finish above bequestTarget (default 0) while spending exactly
   *  the plan's draw. A year the pot cannot cover fails the path even if later income refills it. */
  successRate: number
  /** Same paths, with the plan's spending rule (Guyton-Klinger by default) flexing the discretionary part of the draw. */
  flexSuccessRate: number
  /** Spending cuts a typical path triggers over retirement — the cost of that flexibility. */
  medianCutYears: number
  /** The spending rule the flexible path ran. */
  spendRule: 'guytonKlinger' | 'abw' | 'vanguard'
  /** Lifestyle spend per retirement year on the flexible path, 10th / 50th / 90th percentile across paths. */
  spendBands: { p10: number[]; p50: number[]; p90: number[] }
  /** Lifestyle spend summed over retirement on the median flexible path. */
  medianLifetimeSpend: number
  /** Lifestyle spend summed over retirement on a bad (10th-percentile) flexible path. */
  p10LifetimeSpend: number
  /** The median flexible path's lowest year of lifestyle spend, as a multiple of the plan's for that year. */
  medianWorstYearMult: number
  startVal: number
  /** Which return-generating mode actually produced this result. */
  mode: MonteCarloMode
}

/** Result of calcEarliestFIREMC(): the earliest P1 retirement age whose Monte Carlo success
 *  rate reaches the threshold, with the rates around it that explain the answer. */
export interface EarliestFireResult {
  /** Null when no age before the end of the horizon reaches the threshold. */
  age: number | null
  /** Success rate at `age`; null with it. */
  successRate: number | null
  /** Success rate one year earlier than `age` (below the threshold by construction); null at the first possible age. */
  rateBefore: number | null
  /** Success rate at the planned retirement age, from the same simulation settings. */
  plannedRate: number | null
  /** Simulations per tested age. */
  iterations: number
  threshold: number
  /** P1 has already retired, so no age was searched (working again is never modelled): `plannedRate` is the plan as it
   *  stands, and `age` is P1's age now when it clears the threshold, null when it does not. */
  retired?: true
}

/** Earliest-age results for the spend-based FIRE Spectrum tiers (see calcSpectrumEarliestFIRE). */
export interface SpectrumEarliestFire {
  lean: EarliestFireResult
  barista: EarliestFireResult
  chubby: EarliestFireResult
  fat: EarliestFireResult
}

export type SpectrumTier = keyof SpectrumEarliestFire

/** What the tornado measures: Plan Success Rate (0–1), the earliest P1 retirement age that clears
 *  the Monte Carlo bar, or the combined portfolio at the planned retirement. */
export type SensitivityMetric = 'successRate' | 'earliestAge' | 'portfolio'

/** One driver's result: the metric with the input moved down and up on its own. `down` and `up`
 *  name the input's direction, not the result's, so the result can be higher on either side
 *  (inflation up lowers success). A null value is "no retirement age works" (earliestAge only). */
export interface SensitivityRow {
  id: string
  label: string
  downLabel: string
  upLabel: string
  down: number | null
  up: number | null
  /** |up − down|; a null earliest age counts as one year past the search horizon. */
  swing: number
}

/** A driver that does not apply to the metric or plan, or changes nothing, has no row. */
export interface SensitivityDriverOutcome {
  id: string
  label: string
  status: 'row' | 'noEffect' | 'notApplicable'
  row?: SensitivityRow
}

export interface SensitivityResult {
  metric: SensitivityMetric
  /** The plan's own value; null when there is nothing to simulate or no age works. */
  baseline: number | null
  /** Sorted by swing, widest first. */
  rows: SensitivityRow[]
  noEffect: string[]
  notApplicable: string[]
  /** Last retirement age the earliest-age search tries; the null stand-in sits one past it. */
  horizonAge: number
}

/** One row returned by calcScenarios(). */
export interface ScenarioResult {
  label: string
  p1Age: number
  p2Age: number
  portfolio: number
  pctFunded: number
  surplusOverFire: number
  coastToday: boolean
  netDrawPreSS: number
  netDrawPostSS: number
  portfolioAt90: number
  /** 90, or Person 1's age in the plan's last year when it ends sooner. */
  at90Age: number
  isCurrent: boolean
}

// ── Store ────────────────────────────────────────────────────────────────────

/** A saved scenario entry from scenarios.json in the app-data directory. */
export interface ScenarioMeta {
  id: number
  name: string
  updatedAt: string
  /** Backfilled to updatedAt for scenarios saved before this field existed. */
  createdAt?: string
  description?: string
}

/** One input the sanitizer adjusted: ignored ('unrecognized', 'dropped'), pulled into range
 *  ('clamped'), cut short ('truncated') or had entries fixed or removed ('repaired'). */
export interface InputChange {
  key: string
  reason: 'unrecognized' | 'dropped' | 'clamped' | 'truncated' | 'repaired'
}

/** Result of validating an exported plan; `dropped` names every field that was ignored and
 *  `changed` every other field that was adjusted. */
export type ParsedImport =
  | { ok: true; inputs: FireInputs; dropped: string[]; changed?: InputChange[]; history?: CheckInHistory; /** The file came from a later build. */ newer?: true }
  | { ok: false; error: string }

// ── Check-ins (plan vs. actual) ──────────────────────────────────────────
// Kept in history.json beside the plan, never in FireInputs: scenarios, imports and the figure
// migration copy inputs, and a check-in history belongs to the household, not to one version of a plan.

/** Account balances as a statement showed them on the check-in date (nominal dollars), keyed by the
 *  plan's own balance fields (p1Trad401kBalance, p2CashBalance, …). */
export type CheckInBalances = Partial<Record<keyof FireInputs, number>>

export interface CheckIn {
  id: string
  /** YYYY-MM-DD */
  date: string
  balances: CheckInBalances
  /** What the plan held just before the check-in was saved, so a later edit to the plan can be told from a check-in that
   *  was left out of it. Absent on older check-ins. */
  planBalances?: CheckInBalances
  /** Last 12 months' spending, nominal; optional. */
  spendLastYear?: number
  /** Cumulative inflation since the baseline as a fraction (0.031 = 3.1%); overrides the plan's assumption. */
  inflationSinceBaseline?: number
  /** The baseline that figure is measured from; set only beside it. */
  inflationBaselineId?: string
  note?: string
  /** Absent on check-ins from before results were kept, or when the plan changed before they were ready. */
  results?: CheckInResults
}

/** The plan's headline results as they stood right after a check-in was saved, always with Assumed returns so any two
 *  compare. An absent figure did not apply: no simulation to run, or nobody left to retire. */
export interface CheckInResults {
  /** The year the plan started in, whose dollars `portfolioAtRetirement` is in. */
  year: number
  successRate?: number
  /** Null when no age reaches the success bar. */
  earliestAge?: number | null
  portfolioAtRetirement?: number
  /** The build that worked them out; absent on results from before it was kept. A later engine can give the same plan other figures. */
  appVersion?: string
}

/** The projection as it stood when tracking started (or restarted): frozen, never recomputed, so later
 *  plan edits don't move the target a check-in is measured against. Dollars are real, in `baselineYear`'s. */
export interface Baseline {
  id: string
  planId: string
  /** ISO timestamp */
  createdAt: string
  baselineYear: number
  /** The plan's inflation assumption at creation, for turning later nominal balances into real ones. */
  inflation: number
  projectedPath: { year: number; combined: number }[]
  projectedSpend: { year: number; spend: number }[]
  mcBands: { year: number; p10: number; p50: number; p90: number }[]
  returnModel: 'assumed' | 'historical'
  returnModelNote?: string
  /** The build that projected it. */
  appVersion?: string
}

export interface CheckInHistory {
  historySchemaVersion: number
  /** Minted with the first baseline; null until then and after "Delete all check-ins". */
  planId: string | null
  baselines: Baseline[]
  checkIns: CheckIn[]
}

/** What "Delete backup copies" did: how many files it removed, or why it refused. */
export type ClearBackupsResult = { ok: true; removed: number } | { ok: false; reason: string }

/** Shape returned by the useAppStore() hook. */
export interface FireStore {
  inputs: FireInputs
  update: <K extends keyof FireInputs>(key: K, value: FireInputs[K]) => void
  /** Saves the plan as JSON; with `includeHistory`, its check-in history rides along under `checkInHistory`.
   *  Resolves 'cancelled' when the save dialog is dismissed; rejects if the write fails. */
  exportJSON: (includeHistory?: boolean) => Promise<'saved' | 'cancelled'>
  /** Validates a file without touching the current plan. */
  readImport: (file: File) => Promise<ParsedImport>
  /** Keeps a copy of the current plan, then replaces it (one undoable step). Rejects, and replaces nothing, if the copy fails;
   *  `reset`, `loadPreset` and `loadScenario` do the same. */
  applyImport: (inputs: FireInputs) => Promise<void>
  /** Deletes the backup copies in the app-data folder (never the live plan or scenarios). */
  clearBackups: () => Promise<ClearBackupsResult>
  /** Deletes every file the app wrote and the webview's own copy. Rejects, naming the files, if any could not be deleted. */
  eraseAll: () => Promise<void>
  reset: () => void | Promise<void>
  loadPreset: (preset: Partial<FireInputs>) => void | Promise<void>
  scenarios: ScenarioMeta[]
  activeScenario: ScenarioMeta | null
  /** True once the live inputs differ from what the active scenario last saved or loaded. */
  activeScenarioEdited: boolean
  saveScenario: (name: string, description?: string) => Promise<void>
  loadScenario: (id: number) => Promise<void>
  updateScenario: (id: number, name: string, description?: string) => Promise<void>
  renameScenario: (id: number, name: string, description?: string) => Promise<void>
  duplicateScenario: (id: number, name: string) => Promise<number>
  deleteScenario: (id: number) => Promise<void>
  refreshScenarios: () => Promise<void>
}

// ── Component props ──────────────────────────────────────────────────────────

export type OnNav = (tab: string, targetId?: string, field?: keyof FireInputs, item?: number) => void

/** Common props received by every top-level tab component. */
export interface TabProps {
  inputs: FireInputs
  update: FireStore['update']
  // Optional second arg deep-links into the destination tab: a Glossary entry id when the
  // tab is 'glossary' (read via glossaryTarget below), an Inputs section id when it is
  // 'inputs' (read via inputsTarget below). Elsewhere it is the id of a card to scroll to. The
  // optional third arg names one input: App opens its section, then focuses and flashes its
  // control. The fourth picks an entry, counted from 0, when that input is a list.
  onNav: OnNav
  reset: () => void
  onLaunchWizard: () => void
  loadPreset: FireStore['loadPreset']
  scenarios?: ScenarioMeta[]
  // Earliest age clearing the Monte Carlo bar, searched once in App.tsx. Null while it runs,
  // on screens that don't need it, or if the search failed; an `age` of null means no age clears
  // the bar. Tabs that show it read this instead of searching.
  earliestFire?: EarliestFireResult | null
  // Set by App.tsx right before navigating to Glossary via a GlossaryLink; Glossary.tsx
  // expands and scrolls to this entry on arrival. Every other tab ignores it.
  glossaryTarget?: string | null
  // The plans picked on Compare: saved scenario ids, or CURRENT_PLAN_ID for the plan on screen. Held in App so
  // the pick survives switching tabs (it resets on app restart); Compare repairs it against the scenario list
  // and writes it back. Empty means nothing picked, and Compare shows its default. Every other tab ignores both.
  compareSelection?: number[]
  onCompareSelectionChange?: (ids: number[]) => void
  // The scenario the plan on screen came from, null when none; only Compare uses it.
  workingFrom?: { id: number; name: string; edited: boolean } | null
  // Opens the Compare scenario picker window (set by App.tsx); only Compare uses it.
  onOpenComparePicker?: () => void
  /** Opens the search box (the command palette). */
  onOpenSearch?: () => void
  // Set by App's nav() when navigating to Inputs with a section id: a fresh object per call,
  // so Inputs.tsx re-selects the section even when it is already the active tab. Cleared by
  // every other navigation. Every other tab ignores it.
  inputsTarget?: { sectionId: string } | null
}


export interface SsDismissed { p1: boolean; p2: boolean }
