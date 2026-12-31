import { describe, it, expect, vi, afterEach } from 'vitest'
import { DEF, LEGALLY_SOURCED_DEFAULT_KEYS } from '../state/defaults'
import type { FireInputs } from '../types/index'
import {
  hasNonDefaultData, getInputsSectionLabels, TAB_KEYS,
  lookupFieldTip, lookupFieldDef,
} from './inputFields'
import { INPUT_GROUPS } from './inputs/sections'
import advancedKeysBaseline from './inputs/__fixtures__/advanced-keys-baseline.json'

describe('hasNonDefaultData', () => {
  it('is false when none of the given keys differ from defaults', () => {
    expect(hasNonDefaultData(DEF, ['p1Salary', 'annualSpend'])).toBe(false)
  })

  it('is true when a scalar key differs from its default', () => {
    expect(hasNonDefaultData({ ...DEF, p1Salary: 120000 }, ['p1Salary', 'annualSpend'])).toBe(true)
  })

  it('is true when a list key is non-empty', () => {
    expect(hasNonDefaultData(
      { ...DEF, windfalls: [{ label: 'Inheritance', amount: 50000, person: 'p1' as const, age: 60, taxable: 0 }] } as FireInputs,
      ['windfalls'],
    )).toBe(true)
  })

  it('ignores keys not in the given list', () => {
    expect(hasNonDefaultData({ ...DEF, bequestTarget: 500000 }, ['p1Salary', 'annualSpend'])).toBe(false)
  })

  it('is false for an empty key list', () => {
    expect(hasNonDefaultData({ ...DEF, p1Salary: 999999 }, [])).toBe(false)
  })
})

describe('hasNonDefaultData', () => {
  it('never counts a legally-sourced key as data, even when changed', () => {
    expect(hasNonDefaultData(DEF, LEGALLY_SOURCED_DEFAULT_KEYS)).toBe(false)
    expect(hasNonDefaultData({ ...DEF, irs401kLimit: 1, irs415cLimit: 2, taxBracketsMFJ: [1, 2, 3, 4, 5, 6] }, LEGALLY_SOURCED_DEFAULT_KEYS)).toBe(false)
  })

  it.each([
    ['returnAccum', 0.09],
    ['returnRetire', 0.03],
    ['inflation', 0.045],
    ['stateTaxRate', 0.07],
  ] as const)('counts a changed %s as data', (key, value) => {
    expect(LEGALLY_SOURCED_DEFAULT_KEYS).not.toContain(key)
    expect(hasNonDefaultData({ ...DEF, [key]: value }, [key])).toBe(true)
  })

  it('skips every p2 key while Person 2 is disabled, but not p2Enabled itself', () => {
    const off: FireInputs = { ...DEF, p2Enabled: 0, p2Salary: 90000, p2457bBalance: 40000 }
    expect(hasNonDefaultData(off, ['p2Salary', 'p2457bBalance'])).toBe(false)
    expect(hasNonDefaultData({ ...off, p2Enabled: 1 }, ['p2Salary'])).toBe(true)
    expect(hasNonDefaultData({ ...DEF, p2Enabled: 0 }, ['p2Enabled'])).toBe(DEF.p2Enabled !== 0)
  })

  it('treats stateTaxSelection undefined as the default null', () => {
    const legacy: Partial<FireInputs> = { ...DEF, stateTaxSelection: undefined }
    expect(hasNonDefaultData(legacy as FireInputs, ['stateTaxSelection'])).toBe(false)
  })
})

