import React, { useEffect, useMemo, useRef } from 'react'
import { CloseButton } from '../components/Dialog'
import { PanelResults } from '../components/HeadlineResults'
import { formatNodeValue } from './sources'
import { lookupFieldDef } from '../tabs/inputFields'
import { FieldCell, SwitchControl } from '../tabs/inputs/ledger/LedgerRow'
import { keyHome, type InputKey } from '../tabs/inputs/sections'
import { TAB_INPUTS, type TabInputField, type TabInputRow } from '../tabs/tabInputs'
import { TAB_TITLES, isTabEnabled } from '../tabsManifest'
import type { FireInputs, FireStore } from '../types/index'
import { getInputWarnings } from '../utils/planWarnings'
import { describeKey } from './labels'
import { useTrace } from './TraceContext'


const formatRow = (f: TabInputField, I: FireInputs): string => {
  const v = I[f.key]
  if (f.bool) return v ? 'Yes' : 'No'
  if (f.type === 'text') return String(v || '—')
  const n = typeof v === 'number' ? v : Number(v) || 0
  return formatNodeValue(n, f.type === 'dollar' ? 'dollar' : f.type === 'pct' ? 'pct' : 'age')
}

/** `heading` is also the name a row's label starts with in a person's group, which the heading already says. */
interface RowGroup { heading: string | null; rows: TabInputRow[]; person?: boolean }

// With a partner the list splits by person, since the panel is too narrow for the old side-by-side columns.
function groupRows(rows: TabInputRow[], I: FireInputs): RowGroup[] {
  if (I.p2Enabled === 0) return [{ heading: null, rows }]
  const person = (r: TabInputRow): 'p1' | 'p2' | null => {
    const m = r.kind === 'field' ? /^p([12])[A-Z0-9]/.exec(r.key) : null
    return m ? (m[1] === '1' ? 'p1' : 'p2') : null
  }
  const groups: RowGroup[] = [
    { heading: 'Shared', rows: rows.filter(r => person(r) === null) },
    { heading: I.p1Name || 'Person 1', rows: rows.filter(r => person(r) === 'p1'), person: true },
    { heading: I.p2Name || 'Person 2', rows: rows.filter(r => person(r) === 'p2'), person: true },
  ].filter(g => g.rows.length > 0)
  return groups.length === 1 ? [{ heading: null, rows }] : groups
}

// "Alex retire age" under the Alex heading reads "Retire age".
function withoutName(label: string, name: string): string {
  if (!label.startsWith(`${name} `)) return label
  const rest = label.slice(name.length + 1)
  return rest.charAt(0).toUpperCase() + rest.slice(1)
}

/** A value of its own is changed right here. A list, or a value worked out from another input, opens where it is entered. */
function InputRow({ row, I, update, shown }: { row: TabInputRow; I: FireInputs; update: FireStore['update']; shown: string }): React.JSX.Element {
  const t = useTrace()!
  const key = row.editKey ?? (row.kind === 'field' ? row.key : null)
  const to = key && describeKey(I, key)
  const reachable = !!to && !(to.host && !isTabEnabled(to.host))
  const tip = row.kind === 'field' && row.tip && <div className="ti-tip">{row.tip}</div>

  if (row.kind === 'field' && !row.editKey && reachable) {
    if (row.bool) return (
      <div className="ti-row ti-field">
        <span className="ti-label">{shown}</span>
        <SwitchControl fieldKey={row.key as InputKey} ariaLabel={row.label} inputs={I} update={update} />
        {tip}
      </div>
    )
    return (
      <div className="ti-row ti-field">
        <span className="ti-label">{shown}</span>
        <FieldCell fieldKey={row.key as InputKey} type={row.type} ariaLabel={row.label} empty={lookupFieldDef(row.key)?.empty} inputs={I} update={update} />
        {tip}
      </div>
    )
  }
  return (
    <div className="ti-row">
      <div className="ti-static">
        <span className="ti-label">{shown}</span>
        <span className="ti-value">{row.kind === 'field' ? formatRow(row, I) : row.value}</span>
        {reachable && (
          <button type="button" className="trace-link" aria-label={`Edit ${row.label}`} onClick={() => t.leave(to.host ?? 'inputs', to.host ? undefined : to.target, to.key, ...(row.kind === 'stat' && row.item !== undefined ? [row.item] : []))}>Edit →</button>
        )}
      </div>
      {tip}
    </div>
  )
}

