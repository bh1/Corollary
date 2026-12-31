import { describe, it, expect } from 'vitest'
import type { SensitivityResult, SensitivityRow } from '../../types/index'
import { buildScale, driverNote, histCellText, histNoticeable, historicalHeadline, mergeRows, noEffectNames, position, tornadoModels } from './tornadoModel'

const row = (id: string, down: number, up: number): SensitivityRow => ({
  id, label: id, downLabel: 'lo', upLabel: 'hi', down, up, swing: Math.abs(up - down),
})
const res = (baseline: number, rows: SensitivityRow[]): SensitivityResult => ({
  metric: 'successRate', baseline, rows, noEffect: [], notApplicable: [], horizonAge: 70,
})

describe('tornado model helpers', () => {
  it('lists the models to run, assumed first', () => {
    expect(tornadoModels('assumed')).toEqual(['assumed'])
    expect(tornadoModels('historical')).toEqual(['historical'])
    expect(tornadoModels('both')).toEqual(['assumed', 'historical'])
  })

  it('sorts rows by the first-shown model and appends drivers only the later model moves', () => {
    const a = res(0.87, [row('x', 0.7, 0.9), row('y', 0.8, 0.88)])
    const h = res(0.99, [row('y', 0.9, 1), row('z', 0.98, 1), row('x', 0.989, 0.991)])
    const sets = mergeRows([{ mode: 'assumed', result: a }, { mode: 'historical', result: h }])
    expect(sets.map(s => s.id)).toEqual(['x', 'y', 'z'])
    expect(sets[2].lanes[0].row).toBeUndefined()
    expect(sets[2].lanes[1].row?.id).toBe('z')
  })

  it('writes the historical cell as changes from its baseline, in the order the assumed bars run', () => {
    const h = res(0.995, [row('x', 0.992, 0.999)])
    const set = mergeRows([{ mode: 'historical', result: h }])[0]
    expect(histCellText(set.lanes[0], ['down', 'up'])).toBe('−0.3 / +0.4 pts')
    expect(histCellText(set.lanes[0], ['up', 'down'])).toBe('+0.4 / −0.3 pts')
    expect(histCellText({ mode: 'historical', result: h, row: undefined }, ['down', 'up'])).toBe('no effect')
  })

  it('writes a rounding-to-zero change as 0, not −0.0', () => {
    const h = res(0.995, [row('x', 0.99496, 0.9961)])
    expect(histCellText(mergeRows([{ mode: 'historical', result: h }])[0].lanes[0], ['down', 'up'])).toBe('0 / +0.1 pts')
  })

  it('stands a historical cell out only when the input really moves the measure', () => {
    const quiet = mergeRows([{ mode: 'historical', result: res(0.995, [row('x', 0.992, 0.999)]) }])[0]
    const loud = mergeRows([{ mode: 'historical', result: res(0.9, [row('x', 0.82, 0.91)]) }])[0]
    expect(histNoticeable(quiet.lanes[0])).toBe(false)
    expect(histNoticeable(loud.lanes[0])).toBe(true)
    expect(histNoticeable({ mode: 'historical', result: res(0.9, []), row: undefined })).toBe(false)
  })

  it('calls volatility not used on historical returns, not no-effect', () => {
    expect(driverNote('volatility', 'historical')).toBe('not used by this model')
    expect(driverNote('volatility', 'assumed')).toBeNull()
    expect(driverNote('return', 'historical')).toBe('growth until retirement only')
    expect(noEffectNames(['Return volatility', 'Salary'], 'historical')).toEqual({ noEffect: ['Salary'], notUsed: ['Return volatility'] })
    expect(noEffectNames(['Return volatility'], 'assumed')).toEqual({ noEffect: ['Return volatility'], notUsed: [] })
  })

  it('stops a near-certain historical success-rate axis zooming in on tiny swings', () => {
    const hist = res(0.995, [row('x', 0.989, 0.998)])
    const scale = buildScale([hist])
    expect(scale.max - scale.min).toBeGreaterThanOrEqual(0.2)
    const widthOfBar = position(0.998, scale) - position(0.995, scale)
    expect(widthOfBar).toBeLessThan(5)
  })

  it('leaves an assumed-width axis alone', () => {
    const assumed = res(0.873, [row('x', 0.687, 0.953)])
    const scale = buildScale([assumed])
    expect(scale.min).toBeCloseTo(0.6)
    expect(scale.max).toBeCloseTo(1)
  })

  it('headlines a quiet historical result with the largest swing', () => {
    const h = res(0.995, [row('x', 0.989, 0.998), row('y', 0.993, 0.997)])
    expect(historicalHeadline(h)).toBe('On historical returns, no input moves success by more than 0.6 pts.')
  })

  it('names the biggest mover when a historical input does matter', () => {
    const h = res(0.9, [{ ...row('x', 0.82, 0.91), label: 'Annual spending' }, row('y', 0.89, 0.9)])
    expect(historicalHeadline(h)).toBe('On historical returns, annual spending moves success the most, by up to 8 pts.')
  })

  it('keeps an acronym label intact, and writes a one-point swing as "1 pts", like every other change in points', () => {
    const ss = res(0.9, [{ ...row('x', 0.82, 0.91), label: 'SS claim age' }])
    expect(historicalHeadline(ss)).toBe('On historical returns, SS claim age moves success the most, by up to 8 pts.')
    const one = res(0.9, [{ ...row('x', 0.89, 0.91), label: 'Annual spending' }])
    expect(historicalHeadline(one)).toBe('On historical returns, no input moves success by more than 1 pts.')
  })

  it('rounds the headline swing the way the row cells round it', () => {
    const h = res(0.9, [row('x', 0.8896, 0.9)])
    expect(historicalHeadline(h)).toBe('On historical returns, no input moves success by more than 1 pts.')
  })

  it('has no headline when nothing moves the measure', () => {
    expect(historicalHeadline(res(0.9, []))).toBeNull()
  })
})
