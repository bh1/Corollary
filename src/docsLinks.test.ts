import { describe, it, expect } from 'vitest'

// No @types/node in this repo, so the docs are read through Vite's raw glob instead of fs.
const raw = import.meta.glob(['../README.md', '../CHANGELOG.md', '../THIRD_PARTY_NOTICES.md', '../SECURITY.md', '../.github/*.md', '../docs/**/*.md', '../packages/*/README.md'], {
  query: '?raw',
  import: 'default',
  eager: true,
}) as Record<string, string>

const files: Record<string, string> = Object.fromEntries(
  Object.entries(raw).map(([key, text]) => [key.replace(/^\.\.\//, ''), text]),
)

const MAX_PROSE_LINE = 1000

function slug(heading: string): string {
  return heading
    .trim()
    .toLowerCase()
    .replace(/!?\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/[`*_]/g, '')
    .replace(/[^\p{L}\p{N}\- ]/gu, '')
    .replace(/ /g, '-')
}

function anchorsOf(markdown: string): Set<string> {
  const seen = new Map<string, number>()
  const anchors = new Set<string>()
  let fenced = false
  for (const line of markdown.split('\n')) {
    if (line.startsWith('```')) fenced = !fenced
    const m = !fenced && /^#{1,6} (.*)/.exec(line)
    if (!m) continue
    const base = slug(m[1])
    const n = seen.get(base) ?? 0
    seen.set(base, n + 1)
    anchors.add(n === 0 ? base : `${base}-${n}`)
  }
  return anchors
}

// null when the link climbs above the repo root (a GitHub-relative link such as ../../releases/latest).
function resolve(from: string, rel: string): string | null {
  const parts = from.split('/').slice(0, -1)
  for (const seg of rel.split('/')) {
    if (seg === '' || seg === '.') continue
    if (seg === '..') {
      if (parts.length === 0) return null
      parts.pop()
    } else parts.push(seg)
  }
  return parts.join('/')
}

function textLines(markdown: string): { n: number; line: string }[] {
  const out: { n: number; line: string }[] = []
  let fenced = false
  markdown.split('\n').forEach((line, i) => {
    if (line.startsWith('```')) fenced = !fenced
    else if (!fenced) out.push({ n: i + 1, line })
  })
  return out
}

describe('markdown links in README, CHANGELOG and docs', () => {
  it('reads the files', () => {
    expect(files['README.md']).toBeDefined()
    expect(files['docs/features.md']).toBeDefined()
    expect(Object.keys(files).filter(f => f.startsWith('docs/guide/')).length).toBeGreaterThanOrEqual(4)
  })

  it('every relative .md link and #anchor resolves', () => {
    const anchors = new Map(Object.entries(files).map(([f, text]) => [f, anchorsOf(text)]))
    const errors: string[] = []
    for (const [file, text] of Object.entries(files)) {
      for (const { n, line } of textLines(text)) {
        for (const m of line.matchAll(/\]\(([^)\s]+)\)/g)) {
          const href = m[1]
          if (/^[a-z]+:/i.test(href)) continue
          const [path, hash] = href.split('#')
          const target = path ? resolve(file, path) : file
          if (target === null || (path && !target.endsWith('.md'))) continue
          if (!(target in files)) errors.push(`${file}:${n}: no such file ${href}`)
          else if (hash && !anchors.get(target)!.has(hash)) errors.push(`${file}:${n}: no heading for ${href}`)
        }
      }
    }
    expect(errors).toEqual([])
  })
})

describe('README and docs stay scannable', () => {
  it(`no prose line is longer than ${MAX_PROSE_LINE} characters (split it into bullets or a table)`, () => {
    const errors: string[] = []
    for (const [file, text] of Object.entries(files)) {
      if (file === 'CHANGELOG.md') continue
      for (const { n, line } of textLines(text)) {
        if (!line.startsWith('|') && line.length > MAX_PROSE_LINE) errors.push(`${file}:${n}: ${line.length} chars`)
      }
    }
    expect(errors).toEqual([])
  })
})
