// @vitest-environment jsdom
import { describe, it, expect, afterEach, vi } from 'vitest'
import React from 'react'
import { render, screen, cleanup, fireEvent, act } from '@testing-library/react'
import { AppErrorBoundary } from './AppErrorBoundary'
import { useInputsStore } from '../state/store'

const backup = vi.hoisted(() => vi.fn())
vi.mock('../state/storage', async (orig) => {
  const actual = await orig<typeof import('../state/storage')>()
  return { ...actual, storage: { ...actual.storage, backupBeforeImport: backup, saveActive: vi.fn().mockResolvedValue(undefined) } }
})

afterEach(cleanup)

function Boom(): React.JSX.Element {
  throw new Error('render failed')
}

describe('AppErrorBoundary', () => {
  it('shows recovery actions instead of a blank window when the shell throws', () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    render(<AppErrorBoundary><Boom /></AppErrorBoundary>)
    expect(screen.getByRole('alert').textContent).toContain('render failed')
    expect(screen.getByText('Export my plan')).toBeTruthy()
    expect(screen.getByText('Reset to defaults')).toBeTruthy()
  })

  it('asks inline before resetting, without a native dialog, and Cancel backs out', () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    const nativeConfirm = vi.spyOn(window, 'confirm')
    render(<AppErrorBoundary><Boom /></AppErrorBoundary>)
    expect(screen.queryByRole('alertdialog')).toBeNull()
    fireEvent.click(screen.getByText('Reset to defaults'))
    expect(screen.getByRole('alertdialog', { name: 'Confirm the reset' }).textContent).toContain('Reset every input to the defaults?')
    fireEvent.click(screen.getByText('Cancel'))
    expect(screen.queryByRole('alertdialog')).toBeNull()
    expect(nativeConfirm).not.toHaveBeenCalled()
    nativeConfirm.mockRestore()
  })

  it('keeps a copy before resetting, and resets without one only when asked again', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    const reload = vi.fn()
    vi.stubGlobal('location', { ...window.location, reload })
    useInputsStore.getState().update('annualSpend', 43_000)
    backup.mockRejectedValue(new Error('disk full'))
    render(<AppErrorBoundary><Boom /></AppErrorBoundary>)
    fireEvent.click(screen.getByText('Reset to defaults'))
    await act(async () => { fireEvent.click(screen.getByText('Yes, reset')) })
    expect(useInputsStore.getState().inputs.annualSpend).toBe(43_000)
    expect(reload).not.toHaveBeenCalled()
    expect(screen.getByRole('alert').textContent).toContain('nothing was reset')
    await act(async () => { fireEvent.click(screen.getByText('Reset without a copy')) })
    expect(useInputsStore.getState().inputs.annualSpend).not.toBe(43_000)
    expect(reload).toHaveBeenCalledOnce()
    vi.unstubAllGlobals()
  })

  it('renders its children when nothing throws', () => {
    render(<AppErrorBoundary><p>fine</p></AppErrorBoundary>)
    expect(screen.getByText('fine')).toBeTruthy()
  })
})
