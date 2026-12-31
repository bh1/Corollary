import React, { useRef, useState, useEffect, useImperativeHandle } from 'react'
import { useCheckInHistory } from '../hooks/useCheckInHistory'
import type { CheckInHistory } from '../types/index'
import type { ScenarioMeta, FireInputs, FireStore } from '../types/index'
import { Tooltip } from './Tooltip'
import { DEF, dollarYear } from '../state/defaults'
import { describeFields } from '../state/sanitize'
import { isSampleDerived } from '../state/replacePlan'
import { historyEvent, useInputsStore, flushPendingSave } from '../state/store'
import { changeText } from '../tabs/inputs/ledger/lastChange'
import { paletteShortcut } from '../utils/platform'
import { TAB_KEYS, getInputsSectionLabels } from '../tabs/inputFields'
import { CHECK_FOR_UPDATES, checkForUpdate, ISSUES_PAGE_URL, type UpdateCheckResult } from '../utils/updateCheck'
import { APP_MESSAGE } from '../utils/appMessage'
import { TAB_TITLES } from '../tabsManifest'
import type { WorkingFrom } from '../tabs/compare/rows'
import { ReturnModelChip } from './ReturnModelSwitch'
import { Dialog } from './Dialog'

type Theme = 'dark' | 'light'

const THEMES: { id: Theme; label: string }[] = [
  { id: 'dark',  label: 'Dark'  },
  { id: 'light', label: 'Light' },
]

/** What the command palette and the undo keys ask of the top bar, which owns the file picker and the messages. */
export interface TopBarActions {
  exportPlan: () => void
  importPlan: () => void
  undo: () => void
  redo: () => void
}

interface ToastLink {
  label: string
  /** A button opens a link, or runs an action (Install and restart). */
  url?: string
  run?: () => void
  /** For an action that only fits the plan as it is now: once this turns false the button goes. */
  valid?: () => boolean
}

interface TopBarProps {
  ref?: React.Ref<TopBarActions>
  activeTab: string
  /** The tab on screen, which trails `activeTab` while the one just clicked is being prepared. */
  shownTab?: string
  onNav: (tab: string) => void
  onExport: FireStore['exportJSON']
  onReadImport: FireStore['readImport']
  onApplyImport: FireStore['applyImport']
  onClearBackups: FireStore['clearBackups']
  onEraseAll: FireStore['eraseAll']
  currentYear: number
  scenarios: ScenarioMeta[]
  /** The scenario the plan on screen was loaded from or saved to, named beside the page title. */
  workingFrom?: WorkingFrom | null
  onOpenSearch?: () => void
  onOpenScenarios: () => void
  onOpenCompare?: () => void
  onOpenReport: () => void
  theme: Theme
  onThemeChange: (t: Theme) => void
  inputs: FireInputs
  reset: FireStore['reset']
}

const undoLink = (id: number): ToastLink => ({
  label: 'Undo',
  valid: () => useInputsStore.getState().lastChange?.id === id,
  run: () => useInputsStore.getState().undoLastChange(),
})
const redoLink = (id: number): ToastLink => ({
  label: 'Redo',
  valid: () => {
    const { undoneChanges } = useInputsStore.getState()
    return undoneChanges[undoneChanges.length - 1]?.change.id === id
  },
  run: () => useInputsStore.getState().redoChange(),
})
/** Undo for the change just made. */
const undoLatest = (): ToastLink | null => {
  const id = useInputsStore.getState().lastChange?.id
  return id === undefined ? null : undoLink(id)
}

const openInBrowser = (url: string): void => {
  import('@tauri-apps/plugin-opener').then(m => m.openUrl(url)).catch(() => {})
}

