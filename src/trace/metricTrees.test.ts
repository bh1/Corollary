import { describe, it, expect, beforeAll, vi } from 'vitest'
import { BASE } from '../calc/__fixtures__/baseInputs'
import { calcBridgeAdjustedFireTarget, calcCashFlow, calcNetWorth, calcProjection, fireNum, fireTargetToday, realRet, retirementRow, steadyStateNetDraw, withDerivedTaxRates } from '../calc/engine'
import { computeDrivers } from '../calc/trace/drivers'
import { TRACE_METRICS, type TraceId } from '../calc/trace/metrics'
import { hasOpaque, traceKeys, type TraceNode } from '../calc/trace/types'
import { buildNudges } from './nudges'
import { describeKey } from './labels'
import { TRACES, sameValue } from './registry'
import type { FireInputs } from '../types/index'

// Every trace re-measures the same nudged plans, so share each projection within a scenario.
const projectionCache = vi.hoisted(() => new Map<string, unknown>())
vi.mock('../calc/projection', async importOriginal => {
  const actual = await importOriginal<typeof import('../calc/projection')>()
  return {
    ...actual,
    calcProjection: (...args: Parameters<typeof actual.calcProjection>) => {
      const key = JSON.stringify(args)
      if (!projectionCache.has(key)) projectionCache.set(key, actual.calcProjection(...args))
      return projectionCache.get(key) as ReturnType<typeof actual.calcProjection>
    },
  }
})

const IDS = Object.keys(TRACE_METRICS) as TraceId[]
// Numbers the whole projection builds, or that rest on the derived tax rate (the tax on Social Security): their inputs are not all tree leaves.
const OPAQUE: ReadonlySet<TraceId> = new Set(['p1PreTaxRet', 'p1RothRet', 'p1TaxableRet', 'p2PreTaxRet', 'p2RothRet', 'p2TaxableRet', 'p1DiesYear1Draw', 'p2DiesYear1Draw', 'portfolioAtRetirement', 'withdrawalRate', 'ssTarget', 'bridgeTarget', 'retFunded', 'retSurplus', 'netDrawPostSS', 'portfolioAt90', 'drawNow', 'portfolioAtEnd', 'rothTotalTax', 'rothEffectiveTax', 'rothAnnualConversion', 'acaMagi', 'acaFplPct', 'acaMaxContribPct', 'acaMaxContrib', 'acaBenchmark', 'acaSubsidy', 'acaNetPremium', 'acaBridgeTotal', 'p1SSAtOptimal', 'p2SSAtOptimal'])

// Opaque only while the income is the plan's own: a hand-entered ACA income leaves nothing built by the projection.
const MAYBE_OPAQUE: ReadonlySet<TraceId> = new Set(['acaFplPct'])

const ZERO_BALANCES: Partial<FireInputs> = Object.fromEntries(
  Object.keys(BASE).filter(k => /^p[12](Trad401k|Roth401k|TradIra|RothIra|Hsa|Taxable|Cash|457b|Solo401k|SepIra|SimpleIra)Balance$/.test(k)).map(k => [k, 0]),
)

const OWNED_HOME: Partial<FireInputs> = { homeEnabled: 1, homeOwnedNow: 1, homeValueToday: 560000, homeBalanceOwed: 253000, homeMonthlyPI: 1398, homeYearsLeft: 21, homePurchasePrice: 385000, homePropertyTaxPct: 0.01, homeInsuranceMaint: 4000, homeAppreciation: 0.01 }

const SCENARIOS: [string, Partial<FireInputs>][] = [
  ['the base plan', {}],
  ['healthcare growing above inflation', { healthcareInflationExcess: 0.02 }],
  ['a partner who is off', { p2Enabled: 0 }],
  ['retiring after 65', { p1RetireAge: 66 }],
  ['already retired', { p1RetireAge: 38 }],
  ['a blank retirement age', { p1RetireAge: 0 }],
  ['retirement past the last projected year', { p1RetireAge: 120 }],
  ['blank rates', { returnAccum: NaN, returnRetire: NaN, inflation: NaN }],
  ['a zero withdrawal rate', { swr: 0 }],
  ['no balances at all', ZERO_BALANCES],
  ['nothing saved and retired now', { ...ZERO_BALANCES, p1RetireAge: 38 }],
  ['a home, a vehicle loan and other debt', {
    homeEnabled: 1, homePurchasePrice: 450000, homeDownPct: 0.2, homeMortgageRate: 0.06, homeMortgageTerm: 30, homePurchaseP1Age: 32, homeAppreciation: 0.01, homeExtraMonthlyPayment: 200,
    v1LoanBalance: 14000, v1MonthlyPayment: 350, v1LoanRate: 0.06, p1DebtBalance: 6000, p1DebtMonthlyPayment: 200, p1DebtRate: 0.18, p2DebtBalance: 3000, p2DebtMonthlyPayment: 100, p2DebtRate: 0.12,
  }],
  ['a home with no extra payment, bought before retirement', {
    homeEnabled: 1, homePurchasePrice: 300000, homeDownPct: 0.1, homeMortgageRate: 0.065, homeMortgageTerm: 15, homePurchaseP1Age: 40, homeAppreciation: 0.02, homeKeepAtRetire: 1, homePropertyTaxPct: 0.01, homeInsuranceMaint: 4000,
  }],
  ['a home bought after retirement', { homeEnabled: 1, homePurchasePrice: 300000, homeDownPct: 0.2, homeMortgageRate: 0.06, homeMortgageTerm: 30, homePurchaseP1Age: 70, p1RetireAge: 60 }],
  ['a 0% loan with nothing down and no property tax', { homeEnabled: 1, homePurchasePrice: 360000, homeDownPct: 0, homeMortgageRate: 0, homeMortgageTerm: 30, homePropertyTaxPct: 0, homePurchaseP1Age: 42 }],
  ['a home owned now', { ...OWNED_HOME, homeInsurance: 1500 }],
  ['a home owned now, with extra principal and PMI', { ...OWNED_HOME, homeValueToday: 300000, homePurchasePrice: 0, homeExtraMonthlyPayment: 200, homePmiMonthly: 120, homeKeepAtRetire: 1 }],
  ['a home owned now whose payment does not fit the years left', { ...OWNED_HOME, homeMonthlyPI: 700 }],
  ['a home owned now with no payment entered', { ...OWNED_HOME, homeMonthlyPI: 0 }],
  ['a paid-off home', { ...OWNED_HOME, homeBalanceOwed: 0 }],
  ['a fixed Roth conversion ladder', { p1RetireAge: 55, p1RothConvertAmt: 40000, p1RothConvertOn: 1 as const, p1RothConvertStartAge: 55, p1RothConvertEndAge: 62 }],
  ['a fill-to-target Roth ladder', { p1RetireAge: 55, rothMode: 'fill' as const, rothConvertFillTarget: 150000, p1RothConvertOn: 1 as const, p1RothConvertStartAge: 55, p1RothConvertEndAge: 62 }],
  ['retiring early onto the marketplace', { p1RetireAge: 55, p2RetireAge: 55, benchmarkPremium: 14000, acaHouseholdSize: 2, healthcareInflationExcess: 0.02, acaStateExpanded: 1, p1RothConvertAmt: 20000, p1RothConvertOn: 1 as const, p1RothConvertStartAge: 55, p1RothConvertEndAge: 60, p1BridgeIncome: 12000 }],
  ['one partner on the marketplace, the other still working', { p1RetireAge: 55, p2RetireAge: 63, benchmarkPremium: 12000, acaIndexingIncomeGrowth: 0.02 }],
  ['a hand-entered ACA income', { p1RetireAge: 55, p2RetireAge: 55, benchmarkPremium: 14000, acaMAGI: 60000 }],
  ['ACA income above the cliff', { p1RetireAge: 55, p2RetireAge: 55, benchmarkPremium: 14000, acaMAGI: 400000 }],
  ['a survivor who claims early, with pensions', {
    p1RetireAge: 60, p1SS: 30000, p2SS: 18000, p1SSAge: 62, p2SSAge: 63, p1BirthYear: 1976, p2BirthYear: 1978, survivorSpendPct: 0.75,
    pensions: [{ person: 'p1', label: 'Union', monthlyAmount: 2000, startAge: 60, colaPct: 0.5, survivorContinuationPct: 0.5 }, { person: 'p2', label: 'School', monthlyAmount: 900, startAge: 62, colaPct: 0, survivorContinuationPct: 0 }],
  }],
  ['survivors claiming at full retirement age or later', { p1RetireAge: 58, p1SS: 36000, p2SS: 24000, p1SSAge: 67, p2SSAge: 70, p1BirthYear: 1974, p2BirthYear: 1977 }],
  ['Social Security claimed early and late, with life expectancies', { p1SS: 30000, p1SSAge: 62, p1LifeExp: 90, p2SS: 22000, p2SSAge: 70, p2LifeExp: 88, p1BirthYear: 1976, p2BirthYear: 1978, p2Enabled: 1 }],
  ['every kind of contribution', {
    p1ContribRate: 0.2, p1457bContribRate: 0.05, p1HSAEmployee: 3000, p1HSAEmployer: 500, p1TradIraContrib: 3000, p1RothContrib: 3000, p1NetSEEarnings: 30000, p1MegaBackdoorContrib: 8000,
    p2ContribRate: 0.1, p2RothContrib: 2000, p2TradIraContrib: 1000, p2HSAEmployee: 1000,
  }],
  ['an inherited IRA list', { p1InheritedIraEntries: [{ label: 'Parent IRA', balance: 80000, decedentDeathYear: 2022, sourceType: 'traditional', rule: '10-year', hadBegunRMDs: 1 }] }],
]

