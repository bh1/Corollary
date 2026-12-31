/**
 * `npm run update:annual` — goes out and finds next tax year's federal figures (IRS, SSA, HHS, Medicare) and the
 * state income tax table (Tax Foundation), compares them with what the app currently ships, and prints a report.
 * It is a dev-time tool: nothing in the shipped app fetches anything. Without `--apply` it changes no source file.
 *
 *   --year <YYYY>          target tax year (default: next year from September on, else this year)
 *   --scope federal|state|all
 *   --apply                write every `ready` value into financial.ts / defaults.ts / stateIncomeTax.ts / the registry;
 *                          refuses, writing no source file, unless every federal field is `ready` or `unchanged`
 *   --allow-partial        with --apply: apply the `ready` fields even though others aren't (the year rolls once and a
 *                          later run will not re-roll it)
 *   --refresh              clear the cached IRS documents (out/cache/) first, so a re-issued Rev. Proc. is re-read
 *   --url <id>=<url|path>  override one source (see the ids in the report) — e.g. a page saved from a browser
 *   --states <AA,BB|all>   with --apply: which differing state rows to rewrite from Tax Foundation (default none — the state's own
 *                          source wins over Tax Foundation, so review each difference first)
 *   --check-state-sources  also reach every bundled state DOR URL and flag the ones that now mention the year (slow)
 *
 * Needs `pdftotext` (poppler) for the IRS Notices and Rev. Procs. Figures that can't be read with confidence are
 * reported as `parse-failed` and never guessed.
 */
import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { LEGAL_REFERENCES } from '../../src/constants/legalReferenceRegistry.ts'
import { STATE_INCOME_TAX_TABLE, STATE_TAX_TABLE_YEAR } from '../../src/constants/stateIncomeTax.ts'
import { CURRENT_YEAR_DEFAULTS, DEFAULTS_BY_YEAR } from '../../src/state/defaults.ts'
import {
  applyStateRow, bumpRegistry, bumpStateTableYear, docFigureTable, docNumberFromUrl, docReplacements, formatValue, locateField, partialApplyRefusal,
  rewriteCitations, rewriteVintageComment, rollDefaultsYear, setConstant, setDefaultsLiteral,
} from './apply.ts'
import { parseYear, targetYear } from '../lib/targetYear.ts'
import { runFederal } from './federal/index.ts'
import { checkStateSources, diffStates, fetchTaxFoundation, type StateDiff } from './state.ts'
import { sameValue, type Extracted, type Finding, type SourceResult } from './types.ts'
import { validateFederal } from './validate.ts'
import type { StateCode } from '../../src/types/index.ts'

const root = new URL('../../', import.meta.url)
const FINANCIAL_PATH = new URL('src/constants/financial.ts', root)
const DEFAULTS_PATH = new URL('src/state/defaults.ts', root)
const STATE_TABLE_PATH = new URL('src/constants/stateIncomeTax.ts', root)
const REGISTRY_PATH = new URL('src/constants/legalReferenceRegistry.ts', root)
const FIGURE_DOCS = ['docs/features.md', 'src/tabs/Glossary.tsx']
const OUT_DIR = new URL('./out/', import.meta.url)
const CACHE_DIR = new URL('cache/', OUT_DIR)

function parseArgs(argv: string[]) {
  const opts = { year: targetYear(), scope: 'all' as 'federal' | 'state' | 'all', apply: false, allowPartial: false, refresh: false, checkStateSources: false, states: [] as string[], overrides: {} as Record<string, string> }
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i]
    if (a === '--apply') opts.apply = true
    else if (a === '--allow-partial') opts.allowPartial = true
    else if (a === '--refresh') opts.refresh = true
    else if (a === '--check-state-sources') opts.checkStateSources = true
    else if (a === '--states') opts.states = (argv[++i] ?? '').split(',').map(x => x.trim().toUpperCase()).filter(Boolean)
    else if (a === '--year') opts.year = parseYear(argv[++i])
    else if (a === '--scope') opts.scope = argv[++i] as typeof opts.scope
    else if (a === '--url') {
      const [id, ...rest] = (argv[++i] ?? '').split('=')
      opts.overrides[id] = rest.join('=')
    } else throw new Error(`unknown argument: ${a}`)
  }
  if (!['federal', 'state', 'all'].includes(opts.scope)) throw new Error('--scope must be federal, state or all')
  return opts
}

