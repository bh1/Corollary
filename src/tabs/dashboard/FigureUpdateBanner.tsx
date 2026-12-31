import React, { useState } from 'react'
import { useInputsStore } from '../../state/store'
import { describeEntry } from '../../state/figureMigration'

const SHOWN = 5

export function FigureUpdateBanner(): React.JSX.Element | null {
  const notice = useInputsStore(s => s.figureNotice)
  const dismiss = useInputsStore(s => s.dismissFigureNotice)
  const [expanded, setExpanded] = useState(false)
  if (!notice) return null

  const stateOnly = notice.entries.length === 0 && notice.ruleNotes.length === 0 && notice.stateLine !== null
  const title = stateOnly ? 'State income tax tables updated' : `Updated for ${notice.vintage} tax figures`
  const hidden = notice.entries.length - SHOWN
  const entries = expanded ? notice.entries : notice.entries.slice(0, SHOWN)

  return (
    <div className="figure-update" role="region" aria-label={title}>
      <div className="figure-update-head">
        <div className="figure-update-title">{title}</div>
        <button type="button" className="figure-update-dismiss" onClick={dismiss}>Dismiss</button>
      </div>
      {entries.length > 0 && (
        <ul className="figure-update-list">
          {entries.map(e => {
            const { label, changes, replacedCustom } = describeEntry(e)
            return (
              <li key={e.key} className="figure-update-entry">
                <div className="figure-update-label">
                  {label}
                  {replacedCustom && <span className="figure-update-tag">replaced your value</span>}
                </div>
                <div className="figure-update-changes">
                  {changes.map(c => <span key={c} className="figure-update-change">{c}</span>)}
                </div>
              </li>
            )
          })}
        </ul>
      )}
      {hidden > 0 && (
        <button type="button" className="figure-update-more" aria-expanded={expanded} onClick={() => setExpanded(x => !x)}>
          {expanded ? 'Show fewer' : `Show ${hidden} more`}
        </button>
      )}
      {notice.ruleNotes.length > 0 && (
        <ul className="figure-update-notes">
          {notice.ruleNotes.map(n => <li key={n}>{n}</li>)}
        </ul>
      )}
      {notice.stateLine && <div className="figure-update-state">{notice.stateLine}</div>}
    </div>
  )
}
