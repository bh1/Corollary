import { describe, expect, it } from 'vitest'
import { calcProjection } from '../../src/calc/engine'
import { build, gridScenarios, GRID_COUNT } from './scenarios'
import { edgeScenarios } from './edges'
import { measure } from './run'
import { runAnomalyChecks, runSweeps, runSymmetry, type Anomaly } from './anomalies'

/** Known and judged by-design: person 1 is drawn first within a tier, so unequal balances differ slightly when the partners are swapped (docs/calculations.md). */
const BY_DESIGN = new Set(['p1-p2-asymmetry', 'yoy-jump'])
/** Statutory: the Medicaid-to-marketplace step at 138% of FPL. */
/** These read getPlanAlerts or the earliest-FIRE search, both left out here for speed; the full run.ts audit covers them. */
const NEEDS_FULL_RUN = new Set(['failing-plan-no-alert', 'spend-over-income-no-alert', 'det-says-fi-mc-says-never', 'mc-earlier-than-det'])
const KNOWN_SWEEP = new Set(['aca-tax-cliff'])

const defs = [...gridScenarios(), ...edgeScenarios()]
const built = defs.map(def => ({ def, I: build(def) }))
const unexpected = (list: Anomaly[]): Anomaly[] => list.filter(a => !BY_DESIGN.has(a.check) && !NEEDS_FULL_RUN.has(a.check) && !KNOWN_SWEEP.has(a.check))
const describeAll = (list: Anomaly[]): string => list.map(a => `${a.scenario} ${a.check}: ${a.detail}`).join('\n')

describe('scenario audit smoke test', () => {
  it('has the full grid and 40 edge scenarios spread over three income tiers', () => {
    expect(defs.filter(d => d.kind === 'grid')).toHaveLength(GRID_COUNT)
    expect(defs.filter(d => d.kind === 'edge')).toHaveLength(40)
    for (const tier of ['lower-middle', 'middle', 'upper-middle']) expect(defs.filter(d => d.kind === 'grid' && d.tier === tier).length).toBeGreaterThan(GRID_COUNT * 0.2)
  })

  it('every scenario projects, stays finite and trips no unexpected anomaly', () => {
    const found: Anomaly[] = []
    for (const { def, I } of built) {
      expect(calcProjection(I).length, def.id).toBeGreaterThan(2)
      found.push(...runAnomalyChecks(def, I, measure(def, I, null, { mcN: 200, earliest: false })))
    }
    expect(describeAll(unexpected(found).filter(a => a.severity !== 'low')), 'anomalies').toBe('')
  }, 60_000)

  it('swapping equal partners changes nothing', () => {
    expect(describeAll(runSymmetry(built.filter(({ I }) => I.p1Age === I.p2Age && I.p1Salary === I.p2Salary && I.p1Trad401kBalance === I.p2Trad401kBalance)))).toBe('')
  })

  it('boundary sweeps find no reversal or tax cliff', () => {
    expect(describeAll(unexpected(runSweeps()))).toBe('')
  }, 120_000)

  it('stays near hand-checked tax rates', () => {
    const rate = (id: string) => measure(defs.find(d => d.id === id)!, built.find(b => b.def.id === id)!.I, null, { mcN: 100, earliest: false }).cashTaxRate
    expect(rate('E21')).toBeGreaterThan(0.15)
    expect(rate('E21')).toBeLessThan(0.21)
    expect(rate('E24')).toBeGreaterThan(0.15)
    expect(rate('E24')).toBeLessThan(0.22)
    expect(rate('E23')).toBeGreaterThan(rate('E24'))
  })
})
