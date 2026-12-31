import { describe, it, expect } from 'vitest'
import { INPUT_GROUPS } from './sections'

// No @types/node in this repo, so the docs are read through Vite's raw glob instead of fs.
const docs = import.meta.glob(['../../../README.md', '../../../docs/**/*.md'], {
  query: '?raw',
  import: 'default',
  eager: true,
}) as Record<string, string>

const ARROW = ' → '
const ANCHOR = /\bInputs → /g

function plainText(line: string): string {
  return line
    .replace(/!?\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/[*`]|__/g, '')
}

function longestPrefix(text: string, labels: string[]): string | undefined {
  return labels.filter(l => text.startsWith(l)).sort((a, b) => b.length - a.length)[0]
}

// Never splits on the arrow: field names such as "Trad → Roth conversion amount" contain it.
function pathErrors(file: string, markdown: string): string[] {
  const errors: string[] = []
  markdown.split('\n').forEach((raw, i) => {
    const line = plainText(raw)
    for (const m of line.matchAll(ANCHOR)) {
      const where = `${file}:${i + 1}`
      const rest = line.slice(m.index + m[0].length)
      const groupLabel = longestPrefix(rest, INPUT_GROUPS.map(g => g.label))
      if (!groupLabel) {
        errors.push(`${where}: "Inputs → ${rest.slice(0, 40)}" does not start with a group label`)
        continue
      }
      const after = rest.slice(groupLabel.length)
      if (!after.startsWith(ARROW)) continue
      const group = INPUT_GROUPS.find(g => g.label === groupLabel)!
      const sectionText = after.slice(ARROW.length)
      if (!longestPrefix(sectionText, group.sections.map(s => s.label))) {
        errors.push(`${where}: "${sectionText.slice(0, 40)}" is not a section of "${groupLabel}"`)
      }
    }
  })
  return errors
}

describe('Inputs paths in README and docs', () => {
  it('reads README.md and every docs/*.md', () => {
    expect(docs['../../../README.md']).toBeDefined()
    expect(docs['../../../docs/features.md']).toBeDefined()
    expect(Object.keys(docs).filter(f => f.startsWith('../../../docs/')).length).toBeGreaterThanOrEqual(3)
  })

  it('names a real group, and a real section of it, after every "Inputs →"', () => {
    const errors = Object.entries(docs).flatMap(([file, text]) => pathErrors(file.replace('../../../', ''), text))
    expect(errors).toEqual([])
  })

  it('checks paths that the docs actually contain', () => {
    const count = Object.values(docs).reduce((n, text) => n + [...plainText(text).matchAll(ANCHOR)].length, 0)
    expect(count).toBeGreaterThan(10)
  })

  it('catches broken paths and accepts valid ones', () => {
    expect(pathErrors('x.md', 'Bridge income fields in Inputs → Settings')).toHaveLength(1)
    expect(pathErrors('x.md', 'set in Inputs → Household → Investment Assumptions')).toHaveLength(1)
    expect(pathErrors('x.md', 'in Inputs → Income → Balances')).toHaveLength(1)
    expect(pathErrors('x.md', 'Ends a sentence with Inputs → ')).toHaveLength(1)
    expect(pathErrors('x.md', 'in [Inputs](#inputs) → Real Estate sub-tab')).toHaveLength(1)

    expect(pathErrors('x.md', 'in **Inputs → Strategies → Bridge income** (Advanced mode)')).toEqual([])
    expect(pathErrors('x.md', 'in [Inputs](#inputs) → Home & debts → Home.')).toEqual([])
    expect(pathErrors('x.md', 'Inputs → Life events — label, amount, age')).toEqual([])
    expect(pathErrors('x.md', 'Inputs → Saving → IRAs (*Trad → Roth conversion amount*)')).toEqual([])
    expect(pathErrors('x.md', 'the FireInputs → AccountBalances hydration')).toEqual([])
  })
})
