// @vitest-environment jsdom
import { describe, it, expect, afterEach, vi } from 'vitest'
import React from 'react'
import { act, render, screen, fireEvent, cleanup, within } from '@testing-library/react'
import type { FireInputs, TabProps } from '../../../types/index'
import { DEF, AVERAGE_COUPLE_PRESET } from '../../../state/defaults'
import { deriveAges } from '../../../state/store'
import { selectState } from '../../../state/stateTaxSnapshot'
import { INPUT_GROUPS, getSection, sectionKeys } from '../sections'
import { REVEAL_ALL, sectionBlocks } from './rowBlocks'
import { sectionSummary } from './summary'
import { LedgerInputs } from './LedgerInputs'
import { SectionBand } from './SectionBand'
import { forgetStickyState } from '../../../hooks/useStickyState'
import { useInputsStore } from '../../../state/store'
import { flashInputsField } from '../flashField'
import { fieldHome } from '../sections'
import baseline from '../__fixtures__/advanced-keys-baseline.json'

vi.mock('../../../state/storage', async (orig) => {
  const actual = await orig<typeof import('../../../state/storage')>()
  return { ...actual, storage: { loadActive: vi.fn(), saveActive: vi.fn().mockResolvedValue(undefined) } }
})

afterEach(() => {
  cleanup()
  forgetStickyState()
  localStorage.clear()
})

const noop = () => {}
const SAMPLE: FireInputs = deriveAges({ ...DEF, ...AVERAGE_COUPLE_PRESET, p1Name: 'Morgan', p2Name: 'Casey' })
const SOLO: FireInputs = { ...SAMPLE, p2Enabled: 0 }
const MAXIMAL: FireInputs = {
  ...SAMPLE,
  p1BreakEnabled: 1 as const, p1BreakStartAge: 40,
  p2BreakEnabled: 1 as const, p2BreakStartAge: 40,
  homeEnabled: 1, acaMagiAuto: 0 as const,
  sepp72tEnabled: 1,
  p1BridgeEnabled: 1, p2BridgeEnabled: 1, p1BridgeIncome: 1, p2BridgeIncome: 1,
  ssCutEnabled: 1, ssCutYear: 2034,
  rothMode: 'fill' as const, rothConvertFillTarget: 100_000, p1RothConvertOn: 1 as const, p2RothConvertOn: 1 as const,
  p2Enabled: 1,
  stateTaxSelection: null,
}
// A home is entered either as a purchase or as it stands today, so no one plan shows every field of the Home card.
const OWNED_HOME: FireInputs = { ...MAXIMAL, homeOwnedNow: 1, homeValueToday: 420000, homeBalanceOwed: 390000 }
const maximalPlans = (sectionId: string): FireInputs[] => (sectionId === 'home' ? [MAXIMAL, OWNED_HOME] : [MAXIMAL])

function props(overrides: Partial<TabProps> = {}): TabProps {
  return {
    inputs: SAMPLE,
    update: noop as TabProps['update'],
    onNav: noop,
    reset: noop,
    onLaunchWizard: noop,
    loadPreset: noop,
    ...overrides,
  }
}

function collectKeys(inputs: FireInputs, sectionId: string): Set<string> {
  const keys = new Set<string>()
  // Picking a state also sets acaStateExpanded, and the partner switch the household size and benchmark premium. All are ACA
  // inputs, so they are not among those sections' own keys.
  const alsoSet: Partial<Record<string, string[]>> = { filing: ['acaStateExpanded'], people: ['acaHouseholdSize', 'benchmarkPremium'] }
  const update = ((key: keyof FireInputs) => { if (!alsoSet[sectionId]?.includes(key)) keys.add(String(key)) }) as TabProps['update']
  const section = getSection(sectionId)!
  const { container, unmount } = render(
    <SectionBand section={section} inputs={inputs} update={update} onNav={noop} reveal={REVEAL_ALL} onShowMore={noop} open onToggle={noop} />,
  )
  container.querySelectorAll('input').forEach(input => {
    fireEvent.focus(input)
    fireEvent.change(input, { target: { value: `${input.value}1` } })
    fireEvent.blur(input)
  })
  container.querySelectorAll('select').forEach(select => {
    const other = Array.from(select.options).find(o => o.value !== select.value)
    fireEvent.change(select, { target: { value: other?.value ?? select.value } })
  })
  container.querySelectorAll('[role="switch"]').forEach(el => fireEvent.click(el))
  container.querySelectorAll('button').forEach(button => {
    if (/^\+?\s*Add/.test(button.textContent?.trim() ?? '')) fireEvent.click(button)
  })
  unmount()
  return keys
}

