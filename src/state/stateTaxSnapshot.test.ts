import { describe, it, expect } from 'vitest'
import {
  materializeStateSnapshot,
  selectState,
  selectCustom,
  selectedStateCode,
  isStateTaxSnapshot,
  restoreBundledState,
  adoptBundledYear,
  editStateTaxFigure,
  isStateTaxEdited,
  isStateTaxStale,
  needsDiscardConfirm,
  planStateTaxChange,
  settlePendingStateTaxChange,
} from './stateTaxSnapshot'
import { STATE_INCOME_TAX_TABLE, STATE_TAX_TABLE_YEAR } from '../constants/stateIncomeTax'
import { DEF } from './defaults'
import { TAB_KEYS } from '../tabs/inputFields'
import topBarSource from '../components/TopBar.tsx?raw'
import type { FireInputs, StateCode, StateTaxFigures, StateTaxSnapshot } from '../types/index'

const bumped = (): Record<StateCode, { figures: StateTaxFigures }> => {
  const t = {} as Record<StateCode, { figures: StateTaxFigures }>
  for (const code of Object.keys(STATE_INCOME_TAX_TABLE) as StateCode[]) {
    const f = STATE_INCOME_TAX_TABLE[code].figures
    t[code] = { figures: { ...f, mfj: { ...f.mfj, deduction: f.mfj.deduction + 1 } } }
  }
  return t
}

describe('credit fields', () => {
  it('are copied into figures and base as independent objects', () => {
    const snap = materializeStateSnapshot('OR')
    expect(snap.figures.single).toMatchObject({ credit: 263, creditAgiCap: 100_000, federalTaxSubtraction: { cap: 8_750, phaseOutOver: 125_000, stepWidth: 5_000 } })
    expect(snap.base).toEqual(snap.figures)
    snap.figures.single.federalTaxSubtraction!.cap = 1
    expect(snap.base.single.federalTaxSubtraction!.cap).toBe(8_750)
    expect(STATE_INCOME_TAX_TABLE.OR.figures.single.federalTaxSubtraction!.cap).toBe(8_750)
    const ut = materializeStateSnapshot('UT')
    ut.figures.mfj.creditPhaseOut!.rate = 0
    expect(ut.base.mfj.creditPhaseOut!.rate).toBe(0.013)
    ut.figures.single.socialSecurityCredit!.phaseOutOver = 1
    expect(ut.base.single.socialSecurityCredit).toEqual({ phaseOutOver: 54_000, phaseOutRate: 0.025 })
    expect(isStateTaxEdited(ut)).toBe(true)
  })

  it('make a snapshot read as edited when any one changes', () => {
    const fresh = () => materializeStateSnapshot('OR')
    for (const change of [
      (s: StateTaxSnapshot) => { s.figures.single.credit = 0 },
      (s: StateTaxSnapshot) => { s.figures.mfj.creditAgiCap = 1 },
      (s: StateTaxSnapshot) => { s.figures.single.federalTaxSubtraction!.stepWidth = 1 },
      (s: StateTaxSnapshot) => { delete s.figures.single.federalTaxSubtraction },
    ]) {
      const snap = fresh()
      change(snap)
      expect(isStateTaxEdited(snap)).toBe(true)
    }
    const ut = materializeStateSnapshot('UT')
    ut.figures.single.creditPhaseOut!.over = 1
    expect(isStateTaxEdited(ut)).toBe(true)
    expect(isStateTaxEdited(materializeStateSnapshot('OR'))).toBe(false)
    for (const key of ['over', 'rate', 'floor'] as const) {
      const wi = materializeStateSnapshot('WI')
      wi.figures.mfj.deductionPhaseOut![key] = 5
      expect(isStateTaxEdited(wi)).toBe(true)
      expect(wi.base.mfj.deductionPhaseOut![key]).not.toBe(5)
    }
  })

  it('an older snapshot without them is valid, unedited and adopts the bundled credit rows when stale', () => {
    const old = materializeStateSnapshot('CA')
    old.tableYear = STATE_TAX_TABLE_YEAR - 1
    for (const side of [old.figures, old.base]) {
      side.single = { brackets: side.single.brackets, deduction: 21_006 }
      side.mfj = { brackets: side.mfj.brackets, deduction: 42_012 }
    }
    expect(isStateTaxSnapshot(old)).toBe(true)
    expect(isStateTaxEdited(old)).toBe(false)
    const adopted = adoptBundledYear(old) as StateTaxSnapshot
    expect(adopted.tableYear).toBe(STATE_TAX_TABLE_YEAR)
    expect(adopted.figures.single).toMatchObject({ deduction: 5_900, credit: 158 })
    expect(adopted.figures.mfj).toMatchObject({ deduction: 11_800, credit: 316 })
  })

  it('an edited older snapshot keeps its figures and is re-based on the credit rows', () => {
    const old = materializeStateSnapshot('CA')
    old.tableYear = STATE_TAX_TABLE_YEAR - 1
    for (const side of [old.figures, old.base]) side.single = { brackets: side.single.brackets, deduction: 21_006 }
    const edited = editStateTaxFigure(old, 'single', { kind: 'deduction' }, 25_000) as StateTaxSnapshot
    const adopted = adoptBundledYear(edited) as StateTaxSnapshot
    expect(adopted.figures.single).toEqual({ brackets: old.figures.single.brackets, deduction: 25_000 })
    expect(adopted.base.single).toMatchObject({ deduction: 5_900, credit: 158 })
    expect(isStateTaxEdited(adopted)).toBe(true)
  })

  it('an edit keeps the schedule\'s credit fields', () => {
    const edited = editStateTaxFigure(materializeStateSnapshot('UT'), 'single', { kind: 'deduction' }, 100) as StateTaxSnapshot
    expect(edited.figures.single).toMatchObject({ deduction: 100, credit: 966, creditPhaseOut: { over: 18_213, rate: 0.013 } })
  })
})

