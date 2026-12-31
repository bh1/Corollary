// @vitest-environment jsdom
import { describe, it, expect, afterEach } from 'vitest'
import React, { useState } from 'react'
import { render, screen, fireEvent, cleanup } from '@testing-library/react'
import { useDialogFocus } from './useDialogFocus'

afterEach(cleanup)

function Dialog({ onClose }: { onClose: () => void }): React.JSX.Element {
  const { ref, onKeyDown } = useDialogFocus<HTMLDivElement>()
  return (
    <div ref={ref} tabIndex={-1} role="dialog" aria-label="Test" onKeyDown={onKeyDown}>
      <button>First</button>
      <button disabled>Disabled</button>
      <button hidden>Hidden</button>
      <button onClick={onClose}>Last</button>
    </div>
  )
}

function Page(): React.JSX.Element {
  const [open, setOpen] = useState(false)
  return (
    <>
      <button onClick={() => setOpen(true)}>Open</button>
      {open && <Dialog onClose={() => setOpen(false)} />}
    </>
  )
}

function Persistent({ open }: { open: boolean }): React.JSX.Element {
  const { ref } = useDialogFocus<HTMLDivElement>(open)
  return <div ref={ref} tabIndex={-1}>{open && <button>Inside</button>}</div>
}

describe('useDialogFocus', () => {
  it('moves focus to the first control on open and back to the opener on close', () => {
    render(<Page />)
    const opener = screen.getByText('Open')
    opener.focus()
    fireEvent.click(opener)
    expect(document.activeElement).toBe(screen.getByText('First'))
    fireEvent.click(screen.getByText('Last'))
    expect(screen.queryByRole('dialog')).toBeNull()
    expect(document.activeElement).toBe(opener)
  })

  it('keeps Tab and Shift+Tab inside, skipping disabled and hidden controls', () => {
    render(<Page />)
    fireEvent.click(screen.getByText('Open'))
    const first = screen.getByText('First')
    const last = screen.getByText('Last')
    last.focus()
    fireEvent.keyDown(last, { key: 'Tab' })
    expect(document.activeElement).toBe(first)
    fireEvent.keyDown(first, { key: 'Tab', shiftKey: true })
    expect(document.activeElement).toBe(last)
  })

  it('works for a dialog that comes and goes inside a mounted component', () => {
    const outside = document.createElement('button')
    document.body.appendChild(outside)
    outside.focus()
    const { rerender } = render(<Persistent open={false} />)
    expect(document.activeElement).toBe(outside)
    rerender(<Persistent open />)
    expect(document.activeElement).toBe(screen.getByText('Inside'))
    rerender(<Persistent open={false} />)
    expect(document.activeElement).toBe(outside)
    outside.remove()
  })
})
