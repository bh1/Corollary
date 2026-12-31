import { describe, it, expect } from 'vitest'
import {
  FIGURE_LABELS, describeEntry, dueRuleNotes, migrateFigures, stateLine,
  type FigureEntry, type FigureMigrationContext,
} from './figureMigration'
import { RULE_CHANGE_NOTES } from './ruleChangeNotes'
import { CURRENT_YEAR_DEFAULTS, DEF, LEGALLY_SOURCED_DEFAULT_KEYS } from './defaults'
import { editStateTaxFigure, isStateTaxSnapshot, materializeStateSnapshot } from './stateTaxSnapshot'
import { STATE_INCOME_TAX_TABLE } from '../constants/stateIncomeTax'
import type { FireInputs, StateCode, StateTaxFigures } from '../types/index'

const INVESTMENT_ASSUMPTIONS = ['returnAccum', 'returnRetire', 'inflation', 'stateTaxRate'] as const

const bump = (v: number): number => (v < 1 ? v + 0.005 : v + 1_000)

const SYNTHETIC_2027: Partial<FireInputs> = { ...CURRENT_YEAR_DEFAULTS }
for (const key of LEGALLY_SOURCED_DEFAULT_KEYS) {
  const v = CURRENT_YEAR_DEFAULTS[key] as number | number[]
  ;(SYNTHETIC_2027 as Record<string, unknown>)[key] = Array.isArray(v) ? v.map(bump) : bump(v)
}

const SYNTHETIC_TABLE = {} as Record<StateCode, { figures: StateTaxFigures }>
for (const code of Object.keys(STATE_INCOME_TAX_TABLE) as StateCode[]) {
  const f = STATE_INCOME_TAX_TABLE[code].figures
  SYNTHETIC_TABLE[code] = { figures: code === 'CA' ? { ...f, mfj: { ...f.mfj, deduction: f.mfj.deduction + 1 } } : f }
}

const CTX: FigureMigrationContext = {
  defaultsByYear: { 2026: CURRENT_YEAR_DEFAULTS, 2027: SYNTHETIC_2027 },
  vintage: 2027,
  currentDefaults: SYNTHETIC_2027,
  stateTable: SYNTHETIC_TABLE,
  stateTableYear: 2027,
}

const stored2026 = (overrides: Partial<FireInputs> = {}): FireInputs => ({
  ...DEF,
  lastAnnualUpdateYear: 2026,
  returnAccum: 0.081, returnRetire: 0.061, inflation: 0.027, stateTaxRate: 0.044,
  stateTaxSelection: materializeStateSnapshot('CA', STATE_INCOME_TAX_TABLE, 2026),
  ...overrides,
})

describe('RULE_CHANGE_NOTES', () => {
  it('has a (possibly empty) list for the 2026 vintage', () => {
    expect(RULE_CHANGE_NOTES[2026]).toEqual([])
  })
})

