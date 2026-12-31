import React, { useMemo, useState } from 'react'
import type { FireInputs, ScenarioMeta } from '../types/index'
import { fmtK, fmtWholePct, fmtAge } from '../format/index'
import { CURRENT_PLAN_ID, MAX_COMPARE, PLAN_LETTERS, compareChoices, currentPlanName, repairSelection, type WorkingFrom } from '../tabs/compare/rows'
import { formatDate, metricsOf, useScenarioMetrics } from './scenarioMetrics'
import { CHIP_TONE, fundedTone } from '../utils/fundedTone'
import { Dialog } from './Dialog'

interface ComparePickerProps {
  scenarios: ScenarioMeta[]
  /** The plan on screen, offered beside the saved ones. */
  currentInputs: FireInputs
  workingFrom: WorkingFrom | null
  selection: number[]
  onConfirm: (ids: number[]) => void
  onDismiss: () => void
}

export function ComparePicker({ scenarios, currentInputs, workingFrom, selection, onConfirm, onDismiss }: ComparePickerProps): React.JSX.Element {
  const sorted = useMemo(() => [...scenarios].sort((x, y) => y.updatedAt.localeCompare(x.updatedAt)), [scenarios])
  const [picked, setPicked] = useState<number[]>(() => (sorted.length > 0 ? repairSelection(selection, compareChoices(sorted, workingFrom)) : []))
  const [query, setQuery] = useState('')
  const metrics = useScenarioMetrics(sorted)
  const currentMetrics = useMemo(() => metricsOf(currentInputs), [currentInputs])
  const rows = [
    {
      id: CURRENT_PLAN_ID,
      name: currentPlanName(workingFrom),
      note: !workingFrom ? 'The plan on screen, as it stands' : workingFrom.edited ? `Edited since “${workingFrom.name}”` : `Same as “${workingFrom.name}”`,
      saved: '—',
      m: currentMetrics,
      unprojected: !currentMetrics,
    },
    ...sorted.map(s => ({ id: s.id, name: s.name, note: s.description, saved: formatDate(s.updatedAt), m: metrics.get(s.id), unprojected: false })),
  ]

  const atCap = picked.length >= MAX_COMPARE
  const ready = picked.length >= 2

  function toggle(id: number) {
    setPicked(prev => (prev.includes(id) ? prev.filter(x => x !== id) : prev.length >= MAX_COMPARE ? prev : [...prev, id]))
  }

  const q = query.trim().toLowerCase()
  const filtered = q
    ? rows.filter(s => s.name.toLowerCase().includes(q) || (s.note ?? '').toLowerCase().includes(q))
    : rows

  return (
    <Dialog
      title="Compare scenarios"
      sub={`Pick 2–${MAX_COMPARE} plans to line up side by side`}
      className="scenario-modal"
      onClose={onDismiss}
      extra={sorted.length > 0 && (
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
        {sorted.length === 0 ? (
          <div className="scenario-body wizard-modal-body">
            <div className="scenario-empty">
              Compare needs a saved scenario to set beside your current plan. You have none yet. Save one from ☰ Scenarios in the top bar.
            </div>
          </div>
        ) : (
          <>
            <div className={`scenario-bar${ready ? '' : ' empty'}`}>
              <span role="status">
                {picked.length} of {MAX_COMPARE} selected.{atCap ? ' Deselect one to add another.' : ready ? '' : ' Pick at least 2.'}
              </span>
              <span className="scenario-bar-gap" />
              <button className="btn primary" onClick={() => onConfirm(picked)} disabled={!ready}>
                Compare
              </button>
            </div>

            <div className="scenario-row compare-pick-row scenario-cols" aria-hidden="true">
              <span />
              <span>Scenario</span>
              <span>Retire</span>
              <span>Spend</span>
              <span>Funded at retirement, before SS</span>
              <span>Saved</span>
            </div>

            <div className="scenario-body wizard-modal-body" role="group" aria-label="Plans to compare">
              {filtered.length === 0 ? (
                <div className="scenario-empty">No scenarios match &ldquo;{query.trim()}&rdquo;.</div>
              ) : (
                filtered.map(s => {
                  const idx = picked.indexOf(s.id)
                  const on = idx >= 0
                  const locked = !on && atCap
                  const { m } = s
                  const none = s.unprojected ? '—' : '…'
                  return (
                    <button
                      key={s.id}
                      type="button"
                      className={`scenario-row scenario-data compare-pick-row${on ? ' active' : ''}${locked ? ' locked' : ''}`}
                      aria-pressed={on}
                      aria-disabled={locked || undefined}
                      onClick={() => { if (!locked) toggle(s.id) }}
                    >
                      <span className="compare-pick-mark">
                        {on ? <span className={`cmp-pl cmp-pl-${idx}`}>{PLAN_LETTERS[idx]}</span> : <span className="cmp-dot" aria-hidden="true" />}
                      </span>
                      <div className="scenario-row-main">
                        <div className="scenario-row-name">
                          <span className="scenario-row-title">{s.name}</span>
                        </div>
                        {s.note && <div className="scenario-row-note">{s.note}</div>}
                      </div>
                      <span className="scenario-cell">{m ? `Age ${fmtAge(m.retireAge)}` : none}</span>
                      <span className="scenario-cell">{m ? fmtK(m.annualSpend) : none}</span>
                      <span className="scenario-cell">
                        {m && <span className={`scenario-chip ${CHIP_TONE[fundedTone(m.pctFunded)]}`}>{fmtWholePct(m.pctFunded)}</span>}
                      </span>
                      <span className="scenario-cell dim">{s.saved}</span>
                    </button>
                  )
                })
              )}
            </div>
          </>
        )}
    </Dialog>
  )
}
