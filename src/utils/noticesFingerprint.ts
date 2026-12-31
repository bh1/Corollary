/**
 * Fingerprint of the third-party dependency set, stamped into THIRD_PARTY_NOTICES.md by
 * `npm run licenses` and re-derived by noticesFingerprint.test.ts. It covers only what changes
 * the notices — package name@version pairs — so a Corollary version bump or a dev-only
 * dependency change leaves it alone. Change detection, not security: FNV-1a is enough.
 */

export function npmRuntimeKeys(lockJson: string): string[] {
  const lock = JSON.parse(lockJson) as { packages?: Record<string, { version?: string; dev?: boolean; link?: boolean }> }
  const keys: string[] = []
  for (const [path, entry] of Object.entries(lock.packages ?? {})) {
    if (!path.includes('node_modules/') || entry.dev || entry.link || !entry.version) continue
    keys.push(`${path.slice(path.lastIndexOf('node_modules/') + 'node_modules/'.length)}@${entry.version}`)
  }
  return keys.sort()
}

export function cargoKeys(lockToml: string): string[] {
  const keys: string[] = []
  for (const block of lockToml.split('[[package]]').slice(1)) {
    const name = /^name = "([^"]+)"/m.exec(block)?.[1]
    const version = /^version = "([^"]+)"/m.exec(block)?.[1]
    if (name && version && /^source = /m.test(block)) keys.push(`${name}@${version}`)
  }
  return keys.sort()
}

function fnv1a(text: string): string {
  let h = 0x811c9dc5
  for (let i = 0; i < text.length; i++) {
    h ^= text.charCodeAt(i)
    h = Math.imul(h, 0x01000193) >>> 0
  }
  return h.toString(16).padStart(8, '0')
}

export function noticesFingerprint(npmLockJson: string, cargoLockToml: string): string {
  return fnv1a(JSON.stringify([npmRuntimeKeys(npmLockJson), cargoKeys(cargoLockToml)]))
}
