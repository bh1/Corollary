import React, { useState, lazy, Suspense, useMemo, useCallback, useDeferredValue, useEffect, useRef } from 'react'
import { resultsMissing } from './utils/planReady'
import { NotEnoughYet } from './components/NotEnoughYet'
import { useAppStore } from './state/useAppStore'
import { Sidebar }     from './components/Sidebar'
import { TraceProvider } from './trace/TraceContext'
import { TraceDismissWhen, TracePanel, TraceStrip } from './trace/TracePanel'
import { AppFrame, TabInputsPanel, TabInputsPill } from './trace/TabInputsPanel'
import { TopBar, type TopBarActions } from './components/TopBar'
import { showAppMessage } from './utils/appMessage'
import { ReturnModelBanner } from './components/ReturnModelSwitch'
import { ResultsLine } from './components/HeadlineResults'
import { ComparePicker } from './components/ComparePicker'
import { ScenarioManager } from './components/ScenarioManager'
import { GuidedTour } from './components/GuidedTour'
import { PlanReport } from './report/PlanReport'
import CommandPalette from './components/CommandPalette'
import { Dashboard } from './tabs/Dashboard'
const SetupWizard = lazy(() =>
  import('./components/SetupWizard').then(m => ({ default: m.SetupWizard }))
)
import { withDerivedTaxRates } from './calc/tax'
import { hasOpenDraft } from '@corollary/ui'
import { useInputsStore } from './state/store'
import { useTheme } from './hooks/useTheme'
import { useEarliestFireWorker } from './hooks/useEarliestFireWorker'
import { TABS, isTabEnabled } from './tabsManifest'
import type { PaletteAction, PaletteActionId } from './utils/paletteIndex'
import { TAB_INPUTS } from './tabs/tabInputs'
import { CURRENT_PLAN_ID, type WorkingFrom } from './tabs/compare/rows'
import { changeText } from './tabs/inputs/ledger/lastChange'
import { flashInputsField } from './tabs/inputs/flashField'
import { inputsTargetFor } from './tabs/inputs/sections'
import { hasEnteredPlan } from './tabs/inputs/shared'
import { setupProgress } from './utils/setupProgress'
import { useTabScroll } from './hooks/useTabScroll'
import type { FireInputs, OnNav, TabProps } from './types/index'

const SCREENS: Record<string, React.ComponentType<TabProps>> = { ...TABS, dashboard: Dashboard }

/** Where a click leads. A fresh object per navigation, so following the same link twice acts twice. */
interface Place {
  tab: string
  targetId?: string
  field?: keyof FireInputs
  /** Which entry of a list input, counted from 0. */
  item?: number
}

interface TabErrorBoundaryProps {
  children: React.ReactNode
  activeTab: string
  resetKey: unknown
  onNav: OnNav
}

interface TabErrorBoundaryState {
  hasError: boolean
  errorMessage: string
}

class TabErrorBoundary extends React.Component<TabErrorBoundaryProps, TabErrorBoundaryState> {
  state: TabErrorBoundaryState = { hasError: false, errorMessage: '' }

  static getDerivedStateFromError(error: unknown): TabErrorBoundaryState {
    const message = error instanceof Error ? error.message : String(error)
    return { hasError: true, errorMessage: message }
  }

  componentDidUpdate(prevProps: TabErrorBoundaryProps) {
    if ((prevProps.activeTab !== this.props.activeTab || prevProps.resetKey !== this.props.resetKey) && this.state.hasError) {
      this.setState({ hasError: false, errorMessage: '' })
    }
  }

  render() {
    if (this.state.hasError) {
      return (
        <div style={{ padding: '2rem', textAlign: 'center' }}>
          <h2 style={{ marginBottom: '0.5rem' }}>Something went wrong in this tab</h2>
          {this.state.errorMessage && (
            <p style={{ color: 'var(--text3)', marginBottom: '1.5rem', fontFamily: 'var(--mono)', fontSize: '0.85em' }}>
              {this.state.errorMessage}
            </p>
          )}
          <button onClick={() => this.setState({ hasError: false, errorMessage: '' })} style={{ marginRight: '0.75rem' }}>
            Try again
          </button>
          <button onClick={() => this.props.onNav('dashboard')}>
            Go to Dashboard
          </button>
        </div>
      )
    }
    return this.props.children
  }
}

const TEXT_INPUTS = new Set(['text', 'number', 'search', 'email', 'password', 'tel', 'url', 'date'])
const isTextEntry = (el: Element | null): boolean =>
  el instanceof HTMLTextAreaElement || (el instanceof HTMLInputElement && TEXT_INPUTS.has(el.type)) || (el instanceof HTMLElement && el.isContentEditable)

