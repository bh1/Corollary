import { AFTER_SS, BEFORE_SS, FIRE_TARGET, PORTFOLIO_TODAY } from '../../utils/terms.js'
import type { CalcInputs, ProjectionRow } from '../../types/index.js'
import { ACCOUNT_KINDS, ALL_ACCOUNT_KINDS, balanceFieldKey } from '../accounts.js'
import { calcCashFlow, type ContribParts } from '../cashflow.js'
import { hasHome } from '../debt.js'
import { calcNetWorth } from '../networth.js'
import { calcBridgeAdjustedFireTarget, fireNumParts, fireTargetParts, grossFireNum, healthcareGrowthAt, inflationRate, nominalReturn, realRet } from '../fire.js'
import type { TraceNode, TraceSource } from './types.js'

export const MEDICARE: TraceSource = { kind: 'constant', name: 'MEDICARE_ELIGIBLE_AGE' }

type RateKey = 'returnAccum' | 'returnRetire' | 'inflation'
const FALLBACK: Record<RateKey, string> = { returnAccum: 'DEFAULT_RETURN_ACCUM', returnRetire: 'DEFAULT_RETURN_RETIRE', inflation: 'DEFAULT_INFLATION' }

// A blank rate falls back to a default (fire.ts rateOr); say so only when that happened.
function rateLeaf(I: CalcInputs, key: RateKey, label: string, value: number): TraceNode {
  const blank = !Number.isFinite(I[key])
  return {
    id: key, label, value, format: 'pct',
    source: blank ? { kind: 'fallback', key, fallback: FALLBACK[key] } : { kind: 'input', key },
    note: blank ? 'Blank, so the app default is used' : undefined,
  }
}

export function realReturnNode(I: CalcInputs, phase: 'accum' | 'retire'): TraceNode {
  const accum = phase === 'accum'
  return {
    id: accum ? 'rr' : 'rrRetire',
    label: accum ? 'Growth after inflation, while working' : 'Growth after inflation, once retired',
    value: realRet(I, phase), format: 'pct',
    formula: '(1 + {0}) ÷ (1 + {1}) − 1',
    compute: ([ret, inf]) => (1 + ret) / (1 + inf) - 1,
    children: [
      rateLeaf(I, accum ? 'returnAccum' : 'returnRetire', accum ? 'Return, accumulation' : 'Return, retirement', nominalReturn(I, phase)),
      rateLeaf(I, 'inflation', 'Inflation', inflationRate(I)),
    ],
  }
}

export interface TargetOpts {
  label: string
  /** Years from now to the row; omit for today's row, where healthcare has not grown. */
  idx?: TraceNode
  note?: string
}

