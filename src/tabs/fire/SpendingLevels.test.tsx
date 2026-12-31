import { describe, it, expect, vi, afterAll } from 'vitest'
import { renderToString } from 'react-dom/server'
import { createElement } from 'react'
import { SpendingLevels, buildSpectrumMcNote, buildVariantNote, levelAge, variantCrossing } from './SpendingLevels'
import { calcProjection } from '../../calc/engine'
import { calcEffectiveTaxRate } from '../../calc/tax'
import { variantFunded, variantTarget } from '../../calc/trace/variantParts'
import { AVERAGE_COUPLE_PRESET, DEF } from '../../state/defaults'
import { deriveAges } from '../../state/store'
import { fmtApprox, fmtK, fmtWholePct } from '../../format/index'
import type { EarliestFireResult, FireInputs, SpectrumEarliestFire } from '../../types/index'

const search = vi.hoisted(() => ({ result: null as SpectrumEarliestFire | null }))
vi.mock('../../hooks/useSpectrumFireWorker', () => ({ useSpectrumFireWorker: () => ({ result: search.result, loading: search.result === null }) }))

const base = deriveAges({ ...DEF, ...AVERAGE_COUPLE_PRESET })
const fixture = { ...base, effectiveTaxRate: calcEffectiveTaxRate(base) }
const tier = (age: number | null, successRate: number | null = age === null ? null : 0.874): EarliestFireResult =>
  ({ age, successRate, rateBefore: null, plannedRate: null, iterations: 10000, threshold: 0.85 })
const spectrum: SpectrumEarliestFire = { lean: tier(57), barista: tier(58), chubby: tier(63), fat: tier(null) }

const show = (inputs: FireInputs, earliestFire: EarliestFireResult | null = tier(60), result: SpectrumEarliestFire | null = spectrum): string => {
  search.result = result
  return renderToString(createElement(SpendingLevels, { inputs, proj: calcProjection(inputs), earliestFire })).replace(/<!-- -->/g, '')
}
/** Each table row as its cells' text. */
const rows = (html: string): string[][] =>
  [...html.matchAll(/<tr[^>]*>(.*?)<\/tr>/g)].map(r => [...r[1].matchAll(/<td[^>]*>(.*?)<\/td>/g)].map(c => c[1].replace(/<[^>]+>/g, ''))).filter(r => r.length > 0)

afterAll(() => { search.result = null })