describe('retirement exclusion', () => {
  it('is copied into figures and base as independent objects', () => {
    const snap = materializeStateSnapshot('NY')
    expect(snap.figures.retirementExclusion).toEqual({ minAge: 59.5, perPerson: 20_000 })
    expect(snap.base).toEqual(snap.figures)
    snap.figures.retirementExclusion!.perPerson = 1
    expect(snap.base.retirementExclusion!.perPerson).toBe(20_000)
    expect(STATE_INCOME_TAX_TABLE.NY.figures.retirementExclusion!.perPerson).toBe(20_000)
    expect(materializeStateSnapshot('PA').figures.retirementExclusion).toEqual({ minAge: 59.5 })
    expect(materializeStateSnapshot('TX').figures.retirementExclusion).toBeUndefined()
  })

  it('makes a snapshot read as edited when it changes or is removed', () => {
    for (const change of [
      (s: StateTaxSnapshot) => { s.figures.retirementExclusion!.perPerson = 10_000 },
      (s: StateTaxSnapshot) => { s.figures.retirementExclusion!.minAge = 65 },
      (s: StateTaxSnapshot) => { delete s.figures.retirementExclusion },
    ]) {
      const snap = materializeStateSnapshot('NY')
      change(snap)
      expect(isStateTaxEdited(snap)).toBe(true)
    }
    const pa = materializeStateSnapshot('PA')
    pa.figures.retirementExclusion!.perPerson = 5_000
    expect(isStateTaxEdited(pa)).toBe(true)
    expect(isStateTaxEdited(materializeStateSnapshot('PA'))).toBe(false)
  })

  it('an older unedited snapshot without it is valid and adopts the bundled exclusion when stale', () => {
    const old = materializeStateSnapshot('PA')
    old.tableYear = STATE_TAX_TABLE_YEAR - 1
    delete old.figures.retirementExclusion
    delete old.base.retirementExclusion
    expect(isStateTaxSnapshot(old)).toBe(true)
    expect(isStateTaxEdited(old)).toBe(false)
    const adopted = adoptBundledYear(old) as StateTaxSnapshot
    expect(adopted.figures.retirementExclusion).toEqual({ minAge: 59.5 })
    expect(isStateTaxEdited(adopted)).toBe(false)
  })

  it('an edit to a bracket keeps the exclusion', () => {
    const edited = editStateTaxFigure(materializeStateSnapshot('NY'), 'single', { kind: 'deduction' }, 100) as StateTaxSnapshot
    expect(edited.figures.retirementExclusion).toEqual({ minAge: 59.5, perPerson: 20_000 })
  })
})