const opts = parseArgs(process.argv.slice(2))
const { year } = opts
const current = CURRENT_YEAR_DEFAULTS as Extracted
const rolledYear = Math.max(...Object.keys(DEFAULTS_BY_YEAR).map(Number))
const clip = (v: unknown): string => (Array.isArray(v) ? `[${v.join(', ')}]` : String(v))

console.log(`Annual update — tax year ${year}${opts.apply ? ' (APPLY)' : ' (dry run)'}`)
console.log(`Bundled defaults are for ${rolledYear}; state table is ${STATE_TAX_TABLE_YEAR}.\n`)

if (opts.refresh) {
  rmSync(CACHE_DIR, { recursive: true, force: true })
  mkdirSync(CACHE_DIR, { recursive: true })
  console.log('Cleared the cached IRS documents.\n')
}

// ── Federal ──────────────────────────────────────────────────────────────────
const findings: Finding[] = []
let sources: SourceResult[] = []
let proposed: Extracted = {}
let federalErrors: Record<string, string> = {}

if (opts.scope !== 'state') {
  console.log('Federal sources…')
  sources = await runFederal({ year, overrides: opts.overrides, cacheDir: CACHE_DIR.pathname })
  for (const s of sources) Object.assign(proposed, s.values)
  federalErrors = validateFederal(proposed, current)

  for (const s of sources) {
    for (const key of s.expected) {
      const value = s.values[key]
      const base = { key, sourceId: s.sourceId, sourceUrl: s.url, current: current[key], proposed: value }
      if (s.status === 'unreachable') findings.push({ ...base, status: 'unreachable', note: s.notes.join('; ') })
      else if (s.status === 'not-yet-published') findings.push({ ...base, status: 'not-yet-published', note: s.notes.join('; ') })
      else if (value === undefined) findings.push({ ...base, status: 'parse-failed', note: s.notes.join('; ') })
      else if (federalErrors[key]) findings.push({ ...base, status: 'failed-validation', note: federalErrors[key] })
      else findings.push({ ...base, status: sameValue(value, current[key]) ? 'unchanged' : 'ready' })
    }
  }

  console.log('\nFEDERAL')
  for (const s of sources) {
    console.log(`  ${s.sourceId.padEnd(24)} ${s.status.padEnd(18)} ${s.url ?? '—'}`)
    for (const n of s.notes) console.log(`      ${n}`)
  }
  const interesting = findings.filter(f => f.status !== 'unchanged' && f.status !== 'not-yet-published')
  if (interesting.length) {
    console.log('')
    for (const f of interesting) console.log(`  ${f.status.padEnd(17)} ${f.key.padEnd(34)} ${clip(f.current)} → ${clip(f.proposed)}${f.note ? `   (${f.note})` : ''}`)
  }
  const count = (st: string): number => findings.filter(f => f.status === st).length
  console.log(`\n  ${count('ready')} ready, ${count('unchanged')} unchanged, ${count('not-yet-published')} not yet published, ${count('failed-validation')} failed validation, ${count('parse-failed')} unreadable, ${count('unreachable')} unreachable`)
}

// ── State ────────────────────────────────────────────────────────────────────
let stateDiffs: StateDiff[] = []
let stateStatus = 'skipped'
const federalStd = {
  single: (proposed.stdDeductionSingle ?? current.stdDeductionSingle) as number,
  mfj: (proposed.stdDeductionMFJ ?? current.stdDeductionMFJ) as number,
}

if (opts.scope !== 'federal') {
  console.log('\nSTATE')
  const fetched = await fetchTaxFoundation(year, federalStd, opts.overrides['tax-foundation'])
  stateStatus = fetched.status
  if (fetched.status !== 'ok') {
    console.log(`  Tax Foundation ${year} table: ${fetched.status} — ${fetched.note}`)
  } else {
    stateDiffs = diffStates(fetched.table)
    const by = (o: string): StateDiff[] => stateDiffs.filter(d => d.outcome === o)
    console.log(`  Tax Foundation ${year} table parsed: ${fetched.table.states.length} states. ${by('unchanged').length} match the bundled table, ${by('differs').length} differ, ${by('manual').length} need a manual look.`)
    console.log('  A difference is not necessarily an error: the bundled table lets the state\'s own source win over Tax Foundation (see stateIncomeTax.ts).')
    for (const d of by('differs')) {
      console.log(`  ${d.code} ${d.name} — bundled taxYear ${STATE_INCOME_TAX_TABLE[d.code].taxYear}, source ${STATE_INCOME_TAX_TABLE[d.code].ratesSourceUrl}`)
      for (const c of d.changes) console.log(`      ${c}`)
    }
    for (const d of by('manual')) console.log(`  ${d.code} ${d.name} — ${d.note}`)
  }
  console.log('  Never auto-changed: taxesSocialSecurity (needs each state revenue department), usesFederalStdDeduction and retirementExclusion.')
  if (opts.checkStateSources) {
    console.log('\n  Checking state source URLs…')
    const checks = await checkStateSources(year)
    for (const c of checks.filter(x => x.status !== 'ok')) console.log(`    ${c.code} ${c.status}${c.note ? ` (${c.note})` : ''} ${c.url}`)
    console.log(`    ${checks.filter(c => c.status === 'ok').length} of ${checks.length} source URLs reachable and not yet mentioning ${year}`)
  }
}

