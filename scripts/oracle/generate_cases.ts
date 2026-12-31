// Tax-oracle case generator: seeded households on and around every federal edge (ordinary and LTCG brackets, the
// standard-deduction floor, SS provisional-income thresholds, NIIT, the senior-deduction phase-out) for each oracle year
// and filing status, plus random households and state cases. Edges are placed with Corollary's own composition
// (src/calc/statute/__fixtures__/oracleHousehold.ts), so a case sits at edge - 1, edge and edge + 1 as Corollary sees it;
// run_oracle.py then asks PolicyEngine-US. See scripts/oracle/README.md.
import { mkdirSync, writeFileSync } from 'node:fs'
import { dirname } from 'node:path'
import { rng } from '../../src/calc/__fixtures__/randomPlan.ts'
import { corollaryTaxes, oracleInputs, type OracleCase } from '../../src/calc/statute/__fixtures__/oracleHousehold.ts'
import { STATE_INCOME_TAX_TABLE } from '../../src/constants/stateIncomeTax.ts'
import { STATE_TAX_TABLE_YEAR } from '../../src/constants/stateIncomeTax.ts'
import {
  MEDICARE_SURTAX_THRESHOLD_MFJ, MEDICARE_SURTAX_THRESHOLD_SINGLE, SENIOR_DEDUCTION, SENIOR_DEDUCTION_PHASEOUT_MFJ,
  SENIOR_DEDUCTION_PHASEOUT_RATE, SENIOR_DEDUCTION_PHASEOUT_SINGLE, SS_PROVISIONAL_BASE_MFJ, SS_PROVISIONAL_BASE_SINGLE,
  SS_PROVISIONAL_SECOND_MFJ, SS_PROVISIONAL_SECOND_SINGLE,
} from '../../src/constants/financial.ts'
import type { StateCode } from '../../src/types/index.ts'

interface Args { years: number[]; seed: number; random: number; out: string }

function parseArgs(argv: string[]): Args {
  const a: Args = { years: [2026, 2027], seed: 20261219, random: 150, out: 'scripts/oracle/out/cases.json' }
  for (let i = 0; i < argv.length; i++) {
    const [k, v] = [argv[i], argv[i + 1]]
    if (k === '--years') a.years = v!.split(',').map(Number)
    else if (k === '--seed') a.seed = Number(v)
    else if (k === '--random') a.random = Number(v)
    else if (k === '--out') a.out = v!
    else if (k === '--help') { console.log('options: --years 2026,2027 --seed <n> --random <per year and status> (150) --out <file>'); process.exit(0) }
  }
  return a
}

const args = parseArgs(process.argv.slice(2))
const rand = rng(args.seed)
const pick = <T>(xs: readonly T[]): T => xs[Math.floor(rand() * xs.length)]!
const between = (lo: number, hi: number) => Math.round(lo + rand() * (hi - lo))
const cents = (x: number) => Math.round(x * 100) / 100
const STATUSES = ['mfj', 'single', 'hoh'] as const
const DELTAS = [-1, 0, 1]
const cases: OracleCase[] = []
let n = 0

type Driver = 'wages' | 'pension' | 'ira' | 'ltcg'

function base(year: number, status: OracleCase['status'], ages: 'young' | 'senior' | 'mixed', state: StateCode | null = null): OracleCase {
  const young = () => between(35, 63)
  const old = () => between(66, 80)
  const p1Age = ages === 'young' ? young() : old()
  const p2Age = status !== 'mfj' ? null : ages === 'mixed' ? young() : ages === 'young' ? young() : old()
  return { id: '', year, status, state, p1Age, p2Age, wages: 0, pension: 0, ira: 0, rothConversion: 0, ss: 0, ltcg: 0, tags: [] }
}

function add(c: OracleCase, ...tags: string[]): void {
  c.id = `${c.year}-${c.status}-${String(++n).padStart(5, '0')}`
  c.tags.push(...tags)
  cases.push(c)
}