describe('materializeStateSnapshot', () => {
  it('stamps the state, the bundle year, and equal figures/base copies', () => {
    const snap = materializeStateSnapshot('CA')
    expect(snap.state).toBe('CA')
    expect(snap.tableYear).toBe(STATE_TAX_TABLE_YEAR)
    expect(snap.figures).toEqual(STATE_INCOME_TAX_TABLE.CA.figures)
    expect(snap.base).toEqual(snap.figures)
  })

  it('deep-copies so mutating the snapshot never touches the bundle or its own base', () => {
    const snap = materializeStateSnapshot('CA')
    snap.figures.mfj.brackets[0]!.rate = 0.5
    snap.figures.mfj.deduction = 1
    expect(STATE_INCOME_TAX_TABLE.CA.figures.mfj.brackets[0]!.rate).toBe(0.01)
    expect(snap.base.mfj.brackets[0]!.rate).toBe(0.01)
    expect(snap.figures).not.toBe(snap.base)
  })

  it('stamps an injected table year', () => {
    expect(materializeStateSnapshot('TX', STATE_INCOME_TAX_TABLE, 2027).tableYear).toBe(2027)
  })
})

describe('selectState', () => {
  it.each([null, undefined, 'custom'] as const)('materializes from the bundle when current is %s', cur => {
    const snap = selectState(cur, 'MN')
    expect(snap).toEqual(materializeStateSnapshot('MN'))
  })

  it('re-selecting the same state returns the identical object, edits intact', () => {
    const snap = materializeStateSnapshot('CA')
    snap.figures.single.deduction = 123
    expect(selectState(snap, 'CA')).toBe(snap)
  })

  it('switching state discards the old snapshot and materializes from the injected bundle', () => {
    const edited = materializeStateSnapshot('CA')
    edited.figures.single.deduction = 123
    const next = selectState(edited, 'MN', bumped(), 2027)
    expect(next.state).toBe('MN')
    expect(next.tableYear).toBe(2027)
    expect(next.figures.mfj.deduction).toBe(STATE_INCOME_TAX_TABLE.MN.figures.mfj.deduction + 1)
    expect(next.figures).toEqual(next.base)
  })
})

describe('selectCustom / selectedStateCode / isStateTaxSnapshot', () => {
  it("selectCustom returns the distinct 'custom' value, not null", () => {
    expect(selectCustom()).toBe('custom')
  })

  it('reads the state code from a snapshot and treats every non-snapshot as unset', () => {
    expect(selectedStateCode(materializeStateSnapshot('UT'))).toBe('UT')
    expect(selectedStateCode('custom')).toBeNull()
    expect(selectedStateCode(null)).toBeNull()
    expect(selectedStateCode(undefined)).toBeNull()
  })

  it('type-guards only snapshot objects', () => {
    expect(isStateTaxSnapshot(materializeStateSnapshot('TX'))).toBe(true)
    expect(isStateTaxSnapshot('custom')).toBe(false)
    expect(isStateTaxSnapshot(null)).toBe(false)
    expect(isStateTaxSnapshot(undefined)).toBe(false)
  })
})

const NEWER_YEAR = STATE_TAX_TABLE_YEAR + 1

const olderSnapshot = (code: StateCode = 'CA'): StateTaxSnapshot => ({
  ...materializeStateSnapshot(code),
  tableYear: STATE_TAX_TABLE_YEAR - 1,
})

const edited = (code: StateCode = 'CA'): StateTaxSnapshot => {
  const snap = materializeStateSnapshot(code)
  const next = editStateTaxFigure(snap, 'single', { kind: 'deduction' }, 999) as StateTaxSnapshot
  expect(next).not.toBe(snap)
  return next
}

describe('Household reset', () => {
  it('is what a Household reset writes: TAB_KEYS.hh carries the key and DEF holds null', () => {
    expect(TAB_KEYS.hh).toContain('stateTaxSelection')
    expect(DEF.stateTaxSelection).toBeNull()
    expect(topBarSource).toContain('[key, DEF[key]]')

    const inputs: FireInputs = { ...DEF, stateTaxSelection: materializeStateSnapshot('CA') }
    const after: FireInputs = { ...inputs }
    TAB_KEYS.hh!.forEach(key => { Object.assign(after, { [key]: DEF[key] }) })
    expect(after.stateTaxSelection).toBeNull()
  })
})

