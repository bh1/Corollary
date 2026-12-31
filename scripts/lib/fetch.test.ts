import { describe, expect, it } from 'vitest'
import { extractTokens, fetchDoc, htmlToText, mapLimit } from './fetch'

describe('htmlToText', () => {
  it('keeps rows on their own lines with | between cells and drops chrome', () => {
    const html = '<nav>menu</nav><main><h1>Title</h1><table><tr><td>Single</td><td>$16,100</td></tr><tr><td>MFJ</td><td>$32,200</td></tr></table><script>x()</script><p>a&nbsp;b &amp; c &gt; d</p></main>'
    const text = htmlToText(html)
    expect(text).toContain('Single | $16,100 |')
    expect(text).toContain('MFJ | $32,200 |')
    expect(text).toContain('a b & c > d')
    expect(text).not.toContain('menu')
    expect(text).not.toContain('x()')
  })
})

describe('extractTokens', () => {
  it('collects dollar amounts, percentages, years and notice numbers', () => {
    expect(extractTokens('<main>Notice 2025-67 raises the limit to $24,500 (2026) or 7.5%</main>')).toEqual(['$24,500', '2025', '2026', '7.5%', 'Notice 2025-67'])
  })
})

describe('fetchDoc', () => {
  it('reads a local path instead of the network, and reports a missing one', async () => {
    const ok = await fetchDoc(new URL('./fetch.ts', import.meta.url).pathname)
    expect(ok.ok).toBe(true)
    const missing = await fetchDoc('/no/such/file.html')
    expect(missing).toMatchObject({ ok: false })
  })
})

describe('mapLimit', () => {
  it('preserves order and never exceeds the concurrency limit', async () => {
    let active = 0
    let peak = 0
    const out = await mapLimit([1, 2, 3, 4, 5, 6], 2, async n => {
      active++
      peak = Math.max(peak, active)
      await new Promise(r => setTimeout(r, 5))
      active--
      return n * 2
    })
    expect(out).toEqual([2, 4, 6, 8, 10, 12])
    expect(peak).toBeLessThanOrEqual(2)
  })
})
