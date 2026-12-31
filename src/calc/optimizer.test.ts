import { describe, it, expect } from 'vitest';
import { MC_DEFAULT_SEED } from '../constants/financial.js';
import { singleLifeExpectancy } from './rmd.js';
import { calcSEPPAmortization } from './sepp.js';
import { withDerivedTaxRates } from './tax.js';
import { ssPIAParts, ownBenefitFactor, householdSSBenefits } from './ss.js';
import { calcProjection } from './projection.js';
import { calcMonteCarlo, calcMonteCarloRate, monteCarloSetup } from './montecarlo.js';
import { calcEarliestFIREMC, earliestSearchHorizon } from './analysis.js';
import { DEF } from '../state/defaults.js';
import type { Candidate, CandidateSet } from './optimizer/space.js';
import type { Confirmed, Scored } from './optimizer/search.js';
import { dollarMargin, SUCCESS_MARGIN } from './strategies.js';
import {
  CANDIDATE_KEYS, applyCandidate, ssClaimAges, ssClaimSet, retireAgeRange, retireSet, ssOptions, drawOptions,
  rothWindowOptions, rothOptions, needsEarlyAccess, seppSet, seppOptions, harvestOptions,
} from './optimizer/space.js';
import { checkInputValue } from '../state/sanitize.js';
import { evaluateCandidate } from './optimizer/evaluate.js';
import { stressReplay, sequenceStress, retireShift, shiftedSet, lifeExpectancyShift } from './optimizer/robustness.js';
import {
  earliestRetirement, maxSpending, spendSet, createSearch, gridAt, bestAt, eligible, rankScored, normalizeSet,
  optimize, pickWinner, legacyScreenFloor, CONFIRM_TOP,
} from './optimizer/search.js';
import { explainResult } from './optimizer/explain.js';
import { randomPlan } from './__fixtures__/randomPlan.js';
import type { FireInputs } from '../types/index.js';
import { BASE } from './__fixtures__/baseInputs.js';

describe('plan optimizer: candidate contract and Social Security claim rewrite', () => {
  const late = { ...BASE, p1Age: 55, p1BirthYear: 1971, p2Age: 53, p2BirthYear: 1973 } as FireInputs

  it('every candidate key is a real plan input, and its set is exactly what Apply writes', () => {
    for (const k of CANDIDATE_KEYS) expect(k in DEF, k).toBe(true)
    const set = { ...ssClaimSet(late, 'p1', 70), p1RetireAge: 60, acaTaxFreeFirst: 1 as const, retirementPretaxFirst: 0 as const }
    expect(Object.keys(set).every(k => (CANDIDATE_KEYS as readonly string[]).includes(k))).toBe(true)
    // Apply = the set written to the saved plan, then the app's usual derived-rate injection.
    const saved = JSON.parse(JSON.stringify({ ...late, ...set })) as FireInputs
    expect(calcProjection(applyCandidate(late, set))).toEqual(calcProjection(withDerivedTaxRates(saved)))
    for (const [k, v] of Object.entries(set)) if (typeof v === 'number') expect(checkInputValue(k, v).outcome, k).toBe('ok')
  })

  it('the current plan is the empty set and evaluates as the plan itself', () => {
    expect(ssClaimSet(late, 'p1', late.p1SSAge)).toEqual({})
    expect(calcProjection(applyCandidate(late, {}))).toEqual(calcProjection(withDerivedTaxRates(late)))
  })

  it('claim ages are whole years from 62 (or today), FRA rounded up, 67 and 70, plus the current one', () => {
    expect(ssClaimAges(late, 'p1')).toEqual([62, 67, 70])
    expect(ssClaimAges({ ...late, p1Age: 63, p1BirthYear: 1963 }, 'p1')).toEqual([63, 67, 70])
    expect(ssClaimAges({ ...late, p1Age: 68.4, p1BirthYear: 1958, p1SSAge: 70 }, 'p1')).toEqual([69, 70])
    expect(ssClaimAges({ ...late, p1Age: 58, p1BirthYear: 1959, p1SSAge: 65 }, 'p1')).toEqual([62, 65, 67, 70])
    expect(ssClaimAges({ ...late, p1SSAge: 64 }, 'p1')).toEqual([62, 64, 67, 70])
  })

  it('the claim dimension vanishes with no partner, no benefit, or a claim already started', () => {
    expect(ssClaimAges({ ...late, p2Enabled: 0 }, 'p2')).toEqual([])
    expect(ssClaimAges({ ...late, p1SS: 0 }, 'p1')).toEqual([])
    expect(ssClaimAges({ ...late, p1Age: 68, p1BirthYear: 1958 }, 'p1')).toEqual([])
  })

  it('moving the claim rewrites the benefit from the same PIA, so spousal and survivor amounts stay consistent', () => {
    const { pia, fra } = ssPIAParts(late, 'p1')
    const set = ssClaimSet(late, 'p1', 70)
    expect(set.p1SSAge).toBe(70)
    expect(set.p1SS).toBe(Math.round(pia * ownBenefitFactor(70, fra)))
    const moved = applyCandidate(late, set)
    expect(Math.abs(ssPIAParts(moved, 'p1').pia - pia)).toBeLessThan(1)
    // ssClaimSweep rewrites the same way (unrounded): the household's spousal top-up for P2 agrees within a dollar.
    const swept = { ...late, p1SS: pia * ownBenefitFactor(70, fra), p1SSAge: 70 } as FireInputs
    expect(Math.abs(householdSSBenefits(moved).p2.spousal - householdSSBenefits(swept).p2.spousal)).toBeLessThan(1)
    expect(Math.abs(householdSSBenefits(moved).p1.own - householdSSBenefits(swept).p1.own)).toBeLessThan(1)
  })
})

