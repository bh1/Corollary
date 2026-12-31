import React, { useEffect, useRef } from 'react'
import { CloseButton } from '../components/Dialog'
import { useDialogFocus } from '../hooks/useDialogFocus'

interface DrawerProps {
  kicker: string
  title: string
  big: React.ReactNode
  check?: React.ReactNode
  ariaLabel: string
  closeLabel: string
  onClose: () => void
  /** Focus returns to the close button whenever this changes, so a new subject is announced. */
  focusKey: unknown
  children: React.ReactNode
}

// The overlay itself: backdrop, dialog, focus, Escape and the header. What goes inside is up to the body.
export function Drawer({ kicker, title, big, check, ariaLabel, closeLabel, onClose, focusKey, children }: DrawerProps): React.JSX.Element {
  const { ref: panelRef, onKeyDown: trapTab } = useDialogFocus<HTMLElement>()
  const closeRef = useRef<HTMLButtonElement>(null)
  useEffect(() => { closeRef.current?.focus() }, [focusKey])

  useEffect(() => {
    const onKey = (e: KeyboardEvent): void => { if (e.key === 'Escape') onClose() }
    document.addEventListener('keydown', onKey)
    return () => document.removeEventListener('keydown', onKey)
  }, [onClose])

  return (
    <>
      <div className="trace-scrim" aria-hidden="true" onMouseDown={onClose} />
      <aside
        ref={panelRef}
        className="trace-panel"
        role="dialog"
        aria-modal="true"
        aria-label={ariaLabel}
        onKeyDown={trapTab}
      >
        <div className="trace-head">
          <div>
            <div className="trace-kicker">{kicker}</div>
            <div className="trace-title">{title}</div>
            {typeof big === 'string' ? <div className="trace-big">{big}</div> : big}
            {check}
          </div>
          <CloseButton ref={closeRef} onClick={onClose} label={closeLabel} />
        </div>
        {children}
      </aside>
    </>
  )
}