const ALL_SECTIONS = INPUT_GROUPS.flatMap(g => g.sections)

// Shown as text: a release sets them, and nothing on the tab edits them.
const READ_ONLY = new Set<string>(sectionKeys(getSection('irs-limits')!, true))

describe('Ledger parity', () => {
  it.each(ALL_SECTIONS.filter(s => s.id !== 'irs-limits').map(s => [s.id] as const))('%s edits exactly its declared keys', id => {
    const keys = new Set(maximalPlans(id).flatMap(plan => [...collectKeys(plan, id)]))
    expect([...keys].sort()).toEqual([...new Set(sectionKeys(getSection(id)!, true))].sort())
  })

  it('the baseline keys are a subset of what the sections render', () => {
    const union = new Set<string>()
    for (const s of ALL_SECTIONS) collectKeys(MAXIMAL, s.id).forEach(k => union.add(k))
    expect(baseline.keys.filter(k => !union.has(k) && !READ_ONLY.has(k))).toEqual([])
  })
})

describe('IRS limits', () => {
  const card = (inputs: FireInputs, update: TabProps['update'] = noop as TabProps['update']) =>
    render(<SectionBand section={getSection('irs-limits')!} inputs={inputs} update={update} onNav={noop} reveal={REVEAL_ALL} onShowMore={noop} open onToggle={noop} />)

  it('shows every limit as text, with nothing to edit', () => {
    const { container } = card(SAMPLE)
    expect(container.querySelectorAll('.legal-figure')).toHaveLength(READ_ONLY.size)
    expect(container.querySelectorAll('input, select')).toHaveLength(0)
    expect(screen.queryByText('Use the legal figure')).toBeNull()
  })

  it('keeps a value changed in an earlier version until the user drops it', () => {
    const update = vi.fn()
    const { container } = card({ ...SAMPLE, irsIraLimit: 1234 }, update as unknown as TabProps['update'])
    expect(container.textContent).toContain('$1,234')
    fireEvent.click(screen.getByText('Use the legal figure'))
    expect(update.mock.calls).toEqual([['irsIraLimit', DEF.irsIraLimit]])
  })
})

describe('what a new plan is asked', () => {
  const blank = deriveAges({ ...DEF })
  it('leaves out the brokerage gain until it is changed from its default', () => {
    const keys = (inputs: FireInputs) => sectionBlocks(getSection('balances')!, inputs, { touched: new Set(), expanded: false }).household.map(e => e.key)
    expect(keys(blank)).not.toContain('taxableGainFraction')
    expect(keys({ ...blank, taxableGainFraction: 0.3 })).toContain('taxableGainFraction')
  })

  it('reads "Not used" for self-employment until there are earnings', () => {
    const { unmount } = render(<LedgerInputs {...props({ inputs: blank })} />)
    fireEvent.click(screen.getByRole('tab', { name: /Income/ }))
    expect(document.getElementById('inputs-self-employment')!.textContent).toBe('Self-employmentNot used')
    unmount()
    render(<LedgerInputs {...props({ inputs: { ...blank, p1NetSEEarnings: 9000 } })} />)
    expect(document.getElementById('inputs-self-employment')!.textContent).toContain('$9,000')
  })
})

/** Household keys about one person. The 72(t) series is Morgan's in these plans, so Casey's switch is the one that would move it. */
const OWN_COLUMN: Record<string, string> = {
  acaQuoteP1: 'p1', acaQuoteP2: 'p2',
  sepp72tEnabled: 'p1', sepp72tPerson: 'p2', sepp72tSourceKind: 'p1', sepp72tStartAge: 'p1', sepp72tAnnualAmount: 'p1', sepp72tAccountBalance: 'p1', sepp72tAFR: 'p1',
}

