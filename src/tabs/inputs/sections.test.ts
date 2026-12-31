import { describe, it, expect } from 'vitest'
import { DEF } from '../../state/defaults'
import { lookupFieldDef } from '../inputFields'
import { hasKeyRenderer } from './keyRenderers'
import { INPUT_GROUPS, getSection, getGroupOfSection, inputsPath, sectionKeys, keyHome, inputsTargetFor, resolveSectionTarget, fieldHome } from './sections'
import { personColumn, withPersonNames } from './shared'
import baseline from './__fixtures__/advanced-keys-baseline.json'

const SPEC_TABLE: [string, string, [string, string, 'S' | 'A'][]][] = [
  ['household', 'Household', [
    ['people', 'People', 'S'],
    ['filing', 'Filing status & state', 'S'],
  ]],
  ['income', 'Income', [
    ['wages', 'Wages', 'S'],
    ['rsu-grants', 'RSU grants', 'A'],
    ['self-employment', 'Self-employment', 'A'],
    ['pensions', 'Pensions', 'S'],
    ['social-security', 'Social Security', 'S'],
  ]],
  ['savings', 'Saving', [
    ['workplace', 'Workplace plan', 'S'],
    ['iras', 'IRAs', 'S'],
    ['hsa', 'HSA', 'S'],
    ['self-employed-plans', 'Self-employed plans', 'A'],
  ]],
  ['accounts', 'Balances', [
    ['balances', 'Balances', 'S'],
    ['ira-basis', 'IRA basis & Roth history', 'A'],
    ['inherited', 'Inherited IRAs & deferred comp', 'A'],
    ['ira-exceptions', 'Early-withdrawal exceptions', 'A'],
  ]],
  ['plan', 'Retirement', [
    ['timing', 'Timing', 'S'],
    ['spending', 'Spending', 'S'],
    ['healthcare', 'Healthcare costs', 'S'],
    ['assumptions', 'Assumptions', 'S'],
  ]],
  ['home', 'Home & debts', [
    ['home', 'Home', 'S'],
    ['debts', 'Debts', 'S'],
    ['vehicles', 'Vehicles', 'S'],
  ]],
  ['life', 'Life events', [
    ['life-expenses', 'Life expenses', 'S'],
    ['windfalls', 'Windfalls', 'S'],
    ['long-term-care', 'Long-term care', 'S'],
    ['career-break', 'Career break', 'S'],
    ['life-insurance', 'Life insurance', 'S'],
  ]],
  ['advanced', 'Strategies', [
    ['roth-strategy', 'Roth conversions', 'A'],
    ['gain-harvest', 'Gain harvesting', 'A'],
    ['spend-rule', 'Spending rule', 'A'],
    ['bridge', 'Bridge income', 'A'],
    ['sepp', '72(t) SEPP', 'A'],
    ['aca', 'ACA inputs', 'A'],
    ['survivor', 'Survivor planning', 'A'],
    ['irs-limits', 'IRS limits', 'A'],
  ]],
]

const allSections = INPUT_GROUPS.flatMap(g => g.sections)

