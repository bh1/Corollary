import type { ProjectionRow } from '../types'

/** Every retired year: the Withdrawal Sequencing chart plots all of them, so no later tax is hidden. */
export const retiredRows = (proj: readonly ProjectionRow[]): ProjectionRow[] => proj.filter(r => r.p1ret || r.p2ret)

/** Lifetime income tax (federal, state, NIIT, tax on Social Security and on conversions, as Compare counts it), IRMAA
 *  surcharges and ACA net premiums: what 0% gain harvesting trades against, compared with the same plan with harvesting off. */
export const lifetimeTaxAndPremiums = (rows: readonly ProjectionRow[]): number =>
  rows.reduce((s, r) => s + r.ordinaryTax + r.ltcgTax + r.addlStateTax + r.niit + r.ssTax + r.convTaxCost + (r.iraConvTaxCost ?? 0) + r.irmaaSurcharge + r.acaNetPremium, 0)

/** The stacked series of the annual tax chart; their sum over a row is that year's tax in the projection. */
export function taxChartSeries(rows: readonly ProjectionRow[]) {
  return {
    labels: rows.map(r => String(r.year)),
    ltcg: rows.map(r => r.ltcgTax),
    ordinary: rows.map(r => r.ordinaryTax),
    ss: rows.map(r => r.ssTax),
    niit: rows.map(r => r.niit),
    conversion: rows.map(r => r.convTaxCost + (r.iraConvTaxCost ?? 0)),
    addlState: rows.map(r => r.addlStateTax),
  }
}
