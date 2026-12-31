// @vitest-environment jsdom
import { describe, it, expect, afterEach, beforeEach, vi } from 'vitest'
import React from 'react'
import { renderToString } from 'react-dom/server'
import { render, screen, fireEvent, cleanup, within, act } from '@testing-library/react'
import { CORE_STEPS, SetupWizard } from './SetupWizard'
import { StateTaxSelect } from './StateTaxSelect'
import { useInputsStore } from '../state/store'
import { markSetupComplete, setupProgress } from '../utils/setupProgress'
import { AVERAGE_COUPLE_PRESET, DEF } from '../state/defaults'
import { withDerivedTaxRates } from '../calc/tax'
import { lookupFieldDef } from '../tabs/inputFields'
import { Dashboard } from '../tabs/Dashboard'
import { getPlanAlerts } from '../utils/planWarnings'
import { fmtApprox, fmtK, fmtWholePct } from '../format/index'
import { visibleTourSteps } from './tourSteps'
import { fireTargetToday, sumAllAccounts } from '../calc/engine'
import type { TabProps } from '../types/index'

vi.mock('../state/storage', async (orig) => {
  const actual = await orig<typeof import('../state/storage')>()
  return { ...actual, storage: { loadActive: vi.fn(), saveActive: vi.fn().mockResolvedValue(undefined) } }
})

vi.stubGlobal('ResizeObserver', class { observe() {} unobserve() {} disconnect() {} })

const BALANCE_SUFFIXES = ['Trad401kBalance', 'TradIraBalance', 'RothIraBalance', 'Roth401kBalance', 'TaxableBalance', 'HsaBalance', 'CashBalance']

type Spies = Record<'onComplete' | 'onCompleteToTab' | 'onDismiss' | 'onGoToInputs' | 'onOpenInputsSection' | 'onStartTour', ReturnType<typeof vi.fn<(arg?: string) => void>>>

function Harness({ spies }: { spies: Spies }): React.JSX.Element {
  const raw = useInputsStore(s => s.inputs)
  const update = useInputsStore(s => s.update)
  const loadPreset = useInputsStore(s => s.loadPreset)
  const reset = useInputsStore(s => s.reset)
  return (
    <SetupWizard
      inputs={withDerivedTaxRates(raw)}
      update={update}
      loadPreset={loadPreset}
      reset={reset}
      onComplete={spies.onComplete}
      onCompleteToTab={spies.onCompleteToTab}
      onDismiss={spies.onDismiss}
      onGoToInputs={spies.onGoToInputs}
      onOpenInputsSection={spies.onOpenInputsSection}
      onStartTour={spies.onStartTour}
    />
  )
}

function renderWizard() {
  const spies: Spies = { onComplete: vi.fn(), onCompleteToTab: vi.fn(), onDismiss: vi.fn(), onGoToInputs: vi.fn(), onOpenInputsSection: vi.fn(), onStartTour: vi.fn() }
  const view = render(<Harness spies={spies} />)
  return Object.assign(spies, { unmount: view.unmount })
}

function enter(label: string, value: string) {
  const input = Array.from(document.querySelectorAll<HTMLInputElement>('input')).find(i => i.getAttribute('aria-label') === label || i.getAttribute('aria-label')?.startsWith(`${label},`))
  if (!input) throw new Error(`no input labelled "${label}"`)
  fireEvent.focus(input)
  fireEvent.change(input, { target: { value } })
  fireEvent.blur(input)
}

const next = () => fireEvent.click(screen.getByRole('button', { name: /Next →|See your plan →/ }))
/** Next, then past the question a step left blank asks. */
const nextAnyway = () => { next(); fireEvent.click(screen.getByRole('button', { name: 'Continue anyway →' })) }
const toStep3 = () => {
  fireEvent.click(screen.getByRole('button', { name: 'Walk me through it' }))
  nextAnyway()
  nextAnyway()
  expect(screen.getByText('Step 3 of 5')).toBeTruthy()
}
const skipBoth = () => {
  fireEvent.click(screen.getByRole('button', { name: 'Not sure, skip Social Security' }))
  fireEvent.click(screen.getByRole('button', { name: 'Not sure, skip Healthcare' }))
}
const chooseState = (code: string) => fireEvent.change(document.getElementById('state-tax-select')!, { target: { value: code } })

