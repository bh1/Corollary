import React, { useEffect, useMemo, useRef, useState } from 'react'
import type { FireInputs, OnNav } from '../types/index'
import { PALETTE_KIND_LABELS, buildPaletteIndex, rankPalette, type PaletteAction, type PaletteActionId, type PaletteEntry, type PaletteGlossary, type PaletteKind } from '../utils/paletteIndex'

const KIND_ICON: Record<PaletteKind, string> = { tab: '◈', input: '⚙', glossary: '?', action: '☰' }

/** ⌘K / Ctrl+K search over tabs, Inputs fields, Glossary entries and app actions (ARIA combobox). */
export default function CommandPalette({ inputs, actions, onNav, onAction, onClose }: {
  inputs: FireInputs
  actions: readonly PaletteAction[]
  onNav: OnNav
  onAction: (id: PaletteActionId) => void
  onClose: () => void
}): React.JSX.Element {
  const [query, setQuery] = useState('')
  const [active, setActive] = useState(0)
  const [glossary, setGlossary] = useState<PaletteGlossary>([])
  const index = useMemo(() => buildPaletteIndex(inputs, actions, glossary), [inputs, actions, glossary])
  const results = useMemo(() => rankPalette(query, index), [query, index])
  const inputRef = useRef<HTMLInputElement>(null)
  const listRef = useRef<HTMLDivElement>(null)
  const current = results[Math.min(active, results.length - 1)]

  function onRun(e: PaletteEntry) {
    onClose()
    const t = e.target
    if (t.kind === 'tab') onNav(t.route)
    else if (t.kind === 'glossary') onNav('glossary', t.id)
    else if (t.kind === 'action') onAction(t.id)
    else onNav(t.route, t.target, t.field)
  }

  useEffect(() => {
    const before = document.activeElement as HTMLElement | null
    inputRef.current?.focus()
    return () => before?.focus?.()
  }, [])

  // The Glossary is a large file of its own, so its entries join a moment after the box is ready to type in.
  useEffect(() => {
    let open = true
    import('../tabs/Glossary').then(m => { if (open) setGlossary(m.SECTIONS) }).catch(() => {})
    return () => { open = false }
  }, [])

  useEffect(() => {
    listRef.current?.querySelector<HTMLElement>('[aria-selected="true"]')?.scrollIntoView?.({ block: 'nearest' })
  }, [active, results])

  function onKeyDown(e: React.KeyboardEvent) {
    // The palette owns these keys: a dialog underneath must not also act on them.
    if (['ArrowDown', 'ArrowUp', 'Enter', 'Escape'].includes(e.key)) e.nativeEvent.stopImmediatePropagation()
    if (e.key === 'ArrowDown') { e.preventDefault(); setActive(i => Math.min(results.length - 1, i + 1)) }
    else if (e.key === 'ArrowUp') { e.preventDefault(); setActive(i => Math.max(0, i - 1)) }
    else if (e.key === 'Enter') { e.preventDefault(); if (current) onRun(current) }
    else if (e.key === 'Escape') { e.preventDefault(); onClose() }
  }

  return (
    <div className="pal-scrim" onMouseDown={e => { if (e.target === e.currentTarget) onClose() }}>
      <div className="pal" role="dialog" aria-modal="true" aria-label="Go to">
        <div className="pal-in">
          <span className="pal-glass" aria-hidden="true">⌕</span>
          <input
            ref={inputRef}
            value={query}
            onChange={e => { setQuery(e.target.value); setActive(0) }}
            onKeyDown={onKeyDown}
            role="combobox"
            aria-expanded="true"
            aria-controls="pal-list"
            aria-activedescendant={current ? `pal-${current.id}` : undefined}
            aria-autocomplete="list"
            aria-label="Search tabs, inputs, glossary and actions"
            placeholder="Search tabs, inputs, glossary and actions…"
          />
          <span className="pal-kbd">esc</span>
        </div>
        <div className="pal-list" id="pal-list" role="listbox" ref={listRef} aria-label="Results">
          {results.length === 0 && <div className="pal-empty">No matches</div>}
          {results.map((e, i) => {
            const head = i === 0 || results[i - 1]!.kind !== e.kind ? <div className="pal-grp" role="presentation">{PALETTE_KIND_LABELS[e.kind]}</div> : null
            const selected = e === current
            return (
              <React.Fragment key={e.id}>
                {head}
                <div
                  id={`pal-${e.id}`}
                  role="option"
                  aria-selected={selected}
                  className={`pal-it${selected ? ' sel' : ''}`}
                  onMouseMove={() => setActive(i)}
                  onClick={() => onRun(e)}
                >
                  <span className="pal-ic" aria-hidden="true">{KIND_ICON[e.kind]}</span>
                  <span>{e.label}<small>{e.sub}</small></span>
                  {selected && <span className="pal-kbd" aria-hidden="true">↵</span>}
                </div>
              </React.Fragment>
            )
          })}
        </div>
        <div className="pal-foot" aria-hidden="true">
          <span><span className="pal-kbd">↑</span> <span className="pal-kbd">↓</span> move</span>
          <span><span className="pal-kbd">↵</span> open</span>
          <span>An input opens its section and flashes the field</span>
        </div>
      </div>
    </div>
  )
}
