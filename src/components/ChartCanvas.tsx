import React, { useEffect, useId, useLayoutEffect, useRef, useState } from 'react'
import Chart from 'chart.js/auto'
import type { ChartOptions, ChartType } from 'chart.js'
import { fmtAxis } from '../format/index'
import { activeTheme } from '../hooks/useTheme'

/** Read once at load: Chart.js animates every draw unless told not to, and these charts redraw on every input change. */
export const prefersReducedMotion = (): boolean =>
  typeof window !== 'undefined' && typeof window.matchMedia === 'function' && window.matchMedia('(prefers-reduced-motion: reduce)').matches

if (prefersReducedMotion()) Chart.defaults.animation = false

/** The people, account and milestone colours (tokens.css), read under their own token names. */
const IDENTITY_TOKENS = [
  'person-1', 'person-2',
  'acct-p1-pretax', 'acct-p1-roth', 'acct-p1-taxable', 'acct-p1-hsa', 'acct-p1-cash',
  'acct-p2-pretax', 'acct-p2-roth', 'acct-p2-taxable', 'acct-p2-hsa', 'acct-p2-cash',
  'acct-inherited', 'acct-home', 'acct-debt',
  'milestone-reached', 'milestone-retire', 'milestone-ss', 'milestone-rmd',
] as const

export function getCC() {
  const s = getComputedStyle(document.documentElement)
  const v = (name: string) => s.getPropertyValue(name).trim()
  return {
    accent:  v('--accent')  || '#e8a53f',
    accent2: v('--accent2') || '#f6c374',
    green:   v('--green')   || '#5ecf8a',
    amber:   v('--amber')   || '#e8bd5a',
    blue:    v('--blue')    || '#6fa8c4',
    red:     v('--red')     || '#e37864',
    purple:  v('--purple')  || '#a97fd6',
    hist:    v('--hist')    || '#d985c0',
    grid:    v('--border')  || '#263136',
    text:    v('--text2')   || '#c3d0d3',
    bg2:     v('--bg2')     || '#161d20',
    border2: v('--border2') || '#3a4750',
    text1:   v('--text')    || '#eef3f4',
    bg4:     v('--bg4')     || '#283136',
    ...Object.fromEntries(IDENTITY_TOKENS.map(name => [name, v(`--${name}`) || '#9db0b5'])) as Record<typeof IDENTITY_TOKENS[number], string>,
  }
}

// Static fallback kept for any static usage outside buildConfig.
// Inside buildConfig always use getCC() so values are theme-aware.
export const CC = {
  accent: '#e8a53f', accent2: '#f6c374',
  green:  '#5ecf8a', amber:  '#e8bd5a',
  blue:   '#6fa8c4', red:    '#e37864',
  purple: '#a97fd6',
  grid:   '#263136', text:   '#c3d0d3',
}

/** Colours, fonts and tooltip styling every chart shares. The value axis is money unless a chart sets its own format. */
export function chartDefaults(): ChartOptions<ChartType> {
  const cc = getCC()
  const monoFont = getComputedStyle(document.documentElement).getPropertyValue('--mono').trim() || 'monospace'
  return {
    responsive: true,
    maintainAspectRatio: false,
    plugins: {
      legend: {
        labels: {
          color: cc.text,
          font: { family: monoFont, size: 13 },
          boxWidth: 12, padding: 16,
          usePointStyle: true, pointStyleWidth: 10,
        },
      },
      tooltip: {
        backgroundColor: cc.bg2,
        borderColor: cc.border2,
        borderWidth: 1,
        titleColor: cc.text1,
        bodyColor: cc.text,
        padding: 10,
      },
    },
    scales: {
      x: {
        ticks: { color: cc.text, font: { family: monoFont, size: 13 }, maxTicksLimit: 12 },
        grid: { color: cc.grid },
        border: { color: cc.grid },
      },
      y: {
        ticks: { color: cc.text, font: { family: monoFont, size: 13 }, callback: v => fmtAxis(Number(v)) },
        grid: { color: cc.grid },
        border: { color: cc.grid },
      },
    },
  }
}

