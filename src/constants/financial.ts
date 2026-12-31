// ── IRS / Retirement Account ──────────────────────────────────────────────────

/** Age at which pre-tax retirement account withdrawals are penalty-free */
export const EARLY_WITHDRAWAL_AGE = 59.5

/** 10% early withdrawal penalty rate (IRC §72(t)) */
export const EARLY_WITHDRAWAL_PENALTY = 0.10

/** Roth contribution / conversion 5-year seasoning requirement */
export const ROTH_SEASONING_YEARS = 5

/** SECURE Act: RMD start age for those born July 1949 through 1950 (and, as an approximation,
 *  anyone older — the first half of 1949 and earlier started at 70½, which a birth year alone
 *  cannot express and which only matters to people long past either age) */
export const RMD_AGE_PRE_1951 = 72

/** SECURE 2.0: RMD start age for those born 1951 through 1959 */
export const RMD_AGE_PRE_1960 = 73

/** SECURE 2.0: RMD start age for those born in 1960 or later */
export const RMD_AGE_POST_1960 = 75

/** Fallback 401(k)/403(b) elective-deferral base limit when not set in user inputs — 2027
 *  (Notice 2026-66) */
export const FALLBACK_401K_LIMIT = 25_500

/** Fallback 401(k) catch-up limit (age 50+) when not set in user inputs — 2027 (Notice 2026-66) */
export const FALLBACK_401K_CATCHUP = 8_500

/** Fallback 401(k) super catch-up limit (age 60–63) when not set in user inputs — 2027 (Notice 2026-66) */
export const FALLBACK_401K_SUPER_CATCHUP = 11_750

/** Fallback combined Traditional + Roth IRA annual contribution limit when not set in
 *  user inputs — not Roth-only. */
export const FALLBACK_IRA_LIMIT = 7_500

/** Fallback IRA catch-up limit (age 50+) when not set in user inputs — 2027 (Notice
 *  2026-66), layered on top of FALLBACK_IRA_LIMIT the same way FALLBACK_401K_CATCHUP
 *  layers on the 401k base limit. */
export const FALLBACK_IRA_CATCHUP = 1_100

/** Traditional IRA deduction phase-out (IRS Pub 590-A), when the owner IS covered by a
 *  workplace retirement plan — a separate rule from the Roth contribution phase-out
 *  above, with its own bands — 2027 (Notice 2026-66). An owner NOT covered by a workplace
 *  plan, and whose spouse also isn't, gets full deductibility regardless of income; an
 *  owner not covered but whose spouse IS covered uses the spousal band below instead. */
export const IRA_DEDUCTION_PHASEOUT_SINGLE_LO = 83_000
export const IRA_DEDUCTION_PHASEOUT_SINGLE_HI = 93_000
export const IRA_DEDUCTION_PHASEOUT_MFJ_LO = 133_000
export const IRA_DEDUCTION_PHASEOUT_MFJ_HI = 153_000

/** Traditional IRA deduction phase-out (Pub 590-A) for an owner NOT covered by a
 *  workplace plan whose spouse IS — a separate, higher MFJ-only band from the
 *  owner-covered one above. 2027 (Notice 2026-66). No single-filer equivalent — a single
 *  filer has no spouse to be covered. */
export const IRA_DEDUCTION_PHASEOUT_SPOUSAL_MFJ_LO = 250_000
export const IRA_DEDUCTION_PHASEOUT_SPOUSAL_MFJ_HI = 260_000

/** IRC §72(t)(2)(F) first-time-homebuyer early-withdrawal exception — lifetime cap. */
export const IRA_FIRST_HOME_BUYER_LIFETIME_CAP = 10_000

/** Fallback IRC §415(c) combined annual-additions limit (elective deferral + employer
 *  match + after-tax contributions) when not set in user inputs — the ceiling that
 *  actually bounds Mega Backdoor Roth headroom, larger than the elective-deferral
 *  limit (FALLBACK_401K_CATCHUP et al.) alone. Updated with each release like the
 *  other IRS limits. */
export const FALLBACK_415C_LIMIT = 75_000

/** Fallback HSA self-only annual contribution limit when not set in user inputs — 2027
 *  (Rev. Proc. 2026-24). */