describe('§5 year rules with the clock in a later year', () => {
  afterEach(() => {
    vi.useRealTimers()
    vi.resetModules()
  })

  // defaults.ts stamps the year fields from new Date() at load, so a fresh module graph is
  // imported after moving the clock; no static import may hold the old DEF.
  async function loadIn2027() {
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(new Date('2027-03-01T12:00:00Z'))
    vi.resetModules()
    const defaults = await import('../state/defaults')
    const fields = await import('./inputFields')
    const sections = await import('./inputs/sections')
    return { defaults, fields, sections }
  }

  it('counts a Roth first-contribution year of 2012 as data and 2026 as default when DEF holds 2027', async () => {
    const { defaults: { DEF: DEF27 }, fields } = await loadIn2027()
    expect(DEF27.p1RothFirstContributionYear).toBe(2027)
    const keys = ['p1RothFirstContributionYear'] as (keyof FireInputs)[]
    expect(fields.hasNonDefaultData({ ...DEF27, p1RothFirstContributionYear: 2026 }, keys)).toBe(false)
    expect(fields.hasNonDefaultData({ ...DEF27, p1RothFirstContributionYear: 2012 }, keys)).toBe(true)
    expect(fields.hasNonDefaultData({ ...DEF27, p1RothFirstContributionYear: 0 }, keys)).toBe(false)
    expect(fields.hasNonDefaultData({ ...DEF27, p1RothFirstContributionYear: null as unknown as number }, keys)).toBe(false)
    const p2Keys = ['p2RothFirstContributionYear', 'p1SimpleFirstContribYear', 'p2SimpleFirstContribYear'] as (keyof FireInputs)[]
    expect(fields.hasNonDefaultData({
      ...DEF27, p2Enabled: 1, p2RothFirstContributionYear: 2026, p1SimpleFirstContribYear: 2026, p2SimpleFirstContribYear: 2026,
    }, p2Keys)).toBe(false)
    expect(fields.hasNonDefaultData({ ...DEF27, p2Enabled: 1, p2SimpleFirstContribYear: 2025 }, p2Keys)).toBe(true)
  })

  it("counts last year's untouched profile as default after this year's figure update", async () => {
    const { defaults, fields, sections } = await loadIn2027()
    const { DEF: DEF27, CURRENT_YEAR_DEFAULTS, LEGALLY_SOURCED_DEFAULT_KEYS: legal, computeSmartPrefillUpdates } = defaults
    const prior: Partial<FireInputs> = { ...CURRENT_YEAR_DEFAULTS }
    for (const k of legal) {
      const v = CURRENT_YEAR_DEFAULTS[k]
      ;(prior as Record<string, unknown>)[k] = typeof v === 'number' ? v - 500 : Array.isArray(v) ? v.map(x => Number(x) - 1) : v
    }
    const lastYear: FireInputs = {
      ...DEF27,
      ...prior,
      currentYear: 2026,
      lastAnnualUpdateYear: 2026,
      p1RothFirstContributionYear: 2026, p2RothFirstContributionYear: 2026,
      p1SimpleFirstContribYear: 2026, p2SimpleFirstContribYear: 2026,
    }
    const updates = computeSmartPrefillUpdates(lastYear, { 2026: prior }, CURRENT_YEAR_DEFAULTS)
    expect(Object.keys(updates).length).toBeGreaterThan(0)
    const updated: FireInputs = { ...lastYear, ...updates }

    const p2on = Number(updated.p2Enabled) !== 0
    const allKeys = sections.INPUT_GROUPS.flatMap(g => g.sections.flatMap(s => sections.sectionKeys(s, true)))
    for (const profile of [lastYear, updated]) {
      expect(fields.hasNonDefaultData(profile, allKeys)).toBe(false)
      for (const g of sections.INPUT_GROUPS) {
        expect(fields.hasNonDefaultData(profile, g.sections.flatMap(s => sections.sectionKeys(s, p2on)))).toBe(false)
        for (const s of g.sections) expect(fields.hasNonDefaultData(profile, sections.sectionKeys(s, p2on))).toBe(false)
      }
    }
  })
})

