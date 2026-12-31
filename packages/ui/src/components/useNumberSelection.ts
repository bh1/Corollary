import { useRef } from 'react'
import type React from 'react'

type Handlers = Pick<React.DOMAttributes<HTMLInputElement>, 'onFocus' | 'onMouseDown' | 'onClick'>

/**
 * Selects a number field's whole value when it gets focus, so typing replaces it. A click selects only once the
 * button is up and nothing was dragged: both engines place the cursor during the press, which would drop a selection
 * made on focus. A second click places the cursor.
 */
export function useNumberSelection(enabled = true): Handlers {
  // 'pressed' lasts from a press to the focus it causes; 'click' from that focus to the end of the click.
  const pending = useRef<'pressed' | 'click' | null>(null)
  if (!enabled) return {}
  return {
    onMouseDown: e => {
      const el = e.currentTarget
      const focused = el.ownerDocument.activeElement === el
      pending.current = e.button === 0 && !focused ? 'pressed' : null
      // A field keeps its selection after losing focus. Pressing on selected text would start moving that text, so a
      // drag could not select part of it and the cursor would only be placed after the click. Clearing it takes effect only once the field has focus.
      if (e.button === 0 && e.detail === 1 && !e.shiftKey && el.selectionStart !== el.selectionEnd) {
        if (!focused) el.focus({ preventScroll: true })
        el.setSelectionRange(el.value.length, el.value.length)
      }
    },
    onFocus: e => {
      if (pending.current === 'pressed') pending.current = 'click'
      else e.currentTarget.select()
    },
    onClick: e => {
      const el = e.currentTarget
      if (pending.current === 'click' && el.selectionStart === el.selectionEnd) el.select()
      pending.current = null
    },
  }
}
