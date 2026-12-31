import type { FireInputs } from '../types/index'
import { MANIFEST, TAB_KEYWORDS, TAB_TITLES, isTabEnabled } from '../tabsManifest'
import { INPUT_GROUPS, VEHICLE_PREFIXES, enabledPersons, inputsPath, inputsTargetFor, personKey, type InputsSection } from '../tabs/inputs/sections'
import { lookupFieldDef } from '../tabs/inputFields'
import { findKeyRenderer } from '../tabs/inputs/keyRenderers'
import { withPersonNames } from '../tabs/inputs/shared'
import { FLAGS, type FlagName } from '../flags'
import { ACTION_SYNONYMS, FIELD_SYNONYMS } from './paletteSynonyms'

export type PaletteKind = 'tab' | 'input' | 'glossary' | 'action'

export type PaletteTarget =
  | { kind: 'tab'; route: string }
  | { kind: 'input'; route: string; target?: string; field: keyof FireInputs }
  | { kind: 'glossary'; id: string }
  | { kind: 'action'; id: PaletteActionId }

export interface PaletteEntry {
  id: string
  kind: PaletteKind
  label: string
  sub: string
  /** Other names this row is found by: a tab's old titles, everyday words for a field or an action. Never shown. */
  keywords?: readonly string[]
  target: PaletteTarget
}

export type PaletteActionId = 'scenarios' | 'compare' | 'checkin' | 'report' | 'export' | 'import' | 'undo' | 'redo' | 'wizard' | 'theme'
export interface PaletteAction { id: PaletteActionId; label: string; sub: string }

/** The Glossary's sections, as far as the palette reads them. Passed in, so opening the palette doesn't need the whole Glossary. */
export type PaletteGlossary = readonly { label: string; tabs: readonly { id: string; name: string }[] }[]

export const PALETTE_KINDS: readonly PaletteKind[] = ['tab', 'input', 'action', 'glossary']
export const PALETTE_KIND_LABELS: Record<PaletteKind, string> = { tab: 'Tabs', input: 'Inputs', glossary: 'Glossary', action: 'Actions' }

const PERSON = /^(p1|p2)(.+)$/

/** Everything the palette can open: enabled tabs, Inputs fields (one row per field, both people on it),
 *  Glossary entries, and the actions the caller offers. Built on open, so it follows the live plan's names. */
export function buildPaletteIndex(inputs: FireInputs, actions: readonly PaletteAction[] = [], glossary: PaletteGlossary = []): PaletteEntry[] {
  const out: PaletteEntry[] = []
  for (const { route } of MANIFEST) {
    if (!isTabEnabled(route)) continue
    out.push({ id: `tab:${route}`, kind: 'tab', label: TAB_TITLES[route] ?? route, sub: 'Tab', keywords: TAB_KEYWORDS[route], target: { kind: 'tab', route } })
  }

  if (isTabEnabled('inputs')) {
    const p2on = Number(inputs.p2Enabled) !== 0
    for (const group of INPUT_GROUPS) {
      for (const section of group.sections) {
        const rows = new Map<string, { key: string; people: string[] }>()
        for (const key of shownKeys(section, inputs, p2on)) {
          const person = PERSON.exec(key)
          const id = person ? person[2]! : key
          const row = rows.get(id) ?? { key, people: [] }
          if (person) row.people.push(String(inputs[`${person[1] as 'p1' | 'p2'}Name`] || (person[1] === 'p1' ? 'Person 1' : 'Person 2')))
          rows.set(id, row)
        }
        for (const [id, row] of rows) {
          const def = lookupFieldDef(row.key)
          const raw = def?.label ?? findKeyRenderer(row.key)?.label
          if (!raw || (def?.flag && !isFlagOn(def.flag))) continue
          const label = withPersonNames(raw, inputs)
          // A hosted section is edited on its own tab (the ACA inputs), so it opens that tab instead.
          const hosted = section.host !== undefined && isTabEnabled(section.host)
          if (section.host !== undefined && !hosted) continue
          const path = hosted ? `${TAB_TITLES[section.host!] ?? section.host} tab` : inputsPath(section.id)
          out.push({
            id: `input:${section.id}:${id}`,
            kind: 'input',
            label,
            sub: row.people.length ? `${path} · ${row.people.join(', ')}` : path,
            keywords: (FIELD_SYNONYMS as Record<string, readonly string[] | undefined>)[id],
            target: hosted
              ? { kind: 'input', route: section.host!, field: row.key as keyof FireInputs }
              : { kind: 'input', route: 'inputs', target: inputsTargetFor(row.key) ?? section.id, field: row.key as keyof FireInputs },
          })
        }
      }
    }
  }

  if (isTabEnabled('glossary')) {
    for (const s of glossary) {
      for (const e of s.tabs) out.push({ id: `glossary:${e.id}`, kind: 'glossary', label: e.name, sub: s.label, keywords: TAB_KEYWORDS[e.id], target: { kind: 'glossary', id: e.id } })
    }
  }

  for (const a of actions) out.push({ id: `action:${a.id}`, kind: 'action', label: a.label, sub: a.sub, keywords: ACTION_SYNONYMS[a.id], target: { kind: 'action', id: a.id } })
  return out
}

