import { describe, it, expect } from 'vitest'
import { DEF } from './defaults'
import { calcProjection, withDerivedTaxRates } from '../calc/engine'
import { MAX_BRACKETS, MAX_LABEL_CHARS, MAX_LIST_ENTRIES, MAX_MORTGAGE_TERM_YEARS, MAX_PROJECTION_AGE } from '../constants/financial'
import { calendarYear } from '../utils/calendar'
import { parseImportedPlan } from './storage'
import { checkInputValue, MAX_JSON_DEPTH, MAX_JSON_NODES, describeInputCheck, exceedsJsonLimits, sanitizeInputs } from './sanitize'
import { lookupFieldDef } from '../tabs/inputFields'
import { materializeStateSnapshot } from './stateTaxSnapshot'
import { HOSTILE_IDS, hostilePlanText, legitimatePlans, type HostileId } from './__fixtures__/securityFixtures'
import type { FireInputs } from '../types/index'

const run = (id: HostileId) => parseImportedPlan(hostilePlanText(id))
const accepted = (id: HostileId) => {
  const res = run(id)
  if (!res.ok) throw new Error(`${id}: ${res.error}`)
  return res
}
const raw = (over: Record<string, unknown>) => ({ ...(DEF as unknown as Record<string, unknown>), ...over })

describe('hostile plans, through import', () => {
  it('none hangs or throws in the calc, and every one that is accepted projects within the horizon cap', () => {
    for (const id of HOSTILE_IDS) {
      const res = run(id)
      if (!res.ok) continue
      const rows = calcProjection(withDerivedTaxRates(res.inputs))
      expect(rows.length, id).toBeLessThanOrEqual(MAX_PROJECTION_AGE + 1)
    }
  })

  it('files that are too big, too deep or unrecognizable are rejected whole', () => {
    for (const id of ['hugeSpendPhaseList', 'hugeLabel', 'oversizeText'] as const) {
      const res = run(id)
      expect(res.ok, id).toBe(false)
      if (!res.ok) expect(res.error, id).toContain('too large')
    }
    const brackets = run('hugeBracketList')
    expect(brackets.ok).toBe(false)
    if (!brackets.ok) expect(brackets.error).toContain('too many entries')
    const deep = run('deeplyNested')
    expect(deep.ok).toBe(false)
    if (!deep.ok) expect(deep.error).toContain('too deeply')
    expect(run('protoOnlyKey').ok).toBe(false)
  })

  it('pulls loop-driving scalars into range and says so', () => {
    const life = accepted('hugeLifeExpectancy')
    expect(life.inputs.p1LifeExp).toBe(MAX_PROJECTION_AGE)
    expect(life.changed).toContainEqual({ key: 'p1LifeExp', reason: 'clamped' })
    expect(accepted('hugeP2LifeExpectancy').inputs.p2LifeExp).toBe(MAX_PROJECTION_AGE)
    expect(accepted('hugeNegativeAge').inputs.p1Age).toBe(0)
    expect(accepted('hugeRetireAge').inputs.p1RetireAge).toBe(MAX_PROJECTION_AGE)
    expect(accepted('hugeMortgageTerm').inputs.homeMortgageTerm).toBe(MAX_MORTGAGE_TERM_YEARS)
  })

  it('removes list entries that are not objects, and zeroes numbers that are not finite', () => {
    const nullEl = accepted('nullListElement')
    expect(nullEl.inputs.lifeExpenses).toEqual([])
    expect(nullEl.changed).toContainEqual({ key: 'lifeExpenses', reason: 'repaired' })
    expect(accepted('numberListElement').inputs.windfalls).toEqual([])
    const nonFinite = accepted('nonFiniteListAmount').inputs.lifeExpenses
    expect(nonFinite).toHaveLength(2)
    expect(nonFinite[0].amount).toBe(0)
    expect(nonFinite[1].amount).toBe(500)
  })

  it('keeps a list entry’s age as entered (an "until the end" 999 is legitimate)', () => {
    const p = accepted('pensionAgeOverflow').inputs.pensions[0]
    expect(p.startAge).toBe(1e9)
  })

  it('treats a numeric array of strings as unusable and falls back to the default schedule', () => {
    const res = accepted('bracketArrayOfStrings')
    expect(res.inputs.taxBracketsMFJ).toEqual(DEF.taxBracketsMFJ)
    expect(res.dropped).toContain('taxBracketsMFJ')
  })

  it('reads a state selection with no base, an unknown state or a non-string state as unset', () => {
    for (const id of ['stateSnapshotWithoutBase', 'stateSnapshotUnknownState', 'stateSnapshotNonStringState'] as const) {
      const res = accepted(id)
      expect(res.inputs.stateTaxSelection, id).toBeNull()
      expect(res.dropped, id).toContain('stateTaxSelection')
    }
  })

  it('a __proto__ key cannot supply the figure-migration stamp, so the migration still runs', () => {
    const res = accepted('protoPollutesStamp')
    expect(Object.getPrototypeOf(res.inputs)).toBe(Object.prototype)
    expect(res.inputs.lastAnnualUpdateYear).not.toBe(9999)
    expect(res.inputs.stdDeductionMFJ).not.toBe(1)
    expect(res.dropped).toContain('__proto__')
  })

  it('a __proto__ key inside a list entry is removed, not applied', () => {
    const el = accepted('protoInsideListElement').inputs.lifeExpenses[0]
    expect(Object.getPrototypeOf(el)).toBe(Object.prototype)
    expect(el.amount).toBe(100)
    expect(Object.prototype.hasOwnProperty.call(el, '__proto__')).toBe(false)
  })

  it('resets enum fields that hold an unknown value', () => {
    const res = accepted('unknownEnumValues')
    expect(res.inputs.filingStatus).toBe('mfj')
    expect(res.inputs.hsaCoverageType).toBe('self')
    expect(res.inputs.rothMode).toBe('fixed')
    expect(res.dropped).toEqual(expect.arrayContaining(['filingStatus', 'hsaCoverageType', 'rothMode']))
  })
})

