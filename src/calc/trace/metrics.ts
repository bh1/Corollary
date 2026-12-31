import { AFTER_SS, BEFORE_SS, COAST_NUMBER, DRAW_THIS_YEAR, FIRE_TARGET, PORTFOLIO_AT_END, PORTFOLIO_TODAY, YEARLY_DRAW, YEARLY_NEED } from '../../utils/terms.js'
import type { FireInputs } from '../../types/index.js'
import { calcCashFlow } from '../cashflow.js'
import { calcNetWorth } from '../networth.js'
import { annualNeedPreSS, calcBridgeAdjustedFireTarget, emergencyFund, fireNum, needAfterSS, planCoastFIRE, realRet, retirementDrawPreSS, retirementRow, rowAtAge, survivorSpendOf } from '../fire.js'
import { calcProjection, steadyStateNetDraw } from '../projection.js'
import { accountGroupToday } from './summaryParts.js'
import { VARIANT_KEYS, VARIANT_NAME, conservativeSwrNode, variantFunded, variantTarget, type VariantKey } from './variantParts.js'
import { CHUBBY_FIRE_SPEND_MULT, FAT_FIRE_SPEND_MULT, LEAN_FIRE_SPEND_MULT } from '../../constants/financial.js'
import { accountGroupRetireValue, debtTotalNode, debtPaymentsNode, omyTotal } from './dashboardParts.js'
import { getLifeExpenses } from '../projection.js'
import { homeParts } from '../debt.js'
import { rothLadder } from '../roth.js'
import { acaHeadline } from '../aca.js'
import { survivorScenario } from '../survivor.js'
import { optimalClaimRow, ssPIAParts } from '../ss.js'
import { ssClaimSweepForPlan } from '../ssSweep.js'

export type VariantTraceId = `${VariantKey}${'Target' | 'Funded' | 'Surplus'}`
export type AccountRetireId = `${'p1' | 'p2'}${'PreTax' | 'Roth' | 'Taxable'}Ret`

export type TraceId =
  | VariantTraceId
  | AccountRetireId
  | 'leanAnnual'
  | 'chubbyAnnual'
  | 'fatAnnual'
  | 'conservativeSwr'
  | 'emergencyCash'
  | 'emergencyTarget'
  | 'p1PortfolioNow'
  | 'p2PortfolioNow'
  | 'omyTotal'
  | 'debtTotal'
  | 'debtPayments'
  | 'lifeExpTotal'
  | 'coastFire'
  | 'fireTarget'
  | 'portfolioNow'
  | 'coastProgress'
  | 'portfolioAtRetirement'
  | 'realReturn'
  | 'realReturnRetire'
  | 'withdrawalRate'
  | 'ssTarget'
  | 'bridgeTarget'
  | 'fundedNow'
  | 'retFunded'
  | 'netWorth'
  | 'savingsRate'
  | 'coastSurplus'
  | 'retTargetGross'
  | 'surplusNow'
  | 'retSurplus'
  | 'netDrawPostSS'
  | 'grossDraw'
  | 'annualNeed'
  | 'portfolioAt90'
  | 'drawNow'
  | 'portfolioAtEnd'
  | 'emergencyMonths'
  | 'p1PreTaxNow'
  | 'p1RothNow'
  | 'p1TaxableNow'
  | 'p2PreTaxNow'
  | 'p2RothNow'
  | 'p2TaxableNow'
  | 'taxNet'
  | 'survivorSpend'
  | 'homeMonthlyPI'
  | 'homeMonthlyPayment'
  | 'homeMonthlyHold'
  | 'homeAnnualCarry'
  | 'homeTotalInterest'
  | 'homeEquityRetire'
  | 'rothAnnualConversion'
  | 'rothTotalTax'
  | 'rothEffectiveTax'
  | 'acaMagi'
  | 'acaFpl'
  | 'acaFplPct'
  | 'acaMaxContribPct'
  | 'acaMaxContrib'
  | 'acaBenchmark'
  | 'acaSubsidy'
  | 'acaNetPremium'
  | 'acaBridgeTotal'
  | 'survivorSSMax'
  | 'p1DiesSurvivorSS'
  | 'p2DiesSurvivorSS'
  | 'p1DiesYear1Draw'
  | 'p2DiesYear1Draw'
  | 'p1PIA'
  | 'p2PIA'
  | 'p1SSAtOptimal'
  | 'p2SSAtOptimal'

