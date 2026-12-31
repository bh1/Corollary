import { describe, expect, it, vi } from 'vitest'
import { DEF } from '../state/defaults'
import type { FireInputs } from '../types/index'

vi.mock('../flags', async (orig) => {
  const actual = await orig<typeof import('../flags')>()
  return { ...actual, FLAGS: { ...actual.FLAGS, tabRsu: false } }
})
const { buildPaletteIndex, matchScore, rankPalette } = await import('./paletteIndex')
const { FIELD_SYNONYMS } = await import('./paletteSynonyms')
const { isTabEnabled } = await import('../tabsManifest')
const { SECTIONS } = await import('../tabs/Glossary')
const { fieldHome } = await import('../tabs/inputs/sections')

const I: FireInputs = { ...DEF, p1Name: 'Morgan', p2Name: 'Casey', p2Enabled: 1 }
const ACTIONS = [{ id: 'scenarios' as const, label: 'Save as scenario…', sub: 'Settings' }]

describe('palette index', () => {
  const index = buildPaletteIndex(I, ACTIONS, SECTIONS)

  it('lists only enabled tabs', () => {
    const tabs = index.filter(e => e.kind === 'tab')
    expect(tabs.some(e => e.target.kind === 'tab' && e.target.route === 'rsu')).toBe(false)
    expect(tabs.every(e => e.target.kind === 'tab' && isTabEnabled(e.target.route))).toBe(true)
    expect(tabs.some(e => e.target.kind === 'tab' && e.target.route === 'roth')).toBe(true)
  })

  it('gives each Inputs field one row with its path and both people', () => {
    const roth = index.filter(e => e.kind === 'input' && e.label === 'Roth IRA' && e.sub.startsWith('Inputs → Balances'))
    expect(roth.map(e => e.sub)).toEqual(['Inputs → Balances → Balances · Morgan, Casey'])
    expect(new Set(index.map(e => e.id)).size).toBe(index.length)
  })

  it('leaves out a field the Inputs tab hides for this plan, and sends a hosted field to its own tab', () => {
    const off = buildPaletteIndex({ ...I, p1RothConvertOn: 0, p2RothConvertOn: 0 })
    const on = buildPaletteIndex({ ...I, p1RothConvertOn: 1, p2RothConvertOn: 1 })
    expect(off.some(e => e.id === 'input:roth-strategy:RothConvertStartAge')).toBe(false)
    expect(on.some(e => e.id === 'input:roth-strategy:RothConvertStartAge')).toBe(true)
    const aca = index.filter(e => e.kind === 'input' && e.id.startsWith('input:aca:'))
    expect(aca.length).toBeGreaterThan(0)
    expect(aca.every(e => e.target.kind === 'input' && e.target.route === 'aca')).toBe(true)
  })

  it('names, for every Inputs row, a field that has a control to focus', () => {
    const inputs = index.flatMap(e => (e.target.kind === 'input' ? [e.target.field] : []))
    expect(inputs.length).toBeGreaterThan(100)
    expect(inputs.filter(f => !fieldHome(f))).toEqual([])
  })

  it('includes Glossary entries and the actions it was given', () => {
    expect(index.some(e => e.kind === 'glossary' && e.label === 'Roth Ladder')).toBe(true)
    expect(index.some(e => e.kind === 'action' && e.label === 'Save as scenario…')).toBe(true)
  })
})

