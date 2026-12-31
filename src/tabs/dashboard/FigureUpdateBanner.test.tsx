// @vitest-environment jsdom
import { describe, it, expect, afterEach, vi } from 'vitest'
import React from 'react'
import { render, screen, fireEvent, cleanup } from '@testing-library/react'
import { useInputsStore, type FigureNotice } from '../../state/store'
import type { FigureEntry } from '../../state/figureMigration'
import { FigureUpdateBanner } from './FigureUpdateBanner'

vi.mock('../../state/storage', async (orig) => {
  const actual = await orig<typeof import('../../state/storage')>()
  return { ...actual, storage: { loadActive: vi.fn(), saveActive: vi.fn().mockResolvedValue(undefined) } }
})

const realDismiss = useInputsStore.getState().dismissFigureNotice

afterEach(() => {
  cleanup()
  useInputsStore.setState({ figureNotice: null, dismissFigureNotice: realDismiss })
  localStorage.clear()
})

const scalar = (key: FigureEntry['key'], oldValue: number, newValue: number, replacedCustom = false): FigureEntry =>
  ({ key, oldValue, newValue, replacedCustom })

const notice = (entries: FigureEntry[], extra: Partial<FigureNotice> = {}): FigureNotice =>
  ({ vintage: 2027, entries, ruleNotes: [], stateLine: null, ...extra })

const SEVEN: FigureEntry[] = [
  scalar('irs401kLimit', 24_500, 25_500),
  scalar('irs401kCatchupLimit', 8_000, 8_500),
  scalar('irsIraLimit', 7_500, 8_000),
  scalar('irsIraCatchupLimit', 1_100, 1_200),
  scalar('stdDeductionMFJ', 32_200, 33_100),
  scalar('stdDeductionSingle', 16_100, 16_550),
  scalar('ssWageBase', 184_500, 190_800),
]

describe('FigureUpdateBanner', () => {
  it('shows old and new values, the replaced tag, the rule notes and the state line', () => {
    useInputsStore.setState({
      figureNotice: notice(
        [
          scalar('irs401kLimit', 23_000, 25_500, true),
          { key: 'taxBracketsMFJ', oldValue: [24_800, 100_800, 211_400, 403_550, 512_450, 768_700], newValue: [25_500, 100_800, 211_400, 403_550, 512_450, 790_100], replacedCustom: false },
        ],
        { ruleNotes: ['IRMAA gained a sixth tier.'], stateLine: 'Some state income tax tables changed for 2027.' },
      ),
    })
    render(<FigureUpdateBanner />)
    const region = screen.getByRole('region', { name: 'Updated for 2027 tax figures' })
    const text = region.textContent ?? ''
    expect(text).toContain('Updated for 2027 tax figures')
    expect(text).toContain('401(k) limit')
    expect(text).toContain('$23,000 → $25,500')
    expect(text).toContain('Federal tax brackets (married filing jointly)')
    expect(text).toContain('10%→12% bracket $24,800 → $25,500')
    expect(text).toContain('35%→37% bracket $768,700 → $790,100')
    expect(text).not.toContain('$100,800 → $100,800')
    expect(screen.getAllByText('replaced your value')).toHaveLength(1)
    expect(text).toContain('IRMAA gained a sixth tier.')
    expect(text).toContain('Some state income tax tables changed for 2027.')
    expect(screen.queryByRole('button', { name: /more/ })).toBeNull()
  })

  it('titles a state-line-only notice for the state tables, not the federal figures', () => {
    useInputsStore.setState({ figureNotice: notice([], { stateLine: 'Some state income tax tables changed for 2027.' }) })
    render(<FigureUpdateBanner />)
    expect(screen.getByRole('region', { name: 'State income tax tables updated' })).toBeTruthy()
    expect(screen.queryByText(/tax figures/)).toBeNull()
  })

  it('keeps the figures heading when only rule notes are pending', () => {
    useInputsStore.setState({ figureNotice: notice([], { ruleNotes: ['IRMAA gained a sixth tier.'] }) })
    render(<FigureUpdateBanner />)
    expect(screen.getByRole('region', { name: 'Updated for 2027 tax figures' })).toBeTruthy()
  })

  it('renders nothing when there is no pending notice', () => {
    const { container } = render(<FigureUpdateBanner />)
    expect(container.innerHTML).toBe('')
  })

  it('shows 5 of 7 entries, then all 7 after "Show 2 more", and collapses again', () => {
    useInputsStore.setState({ figureNotice: notice(SEVEN, { ruleNotes: ['A note.'], stateLine: 'A state line.' }) })
    const { container } = render(<FigureUpdateBanner />)
    const entries = () => container.querySelectorAll('.figure-update-entry').length
    expect(entries()).toBe(5)
    expect(container.textContent).not.toContain('Social Security wage base')
    expect(container.textContent).toContain('A note.')
    expect(container.textContent).toContain('A state line.')
    fireEvent.click(screen.getByRole('button', { name: 'Show 2 more' }))
    expect(entries()).toBe(7)
    expect(container.textContent).toContain('$184,500 → $190,800')
    fireEvent.click(screen.getByRole('button', { name: 'Show fewer' }))
    expect(entries()).toBe(5)
  })

  it('Dismiss calls through to the store and the banner disappears', () => {
    const dismissFigureNotice = vi.fn(() => useInputsStore.setState({ figureNotice: null }))
    useInputsStore.setState({ figureNotice: notice(SEVEN.slice(0, 1)), dismissFigureNotice })
    render(<FigureUpdateBanner />)
    fireEvent.click(screen.getByRole('button', { name: 'Dismiss' }))
    expect(dismissFigureNotice).toHaveBeenCalledTimes(1)
    expect(screen.queryByRole('region')).toBeNull()
  })
})
