import React, { useCallback, useEffect, useRef } from 'react'

const FOCUSABLE = 'a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])'

export function focusableIn(root: HTMLElement): HTMLElement[] {
  return Array.from(root.querySelectorAll<HTMLElement>(FOCUSABLE)).filter(el => !el.closest('[hidden], [inert]'))
}

/**
 * Modal focus for a dialog: on open, focus moves into it (its first control, or the dialog itself,
 * which needs tabIndex={-1}) unless something inside already has it; Tab and Shift+Tab cycle inside it;
 * on close, focus returns to whatever opened it. Escape stays with each dialog, since what it means
 * differs (close, step back, cancel a rename). `open` is for a dialog rendered inside a component
 * that stays mounted while the dialog comes and goes.
 */
export function useDialogFocus<T extends HTMLElement>(open = true): { ref: React.RefObject<T | null>; onKeyDown: (e: React.KeyboardEvent) => void } {
  const ref = useRef<T>(null)

  useEffect(() => {
    if (!open) return
    const opener = document.activeElement instanceof HTMLElement ? document.activeElement : null
    const el = ref.current
    if (el && !el.contains(document.activeElement)) (focusableIn(el)[0] ?? el).focus({ preventScroll: true })
    return () => { if (opener && opener.isConnected) opener.focus({ preventScroll: true }) }
  }, [open])

  const onKeyDown = useCallback((e: React.KeyboardEvent) => {
    const el = ref.current
    if (e.key !== 'Tab' || !el) return
    const items = focusableIn(el)
    if (items.length === 0) { e.preventDefault(); return }
    const first = items[0]
    const last = items[items.length - 1]
    const active = document.activeElement
    if (!el.contains(active) || (e.shiftKey && (active === first || active === el))) { e.preventDefault(); (e.shiftKey ? last : first).focus() }
    else if (!e.shiftKey && active === last) { e.preventDefault(); first.focus() }
  }, [])

  return { ref, onKeyDown }
}
