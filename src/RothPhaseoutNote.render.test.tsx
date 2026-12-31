import { describe, it, expect } from 'vitest'
import { BASE } from './calc/__fixtures__/baseInputs'
import { calcProjection } from './calc/engine'
import { rothPhaseoutNote } from './tabs/inputs/keyRenderers'
import type { FireInputs } from './types/index'

const noteFor = (inputs: FireInputs, p: 'p1' | 'p2' = 'p1'): string => rothPhaseoutNote(inputs, p) ?? ''

const couple: FireInputs = {
  ...BASE, p1Salary: 135_000, p2Salary: 130_000, p1ContribRate: 0.15, p2ContribRate: 0.15,
  p1RothContrib: 7000, p2RothContrib: 7000, rothPhaseoutMFJLo: 242_000, rothPhaseoutMFJHi: 252_000,
}

describe('the Roth IRA income-limit note', () => {
  it('stays quiet when 401(k) deferrals bring income under the limit', () => {
    expect(calcProjection(couple)[0].rothDemand).toBe(14_000)
    expect(noteFor(couple)).toBe('')
    expect(noteFor(couple, 'p2')).toBe('')
  })

  it('appears when bonuses push income over the limit, though the salaries alone are under it', () => {
    const I = { ...couple, p1Salary: 120_000, p2Salary: 110_000, p1Bonus: 0.3, p2Bonus: 0.3 }
    expect(calcProjection(I)[0].rothDemand).toBe(0)
    expect(noteFor(I)).toContain('None allowed')
  })

  it('names the amount allowed inside the phase-out range, the same one the projection uses', () => {
    const I = { ...couple, p1ContribRate: 0, p2ContribRate: 0, p1Salary: 124_000, p2Salary: 123_000, p2RothContrib: 0 }
    const allowed = calcProjection(I)[0].rothDemand
    expect(allowed).toBeGreaterThan(0)
    expect(allowed).toBeLessThan(7000)
    expect(noteFor(I)).toContain(`Only $${Math.round(allowed).toLocaleString('en-US')} allowed`)
  })

  it('says nothing when the amount still fits in the reduced room, or when that person has retired', () => {
    const I = { ...couple, p1ContribRate: 0, p2ContribRate: 0, p1Salary: 124_000, p2Salary: 123_000 }
    expect(noteFor({ ...I, p1RothContrib: 500 })).toBe('')
    expect(noteFor({ ...I, p1Salary: 300_000, p2Salary: 300_000, p1RetireAge: BASE.p1Age - 1 })).toBe('')
  })
})