describe('Inputs section manifest', () => {
  it('matches the group/section/tier table in order', () => {
    const actual = INPUT_GROUPS.map(g => [g.id, g.label, g.sections.map(s => [s.id, s.label, s.tier])])
    expect(actual).toEqual(SPEC_TABLE)
  })

  it('looks sections and their groups up by id', () => {
    for (const g of INPUT_GROUPS) {
      for (const s of g.sections) {
        expect(getSection(s.id)).toBe(s)
        expect(getGroupOfSection(s.id)).toBe(g)
      }
    }
    expect(getSection('nope')).toBeUndefined()
  })

  it('expands every entry to a DEF key', () => {
    for (const s of allSections) {
      for (const key of sectionKeys(s, true)) expect(Object.keys(DEF), `${s.id}: ${key}`).toContain(key)
    }
  })

  it('expands person entries to p2 only when Person 2 is enabled', () => {
    const wages = getSection('wages')!
    expect(sectionKeys(wages, false)).toEqual(['p1Salary', 'p1Bonus', 'p1SalaryGrowth', 'p1SalaryCap'])
    expect(sectionKeys(getSection('rsu-grants')!, true)).toEqual(['p1RsuGrants', 'p2RsuGrants'])
    expect(sectionKeys(getSection('vehicles')!, false)).toContain('v2LoanRate')
    expect(sectionKeys(getSection('people')!, false)).toEqual(['p2Enabled', 'filingStatus', 'p1Name', 'p1BirthYear'])
    expect(sectionKeys(getSection('filing')!, false)).toEqual(['filingStatus', 'stateTaxSelection', 'stateTaxRate', 'stateMoveSelection', 'stateMoveAge'])
  })

  it('places every baseline key in exactly one section', () => {
    const union = new Set(allSections.flatMap(s => sectionKeys(s, true)))
    for (const key of baseline.keys) {
      expect(union, key).toContain(key)
      const homes = allSections.filter(s => (sectionKeys(s, true) as readonly string[]).includes(key)).map(s => s.id)
      expect(homes, key).toHaveLength(1)
    }
  })

  it('declares no key twice within a section', () => {
    for (const s of allSections) {
      const keys = sectionKeys(s, true)
      expect(new Set(keys).size, s.id).toBe(keys.length)
    }
  })

  it('applies visibility conditions', () => {
    const home = getSection('home')!
    const price = home.household.find(e => e.key === 'homePurchasePrice')!
    expect(price.visible!({ ...DEF, homeEnabled: 0 })).toBe(false)
    expect(price.visible!({ ...DEF, homeEnabled: 1 })).toBe(true)
    expect(home.household.find(e => e.key === 'currentAnnualRent')!.visible).toBeUndefined()

    const shown = (over: Partial<typeof DEF>) => home.household.filter(e => !e.visible || e.visible({ ...DEF, homeEnabled: 1, ...over })).map(e => e.key)
    const buying = ['homeDownPct', 'homeMortgageRate', 'homeMortgageTerm', 'homePmiPct', 'homePurchaseP1Age']
    expect(shown({})).toEqual(expect.arrayContaining([...buying, 'homePurchasePrice', 'homeExtraMonthlyPayment']))
    expect(shown({})).not.toContain('homeValueToday')
    const paidOff = shown({ homeOwnedNow: 1, homeValueToday: 400000 })
    for (const key of [...buying, 'homeMonthlyPI', 'homeYearsLeft', 'homePmiMonthly', 'homeExtraMonthlyPayment']) expect(paidOff, key).not.toContain(key)
    expect(paidOff).toEqual(expect.arrayContaining(['homeValueToday', 'homeBalanceOwed', 'homePurchasePrice', 'homePropertyTaxPct']))
    const owing = shown({ homeOwnedNow: 1, homeValueToday: 400000, homeBalanceOwed: 300000 })
    expect(owing).toEqual(expect.arrayContaining(['homeMonthlyPI', 'homeYearsLeft', 'homeExtraMonthlyPayment']))
    expect(owing).not.toContain('homePmiMonthly')
    expect(shown({ homeOwnedNow: 1, homeValueToday: 400000, homeBalanceOwed: 330000 })).toContain('homePmiMonthly')

    const endAge = getSection('career-break')!.person.find(e => e.key === 'BreakEndAge')!
    const inputs = { ...DEF, p1BreakEnabled: 1 as const, p1BreakStartAge: 45, p2BreakStartAge: 0 }
    expect(endAge.visible!(inputs, 'p1')).toBe(true)
    expect(endAge.visible!(inputs, 'p2')).toBe(false)
  })

  it('resolves every entry to a key renderer or a FieldDef', () => {
    const unresolved = allSections.flatMap(s =>
      [...s.household.filter(e => !e.inRowOf), ...s.person, ...s.vehicle]
        .map(e => e.key as string)
        .filter(key => !hasKeyRenderer(key) && !lookupFieldDef(key))
        .map(key => `${s.id}: ${key}`),
    )
    expect(unresolved).toEqual([])
  })

  it('builds Inputs paths from manifest labels', () => {
    expect(inputsPath('irs-limits')).toBe('Inputs → Strategies → IRS limits')
    expect(inputsPath('career-break')).toBe('Inputs → Life events → Career break')
    expect(inputsPath('life')).toBe('Inputs → Life events')
    expect(inputsPath('advanced')).toBe('Inputs → Strategies')
    expect(inputsPath('home')).toBe('Inputs → Home & debts → Home')
    expect(inputsPath('wages')).toBe('Inputs → Income → Wages')
    expect(() => inputsPath('nope')).toThrow()
  })

  it('never marks a path as Advanced-only', () => {
    expect(inputsPath('self-employed-plans')).toBe('Inputs → Saving → Self-employed plans')
    expect(inputsPath('ira-basis')).toBe('Inputs → Balances → IRA basis & Roth history')
    for (const g of INPUT_GROUPS) for (const s of g.sections) expect(inputsPath(s.id)).not.toContain('Advanced')
  })
})

