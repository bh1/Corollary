import type { FieldType, FireInputs } from '../types/index'
import { DEF, LEGALLY_SOURCED_DEFAULT_KEYS } from '../state/defaults'
import type { FlagName } from '../flags'
import { MORTGAGE_RATE_SUSPECT } from '../constants/financial'
import { inputsPath, type InputKey } from './inputs/sections'

export interface FieldDef {
  key: string
  label: string
  type: FieldType
  tip?: string
  /** Hidden entirely unless FLAGS[flag] is true. See src/flags.ts. */
  flag?: FlagName
  /** Unit suffix shown in the input for an amount per year or per month. */
  per?: 'yr' | 'mo'
  /** Placeholder shown instead of 0 when the field is empty, e.g. "No cap". */
  empty?: string
}

export const IDENTITY_FIELDS_A: FieldDef[] = [
  { label: 'Name',       key: 'Name',      type: 'text', tip: "This person's first name — used to label fields and charts throughout the app." },
  { label: 'Birth year', key: 'BirthYear', type: 'num', tip: 'Enter your birth year — current age is calculated automatically and advances each January.' },
]
export const IDENTITY_FIELDS_B: FieldDef[] = [
  { label: 'Retire at', key: 'RetireAge', type: 'num', tip: 'The age when this person stops working. Drives CoastFIRE, Scenarios, and the accumulation window.' },
  { label: 'Plan to age',       key: 'LifeExp',   type: 'num', tip: 'Projection runs through this age. Use 90+ to plan conservatively for longevity. With a partner, the plan runs to the later of the two. After the earlier one passes, the survivor carries on alone. The projection stops at age 120.' },
]
export const INCOME_FIELDS: FieldDef[] = [
  { label: 'Salary',          key: 'Salary',       type: 'dollar', per: 'yr' },
  { label: 'Raises, above inflation', key: 'SalaryGrowth', type: 'pct',   tip: "Raise above inflation. At 2%, $100,000 becomes $102,000 next year. Don't add inflation on top." },
  { label: 'Salary cap',       key: 'SalaryCap',    type: 'dollar', per: 'yr', empty: 'No cap' },
  { label: 'Bonus, % of salary',          key: 'Bonus',        type: 'pct',   tip: 'The plan invests your bonus after tax, so it adds to savings rather than covering spending. Counts as ordinary income for Social Security taxability, IRMAA and ACA MAGI while this person works.' },
]
// Not part of BREAK_FIELDS: those rows show only once a break has started (sections.ts
// gates them on the career-break switch), and so does the start age.
export const BREAK_START_FIELD: FieldDef =
  { label: 'Break start age', key: 'BreakStartAge', type: 'num', tip: "Age this person's career break begins. Salary and contributions stop here until the return age below. While nobody is retired, living costs that the household's pay does not cover come out of savings during the break." }
