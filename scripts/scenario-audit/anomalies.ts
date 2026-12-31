import { calcProjection, calcMonteCarlo, calcCashFlow, calcEarliestFIRE } from '../../src/calc/engine.ts'
import type { FireInputs, ProjectionRow } from '../../src/types/index.ts'
import { baseCouple } from './edges.ts'
import { build, type ScenarioDef } from './scenarios.ts'
import type { ScenarioResult } from './run.ts'

export type Severity = 'high' | 'medium' | 'low'
export interface Anomaly { scenario: string; check: string; severity: Severity; detail: string; suspectedCalc: string }

/** All thresholds in one place. */
export const T = {
  maxEffTaxRate: 0.45,
  yoyJumpFrac: 0.6, yoyJumpMin: 6000,
  mcSolventLow: 0.2, mcInsolventHigh: 0.8,
  marginalRateMax: 0.75,
  cliffFrac: 0.35,
}

const BAL_KEYS = ['p1k401', 'p1TradIra', 'p1Roth', 'p1Taxable', 'p1HSA', 'p1Cash', 'p1457b', 'p2k401', 'p2TradIra', 'p2Roth', 'p2Taxable', 'p2HSA', 'p2Cash', 'p2457b', 'combined'] as const
const JUMP_KEYS = ['earlyWithdrawalPenalty', 'totalHC', 'ordinaryTax', 'acaSubsidy', 'irmaaSurcharge', 'netDraw', 'ltcgTax', 'ssTax', 'addlStateTax'] as const
const mk = (scenario: string, check: string, severity: Severity, detail: string, suspectedCalc: string): Anomaly => ({ scenario, check, severity, detail, suspectedCalc })
const f = (n: number): string => (Number.isFinite(n) ? Math.round(n).toLocaleString('en-US') : String(n))

export function rowTax(r: ProjectionRow): number {
  return (r.ordinaryTax || 0) + (r.ltcgTax || 0) + (r.ssTax || 0) + (r.niit || 0) + (r.addlStateTax || 0)
}

const DEPLETED_FLOOR = 25000

