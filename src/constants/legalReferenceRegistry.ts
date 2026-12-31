/**
 * One place listing every legally-sourced value the calc engine depends on — IRS limits,
 * tax brackets, ACA/IRMAA figures, and the handful of unindexed statutory thresholds that
 * almost never change but technically could with new legislation. This is the single input
 * to `scripts/check-legal-refs.ts` (`npm run check:legal-refs`), which fetches each
 * `sourceUrl`, diffs it against a stored snapshot, and prints what needs a look instead of
 * relying on memory or hunting through this file's own comments. Point `sourceUrl` at a page
 * that carries the actual figures and is revised each year — a generic index page produces
 * false "changed" signals, and a dead URL shows up as UNREACHABLE.
 *
 * Scope: financial.ts's "IRS / Retirement Account", "Social Security", "IRMAA",
 * "ACA / Healthcare", "Tax / FICA", and "Roth IRA Income Phase-Out" sections, plus every
 * annually-indexed FireInputs field the figure migration carries, plus the two IRS
 * lifetime-expectancy tables in src/calc/rmd.ts (RMD_TABLE, SEPP_SINGLE_LIFE_TABLE). A
 * handful of genuinely statutory facts that happen to live in financial.ts's
 * "Warning Thresholds" section (SS_FULL_RETIREMENT_AGE,
 * SURVIVOR_BENEFIT_MIN_AGE/FACTOR, RIB_LIM_PIA_SHARE, ACA_FPL_CLIFF, SEPP_AFR_SAFE_HARBOR) are included too.
 * Everything else in that section, and the Safe Withdrawal Rate / Investment Return /
 * Monte Carlo / Guardrail / FIRE-variant / Survivor / Misc sections, are modeling
 * assumptions and UX-tuning thresholds with no legal citation — deliberately out of scope.
 * `legalReferenceRegistry.test.ts` enforces this boundary: every export from financial.ts
 * and rmd.ts must appear either here or in that test's `NON_LEGAL_CONSTANTS` allowlist, so
 * a new legally-sourced constant can't be added without someone deciding which side it's on.
 *
 * `fields` lists every FireInputs key and/or financial.ts export name this one legal fact
 * backs — several often share a single citation (e.g. the three 401k figures are all one
 * IRS Notice), so this registers at the citation level, not one row per number.
 */

export interface LegalReference {
  /** Short, stable slug — not read by any calc code, just this file's own key. */
  id: string
  description: string
  /** FireInputs keys and/or financial.ts export names this citation backs. */
  fields: string[]
  citation: string
  sourceUrl: string
  /** The document that prints this year's figures, where `sourceUrl` (the page watched for changes) lags it. */
  documentUrl?: string
  /** 'annual-indexed' changes (or is reissued) every tax year; 'statutory-fixed' is a
   *  flat dollar/rate/age set by statute, unindexed, that only moves if Congress acts. */
  category: 'annual-indexed' | 'statutory-fixed'
  /** Whether the figure migration carries this to existing plans (a FireInputs field),
   *  or whether it only lives in this codebase (financial.ts) with no field of its own. */
  coveredByWizard: boolean
  /** Last calendar year a human confirmed this value against the cited source. */
  lastVerifiedYear: number
  /** Review interval in years; overrides the category's default interval. */
  reviewEveryYears?: number
}

export const STATUTORY_RECHECK_INTERVAL_YEARS = 3

export const isReviewDue = (ref: LegalReference, year: number): boolean => {
  if (ref.reviewEveryYears !== undefined) return year - ref.lastVerifiedYear >= ref.reviewEveryYears
  return ref.category === 'annual-indexed'
    ? ref.lastVerifiedYear < year
    : ref.lastVerifiedYear < year - STATUTORY_RECHECK_INTERVAL_YEARS
}