describe('Spending levels table', () => {
  it('lists the levels from the cheapest up, with the plan in the middle, and the age each works at', () => {
    const table = rows(show(fixture)).slice(0, 5)
    expect(table.map(r => r[4])).toEqual(['57', '58', '60', '63', 'No age'])
    expect(table[2][0]).toBe('★ Your plan')
    expect(table[0][0]).toContain('LeanFIRE')
    expect(table[4][0]).toContain('FatFIRE')
  })

  it('shows the figures the traces explain', () => {
    const table = rows(show(fixture))
    const proj = calcProjection(fixture)
    const target = proj[0].fireTarget
    expect(table[2].slice(2, 4)).toEqual([fmtApprox(target), fmtWholePct(proj[0].combined / target)])
    for (const [i, key] of [[0, 'lean'], [1, 'barista'], [3, 'chubby'], [4, 'fat']] as const) {
      expect(table[i].slice(2, 4), key).toEqual([fmtApprox(variantTarget(fixture, key)), fmtWholePct(variantFunded(fixture, proj, key))])
    }
    expect(table[5][1]).toBe(fmtApprox(variantTarget(fixture, 'flamingo')))
    expect(table[6][1]).toBe(fmtApprox(variantTarget(fixture, 'conservative')))
    expect(table[2][1]).toBe(fmtK(fixture.annualSpend + (fixture.p1HCCost || 0) + (fixture.p2HCCost || 0)))
  })

  it('marks every age as still being worked out while the search runs', () => {
    const table = rows(show(fixture, null, null)).slice(0, 5)
    expect(table.map(r => r[4])).toEqual(['…', '…', '…', '…', '…'])
  })

  it('words the last column for each case', () => {
    expect(levelAge(null, 40)).toBe('…')
    expect(levelAge(tier(41), 40)).toBe('41')
    expect(levelAge(tier(40), 40)).toBe('Now')
    expect(levelAge(tier(null), 40)).toBe('No age')
    const retired = (age: number | null, plannedRate: number | null): EarliestFireResult => ({ ...tier(age, null), plannedRate, retired: true })
    expect(levelAge(retired(66, 0.92), 66)).toBe('Clears it')
    expect(levelAge(retired(null, 0.75), 66)).toBe('Below it')
    expect(levelAge(retired(null, null), 66)).toBe('—')
  })

  it('drops the work-longer line and the retirement age once Person 1 has retired', () => {
    expect(show(fixture)).toContain('One more year of work adds about')
    const I = deriveAges({ ...DEF, ...AVERAGE_COUPLE_PRESET, p1BirthYear: new Date().getFullYear() - 67, p1RetireAge: 63 })
    const out = show({ ...I, effectiveTaxRate: calcEffectiveTaxRate(I) })
    expect(out).toContain('Target today')
    expect(out).not.toMatch(/One more year of work|Target at \d|Can retire at \(/)
  })
})

describe('Half target and lower-rate crossing', () => {
  const proj = calcProjection(fixture)
  const idx = (k: Parameters<typeof variantCrossing>[2]) => { const r = variantCrossing(proj, fixture, k); return r ? proj.indexOf(r) : Infinity }

  it('crosses the first year the portfolio covers the target the table shows', () => {
    const target = variantTarget(fixture, 'conservative')
    const row = variantCrossing(proj, fixture, 'conservative')
    expect(row).toBeDefined()
    expect(row!.combined).toBeGreaterThanOrEqual(target)
    for (const earlier of proj.slice(0, proj.indexOf(row!))) expect(earlier.combined).toBeLessThan(target)
  })

  it('crosses Flamingo no later than Conservative', () => {
    expect(idx('flamingo')).toBeLessThanOrEqual(idx('conservative'))
  })

  it('Flamingo crosses in the year the portfolio first covers half of the plan\'s own target', () => {
    const half = proj.find(r => r.combined >= proj[0].fireTarget / 2)
    expect(variantCrossing(proj, fixture, 'flamingo')?.p1age).toBe(half?.p1age)
  })

  it('a variant already funded today crosses at the current age', () => {
    const rich: typeof fixture = { ...fixture, p1Trad401kBalance: 50_000_000 }
    const richProj = calcProjection(rich)
    expect(variantCrossing(richProj, rich, 'flamingo')?.p1age).toBe(rich.p1Age)
    expect(buildVariantNote(rich, richProj, 'flamingo')).toContain(`Your portfolio already covers it, at age ${rich.p1Age}.`)
  })

  it('notes the age the target is reached, with the missing market-risk test spelled out', () => {
    const poor: typeof fixture = { ...fixture, p1TradIraBalance: 0, p1Trad401kBalance: 0, p1RothIraBalance: 0, p1TaxableBalance: 0 }
    const poorProj = calcProjection(poor)
    const row = variantCrossing(poorProj, poor, 'flamingo')!
    expect(row).not.toBe(poorProj[0])
    expect(buildVariantNote(poor, poorProj, 'flamingo')).toBe(`The projection first covers it at age ${row.p1age}. This only asks when the portfolio reaches the target, with no market-risk test, so it can be earlier than the age you can retire at.`)
  })

  it('says so when the target is never reached', () => {
    const poor: typeof fixture = { ...fixture, p1Trad401kBalance: 0, p1RothIraBalance: 0, p1TaxableBalance: 0, p2Trad401kBalance: 0, p2RothIraBalance: 0, p2TaxableBalance: 0, p1Salary: 0, p2Salary: 0, annualSpend: 400_000 }
    const poorProj = calcProjection(poor)
    expect(variantCrossing(poorProj, poor, 'conservative')).toBeUndefined()
    expect(buildVariantNote(poor, poorProj, 'conservative')).toContain('The projection never reaches this target.')
  })

  it('has no crossing and no note when the target is zero', () => {
    const noRate: typeof fixture = { ...fixture, swr: 0 }
    expect(variantCrossing(calcProjection(noRate), noRate, 'flamingo')).toBeUndefined()
    expect(buildVariantNote(noRate, calcProjection(noRate), 'flamingo')).toBe('')
  })
})

describe('Spending level tooltip note', () => {
  it('words a found age, no age, and a search still running', () => {
    expect(buildSpectrumMcNote(spectrum.lean)).toBe('Can retire at 57 (85% success) at this spending. That is the earliest age where at least 85% of simulated markets work; 87% do.')
    expect(buildSpectrumMcNote(spectrum.fat)).toBe('No age reaches 85% success at this spending.')
    expect(buildSpectrumMcNote(null)).toContain('Calculating')
  })
})
