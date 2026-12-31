import type { FieldType, FireInputs } from '../types/index'
import { ACCOUNT_KINDS, balanceFieldKey, resolveSeppSourceKind } from '../calc/accounts'
import { getSpendPhases } from '../calc/projection'
import { seppIsOn, taggedPerson } from '../calc/tax'
import { p1HasRetired, p2HasRetired } from '../calc/analysis'
import { filingStatusShort, fmt$, fmtK } from '../format/index'
import { inputsPath } from './inputs/sections'
import { ownerName } from '../utils/lifeEvents'
import { BEAR_RETURN_ACCUM, BEAR_RETURN_RETIRE, BULL_RETURN_ACCUM, BULL_RETURN_RETIRE } from './bullBearAssumptions'

export interface TabInputField {
  kind: 'field'
  key: keyof FireInputs
  label: string
  type: FieldType
  /** Shown as a yes/no instead of a number. */
  bool?: boolean
  tip?: string
  /** The input to open for Edit when this value is computed from another (an age comes from a birth year). */
  editKey?: keyof FireInputs
}

/** A line that summarises a list input (life expenses, windfalls), which has no single scalar to show. */
export interface TabInputStat {
  kind: 'stat'
  label: string
  value: string
  /** The list input Edit opens, and which of its entries (counted from 0) when the line is about one. */
  editKey?: keyof FireInputs
  item?: number
}

export type TabInputRow = TabInputField | TabInputStat

const field = (key: keyof FireInputs, label: string, type: FieldType, extra: { bool?: boolean; tip?: string } = {}): TabInputField =>
  ({ kind: 'field', key, label, type, ...extra })

const who = (I: FireInputs, p: 'p1' | 'p2'): string =>
  (p === 'p1' ? I.p1Name : I.p2Name) || (p === 'p1' ? 'Person 1' : 'Person 2')

/** One row for Person 1, then one for Person 2 when the plan has a partner. `suffix` is the key without its p1/p2 prefix. */
function both(I: FireInputs, suffix: string, label: string, type: FieldType): TabInputField[] {
  const row = (p: 'p1' | 'p2'): TabInputField => ({
    ...field(`${p}${suffix}` as keyof FireInputs, `${who(I, p)} ${label}`, type),
    ...(suffix === 'Age' ? { editKey: `${p}BirthYear` as keyof FireInputs } : {}),
  })
  return I.p2Enabled !== 0 ? [row('p1'), row('p2')] : [row('p1')]
}

/**
 * A per-person switch, with the fields it governs under it only while it is on. The engine ignores those fields when
 * the switch is off, so listing them without it takes values that change nothing.
 */
function switched(I: FireInputs, suffix: string, label: string, fields: readonly (readonly [suffix: string, label: string, type: FieldType])[]): TabInputField[] {
  return both(I, suffix, label, 'num').flatMap(sw => {
    const p = sw.key.startsWith('p1') ? 'p1' : 'p2'
    return [{ ...sw, bool: true }, ...(Number(I[sw.key]) === 1 ? fields.map(([s, l, type]) => field(`${p}${s}` as keyof FireInputs, `${who(I, p)} ${l}`, type)) : [])]
  })
}

const conversionRows = (I: FireInputs): TabInputRow[] => [
  { kind: 'stat', label: 'How conversions are sized', value: I.rothMode === 'fill' ? 'Fill to a target' : 'Fixed amounts', editKey: 'rothMode' },
  ...(I.rothMode === 'fill' ? [
    field('rothConvertFillTarget', 'Fill-to-target ceiling', 'dollar'),
    field('rothConvertIrmaaCap', 'Keep under IRMAA tier', 'num', { bool: true }),
  ] : []),
  ...switched(I, 'RothConvertOn', 'converts to Roth', [
    ['RothConvertStartAge', 'conv. start age', 'num'],
    ['RothConvertEndAge', 'conv. end age', 'num'],
    ...(I.rothMode === 'fill' ? [] : [['RothConvertAmt', 'annual conv. amount', 'dollar'] as const]),
  ]),
]

/** The simulations and the projection spend a phase's amount at the ages it covers, so with phases the flat figure alone can change nothing there. */
function retirementSpend(I: FireInputs, label: string): TabInputRow[] {
  const phases = getSpendPhases(I).length
  if (phases === 0) return [field('annualSpend', label, 'dollar')]
  return [
    field('annualSpend', label, 'dollar', { tip: 'Year by year, a spending phase replaces this at the ages it covers.' }),
    { kind: 'stat', label: 'Spending phases', value: String(phases), editKey: 'spendPhases' },
  ]
}

