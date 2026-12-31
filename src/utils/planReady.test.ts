import { describe, it, expect } from 'vitest'
import { missingBasics, resultsMissing } from './planReady'
import { DEF, AVERAGE_COUPLE_PRESET } from '../state/defaults'
import { MANIFEST } from '../tabsManifest'
import { getSection } from '../tabs/inputs/sections'
import type { FireInputs } from '../types/index'

const COUPLE = { ...DEF, ...AVERAGE_COUPLE_PRESET } as FireInputs

describe('missingBasics', () => {
  it('a blank plan names what each person and the household still need', () => {
    expect(missingBasics(DEF).map(m => m.label)).toEqual([
      'Person 1’s birth year', 'Person 2’s birth year', 'Person 1’s retirement age', 'Person 2’s retirement age', 'annual spending in retirement',
    ])
  })

  it('a partner who is turned off needs nothing', () => {
    expect(missingBasics({ ...DEF, p2Enabled: 0 }).map(m => m.label)).toEqual(['your birth year', 'your retirement age', 'annual spending in retirement'])
  })

  it('the sample couple needs nothing, and a cleared spending figure is asked for', () => {
    expect(missingBasics(COUPLE)).toEqual([])
    expect(missingBasics({ ...COUPLE, annualSpend: 0 }).map(m => m.section)).toEqual(['spending'])
  })

  it('every link opens a real Inputs section', () => {
    for (const m of missingBasics(DEF)) expect(getSection(m.section as never)).toBeTruthy()
  })
})

describe('resultsMissing', () => {
  it('covers result tabs only', () => {
    expect(resultsMissing('dashboard', DEF)).toHaveLength(5)
    for (const tab of ['inputs', 'glossary', 'networth', 'cashflow', 'compare']) expect(resultsMissing(tab, DEF)).toEqual([])
  })

  it('every gated tab exists', () => {
    const gated = MANIFEST.filter(m => resultsMissing(m.route, DEF).length > 0)
    expect(gated).toHaveLength(18)
  })
})
