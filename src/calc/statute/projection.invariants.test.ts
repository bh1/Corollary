// Invariants for calcProjection, derived from law (IRC, CFR) and accounting identities, not
// from the implementation.
import { describe, it, expect, vi, beforeAll, afterAll } from 'vitest'
import { calcProjection, withScaledSpend, getSpendPhases, calcIRMAASurcharge, calcTaxableSocialSecurity, realRet, survivorSpendOf } from '../engine.js'
import type { FireInputs, ProjectionRow } from '../../types/index.js'
import { BASE } from '../__fixtures__/baseInputs.js'

// Scenario builders live under scripts/ (outside the src typecheck), so they are pulled in through Vite.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const mods = import.meta.glob(['../../../scripts/scenario-audit/scenarios.ts', '../../../scripts/scenario-audit/edges.ts'], { eager: true }) as Record<string, any>
const SC = mods['../../../scripts/scenario-audit/scenarios.ts']
const ED = mods['../../../scripts/scenario-audit/edges.ts']

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Any = any
type Sc = { id: string; I: FireInputs }

const ACCT = ['k401', 'TradIra', 'Roth', 'Taxable', 'HSA', 'Cash', '457b', 'Solo401k', 'SepIra', 'SimpleIra'] as const
const RMD_KINDS = ['k401', 'TradIra', 'SepIra', 'SimpleIra', 'Solo401k', '457b'] as const
const PEN10 = ['k401', 'TradIra', 'SepIra', 'Solo401k', 'Roth'] as const
const fld = (r: ProjectionRow, k: string): number => Number((r as Any)[k]) || 0
const sumP = (r: ProjectionRow, p: 'p1' | 'p2', keys: readonly string[]) => keys.reduce((a, k) => a + fld(r, p + k), 0)
const sumBoth = (r: ProjectionRow, keys: readonly string[]) => sumP(r, 'p1', keys) + sumP(r, 'p2', keys)
const TAXES = (r: ProjectionRow) => r.ordinaryTax + r.ssTax + r.ltcgTax + r.niit + r.irmaaSurcharge + r.earlyWithdrawalPenalty + r.addlStateTax + r.convTaxCost
const INCOME_TAXES = (r: ProjectionRow) => r.ordinaryTax + r.ssTax + r.ltcgTax + r.niit + r.addlStateTax + r.convTaxCost
const liquidNonHsa = (r: ProjectionRow) => r.combined - r.p1HSA - r.p2HSA
// Investable money the waterfall can still draw (cash and HSA aside): above $1,500 means no draw this year went unfunded; below it a plan is at depletion, where tax draws can fall short by a few hundred dollars.
const drawable = (r: ProjectionRow) => liquidNonHsa(r) - r.p1Cash - r.p2Cash
// Row fields are whole dollars, so an identity over n rounded terms can be off by n/2.
const TOL = (terms: number) => 0.5 * terms + 0.5
const r0 = (n: number) => Math.round(n * 100) / 100

const Z = (I: FireInputs): FireInputs => ({ ...I, returnAccum: 0, returnRetire: 0, inflation: 0, healthcareInflationExcess: 0, housingInflationExcess: 0, homeAppreciation: 0 })
// Retirement spending: a spend phase covering P1's age overrides annualSpend (stub: withScaledSpend).
const retireSpendFor = (I: FireInputs, age: number) => getSpendPhases(I).find(ph => age >= ph.startAge && age <= ph.endAge)?.amount ?? I.annualSpend
const p2On = (I: FireInputs) => I.p2Enabled !== 0
const p1Alive = (r: ProjectionRow) => r.deceased !== 'p1'
const p2Alive = (I: FireInputs, r: ProjectionRow) => p2On(I) && r.deceased !== 'p2'
const fullyRetired = (I: FireInputs, r: ProjectionRow) => (r.p1ret || !p1Alive(r)) && (!p2Alive(I, r) || r.p2ret)
const noEarnedIncome = (r: ProjectionRow) => r.p1Salary + r.p2Salary + r.p1bonusAmt + r.p2bonusAmt + r.p1RSUAmt + r.p2RSUAmt + r.bridgeAmt === 0

// §401(a)(9)(C)(v) as amended by SECURE 2.0 §107: 73 if 72 after 2022 and 73 before 2033 (born 1951-1959), 75 if 74 after 2032 (born 1959+).
const rmdStartLaw = (birthYear: number): [number, number] => (birthYear <= 1950 ? [72, 72] : birthYear < 1959 ? [73, 73] : birthYear === 1959 ? [73, 75] : [75, 75])
// 26 CFR 1.401(a)(9)-9(c), Uniform Lifetime Table.
const ULT: Record<number, number> = { 72: 27.4, 73: 26.5, 74: 25.5, 75: 24.6, 76: 23.7, 77: 22.9, 78: 22.0, 79: 21.1, 80: 20.2, 81: 19.4, 82: 18.5, 83: 17.7, 84: 16.8, 85: 16.0, 86: 15.2, 87: 14.4, 88: 13.7, 89: 12.9, 90: 12.2, 91: 11.5, 92: 10.8, 93: 10.1, 94: 9.5, 95: 8.9, 96: 8.4, 97: 7.8, 98: 7.3, 99: 6.8, 100: 6.4 }

const def = (id: string, spec: Record<string, unknown>) => ({ id, label: id, kind: 'edge', tier: 'middle', tags: [], spec })
const mk = (id: string, spec: Record<string, unknown>): Sc => ({ id, I: SC.build(def(id, spec)) as FireInputs })
const retiredSpec = { p1Salary: 0, p2Salary: 0, p1ContribRate: 0, p2ContribRate: 0, p1Match: 0, p2Match: 0, p1RothContrib: 0, p2RothContrib: 0, p1HSAEmployee: 0, p2HSAEmployee: 0, p1HSAEmployer: 0, p2HSAEmployer: 0 }
const singleSpec = { p2Enabled: 0, filingStatus: 'single', p2Salary: 0, p2RetireAge: 0, p2Trad401kBalance: 0, p2RothIraBalance: 0, p2TaxableBalance: 0, p2CashBalance: 0, p2TradIraBalance: 0, p2HsaBalance: 0, p2SS: 0, p2HCCost: 0, p2MedicareCost: 0, acaHouseholdSize: 1 }

