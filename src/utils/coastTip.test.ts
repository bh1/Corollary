import { describe, it, expect } from 'vitest'
import { buildCoastTip } from './coastTip'
import { calcProjection, coastTargetAt, planCoastFIRE } from '../calc/engine'
import { fmtK, fmtPct, fmtRate } from '../format/index'
import { DEF, AVERAGE_COUPLE_PRESET } from '../state/defaults'
import { deriveAges } from '../state/store'
import { calcEffectiveTaxRate } from '../calc/tax'

const base = deriveAges({ ...DEF, ...AVERAGE_COUPLE_PRESET })
const I = { ...base, effectiveTaxRate: calcEffectiveTaxRate(base) }
const proj = calcProjection(I)

describe('buildCoastTip', () => {
  const tip = buildCoastTip(I, coastTargetAt(I, proj), planCoastFIRE(I, proj))

  it('quotes the retirement-year target and the coast number it produces', () => {
    expect(tip).toContain(`${fmtK(coastTargetAt(I, proj))} FIRE target at age ${I.p1RetireAge}`)
    expect(tip).toContain(`= ${fmtK(planCoastFIRE(I, proj))}`)
    expect(tip).toContain(`^${I.p1RetireAge - I.p1Age} yrs`)
  })

  it('shows arithmetic that adds up, computed here from the raw inputs', () => {
    const retRow = proj.find(r => r.p1age === I.p1RetireAge)!
    const realReturn = (1 + I.returnAccum) / (1 + I.inflation) - 1
    const years = I.p1RetireAge - I.p1Age
    const expectedCoast = retRow.fireTarget / Math.pow(1 + realReturn, years)
    expect(tip).toContain(`${fmtK(retRow.fireTarget)} FIRE target`)
    expect(tip).toContain(`(1 + ${fmtPct(realReturn)} real return)^${years} yrs = ${fmtK(expectedCoast)}`)
  })

  it('explains the healthcare growth, the Medicare switch and that the number rises with age', () => {
    expect(tip).toContain(`÷ your ${fmtRate(I.swr)} withdrawal rate`)
    expect(tip).toContain('switches to the Medicare cost at 65')
    expect(tip).toContain('rises each year as retirement nears')
  })
})
