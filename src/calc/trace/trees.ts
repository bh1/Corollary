import { BEFORE_SS, FIRE_TARGET } from '../../utils/terms.js'
import type { CalcInputs, ProjectionRow } from '../../types/index.js'
import { planCoastFIRE, retirementBalanceIndex, retirementIndex, retirementRow } from '../fire.js'
import { traceCoastFIRE } from './coastTree.js'
import { bridgeTargetNode, netWorthNode, portfolioNowNode, savingsRateNode, realReturnNode, retirementTargetNode, ssTargetNode, targetNode } from './parts.js'
import { ssAtOptimalNode, ssPIANode } from './ssParts.js'
import { survivorSSMaxNode, survivorSSNode, survivorYear1DrawNode } from './survivorParts.js'
import { acaBenchmarkNode, acaBridgeTotalNode, acaFplNode, acaFplPctNode, acaMagiNode, acaMaxContribNode, acaMaxContribPctNode, acaNetPremiumNode, acaSubsidyNode } from './acaParts.js'
import { acaHeadline } from '../aca.js'
import { rothAnnualConversionNode, rothEffectiveTaxNode, rothTotalTaxNode } from './rothParts.js'
import { homeAnnualCarryNode, homeEquityAtRetireNode, homeMonthlyHoldNode, homeMonthlyPaymentNode, homeMonthlyPINode, homeTotalInterestNode } from './homeParts.js'
import { accountGroupNode, needAfterSSNode, survivorSpendNode, annualNeedPreSSNode, emergencyMonthsNode, grossDrawPreSSNode, netDrawPostSSNode, drawNowNode, portfolioAt90Node, portfolioAtEndNode } from './summaryParts.js'
import { atRetirementNote, saleProceedsNodes } from './dashboardParts.js'
import type { TraceNode } from './types.js'

const RATIO_TOLERANCE = 1e-6

/** Today's FIRE target before Social Security: spending plus today's healthcare, over the withdrawal rate. */
export function traceFireTarget(I: CalcInputs, proj: readonly ProjectionRow[]): TraceNode {
  const now = proj[0]
  return targetNode(I, proj, 0, { label: `${FIRE_TARGET} today, ${BEFORE_SS}`, note: `Read from today's projection row (age ${now?.p1age}); its parts are below. Shown rounded` })
}

export function tracePortfolioNow(I: CalcInputs, proj: readonly ProjectionRow[]): TraceNode {
  return portfolioNowNode(I, proj)
}

export function traceCoastProgress(I: CalcInputs, proj: readonly ProjectionRow[]): TraceNode {
  const coast = planCoastFIRE(I, proj)
  const now = proj[0]
  return {
    id: 'coastProgress', label: 'Progress to the CoastFIRE number', value: coast > 0 ? now.combined / coast : 0, format: 'pct',
    formula: '{0} ÷ {1}',
    compute: ([portfolio, c]) => (c > 0 ? portfolio / c : 0),
    tolerance: RATIO_TOLERANCE,
    note: 'Today\'s portfolio against the CoastFIRE number',
    children: [portfolioNowNode(I, proj), traceCoastFIRE(I, proj)],
  }
}

const OPAQUE_NOTE = 'Built year by year from your balances, savings and returns, so its inputs are not listed here'

/** The portfolio the day person 1 retires: the balances at the end of the year before, plus a home sold that day. */
export function tracePortfolioAtRetirement(I: CalcInputs, proj: readonly ProjectionRow[]): TraceNode {
  const row = retirementRow(proj, I.p1RetireAge)
  const rowIndex = retirementBalanceIndex(proj, I.p1RetireAge)
  const held = proj[rowIndex]
  const p2on = I.p2Enabled !== 0
  const person = (p: 'p1' | 'p2'): TraceNode => ({
    id: `${p}AtRetirement`,
    label: `${(p === 'p1' ? I.p1Name : I.p2Name) || (p === 'p1' ? 'Person 1' : 'Person 2')}'s accounts ${rowIndex === 0 ? 'today' : `at the end of ${held.year}`}`,
    value: p === 'p1' ? held.p1Total : held.p2Total, format: 'dollar',
    source: { kind: 'projection', rowIndex, rowAge: held.p1age, column: p === 'p1' ? 'p1Total' : 'p2Total' },
    note: OPAQUE_NOTE, opaque: true,
  })
  const children = [person('p1'), ...(p2on ? [person('p2')] : []), ...saleProceedsNodes(I, proj)]
  return {
    id: 'atRetirement', label: 'Portfolio at retirement', value: row.combined, format: 'dollar',
    formula: children.map((_, i) => `{${i}}`).join(' + '),
    compute: v => v.reduce((a, b) => a + b, 0),
    tolerance: 1,
    note: atRetirementNote(I, proj),
    dependsOn: ['p2Enabled'],
    children,
  }
}

