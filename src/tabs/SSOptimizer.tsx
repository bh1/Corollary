import React, { useMemo } from 'react'
import type { TabProps } from '../types/index'
import { earliestOpenClaim, fraFor, householdSSBenefits, ssClaimSweepForPlan, ssPIAParts, optimalClaimRow } from '../calc/engine'
import type { SSClaimRow } from '../calc/engine'
import { fmtK, fmt$, fmtPct } from '../format/index'
import { KPI } from '../components/KPI'
import { CardTitle } from '../components/CardTitle'
import { StatRow, Divider } from '../components/StatRow'
import { ChartCanvas, chartDefaults, getCC } from '../components/ChartCanvas'
import type { ChartType, TooltipItem } from 'chart.js'
import { yearOf } from '../utils/calendar'
import { TabDescription } from '../components/TabDescription'
import { GlossaryLink } from '../components/GlossaryLink'
import { TipIcon } from '../components/Tooltip'
import { TraceValue } from '../trace/TraceValue'
import { inputsPath } from './inputs/sections'

function SSTable({ rows, name, limit, retireAge, claimed }: { rows: SSClaimRow[]; name: string; limit: number; retireAge: number; claimed: string | null }): React.JSX.Element {
  if (claimed) return <div className="note">{claimed}</div>
  if (!rows.length) return (
    <div className="note">Enter {name}'s SS benefit and claiming age in Inputs to see the optimizer.</div>
  )
  const maxLifetime = Math.max(...rows.map(r => r.lifetime))
  const optimalAge  = rows.find(r => r.lifetime === maxLifetime)?.age
  const showSpousal = rows.some(r => r.annualWithSpousal > r.annual)
  const showWithheld = rows.some(r => r.withheld > 0)

  return (
    <div tabIndex={0} role="region" aria-label="Social Security claim ages table" className="tw" style={{ overflowX: 'auto' }}>
      {showWithheld && (
        <div className="note" style={{ marginBottom: 12 }}>
          <strong>Earnings test applied.</strong> {name} is still working until {retireAge}. Before full retirement age, Social Security withholds $1 of benefit for every $2 earned above {fmt$(limit)} a year, then credits the withheld months back as a higher benefit.
        </div>
      )}
      <table>
        <thead>
          <tr>
            <th>Claim Age</th>
            <th>Annual Benefit</th>
            {showSpousal && <th>With spousal top-up</th>}
            {showWithheld && <th>Withheld while working <TipIcon text="Benefit the retirement earnings test holds back while you are still earning before full retirement age. The withheld months are credited back as a higher benefit at full retirement age, so Lifetime SS can come out higher than the same claim with no earnings." /></th>}
            <th>vs full retirement age</th>
            <th>Yrs Collecting</th>
            <th>Lifetime SS</th>
            <th>Breakeven vs {rows[0]!.age}</th>
            <th>Status</th>
          </tr>
        </thead>
        <tbody>
          {rows.map(r => {
            const isOptimal = r.age === optimalAge
            return (
              <tr key={r.age} className={r.isCurrent ? 'hl' : ''}>
                <td style={{ fontWeight: r.isCurrent || isOptimal ? 600 : undefined }}>
                  {r.isCurrent ? `★ ${r.age}` : r.age}
                </td>
                <td>{fmt$(r.annual)}</td>
                {showSpousal && <td>{fmt$(r.annualWithSpousal)}</td>}
                {showWithheld && <td style={{ color: r.withheld > 0 ? 'var(--red)' : 'var(--text3)' }}>{r.withheld > 0 ? fmt$(r.withheld) : '—'}</td>}
                <td style={{ color: r.factor >= 1 ? 'var(--green)' : 'var(--amber)' }}>
                  {r.factor >= 1 ? '+' : ''}{fmtPct(r.factor - 1)}
                </td>
                <td>{r.yearsCollecting}</td>
                <td style={{ color: isOptimal ? 'var(--green)' : undefined, fontWeight: isOptimal ? 600 : undefined }}>
                  {fmtK(r.lifetime)}
                  {isOptimal && ' ★'}
                </td>
                <td style={{ color: 'var(--text3)' }}>
                  {r.breakeven ? `Age ${r.breakeven}` : r.age === rows[0]!.age ? 'baseline' : '—'}
                </td>
                <td>
                  {r.isCurrent && isOptimal
                    ? <span className="badge green">✓ Optimal & current</span>
                    : r.isCurrent
                      ? <span className="badge amber">Current plan</span>
                      : isOptimal
                        ? <span className="badge green">Optimal for longevity</span>
                        : null}
                </td>
              </tr>
            )
          })}
        </tbody>
      </table>
    </div>
  )
}

