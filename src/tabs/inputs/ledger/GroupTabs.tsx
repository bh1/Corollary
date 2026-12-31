import React, { useRef } from 'react'
import { StatusDot } from '../shared'

export interface GroupTab {
  id: string
  label: string
  icon: string
  done: boolean
}

export function GroupTabs({ groups, active, onSelect }: {
  groups: GroupTab[]
  active: string
  onSelect: (id: string) => void
}): React.JSX.Element {
  const listRef = useRef<HTMLDivElement>(null)

  function onKeyDown(e: React.KeyboardEvent) {
    const at = groups.findIndex(g => g.id === active)
    const to = { ArrowDown: at + 1, ArrowRight: at + 1, ArrowUp: at - 1, ArrowLeft: at - 1, Home: 0, End: groups.length - 1 }[e.key]
    if (to === undefined || e.altKey || e.ctrlKey || e.metaKey) return
    e.preventDefault()
    const index = (to + groups.length) % groups.length
    onSelect(groups[index].id)
    listRef.current?.querySelectorAll<HTMLElement>('[role="tab"]')[index]?.focus()
  }

  return (
    <div ref={listRef} role="tablist" aria-orientation="vertical" aria-label="Input groups" className="lg-tabs" onKeyDown={onKeyDown}>
      {groups.map(g => (
        <button
          key={g.id}
          type="button"
          role="tab"
          id={`inputs-group-${g.id}`}
          aria-selected={g.id === active}
          aria-controls="inputs-group-panel"
          tabIndex={g.id === active ? 0 : -1}
          className={`lg-tab${g.id === active ? ' active' : ''}`}
          onClick={() => onSelect(g.id)}
        >
          <span className="inputs-tree-icon" aria-hidden="true">{g.icon}</span>
          <span className="inputs-tree-label">{g.label}</span>
          <StatusDot done={g.done} />
        </button>
      ))}
    </div>
  )
}
