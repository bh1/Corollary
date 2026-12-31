// @vitest-environment jsdom
import { describe, it, expect, afterEach, vi } from 'vitest'
import React, { useState } from 'react'
import { act, render, screen, fireEvent, cleanup } from '@testing-library/react'
import { FieldInput, FieldRow, TipIcon, ToggleRow, commitOpenDrafts, useFieldTip } from '@corollary/ui'

afterEach(cleanup)

function Harness({ onCommit, inputMode = 'decimal' }: { onCommit: (s: string) => void; inputMode?: 'decimal' | 'numeric' }): React.JSX.Element {
  const [value, setValue] = useState('575,000')
  return <FieldInput ariaLabel="Balance" value={value} inputMode={inputMode} onCommit={s => { onCommit(s); if (/^[\d,]+$/.test(s)) setValue(Number(s.replace(/,/g, '')).toLocaleString('en-US')) }} />
}

const setup = () => {
  const onCommit = vi.fn()
  const outer = vi.fn()
  render(<div onKeyDown={outer}><Harness onCommit={onCommit} /></div>)
  return { onCommit, outer, box: screen.getByLabelText('Balance') as HTMLInputElement }
}
const selected = (el: HTMLInputElement) => el.value.slice(el.selectionStart!, el.selectionEnd!)

describe('a number field', () => {
  it('selects its whole value on keyboard focus and again after Enter', () => {
    const { box, onCommit } = setup()
    act(() => box.focus())
    expect(selected(box)).toBe('575,000')
    fireEvent.change(box, { target: { value: '90000' } })
    fireEvent.keyDown(box, { key: 'Enter' })
    expect(onCommit).toHaveBeenCalledExactlyOnceWith('90000')
    expect(box.value).toBe('90,000')
    expect(selected(box)).toBe('90,000')
  })

  it('selects on the first click, but not over a part already dragged, and a second click keeps the cursor', () => {
    const { box } = setup()
    const press = () => { fireEvent.mouseDown(box, { button: 0, detail: 1 }); act(() => box.focus()) }
    press()
    box.setSelectionRange(3, 3)
    fireEvent.click(box)
    expect(selected(box)).toBe('575,000')
    fireEvent.mouseDown(box, { button: 0, detail: 1 })
    box.setSelectionRange(2, 2)
    fireEvent.click(box)
    expect(selected(box)).toBe('')
    act(() => box.blur())
    press()
    box.setSelectionRange(0, 3)
    fireEvent.click(box)
    expect(selected(box)).toBe('575')
  })

  it('Escape puts the old value back, stores nothing, and reaches the dialog only when no edit is open', () => {
    const { box, onCommit, outer } = setup()
    // The trace drawer, Scenarios and Compare listen on the document.
    const onDocument = vi.fn()
    document.addEventListener('keydown', onDocument)
    act(() => box.focus())
    fireEvent.change(box, { target: { value: '12' } })
    fireEvent.keyDown(box, { key: 'Escape' })
    expect(box.value).toBe('575,000')
    expect(outer).not.toHaveBeenCalled()
    expect(onDocument).not.toHaveBeenCalled()
    fireEvent.keyDown(box, { key: 'Escape' })
    expect(outer).toHaveBeenCalledTimes(1)
    expect(onDocument).toHaveBeenCalledTimes(1)
    document.removeEventListener('keydown', onDocument)
    fireEvent.blur(box)
    expect(onCommit).not.toHaveBeenCalled()
  })
})