export const BREAK_FIELDS: FieldDef[] = [
  { label: 'Break end age (return to work)',           key: 'BreakEndAge',       type: 'num', tip: "Age this person returns to work after the break. Must be after the break's start age." },
  { label: 'Income during break ($/yr)', key: 'BreakIncome',      type: 'dollar', tip: 'Income earned during the break, if any — e.g. part-time consulting. 0 assumes no income during the break.' },
  { label: 'Salary at return from break ($)',           key: 'BreakReturnSalary', type: 'dollar', tip: 'Expected salary immediately upon returning to work, in today\'s dollars. It grows at the normal rate from there. Leave at 0 to resume at the pre-break salary growth path instead.' },
]
// Balance fields by account family. The Inputs tab places them through the manifest
// (inputs/sections.ts), so these arrays only feed the field lookup below.
export const EMPLOYER_PLAN_BALANCE_FIELDS: FieldDef[] = [
  { label: '401(k), pre-tax', key: 'Trad401kBalance', type: 'dollar', tip: 'Traditional 401k or 403b. Pre-tax contributions; taxable on withdrawal. Drives future RMDs.' },
  { label: 'Roth 401(k)', key: 'Roth401kBalance', type: 'dollar', tip: "In-plan Roth 401(k)/403(b) balance — distinct from a Roth IRA. Withdrawals are pro-rata between contributions and earnings on every distribution, unlike a Roth IRA's contributions-first order. Once you're 59½ and the 5-year clock from your First Roth IRA contribution year has run, withdrawals are fully tax- and penalty-free. Before that, a balance entered directly here is treated as 100% earnings, since the app has no contribution history for it — see the Glossary's \"Roth Withdrawal Ordering\" entry for the full comparison." },
  { label: '457(b)', key: '457bBalance', type: 'dollar', tip: 'Governmental 457(b) plan balance. Pre-tax in, ordinary income on withdrawal like a 401(k) — but no 10% early-withdrawal penalty at any age, so this app draws it down first. Subject to its own independent RMD — see the Glossary\'s "457(b) Governmental Plan" entry for the full comparison.' },
]
export const IRA_BALANCE_FIELDS: FieldDef[] = [
  { label: 'Traditional IRA', key: 'TradIraBalance', type: 'dollar', tip: `Standalone Traditional IRA balance (separate from a 401k/403b). Pre-tax on withdrawal except for the nondeductible-basis share, tracked in ${inputsPath('ira-basis')}. Subject to RMDs, computed and forced independently of a 401(k)/403(b)'s own RMD.` },
  { label: 'Traditional IRA basis', key: 'TradIraBasis', type: 'dollar', tip: "Cumulative nondeductible contributions never yet deducted or converted — your own running total from Form 8606. Defaults to $0, treating the whole balance as pre-tax until you enter a real figure. A withdrawal or conversion is taxed pro-rata — see the Glossary's \"Pro-rata basis\" entry." },
  { label: 'Roth IRA', key: 'RothIraBalance', type: 'dollar', tip: 'After-tax contributions; tax-free growth and withdrawal. No RMDs. Best for early retirement draws.' },
  { label: 'Roth IRA contributions to date', key: 'RothContribBasis', type: 'dollar', tip: "Cumulative Roth IRA contributions (not conversions, tracked separately below) never yet withdrawn — your own running total. Always the first dollars out on a withdrawal, tax- and penalty-free at any age. Defaults to $0, which conservatively overstates your tax exposure until you enter a real figure — see the Glossary's \"Roth Withdrawal Ordering\" entry for the full order." },
  { label: 'First Roth IRA contribution', key: 'RothFirstContributionYear', type: 'num', tip: "The year of your first Roth IRA contribution — anchors the account-level 5-year clock (distinct from each conversion's own clock). Once you're 59½ and this clock has run, withdrawals are fully tax- and penalty-free. The Roth 401(k) uses the same clock. Defaults to the current year, so the clock is unsatisfied until you enter your real figure — see the Glossary's \"Roth Withdrawal Ordering\" entry." },
]
export const SELF_EMPLOYED_BALANCE_FIELDS: FieldDef[] = [
  { label: 'Solo 401(k)', key: 'Solo401kBalance', type: 'dollar', tip: "Solo 401(k) balance — a 401(k) for the self-employed with no other employees. Pre-tax; taxable on withdrawal, same 10% early-withdrawal penalty as a Traditional 401(k)/IRA. Subject to RMDs, computed and forced independently of your other 401(k)/403(b)'s own RMD." },
  { label: 'SEP-IRA', key: 'SepIraBalance', type: 'dollar', tip: 'SEP-IRA balance — an employer-only contribution plan for the self-employed (no employee elective deferral). Pre-tax; taxable on withdrawal, standard 10% early-withdrawal penalty. Subject to RMDs, aggregated with your other IRA-family balances (Traditional IRA, SIMPLE IRA) for one combined RMD.' },
  { label: 'SIMPLE IRA', key: 'SimpleIraBalance', type: 'dollar', tip: `SIMPLE IRA balance. Pre-tax; taxable on withdrawal. Early-withdrawal penalty is 25% (not the standard 10%) during the account's first two years of participation — see the first-contribution-year field in ${inputsPath('self-employed-plans')}. Subject to RMDs, aggregated with your other IRA-family balances.` },
]
export const HEALTH_RESTRICTED_BALANCE_FIELDS: FieldDef[] = [
  { label: 'HSA', key: 'HsaBalance', type: 'dollar', tip: 'Health Savings Account. Triple tax-advantaged: pre-tax in, grows tax-free, tax-free for healthcare.' },
]
export const OTHER_BALANCE_FIELDS: FieldDef[] = [
  { label: 'Brokerage',     key: 'TaxableBalance', type: 'dollar', tip: 'Invested accounts with no tax shelter. First account drawn in retirement (most tax-flexible pre-59½).' },
  { label: 'Cash', key: 'CashBalance',    type: 'dollar', tip: 'Cash held outside investments — checking, savings, money market. Counted in net worth and carried through the projection at a flat real value (no growth, no decay), since it earns no meaningful return above inflation. It is your reserve: spending and taxes come from it only once every invested account is empty. Used first for a home down payment, ahead of your invested accounts.' },
]
export const EMPLOYER_PLAN_CONTRIB_FIELDS: FieldDef[] = [
  { label: '401(k) contribution',       key: 'ContribRate', type: 'pct',    tip: '% of salary deferred to 401k. All of it is treated as pre-tax: Roth 401(k) deferrals are not modelled. Subject to IRS annual limit. Higher rate = faster FIRE, lower take-home.' },
  { label: 'Employer match',               key: 'Match',       type: 'pct',    tip: 'Free money from employer on top of your contribution. Enter the % of salary the employer will match dollar for dollar, which is credited only up to what you defer (a match on your first 3% of pay is 3%; a 50% match on your first 6% is 3%). Pay above the §401(a)(17) limit earns no match.' },
  { label: 'Mega backdoor Roth', key: 'MegaBackdoorContrib', type: 'dollar', per: 'yr', tip: "After-tax 401(k) contribution, assumed promptly converted in-plan to Roth — check with your plan administrator that yours allows this. Since it's already after-tax money, no conversion tax applies here, unlike the Roth Ladder or a Traditional IRA conversion. Bounded by your §415(c) headroom, a larger limit than the plain 401(k) deferral limit alone. It also can't exceed your pay left after other deferrals." },
  { label: '457(b) contribution', key: '457bContribRate', type: 'pct', tip: `% of salary deferred to a governmental 457(b) — stacks independently of the 401(k) limit, so maxing both in the same year is possible. Uses the same base/catch-up limits as a 401(k), set in ${inputsPath('irs-limits')}, except in your plan's final three years before Normal Retirement Age below. See the Glossary's "457(b) Governmental Plan" entry for that special catch-up.` },
  { label: '457(b) normal retirement age', key: 'NormalRetirementAge', type: 'num', tip: "Your 457(b) plan's own normal retirement age — not necessarily your planned FIRE age. Anchors the 3-year window before it where a special catch-up can apply instead of the standard age-50+ one. Defaults to 65; has no effect unless you also enter underutilized room below — see the Glossary's \"457(b) Governmental Plan\" entry." },
  { label: '457(b) unused room', key: '457bUnderutilizedRoom', type: 'dollar', empty: 'None', tip: "Your own historical underutilized 457(b) deferral room — the basis the final-three-years special catch-up is capped by. Defaults to $0, meaning no special catch-up applies until you enter a real figure from your plan's records. See the Glossary's \"457(b) Governmental Plan\" entry for how the catch-up ceiling is calculated." },
]
export const SELF_EMPLOYED_CONTRIB_FIELDS: FieldDef[] = [
  { label: 'Net self-employment earnings', key: 'NetSEEarnings', type: 'dollar', per: 'yr', tip: `Business income minus expenses, before self-employment tax (Schedule C, line 31). The plan works out the tax. It assumes no retirement contribution from this income: that needs a plan in ${inputsPath('self-employed-plans')} or a plan balance in ${inputsPath('balances')}.` },
  { label: 'Solo 401(k) deferral', key: 'Solo401kContribRate', type: 'pct', tip: `% of net self-employment earnings deferred as your own employee contribution to a Solo 401(k), capped at the standard 401(k) limit, set in ${inputsPath('irs-limits')}. Entering a rate here, or a Solo 401(k) balance, also adds the employer contribution set below. With neither, nothing goes in. See the Glossary's "Self-Employed Plans" entry for how the combined total is capped.` },
  { label: 'Employer contribution, % of net earnings', key: 'SEEmployerRate', type: 'pct', tip: `What your business puts into your Solo 401(k) or SEP-IRA, on top of your own deferral. Net earnings here means your profit less half of the self-employment tax. The legal limit is 20%, which is also the default. Enter 0 if your business puts nothing in. It applies only with a Solo 401(k) rate or balance, or a SEP-IRA balance. The dollar limits in ${inputsPath('irs-limits')} still apply.` },
  { label: 'SIMPLE IRA deferral', key: 'SimpleContrib', type: 'dollar', per: 'yr', tip: `Annual SIMPLE IRA elective deferral, a flat dollar amount (matching how real SIMPLE plan elections work) — capped by the SIMPLE base limit plus your age-appropriate catch-up, set in ${inputsPath('irs-limits')}. See the Glossary's "Self-Employed Plans" entry for the ages-60-63 super catch-up.` },
  { label: 'SIMPLE employer contribution', key: 'SimpleMatchRate', type: 'pct', tip: `SIMPLE IRA's employer contribution, as a % of net self-employment earnings — a 3% match (or 2% nonelective), so this defaults to 3%. It is paid dollar for dollar on the deferral you make, so with no SIMPLE deferral there is no match, and a SIMPLE plan replaces any Solo 401(k) or SEP-IRA contribution on the same earnings. Applied the same way the 401(k) employer match (${inputsPath('workplace')}) applies to salary.` },
  { label: 'SIMPLE first contribution year', key: 'SimpleFirstContribYear', type: 'num', tip: "The year of your very first contribution to this SIMPLE IRA — anchors the 2-year window during which an early withdrawal incurs a 25% penalty instead of the standard 10% (IRC §72(t)(6)). Defaults to the current year, meaning the window is treated as not yet elapsed until you enter your real first-contribution year." },
]
export const IRA_CONTRIB_FIELDS: FieldDef[] = [
  { label: 'Traditional IRA', key: 'TradIraContrib', type: 'dollar', per: 'yr', tip: `Annual Traditional IRA contribution — shares one combined limit with Roth IRA, so room the Roth phase-out excludes is still available here. Whether it's deductible depends on the "Covered by a workplace retirement plan?" toggle in ${inputsPath('iras')} (appears once you use it; Show more fields) and the deduction phase-out bands (updated with each app release), not on your Roth room. See the Glossary's "Traditional IRA & Backdoor Roth" entry for the full deduction rules.` },
  { label: 'Roth IRA', key: 'RothContrib', type: 'dollar', per: 'yr', tip: 'Annual Roth IRA contribution. Subject to IRS income phase-outs and contribution limit. The income tested is after your 401(k) and 457(b) deferrals.' },
  { label: 'Convert IRA to Roth each year', key: 'TradIraConvertAmt', type: 'dollar', per: 'yr', tip: `Annual amount converted from Traditional IRA to Roth IRA — e.g. a backdoor Roth (converting nondeductible basis, generally tax-free) or converting pre-tax IRA money (ordinary income, pro-rata against your basis). It repeats every year from next year until the IRA is empty, with no start or stop age. The taxable part counts as ACA and IRMAA income, like a 401(k) conversion. Enter that basis in ${inputsPath('ira-basis')}. A taxable conversion also carries state tax once you pick a state in ${inputsPath('filing')}. Distinct from the 401(k) conversions in ${inputsPath('roth-strategy')}, which have their own ages and never touch the IRA.` },
]