const homeWorthRows = (I: FireInputs): TabInputField[] => [
  field('homeEnabled', 'Own or buying a home', 'num', { bool: true }),
  ...(!I.homeEnabled ? [] : I.homeOwnedNow
    ? [field('homeValueToday', 'Home value today', 'dollar'), field('homeBalanceOwed', 'Mortgage balance owed', 'dollar')]
    : [field('homePurchasePrice', 'Home purchase price', 'dollar')]),
]

const effectiveTaxRate = (I: FireInputs): TabInputField =>
  field('effectiveTaxRate', `Effective tax rate · ${filingStatusShort(I.filingStatus)}`, 'pct')

const bullBearTip = (phase: string, bull: number, bear: number): string =>
  `Your base ${phase}-phase return assumption from ${inputsPath('assumptions')}. The bull and bear scenarios above override this: bull uses ${(bull * 100).toFixed(0)}%, bear uses ${(bear * 100).toFixed(0)}%. The value shown here is your base-case only.`

function earlyWithdrawalRows(I: FireInputs): TabInputRow[] {
  const kind = resolveSeppSourceKind(I)
  const owner = taggedPerson(I.p2Enabled !== 0, I.sepp72tPerson)
  const name = who(I, owner)
  const balanceKey = balanceFieldKey(kind, owner)
  return [
    field(`${owner}RetireAge`, `${name} retire age`, 'num'),
    ...(balanceKey ? [field(balanceKey, `${name} ${ACCOUNT_KINDS[kind].label}`, 'dollar')] : []),
    field('sepp72tEnabled', 'SEPP enabled', 'num', { bool: true }),
    ...(seppIsOn(I) ? [field('sepp72tStartAge', 'SEPP start age', 'num'), field('sepp72tAnnualAmount', 'SEPP amount', 'dollar')] : []),
    field('sepp72tAFR', 'AFR', 'pct'),
  ]
}

function lifeEventsRows(I: FireInputs): TabInputRow[] {
  const expenses = I.lifeExpenses ?? []
  const windfalls = I.windfalls ?? []
  const ltc = I.longTermCareEvents ?? []
  return [
    ...both(I, 'DebtBalance', 'debt balance', 'dollar'),
    ...both(I, 'DebtMonthlyPayment', 'monthly pmt', 'dollar'),
    ...both(I, 'DebtRate', 'debt rate', 'pct'),
    { kind: 'stat', label: 'One-time life expenses', value: String(expenses.length), editKey: 'lifeExpenses' },
    ...expenses.map((e, i): TabInputStat => ({ kind: 'stat', label: e.label || `Expense ${i + 1}`, value: `${fmtK(e.amount)} at ${ownerName(I, e.person)} age ${e.age}`, editKey: 'lifeExpenses', item: i })),
    { kind: 'stat', label: 'One-time windfalls', value: String(windfalls.length), editKey: 'windfalls' },
    ...windfalls.map((w, i): TabInputStat => ({ kind: 'stat', label: w.label || `Windfall ${i + 1}`, value: `${fmtK(w.amount)} at ${ownerName(I, w.person)} age ${w.age}${w.taxable === 1 ? ' (taxable)' : ''}`, editKey: 'windfalls', item: i })),
    { kind: 'stat', label: 'Long-term care episodes', value: String(ltc.length), editKey: 'longTermCareEvents' },
    ...ltc.map((e, i): TabInputStat => ({ kind: 'stat', label: e.label || `LTC ${i + 1}`, value: `${fmt$(e.monthlyCost)}/mo × ${e.durationYears} yr from ${ownerName(I, e.person)} age ${e.onsetAge}`, editKey: 'longTermCareEvents', item: i })),
    field('v1Label', 'Vehicle 1 name', 'text'),
    field('v1LoanBalance', `${I.v1Label || 'Vehicle 1'} loan balance`, 'dollar'),
    field('v1MonthlyPayment', `${I.v1Label || 'Vehicle 1'} monthly pmt`, 'dollar'),
    field('v1LoanRate', `${I.v1Label || 'Vehicle 1'} rate`, 'pct'),
    field('v2Label', 'Vehicle 2 name', 'text'),
    field('v2LoanBalance', `${I.v2Label || 'Vehicle 2'} loan balance`, 'dollar'),
    field('v2MonthlyPayment', `${I.v2Label || 'Vehicle 2'} monthly pmt`, 'dollar'),
    field('v2LoanRate', `${I.v2Label || 'Vehicle 2'} rate`, 'pct'),
  ]
}

