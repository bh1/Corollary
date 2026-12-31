import { STATE_INCOME_TAX_TABLE } from '../../../constants/stateIncomeTax.js'
import { calcStateIncomeTax } from '../../tax.js'
import { corollaryTaxes, oracleInputs, type OracleCase, type OracleTaxes } from './oracleHousehold.js'

export type OracleField = keyof OracleTaxes
export type Expected = Record<OracleField | 'stateTaxAfterCredits' | 'amt' | 'nySupplementalTax', number>
export interface OracleFixtureCase extends OracleCase { expected: Expected }
export interface OracleFixture { oracle: string; generated: string; seed: number; cases: OracleFixtureCase[] }

export const ORACLE_FIELDS: OracleField[] = ['agi', 'taxableSS', 'taxableIncome', 'seniorDeduction', 'incomeTax', 'niit', 'stateTax']
export const tolerance = (f: OracleField): number => f === 'stateTax' ? 2 : 1

export interface Mismatch { c: OracleFixtureCase; field: OracleField; ours: number; oracle: number; diff: number; taxes: OracleTaxes }

/**
 * A disagreement already explained. `kind`: `modelling` = a simplification Corollary documents (link to the
 * "Not yet modelled" bullet or the source comment); `oracle` = the oracle is wrong or models something Corollary
 * deliberately does not; `bug` = a confirmed Corollary bug not yet fixed; `untriaged` = a cluster found by a run and
 * not yet read against the statute (allowed only on a branch while triaging; a test fails while one remains). Never
 * fix toward the oracle without reading the statute.
 */
export interface KnownDifference {
  id: string
  kind: 'modelling' | 'oracle' | 'bug' | 'untriaged'
  reason: string
  link: string
  matches: (m: Mismatch) => boolean
}

export const KNOWN_DIFFERENCES: KnownDifference[] = [
  {
    id: 'ny-recapture',
    kind: 'modelling',
    reason: 'New York recaptures the benefit of its lower brackets above $107,650 of AGI (supplemental tax); the state table ignores recapture.',
    link: 'src/constants/stateIncomeTax.ts (header: "recapture ... are ignored")',
    matches: m => m.field === 'stateTax' && m.c.state === 'NY' && m.c.expected.nySupplementalTax > 0
      && Math.abs(m.ours + m.c.expected.nySupplementalTax - m.oracle) <= tolerance('stateTax'),
  },
  {
    id: 'ca-exemption-credits',
    kind: 'modelling',
    reason: "California gives one more exemption credit to each filer 65+ (RTC §17054) and cuts every exemption credit by $6 per $2,500 (or part) of federal AGI over a threshold (RTC §17054.1); the table applies one flat credit per filer.",
    link: 'docs/features.md#calculation-accuracy (State income tax: "California\'s high-income credit phase-out and the senior and dependent credits are not modelled")',
    matches: m => m.field === 'stateTax' && m.c.state === 'CA' && caCreditExplains(m),
  },
  {
    id: 'pa-tax-forgiveness',
    kind: 'modelling',
    reason: "Pennsylvania's tax forgiveness (72 P.S. §7304: 100% up to $6,500 / $13,000 married of eligibility income, 10% less per $250 over) is not modelled, so Corollary taxes low incomes PA forgives.",
    link: 'src/constants/stateIncomeTax.ts (header: "low-income tables ... are ignored")',
    matches: m => m.field === 'stateTax' && m.c.state === 'PA' && paForgivenessExplains(m),
  },
  {
    id: 'federal-amt',
    kind: 'modelling',
    reason: "The alternative minimum tax (IRC §55) is not modelled. Large gains raise AMTI past the exemption phase-out, so the 26%/28% rate on ordinary income can exceed regular tax; the oracle's income_tax_before_credits includes it.",
    link: 'docs/features.md#not-yet-modelled (alternative minimum tax)',
    matches: m => m.field === 'incomeTax' && m.c.expected.amt > 0 && Math.abs(m.diff + m.c.expected.amt) <= tolerance('incomeTax'),
  },
  {
    id: 'il-exemptions',
    kind: 'modelling',
    reason: "Illinois adds a $1,000 exemption per filer 65+ (35 ILCS 5/204(d)) and allows no exemption at all above $250,000 / $500,000 (joint) of federal AGI (204(g)); the table applies the basic exemption at every income and no senior one.",
    link: 'docs/features.md#calculation-accuracy (State income tax: "no other phase-outs"); src/tabs/Glossary.tsx (state tax out of scope: "other age-based deductions")',
    matches: m => m.field === 'stateTax' && m.c.state === 'IL' && ilExemptionExplains(m),
  },
  {
    id: 'ny-household-credit',
    kind: 'modelling',
    reason: "New York's household credit (Tax Law §606(b): $75 down to $20 single, $90 down to $20 plus $15/$10/$5 per extra exemption joint, by federal AGI up to $28,000 / $32,000) is not modelled.",
    link: 'docs/features.md#calculation-accuracy (State income tax: "the senior and dependent credits are not modelled" / no state credits beyond the exemption conversion); src/tabs/Glossary.tsx ("state credits beyond the exemption conversion")',
    matches: m => m.field === 'stateTax' && m.c.state === 'NY' && Math.abs(Math.max(0, m.ours - nyHouseholdCredit(m)) - m.oracle) <= tolerance('stateTax'),
  },
  {
    id: 'joint-retirement-split',
    kind: 'modelling',
    reason: 'The oracle splits retirement income evenly between spouses (scripts/oracle/run_oracle.py); Corollary gives a per-person exclusion to each qualifying spouse as if the income were theirs, so a joint return with one spouse under the age excludes more.',
    link: 'docs/calculations.md (state tax known simplifications: "a joint return assumes the retirement income is split between the spouses who qualify")',
    matches: m => m.field === 'stateTax' && splitExplains(m),
  },
]