describe('migrateFigures', () => {
  it('advances every legally sourced field to the new vintage and stamps it', () => {
    const before = stored2026({ irs401kLimit: 30_000 })
    const { inputs } = migrateFigures(before, { figures: true, baselineVintage: 2026 }, CTX)
    expect(LEGALLY_SOURCED_DEFAULT_KEYS).toHaveLength(44)
    for (const key of LEGALLY_SOURCED_DEFAULT_KEYS) expect(inputs[key]).toEqual(SYNTHETIC_2027[key])
    expect(inputs.lastAnnualUpdateYear).toBe(2027)
    for (const key of INVESTMENT_ASSUMPTIONS) expect(inputs[key]).toBe(before[key])
    expect(inputs.taxBracketsMFJ).not.toBe(SYNTHETIC_2027.taxBracketsMFJ)
    expect(inputs.irmaaPartBSurcharges).not.toBe(SYNTHETIC_2027.irmaaPartBSurcharges)
  })

  it('emits one plain-JSON entry per changed field, flagging replaced custom values', () => {
    const before = stored2026({ irs401kLimit: 30_000, ssWageBase: CTX.currentDefaults.ssWageBase! })
    const { entries } = migrateFigures(before, { figures: true, baselineVintage: 2026 }, CTX)
    expect(entries).toHaveLength(43)
    expect(entries.map(e => e.key)).not.toContain('ssWageBase')
    expect(JSON.parse(JSON.stringify(entries))).toEqual(entries)

    const custom = entries.find(e => e.key === 'irs401kLimit')!
    expect(custom).toEqual({ key: 'irs401kLimit', oldValue: 30_000, newValue: SYNTHETIC_2027.irs401kLimit, replacedCustom: true })
    const untouched = entries.find(e => e.key === 'taxBracketsMFJ')!
    expect(untouched.oldValue).toEqual(CURRENT_YEAR_DEFAULTS.taxBracketsMFJ)
    expect(untouched.newValue).toEqual(SYNTHETIC_2027.taxBracketsMFJ)
    expect(untouched.replacedCustom).toBe(false)
  })

  it('adopts an unedited stale snapshot and leaves an edited one untouched', () => {
    const { inputs } = migrateFigures(stored2026(), { figures: true, baselineVintage: 2026 }, CTX)
    const sel = inputs.stateTaxSelection
    expect(isStateTaxSnapshot(sel) && sel.tableYear).toBe(2027)
    expect(isStateTaxSnapshot(sel) && sel.figures).toEqual(SYNTHETIC_TABLE.CA.figures)

    const edited = editStateTaxFigure(materializeStateSnapshot('CA', STATE_INCOME_TAX_TABLE, 2026), 'single', { kind: 'deduction' }, 9_999)
    const out = migrateFigures(stored2026({ stateTaxSelection: edited }), { figures: true, baselineVintage: 2026 }, CTX)
    expect(out.inputs.stateTaxSelection).toBe(edited)
  })

  it('adopts the moved-to state of a planned move by the same rule as the home state', () => {
    const { inputs } = migrateFigures(stored2026({ stateMoveSelection: materializeStateSnapshot('CA', STATE_INCOME_TAX_TABLE, 2026) }), { figures: true, baselineVintage: 2026 }, CTX)
    const sel = inputs.stateMoveSelection
    expect(isStateTaxSnapshot(sel) && sel.tableYear).toBe(2027)
    expect(isStateTaxSnapshot(sel) && sel.figures).toEqual(SYNTHETIC_TABLE.CA.figures)

    const edited = editStateTaxFigure(materializeStateSnapshot('CA', STATE_INCOME_TAX_TABLE, 2026), 'single', { kind: 'deduction' }, 9_999)
    if (!isStateTaxSnapshot(edited)) throw new Error('expected a snapshot')
    expect(migrateFigures(stored2026({ stateMoveSelection: edited }), { figures: true, baselineVintage: 2026 }, CTX).inputs.stateMoveSelection).toBe(edited)
  })

  it('refreshes an unedited current-year snapshot whose bundled row changed, and leaves an edited or unchanged one alone', () => {
    const sameYear = { ...CTX, stateTableYear: 2026 }
    const old = materializeStateSnapshot('CA', STATE_INCOME_TAX_TABLE, 2026)
    const { inputs } = migrateFigures(stored2026({ stateTaxSelection: old }), { figures: false, baselineVintage: 2026 }, sameYear)
    const sel = inputs.stateTaxSelection
    expect(isStateTaxSnapshot(sel) && sel.tableYear).toBe(2026)
    expect(isStateTaxSnapshot(sel) && sel.figures).toEqual(SYNTHETIC_TABLE.CA.figures)

    const current = materializeStateSnapshot('CA', SYNTHETIC_TABLE, 2026)
    const same = stored2026({ stateTaxSelection: current })
    expect(migrateFigures(same, { figures: false, baselineVintage: 2026 }, sameYear).inputs).toBe(same)

    const edited = editStateTaxFigure(old, 'single', { kind: 'deduction' }, 9_999)
    expect(migrateFigures(stored2026({ stateTaxSelection: edited }), { figures: false, baselineVintage: 2026 }, sameYear).inputs.stateTaxSelection).toBe(edited)
  })

  it('leaves custom and unset state selections alone', () => {
    for (const stateTaxSelection of ['custom', null] as const) {
      const before = { ...DEF, stateTaxSelection }
      expect(migrateFigures(before, { figures: false, baselineVintage: null }, CTX).inputs).toBe(before)
    }
  })

  it('leaves a hand-edited snapshot with no base or an unknown state code unchanged, without throwing', () => {
    const noBase = { ...materializeStateSnapshot('CA', STATE_INCOME_TAX_TABLE, 2026), base: undefined }
    const unknownState = { ...materializeStateSnapshot('CA', STATE_INCOME_TAX_TABLE, 2026), state: 'ZZ' as StateCode }
    for (const sel of [noBase, unknownState]) {
      const before = stored2026({ stateTaxSelection: sel as FireInputs['stateTaxSelection'] })
      const { inputs } = migrateFigures(before, { figures: true, baselineVintage: 2026 }, CTX)
      expect(inputs.stateTaxSelection).toBe(sel)
      expect(stateLine(before.stateTaxSelection, 2026, CTX)).toBe('Some state income tax tables changed for 2027.')
    }
  })

  describe('replaced-value baseline', () => {
    const before = stored2026({ irs401kLimit: 30_000 })
    const flagged = (baselineVintage: number | null) =>
      migrateFigures(before, { figures: true, baselineVintage }, CTX).entries.filter(e => e.replacedCustom).map(e => e.key)

    it('falls back to the oldest entry when none is at or below the baseline', () => {
      expect(flagged(2025)).toEqual(['irs401kLimit'])
    })

    it('uses the nearest entry at or below a baseline above the vintage', () => {
      expect(flagged(2028)).toHaveLength(44)
    })

    it('flags nothing for a null baseline', () => {
      expect(flagged(null)).toEqual([])
    })
  })

  it('is a no-op on a second pass', () => {
    const first = migrateFigures(stored2026({ irs401kLimit: 30_000 }), { figures: true, baselineVintage: 2026 }, CTX)
    const second = migrateFigures(first.inputs, { figures: true, baselineVintage: 2027 }, CTX)
    expect(second.inputs).toEqual(first.inputs)
    expect(second.entries).toEqual([])
  })

  it('still adopts a stale unedited snapshot with figures off', () => {
    const before = stored2026()
    const { inputs, entries } = migrateFigures(before, { figures: false, baselineVintage: 2026 }, CTX)
    expect(entries).toEqual([])
    for (const key of LEGALLY_SOURCED_DEFAULT_KEYS) expect(inputs[key]).toBe(before[key])
    expect(inputs.lastAnnualUpdateYear).toBe(2026)
    const sel = inputs.stateTaxSelection
    expect(isStateTaxSnapshot(sel) && sel.tableYear).toBe(2027)
  })

  it('returns a current plan unchanged under the real context', () => {
    expect(migrateFigures(DEF, { figures: true, baselineVintage: 2026 }).inputs).toBe(DEF)
  })
})

