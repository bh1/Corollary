// Benefits-oracle case generator: seeded households for the taxable portion of Social Security (IRC §86) and the ACA
// premium tax credit (IRC §36B). SS cases sit on and around the provisional-income thresholds and the points where the
// 50% and 85% caps start to bind, each at edge - 1, edge and edge + 1; ACA cases sit at whole percentages of the poverty
// line across 95%-460% (with the band edges, 138% and the 400% cliff at edge - 1 / edge / + 1) and at random incomes.
// Edges come from the statute's thresholds and the year's shipped guideline; run_benefit_oracle.py then asks
// PolicyEngine-US. See scripts/oracle/README.md.
import { mkdirSync, writeFileSync } from 'node:fs'
import { dirname } from 'node:path'
import { rng } from '../../src/calc/__fixtures__/randomPlan.ts'
import { benefitInputs, type BenefitCase } from '../../src/calc/statute/__fixtures__/benefitHousehold.ts'
import { calcFPL } from '../../src/calc/aca.ts'
import {
  SS_PROVISIONAL_ADDL_CAP_MFJ, SS_PROVISIONAL_ADDL_CAP_SINGLE, SS_PROVISIONAL_BASE_MFJ, SS_PROVISIONAL_BASE_SINGLE,
  SS_PROVISIONAL_SECOND_MFJ, SS_PROVISIONAL_SECOND_SINGLE,
} from '../../src/constants/financial.ts'

interface Args { years: number[]; seed: number; random: number; out: string }

function parseArgs(argv: string[]): Args {
  const a: Args = { years: [2026, 2027], seed: 20261223, random: 40, out: 'scripts/oracle/out/benefit-cases.json' }
  for (let i = 0; i < argv.length; i++) {
    const [k, v] = [argv[i], argv[i + 1]]
    if (k === '--years') a.years = v!.split(',').map(Number)
    else if (k === '--seed') a.seed = Number(v)
    else if (k === '--random') a.random = Number(v)
    else if (k === '--out') a.out = v!
    else if (k === '--help') { console.log('options: --years 2026,2027 --seed <n> --random <per year, kind and status> (40) --out <file>'); process.exit(0) }
  }
  return a
}

const args = parseArgs(process.argv.slice(2))
const rand = rng(args.seed)
const pick = <T>(xs: readonly T[]): T => xs[Math.floor(rand() * xs.length)]!
const between = (lo: number, hi: number) => Math.round(lo + rand() * (hi - lo))
const DELTAS = [-1, 0, 1]
const cases: BenefitCase[] = []
let n = 0

function base(year: number, kind: BenefitCase['kind'], status: BenefitCase['status'], ages: [number, number], state: BenefitCase['state'] = null): BenefitCase {
  const p1Age = between(...ages)
  const p2Age = status === 'mfj' ? between(...ages) : null
  return { id: '', year, kind, status, state, p1Age, p2Age, wages: 0, pension: 0, ira: 0, ltcg: 0, ss: 0, ssP2Share: 0, benchmark: 0, tags: [] }
}

function add(c: BenefitCase, ...tags: string[]): void {
  c.id = `${c.year}-${c.kind}-${c.status}-${String(++n).padStart(4, '0')}`
  c.tags.push(...tags)
  cases.push(c)
}

/** Spread `total` of non-SS income over the case's sources. Gains and IRA always; wages only for the young. */
function spread(c: BenefitCase, total: number): void {
  const t = Math.max(0, total)
  const gain = rand() < 0.35 ? Math.round(t * rand() * 0.5) : 0
  const young = c.p1Age < 60
  const wages = young && rand() < 0.5 ? Math.round((t - gain) * rand()) : 0
  const pension = !young && rand() < 0.4 ? Math.round((t - gain - wages) * rand()) : 0
  c.ltcg = gain
  c.wages = wages
  c.pension = pension
  c.ira = Math.round((t - gain - wages - pension) * 100) / 100
}

// ── Social Security (IRC §86) ──────────────────────────────────────────────────────────────────────────────────────

