/** The manifest the in-app updater reads from the public repo's latest release
 *  (`https://github.com/bh1/Corollary/releases/latest/download/latest.json`). Each platform names its
 *  signed update file and that file's minisign signature (the `.sig` Tauri writes beside it). */
export interface LatestJson {
  version: string
  notes: string
  pub_date: string
  platforms: Record<string, { signature: string; url: string }>
}

export const PUBLIC_RELEASES = 'https://github.com/bh1/Corollary/releases/download'

export interface LatestInput {
  version: string
  notes: string
  pubDate: Date
  /** The `.sig` file contents, keyed by the Tauri platform key (`darwin-aarch64`, `windows-x86_64`). */
  signatures: Record<string, string>
  /** The update file's name per platform, as uploaded to the release. */
  files: Record<string, string>
  /** Where the files are served from; defaults to the tagged public release. */
  baseUrl?: string
}

const SEMVER = /^\d+\.\d+\.\d+$/

export function buildLatestJson(input: LatestInput): LatestJson {
  if (!SEMVER.test(input.version)) throw new Error(`version must be X.Y.Z, got "${input.version}"`)
  const keys = Object.keys(input.signatures).sort()
  if (keys.length === 0) throw new Error('no platform signatures given')
  const base = (input.baseUrl ?? `${PUBLIC_RELEASES}/v${input.version}`).replace(/\/$/, '')
  const platforms: LatestJson['platforms'] = {}
  for (const key of keys) {
    const signature = input.signatures[key].trim()
    const file = input.files[key]
    if (!signature) throw new Error(`empty signature for ${key}`)
    if (!file) throw new Error(`no update file named for ${key}`)
    if (!file.includes(input.version) && !/\.app\.tar\.gz$/.test(file)) throw new Error(`${key} file "${file}" does not carry version ${input.version}`)
    platforms[key] = { signature, url: `${base}/${encodeURIComponent(file)}` }
  }
  return { version: input.version, notes: input.notes.trim(), pub_date: input.pubDate.toISOString().replace(/\.\d{3}Z$/, 'Z'), platforms }
}