const plan = (over: Partial<FireInputs>) => withDerivedTaxRates({ ...BASE, ...over })
const flatten = (n: TraceNode): TraceNode[] => [n, ...(n.children ?? []).flatMap(flatten)]
const near = (a: number, b: number, tol: number) => (Number.isNaN(a) && Number.isNaN(b)) || Math.abs(a - b) <= tol

describe.each(SCENARIOS)('traces: %s', (_name, over) => {
  const I = plan(over)
  beforeAll(() => projectionCache.clear())
  describe.each(IDS)('%s', id => {
    const entry = TRACES[id]
    const root = entry.tree(I)
    const nodes = flatten(root)

    it('has the number the screens show at the root', () => {
      expect(sameValue(root.value, TRACE_METRICS[id].compute(I), entry.epsilon), `${root.value} vs ${entry.compute(I)}`).toBe(true)
    })

    it('computes every node from its children', () => {
      for (const n of nodes) {
        if (!n.compute) continue
        const got = n.compute((n.children ?? []).map(c => c.value))
        expect(near(got, n.value, n.tolerance ?? 1e-6 * Math.max(1, Math.abs(n.value))), `${n.id}: ${got} vs ${n.value}`).toBe(true)
      }
    })

    it('gives every node a unique id and every leaf a source', () => {
      const ids = nodes.map(n => n.id)
      expect(new Set(ids).size).toBe(ids.length)
      for (const n of nodes) if (!n.children) expect(n.source, n.id).toBeDefined()
    })

    it('names every input that moves it, unless the projection builds it', () => {
      const opaque = hasOpaque(root)
      // A target with no retirement age is a single zero leaf, so it holds nothing opaque.
      if (root.children && !MAYBE_OPAQUE.has(id)) expect(opaque).toBe(OPAQUE.has(id))
      if (opaque) return
      const drivers = computeDrivers(I, entry.compute, buildNudges(I), entry.epsilon).drivers
      const keys = traceKeys(root)
      for (const d of drivers) expect(keys.has(d.key), `${String(d.key)} moves ${id} but is not in its tree`).toBe(true)
    })

    it('points every input leaf at a place on the Inputs tab', () => {
      for (const k of traceKeys(root)) {
        if (['p1Age', 'p2Age', 'p1LifeExp', 'p2LifeExp'].includes(String(k))) continue
        expect(describeKey(I, String(k)), String(k)).not.toBeNull()
      }
    })
  })
})

describe('what each trace shows', () => {
  const find = (n: TraceNode, id: string) => flatten(n).find(x => x.id === id)!

  it('splits today\'s FIRE number into spending, healthcare and the withdrawal rate, with no growth', () => {
    const I = plan({})
    const root = TRACES.fireTarget.tree(I)
    expect(root.children!.map(c => c.id)).toEqual(['spend', 'hc', 'swr'])
    expect(find(root, 'hc').formula).toBe('{0} + {1}')
    expect(flatten(root).some(n => n.id === 'g')).toBe(false)
    expect(root.value).toBe(calcProjection(I)[0].fireTarget)
  })

  it('lists only nonzero balances but still names the zero ones', () => {
    const I = plan({ p1RetireAge: 60, p1RothIraBalance: 0 })
    const p1 = find(TRACES.portfolioNow.tree(I), 'p1Accounts')
    expect(p1.children!.some(c => c.id === 'p1_rothIra')).toBe(false)
    expect(p1.children!.every(c => c.value !== 0)).toBe(true)
    expect(traceKeys(p1).has('p1RothIraBalance')).toBe(true)
    expect(p1.children!.reduce((s, c) => s + c.value, 0)).toBe(p1.value)
  })

  it('leaves the partner out of the portfolio while they are off', () => {
    const root = TRACES.portfolioNow.tree(plan({ p2Enabled: 0 }))
    expect(root.children!.map(c => c.id)).toEqual(['p1Accounts'])
    expect(root.value).toBe(sumP1(plan({ p2Enabled: 0 })))
  })

  it('does not count an inherited IRA in today\'s portfolio, matching the engine', () => {
    const withList = plan({ p1InheritedIraEntries: SCENARIOS.find(s => s[0] === 'an inherited IRA list')![1].p1InheritedIraEntries })
    expect(TRACES.portfolioNow.tree(withList).value).toBe(TRACES.portfolioNow.tree(plan({})).value)
  })

  it('has no withdrawal rate when the portfolio at retirement is empty', () => {
    const root = TRACES.withdrawalRate.tree(plan({ ...ZERO_BALANCES, p1RetireAge: 38 }))
    expect(Number.isNaN(root.value)).toBe(true)
    expect(root.note).toMatch(/no rate/)
  })

  it('divides progress by the CoastFIRE # and treats a zero one as no progress', () => {
    const root = TRACES.coastProgress.tree(plan({}))
    expect(root.children!.map(c => c.id)).toEqual(['portfolio', 'coast'])
    expect(root.value).toBeCloseTo(root.children![0].value / root.children![1].value, 10)
  })

  it('builds real return for each phase from its own return', () => {
    const accum = TRACES.realReturn.tree(plan({}))
    const retire = TRACES.realReturnRetire.tree(plan({}))
    expect(accum.children![0].source).toEqual({ kind: 'input', key: 'returnAccum' })
    expect(retire.children![0].source).toEqual({ kind: 'input', key: 'returnRetire' })
    expect(accum.value).not.toBe(retire.value)
  })

  it('moves the funded % with the withdrawal rate (a higher rate lowers the target), spending and balances', () => {
    const I = plan({})
    const r = computeDrivers(I, TRACE_METRICS.fundedNow.compute, buildNudges(I), TRACE_METRICS.fundedNow.epsilon)
    const keys = r.drivers.map(d => String(d.key))
    expect(keys).toEqual(expect.arrayContaining(['swr', 'annualSpend', 'p1Trad401kBalance', 'p1CashBalance']))
    expect(r.drivers.find(d => d.key === 'swr')!.delta).toBeGreaterThan(0)
    expect(r.drivers.find(d => d.key === 'p1Trad401kBalance')!.delta).toBeGreaterThan(0)
  })
})

