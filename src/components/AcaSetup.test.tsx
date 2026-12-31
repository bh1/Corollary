// @vitest-environment jsdom
import { describe, it, expect, afterEach, vi } from 'vitest'
import React from 'react'
import { render, screen, fireEvent, cleanup } from '@testing-library/react'
import { AcaSetup } from './AcaSetup'
import { DEF } from '../state/defaults'
import { materializeStateSnapshot } from '../state/stateTaxSnapshot'
import { acaAgeFactor, calcProjection } from '../calc/engine'
import { fmt$ } from '../format/index'
import type { FireInputs } from '../types/index'

vi.stubGlobal('ResizeObserver', class { observe() {} unobserve() {} disconnect() {} })

const COUPLE: FireInputs = {
  ...DEF,
  p1Name: 'Alex', p2Name: 'Sam', p2Enabled: 1,
  p1Age: 45, p2Age: 43, p1RetireAge: 52, p2RetireAge: 54,
  p1Salary: 0, p2Salary: 0, p1SS: 0, p2SS: 0,
  stateTaxSelection: materializeStateSnapshot('TX'),
}

function renderSetup(inputs: FireInputs = COUPLE) {
  const update = vi.fn()
  const onClose = vi.fn()
  render(<AcaSetup inputs={inputs} update={update} onClose={onClose} />)
  return { update, onClose }
}

const input = (label: string): HTMLInputElement => {
  const l = Array.from(document.querySelectorAll('label')).find(x => (x.textContent ?? '').startsWith(label))
  const el = l?.closest('.fr')?.querySelector('input')
  if (!el) throw new Error(`no input labelled "${label}"`)
  return el
}

function enter(label: string, value: string) {
  const el = input(label)
  fireEvent.focus(el)
  fireEvent.change(el, { target: { value } })
  fireEvent.blur(el)
}

const next = () => fireEvent.click(screen.getByRole('button', { name: 'Next →' }))
const toBenchmark = () => { next(); next() }
const callsFor = (update: ReturnType<typeof vi.fn>, key: string) => update.mock.calls.filter(c => c[0] === key).map(c => c[1])

afterEach(cleanup)

