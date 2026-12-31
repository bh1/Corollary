import { fmtPct } from '../format/index'
import { steadyStateRow } from '../calc/engine'
import type { FireInputs, ProjectionRow } from '../types/index'

/** Colour for the net draw once Social Security has started, by the test FIRE Summary's effective withdrawal rate uses:
 *  green when that year's draw is within the withdrawal rate of that year's portfolio, amber when it is over. */
export function netDrawTone(proj: readonly ProjectionRow[], I: FireInputs): '' | 'green' | 'amber' {
  const row = steadyStateRow(proj, I)
  if (!row) return ''
  return row.netDraw <= 0 || (row.combined > 0 && row.netDraw / row.combined <= I.swr) ? 'green' : 'amber'
}

export const netDrawToneTip = (I: FireInputs): string =>
  `Green when it is within your ${fmtPct(I.swr)} withdrawal rate of that year's portfolio, amber when it is over.`