const isFlagOn = (f: FlagName): boolean => FLAGS[f]

/** The keys a section actually renders for this plan: each entry's own key when its `visible` rule allows it.
 *  Extra keys ride along inside their entry's control, so they are not separate rows. */
function shownKeys(section: InputsSection, inputs: FireInputs, p2on: boolean): string[] {
  const out: string[] = []
  for (const e of section.household) if (!e.visible || e.visible(inputs)) out.push(e.key)
  for (const p of enabledPersons(p2on)) for (const e of section.person) if (!e.visible || e.visible(inputs, p)) out.push(personKey(p, e.key))
  for (const v of VEHICLE_PREFIXES) for (const e of section.vehicle) out.push(`${v}${e.key}`)
  return out
}

/** Lower case, without the brackets and apostrophes nobody types, and with a hyphen or slash read as a space. */
const plain = (text: string): string => text.toLowerCase().replace(/[()’'“”"…]/g, '').replace(/[-–—/]/g, ' ').replace(/\s+/g, ' ').trim()

/** The score of letters that are only somewhere in the label, in order. */
const LOOSE = 20

/** How well `label` matches `query`: whole-label prefix, then a word start (spaces left out count too, so "checkin" finds
 *  "check-in"), then anywhere, then the letters in order. 0 means no match. */
export function matchScore(query: string, label: string): number {
  const q = plain(query)
  if (!q) return 1
  const l = plain(label)
  const long = Math.min(LOOSE - 1, l.length / 10)
  if (l.startsWith(q)) return 100 - long
  if (` ${l}`.includes(` ${q}`)) return 80 - long
  const words = l.split(' ')
  if (!q.includes(' ') && words.some((_, i) => words.slice(i).join('').startsWith(q))) return 70 - long
  if (l.includes(q)) return 60 - long
  let i = 0
  for (const ch of l) if (ch === q[i]) i++
  return i === q.length ? LOOSE : 0
}

/** A path or another name counts for a little less than the label, and only when the query is really in it. */
const inText = (query: string, text: string, weight: number): number => {
  const s = matchScore(query, text)
  return s > LOOSE ? s * weight : 0
}

/** Matches grouped by kind in a fixed order (tabs, inputs, actions, glossary), best first, at most
 *  `perKind` each. Letters in order count only when nothing matches better. An empty query lists the tabs and the actions. */
export function rankPalette(query: string, entries: readonly PaletteEntry[], perKind = 5): PaletteEntry[] {
  const q = query.trim()
  const scored = entries
    .filter(e => q || e.kind === 'tab' || e.kind === 'action')
    .map(e => ({ e, s: Math.max(matchScore(q, e.label), inText(q, e.sub, 0.5), ...(e.keywords ?? []).map(k => inText(q, k, 0.9))) }))
  const least = q && scored.some(x => x.s > LOOSE) ? LOOSE : 0
  return PALETTE_KINDS.flatMap(kind => scored
    .filter(x => x.e.kind === kind && x.s > least)
    .sort((x, y) => y.s - x.s || x.e.label.length - y.e.label.length)
    .slice(0, q ? perKind : 50)
    .map(x => x.e))
}
