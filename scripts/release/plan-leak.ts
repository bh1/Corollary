// Fails when tracked source contains figures from the plan saved on this machine. Usage:
//   npm run check:plan-leak [-- <git ref or tree>]   (default: the files in the working tree)
// Prints field names and file:line only. Nothing is copied, sent or written.
import { execFileSync } from 'node:child_process'
import { existsSync, readFileSync, readdirSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { AVERAGE_COUPLE_PRESET, DEF, LEGALLY_SOURCED_DEFAULT_KEYS } from '../../src/state/defaults'
import { BASE } from '../../src/calc/__fixtures__/baseInputs'
import { findPlanLeaks, findTextLeaks, personalNumbers } from './planLeak.ts'

const ref = process.argv[2]
const appData = process.platform === 'win32' ? join(process.env.APPDATA ?? '', 'com.corollary.app') : join(homedir(), 'Library/Application Support/com.corollary.app')
const git = (...args: string[]): string => execFileSync('git', args, { encoding: 'utf8', maxBuffer: 1 << 28 })

type Plan = Record<string, unknown>
const publicPlans = [DEF, BASE, AVERAGE_COUPLE_PRESET] as unknown as Plan[]

function savedPlans(): Plan[] {
  if (!existsSync(appData)) return []
  const plans: Plan[] = []
  for (const name of readdirSync(appData).filter((n) => /^(active|scenarios).*\.json$/.test(n))) {
    try {
      const data: unknown = JSON.parse(readFileSync(join(appData, name), 'utf8'))
      const collect = (v: unknown): void => {
        if (Array.isArray(v)) v.forEach(collect)
        else if (v && typeof v === 'object') {
          if ('p1RetireAge' in v) plans.push(v as Plan)
          else Object.values(v).forEach(collect)
        }
      }
      collect(data)
    } catch {
      console.warn(`Skipped ${name}: not readable as JSON.`)
    }
  }
  return plans
}

// The bundled example with an age or two changed is not anybody's plan.
const MIN_PERSONAL_NUMBERS = 8
const plans = savedPlans().map((plan) => ({ plan, personal: personalNumbers(plan, publicPlans, LEGALLY_SOURCED_DEFAULT_KEYS) }))
  .filter(({ personal }) => Object.keys(personal).length >= MIN_PERSONAL_NUMBERS)
if (plans.length === 0) {
  console.error('No saved plan found on this machine, so there is nothing to compare. Run this on the machine that holds your plan.')
  process.exit(2)
}

const files = (ref ? git('ls-tree', '-r', '--name-only', ref) : git('ls-files')).split('\n')
  .filter((f) => /\.(tsx?|mjs|js|json|md|csv|py|html|css|rs|toml|yml)$/.test(f) && !/package-lock\.json$|THIRD_PARTY/.test(f))
const found = new Set<string>()
for (const file of files) {
  if (!ref && !existsSync(file)) continue
  const text = ref ? git('show', `${ref}:${file}`) : readFileSync(file, 'utf8')
  for (const { plan, personal } of plans) {
    for (const leak of findPlanLeaks(text, personal)) found.add(`${file}:${leak.line}  ${leak.fields.join(', ')}`)
    for (const leak of findTextLeaks(text, plan, publicPlans)) found.add(`${file}:${leak.line}  ${leak.field}`)
  }
}
if (found.size > 0) {
  console.error(`Figures from your saved plan appear in ${found.size} place(s). Replace them with invented ones:\n${[...found].map((f) => `  ${f}`).join('\n')}`)
  process.exit(1)
}
console.log(`No figures from your saved plan in ${files.length} files${ref ? ` at ${ref}` : ''}.`)
