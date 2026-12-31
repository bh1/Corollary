import { AFTER_SS, DRAW_THIS_YEAR, PORTFOLIO_AT_END, YEARLY_DRAW, YEARLY_NEED } from '../../utils/terms.js'
import type { CalcInputs, ProjectionRow } from '../../types/index.js'
import { ACCOUNT_KINDS, balanceFieldKey, type AccountKind } from '../accounts.js'
import { annualNeedPreSS, emergencyFund, needAfterSS, retirementDrawPreSS, rowAtAge, survivorSpendOf } from '../fire.js'
import { p1HasRetired, p2HasRetired } from '../analysis.js'
import { calcProjection, steadyStateRow } from '../projection.js'
import { MEDICARE } from './parts.js'
import type { TraceNode } from './types.js'

const OPAQUE_NOTE = 'Built year by year from your balances, savings and returns, so its inputs are not listed here'
const sum = (v: number[]): number => v.reduce((a, b) => a + b, 0)
const nameOf = (I: CalcInputs, p: 'p1' | 'p2'): string => (p === 'p1' ? I.p1Name : I.p2Name) || (p === 'p1' ? 'Person 1' : 'Person 2')

/** The draw in the first retired year in which everyone has claimed Social Security: the projection's own figure. */
export function netDrawPostSSNode(I: CalcInputs, proj: readonly ProjectionRow[]): TraceNode {
  const row = steadyStateRow(proj, I)
  const p2on = I.p2Enabled !== 0
  return {
    id: 'netDrawPostSS', label: YEARLY_DRAW, value: row?.netDraw ?? 0, format: 'dollar',
    source: row
      ? { kind: 'projection', rowIndex: proj.indexOf(row), rowAge: row.p1age, column: 'netDraw' }
      : { kind: 'derived', from: ['p1RetireAge', 'p2RetireAge'], note: 'Nobody is retired in any projected year, so there is no draw' },
    note: row
      ? `Read from the projection year ${row.year}, when ${nameOf(I, 'p1')} is ${row.p1age}: the first retired year in which ${p2on ? 'both have' : 'Social Security has been'} claimed, or the last retired year if that never happens. It is spending + healthcare + taxes − Social Security and other income`
      : undefined,
    opaque: true,
    dependsOn: ['p1SSAge', 'p2SSAge', 'p2Enabled'],
  }
}

/** What the portfolio pays this year: the projection's first row, the figure Cash Flow and the Yearly Projection show. */
export function drawNowNode(proj: readonly ProjectionRow[]): TraceNode {
  const row = proj[0]
  return {
    id: 'drawNow', label: DRAW_THIS_YEAR, value: row.netDraw, format: 'dollar',
    source: { kind: 'projection', rowIndex: 0, rowAge: row.p1age, column: 'netDraw' },
    note: `Read from this year's row of the projection, ${row.year}. It is spending + healthcare + taxes − pay, Social Security and other income`,
    opaque: true,
  }
}

/** Spending plus each person's healthcare in their retirement year, or today once they have retired. */
export function grossDrawPreSSNode(I: CalcInputs): TraceNode {
  const d = retirementDrawPreSS(I)
  const p2on = I.p2Enabled !== 0
  const hc = (p: 'p1' | 'p2', medicare: boolean, value: number): TraceNode => ({
    id: `${p}hc`, label: `${nameOf(I, p)}'s healthcare, ${medicare ? 'Medicare cost' : 'before Medicare'}`, value, format: 'dollar',
    source: { kind: 'input', key: medicare ? `${p}MedicareCost` : `${p}HCCost` },
    note: (p === 'p1' ? p1HasRetired(I) : p2HasRetired(I)) ? `${nameOf(I, p)} has retired and is ${p === 'p1' ? I.p1Age : I.p2Age}` : `${nameOf(I, p)} retires at ${p === 'p1' ? I.p1RetireAge : I.p2RetireAge}`,
    dependsOn: [`${p}RetireAge`, `${p}BirthYear`],
  })
  const kids = [
    { id: 'spend', label: 'Spending in retirement', value: d.spend, format: 'dollar' as const, source: { kind: 'input' as const, key: 'annualSpend' as const } },
    hc('p1', d.p1Medicare, d.p1hc),
    ...(p2on ? [hc('p2', d.p2Medicare, d.p2hc)] : []),
  ]
  return {
    id: 'grossDraw', label: YEARLY_NEED, value: d.total, format: 'dollar',
    formula: kids.map((_, i) => `{${i}}`).join(' + '), compute: sum, tolerance: 0.01,
    note: 'Healthcare switches to the Medicare cost at that age',
    alsoUses: [MEDICARE], dependsOn: ['p2Enabled'], children: kids,
  }
}

