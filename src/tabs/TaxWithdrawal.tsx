import React, { useMemo } from 'react'
import type { TabProps } from '../types/index'
import { calcProjection, rmdStartAge, needAfterSS, annualNeedPreSS, stateMoveIndex, gainHarvestOn } from '../calc/engine'
import { STATE_INCOME_TAX_TABLE } from '../constants/stateIncomeTax'
import { fmtAxis, fmtApprox, fmtK, fmt$, fmtLess$ } from '../format/index'
import { KPI } from '../components/KPI'
import { CardTitle } from '../components/CardTitle'
import { StatRow } from '../components/StatRow'
import { TabDescription } from '../components/TabDescription'
import { GlossaryLink } from '../components/GlossaryLink'
import { yearOf } from '../utils/calendar'
import { retiredRows, taxChartSeries, lifetimeTaxAndPremiums } from '../utils/taxChartSeries'
import { ChartCanvas, chartDefaults, getCC } from '../components/ChartCanvas'
import { FLAGS } from '../flags'
import { isTabEnabled } from '../tabsManifest'
import { TraceValue } from '../trace/TraceValue'
import { DrawOrderCompare } from './strategy/DrawOrderCompare'
import { dollarYear } from '../state/defaults'
import { AFTER_SS, YEARLY_NEED } from '../utils/terms'

