import React, { useMemo } from 'react'
import { calcProjection, acaContribCapPct, acaSubsidyEligible, medicaidEligibleAt, medicaidMagiLimit, form8962FplPct, acaCoverageEndsAtAge, acaHeadline, acaHouseholdSizeOf, acaMagiIsManual } from '../calc/engine'
import { MEDICARE_ELIGIBLE_AGE } from '../constants/financial'
import { fmtAxis, fmtK, fmt$, fmtPct } from '../format/index'
import { KPI } from '../components/KPI'
import { CardTitle } from '../components/CardTitle'
import { StatRow, Divider } from '../components/StatRow'
import { DrawdownGuide } from './aca/DrawdownGuide'
import { GlossaryLink } from '../components/GlossaryLink'
import { TabDescription } from '../components/TabDescription'
import { ChartCanvas, chartDefaults, getCC } from '../components/ChartCanvas'
import { LedgerTable, SectionBand } from './inputs/ledger/SectionBand'
import { REVEAL_ALL } from './inputs/ledger/rowBlocks'
import { getSection } from './inputs/sections'
import { useStickyState } from '../hooks/useStickyState'
import { TraceValue } from '../trace/TraceValue'
import type { TabProps, ProjectionRow } from '../types/index'
import type { AnyChartConfig } from '../components/ChartCanvas'

const p1OnACA = (r: ProjectionRow): boolean => r.p1OnAca
const p2OnACA = (r: ProjectionRow, p2on: boolean): boolean => p2on && r.p2OnAca
/** Conversion income in MAGI: the 401(k) ladder plus the taxable part of IRA conversions. */
const convMagi = (r: ProjectionRow): number => r.rothConvAmt + (r.iraConvTaxable ?? 0)
const otherMagi = (r: ProjectionRow): number => Math.max(0, r.acaMagi - r.acaWages - convMagi(r) - r.bridgeAmt - r.p1ss - r.p2ss)