/** The retirement year's net draw ÷ the portfolio it is drawn from; undefined when the portfolio is empty. */
export function traceWithdrawalRate(I: CalcInputs, proj: readonly ProjectionRow[]): TraceNode {
  const row = retirementRow(proj, I.p1RetireAge)
  const found = retirementIndex(proj, I.p1RetireAge)
  const rowIndex = found < 0 ? proj.length - 1 : found
  return {
    id: 'withdrawalRate', label: 'Effective withdrawal rate', value: row.combined > 0 ? row.netDraw / row.combined : NaN, format: 'pct',
    formula: '{0} ÷ {1}',
    compute: ([draw, portfolio]) => (portfolio > 0 ? draw / portfolio : NaN),
    note: row.combined > 0 ? 'What the plan draws from the portfolio in the retirement year, after Social Security and other income' : 'The portfolio at retirement is zero, so there is no rate',
    children: [
      {
        id: 'netDraw', label: 'Draw in the retirement year', value: row.netDraw, format: 'dollar',
        source: { kind: 'projection', rowIndex, rowAge: row.p1age, column: 'netDraw' },
        note: OPAQUE_NOTE, opaque: true,
      },
      tracePortfolioAtRetirement(I, proj),
    ],
  }
}

export const traceRealReturn = (I: CalcInputs): TraceNode => realReturnNode(I, 'accum')
export const traceRealReturnRetire = (I: CalcInputs): TraceNode => realReturnNode(I, 'retire')

const fundedNode = (id: string, label: string, note: string, value: number, portfolio: TraceNode, target: TraceNode): TraceNode => ({
  id, label, value, format: 'pct',
  formula: '{0} ÷ {1}',
  compute: ([p, t]) => (t > 0 ? p / t : 0),
  tolerance: RATIO_TOLERANCE, note, children: [portfolio, target],
})

export const traceFundedNow = (I: CalcInputs, proj: readonly ProjectionRow[]): TraceNode =>
  fundedNode('fundedNow', 'Funded today', 'Today\'s portfolio against today\'s target before Social Security', proj[0].pctFunded, portfolioNowNode(I, proj), traceFireTarget(I, proj))

export const traceRetFunded = (I: CalcInputs, proj: readonly ProjectionRow[]): TraceNode =>
  fundedNode('retFunded', 'Funded at retirement', 'The portfolio the day you retire against that year\'s target before Social Security', retirementRow(proj, I.p1RetireAge).pctFunded, tracePortfolioAtRetirement(I, proj), retirementTargetNode(I, proj))

export const traceSSTarget = (I: CalcInputs): TraceNode => ssTargetNode(I)
export const traceBridgeTarget = (I: CalcInputs): TraceNode => bridgeTargetNode(I)

export const traceNetWorth = (I: CalcInputs, proj: readonly ProjectionRow[]): TraceNode => netWorthNode(I, proj)
export const traceSavingsRate = (I: CalcInputs): TraceNode => savingsRateNode(I)

const differenceNode = (id: string, label: string, value: number, note: string, a: TraceNode, b: TraceNode): TraceNode => ({
  id, label, value, format: 'dollar',
  formula: '{0} − {1}',
  compute: ([x, y]) => x - y,
  tolerance: 0.01, note, children: [a, b],
})

export function traceCoastSurplus(I: CalcInputs, proj: readonly ProjectionRow[]): TraceNode {
  const coast = traceCoastFIRE(I, proj)
  return differenceNode('coastSurplus', 'Portfolio against the CoastFIRE number', proj[0].combined - coast.value,
    'Negative is still needed to reach the CoastFIRE number; positive is the amount above it', portfolioNowNode(I, proj), coast)
}

export const traceRetTargetGross = (I: CalcInputs, proj: readonly ProjectionRow[]): TraceNode => retirementTargetNode(I, proj)

export const traceSurplusNow = (I: CalcInputs, proj: readonly ProjectionRow[]): TraceNode =>
  differenceNode('surplusNow', 'Portfolio today against the target', proj[0].combined - proj[0].fireTarget,
    'Negative is what is still needed; positive is the amount above the target', portfolioNowNode(I, proj), traceFireTarget(I, proj))

export function traceRetSurplus(I: CalcInputs, proj: readonly ProjectionRow[]): TraceNode {
  const row = retirementRow(proj, I.p1RetireAge)
  return differenceNode('retSurplus', 'Portfolio at retirement against the target', row.combined - row.fireTarget,
    'Negative is what is still needed; positive is the amount above the target', tracePortfolioAtRetirement(I, proj), retirementTargetNode(I, proj))
}

