import React, { useMemo, useState } from 'react'
import { FieldRow } from '@corollary/ui'
import { useStickyState } from '../hooks/useStickyState'
import type { FireInputs, TabProps } from '../types/index'
import { calcProjection, retirementIndex, retirementRow, survivorSpendOf, survivorScenario, survivorTrajectory, survivorDeathAges, survivorPortfolioAt, lifeInsBenefitOf, lifeInsEndAgeOf } from '../calc/engine'
import { fmtK, fmtPct, tryParseValue, NOT_A_NUMBER } from '../format/index'
import { KPI } from '../components/KPI'
import { CardTitle } from '../components/CardTitle'
import { StatRow } from '../components/StatRow'
import { ChartCanvas, chartDefaults, getCC } from '../components/ChartCanvas'
import type { ChartType, TooltipItem } from 'chart.js'
import { inputsPath } from './inputs/sections'
import { TabDescription } from '../components/TabDescription'
import { TraceValue } from '../trace/TraceValue'

type Person = 'p1' | 'p2'
type Projection = ReturnType<typeof calcProjection>

function scenarioOf(I: FireInputs, proj: Projection, dies: Person, deathAge: number | undefined) {
  const S = survivorScenario(I, proj, dies, deathAge)
  const trajectory = survivorTrajectory(I, proj, dies, deathAge)
  const range = survivorDeathAges(I, proj, dies)
  return {
    S, trajectory, range,
    // Survivor portfolio at age 90, or in the plan's last year when it ends sooner
    at90: survivorPortfolioAt(S.deathIdx < 0 ? [] : proj.slice(S.deathIdx), trajectory, S.surv, 90) ?? { age: 90, portfolio: 0 },
    atRetirement: S.deathIdx === retirementIndex(proj, I.p1RetireAge),
    // The traces explain the plan's own default, not a what-if age.
    usual: !range || S.deathAge === range.usual,
  }
}
type ScenarioResult = ReturnType<typeof scenarioOf>

function SurvivorCard({ inputs: I, dies, result, onAge }: { inputs: FireInputs; dies: Person; result: ScenarioResult; onAge: (age: number | undefined) => void }): React.JSX.Element {
  const { S, range, at90, atRetirement, usual } = result
  const [note, setNote] = useState<string | null>(null)
  const name = I[`${dies}Name`]
  const survName = I[`${S.surv}Name`]
  const spend = survivorSpendOf(I).value
  const benefit = lifeInsBenefitOf(I, dies)
  const traced = (id: 'p1DiesSurvivorSS' | 'p2DiesSurvivorSS' | 'p1DiesYear1Draw' | 'p2DiesYear1Draw', value: number): React.ReactNode =>
    usual ? <TraceValue id={id} inputs={I} displayed={value}>{fmtK(value)}</TraceValue> : fmtK(value)

  function commit(raw: string) {
    if (!range) return
    if (raw.trim() === '') { setNote(null); onAge(undefined); return }
    const v = tryParseValue(raw, 'num')
    if (typeof v !== 'number') { setNote(NOT_A_NUMBER); return }
    const held = Math.min(range.max, Math.max(range.min, Math.round(v)))
    setNote(held === Math.round(v) ? null : `Held to ${held}: this scenario covers ages ${range.min} to ${range.max}.`)
    onAge(held === range.usual ? undefined : held)
  }

  return (
    <div className="card">
      <CardTitle>If {name} passes at {atRetirement ? 'retirement' : `age ${S.deathAge}`}</CardTitle>
      {range && (
        <FieldRow label={`${name}'s age at death`} value={String(S.deathAge)} inputMode="numeric" onCommit={commit} note={note ?? undefined}
          tip={`The last year ${name} is alive. Starts at the year the household retires; clear it to go back to that. ${range.min < range.usual ? 'Before retirement, the plan keeps the survivor working to their own retirement age or the household\'s retirement year, whichever comes first. ' : ''}This only changes this tab, not your plan. To change the plan, edit the life expectancy in ${inputsPath('people')}.`} />
      )}
      <StatRow label="Survivor"               value={survName} />
      <StatRow label="Survivor annual spend"  value={<TraceValue id="survivorSpend" inputs={I} displayed={spend}>{fmtK(spend)}</TraceValue>} />
      <StatRow label="Survivor SS benefit"    value={traced(`${dies}DiesSurvivorSS`, S.ss.result)} color="green" />
      {benefit > 0 && <StatRow label="Life insurance payout" value={S.payout > 0 ? fmtK(S.payout) : `None, cover ended at ${lifeInsEndAgeOf(I, dies)}`} color={S.payout > 0 ? 'green' : 'amber'}
        tip={S.payout > 0 && S.payout < benefit ? `The ${fmtK(benefit)} death benefit in today's dollars. A policy pays a fixed amount, so inflation shrinks it by the time it is paid.` : undefined} />}
      {S.earlyDraw !== null ? (
        <StatRow label="Year-1 survivor draw, after pay" value={fmtK(S.earlyDraw)} tip="What comes out of savings in the first full year after the death, net of what the survivor still puts in. Spending, healthcare, debts and tax, less the survivor's pay and any Social Security or pension. $0 means their income covers the year." />
      ) : (
        <>
          <StatRow label="Survivor tax, filing single" value={fmtK(S.tax + S.irmaa)} tip="Federal and state income tax on the survivor's pensions, taxable Social Security and the pre-tax share of the draw, plus any IRMAA surcharge, all as a single filer." />
          <StatRow label="Extra vs filing jointly" value={fmtK(S.extraVsJoint)} color={S.extraVsJoint > 0 ? 'red' : undefined} tip="The same income taxed with joint brackets, deduction and IRMAA tiers would cost this much less. The widow(er)'s penalty." />
          <StatRow label="Year-1 survivor draw (after tax)" value={traced(`${dies}DiesYear1Draw`, S.draw)} />
        </>
      )}
      <StatRow label={`Portfolio at ${survName} age ${at90.age}`} value={fmtK(at90.portfolio)} color={at90.portfolio > 0 ? 'green' : 'red'} />
    </div>
  )
}