// Traditional IRA early-withdrawal-penalty exceptions (Pub 590-B), distinct from the
// 401k exception list — only the shared 72(t)/SEPP window applies to both. Per-year
// dollar amounts the user attributes to each exception category, the same flat-scalar
// shape sepp72tAnnualAmount already uses.
export const IRA_EXCEPTION_FIELDS: FieldDef[] = [
  { label: 'First-home withdrawal', key: 'IraFirstHomeBuyerAmt', type: 'dollar', tip: 'Amount of a Traditional IRA withdrawal exempt from the 10% penalty under the first-time-homebuyer exception — a $10,000 lifetime allowance enforced once across the whole projection, not per year. Ordinary income tax still applies; only the penalty is waived.' },
  { label: 'Higher-education withdrawal', key: 'IraHigherEdAmt', type: 'dollar', tip: 'Amount exempt each year from the 10% penalty under the qualified higher-education-expenses exception (IRC §72(t)(2)(E)) — no dollar cap. Covers tuition, fees, books, and room and board for you, your spouse, or a dependent.' },
  { label: 'Medical withdrawal', key: 'IraMedicalAmt', type: 'dollar', tip: 'Amount exempt each year from the 10% penalty under the unreimbursed-medical-expenses exception (IRC §72(t)(2)(B)) — only the portion of medical expenses exceeding 7.5% of AGI qualifies; self-certified, not cross-checked against a modeled AGI.' },
  { label: 'Health insurance while unemployed', key: 'IraHealthInsUnemployedAmt', type: 'dollar', tip: 'Amount exempt each year from the 10% penalty under the health-insurance-premiums-while-unemployed exception (IRC §72(t)(2)(D)) — requires having collected unemployment compensation for 12+ consecutive weeks.' },
]
export const HEALTH_RESTRICTED_CONTRIB_FIELDS: FieldDef[] = [
  { label: 'Own contribution',    key: 'HSAEmployee', type: 'dollar', per: 'yr', tip: `Your own HSA contribution. Pre-tax and reduces taxable income. Combined with your spouse's own contribution, clamped to the real IRS limit (+ age-55 catch-up) for the HSA coverage type above — self-only or family. The limits themselves are in ${inputsPath('irs-limits')}.` },
  { label: 'Employer contribution',    key: 'HSAEmployer', type: 'dollar', per: 'yr', tip: 'Employer HSA contribution. Counts toward the same shared contribution limit as your own employee contribution above.' },
  { label: 'Medical spending from the HSA', key: 'HSAQualifiedMedicalSpend', type: 'dollar', per: 'yr', tip: "How much of each year's HSA withdrawal goes to qualified medical expenses — always tax- and penalty-free. From 65, premiums for Medicare Part B, Part D and Medicare Advantage count too, but Medigap premiums do not. Anything beyond that is taxed as ordinary income, plus a 20% penalty before 65. Defaults to $0; set it above $0 only if you're using your HSA as a long-term investment account — see the Glossary's \"HSA Real Tax Treatment\" entry." },
]
/** What a Social Security statement leaves out, said wherever a benefit is entered. */
export const SS_STATEMENT_NOTE = 'The statement assumes you keep earning what you earned last year until you claim. If you will stop earlier, your benefit will be lower: use the calculator in your my Social Security account and enter the earnings you expect from now on.'

export const SS_FIELDS: FieldDef[] = [
  { label: 'Annual benefit at claiming age', key: 'SS',    type: 'dollar', per: 'yr', tip: `From your ssa.gov statement, for the claiming age below. Your own worker benefit only. ${SS_STATEMENT_NOTE} Guided Social Security setup beside the section title walks you through it.` },
  { label: 'Claiming age',               key: 'SSAge', type: 'num',    tip: 'When you start collecting; not necessarily your Full Retirement Age. Changing it rescales the annual benefit above to the new age. Claiming before Full Retirement Age while you still earn above a yearly limit withholds part of the benefit.' },
]
export const SS_CUT_FIELDS: FieldDef[] = [
  { label: 'Benefit cut starts in', key: 'ssCutYear', type: 'num', empty: 'Year', tip: 'The calendar year a trust-fund shortfall starts cutting Social Security. Needs a year above 0 to take effect. From that year to the end of the plan, every payment is cut. That includes your own, spousal and survivor benefits, even ones already being paid. The latest Social Security Trustees Report (ssa.gov/oact/TR) gives the projected depletion year.' },
  { label: 'Share still paid after the cut', key: 'ssCutPayablePct', type: 'pct', tip: 'The share of each benefit still paid from the cut year on. The latest Social Security Trustees Report (ssa.gov/oact/TR) gives the share payable once the trust fund runs out. Used only while the cut is switched on.' },
]
export const HC_FIELDS: FieldDef[] = [
  { label: 'Health insurance before 65, after subsidy', key: 'HCCost',       type: 'dollar', per: 'yr', tip: `Annual ACA marketplace premium after any subsidy. Used as-is in the Projection unless you also enter the second-cheapest Silver plan's price in the ACA inputs on the ACA tab — once that's set, the Projection prices this year-by-year from your actual income instead. The FIRE target always uses this flat figure, never the Silver plan price, so enter it even when you enter both. See the ACA tab for estimates either way.` },
  { label: 'Medicare from 65',  key: 'MedicareCost', type: 'dollar', per: 'yr', tip: 'Medicare Part B + D + supplement. Typically $3,000–$6,000/yr per person. Deducted from portfolio draw. Not charged while this person is covered by a working partner\'s employer plan.' },
]
export const INVESTMENT_FIELDS: FieldDef[] = [
  { label: 'Return while working, before inflation',          key: 'returnAccum',          type: 'pct', tip: 'Expected annual return while still investing. A diversified stock portfolio has historically returned 7–10% before inflation. Enter it that way: the plan takes your inflation rate off for you. 0% is used as entered (a stress-test assumption); a cleared field is stored as 0%; the 7% default applies only to a plan saved without this field.' },
  { label: 'Return in retirement, before inflation',            key: 'returnRetire',         type: 'pct', tip: 'Expected return after retirement with a more conservative allocation. Typically 1–2% lower than accumulation rate due to bond-heavier portfolio. 0% is used as entered; a cleared field is stored as 0%; the 5.5% default applies only to a plan saved without this field.' },
  { label: 'Inflation',                 key: 'inflation',            type: 'pct', tip: 'Assumed long-run annual inflation rate. All projections run in constant, inflation-adjusted dollars. 0% is used as entered; a cleared field is stored as 0%; the 3% default applies only to a plan saved without this field.' },
  { label: 'Return volatility',    key: 'returnStdDev',         type: 'pct', tip: "Standard deviation of annual real returns, used by every Monte Carlo run in the app (normal mode only — historical block-bootstrap mode ignores it, and so ignores your return assumptions too). 0 (or a cleared field) means no volatility: every path follows the projection. The 14% default applies only to a plan saved without this field. Historically ~17% for 100% equities, ~12% for a balanced 60/40 portfolio. See the Glossary's \"Sequence Risk\" entry for how the two Monte Carlo modes differ." },
  { label: 'Healthcare inflation above general',    key: 'healthcareInflationExcess', type: 'pct', tip: "How much faster healthcare costs grow than everything else, in real terms. Historically ~2 points above general inflation. 0% assumes healthcare costs hold flat like every other line item — most planners find that optimistic. Applies to ACA/private premiums and Medicare costs. It also raises the FIRE target in later years, which moves the funded figures, the age you can retire at and the CoastFIRE number." },
  { label: 'Housing inflation above general',       key: 'housingInflationExcess',    type: 'pct', tip: "How much faster insurance, maintenance and rent grow than everything else, in real terms. Property tax is unaffected — it tracks the home's assessed value separately. Historically ~1 point above general inflation for insurance." },
  { label: 'Unrealized gain in brokerage',              key: 'taxableGainFraction',  type: 'pct', tip: 'How much of your brokerage balance is profit today. If you put in $60,000 and it is now $100,000, enter 40%. Not sure? Leave 50%. The plan keeps track of it from then on.' },
  { label: 'Qualified dividend yield',                key: 'taxableQualifiedYield', type: 'pct', tip: "Qualified dividends your brokerage account pays each year, as a share of its balance. This is part of the return you set, not extra. The plan taxes it every year at long-term capital gains rates and counts it in income for Social Security taxation, IRMAA, ACA and NIIT. Reinvested dividends add to cost basis. A broad US stock index pays about 1.5%." },
  { label: 'Interest and other dividend yield',       key: 'taxableOrdinaryYield',  type: 'pct', tip: "Interest and non-qualified dividends your brokerage account pays each year, as a share of its balance. This is part of the return you set, not extra. The plan taxes it every year as ordinary income and counts it in income for Social Security taxation, IRMAA, ACA and NIIT. Bond funds and money market funds pay mostly this kind." },
  { label: 'Amount to leave behind',                key: 'bequestTarget',        type: 'dollar', empty: 'None', tip: "Desired minimum portfolio value at life expectancy, in today's dollars — leave at $0 if you're fine spending down to zero. Used by every Monte Carlo run in the app: \"success\" then means finishing above this amount, not merely above zero. See the Glossary's \"Sequence Risk\" entry." },
]
// Not part of INVESTMENT_FIELDS: StateTaxSelect renders this row itself, only while no state is
// selected. Declared standalone so its tip still joins the wizard fallback lookup below.
export const STATE_TAX_RATE_FIELD: FieldDef =
  { label: 'State income tax rate (%)', key: 'stateTaxRate', type: 'pct', tip: "A flat effective state income tax rate, used only while no state is selected above (Custom flat rate, or not chosen yet). It also taxes Social Security, which most states do not. Use 0% for no-income-tax states (FL, TX, NV, etc.); territories and hypothetical rates also go here. Pick your state above instead and its actual brackets replace this rate. Federal tax and FICA are calculated automatically from your income." }