const LIST_KEYS = new Set(['pensions', 'spendPhases', 'lifeExpenses', 'windfalls', 'longTermCareEvents', 'RsuGrants', 'RothConversions', 'InheritedIraEntries', 'NqdcDeferrals'])

it('shows both benchmark quotes as yearly amounts', () => {
  const { container } = render(<SectionBand section={getSection('aca')!} inputs={{ ...MAXIMAL, acaQuoteP1: 9600, acaQuoteP2: 8400 }} update={noop as TabProps['update']} onNav={noop} reveal={REVEAL_ALL} onShowMore={noop} open onToggle={noop} />)
  for (const key of ['acaQuoteP1', 'acaQuoteP2']) expect(container.querySelector(`[data-field="${key}"]`)!.textContent).toContain('/yr')
})

describe('one column for each person', () => {
  const columnsOf = (container: HTMLElement, key: string) =>
    [...container.querySelectorAll<HTMLElement>(`[data-field="${key}"]`)].map(el => el.dataset.column)

  it.each(ALL_SECTIONS.map(s => [s.id] as const))('%s keeps every input in its owner’s column', id => {
    const section = getSection(id)!
    const wrong: string[] = []
    for (const plan of maximalPlans(id)) {
      const { container, unmount } = render(<SectionBand section={section} inputs={plan} update={noop as TabProps['update']} onNav={noop} reveal={REVEAL_ALL} onShowMore={noop} open onToggle={noop} />)
      const expectIn = (key: string, column: string) => {
        const at = columnsOf(container, key)
        if (!READ_ONLY.has(key) && (at.length !== 1 || at[0] !== column)) wrong.push(`${key}: ${at.join() || 'not shown'}, not ${column}`)
      }
      const blocks = sectionBlocks(section, plan, REVEAL_ALL)
      for (const e of blocks.household) if (!LIST_KEYS.has(e.key)) expectIn(e.key, OWN_COLUMN[e.key] ?? 'all')
      for (const { entry, persons } of blocks.personRows) if (!LIST_KEYS.has(entry.key)) for (const p of persons) expectIn(`${p}${entry.key}`, p)
      for (const e of blocks.vehicles) for (const v of ['v1', 'v2']) expectIn(`${v}${e.key}`, 'all')

      const labels = [...container.querySelectorAll('.lg-row:not(.lg-row-sub) > .lg-label')].map(l => l.textContent)
      expect(labels.filter((l, i) => labels.indexOf(l) !== i), 'labels written twice').toEqual([])
      for (const row of container.querySelectorAll('.lg-row')) expect([['all'], ['p1', 'p2']]).toContainEqual([...row.querySelectorAll<HTMLElement>('[data-column]')].map(c => c.dataset.column))
      unmount()
    }
    expect(wrong).toEqual([])
  })

  it('puts a dash in the column of a person a row does not apply to', () => {
    const { container } = render(<SectionBand section={getSection('roth-strategy')!} inputs={{ ...SAMPLE, p1RothConvertOn: 1, p2RothConvertOn: 0 }} update={noop as TabProps['update']} onNav={noop} reveal={REVEAL_ALL} onShowMore={noop} open onToggle={noop} />)
    const row = container.querySelector('[data-field="p1RothConvertEndAge"]')!.closest('.lg-row')!
    expect(row.querySelector('[data-column="p2"]')!.textContent).toBe('—')
    expect(row.querySelector('[data-column="p2"] input')).toBeNull()
  })

  it('has one column on a solo plan, for household and personal values alike', () => {
    const { container } = render(<SectionBand section={getSection('people')!} inputs={SOLO} update={noop as TabProps['update']} onNav={noop} reveal={REVEAL_ALL} onShowMore={noop} open onToggle={noop} />)
    for (const row of container.querySelectorAll('.lg-row')) expect(row.querySelectorAll('[data-column]')).toHaveLength(1)
    expect(container.querySelector('.lg-cell-all')).toBeNull()
  })
})

const NONE = { touched: new Set<string>(), expanded: false }

