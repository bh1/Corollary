export type MockFiles = Record<string, string>

/** Runs in the page before the app boots (page.addInitScript): an in-memory stand-in for Tauri's
 *  fs and app plugins so the Vite build works in a plain browser. Files live in sessionStorage so
 *  they survive reloads. `seed` is written only when the page has no files yet. */
export function installTauriMock(seed: MockFiles | null): void {
  const K = '__mockfs__'
  const load = (): MockFiles => JSON.parse(sessionStorage.getItem(K) || '{}')
  const save = (m: MockFiles): void => sessionStorage.setItem(K, JSON.stringify(m))
  if (seed && sessionStorage.getItem(K) === null) save(seed)
  const dec = (p: unknown): string => {
    if (p instanceof Uint8Array) return new TextDecoder().decode(p)
    if (p instanceof ArrayBuffer) return new TextDecoder().decode(new Uint8Array(p))
    if (Array.isArray(p)) return new TextDecoder().decode(new Uint8Array(p as number[]))
    return String(p)
  }
  let cb = 0
  const w = window as unknown as Record<string, unknown>
  w.__TAURI_INTERNALS__ = {
    transformCallback: (f: unknown): number => { const id = ++cb; w['_' + id] = f; return id },
    convertFileSrc: (p: string): string => p,
    metadata: { currentWindow: { label: 'main' }, currentWebview: { label: 'main' } },
    invoke: async (cmd: string, args: Record<string, unknown> | undefined, opts?: { headers?: { path: string } }): Promise<unknown> => {
      const m = load()
      const path = String((args && (args.path ?? args.oldPath)) || '')
      switch (cmd) {
        case 'plugin:app|version': return '0.0.0-e2e'
        case 'plugin:fs|exists': return path === '' ? true : path in m
        case 'plugin:fs|mkdir': return null
        case 'plugin:fs|read_text_file':
          if (!(path in m)) throw new Error('not found')
          return new TextEncoder().encode(m[path])
        case 'plugin:fs|write_text_file': {
          const p = opts && opts.headers ? decodeURIComponent(opts.headers.path) : path
          m[p] = dec(args)
          save(m)
          return null
        }
        case 'plugin:fs|rename': m[String(args?.newPath)] = m[String(args?.oldPath)]; delete m[String(args?.oldPath)]; save(m); return null
        case 'plugin:fs|copy_file': m[String(args?.toPath)] = m[String(args?.fromPath)]; save(m); return null
        case 'plugin:fs|remove': delete m[path]; save(m); return null
        case 'plugin:fs|read_dir': return Object.keys(m).map(n => ({ name: n, isFile: true, isDirectory: false, isSymlink: false }))
        default:
          // The shipped app registers the updater only once it is configured, so its commands fail.
          if (cmd.startsWith('plugin:updater|') || cmd.startsWith('plugin:process|')) throw new Error(`plugin ${cmd.split('|')[0].slice(7)} not found`)
          return null
      }
    },
  }
}