/** "67", or "66 and 10 months" for the birth years between two whole ages. */
const fraText = (fra: number): string => `${Math.floor(fra)}${fra % 1 ? ` and ${Math.round((fra % 1) * 12)} months` : ''}`

export function SSOptimizer({ inputs: I, onNav }: TabProps): React.JSX.Element {
  const currentYear = yearOf(I)
  const p2on = I.p2Enabled !== 0

  const p1BirthYear = I.p1BirthYear || currentYear - (I.p1Age || 0)
  const p2BirthYear = I.p2BirthYear || currentYear - (I.p2Age || 0)
  const p1FRA = fraFor(I, 'p1')
  const p2FRA = fraFor(I, 'p2')
  const ssBenefits = householdSSBenefits(I)
  const p1SpousalTopUp = p2on && ssBenefits.p1.spousal > ssBenefits.p1.own
  const p2SpousalTopUp = p2on && ssBenefits.p2.spousal > ssBenefits.p2.own

  const p1Rows = useMemo(() => ssClaimSweepForPlan(I, 'p1'), [I])
  const p2Rows = useMemo(() => (p2on ? ssClaimSweepForPlan(I, 'p2') : []), [I, p2on])

  // A claim already made, or no claiming age left before 70, is settled: there is no age to recommend.
  const settled = (who: 'p1' | 'p2'): string | null => {
    const name = who === 'p1' ? I.p1Name : I.p2Name
    const benefit = (who === 'p1' ? I.p1SS : I.p2SS) || 0
    const claimAge = (who === 'p1' ? I.p1SSAge : I.p2SSAge) || 0
    const age = (who === 'p1' ? I.p1Age : I.p2Age) || 0
    if (!benefit || !claimAge || earliestOpenClaim(I, who) !== null) return null
    return age >= claimAge
      ? `${name} is already collecting (claimed at ${claimAge}), so there is no claiming age left to choose.`
      : `${name} is past 70, when the benefit stops growing, so there is nothing to gain by waiting to claim.`
  }
  const p1Settled = settled('p1')
  const p2Settled = p2on ? settled('p2') : null

  const p1Optimal = optimalClaimRow(p1Rows)
  const p2Optimal = optimalClaimRow(p2Rows)

  const p1Current = p1Rows.find(r => r.isCurrent)
  const p2Current = p2Rows.find(r => r.isCurrent)

  const p1Gain  = p1Optimal && p1Current ? p1Optimal.lifetime - p1Current.lifetime : null
  const p2Gain  = p2Optimal && p2Current ? p2Optimal.lifetime - p2Current.lifetime : null
  const p1FRAfmt = fraText(p1FRA)
  const p2FRAfmt = fraText(p2FRA)

  const p1IsHigher = !p2on || (I.p1SS || 0) >= (I.p2SS || 0)
  const higherEarner = p1IsHigher ? I.p1Name : I.p2Name
  const higherRows = p1IsHigher ? p1Rows : p2Rows
  const planned = higherRows.find(r => r.isCurrent)
  const otherClaims = [higherRows[0], higherRows[higherRows.length - 1]].filter((r, i, all): r is SSClaimRow => !!r && !r.isCurrent && all.indexOf(r) === i)

  function chartConfig() {
    const d = chartDefaults()
    const cc = getCC()
    d.plugins!.tooltip!.callbacks = { label: (c: TooltipItem<ChartType>) => ` ${fmtK(c.raw as number)}` }
    const ages = Array.from({ length: 9 }, (_, i) => 62 + i).filter(a => [...p1Rows, ...p2Rows].some(r => r.age === a))
    const lifetimeAt = (rows: SSClaimRow[]) => ages.map(a => rows.find(r => r.age === a)?.lifetime ?? null)
    return {
      type: 'line',
      data: {
        labels: ages,
        datasets: [
          p1Rows.length ? {
            label: `${I.p1Name} lifetime SS`,
            data: lifetimeAt(p1Rows),
            borderColor: cc['person-1'],
            backgroundColor: cc['person-1'] + '14',
            fill: false,
            pointRadius: 5,
            borderWidth: 2,
            tension: 0.3,
          } : null,
          p2Rows.length ? {
            label: `${I.p2Name} lifetime SS`,
            data: lifetimeAt(p2Rows),
            borderColor: cc['person-2'],
            backgroundColor: cc['person-2'] + '14',
            fill: false,
            pointRadius: 5,
            borderWidth: 2,
            tension: 0.3,
          } : null,
        ].filter(Boolean),
      },
      options: d,
    }
  }

  return (
    <div>
      <TabDescription tab="ssoptimizer" />

      <div className="sec kpis">
        {p1Settled && <KPI label={`${I.p1Name} Social Security`} value={fmt$(I.p1SS || 0)} sub="a year, nothing left to choose" tip={p1Settled} />}
        {p2Settled && <KPI label={`${I.p2Name} Social Security`} value={fmt$(I.p2SS || 0)} sub="a year, nothing left to choose" tip={p2Settled} />}
        {p1Optimal && (
          <KPI
            label={`${I.p1Name} optimal claim age`}
            value={p1Optimal.age}
            color={p1Optimal.age === I.p1SSAge ? 'green' : 'amber'}
            sub={<><TraceValue id="p1SSAtOptimal" inputs={I} displayed={p1Optimal.annual}>{fmt$(p1Optimal.annual)}</TraceValue>/yr · {fmtK(p1Optimal.lifetime)} lifetime</>}
            tip={`At life expectancy ${I.p1LifeExp}, claiming at ${p1Optimal.age} maximizes ${I.p1Name}'s total SS income`}
          />
        )}
        {p2Optimal && (
          <KPI
            label={`${I.p2Name} optimal claim age`}
            value={p2Optimal.age}
            color={p2Optimal.age === I.p2SSAge ? 'green' : 'amber'}
            sub={<><TraceValue id="p2SSAtOptimal" inputs={I} displayed={p2Optimal.annual}>{fmt$(p2Optimal.annual)}</TraceValue>/yr · {fmtK(p2Optimal.lifetime)} lifetime</>}
            tip={`At life expectancy ${I.p2LifeExp}, claiming at ${p2Optimal.age} maximizes ${I.p2Name}'s total SS income`}
          />
        )}
        {p1Gain !== null && (
          <KPI
            label={`${I.p1Name} lifetime gain`}
            value={p1Gain > 0 ? `+${fmtK(p1Gain)}` : fmtK(p1Gain)}
            color={p1Gain > 0 ? 'green' : p1Gain === 0 ? '' : 'amber'}
            sub={p1Gain === 0 ? 'already optimal' : `vs current plan (claim at ${I.p1SSAge})`}
            tip={p1Gain > 0
              ? `Shifting ${I.p1Name} from age ${I.p1SSAge} to ${p1Optimal?.age} adds ${fmtK(p1Gain)} in total lifetime SS income`
              : `${I.p1Name}'s current plan is already lifetime-optimal`}
          />
        )}
        {p2Gain !== null && (
          <KPI
            label={`${I.p2Name} lifetime gain`}
            value={p2Gain > 0 ? `+${fmtK(p2Gain)}` : fmtK(p2Gain)}
            color={p2Gain > 0 ? 'green' : p2Gain === 0 ? '' : 'amber'}
            sub={p2Gain === 0 ? 'already optimal' : `vs current plan (claim at ${I.p2SSAge})`}
            tip={p2Gain > 0
              ? `Shifting ${I.p2Name} from age ${I.p2SSAge} to ${p2Optimal?.age} adds ${fmtK(p2Gain)} in total lifetime SS income`
              : `${I.p2Name}'s current plan is already lifetime-optimal`}
          />
        )}
      </div>

      <div className="sec g2">
        <div className="card">
          <CardTitle tip={`Total Social Security collected over a lifetime for each claiming age still open, up to 70. Claiming later raises the yearly check but means fewer years of checks. The highest point is the age that maximizes lifetime income, which is not always best for your plan once taxes and your other income are counted.${Number(I.ssCutYear) > 0 ? ` These amounts ignore the benefit cut set in ${inputsPath('social-security')}.` : ''}`}>Lifetime SS income by claiming age</CardTitle>
          {p1Rows.length + p2Rows.length > 0
            ? <ChartCanvas buildConfig={chartConfig} deps={[p1Rows, p2Rows]} height={200} ariaLabel="Lifetime Social Security income by claiming age for each partner" />
            : <div className="note">{[p1Settled, p2Settled].filter(Boolean).join(' ') || 'Enter a Social Security benefit and claiming age in Inputs to see the chart.'}</div>}
        </div>
        <div className="card">
          <CardTitle>Full retirement ages and assumptions</CardTitle>
          <StatRow label={`${I.p1Name}: full retirement age (FRA)`} value={`Age ${p1FRAfmt}`} tip={`Born ${p1BirthYear}. SSA FRA schedule: 65 (pre-1938) → 66 (1943–54) → 67 (1960+).`} />
          {p2on && <StatRow label={`${I.p2Name}: full retirement age (FRA)`} value={`Age ${p2FRAfmt}`} tip={`Born ${p2BirthYear}. SSA FRA schedule: 65 (pre-1938) → 66 (1943–54) → 67 (1960+).`} />}
          <StatRow label={`${I.p1Name}: benefit at full retirement age (PIA)`}
            value={I.p1SS && I.p1SSAge ? <TraceValue id="p1PIA" inputs={I} displayed={ssPIAParts(I, 'p1').piaRounded}>{fmt$(ssPIAParts(I, 'p1').piaRounded)}</TraceValue> : '—'}
            tip={`Back-calculated from ${fmt$(I.p1SS || 0)} at age ${I.p1SSAge}: PIA = entered benefit ÷ factor at claiming age`} />
          {p2on && <StatRow label={`${I.p2Name}: benefit at full retirement age (PIA)`}
            value={I.p2SS && I.p2SSAge ? <TraceValue id="p2PIA" inputs={I} displayed={ssPIAParts(I, 'p2').piaRounded}>{fmt$(ssPIAParts(I, 'p2').piaRounded)}</TraceValue> : '—'}
            tip={`Back-calculated from ${fmt$(I.p2SS || 0)} at age ${I.p2SSAge}: PIA = entered benefit ÷ factor at claiming age`} />}
          {p1SpousalTopUp && <StatRow label={`${I.p1Name} benefit (with spousal top-up)`}
            value={fmt$(Math.round(ssBenefits.p1.spousal))}
            tip={`${I.p1Name}'s own benefit (${fmt$(I.p1SS || 0)}) gains the amount by which half of ${I.p2Name}'s PIA exceeds ${I.p1Name}'s own PIA, reduced for the age the spousal benefit starts (the later of the two filings) vs. their FRA of ${p1FRAfmt}. SSA pays this automatically once ${I.p2Name} has also filed — the projection applies it from the year both partners are claiming, not before.`} />}
          {p2SpousalTopUp && <StatRow label={`${I.p2Name} benefit (with spousal top-up)`}
            value={fmt$(Math.round(ssBenefits.p2.spousal))}
            tip={`${I.p2Name}'s own benefit (${fmt$(I.p2SS || 0)}) gains the amount by which half of ${I.p1Name}'s PIA exceeds ${I.p2Name}'s own PIA, reduced for the age the spousal benefit starts (the later of the two filings) vs. their FRA of ${p2FRAfmt}. SSA pays this automatically once ${I.p1Name} has also filed — the projection applies it from the year both partners are claiming, not before.`} />}
          <Divider />
          <StatRow label={`${I.p1Name} life expectancy`} value={`Age ${I.p1LifeExp || '—'}`} />
          {p2on && <StatRow label={`${I.p2Name} life expectancy`} value={`Age ${I.p2LifeExp || '—'}`} />}
          <div className="note" style={{ marginTop: 10 }}>
            Lifetime SS = this person's own benefit, plus any spousal top-up once both partners have filed, from the claiming age through the year they reach life expectancy. No time-value discounting.
            Each row holds the other partner's claim age at their planned age. It counts only this person's own payments — a later claim by the higher earner also delays the lower earner's top-up, and survivor benefits are not modeled, so this total leaves out what a later claim by the higher earner adds for the survivor.
            Your exact PIA is on your statement at <strong>ssa.gov/myaccount</strong>.
          </div>
        </div>
      </div>

      <div className="card sec">
        <CardTitle>{I.p1Name} — SS by claiming age</CardTitle>
        <SSTable rows={p1Rows} name={I.p1Name} limit={I.ssEarningsTestLower} retireAge={I.p1RetireAge} claimed={p1Settled} />
      </div>

      {p2on && (
        <div className="card sec">
          <CardTitle>{I.p2Name} — SS by claiming age</CardTitle>
          <SSTable rows={p2Rows} name={I.p2Name} limit={I.ssEarningsTestLower} retireAge={I.p2RetireAge} claimed={p2Settled} />
        </div>
      )}

      {p2on && planned && (
        <div className="card sec">
          <CardTitle>What a survivor would keep</CardTitle>
          <div style={{ fontSize: 13, lineHeight: 1.7, color: 'var(--text2)' }}>
            When one of you dies, the survivor keeps the higher of the two benefits, not both. The higher one here is {higherEarner}&apos;s: {fmt$(planned.annual)} a year, claimed at {planned.age} as planned.{' '}
            {otherClaims.length > 0 && <>Claimed at {otherClaims.map(r => `${r.age} it would be ${fmt$(r.annual)}`).join(', and at ')}. </>}
            <GlossaryLink id="ssoptimizer" onNav={onNav}>How a claiming age carries over to the survivor</GlossaryLink>
          </div>
        </div>
      )}

    </div>
  )
}
