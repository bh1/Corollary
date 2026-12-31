import { describe, expect, it } from 'vitest'
import { FUNDED_TONE_TIP, fundedTone } from './fundedTone'

describe('fundedTone', () => {
  it.each([[1.2, 'green'], [0.85, 'green'], [0.846, 'green'], [0.844, 'amber'], [0.5, 'amber'], [0.496, 'amber'], [0.494, 'red'], [0, 'red']] as const)(
    '%d is %s, by the whole percent on screen', (pct, tone) => expect(fundedTone(pct)).toBe(tone))

  it('the tooltip states the scale', () => expect(FUNDED_TONE_TIP).toBe('Green is 85% or more, amber 50% or more, red below.'))
})
