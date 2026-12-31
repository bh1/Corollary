import { yearOf } from '../../utils/calendar'
import { eventYear } from '../../utils/lifeEvents'
import type {
  FireInputs, InheritedIraEntry, LifeExpense, LongTermCareEvent, NqdcDeferral, Pension, RothConversionEntry, RSUGrant, SpendPhase, Windfall,
} from '../../types/index'
import { SPEND_PHASE_FIELDS } from '../inputFields'
import type { ListSpec } from './ledger/LedgerList'
import { inputsPath } from './sections'
import { withPersonNames } from './shared'

const OWN_REFERENCE = "For your own reference. It doesn't change the plan."

export const pensions = (): ListSpec<Pension> => ({
  entry: 'Pension',
  add: 'Add a pension',
  owned: true,
  blank: () => ({ label: '', person: 'p1', monthlyAmount: 0, startAge: 0, colaPct: 0, survivorContinuationPct: 0 }),
  fields: [
    { key: 'label', label: 'Pension name', kind: 'text' },
    { key: 'monthlyAmount', label: 'Pays', kind: 'dollar', suffix: '/mo' },
    { key: 'startAge', label: 'Starts at age', kind: 'num' },
    { key: 'colaPct', label: 'Keeps up with inflation', kind: 'pct', tip: '0% is a fixed payment. 100% rises fully with prices. Most private pensions are 0%; many government ones are 100%.' },
    { key: 'survivorContinuationPct', label: 'Survivor keeps', kind: 'pct', tip: 'Share of the pension paid to the surviving partner after the owner dies. The projection and the Survivor Planning tab both use it.' },
  ],
})

export const spendPhases = (inputs: FireInputs): ListSpec<SpendPhase> => {
  const [name, amount, start, end] = SPEND_PHASE_FIELDS.map(f => ({ label: withPersonNames(f.label, inputs), tip: f.tip && withPersonNames(f.tip, inputs) }))
  return {
    entry: 'Spending phase',
    add: 'Add a spending phase',
    tip: 'A stretch of years that costs more or less than the figures above, such as active early years or slower later ones. For example, a sabbatical from age 50 to 52 at $120,000 a year. With no phases, spending stays flat. Where phases overlap, the first one covering an age wins. Each phase’s ⋯ menu moves it up or down.',
    ordered: true,
    blank: () => ({ label: '', amount: 0, startAge: 0, endAge: 0 }),
    fields: [
      { key: 'label', ...name, kind: 'text' },
      { key: 'amount', ...amount, kind: 'dollar', suffix: '/yr' },
      { key: 'startAge', ...start, kind: 'num' },
      { key: 'endAge', ...end, kind: 'num' },
    ],
  }
}

export const lifeExpenses = (inputs: FireInputs): ListSpec<LifeExpense> => ({
  entry: 'Life expense',
  add: 'Add a life expense',
  tip: 'A one-time cost, such as a wedding, a car or a tuition bill. It is drawn from the household’s accounts, taxable first, in the year it occurs.',
  owned: true,
  blank: () => ({ label: '', amount: 0, person: 'p1', age: 0 }),
  fields: [
    { key: 'label', label: "What it's for", kind: 'text' },
    { key: 'amount', label: 'Amount', kind: 'dollar', tip: "In today's dollars." },
    { key: 'age', label: 'At age', kind: 'num', under: e => (e.age > 0 ? `In ${eventYear(inputs, e)}` : undefined) },
  ],
})

export const windfalls = (inputs: FireInputs): ListSpec<Windfall> => ({
  entry: 'Windfall',
  add: 'Add a windfall',
  tip: "One-time money in: an inheritance, a gift or the sale of a business. It goes into that person's taxable account in the year it occurs, at any age.",
  owned: true,
  blank: () => ({ label: '', amount: 0, person: 'p1', age: 0, taxable: 0 }),
  fields: [
    { key: 'label', label: 'What it is', kind: 'text' },
    { key: 'amount', label: 'Amount', kind: 'dollar', tip: "In today's dollars." },
    { key: 'age', label: 'At age', kind: 'num', under: w => (w.age > 0 ? `In ${eventYear(inputs, w)}` : undefined) },
    {
      key: 'taxable', label: 'Taxed as income?', kind: 'switch',
      tip: `Most inheritances of cash, a house or a Roth IRA are not taxed, so leave this off. Turn it on for a taxable inflow, such as a brokerage account inherited without a full basis step-up. Enter an inherited IRA or 401(k) in ${inputsPath('inherited')} instead, which models its required withdrawals.`,
    },
  ],
})

export const longTermCareEvents = (): ListSpec<LongTermCareEvent> => ({
  entry: 'Care episode',
  add: 'Add a long-term care episode',
  tip: 'A stay in assisted living, memory care or a nursing facility. About 70% of 65-year-olds will need some care, and the median stay costs well into six figures. It adds to spending in the years it is active, before retirement too, so it lowers your plan success rate. The FIRE target does not include it.',
  owned: true,
  blank: () => ({ label: '', person: 'p1', onsetAge: 0, durationYears: 0, monthlyCost: 0, insuranceMonthlyBenefit: 0 }),
  fields: [
    { key: 'label', label: 'Description', kind: 'text' },
    { key: 'onsetAge', label: 'Starts at age', kind: 'num' },
    { key: 'durationYears', label: 'Lasts, in years', kind: 'num' },
    { key: 'monthlyCost', label: 'Costs', kind: 'dollar', suffix: '/mo', tip: `Rises with the healthcare inflation in ${inputsPath('assumptions')}.` },
    { key: 'insuranceMonthlyBenefit', label: 'Insurance pays', kind: 'dollar', suffix: '/mo', tip: 'A fixed amount that does not rise, so inflation shrinks what it covers by the time care starts. Most long-term care policies have no inflation rider.' },
  ],
})