describe('restoreBundledState', () => {
  it('returns an edited snapshot to the current bundle', () => {
    const restored = restoreBundledState(edited('CA')) as StateTaxSnapshot
    expect(restored).toEqual(materializeStateSnapshot('CA'))
    expect(isStateTaxEdited(restored)).toBe(false)
  })

  it('re-materializes from an injected newer bundle and stamps its year', () => {
    const restored = restoreBundledState(olderSnapshot('MN'), bumped(), NEWER_YEAR) as StateTaxSnapshot
    expect(restored.tableYear).toBe(NEWER_YEAR)
    expect(restored.figures.mfj.deduction).toBe(STATE_INCOME_TAX_TABLE.MN.figures.mfj.deduction + 1)
    expect(restored.base).toEqual(restored.figures)
  })

  it.each([['custom', 'custom'], [null, null], [undefined, null]] as const)('leaves %s alone (undefined reads as null)', (cur, want) => {
    expect(restoreBundledState(cur)).toBe(want)
  })
})

describe('isStateTaxEdited / isStateTaxStale', () => {
  it('is edited only when figures differ from base', () => {
    const snap = materializeStateSnapshot('CA')
    expect(isStateTaxEdited(snap)).toBe(false)
    expect(isStateTaxEdited(edited())).toBe(true)
  })

  it('compares deeply, so an edit reverted to the bundled value is not edited', () => {
    const changed = editStateTaxFigure(materializeStateSnapshot('CA'), 'mfj', { kind: 'rate', index: 0 }, 0.05) as StateTaxSnapshot
    expect(isStateTaxEdited(changed)).toBe(true)
    expect(isStateTaxEdited(editStateTaxFigure(changed, 'mfj', { kind: 'rate', index: 0 }, 0.01))).toBe(false)
  })

  it('survives a JSON round-trip', () => {
    expect(isStateTaxEdited(JSON.parse(JSON.stringify(edited())))).toBe(true)
    expect(isStateTaxEdited(JSON.parse(JSON.stringify(materializeStateSnapshot('CA'))))).toBe(false)
  })

  it('is stale only when the snapshot year is behind the table year', () => {
    expect(isStateTaxStale(materializeStateSnapshot('CA'))).toBe(false)
    expect(isStateTaxStale(olderSnapshot())).toBe(true)
    expect(isStateTaxStale(materializeStateSnapshot('CA'), NEWER_YEAR)).toBe(true)
  })

  it.each([null, undefined, 'custom'] as const)('reports neither for %s', sel => {
    expect(isStateTaxEdited(sel)).toBe(false)
    expect(isStateTaxStale(sel)).toBe(false)
  })
})

describe('adoptBundledYear', () => {
  it('leaves a current snapshot untouched, edited or not', () => {
    const clean = materializeStateSnapshot('CA')
    const dirty = edited()
    expect(adoptBundledYear(clean)).toBe(clean)
    expect(adoptBundledYear(dirty)).toBe(dirty)
  })

  it('a newer bundle changes nothing until adopt runs, and other transitions do not adopt', () => {
    const snap = materializeStateSnapshot('MN')
    const before = JSON.stringify(snap)
    expect(selectState(snap, 'MN', bumped(), NEWER_YEAR)).toBe(snap)
    expect(adoptBundledYear(snap, bumped(), STATE_TAX_TABLE_YEAR)).toBe(snap)
    expect(JSON.stringify(snap)).toBe(before)
    expect(isStateTaxStale(snap, NEWER_YEAR)).toBe(true)
  })

  it('re-materializes a stale unedited snapshot from the newer bundle', () => {
    const snap = materializeStateSnapshot('MN')
    const adopted = adoptBundledYear(snap, bumped(), NEWER_YEAR) as StateTaxSnapshot
    expect(adopted.tableYear).toBe(NEWER_YEAR)
    expect(adopted.figures.mfj.deduction).toBe(snap.figures.mfj.deduction + 1)
    expect(adopted.figures).toEqual(adopted.base)
    expect(isStateTaxEdited(adopted)).toBe(false)
  })

  it('re-stamps a stale edited snapshot: edits kept, base replaced, still edited', () => {
    const snap = editStateTaxFigure(materializeStateSnapshot('MN'), 'single', { kind: 'deduction' }, 5_000) as StateTaxSnapshot
    const adopted = adoptBundledYear(snap, bumped(), NEWER_YEAR) as StateTaxSnapshot
    expect(adopted.tableYear).toBe(NEWER_YEAR)
    expect(adopted.state).toBe('MN')
    expect(adopted.figures).toEqual(snap.figures)
    expect(adopted.base.mfj.deduction).toBe(snap.base.mfj.deduction + 1)
    expect(adopted.base.single.deduction).toBe(STATE_INCOME_TAX_TABLE.MN.figures.single.deduction)
    expect(isStateTaxEdited(adopted)).toBe(true)
    expect(isStateTaxStale(adopted, NEWER_YEAR)).toBe(false)
  })

  it('a stale edit that matches the new bundle stops being edited', () => {
    const table = bumped()
    const snap = editStateTaxFigure(materializeStateSnapshot('MN'), 'mfj', { kind: 'deduction' }, table.MN.figures.mfj.deduction) as StateTaxSnapshot
    expect((adoptBundledYear(snap, table, NEWER_YEAR) as StateTaxSnapshot).tableYear).toBe(NEWER_YEAR)
    expect(isStateTaxEdited(adoptBundledYear(snap, table, NEWER_YEAR))).toBe(false)
  })

  it('a stored scenario snapshot is untouched by a table change and advances only through adopt', () => {
    const stored = JSON.parse(JSON.stringify(olderSnapshot('MN'))) as StateTaxSnapshot
    const before = JSON.stringify(stored)
    selectState(stored, 'MN', bumped(), NEWER_YEAR)
    expect(JSON.stringify(stored)).toBe(before)
    const advanced = adoptBundledYear(stored, bumped(), NEWER_YEAR) as StateTaxSnapshot
    expect(advanced.tableYear).toBe(NEWER_YEAR)
    expect(JSON.stringify(stored)).toBe(before)
  })

  it.each([['custom', 'custom'], [null, null], [undefined, null]] as const)('leaves %s alone (undefined reads as null)', (cur, want) => {
    expect(adoptBundledYear(cur, bumped(), NEWER_YEAR)).toBe(want)
  })
})

