import { describe, it, expect } from 'vitest'

// Fonts are set once, as --font and --mono in packages/ui/src/styles/tokens.css. A literal family
// name elsewhere silently falls back when that font isn't loaded (DM Mono did), and canvas text
// ignores var(), so canvas code has to read the computed token instead.
const sources = import.meta.glob(
  ['./**/*.ts', './**/*.tsx', './**/*.css', '../packages/ui/src/**/*.css', '../packages/ui/src/**/*.tsx', '!./**/*.test.*', '!./**/__fixtures__/**'],
  { query: '?raw', import: 'default', eager: true },
) as Record<string, string>

const NAMED_FAMILY = /(?:font-family\s*:|fontFamily\s*:|\bfont\s*=)\s*[^;\n}]*?(?:['"`]?\b(?:IBM Plex|DM Mono|Geist|Menlo|Consolas|Courier|Helvetica|Arial|Inter|Roboto)\b)/i
const CANVAS_VAR = /\.font\s*=\s*[`'"][^`'"]*var\(/
const NOT_A_TOKEN = /var\(--font-mono\)/

describe('font tokens', () => {
  it('names no font family outside tokens.css and uses no undefined font token', () => {
    const hits: string[] = []
    for (const [file, text] of Object.entries(sources)) {
      if (file.endsWith('styles/tokens.css')) continue
      text.split('\n').forEach((line, i) => {
        if (NAMED_FAMILY.test(line) || CANVAS_VAR.test(line) || NOT_A_TOKEN.test(line)) hits.push(`${file}:${i + 1}  ${line.trim().slice(0, 100)}`)
      })
    }
    expect(hits).toEqual([])
  })
})
