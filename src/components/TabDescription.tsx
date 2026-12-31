import React from 'react'
import { TAB_QUESTIONS } from '../tabsManifest'

/** The question the tab answers, from the same source as the sidebar's hover text. */
export function TabDescription({ tab }: { tab: string }): React.JSX.Element {
  return <div className="tab-desc">{TAB_QUESTIONS[tab]}</div>
}
