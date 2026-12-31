import { annualDebtPayment, monthlyMortgagePayment, mortgagePayoffMonths, hasHome, homeLoanTerms, homeStartAge, pmiInYear } from './debt.js'
import { grossIncome, currentGatedSalaries, seCompensation, isRetiredAt } from './tax.js'
import { eff401kLimit, sizeContributions } from './contributions.js'
import { soloIfElected, sepIfElected, simpleEmployerIfElected, effSimpleLimit, employerMatchDollars } from './selfEmployed.js'
import { getSpendPhases } from './projection.js'
import type { CalcInputs, ProjectionRow } from '../types/index.js'
import {
  SS_WAGE_BASE,
  SE_NET_EARNINGS_FACTOR,
  FALLBACK_401K_LIMIT, FALLBACK_415C_LIMIT,
} from '../constants/financial.js'

/** One person's yearly retirement contributions by kind, as the savings rate counts them. */
export interface ContribParts {
  k401: number
  k457b: number
  hsa: number
  tradIra: number
  selfEmployed: number
  roth: number
  megaBackdoor: number
}

export interface CashFlowResult {
  p1Gross: number
  p2Gross: number
  p1PreTax: number
  p2PreTax: number
  p1Taxes: number
  p2Taxes: number
  p1PostTax: number
  p2PostTax: number
  p1Parts: ContribParts
  p2Parts: ContribParts
  annualHousing: number
  alreadyHaveHome: boolean
  currentAnnualSpend: number
  lifestyleSpend: number
  spendHalf: number
  /** A year of the payments entered under Debts and Vehicles: each person's own debt, vehicles shared like lifestyle. */
  p1Loans: number
  p2Loans: number
  loanPayments: number
  p1Net: number
  p2Net: number
  totalContribs: number
  householdGross: number
  savingsRate: number
  availableForRoth: number
  rothDemand: number
  savingsGap: number
  /** Bonuses and RSU vests after tax, which the projection invests. Any other pay left over it takes as spent. */
  investedPay: number
  taxRate: number
  extraMonthly: number
  /** The income the IRA limits test: pay and self-employment profit less 401(k) and 457(b) deferrals. */
  iraIncome: number
  /** The most each person's Roth IRA contribution can be at that income. */
  p1RothRoom: number
  p2RothRoom: number
}