/** One projection year's gross FIRE target as spending, healthcare and the withdrawal rate. */
export function targetNode(I: CalcInputs, proj: readonly ProjectionRow[], rowIndex: number, opts: TargetOpts): TraceNode {
  const row = proj[rowIndex]
  if (!row) {
    return {
      id: 'target', label: `${opts.label} (today)`, value: grossFireNum(I), format: 'dollar',
      note: 'There are no projected years, so today\'s FIRE target before Social Security is used',
    }
  }
  const name1 = I.p1Name || 'Person 1'
  const name2 = I.p2Name || 'Person 2'
  const p2on = I.p2Enabled !== 0
  const growth = opts.idx ? healthcareGrowthAt(I, rowIndex) : 1
  const parts = fireTargetParts(I, row.p1age, row.p2age, growth)

  const kids: TraceNode[] = [
    {
      id: 'hc1', label: `${name1}'s healthcare, ${parts.p1Medicare ? 'Medicare cost' : 'before Medicare'}`,
      value: parts.p1Base, format: 'dollar',
      source: { kind: 'input', key: parts.p1Medicare ? 'p1MedicareCost' : 'p1HCCost' },
      note: `${name1} is ${row.p1age} in that year`,
      dependsOn: ['p1BirthYear', 'p1RetireAge'],
    },
  ]
  if (p2on) {
    kids.push({
      id: 'hc2', label: `${name2}'s healthcare, ${parts.p2Medicare ? 'Medicare cost' : 'before Medicare'}`,
      value: parts.p2Base, format: 'dollar',
      source: { kind: 'input', key: parts.p2Medicare ? 'p2MedicareCost' : 'p2HCCost' },
      note: `${name2} is ${row.p2age} in that year`,
      dependsOn: ['p2BirthYear', 'p1BirthYear', 'p1RetireAge'],
    })
  }
  if (opts.idx) {
    kids.push({
      id: 'g', label: `Healthcare growth over ${rowIndex} year${rowIndex === 1 ? '' : 's'}`, value: growth, format: 'factor',
      formula: '(1 + {0}) ^ {1}',
      compute: ([excess, years]) => Math.pow(1 + excess, years),
      note: 'Healthcare grows faster than general inflation',
      children: [
        { id: 'excess', label: 'Healthcare inflation above general', value: I.healthcareInflationExcess || 0, format: 'pct', source: { kind: 'input', key: 'healthcareInflationExcess' } },
        opts.idx,
      ],
    })
  }
  const growing = !!opts.idx
  const people = p2on ? 2 : 1

  return {
    id: 'target', label: opts.label, value: row.fireTarget, format: 'dollar',
    formula: '({0} + {1}) ÷ {2}',
    compute: ([spend, hc, swr]) => (swr > 0 ? (spend + hc) / swr : 0),
    tolerance: 0.5,
    source: { kind: 'projection', rowIndex, rowAge: row.p1age, column: 'fireTarget' },
    note: opts.note ?? 'Read from the projection year; its parts are below. Shown rounded',
    children: [
      { id: 'spend', label: 'Spending in retirement', value: parts.spend, format: 'dollar', source: { kind: 'input', key: 'annualSpend' } },
      {
        id: 'hc', label: growing ? 'Healthcare, grown to that year' : 'Healthcare', value: parts.p1hc + parts.p2hc, format: 'dollar',
        formula: growing ? (p2on ? '({0} + {1}) × {2}' : '{0} × {1}') : (people === 2 ? '{0} + {1}' : '{0}'),
        compute: growing ? (v => (p2on ? (v[0] + v[1]) * v[2] : v[0] * v[1])) : (v => v.reduce((a, b) => a + b, 0)),
        alsoUses: [MEDICARE],
        dependsOn: ['p2Enabled'],
        children: kids,
      },
      { id: 'swr', label: 'Safe withdrawal rate', value: I.swr, format: 'pct', source: { kind: 'input', key: 'swr' } },
    ],
  }
}

/** Today's portfolio as each person's account balances. A balance of zero is not listed, but its
 *  key is still named so a driver on it is found. Today's row holds only these balances; the
 *  per-node recompute test fails if the engine ever adds list-valued accounts to it. */
