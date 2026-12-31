import { readFileSync } from 'node:fs'
import { gridScenarios, build, type ScenarioDef } from './scenarios.ts'
import type { ScenarioResult } from './run.ts'

const OUT = new URL('./out/results.json', import.meta.url)
const results: ScenarioResult[] = JSON.parse(readFileSync(OUT, 'utf8')).results ?? JSON.parse(readFileSync(OUT, 'utf8'))
const defs = new Map(gridScenarios().map(d => [d.id, d]))

const cell = (d: ScenarioDef): string => d.tags.filter(t => !/^[A-Z]{2}$|^claim|^G\d/.test(t)).slice(0, 4).join('/')

/** Prevalence weight = how many of the 250 grid draws share the scenario's cell inside its tier (tags: type/stage/level). */
export function pickTypical(perTier: Record<string, number>): ScenarioResult[] {
  const grid = results.filter(r => r.kind === 'grid' && !r.tags.includes('retired'))
  const count = new Map<string, number>()
  for (const r of grid) { const k = r.tier + '|' + cell(defs.get(r.id)!); count.set(k, (count.get(k) ?? 0) + 1) }
  const out: ScenarioResult[] = []
  for (const [tier, n] of Object.entries(perTier)) {
    const seen = new Set<string>()
    const ranked = grid.filter(r => r.tier === tier).sort((a, b) => (count.get(b.tier + '|' + cell(defs.get(b.id)!)) ?? 0) - (count.get(a.tier + '|' + cell(defs.get(a.id)!)) ?? 0) || a.id.localeCompare(b.id))
    for (const r of ranked) {
      const k = cell(defs.get(r.id)!)
      if (seen.has(k)) continue
      seen.add(k); out.push(r)
      if (seen.size >= n) break
    }
  }
  return out
}

const money = (n: number): string => '$' + Math.round(n / 1000) + 'k'
const pct = (n: number): string => (n * 100).toFixed(0) + '%'

if (process.argv[1]?.endsWith('typical.ts')) {
  const picks = pickTypical({ 'lower-middle': 7, middle: 7, 'upper-middle': 6 })
  console.log('id | tier | age | income | portfolio now | contrib%/savings | cash tax rate | SS@claim/income | spend/income | MC success | alerts')
  for (const r of picks) {
    const I = build(defs.get(r.id)!)
    const inc = r.inputs.income
    console.log([r.id, r.tier, r.inputs.p1Age, money(inc), money(r.portfolioToday), `${pct(I.p1ContribRate || 0)}/${pct(r.savingsRate)}`, pct(r.cashTaxRate), pct(inc ? r.ssAtClaim / inc : 0), pct(inc ? r.retireSpend / inc : 0), r.mcSuccess === null ? '-' : pct(r.mcSuccess), r.alerts.length, cell(defs.get(r.id)!)].join(' | '))
  }
}
