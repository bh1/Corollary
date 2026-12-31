import { describe, expect, it } from 'vitest'
import { calcProjection } from './engine'
import { withDerivedTaxRates } from './tax'
import { BASE } from './__fixtures__/baseInputs'
import { randomPlan } from './__fixtures__/randomPlan'
import { AVERAGE_COUPLE_PRESET, DEF } from '../state/defaults'
import type { FireInputs, ProjectionRow } from '../types'

// Metamorphic test: relabelling Person 1 as Person 2 must not change what the household has or pays.
//
// Person 1 is special by design in places, so the swap is only checked where they cannot matter:
// - Draws take each account tier person-1-first (accounts.ts drawContextMembers). RMDs, the 10% early-withdrawal
//   penalty, Roth basis and per-person Roth conversions are each person's own, so which partner's account empties first
//   changes household tax once both hold the same kind of account and the portfolio is drawn (e.g. one partner's RMD
//   can exceed their share of the draw once the pre-tax split differs).
// - Conversion tax is paid from the converter's own shares, whose unrealised gain differs from the partner's once draws
//   have been person-1-first: the average couple's figures move by up to $5.
// - liquidityDraw (home down payment) is P1-only, and surplus cash and the home sale bank to P1's taxable account.
// - A single or head-of-household filer is read from the P1 slot, so only married-filing-jointly plans are symmetric.
// - The Roth fill search lands within FILL_TOLERANCE ($50) of its target, so conversions are left off the random plans.
// - Timeline labels, spend phases and the home purchase are keyed to P1's age; the swap shifts the latter two by the
//   age gap so they land in the same calendar year, and rows are matched by calendar year, not by p1age.

const flip = (p: unknown): unknown => (p === 'p1' ? 'p2' : p === 'p2' ? 'p1' : p)
const OWNER_TAGGED_LISTS = ['pensions', 'lifeExpenses', 'windfalls', 'longTermCareEvents'] as const

function swapPartners(I: FireInputs): FireInputs {
  const src = I as unknown as Record<string, unknown>
  const out: Record<string, unknown> = { ...src }
  const keys = new Set([...Object.keys(DEF), ...Object.keys(src)])
  for (const k of keys) {
    if (!k.startsWith('p1')) continue
    const k2 = `p2${k.slice(2)}`
    if (!keys.has(k2)) continue
    out[k] = src[k2]
    out[k2] = src[k]
  }
  out.acaQuoteP1 = src.acaQuoteP2
  out.acaQuoteP2 = src.acaQuoteP1
  out.sepp72tPerson = flip(src.sepp72tPerson)
  for (const k of OWNER_TAGGED_LISTS) out[k] = (I[k] ?? []).map(e => ({ ...e, person: flip(e.person) }))
  const gap = (I.p2Age || 0) - (I.p1Age || 0)
  out.homePurchaseP1Age = I.homePurchaseP1Age + gap
  out.spendPhases = (I.spendPhases ?? []).map(p => ({ ...p, startAge: p.startAge + gap, endAge: p.endAge + gap }))
  return out as unknown as FireInputs
}

const project = (I: FireInputs): ProjectionRow[] => calcProjection(withDerivedTaxRates(I))
const HOUSEHOLD = ['combined', 'netDraw', 'grossNeed', 'ordinaryTax', 'ltcgTax', 'ssTax', 'niit', 'irmaaSurcharge', 'addlStateTax', 'rothConvAmt'] as const
const close = (a: number, b: number, dollars: number): boolean => Math.abs(a - b) <= Math.max(dollars, 1e-6 * Math.max(Math.abs(a), Math.abs(b)))

/** Compares household figures year by year, stopping before the first year `stop` flags in either run. Returns the
 *  number of years compared. */
function expectSameHousehold(I: FireInputs, stop: (r: ProjectionRow) => boolean = () => false, dollars = 1): number {
  const a = project(I)
  const b = new Map(project(swapPartners(I)).map(r => [r.year, r]))
  let years = 0
  for (const r of a) {
    const s = b.get(r.year)
    if (!s || stop(r) || stop(s)) break
    for (const k of HOUSEHOLD) expect(close(r[k], s[k], dollars), `${k} in ${r.year}: ${r[k]} vs swapped ${s[k]}`).toBe(true)
    years++
  }
  return years
}

const averageCouple: FireInputs = {
  ...DEF, ...AVERAGE_COUPLE_PRESET, currentYear: 2026, p1Age: 30, p2Age: 30,
  p1NqdcDeferrals: (AVERAGE_COUPLE_PRESET.p1NqdcDeferrals ?? []).map(d => ({ ...d, payoutYear: 2034 })),
  p1InheritedIraEntries: (AVERAGE_COUPLE_PRESET.p1InheritedIraEntries ?? []).map(e => ({ ...e, decedentDeathYear: 2024 })),
  p1RothConversions: (AVERAGE_COUPLE_PRESET.p1RothConversions ?? []).map(c => ({ ...c, year: 2023 })),
  p1RothFirstContributionYear: 2019, p2RothFirstContributionYear: 2021, p1SimpleFirstContribYear: 2026, p2SimpleFirstContribYear: 2026,
  homeEnabled: 0,
}

