// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { renderHook, act, waitFor } from '@testing-library/react'

const setTheme = vi.fn().mockResolvedValue(undefined)
vi.mock('@tauri-apps/api/window', () => ({ getCurrentWindow: () => ({ setTheme }) }))

const { useTheme } = await import('./useTheme')

describe('useTheme', () => {
  beforeEach(() => {
    localStorage.clear()
    setTheme.mockClear()
  })

  it('tells the native window which theme the app is in, at launch and on change', async () => {
    localStorage.setItem('corollary-theme', 'light')
    const { result } = renderHook(() => useTheme())
    await waitFor(() => expect(setTheme).toHaveBeenLastCalledWith('light'))
    act(() => result.current.setTheme('dark'))
    await waitFor(() => expect(setTheme).toHaveBeenLastCalledWith('dark'))
    expect(document.documentElement.getAttribute('data-theme')).toBe('dark')
  })

  it('holds colour fades off while the theme switches, then lets them back', async () => {
    const root = document.documentElement
    const { result } = renderHook(() => useTheme())
    act(() => result.current.setTheme('light'))
    expect(root.classList.contains('theme-switching')).toBe(true)
    await waitFor(() => expect(root.classList.contains('theme-switching')).toBe(false))
  })
})