afterEach(cleanup)

beforeEach(() => {
  useInputsStore.getState().reset()
  localStorage.clear()
})

function StatePicker(): React.JSX.Element {
  const inputs = useInputsStore(s => s.inputs)
  const update = useInputsStore(s => s.update)
  return <StateTaxSelect inputs={inputs} update={update} />
}

describe('picking a state sets the Medicaid-expansion flag', () => {
  it('follows the state, leaves custom and a same-state repick alone, and undoes with the pick', () => {
    render(<StatePicker />)
    const flag = () => useInputsStore.getState().inputs.acaStateExpanded
    chooseState('CO')
    expect(flag()).toBe(1)
    useInputsStore.getState().undoLastChange()
    expect(flag()).toBe(0)
    expect(useInputsStore.getState().inputs.stateTaxSelection).toBeNull()
    chooseState('TX')
    expect(flag()).toBe(0)
    useInputsStore.getState().update('acaStateExpanded', 1)
    chooseState('custom')
    expect(flag()).toBe(1)
    chooseState('TX')
    useInputsStore.getState().update('acaStateExpanded', 1)
    chooseState('TX')
    expect(flag()).toBe(1)
  })

  it('leaves no Medicaid-mismatch alert after the wizard state step with Colorado', () => {
    renderWizard()
    fireEvent.click(screen.getByRole('button', { name: 'Walk me through it' }))
    for (let n = 1; n < 4; n++) nextAnyway()
    chooseState('CO')
    const { inputs } = useInputsStore.getState()
    expect(getPlanAlerts(withDerivedTaxRates(inputs)).map(a => a.message).join(' ')).not.toMatch(/expanded-Medicaid setting/)
  })
})

describe('SetupWizard accessible names', () => {
  it('tells Person 1 and Person 2 fields apart by name', () => {
    useInputsStore.getState().update('p2Enabled', 1)
    useInputsStore.getState().update('p1Name', 'Morgan')
    useInputsStore.getState().update('p2Name', 'Casey')
    renderWizard()
    fireEvent.click(screen.getByRole('button', { name: 'Walk me through it' }))
    expect(screen.getByRole('textbox', { name: 'Name, Morgan' })).toBeTruthy()
    expect(screen.getByRole('textbox', { name: 'Name, Casey' })).toBeTruthy()
  })
})