/** Spending plus each person's pre-Medicare healthcare estimate. */
export function annualNeedPreSSNode(I: CalcInputs): TraceNode {
  const d = annualNeedPreSS(I)
  const p2on = I.p2Enabled !== 0
  const kids: TraceNode[] = [
    { id: 'spend', label: 'Spending in retirement', value: d.spend, format: 'dollar', source: { kind: 'input', key: 'annualSpend' } },
    { id: 'hc1', label: `${nameOf(I, 'p1')}'s healthcare, before Medicare`, value: d.p1hc, format: 'dollar', source: { kind: 'input', key: 'p1HCCost' } },
    ...(p2on ? [{ id: 'hc2', label: `${nameOf(I, 'p2')}'s healthcare, before Medicare`, value: d.p2hc, format: 'dollar' as const, source: { kind: 'input' as const, key: 'p2HCCost' as const } }] : []),
  ]
  return {
    id: 'need', label: YEARLY_NEED, value: d.total, format: 'dollar',
    formula: kids.map((_, i) => `{${i}}`).join(' + '), compute: sum, tolerance: 0.01,
    note: 'Today\'s dollars, with each person\'s pre-Medicare healthcare estimate',
    dependsOn: ['p2Enabled'], children: kids,
  }
}

// One projection year's portfolio, as each person's accounts in it.
function portfolioRowNode(I: CalcInputs, proj: readonly ProjectionRow[], row: ProjectionRow, id: string, label: string, note: string): TraceNode {
  const rowIndex = proj.indexOf(row)
  const p2on = I.p2Enabled !== 0
  const person = (p: 'p1' | 'p2'): TraceNode => ({
    id: `${p}${id.charAt(0).toUpperCase()}${id.slice(1)}`, label: `${nameOf(I, p)}'s accounts in that year`, value: p === 'p1' ? row.p1Total : row.p2Total, format: 'dollar',
    source: { kind: 'projection', rowIndex, rowAge: row.p1age, column: p === 'p1' ? 'p1Total' : 'p2Total' },
    note: OPAQUE_NOTE, opaque: true,
  })
  return {
    id, label, value: row.combined, format: 'dollar',
    formula: p2on ? '{0} + {1}' : '{0}', compute: sum, tolerance: 1,
    note,
    dependsOn: ['p2Enabled'], children: p2on ? [person('p1'), person('p2')] : [person('p1')],
  }
}

/** The portfolio in the year the first person is 90: the projection's own figures. */
export function portfolioAt90Node(I: CalcInputs, proj: readonly ProjectionRow[]): TraceNode {
  const row = rowAtAge(proj, 90)
  return portfolioRowNode(I, proj, row, 'at90', `Portfolio at age ${row.p1age}`,
    row.p1age === 90 ? `The projection year when ${nameOf(I, 'p1')} is 90` : `The projection ends when ${nameOf(I, 'p1')} is ${row.p1age}, so its last year is used`)
}

/** What is left in the projection's last year, when both people have reached their life expectancy. */
export function portfolioAtEndNode(I: CalcInputs, proj: readonly ProjectionRow[]): TraceNode {
  const row = proj[proj.length - 1]
  return portfolioRowNode(I, proj, row, 'atEnd', PORTFOLIO_AT_END, `The last year of the projection, ${row.year}, when ${nameOf(I, 'p1')} is ${row.p1age}`)
}

