import { execFile } from 'node:child_process'
import { createHash } from 'node:crypto'
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { promisify } from 'node:util'

const execFileAsync = promisify(execFile)

export const FETCH_TIMEOUT_MS = 30_000
export const USER_AGENT = 'Mozilla/5.0 (compatible; corollary-legal-refs-check)'

export type FetchedDoc =
  | { ok: true; contentType: string; bytes: Buffer }
  | { ok: false; status: number | null; error: string }

/** A `--url` override may be a local path or `file:` URL — handy when a publisher blocks scripted fetches. */
export async function fetchDoc(urlOrPath: string): Promise<FetchedDoc> {
  try {
    if (!/^https?:/i.test(urlOrPath)) {
      const path = urlOrPath.replace(/^file:\/\//, '')
      if (!existsSync(path)) return { ok: false, status: null, error: `no such file: ${path}` }
      return { ok: true, contentType: path.endsWith('.pdf') ? 'application/pdf' : 'text/html', bytes: readFileSync(path) }
    }
    const res = await fetch(urlOrPath, {
      headers: { 'user-agent': USER_AGENT, accept: 'text/html,application/pdf,*/*' },
      signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
      redirect: 'follow',
    })
    if (!res.ok) return { ok: false, status: res.status, error: `HTTP ${res.status}` }
    return { ok: true, contentType: res.headers.get('content-type') ?? '', bytes: Buffer.from(await res.arrayBuffer()) }
  } catch (e) {
    return { ok: false, status: null, error: e instanceof Error ? e.message : String(e) }
  }
}

export const isPdf = (doc: { contentType: string; bytes: Buffer }): boolean =>
  doc.contentType.includes('pdf') || doc.bytes.subarray(0, 5).toString('latin1') === '%PDF-'

/** Flattens an HTML page's <main> to text: one line per block/row, ` | ` between table cells. */
export function htmlToText(html: string): string {
  const main = /<main[\s\S]*?<\/main>/i.exec(html)?.[0] ?? html
  return main
    .replace(/<(script|style|nav|header|footer|noscript)[\s\S]*?<\/\1>/gi, ' ')
    .replace(/<\/(tr|p|li|h\d|div)>/gi, '\n')
    .replace(/<\/t[dh]>/gi, ' | ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;|&#160;/g, ' ')
    .replace(/&gt;/g, '>')
    .replace(/&lt;/g, '<')
    .replace(/&amp;/g, '&')
    .replace(/&#8217;|&rsquo;/g, '’')
    .replace(/[ \t]+/g, ' ')
    .replace(/\n\s*\n+/g, '\n')
}

export async function pdfToText(bytes: Buffer): Promise<string | null> {
  const dir = mkdtempSync(join(tmpdir(), 'corollary-pdf-'))
  try {
    const file = join(dir, 'in.pdf')
    writeFileSync(file, bytes)
    const { stdout } = await execFileAsync('pdftotext', ['-layout', file, '-'], { maxBuffer: 64 * 1024 * 1024 })
    return stdout
  } catch {
    return null
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
}

export type TextResult = { ok: true; text: string } | { ok: false; error: string }

/** Fetch a page as text; PDFs go through `pdftotext` (poppler) when installed. */
export async function fetchText(urlOrPath: string): Promise<TextResult> {
  const doc = await fetchDoc(urlOrPath)
  if (!doc.ok) return { ok: false, error: doc.error }
  if (isPdf(doc)) {
    const text = await pdfToText(doc.bytes)
    return text === null ? { ok: false, error: 'PDF source but `pdftotext` (poppler) is not installed' } : { ok: true, text }
  }
  return { ok: true, text: htmlToText(doc.bytes.toString('utf8')) }
}

export function extractTokens(html: string): string[] {
  const main = /<main[\s\S]*?<\/main>/i.exec(html)?.[0] ?? html
  const text = main
    .replace(/<(script|style|nav|header|footer|noscript)[\s\S]*?<\/\1>/gi, ' ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;|&#160;/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/\s+/g, ' ')
  const found = new Set<string>()
  for (const m of text.matchAll(/\$\d[\d,]*(?:\.\d+)?/g)) found.add(m[0])
  for (const m of text.matchAll(/\d+(?:\.\d+)?%/g)) found.add(m[0])
  for (const m of text.matchAll(/\b20[2-4]\d\b/g)) found.add(m[0])
  for (const m of text.matchAll(/\b(?:Notice|Rev\. Proc\.|Announcement)\s+20\d{2}-\d+/g)) found.add(m[0])
  return [...found].sort()
}

export type TokenResult = { ok: true; tokens: string[] } | { ok: false; error: string }

export async function fetchTokens(url: string): Promise<TokenResult> {
  const doc = await fetchDoc(url)
  if (!doc.ok) return { ok: false, error: doc.error }
  if (isPdf(doc)) return { ok: true, tokens: [`pdf-sha256:${createHash('sha256').update(doc.bytes).digest('hex')}`] }
  return { ok: true, tokens: extractTokens(doc.bytes.toString('utf8')) }
}

/** Run `fn` over `items` with at most `limit` in flight. */
export async function mapLimit<T, R>(items: readonly T[], limit: number, fn: (item: T) => Promise<R>): Promise<R[]> {
  const out: R[] = new Array(items.length)
  let next = 0
  await Promise.all(
    Array.from({ length: Math.min(limit, items.length) }, async () => {
      while (next < items.length) {
        const i = next++
        out[i] = await fn(items[i])
      }
    }),
  )
  return out
}