describe('sectionBlocks', () => {
  it('splits Household, Each person and vehicles, and drops the second person on a solo plan', () => {
    const social = sectionBlocks(getSection('social-security')!, SAMPLE, REVEAL_ALL)
    expect(social.household.map(e => e.key)).toEqual(['ssCutEnabled'])
    expect(social.personRows.map(r => r.entry.key)).toEqual(['SS', 'SSAge'])
    expect(social.personRows[0].persons).toEqual(['p1', 'p2'])
    expect(sectionBlocks(getSection('social-security')!, SOLO, REVEAL_ALL).personRows[0].persons).toEqual(['p1'])
    expect(sectionBlocks(getSection('vehicles')!, SAMPLE, REVEAL_ALL).vehicles.length).toBeGreaterThan(0)
  })

  it('tucks advanced entries behind "Show more" until they hold a value, are touched or are shown', () => {
    const blank = deriveAges({ ...DEF })
    const keys = (inputs: FireInputs, reveal = NONE) => sectionBlocks(getSection('wages')!, inputs, reveal).personRows.map(r => r.entry.key)
    expect(keys(blank)).not.toContain('SalaryCap')
    expect(sectionBlocks(getSection('wages')!, blank, NONE).hiddenCount).toBe(1)
    expect(keys({ ...blank, p1SalaryCap: 100_000 })).toContain('SalaryCap')
    expect(keys(blank, { touched: new Set(['p1SalaryCap']), expanded: false })).toContain('SalaryCap')
    expect(keys(blank, { touched: new Set(), expanded: true })).toEqual(expect.arrayContaining(['SalaryCap']))
  })
})

describe('sectionSummary', () => {
  const cells = (id: string, inputs: FireInputs) => sectionSummary(getSection(id)!, inputs).cells

  it('has a main figure for every section', () => {
    for (const plan of [SAMPLE, SOLO, MAXIMAL, OWNED_HOME, deriveAges({ ...DEF })]) {
      for (const s of ALL_SECTIONS) for (const c of cells(s.id, plan)) expect(c.text, s.id).toMatch(/^(?!.*(undefined|NaN|object)).+$/)
    }
  })

  it('puts each person’s figure in their own column, and a dash where there is none', () => {
    expect(sectionSummary(getSection('wages')!, { ...SAMPLE, p1Salary: 75_000, p2Salary: 0 }))
      .toEqual({ label: 'Salary', cells: [{ at: 'p1', text: '$75,000' }, { at: 'p2', text: '—' }] })
    expect(cells('wages', { ...SOLO, p1Salary: 75_000 })).toEqual([{ at: 'p1', text: '$75,000' }])
  })

  it('counts a list entry for the person it is about', () => {
    const pension = { label: '', person: 'p2' as const, monthlyAmount: 1, startAge: 65, colaPct: 0, survivorContinuationPct: 0 }
    expect(cells('pensions', { ...SAMPLE, pensions: [pension, pension] }).map(c => c.text)).toEqual(['—', '2'])
  })

  it('adds the accounts up', () => {
    const none = Object.fromEntries(sectionKeys(getSection('balances')!, true).filter(k => k.startsWith('p')).map(k => [k, 0])) as Partial<FireInputs>
    expect(cells('balances', { ...SAMPLE, ...none, p1CashBalance: 100, p1RothIraBalance: 20, p2TaxableBalance: 7 }).map(c => c.text)).toEqual(['$120', '$7'])
  })

  it('is empty only for an advanced section nobody has used', () => {
    const blank = deriveAges({ ...DEF })
    expect(cells('self-employment', blank)).toEqual([])
    expect(cells('timing', blank).length).toBeGreaterThan(0)
    expect(cells('self-employed-plans', { ...blank, p1SimpleFirstContribYear: 2020 }).length).toBeGreaterThan(0)
  })

  it('names the state or the flat rate', () => {
    const filing = (o: Partial<FireInputs>) => cells('filing', { ...SAMPLE, ...o })[0].text
    expect(filing({ stateTaxSelection: selectState(null, 'NC') })).toBe('Married filing jointly, North Carolina')
    expect(filing({ stateTaxSelection: 'custom', stateTaxRate: 0.05 })).toContain('Custom flat rate 5.0%')
    expect(filing({ stateTaxSelection: null })).toContain('no state picked')
  })
})