mkdirSync(OUT_DIR, { recursive: true })
writeFileSync(new URL(`proposal-${year}.json`, OUT_DIR), JSON.stringify({ year, generatedAt: new Date().toISOString(), findings, stateStatus, stateDiffs: stateDiffs.map(({ code, outcome, changes }) => ({ code, outcome, changes })) }, null, 2) + '\n')

// ── Apply ────────────────────────────────────────────────────────────────────
const leftovers = new Set<string>()
if (opts.apply) {
  if (year < rolledYear) throw new Error(`--apply for ${year} would go backwards: the bundled defaults are already for ${rolledYear}`)
  const refusal = partialApplyRefusal(findings, opts.allowPartial)
  if (refusal) {
    console.log(`\n${refusal}`)
    console.log('  No source file was written. Wait for the missing sources and re-run, or pass --allow-partial to apply the ready fields now (the year rolls once; a later run will not re-roll it).')
    process.exit(1)
  }
  console.log('\nAPPLY')
  let financial = readFileSync(FINANCIAL_PATH, 'utf8')
  let defaults = readFileSync(DEFAULTS_PATH, 'utf8')
  const ready = findings.filter(f => f.status === 'ready')
  const applied = new Set<string>()
  let figureTable: string[] | null = null
  const okSources = sources.filter(s => s.status === 'ok')
  const replacements = docReplacements(okSources, LEGAL_REFERENCES)
  for (const s of okSources.filter(x => x.sourceId.startsWith('irs-') && x.url && !docNumberFromUrl(x.url))) {
    leftovers.add(`${s.sourceId}: ${s.url} has no IRS document number in its name; cite the new number by hand in the Vintage comment (defaults.ts) and the registry citations`)
  }

  if (ready.length) {
    if (year > rolledYear) {
      defaults = rollDefaultsYear(defaults, rolledYear, year, current)
      console.log(`  froze ${rolledYear} defaults into DEFAULTS_BY_YEAR; ${year} now tracks CURRENT_YEAR_DEFAULTS`)
    }
    for (const f of ready) {
      const loc = locateField(defaults, f.key)
      try {
        if (loc.kind === 'constant') financial = setConstant(financial, loc.name, f.proposed!)
        else if (loc.kind === 'literal') defaults = setDefaultsLiteral(defaults, f.key, f.proposed!)
        else throw new Error('not in CURRENT_YEAR_DEFAULTS')
        applied.add(f.key)
        console.log(`  ${f.key}: ${clip(f.current)} → ${formatValue(f.proposed!)}${loc.kind === 'constant' ? `  (financial.ts ${loc.name})` : ''}`)
      } catch (e) {
        console.log(`  SKIPPED ${f.key}: ${e instanceof Error ? e.message : e}`)
      }
    }
    defaults = rewriteVintageComment(defaults, year, replacements)
    console.log(`  Vintage comment → ${year}${replacements.length ? `; ${replacements.map(r => `${r.from} → ${r.to}`).join(', ')}` : ''}`)
    writeFileSync(FINANCIAL_PATH, financial)
    writeFileSync(DEFAULTS_PATH, defaults)
    if (applied.size) {
      leftovers.add('src/calc/__fixtures__/baseInputs.ts BASE fixture, and src/calc/tax.ts DEFAULT_BRACKETS_* / DEFAULT_LTCG_BRACKETS_* fallbacks (annualConsistency.test.ts flags any left behind)')
      leftovers.add('npx vitest -u src/calc/engine.domain.test.ts — only after reviewing the golden-fixture diff')
      const changes = findings.filter(f => applied.has(f.key) || f.status === 'unchanged').map(f => ({ key: f.key, old: f.current, next: f.proposed }))
      figureTable = docFigureTable(changes, Object.fromEntries(FIGURE_DOCS.map(p => [p, readFileSync(new URL(p, root), 'utf8')])))
    }
  } else console.log('  no federal values are ready to apply')

  let stateSrc = readFileSync(STATE_TABLE_PATH, 'utf8')
  const wanted = (d: StateDiff): boolean => d.outcome === 'differs' && !!d.proposed && (opts.states.includes('ALL') || opts.states.includes(d.code))
  if (stateDiffs.length && year > STATE_TAX_TABLE_YEAR && stateDiffs.some(wanted)) {
    let changedRows = 0
    for (const d of stateDiffs.filter(wanted)) {
      const row = STATE_INCOME_TAX_TABLE[d.code as StateCode]
      stateSrc = applyStateRow(stateSrc, { code: d.code as StateCode, parsed: d.proposed!, year, changed: true, usesFederalStdDeduction: row.figures.usesFederalStdDeduction, federalStd })
      changedRows++
    }
    stateSrc = bumpStateTableYear(stateSrc, STATE_TAX_TABLE_YEAR, year)
    writeFileSync(STATE_TABLE_PATH, stateSrc)
    console.log(`  state table → ${year}: ${changedRows} row(s) rewritten and marked unverified; every other row keeps its own taxYear`)
    leftovers.add('src/constants/stateIncomeTax.ts: cross-check each `unverified: true` row against the state\'s own source (the state wins), then set it back to false')
    leftovers.add('src/constants/stateIncomeTax.test.ts: update the pinned unverified set; docs/features.md + Glossary state-table year')
    leftovers.add('taxesSocialSecurity / usesFederalStdDeduction for every state: verify against each revenue department')
    leftovers.add(`Washington (capital gains only) and any "manual" state above: edit by hand`)
  } else if (stateDiffs.length) console.log(year > STATE_TAX_TABLE_YEAR ? '  no state rows applied — review the differences above, then re-run with --states AA,BB (or all)' : `  state table already at ${STATE_TAX_TABLE_YEAR}; nothing applied (diffs above are for review)`)

  const verified = new Set(findings.filter(f => f.status === 'ready' || f.status === 'unchanged').map(f => f.key))
  const covered = new Set(findings.map(f => f.key))
  const NOT_INDEXED = new Set(['irsHsaCatchupLimit'])
  const bump = LEGAL_REFERENCES.filter(r => {
    const keys = r.fields.filter(f => /^[a-z]/.test(f) && !NOT_INDEXED.has(f))
    return keys.length > 0 && keys.every(k => covered.has(k) && verified.has(k)) && r.lastVerifiedYear < year
  }).map(r => r.id)
  const stateBumped = stateDiffs.some(wanted) && year > STATE_TAX_TABLE_YEAR
  const registrySrc = readFileSync(REGISTRY_PATH, 'utf8')
  const registryNext = bumpRegistry(rewriteCitations(registrySrc, replacements), bump, year, stateBumped ? { old: STATE_TAX_TABLE_YEAR, next: year } : null)
  if (registryNext !== registrySrc) writeFileSync(REGISTRY_PATH, registryNext)
  if (bump.length) console.log(`  registry lastVerifiedYear → ${year}: ${bump.join(', ')}`)
  if (replacements.length) console.log(`  registry citations: ${replacements.map(r => `${r.from} → ${r.to}`).join(', ')}`)
  const notBumped = LEGAL_REFERENCES.filter(r => r.category === 'annual-indexed' && r.lastVerifiedYear < year && !bump.includes(r.id) && r.id !== 'state-income-tax-table')
  if (notBumped.length) leftovers.add(`registry entries still needing a manual verify: ${notBumped.map(r => r.id).join(', ')}`)

  if (figureTable) {
    console.log('\nDoc and Glossary lines quoting a superseded figure (edit by hand):')
    for (const row of figureTable) console.log(`  ${row}`)
    if (!figureTable.length) console.log('  none')
  }
  console.log('\nStill to do by hand:')
  for (const l of leftovers) console.log(`  • ${l}`)
  console.log('  • npm test && npm run typecheck && npm run lint')
}

const unhealthy = sources.some(s => s.status === 'unreachable' || s.status === 'parse-failed') || stateStatus === 'unreachable' || stateStatus === 'parse-failed'
if (unhealthy) process.exitCode = 1
