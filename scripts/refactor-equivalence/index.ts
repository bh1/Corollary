// Refactor-equivalence harness: runs the same plans through the engine at a baseline commit (a temporary git worktree)
// and at the working tree, then diffs every projection-row field and the seeded Monte Carlo rate. An engine refactor or
// a default-off feature should show zero differences. Dev-time only; see docs/development.md → "Refactor-equivalence harness".
import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { randomPlan } from '../../src/calc/__fixtures__/randomPlan.ts'
import { SLOWEST_PLAN } from '../../src/calc/__fixtures__/slowestPlan.ts'
import { BASE } from '../../src/calc/__fixtures__/baseInputs.ts'
import { build, gridScenarios } from '../scenario-audit/scenarios.ts'
import { edgeScenarios } from '../scenario-audit/edges.ts'
import type { FireInputs } from '../../src/types/index.ts'

interface Args { base: string; plans: number; mc: number; mcFull: boolean; tol: number; show: number; out: string }

function parseArgs(argv: string[]): Args {
  const a: Args = { base: 'origin/main', plans: 300, mc: 1000, mcFull: false, tol: 0, show: 20, out: 'scripts/refactor-equivalence/out' }
  for (let i = 0; i < argv.length; i++) {
    const [k, v] = [argv[i], argv[i + 1]]
    if (k === '--mc-full') { a.mcFull = true; continue }
    if (k === '--base') a.base = v!
    else if (k === '--plans') a.plans = Number(v)
    else if (k === '--mc') a.mc = Number(v)
    else if (k === '--tol') a.tol = Number(v)
    else if (k === '--show') a.show = Number(v)
    else if (k === '--out') a.out = v!
    else if (k === '--help') { console.log('options: --base <ref> (origin/main) --plans <n> (300) --mc <paths, 0 = skip> (1000) --mc-full (also diff the whole calcMonteCarlo result: bands, guardrail path, cuts) --tol <abs> (0) --show <n> (20) --out <dir>'); process.exit(0) }
    else continue
    i++
  }
  return a
}

interface Engine {
  calcProjection: (I: FireInputs) => Record<string, unknown>[]
  calcMonteCarloRate: (I: FireInputs, n: number) => number | null
  calcMonteCarlo: (I: FireInputs, n: number) => Record<string, unknown> | null
}

interface Outcome { rows?: Record<string, unknown>[]; rate?: number | null; full?: Record<string, unknown> | null; error?: string }

function run(engine: Engine, I: FireInputs, mc: number, mcFull: boolean): Outcome {
  try {
    return {
      rows: engine.calcProjection(structuredClone(I)),
      rate: mc > 0 ? engine.calcMonteCarloRate(structuredClone(I), mc) : null,
      full: mc > 0 && mcFull ? engine.calcMonteCarlo(structuredClone(I), mc) : undefined,
    }
  } catch (e) {
    return { error: String((e as Error).message ?? e) }
  }
}

interface Diff { plan: string; where: string; base: unknown; head: unknown }

function same(a: unknown, b: unknown, tol: number): boolean {
  if (typeof a === 'number' && typeof b === 'number') return Object.is(a, b) || Math.abs(a - b) <= tol
  return JSON.stringify(a) === JSON.stringify(b)
}

function diffOutcomes(plan: string, b: Outcome, h: Outcome, tol: number): Diff[] {
  if (b.error || h.error) return b.error === h.error ? [] : [{ plan, where: 'error', base: b.error ?? null, head: h.error ?? null }]
  const out: Diff[] = []
  if (!same(b.rate, h.rate, tol)) out.push({ plan, where: 'mcRate', base: b.rate, head: h.rate })
  if (b.full !== undefined || h.full !== undefined) {
    const bf = b.full ?? {}, hf = h.full ?? {}
    for (const k of new Set([...Object.keys(bf), ...Object.keys(hf)])) {
      if (k === 'rows') continue
      if (JSON.stringify(bf[k]) !== JSON.stringify(hf[k])) out.push({ plan, where: `mc.${k}`, base: bf[k] ?? null, head: hf[k] ?? null })
    }
  }
  const br = b.rows ?? [], hr = h.rows ?? []
  if (br.length !== hr.length) out.push({ plan, where: 'rows.length', base: br.length, head: hr.length })
  for (let i = 0; i < Math.min(br.length, hr.length); i++) {
    const keys = new Set([...Object.keys(br[i]!), ...Object.keys(hr[i]!)])
    for (const k of keys) if (!same(br[i]![k], hr[i]![k], tol)) out.push({ plan, where: `row ${i} (p1age ${String(hr[i]!.p1age)}).${k}`, base: br[i]![k] ?? null, head: hr[i]![k] ?? null })
  }
  return out
}