describe('LedgerInputs', () => {
  it('renders every group tab and the first section open', () => {
    render(<LedgerInputs {...props()} />)
    const tabs = screen.getAllByRole('tab').map(t => t.textContent)
    expect(tabs).toHaveLength(INPUT_GROUPS.length)
    expect(document.getElementById('inputs-people-body')).not.toBeNull()
    expect(document.getElementById('inputs-filing-body')).toBeNull()
  })

  it.each(INPUT_GROUPS.map(g => [g.id, g.label] as const))('group %s opens with its sections', (_id, label) => {
    render(<LedgerInputs {...props({ inputs: MAXIMAL })} />)
    fireEvent.click(screen.getByRole('tab', { name: new RegExp(label.replace(/[()&]/g, '.')) }))
    expect(screen.getByRole('heading', { name: label })).toBeTruthy()
    const group = INPUT_GROUPS.find(g => g.id === _id)!
    for (const s of group.sections.filter(s => !s.host)) expect(document.getElementById(`inputs-${s.id}`), s.id).not.toBeNull()
  })

  it('opens and closes a section, showing its main figure only while closed', () => {
    const inputs = { ...SAMPLE, p1Salary: 75_000, p2Salary: 55_000 }
    render(<LedgerInputs {...props({ inputs })} />)
    fireEvent.click(screen.getByRole('tab', { name: /Income/ }))
    const wages = document.getElementById('inputs-wages')!
    const toggle = within(wages).getByRole('button', { name: 'Wages' })
    expect(toggle.getAttribute('aria-expanded')).toBe('true')
    expect(wages.querySelector('.lg-band-figure')).toBeNull()
    fireEvent.click(toggle)
    expect(toggle.getAttribute('aria-expanded')).toBe('false')
    expect([...wages.querySelectorAll('.lg-band-figure')].map(f => f.textContent)).toEqual(['Morgan: $75,000', 'Casey: $55,000'])
    fireEvent.click(toggle)
    expect(toggle.getAttribute('aria-expanded')).toBe('true')
  })

  it('names the people once, over the whole group', () => {
    render(<LedgerInputs {...props()} />)
    fireEvent.click(screen.getByText('Expand all'))
    expect([...document.querySelectorAll('.lg-name')].map(n => n.textContent)).toEqual(['Morgan', 'Casey'])
  })

  it('Collapse all closes every section, and Next moves to the following group', () => {
    render(<LedgerInputs {...props()} />)
    fireEvent.click(screen.getByText('Expand all'))
    expect(document.querySelectorAll('.lg-band-body')).toHaveLength(2)
    fireEvent.click(screen.getByText('Collapse all'))
    expect(document.querySelectorAll('.lg-band-body')).toHaveLength(0)
    fireEvent.click(screen.getByText(/^Next:/))
    expect(screen.getByRole('heading', { name: 'Income' })).toBeTruthy()
  })

  it('hides the second person column on a solo plan', () => {
    render(<LedgerInputs {...props({ inputs: SOLO })} />)
    expect(document.querySelectorAll('.lg-name')).toHaveLength(1)
  })

  it('opens the target section of a deep link', () => {
    render(<LedgerInputs {...props({ inputsTarget: { sectionId: 'healthcare' } })} />)
    expect(document.getElementById('inputs-healthcare-body')).not.toBeNull()
  })

  it('edits a person cell through update', () => {
    const update = vi.fn()
    render(<LedgerInputs {...props({ update: update as TabProps['update'] })} />)
    fireEvent.click(screen.getByRole('tab', { name: /Income/ }))
    const cell = screen.getByLabelText('Salary, Casey')
    fireEvent.focus(cell)
    fireEvent.change(cell, { target: { value: '90000' } })
    fireEvent.blur(cell)
    expect(update).toHaveBeenCalledWith('p2Salary', 90_000)
  })
})

