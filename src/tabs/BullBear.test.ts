import { describe, it, expect } from 'vitest'
import { fundedMetrics } from './BullBear'
import { calcProjection, retirementRow } from '../calc/engine'
import { DEF, AVERAGE_COUPLE_PRESET } from '../state/defaults'
import { deriveAges } from '../state/store'
import { calcEffectiveTaxRate } from '../calc/tax'
import type { FireInputs } from '../types/index'

const mk = (over: Partial<FireInputs> = {}): FireInputs => {
  const base = deriveAges({ ...DEF, ...AVERAGE_COUPLE_PRESET, ...over })
  return { ...base, effectiveTaxRate: calcEffectiveTaxRate(base) }
}

describe('Bull/Bear fundedMetrics', () => {
  const I = mk()
  const proj = calcProjection(I)
  const m = fundedMetrics(proj, I)
  const retRow = retirementRow(proj, I.p1RetireAge)

  it('reads each funded figure against that year\'s target before Social Security, like the Dashboard', () => {
    expect(m).toMatchObject({ nowTarget: proj[0].fireTarget, retTarget: retRow.fireTarget, nowPct: proj[0].pctFunded, retPct: retRow.pctFunded })
    const moreSS = { ...I, p1SS: 60_000, p2SS: 40_000 }
    expect(fundedMetrics(calcProjection(moreSS), moreSS)).toMatchObject({ nowTarget: m.nowTarget, retTarget: m.retTarget })
  })

  it('splits the retirement year\'s healthcare by partner, grown to that year', () => {
    expect(I.healthcareInflationExcess).toBeGreaterThan(0)
    expect(m.retP1HC).toBeGreaterThan(I.p1HCCost)
    expect((I.annualSpend + m.retP1HC + m.retP2HC) / I.swr).toBeCloseTo(retRow.fireTarget, -1)
  })

  it('leaves a turned-off P2 out of the healthcare split and the target', () => {
    const solo = mk({ p2Enabled: 0, filingStatus: 'single' })
    const sm = fundedMetrics(calcProjection(solo), solo)
    expect(sm.retP2HC).toBe(0)
    expect(sm.nowTarget).toBeCloseTo((solo.annualSpend + solo.p1HCCost) / solo.swr, 0)
  })

  it('flags Medicare per partner at the retirement row', () => {
    const late = mk({ p1RetireAge: 67, p2RetireAge: 67 })
    const lm = fundedMetrics(calcProjection(late), late)
    expect(lm.p1OnMedicare).toBe(true)
    expect(m.p1OnMedicare).toBe(false)
  })

  it('measures every case against the same target, whatever its balances and returns', () => {
    for (const over of [{ p1Trad401kBalance: (I.p1Trad401kBalance || 0) * 0.8 }, { returnRetire: 0.04 }, { returnRetire: 0.06 }]) {
      const J = { ...I, ...over }
      expect(fundedMetrics(calcProjection(J), J)).toMatchObject({ nowTarget: m.nowTarget, retTarget: m.retTarget })
    }
  })

  it('dates FIRE by the first year the portfolio covers that year\'s target', () => {
    const first = proj.find(r => r.combined >= r.fireTarget)
    expect(m.yearsToFIRE).toBe(first ? first.p1age - I.p1Age : null)
    const short = { ...I, annualSpend: 900_000 }
    expect(fundedMetrics(calcProjection(short), short).yearsToFIRE).toBeNull()
  })

  it('tracks Medicare per partner using each partner\'s own age at the retirement row', () => {
    const youngerP2 = mk({ p1RetireAge: 67, p2BirthYear: I.currentYear - (I.p2Age - 8) })
    const ym = fundedMetrics(calcProjection(youngerP2), youngerP2)
    expect(ym.p1OnMedicare).toBe(true)
    expect(ym.p2OnMedicare).toBe(false)
    expect(ym.retP1HC).toBeLessThan(ym.retP2HC)
    expect(ym.retP2HC).toBeGreaterThan((youngerP2.p2MedicareCost || 0))
  })
})

describe('Bull/Bear fundedMetrics for an already-retired household', () => {
  const I = mk({ p2Enabled: 0, filingStatus: 'single', p1Age: 62, p1BirthYear: new Date().getFullYear() - 62, p1RetireAge: 58, p1Salary: 0, p1Trad401kBalance: 1_500_000, p1TaxableBalance: 500_000, annualSpend: 120_000 })
  const proj = calcProjection(I)

  it('reads the retirement-year figures from today\'s row, not the last projected year', () => {
    expect(proj[0].p1age).toBeGreaterThan(I.p1RetireAge)
    const m = fundedMetrics(proj, I)
    expect(m.retPct).toBe(m.nowPct)
    expect(m.retPct).toBe(proj[0].pctFunded)
  })
})