describe('editStateTaxFigure', () => {
  const ca = () => materializeStateSnapshot('CA')

  it('a valid rate edit changes only figures', () => {
    const snap = ca()
    const next = editStateTaxFigure(snap, 'mfj', { kind: 'rate', index: 2 }, 0.05) as StateTaxSnapshot
    expect(next.figures.mfj.brackets[2]).toEqual({ over: 54_314, rate: 0.05 })
    expect(next.figures.single).toEqual(snap.figures.single)
    expect(next.base).toEqual(snap.base)
    expect(next.state).toBe('CA')
    expect(next.tableYear).toBe(snap.tableYear)
    expect(isStateTaxEdited(next)).toBe(true)
  })

  it('a valid over edit inside its neighbours changes only figures', () => {
    const next = editStateTaxFigure(ca(), 'single', { kind: 'over', index: 3 }, 30_000) as StateTaxSnapshot
    expect(next.figures.single.brackets[3]).toEqual({ over: 30_000, rate: 0.06 })
    expect(next.base).toEqual(ca().base)
    expect(isStateTaxEdited(next)).toBe(true)
  })

  it('a valid deduction edit accepts zero and changes only figures', () => {
    const next = editStateTaxFigure(ca(), 'mfj', { kind: 'deduction' }, 0) as StateTaxSnapshot
    expect(next.figures.mfj.deduction).toBe(0)
    expect(next.tableYear).toBe(ca().tableYear)
    expect(isStateTaxEdited(next)).toBe(true)
  })

  it('accepts numeric strings from an input and trims them', () => {
    const next = editStateTaxFigure(ca(), 'mfj', { kind: 'deduction' }, ' 41000 ') as StateTaxSnapshot
    expect(next.figures.mfj.deduction).toBe(41_000)
  })

  it('never mutates the snapshot it was given', () => {
    const snap = ca()
    const before = JSON.stringify(snap)
    editStateTaxFigure(snap, 'mfj', { kind: 'rate', index: 0 }, 0.02)
    editStateTaxFigure(snap, 'single', { kind: 'over', index: 1 }, 12_000)
    expect(JSON.stringify(snap)).toBe(before)
  })

  it.each([
    ['blank string', ''],
    ['whitespace', '   '],
    ['non-numeric text', 'abc'],
    ['NaN', NaN],
    ['Infinity', Infinity],
    ['-Infinity', -Infinity],
    ['null', null],
    ['undefined', undefined],
  ] as const)('rejects %s for every target, returning the same snapshot', (_label, raw) => {
    const snap = ca()
    expect(editStateTaxFigure(snap, 'mfj', { kind: 'rate', index: 1 }, raw)).toBe(snap)
    expect(editStateTaxFigure(snap, 'mfj', { kind: 'over', index: 1 }, raw)).toBe(snap)
    expect(editStateTaxFigure(snap, 'mfj', { kind: 'deduction' }, raw)).toBe(snap)
  })

  it('rejects a negative value for every target', () => {
    const snap = ca()
    expect(editStateTaxFigure(snap, 'mfj', { kind: 'rate', index: 1 }, -0.01)).toBe(snap)
    expect(editStateTaxFigure(snap, 'mfj', { kind: 'over', index: 0 }, -1)).toBe(snap)
    expect(editStateTaxFigure(snap, 'mfj', { kind: 'deduction' }, -1)).toBe(snap)
  })

  it('rejects a rate of 1 or more but accepts 0', () => {
    const snap = ca()
    expect(editStateTaxFigure(snap, 'mfj', { kind: 'rate', index: 1 }, 1)).toBe(snap)
    expect(editStateTaxFigure(snap, 'mfj', { kind: 'rate', index: 1 }, 9.3)).toBe(snap)
    expect((editStateTaxFigure(snap, 'mfj', { kind: 'rate', index: 1 }, 0) as StateTaxSnapshot).figures.mfj.brackets[1]!.rate).toBe(0)
  })

  it('rejects an over that breaks strict ascending order against either neighbour', () => {
    const snap = ca()
    const b = snap.figures.mfj.brackets
    expect(editStateTaxFigure(snap, 'mfj', { kind: 'over', index: 2 }, b[1]!.over)).toBe(snap)
    expect(editStateTaxFigure(snap, 'mfj', { kind: 'over', index: 2 }, b[1]!.over - 1)).toBe(snap)
    expect(editStateTaxFigure(snap, 'mfj', { kind: 'over', index: 2 }, b[3]!.over)).toBe(snap)
    expect(editStateTaxFigure(snap, 'mfj', { kind: 'over', index: 2 }, b[3]!.over + 1)).toBe(snap)
    expect(editStateTaxFigure(snap, 'mfj', { kind: 'over', index: 2 }, b[1]!.over + 1)).not.toBe(snap)
    expect(editStateTaxFigure(snap, 'mfj', { kind: 'over', index: 2 }, b[3]!.over - 1)).not.toBe(snap)
  })

  it("keeps bracket 0's over editable, bounded only by 0 and the next bracket", () => {
    const snap = ca()
    const next = editStateTaxFigure(snap, 'mfj', { kind: 'over', index: 0 }, 5_000) as StateTaxSnapshot
    expect(next.figures.mfj.brackets[0]!.over).toBe(5_000)
    expect(editStateTaxFigure(snap, 'mfj', { kind: 'over', index: 0 }, snap.figures.mfj.brackets[1]!.over)).toBe(snap)
  })

  it('lets the last bracket rise without bound', () => {
    const snap = ca()
    const last = snap.figures.mfj.brackets.length - 1
    expect(editStateTaxFigure(snap, 'mfj', { kind: 'over', index: last }, 5_000_000)).not.toBe(snap)
  })

  it('rejects an out-of-range bracket index', () => {
    const snap = ca()
    expect(editStateTaxFigure(snap, 'mfj', { kind: 'rate', index: 99 }, 0.05)).toBe(snap)
    expect(editStateTaxFigure(snap, 'mfj', { kind: 'over', index: -1 }, 5)).toBe(snap)
    const tx = materializeStateSnapshot('TX')
    expect(editStateTaxFigure(tx, 'mfj', { kind: 'rate', index: 0 }, 0.05)).toBe(tx)
  })

  it('returns the same snapshot when the value is unchanged', () => {
    const snap = ca()
    expect(editStateTaxFigure(snap, 'mfj', { kind: 'deduction' }, snap.figures.mfj.deduction)).toBe(snap)
  })

  it.each([['custom', 'custom'], [null, null], [undefined, null]] as const)('returns %s unchanged on a non-snapshot (undefined reads as null)', (cur, want) => {
    expect(editStateTaxFigure(cur, 'mfj', { kind: 'deduction' }, 5)).toBe(want)
  })
})

