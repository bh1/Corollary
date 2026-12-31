import type { ProjectionRow } from '../types/index.js'

/** Dollars a year's draw may exceed the pot by before the year counts as short: absorbs cent rounding between rows. */
export const SHORTFALL_SLACK = 1

/** A portfolio replayed as two buckets, as the projection keeps them: invested money, and cash that earns nothing. */
export interface Pot { invested: number; cash: number }

export const potTotal = (pot: Pot): number => pot.invested + pot.cash

/** What the household holds as `row` ends. */
export function potAt(row: Pick<ProjectionRow, 'combined' | 'p1Cash' | 'p2Cash'>): Pot {
  const cash = Math.min(row.combined, Math.max(0, row.p1Cash || 0) + Math.max(0, row.p2Cash || 0))
  return { invested: row.combined - cash, cash }
}

/**
 * One year: `draw` comes out (a negative one goes in), then what is invested grows. As in the projection, cash pays only
 * what the invested money cannot, except `cashFirst`, the part of a home's down payment cash covered. Changes `pot`;
 * returns whether it could not cover the year.
 */
export function walkPot(pot: Pot, draw: number, growth: number, cashFirst = 0): boolean {
  const fromCash = Math.min(pot.cash, cashFirst)
  let invested = pot.invested - (draw - fromCash)
  let cash = pot.cash - fromCash
  if (invested < 0) {
    cash += invested
    invested = 0
  }
  pot.invested = Math.max(0, invested * growth)
  pot.cash = Math.max(0, cash)
  return cash < -SHORTFALL_SLACK
}
