import { describe, it, expect } from 'vitest'
import { renderToString } from 'react-dom/server'
import { createElement } from 'react'
import { FIREHero } from './FIREHero'
import { BASE } from '../../calc/__fixtures__/baseInputs'
import type { EarliestFireResult, MonteCarloResult } from '../../types/index'

const found = (age: number): EarliestFireResult => ({ age, successRate: 0.889, rateBefore: 0.841, plannedRate: 0.971, iterations: 10000, threshold: 0.85 })
const base = { inputs: BASE, mc: null, currentAge: 47, p1RetireAge: 62, savingsRate: 0.24 as number | null, netWorth: 1_940_000, tipYearsToFire: 'tip', tipPlanSuccess: 'tip' }
const html = (earliestFire: EarliestFireResult | null) => renderToString(createElement(FIREHero, { ...base, earliestFire }))

describe('FIREHero years until you can retire', () => {
  it('counts years from today to the earliest age that clears the Monte Carlo bar', () => {
    const out = html(found(59))
    expect(out).toContain('Years until you can retire')
    expect(out).toContain('12 yrs')
    expect(out).toContain('Can retire at 59 (85% success)')
    expect(out).toContain('var(--green-bg)')
  })

  it('stays green, when the earliest age is the planned age', () => {
    const out = html(found(62))
    expect(out).toContain('Can retire at 62 (85% success)')
    expect(out).toContain('var(--green-bg)')
  })

  it('says Now when the earliest age is today or already past', () => {
    expect(html(found(47))).toMatch(/>Now</)
    expect(html(found(40))).toMatch(/>Now</)
  })

  it('shows the planned age and an amber card when the earliest age is later than planned', () => {
    const out = html(found(65))
    expect(out).toContain('18 yrs')
    expect(out).toContain('Can retire at 65 (85% success)')
    expect(out.replace(/<!-- -->/g, '')).toContain('Planned: 62')
    expect(out).toContain('var(--amber-bg)')
  })

  it('says Calculating, uncoloured, while the simulation runs, and No data only when it has nothing', () => {
    const rate = (over: object) => renderToString(createElement(FIREHero, { ...base, earliestFire: found(59), ...over })).replace(/<!-- -->/g, '')
    const old = { successRate: 0.895 } as MonteCarloResult
    const both = { model: 'both' as const, mc: old, histMc: old, histEarliestFire: found(60) }
    for (const over of [{ mcLoading: true }, { mcLoading: true, mc: old }, { ...both, mcLoading: true }]) {
      const out = rate(over)
      expect(out).toContain('Calculating')
      expect(out).not.toMatch(/89%|90%|85% bar/)
    }
    expect(rate({})).toContain('No data')
    expect(rate({ mc: old })).toContain('Clears the 85% bar')
  })

  it('stays neutral, not red, while the search is still running', () => {
    const out = html(null)
    expect(out).toContain('…')
    expect(out).toContain('Calculating')
    expect(out).not.toContain('var(--red-bg)')
  })

  it('shows a retired household as Retired, judged against the bar, never years to go back to work', () => {
    const retiredIn = { ...BASE, p1Age: 66, p1RetireAge: 64 }
    const r = (age: number | null, plannedRate: number) => renderToString(createElement(FIREHero, { ...base, inputs: retiredIn, currentAge: 66, p1RetireAge: 64, earliestFire: { age, successRate: null, rateBefore: null, plannedRate, iterations: 10000, threshold: 0.85, retired: true } })).replace(/<!-- -->/g, '')
    const short = r(null, 0.754)
    expect(short).toContain('Retired')
    expect(short).toContain('Since age 64')
    expect(short).toContain('Below the 85% bar')
    expect(short).toContain('var(--amber-bg)')
    expect(short).not.toContain('Years until you can retire')
    const ok = r(66, 0.925)
    expect(ok).toContain('Clears the 85% bar')
    expect(ok).toContain('var(--green-bg)')
    expect(r(null, 0.4)).toContain('var(--red-bg)')
    const none = renderToString(createElement(FIREHero, { ...base, inputs: retiredIn, currentAge: 66, p1RetireAge: 64, earliestFire: { age: null, successRate: null, rateBefore: null, plannedRate: null, iterations: 10000, threshold: 0.85, retired: true } }))
    expect(none).toContain('Nothing to simulate')
    const bothRetired = renderToString(createElement(FIREHero, { ...base, inputs: { ...retiredIn, p2Age: 64, p2RetireAge: 62 }, savingsRate: null, currentAge: 66, p1RetireAge: 64, earliestFire: null }))
    expect(bothRetired).toContain('Retired · no earned income')
    expect(renderToString(createElement(FIREHero, { ...base, savingsRate: null, earliestFire: found(60) }))).toContain('Enter income &amp; contributions')
    expect(none).toContain('var(--bg2)')
  })

  it('goes red and names the bar when no age reaches it', () => {
    const out = html({ ...found(59), age: null, successRate: null, rateBefore: null })
    expect(out).toContain('No age reaches 85% success')
    expect(out).toContain('var(--red-bg)')
  })
})