describe('sanitizeInputs rules', () => {
  it('leaves every legitimate plan exactly as it is, in both modes', () => {
    for (const [name, plan] of Object.entries(legitimatePlans())) {
      for (const mode of ['import', 'load'] as const) {
        const { inputs, changes } = sanitizeInputs(JSON.parse(JSON.stringify(plan)) as Record<string, unknown>, mode)
        expect(changes, `${name}/${mode}`).toEqual([])
        expect(inputs, `${name}/${mode}`).toEqual(JSON.parse(JSON.stringify(plan)))
      }
    }
  })

  it('keeps 0 as a valid blank for ages, life expectancy and birth year', () => {
    const { inputs, changes } = sanitizeInputs(raw({ p1Age: 0, p1LifeExp: 0, p1RetireAge: 0, p1BirthYear: 0, homeMortgageTerm: 0 }), 'import')
    expect(changes).toEqual([])
    expect(inputs.p1BirthYear).toBe(0)
  })

  it('refuses an implausible birth year instead of moving it to the nearest one', () => {
    const year = calendarYear()
    for (const bad of [year + 40, 1500, -5, 85, 20000]) {
      const res = sanitizeInputs(raw({ p1BirthYear: bad }), 'import')
      expect(res.inputs.p1BirthYear, String(bad)).toBe(DEF.p1BirthYear)
      expect(res.changes, String(bad)).toContainEqual({ key: 'p1BirthYear', reason: 'dropped' })
    }
    expect(sanitizeInputs(raw({ p1BirthYear: year }), 'import').changes).toEqual([])
    expect(sanitizeInputs(raw({ p1BirthYear: Math.max(1900, year - MAX_PROJECTION_AGE) }), 'import').changes).toEqual([])
    expect(sanitizeInputs(raw({ p1BirthYear: 1986 }), 'import').changes).toEqual([])
  })

  it('reads only plain decimal text as a number', () => {
    for (const text of ['0x7fffffff', '1e3', 'Infinity', '-Infinity', '1_000', '12abc', '', '  ', '1,000']) {
      const res = sanitizeInputs(raw({ annualSpend: text }), 'import')
      expect(res.inputs.annualSpend, JSON.stringify(text)).toBe(DEF.annualSpend)
      expect(res.changes, JSON.stringify(text)).toContainEqual({ key: 'annualSpend', reason: 'dropped' })
    }
    for (const [text, n] of [['85000', 85000], [' 85000 ', 85000], ['0.5', 0.5], ['.5', 0.5], ['7.', 7]] as const) {
      expect(sanitizeInputs(raw({ annualSpend: text }), 'import').inputs.annualSpend, JSON.stringify(text)).toBe(n)
    }
  })

  it('describes what happened to a typed value, and nothing for one taken as typed', () => {
    expect(describeInputCheck('p1LifeExp', 200)).toBe('Held to 120 — the projection covers ages 0 to 120.')
    expect(describeInputCheck('homeMortgageTerm', 60)).toBe('Held to 50 years, the longest mortgage the model uses.')
    expect(describeInputCheck('homeYearsLeft', 60)).toBe('Held to 50 years, the longest mortgage the model uses.')
    expect(describeInputCheck('homeYearsLeft', 21.5)).toBeNull()
    expect(describeInputCheck('homeBalanceOwed', -5)).toContain('Held to $0')
    expect(describeInputCheck('p1BirthYear', 85)).toContain('four-digit year')
    expect(describeInputCheck('p1LifeInsEndAge', 200)).toContain('Held to 120')
    expect(describeInputCheck('p1SEEmployerRate', 0.25)).toContain('Held to 20%')
    expect(describeInputCheck('p2SEEmployerRate', -0.1)).toContain('Held to 0%')
    expect(describeInputCheck('p1SEEmployerRate', 0)).toBeNull()
    expect(describeInputCheck('p1LifeExp', 95)).toBeNull()
    expect(describeInputCheck('p1BirthYear', 0)).toBeNull()
    expect(describeInputCheck('p1Salary', 5e9)).toBeNull()
  })

  it('accepts numeric strings for number fields and resets other types to the default', () => {
    const { inputs, changes } = sanitizeInputs(raw({ p1Salary: '85000', p2Salary: 'abc', p1Age: null }), 'import')
    expect(inputs.p1Salary).toBe(85000)
    expect(inputs.p2Salary).toBe(DEF.p2Salary)
    expect(inputs.p1Age).toBe(DEF.p1Age)
    expect(changes).toEqual(expect.arrayContaining([{ key: 'p2Salary', reason: 'dropped' }, { key: 'p1Age', reason: 'dropped' }]))
  })

  it('truncates long names and labels instead of dropping them', () => {
    const long = 'x'.repeat(MAX_LABEL_CHARS + 50)
    const { inputs, changes } = sanitizeInputs(raw({ p1Name: long, lifeExpenses: [{ label: long, amount: 1, p1Age: 50 }] }), 'import')
    expect(inputs.p1Name).toHaveLength(MAX_LABEL_CHARS)
    expect((inputs.lifeExpenses as { label: string }[])[0].label).toHaveLength(MAX_LABEL_CHARS)
    expect(changes).toEqual(expect.arrayContaining([{ key: 'p1Name', reason: 'truncated' }, { key: 'lifeExpenses', reason: 'truncated' }]))
  })

  it('keeps the first MAX_LIST_ENTRIES of a longer list', () => {
    const many = Array.from({ length: MAX_LIST_ENTRIES + 25 }, (_, i) => ({ label: `e${i}`, amount: 1, p1Age: 50 }))
    const { inputs, changes } = sanitizeInputs(raw({ lifeExpenses: many }), 'import')
    const kept = inputs.lifeExpenses as { label: string }[]
    expect(kept).toHaveLength(MAX_LIST_ENTRIES)
    expect(kept[MAX_LIST_ENTRIES - 1].label).toBe(`e${MAX_LIST_ENTRIES - 1}`)
    expect(changes).toContainEqual({ key: 'lifeExpenses', reason: 'truncated' })
  })

  it('resets an unknown enum value inside a list entry to the first allowed value', () => {
    const { inputs, changes } = sanitizeInputs(raw({ pensions: [{ label: 'p', person: 'zzz', monthlyAmount: 100, startAge: 65, colaPct: 0, survivorContinuationPct: 0 }] }), 'import')
    expect((inputs.pensions as { person: string }[])[0].person).toBe('p1')
    expect(changes).toContainEqual({ key: 'pensions', reason: 'repaired' })
  })

  it('keeps unknown fields entries on load, drops and reports them on import', () => {
    const plan = raw({ somethingNewer: { a: 1 } })
    expect(sanitizeInputs(plan, 'load').inputs.somethingNewer).toEqual({ a: 1 })
    expect(sanitizeInputs(plan, 'load').changes).toEqual([])
    const imported = sanitizeInputs(plan, 'import')
    expect(imported.inputs.somethingNewer).toBeUndefined()
    expect(imported.changes).toContainEqual({ key: 'somethingNewer', reason: 'unrecognized' })
  })

  it('never invents lastAnnualUpdateYear: absent stays absent and a bad one is left out, so the figure migration still runs', () => {
    expect('lastAnnualUpdateYear' in sanitizeInputs({ p1Salary: 1 }, 'load').inputs).toBe(false)
    const bad = sanitizeInputs({ lastAnnualUpdateYear: null, p1Salary: 1 }, 'load')
    expect('lastAnnualUpdateYear' in bad.inputs).toBe(false)
    expect(bad.changes).toContainEqual({ key: 'lastAnnualUpdateYear', reason: 'dropped' })
  })

  it('only adds keys the raw record had', () => {
    expect(Object.keys(sanitizeInputs({ p1Salary: 1, p2Salary: 'x' }, 'load').inputs).sort()).toEqual(['p1Salary', 'p2Salary'])
  })

  it('accepts a real state snapshot and drops one with too many brackets', () => {
    const snap = materializeStateSnapshot('CA')
    expect(sanitizeInputs(raw({ stateTaxSelection: snap }), 'import').inputs.stateTaxSelection).toEqual(snap)
    const brackets = Array.from({ length: MAX_BRACKETS + 1 }, (_, i) => ({ over: i * 1000, rate: 0.01 }))
    const huge = { ...snap, figures: { ...snap.figures, mfj: { ...snap.figures.mfj, brackets } } }
    const res = sanitizeInputs(raw({ stateTaxSelection: huge }), 'import')
    expect(res.inputs.stateTaxSelection).toBeNull()
    expect(res.changes).toContainEqual({ key: 'stateTaxSelection', reason: 'dropped' })
  })

  it('truncates a numeric schedule that is longer than any real one', () => {
    const long = Array.from({ length: MAX_BRACKETS + 5 }, (_, i) => i)
    const res = sanitizeInputs(raw({ taxBracketsMFJ: long }), 'import')
    expect(res.inputs.taxBracketsMFJ as number[]).toHaveLength(MAX_BRACKETS)
  })
})