describe('plan optimizer: decision space', () => {
  const late = { ...BASE, p1Age: 55, p1BirthYear: 1971, p2Age: 53, p2BirthYear: 1973, p1RetireAge: 60, p2RetireAge: 60 } as FireInputs
  const noConversions = { ...late, p1RothConvertOn: 0, p2RothConvertOn: 0 } as FireInputs

  it('retirement ages run from today to the headline search horizon, P2 on the same calendar date', () => {
    expect(retireAgeRange(late)).toEqual({ lo: 55, hi: earliestSearchHorizon(late) })
    expect(retireAgeRange({ ...late, p1RetireAge: 50 })).toBeNull()
    expect(retireSet(late, 58)).toEqual({ p1RetireAge: 58, p2RetireAge: 56 })
    expect(retireSet({ ...late, p2RetireAge: 52 }, 58)).toEqual({ p1RetireAge: 58 })
    expect(retireSet({ ...late, p2Enabled: 0 }, 58)).toEqual({ p1RetireAge: 58 })
  })

  it('a retirement-age candidate scores exactly what the Dashboard headline search scores at that age', () => {
    const I = withDerivedTaxRates(late)
    const head = calcEarliestFIREMC(I, { n: 1000 })
    expect(head.age).not.toBeNull()
    expect(calcMonteCarloRate(applyCandidate(late, retireSet(late, head.age!)), 1000)).toBe(head.successRate)
  })

  it('claim-age and draw-order options lead with the current plan as an empty set', () => {
    const ss = ssOptions(late, 'p1')
    expect(ss[0].set).toEqual({})
    expect(ss.map(o => o.set.p1SSAge ?? late.p1SSAge).sort()).toEqual([62, 67, 70])
    expect(drawOptions(late)[0].set).toEqual({})
  })

  it('Roth windows are offsets from retirement, exclusive at the end, never before today, current first', () => {
    const opts = rothWindowOptions(noConversions, calcProjection(noConversions))
    expect(opts[0].set).toEqual({})
    expect(opts.length).toBeGreaterThan(1)
    for (const o of opts.slice(1)) {
      for (const who of ['p1', 'p2'] as const) {
        if (o.set[`${who}RothConvertOn`] !== 1) continue
        const start = o.set[`${who}RothConvertStartAge`]!, end = o.set[`${who}RothConvertEndAge`]!
        expect(start).toBeGreaterThanOrEqual(noConversions[`${who}RetireAge`])
        expect(start).toBeLessThanOrEqual(noConversions[`${who}RetireAge`] + 2)
        expect(end).toBeGreaterThan(start)
      }
    }
    expect(new Set(opts.map(o => JSON.stringify(o.set))).size).toBe(opts.length)
    // A person already past retirement starts no earlier than today.
    const retired = { ...noConversions, p1Age: 63, p1BirthYear: 1963, p1RetireAge: 60, p2Enabled: 0 } as FireInputs
    for (const o of rothWindowOptions(retired, calcProjection(retired)).slice(1)) expect(o.set.p1RothConvertStartAge).toBeGreaterThanOrEqual(63)
  })

  it('windows go only to the plan\'s own converters when it has some, and never to an absent partner', () => {
    const own = { ...late, p1RothConvertOn: 1, p1RothConvertStartAge: 60, p1RothConvertEndAge: 65, p2RothConvertOn: 0 } as FireInputs
    for (const o of rothWindowOptions(own, calcProjection(own)).slice(1)) expect(o.set.p2RothConvertOn).toBeUndefined()
    const single = { ...noConversions, p2Enabled: 0 } as FireInputs
    for (const o of rothWindowOptions(single, calcProjection(single))) expect(o.set.p2RothConvertOn).toBeUndefined()
    // A rule one of the plan's own converters cannot take (P2 already past their claim, so the claim end is before the start)
    // drops the candidate instead of leaving P2's old window on under a label that names only P1.
    const both = { ...late, p2Age: 68, p2BirthYear: 1958, p2RetireAge: 60, p2SSAge: 67, p1RothConvertOn: 1, p1RothConvertStartAge: 60, p1RothConvertEndAge: 65, p2RothConvertOn: 1, p2RothConvertStartAge: 68, p2RothConvertEndAge: 72 } as FireInputs
    const opts2 = rothWindowOptions(both, calcProjection(both)).slice(1)
    expect(opts2.length).toBeGreaterThan(0)
    for (const o of opts2) expect(o.set.p2RothConvertOn, o.id).toBe(1)
    expect(opts2.some(o => o.id.endsWith(':ss'))).toBe(false)
  })

  it('Roth strategies are built on the windowed plan, current first', () => {
    const window = rothWindowOptions(noConversions, calcProjection(noConversions))[1]
    const opts = rothOptions(applyCandidate(noConversions, window.set))
    expect(opts[0].set).toEqual({})
    expect(opts.some(o => o.set.rothMode === 'fill')).toBe(true)
  })

  it('SEPP is offered only when the plan pays an early-withdrawal penalty, sized from its own projection', () => {
    const early = {
      ...BASE, p2Enabled: 0, filingStatus: 'single', p1Age: 50, p1BirthYear: (BASE.currentYear || 0) - 50, p1RetireAge: 50, p1Salary: 0,
      p1Trad401kBalance: 1_500_000, p1TradIraBalance: 0, p1RothIraBalance: 0, p1TaxableBalance: 0, p1HsaBalance: 0, p1CashBalance: 0,
      annualSpend: 40000, sepp72tEnabled: 0,
    } as FireInputs
    const rows = calcProjection(early)
    expect(needsEarlyAccess(rows, early)).toBe(true)
    const set = seppSet(early, rows)!
    expect(set).toMatchObject({ sepp72tEnabled: 1, sepp72tPerson: 'p1', sepp72tSourceKind: 'trad401k', sepp72tStartAge: 50, sepp72tAFR: 0.05 })
    expect(set.sepp72tAnnualAmount).toBe(Math.round(calcSEPPAmortization(set.sepp72tAccountBalance!, 0.05, singleLifeExpectancy(50))))
    const penalty = (I: FireInputs) => calcProjection(I).reduce((s, r) => s + r.earlyWithdrawalPenalty, 0)
    expect(penalty(applyCandidate(early, set))).toBeLessThan(penalty(early))
    expect(seppOptions(early, rows).map(o => o.id)).toEqual(['sepp:current', 'sepp:on'])
    expect(seppOptions({ ...early, sepp72tEnabled: 1, sepp72tAnnualAmount: 50000, sepp72tStartAge: 50 }, rows).map(o => o.id)).toEqual(['sepp:current', 'sepp:off'])
    const at62 = { ...late, p1RetireAge: 62, p2RetireAge: 62 } as FireInputs
    expect(seppOptions(at62, calcProjection(at62)).map(o => o.id)).toEqual(['sepp:current'])
  })
})