export const STATE_TAX_SELECTION_FIELD: FieldDef =
  { label: 'State income tax', key: 'stateTaxSelection', type: 'text', tip: "The state you live in. Its brackets are applied to withdrawals, conversions and gains, and to Social Security where the state taxes it. Pick Custom flat rate if your state's figure looks wrong: it uses the single rate below. That rate also taxes Social Security, which most states do not. States marked unverified have a figure that couldn't be confirmed. County and city taxes are not included: add them to spending. The Glossary's State Income Tax entry lists which states leave retirement income untaxed." }
// Rendered by StateMoveSelect (keyRenderers), like the home state above.
export const STATE_MOVE_SELECTION_FIELD: FieldDef =
  { label: 'Move to another state', key: 'stateMoveSelection', type: 'text', tip: "A state you plan to move to, for example a lower-tax state for retirement. From the move year on, every year is taxed by this state's brackets, deduction and Social Security rule instead of your home state's. The switch is for the whole year: part-year residency is not split. A survivor after the move is taxed by this state too. The moved-to state uses the bundled figures, which update with each state table. The expanded-Medicaid setting in the ACA inputs does not switch by itself. Set it for the state you will live in by the first ACA year." }
export const STATE_MOVE_AGE_FIELD: FieldDef =
  { label: 'Move at Person 1’s age', key: 'stateMoveAge', type: 'num', tip: "This person's age in the first year taxed by the new state. An age not after today's makes no move." }
// The select fields below render through the Inputs key-renderer registry (src/tabs/inputs/
// keyRenderers.tsx), not a FieldRow, so they stay out of the wizard tip lookup.
export const FILING_STATUS_FIELD: FieldDef =
  { label: 'Filing status', key: 'filingStatus', type: 'text', tip: "Your federal filing status. It sets the tax brackets, the standard deduction, and the income bands for the Roth IRA phase-out, Social Security taxation and IRMAA. A couple is modelled filing jointly; married filing separately isn't modelled. Head of household is for one person with a qualifying dependent. It has its own brackets and standard deduction. Everything else uses the single figures, and state tax uses the single schedule." }
export const HSA_COVERAGE_FIELD: FieldDef =
  { label: 'HSA coverage', key: 'hsaCoverageType', type: 'text', tip: `Household-level — governs both spouses' HSAs, since the family limit, set in ${inputsPath('irs-limits')}, is a single shared pool. Self-only coverage is never shared: each spouse who carries their own self-only HDHP plan gets their own independent limit.` }
export const SEPP_SOURCE_FIELD: FieldDef =
  { label: 'SEPP source account', key: 'sepp72tSourceKind', type: 'text', tip: 'Which pre-tax account the SEPP series draws from. A 72(t) series is a single-account commitment — busting it triggers retroactive penalties on every prior distribution — so this is a real designation, not just whichever account has money.' }
export const BRIDGE_TYPE_FIELD: FieldDef =
  { label: 'Kind of bridge income', key: 'BridgeType', type: 'text', tip: "Sets the payroll-style tax on it. Self-employment (consulting, freelance, 1099 work) pays both halves of Social Security and Medicare tax, about 15.3% of 92.35% of the amount, and half of that tax is deducted from income. Wages (a part-time W-2 job) pay the employee half, 7.65%. Either way the income is also taxed as ordinary income." }
export const SEPP_PERSON_FIELD: FieldDef =
  { label: 'Whose SEPP?', key: 'sepp72tPerson', type: 'text', tip: "The person who owns the account the series draws from. A 72(t) series is tied to one account owner, and the start age is that person's age, so the 5-year and age-59½ tests run on their birthday." }