describe('what the net worth and savings rate traces show', () => {
  const find = (n: TraceNode, id: string) => flatten(n).find(x => x.id === id)!
  const HOME: Partial<FireInputs> = { homeEnabled: 1, homePurchasePrice: 450000, homeDownPct: 0.2, homeMortgageRate: 0.06, homeMortgageTerm: 30, homePurchaseP1Age: 32, homeAppreciation: 0.01 }

  it('adds invested accounts and home equity, less vehicle loans and other debt, as the Net worth tab does', () => {
    const I = plan({ ...HOME, v1LoanBalance: 14000, v1MonthlyPayment: 350, v1LoanRate: 0.06, p1DebtBalance: 6000, p1DebtMonthlyPayment: 200, p1DebtRate: 0.18 })
    const root = TRACES.netWorth.tree(I)
    const now = calcProjection(I)[0]
    expect(root.children!.map(c => c.id)).toEqual(['portfolio', 'inheritedIra', 'homeEquity', 'vehicleDebt', 'debt'])
    expect(root.value).toBe(calcNetWorth(now))
    expect(find(root, 'homeEquity').value).toBe(now.homeEquity)
    expect(find(root, 'homeEquity').value).toBeGreaterThan(0)
    expect(find(root, 'vehicleDebt').value).toBe(now.totalVehicleDebt)
    expect(find(root, 'debt').value).toBe(now.totalDebt)
  })

  it('has no home equity without a home', () => {
    const home = find(TRACES.netWorth.tree(plan({ homeEnabled: 0 })), 'homeEquity')
    expect(home.value).toBe(0)
    expect(home.source).toMatchObject({ kind: 'derived', note: 'No home entered' })
  })

  it('counts an inherited IRA balance, matching the engine and the Net worth tab', () => {
    const list = SCENARIOS.find(s => s[0] === 'an inherited IRA list')![1].p1InheritedIraEntries
    const I = plan({ p1InheritedIraEntries: list })
    const owned = calcProjection(I)[0].p1InheritedIraBalance
    expect(owned).toBeGreaterThan(0)
    expect(TRACES.netWorth.compute(I)).toBe(TRACES.netWorth.compute(plan({})) + owned)
    expect(find(TRACES.netWorth.tree(I), 'inheritedIra').value).toBe(owned)
  })

  it('divides retirement contributions by gross income, listing only the kinds contributed', () => {
    const I = plan({ p1457bContribRate: 0, p1HSAEmployee: 0, p1HSAEmployer: 0, p1TradIraContrib: 0, p1NetSEEarnings: 0, p1MegaBackdoorContrib: 0 })
    const root = TRACES.savingsRate.tree(I)
    const cf = calcCashFlow(I)
    expect(root.children!.map(c => c.id)).toEqual(['contribs', 'gross'])
    expect(root.value).toBe(cf.savingsRate)
    expect(find(root, 'contribs').value).toBe(cf.totalContribs)
    expect(find(root, 'gross').value).toBe(cf.householdGross)
    const p1 = find(root, 'p1Contribs')
    expect(p1.children!.map(c => c.id)).toContain('p1_k401')
    expect(p1.children!.some(c => c.value === 0)).toBe(false)
    expect(traceKeys(p1).has('p1457bContribRate')).toBe(true)
  })

  it('has no savings rate without income, as the Dashboard shows "—"', () => {
    const I = plan({ p1Salary: 0, p2Salary: 0 })
    const root = TRACES.savingsRate.tree(I)
    expect(Number.isNaN(root.value)).toBe(true)
    expect(Number.isNaN(TRACES.savingsRate.compute(I))).toBe(true)
    expect(root.note).toMatch(/no rate/)
  })
})

describe('what the funded and target traces show', () => {
  const find = (n: TraceNode, id: string) => flatten(n).find(x => x.id === id)!

  it('splits the SS-adjusted target into spending, Medicare, Social Security and its tax, over the withdrawal rate', () => {
    const I = plan({})
    const root = TRACES.ssTarget.tree(I)
    expect(root.children!.map(c => c.id)).toEqual(['spend', 'medicare', 'ss', 'ssTax', 'swr'])
    expect(find(root, 'medicare').children!.map(c => c.id)).toEqual(['m1', 'm2'])
    expect(root.value).toBe(fireNum(I))
    expect(find(root, 'ssTax').opaque).toBe(true)
  })

  it('leaves the partner\'s Medicare cost out while they are off', () => {
    const root = TRACES.ssTarget.tree(plan({ p2Enabled: 0 }))
    expect(find(root, 'medicare').children!.map(c => c.id)).toEqual(['m1'])
    expect(find(root, 'medicare').formula).toBe('{0}')
  })

  it('says so when Social Security covers the whole need', () => {
    const root = TRACES.ssTarget.tree(plan({ p1SS: 1_000_000 }))
    expect(root.value).toBe(0)
    expect(root.note).toMatch(/covers the whole need/)
  })

  it('adds the bridge premium to the SS-adjusted target, and is zero without a retirement age', () => {
    const I = plan({})
    const root = TRACES.bridgeTarget.tree(I)
    expect(root.children!.map(c => c.id)).toEqual(['ssTarget', 'premium'])
    expect(root.value).toBe(calcBridgeAdjustedFireTarget(I).target)
    expect(Math.abs(root.children![0].value + root.children![1].value - root.value)).toBeLessThanOrEqual(1)

    const blank = TRACES.bridgeTarget.tree(plan({ p1RetireAge: 0 }))
    expect(blank.value).toBe(0)
    expect(blank.children).toBeUndefined()
    expect(blank.source).toEqual({ kind: 'input', key: 'p1RetireAge' })
  })

  it('divides each portfolio by its target, with the retirement ones using the retirement-year portfolio', () => {
    const I = plan({})
    for (const [id, kids] of [
      ['fundedNow', ['portfolio', 'target']],
      ['retFunded', ['atRetirement', 'target']],
    ] as const) {
      const root = TRACES[id].tree(I)
      expect(root.children!.map(c => c.id), id).toEqual(kids)
      expect(root.value, id).toBeCloseTo(root.children![0].value / root.children![1].value, 3)
    }
  })

  it('leaves Social Security out of every funded figure and gap', () => {
    const before = plan({}), after = plan({ p1SS: 60_000, p2SS: 40_000, p1SSAge: 62, p2SSAge: 62 })
    for (const id of ['fireTarget', 'retTargetGross', 'fundedNow', 'surplusNow', 'retFunded', 'retSurplus', 'leanTarget', 'fatFunded', 'conservativeSurplus'] as const) {
      expect(TRACES[id].compute(after), id).toBe(TRACES[id].compute(before))
    }
    expect(TRACES.bridgeTarget.compute(after)).toBeLessThan(TRACES.bridgeTarget.compute(before))
  })
})