describe('undefined reads as null across the helpers', () => {
  it('select materializes and selectedStateCode stays unset', () => {
    expect(selectState(undefined, 'CA')).toEqual(materializeStateSnapshot('CA'))
    expect(selectedStateCode(undefined)).toBeNull()
  })
})

describe('switching away from a snapshot', () => {
  const edited = (): StateTaxSnapshot => {
    const snap = materializeStateSnapshot('CA')
    return editStateTaxFigure(snap, 'mfj', { kind: 'deduction' }, snap.figures.mfj.deduction + 1000) as StateTaxSnapshot
  }

  it('only an edited snapshot needs a discard confirmation', () => {
    expect(needsDiscardConfirm(materializeStateSnapshot('CA'))).toBe(false)
    expect(needsDiscardConfirm(edited())).toBe(true)
    for (const sel of ['custom', null, undefined] as const) expect(needsDiscardConfirm(sel)).toBe(false)
  })

  it('an unedited snapshot, Custom or unset switches immediately', () => {
    for (const cur of [materializeStateSnapshot('CA'), 'custom', null, undefined] as const) {
      expect(planStateTaxChange(cur, 'TX')?.confirm).toBe(false)
      expect(planStateTaxChange(cur, 'custom')?.confirm).toBe(false)
    }
    expect(planStateTaxChange(materializeStateSnapshot('CA'), 'TX')?.selection).toEqual(materializeStateSnapshot('TX'))
  })

  it('an edited snapshot requires confirmation to another state or to Custom', () => {
    const cur = edited()
    expect(planStateTaxChange(cur, 'TX')?.confirm).toBe(true)
    expect(planStateTaxChange(cur, 'custom')).toEqual({ selection: 'custom', confirm: true })
  })

  it('re-picking the edited state is a no-op that needs no confirmation', () => {
    const cur = edited()
    const plan = planStateTaxChange(cur, 'CA')
    expect(plan?.confirm).toBe(false)
    expect(plan?.selection).toBe(cur)
  })

  it('ignores the placeholder and unknown values', () => {
    expect(planStateTaxChange(edited(), '')).toBeNull()
    expect(planStateTaxChange(edited(), 'ZZ')).toBeNull()
  })

  it('Keep writes nothing; Discard returns the new selection built from the bundle', () => {
    const cur = edited()
    expect(settlePendingStateTaxChange(cur, 'TX', 'keep')).toBeNull()
    expect(settlePendingStateTaxChange(cur, 'custom', 'keep')).toBeNull()
    expect(settlePendingStateTaxChange(cur, 'TX', 'discard')).toEqual(materializeStateSnapshot('TX'))
    expect(settlePendingStateTaxChange(cur, 'custom', 'discard')).toBe('custom')
    expect(settlePendingStateTaxChange(cur, '', 'discard')).toBeNull()
  })
})

