import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { diffStates, parseTaxFoundationTable } from './state'

const text = readFileSync(new URL('./__fixtures__/tax-foundation-2026-table.txt', import.meta.url), 'utf8')
const FED = { single: 16_100, mfj: 32_200 }
const table = parseTaxFoundationTable(text, 2026, FED)!
const byCode = (code: string) => table.states.find(s => s.code === code)!

describe('parseTaxFoundationTable', () => {
  it('reads one row per taxing jurisdiction and skips Washington (capital gains only)', () => {
    expect(table.states).toHaveLength(50)
    expect(new Set(table.states.map(s => s.code)).size).toBe(50)
    expect(table.skipped).toEqual([{ code: 'WA', name: 'Washington', reason: 'capital gains income only' }])
    expect(table.unmatched).toEqual([])
  })

  it('is not-yet-published when the table is for another year', () => {
    expect(parseTaxFoundationTable(text, 2027, FED)).toBeNull()
  })

  it('reads graduated brackets for both filing statuses', () => {
    expect(byCode('AL').single.brackets).toEqual([{ over: 0, rate: 0.02 }, { over: 500, rate: 0.04 }, { over: 3_000, rate: 0.05 }])
    expect(byCode('AL').mfj.brackets).toEqual([{ over: 0, rate: 0.02 }, { over: 1_000, rate: 0.04 }, { over: 6_000, rate: 0.05 }])
    expect(byCode('CA').single.brackets).toHaveLength(10)
  })

  it('reads no-income-tax states as empty schedules', () => {
    for (const code of ['AK', 'FL', 'NV', 'NH', 'SD', 'TN', 'TX', 'WY']) {
      expect(byCode(code).single).toEqual({ brackets: [], deduction: 0 })
    }
  })

  it('combines standard deduction and personal exemption', () => {
    expect(byCode('AL').single.deduction).toBe(3_000 + 1_500)
    expect(byCode('AL').mfj.deduction).toBe(8_500 + 3_000)
    expect(byCode('CT').single.deduction).toBe(15_000)
  })

  it('folds credit-form exemptions into a deduction at the lowest rate', () => {
    expect(byCode('CA').single.deduction).toBe(5_540 + Math.round(153 / 0.01))
    expect(byCode('UT').single.deduction).toBe(Math.round(966 / 0.045))
  })

  it('ignores a leading 0% band when converting credits', () => {
    expect(byCode('SC').single.brackets[0]).toEqual({ over: 0, rate: 0 })
  })

  it('flags states whose standard deduction equals the federal one', () => {
    expect(byCode('CO').looksFederalStd).toBe(true)
    expect(byCode('AL').looksFederalStd).toBe(false)
  })
})

describe('diffStates', () => {
  const diffs = diffStates(table)

  it('covers all 51 bundled jurisdictions', () => {
    expect(diffs).toHaveLength(51)
  })

  it('finds most bundled rows identical to the table they were built from', () => {
    expect(diffs.filter(d => d.outcome === 'unchanged').length).toBeGreaterThanOrEqual(35)
  })

  it('reports where the bundled row deliberately follows the state over Tax Foundation', () => {
    const georgia = diffs.find(d => d.code === 'GA')!
    expect(georgia.outcome).toBe('differs')
    expect(georgia.changes.join(' ')).toContain('4.99%>0 → 5.19%>0')
  })

  it('compares a credit row against Tax Foundation with the credit folded into the deduction', () => {
    for (const code of ['DE', 'NE']) {
      const diff = diffs.find(d => d.code === code)!
      expect(diff.changes.filter(c => c.includes('deduction')), code).toEqual([])
    }
  })

  it('leaves Washington to a manual look', () => {
    expect(diffs.find(d => d.code === 'WA')).toMatchObject({ outcome: 'manual', note: 'capital gains income only' })
  })
})