export const FALLBACK_HSA_SELF_LIMIT = 4_500

/** Fallback HSA family annual contribution limit when not set in user inputs — 2027
 *  (Rev. Proc. 2026-24). Shared across both spouses' HSAs — not
 *  an independent $9,000 each (see hsaContributionSplit, src/calc/hsa.ts). */
export const FALLBACK_HSA_FAMILY_LIMIT = 9_000

/** Fallback HSA age-55+ catch-up contribution when not set in user inputs — flat and
 *  statutory (IRC §223(b)(3)), not inflation-indexed, unchanged since 2009 — 2027 (Rev.
 *  Proc. 2026-24 confirms no change). Each spouse's catch-up may only be contributed to
 *  that spouse's own HSA, never pooled with the shared family limit above. */
export const FALLBACK_HSA_CATCHUP = 1_000

/** HSA non-medical early-withdrawal penalty rate (IRS Pub 969) — 20%, double the standard
 *  EARLY_WITHDRAWAL_PENALTY (10%) used elsewhere in this file, and gated on a different
 *  age (MEDICARE_ELIGIBLE_AGE, 65 — not EARLY_WITHDRAWAL_AGE, 59½). Qualified medical
 *  withdrawals never incur this penalty, at any age. */
export const HSA_EARLY_WITHDRAWAL_PENALTY = 0.20

/** Fallback SIMPLE IRA base elective-deferral limit when not set in user inputs — 2027
 *  (Notice 2026-66). Statutorily distinct from irs401kLimit — SIMPLE's own figures, not a
 *  reuse of any other kind's constant. */
export const FALLBACK_SIMPLE_LIMIT = 17_500

/** Fallback SIMPLE IRA standard age-50+ catch-up when not set in user inputs — 2027
 *  (Notice 2026-66). */
export const FALLBACK_SIMPLE_CATCHUP = 4_000

/** Fallback SIMPLE IRA ages-60–63 super catch-up when not set in user inputs — 2027
 *  (Notice 2026-66; confirmed unchanged from 2026). Unlike eff401kLimit's own super
 *  catch-up, SIMPLE's ages-60–63 figure REPLACES the standard catch-up rather than
 *  stacking with it — see effSimpleLimit, src/calc/selfEmployed.ts. */
export const FALLBACK_SIMPLE_SUPER_CATCHUP = 5_250

/** Fallback IRC §401(a)(17) annual compensation limit when not set in user inputs — 2027
 *  (Notice 2026-66). Caps the earnings figure a SEP-IRA's employer-contribution
 *  percentage is applied to, before the §415(c) dollar limit is applied a second time. */
export const FALLBACK_401A17_LIMIT = 375_000

/** Solo 401(k) profit-sharing / SEP-IRA employer-contribution effective rate on net
 *  self-employment earnings — ~20%, not the 25% figure often quoted for a corporate plan.
 *  A sole proprietor's own §401(c)(2) adjustment (net SE earnings reduced by the deduction
 *  for half of self-employment tax, then the plan's contribution formula applied) nets out
 *  to approximately this rate; see IRS Pub 560's worksheet for the exact derivation. Shared
 *  by Solo 401(k)'s profit-sharing component and SEP-IRA's entire contribution — both are
 *  "employer" contributions under the same statutory basis. */
export const SOLO_401K_PROFIT_SHARING_RATE = 0.20

/** The 25% plan rate a SEP-IRA or Solo 401(k) employer contribution is limited to. Pub 560's
 *  worksheet applies the §401(a)(17) compensation limit at this rate (not at the reduced
 *  20% above): the employer contribution is at most this share of that limit. */
export const SEP_PLAN_RATE = 0.25

/** SIMPLE IRA's early-withdrawal penalty during an account's first two years of
 *  participation (IRC §72(t)(6)) — 25%, layered on top of (not a replacement for) the
 *  standard age-59½ exemption. After the first two years, the standard
 *  EARLY_WITHDRAWAL_PENALTY (10%) applies instead — see simpleIraPenaltyRate,
 *  src/calc/selfEmployed.ts. */
export const SIMPLE_EARLY_WITHDRAWAL_PENALTY = 0.25

