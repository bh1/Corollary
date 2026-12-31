import { describe, it, expect } from 'vitest'
import { LEGAL_REFERENCES } from './constants/legalReferenceRegistry'
import { STATE_INCOME_TAX_TABLE } from './constants/stateIncomeTax'

const files = import.meta.glob(['../src-tauri/tauri.conf.json', '../src-tauri/capabilities/*'], {
  query: '?raw',
  import: 'default',
  eager: true,
}) as Record<string, string>

const read = (name: string): unknown => {
  const key = Object.keys(files).find((k) => k.endsWith(name))
  if (!key) throw new Error(`${name} not found`)
  return JSON.parse(files[key])
}

const config = read('tauri.conf.json') as { app: { security: { csp: string }; windows: object[] }; plugins?: object }
const csp = config.app.security.csp
const directives = new Map(csp.split(';').map((d) => d.trim()).filter(Boolean).map((d) => {
  const [name, ...sources] = d.split(/\s+/)
  return [name, sources] as const
}))

type Permission = string | { identifier: string; allow?: { url?: string; path?: string }[] }
const capability = read('default.json') as { permissions: Permission[]; windows: string[] }
const permissions = capability.permissions
const idOf = (p: Permission): string => (typeof p === 'string' ? p : p.identifier)

describe('Content Security Policy', () => {
  it('shuts the directives that do not fall back to default-src', () => {
    for (const name of ['base-uri', 'form-action', 'object-src', 'frame-ancestors']) {
      expect(directives.get(name), name).toEqual(["'none'"])
    }
  })

  it('keeps scripts to the app itself, with no eval and no remote script', () => {
    expect(directives.get('default-src')).toEqual(["'self'"])
    expect(directives.get('script-src')).toEqual(["'self'"])
    expect(csp).not.toMatch(/unsafe-eval|wasm-unsafe-eval|blob:|\*/)
  })

  it('allows network access only to Tauri IPC and the update check', () => {
    expect(directives.get('connect-src')?.slice().sort()).toEqual(['http://ipc.localhost', 'https://api.github.com', 'ipc:'])
  })
})

describe('Tauri capabilities', () => {
  // Every permission is a way for page code to reach the computer. Adding one means editing this list.
  const APP_DATA = [{ path: '$APPDATA' }, { path: '$APPDATA/**' }]
  const GRANTED: Permission[] = [
    'core:default',
    'core:webview:allow-print',
    'core:window:allow-set-theme',
    'core:webview:allow-set-webview-zoom',
    'dialog:allow-save',
    { identifier: 'opener:allow-open-url', allow: [{ url: 'https://*' }] },
    'fs:allow-read-text-file',
    'fs:allow-write-text-file',
    'fs:allow-appdata-read-recursive',
    'fs:allow-appdata-write-recursive',
    'fs:allow-appdata-meta-recursive',
    { identifier: 'fs:allow-exists', allow: APP_DATA },
    { identifier: 'fs:allow-mkdir', allow: APP_DATA },
    { identifier: 'fs:scope', allow: APP_DATA },
  ]

  it('grants exactly these permissions', () => {
    expect(permissions).toEqual(GRANTED)
  })

  it('has one capability file, for the main window, with no remote page allowed in', () => {
    expect(Object.keys(files).filter((k) => k.includes('/capabilities/'))).toHaveLength(1)
    expect(Object.keys(capability).sort()).toEqual(['$schema', 'description', 'identifier', 'permissions', 'windows'])
    expect(capability.windows).toEqual(['main'])
  })
})

describe('Tauri app settings', () => {
  it('sets the policy and no other security switch', () => {
    expect(Object.keys(config.app).sort()).toEqual(['security', 'windows'])
    expect(Object.keys(config.app.security)).toEqual(['csp'])
    for (const w of config.app.windows) expect(w).not.toHaveProperty('devtools')
  })

  it('loads styles, images and fonts only from the app', () => {
    expect(directives.get('style-src')).toEqual(["'self'", "'unsafe-inline'"])
    expect(directives.get('img-src')).toEqual(["'self'", 'data:'])
    expect(directives.get('font-src')).toEqual(["'self'", 'data:'])
  })

  it('turns the updater on in the config and the permissions together', () => {
    const granted = permissions.map(idOf)
    expect(granted.includes('updater:default') && granted.includes('process:allow-restart')).toBe('updater' in (config.plugins ?? {}))
  })
})

describe('every link the app opens is inside the https scope', () => {
  const isHttps = (u: string): boolean => u.startsWith('https://')

  it('the legal-source registry', () => {
    const urls = LEGAL_REFERENCES.map((r) => r.sourceUrl).filter(Boolean)
    expect(urls.length).toBeGreaterThan(10)
    for (const u of urls) expect(isHttps(u), u).toBe(true)
  })

  it('the bundled state income tax table', () => {
    for (const [code, row] of Object.entries(STATE_INCOME_TAX_TABLE)) {
      expect(isHttps(row.sourceUrl), `${code} sourceUrl`).toBe(true)
      expect(isHttps(row.ratesSourceUrl), `${code} ratesSourceUrl`).toBe(true)
      if (row.creditSourceUrl !== undefined) expect(isHttps(row.creditSourceUrl), `${code} creditSourceUrl`).toBe(true)
    }
  })
})
