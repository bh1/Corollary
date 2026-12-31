import { describe, it, expect } from 'vitest'
import { SECTIONS, kindOf } from './Glossary'
import { searchEntries } from './glossary/search'
import { BASE } from '../calc/__fixtures__/baseInputs'
import { withDerivedTaxRates } from '../calc/tax'
import { TRACES } from '../trace/registry'
import { isSyncId } from '../trace/asyncTraces'
import { mathSections } from './glossary/mathModel'

const allTabs = SECTIONS.flatMap(s => s.tabs)
const termsSection = SECTIONS.find(s => s.label === 'Terms')

describe('Glossary SECTIONS structural invariants', () => {
  it('has a unique id across every entry, tabs and terms alike', () => {
    const ids = allTabs.map(t => t.id)
    expect(new Set(ids).size).toBe(ids.length)
  })

  it('gives every entry a short plain-English summary of its own', () => {
    for (const tab of allTabs) {
      const sentences = tab.plain.split(/[.!?](?:\s|$)/).filter(Boolean)
      expect(tab.plain.trim(), `${tab.id} plain`).not.toBe('')
      expect(tab.plain.length, `${tab.id} plain length`).toBeLessThanOrEqual(220)
      expect(sentences.length, `${tab.id} plain sentences`).toBeLessThanOrEqual(2)
      expect(tab.plain, `${tab.id} plain repeats purpose`).not.toBe(tab.purpose)
      expect(tab.purpose.startsWith(tab.plain), `${tab.id} plain is a prefix of purpose`).toBe(false)
    }
  })

  it('gives every entry a non-empty purpose and useWhen', () => {
    for (const tab of allTabs) {
      expect(tab.purpose, `${tab.id} purpose`).toBeTruthy()
      expect(tab.useWhen, `${tab.id} useWhen`).toBeTruthy()
    }
  })

  // Regression guard for the "leaked code identifier" class of bug (e.g. a raw
  // `p1RothContribBasis` or `irsIraLimit` field name in front of a user reading the
  // Glossary) — purpose/drivenBy/useWhen are prose meant for a first-time reader; camelCase
  // internals belong in an equation (`calc.formulas[].f`) only, where a reader already expects formula notation.
  it('keeps camelCase/internal-looking identifiers out of purpose/drivenBy/useWhen', () => {
    const camelCase = /\b[a-z][a-zA-Z0-9]*[A-Z][a-zA-Z0-9]*\b/
    // Legitimate English compounds that happen to look camelCase-ish to a naive regex.
    const allow = new Set(['CoastFIRE', 'CoastFI'])
    for (const tab of allTabs) {
      for (const field of ['plain', 'purpose', 'drivenBy', 'useWhen'] as const) {
        const text = tab[field]
        const hits = (text.match(new RegExp(camelCase, 'g')) ?? []).filter(w => !allow.has(w))
        expect(hits, `${tab.id}.${field} leaked identifiers: ${hits.join(', ')}`).toEqual([])
      }
    }
  })

  it('has a Terms section with real definitions, each id prefixed to avoid colliding with a tab route', () => {
    expect(termsSection).toBeTruthy()
    expect(termsSection!.tabs.length).toBeGreaterThanOrEqual(10)
    for (const term of termsSection!.tabs) {
      expect(term.id.startsWith('term-'), `${term.id} should start with "term-"`).toBe(true)
      expect(term.useWhen.length).toBeGreaterThan(10)
    }
  })

  it('finds a known term by name through the same search the component uses', () => {
    expect(searchEntries(allTabs, 'slcsp').some(h => h.entry.id === 'term-slcsp')).toBe(true)
  })

  it('does not let a new Terms entry accidentally reuse an existing tab route as its id', () => {
    const nonTermIds = new Set(allTabs.filter(t => !t.id.startsWith('term-')).map(t => t.id))
    for (const term of termsSection!.tabs) {
      expect(nonTermIds.has(term.id)).toBe(false)
    }
  })
})

describe('Glossary groups and kinds', () => {
  it('has a unique label per group and at least one entry in each', () => {
    const labels = SECTIONS.map(s => s.label)
    expect(new Set(labels).size).toBe(labels.length)
    for (const s of SECTIONS) expect(s.tabs.length, `${s.label} is empty`).toBeGreaterThan(0)
  })

  it('files Net Worth under Your Plan, matching the sidebar', () => {
    const plan = SECTIONS.find(s => s.label === 'Your Plan')!
    expect(plan.tabs.some(t => t.id === 'networth')).toBe(true)
  })

  it('derives all three kinds, with terms exactly the Terms section', () => {
    const kinds = new Set(allTabs.map(kindOf))
    expect(kinds).toEqual(new Set(['tab', 'concept', 'term']))
    for (const s of SECTIONS) {
      for (const t of s.tabs) {
        expect(kindOf(t) === 'term', `${t.id} in ${s.label}`).toBe(s.label === 'Terms')
      }
    }
  })

  it('treats an Inputs-backed, non-term entry as a concept and the Inputs tab itself as a tab', () => {
    expect(kindOf({ id: 'hsa', navTab: 'inputs' })).toBe('concept')
    expect(kindOf({ id: 'inputs' })).toBe('tab')
    expect(kindOf({ id: 'term-real-nominal', navTab: 'inputs' })).toBe('term')
  })
})