export const ROTH_FIELDS: FieldDef[] = [
  { label: 'Annual conversion amount ($)',     key: 'RothConvertAmt',      type: 'dollar', per: 'yr', tip: `Amount to convert from this person's pre-tax 401(k) to Roth IRA each year during their conversion window. It counts as ACA and IRMAA income. Used when conversions are sized as fixed amounts. The tax cost is computed automatically from real federal brackets, stacked on that year's other income and withdrawals, plus your state's brackets once you pick a state in ${inputsPath('filing')} — see the Glossary's "Roth Ladder" entry.` },
  { label: 'Start converting at age',         key: 'RothConvertStartAge', type: 'num',    tip: "This person's age. Typically set to their retirement age — convert during the low-income window between retirement and Social Security." },
  { label: 'Stop converting at age',          key: 'RothConvertEndAge',   type: 'num',    tip: 'The last conversion is the year before this age. Stop before RMDs begin (age 73, or 75 if born in 1960 or later) or when SS income pushes you into a higher bracket.' },
  { label: 'Fill-to-target income', key: 'rothConvertFillTarget', type: 'dollar', per: 'yr', tip: "Used when conversions are sized by a target: convert just enough each year to bring ordinary income up to this ceiling — e.g. the top of a tax bracket. Solved fresh each year against that year's actual income, including the withdrawals that fund your spending and pay the conversion's tax. It automatically stops short of the ACA subsidy cliff, in years someone is on a marketplace plan, if a benchmark premium is set. See the Glossary\'s \"Roth Ladder\" entry." },
]
export const BRIDGE_FIELDS: FieldDef[] = [
  { label: 'Annual bridge income ($)',     key: 'BridgeIncome',   type: 'dollar', per: 'yr', tip: 'Annual income from part-time work, consulting, or side income during the gap years, before tax. Reduces portfolio draw during vulnerable early retirement years. It is taxed as ordinary income and carries payroll or self-employment tax (see the kind below), so it also raises the tax on Social Security and any Roth conversion.' },
  { label: 'Bridge income starts at age', key: 'BridgeStartAge', type: 'num',    tip: "This person's age. Typically set to their retirement age. Bridge income begins here and counts toward ACA MAGI." },
  { label: 'Bridge income ends at age',   key: 'BridgeEndAge',   type: 'num',    tip: "This person's age. The income stops the year before this age — often when SS begins or when the other partner retires, so convert that date into this person's age." },
]
export const DEBT_FIELDS: FieldDef[] = [
  { label: 'Debt balance',     key: 'DebtBalance',        type: 'dollar', tip: 'Current outstanding balance across this person\'s non-mortgage, non-vehicle debt (credit cards, personal loans, student loans).' },
  { label: 'Payment',        key: 'DebtMonthlyPayment', type: 'dollar', per: 'mo', tip: 'Fixed monthly payment toward this debt. Reduces investable cash each month until the balance is paid off.' },
  { label: 'Interest rate', key: 'DebtRate',            type: 'pct', tip: 'Average annual interest rate across this debt balance.' },
]
export const VEHICLE_FIELDS: FieldDef[] = [
  { label: 'Vehicle',       key: 'Label',          type: 'text', tip: 'A short name for this vehicle, e.g. "Honda Civic" — shown in the section title and Overview.' },
  { label: 'Loan balance',    key: 'LoanBalance',    type: 'dollar', tip: 'Current outstanding loan balance. Set to 0 if this vehicle has no loan or doesn\'t exist.' },
  { label: 'Payment', key: 'MonthlyPayment', type: 'dollar', per: 'mo', tip: 'Fixed monthly payment on this vehicle loan.' },
  { label: 'Interest rate',   key: 'LoanRate',       type: 'pct', tip: 'Annual interest rate on this vehicle loan.' },
]
export const SPEND_PHASE_FIELDS: FieldDef[] = [
  { label: 'Phase name', key: 'Label',    type: 'text', tip: 'A short name for this spending period, e.g. "Round-the-world sabbatical" — shown in the phase list.' },
  { label: 'Spending',             key: 'Amount',   type: 'dollar', per: 'yr', tip: 'Household spending while this phase is active. It overrides current spending before retirement and the retirement spend target after it, so you can model a go-go / slow-go / no-go smile. Leave out income tax and loan payments at any age. In retirement, also leave out healthcare and owned-home costs, and include any rent, as with the retirement spend target.' },
  { label: 'From P1’s age',                 key: 'StartAge', type: 'num', tip: "Phase begins at this Person 1 age. Phases are matched on Person 1's age even when the spending is a household figure." },
  { label: 'Up to P1’s age',        key: 'EndAge',   type: 'num', tip: 'Phase ends the year before this age. Outside every phase, spending falls back to current spending (pre-retirement) or the retirement spend target (post-retirement).' },
]
export const SPEND_TARGET_FIELDS: FieldDef[] = [
  { label: 'Spending in retirement, excluding healthcare and owned-home costs', key: 'annualSpend', type: 'dollar', per: 'yr', tip: `What you plan to spend per year in retirement, in today's dollars. Leave out healthcare and the costs of a home entered in ${inputsPath('home')}. Those are added on top, and so are income tax and the loan payments in ${inputsPath('debts')} and ${inputsPath('vehicles')}. If you will rent in retirement, include that rent here. The plan never adds rent for you once someone retires. A spending phase covering a given age overrides this figure for that year.` },
  { label: 'Withdrawal rate', key: 'swr', type: 'pct', tip: 'The share of savings you spend in the first year of retirement. 4% means saving 25 times your yearly spending. A lower rate means a larger target. 4.00 is the classic 4% rule.' },
  { label: 'Spending today, including housing', key: 'currentAnnualSpend', type: 'dollar', per: 'yr', tip: `What you spend today on living expenses, per year. Include your rent or current mortgage payment. Leave out income tax, retirement savings, and the loan payments in ${inputsPath('debts')} and ${inputsPath('vehicles')}. The plan takes those out separately. A spending phase that covers an age before retirement overrides it.` },
]
export const HOME_FIELDS: FieldDef[] = [
  { label: 'Home value today', key: 'homeValueToday', type: 'dollar', tip: "What the home would sell for today. A recent appraisal or a few online estimates are close enough. The plan grows it by the home appreciation rate, and property tax is a % of it. What you owe comes off it to give your home equity." },
  { label: 'Mortgage balance owed', key: 'homeBalanceOwed', type: 'dollar', empty: 'Paid off', tip: "The principal balance on your latest mortgage statement. Leave out any home equity loan, and enter that as a debt. Blank means the home is paid off." },
  { label: 'Mortgage payment, principal and interest', key: 'homeMonthlyPI', type: 'dollar', per: 'mo', empty: 'None', tip: "The principal and interest part of your payment, as the statement splits it out. Leave out property tax, insurance and PMI, which the plan adds separately. The plan charges this amount until the loan is paid off. As with any mortgage in the plan, it stays the same in today's dollars. Inflation would shrink it in real life, so this is slightly cautious." },
  { label: 'Years left on the mortgage', key: 'homeYearsLeft', type: 'num', empty: '30', tip: `Years until the last payment. Part years are fine, such as 21.5. If you have paid extra, use the payoff date your lender gives now, not the original one. The balance, payment and years left fix the interest rate, so it is not asked for. Inputs shows the rate they imply, to check against your statement. If no rate from 0% to ${MORTGAGE_RATE_SUSPECT * 100}% fits them, the plan keeps your payment, moves the payoff date and shows a warning.` },
  { label: 'PMI', key: 'homePmiMonthly', type: 'dollar', per: 'mo', empty: 'None', tip: "Private mortgage insurance you still pay each month. Asked only while you owe more than 80% of the price you paid, or of today's value if that is blank. The plan stops it once the loan is down to that 80%. FHA mortgage insurance can last the whole loan. Add that to insurance and upkeep instead." },
  { label: 'Purchase price', key: 'homePurchasePrice', type: 'dollar', tip: "The home's total purchase price. For a home you will buy later, enter it in today's dollars: the plan does not raise it before you buy. Combined with the down payment % below to size the mortgage principal. For a home you already own, turn on the switch above and enter it as it stands today. On a sale, inflation shrinks this cost basis (and the $250k/$500k tax exclusion) in today's dollars, so a home that only keeps pace with inflation can still show a taxable gain." },
  { label: 'Down payment', key: 'homeDownPct', type: 'pct', tip: 'Down payment as a % of purchase price, paid from cash/taxable balances at purchase. The rest finances via the mortgage terms below. 0% is used as entered, for a VA or other no-down-payment loan.' },
  { label: 'Mortgage rate', key: 'homeMortgageRate', type: 'pct', tip: "Enter your mortgage's actual stated rate. Applied directly against the real-dollar principal for the full term — this model does not separately shrink the payment's real burden as inflation would in reality, so it's a slightly conservative (higher real cost) simplification over a 30-year loan. 0% is used as entered: the amount borrowed is repaid in equal monthly shares with no interest." },
  { label: 'Mortgage length, years', key: 'homeMortgageTerm', type: 'num', tip: 'Mortgage length in years (e.g. 30 or 15) — sets the amortization schedule alongside the rate above. Blank or 0 uses 30 years. Terms over 50 years are treated as 50.' },
  { label: 'PMI, % of loan per year', key: 'homePmiPct', type: 'pct', tip: "Private mortgage insurance, as a yearly % of the amount borrowed. Lenders usually charge it when you put less than 20% down, often 0.3% to 1.5%. Your loan estimate shows the exact cost. The plan charges it until the loan is down to 80% of the purchase price, when you can ask to have it removed. Extra principal gets you there sooner. FHA mortgage insurance follows other rules and can last the whole loan, so it is not modelled here." },
  { label: 'Bought at P1’s age', key: 'homePurchaseP1Age', type: 'num', tip: "This person's age when the home purchase happens. Carrying costs and mortgage payments begin that year. Today's age, or 0, means a purchase still to come this year, so the down payment comes out of your savings. An age in the past means you own it already, on the loan above. To enter such a home by its value and balance today, use the switch above." },
  { label: 'Rent today', key: 'currentAnnualRent', type: 'dollar', per: 'yr', tip: 'Your current rent, used as your housing cost for Cash Flow and the projection until (if ever) the home purchase below happens — mortgage/carrying costs take over from there. It stops when the first person retires. If you will rent in retirement, include that rent in your retirement spending.' },
  { label: 'Property tax rate', key: 'homePropertyTaxPct', type: 'pct', tip: "Annual property tax as a % of the purchase price, or of today's value for a home you own now. Held flat against that price — unlike insurance/maintenance below, it does not grow with the housing inflation excess, since it tracks the home's assessed value rather than general costs. 0% is used as entered." },
  { label: 'Insurance and upkeep', key: 'homeInsuranceMaint', type: 'dollar', per: 'yr', tip: `Annual homeowner's insurance + maintenance, in today's dollars. Grows with the housing inflation excess (${inputsPath('assumptions')}), unlike property tax above.` },
  { label: 'Home insurance, part of the above', key: 'homeInsurance', type: 'dollar', per: 'yr', empty: 'Not split out', tip: "How much of the insurance and upkeep amount is homeowner's insurance. Lenders usually collect it with the mortgage payment, through escrow. The rest counts as maintenance on the Real Estate tab. This only splits the amount above, so it never changes your plan's results." },
  { label: 'Appreciation, above inflation', key: 'homeAppreciation', type: 'pct', tip: "Growth in the home's value above inflation. US housing has averaged roughly 0.5–1% real over long periods. 0% holds the value flat in today's dollars." },
  { label: 'Extra principal', key: 'homeExtraMonthlyPayment', type: 'dollar', per: 'mo', empty: 'None', tip: 'Extra principal paid each month on top of the required mortgage payment — shortens the payoff and cuts total interest, at the cost of that cash flow while you keep paying it.' },
]
export const LIFE_INSURANCE_FIELDS: FieldDef[] = [
  { label: 'Death benefit ($)', key: 'LifeInsuranceBenefit', type: 'dollar', tip: 'What the policy pays if this person dies while covered. Enter the amount on the policy. It is a fixed sum, so the plan takes inflation off it until the death. It goes into the survivor\'s taxable account at the start of the next year and is not taxed as income. The projection models a death for a married couple filing jointly, the year after a life expectancy. The Survivor Planning tab shows a death at an age you pick.' },
  { label: 'Cover ends at age', key: 'LifeInsEndAge', type: 'num', empty: 'Retirement age', tip: 'The last age the policy pays at, that age included. A death after it pays nothing. Blank means the retirement age. For whole life cover, enter an age past the life expectancy.' },
]
export const SURVIVOR_FIELDS: FieldDef[] = [
  { label: 'Survivor spends, % of couple', key: 'survivorSpendPct', type: 'pct', tip: "% of couple-level spending the survivor needs after one partner dies — many costs (housing, some healthcare) don't halve, so this is rarely below 60-70%. Scales lifestyle spending in every projection year after the first partner passes their life expectancy. Housing and healthcare are modelled separately. Also drives the Survivor Planning tab's post-death budget, which the tab then grosses up for the survivor's tax as a single filer." },
]
export const ACA_FIELDS: FieldDef[] = [
  { label: 'Household size on your tax return', key: 'acaHouseholdSize', type: 'num', tip: 'Size of the tax household whose income counts toward ACA MAGI — you plus a spouse on a joint return, plus any dependents — not just who is enrolled. Larger household = higher FPL baseline = lower % of FPL = potentially larger subsidy. 0 uses 1 for a single filer and 2 for a couple. Turning the partner off or on takes them out or adds them.' },
  { label: 'Est. MAGI in retirement ($/yr)', key: 'acaMAGI', type: 'dollar', tip: "Modified Adjusted Gross Income for ACA purposes. Shown only when the estimate-from-plan switch is off. With it on, the ACA tab uses the Projection's household MAGI for each year (wages until each person's retire age, 401(k) conversions and bridge income inside their windows, the taxable part of IRA conversions, 100% of Social Security, capital gains, withdrawals). A manual value overrides only the ACA tab's first-ACA-year headline — the year-by-year table and the Projection's premium pricing ignore it. See the Glossary's \"MAGI\" entry for why ACA counts all of SS, unlike ordinary income tax." },
  { label: 'Est. annual dividends and fund payouts ($)', key: 'acaCapitalGains', type: 'dollar', tip: "Dividends and capital gain payouts your brokerage funds send you each year. Leave out gains from selling: the plan already counts those in each year's withdrawals. Not used once you set the yields under Balances, which cover the whole plan. Added to every projected year's ACA MAGI (the ACA tab's year-by-year table and, once a benchmark premium is set, the Projection's ACA repricing)." },
  { label: 'Real income growth for ACA indexing (%)', key: 'acaIndexingIncomeGrowth', type: 'pct', tip: "The ACA contribution caps are indexed up when premiums grow faster than incomes. Each year's caps are the 2027 table times (1 + healthcare inflation above general) ÷ (1 + this rate). The default is 1.5%. Set it equal to the healthcare inflation excess to hold the caps at their 2027 values. Higher means smaller increases. Affects only years on an ACA plan." },
  { label: 'Second-cheapest Silver plan, yearly price (healthcare.gov)', key: 'benchmarkPremium', type: 'dollar', tip: `Look up the second-lowest-cost Silver plan for everyone who will be on the plan, at healthcare.gov, and enter 12 months of it. Use the price before any subsidy: the plan works the subsidy out from each year's income. Leave at $0 to use your flat health insurance figure (${inputsPath('healthcare')}) instead. Keep that flat figure filled in either way: the FIRE target uses it, and it splits this price between two people. Turning the partner off or on changes this price to cover who is left.` },
  { label: 'Benchmark quote — Person 1 today ($/yr)', key: 'acaQuoteP1', type: 'dollar', per: 'yr', tip: "Person 1's own second-lowest-cost Silver premium at their age today, as healthcare.gov shows it (monthly × 12). The ACA setup helper ages it to the year they enroll and sums it into the Silver plan price above. Leave at $0 if you entered that price directly." },
  { label: 'Benchmark quote — Person 2 today ($/yr)', key: 'acaQuoteP2', type: 'dollar', per: 'yr', tip: "Person 2's own second-lowest-cost Silver premium at their age today (monthly × 12). The ACA setup helper ages it to the year they enroll and sums it into the Silver plan price above." },
  { label: 'Benchmark quote — others on the plan ($/yr)', key: 'acaQuoteOther', type: 'dollar', tip: "Combined second-lowest-cost Silver premium for any other household members on the plan, such as dependents. Added to the Silver plan price as entered, with no age adjustment. Priced only in years an adult is on a marketplace plan." },
]
export const IRS_LIMIT_FIELDS: FieldDef[] = [
  { label: '401k annual limit ($)', key: 'irs401kLimit', type: 'dollar', tip: 'The IRS annual elective-deferral limit for a 401(k)/403(b) (before the age-50+ and ages-60–63 catch-ups, which follow each release and have no field of their own). Each app release sets it to the new year\'s figure, and the Dashboard lists what changed.' },
  { label: 'IRA (Trad + Roth) annual limit ($)', key: 'irsIraLimit', type: 'dollar', tip: 'Combined Traditional + Roth IRA annual contribution limit — not Roth-only.' },
  { label: 'IRA catch-up limit, age 50+ ($)', key: 'irsIraCatchupLimit', type: 'dollar', tip: 'Additional IRA contribution room for savers age 50 and older, layered on top of the combined limit above.' },
  { label: '§415(c) combined annual-additions limit ($)', key: 'irs415cLimit', type: 'dollar', tip: 'The larger limit that actually bounds Mega Backdoor Roth headroom — elective deferral + employer match + after-tax contributions combined. Distinct from the 401k annual limit above, which covers elective deferral alone.' },
  { label: 'HSA self-only annual limit ($)', key: 'irsHsaSelfLimit', type: 'dollar', tip: `Applied independently to each spouse when the HSA coverage type (${inputsPath('hsa')}) is self-only — never shared/pooled between spouses, unlike the family limit.` },
  { label: 'HSA family annual limit ($)', key: 'irsHsaFamilyLimit', type: 'dollar', tip: `One shared pool when the HSA coverage type (${inputsPath('hsa')}) is family — split between both spouses' HSAs however you choose, capped in total, not an independent limit each.` },
  { label: 'HSA catch-up limit, age 55+ ($)', key: 'irsHsaCatchupLimit', type: 'dollar', tip: "Flat, statutory amount (not inflation-indexed) for savers age 55 and older — a different age than the 401k/IRA catch-up (50) above. Each spouse's own catch-up may only be contributed to that spouse's own HSA, never pooled with the family limit." },
  { label: 'SIMPLE IRA base limit ($)', key: 'irsSimpleLimit', type: 'dollar', tip: 'Standard SIMPLE IRA elective-deferral limit — statutorily distinct from the 401k limit above, not the same figure.' },
  { label: 'SIMPLE IRA catch-up, age 50+ ($)', key: 'irsSimpleCatchupLimit', type: 'dollar', tip: 'Standard age-50+ SIMPLE catch-up. Replaced (not stacked) by the ages-60-63 catch-up below for that age band.' },
  { label: 'SIMPLE IRA super catch-up, age 60–63 ($)', key: 'irsSimpleSuperCatchupLimit', type: 'dollar', tip: "SECURE 2.0 enhanced catch-up for ages 60-63 only — replaces the standard catch-up above rather than adding to it, unlike the 401k's own super catch-up." },
  { label: '§401(a)(17) compensation limit ($)', key: 'irs401aSeventeenLimit', type: 'dollar', tip: "Caps the net self-employment earnings figure a SEP-IRA's (and Solo 401(k) profit-sharing's) contribution percentage is applied to, before the §415(c) limit above is applied a second time." },
]
export const GUARDRAIL_FIELDS: FieldDef[] = [
  { label: 'Lower guardrail, % of starting rate', key: 'guardFloor', type: 'pct', tip: 'If your current withdrawal rate ever falls below this % of the rate you started retirement at (default 80%), the portfolio is outpacing you and spending is raised 10%. Not a spending floor — cumulative adjustment is separately bounded to 75%–150% of base spend.' },
  { label: 'Upper guardrail, % of starting rate', key: 'guardCeiling', type: 'pct', tip: 'If your current withdrawal rate ever exceeds this % of the rate you started retirement at (default 120%), you are drawing too hard and spending is cut 10%. Adjustments carry forward rather than snapping back.' },
]
export const SPEND_RULE_FIELDS: FieldDef[] = [
  { label: 'Amortization: assumed real return', key: 'abwReturn', type: 'pct', tip: "Used only by the amortization rule. The real return it assumes when it re-solves spending each year. 0 uses the plan's own expected return for each year. A lower rate spends less now and leaves a margin for bad markets. This is amortization-based withdrawal (ABW), not VPW, which reads a published table." },
  { label: 'Vanguard: largest yearly raise', key: 'vanguardRaiseCap', type: 'pct', tip: "Used only by the Vanguard dynamic rule. The most real lifestyle spending can rise from one year to the next. Vanguard's illustration uses 5% (Vanguard Research, 2020). 0 uses that default." },
  { label: 'Vanguard: largest yearly cut', key: 'vanguardCutCap', type: 'pct', tip: "Used only by the Vanguard dynamic rule. The most real lifestyle spending can fall from one year to the next. Vanguard's illustration uses 2.5%. 0 uses that default." },
]
export const SEPP_FIELDS: FieldDef[] = [
  { label: 'Start age', key: 'sepp72tStartAge', type: 'num', tip: "Age of the account owner when SEPP payments begin. Must be before 59½." },
  { label: 'Payment', key: 'sepp72tAnnualAmount', type: 'dollar', per: 'yr', tip: 'The fixed annual SEPP payment. Use the calculator on the Early Withdrawal Penalties tab to derive this amount. Cannot change during the SEPP window without triggering retroactive penalties.' },
  { label: 'Balance at start', key: 'sepp72tAccountBalance', type: 'dollar', tip: 'Pre-tax account balance when SEPP begins. Used as the reference balance in the Early Withdrawal Penalties calculator.' },
  { label: 'Applicable federal rate', key: 'sepp72tAFR', type: 'pct', tip: 'Any rate up to the greater of 5% or 120% of the federal mid-term rate for either of the two months before payments begin (IRS Notice 2022-6); 5% is always allowed. Used in the Fixed Amortization method, and in the Annuitization row, which is approximated with the same formula.' },
]