export const LEGAL_REFERENCES: LegalReference[] = [
  // ── Annual-indexed, carried by the figure migration ────────────────────────────────────────────
  {
    id: 'irs-401k-ira-limits',
    description: '401(k)/403(b) elective deferral limit, its age-50+ and age-60–63 catch-ups, the combined Traditional+Roth IRA limit and its own catch-up, and the §415(c) combined annual-additions limit',
    fields: ['irs401kLimit', 'irs401kCatchupLimit', 'irs401kSuperCatchupLimit', 'irsIraLimit', 'irsIraCatchupLimit', 'irs415cLimit', 'FALLBACK_401K_LIMIT', 'FALLBACK_401K_CATCHUP', 'FALLBACK_401K_SUPER_CATCHUP', 'FALLBACK_IRA_LIMIT', 'FALLBACK_IRA_CATCHUP', 'FALLBACK_415C_LIMIT'],
    citation: 'IRS Notice 2026-66 (2027 cost-of-living adjustments)',
    sourceUrl: 'https://www.irs.gov/retirement-plans/plan-participant-employee/retirement-topics-401k-and-profit-sharing-plan-contribution-limits',
    documentUrl: 'https://www.irs.gov/pub/irs-drop/n-26-66.pdf',
    category: 'annual-indexed',
    coveredByWizard: true,
    lastVerifiedYear: 2027,
  },
  {
    id: 'ira-deduction-phaseout',
    description: 'Traditional IRA deduction phase-out bands (single, MFJ owner-covered, MFJ spouse-covered) — separate from the Roth contribution phase-out below',
    fields: ['iraDeductionPhaseoutSingleLo', 'iraDeductionPhaseoutSingleHi', 'iraDeductionPhaseoutMFJLo', 'iraDeductionPhaseoutMFJHi', 'iraDeductionPhaseoutSpousalMFJLo', 'iraDeductionPhaseoutSpousalMFJHi', 'IRA_DEDUCTION_PHASEOUT_SINGLE_LO', 'IRA_DEDUCTION_PHASEOUT_SINGLE_HI', 'IRA_DEDUCTION_PHASEOUT_MFJ_LO', 'IRA_DEDUCTION_PHASEOUT_MFJ_HI', 'IRA_DEDUCTION_PHASEOUT_SPOUSAL_MFJ_LO', 'IRA_DEDUCTION_PHASEOUT_SPOUSAL_MFJ_HI'],
    citation: 'IRS Pub 590-A (Notice 2026-66)',
    sourceUrl: 'https://www.irs.gov/retirement-plans/ira-deduction-limits',
    documentUrl: 'https://www.irs.gov/pub/irs-drop/n-26-66.pdf',
    category: 'annual-indexed',
    coveredByWizard: true,
    lastVerifiedYear: 2027,
  },
  {
    id: 'roth-ira-phaseout',
    description: 'Roth IRA income phase-out bands, single and MFJ',
    fields: ['rothPhaseoutSingleLo', 'rothPhaseoutSingleHi', 'rothPhaseoutMFJLo', 'rothPhaseoutMFJHi', 'ROTH_PHASEOUT_SINGLE_LO', 'ROTH_PHASEOUT_SINGLE_HI', 'ROTH_PHASEOUT_MFJ_LO', 'ROTH_PHASEOUT_MFJ_HI'],
    citation: 'IRS Notice 2026-66',
    sourceUrl: 'https://www.irs.gov/retirement-plans/roth-iras',
    documentUrl: 'https://www.irs.gov/pub/irs-drop/n-26-66.pdf',
    category: 'annual-indexed',
    coveredByWizard: true,
    lastVerifiedYear: 2027,
  },
  {
    id: 'ss-earnings-test',
    description: 'Social Security retirement earnings test: annual exempt amounts (before the full-retirement-age year, and the FRA year) and the $1-per-$2 / $1-per-$3 withholding ratios',
    fields: ['ssEarningsTestLower', 'ssEarningsTestHigher', 'SS_EARNINGS_TEST_LOWER', 'SS_EARNINGS_TEST_HIGHER', 'SS_EARNINGS_TEST_RATIO_BEFORE_FRA', 'SS_EARNINGS_TEST_RATIO_FRA_YEAR'],
    citation: '42 U.S.C. §403(b), (f); SSA 2027 COLA fact sheet (Oct 2026)',
    sourceUrl: 'https://www.ssa.gov/oact/cola/rtea.html',
    category: 'annual-indexed',
    coveredByWizard: true,
    lastVerifiedYear: 2027,
  },
  {
    id: 'std-deduction-ss-wage-base',
    description: 'Standard deduction (MFJ/Single/Head of household), the additional standard deduction at 65+, and the Social Security payroll-tax wage base',
    fields: ['stdDeductionMFJ', 'stdDeductionSingle', 'stdDeductionHoH', 'stdDeductionAgedAddlMFJ', 'stdDeductionAgedAddlSingle', 'ssWageBase', 'STD_DEDUCTION_MFJ', 'STD_DEDUCTION_SINGLE', 'STD_DEDUCTION_HOH', 'STD_DEDUCTION_AGED_ADDL_MFJ', 'STD_DEDUCTION_AGED_ADDL_SINGLE', 'SS_WAGE_BASE'],
    citation: 'IRS Rev. Proc. 2026-35 (standard deduction, §3.15(3) additional amounts); SSA Oct-2026 release (wage base)',
    sourceUrl: 'https://www.ssa.gov/oact/cola/cbb.html',
    documentUrl: 'https://www.irs.gov/pub/irs-drop/rp-26-35.pdf',
    category: 'annual-indexed',
    coveredByWizard: true,
    lastVerifiedYear: 2027,
  },
  {
    id: 'senior-deduction',
    description: 'Temporary senior deduction: $6,000 per person age 65+ for tax years 2025–2028, phasing out at 6% of MAGI over $75,000 (single) / $150,000 (joint). Fixed statutory amounts, not indexed',
    fields: ['SENIOR_DEDUCTION', 'SENIOR_DEDUCTION_PHASEOUT_SINGLE', 'SENIOR_DEDUCTION_PHASEOUT_MFJ', 'SENIOR_DEDUCTION_PHASEOUT_RATE', 'SENIOR_DEDUCTION_LAST_YEAR'],
    citation: 'IRC §151(d)(5)(C), added by P.L. 119-21 (OBBBA §70103)',
    sourceUrl: 'https://www.law.cornell.edu/uscode/text/26/151',
    category: 'statutory-fixed',
    coveredByWizard: false,
    lastVerifiedYear: 2026,
  },
  {
    id: 'tax-brackets-mfj',
    description: 'Federal income tax bracket ceilings and LTCG breakpoints — Married Filing Jointly',
    fields: ['taxBracketsMFJ', 'ltcgBracketsMFJ'],
    citation: 'IRS Rev. Proc. 2026-35',
    sourceUrl: 'https://www.irs.gov/filing/federal-income-tax-rates-and-brackets',
    documentUrl: 'https://www.irs.gov/pub/irs-drop/rp-26-35.pdf',
    category: 'annual-indexed',
    coveredByWizard: true,
    lastVerifiedYear: 2027,
  },
  {
    id: 'tax-brackets-single',
    description: 'Federal income tax bracket ceilings and LTCG breakpoints — Single',
    fields: ['taxBracketsSingle', 'ltcgBracketsSingle'],
    citation: 'IRS Rev. Proc. 2026-35',
    sourceUrl: 'https://www.irs.gov/filing/federal-income-tax-rates-and-brackets',
    documentUrl: 'https://www.irs.gov/pub/irs-drop/rp-26-35.pdf',
    category: 'annual-indexed',
    coveredByWizard: true,
    lastVerifiedYear: 2027,
  },
  {
    id: 'tax-brackets-hoh',
    description: 'Federal income tax bracket ceilings and LTCG breakpoints — Head of Household',
    fields: ['taxBracketsHoH', 'ltcgBracketsHoH'],
    citation: 'IRS Rev. Proc. 2026-35 (Table 2, §1(j)(2)(B); §3.03 capital gains breakpoints)',
    sourceUrl: 'https://www.irs.gov/filing/federal-income-tax-rates-and-brackets',
    documentUrl: 'https://www.irs.gov/pub/irs-drop/rp-26-35.pdf',
    category: 'annual-indexed',
    coveredByWizard: true,
    lastVerifiedYear: 2027,
  },
  {
    id: 'aca-fpl',
    description: 'ACA Federal Poverty Level base and per-additional-person increment',
    fields: ['acaFPLBase', 'acaFPLPerPerson', 'FALLBACK_ACA_FPL_BASE', 'FALLBACK_ACA_FPL_PER_PERSON', 'ACA_FPL_BY_STATE'],
    citation: 'HHS / ASPE poverty guidelines (the prior year\'s guidelines apply to the current marketplace coverage year)',
    sourceUrl: 'https://aspe.hhs.gov/topics/poverty-economic-mobility/poverty-guidelines',
    category: 'annual-indexed',
    coveredByWizard: true,
    lastVerifiedYear: 2027,
  },
  {
    id: 'aca-applicable-pct-table',
    description: 'ACA household maximum contribution percentages by FPL band (the ramp between the 100% and 400% cliffs)',
    fields: ['acaCapPcts', 'ACA_CAP_PCTS'],
    citation: 'IRS Rev. Proc. 2026-26 §3.01 (Applicable Percentage Table)',
    sourceUrl: 'https://www.irs.gov/instructions/i8962',
    documentUrl: 'https://www.irs.gov/pub/irs-drop/rp-26-26.pdf',
    category: 'annual-indexed',
    coveredByWizard: true,
    lastVerifiedYear: 2027,
  },
  {
    id: 'irmaa',
    description: 'Medicare IRMAA MAGI thresholds (MFJ/Single) and Part B/D monthly surcharges, all 5 tiers',
    fields: ['irmaaMFJThresholds', 'irmaaSingleThresholds', 'irmaaPartBSurcharges', 'irmaaPartDSurcharges', 'IRMAA_MFJ_THRESHOLDS', 'IRMAA_SINGLE_THRESHOLDS', 'IRMAA_PART_B_MONTHLY', 'IRMAA_PART_D_MONTHLY'],
    citation: 'CMS 2027 Medicare Part B/D fact sheet',
    sourceUrl: 'https://www.cms.gov/newsroom/fact-sheets/2027-medicare-parts-b-premiums-deductibles',
    category: 'annual-indexed',
    coveredByWizard: true,
    lastVerifiedYear: 2027,
  },
  {
    id: 'hsa-limits',
    description: 'HSA self-only/family annual contribution limits and the age-55+ catch-up',
    fields: ['irsHsaSelfLimit', 'irsHsaFamilyLimit', 'irsHsaCatchupLimit', 'FALLBACK_HSA_SELF_LIMIT', 'FALLBACK_HSA_FAMILY_LIMIT', 'FALLBACK_HSA_CATCHUP'],
    citation: 'IRS Rev. Proc. 2026-24',
    sourceUrl: 'https://www.irs.gov/publications/p969',
    documentUrl: 'https://www.irs.gov/pub/irs-drop/rp-26-24.pdf',
    category: 'annual-indexed',
    coveredByWizard: true,
    lastVerifiedYear: 2027,
  },
  {
    id: 'self-employed-plan-limits',
    description: 'SIMPLE IRA base deferral, standard and ages-60–63 catch-ups, and the §401(a)(17) compensation limit (also bounds SEP-IRA and Solo 401(k) profit-sharing)',
    fields: ['irsSimpleLimit', 'irsSimpleCatchupLimit', 'irsSimpleSuperCatchupLimit', 'irs401aSeventeenLimit', 'FALLBACK_SIMPLE_LIMIT', 'FALLBACK_SIMPLE_CATCHUP', 'FALLBACK_SIMPLE_SUPER_CATCHUP', 'FALLBACK_401A17_LIMIT'],
    citation: 'IRS Notice 2026-66',
    sourceUrl: 'https://www.irs.gov/retirement-plans/plan-participant-employee/retirement-topics-simple-ira-contribution-limits',
    documentUrl: 'https://www.irs.gov/pub/irs-drop/n-26-66.pdf',
    category: 'annual-indexed',
    coveredByWizard: true,
    lastVerifiedYear: 2027,
  },

  // ── Statutory-fixed, registry-only (no FireInputs field — rarely changes, but not never) ──
  {
    id: 'early-withdrawal-rules',
    description: 'Age 59½ early-withdrawal threshold, the 10% penalty rate, and the Roth 5-year seasoning requirement',
    fields: ['EARLY_WITHDRAWAL_AGE', 'EARLY_WITHDRAWAL_PENALTY', 'ROTH_SEASONING_YEARS'],
    citation: 'IRC §72(t)',
    sourceUrl: 'https://www.irs.gov/retirement-plans/plan-participant-employee/retirement-topics-tax-on-early-distributions',
    category: 'statutory-fixed',
    coveredByWizard: false,
    lastVerifiedYear: 2026,
  },
  {
    id: 'rmd-ages',
    description: 'RMD starting age — 72 for those born 1950 or earlier, 73 for 1951–1959, 75 for 1960+',
    fields: ['RMD_AGE_PRE_1951', 'RMD_AGE_PRE_1960', 'RMD_AGE_POST_1960'],
    citation: 'SECURE Act §114, SECURE 2.0 Act §107; 26 CFR 1.401(a)(9)-2(b)(2)',
    sourceUrl: 'https://www.irs.gov/retirement-plans/plan-participant-employee/retirement-topics-required-minimum-distributions-rmds',
    category: 'statutory-fixed',
    coveredByWizard: false,
    lastVerifiedYear: 2026,
  },
  {
    id: 'ira-first-home-buyer-exception',
    description: 'Lifetime cap on the IRC §72(t)(2)(F) first-time-homebuyer early-withdrawal exception',
    fields: ['IRA_FIRST_HOME_BUYER_LIFETIME_CAP'],
    citation: 'IRC §72(t)(2)(F)',
    sourceUrl: 'https://www.irs.gov/publications/p590b',
    category: 'statutory-fixed',
    coveredByWizard: false,
    lastVerifiedYear: 2026,
  },
  {
    id: 'hsa-non-medical-penalty',
    description: 'HSA non-medical early-withdrawal penalty (20%), which applies before Medicare eligibility',
    fields: ['HSA_EARLY_WITHDRAWAL_PENALTY'],
    citation: 'IRS Pub 969',
    sourceUrl: 'https://www.irs.gov/publications/p969',
    category: 'statutory-fixed',
    coveredByWizard: false,
    lastVerifiedYear: 2026,
  },
  {
    id: 'medicare-eligibility-age',
    description: 'Age at which Medicare coverage starts for most people (65); the projection switches from the pre-Medicare healthcare cost to the Medicare cost here, and the HSA penalty rule keys off it',
    fields: ['MEDICARE_ELIGIBLE_AGE'],
    citation: 'Social Security Act §226 (42 U.S.C. §426); Medicare.gov',
    sourceUrl: 'https://www.medicare.gov/basics/get-started-with-medicare/sign-up/when-can-i-sign-up-for-medicare',
    category: 'statutory-fixed',
    coveredByWizard: false,
    lastVerifiedYear: 2026,
  },
  {
    id: 'se-tax-floor',
    description: 'No self-employment tax when net earnings from self-employment (net profit × 92.35%) are under $400; not indexed',
    fields: ['SE_TAX_MIN_NET_EARNINGS'],
    citation: 'IRC §1402(b)(2); Schedule SE line 4c',
    sourceUrl: 'https://www.irs.gov/forms-pubs/about-schedule-se-form-1040',
    category: 'statutory-fixed',
    coveredByWizard: false,
    lastVerifiedYear: 2026,
  },
  {
    id: 'qbi-deduction-rate-range',
    description: '§199A qualified business income deduction: 20% of QBI, limited to 20% of taxable income less net capital gain, phased out over $150,000 (joint) / $75,000 (other) above the threshold',
    fields: ['QBI_DEDUCTION_RATE', 'QBI_PHASE_IN_RANGE_MFJ', 'QBI_PHASE_IN_RANGE_SINGLE'],
    citation: 'IRC §199A(a), (b)(3)(B), (d)(3) as amended by P.L. 119-21 §70105',
    sourceUrl: 'https://www.law.cornell.edu/uscode/text/26/199A',
    category: 'statutory-fixed',
    coveredByWizard: false,
    lastVerifiedYear: 2026,
  },
  {
    id: 'qbi-threshold-min-deduction',
    description: '§199A threshold amounts and the minimum deduction for active QBI (2027: $416,600 joint / $208,300 other; $415 minimum with at least $1,030 of active QBI); CPI-indexed, rolled by hand each year (no fetcher)',
    fields: ['QBI_THRESHOLD_MFJ', 'QBI_THRESHOLD_SINGLE', 'QBI_MIN_DEDUCTION', 'QBI_MIN_DEDUCTION_QBI'],
    citation: 'IRC §199A(e)(2), (i); Rev. Proc. 2026-35 §3.28',
    sourceUrl: 'https://www.irs.gov/pub/irs-drop/rp-26-35.pdf',
    category: 'annual-indexed',
    coveredByWizard: false,
    lastVerifiedYear: 2027,
  },
  {
    id: 'simple-ira-early-penalty',
    description: 'SIMPLE IRA’s elevated 25% early-withdrawal penalty during an account’s first two years',
    fields: ['SIMPLE_EARLY_WITHDRAWAL_PENALTY'],
    citation: 'IRC §72(t)(6)',
    sourceUrl: 'https://www.irs.gov/retirement-plans/simple-ira-withdrawal-and-transfer-rules',
    category: 'statutory-fixed',
    coveredByWizard: false,
    lastVerifiedYear: 2026,
  },
  {
    id: 'solo-401k-sep-profit-sharing-rate',
    description: 'Approximate effective employer-contribution rate (~20%) for Solo 401(k) profit-sharing and SEP-IRA, derived from the §401(c)(2) net self-employment earnings adjustment, and the 25% plan rate at which the §401(a)(17) compensation limit caps it',
    fields: ['SOLO_401K_PROFIT_SHARING_RATE', 'SEP_PLAN_RATE'],
    citation: 'IRS Pub 560 worksheet',
    sourceUrl: 'https://www.irs.gov/publications/p560',
    category: 'statutory-fixed',
    coveredByWizard: false,
    lastVerifiedYear: 2026,
  },
  {
    id: 'ss-provisional-income-thresholds',
    description: 'Social Security provisional-income thresholds — unindexed since 1983 (base) / 1993 (second tier) — and the 85% max-taxable fraction',
    fields: ['SS_PROVISIONAL_BASE_SINGLE', 'SS_PROVISIONAL_BASE_MFJ', 'SS_PROVISIONAL_SECOND_SINGLE', 'SS_PROVISIONAL_SECOND_MFJ', 'SS_PROVISIONAL_ADDL_CAP_SINGLE', 'SS_PROVISIONAL_ADDL_CAP_MFJ', 'SS_TAXABLE_FRACTION'],
    citation: 'IRC §86',
    sourceUrl: 'https://www.irs.gov/taxtopics/tc423',
    category: 'statutory-fixed',
    coveredByWizard: false,
    lastVerifiedYear: 2026,
  },
  {
    id: 'payroll-tax-rates',
    description: 'Employee Social Security and Medicare payroll tax rates, the self-employment net-earnings factor, and the Additional Medicare Tax rate/thresholds',
    fields: ['SS_PAYROLL_RATE', 'SE_NET_EARNINGS_FACTOR', 'MEDICARE_PAYROLL_RATE', 'MEDICARE_SURTAX_RATE', 'MEDICARE_SURTAX_THRESHOLD_SINGLE', 'MEDICARE_SURTAX_THRESHOLD_MFJ'],
    citation: 'IRC §3101 (employee) and §1401, §1402(a)(12) (self-employment: twice these rates on 92.35% of net earnings); Additional Medicare Tax thresholds unindexed since 2013',
    sourceUrl: 'https://www.irs.gov/businesses/small-businesses-self-employed/questions-and-answers-for-the-additional-medicare-tax',
    category: 'statutory-fixed',
    coveredByWizard: false,
    lastVerifiedYear: 2026,
  },
  {
    id: 'niit',
    description: 'Net Investment Income Tax rate — same MAGI thresholds as the Additional Medicare Tax above, different base',
    fields: ['NIIT_RATE'],
    citation: 'IRC §1411',
    sourceUrl: 'https://www.irs.gov/individuals/net-investment-income-tax',
    category: 'statutory-fixed',
    coveredByWizard: false,
    lastVerifiedYear: 2026,
  },
  {
    id: 'section-121-exclusion',
    description: 'Home-sale capital gain exclusion (MFJ/Single) — unindexed since 1997',
    fields: ['SECTION_121_EXCLUSION_MFJ', 'SECTION_121_EXCLUSION_SINGLE'],
    citation: 'IRC §121',
    sourceUrl: 'https://www.irs.gov/taxtopics/tc701',
    category: 'statutory-fixed',
    coveredByWizard: false,
    lastVerifiedYear: 2026,
  },
  {
    id: 'pmi-cancellation',
    description: 'Loan-to-original-value share at which a borrower can cancel private mortgage insurance',
    fields: ['PMI_CANCEL_LTV'],
    citation: '12 U.S.C. §§4901(2), 4902(a) (Homeowners Protection Act)',
    sourceUrl: 'https://www.law.cornell.edu/uscode/text/12/4902',
    category: 'statutory-fixed',
    coveredByWizard: false,
    lastVerifiedYear: 2026,
  },
  {
    id: 'aca-structural-schedule',
    description: 'ACA FPL band edges (the original, non-ARP schedule), Medicaid expansion FPL threshold, and the 400% subsidy cliff itself',
    fields: ['ACA_FPL_TIERS', 'ACA_MEDICAID_FPL', 'ACA_FPL_CLIFF'],
    citation: 'IRC §36B(c)(1)(A); ACA Medicaid expansion (138% FPL)',
    sourceUrl: 'https://www.irs.gov/affordable-care-act/individuals-and-families/eligibility-for-the-premium-tax-credit',
    category: 'statutory-fixed',
    coveredByWizard: false,
    lastVerifiedYear: 2027,
    reviewEveryYears: 1,
  },
  {
    id: 'aca-age-curve',
    description: 'CMS federal default age rating curve (age 21 = 1.000 up to 64+ = 3.000), used to scale a marketplace quote between ages. Some states use their own curve; NY and VT do not age-rate',
    fields: ['ACA_AGE_CURVE'],
    citation: '45 CFR 147.102(a)(1)(iii) (3:1 age ratio) and (e) (default age curve); CMS Final Guidance Regarding Age Curves and State Reporting',
    sourceUrl: 'https://www.cms.gov/cciio/programs-and-initiatives/health-insurance-market-reforms/state-rating',
    category: 'statutory-fixed',
    coveredByWizard: false,
    lastVerifiedYear: 2026,
  },
  {
    id: 'aca-medicaid-expansion-states',
    description: 'Which states adopted the ACA Medicaid expansion (src/constants/acaMedicaidExpansion.ts) — sets the default for the expanded-Medicaid flag. States adopt or trigger expansion by ballot and legislation, so recheck yearly',
    fields: ['ACA_MEDICAID_EXPANSION_YEAR', 'acaStateExpanded'],
    citation: 'KFF, Status of State Action on the Medicaid Expansion Decision',
    sourceUrl: 'https://www.kff.org/affordable-care-act/state-indicator/state-activity-around-expanding-medicaid-under-the-affordable-care-act/',
    category: 'annual-indexed',
    coveredByWizard: false,
    lastVerifiedYear: 2027,
    reviewEveryYears: 1,
  },
  {
    id: 'sepp-afr-safe-harbor',
    description: '72(t) SEPP amortization/annuitization interest-rate safe-harbor floor (5%) — the real cap is the greater of 5% or 120% of the published mid-term AFR, which changes monthly and isn’t tracked as an app constant; this floor is what the app can actually check',
    fields: ['SEPP_AFR_SAFE_HARBOR'],
    citation: 'IRS Notice 2022-6',
    sourceUrl: 'https://www.irs.gov/pub/irs-drop/n-22-06.pdf',
    category: 'statutory-fixed',
    coveredByWizard: false,
    lastVerifiedYear: 2026,
  },
  {
    id: 'ss-full-retirement-age',
    description: 'Social Security Full Retirement Age used in textual references (67, for anyone born 1960+, which is everyone currently modeled)',
    fields: ['SS_FULL_RETIREMENT_AGE'],
    citation: '42 U.S.C. §416(l)',
    sourceUrl: 'https://www.ssa.gov/benefits/retirement/planner/agereduction.html',
    category: 'statutory-fixed',
    coveredByWizard: false,
    lastVerifiedYear: 2026,
  },
  {
    id: 'rmd-uniform-lifetime-table',
    description: 'IRS Uniform Lifetime Table — the RMD divisor by age, used for every account owner’s own lifetime RMDs',
    fields: ['RMD_TABLE'],
    citation: 'IRS Pub 590-B, Treas. Reg. §1.401(a)(9)-9 Table III',
    sourceUrl: 'https://www.irs.gov/publications/p590b',
    category: 'statutory-fixed',
    coveredByWizard: false,
    lastVerifiedYear: 2026,
  },
  {
    id: 'sepp-single-life-table',
    description: 'IRS Single Life Expectancy Table (Table I) — used for 72(t) SEPP’s RMD method and inherited-account stretch/10-year-rule RMDs, distinct from the Uniform Lifetime Table above',
    fields: ['SEPP_SINGLE_LIFE_TABLE'],
    citation: 'IRS Pub 590-B Appendix B, Treas. Reg. §1.401(a)(9)-9(b) (post-2022 edition)',
    sourceUrl: 'https://www.irs.gov/publications/p590b',
    category: 'statutory-fixed',
    coveredByWizard: false,
    lastVerifiedYear: 2026,
  },
  {
    id: 'survivor-benefit-rules',
    description: 'Earliest widow(er) survivor-benefit claiming age (60), the reduction factor at that age (71.5%), and the widow(er)\'s limit (82.5% of the deceased\'s PIA) when the deceased claimed early',
    fields: ['SURVIVOR_BENEFIT_MIN_AGE', 'SURVIVOR_BENEFIT_MIN_FACTOR', 'RIB_LIM_PIA_SHARE'],
    citation: 'SSA survivor benefit rules; 42 USC 402(e)(2)(D) and POMS RS 00615.320 for the widow(er)\'s limit',
    sourceUrl: 'https://www.ssa.gov/benefits/survivors/survivorchartred.html',
    category: 'statutory-fixed',
    coveredByWizard: false,
    lastVerifiedYear: 2026,
  },
  {
    id: 'state-income-tax-table',
    description: 'Bundled 51-jurisdiction state income tax table (brackets, deduction, credit-form exemptions with the Utah income phase-out and the Oregon income cap and federal-tax subtraction, federal-standard-deduction flag, Social Security flag, the CT, SC and WI deduction phase-outs, and the AR, DE, GA, IA, IL, MI, MS, NY, PA and WI retirement-income exclusions) that stateTaxSelection snapshots are materialized from. Lives in src/constants/stateIncomeTax.ts and is refreshed by a code change (see the state-table routine in docs/development.md), not by the Annual Update Wizard, which only adopts the bundle into a user snapshot. sourceUrl carries the table year: bump it with each refresh. Tax Foundation publishes a year’s table in mid-February, so do not bump lastVerifiedYear in January before the new page exists and the bundle has been refreshed from it. The page always mentions the following year, so the NEW YEAR signal from check:legal-refs is a false positive for this entry; lastVerifiedYear staleness is the only real signal',
    fields: ['STATE_INCOME_TAX_TABLE', 'STATE_TAX_TABLE_YEAR', 'stateTaxSelection'],
    citation: 'Tax Foundation, State Individual Income Tax Rates and Brackets for 2026, cross-checked per row against state revenue department publications, statutes and session laws (the ratesSourceUrl field on each row); state revenue department pages for Social Security treatment; credit rows (CA, DE, NE, OR, UT) from the FTB October 2026 tax news and 2026 rate schedules, Delaware DOR estimated-tax instructions, Nebraska DOR draft 2026 Form 1040N, Oregon DOR 2026 withholding formulas (exemption credit, its income limit, federal tax subtraction and its phase-out table) and Utah Tax Commission TC-40 instructions (taxpayer tax credit and its 1.3% phase-out); see creditSourceUrl on each row; retirement exclusions from the PA DOR gross-compensation guide, the Illinois DOR retirement-income subtraction, the NY DTF seniors page and IT-201 instructions (line 29), the Delaware DOR pension-exclusion FAQ, the Arkansas DFA pensions and annuities guide, the Iowa DOR retirement income tax guidance, MCL 206.30 with Michigan Treasury Form 446 (2026), O.C.G.A. §48-7-27(a)(5), the Wisconsin DOR retired-persons page and Publication 106, and Mississippi Administrative Code title 35, part 3, chapter 02-07',
    sourceUrl: 'https://taxfoundation.org/data/all/state/state-income-tax-rates-2026/',
    category: 'annual-indexed',
    coveredByWizard: false,
    lastVerifiedYear: 2026,
  },
]
