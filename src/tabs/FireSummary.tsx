import React, { useMemo } from 'react'
import type { TabProps } from '../types/index'
import { calcProjection, p1HasRetired, realRet, fireNum, planCoastFIRE, coastTargetAt, calcBridgeAdjustedFireTarget, steadyStateNetDraw, retirementRow, retirementDrawPreSS, rowAtAge, needAfterSS } from '../calc/engine'
import { fmtK, fmt$, fmtPct, fmtApprox, fmtRate, fmtSuccess, fmtWholePct } from '../format/index'
import { KPI } from '../components/KPI'
import { CardTitle } from '../components/CardTitle'
import { StatRow, Divider } from '../components/StatRow'
import { TabDescription } from '../components/TabDescription'
import { useMonteCarloWorker } from '../hooks/useMonteCarloWorker'
import { useReturnModel } from '../state/returnModel'
import { assumedSwings } from './returnModelFacts'
import { MC_DEFAULT_ITERATIONS, MC_OK_THRESHOLD, MEDICARE_ELIGIBLE_AGE } from '../constants/financial'
import { buildEarliestFireTip } from '../utils/earliestFireTip'
import { buildCoastTip } from '../utils/coastTip'
import { ageReaching, ageReachingBeforeSS, atRate, buildAfterSSTargetTip, buildTargetTip, targetLabel } from '../utils/targetText'
import { AFTER_SS, BEFORE_SS, COAST_NUMBER, FIRE_TARGET, PLAN_SUCCESS_RATE, PORTFOLIO_TODAY, YEARLY_DRAW, YEARLY_NEED, noAgeReaches, reachedAt } from '../utils/terms'
import { FUNDED_TONE_TIP, fundedTone } from '../utils/fundedTone'
import { successTone } from '../utils/successTone'
import { netDrawTone, netDrawToneTip } from '../utils/netDrawTone'
import { TraceValue } from '../trace/TraceValue'
import { SpendingLevels } from './fire/SpendingLevels'
import { dollarYear } from '../state/defaults'

const ssLabel = (name: string, claimAge: number): string => (claimAge > 0 ? `${name} SS at ${claimAge}` : `${name} SS`)