// ── Inputs tab section ownership map ───────────────────────────────────────
// Lives here (not in Inputs.tsx) so TopBar's Settings menu — which is rendered
// eagerly, not lazy-loaded — can reuse it for the "reset a section" picker without
// statically importing the whole Inputs tab component tree.
export const TAB_KEYS: Record<string, (keyof FireInputs)[]> = {
  p1: [
    'p1Name', 'p1BirthYear', 'p1Age', 'p1RetireAge', 'p1LifeExp',
    'p1Salary', 'p1SalaryGrowth', 'p1SalaryCap', 'p1Bonus', 'p1RsuGrants',
    'p1BreakStartAge', 'p1BreakEndAge', 'p1BreakIncome', 'p1BreakReturnSalary',
    'p1Trad401kBalance', 'p1TradIraBalance', 'p1RothIraBalance', 'p1Roth401kBalance', 'p1TaxableBalance', 'p1HsaBalance', 'p1CashBalance', 'p1457bBalance',
    'p1Solo401kBalance', 'p1SepIraBalance', 'p1SimpleIraBalance', 'p1NqdcDeferrals',
    'p1ContribRate', 'p1Match', 'p1RothContrib', 'p1TradIraContrib', 'p1MegaBackdoorContrib', 'p1HSAEmployee', 'p1HSAEmployer', 'p1HSAQualifiedMedicalSpend', 'p1457bContribRate',
    'p1NetSEEarnings', 'p1Solo401kContribRate', 'p1SEEmployerRate', 'p1SimpleContrib', 'p1SimpleMatchRate', 'p1SimpleFirstContribYear',
    'p1TradIraBasis', 'p1TradIraConvertAmt', 'p1RothConversions', 'p1InheritedIraEntries',
    'p1RothContribBasis', 'p1RothFirstContributionYear',
    'p1NormalRetirementAge', 'p1457bUnderutilizedRoom',
    'p1CoveredByWorkplacePlan',
    'p1Rule55',
    'p1IraFirstHomeBuyerAmt', 'p1IraHigherEdAmt', 'p1IraMedicalAmt', 'p1IraHealthInsUnemployedAmt',
    'p1SS', 'p1SSAge', 'p1HCCost', 'p1MedicareCost', 'p1CoveredByPartnerPlan',
  ],
  p2: [
    'p2Name', 'p2BirthYear', 'p2Age', 'p2RetireAge', 'p2LifeExp',
    'p2Salary', 'p2SalaryGrowth', 'p2SalaryCap', 'p2Bonus', 'p2RsuGrants',
    'p2BreakStartAge', 'p2BreakEndAge', 'p2BreakIncome', 'p2BreakReturnSalary',
    'p2Trad401kBalance', 'p2TradIraBalance', 'p2RothIraBalance', 'p2Roth401kBalance', 'p2TaxableBalance', 'p2HsaBalance', 'p2CashBalance', 'p2457bBalance',
    'p2Solo401kBalance', 'p2SepIraBalance', 'p2SimpleIraBalance', 'p2NqdcDeferrals',
    'p2ContribRate', 'p2Match', 'p2RothContrib', 'p2TradIraContrib', 'p2MegaBackdoorContrib', 'p2HSAEmployee', 'p2HSAEmployer', 'p2HSAQualifiedMedicalSpend', 'p2457bContribRate',
    'p2NetSEEarnings', 'p2Solo401kContribRate', 'p2SEEmployerRate', 'p2SimpleContrib', 'p2SimpleMatchRate', 'p2SimpleFirstContribYear',
    'p2TradIraBasis', 'p2TradIraConvertAmt', 'p2RothConversions', 'p2InheritedIraEntries',
    'p2RothContribBasis', 'p2RothFirstContributionYear',
    'p2NormalRetirementAge', 'p2457bUnderutilizedRoom',
    'p2CoveredByWorkplacePlan',
    'p2Rule55',
    'p2IraFirstHomeBuyerAmt', 'p2IraHigherEdAmt', 'p2IraMedicalAmt', 'p2IraHealthInsUnemployedAmt',
    'p2SS', 'p2SSAge', 'p2HCCost', 'p2MedicareCost', 'p2CoveredByPartnerPlan',
  ],
  hh: [
    'returnAccum', 'returnRetire', 'inflation', 'returnStdDev', 'bequestTarget', 'healthcareInflationExcess', 'housingInflationExcess', 'stateTaxRate', 'stateTaxSelection', 'stateMoveSelection', 'stateMoveAge', 'taxableGainFraction', 'taxableQualifiedYield', 'taxableOrdinaryYield',
    'annualSpend', 'swr',
    'currentAnnualSpend',
    'spendPhases',
    'pensions',
    'ssCutEnabled', 'ssCutYear', 'ssCutPayablePct',
    'irs401kLimit', 'irsIraLimit', 'irsIraCatchupLimit', 'irs415cLimit',
    'irsSimpleLimit', 'irsSimpleCatchupLimit', 'irsSimpleSuperCatchupLimit', 'irs401aSeventeenLimit',
    'hsaCoverageType', 'irsHsaSelfLimit', 'irsHsaFamilyLimit', 'irsHsaCatchupLimit',
    'rothMode', 'p1RothConvertOn', 'p1RothConvertAmt', 'p1RothConvertStartAge', 'p1RothConvertEndAge', 'p2RothConvertOn', 'p2RothConvertAmt', 'p2RothConvertStartAge', 'p2RothConvertEndAge', 'rothConvertFillTarget', 'rothConvertIrmaaCap', 'gainHarvestOn',
    'guardFloor', 'guardCeiling', 'spendRule', 'abwReturn', 'vanguardRaiseCap', 'vanguardCutCap',
    'survivorSpendPct',
    'acaHouseholdSize', 'acaMagiAuto', 'acaMAGI', 'acaStateExpanded', 'benchmarkPremium', 'acaQuoteP1', 'acaQuoteP2', 'acaQuoteOther', 'acaCapitalGains', 'acaIndexingIncomeGrowth', 'acaTaxFreeFirst', 'coveredYearsRothFirst', 'retirementPretaxFirst', 'irmaaLifeChangeAppeal',
    'p1BridgeEnabled', 'p1BridgeIncome', 'p1BridgeType', 'p1BridgeStartAge', 'p1BridgeEndAge', 'p2BridgeEnabled', 'p2BridgeIncome', 'p2BridgeType', 'p2BridgeStartAge', 'p2BridgeEndAge',
    'sepp72tEnabled', 'sepp72tPerson', 'sepp72tStartAge', 'sepp72tAnnualAmount', 'sepp72tAccountBalance', 'sepp72tAFR', 'sepp72tSourceKind',
  ],
  le: [
    'p1DebtBalance', 'p1DebtMonthlyPayment', 'p1DebtRate',
    'p2DebtBalance', 'p2DebtMonthlyPayment', 'p2DebtRate',
    'p1LifeInsuranceBenefit', 'p2LifeInsuranceBenefit', 'p1LifeInsEndAge', 'p2LifeInsEndAge',
    'lifeExpenses', 'windfalls', 'longTermCareEvents',
  ],
  re: [
    'homeEnabled', 'homeOwnedNow', 'homeValueToday', 'homeBalanceOwed', 'homeMonthlyPI', 'homeYearsLeft', 'homePmiMonthly', 'homePurchasePrice', 'homeDownPct', 'homeMortgageRate',
    'homeMortgageTerm', 'homePmiPct', 'homePurchaseP1Age', 'homePropertyTaxPct',
    'homeInsuranceMaint', 'homeInsurance', 'homeAppreciation', 'homeKeepAtRetire', 'homeExtraMonthlyPayment', 'currentAnnualRent',
  ],
  veh: [
    'v1Label', 'v1LoanBalance', 'v1MonthlyPayment', 'v1LoanRate',
    'v2Label', 'v2LoanBalance', 'v2MonthlyPayment', 'v2LoanRate',
  ],
}