function sumP1(I: FireInputs): number {
  return calcProjection(I)[0].p1Total
}

describe('surplus and gap traces', () => {
  const find = (n: TraceNode, id: string) => flatten(n).find(x => x.id === id)!

  it('is the portfolio less the target, signed so a deficit is negative', () => {
    const I = plan({ p1Trad401kBalance: 1000, p1RetireAge: 60 })
    const root = TRACES.surplusNow.tree(I)
    const now = calcProjection(I)[0]
    expect(root.value).toBe(now.combined - now.fireTarget)
    expect(root.value).toBeLessThan(0)
    expect(root.children!.map(c => c.id)).toEqual(['portfolio', 'target'])
    expect(TRACES.surplusNow.tree(plan({ p1Trad401kBalance: 1e9 })).value).toBeGreaterThan(0)
  })

  it('measures progress to the CoastFIRE # as a difference of its own two parts', () => {
    const I = plan({})
    const root = TRACES.coastSurplus.tree(I)
    expect(root.children!.map(c => c.id)).toEqual(['portfolio', 'coast'])
    expect(root.value).toBe(TRACE_METRICS.coastSurplus.compute(I))
  })

  it('reads the retirement-year gross target from the projection row', () => {
    const I = plan({})
    const root = TRACES.retTargetGross.tree(I)
    expect(root.value).toBe(retirementRow(calcProjection(I), I.p1RetireAge).fireTarget)
    expect(find(root, 'spend').value).toBe(I.annualSpend)
  })

  it('compares the retirement-year portfolio with that year\'s own target', () => {
    const I = plan({})
    const row = retirementRow(calcProjection(I), I.p1RetireAge)
    const gap = TRACES.retSurplus.tree(I)
    expect(gap.value).toBeCloseTo(row.combined - row.fireTarget, 6)
    expect(gap.children!.map(c => c.id)).toEqual(['atRetirement', 'target'])
  })
})

describe('summary traces', () => {
  const find = (n: TraceNode, id: string) => flatten(n).find(x => x.id === id)!

  it('reads the net draw from the projection year everyone has claimed Social Security', () => {
    const I = plan({})
    const root = TRACES.netDrawPostSS.tree(I)
    expect(root.opaque).toBe(true)
    expect(root.source).toMatchObject({ kind: 'projection', column: 'netDraw' })
    expect(root.value).toBe(steadyStateNetDraw(calcProjection(I), I))
    expect(root.note).toMatch(/both have claimed/)
  })

  it('has no draw to read when nobody is retired in any projected year', () => {
    const root = TRACES.netDrawPostSS.tree(plan({ p1RetireAge: 200, p2RetireAge: 200, p1LifeExp: 70 }))
    expect(root.value).toBe(0)
  })

  it('adds spending and each person\'s healthcare, switching to the Medicare cost at 65', () => {
    const young = TRACES.grossDraw.tree(plan({ p1RetireAge: 60, p2RetireAge: 60 }))
    expect(young.children!.map(c => c.id)).toEqual(['spend', 'p1hc', 'p2hc'])
    expect(find(young, 'p1hc').source).toEqual({ kind: 'input', key: 'p1HCCost' })
    const old = TRACES.grossDraw.tree(plan({ p1RetireAge: 66, p2RetireAge: 66 }))
    expect(find(old, 'p1hc').source).toEqual({ kind: 'input', key: 'p1MedicareCost' })
    expect(TRACES.grossDraw.tree(plan({ p2Enabled: 0 })).children!.map(c => c.id)).toEqual(['spend', 'p1hc'])
  })

  it('shows the need before Social Security from the pre-Medicare estimates, whatever the retirement age', () => {
    const root = TRACES.annualNeed.tree(plan({ p1RetireAge: 70 }))
    expect(find(root, 'hc1').source).toEqual({ kind: 'input', key: 'p1HCCost' })
    expect(root.value).toBe(plan({ p1RetireAge: 70 }).annualSpend + (plan({}).p1HCCost || 0) + (plan({}).p2HCCost || 0))
  })

  it('reads the portfolio at 90 per person from the projection, or its last year when it ends sooner', () => {
    const I = plan({})
    const root = TRACES.portfolioAt90.tree(I)
    expect(root.children!.every(c => c.opaque)).toBe(true)
    expect(root.note).toMatch(/is 90|last year/)
    expect(root.value).toBe(TRACE_METRICS.portfolioAt90.compute(I))
  })

  it('reads this year\'s draw and what is left at the end from the first and last projection rows', () => {
    const I = plan({ p1RetireAge: 40, p2RetireAge: 38 })
    const proj = calcProjection(I)
    const draw = TRACES.drawNow.tree(I)
    expect(draw.opaque).toBe(true)
    expect(draw.value).toBe(proj[0].netDraw)
    expect(draw.value).toBeGreaterThan(0)
    const end = TRACES.portfolioAtEnd.tree(I)
    expect(end.value).toBe(proj[proj.length - 1].combined)
    expect(end.note).toContain(String(proj[proj.length - 1].year))
    expect(end.children!.map(c => c.id)).toEqual(['p1AtEnd', 'p2AtEnd'])
  })

  it('divides cash by a month of spending and has no figure with no spending', () => {
    const I = plan({ currentAnnualSpend: 120000, annualSpend: 70000, p1CashBalance: 30000, p2CashBalance: 30000, p2Enabled: 1 })
    const root = TRACES.emergencyMonths.tree(I)
    expect(root.value).toBeCloseTo(6, 10)
    expect(root.children!.map(c => c.id)).toEqual(['cash', 'monthly'])
    const none = TRACES.emergencyMonths.tree(plan({ annualSpend: 0, currentAnnualSpend: 0 }))
    expect(Number.isNaN(none.value)).toBe(true)
    expect(none.note).toMatch(/no spending/)
  })

  it('buckets the six pre-tax kinds, lists only nonzero balances and names the zero ones', () => {
    const I = plan({ p1Trad401kBalance: 100000, p1TradIraBalance: 0, p1457bBalance: 5000 })
    const root = TRACES.p1PreTaxNow.tree(I)
    expect(root.children!.map(c => c.id)).toContain('p1_trad401k')
    expect(root.children!.some(c => c.id === 'p1_tradIra')).toBe(false)
    expect(traceKeys(root).has('p1TradIraBalance')).toBe(true)
    expect(root.value).toBeCloseTo(root.children!.reduce((a, c) => a + c.value, 0), 1)
  })

  it('shows a turned-off partner\'s account groups as empty', () => {
    const root = TRACES.p2RothNow.tree(plan({ p2Enabled: 0 }))
    expect(root.value).toBe(0)
    expect(root.source).toMatchObject({ kind: 'derived', note: 'The partner is turned off' })
  })
})

