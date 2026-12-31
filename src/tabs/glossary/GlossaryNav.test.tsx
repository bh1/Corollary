import { describe, it, expect } from 'vitest'
import { renderToString } from 'react-dom/server'
import { createElement } from 'react'
import { GlossarySearch, GlossaryGroups, GlossaryEntries, type NavGroup, type NavRow } from './GlossaryNav'

const noop = () => {}

const GROUPS: NavGroup[] = [
  { id: 'all', label: 'All entries', icon: '∗', count: 5 },
  { id: 'Your Plan', label: 'Your Plan', icon: '⇄', count: 3 },
  { id: 'Terms', label: 'Terms', icon: '§', count: 0 },
]

const ROWS: NavRow[] = [
  { id: 'cashflow', icon: '⇄', name: 'Cash Flow', kind: 'tab', plain: 'Check your savings.', group: 'Your Plan', matched: [] },
  { id: 'hsa', icon: '⚕', name: 'HSA Real Tax Treatment', kind: 'concept', plain: 'Long-term HSA use.', group: 'Taxes', matched: ['math', 'name'] },
  { id: 'term-magi', icon: '§', name: 'MAGI', kind: 'term', plain: 'The ACA income figure.', group: 'Terms', matched: ['useWhen'] },
]

const entries = (over: Partial<Parameters<typeof GlossaryEntries>[0]> = {}) =>
  renderToString(createElement(GlossaryEntries, {
    rows: ROWS, heading: 'All entries', query: '', selectedId: 'cashflow', onSelect: noop, grouped: false, ...over,
  }))

describe('GlossaryGroups', () => {
  const html = renderToString(createElement(GlossaryGroups, { groups: GROUPS, active: 'Your Plan', onSelect: noop }))

  it('renders every group with its count', () => {
    for (const g of GROUPS) expect(html).toContain(`>${g.label}</span>`)
    expect(html).toMatch(/Your Plan<\/span><span class="glossary-group-count">3</)
  })

  it('marks only the active group pressed', () => {
    expect(html.match(/aria-pressed="true"/g)).toHaveLength(1)
    expect(html).toMatch(/aria-pressed="true"><span[^>]*>⇄<\/span>/)
  })

  it('dims a group with no results', () => {
    expect(html).toMatch(/class="glossary-group is-empty"[^>]*><span[^>]*>§</)
    expect(html.match(/is-empty/g)).toHaveLength(1)
  })
})

describe('GlossaryEntries', () => {
  it('shows the heading with the row count and marks the selected row current', () => {
    const html = entries()
    expect(html).toContain('<span>All entries</span><span>3</span>')
    expect(html.match(/aria-current="true"/g)).toHaveLength(1)
    expect(html).toMatch(/aria-current="true"[^>]*>.*?Cash Flow/)
  })

  it('tags each row with its kind', () => {
    const html = entries()
    expect(html).toContain('glossary-kind-tab">Tab<')
    expect(html).toContain('glossary-kind-concept">Concept<')
    expect(html).toContain('glossary-kind-term">Term<')
  })

  it('shows the summary line when not searching', () => {
    expect(entries()).toContain('Check your savings.')
  })

  it('says where a search matched, ignoring a name-only match, and drops the summary line', () => {
    const html = entries({ query: 'magi' })
    expect(html).toContain('matched in Math')
    expect(html).toContain('matched in Use when')
    expect(html).not.toContain('matched in Name')
    expect(html).toContain('is-match')
    expect(html).not.toContain('Long-term HSA use.')
    expect(html).not.toContain('The ACA income figure.')
  })

  it('falls back to the summary line when only the name matched', () => {
    const html = entries({ query: 'cash', rows: [{ ...ROWS[0], matched: ['name'] }] })
    expect(html).toContain('Check your savings.')
    expect(html).not.toContain('matched in')
  })

  it('adds a sub-heading per group only when grouped', () => {
    expect(entries({ grouped: true }).match(/glossary-entries-sub"/g)).toHaveLength(3)
    expect(entries({ grouped: false })).not.toContain('glossary-entries-sub"')
  })

  it('explains an empty search and an empty type filter differently', () => {
    expect(entries({ rows: [], query: ' zzz ' })).toContain('No entries in this group match &quot;zzz&quot;')
    expect(entries({ rows: [] })).toContain('No entries of this type here.')
  })
})

describe('GlossarySearch', () => {
  const search = (query: string, kind: 'all' | 'term' = 'all') =>
    renderToString(createElement(GlossarySearch, { query, onQuery: noop, kind, onKind: noop }))

  it('shows the / hint when empty and a clear button once there is a query', () => {
    expect(search('')).toContain('<kbd')
    expect(search('')).not.toContain('Clear search')
    expect(search('roth')).toContain('Clear search')
    expect(search('roth')).not.toContain('<kbd')
  })

  it('marks only the chosen type filter pressed', () => {
    const html = search('', 'term')
    expect(html.match(/aria-pressed="true"/g)).toHaveLength(1)
    expect(html).toMatch(/btn pill active" aria-pressed="true">Terms</)
  })

  it('searches formulas as well as names, and says so', () => {
    expect(search('')).toContain('placeholder="Search tabs, terms, formulas…"')
  })
})