describe('describeEntry', () => {
  const entry = (key: keyof FireInputs, oldValue: FigureEntry['oldValue'], newValue: FigureEntry['newValue'], replacedCustom = false): FigureEntry =>
    ({ key, oldValue, newValue, replacedCustom })

  it('shows a scalar limit as dollars, old then new, carrying the replaced flag', () => {
    expect(describeEntry(entry('irs401kLimit', 24_500, 25_500, true))).toEqual({
      label: '401(k) limit', changes: ['$24,500 → $25,500'], replacedCustom: true,
    })
  })

  it('lists only the changed federal bracket thresholds', () => {
    const old = [...CURRENT_YEAR_DEFAULTS.taxBracketsMFJ!]
    const next = [...old]
    next[1] = 106_000
    next[5] = 810_000
    expect(describeEntry(entry('taxBracketsMFJ', old, next))).toEqual({
      label: 'Federal tax brackets (married filing jointly)',
      changes: ['12%→22% bracket $104,050 → $106,000', '35%→37% bracket $793,650 → $810,000'],
      replacedCustom: false,
    })
  })

  it('labels LTCG breakpoints and IRMAA thresholds by position', () => {
    expect(describeEntry(entry('ltcgBracketsSingle', [49_450, 545_500], [50_000, 545_500])).changes)
      .toEqual(['0%→15% breakpoint $49,450 → $50,000'])
    expect(describeEntry(entry('irmaaMFJThresholds', [218_000, 274_000, 342_000, 410_000, 750_000], [218_000, 274_000, 342_000, 410_000, 760_000])).changes)
      .toEqual(['Tier 5 start $750,000 → $760,000'])
  })

  it('shows ACA applicable percentages as percents', () => {
    const old = [...CURRENT_YEAR_DEFAULTS.acaCapPcts!]
    const next = [...old]
    next[6] = 0.103
    expect(describeEntry(entry('acaCapPcts', old, next))).toMatchObject({
      label: 'ACA applicable percentages', changes: ['300–400% FPL 10.22% → 10.30%'],
    })
  })

  it('shows IRMAA surcharges as monthly dollars with cents', () => {
    const old = [...CURRENT_YEAR_DEFAULTS.irmaaPartBSurcharges!]
    const next = [...old]
    next[1] = 85.9
    expect(describeEntry(entry('irmaaPartBSurcharges', old, next)).changes).toEqual(['Tier 1 $83.70/mo → $85.90/mo'])
  })

  it('shows a missing old value as a dash', () => {
    expect(describeEntry(entry('ssWageBase', null, 190_000)).changes).toEqual(['— → $190,000'])
    expect(describeEntry(entry('ltcgBracketsMFJ', null, [98_900, 613_700])).changes)
      .toEqual(['0%→15% breakpoint — → $98,900', '15%→20% breakpoint — → $613,700'])
  })

  it('labels every legally sourced key and describes each one without throwing', () => {
    const { entries } = migrateFigures(stored2026(), { figures: true, baselineVintage: 2026 }, CTX)
    expect(entries).toHaveLength(44)
    for (const key of LEGALLY_SOURCED_DEFAULT_KEYS) {
      const def = FIGURE_LABELS[key]
      expect(def, key).toBeDefined()
      const value = CURRENT_YEAR_DEFAULTS[key]
      if (Array.isArray(value)) expect(def!.positions, key).toHaveLength(value.length)
      else expect(def!.positions, key).toBeUndefined()
    }
    for (const e of entries) {
      const text = describeEntry(e)
      expect(text.label).toBe(FIGURE_LABELS[e.key]!.label)
      expect(text.changes.length).toBeGreaterThan(0)
      for (const c of text.changes) expect(c).toMatch(/→/)
    }
  })
})

