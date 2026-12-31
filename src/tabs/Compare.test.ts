import { describe, it, expect } from 'vitest'
import { repairCompareSelection, MAX_COMPARE, summarizeProjection } from './Compare'
import { CURRENT_PLAN_ID, compareChoices } from './compare/rows'
import { inputDiffLines, stateSelectionLabel } from './compare/inputDiff'
import { calcProjection } from '../calc/engine'
import { withDerivedTaxRates } from '../calc/tax'
import { DEF } from '../state/defaults'
import { materializeStateSnapshot, editStateTaxFigure } from '../state/stateTaxSnapshot'
import { STATE_TAX_TABLE_YEAR } from '../constants/stateIncomeTax'
import { INPUT_GROUPS, VEHICLE_PREFIXES, sectionKeys } from './inputs/sections'
import type { FireInputs, ScenarioMeta } from '../types/index'

const scenario = (id: number, updatedAt = '2026-01-01'): ScenarioMeta => ({ id, name: `Scenario ${id}`, updatedAt })

describe('repairCompareSelection', () => {
  it('caps the comparison at three scenarios', () => {
    expect(MAX_COMPARE).toBe(3)
  })

  it('seeds the two most-recently-updated scenarios when starting empty', () => {
    const sorted = [scenario(3), scenario(1), scenario(2)]
    expect(repairCompareSelection([], sorted)).toEqual([3, 1])
  })

  it('leaves an already-valid selection untouched, by reference', () => {
    const sorted = [scenario(1), scenario(2), scenario(3)]
    const prev = [2, 3]
    expect(repairCompareSelection(prev, sorted)).toBe(prev)
  })

  it('keeps the chosen order rather than sorting by recency', () => {
    const sorted = [scenario(1), scenario(2), scenario(3)]
    const prev = [3, 1, 2]
    expect(repairCompareSelection(prev, sorted)).toBe(prev)
  })

  it('drops a deleted id and tops back up to two with the newest unselected', () => {
    const sorted = [scenario(1), scenario(2), scenario(3)]
    expect(repairCompareSelection([2, 99], sorted)).toEqual([2, 1])
  })

  it('never invents a live-plan id: a stray 0 is treated like any other missing id', () => {
    const sorted = [scenario(1), scenario(2)]
    expect(repairCompareSelection([0, 2], sorted)).toEqual([2, 1])
  })

  it('trims a selection longer than the cap and removes duplicates', () => {
    const sorted = [scenario(1), scenario(2), scenario(3), scenario(4)]
    expect(repairCompareSelection([1, 2, 3, 4], sorted)).toEqual([1, 2, 3])
    expect(repairCompareSelection([2, 2, 3], sorted)).toEqual([2, 3])
  })

  it('fills from the scenario being worked from, then the edited plan', () => {
    const sorted = [scenario(3), scenario(1), scenario(2)]
    const from = (edited: boolean) => ({ id: 1, name: 'Scenario 1', edited })
    expect(repairCompareSelection([], compareChoices(sorted, from(true)))).toEqual([1, CURRENT_PLAN_ID])
    expect(repairCompareSelection([], compareChoices(sorted, from(false)))).toEqual([1, 3])
    expect(repairCompareSelection([], compareChoices(sorted, null))).toEqual([3, 1])
    expect(repairCompareSelection([], compareChoices([scenario(1)], null))).toEqual([1, CURRENT_PLAN_ID])
    expect(repairCompareSelection([CURRENT_PLAN_ID, 99], compareChoices(sorted, null))).toEqual([CURRENT_PLAN_ID, 3])
    // The scenario worked from was deleted.
    expect(repairCompareSelection([], compareChoices([scenario(3)], from(true)))).toEqual([3, CURRENT_PLAN_ID])
  })

  it('returns whatever exists when fewer than two scenarios are saved', () => {
    expect(repairCompareSelection([], [])).toEqual([])
    expect(repairCompareSelection([], [scenario(1)])).toEqual([1])
  })
})

