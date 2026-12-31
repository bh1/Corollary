/**
 * `npm run licenses` — rewrites the generated half of THIRD_PARTY_NOTICES.md from the dependency
 * trees that ship in the installers: the npm runtime closure of package.json `dependencies`, and the
 * normal-dependency closure of src-tauri for macOS and Windows (`cargo metadata`, offline, so the
 * crates must already be in the local cargo registry — run a build or `cargo fetch` first).
 * Everything above the GENERATED marker is hand-written and kept. `--check` regenerates in memory and
 * exits 1 when the file is out of date, without writing.
 *
 * Where a package offers a choice of licenses (`MIT OR Apache-2.0`) the cheapest allowed one is
 * elected (ELECTION_COST); a license outside that table fails the run so a new one is a decision,
 * not an accident.
 */
import { execFileSync } from 'node:child_process'
import { readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { noticesFingerprint } from '../src/utils/noticesFingerprint.ts'

const ROOT = new URL('..', import.meta.url).pathname
const OUT = join(ROOT, 'THIRD_PARTY_NOTICES.md')
const MARKER = '<!-- GENERATED:BEGIN — edit above this line only; `npm run licenses` rewrites everything below -->'
const TARGETS = ['aarch64-apple-darwin', 'x86_64-pc-windows-msvc']

const ELECTION_COST: Record<string, number> = {
  MIT: 0,
  '0BSD': 0.5,
  ISC: 1,
  'BSD-2-Clause': 1,
  'BSD-3-Clause': 2,
  Zlib: 2,
  'Unicode-3.0': 2,
  'OFL-1.1': 2,
  'Apache-2.0': 3,
  'BSL-1.0': 3,
  'CC0-1.0': 4,
  Unlicense: 5,
  'MPL-2.0': 6
}

interface Pkg {
  ecosystem: 'npm' | 'cargo'
  name: string
  version: string
  license: string
  dir: string
  authors: string[]
}

function evalSpdx(expr: string, who: string, shipped: Set<string>): string[] {
  const tokens = expr.replace(/\//g, ' OR ').replace(/([()])/g, ' $1 ').split(/\s+/).filter(Boolean)
  let pos = 0
  const missingPenalty = (id: string) => (shipped.has(id) ? 0 : CANONICAL_IDS.has(id) ? 1 : 10)
  const cost = (ids: string[]) => ids.reduce((sum, id) => sum + (ELECTION_COST[id] ?? Infinity) + missingPenalty(id), 0)
  function atom(): string[] {
    if (tokens[pos] === '(') {
      pos++
      const inner = or()
      pos++
      return inner
    }
    let id = tokens[pos++].replace(/\+$/, '')
    if (tokens[pos] === 'WITH') {
      pos++
      id = `${id} WITH ${tokens[pos++]}`
    }
    return [id.split(' WITH ')[0]]
  }
  function and(): string[] {
    let ids = atom()
    while (tokens[pos] === 'AND') {
      pos++
      ids = [...new Set([...ids, ...atom()])]
    }
    return ids
  }
  function or(): string[] {
    let best = and()
    while (tokens[pos] === 'OR') {
      pos++
      const next = and()
      if (cost(next) < cost(best)) best = next
    }
    return best
  }
  const ids = or()
  if (cost(ids) === Infinity) throw new Error(`${who}: license "${expr}" has no allowed option (see ELECTION_COST)`)
  return ids.sort()
}

function classify(text: string): string[] {
  const ids: string[] = []
  if (/Apache License/i.test(text) && /Version 2\.0/.test(text)) ids.push('Apache-2.0')
  if (/Mozilla Public License/i.test(text)) ids.push('MPL-2.0')
  if (/Creative Commons Legal Code/i.test(text) && /CC0 1\.0 Universal/i.test(text)) ids.push('CC0-1.0')
  if (/free and unencumbered software released into the public domain/i.test(text)) ids.push('Unlicense')
  if (/SIL OPEN FONT LICENSE/i.test(text)) ids.push('OFL-1.1')
  if (/UNICODE LICENSE V3/i.test(text)) ids.push('Unicode-3.0')
  else if (/Boost Software License/i.test(text)) ids.push('BSL-1.0')
  else if (/Permission is hereby granted, free of charge/i.test(text)) ids.push('MIT')
  // ISC's grant is matched on the text with line breaks and `//` comment prefixes collapsed: ring,
  // rustls-webpki and untrusted wrap the sentence, and untrusted ships it as a Rust comment.
  const flat = text.replace(/^[ \t]*\/\/ ?/gm, '').replace(/\s+/g, ' ')
  if (/Permission to use, copy, modify, and\/or distribute this software for any purpose with or without fee/i.test(flat)) ids.push('ISC')
  if (/Redistribution and use in source and binary forms/i.test(text)) ids.push(/Neither the name/i.test(text) ? 'BSD-3-Clause' : 'BSD-2-Clause')
  if (/provided 'as-is'/i.test(text) && /must not be misrepresented/i.test(text)) ids.push('Zlib')
  return ids
}

const normalize = (text: string) => text.replace(/\r\n?/g, '\n').replace(/[ \t]+$/gm, '').trim()
const CANONICAL_IDS = new Set(['Apache-2.0', 'MPL-2.0', 'Unlicense'])

function readLicenseFiles(dir: string): { file: string; text: string; ids: string[] }[] {
  const files: { file: string; text: string; ids: string[] }[] = []
  for (const entry of readdirSync(dir).sort()) {
    if (!/^(licen[cs]e|copying|unlicense|copyright)/i.test(entry)) continue
    const full = join(dir, entry)
    if (!statSync(full).isFile()) continue
    const text = normalize(readFileSync(full, 'utf8'))
    if (text) files.push({ file: entry, text, ids: classify(text) })
  }
  return files
}

function readNoticeFiles(dir: string): string[] {
  return readdirSync(dir)
    .filter((entry) => /^notice(\.|$)/i.test(entry) && statSync(join(dir, entry)).isFile())
    .map((entry) => normalize(readFileSync(join(dir, entry), 'utf8')))
    .filter(Boolean)
}

function npmPackages(): Pkg[] {
  const lock = JSON.parse(readFileSync(join(ROOT, 'package-lock.json'), 'utf8')) as {
    packages: Record<string, { version?: string; license?: string; dependencies?: Record<string, string>; optionalDependencies?: Record<string, string>; peerDependencies?: Record<string, string> }>
  }
  const rootDeps = (JSON.parse(readFileSync(join(ROOT, 'package.json'), 'utf8')) as { dependencies: Record<string, string> }).dependencies
  const resolve = (from: string, dep: string): string | null => {
    let base = from
    for (;;) {
      const candidate = `${base ? `${base}/` : ''}node_modules/${dep}`
      if (lock.packages[candidate]) return candidate
      if (!base) return null
      const cut = base.lastIndexOf('/node_modules/')
      base = cut === -1 ? '' : base.slice(0, cut)
    }
  }
  const seen = new Set<string>()
  const queue = Object.keys(rootDeps).map((dep) => resolve('', dep) ?? (() => { throw new Error(`npm: ${dep} not in lockfile`) })())
  while (queue.length) {
    const path = queue.pop() as string
    if (seen.has(path)) continue
    seen.add(path)
    const entry = lock.packages[path]
    for (const dep of Object.keys({ ...entry.dependencies, ...entry.optionalDependencies, ...entry.peerDependencies })) {
      const found = resolve(path, dep)
      if (found) queue.push(found)
    }
  }
  return [...seen].map((path) => {
    const dir = join(ROOT, path)
    const manifest = JSON.parse(readFileSync(join(dir, 'package.json'), 'utf8')) as { name: string; version: string; license?: string }
    const license = lock.packages[path].license ?? manifest.license
    if (!license) throw new Error(`npm: ${manifest.name} has no license field`)
    return { ecosystem: 'npm' as const, name: manifest.name, version: manifest.version, license, dir, authors: [] }
  })
}

interface CargoMeta {
  packages: { id: string; name: string; version: string; source: string | null; license: string | null; manifest_path: string; authors: string[] }[]
  resolve: { root: string; nodes: { id: string; deps: { pkg: string; dep_kinds: { kind: string | null }[] }[] }[] }
}

function cargoPackages(): Pkg[] {
  const found = new Map<string, Pkg>()
  for (const target of TARGETS) {
    const meta = JSON.parse(
      execFileSync('cargo', ['metadata', '--manifest-path', join(ROOT, 'src-tauri/Cargo.toml'), '--format-version', '1', '--locked', '--offline', '--filter-platform', target], { maxBuffer: 1 << 28, encoding: 'utf8' })
    ) as CargoMeta
    const nodes = new Map(meta.resolve.nodes.map((node) => [node.id, node]))
    const byId = new Map(meta.packages.map((pkg) => [pkg.id, pkg]))
    const seen = new Set<string>()
    const queue = [meta.resolve.root]
    while (queue.length) {
      const id = queue.pop() as string
      if (seen.has(id)) continue
      seen.add(id)
      for (const dep of nodes.get(id)?.deps ?? []) {
        if (dep.dep_kinds.some((kind) => kind.kind === null)) queue.push(dep.pkg)
      }
    }
    for (const id of seen) {
      const pkg = byId.get(id) as CargoMeta['packages'][number]
      if (!pkg.source) continue
      if (!pkg.license) throw new Error(`cargo: ${pkg.name} ${pkg.version} has no license expression`)
      found.set(`${pkg.name}@${pkg.version}`, { ecosystem: 'cargo', name: pkg.name, version: pkg.version, license: pkg.license, dir: dirname(pkg.manifest_path), authors: pkg.authors })
    }
  }
  return [...found.values()]
}

const REPO_URL = {
  npm: (p: Pkg) => `https://www.npmjs.com/package/${p.name}/v/${p.version}`,
  cargo: (p: Pkg) => `https://crates.io/crates/${p.name}/${p.version}`
}

const RECONSTRUCTED = 'Note: this package ships no license file. This is the standard text of its declared license, with the copyright holder taken from the package manifest.'

function synthesize(id: string, pkg: Pkg): string | null {
  const holder = pkg.authors.map((author) => author.replace(/\s*<[^>]*>/, '')).join(', ') || `the ${pkg.name} authors`
  if (id === 'MIT') {
    return `${RECONSTRUCTED}\n\nMIT License\n\nCopyright (c) ${holder}\n\nPermission is hereby granted, free of charge, to any person obtaining a copy of this software and associated documentation files (the "Software"), to deal in the Software without restriction, including without limitation the rights to use, copy, modify, merge, publish, distribute, sublicense, and/or sell copies of the Software, and to permit persons to whom the Software is furnished to do so, subject to the following conditions:\n\nThe above copyright notice and this permission notice shall be included in all copies or substantial portions of the Software.\n\nTHE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY, FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM, OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE SOFTWARE.`
  }
  if (id === 'BSD-3-Clause') {
    return `${RECONSTRUCTED}\n\nBSD 3-Clause License\n\nCopyright (c) ${holder}\nAll rights reserved.\n\nRedistribution and use in source and binary forms, with or without modification, are permitted provided that the following conditions are met:\n\n1. Redistributions of source code must retain the above copyright notice, this list of conditions and the following disclaimer.\n\n2. Redistributions in binary form must reproduce the above copyright notice, this list of conditions and the following disclaimer in the documentation and/or other materials provided with the distribution.\n\n3. Neither the name of the copyright holder nor the names of its contributors may be used to endorse or promote products derived from this software without specific prior written permission.\n\nTHIS SOFTWARE IS PROVIDED BY THE COPYRIGHT HOLDERS AND CONTRIBUTORS "AS IS" AND ANY EXPRESS OR IMPLIED WARRANTIES, INCLUDING, BUT NOT LIMITED TO, THE IMPLIED WARRANTIES OF MERCHANTABILITY AND FITNESS FOR A PARTICULAR PURPOSE ARE DISCLAIMED. IN NO EVENT SHALL THE COPYRIGHT HOLDER OR CONTRIBUTORS BE LIABLE FOR ANY DIRECT, INDIRECT, INCIDENTAL, SPECIAL, EXEMPLARY, OR CONSEQUENTIAL DAMAGES (INCLUDING, BUT NOT LIMITED TO, PROCUREMENT OF SUBSTITUTE GOODS OR SERVICES; LOSS OF USE, DATA, OR PROFITS; OR BUSINESS INTERRUPTION) HOWEVER CAUSED AND ON ANY THEORY OF LIABILITY, WHETHER IN CONTRACT, STRICT LIABILITY, OR TORT (INCLUDING NEGLIGENCE OR OTHERWISE) ARISING IN ANY WAY OUT OF THE USE OF THIS SOFTWARE, EVEN IF ADVISED OF THE POSSIBILITY OF SUCH DAMAGE.`
  }
  return null
}

function build(): { body: string; notes: string[] } {
  const pkgs = [...npmPackages(), ...cargoPackages()].sort((a, b) => a.ecosystem.localeCompare(b.ecosystem) || a.name.localeCompare(b.name) || a.version.localeCompare(b.version))
  const notes: string[] = []
  const problems: string[] = []
  const canonical = new Map<string, string>()
  const sections = new Map<string, { ids: string[]; text: string; pkgs: Pkg[] }>()
  const notices: { pkg: Pkg; text: string }[] = []

  const allFiles = new Map(pkgs.map((pkg) => [pkg, readLicenseFiles(pkg.dir)]))
  for (const files of allFiles.values()) {
    for (const file of files) {
      for (const id of file.ids) if (CANONICAL_IDS.has(id) && file.ids.length === 1 && !canonical.has(id)) canonical.set(id, file.text)
    }
  }

  for (const pkg of pkgs) {
    const who = `${pkg.name}@${pkg.version}`
    const files = allFiles.get(pkg) ?? []
    const picked = new Set<string>()
    const shipped = new Set(files.flatMap((f) => f.ids))
    const elected = evalSpdx(pkg.license, who, shipped)
    for (const id of elected) {
      const exact = files.find((f) => f.ids.length === 1 && f.ids[0] === id) ?? files.find((f) => f.ids.includes(id))
      let text = exact?.text
      if (!text) {
        text = CANONICAL_IDS.has(id) ? canonical.get(id) : (synthesize(id, pkg) ?? undefined)
        if (!text) {
          problems.push(`${who} (${pkg.license}): no ${id} text found in ${pkg.dir} — files: ${files.map((f) => `${f.file}[${f.ids.join(',') || '?'}]`).join(' ') || 'none'}`)
          continue
        }
        notes.push(`${who}: no ${id} file in the package; ${CANONICAL_IDS.has(id) ? 'used the standard text' : 'synthesized from its authors field'}`)
      }
      if (CANONICAL_IDS.has(id)) text = canonical.get(id) ?? text
      if (picked.has(text)) continue
      picked.add(text)
      if (text.includes('```')) throw new Error(`${who}: license text contains a code fence`)
      const section = sections.get(text) ?? { ids: [], text, pkgs: [] }
      if (!section.ids.includes(id)) section.ids.push(id)
      section.pkgs.push(pkg)
      sections.set(text, section)
    }
    if (elected.includes('Apache-2.0')) for (const text of readNoticeFiles(pkg.dir)) notices.push({ pkg, text })
  }

  if (problems.length) throw new Error(`${problems.length} packages need attention:\n${problems.join('\n')}`)
  const ordered = [...sections.values()].sort((a, b) => a.ids.join().localeCompare(b.ids.join()) || b.pkgs.length - a.pkgs.length || a.text.localeCompare(b.text))
  const lines: string[] = [
    `<!-- notices-fingerprint: ${noticesFingerprint(readFileSync(join(ROOT, 'package-lock.json'), 'utf8'), readFileSync(join(ROOT, 'src-tauri/Cargo.lock'), 'utf8'))} -->`,
    '',
    `## Packages and their license texts`,
    '',
    `${pkgs.length} packages (${pkgs.filter((p) => p.ecosystem === 'npm').length} npm, ${pkgs.filter((p) => p.ecosystem === 'cargo').length} Rust crates), grouped by license text. Where a package offers a choice of licenses, the permissive option listed first in the heading was used.`,
    ''
  ]
  ordered.forEach((section, i) => {
    lines.push(`### ${i + 1}. ${section.ids.join(' + ')} (${section.pkgs.length} ${section.pkgs.length === 1 ? 'package' : 'packages'})`, '')
    for (const pkg of section.pkgs) lines.push(`- ${pkg.name} ${pkg.version} — ${REPO_URL[pkg.ecosystem](pkg)}`)
    lines.push('', '```text', section.text, '```', '')
  })
  if (notices.length) {
    lines.push('## NOTICE files from Apache-2.0 packages', '')
    for (const { pkg, text } of notices) lines.push(`### ${pkg.name} ${pkg.version}`, '', '```text', text, '```', '')
  }
  return { body: lines.join('\n'), notes }
}

const existing = readFileSync(OUT, 'utf8')
const cut = existing.indexOf(MARKER)
if (cut === -1) throw new Error(`THIRD_PARTY_NOTICES.md has no marker line:\n${MARKER}`)
const { body, notes } = build()
const next = `${existing.slice(0, cut)}${MARKER}\n\n${body}`.replace(/\n+$/, '\n')

if (process.argv.includes('--check')) {
  if (next !== existing) {
    console.error('THIRD_PARTY_NOTICES.md is out of date — run `npm run licenses`.')
    process.exit(1)
  }
  console.log('THIRD_PARTY_NOTICES.md is up to date.')
} else {
  writeFileSync(OUT, next)
  for (const note of notes) console.log(`note: ${note}`)
  console.log(`Wrote ${OUT} (${(next.length / 1024).toFixed(0)} KB)`)
}
