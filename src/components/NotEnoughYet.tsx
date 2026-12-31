import React from 'react'
import type { MissingBasic } from '../utils/planReady'

/** What a results tab shows until the plan holds enough to compute anything. */
export function NotEnoughYet({ missing, onOpen, onStartSetup }: {
  missing: MissingBasic[]
  onOpen: (item: MissingBasic) => void
  onStartSetup: () => void
}): React.JSX.Element {
  return (
    <section className="card" aria-labelledby="not-enough-title" style={{ maxWidth: 560, margin: '32px auto' }}>
      <h2 id="not-enough-title" style={{ fontSize: 'var(--fs-lg)', fontWeight: 600, margin: '0 0 10px' }}>Nothing to show yet</h2>
      <p style={{ color: 'var(--text2)', margin: '0 0 8px' }}>This tab needs:</p>
      <ul style={{ margin: '0 0 18px', paddingLeft: 20, lineHeight: 1.8 }}>
        {missing.map(m => (
          <li key={m.label}><button className="btn-link" style={{ fontSize: 'inherit' }} onClick={() => onOpen(m)}>{m.label.charAt(0).toUpperCase() + m.label.slice(1)}</button></li>
        ))}
      </ul>
      <button className="btn primary" onClick={onStartSetup}>Guided setup</button>
    </section>
  )
}