export function makeGradient(canvas: HTMLCanvasElement, hexColor: string, topAlpha = 0.35, bottomAlpha = 0.0): CanvasGradient {
  const ctx = canvas.getContext('2d')!
  const r = parseInt(hexColor.slice(1, 3), 16)
  const g = parseInt(hexColor.slice(3, 5), 16)
  const b = parseInt(hexColor.slice(5, 7), 16)
  const gradient = ctx.createLinearGradient(0, 0, 0, canvas.height)
  gradient.addColorStop(0, `rgba(${r}, ${g}, ${b}, ${topAlpha})`)
  gradient.addColorStop(1, `rgba(${r}, ${g}, ${b}, ${bottomAlpha})`)
  return gradient
}

export type AnyChartConfig = {
  type: string
  data: unknown
  options?: Record<string, unknown>
  [key: string]: unknown
}

type Fn = (...args: unknown[]) => unknown
interface DatasetLike { label?: string; data?: unknown[]; hidden?: boolean }
export interface ChartTable { head: string; columns: string[]; rows: { label: string; cells: string[] }[] }

const asText = (v: unknown): string | null => {
  if (v == null || v === '') return null
  const s = Array.isArray(v) ? v.filter(x => x != null && x !== '').join(' ') : String(v)
  return s.trim() === '' ? null : s.trim()
}
const pointValue = (p: unknown): number | null => {
  if (typeof p === 'number') return Number.isFinite(p) ? p : null
  if (p && typeof p === 'object' && 'y' in p) return pointValue((p as { y: unknown }).y)
  return null
}
const tryCall = (f: unknown, self: unknown, ...args: unknown[]): string | null => {
  if (typeof f !== 'function') return null
  try { return asText((f as Fn).apply(self, args)) } catch { return null }
}

/** The numbers behind a Chart.js config as a table: one row per category (labels, or the points' x),
 *  one column per dataset the legend shows. Values are worded the way the chart's own tooltip or
 *  value axis words them, so the table reads like the chart. */
export function chartTable(config: AnyChartConfig): ChartTable | null {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const opts = (config.options ?? {}) as any
  const data = (config.data ?? {}) as { labels?: unknown[]; datasets?: DatasetLike[] }
  const legendFilter = opts.plugins?.legend?.labels?.filter
  const datasets = (data.datasets ?? [])
    .map((d, i) => ({ d, i }))
    .filter(({ d, i }) => !d.hidden && Array.isArray(d.data) && d.data.some(p => pointValue(p) !== null)
      && (typeof legendFilter !== 'function' || tryLegend(legendFilter, d, i)))
  if (datasets.length === 0) return null

  const labels = data.labels ?? []
  const byX = datasets.some(({ d }) => d.data!.some(p => p && typeof p === 'object' && 'x' in (p as object)))
  const xs: number[] = byX
    ? [...new Set(datasets.flatMap(({ d }) => d.data!.map(p => Number((p as { x?: unknown })?.x)).filter(Number.isFinite)))].sort((a, b) => a - b)
    : []
  const count = byX ? xs.length : Math.max(labels.length, ...datasets.map(({ d }) => d.data!.length))

  const horizontal = opts.indexAxis === 'y'
  const valueTick = (horizontal ? opts.scales?.x : opts.scales?.y)?.ticks?.callback
  const categoryTick = (horizontal ? opts.scales?.y : opts.scales?.x)?.ticks?.callback
  const tip = opts.plugins?.tooltip?.callbacks ?? {}
  const scaleStub = { getLabelForValue: (v: unknown) => v }

  const valueAt = (d: DatasetLike, i: number): number | null =>
    byX ? pointValue(d.data!.find(p => Number((p as { x?: unknown })?.x) === xs[i])) : pointValue(d.data![i])

  const rows = Array.from({ length: count }, (_, i) => {
    const raw = byX ? xs[i] : labels[i]
    const ctx = (d: DatasetLike, di: number, v: number | null) => ({
      raw: v, parsed: { x: byX ? xs[i] : i, y: v }, formattedValue: v === null ? '' : String(v),
      dataset: d, datasetIndex: di, dataIndex: i, label: asText(raw) ?? '',
    })
    const label = tryCall(tip.title, undefined, [ctx(datasets[0].d, datasets[0].i, valueAt(datasets[0].d, i))])
      ?? (typeof raw === 'number' || raw == null ? tryCall(categoryTick, scaleStub, raw ?? i, i, []) : null)
      ?? asText(raw) ?? String(i + 1)
    const cells = datasets.map(({ d, i: di }) => {
      const v = valueAt(d, i)
      if (v === null) return '—'
      const fromTip = tryCall(tip.label, undefined, ctx(d, di, v))
      if (fromTip) return d.label ? fromTip.replace(`${d.label}: `, '') : fromTip
      return tryCall(valueTick, scaleStub, v, 0, []) ?? v.toLocaleString(undefined, { maximumFractionDigits: 2 })
    })
    return { label, cells }
  }).filter(r => r.cells.some(c => c !== '—'))

  const head = asText((horizontal ? opts.scales?.y : opts.scales?.x)?.title?.text) ?? ''
  return { head, columns: datasets.map(({ d, i }) => asText(d.label) ?? `Series ${i + 1}`), rows }
}

