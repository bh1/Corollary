import type { FireInputs } from '../../../types/index'
import { FILING_STATUS_LABELS, displayValue, fmt$ } from '../../../format/index'
import { SPEND_RULE_NAMES, selectedSpendRuleId } from '../../../calc/engine'
import { seppIsOn, taggedPerson } from '../../../calc/tax'
import { stateTaxSelectionLabel } from '../../../state/stateTaxSnapshot'
import { hasNonDefaultData } from '../../inputFields'
import { VEHICLE_PREFIXES, personKey, sectionKeys, type InputsSection, type PersonPrefix, type PersonSuffix } from '../sections'
import { planPersons, type Column } from './LedgerRow'

/** What a closed section shows in the columns. `cells` is empty for an advanced section nobody has used. */
export interface SectionSummary {
  /** What the figures are, unless the section's own name says it. */
  label?: string
  cells: { at: Column; text: string }[]
}

const NONE = '—'
const NO = 'No'

type PersonText = (inputs: FireInputs, p: PersonPrefix) => string
type Main = (inputs: FireInputs) => SectionSummary

const value = (inputs: FireInputs, p: PersonPrefix, suffix: PersonSuffix): number => Number(inputs[personKey(p, suffix)]) || 0
const dollars = (n: number): string => (n ? fmt$(n) : NONE)
const percent = (n: number): string => (n ? `${displayValue(n, 'pct')}%` : NONE)
const count = (n: number): string => (n ? String(n) : NONE)

const each = (label: string | undefined, text: PersonText): Main => inputs =>
  ({ label, cells: planPersons(inputs).map(p => ({ at: p, text: text(inputs, p) })) })
const both = (label: string | undefined, text: (inputs: FireInputs) => string): Main => inputs =>
  ({ label, cells: [{ at: 'all', text: text(inputs) }] })

const dollarsOf = (label: string, ...suffixes: PersonSuffix[]): Main =>
  each(label, (i, p) => dollars(suffixes.reduce((sum, s) => sum + value(i, p, s), 0)))
const entriesOf = (label: string, key: 'pensions' | 'lifeExpenses' | 'windfalls' | 'longTermCareEvents'): Main =>
  each(label, (i, p) => count((i[key] ?? []).filter(e => (e.person ?? 'p1') === p).length))
const lengthOf = (inputs: FireInputs, p: PersonPrefix, suffix: PersonSuffix): number => {
  const list = inputs[personKey(p, suffix)]
  return Array.isArray(list) ? list.length : 0
}

const EXCEPTIONS: PersonSuffix[] = ['Rule55', 'IraFirstHomeBuyerAmt', 'IraHigherEdAmt', 'IraMedicalAmt', 'IraHealthInsUnemployedAmt']

function home(inputs: FireInputs): SectionSummary {
  if (Number(inputs.homeEnabled) !== 1) return both('Rent', i => dollars(i.currentAnnualRent))(inputs)
  return Number(inputs.homeOwnedNow) === 1
    ? both('Value today', i => dollars(i.homeValueToday))(inputs)
    : both('Purchase price', i => dollars(i.homePurchasePrice))(inputs)
}

