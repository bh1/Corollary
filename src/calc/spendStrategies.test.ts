import { describe, expect, it } from 'vitest'
import { calcMonteCarlo, monteCarloSetup, spendRulePath } from './montecarlo'
import { withSpendRule } from './spending'
import { BASE } from './__fixtures__/baseInputs'

describe('spending rule choice', () => {
  const run = (spendRule: 'guytonKlinger' | 'abw' | 'vanguard') => calcMonteCarlo({ ...BASE, spendRule }, 1000)!

  it('every rule runs down the same paths: the rigid rate and portfolio bands never move', () => {
    const [gk, abw, vg] = [run('guytonKlinger'), run('abw'), run('vanguard')]
    for (const other of [abw, vg]) {
      expect(other.successRate).toBe(gk.successRate)
      expect(other.bands).toEqual(gk.bands)
    }
    expect(new Set([gk.medianLifetimeSpend, abw.medianLifetimeSpend, vg.medianLifetimeSpend]).size).toBe(3)
  })

  it('the result names the rule that ran', () => {
    expect(run('abw').spendRule).toBe('abw')
    expect(run('vanguard').spendRule).toBe('vanguard')
    expect(withSpendRule('vanguard')).toBe('with Vanguard dynamic')
    expect(withSpendRule(undefined)).toBe('with guardrails')
  })

  it('Guyton-Klinger chosen explicitly is the result the app always gave', () => {
    expect(run('guytonKlinger')).toEqual(calcMonteCarlo(BASE, 1000))
  })
})

describe('edge cases', () => {
  it('a negative cap is read as the default, never as a forced raise or cut, and is warned about', async () => {
    const { getInputWarnings } = await import('../utils/planWarnings')
    const neg = calcMonteCarlo({ ...BASE, spendRule: 'vanguard', vanguardCutCap: -0.05 }, 500)!
    expect(neg).toEqual(calcMonteCarlo({ ...BASE, spendRule: 'vanguard', vanguardCutCap: 0.025 }, 500))
    expect(getInputWarnings({ ...BASE, vanguardCutCap: -0.05 }).some(w => w.section === 'spend-rule')).toBe(true)
    expect(getInputWarnings(BASE).some(w => w.section === 'spend-rule')).toBe(false)
  })

  it('the average-return path covers the simulation horizon and starts from its starting portfolio', () => {
    const setup = monteCarloSetup(BASE)!
    const { rows } = spendRulePath(BASE, 'abw')
    expect(rows).toHaveLength(setup.rows.length)
    expect(rows[0]!.portfolio).toBe(setup.startVal)
  })

  it('on the average path amortization settles on one multiple from the first year, with no first-year step', () => {
    const setup = monteCarloSetup(BASE)!
    const ms = spendRulePath(BASE, 'abw').rows.slice(setup.startLoopAt).map(r => r.mult).filter(m => m > 0.75 && m < 1.5)
    expect(ms.length).toBeGreaterThan(5)
    for (let i = 1; i < ms.length; i++) expect(ms[i]).toBeCloseTo(ms[0]!, 6)
  })

  it('Vanguard aims at the withdrawal rate of the first year everyone is retired, not a staggered first year', () => {
    const I = { ...BASE, p2RetireAge: BASE.p1RetireAge + (BASE.p1Age - BASE.p2Age) + 4 }
    const setup = monteCarloSetup(I)!
    expect(setup.settled.yearIdx).toBeGreaterThan(0)
    const { startRate } = spendRulePath(I, 'vanguard')
    expect(startRate).toBeCloseTo(setup.draws[setup.settled.yearIdx]!.total / setup.settled.portfolio, 12)
    expect(startRate).not.toBeCloseTo(setup.draws[0]!.total / setup.startVal, 4)
  })
})
