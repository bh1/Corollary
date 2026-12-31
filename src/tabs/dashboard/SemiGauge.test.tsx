import { describe, it, expect, vi } from 'vitest'
import { renderToString } from 'react-dom/server'

const charts = vi.hoisted(() => [] as { buildConfig: () => { data: { datasets: { data: number[]; backgroundColor: string[] }[] }; options: { rotation: number; circumference: number } }; height: number }[])
vi.mock('../../components/ChartCanvas', () => ({
  ChartCanvas: (p: (typeof charts)[number]) => { charts.push(p); return null },
  getCC: () => ({ green: '#0a0', amber: '#aa0', red: '#a00', grid: '#333' }),
  prefersReducedMotion: () => true,
}))
const { SemiGauge, GAUGE_HEIGHT } = await import('./SemiGauge')

const draw = (pct: number, tone?: 'green' | 'amber' | 'red') => {
  charts.length = 0
  const html = renderToString(<SemiGauge pct={pct} tone={tone} mainVal="" sub="of a goal" label="Funded today" metrics={[]} />)
  return { html, chart: charts[0], config: charts[0].buildConfig() }
}

describe('SemiGauge', () => {
  it.each([0.1, 0.5, 1])('fills %d of the half circle, on a canvas no taller than the part on show', (pct) => {
    const { html, chart, config } = draw(pct)
    expect(config.data.datasets[0].data).toEqual([pct * 100, 100 - pct * 100])
    expect(config.options).toMatchObject({ rotation: -90, circumference: 180 })
    // Chart.js centres the half circle in the canvas, so any clipping cuts the ends of the arc, where a low percentage is drawn.
    expect(chart.height).toBe(GAUGE_HEIGHT)
    expect(html).not.toContain('overflow')
  })

  it.each([[0.1, '#a00', 'red'], [0.6, '#aa0', 'amber'], [1, '#0a0', 'green']])('colours %d of a target on the funded scale, arc and number alike', (pct, arc, tone) => {
    const { html, config } = draw(pct)
    expect(config.data.datasets[0].backgroundColor).toEqual([arc, '#333'])
    expect(html).toContain(`color:var(--${tone})`)
  })

  it('takes its colour from the caller when the arc is not a share of a target', () => {
    expect(draw(0.55, 'red').config.data.datasets[0].backgroundColor[0]).toBe('#a00')
  })
})
