import React, { useState } from 'react'
import { useHeadlineResults, type Headline } from '../hooks/useHeadlineResults'
import { TraceValue } from '../trace/TraceValue'
import type { FireInputs } from '../types/index'
import { missingBasics } from '../utils/planReady'

const spokenOf = (h: Headline): string =>
  `${h.label} ${h.values.map(v => (v.model ? `${v.text} ${v.model}` : v.text)).join(', ')}${h.status && `, ${h.status}`}`

/** The three figures, laid out by `className`: a line under the top bar, or a small table in the Tab inputs panel. */
function Results({ inputs, className }: { inputs: FireInputs; className: string }): React.JSX.Element {
  const { headlines, settled } = useHeadlineResults(inputs)
  const [arrivedWith] = useState(inputs)
  // Said once per change, when every figure is in. Nothing is said for the figures already there on arrival.
  const spoken = settled && inputs !== arrivedWith ? `${headlines.map(spokenOf).join('. ')}.` : ''
  return (
    <section className={`${className}${headlines[0].values.length > 1 ? ' both' : ''}`} aria-label="Plan results">
      {headlines.map(h => (
        <div key={h.id} className="hr-item" data-result={h.id}>
          <span className="hr-label">{h.label}</span>
          <span className="hr-values">
            {h.values.map((v, i) => (
              <span key={i} className="hr-value">
                <span className={`hr-num${v.tone ? ` ${v.tone}` : ''}`}>
                  {v.trace
                    ? <TraceValue id={v.trace.id} inputs={inputs} displayed={v.trace.displayed} extras={v.trace.startMode && { startMode: v.trace.startMode }} spoken={v.text}>{v.text}</TraceValue>
                    : v.text}
                </span>
                {v.model && <span className="hr-model">{v.model}</span>}
              </span>
            ))}
          </span>
          <span className="hr-status">{h.status}</span>
        </div>
      ))}
      <span className="sr-only" aria-live="polite">{spoken}</span>
    </section>
  )
}

/** Under the top bar on Inputs, where a change is made but its effect is on other screens. */
export function ResultsLine({ inputs }: { inputs: FireInputs }): React.JSX.Element | null {
  return missingBasics(inputs).length > 0 ? null : <Results inputs={inputs} className="results-line" />
}

/** The same figures at the top of the Tab inputs panel. */
export function PanelResults({ inputs }: { inputs: FireInputs }): React.JSX.Element | null {
  return missingBasics(inputs).length > 0 ? null : <Results inputs={inputs} className="panel-results" />
}