export function runAnomalyChecks(def: ScenarioDef, I: FireInputs, R: ScenarioResult): Anomaly[] {
  const out: Anomaly[] = []
  const id = def.id
  const proj = calcProjection(I)

  // ── integrity ──
  for (const [k, v] of Object.entries(I)) if (typeof v === 'number' && !Number.isFinite(v)) out.push(mk(id, 'input-non-finite', 'high', `input ${k} = ${v}: the engine absorbs it silently (NaN spend reads as 0 and reports success)`, 'calcProjection input coercion (|| 0)'))
  for (const [i, r] of proj.entries()) {
    for (const [k, v] of Object.entries(r)) {
      if (typeof v === 'number' && !Number.isFinite(v)) { out.push(mk(id, 'non-finite', 'high', `row ${r.year} (age ${r.p1age}) ${k} = ${v}`, `calcProjection field ${k}`)); break }
    }
    for (const k of BAL_KEYS) {
      const v = r[k] as number
      if (v < -1) { out.push(mk(id, 'negative-balance', 'medium', `${k} = ${f(v)} at p1 age ${r.p1age}`, `calcProjection (${k} draw/withdrawal order)`)); break }
    }
    if (i > 0 && r.p1age !== proj[i - 1].p1age + 1) { out.push(mk(id, 'age-sequence', 'high', `p1 age ${proj[i - 1].p1age} -> ${r.p1age}`, 'calcProjection row generation')); break }
  }
  if (proj.length < 3) out.push(mk(id, 'short-projection', 'medium', `only ${proj.length} rows`, 'calcProjection horizon'))
  for (const [k, v] of Object.entries(R)) if (typeof v === 'number' && !Number.isFinite(v)) out.push(mk(id, 'non-finite-metric', 'high', `${k} = ${v}`, `metric ${k}`))

  // ── earliest-FIRE sanity ──
  const lifeEnd = I.p1LifeExp || 90
  if (R.earliestDet !== null && R.earliestDet < I.p1Age) out.push(mk(id, 'earliest-before-today', 'high', `det earliest ${R.earliestDet} < age ${I.p1Age}`, 'analysis.ts:calcEarliestFIRE'))
  if (R.earliestMC !== null && R.earliestMC > lifeEnd) out.push(mk(id, 'earliest-after-life', 'high', `MC earliest ${R.earliestMC} > life exp ${lifeEnd}`, 'analysis.ts:calcEarliestFIREMC'))
  if (R.earliestMC !== null && R.earliestDet !== null && R.earliestMC < R.earliestDet - 1) out.push(mk(id, 'mc-earlier-than-det', 'medium', `MC earliest ${R.earliestMC} < deterministic ${R.earliestDet}`, 'analysis.ts:calcEarliestFIREMC (cash-heavy case or search bug)'))
  if (R.earliestMC === null && R.earliestDet !== null && R.earliestDet <= I.p1Age + 5 && (R.mcSuccess ?? 0) < 0.85) {
    out.push(mk(id, 'det-says-fi-mc-says-never', 'medium', `deterministic earliest ${R.earliestDet} (age ${I.p1Age}) but no age reaches the MC bar; planned-retire MC ${R.mcSuccess}`, 'analysis.ts:calcEarliestFIRE vs calcEarliestFIREMC'))
  }

  // ── deterministic vs Monte Carlo ──
  const last = proj[proj.length - 1]
  // A plan can run dry before Social Security starts and still end with a balance, so an unpaid year counts as failing.
  const solvent = last.combined - last.p1Cash - last.p2Cash > 0 && proj.every(r => (r.unfunded ?? 0) < 1)
  if (R.mcSuccess !== null) {
    if (solvent && R.mcSuccess < T.mcSolventLow) out.push(mk(id, 'det-solvent-mc-fails', 'medium', `deterministic ends with ${f(last.combined)} but MC success ${(R.mcSuccess * 100).toFixed(0)}%`, 'montecarlo.ts vs projection.ts'))
    if (!solvent && R.mcSuccess > T.mcInsolventHigh) out.push(mk(id, 'det-depleted-mc-passes', 'medium', `deterministic ends depleted but MC success ${(R.mcSuccess * 100).toFixed(0)}%`, 'montecarlo.ts vs projection.ts'))
    if (R.mcFlex !== null && R.mcFlex < R.mcSuccess - 0.02) out.push(mk(id, 'guardrails-worse', 'low', `guardrail success ${(R.mcFlex * 100).toFixed(0)}% < fixed-draw ${(R.mcSuccess * 100).toFixed(0)}%`, 'spending.ts guardrails'))
  } else if (I.p1RetireAge > 0) {
    out.push(mk(id, 'mc-null', 'low', 'Monte Carlo returned no result (nothing to simulate)', 'montecarlo.ts:monteCarloSetup'))
  }

  // ── rates and ratios ──
  if (R.cashTaxRate > T.maxEffTaxRate || R.cashTaxRate < 0) out.push(mk(id, 'effective-tax-rate', 'high', `cash-flow tax rate ${(R.cashTaxRate * 100).toFixed(1)}%`, 'cashflow.ts:calcCashFlow / tax.ts'))
  if (R.savingsRate > 1 || R.savingsRate < 0) out.push(mk(id, 'savings-rate-bounds', 'medium', `savings rate ${(R.savingsRate * 100).toFixed(1)}%`, 'cashflow.ts:calcCashFlow'))
  const ssRows = proj.filter(r => (r.p1ss || 0) + (r.p2ss || 0) > 0)
  if ((I.p1Salary || 0) + (I.p2Salary || 0) > 0 && R.inputs.income > 0 && ssRows.length && Math.max(...ssRows.map(r => (r.p1ss || 0) + (r.p2ss || 0))) > R.inputs.income * 1.0) {
    out.push(mk(id, 'ss-exceeds-income', 'medium', `SS ${f(Math.max(...ssRows.map(r => (r.p1ss || 0) + (r.p2ss || 0))))} > pre-retirement household income ${f(R.inputs.income)}`, 'ss.ts / projection.ts SS rows'))
  }
  const working = proj.filter(r => !r.bothRet && rowTax(r) > 0)
  const retired = proj.filter(r => r.bothRet && rowTax(r) > 0)
  if (working.length && retired.length) {
    const wAvg = working.reduce((s, r) => s + rowTax(r), 0) / working.length
    const rAvg = retired.reduce((s, r) => s + rowTax(r), 0) / retired.length
    if (rAvg > wAvg * 1.5 && rAvg > 15000) out.push(mk(id, 'retirement-tax-above-working', 'low', `avg retired tax ${f(rAvg)} vs working ${f(wAvg)} (RMD / conversion / draw gross-up?)`, 'tax.ts, projection.ts draw gross-up'))
  }
  const maxHcShare = Math.max(0, ...proj.filter(r => r.bothRet && r.effectiveSpend > 0).map(r => r.totalHC / (r.effectiveSpend + r.totalHC)))
  if (maxHcShare > 0.5) out.push(mk(id, 'healthcare-share', 'low', `healthcare is ${(maxHcShare * 100).toFixed(0)}% of retired outlay in some year`, 'fire.ts / ACA premium rows'))

  // ── year-over-year jumps (skip event years) ──
  const eventAges = new Set<number>([I.p1RetireAge, I.p1RetireAge + 1, I.p1SSAge, I.p1SSAge + 1, 65, 66, 67, 73, 74])
  const p2Gap = (I.p2Age || 0) - (I.p1Age || 0)
  if (I.p2Enabled) for (const a of [I.p2RetireAge, I.p2RetireAge + 1, I.p2SSAge, I.p2SSAge + 1, 65, 66, 67]) eventAges.add(a - p2Gap)
  const flagged = new Set<string>()
  for (let i = 1; i < proj.length; i++) {
    const a = proj[i - 1], b = proj[i]
    if (eventAges.has(b.p1age) || eventAges.has(a.p1age)) continue
    const depleted = a.combined < DEPLETED_FLOOR || b.combined < DEPLETED_FLOOR
    const death = ((a.p1ss || 0) > 0 && !(b.p1ss > 0)) || ((a.p2ss || 0) > 0 && !(b.p2ss > 0)) || b.p1age >= I.p1LifeExp || (I.p2Enabled === 1 && b.p2age >= I.p2LifeExp)
    const debtEnded = (a.totalDebtPmt || 0) - (b.totalDebtPmt || 0) > T.yoyJumpMin
    const preMedicare = Math.min(b.p1age, I.p2Enabled ? b.p2age : 999) < 65
    for (const k of JUMP_KEYS) {
      if (depleted || death) break
      if (k === 'earlyWithdrawalPenalty' && (b.p1age === 60 || b.p2age === 60 || b.p1age === 59 || b.p2age === 59)) continue
      if ((k === 'acaSubsidy' || k === 'totalHC') && preMedicare) continue
      if (k === 'netDraw' && debtEnded) continue
      if (k === 'ordinaryTax' && (b[k] as number) < (a[k] as number) && b.p1k401 + b.p1TradIra + b.p2k401 + b.p2TradIra < 1000) continue
      const x = (a[k] as number) || 0, y = (b[k] as number) || 0
      if (Math.abs(y - x) > T.yoyJumpMin && Math.abs(y - x) > T.yoyJumpFrac * Math.max(Math.abs(x), 1) && !flagged.has(k)) {
        flagged.add(k)
        out.push(mk(id, 'yoy-jump', 'low', `${k}: ${f(x)} -> ${f(y)} at p1 age ${b.p1age} (not a retirement/SS/Medicare/RMD year)`, `projection.ts ${k}`))
      }
    }
  }

  // ── warnings consistency ──
  const failing = (R.mcSuccess !== null && R.mcSuccess < 0.5) || !solvent
  if (failing && R.alerts.length === 0) {
    out.push(mk(id, 'failing-plan-no-alert', 'medium', `MC ${(R.mcSuccess ?? 0) * 100}% / ${solvent ? 'solvent' : 'depleted'} but no alert listed`, 'planWarnings.ts:getPlanAlerts (or alerts unavailable in this run)'))
  }
  const spendOverIncome = I.currentAnnualSpend > R.inputs.income * 1.0 && R.inputs.income > 0
  if (spendOverIncome && R.alerts.every(a => !/spend|deficit|gap|exceed/i.test(a))) out.push(mk(id, 'spend-over-income-no-alert', 'low', `current spend ${f(I.currentAnnualSpend)} > gross income ${f(R.inputs.income)} with no spending alert`, 'planWarnings.ts'))

  return out
}

