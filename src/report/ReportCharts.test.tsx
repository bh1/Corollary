// @vitest-environment jsdom
import { describe, it, expect, afterEach } from 'vitest'
import React from 'react'
import { render, cleanup } from '@testing-library/react'
import { TrajectoryChart, BandsChart } from './ReportCharts'

afterEach(cleanup)

describe('TrajectoryChart axis', () => {
  it('draws a bounded number of x ticks for an absurd age range instead of looping', () => {
    const { container } = render(
      <TrajectoryChart data={{ ages: [0, 1e17], portfolio: [1, 2], target: [1, 2], retireAge: 65, earliestAge: null }} />,
    )
    expect(container.querySelectorAll('svg text').length).toBeLessThan(200)
  })

  it('draws the usual 5-year ticks for a normal range', () => {
    const { container } = render(
      <TrajectoryChart data={{ ages: [40, 60, 90], portfolio: [1, 2, 3], target: [1, 2, 3], retireAge: 60, earliestAge: null }} />,
    )
    const labels = [...container.querySelectorAll('svg text')].map((t) => t.textContent)
    expect(labels).toContain('40')
    expect(labels).toContain('90')
  })
})

describe('TrajectoryChart earliest-age marker', () => {
  const data = { ages: [40, 60, 90], portfolio: [1, 2, 3], target: [1, 2, 3], retireAge: 60 }
  const labels = (c: HTMLElement) => [...c.querySelectorAll('svg text')].map(t => t.textContent)

  it('labels the earliest passing age beside the planned retirement line', () => {
    const { container } = render(<TrajectoryChart data={{ ...data, earliestAge: 63 }} />)
    expect(labels(container)).toContain('Can retire 63')
    expect(labels(container)).toContain('Retire 60')
  })

  it('omits it when no age passes, it equals the planned age, or it is off the chart', () => {
    for (const earliestAge of [null, 60, 20]) {
      const { container } = render(<TrajectoryChart data={{ ...data, earliestAge }} />)
      expect(labels(container).some(t => t?.startsWith('Can retire'))).toBe(false)
      cleanup()
    }
  })
})

describe('BandsChart scale', () => {
  const ages = [60, 70, 80]
  const bands = (p90: number[]) => ({ ages, p10: [1, 1, 1], p25: [2, 2, 2], p50: [3, 3, 3], p75: [4e6, 4e6, 4e6], p90 })
  const labels = (c: HTMLElement) => [...c.querySelectorAll('svg text')].map(t => t.textContent ?? '')

  it('caps the axis near the 75th percentile and says the upper band continues', () => {
    const { container } = render(<BandsChart data={bands([9e6, 2e7, 2e7])} />)
    expect(labels(container).some(t => t.startsWith('Upper band continues above'))).toBe(true)
    expect(labels(container)).not.toContain('$20M')
  })

  it('shows no cap note when the whole band fits', () => {
    const { container } = render(<BandsChart data={bands([4.5e6, 4.5e6, 4.5e6])} />)
    expect(labels(container).some(t => t.startsWith('Upper band continues above'))).toBe(false)
  })
})
