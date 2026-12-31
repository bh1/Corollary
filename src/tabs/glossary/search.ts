import { mathSearchText, type EntryMath } from './mathModel'

export type SearchField = 'name' | 'plain' | 'purpose' | 'useWhen' | 'metrics' | 'drivenBy' | 'math'

export interface SearchableEntry {
  name: string
  plain: string
  purpose: string
  useWhen: string
  metrics: string[]
  drivenBy: string
  calc?: EntryMath
  /** Other names a search should find this entry by. They count as the name. */
  keywords?: readonly string[]
}

export interface SearchHit<T> {
  entry: T
  score: number
  fields: SearchField[]
}

const WEIGHTS: Record<SearchField, number> = {
  name: 100, plain: 50, purpose: 40, useWhen: 30, metrics: 20, drivenBy: 20, math: 10,
}
const FIELDS = Object.keys(WEIGHTS) as SearchField[]
const EXACT_NAME_BONUS = 200

function countOccurrences(haystack: string, needle: string): number {
  let n = 0
  for (let i = haystack.indexOf(needle); i !== -1; i = haystack.indexOf(needle, i + needle.length)) n++
  return n
}

function fieldText(entry: SearchableEntry, field: SearchField): string {
  if (field === 'math') return mathSearchText(entry).join('\n').toLowerCase()
  if (field === 'name') return [entry.name, ...(entry.keywords ?? [])].join('\n').toLowerCase()
  const v = entry[field]
  return (Array.isArray(v) ? v.join('\n') : v).toLowerCase()
}

// Case-insensitive substring match over every field, ranked best-first. An empty query keeps
// every entry in its given order (score 0, no matched fields). Repeat hits in one field add a
// little, capped, so a long formula that mentions a term five times doesn't outrank its definition.
export function searchEntries<T extends SearchableEntry>(entries: readonly T[], query: string): SearchHit<T>[] {
  const q = query.trim().toLowerCase()
  if (!q) return entries.map(entry => ({ entry, score: 0, fields: [] }))
  const hits: SearchHit<T>[] = []
  entries.forEach(entry => {
    let score = 0
    const fields: SearchField[] = []
    for (const f of FIELDS) {
      const n = countOccurrences(fieldText(entry, f), q)
      if (n === 0) continue
      fields.push(f)
      score += WEIGHTS[f] * (1 + Math.min(n - 1, 3) * 0.25)
    }
    if (fields.length === 0) return
    if (entry.name.toLowerCase() === q) score += EXACT_NAME_BONUS
    hits.push({ entry, score, fields })
  })
  return hits.sort((a, b) => b.score - a.score)
}