describe('SetupWizard Core flow', () => {
  it.each([0, 1] as const)('shows Step N of 5 for every step and reaches the hub (p2Enabled %i)', (p2Enabled) => {
    useInputsStore.getState().update('p2Enabled', p2Enabled)
    renderWizard()
    fireEvent.click(screen.getByRole('button', { name: 'Walk me through it' }))
    for (let n = 1; n <= 5; n++) {
      expect(screen.getByText(`Step ${n} of 5`)).toBeTruthy()
      if (n === 4) {
        chooseState('CA')
        next()
      } else nextAnyway()
    }
    expect(screen.getByText('Your Plan')).toBeTruthy()
    expect(screen.queryByText(/Step \d of/)).toBeNull()
  })

  it('points out a step left blank once, then lets it pass', () => {
    useInputsStore.getState().update('p2Enabled', 0)
    renderWizard()
    fireEvent.click(screen.getByRole('button', { name: 'Walk me through it' }))
    // Nothing is flagged before the user tries to move on.
    expect(screen.queryByText(/Still blank/)).toBeNull()
    next()
    expect(screen.getByText('Step 1 of 5')).toBeTruthy()
    expect(document.body.textContent).toContain("Still blank: Person 1's birth year and retirement age.")
    enter('Birth year', String(new Date().getFullYear() - 40))
    expect(document.body.textContent).toContain("Still blank: Person 1's retirement age.")
    enter('Retire at', '60')
    expect(screen.queryByText(/Still blank/)).toBeNull()
    next()
    next()
    expect(screen.getByText('Step 2 of 5')).toBeTruthy()
    expect(document.body.textContent).toContain('No salary entered.')
    fireEvent.click(screen.getByRole('button', { name: 'Continue anyway →' }))
    next()
    expect(document.body.textContent).toContain('Every balance is blank')
    fireEvent.click(screen.getByRole('button', { name: 'Continue anyway →' }))
    expect(screen.getByText('Step 4 of 5')).toBeTruthy()
  })

  it('turns an empty profile into a hub FIRE number and a Dashboard that renders', () => {
    renderWizard()
    fireEvent.click(screen.getByRole('button', { name: 'Walk me through it' }))
    const cy = new Date().getFullYear()
    enter('Name', 'Alex')
    enter('Birth year', String(cy - 40))
    enter('Retire at', '55')
    next()
    // The partner is on by default; someone planning alone is told how to turn it off.
    expect(document.body.textContent).toContain("Still blank: Person 2's birth year and retirement age.")
    expect(document.body.textContent).toContain('Planning on your own? Turn the partner off above.')
    fireEvent.click(screen.getByRole('button', { name: 'Continue anyway →' }))
    enter(lookupFieldDef('p1Salary')!.label, '120000')
    next()
    enter(lookupFieldDef('p1Trad401kBalance')!.label, '300000')
    enter(lookupFieldDef('p1CashBalance')!.label, '15000')
    next()
    enter(lookupFieldDef('annualSpend')!.label, '60000')
    // The withdrawal rate starts at 4%, so nobody has to know the rule to get a target.
    chooseState('CA')
    next()
    // No target is shown until Social Security and healthcare are answered or skipped.
    expect(document.querySelector('.wizard-fire-number')).toBeNull()
    skipBoth()
    expect(document.querySelectorAll('.wizard-fire-number')).toHaveLength(1)
    next()

    expect(screen.getByText('Your Plan')).toBeTruthy()
    expect(document.querySelectorAll('.wizard-fire-number')).toHaveLength(1)
    // Cash counts, as on the Dashboard: 315,000 of 1,500,000.
    expect(document.body.textContent).toContain(`21% funded — ${fmtK(315000)} saved`)
    expect(document.querySelector('.wizard-fire-number')?.textContent).toBe(fmtK(60000 / 0.04))

    const inputs = withDerivedTaxRates(useInputsStore.getState().inputs)
    expect(inputs).toMatchObject({ p1Name: 'Alex', p1Salary: 120000, p1Trad401kBalance: 300000, annualSpend: 60000, swr: 0.04 })
    const noop = () => {}
    const props: TabProps = { inputs, update: noop, onNav: noop, reset: noop, onLaunchWizard: noop, loadPreset: noop }
    const html = renderToString(<Dashboard {...props} />)
    expect(html.length).toBeGreaterThan(0)
    expect(html).not.toMatch(/NaN|Infinity/)
  })

  it('shows no target on step 4 and points at no spending phases there', () => {
    useInputsStore.getState().update('annualSpend', 60000)
    useInputsStore.getState().update('swr', 0.04)
    renderWizard()
    fireEvent.click(screen.getByRole('button', { name: 'Walk me through it' }))
    for (let n = 1; n < 4; n++) nextAnyway()
    expect(screen.getByText('Step 4 of 5')).toBeTruthy()
    expect(document.querySelector('.wizard-fire-number')).toBeNull()
    expect(document.body.textContent).not.toMatch(/Spending phase/)
    expect(document.body.textContent).toMatch(/What you spend today on living expenses/)
  })

  it.each([[0, 1], [1, 2]] as const)('gives step 3 one row per field and a column per person (p2Enabled %i)', (p2Enabled, people) => {
    useInputsStore.getState().update('p2Enabled', p2Enabled)
    renderWizard()
    toStep3()
    expect(document.querySelectorAll('.lg-name')).toHaveLength(people)
    expect(document.querySelectorAll('.lg-row')).toHaveLength(7)
    expect(document.querySelectorAll('.lg-row input')).toHaveLength(7 * people)
    fireEvent.click(screen.getByRole('button', { name: 'Add Roth 401(k) or HSA' }))
    expect(screen.queryByRole('button', { name: 'Add Roth 401(k) or HSA' })).toBeNull()
    for (const s of BALANCE_SUFFIXES) {
      expect(document.querySelectorAll(`[data-field$="${s}"] input`), s).toHaveLength(people)
    }
  })

  it('opens the extra accounts itself when one holds a value', () => {
    useInputsStore.getState().update('p2HsaBalance', 4000)
    renderWizard()
    toStep3()
    expect(screen.queryByRole('button', { name: 'Add Roth 401(k) or HSA' })).toBeNull()
    expect(document.querySelector<HTMLInputElement>('[data-field="p2HsaBalance"] input')!.value).toBe('4,000')
  })

  it('lets the state be skipped, saying which rate is used', () => {
    renderWizard()
    toStep3()
    nextAnyway()
    next()
    expect(document.body.textContent).toContain('No state chosen, so the plan uses a flat 5.0% state tax rate.')
    fireEvent.click(screen.getByRole('button', { name: 'Continue anyway →' }))
    expect(screen.getByText('Step 5 of 5')).toBeTruthy()
    expect(useInputsStore.getState().inputs.stateTaxSelection).toBeNull()
  })
})

