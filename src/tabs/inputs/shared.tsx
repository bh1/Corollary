import React from 'react'
import { TipIcon } from '../../components/Tooltip'
import type { FireInputs } from '../../types/index'
import type { InputKey, PersonPrefix } from './sections'

export const num = (inputs: FireInputs, key: string): number => Number(inputs[key as InputKey]) || 0

export const personName = (inputs: FireInputs, p: PersonPrefix): string =>
  String(inputs[`${p}Name`] || (p === 'p1' ? 'Person 1' : 'Person 2'))


// Single standardized completeness indicator — green once `done`, red otherwise.
// Used on every Inputs pill (row 1 and row 2) and Overview's card grid, so a tab,
// section, or card is always in one of exactly two visible states, never a third
// "no indicator at all" state.
export function StatusDot({ done }: { done: boolean }): React.JSX.Element {
  return (
    <span style={{
      display: 'inline-block',
      width: 7,
      height: 7,
      borderRadius: '50%',
      background: done ? 'var(--green)' : 'var(--red)',
      marginLeft: 5,
      verticalAlign: 'middle',
      flexShrink: 0,
    }} title={done ? 'Complete' : 'Not yet complete'} aria-label={done ? 'Complete' : 'Not yet complete'} />
  )
}

// A handful of household-level FieldDefs (e.g. SPEND_PHASE_FIELDS) hardcode "P1" in their label
// because the field is always anchored to Person 1's age specifically — not a per-person
// label. Swap in the real name here, at render time, rather than leaving the jargon initial
// in the static FieldDef text.
export function withPersonNames(label: string, inputs: FireInputs): string {
  return label
    .replace(/\b(?:P1|Person 1)\b/g, inputs.p1Name || 'Person 1')
    .replace(/\b(?:P2|Person 2)\b/g, inputs.p2Name || 'Person 2')
}

/** A year-table heading or phase written with P1 and P2: the people's names for a couple, no name at all for one person. */
export function personColumn(label: string, inputs: FireInputs): string {
  return inputs.p2Enabled === 0 ? label.replace(/\bP1 /g, '') : withPersonNames(label, inputs)
}

export function ValidationWarning({ warnings }: { warnings: string[] }): React.JSX.Element | null {
  if (!warnings || warnings.length === 0) return null
  return (
    <div style={{
      background: 'var(--amber-bg)',
      border: '1px solid var(--amber-border)',
      borderRadius: 6,
      padding: '10px 14px',
      marginBottom: 12,
    }}>
      {warnings.map((w, i) => (
        <div key={i} style={{ display: 'flex', alignItems: 'flex-start', gap: 8, marginTop: i > 0 ? 6 : 0 }}>
          <span style={{ color: 'var(--amber)', flexShrink: 0, fontWeight: 700 }}>⚠</span>
          <span style={{ color: 'var(--text)', fontSize: '0.875rem' }}>{w}</span>
        </div>
      ))}
    </div>
  )
}

export function Section({ id, title, tip, children }: { id?: string; title: string; tip?: string; children: React.ReactNode }): React.JSX.Element {
  return (
    <div id={id} className="card sec editable-zone">
      <div className="ct">{title}{tip && <TipIcon text={tip} />}</div>
      {children}
    </div>
  )
}

export function fmtDollar(n: number): string {
  if (!isFinite(n) || n === 0) return '—'
  return '$' + Math.round(n).toLocaleString()
}

/** True once the plan holds anything a user typed (a name, birth year, salary or a balance), so replacing it with a sample deserves a confirmation. */
export function hasEnteredPlan(inputs: FireInputs): boolean {
  if (inputs.p1Name || inputs.p1BirthYear || inputs.p1Salary) return true
  return Object.entries(inputs).some(([k, v]) => /Balance$/.test(k) && typeof v === 'number' && v > 0)
}