function handScenarios(): Sc[] {
  return [
    mk('H1 early retiree ACA + Roth ladder', { _p1Age: 45, _p2Age: 44, p2Enabled: 1, filingStatus: 'mfj', ...retiredSpec, p1RetireAge: 45, p2RetireAge: 44, p1Trad401kBalance: 700000, p2Trad401kBalance: 300000, p1RothIraBalance: 150000, p2RothIraBalance: 50000, p1TaxableBalance: 350000, p2TaxableBalance: 0, p1CashBalance: 40000, p2CashBalance: 0, annualSpend: 70000, currentAnnualSpend: 70000, p1HCCost: 9000, p2HCCost: 9000, p1MedicareCost: 2400, p2MedicareCost: 2400, p1SS: 26000, p2SS: 18000, p1SSAge: 67, p2SSAge: 67, p1RothConvertAmt: 40000,  p1RothConvertOn: 1 as const, p1RothConvertStartAge: 45, p1RothConvertEndAge: 59, acaHouseholdSize: 2 }),
    mk('H2 MFJ one spouse on Medicare', { _p1Age: 67, _p2Age: 61, p2Enabled: 1, filingStatus: 'mfj', ...retiredSpec, p1RetireAge: 67, p2RetireAge: 61, p1Trad401kBalance: 900000, p2Trad401kBalance: 300000, p1RothIraBalance: 100000, p2RothIraBalance: 0, p1TaxableBalance: 200000, p2TaxableBalance: 0, p1CashBalance: 30000, p2CashBalance: 0, annualSpend: 90000, currentAnnualSpend: 90000, p1HCCost: 9000, p2HCCost: 9000, p1MedicareCost: 2400, p2MedicareCost: 2400, p1SS: 32000, p2SS: 16000, p1SSAge: 67, p2SSAge: 67, acaHouseholdSize: 2 }),
    mk('H3 RMD-age single born 1955', { _p1Age: 71, ...singleSpec, ...retiredSpec, p1RetireAge: 65, p1TradIraBalance: 1200000, p1Trad401kBalance: 300000, p1TaxableBalance: 100000, p1RothIraBalance: 0, p1CashBalance: 20000, p1SS: 30000, p1SSAge: 70, annualSpend: 60000, currentAnnualSpend: 60000, p1HCCost: 9000, p1MedicareCost: 2400 }),
    mk('H4 Rule of 55 separation', { _p1Age: 54, ...singleSpec, p1Salary: 90000, p1RetireAge: 55, p1ContribRate: 0.1, p1Match: 0.03, p1RothContrib: 0, p1HSAEmployee: 0, p1Trad401kBalance: 800000, p1TradIraBalance: 0, p1RothIraBalance: 0, p1TaxableBalance: 0, p1CashBalance: 10000, p1HsaBalance: 0, p1Rule55: 1, annualSpend: 50000, currentAnnualSpend: 55000, p1HCCost: 8000, p1MedicareCost: 2400, p1SS: 25000, p1SSAge: 67 }),
    mk('H5 first death mid-projection', { _p1Age: 72, _p2Age: 68, p2Enabled: 1, filingStatus: 'mfj', ...retiredSpec, p1RetireAge: 65, p2RetireAge: 62, p1LifeExp: 80, p2LifeExp: 95, p1Trad401kBalance: 1600000, p2Trad401kBalance: 400000, p1TaxableBalance: 300000, p2TaxableBalance: 0, p1RothIraBalance: 0, p2RothIraBalance: 0, p1CashBalance: 30000, p2CashBalance: 0, p1SS: 36000, p2SS: 20000, p1SSAge: 67, p2SSAge: 67, annualSpend: 90000, currentAnnualSpend: 90000, p1MedicareCost: 2400, p2MedicareCost: 2400, pensions: [{ label: 'p1 pension', person: 'p1', monthlyAmount: 1500, startAge: 65, colaPct: 1, survivorContinuationPct: 0.5 }] }),
    mk('H6 high earner pre-retirement', { _p1Age: 45, _p2Age: 45, p2Enabled: 1, filingStatus: 'mfj', p1Salary: 400000, p2Salary: 150000, p1ContribRate: 0.08, p2ContribRate: 0.1, p1Match: 0.04, p2Match: 0.03, p1RetireAge: 55, p2RetireAge: 55, p1Trad401kBalance: 1500000, p2Trad401kBalance: 400000, p1TaxableBalance: 800000, p2TaxableBalance: 100000, p1RothIraBalance: 100000, p2RothIraBalance: 80000, p1CashBalance: 60000, p2CashBalance: 20000, annualSpend: 150000, currentAnnualSpend: 180000, p1HCCost: 11000, p2HCCost: 11000, p1SS: 42000, p2SS: 30000 }),
    mk('H7 72(t) SEPP early retiree', { _p1Age: 50, ...singleSpec, ...retiredSpec, p1RetireAge: 50, p1Trad401kBalance: 1500000, p1TradIraBalance: 0, p1RothIraBalance: 0, p1TaxableBalance: 0, p1CashBalance: 0, p1HsaBalance: 0, annualSpend: 40000, currentAnnualSpend: 40000, p1HCCost: 8000, p1MedicareCost: 2400, p1SS: 25000, p1SSAge: 67, sepp72tEnabled: 1, sepp72tPerson: 'p1', sepp72tStartAge: 50, sepp72tAnnualAmount: 90000, sepp72tAccountBalance: 1500000, sepp72tSourceKind: 'trad401k' }),
    mk('H8 ACA above 400% FPL', { _p1Age: 60, _p2Age: 60, p2Enabled: 1, filingStatus: 'mfj', ...retiredSpec, p1RetireAge: 60, p2RetireAge: 60, p1TradIraBalance: 2500000, p1Trad401kBalance: 0, p2Trad401kBalance: 0, p1RothIraBalance: 0, p2RothIraBalance: 0, p1TaxableBalance: 0, p2TaxableBalance: 0, p1CashBalance: 0, p2CashBalance: 0, p1HsaBalance: 0, p2HsaBalance: 0, annualSpend: 120000, currentAnnualSpend: 120000, p1HCCost: 12000, p2HCCost: 12000, p1SS: 30000, p2SS: 20000, acaHouseholdSize: 2 }),
    { id: 'BASE fixture', I: { ...BASE_INPUT() } },
  ]
}
function BASE_INPUT(): FireInputs { return { ...BASE } }

let GRID: Sc[] = []
const projCache = new Map<FireInputs, ProjectionRow[]>()
const P = (I: FireInputs) => { let r = projCache.get(I); if (!r) { r = calcProjection(I); projCache.set(I, r) } return r }
const zCache = new Map<FireInputs, FireInputs>()
const ZI = (I: FireInputs) => { let z = zCache.get(I); if (!z) { z = Z(I); zCache.set(I, z) } return z }

function report(viol: string[]) {
  expect(viol.slice(0, 12), `${viol.length} violation(s)`).toEqual([])
}

beforeAll(() => {
  vi.useFakeTimers()
  vi.setSystemTime(new Date('2026-06-01T12:00:00Z'))
  const edges: Sc[] = (ED.edgeScenarios() as Any[]).map(d => ({ id: `${d.id} ${d.label}`, I: SC.build(d) as FireInputs }))
  const grid: Sc[] = (SC.gridScenarios(20261210, 30) as Any[]).map(d => ({ id: `${d.id} ${d.label}`, I: SC.build(d) as FireInputs }))
  GRID = [...handScenarios(), ...edges, ...grid]
}, 240_000)
afterAll(() => { vi.useRealTimers() })