describe('SetupWizard Social Security & healthcare step', () => {
  const cy = new Date().getFullYear()
  function toBenefits(plan: Record<string, unknown>) {
    const { update } = useInputsStore.getState()
    for (const [k, v] of Object.entries({ p1Name: 'Alex', p2Name: 'Sam', p1BirthYear: cy - 45, p1RetireAge: 60, p2BirthYear: cy - 43, p2RetireAge: 60, annualSpend: 60000, swr: 0.04, ...plan })) update(k as never, v as never)
    localStorage.setItem('setupWizardStep', 'benefits')
    const spies = renderWizard()
    fireEvent.click(screen.getByRole('button', { name: /Resume where you left off/ }))
    expect(screen.getByText('Step 5 of 5')).toBeTruthy()
    return spies
  }
  const field = (name: string) => screen.queryByRole('textbox', { name }) as HTMLInputElement | null
  const SS = 'Monthly benefit at claiming age'
  const COVER = lookupFieldDef('p1HCCost')!.label
  const MEDICARE = lookupFieldDef('p1MedicareCost')!.label

  it('asks four things of a solo planner, stores the monthly benefit by the year, and shows the target once they are in', () => {
    toBenefits({ p2Enabled: 0 })
    expect(document.querySelectorAll('.wizard-modal-body input[type="text"]')).toHaveLength(4)
    enter(SS, '2,150.50')
    enter('Claiming age', '67')
    expect(useInputsStore.getState().inputs).toMatchObject({ p1SS: 25806, p1SSAge: 67 })
    expect(field(`${SS}, Alex`)!.value).toBe('2,151')
    expect(document.querySelector('.wizard-fire-number')).toBeNull()
    enter(COVER, '9000')
    enter(MEDICARE, '5000')
    const target = fireTargetToday(withDerivedTaxRates(useInputsStore.getState().inputs))
    expect(document.querySelector('.wizard-fire-number')?.textContent).toBe(fmtApprox(target))
    next()
    expect(screen.getByText('Your Plan')).toBeTruthy()
    expect(worthList()).toBeNull()
  })

  it('an edited claiming age moves the benefit with it, as on Inputs', () => {
    toBenefits({ p2Enabled: 0 })
    enter(SS, '2000')
    enter('Claiming age', '67')
    enter('Claiming age', '70')
    expect(useInputsStore.getState().inputs.p1SS).toBe(29760)
    expect(field(`${SS}, Alex`)!.value).toBe('2,480')
  })

  it('a skipped group is not asked about again on Next, and stays listed as blank afterwards', () => {
    toBenefits({})
    fireEvent.click(screen.getByRole('button', { name: 'Not sure, skip Social Security' }))
    expect(field(`${SS}, Alex`)).toBeNull()
    expect(screen.getByText(/The plan counts no Social Security income until you add it/)).toBeTruthy()
    next()
    expect(document.body.textContent).toContain('Still blank — Alex: healthcare costs (ACA premium before 65, Medicare); Sam: healthcare costs')
    expect(document.body.textContent).not.toContain('No Social Security understates')
    fireEvent.click(screen.getByRole('button', { name: 'Not sure, skip Healthcare' }))
    next()
    expect(gapEntry('p1', 'social-security')).not.toBeNull()
    expect(gapEntry('p2', 'healthcare')).not.toBeNull()
    expect(getPlanAlerts(withDerivedTaxRates(useInputsStore.getState().inputs)).some(a => a.message.startsWith('Still blank'))).toBe(true)
  })

  it('a skip can be taken back', () => {
    toBenefits({})
    fireEvent.click(screen.getByRole('button', { name: 'Not sure, skip Healthcare' }))
    fireEvent.click(screen.getByRole('button', { name: 'Enter Healthcare now' }))
    expect(field(`${MEDICARE}, Sam`)).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Not sure, skip Healthcare' })).toBeTruthy()
  })

  it('"no benefit" takes that person out of the question, here and on the hub', () => {
    toBenefits({})
    fireEvent.click(screen.getByRole('switch', { name: 'No Social Security benefit?, Sam' }))
    expect(field(`${SS}, Sam`)).toBeNull()
    expect(field(`${SS}, Alex`)).toBeTruthy()
    expect(useInputsStore.getState().ssDismissed).toEqual({ p1: false, p2: true })
    next()
    expect(document.body.textContent).toContain('Alex: Social Security and healthcare costs')
    expect(document.body.textContent).toContain('Sam: healthcare costs')
    fireEvent.click(screen.getByRole('button', { name: 'Continue anyway →' }))
    expect(gapEntry('p2', 'social-security')).toBeNull()
  })

  it('leaves out the cover before 65 for anyone past 65 or working until then', () => {
    toBenefits({ p1BirthYear: cy - 68, p1RetireAge: 64 })
    expect(field(`${COVER}, Alex`)).toBeNull()
    expect(field(`${COVER}, Sam`)).toBeTruthy()
    expect(field(`${MEDICARE}, Alex`)).toBeTruthy()
    cleanup()
    toBenefits({ p1BirthYear: cy - 68, p1RetireAge: 64, p2RetireAge: 66 })
    expect(screen.queryByText(COVER)).toBeNull()
  })

  it('says what a statement assumes only while someone has yet to claim', () => {
    toBenefits({ p2Enabled: 0 })
    expect(document.body.textContent).toContain('The statement assumes you keep earning')
    cleanup()
    toBenefits({ p2Enabled: 0, p1BirthYear: cy - 72, p1RetireAge: 65 })
    expect(document.body.textContent).not.toContain('The statement assumes you keep earning')
  })

  it('flags a claiming age no benefit starts at', () => {
    toBenefits({ p2Enabled: 0, p1HCCost: 9000, p1MedicareCost: 5000, p1SS: 24000 })
    enter('Claiming age', '58')
    expect(document.body.textContent).toContain("Alex's claiming age is 58. Social Security retirement benefits can't start before 62")
  })
})