describe('AcaSetup', () => {
  it('derives household size and the Medicaid default from the profile and state', () => {
    renderSetup()
    expect(screen.getByText(/Household size 2/)).toBeTruthy()
    expect(screen.getByText(/Texas: did not expand Medicaid/)).toBeTruthy()
  })

  it('counts dependents into the household size', () => {
    const { update } = renderSetup()
    enter('Dependents', '2')
    expect(screen.getByText(/Household size 4/)).toBeTruthy()
    expect(update).not.toHaveBeenCalled()
  })

  it('writes nothing until Apply, then writes the aged benchmark and split premiums', () => {
    const { update, onClose } = renderSetup()
    toBenchmark()
    enter('Alex', '700')
    enter('Sam', '600')
    expect(screen.getByText(/Benchmark premium:/)).toBeTruthy()
    next()
    expect(update).not.toHaveBeenCalled()
    fireEvent.click(screen.getByRole('button', { name: 'Apply' }))

    const p1 = Math.round(8400 * acaAgeFactor(52) / acaAgeFactor(45))
    const p2 = Math.round(7200 * acaAgeFactor(54) / acaAgeFactor(43))
    expect(callsFor(update, 'acaQuoteP1')).toEqual([8400])
    expect(callsFor(update, 'acaQuoteP2')).toEqual([7200])
    expect(callsFor(update, 'benchmarkPremium')).toEqual([p1 + p2])
    expect(callsFor(update, 'acaHouseholdSize')).toEqual([2])
    expect(callsFor(update, 'acaStateExpanded')).toEqual([]) // already 0, so Apply leaves it alone
    expect(callsFor(update, 'p1HCCost')).toHaveLength(1)
    expect(callsFor(update, 'p2HCCost')).toHaveLength(1)
    expect(onClose).toHaveBeenCalled()
  })

  it('applying a screen the user never changed writes nothing', () => {
    const { update } = renderSetup({ ...COUPLE, acaHouseholdSize: 2, benchmarkPremium: 0 })
    toBenchmark(); next()
    fireEvent.click(screen.getByRole('button', { name: 'Apply' }))
    expect(callsFor(update, 'acaHouseholdSize')).toEqual([])
    expect(callsFor(update, 'acaStateExpanded')).toEqual([])
  })

  it('leaves the benchmark and premiums alone when no quotes were entered', () => {
    const { update } = renderSetup({ ...COUPLE, benchmarkPremium: 22000, p1HCCost: 9000 })
    toBenchmark(); next()
    expect(screen.getByText(/No benchmark quotes entered/)).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Apply' }))
    expect(callsFor(update, 'benchmarkPremium')).toEqual([])
    expect(callsFor(update, 'p1HCCost')).toEqual([])
    expect(callsFor(update, 'acaHouseholdSize')).toEqual([2])
  })

  it('does not age-adjust in a community-rated state', () => {
    const { update } = renderSetup({ ...COUPLE, stateTaxSelection: materializeStateSnapshot('NY') })
    toBenchmark()
    enter('Alex', '1000')
    enter('Sam', '1000')
    expect(screen.getByText(/does not vary premiums by age/)).toBeTruthy()
    next()
    fireEvent.click(screen.getByRole('button', { name: 'Apply' }))
    expect(callsFor(update, 'benchmarkPremium')).toEqual([24000])
  })

  it('pre-fills from stored quotes', () => {
    renderSetup({ ...COUPLE, acaQuoteP1: 9600 })
    toBenchmark()
    expect(input('Alex').value).toBe('800')
  })

  it('closes on Cancel without writing', () => {
    const { update, onClose } = renderSetup()
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }))
    expect(onClose).toHaveBeenCalled()
    expect(update).not.toHaveBeenCalled()
  })

  describe('the dependents’ quote', () => {
    const FAMILY: FireInputs = { ...COUPLE, stateTaxSelection: materializeStateSnapshot('NY'), acaHouseholdSize: 3, acaQuoteP1: 12000, acaQuoteP2: 12000, acaQuoteOther: 3600 }
    const reviewRow = () => screen.queryByText("Dependents' benchmark, yearly")
    const apply = () => fireEvent.click(screen.getByRole('button', { name: 'Apply' }))

    it('stops counting at 0 dependents, says so before Apply, and is cleared by it', () => {
      const { update } = renderSetup(FAMILY)
      enter('Dependents', '0')
      toBenchmark()
      expect(screen.getByText('Benchmark premium: $24,000/yr')).toBeTruthy()
      next()
      expect([reviewRow()!.nextElementSibling!.textContent, reviewRow()!.nextElementSibling!.nextElementSibling!.textContent]).toEqual(['$3,600', '$0'])
      apply()
      expect(callsFor(update, 'acaQuoteOther')).toEqual([0])
      expect(callsFor(update, 'benchmarkPremium')).toEqual([24000])
    })

    it('comes back with the dependent', () => {
      const { update } = renderSetup(FAMILY)
      enter('Dependents', '0')
      enter('Dependents', '1')
      toBenchmark()
      expect(screen.getByText('Benchmark premium: $27,600/yr')).toBeTruthy()
      next()
      expect(reviewRow()).toBeNull()
      apply()
      expect(callsFor(update, 'acaQuoteOther')).toEqual([])
      expect(callsFor(update, 'benchmarkPremium')).toEqual([27600])
    })

    it('left over in a plan with no dependents is shown before it is cleared', () => {
      renderSetup({ ...FAMILY, acaHouseholdSize: 2 })
      toBenchmark(); next()
      expect(reviewRow()).toBeTruthy()
    })
  })

  describe('the income step', () => {
    const turnOn = (name: string) => fireEvent.click(screen.getByRole('switch', { name }))
    const type = (name: string, value: string) => {
      const el = screen.getByRole('textbox', { name })
      fireEvent.focus(el); fireEvent.change(el, { target: { value } }); fireEvent.blur(el)
    }
    const magiShown = () => Number(/MAGI: \$([\d,]+)/.exec(document.body.textContent ?? '')![1].replace(/,/g, ''))
    const PLAN: FireInputs = { ...COUPLE, p1Trad401kBalance: 900_000, p1TaxableBalance: 600_000, annualSpend: 40_000 }

    it('takes conversions and bridge income, from retirement to Medicare unless other ages are typed', () => {
      const { update } = renderSetup(PLAN)
      next()
      const before = magiShown()
      turnOn('Convert pre-tax 401(k) to Roth?, Alex')
      type('Annual conversion amount ($), Alex', '20000')
      expect(magiShown()).toBeGreaterThan(before + 15_000)
      turnOn('Bridge income (part-time or consulting) in retirement?, Sam')
      type('Annual bridge income ($), Sam', '12000')
      type('Bridge income ends at age, Sam', '60')
      expect(update).not.toHaveBeenCalled()
      toBenchmark()
      expect(screen.getByText('Annual conversion amount ($), Alex: 0 → 20,000')).toBeTruthy()
      fireEvent.click(screen.getByRole('button', { name: 'Apply' }))
      const wrote = (key: string) => callsFor(update, key)
      expect([wrote('p1RothConvertOn'), wrote('p1RothConvertStartAge'), wrote('p1RothConvertEndAge'), wrote('p1RothConvertAmt')]).toEqual([[1], [52], [65], [20000]])
      expect([wrote('p2BridgeEnabled'), wrote('p2BridgeStartAge'), wrote('p2BridgeEndAge'), wrote('p2BridgeIncome')]).toEqual([[1], [54], [60], [12000]])
      expect(wrote('p2RothConvertOn')).toEqual([])
    })

    it('keeps ages already in the plan when a switch is turned on', () => {
      const { update } = renderSetup({ ...PLAN, p1RothConvertStartAge: 55, p1RothConvertEndAge: 62 })
      next()
      turnOn('Convert pre-tax 401(k) to Roth?, Alex')
      toBenchmark()
      expect(screen.getByText(/no amount is set/)).toBeTruthy()
      fireEvent.click(screen.getByRole('button', { name: 'Apply' }))
      expect(callsFor(update, 'p1RothConvertStartAge')).toEqual([])
      expect(callsFor(update, 'p1RothConvertEndAge')).toEqual([])
    })

    it('offers the yearly IRA conversion only to someone with a Traditional IRA', () => {
      renderSetup({ ...PLAN, p2TradIraBalance: 80_000 })
      next()
      expect(screen.getByRole('textbox', { name: /Convert IRA to Roth each year, Sam/ })).toBeTruthy()
      expect(screen.queryByRole('textbox', { name: /Convert IRA to Roth each year, Alex/ })).toBeNull()
    })

    it('says a MAGI typed by hand ignores this income, and can switch to the plan’s', () => {
      const { update } = renderSetup({ ...PLAN, acaMagiAuto: 0, acaMAGI: 51_234 })
      next()
      expect(screen.getByText(/You typed a MAGI of \$51,234/)).toBeTruthy()
      turnOn('Estimate MAGI from the plan?')
      expect(screen.queryByText(/You typed a MAGI/)).toBeNull()
      expect(magiShown()).not.toBe(51_234)
      toBenchmark()
      fireEvent.click(screen.getByRole('button', { name: 'Apply' }))
      expect(callsFor(update, 'acaMagiAuto')).toEqual([1])
    })
  })

  it('hides the partner field for a single filer', () => {
    renderSetup({ ...COUPLE, p2Enabled: 0 })
    toBenchmark()
    expect(Array.from(document.querySelectorAll('label')).some(l => (l.textContent ?? '').startsWith('Sam'))).toBe(false)
  })
  it('offers partner-plan coverage and ages the quote to when the partner retires', () => {
    const { update } = renderSetup()
    const sw = screen.getByText(/Alex is on Sam's employer plan/).closest('.fr')!.querySelector('[role="switch"]') as HTMLElement
    fireEvent.click(sw)
    toBenchmark()
    enter('Alex', '700')
    enter('Sam', '600')
    next()
    fireEvent.click(screen.getByRole('button', { name: 'Apply' }))
    expect(callsFor(update, 'p1CoveredByPartnerPlan')).toEqual([1])
    expect(callsFor(update, 'p2CoveredByPartnerPlan')).toEqual([]) // unchanged, so left alone
    const p1 = Math.round(8400 * acaAgeFactor(56) / acaAgeFactor(45))
    const p2 = Math.round(7200 * acaAgeFactor(54) / acaAgeFactor(43))
    expect(callsFor(update, 'benchmarkPremium')).toEqual([p1 + p2])
  })

  it('hides the coverage toggles for a single filer', () => {
    renderSetup({ ...COUPLE, p2Enabled: 0 })
    expect(screen.queryByText(/employer plan while/)).toBeNull()
  })

  it('asks only whether the first to retire is on the other’s plan', () => {
    renderSetup() // Alex retires in 7 years, Sam in 11
    expect(screen.getAllByText(/employer plan while/)).toHaveLength(1)
    expect(screen.getByText(/Alex is on Sam's employer plan/)).toBeTruthy()
  })

  it('asks about partner plans only when the partners retire in different years or one is already set', () => {
    renderSetup({ ...COUPLE, p1Age: 45, p2Age: 45, p1RetireAge: 55, p2RetireAge: 55 })
    expect(screen.queryByText(/employer plan while/)).toBeNull()
    cleanup()
    renderSetup({ ...COUPLE, p1Age: 45, p2Age: 45, p1RetireAge: 55, p2RetireAge: 55, p2CoveredByPartnerPlan: 1 })
    expect(screen.getAllByText(/employer plan while/)).toHaveLength(1)
    expect(screen.getByText(/Sam is on Alex's employer plan/)).toBeTruthy()
  })

  it('keeps the Medicaid toggle behind a button when the state decides it', () => {
    renderSetup()
    expect(screen.queryByText('State with expanded Medicaid?')).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: 'Change the Medicaid setting' }))
    expect(screen.getByText('State with expanded Medicaid?')).toBeTruthy()
  })

  describe('what it takes from the plan', () => {
    const has = (label: string) => Array.from(document.querySelectorAll('label')).some(l => (l.textContent ?? '').startsWith(label))
    const apply = () => fireEvent.click(screen.getByRole('button', { name: 'Apply' }))

    it('uses the state after a move made before the first ACA year', () => {
      const moving = { ...COUPLE, stateTaxSelection: materializeStateSnapshot('NY'), stateMoveSelection: materializeStateSnapshot('TX'), acaStateExpanded: 1 as const }
      const { update } = renderSetup({ ...moving, stateMoveAge: 50 })
      expect(screen.getByText(/Texas, your state by the first ACA year: did not expand Medicaid/)).toBeTruthy()
      toBenchmark()
      expect(screen.getByText(/a ZIP code in Texas/)).toBeTruthy()
      expect(screen.getByText(/federal age curve/)).toBeTruthy()
      next(); apply()
      expect(callsFor(update, 'acaStateExpanded')).toEqual([0])
      cleanup()
      renderSetup({ ...moving, stateMoveAge: 60 }) // after the first ACA year, at 52
      expect(screen.getByText(/New York: expanded Medicaid/)).toBeTruthy()
    })

    it('shows the plan’s first-ACA-year income beside the healthcare.gov steps', () => {
      const plan = { ...COUPLE, p1TaxableBalance: 900_000, annualSpend: 60_000 }
      const row = calcProjection({ ...plan, acaHouseholdSize: 2, acaStateExpanded: 0 }).find(r => r.acaApplies)!
      expect(row.acaMagi).toBeGreaterThan(0)
      renderSetup(plan)
      toBenchmark()
      const step = screen.getByText(/For household income, enter/)
      expect(step.textContent).toContain(fmt$(row.acaMagi))
      expect(step.textContent).toContain(`${row.year}, the first ACA year`)
      expect(step.textContent).toContain('Household size is 2')
    })

    it('asks for no quote from someone who goes straight to Medicare', () => {
      renderSetup({ ...COUPLE, p2RetireAge: 67 })
      toBenchmark()
      expect(has('Alex (age 45)')).toBe(true)
      expect(has('Sam (age 43)')).toBe(false)
      expect(screen.getByText(/Sam never needs a marketplace plan/)).toBeTruthy()
    })

    it('starts at one dependent for a head of household, who needs one', () => {
      const { update } = renderSetup({ ...COUPLE, p2Enabled: 0, filingStatus: 'hoh', acaHouseholdSize: 1 })
      expect(screen.getByText(/Household size 2.*head of household/)).toBeTruthy()
      toBenchmark(); next(); apply()
      expect(callsFor(update, 'acaHouseholdSize')).toEqual([2])
    })

    it('asks for dividend yields, saves them and retires the estimate they replace', () => {
      const { update } = renderSetup({ ...COUPLE, p1TaxableBalance: 400_000, p2TaxableBalance: 0, acaCapitalGains: 3000 })
      next()
      expect(screen.getByText(/keeps the \$3,000 a year dividend estimate/)).toBeTruthy()
      enter('Qualified dividend yield', '1.5')
      expect(screen.getByText(/About \$6,000 a year on today's brokerage balance/)).toBeTruthy()
      toBenchmark(); apply()
      expect(callsFor(update, 'taxableQualifiedYield')).toEqual([0.015])
      expect(callsFor(update, 'taxableOrdinaryYield')).toEqual([])
      expect(callsFor(update, 'acaCapitalGains')).toEqual([0])
    })

    it('leaves the estimate alone when no yield is entered, and asks nothing once one is in the plan', () => {
      const { update } = renderSetup({ ...COUPLE, acaCapitalGains: 3000 })
      toBenchmark(); next(); apply()
      expect(callsFor(update, 'acaCapitalGains')).toEqual([])
      cleanup()
      renderSetup({ ...COUPLE, taxableQualifiedYield: 0.015 })
      next()
      expect(has('Qualified dividend yield')).toBe(false)
    })
  })

  it('shows the age beside each benchmark field', () => {
    renderSetup()
    toBenchmark()
    expect(input('Alex (age 45)')).toBeTruthy()
  })
})
