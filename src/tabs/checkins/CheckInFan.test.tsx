// @vitest-environment jsdom
import { describe, it, expect, afterEach } from 'vitest'
import { render, cleanup } from '@testing-library/react'
import type { Baseline } from '../../types/index'
import { CheckInFan } from './CheckInFan'

const baseline: Baseline = {
  id: 'b', planId: 'p', createdAt: '2026-12-28T12:00:00.000Z', baselineYear: 2026, inflation: 0.03,
  projectedPath: Array.from({ length: 40 }, (_, i) => ({ year: 2026 + i, combined: 100_000 + i * 20_000 })),
  projectedSpend: [], mcBands: [], returnModel: 'assumed',
}
const marks = (date: string) => {
  const { container } = render(<CheckInFan baseline={baseline} checkIns={[{ id: 'c', date, balances: { p1CashBalance: 120_000 } }]} />)
  return [...container.querySelectorAll('text[text-anchor="middle"]')].map(t => t.textContent)
}

describe('CheckInFan', () => {
  afterEach(cleanup)

  it('marks the years from the day tracking started, not by calendar year', () => {
    expect(marks('2028-01-10')).toEqual(['Dec 2026', 'Dec 2027', 'Dec 2028', 'Dec 2029', 'Dec 2030'])
  })

  it('leaves some marks out over many years, so they never run together', () => {
    expect(marks('2042-01-10')).toEqual(['Dec 2026', 'Dec 2029', 'Dec 2032', 'Dec 2035', 'Dec 2038', 'Dec 2041', 'Dec 2044'])
  })
})