describe('SetupWizard splash', () => {
  it('has no "Load {year} defaults" option and promises 5 quick steps', () => {
    renderWizard()
    expect(screen.queryByText(/Load \d{4} defaults/)).toBeNull()
    expect(screen.getByText(/5 quick steps/)).toBeTruthy()
    expect(screen.queryByText(/planning solo/)).toBeNull()
  })

  it('shows the not-financial-or-tax-advice notice below the Load sample button', () => {
    renderWizard()
    const sample = screen.getByRole('button', { name: /Load sample & go to dashboard/ })
    const notice = screen.getByText(/not financial or tax advice/)
    expect(sample.compareDocumentPosition(notice) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
  })

  it('"Load sample & go to dashboard" completes setup', async () => {
    const spies = renderWizard()
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: /Load sample & go to dashboard/ })) })
    expect(spies.onComplete).toHaveBeenCalledOnce()
  })

  it('asks inline before replacing an entered plan with the sample, never with a native dialog', async () => {
    const nativeConfirm = vi.spyOn(window, 'confirm')
    useInputsStore.getState().loadPreset({ p1Name: 'Alex' })
    const spies = renderWizard()
    fireEvent.click(screen.getByRole('button', { name: /Load sample & go to dashboard/ }))
    expect(spies.onComplete).not.toHaveBeenCalled()
    const dialog = screen.getByRole('alertdialog', { name: 'Confirm loading the sample' })
    fireEvent.click(within(dialog).getByRole('button', { name: 'Cancel' }))
    expect(screen.queryByRole('alertdialog')).toBeNull()
    expect(spies.onComplete).not.toHaveBeenCalled()
    fireEvent.click(screen.getByRole('button', { name: /Load sample & go to dashboard/ }))
    await act(async () => { fireEvent.click(within(screen.getByRole('alertdialog')).getByRole('button', { name: 'Replace my plan' })) })
    expect(spies.onComplete).toHaveBeenCalledOnce()
    expect(nativeConfirm).not.toHaveBeenCalled()
    nativeConfirm.mockRestore()
  })

  it('offers a blank plan before guided setup on the sample, and leaves nothing of the sample in it', async () => {
    useInputsStore.getState().loadPreset(AVERAGE_COUPLE_PRESET)
    markSetupComplete()
    renderWizard()
    fireEvent.click(screen.getByRole('button', { name: 'Walk me through it' }))
    const dialog = screen.getByRole('alertdialog', { name: 'Start with a blank plan' })
    await act(async () => { fireEvent.click(within(dialog).getByRole('button', { name: 'Start blank' })) })
    expect(screen.getByText('Step 1 of 5')).toBeTruthy()
    const { homeEnabled, windfalls, p1DebtBalance, p1Name } = useInputsStore.getState().inputs
    expect({ homeEnabled, windfalls, p1DebtBalance, p1Name }).toEqual({ homeEnabled: DEF.homeEnabled, windfalls: DEF.windfalls, p1DebtBalance: 0, p1Name: DEF.p1Name })
    expect(setupProgress()).toEqual({ complete: false, step: CORE_STEPS[0].id })
    act(() => useInputsStore.getState().undoLastChange())
    expect(useInputsStore.getState().inputs.p1Name).toBe('Morgan')
  })

  it('keeps the sample values for guided setup when asked to', () => {
    useInputsStore.getState().loadPreset(AVERAGE_COUPLE_PRESET)
    renderWizard()
    fireEvent.click(screen.getByRole('button', { name: 'Walk me through it' }))
    fireEvent.click(screen.getByRole('button', { name: 'Keep these values' }))
    expect(screen.getByText('Step 1 of 5')).toBeTruthy()
    expect(useInputsStore.getState().inputs.p1Name).toBe('Morgan')
  })

  it('closes on Escape, like its Close button', () => {
    const spies = renderWizard()
    fireEvent.keyDown(screen.getByRole('dialog', { name: 'Guided setup' }), { key: 'Escape' })
    expect(spies.onDismiss).toHaveBeenCalledOnce()
  })

  it('offers a quick tour that starts it without marking setup complete', () => {
    const spies = renderWizard()
    fireEvent.click(screen.getByRole('button', { name: 'Take a quick tour' }))
    expect(spies.onStartTour).toHaveBeenCalledOnce()
    expect(localStorage.getItem('setupComplete')).toBeNull()
  })

  it('resumes a saved legacy step at its new step and names it on the splash', () => {
    localStorage.setItem('setupWizardStep', 'partner-contributions')
    renderWizard()
    expect(screen.getByText(/you left off at "Savings"/)).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: /Resume where you left off/ }))
    expect(screen.getByText('Step 3 of 5')).toBeTruthy()
    expect(within(document.querySelector('.wizard-modal-body') as HTMLElement).getAllByText(/401\(k\), pre-tax/).length).toBeGreaterThan(0)
  })
})

