import { describe, expect, it } from 'vitest'
import { fmtSuccess } from '../format/index'
import { successTone } from './successTone'

describe('successTone', () => {
  it('is green from 85%, amber from 70% and red below', () => {
    expect([1, 0.95, 0.85].map(successTone)).toEqual(['green', 'green', 'green'])
    expect([0.84, 0.75, 0.7].map(successTone)).toEqual(['amber', 'amber', 'amber'])
    expect([0.69, 0.3, 0].map(successTone)).toEqual(['red', 'red', 'red'])
  })

  it('agrees with the percent on screen at each edge', () => {
    for (let i = 6800; i <= 8600; i++) {
      const rate = i / 10000
      const shown = parseInt(fmtSuccess(rate), 10)
      expect(successTone(rate), fmtSuccess(rate)).toBe(shown >= 85 ? 'green' : shown >= 70 ? 'amber' : 'red')
    }
  })
})
