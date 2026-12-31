import { describe, it, expect } from 'vitest'
import { calcProjection, calcBridgeAdjustedFireTarget, fireNumParts } from './engine'
import { survivorYear } from './survivor'
import { stateMoveIndex, withDerivedTaxRates, withStateAt } from './tax'
import { BASE } from './__fixtures__/baseInputs'
import { materializeStateSnapshot } from '../state/stateTaxSnapshot'
import { yearOf } from '../utils/calendar'
import type { FireInputs, ProjectionRow } from '../types'

describe('state residency change', () => {
  const CA = materializeStateSnapshot('CA');
  const TX = materializeStateSnapshot('TX');
  const home: FireInputs = { ...BASE, stateTaxSelection: CA };
  const moveAt = (age: number, to = TX): FireInputs => ({ ...home, stateMoveAge: age, stateMoveSelection: to });
  const idx = 25;
  const moving = moveAt((BASE.p1Age || 0) + idx);

  it('finds the first moved year from the primary age, and is inert without a later age or a state', () => {
    expect(stateMoveIndex(moving)).toBe(idx);
    expect(stateMoveIndex(moveAt(BASE.p1Age || 0))).toBeNull();
    expect(stateMoveIndex(moveAt(0))).toBeNull();
    expect(stateMoveIndex({ ...moving, stateMoveSelection: null })).toBeNull();
    expect(withStateAt(moving, idx - 1).stateTaxSelection).toBe(CA);
    expect(withStateAt(moving, idx).stateTaxSelection).toBe(TX);
  });

  it('leaves the years before the move exactly as without it and taxes later years by the new state', () => {
    const stay = calcProjection(home);
    const go = calcProjection(moving);
    expect(go.slice(0, idx)).toEqual(stay.slice(0, idx));
    const tax = (rows: ProjectionRow[]) => rows.slice(idx).reduce((s, r) => s + r.ordinaryTax + r.addlStateTax, 0);
    expect(tax(go)).toBeLessThan(tax(stay));
    expect(go.slice(idx).every(r => r.addlStateTax === 0)).toBe(true);
  });

  it('a move to the same state, an age not after today, or no state picked changes nothing', () => {
    const stay = calcProjection(home);
    expect(calcProjection(moveAt((BASE.p1Age || 0) + idx, CA))).toEqual(stay);
    expect(calcProjection(moveAt(BASE.p1Age || 0))).toEqual(stay);
    expect(calcProjection({ ...moving, stateMoveSelection: null })).toEqual(stay);
  });

  it('a survivor year after the move is taxed by the moved-to state', () => {
    const f = { spend: 60000, hc: 8000, ss: 30000, pension: 0, survAge: 80, year: yearOf(BASE) + idx + 5, yearsFromToday: idx + 5, pretaxShare: 0.8, medicare: true };
    expect(survivorYear(moving, f)).toEqual(survivorYear({ ...home, stateTaxSelection: TX }, f));
    expect(survivorYear(moving, { ...f, yearsFromToday: idx - 1 })).toEqual(survivorYear(home, { ...f, yearsFromToday: idx - 1 }));
  });
});

describe('FIRE target after a planned move', () => {
  const FL = materializeStateSnapshot('FL');
  const MN = materializeStateSnapshot('MN');
  // The app injects derived rates before any calc; a moved year re-derives them the same way.
  const home: FireInputs = withDerivedTaxRates({ ...BASE, stateTaxSelection: FL });
  const lateMove = (to = MN): FireInputs => ({ ...home, stateMoveAge: (BASE.p1RetireAge || 60) + 10, stateMoveSelection: to });

  it('a move to a state that taxes Social Security raises the steady-state SS tax cost', () => {
    expect(MN.figures.taxesSocialSecurity).toBe(true);
    expect(fireNumParts(lateMove()).ssTaxCost).toBeGreaterThan(fireNumParts(home).ssTaxCost);
  });

  it('a move to the same state leaves the target and the bridge unchanged', () => {
    expect(fireNumParts(lateMove(FL))).toEqual(fireNumParts(home));
    expect(calcBridgeAdjustedFireTarget(lateMove(FL))).toEqual(calcBridgeAdjustedFireTarget(home));
  });

  it('bridge years before the move keep the home state', () => {
    const atRetire = { ...home, stateMoveAge: BASE.p1RetireAge || 60, stateMoveSelection: MN };
    expect(calcBridgeAdjustedFireTarget(lateMove()).bridgePremium).toBeLessThanOrEqual(calcBridgeAdjustedFireTarget(atRetire).bridgePremium);
  });
});
