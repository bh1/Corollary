// @vitest-environment jsdom
import { describe, it, expect, afterEach, vi } from 'vitest'
import React from 'react'
import { render, screen, fireEvent, cleanup } from '@testing-library/react'
import { PlanReport } from './PlanReport'
import { DEF } from '../state/defaults'
import { withDerivedTaxRates } from '../calc/tax'

const mcState = vi.hoisted(() => ({ loading: true }))

vi.mock('../hooks/useMonteCarloWorker', () => ({
  useMonteCarloWorker: () => ({ result: null, loading: mcState.loading, error: null }),
}))

afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
})

const inputs = withDerivedTaxRates({ ...DEF, p1Name: 'Alex', p2Enabled: 0 })

describe('PlanReport', () => {
  it('keeps Print disabled until Monte Carlo and the earliest-age search have settled', () => {
    const print = vi.fn()
    vi.stubGlobal('print', print)
    mcState.loading = true
    const { rerender } = render(<PlanReport inputs={inputs} earliestFire={null} earliestSettled={true} onClose={() => {}} />)
    const btn = screen.getByRole('button', { name: 'Preparing…' }) as HTMLButtonElement
    expect(btn.disabled).toBe(true)
    fireEvent.click(btn)
    expect(print).not.toHaveBeenCalled()

    mcState.loading = false
    rerender(<PlanReport inputs={inputs} earliestFire={null} earliestSettled={false} onClose={() => {}} />)
    expect((screen.getByRole('button', { name: 'Preparing…' }) as HTMLButtonElement).disabled).toBe(true)

    rerender(<PlanReport inputs={inputs} earliestFire={null} earliestSettled={true} onClose={() => {}} />)
    fireEvent.click(screen.getByRole('button', { name: 'Print / Save as PDF' }))
    expect(print).toHaveBeenCalledTimes(1)
  })

  it('renders the four report sections and closes on Escape or Close', () => {
    mcState.loading = false
    const onClose = vi.fn()
    render(<PlanReport inputs={inputs} earliestFire={null} earliestSettled={true} planName="Base case" onClose={onClose} />)
    expect(document.querySelectorAll('.report-page')).toHaveLength(4)
    expect(screen.getByText('Base case')).toBeTruthy()
    expect(screen.getByText('Assumptions and inputs')).toBeTruthy()
    fireEvent.keyDown(window, { key: 'Escape' })
    fireEvent.click(screen.getByRole('button', { name: 'Close' }))
    expect(onClose).toHaveBeenCalledTimes(2)
  })

  it('names the saved PDF after the plan while open and restores the tab title on close', () => {
    mcState.loading = false
    document.title = 'Corollary - Financial Planning'
    const { unmount } = render(<PlanReport inputs={inputs} earliestFire={null} earliestSettled={true} planName="Base case" onClose={() => {}} />)
    expect(document.title).toMatch(/^Base case – Retirement plan summary – \d{4}-\d{2}-\d{2}$/)
    unmount()
    expect(document.title).toBe('Corollary - Financial Planning')
  })

  it('renders one print footer for every printed page, besides the per-page footers shown on screen', () => {
    mcState.loading = false
    render(<PlanReport inputs={inputs} earliestFire={null} earliestSettled={true} onClose={() => {}} />)
    expect(document.querySelectorAll('.report-print-footer')).toHaveLength(1)
    expect(document.querySelectorAll('.report-page .report-footer')).toHaveLength(4)
    expect(document.querySelector('.report-print-footer')?.closest('.report-page')).toBeNull()
  })

  it('tags toned KPI and stat figures with their tone class, which the print stylesheet pairs with a glyph', () => {
    mcState.loading = false
    render(<PlanReport inputs={inputs} earliestFire={null} earliestSettled={true} onClose={() => {}} />)
    expect(document.querySelectorAll('.report-kpi-value[class*="tone-"]').length).toBeGreaterThan(0)
    expect(document.querySelectorAll('.report-stats td[class*="tone-"]').length).toBeGreaterThan(0)
  })
})
