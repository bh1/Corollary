import React, { createContext, useCallback, useContext, useMemo, useRef, useState } from 'react'
import { flushSync } from 'react-dom'
import type { FireInputs, MonteCarloMode, OnNav, SensitivityMetric, SensitivityResult } from '../types/index'
import { isTabEnabled } from '../tabsManifest'
import type { DriverLabel } from './labels'
import { TRACES } from './registry'
import { isSyncId, type AnyTraceId } from './asyncTraces'

export interface TraceRequest {
  id: AnyTraceId
  /** Frozen copy of the plan the number was computed from; the panel explains this, not later edits. */
  I: FireInputs
  displayed: number
  /** The number when the trace was opened, for the live strip's "since opened". */
  opened: number
  /** The returns the screen's number was computed on, for a screen that does not follow the Returns switch; unset follows it. */
  mode?: MonteCarloMode
  /** Simulation size the screen ran, when it is not the default, so the trace reproduces the screen's number. */
  iterations?: number
  /** With Returns: Both, the tab the panel opens on. */
  startMode?: MonteCarloMode
  /** A line under the title naming what the number is for, such as a scenario. */
  note?: string
  /** A tornado row: the chart's own results for the input, one per return model it ran. */
  swing?: SwingRequest
}

/** The chart's results, so a swing trace shows the numbers on screen without re-simulating. */
export interface SwingRequest {
  driverId: string
  label: string
  metric: SensitivityMetric
  results: Partial<Record<MonteCarloMode, SensitivityResult>>
}

export interface TraceOpenExtras { iterations?: number; startMode?: MonteCarloMode; note?: string; swing?: SwingRequest }

interface TraceContextValue {
  request: TraceRequest | null
  minimized: boolean
  /** The Tab inputs panel is open. It follows the tab on screen and stays put under a trace. */
  inputsOpen: boolean
  liveInputs: FireInputs
  open: (id: AnyTraceId, I: FireInputs, displayed: number, trigger?: HTMLElement | null, mode?: MonteCarloMode, extras?: TraceOpenExtras) => void
  openInputs: (trigger?: HTMLElement | null) => void
  /** `focus` returns it to the button that opened the panel; off when something else is taking it. */
  closeInputs: (focus?: boolean) => void
  refresh: () => void
  close: () => void
  /** Closes without returning focus, for when another dialog opens and takes it. */
  dismiss: () => void
  goTo: (to: DriverLabel) => void
  /** Closes the panel and opens a screen, for an Edit from the inputs list (nothing to keep tracing). */
  leave: OnNav
}

const TraceCtx = createContext<TraceContextValue | null>(null)

/** Null outside a provider, so a screen mounted on its own (a test, a preview) shows plain numbers. */
export const useTrace = (): TraceContextValue | null => useContext(TraceCtx)

interface ProviderProps {
  inputs: FireInputs
  onNav: OnNav
  children: React.ReactNode
}

export function TraceProvider({ inputs, onNav, children }: ProviderProps): React.JSX.Element {
  const [request, setRequest] = useState<TraceRequest | null>(null)
  const [minimized, setMinimized] = useState(false)
  const [inputsOpen, setInputsOpen] = useState(false)
  const trigger = useRef<HTMLElement | null>(null)
  const inputsTrigger = useRef<HTMLElement | null>(null)

  const open = useCallback((id: AnyTraceId, I: FireInputs, displayed: number, el?: HTMLElement | null, mode?: MonteCarloMode, extras?: TraceOpenExtras) => {
    trigger.current = el ?? null
    setRequest({ id, I, displayed, opened: displayed, ...(mode && { mode }), ...extras })
    setMinimized(false)
  }, [])

  const openInputs = useCallback((el?: HTMLElement | null) => {
    inputsTrigger.current = el ?? null
    setInputsOpen(true)
  }, [])

  const closeInputs = useCallback((focus = true) => {
    if (!focus) { setInputsOpen(false); return }
    // The button is hidden while the panel is open, so it has to be back on screen before it can take focus.
    flushSync(() => setInputsOpen(false))
    const el = inputsTrigger.current
    if (el && el.isConnected) el.focus()
  }, [])

  const close = useCallback(() => {
    setRequest(null)
    setMinimized(false)
    const el = trigger.current
    if (el && el.isConnected) el.focus()
  }, [])

  const dismiss = useCallback(() => {
    setRequest(null)
    setMinimized(false)
  }, [])

  const refresh = useCallback(() => {
    setRequest(r => {
      if (!r || !isSyncId(r.id)) return r
      const now = TRACES[r.id].compute(inputs)
      return { id: r.id, I: inputs, displayed: now, opened: now }
    })
    setMinimized(false)
  }, [inputs])

  const goTo = useCallback((to: DriverLabel) => {
    if (to.host && !isTabEnabled(to.host)) return
    setMinimized(true)
    if (to.host) onNav(to.host, undefined, to.key)
    else onNav('inputs', to.target, to.key)
  }, [onNav])

  const leave = useCallback<OnNav>((...to) => {
    setInputsOpen(false)
    onNav(...to)
  }, [onNav])

  const value = useMemo<TraceContextValue>(
    () => ({ request, minimized, inputsOpen, liveInputs: inputs, open, openInputs, closeInputs, refresh, close, dismiss, goTo, leave }),
    [request, minimized, inputsOpen, inputs, open, openInputs, closeInputs, refresh, close, dismiss, goTo, leave],
  )
  return <TraceCtx.Provider value={value}>{children}</TraceCtx.Provider>
}