describe('the tip of a field', () => {
  const box = () => document.querySelector('.tooltip-box')?.textContent ?? null
  const row = (onCommit = vi.fn()) => {
    render(<FieldRow label="Salary" tip="Before tax." value="90,000" onCommit={onCommit} />)
    return screen.getByRole('textbox', { name: 'Salary' }) as HTMLInputElement
  }
  const describedBy = (el: HTMLElement) => document.getElementById(el.getAttribute('aria-describedby')!)?.textContent

  it('describes the field, and its icon is no Tab stop and no part of the field name', () => {
    const el = row()
    expect(describedBy(el)).toBe('Before tax.')
    const icon = screen.getByText('ⓘ')
    expect([icon.hasAttribute('tabindex'), icon.getAttribute('aria-hidden')]).toEqual([false, 'true'])
  })

  it.each([['F1', { key: 'F1' }], ['Alt+Down', { key: 'ArrowDown', altKey: true }]])('%s shows it and hides it', (_, key) => {
    const el = row()
    fireEvent.keyDown(el, key)
    expect(box()).toBe('Before tax.')
    fireEvent.keyDown(el, key)
    expect(box()).toBeNull()
    fireEvent.keyDown(el, key)
    fireEvent.blur(el)
    expect(box()).toBeNull()
  })

  it('Escape hides it and nothing else: the edit and the dialog stay until the next Escape', () => {
    const outer = vi.fn(), onDocument = vi.fn(), onCommit = vi.fn()
    document.addEventListener('keydown', onDocument)
    render(<div onKeyDown={outer}><FieldRow label="Salary" tip="Before tax." value="90,000" onCommit={onCommit} /></div>)
    const el = screen.getByRole('textbox', { name: 'Salary' }) as HTMLInputElement
    act(() => el.focus())
    fireEvent.change(el, { target: { value: '12' } })
    fireEvent.keyDown(el, { key: 'F1' })
    outer.mockClear(); onDocument.mockClear()
    fireEvent.keyDown(el, { key: 'Escape' })
    expect([box(), el.value, outer.mock.calls.length, onDocument.mock.calls.length]).toEqual([null, '12', 0, 0])
    fireEvent.keyDown(el, { key: 'Escape' })
    expect([el.value, outer.mock.calls.length]).toEqual(['90,000', 0])
    fireEvent.keyDown(el, { key: 'Escape' })
    expect(outer).toHaveBeenCalledTimes(1)
    expect(onCommit).not.toHaveBeenCalled()
    document.removeEventListener('keydown', onDocument)
  })

  it('works from a switch, and from a list only with F1, since Alt+Down opens the list itself', () => {
    function Pick(): React.JSX.Element {
      const tip = useFieldTip('How you file.')
      return <><select aria-label="Status" {...tip.control}><option>Single</option></select>{tip.node}</>
    }
    render(<><ToggleRow label="Own a home" tip="Now or later." checked onChange={() => {}} /><Pick /></>)
    const toggle = screen.getByRole('switch')
    expect(describedBy(toggle)).toBe('Now or later.')
    fireEvent.keyDown(toggle, { key: 'F1' })
    expect(box()).toBe('Now or later.')
    fireEvent.keyDown(toggle, { key: 'Escape' })
    const select = screen.getByLabelText('Status')
    fireEvent.keyDown(select, { key: 'ArrowDown', altKey: true })
    expect(box()).toBeNull()
    fireEvent.keyDown(select, { key: 'F1' })
    expect(box()).toBe('How you file.')
  })

  it('an icon with no field of its own is still reached with Tab', () => {
    render(<TipIcon text="A heading's note." />)
    expect(screen.getByRole('img', { name: "A heading's note." }).tabIndex).toBe(0)
  })

  it('a field without a tip has no description and leaves the keys alone', () => {
    render(<FieldRow label="Salary" value="1" onCommit={() => {}} />)
    const el = screen.getByRole('textbox', { name: 'Salary' })
    expect(el.hasAttribute('aria-describedby')).toBe(false)
    expect(fireEvent.keyDown(el, { key: 'F1' })).toBe(true)
  })
})

describe('commitOpenDrafts', () => {
  it('confirms a typed value once, keeps focus, and does nothing for an untouched field', () => {
    const { box, onCommit } = setup()
    act(() => box.focus())
    act(() => commitOpenDrafts())
    expect(onCommit).not.toHaveBeenCalled()
    fireEvent.change(box, { target: { value: '77777' } })
    act(() => commitOpenDrafts())
    act(() => commitOpenDrafts())
    expect(onCommit).toHaveBeenCalledExactlyOnceWith('77777')
    expect(document.activeElement).toBe(box)
    expect(box.value).toBe('77,777')
  })
})

describe('a text field', () => {
  it('is not selected by a click', () => {
    render(<FieldInput ariaLabel="Name" value="Morgan" onCommit={() => {}} />)
    const box = screen.getByLabelText('Name') as HTMLInputElement
    fireEvent.mouseDown(box, { button: 0, detail: 1 })
    act(() => box.focus())
    box.setSelectionRange(2, 2)
    fireEvent.click(box)
    expect(selected(box)).toBe('')
  })
})
