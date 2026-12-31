// @vitest-environment jsdom
import { describe, expect, it } from 'vitest'

const css = Object.values(import.meta.glob('./style.css', { query: '?raw', import: 'default', eager: true }) as Record<string, string>)[0]!

/** The .kpis rules in force, in order: the ones outside a media query, then the block for the window's width. */
function rulesFor(media: string): [string, number][] {
  const start = css.indexOf('.kpis {')
  const base = css.slice(start, css.indexOf('@media', start))
  const at = css.indexOf(`@media ${media}`, start)
  const block = css.slice(css.indexOf('{', at) + 1, css.indexOf('\n}', at))
  return [...(base + block).matchAll(/([^{}]+)\{ grid-column: (span (\d+)|1 \/ -1); \}/g)].map(m => [m[1]!.trim(), m[3] ? Number(m[3]) : 12])
}

const specificity = (sel: string): number => (sel.match(/[.:](?!not)[a-z-]+/g) ?? []).length

function rowsOf(n: number, media: string): number[] {
  const grid = document.createElement('div')
  grid.className = 'kpis'
  for (let i = 0; i < n; i++) grid.append(document.createElement('div'))
  document.body.replaceChildren(grid)
  const rules = rulesFor(media)
  const rows: number[] = []
  let used = 12
  for (const tile of grid.children) {
    let best = -1, span = 0
    for (const [list, s] of rules) for (const sel of list.split(',')) {
      if (tile.matches(sel) && specificity(sel) >= best) { best = specificity(sel); span = s }
    }
    if (used + span > 12) { expect(used, `${n} tiles leave a gap`).toBe(12); rows.push(0); used = 0 }
    rows[rows.length - 1]!++
    used += span
  }
  expect(used, `${n} tiles leave a gap`).toBe(12)
  return rows
}

describe('KPI rows', () => {
  it('hold at most four tiles, fill every row and leave no tile alone', () => {
    const wide = '(min-width: 1101px)'
    expect([2, 3, 4, 5, 6, 7, 8, 9, 10].map(n => rowsOf(n, wide))).toEqual([[2], [3], [4], [3, 2], [3, 3], [4, 3], [4, 4], [4, 3, 2], [4, 3, 3]])
  })

  it('hold at most three in a narrow window, by the same rule', () => {
    const narrow = '(min-width: 701px) and (max-width: 1100px)'
    expect([2, 3, 4, 5, 6, 7, 8].map(n => rowsOf(n, narrow))).toEqual([[2], [3], [2, 2], [2, 3], [2, 2, 2], [2, 2, 3], [2, 2, 2, 2]])
  })
})
