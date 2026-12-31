import React from 'react'
import type { TabProps } from '../types/index'
import { isTabEnabled } from '../tabsManifest'

// Inline cross-reference to a Glossary entry — deep-links straight to it (expanded,
// scrolled into view) instead of leaving the user to find it themselves. Falls back to
// plain text if Glossary is ever disabled.
export function GlossaryLink({ id, children, onNav }: { id: string; children: React.ReactNode; onNav: TabProps['onNav'] }): React.JSX.Element {
  if (!isTabEnabled('glossary')) return <>{children}</>
  return (
    <button type="button" className="btn-link" onClick={() => onNav('glossary', id)}>
      {children}
    </button>
  )
}
