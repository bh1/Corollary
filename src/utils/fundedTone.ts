import { FUNDED_FRACTION_OK } from '../constants/financial'

export type FundedTone = 'green' | 'amber' | 'red'

const FUNDED_FRACTION_LOW = 0.5

/** One colour scale for the funded gauges, tiles and lists, so the same share reads the same on every screen. It reads the whole percent on screen, so "85%" is never amber. */
export const fundedTone = (pct: number): FundedTone => {
  const shown = Math.round(pct * 100) / 100
  return shown >= FUNDED_FRACTION_OK ? 'green' : shown >= FUNDED_FRACTION_LOW ? 'amber' : 'red'
}

export const CHIP_TONE: Record<FundedTone, 'good' | 'warn' | 'bad'> = { green: 'good', amber: 'warn', red: 'bad' }

export const FUNDED_TONE_TIP = `Green is ${FUNDED_FRACTION_OK * 100}% or more, amber ${FUNDED_FRACTION_LOW * 100}% or more, red below.`