describe('exceedsJsonLimits', () => {
  it('passes every legitimate plan', () => {
    for (const [name, plan] of Object.entries(legitimatePlans())) {
      expect(exceedsJsonLimits(JSON.parse(JSON.stringify(plan))), name).toBe(false)
    }
  })

  it('rejects nesting deeper than the limit without recursing', () => {
    let deep: unknown = 1
    for (let i = 0; i < 100_000; i++) deep = [deep]
    expect(exceedsJsonLimits(deep)).toBe(true)
    let ok: unknown = 1
    for (let i = 0; i < MAX_JSON_DEPTH; i++) ok = [ok]
    expect(exceedsJsonLimits(ok)).toBe(false)
  })

  it('rejects more nodes than any real plan holds', () => {
    expect(exceedsJsonLimits(new Array(MAX_JSON_NODES + 1).fill(0))).toBe(true)
    expect(exceedsJsonLimits(new Array(1000).fill(0))).toBe(false)
  })
})

describe('typed result', () => {
  it('an imported legitimate plan is a FireInputs the calc accepts', () => {
    const res = parseImportedPlan(JSON.stringify(legitimatePlans().maximal))
    expect(res.ok).toBe(true)
    if (res.ok) {
      const inputs: FireInputs = res.inputs
      expect(calcProjection(withDerivedTaxRates(inputs)).length).toBeGreaterThan(0)
    }
  })
})

