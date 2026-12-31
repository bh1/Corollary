// @vitest-environment jsdom
import { describe, it, expect, afterEach, beforeEach, vi } from 'vitest'
import React from 'react'
import { render, cleanup } from '@testing-library/react'

const drawn = vi.hoisted(() => [] as { options?: { animation?: unknown } }[])
vi.mock('chart.js/auto', () => ({
  default: class { static defaults = {}; constructor(_canvas: unknown, config: object) { drawn.push(config) } destroy() {} },
}))

const { ChartCanvas } = await import('./ChartCanvas')

const chart = (data: number[]): React.JSX.Element =>
  <ChartCanvas buildConfig={() => ({ type: 'line', data: { datasets: [{ data }] }, options: {} })} deps={[data]} />

afterEach(cleanup)
beforeEach(() => {
  drawn.length = 0
  document.documentElement.setAttribute('data-theme', 'dark')
})

describe('ChartCanvas and the theme', () => {
  it('redraws in the new colours when the theme changes, without growing in again', () => {
    const data = [1, 2]
    const { rerender } = render(chart(data))
    rerender(chart(data))
    expect(drawn).toHaveLength(1)
    document.documentElement.setAttribute('data-theme', 'light')
    rerender(chart(data))
    expect(drawn).toHaveLength(2)
    expect(drawn[1].options?.animation).toBe(false)
  })

  it('still animates a data change after a theme change', () => {
    const data = [1, 2]
    const { rerender } = render(chart(data))
    document.documentElement.setAttribute('data-theme', 'light')
    rerender(chart(data))
    rerender(chart([3, 4]))
    expect(drawn).toHaveLength(3)
    expect(drawn[2].options?.animation).toBeUndefined()
  })
})
