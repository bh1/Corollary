import { describe, it, expect } from 'vitest'
import { MANIFEST, TABS, TAB_TITLES, isTabEnabled } from './tabsManifest'

// './tabs/*.tsx' is the exact glob string tabsManifest.ts's `import(`./tabs/${path}.tsx`)`
// expands to, so this sees the same file set that ships as tab chunks.
const tabModules = import.meta.glob('./tabs/*.tsx')
const appSource = Object.values(import.meta.glob('./App.tsx', { query: '?raw', import: 'default', eager: true }))[0] as string

describe('tab module smoke sweep', () => {
  it.each(MANIFEST)('$path imports cleanly and exports $path', async ({ path }) => {
    const load = tabModules[`./tabs/${path}.tsx`]
    expect(load, `no module at ./tabs/${path}.tsx`).toBeTypeOf('function')
    const mod = (await load()) as Record<string, unknown>
    expect(typeof mod[path]).toBe('function')
  })

  it('every .tsx file in src/tabs/ has a manifest entry', () => {
    const onDisk = Object.keys(tabModules)
      .map((p) => p.replace(/^\.\/tabs\/|\.tsx$/g, ''))
      .sort()
    expect(onDisk).toEqual([...MANIFEST.map((t) => t.path)].sort())
  })

  it('has no duplicate route ids in the manifest', () => {
    expect(new Set(MANIFEST.map((t) => t.route)).size).toBe(MANIFEST.length)
  })

  it('gives every route a title for the top bar and the Tab inputs panel', () => {
    expect(MANIFEST.map((t) => t.route).filter((r) => !TAB_TITLES[r])).toEqual([])
  })

  // The Dashboard opens every launch, so a loading placeholder there is a delay on every launch. Any other tab made
  // eager would grow the main bundle, so this list changes only on purpose.
  it('loads every tab on demand except the Dashboard, which App.tsx imports normally', () => {
    expect(MANIFEST.filter((t) => t.eager).map((t) => t.route)).toEqual(['dashboard'])
    expect(TABS.dashboard).toBeUndefined()
    expect(appSource).toContain("import { Dashboard } from './tabs/Dashboard'")
    expect(appSource).not.toMatch(/import\('\.\/tabs\//)
  })

  it('dashboard and inputs are always enabled (no flag on their manifest entries)', () => {
    expect(MANIFEST.find((t) => t.route === 'dashboard')?.flag).toBeUndefined()
    expect(MANIFEST.find((t) => t.route === 'inputs')?.flag).toBeUndefined()
  })

  it('isTabEnabled matches every route currently present in TABS', () => {
    for (const { route, eager } of MANIFEST) {
      expect(isTabEnabled(route)).toBe(!!eager || route in TABS)
    }
  })

  it('isTabEnabled is false for an unknown route', () => {
    expect(isTabEnabled('not-a-real-route')).toBe(false)
  })
})
