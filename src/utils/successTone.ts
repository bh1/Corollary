import { MC_CAUTION_THRESHOLD, MC_OK_THRESHOLD } from '../constants/financial'
import { successPercent } from '../format/index'
import type { FundedTone } from './fundedTone'

/** One colour scale for a success rate on every screen. It reads the whole percent `fmtSuccess` shows, so "85%" is never amber and "84%" never green. */
export const successTone = (rate: number): FundedTone => {
  const shown = successPercent(rate)
  return shown >= MC_OK_THRESHOLD * 100 ? 'green' : shown >= MC_CAUTION_THRESHOLD * 100 ? 'amber' : 'red'
}