/** SIMPLE IRA's default mandatory employer contribution rate — a 3% match on
 *  compensation, the more common of the two employer options real plans choose annually
 *  (the alternative being a 2% nonelective contribution). Modeled as a single rate field
 *  the user can override, defaulting to this nonzero, plan-realistic figure rather than
 *  $0 — SIMPLE's employer contribution is a required plan feature, not an optional
 *  employer benefit a user could truthfully report as $0. */
export const SIMPLE_DEFAULT_MATCH_RATE = 0.03

// ── Social Security ───────────────────────────────────────────────────────────

/** Fraction of Social Security income subject to federal income tax at higher incomes.
 *  Used as a flat simplification by the FIRE-number and ACA steady-state estimators
 *  (src/calc/fire.ts, src/calc/aca.ts), which have no year-by-year income context to run
 *  the real provisional-income test against. The main projection loop uses the actual
 *  IRS provisional-income formula instead — see calcTaxableSocialSecurity in tax.ts. */
export const SS_TAXABLE_FRACTION = 0.85

/** IRS provisional-income thresholds for Social Security taxation (unindexed by statute —
 *  these dollar amounts have never been adjusted for inflation since 1983/1993). */
export const SS_PROVISIONAL_BASE_SINGLE = 25_000
export const SS_PROVISIONAL_BASE_MFJ = 32_000
export const SS_PROVISIONAL_SECOND_SINGLE = 34_000
export const SS_PROVISIONAL_SECOND_MFJ = 44_000
export const SS_PROVISIONAL_ADDL_CAP_SINGLE = 4_500
export const SS_PROVISIONAL_ADDL_CAP_MFJ = 6_000

// ── Safe Withdrawal Rate ──────────────────────────────────────────────────────

/** Classic 4% safe withdrawal rate */
export const SWR_DEFAULT = 0.04

/** SWR threshold above which sequence risk warnings are triggered */
export const SWR_CAUTION = 0.045

// ── Investment Return / Inflation Defaults ────────────────────────────────────

/** Default nominal return during accumulation phase */
export const DEFAULT_RETURN_ACCUM = 0.07

/** Default nominal return during retirement phase */
export const DEFAULT_RETURN_RETIRE = 0.055

/** Default inflation rate */
export const DEFAULT_INFLATION = 0.03

/** Default portfolio return standard deviation (for Monte Carlo) */
export const DEFAULT_STD_DEV = 0.14

/**
 * Category-specific inflation, expressed as real growth *above* the general inflation
 * rate rather than a nominal rate — every other cost in this model is already a constant
 * real dollar figure, so a second nominal rate needing its own Fisher-equation conversion
 * would be an odd exception. A cost with 0 excess simply holds flat in real terms, same as
 * everything else; a positive excess means its real cost rises over the horizon.
 */

/** Healthcare cost growth above general inflation. Historically ~2pp (BLS/CMS trend data). */
export const HEALTHCARE_INFLATION_EXCESS_DEFAULT = 0.02

/** Home insurance, maintenance and rent growth above general inflation. Excludes property
 *  tax, which is pegged to the purchase price for a separate, unrelated reason. */
export const HOUSING_INFLATION_EXCESS_DEFAULT = 0.01

/** Real growth in household income assumed for indexing the ACA Applicable Percentage Table.
 *  IRC §36B(b)(3)(A)(ii) raises the contribution caps by premium growth ÷ income growth, so
 *  with premiums rising healthcare-excess faster than inflation, the caps drift up at roughly
 *  the gap between that excess and this figure. */
export const ACA_INDEXING_INCOME_GROWTH_DEFAULT = 0.015

// ── Monte Carlo ───────────────────────────────────────────────────────────────

/** Default Monte Carlo simulation iteration count. At an 85% bar the standard error is about
 *  ±0.4 points (±1.1 at 1,000), so the Plan Success Rate and the earliest-FIRE search, which
 *  share this count, agree at the same age. */
export const MC_DEFAULT_ITERATIONS = 10_000

/** Independent random streams a Monte Carlo run is split into, so each can run in its own worker.
 *  Part of the result: changing it changes the Plan Success Rate's draws, not just its speed. */
export const MC_CHUNKS = 4