function SurvivorPlanningSolo(): React.JSX.Element {
  return (
    <div>
      <TabDescription tab="survivor" />
      <div className="note sec">This tab doesn&apos;t apply to your plan: it looks at one partner outliving the other. To use it, turn on a partner in {inputsPath('people')}.</div>
    </div>
  )
}

export function SurvivorPlanning(props: TabProps): React.JSX.Element {
  if (props.inputs.p2Enabled === 0) return <SurvivorPlanningSolo />
  return <SurvivorPlanningCouple {...props} />
}

function SurvivorPlanningCouple({ inputs: I }: TabProps): React.JSX.Element {
  const proj = useMemo(() => calcProjection(I), [I])
  const { pct: survivorPct, value: survivorSpend } = survivorSpendOf(I)
  const maxSS = Math.max(I.p1SS || 0, I.p2SS || 0)

  const [ages, setAges] = useStickyState<Partial<Record<Person, number>>>('survivor.ages', {}, { perPlan: true })
  const p1Dies = useMemo(() => scenarioOf(I, proj, 'p1', ages.p1), [I, proj, ages.p1])
  const p2Dies = useMemo(() => scenarioOf(I, proj, 'p2', ages.p2), [I, proj, ages.p2])

  // The chart runs from the first of the two deaths; each survivor line starts in its own year of death.
  const { rows, coupleArr, survArrP1Dies, survArrP2Dies } = useMemo(() => {
    const start = Math.min(p1Dies.S.deathIdx, p2Dies.S.deathIdx)
    if (start < 0) return { rows: [], coupleArr: [], survArrP1Dies: [], survArrP2Dies: [] }
    const rows = proj.slice(start)
    const fromDeath = (d: ScenarioResult): (number | null)[] => [...Array<null>(d.S.deathIdx - start).fill(null), ...d.trajectory]
    return { rows, coupleArr: rows.map(r => r.deceased ? null : r.combined), survArrP1Dies: fromDeath(p1Dies), survArrP2Dies: fromDeath(p2Dies) }
  }, [proj, p1Dies, p2Dies])

  function survConfig() {
    const d = chartDefaults()
    const cc = getCC()
    d.plugins!.tooltip!.callbacks = { label: (c: TooltipItem<ChartType>) => ' ' + fmtK(c.raw as number) }
    return {
      type: 'line',
      data: {
        labels: rows.map(r => r.p1age),
        datasets: [
          { label: 'Both alive',               data: coupleArr,      borderColor: cc.accent2, fill: false, pointRadius: 0, borderWidth: 2, tension: 0.2 },
          { label: `If ${I.p1Name} passes`,    data: survArrP1Dies,  borderColor: cc['person-1'],     fill: false, pointRadius: 0, borderWidth: 2, tension: 0.2, borderDash: [3, 2] },
          { label: `If ${I.p2Name} passes`,    data: survArrP2Dies,  borderColor: cc['person-2'],     fill: false, pointRadius: 0, borderWidth: 2, tension: 0.2, borderDash: [5, 3] },
        ],
      },
      options: d,
    }
  }

  const p1Ins = lifeInsBenefitOf(I, 'p1')
  const p2Ins = lifeInsBenefitOf(I, 'p2')

  const tipSurvivorSpend = `${fmtPct(survivorPct)} × ${fmtK(I.annualSpend)} couple spend = ${fmtK(survivorSpend)}/yr. A single person typically needs 70–75% of couple spend. Adjust this in ${inputsPath('survivor')}.`
  const tipSurvivorSS    = `Up to ${fmtK(maxSS)}/yr — the greater of the two benefits, at each survivor's own Full Retirement Age. SSA widow(er) rule: starting the survivor benefit before your own FRA (based on birth year) reduces it, from as low as 71.5% at 60 up to 100% at FRA. It starts independently of your own claim, at the age that pays most. If the deceased never claimed, it is based on their full benefit at FRA. The scenario cards below show what each survivor collects once both benefits have started.`
  const tipPortfolio     = `Both partners' portfolio the day ${I.p1Name || 'Person 1'} retires at ${I.p1RetireAge}, before that year's withdrawals. The chart starts at the end of that first year. Each survivor scenario branches from there and models the survivor's draws independently.`

  return (
    <div>
      <TabDescription tab="survivor" />
      <div className="sec kpis">
        <KPI label={`Survivor spend (${fmtPct(survivorPct)})`} value={<TraceValue id="survivorSpend" inputs={I} displayed={survivorSpend}>{fmtK(survivorSpend)}</TraceValue>} sub={`of ${fmtK(I.annualSpend)} couple spend`} tip={tipSurvivorSpend} />
        <KPI label="Survivor SS benefit" value={<TraceValue id="survivorSSMax" inputs={I} displayed={maxSS}>{fmtK(maxSS)}</TraceValue>} color="green" sub="up to, at survivor's FRA" tip={tipSurvivorSS} />
        {p1Ins > 0 && <KPI label={`${I.p1Name} death benefit`} value={fmtK(p1Ins)} color="green" sub={`life insurance, to age ${lifeInsEndAgeOf(I, 'p1')}`} tip={`${fmtK(p1Ins)} is added to the survivor's portfolio if ${I.p1Name} passes at ${lifeInsEndAgeOf(I, 'p1')} or younger. The scenarios below take inflation off it until the death. After that age the cover has ended and pays nothing. The benefit is not taxed as income. Set the benefit and the age it ends in ${inputsPath('life-insurance')}.`} />}
        {p2Ins > 0 && <KPI label={`${I.p2Name} death benefit`} value={fmtK(p2Ins)} color="green" sub={`life insurance, to age ${lifeInsEndAgeOf(I, 'p2')}`} tip={`${fmtK(p2Ins)} is added to the survivor's portfolio if ${I.p2Name} passes at ${lifeInsEndAgeOf(I, 'p2')} or younger. The scenarios below take inflation off it until the death. After that age the cover has ended and pays nothing. The benefit is not taxed as income. Set the benefit and the age it ends in ${inputsPath('life-insurance')}.`} />}
        {p1Ins === 0 && p2Ins === 0 && (
          <KPI label="Life insurance" value="Not set" color="amber" sub={`add in ${inputsPath('life-insurance')}`} tip="Enter a life insurance death benefit in Inputs to see how a payout boosts the survivor's starting portfolio in each scenario." />
        )}
        <KPI label="Portfolio at retirement" value={<TraceValue id="portfolioAtRetirement" inputs={I} displayed={retirementRow(proj, I.p1RetireAge).combined}>{fmtK(retirementRow(proj, I.p1RetireAge).combined)}</TraceValue>} color="sm" sub="both alive baseline" tip={tipPortfolio} />
      </div>
      <div className="card sec">
        <CardTitle tip="Portfolio over time in three cases: both partners alive, and each case where one partner dies at the age set below, retirement unless you change it. Before retirement the survivor's own pay counts, as in the main projection. The survivor cases use the larger Social Security benefit, single-filer taxes, any life insurance still in force and the survivor's share of pensions. The gap between lines shows how much the plan depends on both partners.">Portfolio trajectory — couple vs survivor scenarios</CardTitle>
        <ChartCanvas buildConfig={survConfig} deps={[rows, coupleArr, survArrP1Dies, survArrP2Dies]} height={240} ariaLabel="Portfolio trajectory comparing couple vs survivor scenarios" />
        <div className="note" style={{ marginTop: 12 }}>
          Survivor collects the higher of their own SS benefit and the survivor benefit, each from its own start age. The survivor benefit is reduced if it starts before their Full Retirement Age (as low as 71.5% at 60, ramping to 100% at FRA) and is based on the deceased's full benefit if they died before claiming.
          Healthcare costs use ACA pricing until age 65, then Medicare, and grow each year at your healthcare inflation rate.
          The survivor files as single from the first year: each retirement draw is grossed up for federal and state tax and IRMAA, treating the pre-tax share of the portfolio at retirement, or at a later death, as ordinary income and the rest as untaxed.
          The survivor keeps their own pension and receives each survivor-continuation share of the deceased partner's pensions — set per pension in {inputsPath('pensions')}.
          Adjust survivor spend % in {inputsPath('survivor')}.
        </div>
      </div>
      <div className="g2 sec">
        <SurvivorCard inputs={I} dies="p1" result={p1Dies} onAge={v => setAges(a => ({ ...a, p1: v }))} />
        <SurvivorCard inputs={I} dies="p2" result={p2Dies} onAge={v => setAges(a => ({ ...a, p2: v }))} />
      </div>
    </div>
  )
}
