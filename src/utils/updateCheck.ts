import { getVersion } from '@tauri-apps/api/app'

/** The repo whose GitHub Releases carry the installers (README's "Download & Install" points here). */
const PUBLIC_REPO = 'bh1/Corollary'
const RELEASES_API_URL = `https://api.github.com/repos/${PUBLIC_REPO}/releases/latest`
const RELEASES_PAGE_URL = `https://github.com/${PUBLIC_REPO}/releases/latest`
export const ISSUES_PAGE_URL = `https://github.com/${PUBLIC_REPO}/issues`

/** Dispatched on `window` by a button elsewhere in the app to run Settings → Check for updates; TopBar does the check. */
export const CHECK_FOR_UPDATES = 'corollary:check-for-updates'

export interface UpdateCheckResult {
  status: 'upToDate' | 'updateAvailable' | 'unreachable'
  latestVersion: string | null
  releaseUrl: string
  /** Present only when the in-app updater found the release: downloads it, checks its signature
   *  against the key built into the app, installs it and relaunches. `onProgress` gets the share
   *  downloaded (0–1), or null while the size is unknown. */
  install?: (onProgress?: (fraction: number | null) => void) => Promise<void>
}

const UNREACHABLE: UpdateCheckResult = { status: 'unreachable', latestVersion: null, releaseUrl: RELEASES_PAGE_URL }

function parseSemver(v: string): [number, number, number] | null {
  const m = /^v?(\d+)\.(\d+)\.(\d+)/.exec(v.trim())
  return m ? [Number(m[1]), Number(m[2]), Number(m[3])] : null
}

function isNewer(latest: string, current: string): boolean {
  const a = parseSemver(latest)
  const b = parseSemver(current)
  if (!a || !b) return false
  for (let i = 0; i < 3; i++) {
    if (a[i] !== b[i]) return a[i] > b[i]
  }
  return false
}

// What a release tag may look like before it is shown: it comes from a network response, which is
// not trusted.
const TAG_RE = /^v?\d{1,6}(\.\d{1,6}){2,3}(-[0-9A-Za-z.-]{1,60})?(\+[0-9A-Za-z.-]{1,60})?$/

const validTag = (v: unknown): string | null => (typeof v === 'string' && TAG_RE.test(v) ? v : null)

/**
 * The in-app updater (Tauri's updater plugin), which reads latest.json from the public repo's
 * latest release. Null when it can't answer: it is not configured in this build (the app registers
 * the plugin only once tauri.conf.json has a public key), or the request failed. The caller then
 * falls back to the GitHub check, so a dormant updater changes nothing.
 */
async function checkWithUpdater(): Promise<UpdateCheckResult | null> {
  try {
    const { check } = await import('@tauri-apps/plugin-updater')
    const update = await check()
    if (!update) return { status: 'upToDate', latestVersion: null, releaseUrl: RELEASES_PAGE_URL }
    const latestVersion = validTag(update.version)
    if (latestVersion === null) return null
    const install = async (onProgress?: (fraction: number | null) => void): Promise<void> => {
      let total = 0
      let got = 0
      await update.downloadAndInstall(event => {
        if (event.event === 'Started') total = event.data.contentLength ?? 0
        else if (event.event === 'Progress') got += event.data.chunkLength
        onProgress?.(total > 0 ? Math.min(1, got / total) : null)
      })
      // Windows' installer closes and restarts the app itself; macOS swaps the bundle and needs the relaunch.
      const { relaunch } = await import('@tauri-apps/plugin-process')
      await relaunch()
    }
    return { status: 'updateAvailable', latestVersion, releaseUrl: RELEASES_PAGE_URL, install }
  } catch {
    return null
  }
}

/**
 * Compares the public repo's latest release against the app's own version. Runs only when the user
 * asks (Settings → Check for updates, or the Dashboard's old-tax-figures warning). Asks the in-app updater first; while that is dormant (or
 * fails) it reads GitHub's releases API. Never throws: a network failure, a non-OK response or an
 * unreadable tag all resolve to `unreachable`, which the caller reports.
 * The returned link is always the fixed releases page, never taken from the response — a changed
 * or compromised repo could otherwise send the user to any page when they expect the installer.
 */
export async function checkForUpdate(): Promise<UpdateCheckResult> {
  const fromUpdater = await checkWithUpdater()
  if (fromUpdater) return fromUpdater
  try {
    const [currentVersion, response] = await Promise.all([
      getVersion(),
      fetch(RELEASES_API_URL, { headers: { Accept: 'application/vnd.github+json' } }),
    ])
    if (!response.ok) return UNREACHABLE
    const data = (await response.json()) as { tag_name?: unknown }
    const latestVersion = validTag(data.tag_name)
    if (latestVersion === null) return UNREACHABLE
    return {
      status: isNewer(latestVersion, currentVersion) ? 'updateAvailable' : 'upToDate',
      latestVersion,
      releaseUrl: RELEASES_PAGE_URL,
    }
  } catch {
    return UNREACHABLE
  }
}