export function portfolioNowNode(I: CalcInputs, proj: readonly ProjectionRow[]): TraceNode {
  const row = proj[0]
  const p2on = I.p2Enabled !== 0
  const person = (p: 'p1' | 'p2'): TraceNode => {
    const name = (p === 'p1' ? I.p1Name : I.p2Name) || (p === 'p1' ? 'Person 1' : 'Person 2')
    const total = p === 'p1' ? row.p1Total : row.p2Total
    const keys = ALL_ACCOUNT_KINDS.flatMap(k => { const key = balanceFieldKey(k, p); return key ? [{ k, key }] : [] })
    const listed = keys.filter(({ key }) => Number(I[key]) !== 0 && Number.isFinite(Number(I[key])))
    const kids: TraceNode[] = listed.map(({ k, key }) => ({
      id: `${p}_${k}`, label: ACCOUNT_KINDS[k].label, value: Number(I[key]) || 0, format: 'dollar', source: { kind: 'input', key },
    }))
    return {
      id: `${p}Accounts`, label: `${name}'s accounts`, value: total, format: 'dollar',
      formula: kids.map((_, i) => `{${i}}`).join(' + ') || undefined,
      compute: kids.length ? (v => v.reduce((a, b) => a + b, 0)) : undefined,
      tolerance: 0.01,
      source: kids.length ? undefined : { kind: 'derived', from: keys.map(x => x.key), note: 'No balances entered' },
      note: kids.length ? 'Accounts with a zero balance are not listed' : undefined,
      dependsOn: keys.map(x => x.key),
      children: kids.length ? kids : undefined,
    }
  }
  const people = p2on ? [person('p1'), person('p2')] : [person('p1')]
  return {
    id: 'portfolio', label: PORTFOLIO_TODAY, value: row.combined, format: 'dollar',
    formula: p2on ? '{0} + {1}' : '{0}',
    compute: v => v.reduce((a, b) => a + b, 0),
    tolerance: 0.01,
    dependsOn: ['p2Enabled'],
    children: people,
  }
}

/** The projection row a plan's retirement year reads: the first at or after the retirement age, else the last. */
export function retirementTargetNode(I: CalcInputs, proj: readonly ProjectionRow[]): TraceNode {
  const found = proj.findIndex(r => r.p1age >= I.p1RetireAge)
  const rowIndex = found < 0 ? proj.length - 1 : found
  const row = proj[rowIndex]
  if (!row) return targetNode(I, proj, 0, { label: `${FIRE_TARGET}, ${BEFORE_SS}` })
  const beyond = found < 0
  const retired = !beyond && row.p1age > I.p1RetireAge
  const idxFrom: (keyof CalcInputs)[] = ['p1RetireAge', 'p1BirthYear']
  if (beyond) idxFrom.push('p1LifeExp', 'p2LifeExp')
  const idxNote = beyond
    ? 'Retirement is after the last projected year, so the last year is used'
    : retired ? 'Already past retirement age, so today is used' : 'Years from now until the retirement year'
  return targetNode(I, proj, rowIndex, {
    label: `${FIRE_TARGET} at ${row.p1age}, ${BEFORE_SS}`,
    idx: { id: 'idx', label: 'Years until that year', value: rowIndex, format: 'years', source: { kind: 'derived', from: idxFrom, note: idxNote } },
  })
}

const SS_KEYS: (keyof CalcInputs)[] = ['p1SS', 'p2SS', 'p1SSAge', 'p2SSAge', 'p1BirthYear', 'p2BirthYear', 'p2Enabled']