describe('plan optimizer: evaluating a candidate', () => {
  const late = { ...BASE, p1Age: 55, p1BirthYear: 1971, p2Age: 53, p2BirthYear: 1973, p1RetireAge: 60, p2RetireAge: 60 } as FireInputs
  const current = { id: 'current', label: 'Current plan', set: {} }

  it('the current plan scores exactly the Dashboard\'s projection and Plan Success Rate, in either Returns mode', () => {
    const I = withDerivedTaxRates(late)
    const ev = evaluateCandidate(late, current, { mode: 'normal' })
    expect(ev.rows).toEqual(calcProjection(I))
    expect(ev.rate).toBe(calcMonteCarlo(I)!.successRate)
    expect(evaluateCandidate(late, current, { mode: 'historicalBlock', paths: 1000 }).rate).toBe(calcMonteCarloRate(I, 1000, undefined, 'historicalBlock'))
    expect(ev.afterTaxWealth).toBeCloseTo(ev.outcome.endingBalance - 0.22 * ev.outcome.pretaxLeft, 6)
  })

  it('records the years the plan leaves unfunded, and flags a shortfall in the years before a late claim', () => {
    const bridge = {
      ...BASE, p2Enabled: 0, filingStatus: 'single', p1Age: 60, p1BirthYear: (BASE.currentYear || 0) - 60, p1RetireAge: 60, p1Salary: 0,
      p1Trad401kBalance: 20000, p1RothIraBalance: 0, p1TaxableBalance: 30000, p1HsaBalance: 0, p1CashBalance: 0,
      p1SS: 90000, p1SSAge: 70, annualSpend: 40000,
    } as FireInputs
    const ev = evaluateCandidate(bridge, current, { mode: 'normal', paths: 200 })
    expect(ev.unfundedAges.length).toBeGreaterThan(0)
    expect(ev.unfundedAges.every(a => a >= 61 && a < 70)).toBe(true)
    expect(ev.unfundedBridge).toBe(true)
    const funded = evaluateCandidate({ ...bridge, p1TaxableBalance: 600000 }, current, { mode: 'normal', paths: 200 })
    expect(funded.unfundedAges).toEqual([])
    expect(funded.unfundedBridge).toBe(false)
  })

  it('unfunded is never negative and is 0 whenever the drawable accounts still hold money at year end', () => {
    for (let seed = 1; seed <= 12; seed++) {
      for (const r of calcProjection(randomPlan(seed))) {
        expect(r.unfunded ?? 0).toBeGreaterThanOrEqual(0)
        if ((r.unfunded ?? 0) > 1) expect(r.combined - r.p1Cash - r.p2Cash, `plan ${seed} age ${r.p1age}`).toBeLessThan(1)
      }
    }
  })

  it('flags a 72(t) series that would break: an account run dry in the window, or a draw beyond the series', () => {
    const sepp = (balance: number, amount: number): FireInputs => ({
      ...BASE, p2Enabled: 0, filingStatus: 'single', p1Age: 50, p1BirthYear: (BASE.currentYear || 0) - 50, p1RetireAge: 50, p1Salary: 0,
      p1Trad401kBalance: balance, p1TradIraBalance: 0, p1RothIraBalance: 0, p1TaxableBalance: 0, p1HsaBalance: 0, p1CashBalance: 0,
      annualSpend: 40000, sepp72tEnabled: 1, sepp72tPerson: 'p1', sepp72tStartAge: 50, sepp72tAnnualAmount: amount,
      sepp72tAccountBalance: balance, sepp72tSourceKind: 'trad401k',
    } as FireInputs)
    const breach = (I: FireInputs) => evaluateCandidate(I, current, { mode: 'normal', paths: 100 }).seppBreach
    expect(breach(sepp(1_500_000, 90000))).toBeNull()
    expect(breach(sepp(1_500_000, 20000))).toBe('excess')
    expect(breach(sepp(150_000, 90000))).toBe('capped')
    expect(breach({ ...sepp(1_500_000, 90000), sepp72tEnabled: 0 })).toBeNull()
    // Death inside the window ends the series without breaking it: the owner's emptied balances after it don't count.
    expect(breach({ ...sepp(1_500_000, 90000), p1LifeExp: 54 })).toBeNull()
    // A conversion from the series' 401(k) while the owner's window overlaps breaks it.
    expect(breach({ ...sepp(1_500_000, 90000), rothMode: 'fixed', p1RothConvertOn: 1, p1RothConvertStartAge: 52, p1RothConvertEndAge: 55, p1RothConvertAmt: 20000 })).toBe('excess')
  })

  it('seppExcess counts every draw from the series\' account in the year, the draws that pay its taxes included', () => {
    // A series exactly covering spending leaves the year's taxes to come out of the 401(k) under a pre-tax-first order.
    const I = {
      ...BASE, p2Enabled: 0, filingStatus: 'single', p1Age: 50, p1BirthYear: (BASE.currentYear || 0) - 50, p1RetireAge: 50, p1Salary: 0,
      p1Trad401kBalance: 1_500_000, p1TradIraBalance: 0, p1RothIraBalance: 0, p1TaxableBalance: 0, p1HsaBalance: 0, p1CashBalance: 0,
      annualSpend: 40000, retirementPretaxFirst: 1, sepp72tEnabled: 1, sepp72tPerson: 'p1', sepp72tStartAge: 50, sepp72tAnnualAmount: 30000,
      sepp72tAccountBalance: 1_500_000, sepp72tSourceKind: 'trad401k',
    } as FireInputs
    const rows = calcProjection(I).filter(r => r.p1age >= 51 && r.p1age < 59)
    // The first year's 401(k) pays the series plus the excess, which breaks the series: 10% on the excess (§72(t)(1)) and
    // the recaptured 10% on the series payment itself (§72(t)(4)).
    const [first, ...later] = rows
    expect(first.seppExcess).toBeGreaterThan(0)
    // The fixed nominal payment is 30,000 / (1 + inflation) in real terms one year in; the whole year's 401(k) distribution
    // (series, excess, and the draws that pay the penalty) owes the 10%.
    expect(first.seppRecapture).toBeCloseTo(0.1 * 30000 / (1 + I.inflation), 0)
    const zero = calcProjection({ ...I, returnAccum: 0, returnRetire: 0, inflation: 0 })
    const z51 = zero.find(r => r.p1age === 51)!
    expect(Math.abs(z51.earlyWithdrawalPenalty - 0.1 * (zero.find(r => r.p1age === 50)!.p1k401 - z51.p1k401))).toBeLessThan(1)
    // After it breaks the series shields nothing and nothing more is recaptured.
    for (const r of later) {
      expect(r.seppExcess).toBe(0)
      expect(r.seppRecapture).toBeUndefined()
      expect(r.earlyWithdrawalPenalty).toBeGreaterThan(0)
    }
  })
})

