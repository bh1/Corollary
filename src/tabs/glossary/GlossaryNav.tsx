import React from 'react'
import type { EntryKind } from '../Glossary'
import type { SearchField } from './search'

export type KindFilter = 'all' | EntryKind

export interface NavGroup { id: string; label: string; icon: string; count: number }
export interface NavRow {
  id: string
  icon: string
  name: string
  kind: EntryKind
  plain: string
  group: string
  matched: SearchField[]
}

const KIND_LABEL: Record<EntryKind, string> = { tab: 'Tab', concept: 'Concept', term: 'Term' }
const KIND_FILTERS: { value: KindFilter; label: string }[] = [
  { value: 'all', label: 'All' }, { value: 'tab', label: 'Tabs' },
  { value: 'concept', label: 'Concepts' }, { value: 'term', label: 'Terms' },
]
const FIELD_LABEL: Record<SearchField, string> = {
  name: 'Name', plain: 'Summary', purpose: 'Details', useWhen: 'Use when', metrics: 'Metrics', drivenBy: 'Inputs', math: 'Math',
}

export function GlossarySearch({ query, onQuery, kind, onKind, inputRef }: {
  query: string
  onQuery: (q: string) => void
  kind: KindFilter
  onKind: (k: KindFilter) => void
  inputRef?: React.RefObject<HTMLInputElement | null>
}): React.JSX.Element {
  return (
    <div className="glossary-search">
      <div className="glossary-search-box">
        <input
          ref={inputRef}
          type="text"
          placeholder="Search tabs, terms, formulas…"
          aria-label="Search the glossary"
          value={query}
          onChange={e => onQuery(e.target.value)}
          onKeyDown={e => { if (e.key === 'Escape' && query) { e.preventDefault(); onQuery('') } }}
        />
        {query
          ? <button className="btn glossary-search-clear" onClick={() => onQuery('')} aria-label="Clear search">×</button>
          : <kbd aria-hidden="true">/</kbd>}
      </div>
      <div className="glossary-kinds" role="group" aria-label="Filter by type">
        {KIND_FILTERS.map(f => (
          <button key={f.value} className={`btn pill${kind === f.value ? ' active' : ''}`}
            aria-pressed={kind === f.value} onClick={() => onKind(f.value)}>
            {f.label}
          </button>
        ))}
      </div>
    </div>
  )
}

export function GlossaryGroups({ groups, active, onSelect }: {
  groups: NavGroup[]
  active: string
  onSelect: (id: string) => void
}): React.JSX.Element {
  return (
    <nav className="glossary-groups" aria-label="Glossary groups">
      {groups.map(g => (
        <button key={g.id} className={`glossary-group${g.count === 0 ? ' is-empty' : ''}`}
          aria-pressed={active === g.id} onClick={() => onSelect(g.id)}>
          <span className="glossary-group-icon" aria-hidden="true">{g.icon}</span>
          <span className="glossary-group-label">{g.label}</span>
          <span className="glossary-group-count">{g.count}</span>
        </button>
      ))}
    </nav>
  )
}

export function GlossaryEntries({ rows, heading, query, selectedId, onSelect, grouped }: {
  rows: NavRow[]
  heading: string
  query: string
  selectedId: string
  onSelect: (id: string) => void
  grouped: boolean
}): React.JSX.Element {
  const searching = query.trim() !== ''
  return (
    <div className="glossary-entries" role="region" aria-label="Entries">
      <div className="glossary-entries-head"><span>{heading}</span><span>{rows.length}</span></div>
      {rows.length === 0 && (
        <p className="glossary-empty">
          {searching ? `No entries in this group match "${query.trim()}". Pick another group, or choose All results.` : 'No entries of this type here.'}
        </p>
      )}
      {rows.map((r, i) => {
        const matchedIn = r.matched.filter(f => f !== 'name')
        return (
          <React.Fragment key={r.id}>
            {grouped && (i === 0 || rows[i - 1].group !== r.group) && <div className="glossary-entries-sub">{r.group}</div>}
            <button className="glossary-entry" aria-current={r.id === selectedId} onClick={() => onSelect(r.id)}>
              <span className="glossary-entry-top">
                <span className="glossary-entry-icon" aria-hidden="true">{r.icon}</span>
                <span className="glossary-entry-name">{r.name}</span>
                <span className={`glossary-kind glossary-kind-${r.kind}`}>{KIND_LABEL[r.kind]}</span>
              </span>
              <span className={`glossary-entry-sub${searching && matchedIn.length > 0 ? ' is-match' : ''}`}>
                {searching && matchedIn.length > 0 ? `matched in ${matchedIn.map(f => FIELD_LABEL[f]).join(', ')}` : r.plain}
              </span>
            </button>
          </React.Fragment>
        )
      })}
    </div>
  )
}