// Cash flow snapshot for the current year (pre-retirement).
export function calcCashFlow(I: CalcInputs): CashFlowResult {
  const taxRate      = I.effectiveTaxRate
  const home         = homeLoanTerms(I)
  const extraMonthly = home.extra
  const homeEnabled  = hasHome(I)
  const purchaseP1Age = homeStartAge(I)
  const alreadyHaveHome = !!(homeEnabled && (I.p1Age || 0) >= purchaseP1Age)
  const mortgagePrincipal = homeEnabled ? home.principal : 0

  let annualHousing: number
  if (alreadyHaveHome) {
    const pmtsMade   = Math.min(((I.p1Age || 0) - purchaseP1Age) * 12, home.termYrs * 12)
    const payoffMos  = mortgagePayoffMonths(mortgagePrincipal, home.rate, home.termYrs, extraMonthly)
    const baseMonthly = monthlyMortgagePayment(mortgagePrincipal, home.rate, home.termYrs)
    annualHousing = (pmtsMade < payoffMos ? (baseMonthly + extraMonthly) * 12 : 0)
      + home.price * home.propTaxPct
      + home.insMaint
      + pmiInYear(home.pmiMonthly, home.pmiPayments, (I.p1Age || 0) - purchaseP1Age)
  } else {
    annualHousing = I.currentAnnualRent || 0
  }

  const p2on      = I.p2Enabled !== 0
  const { p1: p1SalaryGross, p2: p2SalaryGross } = grossIncome(I)
  // Schedule C net profit joins each person's gross; its self-employment tax is in taxRate (calcEffectiveTaxRateParts).
  // Plans and IRAs count compensation: net profit less the deductible half of SE tax (Pub. 560); a SIMPLE IRA uses
  // net earnings from self-employment, 92.35% of profit (§408(p)(6)(A)(ii)).
  // A person who has reached their retirement age earns and contributes nothing this year, as in calcProjection's
  // first row (salary, bonus and RSU are already gated by grossIncome).
  const p1ret = isRetiredAt(I.p1Age || 0, I.p1RetireAge)
  const p2ret = isRetiredAt(I.p2Age || 0, I.p2RetireAge)
  const p1SE = p1ret ? 0 : I.p1NetSEEarnings || 0
  const p2SE = p2on && !p2ret ? (I.p2NetSEEarnings || 0) : 0
  const p1Gross = p1SalaryGross + p1SE
  const p2Gross = p2on ? p2SalaryGross + p2SE : 0
  const wageBase = I.ssWageBase || SS_WAGE_BASE
  const p1SEComp = seCompensation(p1SE, p1SalaryGross, wageBase)
  const p2SEComp = p2on ? seCompensation(p2SE, p2SalaryGross, wageBase) : 0
  const gatedSalaries = currentGatedSalaries(I)
  const p1Limit = eff401kLimit(I.p1Age || 0, I)
  const p2Limit = eff401kLimit(I.p2Age || 0, I)
  const sized = sizeContributions(I, {
    p1: { age: I.p1Age || 0, working: !p1ret, salary: gatedSalaries.p1, pay: p1SalaryGross, seComp: p1SEComp },
    p2: { age: I.p2Age || 0, working: p2on && !p2ret, salary: gatedSalaries.p2, pay: p2SalaryGross, seComp: p2SEComp },
  }, p2on)
  const combinedIraIncome = sized.iraIncome
  const { c401k: p1_401k, c457b: p1_457b, rothRoom: p1RothRoom, rothIra: p1RothC, tradIra: p1TradIraSplit, hsaDeductible: p1HsaDeductible } = sized.p1
  const { c401k: p2_401k, c457b: p2_457b, rothRoom: p2RothRoom, rothIra: p2RothC, tradIra: p2TradIraSplit, hsaDeductible: p2HsaDeductible } = sized.p2
  const p1TradIraDeductible = p1TradIraSplit.deductible
  const p2TradIraDeductible = p2TradIraSplit.deductible

  // Self-employed retirement plans — Solo 401(k)'s two-part clamp, SEP-IRA's
  // comp-cap-then-rate, SIMPLE IRA's deferral + mandatory employer contribution — all
  // computed on p1NetSEEarnings/p2NetSEEarnings, never on salary. Zero by default, so a
  // no-op for every household without self-employment income.
  //
  // IRC §402(g) combined elective-deferral ceiling (mirrors projection.ts's own fix, same
  // order — W-2 401(k) first via alreadyDeferredElsewhere, then Solo 401(k), then SIMPLE)
  // — p1_401k/p1Limit above already exist for the household's W-2 401(k), reused here
  // rather than re-derived. SIMPLE's deferral is also clamped to the person's remaining net
  // SE earnings (net of Solo 401(k)'s own elective-deferral claim), since it's a flat
  // dollar input that doesn't naturally zero out with $0 net SE earnings the way a
  // rate-of-earnings field would.
  const p1NetSE = p1SEComp
  const p2NetSE = p2SEComp
  const p1Solo401kResult = soloIfElected('p1', I.p1Age || 0, p1NetSE, I, p1_401k)
  const p2Solo401kResult = p2on ? soloIfElected('p2', I.p2Age || 0, p2NetSE, I, p2_401k) : undefined
  const p1Solo401k = p1Solo401kResult.contribution
  const p2Solo401k = p2Solo401kResult?.contribution ?? 0
  const p1SepIra = sepIfElected('p1', p1NetSE, I)
  const p2SepIra = p2on ? sepIfElected('p2', p2NetSE, I) : 0
  const p1SimpleDeferralRoom = Math.max(0, p1Limit - (p1_401k + p1Solo401kResult.electiveDeferral))
  const p2SimpleDeferralRoom = Math.max(0, p2Limit - (p2_401k + (p2Solo401kResult?.electiveDeferral ?? 0)))
  const p1SimpleDeferral = Math.min(
    I.p1SimpleContrib || 0, effSimpleLimit(I.p1Age || 0, I), p1SimpleDeferralRoom,
    Math.max(0, p1SE * SE_NET_EARNINGS_FACTOR - p1Solo401kResult.electiveDeferral),
  )
  const p2SimpleDeferral = p2on ? Math.min(
    I.p2SimpleContrib || 0, effSimpleLimit(I.p2Age || 0, I), p2SimpleDeferralRoom,
    Math.max(0, p2SE * SE_NET_EARNINGS_FACTOR - (p2Solo401kResult?.electiveDeferral ?? 0)),
  ) : 0
  const p1SimpleEmployer = simpleEmployerIfElected('p1', p1SE * SE_NET_EARNINGS_FACTOR, p1SimpleDeferral, I)
  const p2SimpleEmployer = p2on ? simpleEmployerIfElected('p2', p2SE * SE_NET_EARNINGS_FACTOR, p2SimpleDeferral, I) : 0
  const p1SelfEmployed = p1Solo401k + p1SepIra + p1SimpleDeferral + p1SimpleEmployer
  const p2SelfEmployed = p2Solo401k + p2SepIra + p2SimpleDeferral + p2SimpleEmployer

  const p1PreTax  = p1_401k + p1_457b + p1HsaDeductible + p1TradIraDeductible + p1SelfEmployed
  const p2PreTax  = p2on ? p2_401k + p2_457b + p2HsaDeductible + p2TradIraDeductible + p2SelfEmployed : 0
  // taxRate (calcEffectiveTaxRate) already nets federal tax against AGI (gross minus
  // pre-tax deferrals) in its numerator, so applying it to gross here — not gross minus
  // pre-tax — avoids subtracting the deferral a second time.
  const p1Taxes   = p1Gross * taxRate
  const p2Taxes   = p2Gross * taxRate
  // Mega Backdoor Roth: after-tax 401(k), headroom bounded by IRC §415(c) (elective
  // deferral + match + after-tax combined) rather than the elective-deferral limit alone —
  // catch-up is exempt from 415(c), so only the non-catch-up portion of the deferral counts.
  // Total additions are also limited to pay (§415(c)(1)(B)), bonuses included, as in calcProjection.
  const p1Pay = gatedSalaries.p1 * (1 + (I.p1Bonus || 0))
  const p2Pay = gatedSalaries.p2 * (1 + (I.p2Bonus || 0))
  const p1_415cUsed = Math.min(p1_401k, I.irs401kLimit || FALLBACK_401K_LIMIT) + employerMatchDollars(gatedSalaries.p1, p1_401k, I.p1Match || 0, I)
  const p2_415cUsed = Math.min(p2_401k, I.irs401kLimit || FALLBACK_401K_LIMIT) + employerMatchDollars(gatedSalaries.p2, p2_401k, I.p2Match || 0, I)
  const p1MegaBackdoor = p1ret ? 0 : Math.max(0, Math.min(I.p1MegaBackdoorContrib || 0, Math.min(I.irs415cLimit || FALLBACK_415C_LIMIT, p1Pay) - p1_415cUsed, p1Pay - p1_401k - p1_457b))
  const p2MegaBackdoor = p2on && !p2ret ? Math.max(0, Math.min(I.p2MegaBackdoorContrib || 0, Math.min(I.irs415cLimit || FALLBACK_415C_LIMIT, p2Pay) - p2_415cUsed, p2Pay - p2_401k - p2_457b)) : 0
  // After-tax money going in: the Roth amount the income limit allows, any nondeductible Traditional IRA money, and the mega backdoor.
  const p1PostTax = p1RothC + p1TradIraSplit.nondeductible + p1MegaBackdoor
  const p2PostTax = p2on ? p2RothC + p2TradIraSplit.nondeductible + p2MegaBackdoor : 0

  const currentAnnualSpend = I.currentAnnualSpend || 0
  const lifestyleSpend = Math.max(0, currentAnnualSpend - annualHousing)
  const spendShare     = p2on ? lifestyleSpend / 2 : lifestyleSpend
  const spendHalf      = spendShare

  const vehicleLoans = annualDebtPayment(I.v1LoanBalance, I.v1MonthlyPayment) + annualDebtPayment(I.v2LoanBalance, I.v2MonthlyPayment)
  const p1Loans      = (p1ret ? 0 : annualDebtPayment(I.p1DebtBalance, I.p1DebtMonthlyPayment)) + (p2on ? vehicleLoans / 2 : vehicleLoans)
  const p2Loans      = p2on ? (p2ret ? 0 : annualDebtPayment(I.p2DebtBalance, I.p2DebtMonthlyPayment)) + vehicleLoans / 2 : 0
  const loanPayments = p1Loans + p2Loans

  const p1Net = p1Gross - p1PreTax - p1Taxes - annualHousing - spendShare - p1Loans - p1PostTax
  const p2Net = p2on ? p2Gross - p2PreTax - p2Taxes - spendShare - p2Loans - p2PostTax : 0

  const totalContribs   = p1PreTax + p1PostTax + p2PreTax + p2PostTax
  const householdGross  = p1Gross + p2Gross
  const savingsRate     = householdGross > 0 ? totalContribs / householdGross : 0

  const householdTakeHome = householdGross - p1PreTax - p2PreTax - p1Taxes - p2Taxes
  const availableForRoth  = householdTakeHome - loanPayments - currentAnnualSpend
  const rothDemand        = p1PostTax + p2PostTax
  const investedPay = (p1SalaryGross - gatedSalaries.p1 + (p2on ? p2SalaryGross - gatedSalaries.p2 : 0)) * (1 - taxRate)
  // Once anyone has retired the projection pays what income does not cover from the portfolio (netDraw), so no shortfall
  // is left uncounted: retiredCashFlow shows that year.
  const savingsGap        = p1ret || (p2on && p2ret) ? 0 : Math.max(0, rothDemand - availableForRoth)

  return {
    p1Gross, p2Gross, p1PreTax, p2PreTax, p1Taxes, p2Taxes, p1PostTax, p2PostTax,
    p1Parts: { k401: p1_401k, k457b: p1_457b, hsa: p1HsaDeductible, tradIra: p1TradIraDeductible, selfEmployed: p1SelfEmployed, roth: p1RothC + p1TradIraSplit.nondeductible, megaBackdoor: p1MegaBackdoor },
    p2Parts: { k401: p2_401k, k457b: p2_457b, hsa: p2HsaDeductible, tradIra: p2TradIraDeductible, selfEmployed: p2SelfEmployed, roth: p2RothC + p2TradIraSplit.nondeductible, megaBackdoor: p2MegaBackdoor },
    annualHousing, alreadyHaveHome, currentAnnualSpend, lifestyleSpend, spendHalf,
    p1Loans, p2Loans, loanPayments,
    p1Net, p2Net, totalContribs, householdGross, savingsRate,
    availableForRoth, rothDemand, savingsGap, investedPay,
    taxRate, extraMonthly,
    iraIncome: combinedIraIncome, p1RothRoom, p2RothRoom,
  }
}

