import React, { useState } from 'react'
import { AVERAGE_COUPLE_PRESET } from '../../../state/defaults'
import type { FireInputs } from '../../../types/index'
import { hasEnteredPlan } from '../shared'

/** The "Starting from scratch?" prompt shown above an empty plan. */
export function StarterBanner({ inputs, loadPreset, onLoaded }: {
  inputs: FireInputs
  loadPreset: (preset: Partial<FireInputs>) => void | Promise<void>
  onLoaded?: () => void
}): React.JSX.Element | null {
  const [dismissed, setDismissed] = useState(false)
  if (dismissed || hasEnteredPlan(inputs)) return null
  return (
    <div style={{
      display: 'flex',
      alignItems: 'center',
      justifyContent: 'space-between',
      gap: 16,
      padding: '14px 18px',
      marginBottom: 20,
      background: 'var(--bg2)',
      border: '1px dashed var(--border)',
      borderRadius: 8,
      flexWrap: 'wrap',
    }}>
      <div>
        <div style={{ fontSize: '0.9rem', color: 'var(--text)', fontWeight: 500, marginBottom: 3 }}>
          Starting from scratch?
        </div>
        <div style={{ fontSize: '0.8rem', color: 'var(--text3)' }}>
          Load a sample scenario — an average couple in their early thirties, retiring at 62 — to see how the app works, then adjust to match your situation.
        </div>
      </div>
      <div style={{ display: 'flex', gap: 10, flexShrink: 0 }}>
        <button
          className="btn primary"
          style={{ fontSize: 13, padding: '6px 16px' }}
          onClick={() => {
            void Promise.resolve(loadPreset(AVERAGE_COUPLE_PRESET)).then(() => onLoaded?.(), () => {})
          }}
        >
          Load sample scenario
        </button>
        <button className="btn" style={{ fontSize: '0.85rem', padding: '6px 14px' }} onClick={() => setDismissed(true)}>
          Start from scratch
        </button>
      </div>
    </div>
  )
}