describe('checkInputValue — non-finite numbers', () => {
  it('refuses NaN and infinities so a programmatic store.update cannot write them through', () => {
    for (const bad of [NaN, Infinity, -Infinity]) {
      expect(checkInputValue('annualSpend', bad)).toEqual({ outcome: 'rejected' })
      expect(checkInputValue('p1Age', bad)).toEqual({ outcome: 'rejected' })
    }
    expect(checkInputValue('annualSpend', 60000)).toEqual({ outcome: 'ok', value: 60000 })
  })
})

describe('bracket and threshold order', () => {
  it('resets a descending bracket or threshold array to the default and records it', () => {
    const r = sanitizeInputs({ taxBracketsMFJ: [100_000, 50_000, 200_000, 300_000, 400_000, 500_000], irmaaSingleThresholds: [5, 4, 3, 2, 1], ltcgBracketsMFJ: [90_000, 600_000] }, 'import')
    expect(r.inputs.taxBracketsMFJ).toEqual(DEF.taxBracketsMFJ)
    expect(r.inputs.irmaaSingleThresholds).toEqual(DEF.irmaaSingleThresholds)
    expect(r.inputs.ltcgBracketsMFJ).toEqual([90_000, 600_000])
    expect(r.changes).toEqual(expect.arrayContaining([{ key: 'taxBracketsMFJ', reason: 'dropped' }, { key: 'irmaaSingleThresholds', reason: 'dropped' }]))
  })
})

