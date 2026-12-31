import { describe, it, expect, vi, afterEach } from 'vitest'
import { isMacPlatform, paletteShortcut, redoShortcut, undoShortcut } from './platform'
import { visibleTourSteps } from '../components/tourSteps'

afterEach(() => vi.unstubAllGlobals())

const stubNavigator = (platform: string, userAgent = ''): void => { vi.stubGlobal('navigator', { platform, userAgent }) }

describe('platform', () => {
  it('names the shortcut for the keyboard in use', () => {
    stubNavigator('MacIntel')
    expect(isMacPlatform()).toBe(true)
    expect([paletteShortcut(), undoShortcut(), redoShortcut()]).toEqual(['⌘K', '⌘Z', '⇧⌘Z'])
    stubNavigator('Win32')
    expect(isMacPlatform()).toBe(false)
    expect([paletteShortcut(), undoShortcut(), redoShortcut()]).toEqual(['Ctrl+K', 'Ctrl+Z', 'Ctrl+Y'])
  })

  it('prefers userAgentData where the engine offers it', () => {
    vi.stubGlobal('navigator', { platform: '', userAgent: '', userAgentData: { platform: 'macOS' } })
    expect(isMacPlatform()).toBe(true)
  })

  it('shows only the matching shortcut in the tour', () => {
    const find = () => visibleTourSteps().find(s => s.id === 'find')!.body
    stubNavigator('Win32')
    expect(find()).toContain('or Ctrl+K, finds')
    expect(find()).not.toContain('⌘')
    stubNavigator('MacIntel')
    expect(find()).toContain('or ⌘K, finds')
    expect(find()).not.toContain('Windows')
  })
})
