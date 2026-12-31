import { describe, it, expect } from 'vitest'

// Shipped copy builds every Inputs path with inputsPath(), so a section rename can't leave a
// stale one. sections.ts is the one file allowed to spell the arrow out, since it builds them.
const sources = import.meta.glob(['../../**/*.ts', '../../**/*.tsx', '!../../**/*.test.*', '!../../**/*.d.ts', '!../../**/__fixtures__/**'], {
  query: '?raw',
  import: 'default',
  eager: true,
}) as Record<string, string>

const LITERAL_PATH = /\bInputs → [A-Za-z]/

function literalPathHits(file: string, text: string): string[] {
  const hits: string[] = []
  let inBlock = false
  text.split('\n').forEach((line, i) => {
    let code = ''
    let rest = line
    while (rest.length > 0) {
      if (inBlock) {
        const close = rest.indexOf('*/')
        if (close === -1) { rest = ''; break }
        inBlock = false
        rest = rest.slice(close + 2)
      } else {
        const open = rest.indexOf('/*')
        if (open === -1) { code += rest; break }
        code += rest.slice(0, open)
        inBlock = true
        rest = rest.slice(open + 2)
      }
    }
    if (code.trim().startsWith('//')) return
    if (LITERAL_PATH.test(code)) hits.push(`${file}:${i + 1}: ${line.trim()}`)
  })
  return hits
}

describe('Inputs copy paths', () => {
  it('scans the shipped sources', () => {
    expect(sources['../inputFields.ts']).toBeDefined()
    expect(sources['../../utils/planWarnings.ts']).toBeDefined()
    expect(sources['../../App.tsx']).toBeDefined()
    expect(Object.keys(sources).some(f => f.endsWith('.test.ts'))).toBe(false)
  })

  it('has no literal "Inputs → …" path outside sections.ts', () => {
    const hits = Object.entries(sources)
      .filter(([file]) => file !== './sections.ts')
      .flatMap(([file, text]) => literalPathHits(file, text))
    expect(hits).toEqual([])
  })

  it('catches a literal path and ignores comments, button arrows and FireInputs', () => {
    expect(literalPathHits('x.ts', "tip: 'see Inputs → Household'")).toHaveLength(1)
    expect(literalPathHits('x.tsx', 'Edit in <strong>Inputs → Life Events &amp; Debt</strong>.')).toHaveLength(1)
    expect(literalPathHits('x.ts', '// Inputs → Household')).toEqual([])
    expect(literalPathHits('x.ts', '/*\n Inputs → Household\n*/')).toEqual([])
    expect(literalPathHits('x.ts', "label: 'Open Inputs →'")).toEqual([])
    expect(literalPathHits('x.ts', '// (FireInputs → AccountBalances)\nconst a = 1 // FireInputs → b')).toEqual([])
    expect(literalPathHits('x.ts', "msg: `in ${inputsPath('home')}`")).toEqual([])
  })
})
