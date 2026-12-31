import { calcProjection } from '../calc/engine'
import { VARIANT_KEYS, conservativeSwrNode, variantAnnualNode, variantFundedNode, variantSurplusNode, variantTargetNode, type VariantKey } from '../calc/trace/variantParts'
import { accountGroupRetireNode, debtPaymentsNode, debtTotalNode, emergencyCashNode, emergencyTargetNode, lifeExpensesNode, oneMoreYearNode, personPortfolioNode } from '../calc/trace/dashboardParts'
import type { VariantTraceId, AccountRetireId } from '../calc/trace/metrics'
import { traceCoastFIRE } from '../calc/trace/coastTree'
import { TRACE_METRICS, type TraceId, type TraceMetric } from '../calc/trace/metrics'
import {
  traceP1PIA, traceP2PIA, traceP1SSAtOptimal, traceP2SSAtOptimal, traceSurvivorSSMax, traceP1DiesSurvivorSS, traceP2DiesSurvivorSS, traceP1DiesYear1Draw, traceP2DiesYear1Draw, traceAcaBenchmark, traceAcaBridgeTotal, traceAcaFpl, traceAcaFplPct, traceAcaMagi, traceAcaMaxContrib, traceAcaMaxContribPct, traceAcaNetPremium, traceAcaSubsidy, traceRothAnnualConversion, traceRothEffectiveTax, traceRothTotalTax, traceHomeAnnualCarry, traceHomeEquityRetire, traceHomeMonthlyPI, traceHomeMonthlyPayment, traceHomeMonthlyHold, traceHomeTotalInterest, traceAccountGroup, traceAnnualNeed, traceRetSurplus, traceBridgeTarget, traceEmergencyMonths, traceGrossDraw, traceNetDrawPostSS, tracePortfolioAt90, traceDrawNow, tracePortfolioAtEnd, traceSurvivorSpend, traceTaxNet, traceCoastProgress, traceCoastSurplus, traceRetTargetGross, traceNetWorth, traceSavingsRate, traceFireTarget, traceFundedNow, traceSurplusNow, tracePortfolioAtRetirement, tracePortfolioNow,
  traceRealReturn, traceRealReturnRetire, traceRetFunded, traceSSTarget, traceWithdrawalRate,
} from '../calc/trace/trees'
import type { TraceNode } from '../calc/trace/types'
import type { FireInputs } from '../types/index'

export interface TraceEntry extends TraceMetric {
  /** The number as a tree of its terms, with the plan's own values. */
  tree: (I: FireInputs) => TraceNode
}

const entry = (id: TraceId, tree: (I: FireInputs) => TraceNode): TraceEntry => ({ ...TRACE_METRICS[id], tree })

const variantEntries = (k: VariantKey): Record<VariantTraceId, TraceEntry> => ({
  [`${k}Target`]: entry(`${k}Target`, I => variantTargetNode(I, calcProjection(I), k)),
  [`${k}Funded`]: entry(`${k}Funded`, I => variantFundedNode(I, calcProjection(I), k)),
  [`${k}Surplus`]: entry(`${k}Surplus`, I => variantSurplusNode(I, calcProjection(I), k)),
} as Record<VariantTraceId, TraceEntry>)

const accountRetireEntries = (): Record<AccountRetireId, TraceEntry> => Object.fromEntries(
  (['p1', 'p2'] as const).flatMap(p => ([['PreTax', 'preTax'], ['Roth', 'roth'], ['Taxable', 'taxable']] as const).map(([suffix, group]) => [
    `${p}${suffix}Ret`, entry(`${p}${suffix}Ret` as AccountRetireId, I => accountGroupRetireNode(I, calcProjection(I), p, group)),
  ])),
) as Record<AccountRetireId, TraceEntry>