function tryLegend(filter: unknown, d: DatasetLike, i: number): boolean {
  try { return (filter as Fn)({ text: d.label ?? '', datasetIndex: i }, {}) !== false } catch { return true }
}

interface ChartCanvasProps {
  buildConfig: (canvas: HTMLCanvasElement) => AnyChartConfig
  deps?: unknown[]
  height?: number
  onHoverIndex?: ((i: number | null) => void) | null
  ariaLabel?: string
  /** A "Show data" button under the chart that opens its numbers as a table. Off where the numbers
   *  are already printed beside the chart (the Dashboard's gauges). */
  dataTable?: boolean
}

export function ChartCanvas({ buildConfig, deps = [], height = 220, onHoverIndex, ariaLabel, dataTable = true }: ChartCanvasProps): React.JSX.Element {
  const canvasRef    = useRef<HTMLCanvasElement>(null)
  const chartRef     = useRef<Chart | null>(null)
  const onHoverRef   = useRef(onHoverIndex)
  useLayoutEffect(() => { onHoverRef.current = onHoverIndex })
  const theme = activeTheme()
  const drawnTheme = useRef(theme)

  useEffect(() => {
    if (!canvasRef.current) return
    if (chartRef.current) chartRef.current.destroy()
    const config = buildConfig(canvasRef.current)
    // A theme switch only recolours the chart, so it doesn't grow in again.
    if (drawnTheme.current !== theme) config.options = { ...config.options, animation: false }
    drawnTheme.current = theme
    if (onHoverRef.current) {
      config.options = config.options ?? {}
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      config.options.onHover = (_evt: unknown, elements: any[]) => {
        onHoverRef.current?.(elements.length > 0 ? elements[0].index : null)
      }
    }
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    chartRef.current = new Chart(canvasRef.current, config as any)
    return () => {
      if (onHoverRef.current) onHoverRef.current(null)
      if (chartRef.current) { chartRef.current.destroy(); chartRef.current = null }
    }
  }, [...deps, theme]) // eslint-disable-line react-hooks/exhaustive-deps

  const [showData, setShowData] = useState(false)
  const tableId = useId()
  // Built from its own throwaway canvas, only while the table is open, so it follows the chart as inputs change.
  const table = showData ? chartTable(buildConfig(document.createElement('canvas'))) : null

  return (
    <>
      <div style={{ position: 'relative', height: `${height}px`, width: '100%' }}>
        <canvas ref={canvasRef} role="img" aria-label={ariaLabel ?? 'Chart'} />
      </div>
      {dataTable && (
        <div className="chart-data">
          <button type="button" className="chart-data-toggle" aria-expanded={showData} aria-controls={showData ? tableId : undefined} onClick={() => setShowData(v => !v)}>
            {showData ? 'Hide data' : 'Show data'}
          </button>
          {showData && (table
            ? (
              <div id={tableId} className="tw chart-data-table" tabIndex={0} role="region" aria-label={`${ariaLabel ?? 'Chart'}: data`}>
                <table>
                  <thead><tr><th scope="col">{table.head}</th>{table.columns.map((c, i) => <th key={i} scope="col">{c}</th>)}</tr></thead>
                  <tbody>{table.rows.map((r, i) => <tr key={i}><th scope="row">{r.label}</th>{r.cells.map((c, j) => <td key={j}>{c}</td>)}</tr>)}</tbody>
                </table>
              </div>
            )
            : <div id={tableId} className="note">This chart has no figures to list.</div>)}
        </div>
      )}
    </>
  )
}