/** Default Monte Carlo PRNG seed. Fixed so repeated runs of the same plan agree and a
 *  scenario comparison reflects the inputs rather than the draw. */
export const MC_DEFAULT_SEED = 0x5EED_1234

/** Block length (years) for historical block-bootstrap resampling — long enough to
 *  preserve multi-year autocorrelation (e.g. a sustained bear market), short enough to
 *  keep meaningfully different resampled paths from a ~154-year historical series. */
export const MC_BOOTSTRAP_BLOCK_LENGTH = 5

/** Real return applied during the "bad sequence" stress scenario (first 3 retirement years) */
export const BAD_SEQUENCE_RETURN = -0.10

/** Conservative (flat) real return for the conservative scenario line */
export const CONSERVATIVE_SCENARIO_RETURN = 0.01

/** Optimistic real return for the optimistic scenario line */
export const OPTIMISTIC_SCENARIO_RETURN = 0.05

// ── Sensitivity (tornado) swings ──────────────────────────────────────────────
// How far each input moves, down and up, on the What-If tab's tornado. Chosen as plausible
// misses rather than a uniform percentage, since a 10% change in spend and one in return are
// not comparable.

/** Rate inputs (inflation, both returns, excess healthcare growth), in absolute points. */
export const SENSITIVITY_RATE_SWING = 0.01
/** Return volatility, in absolute points. */
export const SENSITIVITY_STD_DEV_SWING = 0.03
/** Annual spend and salary, as a fraction of the current value. */
export const SENSITIVITY_PCT_SWING = 0.10
/** Retirement age and Social Security claim age, in years. */
export const SENSITIVITY_AGE_SWING = 2
/** Life expectancy, in years. */
export const SENSITIVITY_LIFE_SWING = 5
/** Highest life expectancy the tornado tests, so +5 years cannot run past the longevity tables. */
export const SENSITIVITY_LIFE_MAX = 110

// ── IRMAA (Medicare Income-Related Monthly Adjustment Amount) ─────────────────

// 2027 IRMAA (CMS 2027 Part B/D fact sheet). Medicare's full schedule: base plus 5
// surcharge tiers, the highest starting at $750k MFJ / $500k single.

/** 2027 IRMAA MAGI thresholds for Married Filing Jointly — the start of each of the 5 surcharge tiers */
export const IRMAA_MFJ_THRESHOLDS = [224_000, 282_000, 354_000, 424_000, 750_000] as const

/** 2027 IRMAA MAGI thresholds for Single filers — the start of each of the 5 surcharge tiers */
export const IRMAA_SINGLE_THRESHOLDS = [112_000, 141_000, 177_000, 212_000, 500_000] as const

/** 2027 Medicare Part B monthly surcharge per person — 6 levels (base + 5 surcharge tiers) */
export const IRMAA_PART_B_MONTHLY = [0, 83.7, 209.4, 335, 460.6, 502.4] as const

/** 2027 Medicare Part D monthly surcharge per person — 6 levels (base + 5 surcharge tiers) */
export const IRMAA_PART_D_MONTHLY = [0, 15.4, 39.7, 64, 88.3, 96.4] as const

// ── ACA / Healthcare ──────────────────────────────────────────────────────────

/** FPL percentage below which a household is Medicaid-eligible (ACA Medicaid expansion states); marketplace subsidies start at this line */
export const ACA_MEDICAID_FPL = 1.38

/** Fallback ACA Federal Poverty Level for a one-person household when not set in user
 *  inputs — the 2026 HHS poverty guidelines, which the marketplace applies to 2027 coverage. */
export const FALLBACK_ACA_FPL_BASE = 15_960

/** Fallback ACA FPL increment per additional household member when not set in user inputs —
 *  2026 HHS poverty guidelines, as FALLBACK_ACA_FPL_BASE. */
export const FALLBACK_ACA_FPL_PER_PERSON = 5_680

/** The separate, higher HHS poverty guidelines for Alaska and Hawaii, same guideline year as FALLBACK_ACA_FPL_BASE */
export const ACA_FPL_BY_STATE = {
  AK: { base: 19_950, perPerson: 7_100 },
  HI: { base: 18_360, perPerson: 6_530 },
} as const