describe('percentage limits', () => {
  it('holds a share to 0–100% with a note', () => {
    expect(checkInputValue('taxableGainFraction', 777.77)).toEqual({ outcome: 'clamped', value: 1 })
    expect(describeInputCheck('taxableGainFraction', 777.77)).toBe('Held to 100% — this field takes 0% to 100%.')
    expect(checkInputValue('p1ContribRate', -0.05)).toEqual({ outcome: 'clamped', value: 0 })
    for (const key of ['swr', 'p1ContribRate', 'p2Match', 'taxableGainFraction', 'homeDownPct', 'stateTaxRate', 'p1DebtRate']) {
      expect(checkInputValue(key, 1), key).toEqual({ outcome: 'ok', value: 1 })
      expect(checkInputValue(key, 0), key).toEqual({ outcome: 'ok', value: 0 })
    }
  })

  it('leaves room for the percentages that go past 100% or below 0', () => {
    for (const key of ['returnAccum', 'returnRetire', 'abwReturn', 'inflation', 'homeAppreciation', 'p1SalaryGrowth', 'healthcareInflationExcess', 'housingInflationExcess', 'acaIndexingIncomeGrowth']) {
      expect(checkInputValue(key, -0.1), key).toEqual({ outcome: 'ok', value: -0.1 })
    }
    expect(describeInputCheck('returnAccum', -7)).toBe('Held to −50% — this field takes −50% to 100%.')
    expect(checkInputValue('p1Bonus', 2.5).outcome).toBe('ok')
    expect(checkInputValue('guardCeiling', 1.2).outcome).toBe('ok')
    expect(checkInputValue('survivorSpendPct', 1.1).outcome).toBe('ok')
    // Kept, so the spending-rule warning can explain it.
    expect(checkInputValue('vanguardCutCap', -0.025).outcome).toBe('ok')
  })

  it('gives every percentage field a limit at both ends', () => {
    const pct = Object.keys(DEF).filter((k) => lookupFieldDef(k)?.type === 'pct')
    expect(pct.length).toBeGreaterThan(30)
    for (const key of pct) {
      expect(checkInputValue(key, 1000).outcome, key).toBe('clamped')
      expect(checkInputValue(key, -1000).outcome, key).toBe('clamped')
    }
  })

  it('opens a stored plan with impossible percentages, held to the limit; an impossible unrealized gain projects as it did before', () => {
    const stored = raw({ p1Age: 45, p1BirthYear: 0, p1RetireAge: 60, p1LifeExp: 88, p1TaxableBalance: 210_000, annualSpend: 41_000, taxableGainFraction: 777.77, pensions: [{ label: 'x', person: 'p1', monthlyAmount: 900, startAge: 65, colaPct: 1, survivorContinuationPct: 40 }] })
    const r = sanitizeInputs(stored, 'load')
    expect(r.inputs.taxableGainFraction).toBe(1)
    expect((r.inputs.pensions as { survivorContinuationPct: number }[])[0].survivorContinuationPct).toBe(1)
    expect(r.changes).toEqual(expect.arrayContaining([{ key: 'taxableGainFraction', reason: 'clamped' }, { key: 'pensions', reason: 'repaired' }]))
    const project = (i: Record<string, unknown>) => calcProjection(withDerivedTaxRates(i as unknown as FireInputs)).map((row) => row.combined)
    expect(project(r.inputs)).toEqual(project({ ...stored, pensions: r.inputs.pensions }))
  })
})

describe('negative money amounts', () => {
  it('holds a negative dollar field at 0 with a note, and leaves a negative return alone', () => {
    expect(checkInputValue('annualSpend', -40_000)).toEqual({ outcome: 'clamped', value: 0 })
    expect(checkInputValue('p1Salary', -90_000)).toEqual({ outcome: 'clamped', value: 0 })
    expect(describeInputCheck('p1Trad401kBalance', -5)).toBe("Held to $0 — this amount can't be negative.")
    expect(checkInputValue('returnAccum', -0.02)).toEqual({ outcome: 'ok', value: -0.02 })
  })

  it('floors money on load and import and names the field', () => {
    const r = sanitizeInputs({ p1Trad401kBalance: -500_000, annualSpend: -40_000, lifeExpenses: [{ label: 'x', amount: -100, person: 'p1', age: 50 }] }, 'import')
    expect(r.inputs.p1Trad401kBalance).toBe(0)
    expect(r.inputs.annualSpend).toBe(0)
    expect((r.inputs.lifeExpenses as { amount: number }[])[0].amount).toBe(0)
    expect(r.changes).toEqual(expect.arrayContaining([
      { key: 'p1Trad401kBalance', reason: 'clamped' },
      { key: 'annualSpend', reason: 'clamped' },
      { key: 'lifeExpenses', reason: 'repaired' },
    ]))
  })
})
