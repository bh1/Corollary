import { describe, it, expect, beforeEach, vi } from 'vitest'

vi.mock('@tauri-apps/api/app', () => ({
  getVersion: async () => '0.4.0',
}))

// The shipped app has no updater config, so the plugin is not registered and its check rejects.
const { updaterCheck, relaunch } = vi.hoisted(() => ({ updaterCheck: vi.fn(), relaunch: vi.fn() }))
vi.mock('@tauri-apps/plugin-updater', () => ({ check: updaterCheck }))
vi.mock('@tauri-apps/plugin-process', () => ({ relaunch }))
const dormant = () => updaterCheck.mockRejectedValue(new Error('plugin updater not found'))

const { checkForUpdate } = await import('./updateCheck')

function mockFetchOnce(response: { ok: boolean; json?: () => Promise<unknown> }) {
  vi.stubGlobal('fetch', vi.fn().mockResolvedValueOnce(response))
}

describe('checkForUpdate', () => {
  beforeEach(() => {
    vi.unstubAllGlobals()
    updaterCheck.mockReset()
    relaunch.mockReset()
    dormant()
  })

  it('reports an update available when the latest release tag is newer than the app version', async () => {
    mockFetchOnce({ ok: true, json: async () => ({ tag_name: 'v0.5.0', html_url: 'https://github.com/bh1/Corollary/releases/tag/v0.5.0' }) })
    const result = await checkForUpdate()
    expect(result.status).toBe('updateAvailable')
    expect(result.latestVersion).toBe('v0.5.0')
    expect(result.releaseUrl).toBe('https://github.com/bh1/Corollary/releases/latest')
  })

  it('ignores the link in the response and always points at the releases page', async () => {
    mockFetchOnce({ ok: true, json: async () => ({ tag_name: 'v0.5.0', html_url: 'https://corollary-download.evil/installer' }) })
    const result = await checkForUpdate()
    expect(result.status).toBe('updateAvailable')
    expect(result.releaseUrl).toBe('https://github.com/bh1/Corollary/releases/latest')
    expect(JSON.stringify(result)).not.toContain('evil')
  })

  it.each([
    ['markup', '<script>alert(1)</script>'],
    ['a version with trailing junk', 'v0.5.0 download now at evil.example'],
    ['an overlong tag', 'v1.2.3-' + 'x'.repeat(500)],
    ['a number', 7],
    ['an object', { v: 1 }],
    ['nothing', undefined],
  ])('treats %s as a tag that is not a version: unreachable, nothing shown', async (_name, tag) => {
    mockFetchOnce({ ok: true, json: async () => ({ tag_name: tag }) })
    const result = await checkForUpdate()
    expect(result.status).toBe('unreachable')
    expect(result.latestVersion).toBeNull()
  })

  it.each(['v0.7.0+build.5', 'v0.7.0.1', 'v0.7.0-rc.1.something.long.but.fine', 'v0.7.0-rc.2+sha.abc123'])('accepts the tag %s', async (tag) => {
    mockFetchOnce({ ok: true, json: async () => ({ tag_name: tag }) })
    const result = await checkForUpdate()
    expect(result.latestVersion).toBe(tag)
    expect(result.status).toBe('updateAvailable')
  })

  it('accepts a pre-release tag', async () => {
    mockFetchOnce({ ok: true, json: async () => ({ tag_name: 'v0.5.0-rc.1' }) })
    const result = await checkForUpdate()
    expect(result.latestVersion).toBe('v0.5.0-rc.1')
    expect(result.status).toBe('updateAvailable')
  })

  it('reports no update when the latest release tag matches the app version', async () => {
    mockFetchOnce({ ok: true, json: async () => ({ tag_name: 'v0.4.0', html_url: 'https://example.com' }) })
    const result = await checkForUpdate()
    expect(result.status).toBe('upToDate')
  })

  it('reports no update when the latest release tag is older than the app version', async () => {
    mockFetchOnce({ ok: true, json: async () => ({ tag_name: 'v0.3.0', html_url: 'https://example.com' }) })
    const result = await checkForUpdate()
    expect(result.status).toBe('upToDate')
  })

  it('reports unreachable (no throw) on a network error', async () => {
    vi.stubGlobal('fetch', vi.fn().mockRejectedValueOnce(new Error('offline')))
    const result = await checkForUpdate()
    expect(result).toEqual({ status: 'unreachable', latestVersion: null, releaseUrl: 'https://github.com/bh1/Corollary/releases/latest' })
  })

  it('reports unreachable on a non-ok HTTP response', async () => {
    mockFetchOnce({ ok: false })
    const result = await checkForUpdate()
    expect(result.status).toBe('unreachable')
    expect(result.latestVersion).toBeNull()
  })

  it('checks the network on every call', async () => {
    const fetchSpy = vi.fn().mockResolvedValue({ ok: true, json: async () => ({ tag_name: 'v0.5.0' }) })
    vi.stubGlobal('fetch', fetchSpy)
    await checkForUpdate()
    await checkForUpdate()
    expect(fetchSpy).toHaveBeenCalledTimes(2)
  })
})