/** The steady-state target: spending plus Medicare, less Social Security (and the tax on it), over the withdrawal rate. */
export function ssTargetNode(I: CalcInputs): TraceNode {
  const p = fireNumParts(I)
  const p2on = I.p2Enabled !== 0
  const name1 = I.p1Name || 'Person 1'
  const name2 = I.p2Name || 'Person 2'
  const medicareKids: TraceNode[] = [
    { id: 'm1', label: `${name1}'s Medicare cost`, value: p.p1Medicare, format: 'dollar', source: { kind: 'input', key: 'p1MedicareCost' } },
  ]
  if (p2on) medicareKids.push({ id: 'm2', label: `${name2}'s Medicare cost`, value: p.p2Medicare, format: 'dollar', source: { kind: 'input', key: 'p2MedicareCost' } })
  const covered = p.spend + p.p1Medicare + p.p2Medicare - p.ssIncome + p.ssTaxCost <= 0
  return {
    id: 'ssTarget', label: 'Target once Social Security and Medicare have started', value: p.target, format: 'dollar',
    formula: '({0} + {1} − {2} + {3}) ÷ {4}',
    compute: ([spend, medicare, ss, tax, swr]) => (swr > 0 ? Math.max(0, spend + medicare - ss + tax) / swr : 0),
    note: covered && p.target === 0 ? 'Social Security covers the whole need, so no portfolio is required' : 'Assumes you are already collecting full Social Security and on Medicare',
    children: [
      { id: 'spend', label: 'Spending in retirement', value: p.spend, format: 'dollar', source: { kind: 'input', key: 'annualSpend' } },
      {
        id: 'medicare', label: 'Medicare costs', value: p.p1Medicare + p.p2Medicare, format: 'dollar',
        formula: p2on ? '{0} + {1}' : '{0}', compute: v => v.reduce((a, b) => a + b, 0),
        dependsOn: ['p2Enabled'], children: medicareKids,
      },
      {
        id: 'ss', label: 'Social Security income', value: p.ssIncome, format: 'dollar',
        source: p.ssCut < 1
          ? { kind: 'derived', from: [...SS_KEYS, 'ssCutYear', 'ssCutPayablePct'], note: `Each benefit at the level it reaches once both of you have filed, including any spousal top-up, times the ${Math.round(p.ssCut * 1000) / 10}% still paid after the benefit cut` }
          : { kind: 'derived', from: SS_KEYS, note: 'Each benefit at the level it reaches once both of you have filed, including any spousal top-up' },
      },
      {
        id: 'ssTax', label: 'Tax on Social Security', value: p.ssTaxCost, format: 'dollar',
        source: { kind: 'derived', from: [], note: 'The taxable share of Social Security times your tax rate on it, which comes from your income and state, so its inputs are not listed here' },
        opaque: true,
      },
      { id: 'swr', label: 'Safe withdrawal rate', value: I.swr, format: 'pct', source: { kind: 'input', key: 'swr' } },
    ],
  }
}

/** The portfolio needed after Social Security: the steady-state target plus the present value of the extra cost of the years before Medicare and Social Security start. */
export function bridgeTargetNode(I: CalcInputs): TraceNode {
  const b = calcBridgeAdjustedFireTarget(I)
  const missing = !I.p1RetireAge ? 'p1RetireAge' : !(I.swr > 0) ? 'swr' : null
  if (missing) {
    return {
      id: 'bridge', label: `${FIRE_TARGET} ${AFTER_SS}`, value: b.target, format: 'dollar',
      source: { kind: 'input', key: missing }, note: `Needs a ${missing === 'swr' ? 'withdrawal rate' : 'retirement age'}, so the target is zero`,
    }
  }
  return {
    id: 'bridge', label: `${FIRE_TARGET} ${AFTER_SS}`, value: b.target, format: 'dollar',
    formula: '{0} + {1}', compute: v => v[0] + v[1], tolerance: 1,
    note: 'Shown rounded to the dollar',
    dependsOn: ['p1RetireAge', 'p1BirthYear'],
    children: [
      ssTargetNode(I),
      {
        id: 'premium', label: 'For the years before that', value: b.bridgePremium, format: 'dollar',
        source: { kind: 'derived', from: [], note: b.bridgeYears > 0 ? `Present value of the extra draws in the ${I.p1Age > I.p1RetireAge ? 'next' : 'first'} ${b.bridgeYears === 1 ? 'year' : `${b.bridgeYears} years`}${I.p1Age > I.p1RetireAge ? '' : ' of retirement'} (pre-Medicare healthcare, Social Security not yet started)` : 'Nothing extra: Social Security and Medicare have started by then' },
        opaque: true,
      },
    ],
  }
}

const HOME_KEYS: (keyof CalcInputs)[] = [
  'homeEnabled', 'homePurchasePrice', 'homeDownPct', 'homeMortgageRate', 'homeMortgageTerm', 'homePurchaseP1Age',
  'homeOwnedNow', 'homeValueToday', 'homeBalanceOwed',
  'homeAppreciation', 'homeKeepAtRetire', 'homeExtraMonthlyPayment', 'p1RetireAge', 'p1BirthYear',
]

