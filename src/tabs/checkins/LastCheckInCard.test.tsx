// @vitest-environment jsdom
import { describe, it, expect, vi, afterEach } from 'vitest'
import { render, screen, fireEvent, cleanup } from '@testing-library/react'
import { addBaseline, emptyHistory, upsertCheckIn } from '../../state/checkInHistory'
import type { CheckInHistory } from '../../types/index'

const hist = { history: null as CheckInHistory | null }
vi.mock('../../hooks/useCheckInHistory', () => ({ useCheckInHistory: () => ({ ...hist, error: null }) }))
const { LastCheckInCard } = await import('./LastCheckInCard')

const BASELINE = {
  createdAt: '2026-12-19T12:00:00.000Z', baselineYear: 2026, inflation: 0.03,
  projectedPath: [{ year: 2026, combined: 100_000 }, { year: 2027, combined: 120_000 }],
  projectedSpend: [], mcBands: [], returnModel: 'assumed' as const,
}

describe('LastCheckInCard', () => {
  afterEach(cleanup)

  it('shows how far ahead or behind the latest check-in is, and links to Net Worth', () => {
    hist.history = upsertCheckIn(addBaseline(emptyHistory(), BASELINE).history, { date: '2027-12-19', balances: { p1CashBalance: 113_300 } }).history
    const onNav = vi.fn()
    render(<LastCheckInCard onNav={onNav} />)
    expect(screen.getByText('−8.3%').className).toContain('red')
    expect(screen.getByText('−8.3%').closest('.ci-line')).toBeTruthy()
    expect(screen.getByText(/behind the Dec 2026 baseline/)).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Open check-ins →' }))
    expect(onNav).toHaveBeenCalledWith('networth', 'check-ins')
  })

  it('shows a lead in green', () => {
    hist.history = upsertCheckIn(addBaseline(emptyHistory(), BASELINE).history, { date: '2027-12-19', balances: { p1CashBalance: 126_000 } }).history
    render(<LastCheckInCard onNav={() => {}} />)
    expect(screen.getByText('+1.9%').className).toContain('green')
    expect(screen.getByText(/ahead of the Dec 2026 baseline/)).toBeTruthy()
  })

  it('is neither ahead nor behind when level with the projection', () => {
    hist.history = upsertCheckIn(addBaseline(emptyHistory(), BASELINE).history, { date: '2026-12-19', balances: { p1CashBalance: 100_000 } }).history
    render(<LastCheckInCard onNav={() => {}} />)
    expect(screen.getByText('0.0%').className).toBe('ci-line-val')
    expect(screen.getByText(/^on the Dec 2026 baseline/)).toBeTruthy()
  })

  it('shows nothing before the first check-in', () => {
    hist.history = emptyHistory()
    const { container } = render(<LastCheckInCard onNav={() => {}} />)
    expect(container.innerHTML).toBe('')
  })
})