function openHub(): Spies & { unmount: () => void } {
  localStorage.setItem('setupComplete', 'true')
  const spies = renderWizard()
  fireEvent.click(screen.getByRole('button', { name: 'Open Your Plan →' }))
  return spies
}

const escapeRe = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
const cardButton = (title: string) => screen.getByRole('button', { name: new RegExp(`^${escapeRe(title)}`) })
const worthList = () => screen.queryByTestId('worth-adding-next')
const gapEntry = (person: 'p1' | 'p2', gap: 'social-security' | 'healthcare') =>
  worthList()?.querySelector(`[data-person="${person}"] [data-gap="${gap}"]`) ?? null

describe('SetupWizard hub target', () => {
  it('shows the Dashboard\'s own target before Social Security, leaving a disabled partner out', () => {
    const s = useInputsStore.getState()
    for (const [k, v] of [
      ['p1BirthYear', new Date().getFullYear() - 45], ['p1RetireAge', 60], ['p1SS', 24000], ['p1SSAge', 67],
      ['annualSpend', 60000], ['swr', 0.04], ['p1HCCost', 8000], ['p1TaxableBalance', 100000],
      ['p2Enabled', 0], ['p2HCCost', 12000], ['p2TaxableBalance', 400000],
    ] as const) s.update(k, v)
    openHub()
    const inputs = withDerivedTaxRates(useInputsStore.getState().inputs)
    const target = fireTargetToday(inputs)
    expect(target).toBe(68000 / 0.04)
    expect(document.querySelector('.wizard-fire-number')?.textContent).toBe(fmtApprox(target))
    expect(document.body.textContent).toContain('before Social Security, at a 4% withdrawal rate')
    const saved = sumAllAccounts(inputs, 'p1')
    expect(document.body.textContent).toContain(`${fmtWholePct(saved / target)} funded — ${fmtK(saved)} saved`)
  })
})