/**
 * The inputs each tab runs on, keyed by its route. A tab with no entry has no "tab inputs" button.
 * Rows are a function of the plan because they follow the partner toggle and per-person pickers.
 */
export const TAB_INPUTS: Readonly<Record<string, (I: FireInputs) => TabInputRow[]>> = {
  dashboard: I => [
    ...both(I, 'Age', 'age', 'num'),
    ...both(I, 'RetireAge', 'retire age', 'num'),
    ...retirementSpend(I, 'Retirement spend'),
    field('swr', 'Safe withdrawal rate', 'pct'),
    field('returnAccum', 'Return (accum)', 'pct'),
    field('returnRetire', 'Return (retire)', 'pct'),
    field('inflation', 'Inflation', 'pct'),
  ],
  fire: I => [
    ...retirementSpend(I, 'Annual spend'),
    field('swr', 'SWR', 'pct'),
    field('returnAccum', 'Return (accum)', 'pct'),
    field('returnRetire', 'Return (retire)', 'pct'),
    field('inflation', 'Inflation', 'pct'),
    ...both(I, 'RetireAge', 'retire age', 'num'),
    ...both(I, 'SS', 'SS benefit', 'dollar'),
    ...both(I, 'SSAge', 'SS age', 'num'),
    ...both(I, 'HCCost', 'pre-Medicare healthcare', 'dollar'),
    ...both(I, 'MedicareCost', 'Medicare cost', 'dollar'),
  ],
  coast: I => [
    ...both(I, 'Age', 'age', 'num'),
    ...both(I, 'RetireAge', 'retire age', 'num'),
    field('returnAccum', 'Return (accum)', 'pct'),
    field('inflation', 'Inflation', 'pct'),
    ...retirementSpend(I, 'Annual spend'),
    field('swr', 'SWR', 'pct'),
    ...both(I, 'HCCost', 'pre-Medicare healthcare', 'dollar'),
    ...both(I, 'MedicareCost', 'Medicare cost', 'dollar'),
  ],
  scenarios: I => [
    ...both(I, 'RetireAge', 'retire age', 'num'),
    field('returnAccum', 'Return (accum)', 'pct'),
    field('returnRetire', 'Return (retire)', 'pct'),
    ...retirementSpend(I, 'Annual spend'),
  ],
  contrib: I => [
    ...both(I, 'Salary', 'salary', 'dollar'),
    ...both(I, 'RetireAge', 'retire age', 'num'),
    ...both(I, 'ContribRate', 'contrib rate', 'pct'),
  ],
  roth: conversionRows,
  earlywithdrawal: earlyWithdrawalRows,
  tax: I => [
    ...both(I, 'SS', 'SS', 'dollar'),
    ...both(I, 'SSAge', 'SS age', 'num'),
    field('retirementPretaxFirst', 'Pre-tax accounts first', 'num', { bool: true }),
    ...retirementSpend(I, 'Annual spend'),
    ...both(I, 'HCCost', 'pre-Medicare healthcare', 'dollar'),
    ...both(I, 'MedicareCost', 'Medicare cost', 'dollar'),
    field('p1BirthYear', `${who(I, 'p1')} birth year`, 'num'),
    field('taxableQualifiedYield', 'Qualified dividend yield', 'pct'),
    field('taxableOrdinaryYield', 'Interest and other dividend yield', 'pct'),
    field('gainHarvestOn', 'Harvest gains at 0%', 'num', { bool: true }),
    effectiveTaxRate(I),
  ],
  aca: I => [
    ...both(I, 'RetireAge', 'retire age', 'num'),
    field('benchmarkPremium', 'Benchmark premium', 'dollar'),
    field('acaStateExpanded', 'State expanded Medicaid', 'num', { bool: true }),
    ...both(I, 'HCCost', 'flat ACA estimate', 'dollar'),
    ...both(I, 'MedicareCost', 'Medicare cost', 'dollar'),
    ...both(I, 'SS', 'SS benefit', 'dollar'),
    ...conversionRows(I),
  ],
  sequence: I => [
    field('returnRetire', 'Return (retire)', 'pct'),
    field('inflation', 'Inflation', 'pct'),
    field('returnStdDev', 'Return std dev', 'pct'),
    field('bequestTarget', 'Bequest target', 'dollar'),
    ...retirementSpend(I, 'Annual spend'),
    field('swr', 'SWR', 'pct'),
    field('p1RetireAge', `${who(I, 'p1')} retire age`, 'num'),
    ...both(I, 'LifeExp', 'life exp.', 'num'),
  ],
  variable: (I) => [
    ...retirementSpend(I, 'Annual spend'),
    field('guardFloor', 'Guard floor', 'pct'),
    field('guardCeiling', 'Guard ceiling', 'pct'),
    field('swr', 'SWR', 'pct'),
    ...(I.spendRule === 'abw' ? [field('abwReturn', 'ABW return', 'pct')] : []),
    ...(I.spendRule === 'vanguard' ? [field('vanguardRaiseCap', 'Largest raise', 'pct'), field('vanguardCutCap', 'Largest cut', 'pct')] : []),
  ],
  inflation: I => [
    field('inflation', 'Inflation', 'pct'),
    ...retirementSpend(I, 'Annual spend'),
    field('returnAccum', 'Return (accum)', 'pct'),
  ],
  rmd: I => [
    ...both(I, 'Trad401kBalance', '401k', 'dollar'),
    ...both(I, 'TradIraBalance', 'Traditional IRA', 'dollar'),
    ...both(I, '457bBalance', '457(b)', 'dollar'),
    ...both(I, 'Solo401kBalance', 'Solo 401(k)', 'dollar'),
    ...both(I, 'SepIraBalance', 'SEP-IRA', 'dollar'),
    ...both(I, 'SimpleIraBalance', 'SIMPLE IRA', 'dollar'),
    ...both(I, 'Age', 'age', 'num'),
    ...both(I, 'RetireAge', 'retire age', 'num'),
    ...retirementSpend(I, 'Annual spend'),
    effectiveTaxRate(I),
  ],
  survivor: I => [
    field('p1SS', `${who(I, 'p1')} SS`, 'dollar'),
    field('p2SS', `${who(I, 'p2')} SS`, 'dollar'),
    ...switched(I, 'LifeInsEnabled', 'life insurance', [['LifeInsuranceBenefit', 'death benefit', 'dollar'], ['LifeInsEndAge', 'cover ends at (0 = retirement age)', 'num']]),
    field('survivorSpendPct', 'Survivor spend %', 'pct'),
    ...retirementSpend(I, 'Annual spend'),
  ],
  networth: I => [
    ...both(I, 'Trad401kBalance', '401k', 'dollar'),
    ...both(I, 'TradIraBalance', 'Traditional IRA', 'dollar'),
    ...both(I, '457bBalance', '457(b)', 'dollar'),
    ...both(I, 'Solo401kBalance', 'Solo 401(k)', 'dollar'),
    ...both(I, 'SepIraBalance', 'SEP-IRA', 'dollar'),
    ...both(I, 'SimpleIraBalance', 'SIMPLE IRA', 'dollar'),
    ...both(I, 'RothIraBalance', 'Roth IRA', 'dollar'),
    ...both(I, 'Roth401kBalance', 'Roth 401(k)', 'dollar'),
    ...both(I, 'TaxableBalance', 'Taxable', 'dollar'),
    ...both(I, 'HsaBalance', 'HSA', 'dollar'),
    ...both(I, 'CashBalance', 'Cash', 'dollar'),
    field('returnAccum', 'Return (accum)', 'pct'),
    field('returnRetire', 'Return (retire)', 'pct'),
    ...homeWorthRows(I),
  ],
  realestate: I => [
    field('homeEnabled', 'Own or buying a home', 'num', { bool: true }),
    ...(!I.homeEnabled ? [] : I.homeOwnedNow ? [
      field('homeValueToday', 'Home value today', 'dollar'),
      field('homeBalanceOwed', 'Balance owed', 'dollar'),
      ...(I.homeBalanceOwed > 0 ? [
        field('homeMonthlyPI', 'Principal and interest', 'dollar'),
        field('homeYearsLeft', 'Years left', 'num'),
        ...(I.homePmiMonthly > 0 ? [field('homePmiMonthly', 'Monthly PMI', 'dollar')] : []),
        field('homeExtraMonthlyPayment', 'Extra monthly payment', 'dollar'),
      ] : []),
      field('homePurchasePrice', 'Purchase price', 'dollar'),
    ] : [
      field('homePurchasePrice', 'Purchase price', 'dollar'),
      field('homeDownPct', 'Down payment', 'pct'),
      field('homeMortgageRate', 'Mortgage rate', 'pct'),
      field('homeMortgageTerm', 'Mortgage term', 'num'),
      field('homePmiPct', 'PMI rate', 'pct'),
      field('homeExtraMonthlyPayment', 'Extra monthly payment', 'dollar'),
      field('homePurchaseP1Age', `Purchase age (${who(I, 'p1')})`, 'num'),
    ]),
    ...(I.homeEnabled ? [
      field('homePropertyTaxPct', 'Property tax rate', 'pct'),
      field('homeInsuranceMaint', 'Insurance + maint', 'dollar'),
      field('homeInsurance', 'Insurance share of that', 'dollar'),
      field('homeKeepAtRetire', 'Keep at retirement', 'num', { bool: true }),
    ] : []),
    field('currentAnnualRent', 'Current rent', 'dollar'),
  ],
  cashflow: I => [
    ...both(I, 'Salary', 'salary', 'dollar'),
    ...both(I, 'NetSEEarnings', 'self-employment earnings', 'dollar'),
    ...both(I, 'SEEmployerRate', 'solo 401(k) / SEP employer share', 'pct').filter(r => Number(I[r.key.startsWith('p1') ? 'p1NetSEEarnings' : 'p2NetSEEarnings']) > 0),
    ...both(I, 'ContribRate', '401k rate', 'pct'),
    effectiveTaxRate(I),
    ...(p1HasRetired(I) || p2HasRetired(I) ? [
      ...retirementSpend(I, 'Retirement spend'),
      ...both(I, 'SS', 'SS benefit', 'dollar'),
      ...both(I, 'HCCost', 'pre-Medicare healthcare', 'dollar'),
      ...both(I, 'MedicareCost', 'Medicare cost', 'dollar'),
    ] : [
      field('currentAnnualSpend', 'Current spending', 'dollar'),
      field('currentAnnualRent', 'Current rent', 'dollar'),
      ...both(I, 'DebtMonthlyPayment', 'monthly debt pmt', 'dollar').filter(r => Number(I[r.key.startsWith('p1') ? 'p1DebtBalance' : 'p2DebtBalance']) > 0),
      ...(['v1', 'v2'] as const).filter(v => Number(I[`${v}LoanBalance`]) > 0)
        .map(v => field(`${v}MonthlyPayment`, `${I[`${v}Label`] || `Vehicle ${v.slice(1)}`} monthly pmt`, 'dollar')),
    ]),
    ...homeWorthRows(I),
  ],
  rsu: I => [
    ...both(I, 'RetireAge', 'retirement age', 'num'),
    ...switched(I, 'BreakEnabled', 'career break', [['BreakStartAge', 'break start age', 'num'], ['BreakEndAge', 'break end age', 'num']]),
    { kind: 'stat', label: `${who(I, 'p1')} RSU grants`, value: String((I.p1RsuGrants ?? []).length), editKey: 'p1RsuGrants' },
    ...(I.p2Enabled !== 0 ? [{ kind: 'stat', label: `${who(I, 'p2')} RSU grants`, value: String((I.p2RsuGrants ?? []).length), editKey: 'p2RsuGrants' } as TabInputStat] : []),
  ],
  optimizer: I => [
    ...both(I, 'RetireAge', 'retirement age', 'num'),
    ...retirementSpend(I, 'Retirement spend'),
    ...both(I, 'SSAge', 'claiming age', 'num'),
    field('retirementPretaxFirst', 'Pre-tax accounts first', 'num', { bool: true }),
  ],
  ssoptimizer: I => [
    ...both(I, 'SS', 'SS benefit', 'dollar'),
    ...both(I, 'SSAge', 'claiming age', 'num'),
    ...both(I, 'LifeExp', 'life exp.', 'num'),
  ],
  bullbear: I => [
    ...both(I, 'Age', 'age', 'num'),
    ...both(I, 'RetireAge', 'retire age', 'num'),
    ...retirementSpend(I, 'Retirement spend'),
    field('swr', 'Safe withdrawal rate', 'pct'),
    ...both(I, 'HCCost', 'pre-Medicare healthcare', 'dollar'),
    ...both(I, 'MedicareCost', 'Medicare cost', 'dollar'),
    field('returnAccum', 'Return (accum)', 'pct', { tip: bullBearTip('accumulation', BULL_RETURN_ACCUM, BEAR_RETURN_ACCUM) }),
    field('returnRetire', 'Return (retire)', 'pct', { tip: bullBearTip('retirement', BULL_RETURN_RETIRE, BEAR_RETURN_RETIRE) }),
    field('inflation', 'Inflation', 'pct'),
  ],
  lifeevents: lifeEventsRows,
}