/** ACA FPL tier upper bounds (original ACA schedule, ARP enhancements expired end of 2025) */
export const ACA_FPL_TIERS = [1.0, 1.33, 1.5, 2.0, 2.5, 3.0, 4.0] as const

/** ACA household maximum contribution percentages — 2027 Applicable Percentage Table (IRS
 *  Rev. Proc. 2026-26 §3.01), not the unindexed 2014 statutory figures (2%/9.5%): §36B has
 *  re-indexed this table for premium/income growth every year since 2014, ARP enhancement
 *  or not, and the "original ACA schedule" restored after ARP's 2025 expiration means the
 *  100%/400% floor-and-cliff structure, not a freeze on the rates themselves. Above 400%
 *  FPL = no subsidy. Fallback default only — the live value lives in FireInputs.acaCapPcts,
 *  carried to existing plans by the figure migration; see aca.ts's acaContribCapPct,
 *  which implements this same table as a piecewise ramp. */
export const ACA_CAP_PCTS = [0, 0.0215, 0.0323, 0.043, 0.0678, 0.0866, 0.1022, 0] as const

/** CMS federal default standard age rating curve (45 CFR 147.102(a)(1)(iii); CMS "Final
 *  Guidance Regarding Age Curves and State Reporting"), relative to age 21 = 1.000. Index =
 *  age: 0–14 share one band (0.765), 15–20 children, 21–63 adults, 64+ the top band, capped
 *  at the 3:1 adult ratio. Premiums for the same plan scale by these factors. */
export const ACA_AGE_CURVE = [
  0.765, 0.765, 0.765, 0.765, 0.765, 0.765, 0.765, 0.765, 0.765, 0.765, 0.765, 0.765, 0.765, 0.765, 0.765,
  0.833, 0.859, 0.885, 0.913, 0.941, 0.970,
  1.000, 1.000, 1.000, 1.000, 1.004, 1.024, 1.048, 1.087, 1.119, 1.135,
  1.159, 1.183, 1.198, 1.214, 1.222, 1.230, 1.238, 1.246, 1.262, 1.278,
  1.302, 1.325, 1.357, 1.397, 1.444, 1.500, 1.563, 1.635, 1.706, 1.786,
  1.865, 1.952, 2.040, 2.135, 2.230, 2.333, 2.437, 2.548, 2.603, 2.714,
  2.810, 2.873, 2.952, 3.000,
] as const

/** Age at which Medicare eligibility begins */
export const MEDICARE_ELIGIBLE_AGE = 65

// ── Tax / FICA ────────────────────────────────────────────────────────────────

/** Employee Social Security payroll tax rate */
export const SS_PAYROLL_RATE = 0.062

/** 2027 Social Security wage base (SSA, announced Oct 2026) */
export const SS_WAGE_BASE = 192_300

/** 2027 Social Security retirement earnings test: annual exempt amount for years before the full-retirement-age
 *  year ($1 of benefit withheld per $2 above it) and for the FRA year, on earnings before the FRA month ($1 per $3).
 *  SSA 2027 COLA fact sheet, Oct 2026. 42 U.S.C. §403(f). */
export const SS_EARNINGS_TEST_LOWER = 25_560
export const SS_EARNINGS_TEST_HIGHER = 67_920

/** Withholding ratios of the earnings test: dollars of earnings above the exempt amount per $1 of benefit withheld */
export const SS_EARNINGS_TEST_RATIO_BEFORE_FRA = 2
export const SS_EARNINGS_TEST_RATIO_FRA_YEAR = 3

/** Share of net self-employment earnings that is subject to self-employment tax (IRC §1402(a)(12)) */
export const SE_NET_EARNINGS_FACTOR = 0.9235

/** No self-employment tax when net earnings after SE_NET_EARNINGS_FACTOR are under this (IRC §1402(b)(2)). Not indexed. */
export const SE_TAX_MIN_NET_EARNINGS = 400

/** §199A qualified business income deduction rate. */
export const QBI_DEDUCTION_RATE = 0.20

/** §199A threshold amounts for 2027 (Rev. Proc. 2026-35 §3.28); CPI-indexed, so constant in real dollars. Single also covers head of household. */
export const QBI_THRESHOLD_MFJ = 416_600
export const QBI_THRESHOLD_SINGLE = 208_300