export interface CashFlowLine {
  id: string
  label: string
  value: number
  /** What the line is made of, for a chart's tooltip. */
  parts?: [string, number][]
}

/** The accounts behind each contributions line, both people together. */
export function contributionParts(cf: CashFlowResult): { pretax: [string, number][]; posttax: [string, number][] } {
  const both = (key: keyof ContribParts): number => cf.p1Parts[key] + cf.p2Parts[key]
  return {
    pretax: [
      ['401(k)', both('k401')],
      ['457(b)', both('k457b')],
      ['HSA', both('hsa')],
      ['Traditional IRA (deductible)', both('tradIra')],
      ['Self-employed plans', both('selfEmployed')],
    ],
    posttax: [
      ['Roth IRA + nondeductible IRA', both('roth')],
      ['Mega Backdoor Roth', both('megaBackdoor')],
    ],
  }
}

/** This year's money for a household where someone has retired, read from today's projection row. */
export interface RetiredCashFlow {
  /** Someone still works, so pay and what comes out of it are among the lines. */
  working: boolean
  /** Pay, guaranteed and part-time income, before tax; lines at $0 are left out. */
  income: CashFlowLine[]
  /** What that income and the portfolio pay for, including the tax estimated on the income. */
  costs: CashFlowLine[]
  totalIncome: number
  totalCosts: number
  /** The projection's own net draw, before the tax on the withdrawals themselves. */
  netDraw: number
  /** Income beyond the year's costs, before the tax on it (tax on pay is already off); only when nothing is drawn. */
  leftOver: number
  leftOverLabel: string
  /** One-time expenses this year, which the projection takes from the accounts beside the net draw. */
  oneTime: number
  /** Loans are owed but the row charges no payment yet: the projection starts paying them in its second year. */
  loansFromNextYear: boolean
}

