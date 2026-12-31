import { describe, it, expect } from 'vitest'
import { chartTable } from './ChartCanvas'

const sources = import.meta.glob(['../**/*.tsx', '!../**/*.test.tsx'], { query: '?raw', import: 'default', eager: true }) as Record<string, string>

describe('chartTable', () => {
  it('lists one row per label and one column per dataset, worded by the tooltip', () => {
    const t = chartTable({
      type: 'line',
      data: { labels: [45, 46], datasets: [{ label: 'Portfolio', data: [1000, 2000] }, { label: 'Target', data: [1500, null] }] },
      options: { plugins: { tooltip: { callbacks: { label: (c: { dataset: { label: string }; raw: number }) => ` ${c.dataset.label}: $${c.raw}` } } } },
    })
    expect(t).toEqual({ head: '', columns: ['Portfolio', 'Target'], rows: [{ label: '45', cells: ['$1000', '$1500'] }, { label: '46', cells: ['$2000', '—'] }] })
  })

  it('falls back to the value axis wording, uses the category axis title, and skips hidden or legend-filtered series', () => {
    const t = chartTable({
      type: 'bar',
      data: { labels: ['2%', '4%'], datasets: [{ label: 'At 60', data: [10, 20] }, { label: 'band', data: [1, 1] }, { label: 'Off', data: [5, 5], hidden: true }] },
      options: {
        scales: { x: { title: { text: 'Rate' } }, y: { ticks: { callback: (v: number) => `${v}k` } } },
        plugins: { legend: { labels: { filter: (item: { text: string }) => item.text !== 'band' } } },
      },
    })
    expect(t?.head).toBe('Rate')
    expect(t?.columns).toEqual(['At 60'])
    expect(t?.rows.map(r => r.cells[0])).toEqual(['10k', '20k'])
  })

  it('reads {x, y} points by x and the category tick for an index label', () => {
    const t = chartTable({
      type: 'line',
      data: { datasets: [{ label: 'A', data: [{ x: 50, y: 1 }, { x: 51, y: 2 }] }, { label: 'B', data: [{ x: 51, y: 3 }] }] },
      options: { scales: { x: { ticks: { callback: (v: number) => `Age ${v}` } } } },
    })
    expect(t?.rows).toEqual([{ label: 'Age 50', cells: ['1', '—'] }, { label: 'Age 51', cells: ['2', '3'] }])
  })

  it('returns null when nothing has a value, and survives a callback that throws', () => {
    expect(chartTable({ type: 'line', data: { labels: [1], datasets: [{ label: 'x', data: [null] }] } })).toBeNull()
    const t = chartTable({ type: 'line', data: { labels: ['a'], datasets: [{ label: 'x', data: [1234.5] }] }, options: { plugins: { tooltip: { callbacks: { label: () => { throw new Error('needs chart') } } } } } })
    expect(t?.rows[0].cells[0]).toBe((1234.5).toLocaleString(undefined, { maximumFractionDigits: 2 }))
  })
})

describe('every chart has its own description', () => {
  it('passes ariaLabel to each ChartCanvas, so a screen reader never hears just "Chart"', () => {
    const missing: string[] = []
    for (const [file, text] of Object.entries(sources)) {
      for (const m of text.matchAll(/<ChartCanvas\b/g)) {
        const end = text.indexOf('/>', m.index)
        if (!text.slice(m.index, end).includes('ariaLabel=')) missing.push(file)
      }
    }
    expect(Object.keys(sources).length).toBeGreaterThan(50)
    expect(missing).toEqual([])
  })
})
