import { describe, it, expect } from 'vitest'
import { buildLatestJson } from './latestJson.ts'

const sig = (s: string) => `${s}\n`
const base = { version: '0.9.17', notes: ' Fixes. \n', pubDate: new Date('2026-12-23T10:00:00.123Z') }

describe('buildLatestJson', () => {
  it('points each platform at its file in the tagged public release, with the trimmed signature', () => {
    const j = buildLatestJson({
      ...base,
      signatures: { 'darwin-aarch64': sig('MACSIG'), 'windows-x86_64': sig('WINSIG') },
      files: { 'darwin-aarch64': 'Corollary.app.tar.gz', 'windows-x86_64': 'Corollary_0.9.17_x64-setup.exe' },
    })
    expect(j).toEqual({
      version: '0.9.17',
      notes: 'Fixes.',
      pub_date: '2026-12-23T10:00:00Z',
      platforms: {
        'darwin-aarch64': { signature: 'MACSIG', url: 'https://github.com/bh1/Corollary/releases/download/v0.9.17/Corollary.app.tar.gz' },
        'windows-x86_64': { signature: 'WINSIG', url: 'https://github.com/bh1/Corollary/releases/download/v0.9.17/Corollary_0.9.17_x64-setup.exe' },
      },
    })
  })

  it('takes another base URL (a local test server)', () => {
    const j = buildLatestJson({ ...base, signatures: { 'darwin-aarch64': 'S' }, files: { 'darwin-aarch64': 'X.app.tar.gz' }, baseUrl: 'http://127.0.0.1:8765/' })
    expect(j.platforms['darwin-aarch64'].url).toBe('http://127.0.0.1:8765/X.app.tar.gz')
  })

  it('refuses a bad version, a missing signature, or an installer from another version', () => {
    expect(() => buildLatestJson({ ...base, version: 'v0.9.17', signatures: { a: 'S' }, files: { a: 'x.app.tar.gz' } })).toThrow(/X.Y.Z/)
    expect(() => buildLatestJson({ ...base, signatures: {}, files: {} })).toThrow(/no platform/)
    expect(() => buildLatestJson({ ...base, signatures: { w: ' ' }, files: { w: 'Corollary_0.9.17_x64-setup.exe' } })).toThrow(/empty signature/)
    expect(() => buildLatestJson({ ...base, signatures: { w: 'S' }, files: { w: 'Corollary_0.9.16_x64-setup.exe' } })).toThrow(/does not carry/)
  })
})
