/** True on macOS (and iPadOS-style Macs). Read at call time so a test can stub the user agent. */
export function isMacPlatform(): boolean {
  if (typeof navigator === 'undefined') return false
  const nav = navigator as Navigator & { userAgentData?: { platform?: string } }
  return /mac/i.test(nav.userAgentData?.platform ?? navigator.platform ?? navigator.userAgent ?? '')
}

/** The command palette's shortcut as the user's keyboard names it. */
export const paletteShortcut = (): string => (isMacPlatform() ? '⌘K' : 'Ctrl+K')

export const undoShortcut = (): string => (isMacPlatform() ? '⌘Z' : 'Ctrl+Z')
export const redoShortcut = (): string => (isMacPlatform() ? '⇧⌘Z' : 'Ctrl+Y')
