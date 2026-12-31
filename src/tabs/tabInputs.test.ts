import { describe, expect, it } from 'vitest'
import { BASE } from '../calc/__fixtures__/baseInputs'
import { describeKey } from '../trace/labels'
import { MANIFEST } from '../tabsManifest'
import type { FireInputs } from '../types/index'
import { INPUT_GROUPS, PERSON_PREFIXES, personKey } from './inputs/sections'
import { TAB_INPUTS, type TabInputField } from './tabInputs'

const ROUTES = Object.keys(TAB_INPUTS)
const withPartner: FireInputs = { ...BASE, p2Enabled: 1, p1Name: 'Ada', p2Name: 'Ben' }
const solo: FireInputs = { ...BASE, p2Enabled: 0, p1Name: 'Ada' }

const fieldsOf = (route: string, I: FireInputs): TabInputField[] =>
  TAB_INPUTS[route](I).filter((r): r is TabInputField => r.kind === 'field')

describe('TAB_INPUTS', () => {
  it('only names routes that exist in the tab manifest', () => {
    const routes = new Set(MANIFEST.map(t => t.route))
    expect(ROUTES.filter(r => !routes.has(r))).toEqual([])
  })

  it('lists at least one row on every tab, with or without a partner', () => {
    for (const r of ROUTES) {
      expect(TAB_INPUTS[r](solo).length, r).toBeGreaterThan(0)
      expect(TAB_INPUTS[r](withPartner).length, r).toBeGreaterThan(0)
    }
  })

  it('points every field at a real input that has a home on the Inputs tab', () => {
    const seen = new Set<string>()
    for (const r of ROUTES) for (const f of fieldsOf(r, withPartner)) seen.add(f.key)
    const missing = [...seen].filter(k => !(k in withPartner))
    expect(missing).toEqual([])
    const homeless = ROUTES.flatMap(r => fieldsOf(r, withPartner))
      .filter(f => describeKey(withPartner, f.editKey ?? f.key) === null)
      .map(f => f.key)
    expect(new Set(homeless)).toEqual(new Set(['effectiveTaxRate']))
  })

  it('opens the birth year for an age, which is computed from it', () => {
    const ages = fieldsOf('dashboard', withPartner).filter(f => f.key.endsWith('Age') && !f.key.includes('Retire'))
    expect(ages.map(f => f.editKey)).toEqual(['p1BirthYear', 'p2BirthYear'])
  })

  it('repeats no input within one tab', () => {
    for (const r of ROUTES) {
      const keys = fieldsOf(r, withPartner).map(f => f.key)
      expect(new Set(keys).size, r).toBe(keys.length)
    }
  })

  it('adds Person 2 rows only when the plan has a partner', () => {
    const p2 = (I: FireInputs, r: string): string[] => fieldsOf(r, I).map(f => f.key).filter(k => k.startsWith('p2'))
    for (const r of ['dashboard', 'coast', 'cashflow', 'networth', 'ssoptimizer']) {
      expect(p2(solo, r), r).toEqual([])
      expect(p2(withPartner, r).length, r).toBeGreaterThan(0)
    }
  })

  it('lists what Cash Flow runs on once someone has retired', () => {
    const keys = (I: FireInputs): string[] => fieldsOf('cashflow', I).map(f => f.key)
    expect(keys({ ...withPartner, p1Age: 66, p1RetireAge: 61 })).toEqual(expect.arrayContaining(['p2Salary', 'annualSpend', 'p1SS', 'p1MedicareCost']))
    expect(keys({ ...withPartner, p1Age: 40, p1RetireAge: 61, p2Age: 40, p2RetireAge: 61 })).toEqual(expect.arrayContaining(['currentAnnualSpend']))
  })

  it('lists the loan payments Cash Flow counts, only for loans still owed', () => {
    const payments = (I: FireInputs): string[] => fieldsOf('cashflow', I).map(f => f.key).filter(k => k.endsWith('MonthlyPayment'))
    const working: FireInputs = { ...withPartner, p1Age: 40, p1RetireAge: 61, p2Age: 40, p2RetireAge: 61, p1DebtBalance: 0, p2DebtBalance: 0, v1LoanBalance: 0, v2LoanBalance: 0 }
    expect(payments(working)).toEqual([])
    expect(payments({ ...working, p2DebtBalance: 5000, v1LoanBalance: 9000 })).toEqual(['p2DebtMonthlyPayment', 'v1MonthlyPayment'])
  })

  it('says when spending phases replace the retirement spend, and opens them', () => {
    const phased: FireInputs = { ...solo, spendPhases: [{ label: 'Early', amount: 50000, startAge: 60, endAge: 75 }, { label: 'Unfinished', amount: 0, startAge: 0, endAge: 0 }] }
    const flat: FireInputs = { ...solo, spendPhases: [] }
    const withSpend = ROUTES.filter(r => fieldsOf(r, flat).some(f => f.key === 'annualSpend'))
    expect(withSpend).toContain('dashboard')
    for (const r of withSpend) {
      const phaseRows = (I: FireInputs) => TAB_INPUTS[r](I).filter(x => x.editKey === 'spendPhases')
      expect(phaseRows(flat), r).toEqual([])
      expect(fieldsOf(r, flat).find(f => f.key === 'annualSpend')!.tip, r).toBeUndefined()
      expect(phaseRows(phased), r).toEqual([expect.objectContaining({ kind: 'stat', value: '1' })])
      expect(fieldsOf(r, phased).find(f => f.key === 'annualSpend')!.tip, r).toContain('a spending phase replaces this')
    }
  })

  it('names people from the plan, falling back to Person 1 / Person 2', () => {
    const labels = (I: FireInputs): string[] => fieldsOf('dashboard', I).map(f => f.label)
    expect(labels(withPartner)).toContain('Ada age')
    expect(labels(withPartner)).toContain('Ben age')
    expect(labels({ ...withPartner, p2Name: '' })).toContain('Person 2 age')
  })

  it('lists each person\'s conversion switch, and their window and amount only while it is on', () => {
    const I: FireInputs = { ...withPartner, rothMode: 'fixed', p1RothConvertOn: 1, p2RothConvertOn: 0 }
    for (const route of ['roth', 'aca']) {
      const rows = (over: Partial<FireInputs> = {}) => fieldsOf(route, { ...I, ...over }).filter(f => f.key.includes('RothConvert'))
      expect(rows().map(f => f.key), route).toEqual(['p1RothConvertOn', 'p1RothConvertStartAge', 'p1RothConvertEndAge', 'p1RothConvertAmt', 'p2RothConvertOn'])
      expect(rows().filter(f => f.bool).map(f => f.key), route).toEqual(['p1RothConvertOn', 'p2RothConvertOn'])
      expect(rows({ rothMode: 'fill' }).map(f => f.key), route).toEqual(['p1RothConvertOn', 'p1RothConvertStartAge', 'p1RothConvertEndAge', 'p2RothConvertOn'])
    }
  })

  it('shows no field whose switch is off, as on the Inputs tab', () => {
    const shown = new Map<string, (I: FireInputs) => boolean>()
    for (const s of INPUT_GROUPS.flatMap(g => g.sections)) {
      for (const e of s.household) if (e.visible) shown.set(e.key, e.visible)
      for (const p of PERSON_PREFIXES) for (const e of s.person) if (e.visible) shown.set(personKey(p, e.key), I => e.visible!(I, p))
    }
    // The 72(t) calculator on Early Withdrawal prices its methods with this rate whether or not the SEPP is on.
    const readWhenOff = new Set(['sepp72tAFR'])
    const off: FireInputs = { ...withPartner, homeEnabled: 0, homeOwnedNow: 0, rothMode: 'fixed', p1RothConvertOn: 0, p2RothConvertOn: 0, p1LifeInsEnabled: 0, p2LifeInsEnabled: 0, p1BreakEnabled: 0, p2BreakEnabled: 0, sepp72tEnabled: 0 }
    const on: FireInputs = { ...off, homeEnabled: 1, rothMode: 'fill', p1RothConvertOn: 1, p2RothConvertOn: 1, p1LifeInsEnabled: 1, p2LifeInsEnabled: 1, p1BreakEnabled: 1, p2BreakEnabled: 1, sepp72tEnabled: 1 }
    for (const I of [off, on, { ...on, homeOwnedNow: 1 as const }]) {
      const hidden = ROUTES.flatMap(r => fieldsOf(r, I).filter(f => shown.get(f.key)?.(I) === false && !readWhenOff.has(f.key)).map(f => `${r}: ${f.key}`))
      expect(hidden).toEqual([])
    }
    const keys = (r: string, I: FireInputs): string[] => fieldsOf(r, I).map(f => f.key)
    for (const [r, sw, under] of [['survivor', 'p2LifeInsEnabled', 'p2LifeInsuranceBenefit'], ['rsu', 'p1BreakEnabled', 'p1BreakEndAge'], ['realestate', 'homeEnabled', 'homePropertyTaxPct'], ['earlywithdrawal', 'sepp72tEnabled', 'sepp72tAnnualAmount']]) {
      expect(keys(r, off), r).toContain(sw)
      expect(keys(r, off), r).not.toContain(under)
      expect(keys(r, on), r).toEqual(expect.arrayContaining([sw, under]))
    }
  })

  it('offers the fill target and IRMAA cap on the Roth tab only when conversions fill to a target, and pre-tax first on the tax tab', () => {
    const keys = (route: string, I: FireInputs): string[] => fieldsOf(route, I).map(f => f.key)
    expect(keys('roth', { ...withPartner, rothMode: 'fixed' }).filter(k => k.startsWith('roth'))).toEqual([])
    expect(keys('roth', { ...withPartner, rothMode: 'fill' as const })).toEqual(expect.arrayContaining(['rothConvertFillTarget', 'rothConvertIrmaaCap']))
    expect(keys('tax', withPartner)).toContain('retirementPretaxFirst')
    expect(fieldsOf('tax', withPartner).find(f => f.key === 'retirementPretaxFirst')).toMatchObject({ bool: true })
  })

  it('lists the inputs each tab displays or computes from, not only its headline ones', () => {
    const keys = (route: string): string[] => fieldsOf(route, withPartner).map(f => f.key)
    expect(keys('fire')).toEqual(expect.arrayContaining(['returnRetire', 'p1SS', 'p1SSAge', 'p1HCCost', 'p1MedicareCost']))
    expect(keys('contrib')).toEqual(expect.arrayContaining(['p1Salary', 'p2Salary']))
    expect(keys('aca')).toEqual(expect.arrayContaining(['benchmarkPremium', 'acaStateExpanded', 'p1HCCost']))
    expect(keys('tax')).toEqual(expect.arrayContaining(['annualSpend', 'p1HCCost', 'p1MedicareCost']))
    expect(keys('rmd')).toEqual(expect.arrayContaining(['p1457bBalance', 'p2SimpleIraBalance', 'annualSpend']))
    expect(keys('sequence')).toEqual(expect.arrayContaining(['p1LifeExp', 'p2LifeExp']))
    expect(keys('networth')).toEqual(expect.arrayContaining(['p1HsaBalance', 'p1CashBalance', 'homeEnabled']))
  })

  it('lists the purchase terms or the owned figures of a home, never both', () => {
    const keys = (route: string, over: Partial<FireInputs>): string[] => fieldsOf(route, { ...withPartner, homeEnabled: 1, ...over }).map(f => f.key)
    for (const route of ['realestate', 'networth', 'cashflow']) {
      expect(keys(route, {}), route).toContain('homePurchasePrice')
      expect(keys(route, {}), route).not.toContain('homeValueToday')
      expect(keys(route, { homeOwnedNow: 1 }), route).toEqual(expect.arrayContaining(['homeValueToday', 'homeBalanceOwed']))
      expect(keys(route, { homeOwnedNow: 1 }), route).not.toContain('homeDownPct')
    }
  })

  it('summarises the list inputs on Life Events', () => {
    const rows = TAB_INPUTS.lifeevents({ ...withPartner, lifeExpenses: [{ label: 'Wedding', amount: 30000, person: 'p1' as const, age: 55 }] as FireInputs['lifeExpenses'] })
    const stat = rows.find(r => r.kind === 'stat' && r.label === 'Wedding')
    expect(stat).toMatchObject({ value: '$30,000 at Ada age 55' })
  })

  it('points each list entry at its own list and place, so Edit opens that entry', () => {
    const I = { ...withPartner,
      lifeExpenses: [{ label: 'Wedding', amount: 30000, person: 'p1', age: 55 }, { label: 'Roof', amount: 9000, person: 'p1', age: 60 }],
      longTermCareEvents: [{ label: 'Care', person: 'p2', onsetAge: 82, durationYears: 2, monthlyCost: 4000, insuranceMonthlyBenefit: 0 }],
    } as FireInputs
    const stat = (label: string) => TAB_INPUTS.lifeevents(I).find(r => r.kind === 'stat' && r.label === label)
    expect(stat('Roof')).toMatchObject({ editKey: 'lifeExpenses', item: 1 })
    expect(stat('Care')).toMatchObject({ editKey: 'longTermCareEvents', item: 0, value: '$4,000/mo × 2 yr from Ben age 82' })
    expect(stat('One-time windfalls')).toMatchObject({ editKey: 'windfalls' })
    const stats = ROUTES.flatMap(r => TAB_INPUTS[r](I)).filter(r => r.kind === 'stat')
    expect(stats.filter(s => !s.editKey || !(s.editKey in I)).map(s => s.label)).toEqual([])
  })
})
