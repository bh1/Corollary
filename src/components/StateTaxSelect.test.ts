import { describe, it, expect } from 'vitest'
import { createElement, type ReactElement } from 'react'
import { renderToString } from 'react-dom/server'
import { StateTaxSelect, StateTaxDiscardNotice } from './StateTaxSelect'
import selectSource from './StateTaxSelect.tsx?raw'
import { findKeyRenderer } from '../tabs/inputs/keyRenderers'
import { getSection } from '../tabs/inputs/sections'
import { lookupFieldTip, hasNonDefaultData, INVESTMENT_FIELDS } from '../tabs/inputFields'
import { DEF } from '../state/defaults'
import { materializeStateSnapshot, editStateTaxFigure } from '../state/stateTaxSnapshot'
import { STATE_INCOME_TAX_TABLE, STATE_TAX_TABLE_YEAR } from '../constants/stateIncomeTax'
import type { FireInputs, StateCode } from '../types/index'

const RATE_LABEL = 'State income tax rate (%)'

const render = (stateTaxSelection: FireInputs['stateTaxSelection'] | undefined): string =>
  renderToString(createElement(StateTaxSelect, {
    inputs: { ...DEF, stateTaxSelection } as FireInputs,
    update: () => {},
  }))

const codes = Object.keys(STATE_INCOME_TAX_TABLE) as StateCode[]

describe('StateTaxSelect rate row', () => {
  it.each([['null', null], ['undefined', undefined], ['custom', 'custom' as const]])('renders for %s', (_, sel) => {
    expect(render(sel)).toContain(RATE_LABEL)
  })

  it('is hidden once a state snapshot is selected', () => {
    expect(render(materializeStateSnapshot('CA'))).not.toContain(RATE_LABEL)
  })
})

describe('StateTaxSelect options and notes', () => {
  it('lists all 51 jurisdictions plus Custom, with only null/undefined showing the placeholder as picked', () => {
    const html = render('custom')
    expect(html.match(/<option/g)?.length).toBe(codes.length + 2)
    expect(html).toContain('Custom flat rate')
    expect(render(null)).toMatch(/<option value="" disabled=""[^>]*selected|<option value="" disabled="" selected/)
  })

  it('shows the unverified note only for an unverified state', () => {
    const unverified = codes.find(c => STATE_INCOME_TAX_TABLE[c].unverified)
    const verified = codes.find(c => !STATE_INCOME_TAX_TABLE[c].unverified)!
    if (unverified) expect(render(materializeStateSnapshot(unverified))).toContain('Unverified')
    expect(render(materializeStateSnapshot(verified))).not.toContain('Unverified')
  })

  it('shows a non-current taxYear note only when the row year differs from the table year', () => {
    const older = codes.find(c => STATE_INCOME_TAX_TABLE[c].taxYear !== STATE_TAX_TABLE_YEAR)
    const current = codes.find(c => STATE_INCOME_TAX_TABLE[c].taxYear === STATE_TAX_TABLE_YEAR)!
    if (older) expect(render(materializeStateSnapshot(older))).toContain(`are ${STATE_INCOME_TAX_TABLE[older].taxYear} figures`)
    expect(render(materializeStateSnapshot(current))).not.toContain('figures in the bundled table')
  })
})

describe('StateTaxSelect wiring', () => {
  it('transitions go through the snapshot helpers with one update() each', () => {
    expect(selectSource).toContain("from '../state/stateTaxSnapshot'")
    expect(selectSource.match(/update\('stateTaxSelection'/g)?.length).toBe(1)
    expect(selectSource.match(/pick\(/g)?.length).toBe(3)
  })

  it("the Inputs tab's stateTaxSelection entry renders the shared selector", () => {
    expect(getSection('filing')?.household.map(e => e.key)).toContain('stateTaxSelection')
    const el = findKeyRenderer('stateTaxSelection')?.rows({ inputs: DEF, update: () => {}, onNav: () => {} }, { cells: [{ at: 'all', key: 'stateTaxSelection' }] }) as ReactElement
    expect(el.type).toBe(StateTaxSelect)
  })
})

describe('StateTaxSelect discard confirmation', () => {
  const snap = materializeStateSnapshot('CA')
  const edited = editStateTaxFigure(snap, 'mfj', { kind: 'deduction' }, snap.figures.mfj.deduction + 1000)

  it('is not showing on first render, edited snapshot or not', () => {
    expect(render(edited)).not.toContain('Discard your edits')
    expect(render(snap)).not.toContain('Discard your edits')
  })

  it('the notice names the state and the target and offers Discard and Keep', () => {
    const html = renderToString(createElement(StateTaxDiscardNotice, { stateName: 'California', target: 'Texas', onSettle: () => {} }))
    expect(html).toContain('Discard your edits to California?')
    expect(html).toContain('Switching to Texas')
    expect(html).toMatch(/>Discard<\/button>/)
    expect(html).toMatch(/>Keep<\/button>/)
  })

  it('Discard and Keep each report their own decision', () => {
    expect(selectSource).toContain("onClick={() => onSettle('discard')}>Discard<")
    expect(selectSource).toContain("onClick={() => onSettle('keep')}>Keep<")
  })

  it('the Keep path writes nothing and the confirm gate precedes every write', () => {
    expect(selectSource).toContain('planStateTaxChange(selection, next)')
    expect(selectSource).toContain('if (plan.confirm) setPending(next)')
    expect(selectSource).toContain('settlePendingStateTaxChange(selection, pending, decision)')
    expect(selectSource).not.toContain('window.confirm')
  })
})

describe('state-tax field definitions', () => {
  it('both keys resolve a tip and stateTaxRate is no longer in INVESTMENT_FIELDS', () => {
    expect(lookupFieldTip('stateTaxRate')).toContain('only while no state is selected')
    expect(lookupFieldTip('stateTaxSelection')).toBeTruthy()
    expect(INVESTMENT_FIELDS.some(f => f.key === 'stateTaxRate')).toBe(false)
  })

  it('an unset selection is not "non-default data" whether null or undefined', () => {
    expect(hasNonDefaultData({ ...DEF, stateTaxSelection: undefined } as unknown as FireInputs, ['stateTaxSelection'])).toBe(false)
    expect(hasNonDefaultData({ ...DEF, stateTaxSelection: 'custom' }, ['stateTaxSelection'])).toBe(true)
  })
})
