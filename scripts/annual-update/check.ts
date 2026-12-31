/**
 * `npm run annual:check` — says whether the tax year is finished: one PASS/FAIL line per section, each unmet item
 * beneath it with its file:line, and a non-zero exit on any failure. annualConsistency.test.ts owns every
 * constants/registry/doc-figure assertion; this runs it and adds what a test cannot check. Read-only: it writes no
 * tracked file (Sources' dry run refreshes the gitignored out/proposal-<year>.json).
 *
 *   --year <YYYY>   target tax year (default: next year from September on, else this year)
 *   --offline       skip Sources, the only section that needs the network
 *   --root <dir>    run the tree sections (Vintage, sweep, Docs) against another tree
 */
import { spawnSync } from 'node:child_process'
import { existsSync, readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { parseYear, targetYear } from '../lib/targetYear.ts'
import { checkProposal, failed, failedCommandItems, formatSection, summaryLine, runTreeSections, type CheckItem, type SectionResult } from './checkSections.ts'

const repo = fileURLToPath(new URL('../../', import.meta.url)).replace(/\/$/, '')

function parseArgs(argv: string[]) {
  const opts = { year: targetYear(), offline: false, root: repo }
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i]
    if (a === '--year') opts.year = parseYear(argv[++i])
    else if (a === '--offline') opts.offline = true
    else if (a === '--root') opts.root = resolve(argv[++i] ?? '')
    else throw new Error(`unknown argument: ${a}`)
  }
  return opts
}

const opts = parseArgs(process.argv.slice(2))
const { year } = opts

function run(cmd: string, args: string[]): { ok: boolean; status: number | null; output: string } {
  const r = spawnSync(cmd, args, { cwd: repo, encoding: 'utf8', maxBuffer: 256 * 1024 * 1024 })
  return { ok: r.status === 0, status: r.status, output: `${r.stdout ?? ''}${r.stderr ?? ''}${r.error ? String(r.error) : ''}` }
}

function sources(): SectionResult {
  if (opts.offline) return { name: 'Sources', items: [], skipped: '--offline' }
  console.log(`  running update:annual --year ${year} (dry run)…`)
  const started = new Date().toISOString()
  const r = run(process.execPath, ['--import', './scripts/lib/register-ts.mjs', 'scripts/annual-update/index.ts', '--year', String(year)])
  const rel = `scripts/annual-update/out/proposal-${year}.json`
  const file = resolve(repo, rel)
  const text = existsSync(file) ? readFileSync(file, 'utf8') : null
  if (text === null || (JSON.parse(text) as { generatedAt: string }).generatedAt < started) {
    return { name: 'Sources', items: [{ message: `update:annual wrote no fresh ${rel}` }, ...failedCommandItems('update:annual', r.status, r.output, repo)] }
  }
  const proposal = checkProposal(text, rel)
  return r.ok ? proposal : { ...proposal, items: [...failedCommandItems('update:annual', r.status, r.output, repo), ...proposal.items] }
}

function commands(name: string, list: [label: string, cmd: string, args: string[]][], notes: string[] = []): SectionResult {
  const items: CheckItem[] = []
  for (const [label, cmd, args] of list) {
    console.log(`  running ${label}…`)
    const r = run(cmd, args)
    if (!r.ok) items.push(...failedCommandItems(label, r.status, r.output, repo))
  }
  return { name, items, notes }
}

function gates(): SectionResult {
  const list: [string, string, string[]][] = [
    ['npm run typecheck', 'npm', ['run', 'typecheck']],
    ['npm run lint', 'npm', ['run', 'lint']],
    ['npm test', 'npm', ['test']],
  ]
  const base = run('git', ['merge-base', 'HEAD', 'main'])
  const tauriChanged = !base.ok || !run('git', ['diff', '--quiet', base.output.trim(), '--', 'src-tauri']).ok
  if (tauriChanged) {
    list.push(
      ['cargo fmt --check', 'cargo', ['fmt', '--manifest-path', 'src-tauri/Cargo.toml', '--all', '--check']],
      ['cargo clippy', 'cargo', ['clippy', '--manifest-path', 'src-tauri/Cargo.toml', '--all-targets', '--', '-D', 'warnings']],
    )
  }
  return commands('Gates', list, [tauriChanged ? 'src-tauri/ differs from its merge-base with main: cargo checks included' : 'src-tauri/ unchanged since its merge-base with main: cargo checks skipped'])
}

console.log(`annual:check — tax year ${year}${opts.root === repo ? '' : ` (tree sections on ${opts.root})`}\n`)
const results: SectionResult[] = []
const report = (s: SectionResult): void => {
  results.push(s)
  for (const line of formatSection(s)) console.log(line)
}

report(sources())
report(commands('Consistency', [['annualConsistency.test.ts', 'npx', ['vitest', 'run', 'src/constants/annualConsistency.test.ts']]]))
for (const s of runTreeSections(opts.root, year)) report(s)
report(gates())

console.log(`\n${summaryLine(results, year)}`)
if (results.some(failed)) process.exitCode = 1
