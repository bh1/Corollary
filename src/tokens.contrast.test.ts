import { describe, it, expect } from 'vitest'

const css = Object.values(import.meta.glob('../packages/ui/src/styles/tokens.css', { query: '?raw', import: 'default', eager: true }))[0] as string

const ROOT = ":root,\nhtml[data-theme='dark']"

/** The theme's tokens as plain colours. The light block restates only what differs, and a token may point at another one. */
function themeTokens(selector: string): Record<string, string> {
  const read = (sel: string): Record<string, string> => {
    const start = css.indexOf(sel)
    const body = css.slice(css.indexOf('{', start) + 1, css.indexOf('}', start))
    return Object.fromEntries([...body.matchAll(/--([\w-]+):\s*(#[0-9a-fA-F]{6}|var\(--[\w-]+\))\s*;/g)].map(m => [m[1], m[2]]))
  }
  const raw = { ...read(ROOT), ...read(selector) }
  const resolve = (v: string): string => { const ref = /^var\(--([\w-]+)\)$/.exec(v); return ref ? resolve(raw[ref[1]] ?? '') : v }
  return Object.fromEntries(Object.entries(raw).map(([k, v]) => [k, resolve(v)]))
}

const channel = (c: number): number => { const s = c / 255; return s <= 0.04045 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4 }
const luminance = (hex: string): number => {
  const [r, g, b] = [1, 3, 5].map(i => channel(parseInt(hex.slice(i, i + 2), 16)))
  return 0.2126 * r + 0.7152 * g + 0.0722 * b
}
const contrast = (a: string, b: string): number => {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x)
  return (hi + 0.05) / (lo + 0.05)
}

// Text-coloured tokens, and every surface text sits on: the page and card backgrounds plus the tinted
// status and accent backgrounds (a green figure in a highlighted row, an amber badge on its own tint).
const TEXT = ['text', 'text2', 'text3', 'accent', 'accent2', 'green', 'amber', 'red', 'blue', 'purple', 'plan-a', 'plan-b', 'plan-c', 'hist',
  'person-1', 'person-2', 'acct-home', 'milestone-now', 'milestone-reached', 'milestone-retire', 'milestone-ss', 'milestone-rmd']
const SURFACES = ['bg', 'bg2', 'bg3', 'bg4', 'accent-bg', 'amber-bg', 'green-bg', 'red-bg', 'hist-bg', 'person-1-bg', 'person-2-bg']

describe.each([
  ['dark', ROOT],
  ['light', "html[data-theme='light']"],
])('%s theme tokens', (_name, selector) => {
  const t = themeTokens(selector)

  it('parses every token it checks', () => {
    for (const k of [...TEXT, ...SURFACES]) expect(t[k], k).toMatch(/^#[0-9a-f]{6}$/i)
  })

  it('keeps text at WCAG AA (4.5:1) on every surface', () => {
    const failures = TEXT.flatMap(fg => SURFACES.map(bg => ({ fg, bg, ratio: contrast(t[fg], t[bg]) })))
      .filter(p => p.ratio < 4.5)
      .map(p => `--${p.fg} on --${p.bg}: ${p.ratio.toFixed(2)}`)
    expect(failures).toEqual([])
  })

  it('keeps every account, person and milestone colour resolvable, and accounts of one person apart', () => {
    const accounts = ['pretax', 'roth', 'taxable', 'hsa', 'cash']
    for (const who of ['p1', 'p2']) expect(new Set(accounts.map(a => t[`acct-${who}-${a}`])).size, who).toBe(accounts.length)
    for (const k of Object.keys(t).filter(k => /^(acct|person|milestone)-/.test(k))) expect(t[k], k).toMatch(/^#[0-9a-f]{6}$/i)
    expect(t['person-1']).not.toBe(t['person-2'])
  })

  it('keeps the focus ring (the accent outline) at 3:1 on every surface a control sits on', () => {
    for (const bg of ['bg', 'bg2', 'bg3', 'bg4']) expect(contrast(t.accent, t[bg]), bg).toBeGreaterThanOrEqual(3)
  })
})