describe('plan optimizer: robustness checks', () => {
  const late = { ...BASE, p1Age: 55, p1BirthYear: 1971, p2Age: 53, p2BirthYear: 1973, p1RetireAge: 60, p2RetireAge: 60 } as FireInputs
  const current = { id: 'current', label: 'Current plan', set: {} }
  const opts = { mode: 'normal' as const, paths: 500 }

  it('the stress replay walks the pot by hand: draw, then grow, and fails the first year the draw exceeds it', () => {
    // 100 → (100−30)×0.75 = 52.5 → (52.5−30)×0.75 = 16.875 → 30 > 16.875 + 1: short in year index 2.
    expect(stressReplay({ invested: 100, cash: 0 }, [30, 30, 30, 30], [0.75, 0.75, 1.05, 1.05])).toBe(2)
    expect(stressReplay({ invested: 100, cash: 0 }, [10, 10, -50, 10], [0.75, 0.75, 1.05, 1.05])).toBeNull()
    // A net inflow (negative draw) after a shortfall does not undo it.
    expect(stressReplay({ invested: 10, cash: 0 }, [30, -100, 5], [1, 1, 1])).toBe(0)
    // Starting past index 0 (an already-retired household) skips today's realized year.
    expect(stressReplay({ invested: 100, cash: 0 }, [500, 30, 30], [1, 1, 1], 1)).toBeNull()
    // Cash neither falls nor grows, and pays once the invested money is gone: 100 → 52.5 → 16.875 → short of 30 by 13.125.
    expect(stressReplay({ invested: 100, cash: 13 }, [30, 30, 30, 30], [0.75, 0.75, 1.05, 1.05])).toBe(3)
  })

  it('the sequence stress runs short no later than the average path, on the same flows', () => {
    const tight = { ...late, annualSpend: 140000 } as FireInputs
    const ev = evaluateCandidate(tight, current, opts)
    const stressed = sequenceStress(ev).depletionAge
    expect(stressed).not.toBeNull()
    const setup = monteCarloSetup(ev.inputs)!
    const average = stressReplay(setup.start, setup.draws.map(d => d.total), setup.rowRr.map(r => 1 + r), setup.startLoopAt, setup.cashFirst)
    if (average !== null) expect(stressed!).toBeLessThanOrEqual(setup.rows[average].p1age)
    expect(sequenceStress(evaluateCandidate({ ...late, annualSpend: 20000 }, current, opts)).depletionAge).toBeNull()
  })

  it('retire ±1 moves each partner\'s own retirement a year either side, and stops at the search range', () => {
    const ev = evaluateCandidate(late, current, opts)
    const r = retireShift(late, ev, opts)
    expect(r.earlier).toBe(evaluateCandidate(late, { ...current, set: { p1RetireAge: 59, p2RetireAge: 59 } }, opts).rate)
    expect(r.later).toBe(evaluateCandidate(late, { ...current, set: { p1RetireAge: 61, p2RetireAge: 61 } }, opts).rate)
    // A partner already retired stays put.
    const p2Retired = { ...late, p2Age: 53, p2RetireAge: 50 } as FireInputs
    expect(retireShift(p2Retired, evaluateCandidate(p2Retired, current, opts), opts).later)
      .toBe(evaluateCandidate(p2Retired, { ...current, set: { p1RetireAge: 61 } }, opts).rate)
    // A candidate's retirement-anchored starts move with it.
    const anchored = { id: 'w', label: 'w', set: { p1RetireAge: 60, sepp72tStartAge: 60, p1RothConvertOn: 1 as const, p1RothConvertStartAge: 60, p1RothConvertEndAge: 70 } }
    const ev2 = evaluateCandidate(late, anchored, opts)
    expect(retireShift(late, ev2, opts).later).toBe(evaluateCandidate(late, { ...anchored, set: { ...anchored.set, p1RetireAge: 61, p2RetireAge: 61, sepp72tStartAge: 61, p1RothConvertStartAge: 61 } }, opts).rate)
    const atToday = { ...late, p1RetireAge: 55, p2RetireAge: 53 } as FireInputs
    expect(retireShift(atToday, evaluateCandidate(atToday, current, opts), opts).earlier).toBeNull()
  })

  it('life expectancy ±5 reruns both plans and reports a flip only when the claims differ and the current plan wins by the margin', () => {
    const winner = evaluateCandidate(late, { id: 'ss70', label: 'P1 at 70', set: ssClaimSet(late, 'p1', 70) }, opts)
    const cur = evaluateCandidate(late, current, opts)
    const res = lifeExpectancyShift(late, winner, cur, opts)
    expect(res.map(r => r.shift)).toEqual([-5, 5])
    for (const r of res) {
      expect(r.winner).not.toBeNull()
      expect(r.flipsOnSuccess).toBe((r.current!.rate ?? 0) - (r.winner!.rate ?? 0) > 0.02)
    }
    // A shorter life that would end before retirement is not run.
    const short = { ...late, p1LifeExp: 63 } as FireInputs
    expect(lifeExpectancyShift(short, evaluateCandidate(short, current, opts), evaluateCandidate(short, current, opts), opts)[0].winner).toBeNull()
    // The same claims never flip.
    expect(lifeExpectancyShift(late, cur, cur, opts).every(r => !r.flipsOnSuccess && !r.flipsOnWealth)).toBe(true)
  })
})

describe('plan optimizer: second review round', () => {
  const late = { ...BASE, p1Age: 55, p1BirthYear: 1971, p2Age: 53, p2BirthYear: 1973, p1RetireAge: 60, p2RetireAge: 60 } as FireInputs
  const current = { id: 'current', label: 'Current plan', set: {} }
  const opts = { mode: 'normal' as const, paths: 300 }

  it('retire ±1 leaves the anchored starts of a partner who does not move, and never empties a window', () => {
    const p2Retired = { ...late, p2RetireAge: 50 } as FireInputs
    const seppP2 = { id: 's', label: 's', set: { sepp72tEnabled: 1 as const, sepp72tPerson: 'p2' as const, sepp72tStartAge: 53, sepp72tAnnualAmount: 20000, sepp72tSourceKind: 'trad401k' as const } }
    const ev = evaluateCandidate(p2Retired, seppP2, opts)
    expect(shiftedSet(p2Retired, ev, 1)).toEqual({ ...seppP2.set, p1RetireAge: 61 })
    expect(retireShift(p2Retired, ev, opts).later).toBe(evaluateCandidate(p2Retired, { ...seppP2, set: { ...seppP2.set, p1RetireAge: 61 } }, opts).rate)
    // A window ending a year after it starts keeps its one year when retirement moves later.
    const window = { id: 'w', label: 'w', set: { p1RothConvertOn: 1 as const, p1RothConvertStartAge: 60, p1RothConvertEndAge: 61 } }
    expect(shiftedSet(late, evaluateCandidate(late, window, opts), 1)).toEqual({ ...window.set, p1RetireAge: 61, p2RetireAge: 61 })
    // An earlier start never falls before today.
    const atToday = { id: 'w0', label: 'w0', set: { p1RothConvertOn: 1 as const, p1RothConvertStartAge: 55, p1RothConvertEndAge: 60 } }
    expect(shiftedSet(late, evaluateCandidate(late, atToday, opts), -1)?.p1RothConvertStartAge).toBe(55)
  })

  it('a shortfall after a partner has died is not blamed on that partner\'s unclaimed benefit', () => {
    const I = {
      ...BASE, p1Age: 70, p1BirthYear: 1956, p1RetireAge: 65, p1SSAge: 67, p1Salary: 0, p2Salary: 0,
      p2Age: 50, p2BirthYear: 1976, p2RetireAge: 50, p2SSAge: 67, p2LifeExp: 55, p1LifeExp: 95,
      p1Trad401kBalance: 600000, p2Trad401kBalance: 0, p1RothIraBalance: 0, p2RothIraBalance: 0, p1TaxableBalance: 0, p2TaxableBalance: 0,
      p1HsaBalance: 0, p2HsaBalance: 0, p1CashBalance: 0, annualSpend: 70000,
    } as FireInputs
    const ev = evaluateCandidate(I, current, opts)
    const late = ev.rows.filter(r => (r.unfunded ?? 0) > 1 && r.deceased === 'p2')
    expect(late.length).toBeGreaterThan(0)
    expect(ev.rows.filter(r => (r.unfunded ?? 0) > 1 && r.deceased !== 'p2' && r.p2age < 67).length).toBe(0)
    expect(ev.unfundedBridge).toBe(false)
  })

  it('a saver with no pre-tax money today still gets the bracket fills on a window opened on the projected balance', () => {
    const saver = { ...BASE, p1Age: 30, p1BirthYear: 1996, p2Enabled: 0, filingStatus: 'single', p1RetireAge: 50, p1Trad401kBalance: 0, p1TradIraBalance: 0, p1RothConvertOn: 0, p1Salary: 120000, p1ContribRate: 0.15 } as FireInputs
    const window = rothWindowOptions(saver, calcProjection(saver))[1]
    expect(window).toBeDefined()
    const opts2 = rothOptions(applyCandidate(saver, window.set))
    expect(opts2.map(o => o.id)).toEqual(expect.arrayContaining(['roth:current', 'roth:bracket12', 'roth:bracket22']))
  })
})

