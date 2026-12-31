import type { CalcInputs, ProjectionRow } from '../../types/index.js'
import { ACCOUNT_KINDS, type AccountKind } from '../accounts.js'
import { calcCashFlow } from '../cashflow.js'
import { emergencyFund, realRet, retirementBalanceIndex, retirementIndex, retirementRow } from '../fire.js'
import { potAt } from '../pot.js'
import { getLifeExpenses } from '../projection.js'
import { emergencyMonthsNode, type AccountGroup } from './summaryParts.js'
import { portfolioNowNode, realReturnNode, savingsRateNode } from './parts.js'
import type { TraceNode } from './types.js'

const sum = (v: number[]): number => v.reduce((a, b) => a + b, 0)
const prefixIds = (n: TraceNode, prefix: string): TraceNode => ({ ...n, id: prefix + n.id, children: n.children?.map(c => prefixIds(c, prefix)) })
const nameOf = (I: CalcInputs, p: 'p1' | 'p2'): string => (p === 'p1' ? I.p1Name : I.p2Name) || (p === 'p1' ? 'Person 1' : 'Person 2')

/** Cash on hand: the emergency fund's own first term, so the gauge and the months trace agree. */
export const emergencyCashNode = (I: CalcInputs): TraceNode => emergencyMonthsNode(I).children![0]

/** Six months of spending, the cash the Dashboard's emergency gauge aims for. */
export function emergencyTargetNode(I: CalcInputs): TraceNode {
  const annual = emergencyMonthsNode(I).children![1].children![0]
  return {
    id: 'emTarget', label: 'Six months of spending', value: emergencyFund(I).annualSpend / 2, format: 'dollar',
    formula: '{0} ÷ 2', compute: ([a]) => a / 2, tolerance: 0.01,
    note: 'Half a year of spending held in cash', dependsOn: ['p2Enabled'], children: [annual],
  }
}

/** One person's accounts today, read from the same tree as the household portfolio. */
export function personPortfolioNode(I: CalcInputs, proj: readonly ProjectionRow[], p: 'p1' | 'p2'): TraceNode {
  const found = portfolioNowNode(I, proj).children!.find(c => c.id === `${p}Accounts`)
  if (found) return p === 'p2' ? { ...found, dependsOn: [...(found.dependsOn ?? []), 'p2Enabled'] } : found
  return {
    id: `${p}Accounts`, label: `${nameOf(I, p)}'s accounts`, value: p === 'p1' ? proj[0].p1Total : proj[0].p2Total, format: 'dollar',
    source: { kind: 'derived', from: ['p2Enabled'], note: 'The partner is turned off' },
  }
}

/** What one more working year adds: a year of growth on today's portfolio plus a year of contributions. */
export function oneMoreYearNode(I: CalcInputs, proj: readonly ProjectionRow[]): TraceNode {
  const now = potAt(proj[0])
  const rate = realReturnNode(I, 'accum')
  const invested: TraceNode = {
    id: 'omyInvested', label: 'Invested today', value: now.invested, format: 'dollar',
    formula: '{0} − {1}', compute: ([all, cash]) => all - cash, tolerance: 0.01, note: 'Cash earns nothing',
    children: [
      portfolioNowNode(I, proj),
      { id: 'omyCash', label: 'Cash', value: now.cash, format: 'dollar', source: { kind: 'derived', from: ['p1CashBalance', 'p2CashBalance', 'p2Enabled'], note: 'Both people\'s cash balances' } },
    ],
  }
  const growth: TraceNode = {
    id: 'omyGrowth', label: 'A year of growth on today\'s investments', value: now.invested * rate.value, format: 'dollar',
    formula: '{0} × {1}', compute: ([portfolio, r]) => portfolio * r, tolerance: 0.01,
    note: 'Uses the accumulation return after inflation',
    children: [invested, rate],
  }
  const contribs = prefixIds(savingsRateNode(I).children![0], 'omy_')
  return {
    id: 'omy', label: 'One more work year', value: growth.value + contribs.value, format: 'dollar',
    formula: '{0} + {1}', compute: sum, tolerance: 0.01,
    note: 'Growth plus the retirement contributions you make that year',
    dependsOn: ['p2Enabled'],
    children: [growth, contribs],
  }
}