/** Net worth today: invested accounts plus inherited IRAs and home equity, less vehicle loans and other debt (the Net worth tab's total). */
export function netWorthNode(I: CalcInputs, proj: readonly ProjectionRow[]): TraceNode {
  const row = proj[0]
  const home = hasHome(I)
  return {
    id: 'netWorth', label: 'Net worth today', value: calcNetWorth(row), format: 'dollar',
    formula: '{0} + {1} + {2} − {3} − {4}',
    compute: ([invested, inherited, equity, vehicles, debt]) => invested + inherited + equity - vehicles - debt,
    tolerance: 1,
    note: 'Mortgage debt is already taken out of home equity, so it is not subtracted again',
    children: [
      portfolioNowNode(I, proj),
      {
        id: 'inheritedIra', label: 'Inherited IRAs', value: (row.p1InheritedIraBalance || 0) + (row.p2InheritedIraBalance || 0), format: 'dollar',
        source: { kind: 'derived', from: ['p1InheritedIraEntries', 'p2InheritedIraEntries'], note: 'The balances you entered for inherited IRAs; their forced distributions are modeled as income, so they are not in the portfolio' },
      },
      {
        id: 'homeEquity', label: 'Home equity', value: row.homeEquity || 0, format: 'dollar',
        source: { kind: 'derived', from: HOME_KEYS, note: !home ? 'No home entered' : I.homeOwnedNow ? 'What the home is worth today, less the balance owed' : 'The home\'s value grown from the purchase price, less the mortgage still owed' },
      },
      {
        id: 'vehicleDebt', label: 'Vehicle loans', value: row.totalVehicleDebt || 0, format: 'dollar',
        source: { kind: 'derived', from: ['v1LoanBalance', 'v2LoanBalance'], note: 'The balances you entered for your vehicle loans' },
      },
      {
        id: 'debt', label: 'Other debt', value: row.totalDebt || 0, format: 'dollar',
        source: { kind: 'derived', from: ['p1DebtBalance', 'p2DebtBalance'], note: 'Credit cards and personal or student loans' },
        dependsOn: ['p2Enabled'],
      },
    ],
  }
}

type Person = 'p1' | 'p2'
const CONTRIB_KINDS: { part: keyof ContribParts; label: string; keys: (p: Person) => string[]; note: string }[] = [
  { part: 'k401', label: '401(k) deferral', keys: p => [`${p}ContribRate`], note: 'Salary times your contribution rate, capped at the IRS limit' },
  { part: 'k457b', label: '457(b) deferral', keys: p => [`${p}457bContribRate`], note: 'Salary times your contribution rate, capped at its own limit' },
  { part: 'hsa', label: 'HSA, deductible part', keys: p => [`${p}HSAEmployee`, `${p}HSAEmployer`], note: 'Capped at the IRS limit; an employer share is not counted as yours' },
  { part: 'tradIra', label: 'Traditional IRA, deductible part', keys: p => [`${p}TradIraContrib`, 'p1CoveredByWorkplacePlan', 'p2CoveredByWorkplacePlan'], note: 'Only the part you can deduct, which depends on whether you or your partner have a workplace plan' },
  { part: 'selfEmployed', label: 'Self-employed plans', keys: p => [`${p}NetSEEarnings`, `${p}Solo401kContribRate`, `${p}SEEmployerRate`, `${p}SimpleContrib`, `${p}SimpleMatchRate`, `${p}Solo401kBalance`, `${p}SepIraBalance`, `${p}SimpleIraBalance`], note: 'One plan: the SIMPLE deferral if you enter one, else a Solo 401(k) with a rate or balance, else a SEP-IRA balance, else a Solo 401(k)' },
  { part: 'roth', label: 'Roth contributions', keys: p => [`${p}RothContrib`], note: 'After-tax' },
  { part: 'megaBackdoor', label: 'Mega backdoor Roth', keys: p => [`${p}MegaBackdoorContrib`], note: 'Capped by the IRS combined limit' },
]
const ALL_CONTRIB_KEYS = (p: Person): (keyof CalcInputs)[] => [
  ...CONTRIB_KINDS.flatMap(k => k.keys(p)), `${p}Salary`, `${p}BreakStartAge`, `${p}BreakEndAge`, `${p}BreakIncome`, `${p}RetireAge`, `${p}BirthYear`,
] as (keyof CalcInputs)[]

