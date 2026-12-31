/**
 * `npm run check:legal-refs` — fetches every source URL in src/constants/legalReferenceRegistry.ts
 * and reports what needs a human look for the target year (`--year <YYYY>`, default from scripts/lib/targetYear.ts:
 *   1. entries whose review is due for the target year (`isReviewDue` in the registry),
 *   2. sources whose page content changed since the last snapshot (added/removed dollar amounts, percentages,
 *      years, Notice / Rev. Proc. numbers),
 *   3. annual-indexed sources that now mention the year being prepared (the target year when it is ahead of the
 *      calendar year, else next year; the IRS/SSA/CMS publish in Oct–Nov),
 *   4. sources that couldn't be fetched.
 * It never edits app constants. Snapshots live in scripts/legal-refs-snapshots.json. `--update` saves the current
 * pages as the new baseline and bumps no `lastVerifiedYear`; `--update --ids a,b` also bumps exactly those entries
 * to the target year, skipping any whose source was unreachable this run. `--offline` skips the network and only
 * does check 1.
 */
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { fetchTokens, type TokenResult } from './lib/fetch.ts'
import { parseYear, targetYear } from './lib/targetYear.ts'
import { bumpRegistry, selectRegistryBumps } from './annual-update/apply.ts'
import { LEGAL_REFERENCES, isReviewDue, type LegalReference } from '../src/constants/legalReferenceRegistry.ts'

const SNAPSHOT_PATH = new URL('./legal-refs-snapshots.json', import.meta.url)
const REGISTRY_PATH = new URL('../src/constants/legalReferenceRegistry.ts', import.meta.url)

function parseArgs(argv: string[]) {
  const opts = { offline: false, update: false, year: targetYear(), ids: null as string[] | null }
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i]
    if (a === '--offline') opts.offline = true
    else if (a === '--update') opts.update = true
    else if (a === '--year') opts.year = parseYear(argv[++i])
    else if (a === '--ids') opts.ids = (argv[++i] ?? '').split(',').map(x => x.trim()).filter(Boolean)
    else throw new Error(`unknown argument: ${a}`)
  }
  if (opts.ids && !opts.update) throw new Error('--ids only applies with --update')
  // Reject an unknown id now rather than after a minute of fetching.
  if (opts.ids) selectRegistryBumps(opts.ids, LEGAL_REFERENCES, new Set())
  return opts
}

const { offline: OFFLINE, update: UPDATE, year, ids } = parseArgs(process.argv.slice(2))
const calendarYear = new Date().getFullYear()
const preparingYear = String(year > calendarYear ? year : calendarYear + 1)

interface Snapshot {
  fetchedAt: string
  tokens: string[]
}
type Snapshots = Record<string, Snapshot>

type FetchResult = TokenResult

function printRef(ref: LegalReference, note: string): void {
  const wizardNote = ref.coveredByWizard ? 'Annual Update Wizard' : 'code only — no wizard field'
  console.log(`  • ${ref.id}  [${ref.category}]`)
  console.log(`    ${ref.description}`)
  console.log(`    citation: ${ref.citation}`)
  console.log(`    source:   ${ref.sourceUrl}`)
  if (ref.documentUrl) console.log(`    document: ${ref.documentUrl}`)
  console.log(`    where:    ${wizardNote}  |  last verified: ${ref.lastVerifiedYear}`)
  console.log(`    ${note}`)
}

function section(title: string, count: number): void {
  console.log(`\n${title} (${count})`)
  console.log('─'.repeat(title.length + 4))
}

const snapshots: Snapshots = existsSync(SNAPSHOT_PATH) ? JSON.parse(readFileSync(SNAPSHOT_PATH, 'utf8')) : {}
const urls = [...new Set(LEGAL_REFERENCES.map(r => r.sourceUrl))]

console.log(`Legal reference check — target year ${year}${OFFLINE ? ' (offline)' : ''}`)
console.log(`${LEGAL_REFERENCES.length} tracked constants across ${new Set(LEGAL_REFERENCES.flatMap(r => r.fields)).size} fields/exports, ${urls.length} unique sources`)

const results = new Map<string, FetchResult>()
if (!OFFLINE) {
  console.log('Fetching sources…')
  await Promise.all(urls.map(async url => results.set(url, await fetchTokens(url))))
}

const stale = LEGAL_REFERENCES.filter(ref => isReviewDue(ref, year))
const failed: { ref: LegalReference; error: string }[] = []
const changed: { ref: LegalReference; added: string[]; removed: string[] }[] = []
const nextYearRefs: LegalReference[] = []
const unbaselined = new Set<string>()