describe('getInputsSectionLabels', () => {
  const PERSON_TAIL = "'s profile, income, balances, contributions, Social Security & healthcare"

  it('says what each group wipes, falling back to generic person names when unset', () => {
    expect(getInputsSectionLabels(DEF)).toEqual({
      p1: `Person 1${PERSON_TAIL}`,
      p2: `Person 2${PERSON_TAIL}`,
      hh: 'Plan-wide spending, assumptions, state tax, pensions, HSA coverage, IRS limits & advanced strategies',
      le: 'Personal debt, insurance & one-time events',
      re: 'Housing purchase & rent',
      veh: 'Auto loans',
    })
  })

  it('uses real names when set', () => {
    const labels = getInputsSectionLabels({ ...DEF, p1Name: 'Casey', p2Name: 'Jordan' })
    expect(labels.p1).toBe(`Casey${PERSON_TAIL}`)
    expect(labels.p2).toBe(`Jordan${PERSON_TAIL}`)
  })

  it('has a label for every TAB_KEYS section', () => {
    const labels = getInputsSectionLabels(DEF)
    for (const section of Object.keys(TAB_KEYS)) {
      expect(labels[section]).toBeTruthy()
    }
  })

  it('never equals or starts with an Inputs tree group or section name', () => {
    const treeNames = INPUT_GROUPS.flatMap(g => [g.label, ...g.sections.map(s => s.label)]).map(n => n.toLowerCase())
    for (const inputs of [DEF, { ...DEF, p1Name: 'Casey', p2Name: 'Jordan' }]) {
      for (const label of Object.values(getInputsSectionLabels(inputs))) {
        const lower = label.toLowerCase()
        for (const name of treeNames) expect(lower.startsWith(name), `"${label}" starts with "${name}"`).toBe(false)
      }
    }
  })
})

describe('TAB_KEYS', () => {
  it('holds every editable Inputs key except the partner toggle', () => {
    const grouped = new Set(Object.values(TAB_KEYS).flat())
    const missing = (advancedKeysBaseline.keys as string[])
      .filter(k => k !== 'p2Enabled' && !grouped.has(k as keyof FireInputs))
    expect(missing).toEqual([])
    expect(grouped.has('p2Enabled')).toBe(false)
  })
})

describe('lookupFieldDef', () => {
  it.each(['p2Bonus', 'v1LoanBalance', 'annualSpend', 'irs415cLimit'])('resolves %s to a FieldDef with a tip', key => {
    const def = lookupFieldDef(key)
    expect(def).toBeDefined()
    expect(def?.tip).toBeTruthy()
    expect(def?.tip).toBe(lookupFieldTip(key))
  })
})

describe('lookupFieldTip', () => {
  it('resolves a per-person key by stripping the p1/p2 prefix', () => {
    expect(lookupFieldTip('p1Bonus')).toBe(lookupFieldTip('p2Bonus'))
    expect(lookupFieldTip('p1Bonus')).toMatch(/ordinary income/i)
  })

  it('resolves a per-vehicle key by stripping the v1/v2 prefix', () => {
    expect(lookupFieldTip('v1LoanBalance')).toBe(lookupFieldTip('v2LoanBalance'))
    expect(lookupFieldTip('v1LoanBalance')).toBeTruthy()
  })

  it('resolves a household-level key with no prefix to strip', () => {
    expect(lookupFieldTip('returnAccum')).toMatch(/while still investing/i)
  })

  it('leaves self-evident income fields without a tip', () => {
    expect(lookupFieldTip('p1Salary')).toBeUndefined()
    expect(lookupFieldTip('p1SalaryCap')).toBeUndefined()
  })

  it('names the current Inputs section, not a direction, for fields that moved sections', () => {
    expect(lookupFieldTip('p1Solo401kContribRate')).toContain('Inputs → Strategies → IRS limits')
    expect(lookupFieldTip('p1HCCost')).toContain('the ACA inputs on the ACA tab')
    expect(lookupFieldTip('p1TradIraConvertAmt')).toContain('Inputs → Household → Filing status & state')
  })

  it('returns undefined for an unknown key', () => {
    expect(lookupFieldTip('notARealField')).toBeUndefined()
  })

  it('excludes SPEND_PHASE_FIELDS — its keys are positional list-item slots, not FireInputs fields', () => {
    // 'StartAge'/'EndAge' are SPEND_PHASE_FIELDS-only (VEHICLE_FIELDS has no matching keys),
    // so a hit here would mean SPEND_PHASE_FIELDS leaked into the lookup despite the
    // deliberate exclusion documented on TIP_LOOKUP_SOURCE.
    expect(lookupFieldTip('StartAge')).toBeUndefined()
    expect(lookupFieldTip('EndAge')).toBeUndefined()
  })
})
