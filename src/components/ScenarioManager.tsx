import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { FireInputs, ScenarioMeta } from '../types/index'
import { fmtK, fmtWholePct, fmtAge } from '../format/index'
import { MAX_LABEL_CHARS } from '../constants/financial'
import { metricsOf, formatDate, useScenarioMetrics } from './scenarioMetrics'
import { CHIP_TONE, fundedTone } from '../utils/fundedTone'
import { Dialog } from './Dialog'
import { BinIcon } from './BinIcon'
import { BEFORE_SS } from '../utils/terms'

// A compact, computed one-liner for a set of inputs (the "will save" line, and the
// What-If/Compare label tests that pin it to the same numbers).
export function summaryOf(data: FireInputs): string {
  const m = metricsOf(data)
  if (!m) return `Retirement age not set · ${fmtK(data.annualSpend || 0)}/yr spend`
  return `Retire ${fmtAge(m.retireAge)} · ${fmtK(m.annualSpend)}/yr spend · ${fmtWholePct(m.pctFunded)} funded at retirement, ${BEFORE_SS}`
}

const UNDO_MS = 7000

interface ScenarioManagerProps {
  scenarios: ScenarioMeta[]
  activeScenario: ScenarioMeta | null
  edited: boolean
  currentInputs: FireInputs
  onSave: (name: string, description?: string) => Promise<void>
  onLoad: (id: number) => Promise<void>
  onUpdate: (id: number, name: string, description?: string) => Promise<void>
  onRename: (id: number, name: string, description?: string) => Promise<void>
  onDuplicate: (id: number, name: string) => Promise<number>
  onDelete: (id: number) => Promise<void>
  /** Opens Compare on the scenario being worked from and the plan as edited since. Absent when Compare is switched off. */
  onCompareWith?: (id: number) => void
  onDismiss: () => void
}

