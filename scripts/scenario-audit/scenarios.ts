import { DEF } from '../../src/state/defaults.ts'
import { materializeStateSnapshot } from '../../src/state/stateTaxSnapshot.ts'
import { withDerivedTaxRates, calcMonteCarlo } from '../../src/calc/engine.ts'
import { calcFRA, ownBenefitFactor } from '../../src/calc/ss.ts'
import { isMedicaidExpansionState } from '../../src/constants/acaMedicaidExpansion.ts'
import { selectedStateCode } from '../../src/state/stateTaxSnapshot.ts'
import type { FireInputs, StateCode } from '../../src/types/index.ts'

export type Tier = 'lower-middle' | 'middle' | 'upper-middle'
export type HouseholdType = 'single' | 'dual-no-kids' | 'dual-kids' | 'single-earner-kids' | 'single-parent' | 'one-part-time' | 'empty-nest'
export type Level = 'below' | 'near' | 'above' | 'no-plan'
export type Housing = 'rent' | 'mortgage' | 'paid-off'

export interface ScenarioDef {
  id: string
  label: string
  kind: 'grid' | 'edge'
  tier: Tier
  tags: string[]
  /** Life facts, in ages not birth years; build() converts. Sits on DEF. */
  spec: Partial<FireInputs> & { _p1Age: number; _p2Age?: number }
}

export const AUDIT_YEAR = DEF.currentYear

export const tierOf = (income: number): Tier => (income < 80000 ? 'lower-middle' : income < 130000 ? 'middle' : 'upper-middle')

// 2026-ish bend points; this is a plausibility estimator for the audit, not an engine figure.
function ssAnnual(salary: number, birthYear: number, claimAge: number, careerFactor = 0.85): number {
  const aime = (Math.min(salary, 184500) * careerFactor) / 12
  const pia = 0.9 * Math.min(aime, 1286) + 0.32 * Math.max(0, Math.min(aime, 7749) - 1286) + 0.15 * Math.max(0, aime - 7749)
  return Math.round(pia * 12 * ownBenefitFactor(claimAge, calcFRA(birthYear)))
}

export function build(def: ScenarioDef): FireInputs {
  const { _p1Age, _p2Age, ...rest } = def.spec
  const cy = AUDIT_YEAR
  const p2On = (rest.p2Enabled ?? 1) !== 0
  const raw: FireInputs = {
    ...DEF,
    currentYear: cy,
    p1Name: 'P1', p2Name: 'P2',
    p1Age: _p1Age, p1BirthYear: cy - _p1Age,
    p2Age: p2On ? (_p2Age ?? _p1Age) : 0, p2BirthYear: p2On ? cy - (_p2Age ?? _p1Age) : 0,
    p1LifeExp: 90, p2LifeExp: p2On ? 90 : 0,
    swr: 0.04, guardFloor: 0.8, guardCeiling: 1.2,
    survivorSpendPct: DEF.survivorSpendPct || 0.75,
    ...rest,
  }
  // A Roth balance with no contribution basis and a clock that starts this year is all taxable earnings, which no long-time saver has.
  for (const p of ['p1', 'p2'] as const) {
    const bal = raw[`${p}RothIraBalance`] || 0, age = p === 'p1' ? raw.p1Age : raw.p2Age
    if (rest[`${p}RothContribBasis`] === undefined) raw[`${p}RothContribBasis`] = Math.round(bal * 0.7)
    if (rest[`${p}RothFirstContributionYear`] === undefined && bal > 0) raw[`${p}RothFirstContributionYear`] = cy - Math.min(15, Math.max(0, age - 27))
  }
  // DEF has benchmarkPremium 0, which switches ACA modelling off entirely; a real pre-65 household has a quote.
  const code = selectedStateCode(raw.stateTaxSelection)
  if (rest.benchmarkPremium === undefined) raw.benchmarkPremium = (raw.p1HCCost || 0) + (p2On ? raw.p2HCCost || 0 : 0)
  if (rest.acaStateExpanded === undefined && code) raw.acaStateExpanded = isMedicaidExpansionState(code) ? 1 : 0
  return withDerivedTaxRates(raw)
}