export const omyTotal = (I: CalcInputs, proj: readonly ProjectionRow[]): number => potAt(proj[0]).invested * realRet(I, 'accum') + calcCashFlow(I).totalContribs

const VEHICLES = ['v1', 'v2'] as const
const vehicleName = (I: CalcInputs, v: 'v1' | 'v2'): string => I[`${v}Label`] || (v === 'v1' ? 'Vehicle 1' : 'Vehicle 2')

/** Every balance owed except the mortgage: each person's debt, with the partner only when on, and the vehicle loans. */
export function debtTotalNode(I: CalcInputs): TraceNode {
  const p2on = I.p2Enabled !== 0
  const kids: TraceNode[] = [
    { id: 'debt1', label: `${nameOf(I, 'p1')}'s debt`, value: I.p1DebtBalance || 0, format: 'dollar', source: { kind: 'input', key: 'p1DebtBalance' } },
    ...(p2on ? [{ id: 'debt2', label: `${nameOf(I, 'p2')}'s debt`, value: I.p2DebtBalance || 0, format: 'dollar' as const, source: { kind: 'input' as const, key: 'p2DebtBalance' as const } }] : []),
    ...VEHICLES.filter(v => I[`${v}LoanBalance`] > 0).map((v): TraceNode => (
      { id: `${v}Loan`, label: `${vehicleName(I, v)} loan`, value: I[`${v}LoanBalance`], format: 'dollar', source: { kind: 'input', key: `${v}LoanBalance` } })),
  ]
  return {
    id: 'debtTotal', label: 'Total debt', value: sum(kids.map(k => k.value)), format: 'dollar',
    formula: kids.map((_, i) => `{${i}}`).join(' + '), compute: sum, tolerance: 0.01,
    note: 'Personal debts and vehicle loans, not the mortgage',
    dependsOn: ['p2Enabled', 'v1LoanBalance', 'v2LoanBalance'], children: kids,
  }
}

export function debtPaymentsNode(I: CalcInputs): TraceNode {
  const p2on = I.p2Enabled !== 0
  const kids: TraceNode[] = [
    { id: 'pay1', label: `${nameOf(I, 'p1')}'s monthly debt payment`, value: I.p1DebtMonthlyPayment || 0, format: 'dollar', source: { kind: 'input', key: 'p1DebtMonthlyPayment' } },
    ...(p2on ? [{ id: 'pay2', label: `${nameOf(I, 'p2')}'s monthly debt payment`, value: I.p2DebtMonthlyPayment || 0, format: 'dollar' as const, source: { kind: 'input' as const, key: 'p2DebtMonthlyPayment' as const } }] : []),
    ...VEHICLES.filter(v => I[`${v}MonthlyPayment`] > 0).map((v): TraceNode => (
      { id: `${v}Pay`, label: `${vehicleName(I, v)} monthly payment`, value: I[`${v}MonthlyPayment`], format: 'dollar', source: { kind: 'input', key: `${v}MonthlyPayment` } })),
  ]
  return {
    id: 'debtPayments', label: 'Yearly debt payments', value: sum(kids.map(k => k.value)) * 12, format: 'dollar',
    formula: `(${kids.map((_, i) => `{${i}}`).join(' + ')}) × 12`, compute: v => sum(v) * 12, tolerance: 0.01,
    dependsOn: ['p2Enabled', 'v1MonthlyPayment', 'v2MonthlyPayment'], children: kids,
  }
}

/** The planned major costs in Life Events, added up. */
export function lifeExpensesNode(I: CalcInputs): TraceNode {
  const exps = getLifeExpenses(I)
  const kids: TraceNode[] = exps.map((e, i) => ({
    id: `exp${i}`, label: e.label || `Expense ${i + 1}`, value: e.amount, format: 'dollar',
    source: { kind: 'derived', from: ['lifeExpenses'], note: `At ${e.person === 'p2' ? (I.p2Name || 'Person 2') : (I.p1Name || 'Person 1')} age ${e.age}` },
  }))
  return {
    id: 'lifeExp', label: 'Planned major costs', value: sum(kids.map(k => k.value)), format: 'dollar',
    formula: kids.map((_, i) => `{${i}}`).join(' + ') || undefined,
    compute: kids.length ? sum : undefined, tolerance: 0.01,
    source: kids.length ? undefined : { kind: 'derived', from: ['lifeExpenses'], note: 'No major costs entered' },
    children: kids.length ? kids : undefined,
  }
}