// ── symmetry: swapping p1/p2 must not change household outcomes ──
function swapped(I: FireInputs): FireInputs {
  const o: Record<string, unknown> = { ...I }
  for (const k of Object.keys(I)) {
    if (/^p1/.test(k)) { const k2 = 'p2' + k.slice(2); if (k2 in I) { o[k] = (I as unknown as Record<string, unknown>)[k2]; o[k2] = (I as unknown as Record<string, unknown>)[k] } }
  }
  return o as unknown as FireInputs
}

export function runSymmetry(defs: { def: ScenarioDef; I: FireInputs }[]): Anomaly[] {
  const out: Anomaly[] = []
  for (const { def, I } of defs) {
    if (!I.p2Enabled || I.p1Age !== I.p2Age) continue
    const a = calcProjection(I), b = calcProjection(swapped(I))
    const n = Math.min(a.length, b.length)
    for (let i = 0; i < n; i++) {
      if (Math.abs(a[i].combined - b[i].combined) > Math.max(50, 0.002 * Math.abs(a[i].combined))) {
        out.push(mk(def.id, 'p1-p2-asymmetry', 'medium', `swapping partners moves combined at age ${a[i].p1age}: ${f(a[i].combined)} vs ${f(b[i].combined)}`, 'projection.ts (a p1-only code path)')); break
      }
    }
  }
  return out
}