export const rsuGrants = (): ListSpec<RSUGrant> => ({
  entry: 'RSU grant',
  add: 'Add an RSU grant',
  blank: () => ({ label: '', annualVestValue: 0, startAge: 0, endAge: 0 }),
  fields: [
    { key: 'label', label: 'Grant name', kind: 'text', tip: OWN_REFERENCE },
    { key: 'annualVestValue', label: 'Vests', kind: 'dollar', suffix: '/yr', tip: "What vests each year while the grant is active, with no growth. The plan invests it after tax. A grant with no amount, or with an end age that isn't after its start age, is ignored." },
    { key: 'startAge', label: 'From age', kind: 'num', tip: 'Age this grant starts vesting. Vesting pauses during retirement and any career break.' },
    { key: 'endAge', label: 'Up to age', kind: 'num', tip: 'Age this grant stops vesting. A grant up to age 50 last vests at 49.' },
  ],
})

export const rothConversions = (inputs: FireInputs): ListSpec<RothConversionEntry> => ({
  entry: 'Past conversion',
  add: 'Add a past Roth conversion',
  tip: "One entry for each past conversion to a Roth IRA, backdoor Roth included. Each has its own 5-year clock for the penalty on an early withdrawal. Without them, an early withdrawal is treated as earnings. See Roth Withdrawal Ordering in the Glossary.",
  blank: () => ({ amount: 0, year: yearOf(inputs), taxable: 1 }),
  fields: [
    { key: 'amount', label: 'Amount converted', kind: 'dollar', tip: 'The amount converted, as it arrived in the Roth IRA. Not the Traditional IRA balance it came from.' },
    { key: 'year', label: 'Year', kind: 'num', tip: "Starts this conversion's own 5-year clock. It is separate from the account's clock, which the first contribution year above starts." },
    { key: 'taxable', label: 'From pre-tax money?', kind: 'switch', tip: 'On for a conversion from a pre-tax 401(k) or IRA, which was taxed. Off for a backdoor Roth, which was not and carries no penalty clock.' },
  ],
})

export const inheritedIras = (inputs: FireInputs): ListSpec<InheritedIraEntry> => ({
  entry: 'Inherited IRA',
  add: 'Add an inherited IRA',
  tip: 'One entry for each inherited account. Each keeps its own balance and pays out on the schedule the law sets for it. It is never subject to the 10% early-withdrawal penalty. It is not drawn on for other spending. See Inherited IRA in the Glossary.',
  blank: () => ({ label: '', balance: 0, decedentDeathYear: yearOf(inputs), sourceType: 'traditional', rule: '10-year', hadBegunRMDs: 1 }),
  fields: [
    { key: 'label', label: 'Whose IRA you inherited', kind: 'text', tip: OWN_REFERENCE },
    { key: 'balance', label: 'Balance today', kind: 'dollar', tip: 'After any withdrawals taken so far. It grows at the plan’s investment return, less each year’s required withdrawal.' },
    { key: 'decedentDeathYear', label: 'Original owner died in', kind: 'num', tip: 'The first required withdrawal falls in the next calendar year, under IRS rules.' },
    { key: 'sourceType', label: 'Type', kind: 'choice', options: [['traditional', 'Traditional'], ['roth', 'Roth']], tip: 'Traditional is pre-tax, so withdrawals are taxed as income. Roth withdrawals are not.' },
    { key: 'rule', label: 'Withdrawal rule', kind: 'choice', options: [['10-year', '10-year rule'], ['stretch', 'Lifetime (stretch)']], tip: 'The 10-year rule covers most people who are not the spouse. Lifetime covers a spouse, a minor child, someone disabled or chronically ill, or someone less than 10 years younger than the owner.' },
    {
      key: 'hadBegunRMDs', label: 'Had they started RMDs?', kind: 'switch', shown: e => e.rule === '10-year' && e.sourceType !== 'roth',
      tip: 'On requires a withdrawal every year and an empty account by year 10. Off has no yearly minimum, only the empty account by year 10.',
    },
  ],
})

export const nqdcDeferrals = (inputs: FireInputs): ListSpec<NqdcDeferral> => ({
  entry: 'Deferred comp',
  add: 'Add deferred comp (NQDC)',
  tip: 'Non-qualified deferred compensation, one entry for each election. Each pays out in full, as ordinary income, in the year you set. There is no balance to track and no early withdrawal.',
  blank: () => ({ label: '', amount: 0, payoutYear: yearOf(inputs) }),
  fields: [
    { key: 'label', label: 'Employer or plan year', kind: 'text', tip: OWN_REFERENCE },
    { key: 'amount', label: 'Amount deferred', kind: 'dollar', tip: 'The full amount this election pays out, once, in the dollars of that year. The plan takes inflation off it until then. No IRS contribution limit applies. Your plan documents give the figure.' },
    { key: 'payoutYear', label: 'Pays out in', kind: 'num', tip: 'The calendar year this election pays out. It is fixed when you elect it, under IRC §409A. Every other year it pays nothing.' },
  ],
})
