// @vitest-environment jsdom
import { describe, it, expect, afterEach, beforeEach, vi } from 'vitest'
import React from 'react'
import { render, screen, fireEvent, cleanup, act } from '@testing-library/react'
import { TipIcon } from './Tooltip'
import { splitTooltipText } from '@corollary/ui'

const visible = (): HTMLElement | null => document.querySelector('.tooltip-box--visible')

function focusVisible(on: boolean): void {
  const real = HTMLElement.prototype.matches
  vi.spyOn(HTMLElement.prototype, 'matches').mockImplementation(function (this: HTMLElement, sel: string) {
    return sel === ':focus-visible' ? on : real.call(this, sel)
  })
}

beforeEach(() => { vi.useFakeTimers() })
afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
  vi.useRealTimers()
})

describe('Tooltip', () => {
  it('opens after a short hover delay, not instantly', () => {
    render(<TipIcon text="Hello" />)
    fireEvent.mouseEnter(screen.getByText('ⓘ').parentElement as HTMLElement)
    expect(visible()).toBeNull()
    act(() => { vi.advanceTimersByTime(250) })
    expect(visible()?.textContent).toBe('Hello')
  })

  it('never opens when the pointer leaves before the delay', () => {
    render(<TipIcon text="Hello" />)
    const wrap = screen.getByText('ⓘ').parentElement as HTMLElement
    fireEvent.mouseEnter(wrap)
    act(() => { vi.advanceTimersByTime(100) })
    fireEvent.mouseLeave(wrap)
    act(() => { vi.advanceTimersByTime(500) })
    expect(document.querySelector('.tooltip-box')).toBeNull()
  })

  it('closes on mouse leave', () => {
    render(<TipIcon text="Hello" />)
    const wrap = screen.getByText('ⓘ').parentElement as HTMLElement
    fireEvent.mouseEnter(wrap)
    act(() => { vi.advanceTimersByTime(250) })
    fireEvent.mouseLeave(wrap)
    expect(document.querySelector('.tooltip-box')).toBeNull()
  })

  it('closes on Escape while keyboard focus stays on the icon', () => {
    focusVisible(true)
    render(<TipIcon text="Hello" />)
    fireEvent.focus(screen.getByText('ⓘ'))
    expect(visible()).not.toBeNull()
    fireEvent.keyDown(document, { key: 'Escape' })
    expect(document.querySelector('.tooltip-box')).toBeNull()
  })

  it('closes when anything scrolls, since the box is fixed-position', () => {
    render(<TipIcon text="Hello" />)
    fireEvent.mouseEnter(screen.getByText('ⓘ').parentElement as HTMLElement)
    act(() => { vi.advanceTimersByTime(250) })
    fireEvent.scroll(document.body)
    expect(document.querySelector('.tooltip-box')).toBeNull()
  })

  it('closes when the window loses focus', () => {
    render(<TipIcon text="Hello" />)
    fireEvent.mouseEnter(screen.getByText('ⓘ').parentElement as HTMLElement)
    act(() => { vi.advanceTimersByTime(250) })
    fireEvent.blur(window)
    expect(document.querySelector('.tooltip-box')).toBeNull()
  })

  it('opens on keyboard focus but not on focus that came from a mouse click', () => {
    focusVisible(false)
    render(<TipIcon text="Hello" />)
    fireEvent.focus(screen.getByText('ⓘ'))
    expect(document.querySelector('.tooltip-box')).toBeNull()
    vi.restoreAllMocks()
    focusVisible(true)
    fireEvent.focus(screen.getByText('ⓘ'))
    expect(visible()?.textContent).toBe('Hello')
  })
})

describe('splitTooltipText', () => {
  it('breaks a tip into one chunk per sentence and loses no characters', () => {
    const text = 'Counts as ordinary income. Drives IRMAA and ACA MAGI! Does it matter? Yes, (see Glossary).'
    const chunks = splitTooltipText(text)
    expect(chunks).toHaveLength(4)
    expect(chunks.join('')).toBe(text)
  })

  it('leaves a single sentence as one chunk', () => {
    expect(splitTooltipText('Hello')).toEqual(['Hello'])
    expect(splitTooltipText('Raise above inflation. ')).toEqual(['Raise above inflation. '])
  })

  it('does not split on abbreviations, initials or decimals', () => {
    for (const text of [
      'Use a Roth, e.g. Roth conversions, early.',
      'Traditional vs. Roth matters here.',
      'Applies to the U.S. Treasury only.',
      'Rate is 4.5% on $1.5M in 2026.',
      'Named J. Smith in the plan.',
    ]) expect(splitTooltipText(text)).toEqual([text])
  })

  it('honours explicit newlines as topic breaks', () => {
    const text = 'First topic with no period\nSecond topic. Third.'
    const chunks = splitTooltipText(text)
    expect(chunks).toEqual(['First topic with no period\n', 'Second topic. ', 'Third.'])
    expect(chunks.join('')).toBe(text)
  })
})

describe('Tooltip line breaks', () => {
  it('renders one block per sentence while the text content is unchanged', () => {
    const text = 'One sentence. Two sentences. Three sentences.'
    render(<TipIcon text={text} />)
    fireEvent.mouseEnter(screen.getByText('ⓘ').parentElement as HTMLElement)
    act(() => { vi.advanceTimersByTime(250) })
    expect(document.querySelectorAll('.tooltip-box .tooltip-p')).toHaveLength(3)
    expect(visible()?.textContent ?? document.querySelector('.tooltip-box')?.textContent).toBe(text)
  })
})
