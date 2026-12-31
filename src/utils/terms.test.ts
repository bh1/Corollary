import { describe, it, expect } from 'vitest'
import { canRetireAt, noAgeReaches, reachedAt } from './terms'
import { ageReaching, ageReachingBeforeSS } from './targetText'
import { MANIFEST, TAB_KEYWORDS, TAB_QUESTIONS, TAB_TITLES } from '../tabsManifest'
import { SECTIONS } from '../tabs/Glossary'
import { searchEntries } from '../tabs/glossary/search'
import { buildPaletteIndex, rankPalette } from './paletteIndex'
import { calcProjection } from '../calc/engine'
import { BASE } from '../calc/__fixtures__/baseInputs'

const SOURCES = import.meta.glob(['../**/*.ts', '../**/*.tsx', '!../**/*.test.ts', '!../**/*.test.tsx', '!../**/__fixtures__/**', '!../test/**'], {
  query: '?raw', import: 'default', eager: true,
}) as Record<string, string>

/** Every retired name, and what replaced it. */
const RETIRED: [RegExp, string][] = [
  [/Plan Success Rate/, 'Plan success rate'],
  [/monte carlo success|(base|rigid) (mc|plan) (success|survives)|MC success|success \(MC\)/i, 'Plan success rate'],
  [/label="Success rate"|label: 'Success rate'|<th>Success<\/th>/, 'Plan success rate'],
  [/(current|base|household) portfolio\b(?! of )/i, 'Portfolio today'],
  [/combined portfolio today/i, 'Portfolio today'],
  [/(?<!coast)FIRE (number|#)/i, 'FIRE target'],
  [/(gross|portfolio) target|target \(gross\)|bridge-adj/i, 'FIRE target, before or after Social Security'],
  [/coastfi (number|#)|coast (number|#)|coastfire #/i, 'CoastFIRE number'],
  [/gross (draw|need)|need (before|after) SS\s*['"`=]|pre-SS draw/i, 'Yearly need before Social Security'],
  [/net draw|post both SS|post-SS draw|draw post-SS/i, 'Yearly draw after Social Security'],
  [/(surplus|deficit) ?\/|\/ ?\(?(surplus|deficit|gap)\)?|savings surplus/i, 'Left over, or Gap'],
  [/earliest[- ]FIRE|earliest retire age/i, 'Can retire at 61 (85% success)'],
  [/FIRE ready/i, 'FIRE target reached'],
]

/** Files that may still say one, each with the reason. */
const ALLOWED: Record<string, string> = {
  '../components/AnnualUpdateWizard.tsx': 'dormant: nothing imports it',
}

const withoutComments = (s: string): string => s.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[\s;{(])\/\/.*$/gm, '$1')

describe('one name per idea', () => {
  it('reads the shipped source', () => {
    expect(Object.keys(SOURCES).length).toBeGreaterThan(150)
  })

  it('no shipped text uses a name that was replaced', () => {
    const found: string[] = []
    for (const [path, raw] of Object.entries(SOURCES)) {
      if (ALLOWED[path]) continue
      withoutComments(raw).split('\n').forEach(line => {
        for (const [re, use] of RETIRED) {
          const m = re.exec(line)
          if (m) found.push(`${path}: "${m[0]}" → ${use}: ${line.trim().slice(Math.max(0, m.index - 60), m.index + 60)}`)
        }
      })
    }
    expect(found).toEqual([])
  })

  it('every allowed file still exists', () => {
    for (const path of Object.keys(ALLOWED)) expect(SOURCES[path], path).toBeDefined()
  })
})

describe('ages', () => {
  it('a simulated age always carries its success bar', () => {
    expect(canRetireAt(61, 0.85)).toBe('Can retire at 61 (85% success)')
    expect(noAgeReaches(0.85)).toBe('No age reaches 85% success')
  })

  it('a dollar target shows when the projection first holds it, and never a later age to a retired person', () => {
    expect(reachedAt(53, 40)).toBe('Reached at 53')
    expect(reachedAt(40, 40)).toBe('Reached')
    expect(reachedAt(undefined, 40)).toBe('Not reached')
    expect(reachedAt(70, 65, true)).toBe('Not reached')
  })

  it('the age is the first projected year that holds the target', () => {
    const proj = calcProjection(BASE)
    const later = proj[5]!
    expect(ageReaching(proj, proj[0]!.combined)).toBe(proj[0]!.p1age)
    const target = Math.max(...proj.slice(0, 5).map(r => r.combined)) + 1
    expect(ageReaching(proj, target)).toBeGreaterThanOrEqual(later.p1age)
    expect(ageReaching(proj, Infinity)).toBeUndefined()
    expect(ageReachingBeforeSS(proj)).toBe(proj.find(r => r.combined >= r.fireTarget)?.p1age)
  })
})

describe('tab names and questions', () => {
  it('every tab but the Glossary has one question of at most 15 words', () => {
    for (const { route } of MANIFEST) {
      if (route === 'glossary') continue
      const q = TAB_QUESTIONS[route]
      expect(q, route).toBeTruthy()
      expect(q!.match(/[.?!]/g), `${route} is one question`).toEqual(['?'])
      expect(q!.split(/\s+/).length, `${route}: ${q}`).toBeLessThanOrEqual(15)
    }
  })

  it('the Glossary entry for a tab has the tab’s name', () => {
    for (const e of SECTIONS.flatMap(s => s.tabs)) if (TAB_TITLES[e.id]) expect(e.name).toBe(TAB_TITLES[e.id])
  })

  it('the names tabs used to have still find them in the palette and the Glossary', () => {
    const index = buildPaletteIndex(BASE, [], SECTIONS)
    const entries = SECTIONS.flatMap(s => s.tabs)
    for (const [route, names] of Object.entries(TAB_KEYWORDS)) {
      for (const name of names) {
        expect(rankPalette(name, index).filter(e => e.kind === 'tab')[0]?.id, name).toBe(`tab:${route}`)
        expect(searchEntries(entries, name)[0]?.entry.id, name).toBe(route)
      }
    }
  })
})