describe('tax and survivor traces', () => {
  const find = (n: TraceNode, id: string) => flatten(n).find(x => x.id === id)!

  it('takes the full Social Security benefits off spending plus Medicare, and floors the draw at zero', () => {
    const I = plan({ annualSpend: 100000, p1MedicareCost: 5500, p2MedicareCost: 5500, p1SS: 30000, p2SS: 20000, p2Enabled: 1 })
    const root = TRACES.taxNet.tree(I)
    expect(root.value).toBe(61000)
    expect(root.children!.map(c => c.id)).toEqual(['spend', 'mc1', 'mc2', 'ss1', 'ss2'])
    expect(TRACES.taxNet.tree(plan({ annualSpend: 1000, p1SS: 50000 })).value).toBe(0)
    expect(TRACES.taxNet.tree(plan({ p2Enabled: 0 })).children!.map(c => c.id)).toEqual(['spend', 'mc1', 'ss1'])
  })

  it('takes the Social Security benefit cut off the net draw benefits and names the cut inputs on them', () => {
    const I = plan({ annualSpend: 100000, p1MedicareCost: 5500, p2MedicareCost: 5500, p1SS: 30000, p2SS: 20000, p2Enabled: 1, ssCutYear: 2060, ssCutPayablePct: 0.5 })
    const root = TRACES.taxNet.tree(I)
    expect(root.value).toBe(86000)
    expect(find(root, 'ss1').value).toBe(15000)
    expect(find(root, 'ss1').source).toMatchObject({ kind: 'derived', from: ['p1SS', 'ssCutYear', 'ssCutPayablePct'] })
    expect(find(root, 'ss2').value).toBe(10000)
  })

  it('takes a share of the couple\'s spend, and says when the blank share fell back to the default', () => {
    const set = TRACES.survivorSpend.tree(plan({ annualSpend: 100000, survivorSpendPct: 0.8 }))
    expect(set.value).toBe(80000)
    expect(find(set, 'pct').source).toEqual({ kind: 'input', key: 'survivorSpendPct' })
    const blank = TRACES.survivorSpend.tree(plan({ annualSpend: 100000, survivorSpendPct: 0 }))
    expect(blank.value).toBe(70000)
    expect(find(blank, 'pct').source?.kind).toBe('fallback')
    expect(find(blank, 'pct').note).toMatch(/Blank/)
  })
})

describe('home traces', () => {
  const find = (n: TraceNode, id: string) => flatten(n).find(x => x.id === id)!
  const HOME = { homeEnabled: 1, homePurchasePrice: 400000, homeDownPct: 0.2, homeMortgageRate: 0.06, homeMortgageTerm: 30, homePurchaseP1Age: 38, homeAppreciation: 0.01, homePropertyTaxPct: 0.01, homeInsuranceMaint: 3000 } as const

  it('works the monthly payment out from the amount borrowed, the rate and the term', () => {
    const root = TRACES.homeMonthlyPI.tree(plan({ ...HOME, homeExtraMonthlyPayment: 0 }))
    expect(root.id).toBe('pi')
    expect(find(root, 'principal').value).toBe(320000)
    expect(root.value).toBe(1919)
    expect(root.children!.map(c => c.id)).toEqual(['principal', 'rate', 'term'])
  })

  it('adds the extra principal on top of the payment', () => {
    const root = TRACES.homeMonthlyPI.tree(plan({ ...HOME, homeExtraMonthlyPayment: 250 }))
    expect(root.children!.map(c => c.id)).toEqual(['base', 'extra'])
    expect(root.value).toBe(1919 + 250)
  })

  it('shows a down payment, term and tax rate as defaults only when they fell back', () => {
    const missing = TRACES.homeAnnualCarry.tree(plan({ ...HOME, homeDownPct: undefined, homeMortgageTerm: 0, homePropertyTaxPct: undefined } as unknown as Partial<FireInputs>))
    expect(find(missing, 'downPct').source?.kind).toBe('fallback')
    expect(find(missing, 'term').source?.kind).toBe('fallback')
    expect(find(missing, 'taxPct').source?.kind).toBe('fallback')
    const zero = TRACES.homeAnnualCarry.tree(plan({ ...HOME, homeDownPct: 0, homePropertyTaxPct: 0 }))
    expect(find(zero, 'downPct').source?.kind).toBe('input')
    expect(find(zero, 'downPct').value).toBe(0)
    expect(find(zero, 'taxPct').source?.kind).toBe('input')
    expect(find(zero, 'tax').value).toBe(0)
    const set = TRACES.homeAnnualCarry.tree(plan(HOME))
    expect(find(set, 'downPct').source?.kind).toBe('input')
    expect(find(set, 'taxPct').value).toBe(0.01)
  })

  it('builds the mortgage payment from P&I, tax and insurance, and adds maintenance to hold the home', () => {
    const I = plan({ ...HOME, homeExtraMonthlyPayment: 0, homeInsurance: 1200 })
    const payment = TRACES.homeMonthlyPayment.tree(I)
    expect(payment.children!.map(c => c.id)).toEqual(['pi', 'tax', 'insurance'])
    expect(payment.value).toBeCloseTo(1919 + (4000 + 1200) / 12, 6)
    const hold = TRACES.homeMonthlyHold.tree(I)
    expect(find(hold, 'maintenance').value).toBe(1800)
    expect(hold.value).toBeCloseTo(payment.value + 150, 6)
    const over = TRACES.homeMonthlyHold.tree(plan({ ...HOME, homeInsurance: 9000 }))
    expect(find(over, 'insurance').source?.kind).toBe('derived')
  })

  it('adds PMI to the payment and the annual carry only while it is owed', () => {
    const I = plan({ ...HOME, p1Age: 38, homeDownPct: 0.1, homeExtraMonthlyPayment: 0, homePmiPct: 0.006 })
    const payment = TRACES.homeMonthlyPayment.tree(I)
    expect(payment.children!.map(c => c.id)).toEqual(['pi', 'tax', 'insurance', 'pmi'])
    expect(find(payment, 'pmi').value).toBe(180)
    expect(TRACES.homeAnnualCarry.tree(I).children!.map(c => c.id)).toEqual(['pi', 'tax', 'ins', 'pmi'])
    expect(flatten(TRACES.homeMonthlyPayment.tree({ ...I, homeDownPct: 0.2 })).some(n => n.id === 'pmi')).toBe(false)
  })

  it('totals a year of payments, property tax and insurance and upkeep', () => {
    const I = plan({ ...HOME, homeExtraMonthlyPayment: 0 })
    const root = TRACES.homeAnnualCarry.tree(I)
    expect(root.children!.map(c => c.id)).toEqual(['pi', 'tax', 'ins'])
    expect(root.value).toBe(1919 * 12 + 4000 + 3000)
  })

  it('takes interest as the payments less the amount borrowed, or runs the months when extra principal is paid', () => {
    const std = TRACES.homeTotalInterest.tree(plan({ ...HOME, homeExtraMonthlyPayment: 0 }))
    expect(std.children!.map(c => c.id)).toEqual(['pmt', 'years', 'principal'])
    const extra = TRACES.homeTotalInterest.tree(plan({ ...HOME, homeExtraMonthlyPayment: 500 }))
    expect(extra.children).toBeUndefined()
    expect(extra.value).toBeLessThan(std.value)
  })

  it('values the home less the loan still owed in the retirement year, keeping the house even if it is sold then', () => {
    const I = plan({ ...HOME, p1RetireAge: 60, homeKeepAtRetire: 0 })
    const root = TRACES.homeEquityRetire.tree(I)
    expect(root.children!.map(c => c.id)).toEqual(['value', 'owed'])
    expect(root.value).toBeGreaterThan(0)
    expect(root.value).toBe(TRACE_METRICS.homeEquityRetire.compute(I))
    expect(find(root, 'yrs').value).toBe(60 - 38)
  })

  it('starts a home owned now from its value today and the payment as entered', () => {
    const I = plan({ ...OWNED_HOME, homeExtraMonthlyPayment: 0 })
    const pi = TRACES.homeMonthlyPI.tree(I)
    expect(pi).toMatchObject({ value: 1398, source: { kind: 'input', key: 'homeMonthlyPI' } })
    expect(find(TRACES.homeAnnualCarry.tree(I), 'taxPrice')).toMatchObject({ value: 560000, label: 'Home value today' })
    expect(find(TRACES.homeEquityRetire.tree(I), 'price').value).toBe(560000)
    expect(find(TRACES.netWorth.tree(I), 'homeEquity')).toMatchObject({ value: 307000, source: { note: 'What the home is worth today, less the balance owed' } })
  })

  it('has no equity before the home is bought, or with no home entered', () => {
    const later = TRACES.homeEquityRetire.tree(plan({ ...HOME, homePurchaseP1Age: 70, p1RetireAge: 60 }))
    expect(later.value).toBe(0)
    expect(later.source).toMatchObject({ kind: 'derived', note: 'The home is bought after the retirement year' })
    const none = TRACES.homeEquityRetire.tree(plan({ homeEnabled: 0 }))
    expect(none.source).toMatchObject({ kind: 'derived', note: 'No home is entered' })
  })
})