/** A partner who still works adds their pay and contributions from calcCashFlow, so `row` must then be the first row. */
export function retiredCashFlow(I: CalcInputs, row: ProjectionRow): RetiredCashFlow {
  const p2on = I.p2Enabled !== 0
  const working = !row.p1ret || (p2on && !row.p2ret)
  const cf = working ? calcCashFlow(I) : null
  const total = (lines: CashFlowLine[]): number => lines.reduce((s, l) => s + l.value, 0)
  const income: CashFlowLine[] = [
    { id: 'p1pay', label: `${I.p1Name || 'Person 1'} pay`, value: cf?.p1Gross ?? 0 },
    { id: 'p2pay', label: `${I.p2Name || 'Person 2'} pay`, value: cf?.p2Gross ?? 0 },
    { id: 'p1ss', label: `${I.p1Name || 'Person 1'} Social Security`, value: row.p1ss },
    { id: 'p2ss', label: `${I.p2Name || 'Person 2'} Social Security`, value: p2on ? row.p2ss : 0 },
    { id: 'pension', label: 'Pensions', value: row.pensionIncome },
    { id: 'nqdc', label: 'Deferred compensation', value: row.nqdcIncome },
    { id: 'inherited', label: 'Inherited IRA distributions', value: row.p1InheritedIraDist + row.p2InheritedIraDist },
    { id: 'bridge', label: 'Part-time / bridge income', value: row.bridgeAmt },
  ].filter(l => l.value > 0)
  const phase = getSpendPhases(I).find(p => row.p1age >= p.startAge && row.p1age < p.endAge)
  const spending = phase ? phase.amount : I.annualSpend || 0
  const loans = row.totalDebtPmt + row.totalVehiclePmt
  const contribs = cf && contributionParts(cf)
  const costs: CashFlowLine[] = [
    ...(cf && contribs ? [
      { id: 'pretax', label: 'Pre-tax contributions', value: cf.p1PreTax + cf.p2PreTax, parts: contribs.pretax },
      { id: 'roth', label: 'Post-tax contributions', value: cf.p1PostTax + cf.p2PostTax, parts: contribs.posttax },
      { id: 'paytax', label: 'Tax on pay', value: cf.p1Taxes + cf.p2Taxes },
      // The projection invests bonuses and RSUs after tax instead of spending them.
      { id: 'invested', label: 'Bonus and RSUs invested, after tax', value: (row.p1bonusAmt + row.p2bonusAmt + row.p1RSUAmt + row.p2RSUAmt) * (1 - cf.taxRate) },
    ] : []),
    { id: 'spending', label: 'Spending', value: spending },
    // The need is sized on the premium known before the year's withdrawals, so healthcare is what is left of it, not totalHC.
    { id: 'healthcare', label: 'Healthcare', value: row.grossNeed - spending - row.annualHousingCost - row.ltcCost },
    { id: 'housing', label: 'Home costs', value: row.annualHousingCost },
    { id: 'care', label: 'Long-term care', value: row.ltcCost },
    { id: 'loans', label: 'Loan payments', value: loans },
  ]
  const totalIncome = total(income)
  const beforeTax = total(costs)
  const residual = row.netDraw > 0 ? row.netDraw + totalIncome - beforeTax : 0
  // The row's figures are each rounded to a dollar, so a few dollars left over is rounding, not tax.
  const incomeTax = residual < 5 ? 0 : residual
  costs.push({ id: 'taxes', label: working ? 'Tax on the other income' : 'Tax on that income', value: incomeTax })
  const shown = costs.filter(l => l.value >= 5)
  return {
    working, income, costs: shown, totalIncome, totalCosts: total(shown), netDraw: row.netDraw,
    leftOver: row.netDraw > 0 ? 0 : Math.max(0, totalIncome - beforeTax),
    leftOverLabel: !working ? 'Left over, before tax' : income.some(l => l.id !== 'p1pay' && l.id !== 'p2pay') ? 'Left over, before tax on the other income' : 'Left over',
    oneTime: row.expThisYear,
    loansFromNextYear: loans === 0 && row.totalDebt + row.totalVehicleDebt > 0,
  }
}