const PERSON_RESET_SUFFIX = "'s profile, income, balances, contributions, Social Security & healthcare"

// Labels for TAB_KEYS' sections, used alongside it wherever a section needs a
// human-readable name (currently TopBar's Settings menu). Each says what the group wipes and
// never equals or starts with an Inputs tree group or section name, since the groups differ.
export function getInputsSectionLabels(inputs: FireInputs): Record<string, string> {
  return {
    p1:  `${inputs.p1Name ? String(inputs.p1Name) : 'Person 1'}${PERSON_RESET_SUFFIX}`,
    p2:  `${inputs.p2Name ? String(inputs.p2Name) : 'Person 2'}${PERSON_RESET_SUFFIX}`,
    hh:  'Plan-wide spending, assumptions, state tax, pensions, HSA coverage, IRS limits & advanced strategies',
    le:  'Personal debt, insurance & one-time events',
    re:  'Housing purchase & rent',
    veh: 'Auto loans',
  }
}

// The year the first-contribution-year fields shipped. Their DEF tracks the current year,
// so an untouched value from any earlier session is 2026 or later and must not count as data.
const FIRST_CONTRIB_YEAR_FIELDS_SHIPPED = 2026
const FIRST_CONTRIB_YEAR_KEYS: ReadonlySet<InputKey> = new Set<InputKey>([
  'p1RothFirstContributionYear', 'p2RothFirstContributionYear', 'p1SimpleFirstContribYear', 'p2SimpleFirstContribYear',
])
const LEGAL_KEYS: ReadonlySet<InputKey> = new Set(LEGALLY_SOURCED_DEFAULT_KEYS)