const SEEDS = Array.from({ length: 80 }, (_, i) => i + 1).filter(s => randomPlan(s).p2Enabled !== 0).slice(0, 30)
let workingYears = 0
const NO_CONVERSIONS = { p1RothConvertOn: 0, p1RothConvertAmt: 0, p2RothConvertOn: 0, p2RothConvertAmt: 0, rothConvertFillTarget: 0 } as const

/** A retired couple where each account kind belongs to one partner only, so the person-1-first draw order has nothing
 *  to choose between. */
function retiredSplitOwnership(seed: number): FireInputs {
  const p = randomPlan(seed)
  return {
    ...p, ...NO_CONVERSIONS, homeEnabled: 0, filingStatus: 'mfj',
    p1RetireAge: p.p1Age, p2RetireAge: p.p2Age, p1Salary: 0, p2Salary: 0, p1NetSEEarnings: 0, p2NetSEEarnings: 0,
    p2Trad401kBalance: 0, p1TradIraBalance: 0, p2TradIraBalance: 0, p1Roth401kBalance: 0, p2RothIraBalance: 0,
    p1TaxableBalance: 0, p1CashBalance: 0, p2HsaBalance: 0, p1457bBalance: 0, p2Solo401kBalance: 0,
    p1HCCost: 9000 + 100 * seed, p2HCCost: 15000, p1MedicareCost: 2000, p2MedicareCost: 3500 + 10 * seed,
  }
}

describe('swapping the partners leaves the household unchanged', () => {
  it('the swap is its own inverse and really moves each person\'s figures', () => {
    for (const I of [BASE, averageCouple, randomPlan(SEEDS[0] as number)]) {
      expect(swapPartners(swapPartners(I))).toEqual(I)
      const swapped = swapPartners(I)
      expect(swapped.p1Name).toBe(I.p2Name)
      expect(swapped.p2Salary).toBe(I.p1Salary)
    }
    expect(swapPartners(averageCouple).pensions[0]?.person).toBe('p1')
    expect(SEEDS).toHaveLength(30)
  })

  it.each([
    ['BASE', BASE],
    ['BASE with equal ages', { ...BASE, p2Age: BASE.p1Age, p2BirthYear: BASE.p1BirthYear }],
  ])('%s: every year of the projection', (_name, I) => {
    expect(expectSameHousehold(I)).toBe(project(I).length)
  })

  // Home off: its down payment is a P1-only draw. Stops at the first RMD year: by then each partner holds a different
  // share of the pre-tax money (person-1-first draws), and a per-person RMD above that person's draw is extra income.
  it('the average-couple sample: every year until RMDs begin', () => {
    expect(expectSameHousehold(averageCouple, r => r.totalRmd > 0, 5)).toBeGreaterThan(40)
  })

  it('a survivor who is still working is taxed the same whichever partner died', () => {
    const I: FireInputs = {
      ...BASE, homeEnabled: 0, p1Age: 58, p1BirthYear: 1968, p1LifeExp: 60, p1RetireAge: 65, p2Age: 50, p2BirthYear: 1976, p2RetireAge: 67,
      p2Salary: 150_000, p2ContribRate: 0.4,
    }
    const widowed = project(I).filter(r => r.p1age > 60 && !r.p2ret)
    const swapped = project(swapPartners(I)).filter(r => r.p2age > 60 && !r.p1ret)
    expect(widowed.length).toBeGreaterThan(10)
    widowed.forEach((r, i) => expect(Math.abs(r.availableForRoth - swapped[i].availableForRoth), `age ${r.p2age}`).toBeLessThan(1))
  })

  it.each(SEEDS)('plan %i, retired with each account held by one partner: every year, deaths included', (seed) => {
    expect(expectSameHousehold(retiredSplitOwnership(seed))).toBeGreaterThan(0)
  })

  it.each(SEEDS)('plan %i, married filing jointly: every year before anyone retires or the portfolio is drawn', (seed) => {
    const I: FireInputs = { ...randomPlan(seed), ...NO_CONVERSIONS, homeEnabled: 0, filingStatus: 'mfj' }
    workingYears += expectSameHousehold(I, r => r.p1ret || r.p2ret || r.netDraw > 0)
  })

  it('the working-years cases compared enough years to mean something', () => {
    expect(workingYears).toBeGreaterThan(100)
  })
})