export interface TraceMetric {
  label: string
  /** How the number is shown, and how an input's effect on it is measured. */
  format: 'dollar' | 'pct' | 'months'
  /** The exact computation the screens use, from the active plan's inputs. NaN when the screen shows "—". */
  compute: (I: FireInputs) => number
  /** Smallest change worth calling an effect, in the metric's own unit. */
  epsilon: number
}

const DOLLAR = 0.5
const RATIO = 1e-6

const variantMetrics = (k: VariantKey): Record<VariantTraceId, TraceMetric> => {
  const name = VARIANT_NAME[k]
  return {
    [`${k}Target`]: { label: `${name} target`, format: 'dollar', epsilon: DOLLAR, compute: (I: FireInputs) => variantTarget(I, k) },
    [`${k}Funded`]: { label: `${name} funded`, format: 'pct', epsilon: RATIO, compute: (I: FireInputs) => variantFunded(I, calcProjection(I), k) },
    [`${k}Surplus`]: { label: `Portfolio against the ${name} target`, format: 'dollar', epsilon: DOLLAR, compute: (I: FireInputs) => calcProjection(I)[0].combined - variantTarget(I, k) },
  } as Record<VariantTraceId, TraceMetric>
}

const accountRetireMetrics = (): Record<AccountRetireId, TraceMetric> => {
  const groups = [['PreTax', 'preTax', 'pre-tax accounts'], ['Roth', 'roth', 'Roth accounts'], ['Taxable', 'taxable', 'taxable account']] as const
  return Object.fromEntries((['p1', 'p2'] as const).flatMap(p => groups.map(([suffix, group, label]) => [
    `${p}${suffix}Ret`,
    { label: `${p === 'p1' ? 'Person 1' : 'Person 2'}'s ${label} at retirement`, format: 'dollar', epsilon: DOLLAR, compute: (I: FireInputs) => (p === 'p2' && I.p2Enabled === 0 ? 0 : accountGroupRetireValue(retirementRow(calcProjection(I), I.p1RetireAge), p, group)) } satisfies TraceMetric,
  ]))) as Record<AccountRetireId, TraceMetric>
}

