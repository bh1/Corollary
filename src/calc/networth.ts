import type { ProjectionRow } from '../types/index.js'

// Shared by NetWorthWaterfall (its own "Total net worth" KPI) and the Dashboard hero, so the
// two can never disagree. Previously NetWorthWaterfall's inline version only ever subtracted
// vehicle loans — p1debt/p2debt (credit cards, personal/student loans; already tracked and
// amortized per row for the cash-flow waterfall) were never subtracted from net worth at all.
// Every input here is already carried on the row, so this works for any year, not just today.
export function calcNetWorth(row: ProjectionRow): number {
  return row.p1Total + row.p2Total + (row.p1InheritedIraBalance || 0) + (row.p2InheritedIraBalance || 0) + (row.homeEquity || 0) - (row.totalVehicleDebt || 0) - (row.totalDebt || 0)
}
