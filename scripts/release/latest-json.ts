// Writes latest.json for a release from the signed update files. Usage:
//   node --import ./scripts/lib/register-ts.mjs scripts/release/latest-json.ts --version 0.9.17 \
//     --mac <dir>/Corollary.app.tar.gz --win <dir>/Corollary_0.9.17_x64-setup.exe [--notes notes.md] [--base-url URL] [--out latest.json]
// Each update file needs its `.sig` beside it (Tauri writes one when TAURI_SIGNING_PRIVATE_KEY is set).
import { readFileSync, writeFileSync, existsSync } from 'node:fs'
import { basename } from 'node:path'
import { buildLatestJson } from './latestJson.ts'

const args = process.argv.slice(2)
const opt = (name: string): string | undefined => {
  const i = args.indexOf(`--${name}`)
  return i >= 0 ? args[i + 1] : undefined
}

const version = opt('version') ?? ''
const signatures: Record<string, string> = {}
const files: Record<string, string> = {}
for (const [flag, key] of [['mac', 'darwin-aarch64'], ['win', 'windows-x86_64']] as const) {
  const path = opt(flag)
  if (!path) continue
  if (!existsSync(`${path}.sig`)) throw new Error(`${path}.sig not found: build with TAURI_SIGNING_PRIVATE_KEY set`)
  signatures[key] = readFileSync(`${path}.sig`, 'utf8')
  files[key] = basename(path)
}
const notesFile = opt('notes')
const latest = buildLatestJson({
  version,
  notes: notesFile ? readFileSync(notesFile, 'utf8') : '',
  pubDate: new Date(),
  signatures,
  files,
  baseUrl: opt('base-url'),
})
const out = opt('out') ?? 'latest.json'
writeFileSync(out, JSON.stringify(latest, null, 2) + '\n')
console.log(`wrote ${out}: ${Object.keys(latest.platforms).join(', ')}`)