describe('plan optimizer: objectives 1 and 2', () => {
  const late = { ...BASE, p1Age: 55, p1BirthYear: 1971, p2Age: 53, p2BirthYear: 1973, p1RetireAge: 60, p2RetireAge: 60 } as FireInputs
  const opts = { mode: 'normal' as const, paths: 1000 }
  const currentAt = (I: FireInputs) => (age: number) => {
    const candidate = { id: 'current', label: 'Current plan', set: retireSet(I, age) }
    return { rate: evaluateCandidate(I, candidate, opts).rate ?? 0, candidate }
  }

  it('with the current plan as the only candidate, the earliest age is exactly the Dashboard headline\'s', () => {
    const head = calcEarliestFIREMC(withDerivedTaxRates(late), { n: 1000 })
    const res = earliestRetirement(late, 0.85, currentAt(late))
    expect(res.age).toBe(head.age)
    expect(res.rate).toBe(head.successRate)
    expect(res.rateBefore).toBe(head.rateBefore)
    expect(res.winner?.set).toEqual(retireSet(late, head.age!))
  })

  it('checks the bisection by the year before and after, walking down when an earlier year also clears', () => {
    const at = (rates: (age: number) => number) => (age: number) => ({ rate: rates(age), candidate: { id: `a${age}`, label: '', set: {} } })
    const clean = earliestRetirement(late, 0.85, at(a => (a >= 60 ? 0.9 : 0.5)))
    expect(clean).toMatchObject({ age: 60, rate: 0.9, rateBefore: 0.5, rateAfter: 0.9, monotone: true })
    // Whatever age the bisection lands on, the result is never later than a year that clears right below it.
    const bumpy = earliestRetirement(late, 0.85, at(a => (a >= 62 || a === 58 || a === 59 ? 0.9 : 0.5)))
    expect(bumpy.rate).toBe(0.9)
    if (bumpy.age! > 58) expect(bumpy.rateBefore!).toBeLessThan(0.85)
    expect(earliestRetirement(late, 0.85, at(() => 0.5)).age).toBeNull()
    expect(earliestRetirement({ ...late, p1RetireAge: 50 }, 0.85, at(() => 0.9)).age).toBeNull()
  })

  it('the most spending a candidate sustains: the found spend clears the bar and one step more does not', () => {
    const current = { id: 'current', label: 'Current plan', set: {} }
    const res = maxSpending(late, [current], 0.85, opts)!
    expect(res).not.toBeNull()
    const rate = (spend: number) => evaluateCandidate(late, { ...current, set: spendSet(late, spend) }, opts).rate ?? 0
    expect(rate(res.spend)).toBeGreaterThanOrEqual(0.85)
    expect(rate(res.spend + 500)).toBeLessThan(0.85)
    expect(res.candidate.set.annualSpend).toBe(res.spend)
    // A higher bar never allows more spending.
    expect(maxSpending(late, [current], 0.95, opts)!.spend).toBeLessThanOrEqual(res.spend)
    // The best of several candidates wins.
    const ss70 = { id: 'ss70', label: 'P1 at 70', set: ssClaimSet(late, 'p1', 70) }
    const both = maxSpending(late, [current, ss70], 0.85, opts)!
    expect(both.spend).toBeGreaterThanOrEqual(res.spend)
    expect(both.spend).toBe(Math.max(res.spend, maxSpending(late, [ss70], 0.85, opts)!.spend))
  })

  it('spend phases scale with the spending, and a plan that fails even at zero spending gives nothing', () => {
    const phased = { ...late, spendPhases: [{ label: 'Go-go', amount: 90000, startAge: 60, endAge: 70 }] } as FireInputs
    const set = spendSet(phased, (phased.annualSpend || 0) / 2)
    expect(set.spendPhases![0].amount).toBe(45000)
    const broke = { ...late, p1Trad401kBalance: 0, p2Trad401kBalance: 0, p1RothIraBalance: 0, p2RothIraBalance: 0, p1TaxableBalance: 0, p2TaxableBalance: 0, p1HsaBalance: 0, p2HsaBalance: 0, p1CashBalance: 0, p1SS: 0, p2SS: 0, p1RetireAge: 56, p2RetireAge: 54, p1HCCost: 20000, p2HCCost: 20000 } as FireInputs
    expect(maxSpending(broke, [{ id: 'c', label: 'c', set: {} }], 0.85, { mode: 'normal', paths: 200 })).toBeNull()
  })
})

