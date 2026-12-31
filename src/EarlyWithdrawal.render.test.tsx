// @vitest-environment jsdom
import { describe, it, expect, afterEach } from 'vitest'
import React from 'react'
import { render, cleanup, fireEvent, screen } from '@testing-library/react'
import { EarlyWithdrawal } from './tabs/EarlyWithdrawal'
import { calcProjection } from './calc/engine'
import { fmtK } from './format/index'
import { forgetStickyState } from './hooks/useStickyState'
import { BASE } from './calc/__fixtures__/baseInputs'
import type { FireInputs, TabProps } from './types/index'

afterEach(() => { cleanup(); forgetStickyState() })

const plan: FireInputs = {
  ...BASE,
  p2Enabled: 0, filingStatus: 'single', p1RetireAge: 45, p1TaxableBalance: 1_000_000,
  sepp72tEnabled: 1, sepp72tPerson: 'p1', sepp72tSourceKind: 'trad401k', sepp72tStartAge: 45,
  sepp72tAnnualAmount: 30_000, sepp72tAccountBalance: 123_456,
}
const noop = () => {}
const props: TabProps = { inputs: plan, update: noop, onNav: noop, reset: noop, onLaunchWizard: noop, loadPreset: noop }

describe('Early Withdrawal SEPP calculator', () => {
  const proj = calcProjection(plan)
  const opening = (age: number) => proj.find(r => r.p1age === age - 1)!.p1k401

  it('follows the Start age box after a balance was applied, instead of the stored one', () => {
    const { container } = render(<EarlyWithdrawal {...props} />)
    expect(container.textContent).toContain(`${fmtK(opening(45))} (projected going into age 45)`)
    fireEvent.change(screen.getByLabelText('SEPP start age'), { target: { value: '52' } })
    expect(container.textContent).toContain(`${fmtK(opening(52))} (projected going into age 52)`)
    expect(opening(52)).not.toBe(opening(45))
  })

  it('names the balance the plan applied when it differs from the calculator', () => {
    const { container } = render(<EarlyWithdrawal {...props} />)
    expect(container.textContent).toContain(`The plan's series uses ${fmtK(123_456)}, applied at age 45.`)
  })

  it('starts at the owner’s current age when no series is set up', () => {
    render(<EarlyWithdrawal {...props} inputs={{ ...plan, sepp72tEnabled: 0, sepp72tStartAge: 0, p1Age: 52 }} />)
    expect((screen.getByLabelText('SEPP start age') as HTMLInputElement).value).toBe('52')
  })

  it('starts at the age the owner retires, unless that is past 59½', () => {
    const start = (over: Partial<FireInputs>): string => {
      render(<EarlyWithdrawal {...props} inputs={{ ...plan, sepp72tEnabled: 0, sepp72tStartAge: 0, p1Age: 40, ...over }} />)
      const { value } = screen.getByLabelText<HTMLInputElement>('SEPP start age')
      cleanup()
      return value
    }
    expect(start({ p1RetireAge: 53 })).toBe('53')
    expect(start({ p1RetireAge: 63 })).toBe('40')
    expect(start({ p1RetireAge: 53, sepp72tStartAge: 56 })).toBe('56')
    expect(start({ p2Enabled: 1, sepp72tPerson: 'p2', p1RetireAge: 53, p2Age: 41, p2RetireAge: 57 })).toBe('57')
  })

  it('has no calculator for someone past 59½', () => {
    const { container } = render(<EarlyWithdrawal {...props} inputs={{ ...plan, sepp72tEnabled: 0, sepp72tStartAge: 0, p1Age: 66, p1RetireAge: 62 }} />)
    expect(screen.queryByLabelText('SEPP start age')).toBeNull()
    expect(container.textContent).toContain('is past 59½')
  })

  it('compares strategies only while someone is under 59½, and names them', () => {
    const couple: FireInputs = { ...plan, p2Enabled: 1, filingStatus: 'mfj', p1Name: 'Ana', p2Name: 'Ben', sepp72tEnabled: 0, sepp72tStartAge: 0, p1Age: 63, p1RetireAge: 60, p2RetireAge: 55 }
    const shown = (p2Age: number, p1Age = 63) => {
      const { container } = render(<EarlyWithdrawal {...props} inputs={{ ...couple, p1Age, p2Age }} />)
      const text = container.textContent ?? ''
      cleanup()
      return text
    }
    expect(shown(57)).toContain('Strategy comparison (for Ben, under 59½)')
    expect(shown(57)).toContain("withdrawals from Ana's accounts carry no 10% penalty")
    expect(shown(59)).toContain('Strategy comparison')
    expect(shown(61)).not.toContain('Strategy comparison')
    expect(shown(61)).toContain('Ana and Ben are past 59½')
    expect(shown(57, 58)).toContain('Strategy comparison')
    expect(shown(57, 58)).not.toContain('(for ')
  })

  it('turns the SEPP on when the calculator is applied to the plan, for the person it is for', () => {
    const penalties = (I: FireInputs) => calcProjection(I).reduce((t, r) => t + r.earlyWithdrawalPenalty, 0)
    for (const who of ['p1', 'p2'] as const) {
      let I: FireInputs = { ...BASE, p2Enabled: 1, p1RetireAge: 52, p2RetireAge: 52, sepp72tEnabled: 0, sepp72tPerson: who, sepp72tStartAge: 0, sepp72tAnnualAmount: 0, sepp72tAccountBalance: 0 }
      const before = I
      const update = ((key: keyof FireInputs, value: never) => { I = { ...I, [key]: value } }) as TabProps['update']
      const { container, rerender } = render(<EarlyWithdrawal {...props} inputs={I} update={update} />)
      fireEvent.change(screen.getByLabelText('SEPP start age'), { target: { value: '52' } })
      fireEvent.click(screen.getByRole('button', { name: /Apply Fixed Amortization/ }))
      expect(I).toMatchObject({ sepp72tEnabled: 1, sepp72tPerson: who, sepp72tStartAge: 52 })
      expect(I.sepp72tAnnualAmount).toBeGreaterThan(0)
      rerender(<EarlyWithdrawal {...props} inputs={I} update={update} />)
      expect(container.textContent).toContain('SEPP statusActive')
      if (who === 'p1') expect(penalties(I)).toBeLessThan(penalties(before))
      cleanup()
    }
  })

  it('shows the window in whole payments', () => {
    const { container } = render(<EarlyWithdrawal {...props} />)
    expect(container.textContent).toContain('ages 45–59 (15 yrs)')
    expect(container.textContent).not.toContain('59.5')
  })
})