export const TRACE_METRICS: Record<TraceId, TraceMetric> = {
  ...Object.assign({}, ...VARIANT_KEYS.map(variantMetrics)) as Record<VariantTraceId, TraceMetric>,
  ...accountRetireMetrics(),
  leanAnnual: { label: 'LeanFIRE yearly cost', format: 'dollar', epsilon: DOLLAR, compute: I => (I.annualSpend || 0) * LEAN_FIRE_SPEND_MULT + ((I.p1HCCost || 0) + (I.p2Enabled !== 0 ? (I.p2HCCost || 0) : 0)) },
  chubbyAnnual: { label: 'ChubbyFIRE yearly cost', format: 'dollar', epsilon: DOLLAR, compute: I => (I.annualSpend || 0) * CHUBBY_FIRE_SPEND_MULT + ((I.p1HCCost || 0) + (I.p2Enabled !== 0 ? (I.p2HCCost || 0) : 0)) },
  fatAnnual: { label: 'FatFIRE yearly cost', format: 'dollar', epsilon: DOLLAR, compute: I => (I.annualSpend || 0) * FAT_FIRE_SPEND_MULT + ((I.p1HCCost || 0) + (I.p2Enabled !== 0 ? (I.p2HCCost || 0) : 0)) },
  conservativeSwr: { label: 'Conservative withdrawal rate', format: 'pct', epsilon: RATIO, compute: I => conservativeSwrNode(I).value },
  emergencyCash: { label: 'Cash on hand', format: 'dollar', epsilon: DOLLAR, compute: I => emergencyFund(I).totalCash },
  emergencyTarget: { label: 'Emergency fund target', format: 'dollar', epsilon: DOLLAR, compute: I => emergencyFund(I).annualSpend / 2 },
  p1PortfolioNow: { label: 'Person 1\'s portfolio today', format: 'dollar', epsilon: DOLLAR, compute: I => calcProjection(I)[0].p1Total },
  p2PortfolioNow: { label: 'Person 2\'s portfolio today', format: 'dollar', epsilon: DOLLAR, compute: I => calcProjection(I)[0].p2Total },
  omyTotal: { label: 'One more work year', format: 'dollar', epsilon: DOLLAR, compute: I => omyTotal(I, calcProjection(I)) },
  debtTotal: { label: 'Total debt', format: 'dollar', epsilon: DOLLAR, compute: I => debtTotalNode(I).value },
  debtPayments: { label: 'Yearly debt payments', format: 'dollar', epsilon: DOLLAR, compute: I => debtPaymentsNode(I).value },
  lifeExpTotal: { label: 'Planned major costs', format: 'dollar', epsilon: DOLLAR, compute: I => getLifeExpenses(I).reduce((s, e) => s + e.amount, 0) },
  coastFire: {
    label: COAST_NUMBER, format: 'dollar', epsilon: DOLLAR,
    compute: I => planCoastFIRE(I, calcProjection(I)),
  },
  fireTarget: {
    label: `${FIRE_TARGET} today, ${BEFORE_SS}`, format: 'dollar', epsilon: DOLLAR,
    compute: I => calcProjection(I)[0].fireTarget,
  },
  portfolioNow: {
    label: PORTFOLIO_TODAY, format: 'dollar', epsilon: DOLLAR,
    compute: I => calcProjection(I)[0].combined,
  },
  coastProgress: {
    label: 'Progress to the CoastFIRE number', format: 'pct', epsilon: RATIO,
    compute: I => {
      const proj = calcProjection(I)
      const coast = planCoastFIRE(I, proj)
      return coast > 0 ? proj[0].combined / coast : 0
    },
  },
  portfolioAtRetirement: {
    label: 'Portfolio at retirement', format: 'dollar', epsilon: DOLLAR,
    compute: I => retirementRow(calcProjection(I), I.p1RetireAge).combined,
  },
  realReturn: {
    label: 'Growth after inflation, while working', format: 'pct', epsilon: RATIO,
    compute: I => realRet(I, 'accum'),
  },
  realReturnRetire: {
    label: 'Growth after inflation, once retired', format: 'pct', epsilon: RATIO,
    compute: I => realRet(I, 'retire'),
  },
  withdrawalRate: {
    label: 'Effective withdrawal rate', format: 'pct', epsilon: RATIO,
    compute: I => {
      const row = retirementRow(calcProjection(I), I.p1RetireAge)
      return row.combined > 0 ? row.netDraw / row.combined : NaN
    },
  },
  ssTarget: {
    label: 'Target once Social Security and Medicare have started', format: 'dollar', epsilon: DOLLAR,
    compute: I => fireNum(I),
  },
  bridgeTarget: {
    label: `${FIRE_TARGET} ${AFTER_SS}`, format: 'dollar', epsilon: DOLLAR,
    compute: I => calcBridgeAdjustedFireTarget(I).target,
  },
  fundedNow: {
    label: 'Funded today', format: 'pct', epsilon: RATIO,
    compute: I => calcProjection(I)[0].pctFunded,
  },
  retFunded: {
    label: 'Funded at retirement', format: 'pct', epsilon: RATIO,
    compute: I => retirementRow(calcProjection(I), I.p1RetireAge).pctFunded,
  },
  netWorth: {
    label: 'Net worth today', format: 'dollar', epsilon: DOLLAR,
    compute: I => calcNetWorth(calcProjection(I)[0]),
  },
  savingsRate: {
    label: 'Retirement savings rate', format: 'pct', epsilon: RATIO,
    compute: I => {
      const cf = calcCashFlow(I)
      return cf.householdGross > 0 ? cf.savingsRate : NaN
    },
  },
  coastSurplus: {
    label: 'Portfolio against the CoastFIRE number', format: 'dollar', epsilon: DOLLAR,
    compute: I => { const proj = calcProjection(I); return proj[0].combined - planCoastFIRE(I, proj) },
  },
  retTargetGross: {
    label: `${FIRE_TARGET} at retirement, ${BEFORE_SS}`, format: 'dollar', epsilon: DOLLAR,
    compute: I => retirementRow(calcProjection(I), I.p1RetireAge).fireTarget,
  },
  surplusNow: {
    label: `${PORTFOLIO_TODAY} against the target`, format: 'dollar', epsilon: DOLLAR,
    compute: I => { const now = calcProjection(I)[0]; return now.combined - now.fireTarget },
  },
  retSurplus: {
    label: 'Portfolio at retirement against the target', format: 'dollar', epsilon: DOLLAR,
    compute: I => { const row = retirementRow(calcProjection(I), I.p1RetireAge); return row.combined - row.fireTarget },
  },
  netDrawPostSS: {
    label: YEARLY_DRAW, format: 'dollar', epsilon: DOLLAR,
    compute: I => steadyStateNetDraw(calcProjection(I), I),
  },
  grossDraw: {
    label: YEARLY_NEED, format: 'dollar', epsilon: DOLLAR,
    compute: I => retirementDrawPreSS(I).total,
  },
  annualNeed: {
    label: YEARLY_NEED, format: 'dollar', epsilon: DOLLAR,
    compute: I => annualNeedPreSS(I).total,
  },
  portfolioAt90: {
    label: 'Portfolio at age 90', format: 'dollar', epsilon: DOLLAR,
    compute: I => rowAtAge(calcProjection(I), 90).combined,
  },
  drawNow: {
    label: DRAW_THIS_YEAR, format: 'dollar', epsilon: DOLLAR,
    compute: I => calcProjection(I)[0].netDraw,
  },
  portfolioAtEnd: {
    label: PORTFOLIO_AT_END, format: 'dollar', epsilon: DOLLAR,
    compute: I => { const proj = calcProjection(I); return proj[proj.length - 1].combined },
  },
  emergencyMonths: {
    label: 'Emergency fund', format: 'months', epsilon: RATIO,
    compute: I => emergencyFund(I).months ?? NaN,
  },
  p1PreTaxNow: { label: 'Person 1\'s pre-tax accounts today', format: 'dollar', epsilon: DOLLAR, compute: I => accountGroupToday(I, 'p1', 'preTax') },
  p1RothNow: { label: 'Person 1\'s Roth accounts today', format: 'dollar', epsilon: DOLLAR, compute: I => accountGroupToday(I, 'p1', 'roth') },
  p1TaxableNow: { label: 'Person 1\'s taxable account today', format: 'dollar', epsilon: DOLLAR, compute: I => accountGroupToday(I, 'p1', 'taxable') },
  p2PreTaxNow: { label: 'Person 2\'s pre-tax accounts today', format: 'dollar', epsilon: DOLLAR, compute: I => accountGroupToday(I, 'p2', 'preTax') },
  p2RothNow: { label: 'Person 2\'s Roth accounts today', format: 'dollar', epsilon: DOLLAR, compute: I => accountGroupToday(I, 'p2', 'roth') },
  p2TaxableNow: { label: 'Person 2\'s taxable account today', format: 'dollar', epsilon: DOLLAR, compute: I => accountGroupToday(I, 'p2', 'taxable') },
  taxNet: {
    label: `Yearly need ${AFTER_SS}`, format: 'dollar', epsilon: DOLLAR,
    compute: I => needAfterSS(I).net,
  },
  survivorSpend: {
    label: 'Survivor annual spend', format: 'dollar', epsilon: DOLLAR,
    compute: I => survivorSpendOf(I).value,
  },
  homeMonthlyPI: {
    label: 'Monthly P&I', format: 'dollar', epsilon: 0.005,
    compute: I => homeParts(I).totalMonthly,
  },
  homeMonthlyPayment: {
    label: 'Monthly mortgage payment', format: 'dollar', epsilon: 0.005,
    compute: I => homeParts(I).monthlyPayment,
  },
  homeMonthlyHold: {
    label: 'Monthly cost to hold', format: 'dollar', epsilon: 0.005,
    compute: I => homeParts(I).monthlyHold,
  },
  homeAnnualCarry: {
    label: 'Annual carry cost', format: 'dollar', epsilon: 0.005,
    compute: I => homeParts(I).annualCarry,
  },
  homeTotalInterest: {
    label: 'Total interest paid', format: 'dollar', epsilon: 0.005,
    compute: I => { const h = homeParts(I); return h.extra > 0 ? h.accelInterest : h.stdInterest },
  },
  homeEquityRetire: {
    label: 'Home equity at retirement', format: 'dollar', epsilon: DOLLAR,
    compute: I => retirementRow(calcProjection(I.homeKeepAtRetire ? I : { ...I, homeKeepAtRetire: 1 }), I.p1RetireAge).homeEquity,
  },
  rothAnnualConversion: {
    label: 'Annual conversion', format: 'dollar', epsilon: DOLLAR,
    compute: I => rothLadder(I, calcProjection(I)).headlineConvAmt,
  },
  rothTotalTax: {
    label: 'Total tax cost of the ladder', format: 'dollar', epsilon: DOLLAR,
    compute: I => rothLadder(I, calcProjection(I)).totalTax,
  },
  rothEffectiveTax: {
    label: 'Effective tax rate on conversions', format: 'pct', epsilon: RATIO,
    compute: I => rothLadder(I, calcProjection(I)).effRate,
  },
  acaMagi: {
    label: 'Estimated MAGI', format: 'dollar', epsilon: DOLLAR,
    compute: I => acaHeadline(I, calcProjection(I)).sub.magi,
  },
  acaFpl: {
    label: 'Federal poverty level', format: 'dollar', epsilon: DOLLAR,
    compute: I => acaHeadline(I, calcProjection(I)).sub.fpl,
  },
  acaFplPct: {
    label: 'MAGI as a share of the poverty level', format: 'pct', epsilon: RATIO,
    compute: I => acaHeadline(I, calcProjection(I)).sub.fplPct,
  },
  acaMaxContribPct: {
    label: 'Required contribution as a share of MAGI', format: 'pct', epsilon: RATIO,
    compute: I => acaHeadline(I, calcProjection(I)).sub.maxContribPct,
  },
  acaMaxContrib: {
    label: 'Maximum annual out-of-pocket', format: 'dollar', epsilon: DOLLAR,
    compute: I => acaHeadline(I, calcProjection(I)).sub.maxContrib,
  },
  acaBenchmark: {
    label: 'Second-cheapest Silver plan (benchmark)', format: 'dollar', epsilon: DOLLAR,
    compute: I => acaHeadline(I, calcProjection(I)).sub.benchmarkPremium,
  },
  acaSubsidy: {
    label: 'Estimated ACA subsidy', format: 'dollar', epsilon: DOLLAR,
    compute: I => acaHeadline(I, calcProjection(I)).sub.subsidy ?? NaN,
  },
  acaNetPremium: {
    label: 'Net premium after subsidy', format: 'dollar', epsilon: DOLLAR,
    compute: I => { const s = acaHeadline(I, calcProjection(I)).sub; return s.netPremium === null ? s.benchmarkPremium : s.netPremium },
  },
  acaBridgeTotal: {
    label: 'Premiums before Medicare', format: 'dollar', epsilon: DOLLAR,
    compute: I => acaHeadline(I, calcProjection(I)).totalBridge,
  },
  survivorSSMax: {
    label: 'Survivor SS benefit, up to', format: 'dollar', epsilon: DOLLAR,
    compute: I => Math.max(I.p1SS || 0, I.p2SS || 0),
  },
  p1DiesSurvivorSS: {
    label: 'Survivor benefit if Person 1 passes', format: 'dollar', epsilon: DOLLAR,
    compute: I => survivorScenario(I, calcProjection(I), 'p1').ss.result,
  },
  p2DiesSurvivorSS: {
    label: 'Survivor benefit if Person 2 passes', format: 'dollar', epsilon: DOLLAR,
    compute: I => survivorScenario(I, calcProjection(I), 'p2').ss.result,
  },
  p1DiesYear1Draw: {
    label: 'Survivor year-1 draw if Person 1 passes', format: 'dollar', epsilon: DOLLAR,
    compute: I => survivorScenario(I, calcProjection(I), 'p1').draw,
  },
  p2DiesYear1Draw: {
    label: 'Survivor year-1 draw if Person 2 passes', format: 'dollar', epsilon: DOLLAR,
    compute: I => survivorScenario(I, calcProjection(I), 'p2').draw,
  },
  p1PIA: { label: 'Person 1\'s benefit at full retirement age (PIA)', format: 'dollar', epsilon: DOLLAR, compute: I => ssPIAParts(I, 'p1').piaRounded },
  p2PIA: { label: 'Person 2\'s benefit at full retirement age (PIA)', format: 'dollar', epsilon: DOLLAR, compute: I => ssPIAParts(I, 'p2').piaRounded },
  p1SSAtOptimal: { label: 'Person 1\'s benefit at the optimal claiming age', format: 'dollar', epsilon: DOLLAR, compute: I => optimalClaimRow(ssClaimSweepForPlan(I, 'p1'))?.annual ?? NaN },
  p2SSAtOptimal: { label: 'Person 2\'s benefit at the optimal claiming age', format: 'dollar', epsilon: DOLLAR, compute: I => optimalClaimRow(ssClaimSweepForPlan(I, 'p2'))?.annual ?? NaN },
}