export function ACAHealthcare({ inputs: I, update, onNav }: TabProps): React.JSX.Element {
  const p2on = I.p2Enabled !== 0
  const [inputsOpen, setInputsOpen] = useStickyState('aca.inputsOpen', () => (I.benchmarkPremium || 0) <= 0, { perPlan: true })
  const proj = useMemo(() => calcProjection(I), [I])
  const acaRows = useMemo(() => proj.filter(r => r.acaApplies), [proj])
  const overCliffYears = acaRows.filter(r => r.acaFplPct > 4).length
  const first = acaRows[0]

  const p1ACAYrs   = acaRows.filter(p1OnACA).length
  const p2ACAYrs   = acaRows.filter(r => p2OnACA(r, p2on)).length
  const { p1Total: p1TotalACA, p2Total: p2TotalACA, totalBridge, priced, sub } = useMemo(() => acaHeadline(I, proj), [I, proj])

  const cliffChartConfig = useMemo(() => {
    if (!sub.benchmarkPremium) return null
    const { fpl, magi: userMagi, benchmarkPremium } = sub
    const steps = 120
    const maxMagi = fpl * 5
    const magiPoints = Array.from({ length: steps }, (_, i) => (i / (steps - 1)) * maxMagi)

    const monthlyPremiums = magiPoints.map(m => {
      const fp = fpl > 0 ? m / fpl : 0
      if (medicaidEligibleAt(m, I)) return 0
      // No premium tax credit below 100% or at/above 400% FPL — the full premium is owed.
      if (!acaSubsidyEligible(fp)) return benchmarkPremium / 12
      const maxContrib = m * acaContribCapPct(form8962FplPct(fp), priced.acaCapPcts)
      const subsidy = Math.max(0, benchmarkPremium - maxContrib)
      return Math.max(0, benchmarkPremium - subsidy) / 12
    })

    const medicaidX = medicaidMagiLimit(priced)

    return (): AnyChartConfig => {
      const d = chartDefaults()
      d.scales!['x']!.ticks = {
        ...d.scales!['x']!.ticks,
        maxTicksLimit: 8,
        callback: (_val: unknown, idx: number) => fmtAxis(magiPoints[idx] ?? 0),
      }
      d.scales!['y']!.ticks = {
        ...d.scales!['y']!.ticks,
        callback: (v: unknown) => fmtAxis(Number(v)),
      }
      d.plugins!.tooltip!.callbacks = {
        title: (items: { dataIndex: number }[]) => {
          const idx = items[0]?.dataIndex ?? 0
          const m = magiPoints[idx] ?? 0
          const fp = fpl > 0 ? m / fpl : 0
          return `MAGI ${fmtK(m)} — ${(fp * 100).toFixed(0)}% FPL`
        },
        label: (ctx: { raw: unknown }) => ` Net monthly premium: ${fmt$(Number(ctx.raw))}`,
      }

      const verticalLinesPlugin = {
        id: 'acaVerticalLines',
        afterDraw(chart: { scales: Record<string, { getPixelForValue: (v: number) => number; left: number; right: number }>, chartArea: { top: number; bottom: number }, ctx: CanvasRenderingContext2D }) {
          const xScale = chart.scales['x']
          if (!xScale) return
          const ctx2 = chart.ctx
          const { top, bottom } = chart.chartArea

          const drawLine = (magiVal: number, color: string, label: string) => {
            const xPx = xScale.getPixelForValue(magiVal / maxMagi * (steps - 1))
            if (xPx < xScale.left || xPx > xScale.right) return
            ctx2.save()
            ctx2.beginPath()
            ctx2.setLineDash([5, 4])
            ctx2.strokeStyle = color
            ctx2.lineWidth = 1.5
            ctx2.moveTo(xPx, top)
            ctx2.lineTo(xPx, bottom)
            ctx2.stroke()
            ctx2.setLineDash([])
            ctx2.font = `10px ${getComputedStyle(document.documentElement).getPropertyValue('--mono').trim() || 'monospace'}`
            ctx2.fillStyle = color
            ctx2.textAlign = 'center'
            ctx2.fillText(label, xPx, top - 4)
            ctx2.restore()
          }

          const cc2 = getCC()
          if (I.acaStateExpanded) drawLine(medicaidX, cc2.green, 'Medicaid')
          drawLine(userMagi, cc2.amber, 'You')
        },
      }

      return {
        type: 'line',
        data: {
          labels: magiPoints.map((_, i) => i),
          datasets: [{
            label: 'Net monthly premium',
            data: monthlyPremiums,
            borderColor: getCC().accent,
            backgroundColor: 'transparent',
            borderWidth: 2,
            pointRadius: 0,
            tension: 0.2,
          }],
        },
        options: d,
        plugins: [verticalLinesPlugin],
      }
    }
  }, [sub, I, priced])

  if (!first) return (
    <div>
      <TabDescription tab="aca" />
      <div className="note sec">No one in the plan is retired and under {MEDICARE_ELIGIBLE_AGE} at any point in the projection, so there is no marketplace premium or subsidy to work out.</div>
      <div className="card sec">
        <CardTitle>Medicare costs in the plan</CardTitle>
        <StatRow label={`${I.p1Name}, a year`} value={fmt$(I.p1MedicareCost)} />
        {p2on && <StatRow label={`${I.p2Name}, a year`} value={fmt$(I.p2MedicareCost)} />}
      </div>
    </div>
  )

  const firstLabel    = `${first.year} · ${I.p1Name} ${first.p1age}${p2on ? `, ${I.p2Name} ${first.p2age}` : ''}`
  const wagesEnd      = first.acaWages > 0 ? acaRows.find(r => r.year > first.year && r.acaWages === 0) : undefined
  const magiIsAuto = !acaMagiIsManual(I)
  const fplPctFormatted = `${(sub.fplPct * 100).toFixed(0)}%`
  const yearNote = ` in the first ACA year (${firstLabel})`

  const costBasis     = (I.benchmarkPremium || 0) > 0 ? 'priced against each year\'s MAGI and the subsidy' : 'at the flat annual estimate (no benchmark premium on file)'
  const startsAt = (p: 'p1' | 'p2'): string => {
    const [name, partner, retire] = p === 'p1' ? [I.p1Name, I.p2Name, I.p1RetireAge] : [I.p2Name, I.p1Name, I.p2RetireAge]
    return acaCoverageEndsAtAge(I, p) > 0
      ? `after retirement (age ${retire}) once ${partner}'s employer plan stops covering ${name}`
      : `from retirement (age ${retire})`
  }
  const tipP1ACAYrs   = `${I.p1Name} is on a marketplace plan ${startsAt('p1')} until Medicare at ${MEDICARE_ELIGIBLE_AGE}: ${p1ACAYrs} projected year${p1ACAYrs === 1 ? '' : 's'}, ${fmt$(p1TotalACA)} total, ${costBasis}.`
  const tipP2ACAYrs   = `${I.p2Name} is on a marketplace plan ${startsAt('p2')} until Medicare at ${MEDICARE_ELIGIBLE_AGE}: ${p2ACAYrs} projected year${p2ACAYrs === 1 ? '' : 's'}, ${fmt$(p2TotalACA)} total, ${costBasis}.`
  const tipHCBridge   = `${fmt$(p1TotalACA)} (${I.p1Name}) + ${fmt$(p2TotalACA)} (${I.p2Name}) = ${fmtK(totalBridge)} of pre-Medicare premiums over the projection, ${costBasis}. This is a real cost that must come from the portfolio.`
  const tipFPL        = sub.medicaidEligible
    ? `MAGI ${fmt$(sub.magi)} is within ${fmt$(medicaidMagiLimit(priced))}, 138% of this year's poverty guideline${yearNote} — you may qualify for Medicaid in expansion states (no premium).${' From 2027 most expansion states require adults under 65 to work or volunteer 80 hours a month unless exempt, and anyone denied for that reason cannot get a marketplace subsidy either; not modelled.'}`
    : `MAGI ${fmt$(sub.magi)} ÷ FPL ${fmt$(sub.fpl)} = ${fplPctFormatted}${yearNote}. Your FPL % determines your ACA contribution cap and APTC subsidy tier. Lower MAGI → larger subsidy. See the year-by-year table below for every ACA year.`
  const tipFPLValue         = `The Federal Poverty Level is the income benchmark used to determine ACA subsidy eligibility. In ${I.currentYear}, FPL for a household of ${acaHouseholdSizeOf(I)} is ${fmt$(sub.fpl)}. Your MAGI as a % of FPL determines both your premium cap and subsidy amount.`
  const tipMAGIPct          = `${fmt$(sub.magi)} MAGI ÷ ${fmt$(sub.fpl)} FPL = ${fplPctFormatted}. Under 400% FPL qualifies for APTC subsidies. Under 138% may qualify for Medicaid (expansion states). Roth conversions and capital gains count toward MAGI.`
  const tipMaxContrib       = `At ${fplPctFormatted} FPL, the IRS caps your required premium contribution at ${fmtPct(sub.maxContribPct)} of MAGI = ${fmt$(sub.maxContrib)}/yr. Any benchmark premium above this cap is covered by the APTC subsidy. Caps are the 2027 table indexed to that year, in that year's real dollars.`
  const tipBenchmarkPremium = `The SLCSP (Second Lowest Cost Silver Plan) premium for your area. This is the reference point the IRS uses to calculate your APTC subsidy — enter this from healthcare.gov for your county. Shown here for the first ACA year: today's premium grown with healthcare inflation and scaled to who is enrolled that year.`
  const noSubsidyReason = sub.fplPct >= 4
    ? `MAGI ${fmt$(sub.magi)} is at or above 400% of FPL — the subsidy cliff. No premium tax credit; you owe the full ${fmt$(sub.benchmarkPremium)} benchmark premium.`
    : `MAGI ${fmt$(sub.magi)} is below 100% of FPL. Premium tax credits start at 100% FPL — below that it is Medicaid in expansion states, or the coverage gap elsewhere.`
  const tipSubsidy          = sub.benchmarkPremium <= 0
    ? 'Enter a benchmark premium to calculate your estimated APTC subsidy.'
    : sub.subsidy === null
      ? noSubsidyReason
      : `Est. APTC subsidy = ${fmt$(sub.benchmarkPremium)} benchmark − ${fmt$(sub.maxContrib)} max out-of-pocket = ${fmt$(sub.subsidy)}/yr. This is the tax credit applied directly to your monthly premium.`
  const tipNetPremium       = sub.benchmarkPremium <= 0
    ? 'Enter a benchmark premium to calculate your net cost.'
    : sub.netPremium === null
      ? noSubsidyReason
      : `${fmt$(sub.benchmarkPremium)} benchmark − ${fmt$(sub.subsidy as number)} APTC subsidy = ${fmt$(sub.netPremium)}/yr net premium. This is your actual out-of-pocket premium cost after the tax credit.`

  return (
    <div>
      <TabDescription tab="aca" />
      <div className="sec kpis">
        <KPI label={`${I.p1Name} ACA years`} value={p1ACAYrs}         sub={`${fmt$(p1TotalACA)} projected`} tip={tipP1ACAYrs} />
        {p2on && <KPI label={`${I.p2Name} ACA years`} value={p2ACAYrs}         sub={`${fmt$(p2TotalACA)} projected`} tip={tipP2ACAYrs} />}
        <KPI label="Premiums before Medicare" value={<TraceValue id="acaBridgeTotal" inputs={I} displayed={totalBridge}>{fmtK(totalBridge)}</TraceValue>} color="amber" sub={p2on ? 'both of you, all years' : 'all years'} tip={tipHCBridge} />
        <KPI label="Est. FPL %"               value={<TraceValue id="acaFplPct" inputs={I} displayed={sub.fplPct}>{fplPctFormatted}</TraceValue>}
          color={sub.medicaidEligible ? 'green' : sub.fplPct < 4 ? 'amber' : 'sm'}
          sub={sub.medicaidEligible ? 'May qualify for Medicaid' : `${fmtPct(sub.maxContribPct)} cap${magiIsAuto ? ` · ${first.year}` : ''}`}
          tip={tipFPL} />
      </div>
      {(I.benchmarkPremium || 0) <= 0 && (
        <div className="note sec">No benchmark premium yet, so the projection uses your flat ACA premium and does not model the subsidy. The guided setup walks through finding it.</div>
      )}
      <div className="sec">
        <LedgerTable inputs={I}>
          <SectionBand section={getSection('aca')!} inputs={I} update={update} onNav={onNav} reveal={REVEAL_ALL} onShowMore={() => {}} open={inputsOpen} onToggle={() => setInputsOpen(o => !o)} />
        </LedgerTable>
      </div>
      <div className="g2 sec">
        <div className="card">
          <CardTitle>ACA subsidy calculator</CardTitle>
          <StatRow label={`Est. MAGI ${magiIsAuto ? '(auto)' : '(manual)'} — ${first.year}`} value={<TraceValue id="acaMagi" inputs={I} displayed={sub.magi}>{fmt$(sub.magi)}</TraceValue>} />
          {magiIsAuto && (
            <div style={{ fontSize: '0.875rem', color: 'var(--text3)', paddingLeft: 8, paddingBottom: 4, lineHeight: 1.6 }}>
              {first.acaWages > 0 && <div>Earnings still counted (after pre-tax deductions): {fmt$(first.acaWages)}</div>}
              {convMagi(first) > 0 && <div>Roth conversions: {fmt$(convMagi(first))}</div>}
              {first.bridgeAmt > 0 && <div>Bridge income: {fmt$(first.bridgeAmt)}</div>}
              {first.p1ss + first.p2ss > 0 && <div>Social Security: {fmt$(first.p1ss + first.p2ss)}</div>}
              {otherMagi(first) > 0 && <div>Other (capital gains, pensions, withdrawals): {fmt$(otherMagi(first))}</div>}
            </div>
          )}
          <StatRow label="Federal Poverty Level (FPL)"  value={<TraceValue id="acaFpl" inputs={I} displayed={sub.fpl}>{fmt$(sub.fpl)}</TraceValue>} tip={tipFPLValue} />
          <StatRow label="MAGI as % of FPL"             value={<TraceValue id="acaFplPct" inputs={I} displayed={sub.fplPct}>{fplPctFormatted}</TraceValue>}
            color={sub.fplPct < 1.33 ? 'green' : sub.fplPct < 2.5 ? 'amber' : 'sm'} tip={tipMAGIPct} />
          <StatRow label="Max required contribution %"  value={<TraceValue id="acaMaxContribPct" inputs={I} displayed={sub.maxContribPct}>{fmtPct(sub.maxContribPct)}</TraceValue>} tip={tipMaxContrib} />
          <StatRow label="Max annual out-of-pocket"     value={<TraceValue id="acaMaxContrib" inputs={I} displayed={sub.maxContrib}>{fmt$(sub.maxContrib)}</TraceValue>} color="amber" tip={tipMaxContrib} />
          {sub.benchmarkPremium > 0 && <>
            <Divider />
            <StatRow label="Second-cheapest Silver plan (benchmark)" value={<TraceValue id="acaBenchmark" inputs={I} displayed={sub.benchmarkPremium}>{fmt$(sub.benchmarkPremium)}</TraceValue>} tip={tipBenchmarkPremium} />
            <StatRow label="Est. APTC subsidy"         value={sub.subsidy === null ? 'None' : <TraceValue id="acaSubsidy" inputs={I} displayed={sub.subsidy}>{fmt$(sub.subsidy)}</TraceValue>} color={sub.subsidy === null ? 'red' : 'green'} tip={tipSubsidy} />
            <StatRow label="Net premium after subsidy" value={<TraceValue id="acaNetPremium" inputs={I} displayed={sub.netPremium === null ? sub.benchmarkPremium : sub.netPremium}>{fmt$(sub.netPremium === null ? sub.benchmarkPremium : sub.netPremium)}</TraceValue>} color="accent" tip={tipNetPremium} />
          </>}
          {!sub.benchmarkPremium && (
            <div className="note" style={{ marginTop: 8 }}>
              Enter the yearly price of your area's second-cheapest Silver plan in the ACA inputs above to see the subsidy in dollars. The FPL % and contribution cap above do not depend on it.
            </div>
          )}
          <Divider />
          {cliffChartConfig
            ? <ChartCanvas buildConfig={cliffChartConfig} deps={[sub, I.acaStateExpanded]} height={240} ariaLabel="ACA subsidy cliff — net monthly premium vs. MAGI" />
            : <div className="note" style={{ marginTop: 8 }}>The subsidy curve needs the price of the second-cheapest Silver plan.</div>
          }
          <Divider />
          {sub.medicaidEligible
            ? <div className="note" style={{ color: 'var(--green)' }}>Your MAGI is below 138% FPL in a Medicaid expansion state — you may qualify for Medicaid rather than ACA marketplace coverage. From 2027 most expansion states require adults under 65 to work or volunteer 80 hours a month unless exempt, and anyone denied for that reason cannot get a marketplace subsidy either; the app does not model this. Verify eligibility with your state.</div>
            : <div className="note">Auto-MAGI is the Projection's household MAGI for each year, not a snapshot of today: each person's earnings (pay, bonus, RSU vesting and self-employment profit, less half of self-employment tax and pre-tax 401(k), 457(b), HSA, self-employed plan and deductible IRA contributions, as for AGI) stop at their own retirement age, 401(k) Roth conversions and bridge income count only inside their own age windows, the taxable part of a yearly IRA conversion counts every year it runs, the full Social Security benefit counts (unlike ordinary income tax, ACA MAGI counts 100% of SS), and so do capital gains and any taxable-account or traditional-account withdrawals. Roth withdrawals do <strong>not</strong> count as MAGI.</div>
          }
        </div>
        <div className="card">
          <CardTitle>Healthcare before and after Medicare</CardTitle>
          <StatRow label={`${I.p1Name} — retirement age`}   value={I.p1RetireAge} />
          <StatRow label={`${I.p1Name} — projected years on ACA`} value={p1ACAYrs} />
          <StatRow label={`${I.p1Name} — flat ACA estimate`} value={fmt$(I.p1HCCost)} color="amber" />
          <StatRow label={`${I.p1Name} — projected ACA total`} value={fmt$(p1TotalACA)} color="amber" />
          <StatRow label={`${I.p1Name} — Medicare annual`}  value={fmt$(I.p1MedicareCost)} />
          {p2on && <>
            <Divider />
            <StatRow label={`${I.p2Name} — retirement age`}   value={I.p2RetireAge} />
            <StatRow label={`${I.p2Name} — projected years on ACA`} value={p2ACAYrs} />
            <StatRow label={`${I.p2Name} — flat ACA estimate`} value={fmt$(I.p2HCCost)} color="amber" />
            <StatRow label={`${I.p2Name} — projected ACA total`} value={fmt$(p2TotalACA)} color="amber" />
            <StatRow label={`${I.p2Name} — Medicare annual`}  value={fmt$(I.p2MedicareCost)} />
          </>}
          <Divider />
          <StatRow label={p2on ? 'Premiums before Medicare, both' : 'Premiums before Medicare'} value={<TraceValue id="acaBridgeTotal" inputs={I} displayed={totalBridge}>{fmtK(totalBridge)}</TraceValue>} color="amber" />
        </div>
      </div>
      <div className="card sec">
        <CardTitle>ACA by year — household MAGI from the Projection</CardTitle>
        <div tabIndex={0} role="region" aria-label="ACA by year table" style={{ overflowX: 'auto', marginTop: 8 }}>
          <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 13 }}>
            <thead>
              <tr style={{ borderBottom: '1px solid var(--border)', opacity: 0.7 }}>
                <th style={{ textAlign: 'left',  padding: '4px 8px' }}>Year</th>
                <th style={{ textAlign: 'right', padding: '4px 8px' }}>{I.p1Name}</th>
                {p2on && <th style={{ textAlign: 'right', padding: '4px 8px' }}>{I.p2Name}</th>}
                <th style={{ textAlign: 'right', padding: '4px 8px' }} title="Pay, bonus, RSU vesting and self-employment profit after half of self-employment tax and pre-tax retirement and HSA contributions">Earnings (net)</th>
                <th style={{ textAlign: 'right', padding: '4px 8px' }} title="401(k) conversions plus the taxable part of Traditional IRA conversions">Roth conv.</th>
                <th style={{ textAlign: 'right', padding: '4px 8px' }}>Other income</th>
                <th style={{ textAlign: 'right', padding: '4px 8px' }}>MAGI</th>
                <th style={{ textAlign: 'right', padding: '4px 8px' }}>FPL %</th>
                <th style={{ textAlign: 'right', padding: '4px 8px' }}>Cap</th>
                {(I.benchmarkPremium || 0) > 0 && <th style={{ textAlign: 'right', padding: '4px 8px' }}>Net premium</th>}
                <th style={{ textAlign: 'left',  padding: '4px 8px' }}>Notes</th>
              </tr>
            </thead>
            <tbody>
              {acaRows.map(r => {
                const i = proj.indexOf(r)
                const prev = proj[i - 1]
                const notes: string[] = []
                if (prev && !prev.p1ret && r.p1ret) notes.push(`${I.p1Name} retires`)
                if (prev && p2on && !prev.p2ret && r.p2ret) notes.push(`${I.p2Name} retires`)
                if (r.p1age === MEDICARE_ELIGIBLE_AGE) notes.push(`${I.p1Name} on Medicare`)
                if (p2on && r.p2age === MEDICARE_ELIGIBLE_AGE) notes.push(`${I.p2Name} on Medicare`)
                if (medicaidEligibleAt(r.acaMagi, I)) notes.push('Medicaid range')
                else if (r.acaFplPct < 1) notes.push('Below 100% FPL — no credit')
                else if (r.acaFplPct > 4) notes.push('Over 400% — no credit')
                if (r.acaTaxFreeFirst) notes.push(I.acaTaxFreeFirst === 2 ? 'Taxable, then Roth' : 'Roth drawn first')
                const enrolled = [p1OnACA(r) && I.p1Name, p2OnACA(r, p2on) && I.p2Name].filter(Boolean).join(' + ')
                const color = r.acaFplPct > 4 ? 'var(--red)' : r.acaFplPct < 1 ? 'var(--amber)' : undefined
                return (
                  <tr key={r.year} style={{ borderBottom: '1px solid var(--border)' }}>
                    <td style={{ padding: '5px 8px' }} title={`On ACA: ${enrolled}`}>{r.year}</td>
                    <td style={{ padding: '5px 8px', textAlign: 'right', opacity: p1OnACA(r) ? 1 : 0.5 }}>{r.p1age}</td>
                    {p2on && <td style={{ padding: '5px 8px', textAlign: 'right', opacity: p2OnACA(r, p2on) ? 1 : 0.5 }}>{r.p2age}</td>}
                    <td style={{ padding: '5px 8px', textAlign: 'right' }}>{fmt$(r.acaWages)}</td>
                    <td style={{ padding: '5px 8px', textAlign: 'right' }}>{fmt$(convMagi(r))}</td>
                    <td style={{ padding: '5px 8px', textAlign: 'right' }}>{fmt$(r.acaMagi - r.acaWages - convMagi(r))}</td>
                    <td style={{ padding: '5px 8px', textAlign: 'right', fontWeight: 600 }}>{fmt$(r.acaMagi)}</td>
                    <td style={{ padding: '5px 8px', textAlign: 'right', color }}>{(r.acaFplPct * 100).toFixed(0)}%</td>
                    <td style={{ padding: '5px 8px', textAlign: 'right' }}>{fmtPct(r.acaCapPct)}</td>
                    {(I.benchmarkPremium || 0) > 0 && <td style={{ padding: '5px 8px', textAlign: 'right' }}>{fmt$(r.acaNetPremium)}</td>}
                    <td style={{ padding: '5px 8px', textAlign: 'left', opacity: 0.75, whiteSpace: 'normal' }}>{notes.join(' · ')}</td>
                  </tr>
                )
              })}
            </tbody>
          </table>
        </div>
        <div className="note" style={{ marginTop: 10 }}>
          One row per year anyone is retired and under {MEDICARE_ELIGIBLE_AGE}. MAGI is the household's, so a partner who is still working counts in full until their own retire age; faded ages are on Medicare or still working.
          {' Cap is the 2027 Applicable Percentage Table indexed to that year (premiums outgrowing incomes).'}
          {I.acaTaxFreeFirst === 1 && (I.benchmarkPremium || 0) > 0 && ' "Roth drawn first": the Projection took Roth money before taxable and pre-tax accounts that year so withdrawals did not add to MAGI.'}
          {I.acaTaxFreeFirst === 2 && (I.benchmarkPremium || 0) > 0 && ' "Taxable, then Roth": the Projection drew taxable money, then Roth, ahead of pre-tax accounts that year, so only the gain share of a taxable sale counted toward MAGI.'}
          {!I.acaTaxFreeFirst && (I.benchmarkPremium || 0) > 0 && overCliffYears > 0 && ` ${overCliffYears} of these years are over the 400% cliff. No credit is paid in them. The order money is withdrawn in is set in the ACA inputs above.`}
          {(I.benchmarkPremium || 0) > 0 && ' Net premium is in that year\'s real dollars and prices only the people enrolled that year, with the benchmark grown by healthcare inflation.'}
        </div>
      </div>
      <DrawdownGuide inputs={I} update={update} proj={proj} />
      <div className="card sec">
        <CardTitle>FPL income tiers — ACA contribution caps for your household ({acaHouseholdSizeOf(I)} people, FPL = {fmt$(sub.fpl)})</CardTitle>
        <div tabIndex={0} role="region" aria-label="FPL income tiers table" style={{ overflowX: 'auto', marginTop: 8 }}>
          <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 13 }}>
            <thead>
              <tr style={{ borderBottom: '1px solid var(--border)', opacity: 0.7 }}>
                <th style={{ textAlign: 'left',  padding: '4px 8px' }}>Tier</th>
                <th style={{ textAlign: 'right', padding: '4px 8px' }}>Max MAGI</th>
                <th style={{ textAlign: 'right', padding: '4px 8px' }}>Cap %</th>
                <th style={{ textAlign: 'right', padding: '4px 8px' }}>Max out-of-pocket</th>
              </tr>
            </thead>
            <tbody>
              {sub.tiers.map((t, i) => {
                const isCurrentTier = sub.fplPct >= (i === 0 ? 0 : sub.tiers[i - 1] ? ((sub.tiers[i - 1].maxMAGI as number) / sub.fpl) : 0)
                  && (t.maxMAGI == null || sub.magi <= t.maxMAGI)
                const highlight = isCurrentTier ? { background: 'var(--accent-bg)', fontWeight: 600 } : {}
                const maxOOP = t.maxMAGI != null ? (t.maxMAGI as number) * t.capPct : null
                return (
                  <tr key={i} style={{ borderBottom: '1px solid var(--border)', ...highlight }}>
                    <td style={{ padding: '5px 8px' }}>{t.label}{isCurrentTier ? ' ← you' : ''}</td>
                    <td style={{ padding: '5px 8px', textAlign: 'right' }}>{t.maxMAGI != null ? fmt$(t.maxMAGI as number) : '—'}</td>
                    <td style={{ padding: '5px 8px', textAlign: 'right' }}>{fmtPct(t.capPct)}</td>
                    <td style={{ padding: '5px 8px', textAlign: 'right', color: 'var(--amber)' }}>{maxOOP != null ? fmt$(maxOOP) : '—'}</td>
                  </tr>
                )
              })}
            </tbody>
          </table>
        </div>
        <div className="note" style={{ marginTop: 10 }}>
          Estimated MAGI{yearNote} is <strong>{fmt$(sub.magi)}</strong> ({fplPctFormatted} FPL).
          {magiIsAuto && convMagi(first) > 0 && ` In ${first.year} your plan's Roth conversions add ${fmt$(convMagi(first))} of income, which puts MAGI at ${fmt$(first.acaMagi)} (${(first.acaFplPct * 100).toFixed(0)}% FPL) and the contribution cap at ${fmtPct(sub.maxContribPct)}.`}
          {magiIsAuto && first.acaWages > 0 && ` Earnings still in MAGI that year: ${fmt$(first.acaWages)}${wagesEnd ? `; they drop out in ${wagesEnd.year}` : ''}.`}{' '}
          <GlossaryLink id="aca" onNav={onNav}>What counts toward MAGI</GlossaryLink>
        </div>
      </div>
    </div>
  )
}