describe('plan optimizer: grid search', () => {
  const late = { ...BASE, p1Age: 55, p1BirthYear: 1971, p2Age: 53, p2BirthYear: 1973, p1RetireAge: 60, p2RetireAge: 60, p1TaxableBalance: 300_000 } as FireInputs
  const single = { ...late, p2Enabled: 0, filingStatus: 'single' } as FireInputs
  const opts = { mode: 'normal' as const, paths: 200 }
  const keyOf = (I: FireInputs, set: CandidateSet) => JSON.stringify(Object.entries(normalizeSet(I, set)).sort(([a], [b]) => a.localeCompare(b)))

  it('gain harvesting is offered the other way from the plan, only with taxable money in retirement, and tried on the leaders', () => {
    const rows = calcProjection(late)
    expect(rows.some(r => r.bothRet && r.p1Taxable + r.p2Taxable > 0)).toBe(true)
    expect(harvestOptions(late, rows).map(o => o.set)).toEqual([{ gainHarvestOn: 1 }])
    const on = { ...late, gainHarvestOn: 1 } as FireInputs
    expect(harvestOptions(on, calcProjection(on)).map(o => o.set)).toEqual([{ gainHarvestOn: 0 }])
    // No taxable money once everyone is retired: nothing to harvest, even with taxable money while one partner still works.
    const drained = rows.map(r => (r.bothRet ? { ...r, p1Taxable: 0, p2Taxable: 0 } : { ...r, p1Taxable: 50_000 }))
    expect(harvestOptions(late, drained)).toEqual([])
    const grid = gridAt(createSearch(late, opts), null)
    const harvested = grid.filter(s => s.candidate.set.gainHarvestOn === 1)
    expect(harvested.length).toBeGreaterThan(0)
    expect(harvested.length).toBeLessThanOrEqual(7)
    // The plan as entered with harvesting flipped is among them, and it is a change, not the plan as entered.
    const flipped = harvested.find(s => Object.keys(normalizeSet(late, s.candidate.set)).join() === 'gainHarvestOn')
    expect(flipped).toBeDefined()
    expect(flipped!.current).toBe(false)
  })

  it('a candidate and its harvesting twin take one confirm slot', () => {
    const r = optimize(late, { objective: 'legacy', mode: 'normal', paths: 200, confirmPaths: 400 })
    const confirmed = [r.winner, ...r.losers.map(l => l.candidate)]
    const parentKey = (c: { candidate: { set: CandidateSet } }) => JSON.stringify(Object.entries(c.candidate.set).filter(([k]) => k !== 'gainHarvestOn').sort(([a], [b]) => a.localeCompare(b)))
    const nonCurrent = confirmed.filter(c => !c.current && !c.asEntered)
    expect(new Set(nonCurrent.map(parentKey)).size).toBe(nonCurrent.length)
  })

  it('stage 1 is exhaustive: every Social Security × draw order × Roth candidate is scored as brute force scores it, and the best is no worse', () => {
    const search = createSearch(late, opts)
    const grid = gridAt(search, null)
    const byKey = new Map(grid.map(s => [keyOf(late, s.candidate.set), s]))
    const pad = (o: Candidate[]) => (o.length ? o : [{ id: '', label: '', set: {} }])
    let bruteBest = -1
    for (const a of pad(ssOptions(late, 'p1'))) for (const b of pad(ssOptions(late, 'p2'))) for (const d of drawOptions(late)) for (const r of rothOptions(late)) {
      const set = { ...a.set, ...b.set, ...d.set, ...r.set }
      const ev = evaluateCandidate(late, { id: 'x', label: 'x', set }, opts)
      const hit = byKey.get(keyOf(late, set))
      expect(hit, JSON.stringify(set)).toBeDefined()
      expect(hit!.rate).toBe(ev.rate ?? 0)
      if (!ev.unfundedBridge && ev.seppBreach === null) bruteBest = Math.max(bruteBest, ev.rate ?? 0)
    }
    expect(grid.find(eligible)!.rate).toBeGreaterThanOrEqual(bruteBest)
  })

  it('never worse than the plan as entered, deterministic, and each distinct plan scored once', () => {
    const run = () => {
      const search = createSearch(late, opts)
      return { search, grid: gridAt(search, null) }
    }
    const a = run()
    const b = run()
    expect(b.grid.map(s => [s.candidate.id, s.rate])).toEqual(a.grid.map(s => [s.candidate.id, s.rate]))
    const current = a.grid.find(s => s.current)!
    expect(current.candidate.set).toEqual({})
    expect(a.grid[0]!.rate).toBeGreaterThanOrEqual(current.rate)
    expect(a.search.scored.size).toBe(a.search.evaluated)
    expect(new Set(a.grid.map(s => keyOf(late, s.candidate.set))).size).toBe(a.grid.length)
    // Offset windows and SEPP widen the grid beyond stage 1 for a plan with a conversion window to move.
    const windowed = a.grid.filter(s => s.candidate.id.includes('window:+'))
    expect(windowed.length).toBeGreaterThan(0)
    // Each keeps its full window, starts equal to the plan's own included, so a robustness shift can move them.
    // (Person 2 alone, when Person 1's window would end before it starts.)
    for (const s of windowed) expect(Object.keys(s.candidate.set).some(k => /^p[12]RothConvertStartAge$/.test(k))).toBe(true)
    const own = { ...late, p2Enabled: 0, filingStatus: 'single', p1RothConvertOn: 1, p1RothConvertStartAge: 60, p1RothConvertEndAge: 65, p1RothConvertAmt: 20000 } as FireInputs
    const atRetirement = gridAt(createSearch(own, opts), null).filter(s => s.candidate.id.includes('window:+0'))
    expect(atRetirement.length).toBeGreaterThan(0)
    for (const s of atRetirement) expect(s.candidate.set.p1RothConvertStartAge).toBe(60)
  })

  const cashOnly = {
    ...late, p1Trad401kBalance: 0, p2Trad401kBalance: 0, p1RothIraBalance: 0, p2RothIraBalance: 0, p1TaxableBalance: 0,
    p2TaxableBalance: 0, p1HsaBalance: 0, p2HsaBalance: 0, p1CashBalance: 400000, p1Contrib401k: 0, p2Contrib401k: 0,
    p1RothConvertOn: 0, p2RothConvertOn: 0,
  } as FireInputs

  it('a candidate with a problem never ranks above one without; the plan as entered keeps its label and stays eligible', () => {
    const grid = gridAt(createSearch(cashOnly, opts), null)
    const firstBad = grid.findIndex(s => !eligible(s))
    if (firstBad >= 0) expect(grid.slice(firstBad).every(s => !eligible(s))).toBe(true)
    const current = grid.find(s => s.current)!
    expect(eligible(current)).toBe(true)
    expect(current.problem).toBe('unfundedBridge')
    expect(grid.some(s => !s.current && s.problem === 'unfundedBridge')).toBe(true)
    const scored = (id: string, rate: number, wealth: number, problem: Scored['problem'], current = false, asEntered = current): Scored => ({
      candidate: { id, label: id, set: {} }, rate, afterTaxWealth: wealth, outcome: {} as Scored['outcome'], unfundedAges: [], undrawnCash: 0, legacyWealth: wealth, problem, current, asEntered,
    })
    // Only the plan exactly as entered is exempt: moved to another age, its problem counts like anyone's.
    const ranked = [
      scored('broken', 0.99, 9e6, 'seppExcess'), scored('asEntered', 0.5, 0, 'unfundedBridge', true),
      scored('rich', 0.9, 2e6, null), scored('richer', 0.9, 3e6, null), scored('bridge', 0.95, 0, 'unfundedBridge'),
      scored('moved', 0.97, 0, 'unfundedBridge', true, false),
    ].sort(rankScored).map(s => s.candidate.id)
    expect(ranked).toEqual(['richer', 'rich', 'asEntered', 'broken', 'moved', 'bridge'])
    const moved = gridAt(createSearch(cashOnly, opts), 58).find(s => s.current)!
    expect(moved.asEntered).toBe(false)
    expect(moved.problem).toBe('unfundedBridge')
    expect(eligible(moved)).toBe(false)
  })

  it('an age where every candidate has a problem scores 0 for the earliest-age search instead of throwing', () => {
    const search = createSearch(cashOnly, opts)
    expect(gridAt(search, 58).some(eligible)).toBe(false)
    expect(bestAt(search)(58)).toEqual({ rate: 0, candidate: { id: 'retire58', label: 'Retire at 58', set: retireSet(cashOnly, 58) } })
  })

  it('the cap stops the search and says so, and the plan as entered is always scored', () => {
    const capped = createSearch(late, { ...opts, cap: 3 })
    const grid = gridAt(capped, null)
    expect(capped.evaluated).toBe(3)
    expect(capped.truncated).toBe(true)
    expect(grid.some(s => s.current)).toBe(true)
    const none = createSearch(late, { ...opts, cap: 0 })
    expect(gridAt(none, 58).map(s => s.candidate.set)).toEqual([retireSet(late, 58)])
    expect(none).toMatchObject({ evaluated: 1, truncated: true })
    expect(createSearch(late, opts).truncated).toBe(false)
  })

  it('dimensions vanish: no partner claim for a single filer, no claim for someone already claiming', () => {
    const ids = (I: FireInputs) => gridAt(createSearch(I, { ...opts, paths: 100 }), null).map(s => s.candidate.id).join(' ')
    expect(ids(single)).not.toMatch(/p2SS/)
    expect(ids(single)).toMatch(/p1SS/)
    expect(ids({ ...single, p1Age: 68, p1BirthYear: 1958, p1RetireAge: 60, p1SSAge: 67 } as FireInputs)).not.toMatch(/p1SS/)
  })

  it('objective 1 over the grid: never later than the headline age, and its winner reproduces its rate', () => {
    const head = calcEarliestFIREMC(withDerivedTaxRates(single), { n: 200 })
    const res = earliestRetirement(single, 0.85, bestAt(createSearch(single, opts)))
    expect(res.age).not.toBeNull()
    expect(res.age!).toBeLessThanOrEqual(head.age!)
    expect(res.winner!.set.p1RetireAge).toBe(res.age)
    expect(evaluateCandidate(single, res.winner!, opts).rate).toBe(res.rate)
    expect(res.rate!).toBeGreaterThanOrEqual(0.85)
  })
})

