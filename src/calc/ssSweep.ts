import { calcProjection } from './projection.js'
import { earliestOpenClaim, ssClaimSweep, type SSClaimRow, type SSPartner } from './ss.js'
import type { CalcInputs } from '../types/index.js'

/** `ssClaimSweep` run on the plan's own earnings, so the claim-age table includes what the retirement earnings test
 *  withholds from an early claim while someone is still working. Only claims still open to the person are swept, so the
 *  table is empty once they are collecting. Lives apart from ss.ts because the projection imports it. */
export function ssClaimSweepForPlan(I: CalcInputs, who: SSPartner): SSClaimRow[] {
  const from = earliestOpenClaim(I, who)
  if (from === null) return []
  const earned = new Map<number, number>()
  for (const r of calcProjection(I)) earned.set(who === 'p1' ? r.p1age : r.p2age, who === 'p1' ? r.p1TestEarnings : r.p2TestEarnings)
  return ssClaimSweep(I, who, age => earned.get(age) ?? 0, from)
}