export function TopBar({ ref, activeTab, shownTab = activeTab, onNav, onExport, onReadImport, onApplyImport, onClearBackups, onEraseAll, currentYear, scenarios, workingFrom = null, onOpenSearch, onOpenScenarios, onOpenCompare, onOpenReport, theme, onThemeChange, inputs, reset }: TopBarProps): React.JSX.Element {
  const fileRef = useRef<HTMLInputElement>(null)
  const saveError = useInputsStore(s => s.saveError)
  const storageNotice = useInputsStore(s => s.storageNotice)
  const setStorageNotice = useInputsStore(s => s.setStorageNotice)
  const [toast, setToast] = useState('')
  const [pendingImport, setPendingImport] = useState<{ fileName: string; inputs: FireInputs; dropped: string[]; changed: string[]; history?: CheckInHistory; newer?: true } | null>(null)
  const checkIns = useCheckInHistory()
  const historyCount = checkIns.history?.checkIns.length ?? 0
  const [replaceHistory, setReplaceHistory] = useState(false)
  const [deleteHistoryToo, setDeleteHistoryToo] = useState(false)
  const [toastVisible, setToastVisible] = useState(false)
  const [clearBackupsOpen, setClearBackupsOpen] = useState(false)
  const [eraseOpen, setEraseOpen] = useState(false)
  const [toastLink, setToastLink] = useState<ToastLink | null>(null)
  const showToast = (message: string, link: ToastLink | null = null) => { setToast(message); setToastLink(link); setToastVisible(true) }
  // Every step can be undone from anywhere, and a sample or a scenario replaces the plan from another screen, so the
  // messages about both are made here. An offer names one change and goes once that change is no longer the latest.
  const sayRef = useRef(showToast)
  useEffect(() => { sayRef.current = showToast })
  useEffect(() => useInputsStore.subscribe((s, prev) => {
    if (s.lastChange === prev.lastChange && s.undoneChanges === prev.undoneChanges) return
    const event = historyEvent(s, prev)
    const text = event && changeText(event.change, event.after)
    if (event?.how === 'undo') sayRef.current(`Undone: ${text}${event.change.replaced ? '. Your previous plan is back' : ''} ✓`, redoLink(event.change.id))
    else if (event?.how === 'redo') sayRef.current(`Redone: ${text} ✓`, undoLink(event.change.id))
    else if (event?.change.replaced) sayRef.current(`${text} ✓`, undoLink(event.change.id))
    else setToastLink(link => (link?.valid && !link.valid() ? null : link))
  }), [])
  const undo = () => {
    const { lastChange, undoLastChange } = useInputsStore.getState()
    if (lastChange) undoLastChange()
    else showToast('Nothing to undo')
  }
  const redo = () => {
    const { undoneChanges, redoChange } = useInputsStore.getState()
    if (undoneChanges.length > 0) redoChange()
    else showToast('Nothing to redo')
  }
  useImperativeHandle(ref, () => ({ exportPlan: () => { void handleExport() }, importPlan: () => fileRef.current?.click(), undo, redo }))
  const [settingsOpen, setSettingsOpen] = useState(false)
  const settingsRef = useRef<HTMLDivElement>(null)
  const settingsButtonRef = useRef<HTMLButtonElement>(null)
  // The menu item that opens a dialog is gone once the menu closes, so the Settings button holds focus for the dialog to return.
  const fromSettings = (open: () => void) => { settingsButtonRef.current?.focus(); setSettingsOpen(false); open() }
  const sectionLabels = getInputsSectionLabels(inputs)
  const p2on = Number(inputs.p2Enabled) !== 0
  // Reset flow: the menu's Reset or delete page picks a target (a section, or everything), then the same confirm
  // dialog as the delete actions names it. resetTarget is a TAB_KEYS section id, or 'all'.
  const [dangerOpen, setDangerOpen] = useState(false)
  const showInputs = () => { if (activeTab !== 'inputs') onNav('inputs') }
  const [resetMenuOpen, setResetMenuOpen] = useState(false)
  const [resetTarget, setResetTarget] = useState<string | null>(null)
  const resetLabel = resetTarget ? sectionLabels[resetTarget] ?? resetTarget : ''

  useEffect(() => {
    if (!toastVisible) return
    const t = setTimeout(() => setToastVisible(false), toastLink ? 10000 : toast.length > 40 ? 6000 : 2200)
    return () => clearTimeout(t)
  }, [toast, toastLink, toastVisible])

  async function handleCheckForUpdates() {
    setSettingsOpen(false)
    showToast('Checking for updates…')
    const result = await checkForUpdate()
    if (result.status === 'updateAvailable' && result.install) showToast(`Version ${result.latestVersion} is available`, { label: 'Install and restart', run: () => { void installUpdate(result) } })
    else if (result.status === 'updateAvailable') showToast(`Version ${result.latestVersion} is available`, { label: 'Download', url: result.releaseUrl })
    else if (result.status === 'upToDate') showToast('You’re on the latest version ✓')
    else showToast('Couldn’t check for updates — the releases page couldn’t be reached.')
  }

  async function installUpdate(result: UpdateCheckResult) {
    const downloading = (fraction: number | null) => showToast(`Downloading version ${result.latestVersion}…${fraction === null ? '' : ` ${Math.round(fraction * 100)}%`}`)
    downloading(null)
    // The app restarts as soon as the update is in, so an edit still waiting for its debounced save is written first.
    await flushPendingSave()
    const unsaved = useInputsStore.getState().saveError
    if (unsaved) {
      showToast(`Not updating: your latest changes couldn’t be saved (${unsaved}).`)
      return
    }
    try {
      await result.install!(downloading)
    } catch (err) {
      showToast(`Couldn’t install the update: ${err instanceof Error ? err.message : String(err)}`, { label: 'Open releases page', url: result.releaseUrl })
    }
  }

  useEffect(() => {
    const onMessage = (e: Event) => { setToast((e as CustomEvent<string>).detail); setToastLink(null); setToastVisible(true) }
    window.addEventListener(APP_MESSAGE, onMessage)
    return () => window.removeEventListener(APP_MESSAGE, onMessage)
  }, [])

  const checkForUpdatesRef = useRef(handleCheckForUpdates)
  useEffect(() => { checkForUpdatesRef.current = handleCheckForUpdates })
  useEffect(() => {
    const onAsked = () => { void checkForUpdatesRef.current() }
    window.addEventListener(CHECK_FOR_UPDATES, onAsked)
    return () => window.removeEventListener(CHECK_FOR_UPDATES, onAsked)
  }, [])

  // Collapse the reset picker whenever the Settings menu itself closes, from
  // any cause (outside click, Escape, another menu item), so it never reopens mid-flow. The
  // section list shows on the Inputs tab, so what is being reset is in view, and leaving that tab collapses it.
  if (!settingsOpen && dangerOpen) setDangerOpen(false)
  if ((!settingsOpen || activeTab !== 'inputs') && resetMenuOpen) setResetMenuOpen(false)

  useEffect(() => {
    if (!settingsOpen) return
    function handleClick(e: MouseEvent) {
      if (settingsRef.current && !settingsRef.current.contains(e.target as Node)) {
        setSettingsOpen(false)
      }
    }
    function handleKey(e: KeyboardEvent) {
      if (e.key !== 'Escape') return
      setSettingsOpen(false)
      settingsButtonRef.current?.focus()
    }
    document.addEventListener('mousedown', handleClick)
    document.addEventListener('keydown', handleKey)
    return () => {
      document.removeEventListener('mousedown', handleClick)
      document.removeEventListener('keydown', handleKey)
    }
  }, [settingsOpen])

  async function handleImport(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0]
    e.target.value = ''
    setSettingsOpen(false)
    if (!file) return
    try {
      const parsed = await onReadImport(file)
      if (parsed.ok) {
        setReplaceHistory(false)
        setPendingImport({ fileName: file.name, inputs: parsed.inputs, dropped: parsed.dropped, changed: [...new Set((parsed.changed ?? []).map(c => c.key))], ...(parsed.history ? { history: parsed.history } : {}), ...(parsed.newer ? { newer: parsed.newer } : {}) })
      }
      else showToast(`Import failed: ${parsed.error}`)
    } catch (err) {
      showToast(`Import failed: ${err instanceof Error ? err.message : String(err)}`)
    }
  }

  async function confirmClearBackups() {
    setClearBackupsOpen(false)
    try {
      const res = await onClearBackups()
      showToast(res.ok ? `Deleted ${res.removed} backup file${res.removed === 1 ? '' : 's'} ✓` : `Backup copies were not deleted: ${res.reason}`)
    } catch (err) {
      showToast(`Couldn’t delete backup copies: ${err instanceof Error ? err.message : String(err)}`)
    }
  }

  async function confirmErase() {
    setEraseOpen(false)
    try {
      await onEraseAll()
      window.location.reload()
    } catch (err) {
      showToast(`Your data was not fully deleted: ${err instanceof Error ? err.message : String(err)}`)
    }
  }

  async function confirmImport() {
    if (!pendingImport) return
    const { inputs: imported, dropped, changed, history } = pendingImport
    setPendingImport(null)
    try {
      await onApplyImport(imported)
      const undoImport = undoLatest()
      if (history && replaceHistory) {
        try {
          await checkIns.replaceFromImport(history)
        } catch (err) {
          showToast(`Plan imported, but your check-ins were not replaced: ${err instanceof Error ? err.message : String(err)}`)
          return
        }
      }
      const parts = [
        dropped.length > 0 && `${dropped.length} field${dropped.length === 1 ? '' : 's'} ignored (${describeFields(dropped)})`,
        changed.length > 0 && `${changed.length} adjusted (${describeFields(changed)})`,
      ].filter(Boolean)
      showToast(`Imported ✓${parts.length ? ` — ${parts.join(', ')}` : ''}`, undoImport)
    } catch (err) {
      showToast(`Import failed, your plan was not changed: ${err instanceof Error ? err.message : String(err)}`)
    }
  }

  async function handleExport(includeHistory = false) {
    setSettingsOpen(false)
    try {
      if ((await onExport(includeHistory)) === 'saved') showToast(includeHistory ? 'Exported with check-ins ✓' : 'Exported ✓')
    } catch (err) {
      showToast(`Export failed: ${err instanceof Error ? err.message : String(err)}`)
    }
  }

  // Actually performs whatever resetTarget was confirmed — 'all' clears every input via the
  // store's own reset(), any other value is a TAB_KEYS section id cleared in one step.
  async function performReset() {
    if (resetTarget === 'all') {
      const historyToo = deleteHistoryToo && historyCount > 0
      closeReset()
      try {
        await reset()
      } catch {
        return
      }
      const undoReset = undoLatest()
      if (historyToo) {
        void checkIns.deleteAll().then(() => showToast('All inputs reset and check-ins deleted. Copies are kept in the app-data folder.', undoReset), err => showToast(`Inputs reset, but check-ins were not deleted: ${err instanceof Error ? err.message : String(err)}`))
      } else showToast('All inputs reset to defaults ✓', undoReset)
      return
    } else if (resetTarget) {
      const label = sectionLabels[resetTarget] ?? resetTarget
      const defaults = Object.fromEntries((TAB_KEYS[resetTarget] ?? []).map(key => [key, DEF[key]])) as Partial<FireInputs>
      const { applyMany, lastChange } = useInputsStore.getState()
      // Clearing one section says nothing about how old the balances left in the other are.
      applyMany({ ...defaults, balancesYear: inputs.balancesYear }, `${label} reset to defaults`)
      const changed = useInputsStore.getState().lastChange !== lastChange
      showToast(`${label} reset to defaults ✓`, changed ? undoLatest() : null)
    }
    closeReset()
  }

  function closeReset() {
    setResetTarget(null)
    setDeleteHistoryToo(false)
  }

  return (
    <>
      <header className={`topbar${workingFrom ? ' has-scenario' : ''}`}>
        <div>
          <div className="topbar-heading">
            <h1 className="topbar-title" id="page-title">{TAB_TITLES[shownTab] || shownTab}</h1>
            {isSampleDerived(inputs) && (
              <Tooltip text="Most of this plan is still the sample couple's. The results are theirs, not yours." fitContent>
                <span className="badge accent">Sample plan</span>
              </Tooltip>
            )}
            {workingFrom && (
              <button
                className={`badge topbar-scenario${workingFrom.edited ? ' amber' : ''}`}
                onClick={onOpenScenarios}
                title={workingFrom.edited ? `Your plan has changes that are not saved in “${workingFrom.name}”. Open Scenarios to update it.` : `Your plan matches the saved scenario “${workingFrom.name}”.`}
              >
                <span>Scenario: </span><span className="topbar-scenario-name">{workingFrom.name}</span>{workingFrom.edited && <span> · edited</span>}
              </button>
            )}
          </div>
          <div className="topbar-sub" title={`All values in ${dollarYear({ currentYear })} dollars · real, inflation-adjusted`}><span className="long">All values in {dollarYear({ currentYear })} dollars · real, inflation-adjusted</span><span className="short">In {dollarYear({ currentYear })} dollars</span></div>
        </div>
        <div className="topbar-actions">
          <ReturnModelChip tab={shownTab} />
          {onOpenSearch && (
            <button className="btn search-btn" data-tour="topbar-search" onClick={onOpenSearch} aria-label="Search">
              <span aria-hidden="true">⌕</span> <span className="search-btn-word">Search</span> <span className="pal-kbd" aria-hidden="true">{paletteShortcut()}</span>
            </button>
          )}
          <button
            className={`btn pill${activeTab === 'inputs' ? ' active' : ''}`}
            data-tour="topbar-inputs"
            onClick={() => onNav('inputs')}
          >
            ⚙ Inputs
          </button>
          {onOpenCompare && (
            <button className="btn" data-tour="topbar-compare" onClick={onOpenCompare}>
              ⇌ Compare
            </button>
          )}
          <div className="topbar-sep" />
          <button className="btn" data-tour="topbar-scenarios" onClick={onOpenScenarios}>
            ☰ Scenarios{scenarios.length > 0 ? ` (${scenarios.length})` : ''}
          </button>
          <div className="settings-dropdown" ref={settingsRef}>
            <button className="btn" ref={settingsButtonRef} data-tour="topbar-settings" onClick={() => setSettingsOpen(o => !o)}>
              Settings ▾
            </button>
            {settingsOpen && (
              <div className="settings-menu">
                {dangerOpen ? (
                  <>
                    <div className="menu-label danger">{resetMenuOpen ? 'Reset a section' : 'Reset or delete'}</div>
                    {resetMenuOpen ? (
                      <>
                        <button className="data-menu-item" onClick={() => setResetMenuOpen(false)}>‹ Back</button>
                        <button className="data-menu-item" onClick={() => fromSettings(() => setResetTarget('p1'))}>
                          Reset {sectionLabels.p1}
                        </button>
                        {p2on && (
                          <button className="data-menu-item" onClick={() => fromSettings(() => setResetTarget('p2'))}>
                            Reset {sectionLabels.p2}
                          </button>
                        )}
                        <button className="data-menu-item" onClick={() => fromSettings(() => setResetTarget('hh'))}>
                          Reset {sectionLabels.hh}
                        </button>
                        <button className="data-menu-item" onClick={() => fromSettings(() => setResetTarget('le'))}>
                          Reset {sectionLabels.le}
                        </button>
                        <button className="data-menu-item" onClick={() => fromSettings(() => setResetTarget('re'))}>
                          Reset {sectionLabels.re}
                        </button>
                        <button className="data-menu-item" onClick={() => fromSettings(() => setResetTarget('veh'))}>
                          Reset {sectionLabels.veh}
                        </button>
                      </>
                    ) : (
                      <>
                        <button className="data-menu-item" onClick={() => setDangerOpen(false)}>‹ Back</button>
                        <button className="data-menu-item" onClick={() => { showInputs(); setResetMenuOpen(true) }}>
                          Reset a section…
                        </button>
                        <button className="data-menu-item danger" onClick={() => fromSettings(() => { showInputs(); setResetTarget('all') })}>
                          Reset ALL inputs to defaults
                        </button>
                        <button className="data-menu-item danger" onClick={() => fromSettings(() => setClearBackupsOpen(true))}>
                          🗑 Delete backup copies…
                        </button>
                        <button className="data-menu-item danger" onClick={() => fromSettings(() => setEraseOpen(true))}>
                          🗑 Delete all my data…
                        </button>
                      </>
                    )}
                  </>
                ) : (
                <>
                <div className="menu-label">Theme</div>
                {THEMES.map(t => (
                  <button
                    key={t.id}
                    className={`theme-picker-item${theme === t.id ? ' active' : ''}`}
                    onClick={() => { onThemeChange(t.id); setSettingsOpen(false) }}
                  >
                    <span className="theme-picker-check">{theme === t.id ? '✓' : ''}</span>
                    {t.label}
                  </button>
                ))}
                <div className="menu-divider" />
                <div className="menu-label">Data</div>
                <button className="data-menu-item" onClick={() => fileRef.current?.click()}>
                  ⬆ Import JSON
                </button>
                <button className="data-menu-item" onClick={() => handleExport()}>
                  ⬇ Export JSON
                </button>
                {historyCount > 0 && (
                  <button className="data-menu-item" onClick={() => handleExport(true)}>
                    ⬇ Export JSON with check-ins
                  </button>
                )}
                <button className="data-menu-item" onClick={() => fromSettings(onOpenReport)}>
                  🖨 Plan summary (PDF)
                </button>
                <div className="menu-divider" />
                <div className="menu-label">Updates and help · version {__APP_VERSION__}</div>
                <Tooltip text="Makes one request to GitHub's releases page. This is the app's only network call." fitContent>
                  <button className="data-menu-item" onClick={handleCheckForUpdates}>
                    ⇪ Check for updates
                  </button>
                </Tooltip>
                <Tooltip text="Opens this project's issues page in your browser. Nothing about your plan is sent." fitContent>
                  <button className="data-menu-item" onClick={() => { setSettingsOpen(false); openInBrowser(ISSUES_PAGE_URL) }}>
                    ⚑ Report a problem
                  </button>
                </Tooltip>
                <div className="menu-divider" />
                <button className="data-menu-item danger" onClick={() => setDangerOpen(true)}>
                  Reset or delete…
                </button>
                </>
                )}
              </div>
            )}
          </div>
          <input
            ref={fileRef}
            type="file"
            accept=".json"
            style={{ display: 'none' }}
            onChange={handleImport}
          />
        </div>
      </header>
      {saveError && (
        <div className="storage-banner" role="alert">
          <span>Your latest changes could not be saved to disk ({saveError}). They are kept in this session and will be retried on your next edit.</span>
        </div>
      )}
      {storageNotice && (
        <div className="storage-banner" role="alert">
          <span>{storageNotice}</span>
          <button className="btn" onClick={() => setStorageNotice(null)}>Dismiss</button>
        </div>
      )}
      {clearBackupsOpen && (
        <Dialog title="Delete backup copies?" onClose={() => setClearBackupsOpen(false)}>
            <p className="dialog-text">
              This removes the previous-session backups, the copies kept before an upgrade or before unusable values were adjusted, any unreadable files that were set aside, and the copies kept when you imported or loaded a plan, reset your inputs or deleted check-ins. Your current plan, scenarios and check-ins are not touched.
            </p>
            <p className="dialog-text">
              Those copies are the only way back to a plan you replaced, to check-ins you deleted, or to your plan as it was before an upgrade. This can’t be undone. Copies held by your operating system’s own backups (such as Time Machine) are not affected.
            </p>
            <div className="dialog-foot end">
              <button className="btn" onClick={() => setClearBackupsOpen(false)}>Cancel</button>
              <button className="btn danger" onClick={confirmClearBackups}>Delete backup copies</button>
            </div>
        </Dialog>
      )}
      {eraseOpen && (
        <Dialog title="Delete all your data?" onClose={() => setEraseOpen(false)}>
            <p className="dialog-text">
              This deletes your plan, {scenarios.length > 0 ? `your ${scenarios.length} saved scenario${scenarios.length === 1 ? '' : 's'}` : 'saved scenarios'}, {historyCount > 0 ? `your ${historyCount} check-in${historyCount === 1 ? '' : 's'}` : 'check-ins'}, every backup copy and this app’s settings from this computer. Corollary then opens as if new.
            </p>
            <p className="dialog-text">
              This can’t be undone. Export anything you want to keep first. Files you exported yourself, and copies in your operating system’s own backups (such as Time Machine), are not affected.
            </p>
            <div className="dialog-foot end">
              <button className="btn" onClick={() => setEraseOpen(false)}>Cancel</button>
              <button className="btn" onClick={() => { void handleExport(historyCount > 0) }}>Export my plan</button>
              <button className="btn danger" onClick={() => { void confirmErase() }}>Delete all my data</button>
            </div>
        </Dialog>
      )}
      {resetTarget && (
        <Dialog title={resetTarget === 'all' ? 'Reset all inputs?' : `Reset ${resetLabel}?`} onClose={closeReset}>
            <p className="dialog-text">
              {resetTarget === 'all'
                ? 'This puts every input back to its default. A copy of your plan is kept in the app-data folder.'
                : `This puts every input in ${resetLabel} back to its default. Your other inputs are not touched.`}
            </p>
            {resetTarget === 'all' && historyCount > 0 && (
              <label className="menu-check">
                <input type="checkbox" checked={deleteHistoryToo} onChange={e => setDeleteHistoryToo(e.target.checked)} />
                {`Also delete check-in history (${historyCount} check-in${historyCount === 1 ? '' : 's'})`}
              </label>
            )}
            <div className="dialog-foot end">
              <button className="btn" onClick={closeReset}>Cancel</button>
              <button className="btn danger" onClick={() => { void performReset() }}>{resetTarget === 'all' ? 'Reset all inputs' : `Reset ${resetLabel}`}</button>
            </div>
        </Dialog>
      )}
      {pendingImport && (
        <Dialog title="Replace current plan?" onClose={() => setPendingImport(null)}>
            <p className="dialog-text">
              Importing <strong>{pendingImport.fileName}</strong> replaces every input in your current plan. A backup of the current plan is kept in the app-data folder first.
              {pendingImport.newer && ' It was saved by a newer version of Corollary, so anything this version doesn’t know will be missing.'}
              {pendingImport.dropped.length > 0 && ` ${pendingImport.dropped.length} field${pendingImport.dropped.length === 1 ? '' : 's'} in the file can’t be used and will be ignored (${describeFields(pendingImport.dropped)}).`}
              {pendingImport.changed.length > 0 && ` ${pendingImport.changed.length} value${pendingImport.changed.length === 1 ? '' : 's'} will be adjusted to fit (${describeFields(pendingImport.changed)}).`}
              {!pendingImport.history && historyCount > 0 && ` Your check-in history (${historyCount} check-in${historyCount === 1 ? '' : 's'}) is kept.`}
            </p>
            {pendingImport.history && (
              <label className="menu-check" style={{ marginBottom: 12 }}>
                <input type="checkbox" checked={replaceHistory} onChange={e => setReplaceHistory(e.target.checked)} />
                {`Also replace ${historyCount > 0 ? 'my check-in history' : 'check-in history'} with this file's (${pendingImport.history.checkIns.length} check-in${pendingImport.history.checkIns.length === 1 ? '' : 's'})`}
              </label>
            )}
            <div className="dialog-foot end">
              <button className="btn" onClick={() => setPendingImport(null)}>Cancel</button>
              <button className="btn primary" onClick={confirmImport}>Replace plan</button>
            </div>
        </Dialog>
      )}
      <div aria-live="polite" className={`toast${toastVisible ? ' show' : ''}${toastLink ? ' has-link' : ''}`}>
        {toast}
        {toastLink && (
          <button className="toast-link" onClick={() => {
            if (toastLink.run) { toastLink.run(); return }
            const url = toastLink.url
            if (url) openInBrowser(url)
          }}>
            {toastLink.label}
          </button>
        )}
      </div>
    </>
  )
}