export function FireSummary({ inputs: I, earliestFire }: TabProps): React.JSX.Element {
  const proj          = useMemo(() => calcProjection(I), [I])
  const fnNet         = useMemo(() => fireNum(I), [I])
  const bridge        = useMemo(() => calcBridgeAdjustedFireTarget(I), [I])
  const coast         = useMemo(() => planCoastFIRE(I, proj), [I, proj])
  const earliestFIRE  = earliestFire?.age ?? null
  const earliestBar   = Math.round((earliestFire?.threshold ?? MC_OK_THRESHOLD) * 100)
  const retired = p1HasRetired(I)
  const retiredYears = (I.p1Age || 0) - I.p1RetireAge
  const now     = proj[0]
  const fn      = now.fireTarget
  const retRow  = retirementRow(proj, I.p1RetireAge)
  const age90   = rowAtAge(proj, 90)
  const p2on    = I.p2Enabled !== 0
  const retDraw = retirementDrawPreSS(I)
  const p1hcRet = retDraw.p1hc
  const p2hcRet = retDraw.p2hc

  const realAccum  = realRet(I, 'accum')
  const realRetire = realRet(I, 'retire')
  const netDrawPostSS = steadyStateNetDraw(proj, I)
  const effRate = retRow.combined > 0 ? retRow.netDraw / retRow.combined : null
  const fundedNow = now.pctFunded
  const retFunded = retRow.pctFunded
  const surplusNow = now.combined - fn
  // This screen always reads the assumed run, whatever the Returns switch shows elsewhere, and says so once they differ.
  const { result: mc, loading: mcLoading } = useMonteCarloWorker(I, MC_DEFAULT_ITERATIONS)
  const [returnModel] = useReturnModel()
  const onAssumed = returnModel === 'assumed' ? '' : ' · assumed returns'

  const tipEarliestFIRE = buildEarliestFireTip(I, earliestFire)
  const tipSuccess = `The share of ${MC_DEFAULT_ITERATIONS.toLocaleString('en-US')} simulated markets that fund every year of the plan. It is the same simulation as on the Dashboard, on assumed returns.`
  const tipPortfolioAtRetire = retired ? (p2on ? `${I.p1Name} ${fmtK(now.p1Total)} + ${I.p2Name} ${fmtK(now.p2Total)}` : `${I.p1Name} ${fmtK(now.p1Total)}`) : p2on
    ? `${I.p1Name} ${fmtK(retRow.p1Total)} + ${I.p2Name} ${fmtK(retRow.p2Total)} projected for the day ${I.p1Name} retires at ${I.p1RetireAge}, before that year's withdrawals`
    : `${I.p1Name} ${fmtK(retRow.p1Total)} projected for the day they retire at ${I.p1RetireAge}, before that year's withdrawals`
  const tipAge90 = `Projected from ${fmtK(retRow.combined)} ${retired ? 'today' : 'at retirement'}, drawing ${fmtK(retRow.netDraw)}/yr at ${fmtPct(I.returnRetire)} nominal return every year through age ${age90.p1age}. The simulated markets on Sequence Risk and Compare give a middle outcome that is usually lower.`

  const p1Medicare = now.p1age >= MEDICARE_ELIGIBLE_AGE
  const p2Medicare = now.p2age >= MEDICARE_ELIGIBLE_AGE
  const p1HcToday = `${fmt$((p1Medicare ? I.p1MedicareCost : I.p1HCCost) || 0)} ${I.p1Name} ${p1Medicare ? 'Medicare' : 'HC'}`
  const p2HcToday = `${fmt$((p2Medicare ? I.p2MedicareCost : I.p2HCCost) || 0)} ${I.p2Name} ${p2Medicare ? 'Medicare' : 'HC'}`
  const tipGrossTarget = `(${fmt$(I.annualSpend)} spend + ${p1HcToday}${p2on ? ` + ${p2HcToday}` : ''}) ÷ ${fmtRate(I.swr)} withdrawal rate. Healthcare switches to the Medicare cost at ${MEDICARE_ELIGIBLE_AGE}. The growth charts and the Projection table use this target, with healthcare grown each year.`
  const needSS         = needAfterSS(I)
  const tipSSTarget    = `(${fmt$(I.annualSpend)} spend + ${fmt$(I.p1MedicareCost)}${p2on ? ` + ${fmt$(I.p2MedicareCost)}` : ''} Medicare − ${fmt$(needSS.p1SS)} ${I.p1Name} SS${p2on ? ` − ${fmt$(needSS.p2SS)} ${I.p2Name} SS` : ''}) ÷ ${fmtRate(I.swr)}.`
  const tipTarget = buildTargetTip(I, now)
  const tipAfterSS = buildAfterSSTargetTip(I)
  const bridgeSpan = bridge.bridgeYears === 1 ? 'year' : `${bridge.bridgeYears} years`
  const tipBridgePremium = `Today's cost, at ${fmtPct(realRetire)} a year after inflation, of drawing more until Social Security and Medicare start. It comes from pre-Medicare healthcare and the wait for Social Security.`
  const tipRealAccum = `(1 + ${fmtPct(I.returnAccum)}) ÷ (1 + ${fmtPct(I.inflation)} inflation) − 1 = ${fmtPct(realAccum)}`
  const tipRealRetire = `(1 + ${fmtPct(I.returnRetire)}) ÷ (1 + ${fmtPct(I.inflation)} inflation) − 1 = ${fmtPct(realRetire)}`
  const tipCoastNum = buildCoastTip(I, coastTargetAt(I, proj), coast)
  const tipGrossDraw = p2on
    ? `${fmt$(I.annualSpend)} spend + ${fmt$(p1hcRet)} ${I.p1Name} HC + ${fmt$(p2hcRet)} ${I.p2Name} HC`
    : `${fmt$(I.annualSpend)} spend + ${fmt$(p1hcRet)} ${I.p1Name} HC`
  const tipNetDraw = `${p2on
    ? `Portfolio draw in the first projected year both partners have claimed SS (${I.p1Name} at ${I.p1SSAge}, ${I.p2Name} at ${I.p2SSAge}) — spend + healthcare + taxes − SS, taken from the projection so it reflects your actual claiming ages rather than assuming both benefits start at retirement.`
    : `Portfolio draw in the first projected year after ${I.p1Name} has claimed SS at ${I.p1SSAge} — spend + healthcare + taxes − SS, taken from the projection so it reflects your actual claiming age.`} ${netDrawToneTip(I)}`
  const tipEffRate = effRate !== null
    ? `${fmtK(retRow.netDraw)}/yr draw ÷ ${fmtK(retRow.combined)} portfolio = ${fmtPct(effRate)}. Your withdrawal rate is ${fmtRate(I.swr)}.`
    : `Net annual draw ÷ portfolio${retired ? '' : ' at retirement'}. Your withdrawal rate is ${fmtRate(I.swr)}.`

  return (
    <div>
      <TabDescription tab="fire" />
      <div className="sec kpis">
        {retired ? (
        <KPI label={p2on ? `Retired (${I.p1Name})` : 'Retired'} value={`Age ${I.p1RetireAge}`} sub={retiredYears <= 0 ? 'this year' : `${retiredYears} yr${retiredYears === 1 ? '' : 's'} ago`} />
        ) : (
        <KPI label={`Can retire at (${earliestBar}% success)`}
          value={earliestFIRE !== null ? <TraceValue id="earliestFire" inputs={I} displayed={earliestFIRE - (I.p1Age || 0)} mode="normal">{earliestFIRE}</TraceValue> : earliestFire ? '—' : '…'}
          color={!earliestFire ? '' : earliestFIRE === null ? 'red' : earliestFIRE <= I.p1RetireAge ? 'green' : 'amber'}
          sub={earliestFIRE !== null ? `planned ${I.p1RetireAge}${earliestFire?.successRate != null ? ` · ${fmtSuccess(earliestFire.successRate)} success at ${earliestFIRE}` : ''}${onAssumed}` : earliestFire ? `${noAgeReaches(earliestBar / 100)}${onAssumed}` : 'calculating'}
          tip={tipEarliestFIRE} />
        )}
        <KPI label={PLAN_SUCCESS_RATE}
          value={mc ? <TraceValue id="planSuccess" inputs={I} displayed={mc.successRate} mode="normal">{fmtSuccess(mc.successRate)}</TraceValue> : mcLoading ? '…' : '—'}
          color={!mc ? '' : successTone(mc.successRate)}
          sub={mc ? `${mc.successRate >= MC_OK_THRESHOLD ? 'clears' : 'below'} the ${Math.round(MC_OK_THRESHOLD * 100)}% bar · assumes ${assumedSwings(I)}${onAssumed}` : mcLoading ? 'calculating' : 'no data'}
          tip={retired ? tipEarliestFIRE : tipSuccess} />
        <KPI label={retired ? PORTFOLIO_TODAY : 'Portfolio at retirement'} value={<TraceValue id="portfolioAtRetirement" inputs={I} displayed={retRow.combined}>{retired ? fmtK(retRow.combined) : fmtApprox(retRow.combined)}</TraceValue>} color={fundedTone(retFunded)} sub={<><TraceValue id="retFunded" inputs={I} displayed={retFunded}>{fmtWholePct(retFunded)}</TraceValue> funded {BEFORE_SS}, {atRate(I)}</>}
          tip={tipPortfolioAtRetire} />
        <KPI label={`Portfolio at age ${age90.p1age}`}  value={<TraceValue id="portfolioAt90" inputs={I} displayed={age90.combined}>{fmtApprox(age90.combined)}</TraceValue>} color={age90.combined > 0 ? 'green' : 'red'} sub={`average returns every year · ${dollarYear(I)} dollars`}
          tip={tipAge90} />
      </div>
      <div className="g2 sec">
        <div className="card">
          <CardTitle>Portfolio sustainability</CardTitle>
          <div className="note" style={{ marginBottom: 10 }}>
            A FIRE target is your yearly need divided by your {fmtRate(I.swr)} withdrawal rate. It leaves out swings in returns, most taxes and plan length, which the success rate counts, so the two can differ.
          </div>
          <StatRow label={PORTFOLIO_TODAY} value={<TraceValue id="portfolioNow" inputs={I} displayed={now.combined}>{fmtK(now.combined)}</TraceValue>} color="accent" />
          <StatRow label="Funded today" value={<TraceValue id="fundedNow" inputs={I} displayed={fundedNow}>{fmtWholePct(fundedNow)}</TraceValue>} sub={`${BEFORE_SS}, ${atRate(I)}`} color={fundedTone(fundedNow)} tip={`${tipTarget} ${FUNDED_TONE_TIP}`} />
          <StatRow label={surplusNow >= 0 ? 'Above target today' : 'Still needed today'} value={<TraceValue id="surplusNow" inputs={I} displayed={surplusNow}>{fmtApprox(Math.abs(surplusNow))}</TraceValue>} color={surplusNow >= 0 ? 'green' : 'amber'} />
          <StatRow label={`${FIRE_TARGET} today, ${BEFORE_SS}`} value={<TraceValue id="fireTarget" inputs={I} displayed={fn}>{fmtApprox(fn)}</TraceValue>} sub={reachedAt(ageReachingBeforeSS(proj), I.p1Age || 0, retired)} tip={tipGrossTarget} />
          {!retired && <StatRow label={`${FIRE_TARGET} at ${retRow.p1age}, ${BEFORE_SS}`} value={<TraceValue id="retTargetGross" inputs={I} displayed={retRow.fireTarget}>{fmtApprox(retRow.fireTarget)}</TraceValue>} tip={buildTargetTip(I, retRow)} />}
          <Divider />
          <StatRow label={`${targetLabel(I)}, ${AFTER_SS}`} value={<TraceValue id="bridgeTarget" inputs={I} displayed={bridge.target}>{fmtApprox(bridge.target)}</TraceValue>} sub={bridge.target > 0 ? reachedAt(ageReaching(proj, bridge.target), I.p1Age || 0, retired) : undefined} tip={tipAfterSS} />
          <StatRow label="↳ Once Social Security and Medicare have started" value={<TraceValue id="ssTarget" inputs={I} displayed={fnNet}>{fmtApprox(fnNet)}</TraceValue>} color="text3" tip={tipSSTarget} />
          {bridge.bridgePremium > 0 && <StatRow label={`↳ For the ${bridgeSpan} before that`} value={fmtApprox(bridge.bridgePremium)} color="text3" tip={tipBridgePremium} />}
          <StatRow label="Growth after inflation, while working"  value={<TraceValue id="realReturn" inputs={I} displayed={realAccum}>{fmtPct(realAccum)}</TraceValue>} tip={tipRealAccum} />
          <StatRow label="Growth after inflation, once retired"  value={<TraceValue id="realReturnRetire" inputs={I} displayed={realRetire}>{fmtPct(realRetire)}</TraceValue>} tip={tipRealRetire} />
          {!retired && (<>
          <Divider />
          <StatRow label={COAST_NUMBER}  value={<TraceValue id="coastFire" inputs={I} displayed={coast}>{fmtApprox(coast)}</TraceValue>} sub={BEFORE_SS} tip={tipCoastNum} />
          <StatRow label="CoastFIRE"  value={now.combined >= coast ? 'Reached' : 'In progress'} color={now.combined >= coast ? 'green' : 'amber'} />
          </>)}
        </div>
        <div className="card">
          <CardTitle>{retired ? 'Retirement income breakdown' : p2on ? `Retirement income breakdown (when ${I.p1Name} retires)` : 'Retirement income breakdown (at retirement)'}</CardTitle>
          <StatRow label={`Annual spend (${dollarYear(I)} $)`}     value={fmt$(I.annualSpend)} />
          <StatRow label={`${I.p1Name} healthcare`}  value={fmt$(p1hcRet)} />
          {p2on && <StatRow label={`${I.p2Name} healthcare`}  value={fmt$(p2hcRet)} />}
          <StatRow label={YEARLY_NEED}  value={<TraceValue id="grossDraw" inputs={I} displayed={retDraw.total}>{fmt$(retDraw.total)}</TraceValue>} color="amber" tip={tipGrossDraw} />
          <Divider />
          <StatRow label={ssLabel(I.p1Name, I.p1SSAge)} value={I.p1SS > 0 ? `${fmt$(I.p1SS)}/yr` : '—'} color={I.p1SS > 0 ? 'green' : 'text3'} />
          {p2on && <StatRow label={ssLabel(I.p2Name, I.p2SSAge)} value={I.p2SS > 0 ? `${fmt$(I.p2SS)}/yr` : '—'} color={I.p2SS > 0 ? 'green' : 'text3'} />}
          <StatRow label={YEARLY_DRAW} value={<TraceValue id="netDrawPostSS" inputs={I} displayed={netDrawPostSS}>{fmtApprox(netDrawPostSS)}</TraceValue>} color={netDrawTone(proj, I)} tip={tipNetDraw} />
          <Divider />
          <StatRow label="Effective withdrawal rate" value={effRate !== null ? <TraceValue id="withdrawalRate" inputs={I} displayed={effRate}>{fmtPct(effRate)}</TraceValue> : '—'} sub={`${retired ? 'this year' : 'first year of retirement'}, against your ${fmtRate(I.swr)}`} color={effRate !== null && effRate <= I.swr ? 'green' : 'amber'} tip={tipEffRate} />
        </div>
      </div>
      <SpendingLevels inputs={I} proj={proj} earliestFire={earliestFire} />
    </div>
  )
}