describe('SetupWizard hub quick tour', () => {
  it('puts the tour button last, with the stop count under it', () => {
    const spies = openHub()
    const buttons = Array.from(document.querySelectorAll('.wizard-modal-body button'))
    expect(buttons[buttons.length - 1].textContent).toBe('Take a quick tour')
    expect(screen.getByText(`${visibleTourSteps().length} short stops showing where things live.`)).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Take a quick tour' }))
    expect(spies.onStartTour).toHaveBeenCalledOnce()
    expect(spies.onComplete).not.toHaveBeenCalled()
  })
})

describe('SetupWizard hub Refine cards', () => {
  const CARDS: [title: string, sectionId: string, advanced: boolean][] = [
    ['Social Security', 'social-security', false],
    ['Healthcare costs', 'healthcare', false],
    ['Life events', 'life-expenses', false],
    ['Debt & vehicles', 'debts', false],
    ['Other retirement accounts', 'balances', true],
    ['Inherited IRAs & deferred comp', 'inherited', true],
    ['Spending phases', 'spending', false],
    ['Home', 'home', false],
    ['Advanced strategies', 'roth-strategy', true],
    ['72(t) SEPP', 'sepp', true],
  ]

  it('opens each card at its landing section', () => {
    useInputsStore.getState().update('p1RetireAge', 50)
    const spies = openHub()
    for (const [title, sectionId, advanced] of CARDS) {
      spies.onOpenInputsSection.mockClear()
      const button = cardButton(title)
      expect(button.textContent?.includes('opens in Advanced')).toBe(false)
      fireEvent.click(button)
      expect(spies.onOpenInputsSection).toHaveBeenCalledExactlyOnceWith(advanced && title === 'Other retirement accounts' ? 'p1457bBalance' : sectionId)
    }
    expect(spies.onComplete).not.toHaveBeenCalled()
    expect(spies.onCompleteToTab).not.toHaveBeenCalled()
    expect(spies.onGoToInputs).not.toHaveBeenCalled()
  })

  it('groups cards under the manifest group of their landing section, in manifest order', () => {
    useInputsStore.getState().update('p1RetireAge', 50)
    openHub()
    const headings = ['Income', 'Balances', 'Retirement', 'Home & debts', 'Life events', 'Strategies']
    const grid = screen.getByText('Refine your plan').parentElement!
    const labels = Array.from(grid.children).slice(1).map(g => g.firstElementChild?.textContent)
    expect(labels).toEqual(headings)
    const planCards = Array.from(grid.children[3].querySelectorAll('button')).map(b => b.textContent)
    expect(planCards).toEqual(['Spending phases', 'Healthcare costs'])
  })

  it('hides the 72(t) SEPP card unless Person 1 retires before 60 or SEPP is on', () => {
    useInputsStore.getState().update('p1RetireAge', 62)
    const view = openHub()
    expect(screen.queryByRole('button', { name: /^72\(t\) SEPP/ })).toBeNull()
    view.unmount()
    useInputsStore.getState().update('sepp72tEnabled', 1)
    openHub()
    expect(cardButton('72(t) SEPP')).toBeTruthy()
  })

  it('counts setup as complete on reaching the hub, and offers the way back to it after a card', () => {
    localStorage.setItem('setupWizardStep', 'benefits')
    const view = renderWizard()
    fireEvent.click(screen.getByRole('button', { name: /Resume where you left off/ }))
    expect(localStorage.getItem('setupComplete')).toBeNull()
    skipBoth()
    next()
    expect(localStorage.getItem('setupComplete')).toBe('true')
    expect(localStorage.getItem('setupWizardStep')).toBeNull()
    fireEvent.click(cardButton('Social Security'))
    view.unmount()
    renderWizard()
    expect(screen.queryByText(/you left off/)).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: 'Open Your Plan →' }))
    expect(screen.getByText('Refine your plan')).toBeTruthy()
  })

  it('reads a hub saved by an earlier version as complete', () => {
    localStorage.setItem('setupWizardStep', '__hub__')
    expect(setupProgress()).toEqual({ complete: true, step: null })
    renderWizard()
    expect(screen.getByRole('button', { name: 'Open Your Plan →' })).toBeTruthy()
  })
})