/** Bisect `driver` so that f(case) = target. f must be non-decreasing in the driver; returns false if out of reach. */
function place(c: OracleCase, driver: Driver, f: (c: OracleCase) => number, target: number): boolean {
  let lo = 0
  let hi = 5_000_000
  const at = (x: number) => f({ ...c, [driver]: x })
  if (at(lo) > target || at(hi) < target) return false
  for (let k = 0; k < 80 && hi - lo > 0.001; k++) {
    const mid = (lo + hi) / 2
    if (at(mid) < target) lo = mid
    else hi = mid
  }
  c[driver] = cents(hi)
  return true
}

const taxable = (c: OracleCase) => corollaryTaxes(c).taxableIncome
const agi = (c: OracleCase) => corollaryTaxes(c).agi
const provisional = (c: OracleCase) => c.wages + c.pension + c.ira + c.rothConversion + c.ltcg + 0.5 * c.ss

function withSs(c: OracleCase): OracleCase {
  if (c.p1Age >= 62 && rand() < 0.7) c.ss = between(12_000, c.status === 'mfj' ? 90_000 : 50_000)
  return c
}

function federalEdges(year: number, status: OracleCase['status']): void {
  const I = oracleInputs({ year, status })
  const single = status !== 'mfj'
  const ord = status === 'hoh' ? I.taxBracketsHoH : status === 'single' ? I.taxBracketsSingle : I.taxBracketsMFJ
  const ltcg = status === 'hoh' ? I.ltcgBracketsHoH : status === 'single' ? I.ltcgBracketsSingle : I.ltcgBracketsMFJ
  const variants = status === 'mfj' ? (['young', 'senior', 'mixed'] as const) : (['young', 'senior'] as const)
  const ordDriver = (ages: string): Driver => ages === 'young' ? pick(['wages', 'ira'] as const) : pick(['pension', 'ira'] as const)

  for (const ages of variants) {
    for (const d of DELTAS) {
      // Ordinary brackets and the zero-taxable floor, no gains.
      for (const [i, edge] of [0, ...ord].entries()) {
        const c = withSs(base(year, status, ages))
        if (place(c, ordDriver(ages), taxable, edge + d)) add(c, i === 0 ? 'taxable-zero' : `ord-bracket-${i}`, `d${d}`, ages)
      }
      // LTCG breakpoints: ordinary taxable income below the edge, the gain carries total taxable income across it.
      for (const [i, edge] of ltcg.entries()) {
        const c = withSs(base(year, status, ages))
        c[ordDriver(ages)] = between(0, Math.max(0, edge * 0.8))
        if (place(c, 'ltcg', taxable, edge + d)) add(c, `ltcg-bracket-${i + 1}`, `d${d}`, ages)
      }
      // NIIT: MAGI across the unindexed threshold, with a gain.
      {
        const c = base(year, status, ages)
        c.ltcg = between(5_000, 80_000)
        if (place(c, ordDriver(ages), agi, (single ? MEDICARE_SURTAX_THRESHOLD_SINGLE : MEDICARE_SURTAX_THRESHOLD_MFJ) + d)) add(c, 'niit', `d${d}`, ages)
      }
      // SS provisional-income thresholds.
      if (ages !== 'young') {
        for (const [label, edge] of [['ss-base', single ? SS_PROVISIONAL_BASE_SINGLE : SS_PROVISIONAL_BASE_MFJ], ['ss-second', single ? SS_PROVISIONAL_SECOND_SINGLE : SS_PROVISIONAL_SECOND_MFJ]] as const) {
          const c = base(year, status, ages)
          c.ss = between(10_000, 40_000)
          if (rand() < 0.3) c.ltcg = between(0, 8_000)
          if (place(c, pick(['pension', 'ira'] as const), provisional, edge + d)) add(c, label, `d${d}`, ages)
        }
        // Senior-deduction phase-out start and end (MAGI).
        const start = single ? SENIOR_DEDUCTION_PHASEOUT_SINGLE : SENIOR_DEDUCTION_PHASEOUT_MFJ
        for (const [label, edge] of [['senior-start', start], ['senior-end', start + SENIOR_DEDUCTION / SENIOR_DEDUCTION_PHASEOUT_RATE]] as const) {
          const c = withSs(base(year, status, ages))
          if (rand() < 0.4) c.ltcg = between(1_000, 60_000)
          if (place(c, pick(['pension', 'ira'] as const), agi, edge + d)) add(c, label, `d${d}`, ages)
        }
      }
    }
  }
}