/** Cash against a month of spending. */
export function emergencyMonthsNode(I: CalcInputs): TraceNode {
  const e = emergencyFund(I)
  const p2on = I.p2Enabled !== 0
  const cashKids: TraceNode[] = [
    { id: 'cash1', label: `${nameOf(I, 'p1')}'s cash`, value: e.p1Cash, format: 'dollar', source: { kind: 'input', key: 'p1CashBalance' } },
    ...(p2on ? [{ id: 'cash2', label: `${nameOf(I, 'p2')}'s cash`, value: e.p2Cash, format: 'dollar' as const, source: { kind: 'input' as const, key: 'p2CashBalance' as const } }] : []),
  ]
  return {
    id: 'emergency', label: 'Emergency fund', value: e.months ?? NaN, format: 'months',
    formula: '{0} ÷ {1}', compute: ([cash, monthly]) => (monthly > 0 ? cash / monthly : NaN),
    note: e.months === null ? 'There is no spending entered, so there is no figure' : 'Months of spending the cash on hand would cover',
    children: [
      {
        id: 'cash', label: 'Cash on hand', value: e.totalCash, format: 'dollar',
        formula: cashKids.map((_, i) => `{${i}}`).join(' + '), compute: sum, tolerance: 0.01,
        dependsOn: ['p2Enabled'], children: cashKids,
      },
      {
        id: 'monthly', label: 'Spending per month', value: e.monthly, format: 'dollar',
        formula: '{0} ÷ 12', compute: ([annual]) => annual / 12, tolerance: 0.01,
        children: [{
          id: 'annual', label: 'Annual spending', value: e.annualSpend, format: 'dollar',
          source: { kind: 'derived', from: ['annualSpend', 'currentAnnualSpend'], note: 'Your current spending, or your retirement spend once you are both retired or when current spending is blank' },
        }],
      },
    ],
  }
}

export type AccountGroup = 'preTax' | 'roth' | 'taxable'
const GROUP_KINDS: Record<AccountGroup, { label: string; kinds: AccountKind[] }> = {
  preTax: { label: 'pre-tax accounts', kinds: ['trad401k', 'tradIra', '457b', 'solo401k', 'sepIra', 'simpleIra'] },
  roth: { label: 'Roth accounts', kinds: ['rothIra', 'roth401k'] },
  taxable: { label: 'taxable account', kinds: ['taxable'] },
}

/** The figure the Dashboard's account cards show: today's row, with the six pre-tax kinds bucketed together. */
export function accountGroupValue(row: ProjectionRow, p: 'p1' | 'p2', group: AccountGroup): number {
  if (group === 'roth') return p === 'p1' ? row.p1Roth : row.p2Roth
  if (group === 'taxable') return p === 'p1' ? row.p1Taxable : row.p2Taxable
  return p === 'p1'
    ? row.p1k401 + (row.p1TradIra || 0) + (row.p1457b || 0) + (row.p1Solo401k || 0) + (row.p1SepIra || 0) + (row.p1SimpleIra || 0)
    : row.p2k401 + (row.p2TradIra || 0) + (row.p2457b || 0) + (row.p2Solo401k || 0) + (row.p2SepIra || 0) + (row.p2SimpleIra || 0)
}

export const accountGroupToday = (I: CalcInputs, p: 'p1' | 'p2', group: AccountGroup): number => accountGroupValue(calcProjection(I)[0], p, group)

/** One person's balances in a kind of account today, from the balances entered. A zero balance is not listed, but its key is still named. */
export function accountGroupNode(I: CalcInputs, proj: readonly ProjectionRow[], p: 'p1' | 'p2', group: AccountGroup): TraceNode {
  const row = proj[0]
  const g = GROUP_KINDS[group]
  const keys = g.kinds.flatMap(k => { const key = balanceFieldKey(k, p); return key ? [{ k, key }] : [] })
  const off = p === 'p2' && I.p2Enabled === 0
  const listed = off ? [] : keys.filter(({ key }) => Number(I[key]) !== 0 && Number.isFinite(Number(I[key])))
  const kids: TraceNode[] = listed.map(({ k, key }) => ({
    id: `${p}_${k}`, label: ACCOUNT_KINDS[k].label, value: Number(I[key]) || 0, format: 'dollar', source: { kind: 'input', key },
  }))
  return {
    id: `${p}${group}`, label: `${nameOf(I, p)}'s ${g.label} today`, value: accountGroupValue(row, p, group), format: 'dollar',
    formula: kids.map((_, i) => `{${i}}`).join(' + ') || undefined,
    compute: kids.length ? sum : undefined,
    tolerance: 0.05,
    source: kids.length ? undefined : { kind: 'derived', from: keys.map(x => x.key), note: off ? 'The partner is turned off' : 'No balances entered' },
    note: kids.length && keys.length > 1 ? 'Accounts with a zero balance are not listed' : undefined,
    dependsOn: p === 'p2' ? ['p2Enabled', ...keys.map(x => x.key)] : keys.map(x => x.key),
    children: kids.length ? kids : undefined,
  }
}