describe('checkForUpdate with the in-app updater configured', () => {
  beforeEach(() => {
    vi.unstubAllGlobals()
    updaterCheck.mockReset()
    relaunch.mockReset()
  })

  it('stays out of the way while dormant: the GitHub check answers, with a link and no install', async () => {
    dormant()
    mockFetchOnce({ ok: true, json: async () => ({ tag_name: 'v0.5.0' }) })
    const result = await checkForUpdate()
    expect(result.status).toBe('updateAvailable')
    expect(result.install).toBeUndefined()
  })

  it('reports up to date without asking GitHub when the updater finds nothing', async () => {
    updaterCheck.mockResolvedValue(null)
    const fetchSpy = vi.fn()
    vi.stubGlobal('fetch', fetchSpy)
    expect(await checkForUpdate()).toEqual({ status: 'upToDate', latestVersion: null, releaseUrl: 'https://github.com/bh1/Corollary/releases/latest' })
    expect(fetchSpy).not.toHaveBeenCalled()
  })

  it('offers an install that reports progress, then relaunches', async () => {
    const downloadAndInstall = vi.fn(async (cb: (e: unknown) => void) => {
      cb({ event: 'Started', data: { contentLength: 200 } })
      cb({ event: 'Progress', data: { chunkLength: 50 } })
      cb({ event: 'Progress', data: { chunkLength: 150 } })
      cb({ event: 'Finished' })
    })
    updaterCheck.mockResolvedValue({ version: '0.5.0', downloadAndInstall })
    const result = await checkForUpdate()
    expect(result.status).toBe('updateAvailable')
    expect(result.latestVersion).toBe('0.5.0')
    const progress: Array<number | null> = []
    await result.install!(f => progress.push(f))
    expect(progress).toEqual([0, 0.25, 1, 1])
    expect(relaunch).toHaveBeenCalledOnce()
  })

  it('does not relaunch when the install fails (a bad signature), and passes the error on', async () => {
    updaterCheck.mockResolvedValue({ version: '0.5.0', downloadAndInstall: vi.fn().mockRejectedValue(new Error('The signature verification failed')) })
    const result = await checkForUpdate()
    await expect(result.install!()).rejects.toThrow('signature')
    expect(relaunch).not.toHaveBeenCalled()
  })

  it('falls back to the GitHub check when the updater reports a version that is not one', async () => {
    updaterCheck.mockResolvedValue({ version: '<b>9</b>', downloadAndInstall: vi.fn() })
    mockFetchOnce({ ok: true, json: async () => ({ tag_name: 'v0.4.0' }) })
    const result = await checkForUpdate()
    expect(result.status).toBe('upToDate')
    expect(result.install).toBeUndefined()
  })
})