/** §199A(b)(3)(B) phase-in range above the threshold (fixed: $150,000 joint, $75,000 other). */
export const QBI_PHASE_IN_RANGE_MFJ = 150_000
export const QBI_PHASE_IN_RANGE_SINGLE = 75_000

/** §199A(i) minimum deduction for 2027 and the active QBI needed to qualify (Rev. Proc. 2026-35 §3.28); CPI-indexed. */
export const QBI_MIN_DEDUCTION = 415
export const QBI_MIN_DEDUCTION_QBI = 1_030

/** Employee Medicare payroll tax rate */
export const MEDICARE_PAYROLL_RATE = 0.0145

/** Additional Medicare surtax rate (above income threshold) */
export const MEDICARE_SURTAX_RATE = 0.009

/** Wage threshold above which the 0.9% additional Medicare tax applies — Single */
export const MEDICARE_SURTAX_THRESHOLD_SINGLE = 200_000

/** Combined-wage threshold above which the 0.9% additional Medicare tax applies — MFJ */
export const MEDICARE_SURTAX_THRESHOLD_MFJ = 250_000

/** Net Investment Income Tax rate (IRC §1411). Same MAGI thresholds as the additional
 *  Medicare tax (MEDICARE_SURTAX_THRESHOLD_SINGLE/MFJ), but applied to a different base:
 *  the lesser of net investment income or MAGI over the threshold. */
export const NIIT_RATE = 0.038

/** IRC §121 capital gain exclusion on the sale of a primary residence — Married Filing Jointly */
export const SECTION_121_EXCLUSION_MFJ = 500_000

/** IRC §121 capital gain exclusion on the sale of a primary residence — Single */
export const SECTION_121_EXCLUSION_SINGLE = 250_000

/** 2027 standard deduction — Married Filing Jointly (IRS Rev. Proc. 2026-35, incl. OBBBA) */
export const STD_DEDUCTION_MFJ = 33_200

/** 2027 standard deduction — Single (IRS Rev. Proc. 2026-35, incl. OBBBA) */
export const STD_DEDUCTION_SINGLE = 16_600

/** 2027 standard deduction — Head of Household (IRS Rev. Proc. 2026-35 §3.15(1), incl. OBBBA) */
export const STD_DEDUCTION_HOH = 24_925

/** 2027 additional standard deduction for age 65+ (or blind), per qualifying spouse on a joint
 *  return or surviving-spouse return (§63(f); IRS Rev. Proc. 2026-35 §3.15(3)) */
export const STD_DEDUCTION_AGED_ADDL_MFJ = 1_700

/** 2027 additional standard deduction for an unmarried individual age 65+ (or blind), higher
 *  than the married amount (§63(f)(3); IRS Rev. Proc. 2026-35 §3.15(3)) */
export const STD_DEDUCTION_AGED_ADDL_SINGLE = 2_100

/** The temporary senior deduction, per qualified individual (age 65+ before the close of the
 *  year): $6,000 for taxable years beginning after 2024 and before 2029 (§151(d)(5)(C), added
 *  by P.L. 119-21). A fixed statutory amount, not inflation-indexed. */
export const SENIOR_DEDUCTION = 6_000

/** MAGI above which the senior deduction starts to phase out — single (§151(d)(5)(C)(iii)) */
export const SENIOR_DEDUCTION_PHASEOUT_SINGLE = 75_000

/** MAGI above which the senior deduction starts to phase out — joint return */
export const SENIOR_DEDUCTION_PHASEOUT_MFJ = 150_000

/** The senior deduction shrinks by this share of MAGI over the phase-out start */
export const SENIOR_DEDUCTION_PHASEOUT_RATE = 0.06

/** Last taxable year the senior deduction is allowed (the statute covers years before 2029) */
export const SENIOR_DEDUCTION_LAST_YEAR = 2028

// ── Roth IRA Income Phase-Out (2027) ──────────────────────────────────────────

/** Roth IRA phase-out range lower bound — Single filer (2027) */
export const ROTH_PHASEOUT_SINGLE_LO = 158_000