describe('FIREHero return model', () => {
  const mcAt = (successRate: number) => ({ successRate }) as unknown as import('../../types/index').MonteCarloResult
  const render = (extra: object) => renderToString(createElement(FIREHero, { ...base, earliestFire: found(65), mc: mcAt(0.873), ...extra })).replace(/<!-- -->/g, '')

  it('assumed shows only the assumed numbers', () => {
    const out = render({ model: 'assumed', histMc: mcAt(0.995), histEarliestFire: found(57) })
    expect(out).toContain('87%')
    expect(out).not.toContain('assumed: ')
    expect(out).not.toContain('hero-range')
  })

  it('historical leads with the historical numbers and keeps the assumed ones in a chip', () => {
    const out = render({ model: 'historical', histMc: mcAt(0.995), histEarliestFire: found(57) })
    expect(out).toContain('over 99%')
    expect(out).toContain('10 yrs')
    expect(out).toContain('assumed: 87%')
    expect(out).toContain('assumed: 18 yrs')
  })

  it('states the returns behind the rate, from the plan or from history', () => {
    const plan = { ...BASE, returnRetire: 0.055, inflation: 0.03, returnStdDev: 0.14 }
    const assumed = render({ inputs: plan, model: 'assumed' })
    expect(assumed).toContain('Assumes 2.4% after inflation, 14% swings')
    const hist = render({ inputs: plan, model: 'historical', histMc: mcAt(0.95), histEarliestFire: found(57) })
    expect(hist).toContain('US stock history, 1872–2025:')
    expect(hist).not.toContain('Assumes 2.4%')
    const both = render({ inputs: plan, model: 'both', mc: mcAt(0.63), histMc: mcAt(0.95), histEarliestFire: found(57) })
    expect(both).toContain('63–95%')
    expect(both).toContain('Below the 85% bar on assumed returns')
    expect(both).toContain('assumed 63%: 2.4% after inflation, 14% swings')
    expect(both).toMatch(/historical 95%: [\d.]+% after inflation, \d+% swings/)
  })

  it('colours the success rate by the bar, and the savings rate by its size', () => {
    const color = (out: string, value: string) => out.match(new RegExp(`color:(var\\(--\\w+\\))"[^>]*>(?:<[^>]+>)*${value}`))?.[1]
    expect(color(render({ mc: mcAt(0.9) }), '90%')).toBe('var(--green)')
    expect(color(render({ mc: mcAt(0.78) }), '78%')).toBe('var(--amber)')
    expect(color(render({ mc: mcAt(0.6) }), '60%')).toBe('var(--red)')
    expect(color(render({}), '24%')).toBe('var(--green)')
  })

  it('both shows ranges and the range bar', () => {
    const out = render({ model: 'both', histMc: mcAt(0.995), histEarliestFire: found(57) })
    expect(out).toContain('87% to over 99%')
    expect(out).toContain('10–18 yrs')
    expect(out).toContain('hero-range')
    expect(out).toContain('historical over 99%')
  })
})

describe('FIREHero savings rate', () => {
  const out = (over: object) => renderToString(createElement(FIREHero, { ...base, earliestFire: null, inputs: { ...BASE, ...over } }))

  it('says what the rate is a share of, with no verdict on it', () => {
    const PRAISE = /pace|momentum|Room to grow/
    const covered = out({ p1ContribRate: 0.05, p2ContribRate: 0.05, currentAnnualSpend: 40000 })
    expect(covered).toContain('Of pay from work')
    expect(covered).not.toMatch(PRAISE)
    const partRetired = out({ p1RetireAge: BASE.p1Age - 1 })
    expect(partRetired).toContain('Of pay from work')
    expect(partRetired).not.toMatch(PRAISE)
    expect(partRetired).not.toContain('More than your pay covers')
  })
})