describe('shown when set', () => {
  it('starts an unused advanced section closed, reading "Not used", even first in its group', () => {
    render(<LedgerInputs {...props({ inputs: deriveAges({ ...DEF }) })} />)
    fireEvent.click(screen.getByRole('tab', { name: /Strategies/ }))
    const band = document.getElementById('inputs-roth-strategy')!
    expect(band.textContent).toContain('Not used')
    fireEvent.click(within(band).getByRole('button', { name: 'Roth conversions' }))
    expect(document.getElementById('inputs-roth-strategy-body')).not.toBeNull()
    expect(band.textContent).not.toContain('Not used')
  })

  it('Expand all opens the unused sections too, and Collapse all closes them', () => {
    render(<LedgerInputs {...props({ inputs: deriveAges({ ...DEF }) })} />)
    fireEvent.click(screen.getByRole('tab', { name: /Strategies/ }))
    fireEvent.click(screen.getByText('Expand all'))
    expect(document.querySelectorAll('.lg-band-body')).toHaveLength(document.querySelectorAll('.lg-section').length)
    fireEvent.click(screen.getByText('Collapse all'))
    expect(document.querySelectorAll('.lg-band-body')).toHaveLength(0)
  })

  it('"Show N more fields" reveals the advanced entries of a simple section', () => {
    render(<LedgerInputs {...props({ inputs: deriveAges({ ...DEF }) })} />)
    fireEvent.click(screen.getByRole('tab', { name: /Income/ }))
    expect(screen.queryByLabelText('Salary cap, Morgan')).toBeNull()
    fireEvent.click(screen.getByText(/^Show 1 more field/))
    expect(screen.getAllByLabelText(/^Salary cap/).length).toBeGreaterThan(0)
  })

  it('a deep link to an advanced section opens it, and to an advanced entry reveals it', () => {
    const blank = deriveAges({ ...DEF })
    const { unmount } = render(<LedgerInputs {...props({ inputs: blank, inputsTarget: { sectionId: 'sepp' } })} />)
    expect(document.getElementById('inputs-sepp-body')).not.toBeNull()
    unmount()
    render(<LedgerInputs {...props({ inputs: blank, inputsTarget: { sectionId: 'rsu-grants' } })} />)
    expect(document.getElementById('inputs-rsu-grants-body')!.textContent).toContain('RSU')
  })
})

describe('coming back to Inputs', () => {
  const groupTab = (name: RegExp) => screen.getByRole('tab', { name })
  const body = (id: string) => document.getElementById(`inputs-${id}-body`)

  it('reopens the group, the cards and the extra fields it was left with', () => {
    const { unmount } = render(<LedgerInputs {...props({ inputs: deriveAges({ ...DEF }) })} />)
    fireEvent.click(groupTab(/Income/))
    fireEvent.click(screen.getByText(/^Show 1 more field/))
    fireEvent.click(screen.getByRole('button', { name: /^Pensions/ }))
    unmount()
    render(<LedgerInputs {...props({ inputs: deriveAges({ ...DEF }) })} />)
    expect(groupTab(/Income/).getAttribute('aria-selected')).toBe('true')
    expect(body('pensions')).not.toBeNull()
    expect(screen.getAllByLabelText(/^Salary cap/).length).toBeGreaterThan(0)
  })

  it('keeps only the group across a restart, and for another plan', () => {
    const { unmount } = render(<LedgerInputs {...props()} />)
    fireEvent.click(groupTab(/Income/))
    fireEvent.click(screen.getByRole('button', { name: /^Pensions/ }))
    unmount()
    act(() => useInputsStore.getState().replaceAll(SOLO, 'Plan imported'))
    const second = render(<LedgerInputs {...props({ inputs: SOLO })} />)
    expect(groupTab(/Income/).getAttribute('aria-selected')).toBe('true')
    expect(body('pensions')).toBeNull()
    second.unmount()
    forgetStickyState()
    render(<LedgerInputs {...props()} />)
    expect(groupTab(/Income/).getAttribute('aria-selected')).toBe('true')
  })

  it('a link still opens its own section over what was remembered', () => {
    const { unmount } = render(<LedgerInputs {...props()} />)
    fireEvent.click(screen.getByRole('button', { name: /^People/ }))
    expect(body('people')).toBeNull()
    fireEvent.click(groupTab(/Income/))
    unmount()
    render(<LedgerInputs {...props({ inputsTarget: { sectionId: 'people' } })} />)
    expect(body('people')).not.toBeNull()
  })
})

