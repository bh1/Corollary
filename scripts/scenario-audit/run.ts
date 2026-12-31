import { mkdirSync, writeFileSync } from 'node:fs'
import {
  calcProjection, fireNum, calcBridgeAdjustedFireTarget, retirementRow, planCoastFIRE, calcEarliestFIRE, calcEarliestFIREMC,
  calcMonteCarlo, calcCashFlow, calcNetWorth,
} from '../../src/calc/engine.ts'
import type { FireInputs, ProjectionRow } from '../../src/types/index.ts'
import { gridScenarios, build, type ScenarioDef } from './scenarios.ts'
import { edgeScenarios } from './edges.ts'
import { runAnomalyChecks, type Anomaly } from './anomalies.ts'

export const MC_N = 1000
export const OUT = new URL('./out/', import.meta.url)

export interface ScenarioResult {
  id: string; label: string; kind: string; tier: string; tags: string[]
  inputs: { p1Age: number; p2Age: number; p2Enabled: number; income: number; retireAge: number; annualSpend: number; filingStatus: string }
  error?: string
  rows: number
  fireNum: number; bridgeTarget: number; coast: number
  portfolioToday: number; portfolioAtRetire: number; endBalance: number
  earliestDet: number | null; earliestMC: number | null; earliestMCRate: number | null; plannedRate: number | null
  mcSuccess: number | null; mcFlex: number | null
  savingsRate: number; netWorth: number; cashTaxRate: number
  lifetimeTax: number; lifetimeHC: number
  retireSpend: number; replacementRate: number; ssAtClaim: number
  alerts: string[]
}

const sumTax = (r: ProjectionRow): number => (r.ordinaryTax || 0) + (r.ltcgTax || 0) + (r.ssTax || 0) + (r.niit || 0) + (r.convTaxCost || 0) + (r.addlStateTax || 0)

async function loadAlerts(): Promise<null | ((I: FireInputs, x: object) => { message: string }[])> {
  try { const m = await import('../../src/utils/planWarnings.ts'); return m.getPlanAlerts as never } catch (e) { console.warn('getPlanAlerts unavailable under Node:', (e as Error).message.split('\n')[0]); return null }
}

export interface MeasureOptions { mcN?: number; earliest?: boolean }

export function measure(def: ScenarioDef, I: FireInputs, getAlerts: Awaited<ReturnType<typeof loadAlerts>>, { mcN = MC_N, earliest = true }: MeasureOptions = {}): ScenarioResult {
  const proj = calcProjection(I)
  const cf = calcCashFlow(I)
  const mc = calcMonteCarlo(I, mcN)
  const ef = earliest ? calcEarliestFIREMC(I, { n: 400 }) : { age: null, successRate: null, plannedRate: null }
  const retRow = retirementRow(proj, I.p1RetireAge)
  const income = (I.p1Salary || 0) + (I.p2Salary || 0) + (I.p1NetSEEarnings || 0) + (I.p2NetSEEarnings || 0)
  const alerts = getAlerts ? getAlerts(I, { mc, earliestFire: ef }).map(a => a.message) : []
  const last = proj[proj.length - 1]
  const lifetimeTax = proj.reduce((s, r) => s + sumTax(r), 0)
  return {
    id: def.id, label: def.label, kind: def.kind, tier: def.tier, tags: def.tags,
    inputs: { p1Age: I.p1Age, p2Age: I.p2Age, p2Enabled: I.p2Enabled, income, retireAge: I.p1RetireAge, annualSpend: I.annualSpend, filingStatus: String(I.filingStatus) },
    rows: proj.length,
    fireNum: fireNum(I), bridgeTarget: calcBridgeAdjustedFireTarget(I).target, coast: planCoastFIRE(I, proj),
    portfolioToday: proj[0].combined, portfolioAtRetire: retRow.combined, endBalance: last.combined,
    earliestDet: calcEarliestFIRE(I), earliestMC: ef.age, earliestMCRate: ef.successRate, plannedRate: ef.plannedRate,
    mcSuccess: mc ? mc.successRate : null, mcFlex: mc ? mc.flexSuccessRate : null,
    savingsRate: cf.savingsRate, netWorth: calcNetWorth(proj[0]), cashTaxRate: cf.householdGross > 0 ? (cf.p1Taxes + cf.p2Taxes) / cf.householdGross : 0,
    lifetimeTax, lifetimeHC: proj.reduce((s, r) => s + (r.totalHC || 0), 0),
    retireSpend: I.annualSpend, replacementRate: income > 0 ? I.annualSpend / income : 0,
    ssAtClaim: (I.p1SS || 0) + (I.p2SS || 0),
    alerts,
  }
}

async function main(): Promise<void> {
  const getAlerts = await loadAlerts()
  const defs = [...gridScenarios(), ...edgeScenarios()]
  const results: ScenarioResult[] = []
  const anomalies: Anomaly[] = []
  const built: { def: ScenarioDef; I: FireInputs }[] = []
  const t0 = Date.now()
  for (const def of defs) {
    try {
      const I = build(def)
      built.push({ def, I })
      results.push(measure(def, I, getAlerts))
      anomalies.push(...runAnomalyChecks(def, I, results[results.length - 1]))
    } catch (e) {
      anomalies.push({ scenario: def.id, check: 'crash', severity: 'high', detail: (e as Error).message, suspectedCalc: 'calc engine (threw)' })
    }
  }
  const A = await import('./anomalies.ts')
  anomalies.push(...A.runSymmetry(built), ...A.runSweeps())
  mkdirSync(OUT, { recursive: true })
  writeFileSync(new URL('results.json', OUT), JSON.stringify(results, null, 1))
  writeFileSync(new URL('anomalies.json', OUT), JSON.stringify(anomalies, null, 1))
  const bySev = anomalies.reduce<Record<string, number>>((m, a) => ((m[a.severity] = (m[a.severity] ?? 0) + 1), m), {})
  console.log(`scenarios ${results.length}/${defs.length}  anomalies ${anomalies.length}`, bySev, `${Date.now() - t0}ms`, getAlerts ? '' : '(no alerts)')
}

if (process.argv[1]?.endsWith('run.ts')) await main()