describe('Roth ladder traces', () => {
  const find = (n: TraceNode, id: string) => flatten(n).find(x => x.id === id)
  const FIXED = { p1RetireAge: 55, p1RothConvertAmt: 40000, p1RothConvertOn: 1 as const, p1RothConvertStartAge: 55, p1RothConvertEndAge: 62 } as const

  it('shows a fixed ladder\'s annual conversion as the amount you set', () => {
    const root = TRACES.rothAnnualConversion.tree(plan(FIXED))
    expect(root.source).toMatchObject({ kind: 'derived', from: ['p1RothConvertAmt', 'p2RothConvertAmt'] })
    expect(root.value).toBe(40000)
  })

  it('averages the converting years in fill-to-target mode', () => {
    const I = plan({ ...FIXED, p1RothConvertAmt: 0, rothMode: 'fill' as const, rothConvertFillTarget: 150000 })
    const root = TRACES.rothAnnualConversion.tree(I)
    expect(root.children!.map(c => c.id)).toEqual(['totalConv', 'convYears'])
    expect(root.value).toBeCloseTo(find(root, 'totalConv')!.value / find(root, 'convYears')!.value, 6)
  })

  it('adds each converting year\'s federal and state tax, rounded to the dollar', () => {
    const I = plan(FIXED)
    const root = TRACES.rothTotalTax.tree(I)
    expect(root.children!.length).toBeGreaterThan(0)
    expect(root.children!.every(c => c.opaque && c.source?.kind === 'projection')).toBe(true)
    expect(root.value).toBe(Math.round(root.children!.reduce((a, c) => a + c.value, 0)))
  })

  it('divides the tax by the amount converted, and has no rate when nothing converts', () => {
    const root = TRACES.rothEffectiveTax.tree(plan(FIXED))
    expect(root.children!.map(c => c.id)).toEqual(['totalTax', 'totalConv'])
    expect(root.value).toBeGreaterThan(0)
    const none = TRACES.rothEffectiveTax.tree(plan({ p1RothConvertAmt: 0, rothConvertFillTarget: 0 }))
    expect(none.value).toBe(0)
    expect(none.note).toMatch(/no rate/)
    expect(find(none, 'totalTax')!.source).toMatchObject({ kind: 'derived' })
  })
})

describe('ACA traces', () => {
  const find = (n: TraceNode, id: string) => flatten(n).find(x => x.id === id)
  const EARLY = { p1RetireAge: 55, p2RetireAge: 55, benchmarkPremium: 14000, acaHouseholdSize: 2 } as const

  it('works the poverty level out from the base, the household size and the per-person amount', () => {
    const I = plan({ acaHouseholdSize: 3, acaFPLBase: 15650, acaFPLPerPerson: 5500 })
    const root = TRACES.acaFpl.tree(I)
    expect(root.value).toBe(15650 + 2 * 5500)
    expect(root.children!.map(c => c.id)).toEqual(['fplBase', 'size', 'fplPer'])
    expect(TRACES.acaFpl.tree(plan({ acaHouseholdSize: 0, acaFPLBase: 0, acaFPLPerPerson: 0 })).children!.map(c => c.source?.kind)).toEqual(['constant', 'fallback', 'constant'])
  })

  it('lists the parts of the first marketplace year\'s income that are not zero', () => {
    const root = TRACES.acaMagi.tree(plan({ ...EARLY, p1RothConvertAmt: 20000, p1RothConvertOn: 1 as const, p1RothConvertStartAge: 55, p1RothConvertEndAge: 60, p1BridgeIncome: 12000 }))
    expect(root.opaque ?? root.children!.every(c => c.opaque)).toBeTruthy()
    expect(root.children!.map(c => c.id.replace(/^magi_/, ''))).toEqual(expect.arrayContaining(['wages', 'roth']))
    expect(root.children!.every(c => c.value > 0)).toBe(true)
  })

  it('takes a hand-entered income as it is, with nothing built by the projection', () => {
    const root = TRACES.acaMagi.tree(plan({ ...EARLY, acaMAGI: 60000 }))
    expect(root.source).toEqual({ kind: 'input', key: 'acaMAGI' })
    expect(root.value).toBe(60000)
    expect(hasOpaque(TRACES.acaFplPct.tree(plan({ ...EARLY, acaMAGI: 60000 })))).toBe(false)
  })

  it('divides income by the poverty level and names the table\'s band for the required contribution', () => {
    const I = plan({ ...EARLY, acaMAGI: 60000 })
    const pct = TRACES.acaFplPct.tree(I)
    expect(pct.children!.map(c => c.id)).toEqual(['f_magi', 'f_fpl'])
    const cap = TRACES.acaMaxContribPct.tree(I)
    expect(cap.note).toMatch(/%/)
    expect(cap.children!.map(c => c.id)).toEqual(['c_fplPct', 'c_capIndex'])
  })

  it('takes the contribution off the benchmark for the subsidy, and shows none outside 100–400%', () => {
    const inBand = TRACES.acaSubsidy.tree(plan({ ...EARLY, acaMAGI: 60000 }))
    expect(inBand.children!.map(c => c.id)).toEqual(['s_bench', 's_maxOop'])
    expect(inBand.value).toBeGreaterThan(0)
    const over = TRACES.acaSubsidy.tree(plan({ ...EARLY, acaMAGI: 400000 }))
    expect(Number.isNaN(over.value)).toBe(true)
    expect(over.source).toMatchObject({ kind: 'derived' })
  })

  it('owes the full benchmark when no subsidy applies, and otherwise the benchmark less the subsidy', () => {
    const over = TRACES.acaNetPremium.tree(plan({ ...EARLY, acaMAGI: 400000 }))
    expect(over.children!.map(c => c.id)).toEqual(['n_bench'])
    expect(over.note).toMatch(/full benchmark/)
    const inBand = TRACES.acaNetPremium.tree(plan({ ...EARLY, acaMAGI: 60000 }))
    expect(inBand.children!.map(c => c.id)).toEqual(['n_bench', 'subsidy'])
    expect(inBand.value).toBeLessThan(inBand.children![0].value)
  })

  it('scales the benchmark to who is enrolled and grows it with premiums', () => {
    const I = plan({ p1RetireAge: 55, p2RetireAge: 63, benchmarkPremium: 12000, healthcareInflationExcess: 0.02 })
    const root = TRACES.acaBenchmark.tree(I)
    expect(root.children!.map(c => c.id)).toEqual(['benchIn', 'share', 'growth'])
    expect(find(root, 'share')!.value).toBeLessThan(1)
    expect(find(root, 'growth')!.value).toBeGreaterThan(1)
  })

  it('adds each person\'s marketplace healthcare over their ACA years', () => {
    const root = TRACES.acaBridgeTotal.tree(plan({ ...EARLY }))
    expect(root.children!.map(c => c.id)).toEqual(['p1Bridge', 'p2Bridge'])
    expect(root.children!.every(c => c.opaque)).toBe(true)
    expect(TRACES.acaBridgeTotal.tree(plan({ ...EARLY, p2Enabled: 0 })).children!.map(c => c.id)).toEqual(['p1Bridge'])
  })
})

