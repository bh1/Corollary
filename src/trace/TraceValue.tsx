import React from 'react'
import type { FireInputs, MonteCarloMode } from '../types/index'
import { traceLabel, type AnyTraceId } from './asyncTraces'
import { useTrace, type TraceOpenExtras } from './TraceContext'

interface Props {
  id: AnyTraceId
  /** The active plan this number was computed from. Never pass a what-if or hovered copy. */
  inputs: FireInputs
  displayed: number
  /** Set when the screen shows this number on the same returns whatever the Returns switch says. */
  mode?: MonteCarloMode
  /** Set for a screen that ran its own simulation size, opened on a given Both tab, or showing a scenario. */
  extras?: TraceOpenExtras
  /** Read out before the action, where the value is the point of the control. */
  spoken?: string
  children: React.ReactNode
}

/** A number that opens its trace when clicked. The underline shows only on hover or focus. */
export function TraceValue({ id, inputs, displayed, mode, extras, spoken, children }: Props): React.JSX.Element {
  const trace = useTrace()
  if (!trace) return <>{children}</>
  return (
    <button
      type="button"
      className="trace-val"
      title="Show how this is calculated"
      aria-label={spoken ? `${spoken}, show how ${traceLabel(id)} is calculated` : `Show how ${traceLabel(id)} is calculated`}
      onClick={e => trace.open(id, inputs, displayed, e.currentTarget, mode, extras)}
    >
      {children}
    </button>
  )
}