describe('plan optimizer: optimize (confirm stage, objectives, reproducibility record)', () => {
  const single = { ...BASE, p1Age: 55, p1BirthYear: 1971, p1RetireAge: 60, p2Enabled: 0, filingStatus: 'single' } as FireInputs
  const fast = { mode: 'normal' as const, paths: 200, confirmPaths: 2000 }

  it('the full evaluation gives the same rate as the rate-only one, plus the worst-decile ending balance', () => {
    const c = { id: 'c', label: 'c', set: {} }
    const lite = evaluateCandidate(single, c, { mode: 'normal', paths: 2000 })
    const full = evaluateCandidate(single, c, { mode: 'normal', paths: 2000, full: true })
    expect(full.rate).toBe(lite.rate)
    expect(lite.p10End).toBeNull()
    expect(full.p10End).toBe(calcMonteCarlo(withDerivedTaxRates(single), 2000)!.bands.p10.slice(-1)[0])
    // The worst decile's run-out age: the first year from which its balance stays empty, or null when it ends with money.
    const mc = calcMonteCarlo(withDerivedTaxRates(single), 2000)!
    const lastFull = mc.bands.p10.reduce((l, v, i) => (v > 0 ? i : l), -1)
    expect(full.p10Age).toBe((full.p10End ?? 0) > 0 ? null : mc.rows[lastFull + 1]!.p1age)
    expect(lite.p10Age).toBeNull()
    const lean = evaluateCandidate(single, { ...c, set: spendSet(single, 20000) }, { mode: 'normal', paths: 2000, full: true })
    expect(lean.p10Age).toBeNull()
    expect(lean.p10End).toBeGreaterThan(0)
  })

  it('objective 1: confirmed at the confirm paths, never later than the headline, deterministic, and replayable from its record', () => {
    const res = optimize(single, { ...fast, objective: 'earliest', engineVersion: 'test' })
    const again = optimize(single, { ...fast, objective: 'earliest', engineVersion: 'test' })
    expect(again.winner.candidate).toEqual(res.winner.candidate)
    expect(again.record).toEqual(res.record)
    const head = calcEarliestFIREMC(withDerivedTaxRates(single), { n: 2000 }).age
    expect(res.earliest!.currentAge).toBe(head)
    expect(res.earliest!.age!).toBeLessThanOrEqual(head!)
    expect(res.beatsCurrent).toBe(res.earliest!.age! < head! || !res.winner.current)
    expect(res.winner.rate).toBeGreaterThanOrEqual(0.85)
    expect(res.winner.candidate.set.p1RetireAge).toBe(res.earliest!.age)
    const { record } = res
    expect(record).toMatchObject({ objective: 'earliest', threshold: 0.85, seed: MC_DEFAULT_SEED, stage1Paths: 200, confirmPaths: 2000, heirRate: 0.22, engineVersion: 'test' })
    expect(record.evaluated).toBeGreaterThan(0)
    // The record alone replays the winner's confirmed figures.
    const replay = evaluateCandidate(single, res.winner.candidate, { mode: record.mode, paths: record.confirmPaths, seed: record.seed, heirRate: record.heirRate, full: true })
    expect(replay.rate).toBe(res.winner.rate)
    expect(replay.p10End).toBe(res.winner.p10End)
    expect(res.current.candidate.set).toEqual({})
    expect(res.current.rate).toBe(calcMonteCarloRate(withDerivedTaxRates(single), 2000))
    for (const l of res.losers) expect(l.candidate).not.toBe(res.winner)
    if (res.runnerUp) expect(res.runnerUp).not.toBe(res.winner)
  }, 30_000) // two full searches: just over the 5 s default on CI runners

  it('the winner: best feasible value, a tie within the margin goes to the plan as entered, else to the better worst decile', () => {
    const c = (id: string, rate: number, p10End: number, current = false, problem: Confirmed['problem'] = null, p10Age: number | null = null): Confirmed => ({
      candidate: { id, label: id, set: {} }, rate, p10End, afterTaxWealth: 0, legacyWealth: 0, outcome: {} as Confirmed['outcome'],
      unfundedAges: [], undrawnCash: 0, problem, current, asEntered: current, p10Age,
    })
    const byRate = (cs: Confirmed[]) => pickWinner(cs, x => x.rate, () => SUCCESS_MARGIN, x => x.rate >= 0.85)
    const asEntered = c('asEntered', 0.9, 10)
    asEntered.current = true
    asEntered.asEntered = true
    const tied = byRate([c('a', 0.91, 50), asEntered, c('b', 0.905, 90), c('low', 0.8, 999), c('bad', 0.99, 999, false, 'seppExcess'), c('far', 0.87, 999)])
    expect(tied.winner!.candidate.id).toBe('asEntered')
    expect(tied.runnerUp!.candidate.id).toBe('b')
    expect(Object.fromEntries(tied.losers.map(l => [l.candidate.candidate.id, l.why]))).toEqual({ a: 'withinMargin', b: 'withinMargin', far: 'behind', low: 'belowThreshold', bad: 'problem' })
    expect(byRate([c('a', 0.91, 50), c('b', 0.905, 90), c('far', 0.87, 999)]).winner!.candidate.id).toBe('b')
    expect(byRate([c('a', 0.95, 50), asEntered]).winner!.candidate.id).toBe('a')
    expect(byRate([c('low', 0.8, 1)]).winner).toBeNull()
    // Near the bar every worst decile ends at $0: the tie then goes to the money that lasts longer, and lasting beats any age.
    expect(byRate([c('early', 0.91, 0, false, null, 84), c('late', 0.905, 0, false, null, 91)]).winner!.candidate.id).toBe('late')
    expect(byRate([c('late', 0.91, 0, false, null, 91), c('lasts', 0.905, 0, false, null, null)]).winner!.candidate.id).toBe('lasts')
  })

  it('the explanation: what changes, effects that add up to the headline gain, and robustness only when something beats the plan', () => {
    const res = optimize(single, { ...fast, objective: 'spend' })
    const ex = explainResult(single, res, { mode: 'normal', paths: 2000 })
    if (!res.beatsCurrent) {
      expect(ex).toMatchObject({ effects: null, robustness: null })
      return
    }
    expect(ex.changes).toContain('spend')
    const fx = ex.effects!
    expect(fx.target - fx.base).toBeCloseTo(fx.total, 6)
    expect(fx.contributions.reduce((t, x) => t + x.value, 0)).toBeCloseTo(fx.total, 6)
    expect(fx.contributions.map(x => x.id)).not.toContain('spend')
    expect(fx.target).toBe(res.spending!.spend)
    expect(fx.base).toBe(res.spending!.currentSpend)
    expect(ex.robustness!.life).toHaveLength(2)
    // The plan as entered stands: nothing to explain beyond what (does not) change.
    const kept = optimize({ ...single, annualSpend: 400000 } as FireInputs, { ...fast, objective: 'legacy' })
    expect(explainResult(single, kept, { mode: 'normal', paths: 2000 })).toEqual({ changes: [], effects: null, robustness: null })
  })

  it('objective 1 with P1 already retired keeps the plan as entered', () => {
    const res = optimize({ ...single, p1Age: 62, p1BirthYear: 1964 } as FireInputs, { ...fast, objective: 'earliest' })
    expect(res.earliest!.age).toBeNull()
    expect(res.winner).toBe(res.current)
    expect(res.beatsCurrent).toBe(false)
  })

  it('objective 2: the winner sustains its spending at the confirm paths, one step more fails, and it never spends less than the plan as entered could', () => {
    const res = optimize(single, { ...fast, objective: 'spend' })
    const { spend, currentSpend } = res.spending!
    expect(spend).not.toBeNull()
    expect(spend!).toBeGreaterThanOrEqual(currentSpend!)
    expect(res.winner.candidate.set.annualSpend).toBe(spend)
    expect(res.winner.rate).toBeGreaterThanOrEqual(0.85)
    const more = { ...res.winner.candidate, set: { ...res.winner.candidate.set, ...spendSet(single, spend! + 500) } }
    expect(evaluateCandidate(single, more, { mode: 'normal', paths: 2000 }).rate!).toBeLessThan(0.85)
    if (!res.beatsCurrent) expect(res.winner.current).toBe(true)
    else expect(spend! - currentSpend!).toBeGreaterThanOrEqual(dollarMargin(spend!))
  })

  it('objective 2 stays below a spend that opens an unfunded bridge or breaks the series, rather than losing the candidate', () => {
    const res = optimize(randomPlan(5), { mode: 'normal', paths: 500, confirmPaths: 2000, objective: 'spend' })
    expect(eligible(res.winner)).toBe(true)
    expect(res.winner.problem).toBeNull()
    expect(res.losers.filter(l => l.why === 'problem')).toEqual([])
    expect(res.spending!.spend!).toBeGreaterThan(res.spending!.currentSpend!)
  })

  it('objective 3-lite: keeps the success floor, beats the plan as entered only by the dollar margin, and stands down when wealth is saturated', () => {
    const res = optimize(single, { ...fast, objective: 'legacy' })
    const { floor, saturated } = res.legacy!
    expect(floor).toBe(Math.max(0.85, res.current.rate - SUCCESS_MARGIN))
    if (res.beatsCurrent) {
      expect(saturated).toBe(false)
      expect(res.winner.rate).toBeGreaterThanOrEqual(floor)
      expect(res.winner.legacyWealth - res.current.legacyWealth).toBeGreaterThanOrEqual(dollarMargin(res.winner.legacyWealth))
    } else {
      expect(res.winner).toBe(res.current)
    }
    const broke = optimize({ ...single, annualSpend: 400000 } as FireInputs, { ...fast, objective: 'legacy' })
    expect(broke.legacy!.saturated).toBe(true)
    expect(broke.winner).toBe(broke.current)
    expect(broke.beatsCurrent).toBe(false)
  })
})

