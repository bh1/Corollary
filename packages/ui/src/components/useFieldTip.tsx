import React, { useCallback, useId, useState } from 'react'
import { TooltipBox } from './Tooltip'

export interface FieldTip {
  /** Spread on the control: the tip describes it to a screen reader, and F1 or Alt+Down (Option+Down) shows it. */
  control: {
    'aria-describedby'?: string
    onKeyDown: (e: React.KeyboardEvent<HTMLElement>) => void
    onBlur: () => void
  }
  /** Rendered beside the control: the description, and the box while it shows. */
  node: React.ReactNode
}

/**
 * The tip of a field, reached from the field itself, so its icon needs no Tab stop. Escape hides an open tip and goes no
 * further: it neither cancels the edit nor closes the dialog. A key the tip used is marked `defaultPrevented`.
 */
export function useFieldTip(tip?: string): FieldTip {
  const id = useId()
  const [anchor, setAnchor] = useState<DOMRect | null>(null)
  const hide = useCallback(() => setAnchor(null), [])

  function onKeyDown(e: React.KeyboardEvent<HTMLElement>) {
    if (!tip) return
    // Alt+Down opens a select's own list on Windows, so there F1 is the only key.
    const asks = e.key === 'F1' || (e.key === 'ArrowDown' && e.altKey && !(e.currentTarget instanceof HTMLSelectElement))
    if (asks) {
      e.preventDefault()
      setAnchor(anchor ? null : e.currentTarget.getBoundingClientRect())
    } else if (e.key === 'Escape' && anchor) {
      e.preventDefault()
      e.stopPropagation()
      hide()
    }
  }

  return {
    control: { 'aria-describedby': tip ? id : undefined, onKeyDown, onBlur: hide },
    node: tip && (
      <>
        <span id={id} hidden>{tip}</span>
        {anchor && <TooltipBox text={tip} anchor={anchor} onHide={hide} />}
      </>
    ),
  }
}