export function ScenarioManager({ scenarios, activeScenario, edited, currentInputs, onSave, onLoad, onUpdate, onRename, onDuplicate, onDelete, onCompareWith, onDismiss }: ScenarioManagerProps): React.JSX.Element {
  const [saving, setSaving] = useState(false)
  const [newName, setNewName] = useState('')
  const [newDesc, setNewDesc] = useState('')
  const [busy, setBusy] = useState(false)
  const [query, setQuery] = useState('')
  const [renamingId, setRenamingId] = useState<number | null>(null)
  const [renameDraft, setRenameDraft] = useState('')
  const [renameDescDraft, setRenameDescDraft] = useState('')
  const [justUpdated, setJustUpdated] = useState(false)
  const [pendingDelete, setPendingDelete] = useState<{ id: number; name: string } | null>(null)
  const pendingRef = useRef<{ id: number; timer: ReturnType<typeof setTimeout> } | null>(null)
  const onDeleteRef = useRef(onDelete)
  const newNameRef = useRef<HTMLInputElement>(null)
  const renameInputRef = useRef<HTMLInputElement>(null)

  useEffect(() => { onDeleteRef.current = onDelete }, [onDelete])

  // A delete is only hidden for UNDO_MS; the file write happens when the timer runs out, another
  // delete starts, the dialog closes, or the app quits (pagehide/beforeunload, best effort like
  // the inputs flush in store.ts) — so Undo never has to re-create a scenario.
  function commitPendingDelete() {
    const p = pendingRef.current
    if (!p) return
    clearTimeout(p.timer)
    pendingRef.current = null
    setPendingDelete(null)
    void onDeleteRef.current(p.id)
  }
  const commitPendingRef = useRef(commitPendingDelete)
  useEffect(() => { commitPendingRef.current = commitPendingDelete })
  useEffect(() => {
    const flush = () => commitPendingRef.current()
    window.addEventListener('pagehide', flush)
    window.addEventListener('beforeunload', flush)
    return () => {
      window.removeEventListener('pagehide', flush)
      window.removeEventListener('beforeunload', flush)
      flush()
    }
  }, [])

  const metrics = useScenarioMetrics(scenarios)

  const cancelOrClose = useCallback(() => {
    if (renamingId != null) setRenamingId(null)
    else if (saving) setSaving(false)
    else onDismiss()
  }, [onDismiss, renamingId, saving])

  useEffect(() => {
    if (renamingId != null) setTimeout(() => renameInputRef.current?.select(), 30)
  }, [renamingId])

  useEffect(() => {
    if (saving) newNameRef.current?.focus()
  }, [saving])

  const willSave = useMemo(() => (saving ? summaryOf(currentInputs) : ''), [saving, currentInputs])

  const active = activeScenario && activeScenario.id !== pendingDelete?.id ? activeScenario : null

  function startSave() {
    setRenamingId(null)
    setNewName('')
    setNewDesc('')
    setSaving(true)
  }

  async function handleSaveNew() {
    const name = newName.trim()
    if (!name || busy) return
    setBusy(true)
    try {
      await onSave(name, newDesc.trim() || undefined)
      onDismiss()
    } catch {
      // The storage layer reports a failed write itself; keep the form open so the name isn't lost.
    } finally {
      setBusy(false)
    }
  }

  async function handleUpdate() {
    if (!active || busy) return
    setBusy(true)
    try {
      await onUpdate(active.id, active.name, active.description)
      setJustUpdated(true)
      setTimeout(() => setJustUpdated(false), 1600)
    } catch {
      // Reported by the storage layer; the button just becomes usable again.
    } finally {
      setBusy(false)
    }
  }

  async function handleLoad(id: number) {
    if (busy) return
    setBusy(true)
    try {
      await onLoad(id)
      onDismiss()
    } catch {
      // The banner says why the plan was kept; the list stays open.
    } finally {
      setBusy(false)
    }
  }

  function startRename(s: ScenarioMeta) {
    setSaving(false)
    setRenamingId(s.id)
    setRenameDraft(s.name)
    setRenameDescDraft(s.description ?? '')
  }

  async function commitRename(id: number) {
    const name = renameDraft.trim()
    const description = renameDescDraft.trim() || undefined
    setRenamingId(null)
    if (!name) return
    const current = scenarios.find(s => s.id === id)
    if (current && current.name === name && (current.description ?? '') === (description ?? '')) return
    await onRename(id, name, description)
  }

  async function handleDuplicate(s: ScenarioMeta) {
    if (busy) return
    setBusy(true)
    try {
      const newId = await onDuplicate(s.id, `${s.name} copy`)
      setSaving(false)
      setRenamingId(newId)
      setRenameDraft(`${s.name} copy`)
      setRenameDescDraft(s.description ?? '')
    } catch {
      // Reported by the storage layer.
    } finally {
      setBusy(false)
    }
  }

  function requestDelete(s: ScenarioMeta) {
    commitPendingDelete()
    setRenamingId(null)
    setPendingDelete({ id: s.id, name: s.name })
    pendingRef.current = { id: s.id, timer: setTimeout(() => commitPendingRef.current(), UNDO_MS) }
  }

  function undoDelete() {
    const p = pendingRef.current
    if (p) clearTimeout(p.timer)
    pendingRef.current = null
    setPendingDelete(null)
  }

  const q = query.trim().toLowerCase()
  const visible = scenarios.filter(s => s.id !== pendingDelete?.id)
  const filtered = q
    ? visible.filter(s => s.name.toLowerCase().includes(q) || (s.description ?? '').toLowerCase().includes(q))
    : visible

  return (
    <Dialog
      title="Scenarios"
      sub="Save, load, and manage named snapshots of your plan"
      className="scenario-modal"
      onClose={onDismiss}
      onEscape={cancelOrClose}
      extra={visible.length > 0 && (
        <input
          className="scenario-search-input"
          type="text"
          placeholder="Search scenarios…"
          aria-label="Search scenarios"
          value={query}
          onChange={e => setQuery(e.target.value)}
        />
      )}
    >
        <div className={`scenario-bar${active ? '' : ' empty'}`}>
          {active ? (
            <>
              <span className="scenario-loaded-dot" aria-hidden="true">●</span>
              <span className="scenario-loaded-label">Working from</span>
              <span className="scenario-loaded-name">{active.name}</span>
              {edited && <span className="scenario-chip warn">edited since load</span>}
              {edited && onCompareWith && (
                <button className="btn-link" onClick={() => onCompareWith(active.id)} title="Put the scenario beside the plan as you have edited it">
                  Compare with “<span className="scenario-bar-name">{active.name}</span>”
                </button>
              )}
            </>
          ) : (
            <span>Your inputs aren’t saved as a scenario yet.</span>
          )}
          <div className="scenario-bar-actions">
            {active && (
              <button
                className={`btn${justUpdated ? ' ok' : edited ? ' primary' : ''}`}
                onClick={handleUpdate}
                disabled={busy}
                title="Save your current inputs into the scenario you are working from"
              >
                {justUpdated ? '✓ Updated' : <>Update “<span className="scenario-bar-name">{active.name}</span>”</>}
              </button>
            )}
            <button className={`btn${active ? '' : ' primary'}`} onClick={startSave} disabled={saving}>
              + Save as new…
            </button>
          </div>
        </div>

        <div className="scenario-row scenario-cols" aria-hidden="true">
          <span>Scenario</span>
          <span>Retire</span>
          <span>Spend</span>
          <span>Funded at retirement, before SS</span>
          <span>Saved</span>
          <span />
        </div>

        <div className="scenario-body wizard-modal-body">
          {saving && (
            <div className="scenario-new">
              <div className="scenario-new-summary">
                <span className="scenario-new-label">New scenario</span>
                <span>{willSave}</span>
              </div>
              <div className="scenario-new-row">
                <input
                  ref={newNameRef}
                  className="scenario-name-input"
                  type="text"
                  placeholder="Name…"
                  aria-label="New scenario name"
                  maxLength={MAX_LABEL_CHARS}
                  value={newName}
                  onChange={e => setNewName(e.target.value)}
                  onKeyDown={e => { if (e.key === 'Enter') handleSaveNew() }}
                />
                <input
                  className="scenario-name-input scenario-desc-input"
                  type="text"
                  placeholder="Note (optional)…"
                  aria-label="New scenario note"
                  maxLength={MAX_LABEL_CHARS}
                  value={newDesc}
                  onChange={e => setNewDesc(e.target.value)}
                  onKeyDown={e => { if (e.key === 'Enter') handleSaveNew() }}
                />
                <button className="btn primary" onClick={handleSaveNew} disabled={!newName.trim() || busy}>Save</button>
                <button className="btn" onClick={() => setSaving(false)}>Cancel</button>
              </div>
            </div>
          )}

          {visible.length === 0 ? (
            !saving && <div className="scenario-empty">No saved scenarios yet — use “Save as new…” to capture your current inputs.</div>
          ) : filtered.length === 0 ? (
            <div className="scenario-empty">No scenarios match &ldquo;{query.trim()}&rdquo;.</div>
          ) : (
            filtered.map(s => {
              const isActive = active?.id === s.id
              const m = metrics.get(s.id)
              return (
                <div key={s.id} className={`scenario-row scenario-data${isActive ? ' active' : ''}`}>
                  {renamingId === s.id ? (
                    <div
                      className="scenario-row-edit"
                      onBlur={e => {
                        if (!e.currentTarget.contains(e.relatedTarget as Node)) commitRename(s.id)
                      }}
                    >
                      <input
                        ref={renameInputRef}
                        className="scenario-name-input"
                        type="text"
                        aria-label="Scenario name"
                        maxLength={MAX_LABEL_CHARS}
                        value={renameDraft}
                        onChange={e => setRenameDraft(e.target.value)}
                        onKeyDown={e => {
                          if (e.key === 'Enter') commitRename(s.id)
                          if (e.key === 'Escape') { e.stopPropagation(); setRenamingId(null) }
                        }}
                      />
                      <input
                        className="scenario-name-input scenario-desc-input"
                        type="text"
                        placeholder="Note (optional)…"
                        aria-label="Scenario note"
                        maxLength={MAX_LABEL_CHARS}
                        value={renameDescDraft}
                        onChange={e => setRenameDescDraft(e.target.value)}
                        onKeyDown={e => {
                          if (e.key === 'Enter') commitRename(s.id)
                          if (e.key === 'Escape') { e.stopPropagation(); setRenamingId(null) }
                        }}
                      />
                      <button className="scenario-item-action primary" onClick={() => commitRename(s.id)}>Done</button>
                    </div>
                  ) : (
                    <>
                      <div className="scenario-row-main">
                        <div className="scenario-row-name">
                          <span className="scenario-row-title">{s.name}</span>
                          {isActive && <span className="scenario-chip accent">Loaded</span>}
                        </div>
                        {s.description && <div className="scenario-row-note">{s.description}</div>}
                      </div>
                      <span className="scenario-cell">{m ? `Age ${fmtAge(m.retireAge)}` : '…'}</span>
                      <span className="scenario-cell">{m ? fmtK(m.annualSpend) : '…'}</span>
                      <span className="scenario-cell">
                        {m && <span className={`scenario-chip ${CHIP_TONE[fundedTone(m.pctFunded)]}`}>{fmtWholePct(m.pctFunded)}</span>}
                      </span>
                      <span className="scenario-cell dim">{formatDate(s.updatedAt)}</span>
                      <div className="scenario-row-actions">
                        <div className="scenario-row-tools">
                          <button className="scenario-item-action tool" onClick={() => startRename(s)} aria-label={`Rename ${s.name}`} title="Rename or edit the note">✎</button>
                          <button className="scenario-item-action tool" onClick={() => handleDuplicate(s)} aria-label={`Duplicate ${s.name}`} title="Duplicate">⧉</button>
                          <button className="scenario-item-action tool danger" onClick={() => requestDelete(s)} aria-label={`Delete ${s.name}`} title="Delete"><BinIcon /></button>
                        </div>
                        {!isActive && (
                          <button className="scenario-item-action primary load" onClick={() => { void handleLoad(s.id) }} disabled={busy} title="Load this scenario into your inputs">Load</button>
                        )}
                      </div>
                    </>
                  )}
                </div>
              )
            })
          )}
        </div>

        {pendingDelete && (
          <div className="scenario-toast" role="status">
            <span>Deleted “{pendingDelete.name}”</span>
            <button className="scenario-item-action primary" onClick={undoDelete}>Undo</button>
          </div>
        )}
    </Dialog>
  )
}
