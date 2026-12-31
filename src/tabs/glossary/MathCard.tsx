import React, { useMemo, useState } from 'react'
import type { FireInputs } from '../../types/index'
import type { TraceNode } from '../../calc/trace/types'
import { TRACES } from '../../trace/registry'
import { isSyncId, traceLabel, type AnyTraceId } from '../../trace/asyncTraces'
import { useTrace } from '../../trace/TraceContext'
import { TraceTree } from '../../trace/TraceTree'
import { fillFormula, formatNodeValue } from '../../trace/sources'
import { mathOf, mathSections, SECTION_LABEL, splitEquation, type MathFormula, type MathSection, type MathSource } from './mathModel'
import { CardTitle } from '../../components/CardTitle'

const noop = (): void => {}

const hasGap = (n: TraceNode): boolean => !Number.isFinite(n.value) || (n.children ?? []).some(hasGap)

function Equation({ f }: { f: string }): React.JSX.Element {
  return (
    <div className="gm-eq">
      {splitEquation(f).map((line, i) => (
        <div key={i}>{line.map((p, j) => (p.sup ? <sup key={j}>{p.text}</sup> : <React.Fragment key={j}>{p.text}</React.Fragment>))}</div>
      ))}
    </div>
  )
}

function Formula({ x }: { x: MathFormula }): React.JSX.Element {
  return (
    <div className="gm-fx">
      {x.label && <div className="gm-fx-label">{x.label}</div>}
      <Equation f={x.f} />
      {x.where && x.where.length > 0 && (
        <ul className="gm-where">
          {x.where.map(([sym, meaning]) => <li key={sym}><b>{sym}</b>: {meaning}</li>)}
        </ul>
      )}
      {x.table && (
        <div className="gm-table-wrap">
          <table className="gm-table">
            <thead><tr>{x.table.head.map(h => <th key={h} scope="col">{h}</th>)}</tr></thead>
            <tbody>{x.table.rows.map(r => <tr key={r[0]}>{r.map((c, i) => <td key={i}>{c}</td>)}</tr>)}</tbody>
          </table>
        </div>
      )}
      {x.note && <p className="gm-note">{x.note}</p>}
    </div>
  )
}

function ExampleBody({ traces, inputs, homeTab, onNav }: {
  traces: AnyTraceId[]
  inputs: FireInputs
  homeTab: string
  onNav: (tab: string) => void
}): React.JSX.Element {
  const trace = useTrace()
  const [picked, setPicked] = useState(0)
  const id = traces[Math.min(picked, traces.length - 1)]
  const tree = useMemo(() => {
    if (!isSyncId(id)) return null
    try { return TRACES[id].tree(inputs) } catch { return null }
  }, [id, inputs])

  return (
    <div className="gm-example">
      {traces.length > 1 && (
        <div className="gm-chips" role="group" aria-label="Number to show">
          {traces.map((t, i) => (
            <button key={t} type="button" className={`btn pill${i === picked ? ' active' : ''}`} aria-pressed={i === picked} onClick={() => setPicked(i)}>
              {traceLabel(t)}
            </button>
          ))}
        </div>
      )}
      {!isSyncId(id) && (
        <p className="gm-note">
          {traceLabel(id)} comes from a simulation, so it is not recomputed here. Click the number on its tab to see how it is built.{' '}
          <button type="button" className="trace-link" onClick={() => onNav(homeTab)}>Open the tab →</button>
        </p>
      )}
      {isSyncId(id) && (!tree || hasGap(tree)) && (
        <p className="gm-note">This number is blank on your plan so far. Fill in the inputs it depends on and it will appear here with your own numbers.</p>
      )}
      {isSyncId(id) && tree && !hasGap(tree) && (
        <>
          <div className="gm-eq">
            {fillFormula(tree) ?? tree.label} = <strong>{formatNodeValue(tree.value, tree.format)}</strong>
          </div>
          {tree.note && <p className="gm-note">{tree.note}.</p>}
          <TraceTree key={id} root={tree} inputs={inputs} onGo={noop} canEdit={false} />
          {trace && (
            <button type="button" className="trace-link" onClick={e => trace.open(id, inputs, TRACES[id].compute(inputs), e.currentTarget)}>
              Open the full trace →
            </button>
          )}
        </>
      )}
    </div>
  )
}

export function MathCard({ entry, entryId, homeTab, inputs, tab, onTab, onNav }: {
  entry: MathSource
  entryId: string
  homeTab: string
  inputs: FireInputs
  /** The tab the reader last picked; an entry without it falls back to its first section. */
  tab: MathSection | null
  onTab: (t: MathSection) => void
  onNav: (tab: string) => void
}): React.JSX.Element | null {
  const sections = mathSections(entry)
  if (sections.length === 0) return null
  const v = mathOf(entry)
  const active: MathSection = sections.find(s => s.id === tab)?.id ?? sections[0].id
  const tabId = (s: MathSection): string => `gm-tab-${entryId}-${s}`
  const panelId = `gm-panel-${entryId}`

  const onKey = (e: React.KeyboardEvent): void => {
    const i = sections.findIndex(s => s.id === active)
    const to = e.key === 'ArrowRight' ? (i + 1) % sections.length
      : e.key === 'ArrowLeft' ? (i - 1 + sections.length) % sections.length
        : e.key === 'Home' ? 0
          : e.key === 'End' ? sections.length - 1
            : -1
    if (to < 0) return
    e.preventDefault()
    onTab(sections[to].id)
    requestAnimationFrame(() => document.getElementById(tabId(sections[to].id))?.focus())
  }

  return (
    <div className="card gm-card" style={{ gap: 0 }}>
      <CardTitle level={3}>The math</CardTitle>
      {sections.length > 1 && (
        <div className="gm-tabs" role="tablist" aria-label="The math" onKeyDown={onKey}>
          {sections.map(s => (
            <button
              key={s.id} id={tabId(s.id)} type="button" role="tab" className="gm-tab"
              aria-selected={s.id === active} aria-controls={panelId} tabIndex={s.id === active ? 0 : -1}
              onClick={() => onTab(s.id)}
            >
              {SECTION_LABEL[s.id]}{s.id !== 'example' && <span className="gm-n">{s.count}</span>}
            </button>
          ))}
        </div>
      )}
      <div id={panelId} className="gm-panel" role={sections.length > 1 ? 'tabpanel' : undefined} aria-labelledby={sections.length > 1 ? tabId(active) : undefined}>
        {active === 'example' && <ExampleBody traces={v.traces} inputs={inputs} homeTab={homeTab} onNav={onNav} />}
        {active === 'formulas' && (
          <>
            {v.formulas.map((x, i) => <Formula key={i} x={x} />)}
          </>
        )}
        {active === 'rules' && <ul className="gm-list">{v.rules.map((r, i) => <li key={i}>{r}</li>)}</ul>}
        {active === 'limits' && <ul className="gm-list">{v.limits.map((r, i) => <li key={i}>{r}</li>)}</ul>}
        {v.engineRef.length > 0 && (
          <div className="gm-ref"><span>Engine</span>{v.engineRef.map(r => <code key={r}>{r}</code>)}</div>
        )}
      </div>
    </div>
  )
}