/** What Withdrawal Sequencing shows as the net draw: spending plus Medicare, less the Social Security benefits (after any benefit cut), from the inputs alone. */
export function needAfterSSNode(I: CalcInputs): TraceNode {
  const d = needAfterSS(I)
  const p2on = I.p2Enabled !== 0
  const leaf = (id: string, label: string, value: number, key: keyof CalcInputs): TraceNode => ({ id, label, value, format: 'dollar', source: { kind: 'input', key } })
  const ssLeaf = (id: string, p: 'p1' | 'p2', value: number): TraceNode => d.ssCut < 1
    ? {
      id, label: `${nameOf(I, p)}'s Social Security`, value, format: 'dollar',
      source: { kind: 'derived', from: [`${p}SS`, 'ssCutYear', 'ssCutPayablePct'], note: `The entered benefit times the ${Math.round(d.ssCut * 1000) / 10}% still paid after the benefit cut` },
    }
    : leaf(id, `${nameOf(I, p)}'s Social Security`, value, `${p}SS`)
  const kids: TraceNode[] = [
    leaf('spend', 'Spending in retirement', d.spend, 'annualSpend'),
    leaf('mc1', `${nameOf(I, 'p1')}'s Medicare cost`, d.p1Medicare, 'p1MedicareCost'),
    ...(p2on ? [leaf('mc2', `${nameOf(I, 'p2')}'s Medicare cost`, d.p2Medicare, 'p2MedicareCost')] : []),
    ssLeaf('ss1', 'p1', d.p1SS),
    ...(p2on ? [ssLeaf('ss2', 'p2', d.p2SS)] : []),
  ]
  const plus = p2on ? '{0} + {1} + {2}' : '{0} + {1}'
  const minus = p2on ? '{3} − {4}' : '{2}'
  return {
    id: 'taxNet', label: `Yearly need ${AFTER_SS}`, value: d.net, format: 'dollar',
    formula: `max(0, ${plus} − ${minus})`,
    compute: v => Math.max(0, p2on ? v[0] + v[1] + v[2] - v[3] - v[4] : v[0] + v[1] - v[2]),
    tolerance: 0.01,
    note: 'Treats everyone as already receiving their full benefit (less any benefit cut), with Medicare-age healthcare. The Dashboard\'s yearly draw is read from the projection year instead',
    dependsOn: ['p2Enabled', 'ssCutYear', 'ssCutPayablePct'], children: kids,
  }
}

/** A share of the couple's spending that a survivor needs. */
export function survivorSpendNode(I: CalcInputs): TraceNode {
  const s = survivorSpendOf(I)
  return {
    id: 'survivorSpend', label: 'Survivor annual spend', value: s.value, format: 'dollar',
    formula: '{0} × {1}', compute: ([spend, pct]) => spend * pct, tolerance: 0.005,
    children: [
      { id: 'spend', label: 'Couple\'s annual spend', value: I.annualSpend, format: 'dollar', source: { kind: 'input', key: 'annualSpend' } },
      {
        id: 'pct', label: 'Share a survivor needs', value: s.pct, format: 'pct',
        source: s.blank ? { kind: 'fallback', key: 'survivorSpendPct', fallback: 'DEFAULT_SURVIVOR_SPEND_PCT' } : { kind: 'input', key: 'survivorSpendPct' },
        note: s.blank ? 'Blank, so the app default is used' : undefined,
      },
    ],
  }
}