// The single "is this data" test: shared by the Advanced auto-detect, the hidden-data
// notes and every done dot that scores by data.
export function hasNonDefaultData(inputs: FireInputs, keys: (keyof FireInputs)[]): boolean {
  const p2Off = Number(inputs.p2Enabled) === 0
  return keys.some(key => {
    if (LEGAL_KEYS.has(key)) return false
    if (p2Off && key !== 'p2Enabled' && key.startsWith('p2')) return false
    const val = inputs[key]
    if (FIRST_CONTRIB_YEAR_KEYS.has(key)) return Number(val) > 0 && Number(val) < FIRST_CONTRIB_YEAR_FIELDS_SHIPPED
    const def = DEF[key]
    return Array.isArray(val) ? val.some(e => !p2Off || (e as { person?: string }).person !== 'p2') : (val ?? null) !== (def ?? null)
  })
}

// ── Wizard tip fallback ─────────────────────────────────────────────────────
// The Setup Wizard's own FieldRow calls mostly omit `tip` — keeping the wizard's copy in
// sync with this file by hand was how they drifted apart in the first place. FieldRow.tsx
// falls back to this lookup instead, built once from every *_FIELDS array whose `key` is a
// real FireInputs field name (bare, or bare-after-stripping a p1/p2/v1/v2 prefix).
// SPEND_PHASE_FIELDS is excluded: its `key`s ('Label', 'Amount', …) are positional
// list-item slots that collide with VEHICLE_FIELDS' own 'Label' — spend phases are only
// ever rendered positionally (SPEND_PHASE_FIELDS[i].tip) elsewhere, never through a
// fieldKey lookup, so they don't need to be here.
const TIP_LOOKUP_SOURCE: FieldDef[] = [
  ...IDENTITY_FIELDS_A, ...IDENTITY_FIELDS_B, ...INCOME_FIELDS, [BREAK_START_FIELD], ...BREAK_FIELDS,
  ...EMPLOYER_PLAN_BALANCE_FIELDS, ...IRA_BALANCE_FIELDS, ...SELF_EMPLOYED_BALANCE_FIELDS,
  ...HEALTH_RESTRICTED_BALANCE_FIELDS, ...OTHER_BALANCE_FIELDS,
  ...EMPLOYER_PLAN_CONTRIB_FIELDS, ...SELF_EMPLOYED_CONTRIB_FIELDS, ...IRA_CONTRIB_FIELDS,
  ...IRA_EXCEPTION_FIELDS, ...HEALTH_RESTRICTED_CONTRIB_FIELDS, ...SS_FIELDS, ...SS_CUT_FIELDS, ...HC_FIELDS,
  ...INVESTMENT_FIELDS, [STATE_TAX_RATE_FIELD], [STATE_TAX_SELECTION_FIELD], [STATE_MOVE_SELECTION_FIELD, STATE_MOVE_AGE_FIELD], ...ROTH_FIELDS, ...BRIDGE_FIELDS, ...DEBT_FIELDS, ...VEHICLE_FIELDS,
  ...SPEND_TARGET_FIELDS, ...HOME_FIELDS, ...LIFE_INSURANCE_FIELDS, ...SURVIVOR_FIELDS,
  ...ACA_FIELDS, ...IRS_LIMIT_FIELDS, ...GUARDRAIL_FIELDS, ...SPEND_RULE_FIELDS, ...SEPP_FIELDS,
].flat()
const FIELD_BY_KEY: Map<string, FieldDef> = new Map(TIP_LOOKUP_SOURCE.map(f => [f.key, f]))

// Strips a leading p1/p2/v1/v2 so a per-person or per-vehicle key (e.g. p1Salary,
// v1LoanBalance) resolves the same shared FieldDef as its p2/v2 counterpart ('Salary',
// 'LoanBalance'); a household-level key (e.g. returnAccum) has no such prefix and is looked
// up as-is.
export function lookupFieldDef(fieldKey: string): FieldDef | undefined {
  const withoutPrefix = /^(p[12]|v[12])/.test(fieldKey) ? fieldKey.slice(2) : fieldKey
  return FIELD_BY_KEY.get(withoutPrefix) ?? FIELD_BY_KEY.get(fieldKey)
}

export function lookupFieldTip(fieldKey: string): string | undefined {
  return lookupFieldDef(fieldKey)?.tip
}