describe('survivor traces', () => {
  const find = (n: TraceNode, id: string) => flatten(n).find(x => x.id === id)
  const COUPLE = { p1RetireAge: 60, p1BirthYear: 1976, p2BirthYear: 1978, p2Enabled: 1 } as const

  it('shows the larger of the two benefits as the up-to figure', () => {
    const root = TRACES.survivorSSMax.tree(plan({ p1SS: 30000, p2SS: 18000 }))
    expect(root.value).toBe(30000)
    expect(root.children!.map(c => c.id)).toEqual(['p1ss', 'p2ss'])
  })

  it('tops up the survivor\'s own benefit with the deceased\'s, reduced for starting it before full retirement age', () => {
    // P1 dies at retirement (60) before claiming, so the base is the PIA, 40,000. P2, widowed at 59 with
    // life to 80 and her own 12,000 from 62, does best starting at 65: 36,742.86 × 16 + 12,000 × 3 = 623,886,
    // against 623,571 from 66 and 620,943 from 64.
    const I = plan({ ...COUPLE, p1SS: 40000, p2SS: 12000, p1SSAge: 67, p2SSAge: 62, p2LifeExp: 80 })
    const root = TRACES.p1DiesSurvivorSS.tree(I)
    expect(root.formula).toBe('max({0}, {1} × {2})')
    expect(root.children!.map(c => c.id)).toEqual(['own', 'base', 'factor'])
    expect(find(root, 'base')!.value).toBeCloseTo(40000, 6)
    const f = find(root, 'factor')!
    expect(f.value).toBeCloseTo(0.715 + 5 / 7 * 0.285, 9)
    expect(f.children!.map(c => c.id)).toEqual(['start', 'fra'])
    expect(find(root, 'start')!.value).toBe(65)
    expect(root.value).toBeCloseTo(40000 * f.value, 6)
  })

  it('applies no reduction when the best start is full retirement age, and the lowest rate when it is 60', () => {
    const late = TRACES.p1DiesSurvivorSS.tree(plan({ ...COUPLE, p1SS: 40000, p2SS: 12000, p1SSAge: 67, p2SSAge: 70 }))
    expect(find(late, 'factor')!.value).toBe(1)
    const lowest = TRACES.p1DiesSurvivorSS.tree(plan({ ...COUPLE, p1SS: 40000, p2SS: 12000, p1SSAge: 67, p2SSAge: 60, p2LifeExp: 66 }))
    expect(find(lowest, 'factor')!.value).toBe(0.715)
    expect(find(lowest, 'factor')!.alsoUses).toEqual([{ kind: 'constant', name: 'SURVIVOR_BENEFIT_MIN_FACTOR' }])
  })

  it('starts from the PIA and caps at the widow(er) limit when the deceased claimed early', () => {
    const root = TRACES.p1DiesSurvivorSS.tree(plan({ ...COUPLE, p1RetireAge: 63, p1SS: 30000, p2SS: 10000, p1SSAge: 62, p2SSAge: 67 }))
    expect(root.formula).toBe('max({0}, min({1} × {2}, {3}))')
    expect(root.children!.map(c => c.id)).toEqual(['own', 'pia', 'factor', 'limit'])
    expect(find(root, 'ribShare')!.source).toEqual({ kind: 'constant', name: 'RIB_LIM_PIA_SHARE' })
  })

  it('uses the deceased\'s own benefit when they had claimed at or after full retirement age', () => {
    const root = TRACES.p1DiesSurvivorSS.tree(plan({ ...COUPLE, p1RetireAge: 68, p1SS: 40000, p2SS: 10000, p1SSAge: 67, p2SSAge: 67 }))
    expect(root.children!.map(c => c.id)).toEqual(['own', 'dec', 'factor'])
    expect(root.value).toBe(40000)
  })

  it('draws spending, healthcare, IRMAA and single-filer tax less the survivor\'s benefit and pensions in the first year after retirement', () => {
    const I = plan({ ...COUPLE, annualSpend: 100000, survivorSpendPct: 0.7, p1SS: 36000, p2SS: 12000, p1SSAge: 67, p2SSAge: 67 })
    const root = TRACES.p2DiesYear1Draw.tree(I)
    expect(root.children!.map(c => c.id.replace(/^y_/, ''))).toEqual(['survivorSpend', 'hc', expect.stringMatching(/survSS|ss/), 'own', 'inh', 'irmaa', 'tax'])
    const v = (id: string) => find(root, id)!.value
    expect(root.value).toBeCloseTo(Math.max(0, 70000 + v('hc') + v('irmaa') + v('tax') - v('ss') - v('own') - v('inh')), 1)
    expect(find(root, 'tax')!.opaque).toBe(true)
  })

  it('shows healthcare as the cost entered times its growth, and as the entered cost alone when nothing grows', () => {
    const grown = find(TRACES.p1DiesYear1Draw.tree(plan({ ...COUPLE, healthcareInflationExcess: 0.02 })), 'hc')!
    expect(grown.formula).toBe('{0} × {1}')
    expect(grown.children!.map(c => c.value)).toEqual([12000, expect.closeTo(1.02 ** 21, 9)])
    expect(grown.children![0].source).toEqual({ kind: 'input', key: 'p2HCCost' })
    expect(grown.value).toBeCloseTo(12000 * 1.02 ** 21, 6)
    const flat = find(TRACES.p1DiesYear1Draw.tree(plan(COUPLE)), 'hc')!
    expect(flat.children).toBeUndefined()
    expect(flat.value).toBe(12000)
  })

  it('counts survivor Social Security only once a benefit has started', () => {
    const young = TRACES.p1DiesYear1Draw.tree(plan({ ...COUPLE, p2SSAge: 70, p2BirthYear: 1990 }))
    expect(find(young, 'ss')!.value).toBe(0)
    expect(find(young, 'ss')!.source).toMatchObject({ kind: 'derived' })
  })

  it('adds the deceased\'s pension at its survivor share to the survivor\'s own', () => {
    const I = plan({
      ...COUPLE, p1SSAge: 70, p2SSAge: 70,
      pensions: [{ person: 'p1', label: 'Union', monthlyAmount: 2000, startAge: 40, colaPct: 1, survivorContinuationPct: 0.5 }, { person: 'p2', label: 'School', monthlyAmount: 900, startAge: 40, colaPct: 1, survivorContinuationPct: 0 }],
    })
    const root = TRACES.p1DiesYear1Draw.tree(I)
    expect(find(root, 'own')!.value).toBeCloseTo(900 * 12, 6)
    expect(find(root, 'inh')!.value).toBeCloseTo(2000 * 12 * 0.5, 6)
  })
})

