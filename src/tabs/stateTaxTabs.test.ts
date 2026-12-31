import { describe, it, expect } from 'vitest'
import rothLadderSource from './RothLadder.tsx?raw'
import rothCalcSource from '../calc/roth.ts?raw'
import taxWithdrawalSource from './TaxWithdrawal.tsx?raw'
import projectionSource from './Projection.tsx?raw'
import rmdSource from './RMDProjections.tsx?raw'
import { taxChartSeries } from '../utils/taxChartSeries'
import type { ProjectionRow } from '../types'

describe('Roth Ladder reads the state share', () => {
  it('derives the per-row cost from convTaxCost + convStateTax and feeds total, rate and rows from it', () => {
    expect(rothLadderSource).toContain('r.convTaxCost + r.convStateTax')
    expect(rothCalcSource).toContain('r.convTaxCost + r.convStateTax')
    expect(rothCalcSource).toMatch(/totalTax\s*=\s*r2\(rows\.reduce\(\(s, r\) => s \+ cost\(r\), 0\)\)/)
    expect(rothCalcSource).toContain('totalTax / totalConv')
    expect(rothLadderSource).toContain('rothLadder(I, proj)')
    expect(rothLadderSource).toMatch(/fmtK\(convCost\(r\)\)/)
    expect(rothLadderSource).toContain('convCost(r) / r.rothConvAmt')
  })

  it('never reads convTaxCost without convStateTax', () => {
    const stripped = rothLadderSource.replace(/r\.convTaxCost \+ r\.convStateTax/g, '').replace(/convTaxCost: number/g, '')
    expect(stripped).not.toMatch(/\.convTaxCost/)
  })

  it('says the totals are federal plus state', () => {
    expect(rothLadderSource).toContain('total federal + state tax')
    expect(rothLadderSource).toContain('plus your state')
  })
})

describe('Tax Withdrawal chart carries the state tax', () => {
  it('has an addlStateTax dataset', () => {
    expect(taxChartSeries([{ addlStateTax: 123 } as ProjectionRow]).addlState).toEqual([123])
    expect(taxWithdrawalSource).toMatch(/label: 'State tax \(conversions & gains\)', data: addlSt/)
  })

  it('labels the ordinary and SS series as federal + state and leaves LTCG federal', () => {
    expect(taxWithdrawalSource).toContain("label: 'Ordinary income tax (federal + state)'")
    expect(taxWithdrawalSource).toContain("label: 'Tax on SS (federal + state)'")
    expect(taxWithdrawalSource).not.toContain("label: 'Ordinary income tax',")
    expect(taxWithdrawalSource).not.toContain("label: 'SS taxable portion'")
    expect(taxWithdrawalSource).toContain("label: 'Federal tax on capital gains',")
  })
})

describe('RMD Projections tip', () => {
  it('describes the estimated tax as federal and state, not federal alone', () => {
    expect(rmdSource).toContain('Estimated federal and state income tax on the year')
    expect(rmdSource).not.toMatch(/federal tax on RMD/i)
    expect(rmdSource).not.toContain('real federal tax brackets')
  })

  it('taxes each year at that row\'s retirement rate, never the working-year effective rate', () => {
    expect(rmdSource).toContain('total * r.retTaxRate')
    expect(rmdSource).not.toContain('I.effectiveTaxRate')
  })
})

describe('Projection shows reinvested dividends and interest', () => {
  it('has the column, which goes when no row carries a yield', () => {
    expect(projectionSource).toContain("head: 'Dividends & interest', value: r => (r.qualifiedDividends ?? 0) + (r.ordinaryYield ?? 0)")
    expect(projectionSource).toContain('projectionColumns(I).filter(c => c.core || proj.some(r => c.value(r)))')
  })
})
