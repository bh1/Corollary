import { useState, useEffect } from 'react'

type Theme = 'dark' | 'light'

/** The theme on screen now. A chart lists it as a dependency: a canvas keeps the colours it was drawn with. */
export const activeTheme = (): string =>
  (typeof document === 'undefined' ? null : document.documentElement.getAttribute?.('data-theme')) ?? 'dark'

export function useTheme() {
  const [theme, setThemeState] = useState<Theme>(() => {
    const stored = localStorage.getItem('corollary-theme')
    return stored === 'light' ? 'light' : 'dark'
  })

  useEffect(() => {
    document.documentElement.setAttribute('data-theme', theme)
    localStorage.setItem('corollary-theme', theme)
    // The native title bar follows the theme (a dark app under a light Windows title bar looks broken); a plain browser has no window to theme.
    void import('@tauri-apps/api/window').then(({ getCurrentWindow }) => getCurrentWindow().setTheme(theme)).catch(() => {})
  }, [theme])

  function setTheme(t: Theme) {
    // Before the redraw, so charts drawn as SVG read the new colours.
    const root = document.documentElement
    // Buttons and links fade their colours on hover; without this they lag behind the rest of the page.
    root.classList.add('theme-switching')
    root.setAttribute('data-theme', t)
    setThemeState(t)
    requestAnimationFrame(() => requestAnimationFrame(() => root.classList.remove('theme-switching')))
  }

  return { theme, setTheme }
}