describe('Social Security optimizer traces', () => {
  const find = (n: TraceNode, id: string) => flatten(n).find(x => x.id === id)
  const SS = { p1SS: 30000, p1SSAge: 62, p1LifeExp: 90, p1BirthYear: 1976, p2SS: 22000, p2SSAge: 70, p2LifeExp: 88, p2BirthYear: 1978, p2Enabled: 1 } as const

  it('undoes an early claim to get the PIA: the entered benefit over the early-claiming factor', () => {
    const root = TRACES.p1PIA.tree(plan(SS))
    expect(root.formula).toBe('{0} ÷ {1}')
    const f = find(root, 'storedFactor')!
    expect(f.formula).toMatch(/min\(\{0\}, 36\)/)
    expect(f.value).toBeCloseTo(0.7, 3)
    expect(root.value).toBe(Math.round(30000 / f.value))
  })

  it('undoes a late claim with delayed credits capped at 70', () => {
    const root = TRACES.p2PIA.tree(plan(SS))
    const f = find(root, 'storedFactor')!
    expect(f.formula).toBe('1 + {0} × (2 ÷ 3 ÷ 100)')
    expect(f.value).toBeGreaterThan(1)
    expect(root.value).toBe(Math.round(22000 / f.value))
  })

  it('pays the PIA times the factor at the age with the highest lifetime total, an opaque search result', () => {
    const I = plan(SS)
    const root = TRACES.p1SSAtOptimal.tree(I)
    expect(root.formula).toBe('round({0} × {1})')
    expect(root.children!.map(c => c.id)).toEqual(['pia', 'optFactor'])
    expect(find(root, 'optFactorMonths')!.opaque).toBe(true)
    expect(root.value).toBe(TRACE_METRICS.p1SSAtOptimal.compute(I))
  })

  it('has no optimizer figure without a benefit, claiming age and life expectancy', () => {
    const root = TRACES.p2SSAtOptimal.tree(plan({ ...SS, p2SS: 0 }))
    expect(Number.isNaN(root.value)).toBe(true)
    expect(root.source).toMatchObject({ kind: 'derived' })
  })
})

describe('FIRE spectrum and Dashboard traces', () => {
  const find = (n: TraceNode, id: string) => flatten(n).find(x => x.id === id)!

  it('scales the spending under a level\'s target and leaves the rest of the plan as it is', () => {
    const I = plan({ annualSpend: 80000 })
    const root = TRACES.leanTarget.tree(I)
    const own = TRACES.fireTarget.tree(I)
    expect(root.children!.map(c => c.id)).toEqual(['scaled', 'hc', 'swr'])
    expect(find(root, 'scaled').value).toBeCloseTo(48000, 6)
    expect(find(root, 'spend').value).toBe(80000)
    for (const id of ['hc', 'swr']) expect(find(root, id).value, id).toBe(find(own, id).value)
    expect(root.value).toBe(fireTargetToday({ ...I, annualSpend: 48000 }))
    expect(TRACES.fatTarget.tree(I).value).toBe(fireTargetToday({ ...I, annualSpend: 160000 }))
  })

  it('takes the part-time income off BaristaFIRE spending and labels it an app assumption', () => {
    const I = plan({ annualSpend: 80000, p2Enabled: 0 })
    const root = TRACES.baristaTarget.tree(I)
    expect(find(root, 'income').source?.kind).toBe('assumption')
    expect(find(root, 'draw').value).toBe(60000)
    expect(root.value).toBe(fireTargetToday({ ...I, annualSpend: 60000 }))
  })

  it('has no BaristaFIRE draw when part-time income covers all spending', () => {
    expect(find(TRACES.baristaTarget.tree(plan({ annualSpend: 10000 })), 'draw').value).toBe(0)
  })

  it('makes Flamingo half of the plan\'s own target today', () => {
    const I = plan({})
    const root = TRACES.flamingoTarget.tree(I)
    expect(root.value).toBeCloseTo(fireTargetToday(I) / 2, 6)
    expect(root.children![0].id).toBe('target')
  })

  it('caps the Conservative rate at 3%, and uses 3% when the rate is blank', () => {
    expect(TRACES.conservativeSwr.tree(plan({ swr: 0.04 })).value).toBe(0.03)
    expect(TRACES.conservativeSwr.tree(plan({ swr: 0.025 })).value).toBe(0.025)
    expect(TRACES.conservativeSwr.tree(plan({ swr: 0 })).value).toBe(0.03)
  })

  it('divides the portfolio by a level\'s target for % funded, and subtracts it for the gap', () => {
    const I = plan({})
    const target = TRACES.chubbyTarget.compute(I)
    expect(TRACES.chubbyFunded.compute(I)).toBeCloseTo(calcProjection(I)[0].combined / target, 9)
    expect(TRACES.chubbySurplus.compute(I)).toBeCloseTo(calcProjection(I)[0].combined - target, 6)
    expect(TRACES.chubbyFunded.tree(I).children!.map(c => c.id)).toContain('vtarget')
  })

  it('adds a year of growth to a year of contributions for one more work year', () => {
    const I = plan({})
    const root = TRACES.omyTotal.tree(I)
    expect(root.children!.map(c => c.id)).toEqual(['omyGrowth', 'omy_contribs'])
    expect(root.value).toBeCloseTo(root.children![0].value + root.children![1].value, 6)
    expect(root.children![0].value).toBeCloseTo((calcProjection(I)[0].combined - I.p1CashBalance - I.p2CashBalance) * realRet(I, 'accum'), 6)
  })

  it('adds vehicle loans to total debt, and leaves the partner out while they are off', () => {
    const on = plan({ p2Enabled: 1, p1DebtBalance: 5000, p2DebtBalance: 3000, p1DebtMonthlyPayment: 100, p2DebtMonthlyPayment: 50 })
    const off: typeof on = { ...on, p2Enabled: 0 }
    expect(TRACES.debtTotal.tree(on).value).toBe(8000)
    expect(TRACES.debtTotal.tree(off).value).toBe(5000)
    expect(TRACES.debtPayments.tree(on).value).toBe(1800)
    expect(TRACES.debtPayments.tree(off).value).toBe(1200)
    const cars: typeof on = { ...off, v1LoanBalance: 9000, v1MonthlyPayment: 200, v2LoanBalance: 4000, v2MonthlyPayment: 100 }
    expect(TRACES.debtTotal.tree(cars).value).toBe(18000)
    expect(TRACES.debtPayments.tree(cars).value).toBe(4800)
  })

  it('reads each account group in the retirement year from the projection', () => {
    const I = plan({})
    const row = retirementRow(calcProjection(I), I.p1RetireAge)
    expect(TRACES.p1RothRet.tree(I).value).toBe(row.p1Roth)
    expect(TRACES.p1TaxableRet.tree(I).value).toBe(row.p1Taxable)
    expect(TRACES.p1PreTaxRet.tree(I).value).toBeCloseTo(TRACES.p1PreTaxRet.compute(I), 6)
  })

  it('lists a home sold at retirement as its own part of the portfolio and of the taxable account', () => {
    const I = plan({ homeEnabled: 1, homePurchasePrice: 400000, homeDownPct: 0.2, homeMortgageRate: 0.06, homeMortgageTerm: 30, homePurchaseP1Age: 38, p1RetireAge: 60, homeKeepAtRetire: 0 })
    const proj = calcProjection(I)
    const i = proj.findIndex(r => r.p1age === 60)
    const proceeds = proj[i].homeSaleProceeds!
    expect(proceeds).toBeGreaterThan(0)
    for (const id of ['portfolioAtRetirement', 'p1TaxableRet'] as const) {
      const root = TRACES[id].tree(I)
      expect(find(root, 'homeSale').value).toBe(proceeds)
      expect(root.value).toBeCloseTo(root.children!.reduce((s, c) => s + c.value, 0), 0)
      expect(root.value).toBeCloseTo(TRACES[id].compute(I), 0)
    }
    expect(TRACES.portfolioAtRetirement.tree(I).value).toBeCloseTo(proj[i - 1].combined + proceeds, 0)
  })
})
