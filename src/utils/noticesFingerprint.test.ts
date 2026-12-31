import { describe, it, expect } from 'vitest'
import { cargoKeys, noticesFingerprint, npmRuntimeKeys } from './noticesFingerprint'

const files = import.meta.glob(['../../THIRD_PARTY_NOTICES.md', '../../package-lock.json', '../../src-tauri/Cargo.lock'], {
  query: '?raw',
  import: 'default',
  eager: true,
}) as Record<string, string>

const notices = files['../../THIRD_PARTY_NOTICES.md']
const npmLock = files['../../package-lock.json']
const cargoLock = files['../../src-tauri/Cargo.lock']

describe('THIRD_PARTY_NOTICES.md', () => {
  it('was generated from the current lockfiles (run `npm run licenses` if this fails)', () => {
    const stamped = /<!-- notices-fingerprint: ([0-9a-f]{8}) -->/.exec(notices)?.[1]
    expect(stamped).toBe(noticesFingerprint(npmLock, cargoLock))
  })

  it('keeps the hand-written header above the generated marker', () => {
    const marker = notices.indexOf('<!-- GENERATED:BEGIN')
    expect(marker).toBeGreaterThan(0)
    expect(notices.slice(0, marker)).toMatch(/Geist/)
    expect(notices.slice(0, marker)).toMatch(/Shiller/)
  })

  it('names the runtime packages that ship in the app', () => {
    for (const name of ['react ', 'zustand ', 'chart.js ', 'tauri ', '@fontsource-variable/geist ']) {
      expect(notices).toContain(`- ${name}`)
    }
  })

  it('names no development-only package', () => {
    for (const name of ['vitest ', 'typescript ', 'eslint ', 'vite ']) {
      expect(notices).not.toContain(`- ${name}`)
    }
  })
})

describe('noticesFingerprint', () => {
  const lock = (version: string, extra = '') =>
    JSON.stringify({
      packages: {
        '': { version: '1.0.0' },
        'node_modules/a': { version },
        'node_modules/b/node_modules/c': { version: '2.0.0' },
        'node_modules/dev-only': { version: '3.0.0', dev: true },
        'packages/ui': { version: '0.1.0' },
        ...(extra ? { [extra]: { version: '9.9.9' } } : {}),
      },
    })
  const cargo = (appVersion: string, extra = '') =>
    `[[package]]\nname = "app"\nversion = "${appVersion}"\n\n[[package]]\nname = "serde"\nversion = "1.0.0"\nsource = "registry+https://github.com/rust-lang/crates.io-index"\nchecksum = "x"\n${extra}`

  it('lists runtime npm packages by their innermost name, skipping dev, workspace and root entries', () => {
    expect(npmRuntimeKeys(lock('1.0.0'))).toEqual(['a@1.0.0', 'c@2.0.0'])
  })

  it('lists only registry crates, skipping the local app crate', () => {
    expect(cargoKeys(cargo('0.8.0'))).toEqual(['serde@1.0.0'])
  })

  it('ignores a Corollary version bump', () => {
    expect(noticesFingerprint(lock('1.0.0'), cargo('0.8.0'))).toBe(noticesFingerprint(lock('1.0.0'), cargo('0.9.0')))
  })

  it('changes when a runtime package is upgraded or added', () => {
    const base = noticesFingerprint(lock('1.0.0'), cargo('0.8.0'))
    expect(noticesFingerprint(lock('1.1.0'), cargo('0.8.0'))).not.toBe(base)
    expect(noticesFingerprint(lock('1.0.0', 'node_modules/new'), cargo('0.8.0'))).not.toBe(base)
    expect(
      noticesFingerprint(lock('1.0.0'), cargo('0.8.0', '\n[[package]]\nname = "log"\nversion = "0.4.0"\nsource = "registry+x"\n')),
    ).not.toBe(base)
  })
})