export function TaxWithdrawal({ inputs: I, onNav }: TabProps): React.JSX.Element {
  const proj     = useMemo(() => calcProjection(I), [I])
  const moveIdx  = stateMoveIndex(I)
  const allRetRows = useMemo(() => retiredRows(proj), [proj])
  // 0% gain harvesting: compared with the same plan with harvesting off (the row carries gainHarvested only when it is on).
  const harvesting = gainHarvestOn(I)
  const harvestOff = useMemo(() => (harvesting ? calcProjection({ ...I, gainHarvestOn: 0 }) : null), [I, harvesting])
  const harvestSaved = harvestOff ? lifetimeTaxAndPremiums(harvestOff) - lifetimeTaxAndPremiums(proj) : 0
  const harvestedTotal = proj.reduce((s, r) => s + (r.gainHarvested ?? 0), 0)

  const taxChartConfig = useMemo(() => () => {
    const { labels, ltcg, ordinary: ord, ss, niit, conversion, addlState: addlSt } = taxChartSeries(allRetRows)
    const defaults = chartDefaults()
    const cc = getCC()
    return {
      type: 'bar',
      data: {
        labels,
        datasets: [
          { label: 'Federal tax on capital gains', data: ltcg, backgroundColor: cc.green,  stack: 'tax' },
          { label: 'Ordinary income tax (federal + state)', data: ord, backgroundColor: cc.accent, stack: 'tax' },
          { label: 'Tax on SS (federal + state)', data: ss,  backgroundColor: cc.amber,  stack: 'tax' },
          { label: 'Federal tax on Roth conversions', data: conversion, backgroundColor: cc.blue, stack: 'tax' },
          { label: 'Investment income tax (NIIT)', data: niit, backgroundColor: cc.red,   stack: 'tax' },
          { label: 'State tax (conversions & gains)', data: addlSt, backgroundColor: cc.purple, stack: 'tax' },
        ],
      },
      options: {
        ...defaults,
        plugins: {
          ...defaults.plugins,
          tooltip: {
            ...defaults.plugins?.tooltip,
            callbacks: { label: (ctx: { dataset: { label: string }, raw: number }) => ` ${ctx.dataset.label}: ${fmtK(ctx.raw)}` },
          },
        },
        scales: {
          x: { ...defaults.scales?.x, stacked: true },
          y: { ...defaults.scales?.y, stacked: true, ticks: { ...defaults.scales?.y?.ticks, callback: (v: number | string) => fmtAxis(Number(v)) } },
        },
      },
    }
  }, [allRetRows])

  const p2on     = I.p2Enabled !== 0
  const p1RmdAge = rmdStartAge(I.p1BirthYear)
  const need     = needAfterSS(I)
  const netDraw  = need.net
  const before   = annualNeedPreSS(I)
  const acaPriced = (I.benchmarkPremium || 0) > 0 && allRetRows.some(r => r.acaApplies)
  const covered  = need.p1SS + need.p2SS - need.spend - need.p1Medicare - need.p2Medicare

  // First retirement row with IRMAA — used for callout
  const firstIrmaaRow = allRetRows.find(r => r.irmaaSurcharge > 0)
  const tipNetDraw = p2on
    ? `${fmt$(I.annualSpend || 0)} spend + ${fmt$(I.p1MedicareCost || 0)} ${I.p1Name} Medicare + ${fmt$(I.p2MedicareCost || 0)} ${I.p2Name} Medicare − ${fmt$(need.p1SS)} ${I.p1Name} SS − ${fmt$(need.p2SS)} ${I.p2Name} SS = ${fmtK(netDraw)}`
    : `${fmt$(I.annualSpend || 0)} spend + ${fmt$(I.p1MedicareCost || 0)} ${I.p1Name} Medicare − ${fmt$(need.p1SS)} ${I.p1Name} SS = ${fmtK(netDraw)}`

  return (
    <div>
      <TabDescription tab="tax" />
      <div className="sec kpis">
        <KPI label="Draw order"   value={I.retirementPretaxFirst === 1 ? '401k/Traditional IRA → Taxable → Roth → HSA' : 'Taxable → 401k/Traditional IRA → Roth → HSA'} color="xs" sub={I.acaTaxFreeFirst && (I.benchmarkPremium || 0) > 0 ? 'ACA years use the ACA order' : 'same order every year'} />
        <KPI label="RMD starts at age"  value={String(p1RmdAge)} color="sm" sub={`SECURE 2.0 · born ${yearOf(I) - (I.p1Age || 0)}`} />
        <KPI label={`Yearly need ${AFTER_SS}`} value={<TraceValue id="taxNet" inputs={I} displayed={netDraw}>{fmtK(netDraw)}</TraceValue>} color="sm" sub={`before income tax · ${dollarYear(I)} dollars`} tip={tipNetDraw} />
        {harvesting && (
          <KPI label="Tax and premiums saved" value={`${harvestSaved < 0 ? '−' : ''}${fmt$(Math.abs(harvestSaved))}`} color={harvestSaved < 0 ? 'amber sm' : 'green sm'}
            sub={harvestSaved < 0 ? 'costs more than it saves' : `lifetime · ${fmt$(harvestedTotal)} harvested`}
            tip="Lifetime federal and state income tax, NIIT, tax on Social Security, IRMAA surcharges and ACA net premiums, compared with the same plan with 0% gain harvesting off. Harvesting can make Social Security taxable, costs state tax now and can shrink an ACA subsidy. Gains never sold get a stepped-up basis at death. A model result for comparison, not tax advice." />
        )}
      </div>
      <div className="sec"><DrawOrderCompare inputs={I} /></div>
      {FLAGS.taxIrmaaCallout && firstIrmaaRow && (
        <div className="note sec" style={{ color: 'var(--amber)', borderLeftColor: 'var(--amber)' }}>
          The Medicare surcharge (IRMAA) begins at age {firstIrmaaRow.p1age} ({firstIrmaaRow.year}): {fmtApprox(firstIrmaaRow.irmaaSurcharge)} a year. The RMD Projections tab has each year.
        </div>
      )}
      <div className="card sec">
        <CardTitle tip="Stacked bars of estimated tax in each retirement year: tax on long-term capital gains, ordinary income, Social Security, Roth conversions, net investment income (NIIT), and state tax on conversions and gains. Hover a bar for each piece.">Annual tax breakdown in retirement ({dollarYear(I)} $)</CardTitle>
        <ChartCanvas buildConfig={taxChartConfig} deps={[allRetRows]} height={260} ariaLabel="Annual tax breakdown in retirement — LTCG, ordinary income, tax on Social Security, NIIT, and state tax on conversions and gains" />
        <div className="chart-hint">The ordinary income and Social Security bars include state tax. The capital gains and Roth conversion bars are federal only: their state tax is the separate state bar, which stays empty until you pick a state.</div>
        {moveIdx !== null && I.stateMoveSelection && (
          <div className="note">Every year from {yearOf(I) + moveIdx}, when {I.p1Name || 'Person 1'} is {I.stateMoveAge}, is taxed by {STATE_INCOME_TAX_TABLE[I.stateMoveSelection.state]?.name ?? I.stateMoveSelection.state}.</div>
        )}
        <div className="note"><GlossaryLink id="tax" onNav={onNav}>How Social Security and required withdrawals change your tax bracket</GlossaryLink></div>
      </div>
      {FLAGS.taxWaterfall && (
        <div className="card sec">
          <CardTitle tip="From your inputs, before income tax. The Projection adds taxes, home costs, debts and healthcare growth, and prices ACA years from income when a benchmark premium is set, so its figures differ.">What the portfolio has to cover ({dollarYear(I)} $)</CardTitle>
          <div className="g2">
            <div>
              <div className="note" style={{ marginTop: 0 }}>Before Social Security and Medicare</div>
              <StatRow label="Annual spend"           value={fmt$(before.spend)} />
              <StatRow label={`+ ${I.p1Name} healthcare`} value={fmt$(before.p1hc)} />
              {p2on && <StatRow label={`+ ${I.p2Name} healthcare`} value={fmt$(before.p2hc)} />}
              <StatRow label={`= ${YEARLY_NEED}`} value={<TraceValue id="annualNeed" inputs={I} displayed={before.total}>{fmt$(before.total)}</TraceValue>} color="amber" sub={acaPriced ? 'Health insurance as you entered it. The Projection prices ACA years from income.' : undefined} />
            </div>
            <div>
              <div className="note" style={{ marginTop: 0 }}>{p2on ? 'Once both collect Social Security and are on Medicare' : 'Once on Social Security and Medicare'}</div>
              <StatRow label="Annual spend"           value={fmt$(need.spend)} />
              <StatRow label={`+ ${I.p1Name} Medicare`} value={fmt$(need.p1Medicare)} />
              {p2on && <StatRow label={`+ ${I.p2Name} Medicare`} value={fmt$(need.p2Medicare)} />}
              <StatRow label={`− ${I.p1Name} SS`}   value={fmtLess$(need.p1SS)} color="green" />
              {p2on && <StatRow label={`− ${I.p2Name} SS`} value={fmtLess$(need.p2SS)} color="green" />}
              <StatRow label={`= Yearly need ${AFTER_SS}`} value={<TraceValue id="taxNet" inputs={I} displayed={netDraw}>{fmt$(netDraw)}</TraceValue>} sub={covered > 0 ? `Social Security covers it, with ${fmt$(covered)} to spare` : undefined} />
            </div>
          </div>
        </div>
      )}
      {isTabEnabled('projection') && (
        <button className="btn-link" onClick={() => onNav('projection')}>See each year of retirement in the Projection →</button>
      )}
    </div>
  )
}