/** Roth IRA phase-out range upper bound — Single filer (2027) */
export const ROTH_PHASEOUT_SINGLE_HI = 173_000

/** Roth IRA phase-out range lower bound — Married Filing Jointly (2027) */
export const ROTH_PHASEOUT_MFJ_LO = 250_000

/** Roth IRA phase-out range upper bound — Married Filing Jointly (2027) */
export const ROTH_PHASEOUT_MFJ_HI = 260_000

// ── Variable Spend Guardrails (Guyton-Klinger) ────────────────────────────────

/** Default lower guardrail multiplier (raise spending 10% when rate falls below this) */
export const GUARD_FLOOR_DEFAULT = 0.80

/** Default upper guardrail multiplier (cut spending 10% when rate exceeds this) */
export const GUARD_CEILING_DEFAULT = 1.20

/** Guyton-Klinger spending cut magnitude when upper guardrail is breached */
export const GK_SPEND_CUT = 0.90

/** Guyton-Klinger spending raise magnitude when lower guardrail is triggered */
export const GK_SPEND_RAISE = 1.10

/**
 * Floor on cumulative guardrail cuts, as a multiple of initial discretionary spending.
 * Cuts compound, so without a floor a long run of bad years drives real spending toward
 * zero and every plan "succeeds" by starving itself. 0.75 caps the total real reduction
 * at 25%, which is roughly where practitioners set a lifestyle floor.
 */
export const GK_MIN_SPEND_MULTIPLE = 0.75

/** Ceiling on cumulative guardrail raises, so a lucky path cannot inflate spending without limit. */
export const GK_MAX_SPEND_MULTIPLE = 1.50

/**
 * Vanguard dynamic spending: the most real spending may rise, and fall, from one year to the next. Vanguard's
 * illustrative ceiling and floor (Jaconetti, Kinniry and DiJoseph, "A more dynamic approach to spending for investors
 * in retirement", Vanguard Research, 2020). The same 75%–150% bound on the cumulative multiple applies to every rule.
 */
export const VANGUARD_RAISE_CAP_DEFAULT = 0.05
export const VANGUARD_CUT_CAP_DEFAULT = 0.025

// ── FIRE Variants ─────────────────────────────────────────────────────────────

/** LeanFIRE spending multiplier (60% of planned spend) */
export const LEAN_FIRE_SPEND_MULT = 0.6

/** BaristaFIRE default part-time income offset */
export const BARISTA_FIRE_INCOME = 20_000

/** ChubbyFIRE spending multiplier (1.5× planned spend) */
export const CHUBBY_FIRE_SPEND_MULT = 1.5

/** FatFIRE spending multiplier (2× planned spend) */
export const FAT_FIRE_SPEND_MULT = 2.0

/** Conservative FIRE maximum SWR override */
export const CONSERVATIVE_FIRE_SWR = 0.03

// ── Survivor Planning ─────────────────────────────────────────────────────────

/** Default survivor spending as a fraction of household spend */
export const SURVIVOR_SPEND_PCT_DEFAULT = 0.70

// ── Misc Defaults ─────────────────────────────────────────────────────────────

/** Default taxable account gain fraction (fraction of gains subject to LTCG tax) */
export const TAXABLE_GAIN_FRACTION_DEFAULT = 0.50

/** PMI can be cancelled once actual payments bring the loan to this share of the home's original value
 *  (Homeowners Protection Act, 12 U.S.C. §§4901(2), 4902(a)). It ends by itself at 78%; the plan assumes you ask. */
export const PMI_CANCEL_LTV = 0.80

// ── Input safety bounds ────────────────────────────────────────────
// Not legal figures: loop and list limits so a hand-edited, imported or mistyped value can't hang the app.

/** The projection, the coast table and the Social Security sweep never run past this age. */
export const MAX_PROJECTION_AGE = 120

/** Longest mortgage the amortization maths will walk. */
export const MAX_MORTGAGE_TERM_YEARS = 50

/** Most entries read from any one list input (spend phases, windfalls, pensions, ...). */
export const MAX_LIST_ENTRIES = 200

/** Most brackets read from any one tax schedule. */
export const MAX_BRACKETS = 20

/** Longest label or name kept. */
export const MAX_LABEL_CHARS = 200