// ── boundary sweeps on a plain couple ──
function series(patchFn: (x: number) => Record<string, unknown>, xs: number[], metric: (I: FireInputs) => number): { x: number; y: number }[] {
  return xs.map(x => ({ x, y: metric(build({ id: 'sweep', label: 'sweep', kind: 'edge', tier: 'middle', tags: [], spec: { ...baseCouple(), ...patchFn(x) } as ScenarioDef['spec'] })) }))
}

export function runSweeps(): Anomaly[] {
  const out: Anomaly[] = []
  const range = (a: number, b: number, s: number): number[] => { const r: number[] = []; for (let x = a; x <= b; x += s) r.push(x); return r }

  // 1) salary sweep: today's total tax should be monotone non-decreasing, marginal rate bounded
  const sal = series(x => ({ p1Salary: x, p2Salary: 40000 }), range(30000, 220000, 1000), I => { const cf = calcCashFlow(I); return cf.p1Taxes + cf.p2Taxes })
  for (let i = 1; i < sal.length; i++) {
    const d = sal[i].y - sal[i - 1].y
    if (d < -1) out.push(mk('SWEEP-salary', 'tax-nonmonotonic', 'high', `total tax FALLS ${f(d)} when p1 salary ${f(sal[i - 1].x)} -> ${f(sal[i].x)}`, 'tax.ts / cashflow.ts'))
    if (d / 1000 > T.marginalRateMax) out.push(mk('SWEEP-salary', 'tax-cliff', 'medium', `a $1,000 raise (${f(sal[i - 1].x)} -> ${f(sal[i].x)}) adds ${f(d)} tax (${((d / 1000) * 100).toFixed(0)}% marginal)`, 'tax.ts / cashflow.ts'))
  }

  // 2) retire-age sweep: MC success must be non-decreasing with later retirement
  const ret = series(x => ({ p1RetireAge: x, p2RetireAge: x, _p1Age: 45, _p2Age: 45, p1Trad401kBalance: 250000, p2Trad401kBalance: 200000 }), range(50, 70, 1), I => calcMonteCarlo(I, 1000)?.successRate ?? 0)
  for (let i = 1; i < ret.length; i++) if (ret[i].y < ret[i - 1].y - 0.02) out.push(mk('SWEEP-retire', 'later-retire-worse', 'high', `MC success ${(ret[i - 1].y * 100).toFixed(1)}% at retire ${ret[i - 1].x} -> ${(ret[i].y * 100).toFixed(1)}% at ${ret[i].x}`, 'montecarlo.ts / projection.ts'))
  const retDet = series(x => ({ p1RetireAge: x, p2RetireAge: x, _p1Age: 45, _p2Age: 45 }), range(50, 70, 1), I => { const p = calcProjection(I); return p[p.length - 1].combined })
  for (let i = 1; i < retDet.length; i++) if (retDet[i].y < retDet[i - 1].y - 1000) out.push(mk('SWEEP-retire', 'later-retire-lower-end-balance', 'medium', `end balance ${f(retDet[i - 1].y)} (retire ${retDet[i - 1].x}) -> ${f(retDet[i].y)} (${retDet[i].x})`, 'projection.ts'))

  // 3) contribution-rate sweep: more saving -> higher end balance
  const con = series(x => ({ p1ContribRate: x, p2ContribRate: x }), range(0, 0.4, 0.02).map(v => +v.toFixed(2)), I => { const p = calcProjection(I); return p[p.length - 1].combined })
  for (let i = 1; i < con.length; i++) if (con[i].y < con[i - 1].y - 1000) out.push(mk('SWEEP-contrib', 'more-saving-worse', 'high', `contrib ${con[i - 1].x} -> ${con[i].x} lowers end balance ${f(con[i - 1].y)} -> ${f(con[i].y)}`, 'projection.ts contribution / tax path'))

  // 4) spend sweep for an early retiree: success non-increasing in spend; ACA/IRMAA/tax cliff = cost step > cliffFrac of spend step
  const early = { _p1Age: 55, _p2Age: 55, p1RetireAge: 55, p2RetireAge: 55, p1Salary: 0, p2Salary: 0, p1ContribRate: 0, p2ContribRate: 0, p1Match: 0, p2Match: 0, p1Trad401kBalance: 450000, p2Trad401kBalance: 250000, p1TaxableBalance: 300000, p1CashBalance: 50000 }
  const spend = series(x => ({ ...early, annualSpend: x, currentAnnualSpend: x }), range(40000, 130000, 500), I => calcMonteCarlo(I, 400)?.successRate ?? 0)
  for (let i = 1; i < spend.length; i++) if (spend[i].y > spend[i - 1].y + 0.03) out.push(mk('SWEEP-spend', 'more-spend-better', 'high', `MC success ${(spend[i - 1].y * 100).toFixed(1)}% at spend ${f(spend[i - 1].x)} -> ${(spend[i].y * 100).toFixed(1)}% at ${f(spend[i].x)}`, 'montecarlo.ts / aca.ts'))
  const cost = series(x => ({ ...early, annualSpend: x, currentAnnualSpend: x }), range(40000, 130000, 500), I => {
    const p = calcProjection(I); const r = p.find(q => q.p1age === 56) ?? p[1]
    return rowTax(r) + (r.irmaaSurcharge || 0) + (r.totalHC || 0) - (r.acaSubsidy || 0) + (r.earlyWithdrawalPenalty || 0)
  })
  for (let i = 1; i < cost.length; i++) {
    const d = cost[i].y - cost[i - 1].y
    if (d > T.cliffFrac * 500 * 4) out.push(mk('SWEEP-spend', 'aca-tax-cliff', 'medium', `year-2 tax+healthcare jumps ${f(d)} for a $500 spend increase (${f(cost[i - 1].x)} -> ${f(cost[i].x)})`, 'aca.ts subsidy cliff / tax.ts / irmaa.ts'))
  }
  // 5) Rule of 55: the same election on either partner must cost the same penalty
  const r55 = (who: 'p1Rule55' | 'p2Rule55'): number => {
    const I = build({ id: 'r55', label: 'r55', kind: 'edge', tier: 'middle', tags: [], spec: { ...baseCouple(), ...early, p1Trad401kBalance: 400000, p2Trad401kBalance: 400000, p1TaxableBalance: 0, p1CashBalance: 0, [who]: 1 } as ScenarioDef['spec'] })
    return calcProjection(I).filter(r => r.p1age < 60).reduce((s, r) => s + r.earlyWithdrawalPenalty, 0)
  }
  if (Math.abs(r55('p1Rule55') - r55('p2Rule55')) > 1) out.push(mk('SWEEP-rule55', 'rule55-partner-asymmetry', 'medium', `penalty ${f(r55('p1Rule55'))} (p1 elected) vs ${f(r55('p2Rule55'))} (p2 elected)`, 'accounts.ts drawPreference / projection.ts draw order'))
  void calcEarliestFIRE
  return out
}