/** Retirement savings rate today: contributions across both people, over household gross income. */
export function savingsRateNode(I: CalcInputs): TraceNode {
  const cf = calcCashFlow(I)
  const p2on = I.p2Enabled !== 0
  const name = (p: Person): string => (p === 'p1' ? I.p1Name : I.p2Name) || (p === 'p1' ? 'Person 1' : 'Person 2')
  const people: Person[] = p2on ? ['p1', 'p2'] : ['p1']

  const contribs = (p: Person): TraceNode => {
    const parts = p === 'p1' ? cf.p1Parts : cf.p2Parts
    const kids: TraceNode[] = CONTRIB_KINDS.filter(k => parts[k.part] !== 0).map(k => ({
      id: `${p}_${k.part}`, label: k.label, value: parts[k.part], format: 'dollar' as const,
      source: { kind: 'derived' as const, from: k.keys(p) as (keyof CalcInputs)[], note: k.note },
    }))
    return {
      id: `${p}Contribs`, label: `${name(p)}'s contributions`, value: kids.reduce((a, c) => a + c.value, 0), format: 'dollar',
      formula: kids.map((_, i) => `{${i}}`).join(' + ') || undefined,
      compute: kids.length ? (v => v.reduce((a, b) => a + b, 0)) : undefined,
      tolerance: 0.01,
      source: kids.length ? undefined : { kind: 'derived', from: [`${p}ContribRate`] as (keyof CalcInputs)[], note: 'No contributions entered' },
      note: kids.length ? 'Kinds with nothing contributed are not listed' : undefined,
      dependsOn: ALL_CONTRIB_KEYS(p),
      children: kids.length ? kids : undefined,
    }
  }
  const gross = (p: Person): TraceNode => ({
    id: `${p}Gross`, label: `${name(p)}'s gross income`, value: p === 'p1' ? cf.p1Gross : cf.p2Gross, format: 'dollar',
    source: { kind: 'derived', from: [`${p}Salary`, `${p}Bonus`, `${p}NetSEEarnings`] as (keyof CalcInputs)[], note: 'Salary plus bonus, RSU vesting and self-employment earnings' },
    dependsOn: [`${p}BreakStartAge`, `${p}BreakEndAge`, `${p}BreakIncome`, `${p}RetireAge`, `${p}BirthYear`] as (keyof CalcInputs)[],
  })

  return {
    id: 'savingsRate', label: 'Retirement savings rate', value: cf.householdGross > 0 ? cf.savingsRate : NaN, format: 'pct',
    formula: '{0} ÷ {1}',
    compute: ([c, g]) => (g > 0 ? c / g : NaN),
    tolerance: 1e-6,
    note: cf.householdGross > 0
      ? 'Retirement-account contributions over gross income. Saving into a regular taxable account is not counted'
      : 'There is no income entered, so there is no rate',
    children: [
      {
        id: 'contribs', label: 'Retirement contributions', value: cf.totalContribs, format: 'dollar',
        formula: p2on ? '{0} + {1}' : '{0}', compute: v => v.reduce((a, b) => a + b, 0), tolerance: 0.01,
        dependsOn: ['p2Enabled'], children: people.map(contribs),
      },
      {
        id: 'gross', label: 'Household gross income', value: cf.householdGross, format: 'dollar',
        formula: p2on ? '{0} + {1}' : '{0}', compute: v => v.reduce((a, b) => a + b, 0), tolerance: 0.01,
        dependsOn: ['p2Enabled'], children: people.map(gross),
      },
    ],
  }
}