describe('stateSelectionLabel', () => {
  it('labels a snapshot with no base or an unknown state as not set, without throwing', () => {
    const { figures } = materializeStateSnapshot('CA')
    const noBase = { state: 'CA', tableYear: STATE_TAX_TABLE_YEAR, figures } as never
    expect(stateSelectionLabel({ ...base, stateTaxSelection: noBase })).toMatch(/^Not set/)
    const unknownState = { ...materializeStateSnapshot('CA'), state: { x: 1 } } as never
    expect(stateSelectionLabel({ ...base, stateTaxSelection: unknownState })).toMatch(/^Not set/)
  })

  const base = { ...DEF, stateTaxRate: 0.05 }

  it('shows the state code and table year for a snapshot', () => {
    expect(stateSelectionLabel({ ...base, stateTaxSelection: materializeStateSnapshot('CA') })).toBe(`CA · ${STATE_TAX_TABLE_YEAR}`)
  })

  it('marks a snapshot whose figures differ from its base as edited', () => {
    const snap = materializeStateSnapshot('CA')
    const edited = editStateTaxFigure(snap, 'mfj', { kind: 'rate', index: 0 }, 0.02)
    expect(stateSelectionLabel({ ...base, stateTaxSelection: edited })).toBe(`CA · ${STATE_TAX_TABLE_YEAR} · edited`)
  })

  it('shows the flat rate for Custom', () => {
    expect(stateSelectionLabel({ ...base, stateTaxSelection: 'custom' })).toBe('Custom 5.0%')
  })

  it('shows unset differently from Custom although they compute identically', () => {
    expect(stateSelectionLabel({ ...base, stateTaxSelection: null })).toBe('Not set (5.0%)')
    expect(stateSelectionLabel({ ...base, stateTaxSelection: undefined as unknown as null })).toBe('Not set (5.0%)')
  })

  const stateRow = (a: FireInputs, b: FireInputs) => inputDiffLines([a, b]).find((l) => l.key === 'stateTaxSelection')

  it('flags two snapshots of one state with different edited figures as differing although they read alike', () => {
    const snap = materializeStateSnapshot('CA')
    const a = editStateTaxFigure(snap, 'mfj', { kind: 'rate', index: 0 }, 0.02)
    const b = editStateTaxFigure(snap, 'mfj', { kind: 'rate', index: 0 }, 0.03)
    expect(stateRow({ ...base, stateTaxSelection: a }, { ...base, stateTaxSelection: b })!.cells[0]).toMatch(/details differ/)
    expect(stateRow({ ...base, stateTaxSelection: materializeStateSnapshot('CA') }, { ...base, stateTaxSelection: materializeStateSnapshot('CA') })).toBeUndefined()
  })

  it('still distinguishes Custom from unset, and two flat rates', () => {
    expect(stateRow({ ...base, stateTaxSelection: 'custom' }, { ...base, stateTaxSelection: null })).toBeDefined()
    expect(stateRow({ ...base, stateTaxSelection: 'custom', stateTaxRate: 0.04 }, { ...base, stateTaxSelection: 'custom', stateTaxRate: 0.05 })!.cells).toEqual(['Custom 4.0%', 'Custom 5.0%'])
  })
})