function ssCases(year: number, status: BenefitCase['status']): void {
  const single = status !== 'mfj'
  const b = single ? SS_PROVISIONAL_BASE_SINGLE : SS_PROVISIONAL_BASE_MFJ
  const s = single ? SS_PROVISIONAL_SECOND_SINGLE : SS_PROVISIONAL_SECOND_MFJ
  const cap = single ? SS_PROVISIONAL_ADDL_CAP_SINGLE : SS_PROVISIONAL_ADDL_CAP_MFJ
  const benefits = single ? [6_000, 15_000, 24_000, 36_000, 48_000] : [8_000, 20_000, 32_000, 48_000, 70_000]
  for (const ss of benefits) {
    // Provisional-income edges: both thresholds, the 50% cap inside tier 1 (only reachable when ss < s - b), and the
    // point where 85% of the benefit becomes the limit.
    const edges: [string, number][] = [['ss-base', b], ['ss-second', s], ['ss-85-cap', s + (0.85 * ss - Math.min(cap, 0.5 * ss)) / 0.85]]
    if (ss < s - b) edges.push(['ss-50-cap', b + ss])
    for (const [label, edge] of edges) {
      for (const d of DELTAS) {
        const c = base(year, 'ss', status, [62, 80])
        c.ss = ss
        if (!single && rand() < 0.5) c.ssP2Share = 0.4
        const other = edge + d - 0.5 * ss
        if (other < 0) continue
        spread(c, other)
        add(c, label, `d${d}`, `ss${ss}`)
      }
    }
    // Halfway through each tier.
    for (const [label, p] of [['ss-tier1-mid', (b + s) / 2], ['ss-tier2-mid', s + (0.85 * ss - Math.min(cap, 0.5 * ss)) / 1.7]] as const) {
      const c = base(year, 'ss', status, [62, 80])
      c.ss = ss
      if (p - 0.5 * ss < 0) continue
      spread(c, p - 0.5 * ss)
      add(c, label, `ss${ss}`)
    }
  }
  for (let k = 0; k < args.random; k++) {
    const c = base(year, 'ss', status, [62, 85])
    c.ss = between(2_000, single ? 55_000 : 95_000)
    if (!single && rand() < 0.5) c.ssP2Share = Math.round(rand() * 50) / 100
    spread(c, Math.exp(Math.log(1_000) + rand() * (Math.log(250_000) - Math.log(1_000))))
    add(c, 'ss-random')
  }
}

// ── ACA premium tax credit (IRC §36B) ──────────────────────────────────────────────────────────────────────────────

/** Benchmark premium for a household: realistic SLCSP range, older and larger households paying more. */
function benchmarkFor(c: BenefitCase): number {
  const people = c.status === 'mfj' ? 2 : 1
  return between(5_500, 15_000) * people
}

function acaCase(year: number, status: BenefitCase['status'], state: 'TX' | 'PA', magi: number, ...tags: string[]): void {
  // Half the households are early retirees of 62-64, so the benefit (all of it ACA income) shows up often.
  const c = base(year, 'aca', status, rand() < 0.5 ? [62, 64] : [30, 61], state)
  c.benchmark = benchmarkFor(c)
  if (rand() < 0.1) c.benchmark = between(1_000, 3_000)
  let rest = magi
  if (c.p1Age >= 62 && rand() < 0.7) {
    c.ss = Math.min(Math.round(magi * rand() * 0.8), 40_000)
    if (status === 'mfj' && (c.p2Age ?? 0) >= 62 && rand() < 0.5) c.ssP2Share = 0.4
    rest -= c.ss
  }
  spread(c, rest)
  add(c, ...tags)
}

function acaCases(year: number, status: 'mfj' | 'single'): void {
  const fpl = calcFPL(benefitInputs({ year, status, state: 'TX', benchmark: 0 }))
  // Whole percentages of the guideline (Form 8962 line 5 truncates to whole points, so these need no rounding).
  for (let pct = 95; pct <= 460; pct += 5) acaCase(year, status, 'TX', Math.ceil(fpl * pct / 100), 'aca-grid', `p${pct}`)
  // Band edges and the 400% cliff, at edge - 1 / edge / edge + 1 dollars.
  for (const pct of [100, 133, 150, 200, 250, 300, 400]) {
    for (const d of DELTAS) acaCase(year, status, 'TX', Math.ceil(fpl * pct / 100) + d, 'aca-edge', `p${pct}`, `d${d}`)
  }
  // Medicaid expansion line in an expansion state, and a few subsidy-band households there.
  for (const pct of [100, 120, 135, 137, 138, 139, 140, 145, 150, 200]) {
    for (const d of pct === 138 ? DELTAS : [0]) acaCase(year, status, 'PA', Math.ceil(fpl * pct / 100) + d, 'aca-expansion', `p${pct}`, `d${d}`)
  }
  for (let k = 0; k < args.random; k++) {
    acaCase(year, status, pick(['TX', 'TX', 'TX', 'PA'] as const), Math.round(fpl * (0.8 + rand() * 4) * 100) / 100, 'aca-random')
  }
}

for (const year of args.years) {
  for (const status of ['mfj', 'single', 'hoh'] as const) ssCases(year, status)
  for (const status of ['mfj', 'single'] as const) acaCases(year, status)
}

mkdirSync(dirname(args.out), { recursive: true })
writeFileSync(args.out, JSON.stringify({ seed: args.seed, years: args.years, cases }, null, 1) + '\n')
const byTag = new Map<string, number>()
for (const c of cases) byTag.set(c.tags[0]!, (byTag.get(c.tags[0]!) ?? 0) + 1)
console.log(`${cases.length} cases → ${args.out}`)
console.log([...byTag].map(([t, k]) => `${t} ${k}`).join(', '))