describe('ranking', () => {
  it('prefers a prefix, then a word start, then anywhere, then letters in order', () => {
    expect(matchScore('roth', 'Roth Ladder')).toBeGreaterThan(matchScore('roth', 'Convert to Roth'))
    expect(matchScore('roth', 'Convert to Roth')).toBeGreaterThan(matchScore('roth', 'Northrothian'))
    expect(matchScore('rl', 'Roth Ladder')).toBeGreaterThan(0)
    expect(matchScore('zzz', 'Roth Ladder')).toBe(0)
  })

  it('reads brackets, hyphens and missing spaces the way people type them', () => {
    for (const [q, label] of [['401k', 'Roth 401(k)'], ['pretax', '401(k), pre-tax'], ['check in', 'New check-in'], ['checkin', 'New check-in'], ['partners', "Covered by partner's plan"]]) {
      expect(matchScore(q!, label!), q).toBeGreaterThan(60)
    }
  })

  it('shows letters in order only when nothing matches better', () => {
    const row = (label: string) => ({ id: label, kind: 'input' as const, label, sub: 'Inputs', target: { kind: 'input' as const, route: 'inputs', field: 'swr' as const } })
    const rows = [row('Print it'), row('Purchase price in total')]
    expect(rankPalette('print', rows).map(e => e.label)).toEqual(['Print it'])
    expect(rankPalette('prit', rows).map(e => e.label)).toEqual(['Print it', 'Purchase price in total'])
  })

  it('groups results tabs, inputs, actions, glossary, best first, capped per kind', () => {
    const r = rankPalette('roth', buildPaletteIndex(I, ACTIONS, SECTIONS))
    const kinds = r.map(e => e.kind)
    expect(kinds).toEqual([...kinds].sort((a, b) => ['tab', 'input', 'action', 'glossary'].indexOf(a) - ['tab', 'input', 'action', 'glossary'].indexOf(b)))
    expect(r[0]!.label).toBe('Roth Ladder')
    expect(r.filter(e => e.kind === 'input').length).toBeLessThanOrEqual(5)
  })

  it('an empty query offers the tabs and actions only', () => {
    const kinds = new Set(rankPalette('', buildPaletteIndex(I, ACTIONS, SECTIONS)).map(e => e.kind))
    expect([...kinds].sort()).toEqual(['action', 'tab'])
  })
})

describe('everyday words', () => {
  const APP_ACTIONS = [
    { id: 'checkin', label: 'New check-in', sub: 'Net Worth' },
    { id: 'report', label: 'Print the plan summary (PDF)', sub: 'Settings' },
    { id: 'export', label: 'Export your plan (JSON)', sub: 'Settings' },
    { id: 'import', label: 'Import a plan (JSON)…', sub: 'Settings' },
    { id: 'undo', label: 'Undo the last change', sub: 'Nothing to undo' },
  ] as const
  const index = buildPaletteIndex(I, APP_ACTIONS, SECTIONS)
  const find = (q: string) => rankPalette(q, index).map(e => e.id)

  it.each([
    ['retirement age', 'input:timing:RetireAge'],
    ['college', 'input:life-expenses:lifeExpenses'],
    ['export', 'action:export'],
    ['import', 'action:import'],
    ['print', 'action:report'],
    ['pdf', 'action:report'],
    ['undo', 'action:undo'],
  ])('“%s” comes first', (q, id) => {
    expect(find(q)[0]).toBe(id)
  })

  it.each([
    ['stock', ['input:balances:TaxableBalance', 'input:rsu-grants:RsuGrants']],
    ['children', ['input:life-expenses:lifeExpenses', 'input:aca:acaHouseholdSize']],
    ['check in', ['action:checkin']],
  ])('“%s” finds each thing it can mean', (q, ids) => {
    expect(find(q)).toEqual(expect.arrayContaining(ids))
  })

  it('“check in” does not find a checking account', () => {
    expect(find('check in')[0]).toBe('action:checkin')
    expect(find('check in')).not.toContain('input:balances:CashBalance')
    expect(find('checking')[0]).toBe('input:balances:CashBalance')
  })

  it('names only fields that have a row', () => {
    const everything = buildPaletteIndex({ ...I, homeEnabled: 1, homeOwnedNow: 1, homeBalanceOwed: 1 })
    const purchase = buildPaletteIndex({ ...I, homeEnabled: 1 })
    const ids = new Set([...everything, ...purchase].flatMap(e => (e.kind === 'input' ? [e.id.split(':')[2]] : [])))
    expect(Object.keys(FIELD_SYNONYMS).filter(k => !ids.has(k))).toEqual([])
  })
})
