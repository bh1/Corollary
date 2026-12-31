// Parameter-parity pre-check: diffs PolicyEngine-US's federal figures (scripts/oracle/parity.py) against the shipped
// defaults, per year. The oracle fixture is generated only for years where every rate-schedule figure matches, since a
// year the package projected rather than read would mismatch every edge case. Dev-time only; see scripts/oracle/README.md.
import { execFileSync } from 'node:child_process'
import { existsSync } from 'node:fs'
import { resolve } from 'node:path'
import { DEFAULTS_BY_YEAR } from '../../src/state/defaults.ts'
import { BRACKET_RATES } from '../../src/calc/tax.ts'
import {
  MEDICARE_SURTAX_THRESHOLD_MFJ, MEDICARE_SURTAX_THRESHOLD_SINGLE, NIIT_RATE, SENIOR_DEDUCTION,
} from '../../src/constants/financial.ts'
import type { FireInputs } from '../../src/types/index.ts'

type Source = 'entry' | 'projected' | 'carried'
interface Figure { value: number | number[]; source: Source }
interface Dump { package: string; years: Record<string, Record<string, Figure>> }

const CONSTANTS: Record<string, number | number[]> = {
  taxBracketRates: BRACKET_RATES,
  SENIOR_DEDUCTION,
  NIIT_RATE,
  NIIT_THRESHOLD_MFJ: MEDICARE_SURTAX_THRESHOLD_MFJ,
  NIIT_THRESHOLD_SINGLE: MEDICARE_SURTAX_THRESHOLD_SINGLE,
}

const RATE_SCHEDULE = /^(taxBrackets|ltcgBrackets|stdDeduction|taxBracketRates|SENIOR_DEDUCTION|NIIT_)/

const python = resolve('scripts/oracle/.venv/bin/python')
if (!existsSync(python)) {
  console.error('No venv: python3.13 -m venv scripts/oracle/.venv && scripts/oracle/.venv/bin/pip install -r scripts/oracle/requirements.txt')
  process.exit(2)
}
const args = process.argv.slice(2).filter(a => /^\d{4}$/.test(a))
const years = args.length ? args : ['2026', '2027', '2028']
const dump = JSON.parse(execFileSync(python, ['-I', 'scripts/oracle/parity.py', ...years], { encoding: 'utf8', maxBuffer: 1 << 24 })) as Dump

const fmt = (v: number | number[] | undefined) => v === undefined ? '—' : Array.isArray(v) ? v.join(', ') : String(v)
const same = (a: number | number[], b: number | number[]) =>
  JSON.stringify([a].flat().map(Number)) === JSON.stringify([b].flat().map(Number))

let mismatches = 0
const parityYears: string[] = []
console.log(`Oracle: ${dump.package}\n`)
for (const y of years) {
  const shipped = DEFAULTS_BY_YEAR[Number(y)] as Partial<FireInputs> | undefined
  console.log(`### ${y}${shipped ? '' : ' (no shipped figures for this year)'}\n`)
  console.log('| Figure | Oracle | Source | Corollary | Result |\n|---|---|---|---|---|')
  let yearHolds = !!shipped
  for (const [key, fig] of Object.entries(dump.years[y]!)) {
    const ours = key in CONSTANTS ? CONSTANTS[key] : shipped?.[key as keyof FireInputs] as number | number[] | undefined
    let result: string
    if (ours === undefined) result = 'not shipped'
    else if (same(fig.value, ours)) result = 'match'
    else if (fig.source === 'projected') result = 'differs (oracle projected)'
    else { result = '**MISMATCH**'; mismatches++ }
    if (RATE_SCHEDULE.test(key) && (result !== 'match' || fig.source === 'projected')) yearHolds = false
    console.log(`| ${key} | ${fmt(fig.value)} | ${fig.source} | ${fmt(ours)} | ${result} |`)
  }
  if (yearHolds) parityYears.push(y)
  console.log(`\nRate-schedule parity: **${yearHolds ? 'holds' : 'does not hold'}**\n`)
}
console.log(`Oracle years (parity holds): ${parityYears.join(', ') || 'none'}`)
process.exit(mismatches ? 1 : 0)