describe('malformed snapshots (hand-edited or imported files)', () => {
  const full = materializeStateSnapshot('CA')
  const noBase = { state: 'CA', tableYear: STATE_TAX_TABLE_YEAR, figures: full.figures } as unknown as StateTaxSnapshot
  const unknown = { ...full, state: 'ZZ' } as unknown as StateTaxSnapshot
  const nonString = { ...full, state: { x: 1 } } as unknown as StateTaxSnapshot

  it('only a snapshot with figures, base, a state and a table year is a snapshot', () => {
    expect(isStateTaxSnapshot(full)).toBe(true)
    expect(isStateTaxSnapshot(noBase)).toBe(false)
    expect(isStateTaxSnapshot(nonString)).toBe(false)
    expect(isStateTaxSnapshot({ ...full, tableYear: NaN })).toBe(false)
    expect(isStateTaxSnapshot({ ...full, base: { ...full.base, mfj: { brackets: [], deduction: 'x' } } })).toBe(false)
  })

  it('a snapshot with no base reads as unset everywhere instead of throwing', () => {
    expect(() => isStateTaxEdited(noBase)).not.toThrow()
    expect(isStateTaxEdited(noBase)).toBe(false)
    expect(needsDiscardConfirm(noBase)).toBe(false)
    expect(selectedStateCode(noBase)).toBeNull()
    expect(planStateTaxChange(noBase, 'GA')?.confirm).toBe(false)
    expect(restoreBundledState(noBase)).toBe(noBase)
    expect(adoptBundledYear(noBase)).toBe(noBase)
  })

  it('a state code the bundled table does not know reads as no state, and nothing indexes the table with it', () => {
    expect(selectedStateCode(unknown)).toBeNull()
    expect(() => restoreBundledState(unknown)).not.toThrow()
    expect(restoreBundledState(unknown)).toBe(unknown)
    expect(() => adoptBundledYear({ ...unknown, tableYear: 1999 })).not.toThrow()
  })
})