// Enter confirms a plan field and leaves the cursor in it. With nothing unconfirmed there, undo is meant for the plan.
const keepsOwnUndo = (el: Element | null): boolean => inOpenForm(el) || (isTextEntry(el) && (hasOpenDraft() || !el!.hasAttribute('data-confirms')))
// A form's fields are not the plan until it is saved, so undo there must not reach the plan behind it. Clicking on the
// form's background leaves focus on the page, which still counts as being in it.
const inOpenForm = (el: Element | null): boolean =>
  (el && el !== document.body ? el.closest('[data-own-undo]') : document.querySelector('[data-own-undo]')) !== null

const EARLIEST_FIRE_TABS = new Set(['dashboard', 'fire', 'timeline', 'scenarios'])

export default function App(): React.JSX.Element {
  const { inputs: rawInputs, update, exportJSON, readImport, applyImport, clearBackups, eraseAll, reset, loadPreset, scenarios, activeScenario, activeScenarioEdited, saveScenario, loadScenario, updateScenario, renameScenario, duplicateScenario, deleteScenario } = useAppStore()
  const [place, setPlace] = useState<Place>({ tab: 'dashboard' })
  // The sidebar answers the click at once; the old tab stays up until the new one is ready, with no loading placeholder.
  const shown = useDeferredValue(place)
  const [compareSelection, setCompareSelection] = useState<number[]>([])
  const workingFrom = useMemo<WorkingFrom | null>(() => activeScenario && { id: activeScenario.id, name: activeScenario.name, edited: activeScenarioEdited }, [activeScenario, activeScenarioEdited])
  const [showComparePicker, setShowComparePicker] = useState(false)
  const mainRef = useRef<HTMLElement>(null)
  const nav = useCallback<OnNav>((tab, targetId, field, item) => {
    // The field's own section, which can differ from the one the warning or panel belongs to.
    const target = tab === 'inputs' && field ? inputsTargetFor(field) ?? targetId : targetId
    setPlace({ tab: SCREENS[tab] ? tab : 'dashboard', targetId: target, field, item })
  }, [])
  const shownTab = shown.tab
  const glossaryTarget = shown.targetId ?? null
  const inputsTarget = useMemo(() => (shown.tab === 'inputs' && shown.targetId ? { sectionId: shown.targetId } : null), [shown])
  useTabScroll(mainRef, shownTab, !!(shown.targetId || shown.field))

  const arrivedAt = useRef(shown)
  useEffect(() => {
    if (arrivedAt.current === shown) return
    arrivedAt.current = shown
    if (shown.field && flashInputsField(shown.field, shown.item)) return
    // Inputs and the Glossary scroll to their own targets; elsewhere a target is the id of a card.
    const card = shown.targetId && shown.tab !== 'inputs' && shown.tab !== 'glossary' ? document.getElementById(shown.targetId) : null
    if (card) {
      card.scrollIntoView?.({ block: 'start' })
      card.focus({ preventScroll: true })
      if (document.activeElement === card) return
    }
    // A screen reader hears the new page and Tab starts at its content. Not while a dialog (the tour,
    // the wizard) owns focus, and not over a control the new tab focused itself.
    const main = mainRef.current
    if (!main || main.contains(document.activeElement) || document.querySelector('[aria-modal="true"]')) return
    main.focus({ preventScroll: true })
  }, [shown])
  const [showWizard, setShowWizard] = useState(false)
  const [showScenarios, setShowScenarios] = useState(false)
  const [showReport, setShowReport] = useState(false)
  const [showTour, setShowTour] = useState(false)
  const firstRun = useInputsStore(s => s.firstRun)
  const setFirstRun = useInputsStore(s => s.setFirstRun)
  const closeWizard = () => { setShowWizard(false); setFirstRun(false) }
  const { theme, setTheme } = useTheme()
  const [showPalette, setShowPalette] = useState(false)
  const modalOpen = showWizard || firstRun || showScenarios || showComparePicker || showReport || showTour

  // ⌘K on macOS, Ctrl+K on Windows: open (or close) the command palette.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && !e.altKey && !e.shiftKey && e.key.toLowerCase() === 'k') {
        // Another dialog owns the keyboard: the palette would open behind it.
        if (modalOpen) return
        e.preventDefault()
        setShowPalette(open => !open)
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [modalOpen])

  const topBar = useRef<TopBarActions>(null)
  // ⌘Z / Ctrl+Z takes back the last change to the plan, ⇧⌘Z / Ctrl+Shift+Z / Ctrl+Y makes it again, from any tab.
  // A field with typing in it keeps the system's own undo, and a dialog keeps the plan as it is behind it.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const key = e.key.toLowerCase()
      const redo = (key === 'z' && e.shiftKey && (e.metaKey || e.ctrlKey)) || (key === 'y' && e.ctrlKey && !e.metaKey && !e.shiftKey)
      const undo = key === 'z' && !e.shiftKey && (e.metaKey || e.ctrlKey)
      if (!(undo || redo) || e.altKey || keepsOwnUndo(document.activeElement) || modalOpen || document.querySelector('[aria-modal="true"]')) return
      // Also stops the webview undoing text in a field the user has already left.
      e.preventDefault()
      if (undo) topBar.current?.undo()
      else topBar.current?.redo()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [modalOpen])

  const lastChange = useInputsStore(s => s.lastChange)
  const undone = useInputsStore(s => s.undoneChanges[s.undoneChanges.length - 1])
  const paletteActions = useMemo<PaletteAction[]>(() => [
    { id: 'scenarios', label: 'Save or open a scenario…', sub: 'Scenarios' },
    ...(isTabEnabled('compare') ? [{ id: 'compare', label: 'Compare scenarios…', sub: 'Compare' } as const] : []),
    ...(isTabEnabled('networth') ? [{ id: 'checkin', label: 'New check-in', sub: 'Net Worth' } as const] : []),
    { id: 'report', label: 'Print the plan summary (PDF)', sub: 'Settings' },
    { id: 'export', label: 'Export your plan (JSON)', sub: 'Settings' },
    { id: 'import', label: 'Import a plan (JSON)…', sub: 'Settings' },
    { id: 'undo', label: 'Undo the last change', sub: lastChange ? changeText(lastChange, rawInputs) : 'Nothing to undo' },
    ...(undone ? [{ id: 'redo', label: 'Redo the change you undid', sub: changeText(undone.change, undone.inputs) } as const] : []),
    { id: 'wizard', label: 'Run the Setup Wizard', sub: 'Setup' },
    { id: 'theme', label: theme === 'dark' ? 'Switch to the light theme' : 'Switch to the dark theme', sub: 'Settings' },
  ], [theme, lastChange, undone, rawInputs])
  const openSearch = useCallback(() => setShowPalette(true), [])
  const runPaletteAction = useCallback((id: PaletteActionId) => {
    if (id === 'scenarios') setShowScenarios(true)
    else if (id === 'report') setShowReport(true)
    else if (id === 'wizard') setShowWizard(true)
    else if (id === 'compare') setShowComparePicker(true)
    else if (id === 'checkin') nav('networth', 'check-ins')
    else if (id === 'export') topBar.current?.exportPlan()
    else if (id === 'import') topBar.current?.importPlan()
    else if (id === 'undo') topBar.current?.undo()
    else if (id === 'redo') topBar.current?.redo()
    else if (id === 'theme') setTheme(theme === 'dark' ? 'light' : 'dark')
  }, [setTheme, theme, nav])

  const inputs = useMemo(() => withDerivedTaxRates(rawInputs), [rawInputs])

  const missing = useMemo(() => resultsMissing(shownTab, inputs), [shownTab, inputs])

  // Always the assumed model: the Plan Summary and the Dashboard's alerts must not move with the Returns switch.
  // The Dashboard runs its own historical search when that model is on.
  // The earliest-age search only runs on the screens that show it, once, and is handed down
  // from here so tabs never run it twice.
  const { result: earliestResult, loading: earliestLoading, error: earliestError } = useEarliestFireWorker(inputs, showReport || EARLIEST_FIRE_TABS.has(shownTab))
  const earliestFire = earliestLoading ? null : earliestResult
  const earliestSettled = !earliestLoading && (earliestResult !== null || earliestError !== null)

  // Re-evaluated on every render; the showWizard toggle re-renders App when the wizard closes
  const { complete: setupComplete, step: setupStep } = setupProgress()
  const setupInProgress = setupStep !== null

  const ActiveTab = SCREENS[shownTab]
  // Kept as one element so the tab already on screen isn't redrawn before the click, or an opening dialog, shows.
  const screen = useMemo(() => (missing.length > 0
    ? <NotEnoughYet missing={missing} onOpen={m => nav('inputs', m.section, m.field)} onStartSetup={() => setShowWizard(true)} />
    : <ActiveTab inputs={inputs} update={update} onNav={nav} reset={reset} onLaunchWizard={() => setShowWizard(true)} loadPreset={loadPreset} scenarios={scenarios} workingFrom={workingFrom} earliestFire={earliestFire} glossaryTarget={glossaryTarget} inputsTarget={inputsTarget} compareSelection={compareSelection} onCompareSelectionChange={setCompareSelection} onOpenComparePicker={() => setShowComparePicker(true)} onOpenSearch={openSearch} />
  // `theme` stands for the CSS colours the inline SVG charts read while rendering.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  ), [missing, ActiveTab, inputs, update, nav, reset, loadPreset, scenarios, workingFrom, earliestFire, glossaryTarget, inputsTarget, compareSelection, openSearch, theme])

  return (
    <TraceProvider inputs={inputs} onNav={nav}>
    <AppFrame>
      <a className="skip-link" href="#main-content" onClick={e => { e.preventDefault(); mainRef.current?.focus() }}>Skip to content</a>
      <Sidebar activeTab={place.tab} onNav={nav} onStartHere={() => setShowWizard(true)} setupInProgress={setupInProgress} setupComplete={setupComplete || hasEnteredPlan(inputs)} />
      <div className="main">
        <TopBar
          ref={topBar}
          activeTab={place.tab}
          shownTab={shownTab}
          onNav={nav}
          onExport={exportJSON}
          onReadImport={readImport}
          onApplyImport={applyImport}
          onClearBackups={clearBackups}
          onEraseAll={eraseAll}
          currentYear={inputs.currentYear}
          scenarios={scenarios}
          workingFrom={workingFrom}
          onOpenSearch={openSearch}
          onOpenScenarios={() => setShowScenarios(true)}
          onOpenCompare={isTabEnabled('compare') ? () => setShowComparePicker(true) : undefined}
          onOpenReport={() => setShowReport(true)}
          theme={theme}
          onThemeChange={setTheme}
          inputs={inputs}
          reset={reset}
        />
        <ReturnModelBanner hidden={shownTab === 'compare'} />
        {shownTab === 'inputs' && <ResultsLine inputs={inputs} />}
        <TraceStrip />
        <main id="main-content" ref={mainRef} tabIndex={-1} aria-labelledby="page-title" className={`content${shownTab in TAB_INPUTS ? ' has-tab-inputs' : ''}`}>
          <TabErrorBoundary activeTab={shownTab} resetKey={rawInputs} onNav={nav}>
            <Suspense fallback={<div className="tab-loading" />}>
              {screen}
            </Suspense>
          </TabErrorBoundary>
        </main>
        <TabInputsPill tab={shownTab} />
      </div>
      <TabInputsPanel tab={shownTab} update={update} blocked={showWizard || firstRun || showTour} />
      <TracePanel />
      <TraceDismissWhen when={showWizard || firstRun || showScenarios || showComparePicker || showReport || showTour || showPalette} />
      {(showWizard || firstRun) && (
        <Suspense fallback={null}>
          <SetupWizard
            inputs={inputs}
            update={update}
            onComplete={() => { closeWizard(); nav('dashboard') }}
            onCompleteToTab={(tab, targetId) => { closeWizard(); nav(tab, targetId) }}
            onDismiss={closeWizard}
            onGoToInputs={() => { closeWizard(); nav('inputs', 'people') }}
            onOpenInputsSection={(id) => { closeWizard(); nav('inputs', id) }}
            onStartTour={() => { closeWizard(); nav('dashboard'); setShowTour(true) }}
            loadPreset={loadPreset}
            reset={reset}
          />
        </Suspense>
      )}
      {showTour && (
        <GuidedTour onClose={() => setShowTour(false)} />
      )}
      {showComparePicker && (
        <ComparePicker
          scenarios={scenarios}
          currentInputs={inputs}
          workingFrom={workingFrom}
          selection={compareSelection}
          onConfirm={ids => { setCompareSelection(ids); setShowComparePicker(false); nav('compare') }}
          onDismiss={() => setShowComparePicker(false)}
        />
      )}
      {showScenarios && (
        <ScenarioManager
          scenarios={scenarios}
          activeScenario={activeScenario}
          edited={activeScenarioEdited}
          currentInputs={inputs}
          onSave={async (name, description) => { await saveScenario(name, description); showAppMessage(`Saved as “${name}” ✓`) }}
          onLoad={loadScenario}
          onUpdate={updateScenario}
          onRename={renameScenario}
          onDuplicate={duplicateScenario}
          onDelete={deleteScenario}
          onCompareWith={isTabEnabled('compare') ? id => { setCompareSelection([id, CURRENT_PLAN_ID]); setShowScenarios(false); nav('compare') } : undefined}
          onDismiss={() => setShowScenarios(false)}
        />
      )}
    </AppFrame>
    {showReport && (
      <PlanReport
        inputs={inputs}
        earliestFire={earliestFire}
        earliestSettled={earliestSettled}
        planName={activeScenario?.name ?? null}
        onClose={() => setShowReport(false)}
      />
    )}
    {showPalette && (
      <CommandPalette inputs={inputs} actions={paletteActions} onNav={nav} onAction={runPaletteAction} onClose={() => setShowPalette(false)} />
    )}
    </TraceProvider>
  )
}