/** The same year as a flow: income and the portfolio draw in, costs out. */
export function buildRetiredSankey(rc: RetiredCashFlow): CashFlowSankeyModel {
  const trunkId = 'household'
  const sources = [...rc.income, { id: 'draw', label: 'From the portfolio', value: rc.netDraw }].filter(l => l.value > 0)
  const sinks = [...rc.costs, { id: 'surplus', label: rc.leftOverLabel, value: rc.leftOver }].filter(l => l.value > 0)
  return {
    nodes: [
      ...sources.map(l => ({ ...l, side: 'source' as const })),
      { id: trunkId, label: 'This year', value: rc.totalIncome + rc.netDraw, side: 'trunk' },
      ...sinks.map(l => ({ ...l, side: 'sink' as const })),
    ],
    links: [
      ...sources.map(l => ({ source: l.id, target: trunkId, value: l.value })),
      ...sinks.map(l => ({ source: trunkId, target: l.id, value: l.value })),
    ],
    deficit: rc.netDraw,
  }
}

export interface CashFlowSankeyNode {
  id: string
  label: string
  value: number
  side: 'source' | 'trunk' | 'sink'
}

export interface CashFlowSankeyLink {
  source: string
  target: string
  value: number
}

export interface CashFlowSankeyModel {
  nodes: CashFlowSankeyNode[]
  links: CashFlowSankeyLink[]
  deficit: number
}