const RETIRE_KINDS: Record<AccountGroup, { label: string; cols: { kind: AccountKind; col: (p: 'p1' | 'p2') => keyof ProjectionRow }[] }> = {
  preTax: {
    label: 'pre-tax accounts',
    cols: [
      { kind: 'trad401k', col: p => `${p}k401` }, { kind: 'tradIra', col: p => `${p}TradIra` }, { kind: '457b', col: p => `${p}457b` },
      { kind: 'solo401k', col: p => `${p}Solo401k` }, { kind: 'sepIra', col: p => `${p}SepIra` }, { kind: 'simpleIra', col: p => `${p}SimpleIra` },
    ],
  },
  roth: { label: 'Roth accounts', cols: [{ kind: 'rothIra', col: p => `${p}Roth` }] },
  taxable: { label: 'taxable account', cols: [{ kind: 'taxable', col: p => `${p}Taxable` }] },
}

/** What "at retirement" means for this plan, in words. */
export function atRetirementNote(I: CalcInputs, proj: readonly ProjectionRow[]): string {
  const i = retirementIndex(proj, I.p1RetireAge)
  if (i < 0) return 'Retirement is after the last projected year, so the last year is used'
  if (i === 0) return 'Already past retirement age, so today is used'
  return `Held the day ${nameOf(I, 'p1')} retires at ${proj[i].p1age}, before that year's withdrawals`
}

/** The proceeds of a home sold the day person 1 retires; none in any other plan. */
export function saleProceedsNodes(I: CalcInputs, proj: readonly ProjectionRow[]): TraceNode[] {
  const i = retirementIndex(proj, I.p1RetireAge)
  const proceeds = i > 0 ? proj[i].homeSaleProceeds ?? 0 : 0
  if (!proceeds) return []
  return [{
    id: 'homeSale', label: 'Home sold at retirement, after the mortgage and the tax held back', value: proceeds, format: 'dollar',
    source: { kind: 'projection', rowIndex: i, rowAge: proj[i].p1age, column: 'homeSaleProceeds' }, opaque: true,
  }]
}

/** One person's balances in a kind of account the day person 1 retires (a retirementRow). */
export function accountGroupRetireValue(row: ProjectionRow, p: 'p1' | 'p2', group: AccountGroup): number {
  return sum(RETIRE_KINDS[group].cols.map(c => Number(row[c.col(p)]) || 0))
}

export function accountGroupRetireNode(I: CalcInputs, proj: readonly ProjectionRow[], p: 'p1' | 'p2', group: AccountGroup): TraceNode {
  const rowIndex = retirementBalanceIndex(proj, I.p1RetireAge)
  const row = proj[rowIndex]
  const g = RETIRE_KINDS[group]
  const off = p === 'p2' && I.p2Enabled === 0
  const kids: TraceNode[] = off ? [] : g.cols.flatMap(c => {
    const v = Number(row[c.col(p)]) || 0
    return v !== 0 ? [{
      id: `${p}_${c.kind}`, label: ACCOUNT_KINDS[c.kind].label, value: v, format: 'dollar' as const,
      source: { kind: 'projection' as const, rowIndex, rowAge: row.p1age, column: c.col(p) }, opaque: true,
    }] : []
  })
  if (group === 'taxable' && p === 'p1') kids.push(...saleProceedsNodes(I, proj))
  const label = `${nameOf(I, p)}'s ${g.label} at retirement`
  const value = off ? 0 : accountGroupRetireValue(retirementRow(proj, I.p1RetireAge), p, group)
  if (!kids.length) {
    return { id: `${p}${group}Ret`, label, value, format: 'dollar', source: { kind: 'derived', from: p === 'p2' ? ['p2Enabled', 'p1RetireAge'] : ['p1RetireAge'], note: off ? 'The partner is turned off' : 'Nothing in these accounts by then' }, opaque: true }
  }
  return {
    id: `${p}${group}Ret`, label, value, format: 'dollar',
    formula: kids.map((_, i) => `{${i}}`).join(' + '), compute: sum, tolerance: 0.5,
    note: atRetirementNote(I, proj),
    dependsOn: p === 'p2' ? ['p2Enabled'] : undefined,
    children: kids,
  }
}