function Panel({ tab, update }: { tab: string; update: FireStore['update'] }): React.JSX.Element {
  const t = useTrace()!
  const { liveInputs: I, closeInputs } = t
  const ref = useRef<HTMLElement>(null)
  const rows = useMemo(() => TAB_INPUTS[tab](I), [tab, I])
  const warnings = useMemo(() => {
    const sections = new Set(rows.flatMap(r => (r.kind === 'field' ? [keyHome(r.editKey ?? r.key)?.sectionId] : [])))
    return getInputWarnings(I).filter(w => sections.has(w.section))
  }, [rows, I])

  useEffect(() => { ref.current?.focus({ preventScroll: true }) }, [])

  // The tab stays usable, so Escape is the panel's only from inside it, or with nothing else focused. Whose it is gets
  // decided as the key goes down, before a dialog closing on the same press can move the focus back in here.
  useEffect(() => {
    let mine = false
    const decide = (e: KeyboardEvent): void => {
      const at = document.activeElement
      mine = e.key === 'Escape' && !document.querySelector('[aria-modal="true"]')
        && (!at || at === document.body || at.id === 'main-content' || !!ref.current?.contains(at))
    }
    const act = (e: KeyboardEvent): void => { if (mine && !e.defaultPrevented) closeInputs() }
    document.addEventListener('keydown', decide, true)
    document.addEventListener('keydown', act)
    return () => {
      document.removeEventListener('keydown', decide, true)
      document.removeEventListener('keydown', act)
    }
  }, [closeInputs])

  const title = TAB_TITLES[tab] ?? tab
  return (
    <aside ref={ref} className="tab-inputs-panel" aria-label={`Inputs for ${title}`} tabIndex={-1}>
      <div className="ti-head">
        <div className="ti-head-top">
          <div>
            <div className="trace-kicker">Inputs for this tab</div>
            <h2 className="ti-title">{title}</h2>
          </div>
          <CloseButton onClick={() => closeInputs()} label="Close inputs" />
        </div>
        <PanelResults inputs={I} />
      </div>
      {warnings.length > 0 && (
        <section className="trace-sec">
          <h3 className="trace-h">Needs attention</h3>
          {warnings.map(w => (
            <div key={w.message}>
              <div className="trace-check bad">{w.message}</div>
              {w.action?.tab && isTabEnabled(w.action.tab) && (
                <button type="button" className="trace-link" onClick={() => t.leave(w.action!.tab!, w.action!.section, w.action!.field)}>{w.action.label}</button>
              )}
            </div>
          ))}
        </section>
      )}
      {groupRows(rows, I).map(g => (
        <section className="trace-sec" key={`${tab}:${g.heading ?? 'all'}`}>
          {g.heading && <h3 className="trace-h">{g.heading}</h3>}
          {g.rows.map((r, i) => <InputRow key={r.kind === 'field' ? r.key : `${i}:${r.label}`} row={r} I={I} update={update} shown={g.person ? withoutName(r.label, g.heading!) : r.label} />)}
        </section>
      ))}
    </aside>
  )
}

/**
 * The values the tab on screen runs on, beside it and live. It follows the tab, and closes on one that lists none.
 * `blocked` closes it too: the Setup Wizard and the tour each need the whole window.
 */
export function TabInputsPanel({ tab, update, blocked = false }: { tab: string; update: FireStore['update']; blocked?: boolean }): React.JSX.Element | null {
  const t = useTrace()
  const listed = tab in TAB_INPUTS
  const stale = !!t?.inputsOpen && (!listed || blocked)
  const closeInputs = t?.closeInputs
  useEffect(() => { if (stale) closeInputs?.(false) }, [stale, closeInputs])
  return t?.inputsOpen && !stale ? <Panel tab={tab} update={update} /> : null
}

/** The button that opens the current tab's inputs. Fixed to the corner, so it is rendered once, outside the tab. */
export function TabInputsPill({ tab }: { tab: string }): React.JSX.Element | null {
  const t = useTrace()
  const rows = t && TAB_INPUTS[tab]?.(t.liveInputs)
  if (!t || !rows) return null
  const count = rows.filter(r => r.kind === 'field').length
  return (
    <button
      type="button"
      className={`tab-inputs-pill${t.inputsOpen ? ' under-panel' : ''}`}
      data-tour="tab-inputs-pill"
      aria-label={`View inputs for ${TAB_TITLES[tab] ?? tab} (${count})`}
      aria-expanded={t.inputsOpen}
      onClick={e => t.openInputs(e.currentTarget)}
    >
      ⚙ Tab inputs <span className="tab-inputs-n" aria-hidden="true">{count}</span>
    </button>
  )
}

/** The app's frame. While the panel is docked, `inputs-docked` moves the layout's breakpoints by the width it takes. */
export function AppFrame({ children }: { children: React.ReactNode }): React.JSX.Element {
  return <div className={`app${useTrace()?.inputsOpen ? ' inputs-docked' : ''}`}>{children}</div>
}