describe('plan optimizer: leaving the most does not miss a better plan', () => {
  const saver = (over: Partial<FireInputs>): FireInputs => ({
    ...BASE, p2Enabled: 0, filingStatus: 'single', p1RothIraBalance: 100000, p1CashBalance: 0, annualSpend: 45000, benchmarkPremium: 0, ...over,
  }) as FireInputs;
  const opts = { mode: 'normal' as const, paths: 200 };

  it('tries new conversion windows on the options that leave the most, not only those that succeed most', () => {
    const I = saver({ p1Age: 50, p1BirthYear: 1976, p1RetireAge: 56, p1SSAge: 64, p1SS: 40000, p1Trad401kBalance: 600000, p1TaxableBalance: 100000, retirementPretaxFirst: 1 });
    const most = (over: Partial<Parameters<typeof createSearch>[1]>): number => {
      const grid = gridAt(createSearch(I, { ...opts, ...over }), null);
      const floor = legacyScreenFloor(0.85, grid.find(s => s.current)!.rate);
      return Math.max(...grid.filter(s => eligible(s) && s.rate >= floor).map(s => s.legacyWealth));
    };
    const found = most({ forLegacy: true });
    expect(found).toBeGreaterThan(most({}) * 1.01);
    const everything = most({ expandTop: 1000 });
    expect(everything - found).toBeLessThan(dollarMargin(everything));
  });

  it('keeps confirming down the list when the first few miss the success bar at the full path count', () => {
    const I = saver({ p1Age: 58, p1BirthYear: 1968, p1RetireAge: 60, p1SSAge: 64, p1SS: 42000, p1Trad401kBalance: 300000, p1RothIraBalance: 250000, p1TaxableBalance: 200000, retirementPretaxFirst: 0 });
    const res = optimize(I, { ...opts, confirmPaths: 2000, objective: 'legacy' });
    expect(res.losers.filter(l => l.why === 'belowThreshold').length).toBeGreaterThanOrEqual(CONFIRM_TOP);
    expect(res.beatsCurrent).toBe(true);
    expect(res.winner.rate).toBeGreaterThanOrEqual(res.legacy!.floor);
    const tried = [res.winner, ...res.losers.map(l => l.candidate)];
    expect(new Set(tried.map(c => c.candidate.id)).size).toBe(tried.length);
  });
});