describe('input key homes', () => {
  it('gives every manifest key the section that lists it', () => {
    for (const s of allSections) {
      for (const key of sectionKeys(s, true)) {
        const home = keyHome(key)
        expect(home, key).toBeDefined()
        expect(sectionKeys(getSection(home!.sectionId)!, true), key).toContain(key)
      }
    }
  })

  it('finds a person input and a household input', () => {
    expect(keyHome('p2HCCost')).toEqual({ sectionId: 'healthcare', advancedEntry: false })
    expect(keyHome('swr')).toEqual({ sectionId: 'spending', advancedEntry: false })
    expect(keyHome('p2Enabled')?.sectionId).toBe('people')
    expect(keyHome('filingStatus')?.sectionId).toBe('people')
    expect(keyHome('effectiveTaxRate')).toBeUndefined()
  })

  it('flags an Advanced-only entry inside a Simple section, and nothing in an Advanced section', () => {
    expect(keyHome('healthcareInflationExcess')).toEqual({ sectionId: 'assumptions', advancedEntry: true })
    expect(keyHome('guardFloor')?.advancedEntry).toBe(false)
    expect(keyHome('returnAccum')?.advancedEntry).toBe(false)
  })

  it('names the target a link should use', () => {
    expect(inputsTargetFor('swr')).toBe('spending')
    expect(inputsTargetFor('healthcareInflationExcess')).toBe('healthcareInflationExcess')
    expect(inputsTargetFor('effectiveTaxRate')).toBeUndefined()
  })

  it('links filing status to its own select, though it is grouped with the partner toggle', () => {
    expect(fieldHome('filingStatus')).toMatchObject({ sectionId: 'filing', entryKey: 'filingStatus' })
    expect(inputsTargetFor('filingStatus')).toBe('filing')
    expect(fieldHome('stateTaxRate')).toMatchObject({ sectionId: 'filing', entryKey: 'stateTaxSelection' })
  })

  it('resolves an Advanced entry\'s key to its section and reveals it', () => {
    expect(resolveSectionTarget('healthcareInflationExcess')).toEqual({ sectionId: 'assumptions', reveal: true })
    expect(resolveSectionTarget('assumptions')).toEqual({ sectionId: 'assumptions', reveal: false })
    expect(resolveSectionTarget('rsu-grants')).toEqual({ sectionId: 'rsu-grants', reveal: true })
  })
})

describe('withPersonNames', () => {
  it('swaps P1/P2 and Person 1/Person 2 for the names, falling back to Person N', () => {
    const named = { ...DEF, p1Name: 'Morgan', p2Name: 'Casey' }
    expect(withPersonNames('Benchmark quote — Person 1 today', named)).toBe('Benchmark quote — Morgan today')
    expect(withPersonNames("P2's age", named)).toBe("Casey's age")
    expect(withPersonNames('Person 2 quote', { ...DEF, p2Name: '' })).toBe('Person 2 quote')
  })
})

describe('personColumn', () => {
  it('names each person for a couple and leaves the name out for one person', () => {
    const couple = { ...DEF, p2Enabled: 1 as const, p1Name: 'Morgan', p2Name: 'Casey' }
    expect(personColumn('P1 Age', couple)).toBe('Morgan Age')
    expect(personColumn('Both Retired + P1 SS + P2 Pension', couple)).toBe('Both Retired + Morgan SS + Casey Pension')
    expect(personColumn('P1 Age', { ...couple, p2Enabled: 0 })).toBe('Age')
    expect(personColumn('Retired + P1 SS', { ...couple, p2Enabled: 0 })).toBe('Retired + SS')
  })
})