// ── seeded PRNG so the 100 are reproducible ─────────────────────────
function mulberry32(seed: number): () => number {
  let a = seed >>> 0
  return () => {
    a = (a + 0x6D2B79F5) >>> 0
    let t = Math.imul(a ^ (a >>> 15), 1 | a)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

const STAGES = [28, 37, 47, 56, 64]
const TYPES: HouseholdType[] = ['single', 'dual-no-kids', 'dual-kids', 'single-earner-kids', 'single-parent', 'one-part-time', 'empty-nest']
const LEVELS: Level[] = ['below', 'near', 'above']
const TIER_INCOME: Record<Tier, number> = { 'lower-middle': 65000, middle: 105000, 'upper-middle': 165000 }
const STATES: StateCode[] = ['CA', 'TX', 'NY', 'FL', 'OH', 'NC', 'WA', 'IL', 'PA', 'GA', 'MA', 'AZ']

// Median-ish total retirement+taxable savings as a multiple of household income, by stage (SCF-shaped, coarse).
const SAVED_MULT = [0.25, 0.9, 1.9, 3.2, 4.5]
const LEVEL_MULT: Record<Level, number> = { below: 0.25, near: 1, above: 2.2, 'no-plan': 0.1 }
const LEVEL_RATE: Record<Level, number> = { below: 0.03, near: 0.07, above: 0.13, 'no-plan': 0 }

function validCell(type: HouseholdType, stageIdx: number): boolean {
  if (type === 'empty-nest') return stageIdx >= 3
  if (type === 'dual-kids' || type === 'single-earner-kids' || type === 'single-parent') return stageIdx >= 0 && stageIdx <= 3
  return true
}

function gridSpec(rand: () => number, type: HouseholdType, stageIdx: number, tier: Tier, level: Level): ScenarioDef {
  const age1 = STAGES[stageIdx] + Math.round((rand() - 0.5) * 4)
  const retiredAlready = (stageIdx === 4 && rand() < 0.7) || (stageIdx === 3 && rand() < 0.25)
  const income = Math.round((TIER_INCOME[tier] * (0.85 + rand() * 0.3)) / 1000) * 1000
  const couple = type !== 'single' && type !== 'single-parent'
  const gap = couple ? Math.round((rand() - 0.3) * 6) : 0
  const age2 = age1 - gap
  const housing: Housing = stageIdx === 0 ? (rand() < 0.75 ? 'rent' : 'mortgage') : stageIdx === 4 ? (rand() < 0.7 ? 'paid-off' : 'mortgage') : rand() < 0.2 ? 'rent' : rand() < 0.75 ? 'mortgage' : 'paid-off'
  const state = STATES[Math.floor(rand() * STATES.length)]
  const claim = rand() < 0.25 ? 62 : rand() < 0.2 ? 70 : 67

  // income split
  let s1 = income, s2 = 0
  if (type === 'dual-no-kids' || type === 'dual-kids' || type === 'empty-nest') { const share = 0.5 + (rand() - 0.5) * 0.4; s1 = Math.round(income * share); s2 = income - s1 }
  if (type === 'one-part-time') { s1 = Math.round(income * 0.72); s2 = income - s1 }
  if (type === 'single-earner-kids') { s1 = income; s2 = 0 }

  const savedBase = income * SAVED_MULT[stageIdx] * LEVEL_MULT[level]
  const rate = LEVEL_RATE[level]
  const hasPlan = level !== 'no-plan'
  const spec: ScenarioDef['spec'] = { _p1Age: age1, _p2Age: age2 }
  const o: Partial<FireInputs> = spec

  o.p2Enabled = couple ? 1 : 0
  o.filingStatus = type === 'single' ? 'single' : type === 'single-parent' ? 'hoh' : 'mfj'
  o.stateTaxSelection = materializeStateSnapshot(state)
  o.p1Salary = retiredAlready ? 0 : s1
  o.p2Salary = couple ? (retiredAlready ? 0 : s2) : 0
  o.p1SalaryGrowth = 0.01; o.p2SalaryGrowth = 0.01
  const retire = retiredAlready ? age1 : Math.max(age1 + 1, claim >= 67 ? 65 + Math.round(rand() * 3) : 62)
  o.p1RetireAge = retire
  o.p2RetireAge = couple ? Math.max(age2 + 1, retire - gap) : 0
  if (retiredAlready) o.p2RetireAge = couple ? age2 : 0

  // balances: 70% pretax / 15% roth / 10% taxable / 5% cash of savedBase; split between partners by income share
  const share1 = couple && income > 0 ? s1 / (s1 + s2 || 1) : 1
  const splitBal = (total: number, p: 'p1' | 'p2', f: number) => Math.round(total * f * (p === 'p1' ? share1 : 1 - share1))
  const retTotal = hasPlan ? savedBase : savedBase * 0.5
  for (const p of ['p1', 'p2'] as const) {
    if (p === 'p2' && !couple) continue
    const k = (o as Record<string, number>)
    k[`${p}Trad401kBalance`] = hasPlan ? splitBal(retTotal, p, 0.62) : 0
    k[`${p}TradIraBalance`] = hasPlan ? splitBal(retTotal, p, 0.08) : splitBal(retTotal, p, 0.4)
    k[`${p}RothIraBalance`] = splitBal(retTotal, p, 0.2)
    k[`${p}TaxableBalance`] = splitBal(retTotal, p, 0.1) + (hasPlan ? 0 : splitBal(retTotal, p, 0.3))
    k[`${p}HsaBalance`] = rand() < 0.3 ? Math.round(2000 + rand() * 8000) : 0
    k[`${p}CashBalance`] = Math.round(Math.max(3000, income * (0.04 + rand() * 0.1)) * (p === 'p1' ? share1 : 1 - share1) * (couple ? 1 : 1))
    k[`${p}ContribRate`] = rate
    k[`${p}Match`] = hasPlan && rand() < 0.65 ? 0.03 : 0
    k[`${p}RothContrib`] = level === 'above' ? 5000 : level === 'near' && rand() < 0.3 ? 2000 : 0
    k[`${p}CoveredByWorkplacePlan`] = hasPlan ? 1 : 0
  }
  if (retiredAlready) { for (const p of ['p1', 'p2'] as const) { const k = o as Record<string, number>; k[`${p}ContribRate`] = 0; k[`${p}Match`] = 0; k[`${p}RothContrib`] = 0; k[`${p}HSAEmployee`] = 0 } }

  // spending: share of gross by tier (lower-income households spend a larger share)
  const spendShare = tier === 'lower-middle' ? 0.78 : tier === 'middle' ? 0.70 : 0.60
  const gross = income
  const kidsCost = type === 'dual-kids' || type === 'single-earner-kids' || type === 'single-parent' ? 0.12 : 0
  const curSpend = Math.round((gross * (spendShare + kidsCost * 0.5)) / 1000) * 1000
  o.currentAnnualSpend = curSpend
  o.annualSpend = Math.round((curSpend * (kidsCost ? 0.72 : 0.85)) / 1000) * 1000
  if (housing === 'paid-off' || stageIdx >= 3) o.annualSpend = Math.round((o.annualSpend ?? 0) * 0.92 / 1000) * 1000
  if (retiredAlready) o.currentAnnualSpend = o.annualSpend

  // kids: ACA household size + childcare/college life expenses
  if (kidsCost) {
    const nKids = type === 'single-parent' ? 1 + (rand() < 0.4 ? 1 : 0) : 2
    o.acaHouseholdSize = (couple ? 2 : 1) + nKids
    const kidAge = Math.max(0, Math.min(14, age1 - 28 + Math.round(rand() * 3)))
    o.lifeExpenses = [{ label: 'College', amount: 22000 * nKids, person: 'p1', age: age1 + (18 - kidAge) }]
  } else {
    o.acaHouseholdSize = couple ? 2 : 1
  }

  // debt
  if (housing === 'mortgage') { o.p1DebtBalance = Math.round(income * (stageIdx === 0 ? 2.5 : stageIdx <= 2 ? 1.9 : 1)); o.p1DebtRate = 0.0475; o.p1DebtMonthlyPayment = Math.round(o.p1DebtBalance * 0.0065) }
  if (rent(housing) && stageIdx <= 1) o.currentAnnualRent = Math.round(income * 0.25)
  if (stageIdx <= 1 && rand() < 0.4) { o.p2DebtBalance = Math.round(20000 + rand() * 30000); o.p2DebtRate = 0.055; o.p2DebtMonthlyPayment = 400 }

  // healthcare + SS
  const hcPerPerson = state === 'CA' || state === 'NY' || state === 'MA' ? 11000 : 8500
  o.p1HCCost = hcPerPerson; o.p2HCCost = couple ? hcPerPerson : 0
  o.p1MedicareCost = 2400; o.p2MedicareCost = couple ? 2400 : 0
  o.p1SSAge = claim; o.p2SSAge = claim
  o.p1SS = ssAnnual(retiredAlready ? s1 || income * 0.7 : s1, AUDIT_YEAR - age1, claim)
  o.p2SS = couple ? ssAnnual(s2 || income * 0.2, AUDIT_YEAR - age2, claim, s2 === 0 ? 0.4 : 0.85) : 0
  if (rand() < 0.1 && couple) o.pensions = [{ label: 'pension', person: 'p1', monthlyAmount: 1200, startAge: 65, colaPct: 0, survivorContinuationPct: 0.5 }]
  if (rand() < 0.1) { o.p1NetSEEarnings = Math.round(s1 * 0.5); }

  return {
    id: '', label: `${type} age${age1}${couple ? '/' + age2 : ''} $${Math.round(income / 1000)}k ${level} ${housing} ${state}${retiredAlready ? ' retired' : ''}`,
    kind: 'grid', tier: tierOf(income), tags: [type, `stage${stageIdx}`, tier, level, housing, state, `claim${claim}`, ...(retiredAlready ? ['retired'] : [])],
    spec,
  }
}
const rent = (h: Housing): boolean => h === 'rent'

export const GRID_COUNT = 250
const SATURATION_CAP = 0.2
const MIN_TYPE_SHARE = 0.08
const MAX_REDRAWS = 12

export function gridScenarios(seed = 20261210, count = GRID_COUNT): ScenarioDef[] {
  const rand = mulberry32(seed)
  const tiers: Tier[] = ['lower-middle', 'middle', 'upper-middle']
  const cells: { type: HouseholdType; stage: number; tier: Tier; level: Level }[] = []
  for (const type of TYPES) for (let s = 0; s < 5; s++) { if (!validCell(type, s)) continue; for (const tier of tiers) for (const level of LEVELS) cells.push({ type, stage: s, tier, level }) }
  // stratified shuffle: guarantee every type and tier is covered, then fill by seeded shuffle
  const shuffled = cells.map(c => ({ c, r: rand() })).sort((a, b) => a.r - b.r).map(x => x.c)
  const picked: typeof cells = []
  const perTier: Record<Tier, number> = { 'lower-middle': 0, middle: 0, 'upper-middle': 0 }
  const perType: Record<string, number> = {}
  const tierCap = Math.ceil(count * 0.34), typeCap = Math.ceil(count * 0.18)
  // every household type gets at least MIN_TYPE_SHARE of the grid, cycling its own cells (empty-nest has only a few valid ones)
  for (const type of TYPES) {
    const own = shuffled.filter(c => c.type === type)
    for (let i = 0; i < Math.ceil(count * MIN_TYPE_SHARE); i++) {
      const c = own[i % own.length]
      picked.push(c); perTier[c.tier]++; perType[type] = (perType[type] ?? 0) + 1
    }
  }
  // each pass walks the shuffled cells once; later passes revisit a cell with fresh random draws (income, state, claim age, housing)
  for (let pass = 0; pass < 10 && picked.length < count; pass++) {
    for (const c of shuffled) {
      if (picked.length === count) break
      if (perTier[c.tier] >= tierCap) continue
      if ((perType[c.type] ?? 0) >= typeCap) continue
      picked.push(c); perTier[c.tier]++; perType[c.type] = (perType[c.type] ?? 0) + 1
    }
  }
  // 'no-plan' variants for ~8% of picks
  // Keep the grid informative: at most SATURATION_CAP of the scenarios may sit near 0% or near 100%
  // Monte Carlo success, since a plan that fails (or passes) by a mile exercises no boundary. A cell is redrawn
  // (fresh income, state, balances, claim age) up to MAX_REDRAWS times before a saturated result is accepted.
  const quota = { low: Math.floor(count * SATURATION_CAP), high: Math.floor(count * SATURATION_CAP) }
  const used = { low: 0, high: 0 }
  const out: ScenarioDef[] = []
  for (const c of picked) {
    const level: Level = rand() < 0.08 ? 'no-plan' : c.level
    let d = gridSpec(rand, c.type, c.stage, c.tier, level)
    for (let attempt = 0; attempt < MAX_REDRAWS; attempt++) {
      const rate = calcMonteCarlo(build(d), 150)?.successRate ?? 0
      const band = rate < 0.05 ? 'low' : rate > 0.95 ? 'high' : null
      if (band === null) break
      if (used[band] < quota[band]) { used[band]++; break }
      d = gridSpec(rand, c.type, c.stage, c.tier, attempt % 2 === 0 ? (band === 'low' ? 'above' : 'below') : level)
    }
    d.id = `G${String(out.length + 1).padStart(3, '0')}`
    out.push(d)
  }
  return out
}
