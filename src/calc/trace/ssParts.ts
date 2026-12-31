import type { CalcInputs } from '../../types/index.js'
import { fraFor, optimalClaimRow, ownBenefitFactor, pricedClaimAge, ssPIAParts } from '../ss.js'
import { ssClaimSweepForPlan } from '../ssSweep.js'
import type { TraceNode } from './types.js'

type Who = 'p1' | 'p2'
const nameOf = (I: CalcInputs, w: Who): string => (w === 'p1' ? I.p1Name : I.p2Name) || (w === 'p1' ? 'Person 1' : 'Person 2')

/**
 * Your own-benefit factor at a claiming age: 1 at full retirement age, falling 5/9% a month for the
 * first 36 months early and 5/12% after, rising 2/3% a month after FRA until 70. SSA's schedule is not a
 * constant in the app, so the rates are in the formula and the months it counts are one derived row.
 */
function factorNode(I: CalcInputs, who: Who, age: number, id: string, monthsFrom: (keyof CalcInputs)[], monthsNote: string, opaque = false): TraceNode {
  const fra = fraFor(I, who)
  const months = Math.round((pricedClaimAge(age) - fra) * 12)
  const value = ownBenefitFactor(age, fra)
  if (months >= 0) {
    const credit = Math.min(months, Math.round((70 - fra) * 12))
    return {
      id, label: `Benefit as a share of PIA at ${age}`, value, format: 'factor',
      formula: '1 + {0} × (2 ÷ 3 ÷ 100)', compute: ([c]) => 1 + c * (2 / 3 / 100), tolerance: 1e-9,
      note: 'Delayed credits of 2/3% a month past full retirement age, until 70',
      children: [{ id: `${id}Months`, label: 'Months of delayed credit', value: credit, format: 'count', source: { kind: 'derived', from: monthsFrom, note: monthsNote }, opaque }],
    }
  }
  const early = -months
  return {
    id, label: `Benefit as a share of PIA at ${age}`, value, format: 'factor',
    formula: '1 − min({0}, 36) × (5 ÷ 9 ÷ 100) − max(0, {0} − 36) × (5 ÷ 12 ÷ 100)',
    compute: ([m]) => 1 - Math.min(m, 36) * (5 / 9 / 100) - Math.max(0, m - 36) * (5 / 12 / 100), tolerance: 1e-9,
    note: 'Reduced 5/9% a month for the first 36 months before full retirement age, then 5/12% a month',
    children: [{ id: `${id}Months`, label: 'Months before full retirement age', value: early, format: 'count', source: { kind: 'derived', from: monthsFrom, note: monthsNote }, opaque }],
  }
}

/** The PIA the optimizer back-calculates: the benefit you entered, undone by the factor for the age you entered it at. */
export function ssPIANode(I: CalcInputs, who: Who, rounded: boolean, idp = ''): TraceNode {
  const P = ssPIAParts(I, who)
  const claimKey = `${who}SSAge` as keyof CalcInputs
  const birthKey = `${who}BirthYear` as keyof CalcInputs
  const fra = P.fra
  return {
    id: `${idp}pia`, label: `${nameOf(I, who)}'s benefit at full retirement age (PIA)`, value: rounded ? P.piaRounded : P.pia, format: 'dollar',
    formula: '{0} ÷ {1}', compute: ([b, f]) => { const v = f > 0 ? b / f : b; return rounded ? Math.round(v) : v }, tolerance: rounded ? 0.51 : 1e-6 * Math.max(1, P.pia),
    note: `The benefit you entered is for claiming at ${P.claimAge}; full retirement age is ${fra.toFixed(2)}, from the birth year`,
    dependsOn: [birthKey],
    children: [
      { id: `${idp}stored`, label: 'Benefit entered', value: P.stored, format: 'dollar', source: { kind: 'input', key: `${who}SS` } },
      factorNode(I, who, P.claimAge, `${idp}storedFactor`, [claimKey, birthKey], `${nameOf(I, who)} claims at ${P.claimAge}, full retirement age is ${fra.toFixed(2)}`),
    ],
  }
}

/** What the optimal claiming age pays a year: the PIA times the factor at the age with the highest lifetime total. */
export function ssAtOptimalNode(I: CalcInputs, who: Who): TraceNode {
  const opt = optimalClaimRow(ssClaimSweepForPlan(I, who))
  const claimKey = `${who}SSAge` as keyof CalcInputs
  const birthKey = `${who}BirthYear` as keyof CalcInputs
  const lifeKey = `${who}LifeExp` as keyof CalcInputs
  if (!opt) {
    return {
      id: 'atOptimal', label: `${nameOf(I, who)}'s benefit at the optimal claiming age`, value: NaN, format: 'dollar',
      source: { kind: 'derived', from: [`${who}SS` as keyof CalcInputs, claimKey, lifeKey], note: 'Enter a benefit, a claiming age and a life expectancy to see the optimizer' }, opaque: true,
    }
  }
  return {
    id: 'atOptimal', label: `${nameOf(I, who)}'s benefit at ${opt.age}`, value: opt.annual, format: 'dollar',
    formula: 'round({0} × {1})', compute: ([pia, f]) => Math.round(pia * f), tolerance: 0.51,
    note: `${opt.age} is the claiming age with the highest lifetime total through age ${who === 'p1' ? I.p1LifeExp : I.p2LifeExp}`,
    children: [
      ssPIANode(I, who, false),
      factorNode(I, who, opt.age, 'optFactor', [birthKey, lifeKey, claimKey, 'p1SS', 'p2SS', 'p1SSAge', 'p2SSAge', 'p2Enabled'], `The optimal age is the one with the highest lifetime total, which depends on life expectancy and, for a couple, the other partner's claiming`, true),
    ],
  }
}