for (const ref of LEGAL_REFERENCES) {
  const result = results.get(ref.sourceUrl)
  if (!result) continue
  if (!result.ok) {
    failed.push({ ref, error: result.error })
    continue
  }
  if (ref.category === 'annual-indexed' && result.tokens.includes(preparingYear)) nextYearRefs.push(ref)
  const previous = snapshots[ref.sourceUrl]
  if (!previous) {
    unbaselined.add(ref.sourceUrl)
    continue
  }
  const before = new Set(previous.tokens)
  const after = new Set(result.tokens)
  const added = result.tokens.filter(t => !before.has(t))
  const removed = previous.tokens.filter(t => !after.has(t))
  if (added.length || removed.length) changed.push({ ref, added, removed })
}

const clip = (tokens: string[]): string => (tokens.length > 25 ? `${tokens.slice(0, 25).join(' ')} … (+${tokens.length - 25} more)` : tokens.join(' '))

if (stale.length) {
  section('STALE — lastVerifiedYear is out of date', stale.length)
  for (const ref of stale) printRef(ref, `verify against the source, then bump with --update --ids ${ref.id}`)
}
if (changed.length) {
  section('CHANGED — source page differs from the last snapshot', changed.length)
  for (const { ref, added, removed } of changed) {
    printRef(ref, `+ ${clip(added) || '(none)'}\n    - ${clip(removed) || '(none)'}`)
  }
}
if (nextYearRefs.length) {
  section(`NEW YEAR — source now mentions ${preparingYear}`, nextYearRefs.length)
  for (const ref of nextYearRefs) printRef(ref, `page references ${preparingYear} — new figures may be published`)
}
if (failed.length) {
  section('UNREACHABLE — could not fetch source', failed.length)
  for (const { ref, error } of failed) printRef(ref, `fetch failed: ${error}`)
}

const flagged = new Set([...stale, ...changed.map(c => c.ref), ...nextYearRefs, ...failed.map(f => f.ref)])
console.log(`\nClean: ${LEGAL_REFERENCES.length - flagged.size} of ${LEGAL_REFERENCES.length} entries`)

if (unbaselined.size && !UPDATE) {
  console.log(`${unbaselined.size} source(s) have no snapshot yet — run \`npm run check:legal-refs -- --update\` to record a baseline.`)
}

if (UPDATE) {
  if (OFFLINE) {
    console.log('\n--update needs network access; ignoring it under --offline.')
  } else {
    const today = new Date().toISOString().slice(0, 10)
    const next: Snapshots = {}
    for (const url of urls) {
      const result = results.get(url)
      if (result?.ok) next[url] = { fetchedAt: today, tokens: result.tokens }
      else if (snapshots[url]) next[url] = snapshots[url]
    }
    writeFileSync(SNAPSHOT_PATH, JSON.stringify(next, null, 2) + '\n')
    console.log(`\nSnapshots written to scripts/legal-refs-snapshots.json (${Object.keys(next).length} sources).`)

    const unreachable = new Set(failed.map(f => f.ref.id))
    const bump = selectRegistryBumps(ids, LEGAL_REFERENCES, unreachable)
    if (!ids) {
      console.log(`No lastVerifiedYear was bumped. To record the entries you verified, re-run with --update --ids a,b (bumps them to ${year}).`)
    } else {
      const skipped = ids.filter(id => unreachable.has(id))
      if (bump.length) writeFileSync(REGISTRY_PATH, bumpRegistry(readFileSync(REGISTRY_PATH, 'utf8'), bump, year, null))
      console.log(`Bumped lastVerifiedYear to ${year} on ${bump.length ? bump.join(', ') : 'no entries'}.`)
      if (skipped.length) console.log(`Skipped (source unreachable this run): ${skipped.join(', ')}.`)
    }
  }
}

if (flagged.size && UPDATE && !OFFLINE) {
  console.log(`\n${flagged.size} item(s) were flagged above; their source pages are now the new baseline.${failed.length ? ' Fix the unreachable URLs in the registry and re-run.' : ''}`)
  if (failed.length) process.exitCode = 1
} else if (flagged.size) {
  console.log(`\n${flagged.size} item(s) need attention. Check each source and update constants/wizard defaults if needed, then re-run with --update to accept the pages and --ids a,b to bump the entries you verified.`)
  process.exitCode = 1
} else {
  console.log('\nEverything is verified for the current cycle.')
}