function plans(n: number): [string, FireInputs][] {
  const list: [string, FireInputs][] = [['BASE', BASE], ['slowest', SLOWEST_PLAN]]
  for (let s = 1; s <= n; s++) list.push([`random-${s}`, randomPlan(s)])
  for (const def of [...gridScenarios(), ...edgeScenarios()]) list.push([`audit-${def.id}`, build(def)])
  // A JSON round trip gives both engines byte-identical plain inputs.
  return JSON.parse(JSON.stringify(list)) as [string, FireInputs][]
}

const git = (...a: string[]): string => execFileSync('git', a, { encoding: 'utf8' }).trim()

async function main(): Promise<void> {
  const args = parseArgs(process.argv.slice(2))
  const repo = git('rev-parse', '--show-toplevel')
  const baseSha = git('rev-parse', '--verify', `${args.base}^{commit}`)
  const headSha = git('rev-parse', 'HEAD')
  const dirty = git('status', '--porcelain', '--', 'src').length > 0
  const wt = mkdtempSync(join(tmpdir(), 'corollary-equiv-'))
  console.log(`baseline ${args.base} (${baseSha.slice(0, 7)}) vs working tree (HEAD ${headSha.slice(0, 7)}${dirty ? ' + uncommitted src changes' : ''})`)
  try {
    git('worktree', 'add', '--detach', '--quiet', wt, baseSha)
    symlinkSync(join(repo, 'node_modules'), join(wt, 'node_modules'), 'dir')
    const load = async (root: string): Promise<Engine> => await import(pathToFileURL(join(root, 'src/calc/engine.ts')).href) as Engine
    const baseEngine = await load(wt)
    const headEngine = await load(repo)
    const list = plans(args.plans)
    const diffs: Diff[] = []
    let differing = 0, errors = 0
    const t0 = performance.now()
    for (const [name, I] of list) {
      const b = run(baseEngine, I, args.mc, args.mcFull), h = run(headEngine, I, args.mc, args.mcFull)
      if (h.error) errors++
      const d = diffOutcomes(name, b, h, args.tol)
      if (d.length) { differing++; diffs.push(...d) }
    }
    const secs = ((performance.now() - t0) / 1000).toFixed(1)
    const outDir = resolve(repo, args.out)
    if (!existsSync(outDir)) mkdirSync(outDir, { recursive: true })
    const report = { base: baseSha, head: headSha, dirty, plans: list.length, mcPaths: args.mc, tol: args.tol, differingPlans: differing, headErrors: errors, diffs }
    const file = join(outDir, `equivalence-${baseSha.slice(0, 7)}-${headSha.slice(0, 7)}.json`)
    writeFileSync(file, JSON.stringify(report, null, 1))
    console.log(`${list.length} plans (${args.plans} random + audit scenarios + BASE + slowest), MC ${args.mc || 'off'}${args.mcFull ? ' (full result)' : ''}, tol ${args.tol}, ${secs}s`)
    console.log(`differing plans: ${differing}; field differences: ${diffs.length}; plans that threw on the working tree: ${errors}`)
    for (const d of diffs.slice(0, args.show)) console.log(`  ${d.plan} ${d.where}: ${JSON.stringify(d.base)} → ${JSON.stringify(d.head)}`)
    if (diffs.length > args.show) console.log(`  … ${diffs.length - args.show} more in the report`)
    console.log(`report: ${file}`)
    process.exitCode = diffs.length ? 1 : 0
  } finally {
    rmSync(join(wt, 'node_modules'), { force: true })
    git('worktree', 'remove', '--force', wt)
  }
}

await main()
