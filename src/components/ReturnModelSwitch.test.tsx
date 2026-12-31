// @vitest-environment jsdom
import { describe, it, expect, afterEach, beforeEach } from 'vitest'
import React from 'react'
import { render, screen, fireEvent, cleanup } from '@testing-library/react'
import { ReturnModelChip, ReturnModelBanner } from './ReturnModelSwitch'
import { getReturnModel, setReturnModel } from '../state/returnModel'

afterEach(cleanup)
beforeEach(() => { localStorage.clear(); setReturnModel('assumed') })

const Both = ({ hidden = false, tab = 'dashboard' }: { hidden?: boolean; tab?: string }) => <><ReturnModelChip tab={tab} /><ReturnModelBanner hidden={hidden} /></>

describe('ReturnModelChip', () => {
  it('reads Assumed by default and has no banner', () => {
    render(<Both />)
    const chip = screen.getByRole('button', { name: /Returns: Assumed/ })
    expect(chip.getAttribute('aria-haspopup')).toBe('menu')
    expect(chip.getAttribute('aria-expanded')).toBe('false')
    expect(screen.queryByRole('status')).toBeNull()
  })

  it('is muted, and still works, on a tab with nothing that moves with it', () => {
    render(<Both tab="cashflow" />)
    const chip = screen.getByRole('button', { name: /Returns: Assumed/ })
    expect(chip.className).toContain('unused')
    fireEvent.click(chip)
    expect(screen.getAllByRole('menuitemradio')).toHaveLength(3)
    cleanup()
    render(<Both />)
    expect(screen.getByRole('button', { name: /Returns: Assumed/ }).className).not.toContain('unused')
  })

  it('opens a menu of three radios and writes the choice to localStorage', () => {
    render(<Both />)
    fireEvent.click(screen.getByRole('button', { name: /Returns: Assumed/ }))
    expect(screen.getAllByRole('menuitemradio')).toHaveLength(3)
    expect(screen.getByRole('menuitemradio', { name: /Assumed returns/ }).getAttribute('aria-checked')).toBe('true')
    fireEvent.click(screen.getByRole('menuitemradio', { name: /Historical returns/ }))
    expect(localStorage.getItem('corollary_return_model')).toBe('historical')
    expect(screen.queryByRole('menu')).toBeNull()
    expect(screen.getByRole('button', { name: /Returns: Historical/ })).toBeTruthy()
  })

  it('closes on Escape and on an outside click', () => {
    render(<Both />)
    fireEvent.click(screen.getByRole('button', { name: /Returns: Assumed/ }))
    fireEvent.keyDown(document, { key: 'Escape' })
    expect(screen.queryByRole('menu')).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: /Returns: Assumed/ }))
    fireEvent.mouseDown(document.body)
    expect(screen.queryByRole('menu')).toBeNull()
  })
})

describe('ReturnModelBanner', () => {
  it('shows for Historical and Both, and Back to assumed resets the preference', () => {
    setReturnModel('historical')
    render(<Both />)
    expect(screen.getByRole('status').textContent).toContain('Historical returns are on')
    fireEvent.click(screen.getByRole('button', { name: 'Back to assumed' }))
    expect(getReturnModel()).toBe('assumed')
    expect(screen.queryByRole('status')).toBeNull()
  })

  it('names the range for Both', () => {
    setReturnModel('both')
    render(<Both />)
    expect(screen.getByRole('status').textContent).toContain('Showing both models')
  })

  it('stays hidden when told to (Compare)', () => {
    setReturnModel('historical')
    render(<Both hidden />)
    expect(screen.queryByRole('status')).toBeNull()
    expect(screen.getByRole('button', { name: /Returns: Historical/ })).toBeTruthy()
  })
})