/** RTC §17054.1 threshold for a single filer by year: PolicyEngine-US's value, FTB's 2025 $252,203 uprated by the
 *  California CPI (FTB publishes the 2026 figure in late December; replace it then). Joint returns use twice it (FTB
 *  rounds joint separately, a few dollars off); head of household (1.5×) is not handled, so HoH cases never match. */
const CA_PHASE_OUT_START_SINGLE: Record<number, number> = { 2026: 252_203 * 364.969 / 353.044 }

/** Whether California's real exemption credits (personal + senior, phased out on federal AGI) account for the mismatch. */
function caCreditExplains(m: Mismatch): boolean {
  const start = CA_PHASE_OUT_START_SINGLE[m.c.year]
  if (start === undefined || m.c.status === 'hoh') return false
  const filers = m.c.status === 'mfj' ? 2 : 1
  const ours = STATE_INCOME_TAX_TABLE.CA.figures[m.c.status === 'mfj' ? 'mfj' : 'single'].credit ?? 0
  const perCredit = ours / filers
  const seniors = [m.c.p1Age, m.c.p2Age].filter(a => a != null && a >= 65).length
  const steps = Math.ceil(Math.max(0, m.taxes.agi - start * filers) / 2_500)
  const real = (filers + seniors) * Math.max(0, perCredit - 6 * steps)
  const expected = m.ours > 0 ? Math.max(0, m.ours + ours - real) : null
  return expected === null ? real >= ours && m.oracle === 0 : Math.abs(expected - m.oracle) <= tolerance('stateTax')
}

/** Whether Illinois's real exemptions (basic + $1,000 per filer 65+, none above the federal-AGI limit) account for the mismatch. */
function ilExemptionExplains(m: Mismatch): boolean {
  const joint = m.c.status === 'mfj'
  const fig = STATE_INCOME_TAX_TABLE.IL.figures[joint ? 'mfj' : 'single']
  const rate = fig.brackets[0].rate
  const seniors = [m.c.p1Age, m.c.p2Age].filter(a => a != null && a >= 65).length
  const real = m.taxes.agi > (joint ? 500_000 : 250_000) ? 0 : fig.deduction + 1_000 * seniors
  const shift = rate * (fig.deduction - real)
  return m.ours > 0
    ? Math.abs(Math.max(0, m.ours + shift) - m.oracle) <= tolerance('stateTax')
    : shift >= 0 && m.oracle <= shift + tolerance('stateTax')
}

/** NY Tax Law §606(b) household credit: single by federal AGI; joint = base + the additional amount for the second exemption.
 *  Head of household uses the joint table by exemptions (§606(b)(2)(B)), not modelled here: NaN never matches. */
function nyHouseholdCredit(m: Mismatch): number {
  if (m.c.status === 'hoh') return NaN
  const agi = m.taxes.agi
  const pick = (table: [number, number][]) => table.find(([limit]) => agi <= limit)?.[1] ?? 0
  if (m.c.status !== 'mfj') return pick([[5_000, 75], [6_000, 60], [7_000, 50], [20_000, 45], [25_000, 40], [28_000, 20]])
  return pick([[5_000, 90], [6_000, 75], [7_000, 65], [22_000, 60], [25_000, 50], [28_000, 40], [32_000, 20]])
    + pick([[20_000, 15], [25_000, 10], [32_000, 5]])
}

/** A joint return with exactly one spouse past a retirement exclusion's age: the tax with the oracle's even split. */
function splitExplains(m: Mismatch): boolean {
  const { c } = m
  const figures = c.state ? STATE_INCOME_TAX_TABLE[c.state].figures : undefined
  const ex = figures?.retirementExclusion
  if (!figures || !ex || c.status !== 'mfj' || figures.taxesSocialSecurity) return false
  const qualifying = [c.p1Age, c.p2Age ?? 0].filter(a => a >= ex.minAge).length
  if (qualifying !== 1) return false
  const excluded = Math.min((c.pension + c.ira) / 2, ex.perPerson ?? Infinity)
  const expected = calcStateIncomeTax(Math.max(0, m.taxes.agi - m.taxes.taxableSS - excluded), c.status, figures, oracleInputs(c))
  return Math.abs(expected - m.oracle) <= tolerance('stateTax')
}

/** PA forgiveness on Corollary's tax, with eligibility income = PA taxable income (the cases have no other eligibility source). */
function paForgivenessExplains(m: Mismatch): boolean {
  if (m.ours <= 0) return false
  const rate = STATE_INCOME_TAX_TABLE.PA.figures.single.brackets[0].rate
  const eligibility = m.ours / rate
  const base = 6_500 * (m.c.status === 'mfj' ? 2 : 1)
  const forgiven = eligibility <= base ? 1 : Math.min(1, Math.max(0, 1 - 0.1 * Math.ceil((eligibility - base) / 250)))
  return forgiven > 0 && Math.abs(m.ours * (1 - forgiven) - m.oracle) <= tolerance('stateTax')
}

export function mismatchesOf(cases: OracleFixtureCase[]): Mismatch[] {
  const out: Mismatch[] = []
  for (const c of cases) {
    const taxes = corollaryTaxes(c)
    for (const field of ORACLE_FIELDS) {
      if (field === 'stateTax' && !c.state) continue
      const ours = taxes[field]
      const oracle = c.expected[field]
      const diff = ours - oracle
      if (Math.abs(diff) > tolerance(field)) out.push({ c, field, ours, oracle, diff, taxes })
    }
  }
  return out
}

export const explain = (m: Mismatch): KnownDifference | undefined => KNOWN_DIFFERENCES.find(k => k.matches(m))