describe('inputDiffLines: every input the plans disagree on', () => {
  // Everything switched on, so no input is hidden behind its own switch.
  const on: FireInputs = {
    ...DEF, p2Enabled: 1, homeEnabled: 1, sepp72tEnabled: 1, ssCutEnabled: 1, acaMagiAuto: 0, rothMode: 'fill',
    p1BridgeEnabled: 1, p2BridgeEnabled: 1, p1BreakEnabled: 1, p2BreakEnabled: 1, p1LifeInsEnabled: 1, p2LifeInsEnabled: 1, p1RothConvertOn: 1, p2RothConvertOn: 1,
  }
  const changed = (v: unknown): unknown =>
    Array.isArray(v) ? [...v, { label: 'New', amount: 1, age: 50, startAge: 50, endAge: 51, person: 'p1' }] : typeof v === 'number' ? (v === 1 ? 0 : v + 1) : typeof v === 'string' ? `${v}x` : 'custom'
  const keys = INPUT_GROUPS.flatMap((g) => g.sections).flatMap((s) => [...sectionKeys(s, true), ...s.vehicle.flatMap((e) => VEHICLE_PREFIXES.map((v) => `${v}${e.key}`))].map(String))

  const OWNED_HOME_KEYS = ['homeValueToday', 'homeBalanceOwed', 'homeMonthlyPI', 'homeYearsLeft', 'homePmiMonthly']

  it('a change to any input on the Inputs tab shows', () => {
    const missed = [...new Set(keys)].filter((k) => {
      if (/^p[12]Name$/.test(k)) return false
      // The flat rate shows in the state row, which only a plan without a state uses; the move age shows once a move is set.
      // A home is entered either as a purchase or as it stands today, so each side's figures show in their own mode.
      const a: FireInputs = k === 'stateMoveAge' ? { ...on, stateMoveSelection: 'custom' as never } : OWNED_HOME_KEYS.includes(k) ? { ...on, homeOwnedNow: 1, homeValueToday: 420000, homeBalanceOwed: 390000 } : on
      return inputDiffLines([a, { ...a, [k]: changed(a[k as keyof FireInputs]) }]).length === 0
    })
    expect(missed).toEqual([])
  })

  it('equal plans, and plans that differ only in names, have no rows', () => {
    expect(inputDiffLines([on, { ...on }])).toEqual([])
    expect(inputDiffLines([on, { ...on, p1Name: 'Robin' }])).toEqual([])
  })

  it('an expense moved to another age shows, with both ages', () => {
    const at = (age: number): FireInputs => ({ ...on, lifeExpenses: [{ label: 'Roof', amount: 20000, age, person: 'p1' }] })
    expect(inputDiffLines([at(40), at(60)])).toEqual([expect.objectContaining({ key: 'lifeExpenses', cells: ['1 expense, $20,000 total (Roof 40)', '1 expense, $20,000 total (Roof 60)'] })])
  })

  it('names the person, and shows a dash for a partner or a feature the plan does not have', () => {
    const named = { ...on, p1Name: 'Robin', p2Name: 'Lee', p2Salary: 90000 }
    const line = (a: FireInputs, b: FireInputs, key: string) => inputDiffLines([a, b]).find((l) => l.key === key)
    expect(line(named, { ...named, p1RetireAge: 61 }, 'p1RetireAge')!.label).toMatch(/^Robin: /)
    expect(line(named, { ...named, p2Enabled: 0 }, 'p2Salary')!.cells).toEqual(['$90,000', '—'])
    const bought = { ...on, homePurchasePrice: 400000 }, owned: FireInputs = { ...bought, homeOwnedNow: 1, homeValueToday: 420000, homeBalanceOwed: 390000 }
    expect(line(bought, owned, 'homeOwnedNow')!.cells).toEqual(['No', 'Yes'])
    expect(line(bought, owned, 'homeValueToday')!.cells).toEqual(['—', '$420,000'])
    expect(line({ ...on, homePurchasePrice: 400000 }, { ...on, homePurchasePrice: 300000, homeEnabled: 0 }, 'homePurchasePrice')!.cells).toEqual(['$400,000', '—'])
  })

  it('an input behind a switch that is off in every plan is not a difference', () => {
    const off: FireInputs = { ...on, homeEnabled: 0 }
    expect(inputDiffLines([{ ...off, homePurchasePrice: 400000 }, { ...off, homePurchasePrice: 300000 }])).toEqual([])
  })
})

describe('summarizeProjection lifetime taxes', () => {
  const inputs = (sel: FireInputs['stateTaxSelection']): FireInputs =>
    withDerivedTaxRates({
      ...DEF,
      p1Name: 'Alex', p1BirthYear: new Date().getFullYear() - 45, p1Age: 45, p1RetireAge: 55, p1LifeExp: 90,
      p1Salary: 150000, p1Trad401kBalance: 900000, p1TaxableBalance: 500000, annualSpend: 70000,
      p2Enabled: 0, rothConvertAmt: 40000, rothConvertStartAge: 55, rothConvertEndAge: 62, stateTaxSelection: sel,
    })

  it('adds addlStateTax for a real state', () => {
    const I = inputs(materializeStateSnapshot('CA'))
    const proj = calcProjection(I)
    const addl = proj.reduce((s, r) => s + r.addlStateTax, 0)
    const preChange = proj.reduce((s, r) => s + r.ordinaryTax + r.ltcgTax + r.ssTax + r.niit + r.convTaxCost, 0)
    expect(addl).toBeGreaterThan(0)
    expect(summarizeProjection(I).lifetimeTaxes).toBeCloseTo(preChange + addl, 6)
  })

  it('leaves Custom unchanged because addlStateTax is exactly 0', () => {
    const I = inputs('custom')
    const proj = calcProjection(I)
    expect(proj.every((r) => r.addlStateTax === 0)).toBe(true)
    const preChange = proj.reduce((s, r) => s + r.ordinaryTax + r.ltcgTax + r.ssTax + r.niit + r.convTaxCost, 0)
    expect(summarizeProjection(I).lifetimeTaxes).toBe(preChange)
  })
})