function randomFederal(year: number, status: OracleCase['status']): void {
  for (let k = 0; k < args.random; k++) {
    const ages = status === 'mfj' ? pick(['young', 'senior', 'mixed'] as const) : pick(['young', 'senior'] as const)
    const c = withSs(base(year, status, ages))
    const scale = Math.exp(Math.log(5_000) + rand() * (Math.log(1_500_000) - Math.log(5_000)))
    if (ages === 'young') c.wages = between(0, scale)
    else { c.pension = rand() < 0.5 ? between(0, scale * 0.5) : 0; c.ira = between(0, scale * 0.6) }
    if (rand() < 0.4) c.rothConversion = between(0, scale * 0.5)
    if (rand() < 0.5) c.ltcg = between(0, scale * 0.6)
    add(c, 'random', ages)
  }
}

const ORACLE_STATES: StateCode[] = ['CA', 'NY', 'PA', 'IL', 'NC']

function stateCases(year: number): void {
  for (const st of ORACLE_STATES) {
    for (const status of ['mfj', 'single'] as const) {
      const sched = STATE_INCOME_TAX_TABLE[st].figures[status]
      const stateTaxable = (c: OracleCase) => c.wages - sched.deduction
      // Bracket edges on wages alone (no retirement income, so no exclusion).
      for (const [i, b] of sched.brackets.entries()) {
        if (b.over > 2_000_000) continue
        for (const d of DELTAS) {
          const c = base(year, status, 'young', st)
          if (place(c, 'wages', stateTaxable, b.over + d)) add(c, 'state-bracket', `${st}-${i + 1}`, `d${d}`)
        }
      }
      // Retirement exclusion cap edges (NY $20,000 per person) at ages either side of 59½.
      const ex = STATE_INCOME_TAX_TABLE[st].figures.retirementExclusion
      if (ex?.perPerson) {
        for (const age of [59, 60]) {
          for (const d of DELTAS) {
            const c = base(year, status, 'young', st)
            c.p1Age = age
            if (c.p2Age !== null) c.p2Age = age
            c.ira = ex.perPerson * (status === 'mfj' ? 2 : 1) + d
            c.wages = between(0, 60_000)
            add(c, 'state-exclusion-cap', st, `age${age}`, `d${d}`)
          }
        }
      }
      // Random retired households.
      for (let k = 0; k < 60; k++) {
        const c = withSs(base(year, status, pick(['senior', 'senior', 'young'] as const), st))
        const scale = Math.exp(Math.log(10_000) + rand() * (Math.log(800_000) - Math.log(10_000)))
        if (c.p1Age < 60) c.wages = between(0, scale)
        c.pension = rand() < 0.5 ? between(0, scale * 0.4) : 0
        c.ira = between(0, scale * 0.5)
        if (rand() < 0.5) c.ltcg = between(0, scale * 0.5)
        add(c, 'state-random', st)
      }
    }
  }
}

for (const year of args.years) {
  for (const status of STATUSES) {
    federalEdges(year, status)
    randomFederal(year, status)
  }
  if (year === STATE_TAX_TABLE_YEAR) stateCases(year)
}

mkdirSync(dirname(args.out), { recursive: true })
writeFileSync(args.out, JSON.stringify({ seed: args.seed, years: args.years, cases }, null, 1) + '\n')
const byTag = new Map<string, number>()
for (const c of cases) byTag.set(c.tags[0]!, (byTag.get(c.tags[0]!) ?? 0) + 1)
console.log(`${cases.length} cases → ${args.out}`)
console.log([...byTag].map(([t, k]) => `${t} ${k}`).join(', '))