export const traceNetDrawPostSS = (I: CalcInputs, proj: readonly ProjectionRow[]): TraceNode => netDrawPostSSNode(I, proj)
export const traceGrossDraw = (I: CalcInputs): TraceNode => grossDrawPreSSNode(I)
export const traceAnnualNeed = (I: CalcInputs): TraceNode => annualNeedPreSSNode(I)
export const tracePortfolioAt90 = (I: CalcInputs, proj: readonly ProjectionRow[]): TraceNode => portfolioAt90Node(I, proj)
export const traceDrawNow = (proj: readonly ProjectionRow[]): TraceNode => drawNowNode(proj)
export const tracePortfolioAtEnd = (I: CalcInputs, proj: readonly ProjectionRow[]): TraceNode => portfolioAtEndNode(I, proj)
export const traceEmergencyMonths = (I: CalcInputs): TraceNode => emergencyMonthsNode(I)
export { accountGroupNode as traceAccountGroup }
export const traceTaxNet = (I: CalcInputs): TraceNode => needAfterSSNode(I)
export const traceSurvivorSpend = (I: CalcInputs): TraceNode => survivorSpendNode(I)
export const traceHomeMonthlyPI = (I: CalcInputs): TraceNode => homeMonthlyPINode(I)
export const traceHomeMonthlyPayment = (I: CalcInputs): TraceNode => homeMonthlyPaymentNode(I)
export const traceHomeMonthlyHold = (I: CalcInputs): TraceNode => homeMonthlyHoldNode(I)
export const traceHomeAnnualCarry = (I: CalcInputs): TraceNode => homeAnnualCarryNode(I)
export const traceHomeTotalInterest = (I: CalcInputs): TraceNode => homeTotalInterestNode(I)
export const traceHomeEquityRetire = (I: CalcInputs): TraceNode => homeEquityAtRetireNode(I)
export const traceRothAnnualConversion = (I: CalcInputs, proj: readonly ProjectionRow[]): TraceNode => rothAnnualConversionNode(I, proj)
export const traceRothTotalTax = (I: CalcInputs, proj: readonly ProjectionRow[]): TraceNode => rothTotalTaxNode(I, proj)
export const traceRothEffectiveTax = (I: CalcInputs, proj: readonly ProjectionRow[]): TraceNode => rothEffectiveTaxNode(I, proj)

export const traceAcaMagi = (I: CalcInputs, proj: readonly ProjectionRow[]): TraceNode => acaMagiNode(I, acaHeadline(I, proj))
export const traceAcaFpl = (I: CalcInputs, proj: readonly ProjectionRow[]): TraceNode => acaFplNode(acaHeadline(I, proj).priced)
export const traceAcaFplPct = (I: CalcInputs, proj: readonly ProjectionRow[]): TraceNode => acaFplPctNode(I, acaHeadline(I, proj))
export const traceAcaMaxContribPct = (I: CalcInputs, proj: readonly ProjectionRow[]): TraceNode => acaMaxContribPctNode(I, acaHeadline(I, proj))
export const traceAcaMaxContrib = (I: CalcInputs, proj: readonly ProjectionRow[]): TraceNode => acaMaxContribNode(I, acaHeadline(I, proj))
export const traceAcaBenchmark = (I: CalcInputs, proj: readonly ProjectionRow[]): TraceNode => acaBenchmarkNode(I, acaHeadline(I, proj))
export const traceAcaSubsidy = (I: CalcInputs, proj: readonly ProjectionRow[]): TraceNode => acaSubsidyNode(I, acaHeadline(I, proj))
export const traceAcaNetPremium = (I: CalcInputs, proj: readonly ProjectionRow[]): TraceNode => acaNetPremiumNode(I, acaHeadline(I, proj))
export const traceAcaBridgeTotal = (I: CalcInputs, proj: readonly ProjectionRow[]): TraceNode => acaBridgeTotalNode(I, acaHeadline(I, proj), proj)
export const traceSurvivorSSMax = (I: CalcInputs): TraceNode => survivorSSMaxNode(I)
export const traceP1DiesSurvivorSS = (I: CalcInputs, proj: readonly ProjectionRow[]): TraceNode => survivorSSNode(I, proj, 'p1')
export const traceP2DiesSurvivorSS = (I: CalcInputs, proj: readonly ProjectionRow[]): TraceNode => survivorSSNode(I, proj, 'p2')
export const traceP1DiesYear1Draw = (I: CalcInputs, proj: readonly ProjectionRow[]): TraceNode => survivorYear1DrawNode(I, proj, 'p1')
export const traceP2DiesYear1Draw = (I: CalcInputs, proj: readonly ProjectionRow[]): TraceNode => survivorYear1DrawNode(I, proj, 'p2')
export const traceP1PIA = (I: CalcInputs): TraceNode => ssPIANode(I, 'p1', true)
export const traceP2PIA = (I: CalcInputs): TraceNode => ssPIANode(I, 'p2', true)
export const traceP1SSAtOptimal = (I: CalcInputs): TraceNode => ssAtOptimalNode(I, 'p1')
export const traceP2SSAtOptimal = (I: CalcInputs): TraceNode => ssAtOptimalNode(I, 'p2')