describe('dueRuleNotes', () => {
  const NOTES = { 2026: [], 2027: ['a'], 2028: ['b'] }

  it('returns every note newer than the baseline up to the vintage, oldest first', () => {
    expect(dueRuleNotes(2026, 2028, NOTES)).toEqual(['a', 'b'])
    expect(dueRuleNotes(2027, 2028, NOTES)).toEqual(['b'])
    expect(dueRuleNotes(2028, 2028, NOTES)).toEqual([])
    expect(dueRuleNotes(0, 2027, NOTES)).toEqual(['a'])
  })

  it('returns nothing for a null baseline', () => {
    expect(dueRuleNotes(null, 2028, NOTES)).toEqual([])
  })
})

describe('stateLine', () => {
  const BUMP_CTX: FigureMigrationContext = { ...CTX, vintage: 2026, defaultsByYear: { 2026: CURRENT_YEAR_DEFAULTS }, currentDefaults: CURRENT_YEAR_DEFAULTS }
  const unedited = (code: StateCode) => materializeStateSnapshot(code, STATE_INCOME_TAX_TABLE, 2026)
  const edited = (code: StateCode) => editStateTaxFigure(unedited(code), 'single', { kind: 'deduction' }, 9_999)

  it('fires on a state-table bump alone and names the state only when its row differs', () => {
    const before = stored2026()
    const { entries } = migrateFigures(before, { figures: false, baselineVintage: 2026 }, BUMP_CTX)
    expect(entries).toEqual([])
    const ca = stateLine(before.stateTaxSelection, 2026, BUMP_CTX)!
    expect(ca).toBe("Some state income tax tables changed for 2027, including California's.")

    const ny = stateLine(unedited('NY'), 2026, BUMP_CTX)!
    expect(ny).toBe('Some state income tax tables changed for 2027.')
  })

  it('says an edited snapshot was left as it is, naming the state on the same rule', () => {
    const ca = stateLine(edited('CA'), 2026, BUMP_CTX)!
    expect(ca).toContain('California')
    expect(ca).toContain('Your edited state tax figures were left as they are.')

    const ny = stateLine(edited('NY'), 2026, BUMP_CTX)!
    expect(ny).not.toContain('New York')
    expect(ny).toContain('Your edited state tax figures were left as they are.')
  })

  it('never lists other states', () => {
    const line = stateLine(unedited('CA'), 2026, BUMP_CTX)!
    for (const code of Object.keys(STATE_INCOME_TAX_TABLE) as StateCode[]) {
      if (code !== 'CA') expect(line).not.toContain(STATE_INCOME_TAX_TABLE[code].name)
    }
  })

  it('gives custom and unset users the generic line only with a known previous table year', () => {
    for (const sel of ['custom', null, undefined] as const) {
      expect(stateLine(sel, 2026, BUMP_CTX)).toBe('Some state income tax tables changed for 2027.')
      expect(stateLine(sel, null, BUMP_CTX)).toBeNull()
    }
  })

  it('shows no line without a previous table year or when the table did not advance', () => {
    expect(stateLine(unedited('CA'), null, BUMP_CTX)).toBeNull()
    expect(stateLine(unedited('NY'), 2027, BUMP_CTX)).toBeNull()
  })

  it('names a same-year content change to an unedited snapshot, and stays quiet for an edited one', () => {
    expect(stateLine(unedited('CA'), 2027, BUMP_CTX)).toBe("California's state income tax figures were updated to the current table.")
    expect(stateLine(edited('CA'), 2027, BUMP_CTX)).toBeNull()
  })
})