// Flow model for the Sankey view of calcCashFlow: person incomes (plus a portfolio
// draw when the year runs a deficit) feed one household-gross trunk, which fans out
// into pre-tax savings, taxes, housing, lifestyle, loan payments, Roth, and any surplus. A deficit
// is balanced by the draw node so inflow always equals outflow.
export function buildCashFlowSankey(
  cf: CashFlowResult,
  opts: { p2on: boolean; p1Name: string; p2Name: string },
): CashFlowSankeyModel {
  const pretax    = cf.p1PreTax + cf.p2PreTax
  const taxes     = cf.p1Taxes + cf.p2Taxes
  const roth      = cf.p1PostTax + cf.p2PostTax
  const surplus   = cf.p1Net + cf.p2Net
  const deficit   = Math.max(0, -surplus)

  const nodes: CashFlowSankeyNode[] = []
  const links: CashFlowSankeyLink[] = []
  const trunkId = 'household'

  const addSource = (id: string, label: string, value: number) => {
    if (value <= 0) return
    nodes.push({ id, label, value, side: 'source' })
    links.push({ source: id, target: trunkId, value })
  }

  if (opts.p2on) {
    addSource('p1', opts.p1Name, cf.p1Gross)
    addSource('p2', opts.p2Name, cf.p2Gross)
  } else {
    addSource('income', opts.p1Name, cf.householdGross)
  }
  addSource('draw', 'Portfolio draw', deficit)

  const trunkValue = cf.householdGross + deficit
  nodes.push({ id: trunkId, label: opts.p2on ? 'Household gross' : 'Gross income', value: trunkValue, side: 'trunk' })

  const sinks: [string, string, number][] = [
    ['pretax',    '401k + 457(b) + HSA + IRA + Self-Employed', pretax],
    ['taxes',     'Est. taxes',           taxes],
    ['housing',   'Housing',              cf.annualHousing],
    ['lifestyle', 'Lifestyle',            cf.lifestyleSpend],
    ['loans',     'Loan payments',        cf.loanPayments],
    ['roth',      'Roth + Mega Backdoor', roth],
    ['surplus',   'Left over',            Math.max(0, surplus)],
  ]
  for (const [id, label, value] of sinks) {
    if (value <= 0) continue
    nodes.push({ id, label, value, side: 'sink' })
    links.push({ source: trunkId, target: id, value })
  }

  return { nodes, links, deficit }
}
