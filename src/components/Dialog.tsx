import React, { useEffect } from 'react'
import { useDialogFocus } from '../hooks/useDialogFocus'

/** The one close button every dialog and side panel uses. */
export function CloseButton({ onClick, label = 'Close', ref }: { onClick: () => void; label?: string; ref?: React.Ref<HTMLButtonElement> }): React.JSX.Element {
  return <button ref={ref} type="button" className="close-x" onClick={onClick} aria-label={label} title={label}>✕</button>
}

interface DialogProps {
  title: string
  sub?: React.ReactNode
  /** The dialog's accessible name, when the title changes or is left empty. */
  label?: string
  onClose: () => void
  /** Escape closes the dialog unless it first has something smaller to cancel. */
  onEscape?: () => void
  /** Off for a dialog a stray click should not close. */
  outsideCloses?: boolean
  /** Sits between the title and the close button: a search box, a print button. */
  extra?: React.ReactNode
  /** 'page' fills the window (the Plan Summary); 'box' is a centred panel over the app. */
  frame?: 'box' | 'page'
  className?: string
  maxWidth?: number
  children: React.ReactNode
}

export function Dialog({ title, sub, label = title, onClose, onEscape = onClose, outsideCloses = true, extra, frame = 'box', className = '', maxWidth, children }: DialogProps): React.JSX.Element {
  const { ref, onKeyDown } = useDialogFocus<HTMLDivElement>()

  useEffect(() => {
    const onKey = (e: KeyboardEvent): void => { if (e.key === 'Escape') onEscape() }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [onEscape])

  // The control that had focus may be gone after a step change: keep focus in the dialog so Tab still works.
  useEffect(() => {
    if (document.activeElement === document.body) ref.current?.focus({ preventScroll: true })
  })

  const page = frame === 'page'
  const dialog = (
    <div
      className={`${page ? 'report-overlay' : 'wizard-modal'}${className ? ` ${className}` : ''}`}
      ref={ref}
      tabIndex={-1}
      role="dialog"
      aria-modal="true"
      aria-label={label}
      style={maxWidth ? { maxWidth } : undefined}
      onMouseDown={e => e.stopPropagation()}
      onKeyDown={onKeyDown}
    >
      <div className={`dialog-head${page ? ' report-toolbar' : ''}`}>
        <div className="dialog-head-text">
          {title && <h2 className="dialog-title">{title}</h2>}
          {sub && <div className="dialog-sub">{sub}</div>}
        </div>
        {extra}
        <CloseButton onClick={onClose} />
      </div>
      {children}
    </div>
  )
  return page ? dialog : <div className="wizard-overlay" onMouseDown={outsideCloses ? onClose : undefined}>{dialog}</div>
}

export function StepDots({ count, step }: { count: number; step: number }): React.JSX.Element {
  return (
    <div className="dialog-dots">
      {Array.from({ length: count }, (_, i) => <span key={i} className={`wz-dot${i < step ? ' done' : i === step ? ' active' : ''}`} />)}
    </div>
  )
}

/** The foot of a step-by-step guide: Back at the left, then a way out and the step's own button at the right. */
export function StepFooter({ onBack, onCancel, cancelLabel = 'Cancel', children }: { onBack?: () => void; onCancel: () => void; cancelLabel?: string; children: React.ReactNode }): React.JSX.Element {
  return (
    <div className="dialog-foot">
      {onBack && <button type="button" className="btn" onClick={onBack}>← Back</button>}
      <span className="dialog-foot-gap" />
      <button type="button" className="btn" onClick={onCancel}>{cancelLabel}</button>
      {children}
    </div>
  )
}