// ── Warning Thresholds ─────────────────────────────────────────────

/** This year's pay falling this many dollars short of its costs and planned contributions is flagged */
export const SAVINGS_GAP_MIN = 100

/** Shortfalls in later working years are flagged once they add up to this many dollars */
export const SAVINGS_GAP_LATER_MIN = 5_000

/** Savings rate below which a warning is shown */
export const SAVINGS_RATE_LOW = 0.10

/** Monte Carlo success rate below which a caution message is shown */
export const MC_CAUTION_THRESHOLD = 0.70

/** Monte Carlo success rate above which the plan is considered on track */
export const MC_OK_THRESHOLD = 0.85

/** Funded fraction of the target before Social Security below which a plan under the success bar gets a warning —
 *  deliberately its own constant, not MC_OK_THRESHOLD, so tuning the Monte Carlo bar can't
 *  silently move the funded-percentage bar. */
export const FUNDED_FRACTION_OK = 0.85

/** Withdrawal rate above which the setup wizard says plans fail in a large share of historical sequences */
export const SWR_WIZARD_HIGH = 0.05

/** Age from which an all-$0 balances sheet is more likely a skipped step than a true zero */
export const ZERO_BALANCES_CHECK_AGE = 30

/** Spending-to-income ratio above which a cashflow warning is shown */
export const SPEND_INCOME_RATIO_HIGH = 0.80

/** Social Security full retirement age used in textual references */
export const SS_FULL_RETIREMENT_AGE = 67

/** Earliest age a widow(er) can claim a Social Security survivor benefit */
export const SURVIVOR_BENEFIT_MIN_AGE = 60

/** Survivor benefit as a fraction of the deceased's benefit when claimed at the earliest
 *  age (60) — ramps linearly up to 1.0 at the survivor's own Full Retirement Age. Unlike a
 *  worker's own retirement benefit, survivor benefits get no delayed-credit bonus for
 *  waiting past FRA. */
export const SURVIVOR_BENEFIT_MIN_FACTOR = 0.715

/** Widow(er)'s limit (RIB-LIM, 42 USC 402(e)(2)(D); POMS RS 00615.320): when the deceased
 *  claimed before FRA, a survivor's benefit is capped at the greater of the deceased's actual
 *  (reduced) benefit or this share of the deceased's PIA. */
export const RIB_LIM_PIA_SHARE = 0.825

/** FPL percentage above which ACA subsidy eligibility ends */
export const ACA_FPL_CLIFF = 400

// ── Input sanity-check thresholds ───────────────────────────────────────

/** Mortgage or debt rate above which the value was likely entered as a whole number (12 vs 0.12) */
export const MORTGAGE_RATE_SUSPECT = 0.12
/** Above this a debt or vehicle rate is more likely a typo than a real one: store cards reach the mid-30s, subprime car loans the mid-20s. */
export const DEBT_RATE_SUSPECT = 0.40
export const VEHICLE_RATE_SUSPECT = 0.30

/** 72(t) SEPP Fixed Amortization/Annuitization interest-rate safe harbor (Notice 2022-6):
 *  any rate up to 5% is always allowed, regardless of the current federal mid-term rate —
 *  the real cap is the GREATER of 5% or 120% of that rate, which changes monthly and isn't
 *  tracked as an app constant, so a rate above this floor isn't necessarily illegal, only
 *  unverifiable by this app alone; flagged so the user checks it against the published
 *  mid-term AFR themselves before relying on it. */
export const SEPP_AFR_SAFE_HARBOR = 0.05

/** Multiple of modeled healthcare cost above which p1/p2HSAQualifiedMedicalSpend is
 *  flagged as implausible — an honor-system input with no other cross-check in the engine. */
export const HSA_SPEND_VS_HC_COST_MULTIPLE = 2

/** Real salary growth assumption above which a sanity warning is shown */
export const SALARY_GROWTH_SUSPECT = 0.1

/** Nominal accumulation return assumption above which a sanity warning is shown */
export const RETURN_ASSUMPTION_HIGH = 0.12

/** Inflation assumptions outside this band trigger a setup warning */
export const INFLATION_SUSPECT_LOW = 0.01
export const INFLATION_SUSPECT_HIGH = 0.06