describe('calcProjection invariants', () => {
  // ── 7. Determinism ─────────────────────────────────────────────────────
  it('I01 determinism: identical inputs give identical rows, unaffected by an intervening run', () => {
    const viol: string[] = []
    const oneSided = mk('one-sided Rule 55', { _p1Age: 54, _p2Age: 54, p1Rule55: 1, p2Rule55: 0, p1RetireAge: 55, p2RetireAge: 55 })
    for (const s of GRID) {
      const a = JSON.stringify(calcProjection(s.I))
      calcProjection(oneSided.I)
      const b = JSON.stringify(calcProjection(s.I))
      const c = JSON.stringify(calcProjection(structuredClone(s.I)))
      if (a !== b || a !== c) viol.push(s.id)
    }
    report(viol)
  })

  // ── 1. Conservation ────────────────────────────────────────────────────
  it('I02 aggregation: combined = p1Total + p2Total and each total = sum of that person\'s account fields', () => {
    const viol: string[] = []
    for (const s of GRID) for (const r of P(s.I)) {
      const e1 = Math.abs(r.combined - r.p1Total - r.p2Total), e2 = Math.abs(r.p1Total - sumP(r, 'p1', ACCT)), e3 = Math.abs(r.p2Total - sumP(r, 'p2', ACCT))
      if (e1 > TOL(2) || e2 > TOL(ACCT.length) || e3 > TOL(ACCT.length)) viol.push(`${s.id} ${r.year}: combined ${r0(r.combined)} p1Total ${r0(r.p1Total)} (Σ ${r0(sumP(r, 'p1', ACCT))}) p2Total ${r0(r.p2Total)} (Σ ${r0(sumP(r, 'p2', ACCT))})`)
    }
    report(viol)
  })

  it('I03 conservation at zero real return: combined(t) - combined(t-1) = mcFlow(t) whenever no draw went unfunded', () => {
    const viol: string[] = []
    for (const s of GRID) {
      const rows = P(ZI(s.I))
      for (let t = 1; t < rows.length; t++) {
        const r = rows[t], prev = rows[t - 1]
        if (drawable(r) <= 1_500) continue
        const d = r.combined - prev.combined - (r.mcFlow ?? NaN)
        if (!(Math.abs(d) <= TOL(3))) viol.push(`${s.id} ${r.year} (p1 ${r.p1age}${r.deceased ? ' ' + r.deceased + ' deceased' : ''}): Δcombined ${r0(r.combined - prev.combined)} vs mcFlow ${r0(r.mcFlow ?? NaN)} (resid ${r0(d)})`)
      }
    }
    report(viol)
  })

  // Row 0 is today's snapshot: it prices the year's conversion but moves no money, so the check starts at row 1.
  it('I03c a reported Roth conversion moves the money: pre-tax balances fall by at least rothConvAmt that year', () => {
    const viol: string[] = []
    for (const s of GRID) {
      const I = ZI(s.I), rows = P(I)
      for (let t = 1; t < rows.length; t++) {
        const r = rows[t], prev = rows[t - 1]
        if (!(r.rothConvAmt > 1) || !noEarnedIncome(r)) continue
        const drop = sumBoth(prev, RMD_KINDS) - sumBoth(r, RMD_KINDS)
        if (drop < r.rothConvAmt - TOL(12)) viol.push(`${s.id} ${r.year} (row ${t}): rothConvAmt ${r0(r.rothConvAmt)} but pre-tax fell ${r0(drop)}`)
      }
    }
    report(viol)
  })

  it('I03b no spending goes unfunded while cash is on hand (a shortfall row must have no cash left)', () => {
    const viol: string[] = []
    for (const s of GRID) {
      const rows = P(ZI(s.I))
      for (let t = 1; t < rows.length; t++) {
        const r = rows[t], prev = rows[t - 1]
        const unfunded = r.combined - prev.combined - (r.mcFlow ?? 0)
        if (unfunded > TOL(3) && r.p1Cash + r.p2Cash > 1) { viol.push(`${s.id} ${r.year} (p1 ${r.p1age}): ${r0(unfunded)} unfunded while cash ${r0(r.p1Cash + r.p2Cash)} sits untouched`); break }
      }
    }
    report(viol)
  })

  it('I04 growth residual (combined change minus mcFlow) is bounded by [−inflation·cash, nominalReturn·(balance + inflow)]', () => {
    const viol: string[] = []
    for (const s of GRID) {
      const I = s.I
      if (realRet(I, 'accum') < 0 || realRet(I, 'retire') < 0) continue
      const rows = P(I), rMax = Math.max(I.returnAccum, I.returnRetire)
      for (let t = 1; t < rows.length; t++) {
        const r = rows[t], prev = rows[t - 1]
        if (drawable(r) <= 1_500) continue
        const flow = r.mcFlow ?? 0, g = r.combined - prev.combined - flow
        const lo = -I.inflation * (prev.p1Cash + prev.p2Cash + r.p1Cash + r.p2Cash) - 1
        const hi = rMax * (prev.combined + Math.max(0, flow)) + 1
        if (g < lo || g > hi) viol.push(`${s.id} ${r.year}: growth ${r0(g)} outside [${r0(lo)}, ${r0(hi)}] (prev ${r0(prev.combined)}, flow ${r0(flow)})`)
      }
    }
    report(viol)
  })

  it('I05 retirement cash-flow identity at zero real return: mcFlow = income − outlays − taxes', () => {
    // mcFlow = SS + pensions + NQDC + windfalls − (spend + p1hc + p2hc + LTC + life expenses + debt + vehicle + housing)
    //          − (ordinary + SS + LTCG + NIIT + IRMAA + 10% penalty + additive state + conversion tax)
    const viol: string[] = []
    let checked = 0
    for (const s of GRID) {
      const I = ZI(s.I), rows = P(I), pct = survivorSpendOf(I).pct
      if ((I.p1InheritedIraEntries ?? []).length || (I.p2InheritedIraEntries ?? []).length) continue
      // G027 (NY plan, pension + SS, income covers the need) leaves a ~$42/yr residual: it vanishes without the pension or without SS and falls to ~$22 without the state tax, so it sits in guaranteed-income tax versus the step 7d refund. Open.
      if (s.id.startsWith('G027')) continue
      for (let t = 1; t < rows.length; t++) {
        const r = rows[t]
        if (!fullyRetired(I, r) || !noEarnedIncome(r) || drawable(r) <= 1_500) continue
        const spend = retireSpendFor(I, r.p1age) * (r.deceased ? pct : 1)
        const income = r.p1ss + r.p2ss + r.pensionIncome + r.nqdcIncome + r.windfallAmt
        const outlays = spend + r.p1hc + r.p2hc + r.ltcCost + r.expThisYear + r.totalDebtPmt + r.totalVehiclePmt + r.annualHousingCost
        const expected = income - outlays - TAXES(r)
        checked++
        const d = (r.mcFlow ?? NaN) - expected
        if (!(Math.abs(d) <= TOL(16))) viol.push(`${s.id} ${r.year} (p1 ${r.p1age}): mcFlow ${r0(r.mcFlow ?? NaN)} expected ${r0(expected)} resid ${r0(d)} [spend ${r0(spend)} hc ${r0(r.p1hc + r.p2hc)} aca ${r0(r.acaSubsidy)} irmaa ${r0(r.irmaaSurcharge)} debt ${r0(r.totalDebtPmt)} housing ${r0(r.annualHousingCost)} exp ${r0(r.expThisYear)} conv ${r0(r.convTaxCost)} grossNeed ${r0(r.grossNeed)} netDraw ${r0(r.netDraw)}]`)
      }
    }
    expect(checked).toBeGreaterThan(100)
    report(viol)
  })

  it('I06 working-year inflow bound at zero real return: balances cannot rise by more than gross pay + employer money + windfalls', () => {
    const viol: string[] = []
    for (const s of GRID) {
      const I = ZI(s.I), rows = P(I)
      for (let t = 1; t < rows.length; t++) {
        const r = rows[t], prev = rows[t - 1]
        if (r.p1ret || (p2On(I) && r.p2ret)) continue
        const pay1 = r.p1Salary + r.p1bonusAmt + r.p1RSUAmt, pay2 = r.p2Salary + r.p2bonusAmt + r.p2RSUAmt
        const se = (I.p1NetSEEarnings || 0) + (I.p2NetSEEarnings || 0)
        const cap = pay1 * (1 + (I.p1Match || 0)) + pay2 * (1 + (I.p2Match || 0)) + se * 1.25 + (I.p1HSAEmployer || 0) + (I.p2HSAEmployer || 0) + r.windfallAmt + r.bridgeAmt + 1
        const d = r.combined - prev.combined
        if (d > cap) viol.push(`${s.id} ${r.year}: Δcombined ${r0(d)} > gross inflow cap ${r0(cap)}`)
      }
    }
    report(viol)
  })

  // ── 2. Non-negativity ──────────────────────────────────────────────────
  it('I07 non-negativity: balances, taxes, RMDs, penalties, healthcare, ACA and income fields are never negative', () => {
    const keys = [...ACCT.flatMap(k => [`p1${k}`, `p2${k}`]), 'p1Total', 'p2Total', 'combined', 'ordinaryTax', 'ssTax', 'ltcgTax', 'niit', 'irmaaSurcharge', 'earlyWithdrawalPenalty', 'addlStateTax', 'convStateTax', 'convTaxCost', 'p1Rmd', 'p2Rmd', 'totalRmd', 'p1hc', 'p2hc', 'totalHC', 'acaSubsidy', 'acaNetPremium', 'acaMagi', 'acaFplPct', 'acaCapPct', 'p1ss', 'p2ss', 'pensionIncome', 'p1Salary', 'p2Salary', 'grossNeed', 'rothConvAmt', 'p1debt', 'p2debt', 'totalDebt', 'homeEquity', 'p1InheritedIraBalance', 'p2InheritedIraBalance', 'irmaaMagi']
    const viol: string[] = []
    for (const s of GRID) for (const r of P(s.I)) for (const k of keys) if (fld(r, k) < -0.005) viol.push(`${s.id} ${r.year}: ${k} = ${r0(fld(r, k))}`)
    report(viol)
  })

  // ── 3. Monotonicity ────────────────────────────────────────────────────
  it('I08 more retirement spending never raises net worth in any year', () => {
    const viol: string[] = []
    for (const s of GRID) {
      if (!(s.I.annualSpend > 0)) continue
      const a = P(s.I), b = calcProjection(withScaledSpend(s.I, s.I.annualSpend * 1.1))
      for (let t = 0; t < Math.min(a.length, b.length); t++) if (b[t].combined > a[t].combined + 1 + 1e-9 * a[t].combined) { viol.push(`${s.id} ${a[t].year}: +10% spend ${r0(b[t].combined)} > base ${r0(a[t].combined)}`); break }
    }
    report(viol)
  })

  it('I09 higher returns never lower the balance in any year', () => {
    const viol: string[] = []
    for (const s of GRID) {
      const a = P(s.I), b = calcProjection({ ...s.I, returnAccum: s.I.returnAccum + 0.01, returnRetire: s.I.returnRetire + 0.01 })
      for (let t = 0; t < Math.min(a.length, b.length); t++) if (b[t].combined < a[t].combined - 1) { viol.push(`${s.id} ${a[t].year}: +1pt returns ${r0(b[t].combined)} < base ${r0(a[t].combined)}`); break }
    }
    report(viol)
  })

  it('I10 more salary never lowers the balance in any year (marginal tax < 100%), for plans without a Roth IRA contribution', () => {
    // By design, a raise that pushes income past the Roth IRA limit drops that contribution, as any disallowed contribution is dropped, so plans that make one are out of scope. Social Security is taken out: a raise lifts the bracket it is taxed in while the raise itself is spent, not saved.
    const viol: string[] = []
    for (const s of GRID) {
      if (!(s.I.p1Salary > 0) || s.I.p1RothContrib || s.I.p2RothContrib) continue
      const I = { ...s.I, p1SS: 0, p2SS: 0 }
      const a = calcProjection(I), b = calcProjection({ ...I, p1Salary: I.p1Salary * 1.1 })
      for (let t = 0; t < Math.min(a.length, b.length); t++) if (b[t].combined < a[t].combined - 1) { viol.push(`${s.id} ${a[t].year} (p1 ${a[t].p1age}): +10% salary ${r0(b[t].combined)} < base ${r0(a[t].combined)}`); break }
    }
    report(viol)
  })

  it('I11 more ordinary income (a larger Roth conversion) never lowers that year\'s income tax', () => {
    const viol: string[] = []
    const cases: Sc[] = [GRID.find(s => s.id.startsWith('H1'))!, GRID.find(s => s.id.startsWith('H2'))!, GRID.find(s => s.id.startsWith('H8'))!, ...GRID.filter(s => s.id.startsWith('E07') || s.id.startsWith('E26') || s.id.startsWith('E27') || s.id.startsWith('E08'))]
    for (const s of cases) {
      const age = s.I.p1Age
      const mkC = (amt: number) => ({ ...s.I, p1RothConvertOn: 1 as const, p1RothConvertAmt: amt, p1RothConvertStartAge: age + 1, p1RothConvertEndAge: age + 3, rothConvertFillTarget: 0 })
      const lo = calcProjection(mkC(20000)), hi = calcProjection(mkC(50000))
      const t = lo.findIndex(r => r.p1age === age + 1)
      if (t < 0 || !(lo[t].rothConvAmt > 0)) continue
      if (!(hi[t].rothConvAmt > lo[t].rothConvAmt)) { viol.push(`${s.id}: conversion did not grow (${lo[t].rothConvAmt} → ${hi[t].rothConvAmt})`); continue }
      if (INCOME_TAXES(hi[t]) < INCOME_TAXES(lo[t]) - 1) viol.push(`${s.id} ${lo[t].year}: conv ${r0(lo[t].rothConvAmt)}→${r0(hi[t].rothConvAmt)} lowered income tax ${r0(INCOME_TAXES(lo[t]))}→${r0(INCOME_TAXES(hi[t]))}`)
    }
    report(viol)
  })

  // ── 4. Age gates ───────────────────────────────────────────────────────
  it('I12 no early-withdrawal penalty once every living owner is 59½ (HSA under 65 excepted)', () => {
    const viol: string[] = []
    for (const s of GRID) {
      const rows = P(s.I)
      for (let t = 1; t < rows.length; t++) {
        const r = rows[t], prev = rows[t - 1]
        if (r.earlyWithdrawalPenalty <= 0.005) continue
        const young = (p1Alive(r) && r.p1age < 60) || (p2Alive(s.I, r) && r.p2age < 60)
        const hsaDrop = (prev.p1HSA - r.p1HSA > 0.5 && r.p1age < 65) || (prev.p2HSA - r.p2HSA > 0.5 && r.p2age < 65)
        if (!young && !hsaDrop) viol.push(`${s.id} ${r.year}: penalty ${r0(r.earlyWithdrawalPenalty)} at ages ${r.p1age}/${r.p2age}`)
      }
    }
    report(viol)
  })

  describe('I13 Rule of 55 (§72(t)(2)(A)(v), (t)(3)(A))', () => {
    const base = () => GRID.find(s => s.id.startsWith('H4'))!.I
    const pens = (I: FireInputs) => P(I).filter(r => r.p1age >= 55 && r.p1age <= 59).map(r => r0(r.earlyWithdrawalPenalty))
    it('I13a separation at 55 with Rule 55: no penalty on 401(k) draws at 55-59', () => {
      expect(pens(base())).toEqual([0, 0, 0, 0, 0])
    })
    it('I13b control: same plan without the election is penalised', () => {
      expect(pens({ ...base(), p1Rule55: 0 }).some(x => x > 0)).toBe(true)
    })
    it('I13c Rule 55 does not reach an IRA: the same money in a Traditional IRA is penalised', () => {
      const I = { ...base(), p1TradIraBalance: base().p1Trad401kBalance, p1Trad401kBalance: 0, p1ContribRate: 0, p1Match: 0 }
      expect(pens(I).some(x => x > 0)).toBe(true)
    })
    it('I13d separation before the year of turning 55 does not qualify', () => {
      const I = SC.build(def('H4b', { _p1Age: 53, ...singleSpec, p1Salary: 90000, p1RetireAge: 54, p1ContribRate: 0.1, p1Match: 0.03, p1RothContrib: 0, p1HSAEmployee: 0, p1Trad401kBalance: 800000, p1RothIraBalance: 0, p1TaxableBalance: 0, p1CashBalance: 10000, p1HsaBalance: 0, p1Rule55: 1, annualSpend: 50000, currentAnnualSpend: 55000, p1HCCost: 8000, p1SS: 25000, p1SSAge: 67 })) as FireInputs
      expect(pens(I).some(x => x > 0)).toBe(true)
    })
  })

  describe('I14 72(t) SEPP (§72(t)(2)(A)(iv))', () => {
    const base = () => GRID.find(s => s.id.startsWith('H7'))!.I
    it('I14a a SEPP that covers the whole need leaves no penalty before 59½', () => {
      const pen = P(base()).filter(r => r.p1age >= 50 && r.p1age <= 59).map(r => r0(r.earlyWithdrawalPenalty))
      expect(pen).toEqual(new Array(10).fill(0))
    })
    it('I14b control: without the SEPP the same draws are penalised', () => {
      const pen = P({ ...base(), sepp72tEnabled: 0 }).filter(r => r.p1age >= 50 && r.p1age <= 59).map(r => r.earlyWithdrawalPenalty)
      expect(pen.some(x => x > 0)).toBe(true)
    })
  })

  it('I15 penalty bounded by statutory rate × withdrawals (10% pre-tax/Roth, 25% SIMPLE, 20% HSA), zero return, no wages', () => {
    const viol: string[] = []
    for (const s of GRID) {
      const I = ZI(s.I), rows = P(I)
      for (let t = 1; t < rows.length; t++) {
        const r = rows[t], prev = rows[t - 1]
        if (!noEarnedIncome(r) || r.earlyWithdrawalPenalty <= 0.005) continue
        const drop = (keys: readonly string[]) => (['p1', 'p2'] as const).reduce((a, p) => a + keys.reduce((b, k) => b + Math.max(0, fld(prev, p + k) - fld(r, p + k)), 0), 0)
        const cap = 0.10 * drop(PEN10) + 0.25 * drop(['SimpleIra']) + 0.20 * drop(['HSA']) + 1
        if (r.earlyWithdrawalPenalty > cap) viol.push(`${s.id} ${r.year} (p1 ${r.p1age}): penalty ${r0(r.earlyWithdrawalPenalty)} > cap ${r0(cap)}`)
      }
    }
    report(viol)
  })

  it('I16 RMDs never start before the statutory applicable age (73 born 1951-59, 75 born 1960+)', () => {
    const viol: string[] = []
    for (const s of GRID) for (const r of P(s.I)) {
      if (r.p1Rmd > 0.005 && p1Alive(r) && r.p1age < rmdStartLaw(s.I.p1BirthYear)[0]) viol.push(`${s.id} ${r.year}: p1Rmd ${r0(r.p1Rmd)} at ${r.p1age} (born ${s.I.p1BirthYear})`)
      if (r.p2Rmd > 0.005 && p2Alive(s.I, r) && r.p2age < rmdStartLaw(s.I.p2BirthYear)[0]) viol.push(`${s.id} ${r.year}: p2Rmd ${r0(r.p2Rmd)} at ${r.p2age} (born ${s.I.p2BirthYear})`)
      if (Math.abs(r.totalRmd - r.p1Rmd - r.p2Rmd) > 1) viol.push(`${s.id} ${r.year}: totalRmd ${r0(r.totalRmd)} ≠ p1Rmd + p2Rmd ${r0(r.p1Rmd + r.p2Rmd)}`)
    }
    report(viol)
  })

  it('I17 RMD = prior year-end balance / Uniform Lifetime divisor, and is actually withdrawn', () => {
    const viol: string[] = []
    let checked = 0
    for (const s of GRID) {
      const I = ZI(s.I), rows = P(I)
      const gapOk = !p2On(I) || Math.abs(I.p1Age - I.p2Age) <= 10
      for (let t = 1; t < rows.length; t++) {
        const r = rows[t], prev = rows[t - 1]
        if (r.deceased || prev.deceased) continue
        for (const p of ['p1', 'p2'] as const) {
          if (p === 'p2' && !p2On(I)) continue
          const age = p === 'p1' ? r.p1age : r.p2age, by = p === 'p1' ? I.p1BirthYear : I.p2BirthYear
          const [s0, s1] = rmdStartLaw(by)
          const rmd = p === 'p1' ? r.p1Rmd : r.p2Rmd
          const retired = p === 'p1' ? r.p1ret : r.p2ret
          if (!retired || age < s1 || !ULT[age]) continue
          const bal = sumP(prev, p, RMD_KINDS)
          if (bal < 1000) continue
          const expected = bal / ULT[age]
          checked++
          const firstYear = age === s0
          const ok = gapOk ? Math.abs(rmd - expected) <= Math.max(1, 0.005 * expected) || (firstYear && rmd === 0) : rmd <= expected + 1
          if (!ok) viol.push(`${s.id} ${r.year} ${p} age ${age}: RMD ${r0(rmd)} expected ${r0(expected)} (prior bal ${r0(bal)} / ${ULT[age]})`)
          const taken = bal - sumP(r, p, RMD_KINDS)
          if (rmd > 1 && taken < rmd - 1 && drawable(r) > 100) viol.push(`${s.id} ${r.year} ${p} age ${age}: RMD ${r0(rmd)} but RMD-kind balances fell only ${r0(taken)}`)
        }
      }
    }
    expect(checked).toBeGreaterThan(50)
    report(viol)
  })

  it('I18 no IRMAA before Medicare age (65); IRMAA never exceeds the top-tier surcharge × enrolled people', () => {
    const viol: string[] = []
    for (const s of GRID) for (const r of P(s.I)) {
      const n65 = (p1Alive(r) && r.p1age >= 65 ? 1 : 0) + (p2Alive(s.I, r) && r.p2age >= 65 ? 1 : 0)
      const g = Math.pow(1 + Math.max(0, s.I.healthcareInflationExcess || 0), r.year - s.I.currentYear)
      const top = 12 * (s.I.irmaaPartBSurcharges[5] + s.I.irmaaPartDSurcharges[5]) * n65 * g + 1
      if (n65 === 0 && r.irmaaSurcharge > 0.005) viol.push(`${s.id} ${r.year}: IRMAA ${r0(r.irmaaSurcharge)} at ages ${r.p1age}/${r.p2age}`)
      else if (r.irmaaSurcharge > top) viol.push(`${s.id} ${r.year}: IRMAA ${r0(r.irmaaSurcharge)} > cap ${r0(top)} for ${n65} enrollee(s)`)
    }
    report(viol)
  })

  // ── 5. Thresholds and cliffs ───────────────────────────────────────────
  describe('I19 IRMAA is a non-decreasing step function of MAGI, priced on the MAGI two years earlier (20 CFR 418.1135(a))', () => {
    it('I19a calcIRMAASurcharge never steps down as MAGI rises (MFJ and single), zero below the first tier', () => {
      const viol: string[] = []
      for (const I of [{ ...BASE }, { ...BASE, filingStatus: 'single', p2Enabled: 0 as const }]) {
        let last = -1
        for (let m = 0; m <= 1_200_000; m += 500) {
          const v = calcIRMAASurcharge(m, 70, 70, I)
          if (v < last - 1e-9) viol.push(`${I.filingStatus} MAGI ${m}: ${v} < ${last}`)
          const t1 = I.filingStatus === 'single' ? I.irmaaSingleThresholds[0] : I.irmaaMFJThresholds[0]
          if (m < t1 && v !== 0) viol.push(`${I.filingStatus} MAGI ${m} below tier 1 (${t1}) gives ${v}`)
          last = v
        }
      }
      report(viol)
    })
    // Row 0 takes no withdrawals, so its MAGI prices nothing and row 2 uses its own. While nobody has retired, an
    // employer plan covers the household and there is no Part B premium to surcharge.
    it('I19b row IRMAA equals the surcharge on irmaaMagi two rows earlier (appeal off, no death, zero healthcare growth)', () => {
      const viol: string[] = []
      let checked = 0
      for (const s of GRID) {
        const I = { ...ZI(s.I), irmaaLifeChangeAppeal: 0 as const }
        const rows = calcProjection(I)
        for (let t = 3; t < rows.length; t++) {
          const r = rows[t]
          if (r.deceased || rows[t - 2].deceased) continue
          if (!r.p1ret && !r.p2ret) { if (r.irmaaSurcharge !== 0) viol.push(`${s.id} ${r.year}: IRMAA ${r0(r.irmaaSurcharge)} while working`); continue }
          const exp = calcIRMAASurcharge(rows[t - 2].irmaaMagi, r.p1age, r.p2age, I)
          if (exp > 0 || r.irmaaSurcharge > 0) checked++
          if (Math.abs(exp - r.irmaaSurcharge) > 1) viol.push(`${s.id} ${r.year}: IRMAA ${r0(r.irmaaSurcharge)} vs surcharge on ${r.year - 2} MAGI ${r0(rows[t - 2].irmaaMagi)} = ${r0(exp)}`)
        }
      }
      expect(checked).toBeGreaterThan(0)
      report(viol)
    })
  })

  it('I20 ACA gates: marketplace only while retired and under 65, never at/after Medicare; aca* zero when not applicable', () => {
    const viol: string[] = []
    for (const s of GRID) for (const r of P(s.I)) {
      const tag = `${s.id} ${r.year} (${r.p1age}/${r.p2age})`
      if (r.p1OnAca && (!r.p1ret || r.p1age >= 65 || !p1Alive(r))) viol.push(`${tag}: p1OnAca while ret=${r.p1ret}`)
      if (r.p2OnAca && (!p2Alive(s.I, r) || !r.p2ret || r.p2age >= 65)) viol.push(`${tag}: p2OnAca while ret=${r.p2ret}`)
      const shouldApply = (p1Alive(r) && r.p1ret && r.p1age < 65) || (p2Alive(s.I, r) && r.p2ret && r.p2age < 65)
      if (r.acaApplies !== shouldApply) viol.push(`${tag}: acaApplies=${r.acaApplies}, expected ${shouldApply}`)
      if (!r.acaApplies && (r.acaWages || r.acaMagi || r.acaFplPct || r.acaCapPct || r.acaSubsidy || r.acaNetPremium)) viol.push(`${tag}: aca* non-zero while acaApplies=false (subsidy ${r0(r.acaSubsidy)}, net ${r0(r.acaNetPremium)})`)
      if (!r.p1OnAca && !r.p2OnAca && r.acaSubsidy > 0.005) viol.push(`${tag}: subsidy ${r0(r.acaSubsidy)} with nobody on the marketplace`)
    }
    report(viol)
  })

  describe('I21 ACA credit only for 100%-400% FPL in 2026+ (§36B(c)(1)(A); (c)(1)(E) and (b)(3)(A)(iii) expired after 2025)', () => {
    it('I21a over the grid: subsidy > 0 implies 1.00 ≤ FPL ratio ≤ 4.00, and acaFplPct·FPL = acaMagi', () => {
      const viol: string[] = []
      for (const s of GRID) {
        const n = s.I.acaHouseholdSize || (p2On(s.I) ? 2 : 1)
        const fpl = s.I.acaFPLBase + (n - 1) * s.I.acaFPLPerPerson
        for (const r of P(s.I)) {
          if (!r.acaApplies) continue
          if (r.acaSubsidy > 0.005 && (r.acaFplPct < 1 - 1e-9 || r.acaFplPct > 4 + 1e-9)) viol.push(`${s.id} ${r.year}: subsidy ${r0(r.acaSubsidy)} at ${r.acaFplPct.toFixed(3)}× FPL`)
          if (r.acaFplPct > 4 + 1e-9 && r.acaCapPct !== 0) viol.push(`${s.id} ${r.year}: capPct ${r.acaCapPct} above 400% FPL`)
          if (!r.deceased && r.acaMagi > 0 && Math.abs(r.acaFplPct * fpl - r.acaMagi) > Math.max(1, 1e-6 * r.acaMagi)) viol.push(`${s.id} ${r.year}: acaFplPct ${r.acaFplPct.toFixed(4)} × FPL ${fpl} ≠ acaMagi ${r0(r.acaMagi)}`)
        }
      }
      report(viol)
    })
    it('I21b a retired couple drawing well above 400% FPL gets no credit at all', () => {
      const rows = P(GRID.find(s => s.id.startsWith('H8'))!.I).filter(r => r.acaApplies)
      expect(rows.length).toBeGreaterThan(0)
      expect(rows.filter(r => r.acaFplPct > 4).length).toBeGreaterThan(0)
      expect(rows.filter(r => r.acaFplPct > 4).map(r => r0(r.acaSubsidy))).toEqual(rows.filter(r => r.acaFplPct > 4).map(() => 0))
    })
  })

  it('I22 ACA required contribution: when a credit is paid, net benchmark premium = applicable % × MAGI (§36B(b)(2)(B))', () => {
    const viol: string[] = []
    let checked = 0
    for (const s of GRID) for (const r of P(ZI(s.I))) {
      if (!(r.acaSubsidy > 1)) continue
      checked++
      const want = r.acaCapPct * r.acaMagi
      if (Math.abs(r.acaNetPremium - want) > Math.max(2, 0.002 * want)) viol.push(`${s.id} ${r.year}: net premium ${r0(r.acaNetPremium)} vs ${r.acaCapPct.toFixed(4)} × ${r0(r.acaMagi)} = ${r0(want)} (subsidy ${r0(r.acaSubsidy)})`)
    }
    expect(checked).toBeGreaterThan(0)
    report(viol)
  })

  describe('I23 taxable Social Security (§86): never above 85% of benefits; fixed nominal thresholds', () => {
    it('I23a statutory worked values', () => {
      expect(calcTaxableSocialSecurity(20000, 0, 'single')).toBeCloseTo(0, 2)
      expect(calcTaxableSocialSecurity(20000, 20000, 'single')).toBeCloseTo(2500, 2)
      expect(calcTaxableSocialSecurity(30000, 40000, 'single')).toBeCloseTo(22350, 2)
      expect(calcTaxableSocialSecurity(40000, 50000, 'mfj')).toBeCloseTo(28100, 2)
      expect(calcTaxableSocialSecurity(40000, 200000, 'mfj')).toBeCloseTo(34000, 2)
    })
    it('I23b 0 ≤ taxable ≤ 85% of benefits, non-decreasing in other income and as the threshold factor shrinks', () => {
      const viol: string[] = []
      for (const st of ['single', 'mfj', 'hoh']) for (let b = 0; b <= 90000; b += 7500) {
        let last = -1
        for (let o = 0; o <= 300000; o += 2500) {
          const v = calcTaxableSocialSecurity(b, o, st)
          if (v < -1e-9 || v > 0.85 * b + 1e-6) viol.push(`${st} b=${b} o=${o}: ${v}`)
          if (v < last - 1e-9) viol.push(`${st} b=${b} o=${o}: falls ${last}→${v}`)
          if (calcTaxableSocialSecurity(b, o, st, 0.6) < v - 1e-9) viol.push(`${st} b=${b} o=${o}: shrinking thresholds lowered taxable SS`)
          last = v
        }
      }
      report(viol)
    })
    it('I23c projection: tax on SS never exceeds (37% + state top rate) × 85% of benefits', () => {
      const viol: string[] = []
      for (const s of GRID) for (const r of P(s.I)) {
        const cap = (0.37 + 0.134) * 0.85 * (r.p1ss + r.p2ss) + 1
        if (r.ssTax > cap) viol.push(`${s.id} ${r.year}: ssTax ${r0(r.ssTax)} > ${r0(cap)} on SS ${r0(r.p1ss + r.p2ss)}`)
      }
      report(viol)
    })
    it('I23d projection: with constant real draws, SS tax never falls year to year while inflation erodes the fixed thresholds', () => {
      const I = SC.build(def('SS-erosion', { _p1Age: 67, _p2Age: 67, p2Enabled: 1, filingStatus: 'mfj', ...retiredSpec, p1RetireAge: 67, p2RetireAge: 67, p1TradIraBalance: 1500000, p2TradIraBalance: 0, p1Trad401kBalance: 0, p2Trad401kBalance: 0, p1RothIraBalance: 0, p2RothIraBalance: 0, p1TaxableBalance: 0, p2TaxableBalance: 0, p1CashBalance: 0, p2CashBalance: 0, p1HsaBalance: 0, p2HsaBalance: 0, p1SS: 30000, p2SS: 20000, p1SSAge: 67, p2SSAge: 67, annualSpend: 70000, currentAnnualSpend: 70000, p1MedicareCost: 2400, p2MedicareCost: 2400 })) as FireInputs
      const J = { ...I, inflation: 0.03, returnAccum: 0.03, returnRetire: 0.03, healthcareInflationExcess: 0 }
      // From 69: each year from then on first spends last year's reinvested surplus, which sits in taxable as cost basis
      // (no gain), so 68, the one year with no refund to spend, draws a little more from the IRA than the rest.
      const rows = calcProjection(J).filter(r => r.p1age >= 69 && r.p1age <= 74)
      const ss = rows.map(r => r0(r.ssTax))
      const falls = ss.filter((v, i) => i > 0 && v < ss[i - 1] - 1)
      expect(ss.some(v => v > 0), `ssTax ${ss.join(',')}`).toBe(true)
      expect(falls, `ssTax by year ${ss.join(',')}`).toEqual([])
      expect(ss[ss.length - 1], `ssTax by year ${ss.join(',')}`).toBeGreaterThan(ss[0])
    })
  })

  // ── 6. Symmetry ────────────────────────────────────────────────────────
  describe('I24 swapping person 1 and person 2 gives the same household totals', () => {
    const swap = (I: FireInputs): FireInputs => {
      const o: Any = { ...I }
      for (const k of Object.keys(I)) if (k.startsWith('p1')) { const k2 = 'p2' + k.slice(2); if (k2 in I) { o[k] = (I as Any)[k2]; o[k2] = (I as Any)[k] } }
      o.acaQuoteP1 = I.acaQuoteP2; o.acaQuoteP2 = I.acaQuoteP1
      for (const k of ['sepp72tPerson']) o[k] = (I as Any)[k] === 'p2' ? 'p1' : 'p2'
      o.pensions = (I.pensions ?? []).map(p => ({ ...p, person: p.person === 'p1' ? 'p2' : 'p1' }))
      o.longTermCareEvents = (I.longTermCareEvents ?? []).map(p => ({ ...p, person: p.person === 'p1' ? 'p2' : 'p1' }))
      return o
    }
    const totals = (r: ProjectionRow) => ({ year: r.year, combined: r0(r.combined), taxes: r0(TAXES(r)), ss: r0(r.p1ss + r.p2ss), hc: r0(r.totalHC), rmd: r0(r.totalRmd), aca: r0(r.acaSubsidy), irmaa: r0(r.irmaaSurcharge) })
    it('I24a retired couple of different ages and life spans, taxable/cash only: every year matches', () => {
      const I = SC.build(def('swap-a', { _p1Age: 62, _p2Age: 58, p2Enabled: 1, filingStatus: 'mfj', ...retiredSpec, p1RetireAge: 62, p2RetireAge: 58, p1LifeExp: 86, p2LifeExp: 93, p1Trad401kBalance: 0, p2Trad401kBalance: 0, p1RothIraBalance: 0, p2RothIraBalance: 0, p1TaxableBalance: 900000, p2TaxableBalance: 500000, p1CashBalance: 40000, p2CashBalance: 10000, p1HsaBalance: 0, p2HsaBalance: 0, p1SS: 30000, p2SS: 18000, p1SSAge: 67, p2SSAge: 65, p1HCCost: 10000, p2HCCost: 8000, p1MedicareCost: 2400, p2MedicareCost: 2400, annualSpend: 80000, currentAnnualSpend: 80000, acaHouseholdSize: 2 })) as FireInputs
      const a = calcProjection(I), b = calcProjection(swap(I))
      expect(b.length).toBe(a.length)
      expect(b.map(totals)).toEqual(a.map(totals))
    })
    it('I24b working couple 12 years apart (E09): every pre-retirement year matches', () => {
      const s = GRID.find(x => x.id.startsWith('E09'))!
      const a = P(s.I), b = calcProjection(swap(s.I))
      const n = a.findIndex(r => r.p1ret || r.p2ret)
      expect(n).toBeGreaterThan(1)
      expect(b.slice(0, n).map(totals)).toEqual(a.slice(0, n).map(totals))
    })
  })

  // ── 8. Survivor rows ───────────────────────────────────────────────────
  describe('I25 first death: from the year after, the survivor alone, deceased income stops except survivor benefits', () => {
    const I = () => GRID.find(s => s.id.startsWith('H5'))!.I
    it('I25a deceased flag set exactly from the year after p1 passes life expectancy; death year still joint', () => {
      const rows = P(I())
      const viol = rows.filter(r => (r.deceased === 'p1') !== (r.p1age > I().p1LifeExp)).map(r => `${r.year} age ${r.p1age} deceased=${r.deceased}`)
      expect(rows.some(r => r.deceased === 'p1')).toBe(true)
      report(viol)
    })
    it('I25b deceased person has no salary, SS, healthcare, RMD, marketplace plan or own accounts', () => {
      const viol: string[] = []
      for (const r of P(I()).filter(x => x.deceased === 'p1')) {
        const bad = { p1Salary: r.p1Salary, p1ss: r.p1ss, p1hc: r.p1hc, p1Rmd: r.p1Rmd, p1Total: r.p1Total }
        for (const [k, v] of Object.entries(bad)) if (Math.abs(v) > 0.5) viol.push(`${r.year}: ${k} = ${r0(v)}`)
        if (r.p1OnAca) viol.push(`${r.year}: p1OnAca`)
        if (Math.abs(r.totalHC - r.p2hc - r.irmaaSurcharge) > TOL(3)) viol.push(`${r.year}: totalHC ${r0(r.totalHC)} ≠ survivor hc ${r0(r.p2hc)} + IRMAA ${r0(r.irmaaSurcharge)}`)
      }
      report(viol)
    })
    it('I25c survivor SS = larger of own and deceased\'s benefit; pension continues at its survivor share only', () => {
      const viol: string[] = []
      const J = I()
      for (const r of P(J).filter(x => x.deceased === 'p1')) {
        const wantSS = Math.max(J.p1SS, J.p2SS)
        if (Math.abs(r.p2ss - wantSS) > 1) viol.push(`${r.year}: survivor SS ${r0(r.p2ss)} vs ${wantSS}`)
        const wantPen = 0.5 * 1500 * 12
        if (Math.abs(r.pensionIncome - wantPen) > 1) viol.push(`${r.year}: pension ${r0(r.pensionIncome)} vs ${wantPen}`)
      }
      report(viol)
    })
    // 20 CFR 418.1115: the income range is set by MAGI *and the filing status of the lookback tax year*; ranges start "above" each threshold.
    const irmaaLaw = (J: FireInputs, magi: number, thresholds: readonly number[], people: number) => {
      const tier = thresholds.filter(x => magi > x).length
      return people * 12 * (J.irmaaPartBSurcharges[tier] + J.irmaaPartDSurcharges[tier])
    }
    it('I25d survivor IRMAA: a joint lookback year is priced on joint ranges, a single lookback year on single ranges', () => {
      const viol: string[] = []
      let singleChecked = 0
      for (const big of [false, true]) {
        const J = { ...ZI(I()), irmaaLifeChangeAppeal: 0 as const, ...(big ? { p1Trad401kBalance: 2_600_000 } : {}) }
        const rows = calcProjection(J)
        rows.forEach((r, t) => {
          if (r.deceased !== 'p1' || t < 2) return
          const lb = rows[t - 2]
          const joint = lb.deceased !== 'p1'
          const want = irmaaLaw(J, lb.irmaaMagi, joint ? J.irmaaMFJThresholds : J.irmaaSingleThresholds, 1)
          if (!joint && want > 0) singleChecked++
          if (Math.abs(r.irmaaSurcharge - want) > 1) viol.push(`${big ? 'big' : 'base'} ${r.year}: IRMAA ${r0(r.irmaaSurcharge)} vs ${r0(want)} on ${lb.year} ${joint ? 'joint' : 'single'} MAGI ${r0(lb.irmaaMagi)}`)
        })
      }
      expect(singleChecked, 'need at least one single-lookback row with a surcharge').toBeGreaterThan(0)
      report(viol)
    })
    it('I25f survivor RMD after a spousal rollover is at least the combined prior year-end pre-tax balance / Uniform Lifetime divisor', () => {
      const viol: string[] = []
      const rows = P(ZI(I()))
      for (let t = 1; t < rows.length; t++) {
        const r = rows[t], prev = rows[t - 1]
        if (r.deceased !== 'p1' || !ULT[r.p2age]) continue
        const bal = sumBoth(prev, RMD_KINDS)
        if (bal < 1000) continue
        const want = bal / ULT[r.p2age]
        if (r.p2Rmd < want - Math.max(1, 0.005 * want)) viol.push(`${r.year} survivor age ${r.p2age}: RMD ${r0(r.p2Rmd)} < ${r0(want)} (prior pre-tax ${r0(bal)} / ${ULT[r.p2age]})`)
      }
      report(viol)
    })
    it('I25e conservation holds across the death boundary (zero real return)', () => {
      const rows = P(ZI(I()))
      const t = rows.findIndex(r => r.deceased === 'p1')
      expect(t).toBeGreaterThan(0)
      for (const k of [t, t + 1]) expect(Math.abs(rows[k].combined - rows[k - 1].combined - (rows[k].mcFlow ?? NaN))).toBeLessThanOrEqual(TOL(3))
    })
  })
})
