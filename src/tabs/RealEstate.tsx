import React, { useMemo } from 'react'
import type { TabProps } from '../types/index'
import {
  calcProjection, mortgageBalance,
  mortgagePayoffMonths, retirementRow, homeParts, homeSaleAge, homeStartAge, hasHome, isRetiredAt,
} from '../calc/engine'
import { fmtK, fmt$, fmtPct, r2 } from '../format/index'
import { KPI } from '../components/KPI'
import { CardTitle } from '../components/CardTitle'
import { StatRow } from '../components/StatRow'
import { ChartCanvas, chartDefaults, getCC } from '../components/ChartCanvas'
import type { ChartType, TooltipItem } from 'chart.js'
import { yearOf } from '../utils/calendar'
import { inputsPath } from './inputs/sections'
import { TabDescription } from '../components/TabDescription'
import { TraceValue } from '../trace/TraceValue'
import { dollarYear } from '../state/defaults'
import { PMI_CANCEL_LTV } from '../constants/financial'

export function RealEstate({ inputs: I }: TabProps): React.JSX.Element {
  const enabled = hasHome(I)
  const proj = useMemo(() => calcProjection(I), [I])

  const owned = !!I.homeOwnedNow
  const { price, downAmt, downPct, principal: mortgagePrin, rate: mortRate, termYrs: mortTermYrs, extra: extraMonthly, baseMonthly, totalMonthly, annualPropTax, annualInsurance, annualMaintenance, pmiMonthly, pmiPayments, totalPmi, monthlyPayment, monthlyHold, stdInterest: totalInterest, accelInterest } = homeParts(I)
  const purchaseP1Age  = homeStartAge(I)

  const monthlyRent = (I.currentAnnualRent || 0) / 12
  const overRent = monthlyHold - monthlyRent
  const insuranceUnsplit = !annualInsurance && annualMaintenance > 0

  const pmiEndAge = purchaseP1Age + Math.floor(pmiPayments / 12)
  const pmiBase = !owned ? 'the price' : I.homePurchasePrice > 0 ? 'the price you paid' : 'today’s value'
  const pmiMissing = !owned && !(I.homePmiPct > 0) && downPct < 1 - PMI_CANCEL_LTV

  // Standard payoff
  const paidOff        = owned && mortgagePrin <= 0
  const termText       = `${+mortTermYrs.toFixed(1)}`
  const payoffMonths   = mortTermYrs * 12
  const payoffP1Age    = Math.ceil(purchaseP1Age + mortTermYrs)

  // Accelerated payoff (with extra payment)
  const accelMonths    = extraMonthly > 0
    ? mortgagePayoffMonths(mortgagePrin, mortRate, mortTermYrs, extraMonthly)
    : payoffMonths
  const accelYears     = Math.ceil(accelMonths / 12)
  const accelPayoffAge = purchaseP1Age + accelYears
  const interestSaved  = totalInterest - accelInterest
  const yearsSaved     = Math.max(0, Math.ceil(mortTermYrs) - accelYears)

  // A home that sells at retirement is already $0 on the retirement row itself, so the
  // equity the sale releases is read off the same projection with the house kept.
  const keptProj = useMemo(() => (I.homeKeepAtRetire ? proj : calcProjection({ ...I, homeKeepAtRetire: 1 })), [I, proj])
  const retEquity = retirementRow(keptProj, I.p1RetireAge).homeEquity
  const soldAtRetire = Number.isFinite(homeSaleAge(I))
  const keptBecause = isRetiredAt(I.p1Age || 0, I.p1RetireAge) ? 'already retired' : purchaseP1Age >= I.p1RetireAge ? 'bought after retirement' : 'set in Home inputs'

  const equityRows = useMemo(
    () => proj.filter(r => r.homeEquity > 0 || r.p1age === purchaseP1Age),
    [proj, purchaseP1Age]
  )

  function equityConfig() {
    const d = chartDefaults()
    const cc = getCC()
    d.plugins!.tooltip!.callbacks = { label: (c: TooltipItem<ChartType>) => ' ' + fmtK(c.raw as number) }

    // Standard balance line
    const stdBalance = equityRows.map(r => {
      const yrs = r.p1age - purchaseP1Age
      const pmtsMade = Math.min(yrs * 12, payoffMonths)
      return r2(mortgageBalance(mortgagePrin, mortRate, mortTermYrs, pmtsMade))
    })
    // Accelerated balance line (only if extra payment set)
    const accelBalance = extraMonthly > 0
      ? equityRows.map(r => {
          const yrs = r.p1age - purchaseP1Age
          const pmtsMade = Math.min(yrs * 12, accelMonths)
          return r2(mortgageBalance(mortgagePrin, mortRate, mortTermYrs, pmtsMade, extraMonthly))
        })
      : null

    const datasets = [
      { label: 'Home equity',        data: equityRows.map(r => r.homeEquity), borderColor: cc.green, fill: false, pointRadius: 0, borderWidth: 2, tension: 0.2 },
      { label: 'Standard balance',   data: stdBalance,    borderColor: cc.amber, fill: false, pointRadius: 0, borderWidth: 2, tension: 0.2, borderDash: [4, 3] },
    ]
    if (accelBalance) {
      datasets.push({ label: `+${fmt$(extraMonthly)}/mo balance`, data: accelBalance, borderColor: cc.accent2, fill: false, pointRadius: 0, borderWidth: 1.5, tension: 0.2, borderDash: [2, 2] })
    }

    return { type: 'line', data: { labels: equityRows.map(r => r.p1age), datasets }, options: d }
  }

  if (!enabled) {
    return (
      <div>
        <div className="card sec">
          <CardTitle>No home entered</CardTitle>
          <div className="note">
            Turn on <em>Own a home, or plan to buy one?</em> in <strong>{inputsPath('home')}</strong> and fill in the details.
          </div>
        </div>
      </div>
    )
  }

  return (
    <div>
      <TabDescription tab="realestate" />
      <div className="sec kpis">
        {owned
          ? <KPI label="Home value today" value={fmtK(price)} color="accent" sub={paidOff ? 'no mortgage' : `${fmt$(mortgagePrin)} owed`} />
          : <KPI label="Purchase price" value={fmtK(price)} color="accent" sub={`${fmt$(downAmt)} down (${Math.round(downPct * 100)}%)`} />}
        <KPI label={paidOff ? 'Monthly tax and insurance' : 'Monthly mortgage payment'} value={<TraceValue id="homeMonthlyPayment" inputs={I} displayed={monthlyPayment}>{fmt$(monthlyPayment)}</TraceValue>}
          sub={paidOff ? `property tax${annualInsurance > 0 ? ' + insurance' : ''}` : `P&I${extraMonthly > 0 ? ' + extra' : ''} + property tax${annualInsurance > 0 ? ' + insurance' : ''}${pmiMonthly > 0 ? ' + PMI' : ''}`} />
        <KPI label="Monthly cost to hold" value={<TraceValue id="homeMonthlyHold" inputs={I} displayed={monthlyHold}>{fmt$(monthlyHold)}</TraceValue>} color="amber"
          sub={`${paidOff ? 'tax and insurance' : 'payment'} + ${fmt$(annualMaintenance / 12)} ${insuranceUnsplit ? 'insurance & maintenance' : 'maintenance'}`} />
        <KPI label="Mortgage payoff"   value={paidOff ? 'Paid off' : `${I.p1Name || 'Person 1'} age ${extraMonthly > 0 ? accelPayoffAge : payoffP1Age}`}
          color="green"
          sub={paidOff ? undefined : extraMonthly > 0 ? `${accelYears} yrs (${yearsSaved} yrs early)` : owned ? `${termText} years left` : `${mortTermYrs}-year term`} />
      </div>
      <div className="sec kpis">
        <KPI label={owned ? 'Interest left to pay' : 'Total interest paid'}   value={<TraceValue id="homeTotalInterest" inputs={I} displayed={extraMonthly > 0 ? accelInterest : totalInterest}>{fmtK(extraMonthly > 0 ? accelInterest : totalInterest)}</TraceValue>} color="amber" sub={extraMonthly > 0 ? `saved ${fmtK(interestSaved)} vs standard` : paidOff ? 'no mortgage' : owned ? 'until payoff' : 'over loan life'} />
        <KPI label="Home equity at retire" value={<TraceValue id="homeEquityRetire" inputs={I} displayed={retEquity}>{fmtK(retEquity)}</TraceValue>}   color="green" sub={`${I.p1Name || 'Person 1'} age ${I.p1RetireAge}${soldAtRetire ? ' · released to taxable on sale' : ''}`} />
        <KPI label="At retirement"         value={soldAtRetire ? 'Sell → reinvest' : 'Keep house'} color="sm" sub={soldAtRetire ? 'set in Home inputs' : keptBecause} />
        {owned
          ? <KPI label="Home equity today" value={fmtK(proj[0].homeEquity)} color={proj[0].homeEquity < 0 ? 'red' : 'green'} sub="value today − mortgage balance" />
          : <KPI label={`Purchase at ${I.p1Name || 'Person 1'} age`}    value={purchaseP1Age} sub={`year ${yearOf(I) + (purchaseP1Age - (I.p1Age || 0))}`} />}
      </div>

      <div className="card sec">
        <CardTitle tip="What the home costs each month while you are paying the mortgage. Property tax and home insurance are shown inside the mortgage payment, as a lender collects them through escrow. Maintenance is paid separately. PMI is included while you owe it. HOA dues, FHA mortgage insurance and utilities are not included.">Monthly cost{monthlyRent > 0 ? ' vs. your rent' : ''} ({dollarYear(I)} $)</CardTitle>
        <StatRow label="Principal and interest" value={extraMonthly > 0 ? fmt$(baseMonthly) : <TraceValue id="homeMonthlyPI" inputs={I} displayed={totalMonthly}>{fmt$(totalMonthly)}</TraceValue>} />
        {extraMonthly > 0 && <StatRow label="Extra principal" value={fmt$(extraMonthly)} />}
        <StatRow label="Property tax (escrow)" value={fmt$(annualPropTax / 12)} />
        <StatRow label="Home insurance (escrow)" value={insuranceUnsplit ? 'Not split out' : fmt$(annualInsurance / 12)}
          sub={insuranceUnsplit ? `Counted with maintenance below until you enter it in ${inputsPath('home')}` : undefined} />
        {pmiMonthly > 0 && <StatRow label="PMI" value={fmt$(pmiMonthly)} sub={`Ends around ${I.p1Name || 'Person 1'}’s age ${pmiEndAge}, once the loan is down to 80% of ${pmiBase}`} />}
        {pmiMissing && <StatRow label="PMI" value="Not entered" sub={`Usually charged with less than 20% down. Enter it in ${inputsPath('home')}`} />}
        <StatRow label={<strong>{paidOff ? 'Tax and insurance' : 'Mortgage payment'}</strong>} value={<strong>{fmt$(monthlyPayment)}</strong>} color="accent" />
        <StatRow label={insuranceUnsplit ? 'Insurance and maintenance' : 'Maintenance (paid separately)'} value={fmt$(annualMaintenance / 12)} />
        <StatRow label={<strong>Total cost to hold</strong>} value={<strong>{fmt$(monthlyHold)}</strong>} color="amber" />
        {monthlyRent > 0 && (
          <>
            <StatRow label="Your rent today" value={fmt$(monthlyRent)} />
            <StatRow label={<strong>{overRent >= 0 ? 'Owning costs more by' : 'Owning costs less by'}</strong>} value={<strong>{fmt$(Math.abs(overRent))}</strong>} color={overRent > 0 ? 'red' : 'green'} />
          </>
        )}
      </div>

      {extraMonthly > 0 && (
        <div className="card sec" style={{ borderColor: 'var(--green)', background: 'var(--green-bg)' }}>
          <CardTitle style={{ color: 'var(--green)' }}>Extra payment impact</CardTitle>
          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr 1fr', gap: 12, marginTop: 8 }}>
            <div>
              <div style={{ fontSize: 13, opacity: 0.7 }}>Interest saved</div>
              <div style={{ fontSize: 18, fontWeight: 600, color: 'var(--green)' }}>{fmtK(interestSaved)}</div>
            </div>
            <div>
              <div style={{ fontSize: 13, opacity: 0.7 }}>Payoff earlier</div>
              <div style={{ fontSize: 18, fontWeight: 600, color: 'var(--green)' }}>{yearsSaved} yrs</div>
            </div>
            <div>
              <div style={{ fontSize: 13, opacity: 0.7 }}>Payoff age ({I.p1Name || 'Person 1'})</div>
              <div style={{ fontSize: 18, fontWeight: 600 }}>{accelPayoffAge} vs {payoffP1Age}</div>
            </div>
          </div>
        </div>
      )}

      <div className="card sec">
          <CardTitle tip="Home equity (solid green) is the home's value minus the mortgage balance. The dashed amber line is the balance on the standard schedule. If you add an extra monthly payment, a third line shows the faster-falling balance. The chart starts at the purchase age, or today for a home you own now.">Equity vs remaining mortgage ({dollarYear(I)} $)</CardTitle>
          <ChartCanvas buildConfig={equityConfig} deps={[equityRows, mortgagePrin, mortRate, mortTermYrs, extraMonthly]} height={220} ariaLabel="Home equity growth and mortgage balance over time" />
          <div className="note">{I.homeAppreciation ? `Home value changes by ${fmtPct(I.homeAppreciation)} a year beyond inflation, in ${dollarYear(I)} dollars.` : `Home value held constant in ${dollarYear(I)} dollars (real value flat = appreciates at inflation).`}{extraMonthly > 0 ? ` Dashed line shows accelerated payoff with ${fmt$(extraMonthly)}/mo extra.` : ''}</div>
      </div>
      {(!owned || !paidOff) && (
        <div className="card sec">
          <CardTitle>Mortgage summary</CardTitle>
          {owned && <StatRow label="Interest rate" value={`${(mortRate * 100).toFixed(2)}%`} sub="Worked out from the balance, payment and years left" />}
          <StatRow label={extraMonthly > 0 ? 'Total interest (accelerated)' : owned ? 'Interest left to pay' : 'Total interest cost'} value={fmtK(extraMonthly > 0 ? accelInterest : totalInterest)} color="red" />
          {!owned && <StatRow label="Total all-in cost"          value={fmtK(price + totalPmi + (extraMonthly > 0 ? accelInterest : totalInterest) + (annualPropTax + (I.homeInsuranceMaint || 0)) * (extraMonthly > 0 ? accelYears : mortTermYrs))} color="amber" sub="Price, interest, tax, insurance and maintenance until the loan is paid off" />}
        </div>
      )}
      <div className="note sec">
        While you are working, carry cost is assumed to come out of salary — it shapes the cash-flow and Roth savings-gap figures rather than drawing on your accounts.
        In retirement it is added on top of your <em>Annual spend</em> for as long as you own the home, so do <strong>not</strong> also fold housing into that figure.
        PMI drops off once the loan is down to 80% of {pmiBase}, and the mortgage payment at payoff; property tax and insurance/maintenance continue. Selling at retirement ends the carry cost and moves the equity, net of capital gains tax above the §121 exclusion, into taxable.
        The plan never adds rent once someone retires: if you will rent then, include that rent in your retirement spending ({inputsPath('spending')}).
      </div>
    </div>
  )
}