describe('Glossary entries that explain a number on your plan', () => {
  const traced = allTabs.filter(t => (t.calc?.traces ?? []).length > 0)
  const I = withDerivedTaxRates(BASE)

  it('maps a meaningful set of entries to traces', () => {
    expect(traced.length).toBeGreaterThanOrEqual(20)
  })

  it('lists each trace id once per entry', () => {
    for (const t of traced) expect(new Set(t.calc!.traces).size, t.id).toBe(t.calc!.traces!.length)
  })

  it('builds every synchronous trace on a real plan, matching the number the screen shows', () => {
    const gaps: string[] = []
    for (const t of traced) {
      for (const id of t.calc!.traces!.filter(isSyncId)) {
        const tree = TRACES[id].tree(I)
        const walk = (n: { id: string; value: number; children?: unknown[] }): boolean =>
          !Number.isFinite(n.value) || ((n.children as (typeof n)[] | undefined) ?? []).some(walk)
        if (walk(tree)) { gaps.push(`${t.id}:${id}`); continue }
        expect(tree.value, `${t.id} → ${id}`).toBeCloseTo(TRACES[id].compute(I), 4)
      }
    }
    // A blank ACA benchmark leaves the subsidy chain empty on BASE; the card says so instead of showing dashes.
    expect(gaps.filter(g => !/:aca(Subsidy|NetPremium|BridgeTotal)$/.test(g))).toEqual([])
  })
})

describe('Glossary math content', () => {
  const calcs = allTabs.filter(t => t.calc)

  it('keeps each equation, note, rule and limit short enough to read', () => {
    for (const t of calcs) {
      t.calc!.formulas.forEach(x => {
        expect(x.f.length, `${t.id} equation: ${x.f.slice(0, 40)}`).toBeLessThanOrEqual(220)
        if (x.note) expect(x.note.length, `${t.id} note: ${x.note.slice(0, 40)}`).toBeLessThanOrEqual(700)
      })
      ;(t.calc!.rules ?? []).forEach(r => expect(r.length, `${t.id} rule: ${r.slice(0, 40)}`).toBeLessThanOrEqual(700))
      ;(t.calc!.limits ?? []).forEach(r => expect(r.length, `${t.id} limit: ${r.slice(0, 40)}`).toBeLessThanOrEqual(1000))
    }
  })

  it('defines only symbols that appear in the equation above them', () => {
    for (const t of calcs) {
      for (const x of t.calc!.formulas) {
        for (const [sym] of x.where ?? []) expect(x.f.toLowerCase(), `${t.id}: "${sym}" is not in "${x.f}"`).toContain(sym.toLowerCase())
      }
    }
  })

  it('draws a card for nearly every entry, and never an empty one', () => {
    const none = allTabs.filter(t => mathSections(t).length === 0).map(t => t.id)
    expect(none.length, `no math: ${none.join(', ')}`).toBeLessThanOrEqual(6)
    for (const t of allTabs) for (const sec of mathSections(t)) expect(sec.count, `${t.id}/${sec.id}`).toBeGreaterThan(0)
  })

  // Entries whose wording was rewritten for readers keep code names in the Engine footer only.
  // The rest still carry the original text, re-sorted, so this guard grows as they are rewritten.
  const CLEAN = ['dashboard', 'realestate', 'statetax', 'term-magi', 'term-slcsp', 'term-fpl', 'term-irmaa', 'term-pia', 'term-fra', 'term-rmd', 'term-pro-rata', 'term-bridge', 'term-gross', 'term-coast']
  it('keeps code identifiers out of the prose of rewritten entries', () => {
    const camelCase = /\b[a-z][a-zA-Z0-9]*[A-Z][a-zA-Z0-9]*\b/g
    for (const id of CLEAN) {
      const t = allTabs.find(x => x.id === id)!
      const c = t.calc!
      const prose = [
        ...c.formulas.flatMap(x => [x.label ?? '', x.note ?? '', ...(x.where ?? []).map(w => w[1])]),
        ...(c.rules ?? []), ...(c.limits ?? []),
      ]
      for (const text of prose) expect(text.match(camelCase) ?? [], `${id}: ${text.slice(0, 50)}`).toEqual([])
    }
  })
})