export const TRACES: Record<TraceId, TraceEntry> = {
  ...(Object.assign({}, ...VARIANT_KEYS.map(variantEntries)) as Record<VariantTraceId, TraceEntry>),
  ...accountRetireEntries(),
  leanAnnual: entry('leanAnnual', I => variantAnnualNode(I, 'lean')),
  chubbyAnnual: entry('chubbyAnnual', I => variantAnnualNode(I, 'chubby')),
  fatAnnual: entry('fatAnnual', I => variantAnnualNode(I, 'fat')),
  conservativeSwr: entry('conservativeSwr', I => conservativeSwrNode(I)),
  emergencyCash: entry('emergencyCash', I => emergencyCashNode(I)),
  emergencyTarget: entry('emergencyTarget', I => emergencyTargetNode(I)),
  p1PortfolioNow: entry('p1PortfolioNow', I => personPortfolioNode(I, calcProjection(I), 'p1')),
  p2PortfolioNow: entry('p2PortfolioNow', I => personPortfolioNode(I, calcProjection(I), 'p2')),
  omyTotal: entry('omyTotal', I => oneMoreYearNode(I, calcProjection(I))),
  debtTotal: entry('debtTotal', I => debtTotalNode(I)),
  debtPayments: entry('debtPayments', I => debtPaymentsNode(I)),
  lifeExpTotal: entry('lifeExpTotal', I => lifeExpensesNode(I)),
  coastFire: entry('coastFire', I => traceCoastFIRE(I, calcProjection(I))),
  fireTarget: entry('fireTarget', I => traceFireTarget(I, calcProjection(I))),
  portfolioNow: entry('portfolioNow', I => tracePortfolioNow(I, calcProjection(I))),
  coastProgress: entry('coastProgress', I => traceCoastProgress(I, calcProjection(I))),
  portfolioAtRetirement: entry('portfolioAtRetirement', I => tracePortfolioAtRetirement(I, calcProjection(I))),
  realReturn: entry('realReturn', I => traceRealReturn(I)),
  realReturnRetire: entry('realReturnRetire', I => traceRealReturnRetire(I)),
  withdrawalRate: entry('withdrawalRate', I => traceWithdrawalRate(I, calcProjection(I))),
  ssTarget: entry('ssTarget', I => traceSSTarget(I)),
  bridgeTarget: entry('bridgeTarget', I => traceBridgeTarget(I)),
  fundedNow: entry('fundedNow', I => traceFundedNow(I, calcProjection(I))),
  retFunded: entry('retFunded', I => traceRetFunded(I, calcProjection(I))),
  netWorth: entry('netWorth', I => traceNetWorth(I, calcProjection(I))),
  savingsRate: entry('savingsRate', I => traceSavingsRate(I)),
  coastSurplus: entry('coastSurplus', I => traceCoastSurplus(I, calcProjection(I))),
  retTargetGross: entry('retTargetGross', I => traceRetTargetGross(I, calcProjection(I))),
  surplusNow: entry('surplusNow', I => traceSurplusNow(I, calcProjection(I))),
  retSurplus: entry('retSurplus', I => traceRetSurplus(I, calcProjection(I))),
  netDrawPostSS: entry('netDrawPostSS', I => traceNetDrawPostSS(I, calcProjection(I))),
  grossDraw: entry('grossDraw', I => traceGrossDraw(I)),
  annualNeed: entry('annualNeed', I => traceAnnualNeed(I)),
  portfolioAt90: entry('portfolioAt90', I => tracePortfolioAt90(I, calcProjection(I))),
  drawNow: entry('drawNow', I => traceDrawNow(calcProjection(I))),
  portfolioAtEnd: entry('portfolioAtEnd', I => tracePortfolioAtEnd(I, calcProjection(I))),
  emergencyMonths: entry('emergencyMonths', I => traceEmergencyMonths(I)),
  p1PreTaxNow: entry('p1PreTaxNow', I => traceAccountGroup(I, calcProjection(I), 'p1', 'preTax')),
  p1RothNow: entry('p1RothNow', I => traceAccountGroup(I, calcProjection(I), 'p1', 'roth')),
  p1TaxableNow: entry('p1TaxableNow', I => traceAccountGroup(I, calcProjection(I), 'p1', 'taxable')),
  p2PreTaxNow: entry('p2PreTaxNow', I => traceAccountGroup(I, calcProjection(I), 'p2', 'preTax')),
  p2RothNow: entry('p2RothNow', I => traceAccountGroup(I, calcProjection(I), 'p2', 'roth')),
  taxNet: entry('taxNet', I => traceTaxNet(I)),
  survivorSpend: entry('survivorSpend', I => traceSurvivorSpend(I)),
  homeMonthlyPI: entry('homeMonthlyPI', I => traceHomeMonthlyPI(I)),
  homeMonthlyPayment: entry('homeMonthlyPayment', I => traceHomeMonthlyPayment(I)),
  homeMonthlyHold: entry('homeMonthlyHold', I => traceHomeMonthlyHold(I)),
  homeAnnualCarry: entry('homeAnnualCarry', I => traceHomeAnnualCarry(I)),
  homeTotalInterest: entry('homeTotalInterest', I => traceHomeTotalInterest(I)),
  homeEquityRetire: entry('homeEquityRetire', I => traceHomeEquityRetire(I)),
  rothAnnualConversion: entry('rothAnnualConversion', I => traceRothAnnualConversion(I, calcProjection(I))),
  rothTotalTax: entry('rothTotalTax', I => traceRothTotalTax(I, calcProjection(I))),
  rothEffectiveTax: entry('rothEffectiveTax', I => traceRothEffectiveTax(I, calcProjection(I))),
  acaMagi: entry('acaMagi', I => traceAcaMagi(I, calcProjection(I))),
  acaFpl: entry('acaFpl', I => traceAcaFpl(I, calcProjection(I))),
  acaFplPct: entry('acaFplPct', I => traceAcaFplPct(I, calcProjection(I))),
  acaMaxContribPct: entry('acaMaxContribPct', I => traceAcaMaxContribPct(I, calcProjection(I))),
  acaMaxContrib: entry('acaMaxContrib', I => traceAcaMaxContrib(I, calcProjection(I))),
  acaBenchmark: entry('acaBenchmark', I => traceAcaBenchmark(I, calcProjection(I))),
  acaSubsidy: entry('acaSubsidy', I => traceAcaSubsidy(I, calcProjection(I))),
  acaNetPremium: entry('acaNetPremium', I => traceAcaNetPremium(I, calcProjection(I))),
  acaBridgeTotal: entry('acaBridgeTotal', I => traceAcaBridgeTotal(I, calcProjection(I))),
  survivorSSMax: entry('survivorSSMax', I => traceSurvivorSSMax(I)),
  p1DiesSurvivorSS: entry('p1DiesSurvivorSS', I => traceP1DiesSurvivorSS(I, calcProjection(I))),
  p2DiesSurvivorSS: entry('p2DiesSurvivorSS', I => traceP2DiesSurvivorSS(I, calcProjection(I))),
  p1DiesYear1Draw: entry('p1DiesYear1Draw', I => traceP1DiesYear1Draw(I, calcProjection(I))),
  p2DiesYear1Draw: entry('p2DiesYear1Draw', I => traceP2DiesYear1Draw(I, calcProjection(I))),
  p1PIA: entry('p1PIA', I => traceP1PIA(I)),
  p2PIA: entry('p2PIA', I => traceP2PIA(I)),
  p1SSAtOptimal: entry('p1SSAtOptimal', I => traceP1SSAtOptimal(I)),
  p2SSAtOptimal: entry('p2SSAtOptimal', I => traceP2SSAtOptimal(I)),
  p2TaxableNow: entry('p2TaxableNow', I => traceAccountGroup(I, calcProjection(I), 'p2', 'taxable')),
}

/** Two readings agree when both are undefined or within the metric's epsilon. */
export const sameValue = (a: number, b: number, epsilon: number): boolean =>
  (Number.isNaN(a) && Number.isNaN(b)) || Math.abs(a - b) < epsilon
