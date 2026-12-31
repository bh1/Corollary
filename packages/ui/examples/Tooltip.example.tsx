import React from 'react'
import { Tooltip, TipIcon } from '../src/components/Tooltip'

/** TipIcon next to a label — the most common usage in the app. */
export function TipIconInline(): React.JSX.Element {
  return (
    <div style={{ fontSize: 13, color: 'var(--text2)' }}>
      Safe withdrawal rate
      <TipIcon text="The % of portfolio withdrawn annually in retirement. 4% is the classic rule; 3.5% is more conservative for 40+ year retirements." />
    </div>
  )
}

/** Tooltip wrapping arbitrary content. */
export function TooltipWrap(): React.JSX.Element {
  return (
    <Tooltip text="Modeled in constant real (today's) dollars." fitContent>
      <span style={{ borderBottom: '1px dotted var(--text3)', cursor: 'help', color: 'var(--text2)' }}>
        real dollars
      </span>
    </Tooltip>
  )
}