describe('SetupWizard hub "Worth adding next"', () => {
  function coreOnlyCouple() {
    const { update } = useInputsStore.getState()
    update('p1Name', 'Alex')
    update('p2Name', 'Sam')
  }

  it('names both people of a Core-only couple, then only the one still missing data', () => {
    coreOnlyCouple()
    const spies = openHub()
    for (const p of ['p1', 'p2'] as const) {
      expect(gapEntry(p, 'social-security')?.textContent).toMatch(/Add Social Security →.*understates retirement income/)
      expect(gapEntry(p, 'healthcare')?.textContent).toMatch(/healthcare costs \(ACA premium before 65, Medicare\).*understates retirement spending/)
    }
    expect(within(worthList() as HTMLElement).getByText('Alex')).toBeTruthy()
    expect(within(worthList() as HTMLElement).getByText('Sam')).toBeTruthy()

    act(() => {
      const { update } = useInputsStore.getState()
      update('p1RetireAge', 55)
      update('p1SS', 30000)
      update('p1SSAge', 67)
      update('p1HCCost', 12000)
      update('p1MedicareCost', 6000)
    })
    expect(within(worthList() as HTMLElement).queryByText('Alex')).toBeNull()
    expect(within(worthList() as HTMLElement).getByText('Sam')).toBeTruthy()

    fireEvent.click(within(gapEntry('p2', 'healthcare') as HTMLElement).getByRole('button'))
    expect(spies.onOpenInputsSection).toHaveBeenCalledExactlyOnceWith('healthcare')
  })

  it('dismisses one person\'s Social Security item, persists it, and ignores it while a benefit is entered', async () => {
    coreOnlyCouple()
    openHub()
    fireEvent.click(within(gapEntry('p1', 'social-security') as HTMLElement).getByRole('switch'))
    expect(gapEntry('p1', 'social-security')).toBeNull()
    expect(gapEntry('p1', 'healthcare')).not.toBeNull()
    expect(gapEntry('p2', 'social-security')).not.toBeNull()

    vi.resetModules()
    const fresh = await import('../state/store')
    expect(fresh.useInputsStore.getState().ssDismissed).toEqual({ p1: true, p2: false })

    act(() => useInputsStore.getState().update('p1SS', 20000))
    expect(gapEntry('p1', 'social-security')?.textContent).toMatch(/claiming age/)
    expect(within(gapEntry('p1', 'social-security') as HTMLElement).queryByRole('switch')).toBeNull()
    act(() => useInputsStore.getState().update('p1SSAge', 67))
    expect(gapEntry('p1', 'social-security')).toBeNull()
  })
})