describe('the group list by keyboard', () => {
  it('moves with Up, Down, Home and End, wraps, and has one Tab stop', () => {
    render(<LedgerInputs {...props()} />)
    const list = screen.getByRole('tablist')
    const tabs = within(list).getAllByRole('tab')
    const press = (key: string) => fireEvent.keyDown(document.activeElement!, { key })
    const at = () => tabs.findIndex(t => t.getAttribute('aria-selected') === 'true')
    tabs[0].focus()
    press('ArrowDown')
    expect(at()).toBe(1)
    expect(document.activeElement).toBe(tabs[1])
    press('End')
    expect(at()).toBe(tabs.length - 1)
    press('ArrowDown')
    expect(at()).toBe(0)
    press('ArrowUp')
    expect(at()).toBe(tabs.length - 1)
    press('Home')
    expect(at()).toBe(0)
    expect(tabs.map(t => t.tabIndex)).toEqual([0, ...tabs.slice(1).map(() => -1)])
    expect(screen.getByRole('tabpanel', { name: /Household/ })).toBeTruthy()
  })
})

describe('flashInputsField', () => {
  it('finds a control inside the right section for every input the Inputs tab edits', () => {
    const missed: string[] = []
    for (const g of INPUT_GROUPS) {
      for (const s of g.sections) {
        const found = new Set<string>()
        for (const plan of maximalPlans(s.id)) {
          render(<SectionBand section={s} inputs={plan} update={noop as TabProps['update']} onNav={noop} reveal={REVEAL_ALL} onShowMore={noop} open onToggle={noop} />)
          for (const key of sectionKeys(s, true)) {
            ;(document.activeElement as HTMLElement | null)?.blur()
            flashInputsField(key)
            const el = document.activeElement
            if (el && el !== document.body && !el.classList.contains('lg-band-toggle')) found.add(key)
          }
          cleanup()
        }
        missed.push(...sectionKeys(s, true).filter(key => fieldHome(key)!.sectionId === s.id && !found.has(key) && !READ_ONLY.has(key)))
      }
    }
    expect(missed).toEqual([])
  })

  it('focuses the named person’s own cell, and flashes its row', () => {
    render(<LedgerInputs {...props({ inputsTarget: { sectionId: 'timing' } })} />)
    expect(flashInputsField('p2RetireAge')).toBe(true)
    expect(document.activeElement!.getAttribute('aria-label')).toMatch(/, Casey$/)
    expect(document.activeElement!.closest('.pal-flash')).not.toBeNull()
  })

  it('falls back to the card when the plan does not show the field, and reports a missing section', () => {
    render(<LedgerInputs {...props({ inputs: { ...SAMPLE, p1BridgeEnabled: 0 }, inputsTarget: { sectionId: 'bridge' } })} />)
    expect(flashInputsField('p1BridgeIncome')).toBe(true)
    expect(document.activeElement!.classList.contains('lg-band-toggle')).toBe(true)
    expect(flashInputsField('annualSpend')).toBe(false)
  })
})

describe('what the old Inputs tab showed, still shown', () => {
  it('offers "No Social Security benefit?" to a person with no benefit', () => {
    render(<LedgerInputs {...props({ inputs: { ...SAMPLE, p1SS: 0 } })} />)
    fireEvent.click(screen.getByRole('tab', { name: /Income/ }))
    fireEvent.click(screen.getByText('Expand all'))
    expect(screen.getByRole('switch', { name: 'No Social Security benefit?, Morgan' })).toBeTruthy()
  })

  it('shows the Roth phase-out note on the IRA row of a high earner', () => {
    render(<LedgerInputs {...props({ inputs: { ...SAMPLE, p1Salary: 400_000, p1RothContrib: 7_000 } })} />)
    fireEvent.click(screen.getByRole('tab', { name: /Saving/ }))
    fireEvent.click(screen.getByText('Expand all'))
    expect(document.getElementById('inputs-iras-body')!.textContent).toMatch(/phase-out/)
  })

  it('shows the starting-from-scratch banner on an empty plan and loads the sample', () => {
    const loadPreset = vi.fn()
    render(<LedgerInputs {...props({ inputs: deriveAges({ ...DEF }), loadPreset })} />)
    fireEvent.click(screen.getByText('Load sample scenario'))
    expect(loadPreset).toHaveBeenCalledWith(AVERAGE_COUPLE_PRESET)
  })

  it('every baseline key is a real input', () => {
    const real = new Set(Object.keys(DEF))
    expect(baseline.keys.filter(k => !real.has(k))).toEqual([])
  })
})