/** The one figure worth seeing without opening the section. */
const MAIN: Record<string, Main> = {
  people: each('Birth year', (i, p) => count(value(i, p, 'BirthYear'))),
  filing: both('Filing status and state', i => `${FILING_STATUS_LABELS[i.filingStatus]}, ${i.stateTaxSelection ? stateTaxSelectionLabel(i.stateTaxSelection, i.stateTaxRate) : 'no state picked'}`),
  wages: dollarsOf('Salary', 'Salary'),
  'rsu-grants': each('Grants', (i, p) => count(lengthOf(i, p, 'RsuGrants'))),
  'self-employment': dollarsOf('Net earnings', 'NetSEEarnings'),
  pensions: entriesOf('Entries', 'pensions'),
  'social-security': dollarsOf('Yearly benefit', 'SS'),
  workplace: each('401(k) contribution', (i, p) => percent(value(i, p, 'ContribRate'))),
  iras: dollarsOf('Contributions', 'TradIraContrib', 'RothContrib'),
  hsa: dollarsOf('Contributions', 'HSAEmployee', 'HSAEmployer'),
  'self-employed-plans': each('Own deferral', (i, p) => (value(i, p, 'Solo401kContribRate') ? percent(value(i, p, 'Solo401kContribRate')) : dollars(value(i, p, 'SimpleContrib')))),
  balances: dollarsOf(
    'All accounts', 'Trad401kBalance', 'Roth401kBalance', 'TradIraBalance', 'RothIraBalance', 'HsaBalance', 'TaxableBalance', 'CashBalance',
    '457bBalance', 'Solo401kBalance', 'SepIraBalance', 'SimpleIraBalance',
  ),
  'ira-basis': dollarsOf('Roth contributions', 'RothContribBasis'),
  inherited: each('Entries', (i, p) => count(lengthOf(i, p, 'InheritedIraEntries') + lengthOf(i, p, 'NqdcDeferrals'))),
  'ira-exceptions': each('Exceptions used', (i, p) => count(EXCEPTIONS.filter(s => value(i, p, s) > 0).length)),
  timing: each('Retire at', (i, p) => count(value(i, p, 'RetireAge'))),
  spending: both('In retirement', i => dollars(i.annualSpend)),
  healthcare: dollarsOf('Before 65', 'HCCost'),
  assumptions: both('Return while working', i => percent(i.returnAccum)),
  home,
  debts: dollarsOf('Balance', 'DebtBalance'),
  vehicles: both('Loans', i => VEHICLE_PREFIXES.filter(v => i[`${v}LoanBalance`] > 0).map((v, n) => i[`${v}Label`] || `Vehicle ${n + 1}`).join(', ') || NONE),
  'life-expenses': entriesOf('Entries', 'lifeExpenses'),
  windfalls: entriesOf('Entries', 'windfalls'),
  'long-term-care': entriesOf('Episodes', 'longTermCareEvents'),
  'career-break': each(undefined, (i, p) => (value(i, p, 'BreakEnabled') ? `Age ${value(i, p, 'BreakStartAge')} to ${value(i, p, 'BreakEndAge')}` : NO)),
  'life-insurance': each('Death benefit', (i, p) => (value(i, p, 'LifeInsEnabled') ? dollars(value(i, p, 'LifeInsuranceBenefit')) : NO)),
  'roth-strategy': each('Each year', (i, p) => (!value(i, p, 'RothConvertOn') ? NO : i.rothMode === 'fixed' ? dollars(value(i, p, 'RothConvertAmt')) : 'Yes')),
  'gain-harvest': both(undefined, i => (Number(i.gainHarvestOn) === 1 ? 'Yes' : NO)),
  'spend-rule': both(undefined, i => SPEND_RULE_NAMES[selectedSpendRuleId(i)].name),
  bridge: each('Each year', (i, p) => (value(i, p, 'BridgeEnabled') ? dollars(value(i, p, 'BridgeIncome')) : NO)),
  sepp: each('Each year', (i, p) => (seppIsOn(i) && taggedPerson(planPersons(i).length > 1, i.sepp72tPerson) === p ? dollars(i.sepp72tAnnualAmount) : NO)),
  survivor: both('Survivor spends', i => percent(i.survivorSpendPct)),
  'irs-limits': both('401(k) limit', i => dollars(i.irs401kLimit)),
  aca: both('Benchmark premium', i => dollars(i.benchmarkPremium)),
}

export function sectionSummary(section: InputsSection, inputs: FireInputs): SectionSummary {
  const summary = MAIN[section.id](inputs)
  const unused = section.tier === 'A' && summary.cells.every(c => c.text === NONE || c.text === NO)
    && !hasNonDefaultData(inputs, sectionKeys(section, planPersons(inputs).length > 1))
  return unused ? { cells: [] } : summary
}
