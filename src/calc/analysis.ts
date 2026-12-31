import { r2 } from '../format/index'
import { TIER_SPEND, planCoastFIRE, retirementRow, rowAtAge } from './fire.js'
import { calcProjection, steadyStateNetDraw, withScaledSpend } from './projection.js'
import { calcMonteCarloRate } from './montecarlo.js'
import { clampAge } from './bounds.js'
import { MC_DEFAULT_ITERATIONS, MC_DEFAULT_SEED, MC_OK_THRESHOLD } from '../constants/financial.js'
import type { CalcInputs, EarliestFireResult, FireInputs, MonteCarloMode, ScenarioResult, SpectrumEarliestFire, SpectrumTier } from '../types/index.js'

interface ScenarioDef {
  label: string
  overrides: Partial<FireInputs>
}

// The later of the two life expectancies, as a P1 age: P2's is shifted by the age gap so an
// older partner doesn't stretch the search horizon, and a younger one is carried to their own
// life expectancy. A turned-off P2 is ignored. This is the projection's own last row.
function lastP1Age(I: CalcInputs): number {
  const p1End = clampAge(I.p1LifeExp || 90, 90)
  if (I.p2Enabled === 0) return p1End
  const p2End = clampAge(I.p2LifeExp || 90, 90)
  return Math.max(p1End, p2End - ((I.p2Age || 0) - (I.p1Age || 0)))
}

/** P1 retiring at `p1RetireAge`, with P2 retiring on the same calendar date (offset by the age gap): the household
 *  retirement every earliest-age search tries, so the plan optimizer's ages agree with the Dashboard headline. A P2 who
 *  has already retired keeps their own age: moving it to P1's date would put them back to work until then. */
export function alignedRetirement(I: CalcInputs, p1RetireAge: number): { p1RetireAge: number; p2RetireAge: number } {
  return { p1RetireAge, p2RetireAge: p2HasRetired(I) ? I.p2RetireAge : p1RetireAge + (I.p2Age || 0) - (I.p1Age || 0) }
}

/** P1 has reached their retirement age: the earliest-age search has no age left to choose, since nobody is modelled going back to work. */
export const p1HasRetired = (I: Pick<CalcInputs, 'p1Age' | 'p1RetireAge'>): boolean =>
  (I.p1RetireAge || 0) > 0 && (I.p1Age || 0) >= I.p1RetireAge

/** The planned P1 retirement age moved by each offset, keeping only ages still ahead; none once P1 has retired. */
export function openRetireAges(I: Pick<CalcInputs, 'p1Age' | 'p1RetireAge'>, offsets: readonly number[]): number[] {
  if (p1HasRetired(I) || !(I.p1RetireAge > 0)) return []
  return offsets.map(d => I.p1RetireAge + d).filter(age => age === I.p1RetireAge || age >= Math.ceil(I.p1Age || 0))
}

/** Everyone in the plan has retired: nobody earns or saves, and the portfolio pays the spending. */
export const everyoneRetired = (I: Pick<CalcInputs, 'p1Age' | 'p1RetireAge' | 'p2Enabled' | 'p2Age' | 'p2RetireAge'>): boolean =>
  p1HasRetired(I) && (I.p2Enabled === 0 || p2HasRetired(I))

/** A partner who has reached their retirement age, so the earliest-age searches leave their age alone. */
export const p2HasRetired = (I: Pick<CalcInputs, 'p2Enabled' | 'p2Age' | 'p2RetireAge'>): boolean =>
  I.p2Enabled !== 0 && (I.p2RetireAge || 0) > 0 && (I.p2Age || 0) >= I.p2RetireAge

// Iterates P1 retirement ages from current age onward. P2 retires at the same
// calendar date (offset by age gap) so the result reflects true household
// self-sufficiency — not P2's salary propping up an early P1 retirement.
// Returns the earliest P1 age whose projection still holds money at the end of both partners' life expectancy. Cash
// counts: it is drawn once every invested account is empty, so a reserve still held at the end is one the plan never
// needed. Only the end balance is tested: a shortfall no retirement age can fix (a down payment larger than P1's
// liquid money) must not leave the headline with no lower bound to search from.
export function calcEarliestFIRE(I: CalcInputs): number | null {
  const lifeEnd  = lastP1Age(I)
  const startAge = Math.max(I.p1Age || 30, 1)

  for (let retireAge = startAge; retireAge <= lifeEnd - 5; retireAge++) {
    const aligned = alignedRetirement(I, retireAge)
    const proj    = calcProjection(I, aligned.p1RetireAge, aligned.p2RetireAge)
    if (proj[proj.length - 1].combined > 0) return retireAge
  }
  return null
}

/** The last P1 retirement age calcEarliestFIREMC tries: five years short of the plan's horizon. */
export function earliestSearchHorizon(I: CalcInputs): number {
  const G: CalcInputs = I.p2Enabled !== 0 ? I : { ...I, p2LifeExp: I.p1LifeExp }
  return lastP1Age(G) - 5
}

/**
 * The earliest P1 retirement age whose `rate(age)` reaches `threshold`, the bisection behind the headline earliest age.
 * The average-return survival age is only the lower bound (if the average path runs dry, most random paths do too), so
 * the search starts there and bisects up to the horizon; a cash-heavy household that clears the bar there searches the
 * whole range below it instead. Bisecting assumes the rate rises with retirement age. Null when even the horizon fails.
 * `rate` should be memoized by the caller: the result reads it again at the age found and the year before.
 */
export function bisectEarliestAge(I: CalcInputs, rate: (age: number) => number, threshold: number): number | null {
  const search = earliestAgeProbes(I, threshold)
  let probe = search.next()
  while (!probe.done) probe = search.next(rate(probe.value))
  return probe.value
}

/** The same bisection one age at a time: yields the age to test and is sent its rate, so a caller can work a rate out elsewhere. */
export function* earliestAgeProbes(I: CalcInputs, threshold: number): Generator<number, number | null, number> {
  const G: CalcInputs = I.p2Enabled !== 0 ? I : { ...I, p2LifeExp: I.p1LifeExp }
  const lo0 = calcEarliestFIRE(G)
  if (lo0 === null) return null
  const startAge = Math.max(G.p1Age || 30, 1)
  let lo = lo0
  let hi = earliestSearchHorizon(I)
  if ((yield hi) < threshold) return null
  if ((yield lo0) >= threshold) {
    lo = startAge
    hi = lo0
  }
  while (lo < hi) {
    const mid = Math.floor((lo + hi) / 2)
    if ((yield mid) >= threshold) hi = mid
    else lo = mid + 1
  }
  return lo
}

// Earliest P1 retirement age whose Monte Carlo success rate reaches `threshold`, with P2
// retiring on the same calendar date as in calcEarliestFIRE (bisectEarliestAge). Every age
// uses the same seed, so the draws are identical across ages.
export function calcEarliestFIREMC(
  I: CalcInputs,
  { n = MC_DEFAULT_ITERATIONS, seed = MC_DEFAULT_SEED, threshold = MC_OK_THRESHOLD, mode = 'normal' }: { n?: number; seed?: number; threshold?: number; mode?: MonteCarloMode } = {},
): EarliestFireResult {
  const G: CalcInputs = I.p2Enabled !== 0 ? I : { ...I, p2LifeExp: I.p1LifeExp }
  const none: EarliestFireResult = { age: null, successRate: null, rateBefore: null, plannedRate: null, iterations: n, threshold }
  const startAge = Math.max(G.p1Age || 30, 1)
  const memo = new Map<number, number>()
  const rate = (age: number): number => {
    let r = memo.get(age)
    if (r === undefined) {
      r = calcMonteCarloRate({ ...G, ...alignedRetirement(G, age) }, n, seed, mode) ?? 0
      memo.set(age, r)
    }
    return r
  }

  // The plan's own P2 retirement age, not the aligned one rate() uses. When they coincide it is the
  // same simulation as a probe the search already ran, so that rate is reused.
  const plannedRate = (): number =>
    G.p2RetireAge === alignedRetirement(G, G.p1RetireAge).p2RetireAge && memo.has(G.p1RetireAge)
      ? memo.get(G.p1RetireAge)!
      : calcMonteCarloRate(G, n, seed, mode) ?? 0

  if (p1HasRetired(G)) {
    // Null when there is nothing to simulate (no portfolio): the screens show no verdict rather than 0%.
    const planned = calcMonteCarloRate(G, n, seed, mode)
    const clears = planned !== null && planned >= threshold
    return { age: clears ? G.p1Age : null, successRate: clears ? planned : null, rateBefore: null, plannedRate: planned, iterations: n, threshold, retired: true }
  }

  const age = bisectEarliestAge(I, rate, threshold)
  if (age === null) return none
  return {
    age,
    successRate: rate(age),
    rateBefore: age > startAge ? rate(age - 1) : null,
    plannedRate: G.p1RetireAge > 0 ? plannedRate() : null,
    iterations: n,
    threshold,
  }
}

// The plan success rate with P1 retiring at each of `ages` and everything else, P2's retirement age included, as planned.
// The plan's own age therefore gives the Dashboard's rate. Null where there is nothing to simulate.
export function retireAgeRates(
  I: CalcInputs,
  ages: readonly number[],
  { n = MC_DEFAULT_ITERATIONS, seed = MC_DEFAULT_SEED, mode = 'normal' }: { n?: number; seed?: number; mode?: MonteCarloMode } = {},
): (number | null)[] {
  return ages.map(age => calcMonteCarloRate({ ...I, p1RetireAge: age }, n, seed, mode))
}

// The Monte Carlo earliest age for each spend-based FIRE Spectrum tier: the same search as the
// headline, with annualSpend set to the tier's basis. Healthcare is its own input, so it stays
// unscaled, as it does in the tier's target (fire.ts). Standard is the headline itself, and
// Flamingo / Conservative change the target rather than the spend, so they have no entry here.
// A spend phase overrides annualSpend at the ages it covers, so each phase scales by the same ratio.
export function calcSpectrumTier(I: CalcInputs, tier: SpectrumTier, options: Parameters<typeof calcEarliestFIREMC>[1] = {}): EarliestFireResult {
  return calcEarliestFIREMC(withScaledSpend(I, TIER_SPEND[tier](I.annualSpend || 0)), options)
}

export function calcSpectrumEarliestFIRE(I: CalcInputs, options: Parameters<typeof calcEarliestFIREMC>[1] = {}): SpectrumEarliestFire {
  return {
    lean:    calcSpectrumTier(I, 'lean', options),
    barista: calcSpectrumTier(I, 'barista', options),
    chubby:  calcSpectrumTier(I, 'chubby', options),
    fat:     calcSpectrumTier(I, 'fat', options),
  }
}

// Runs calcProjection for each scenario definition and returns comparative stats.
export function calcScenarios(I: CalcInputs, scenarioDefs: ScenarioDef[] | null = null): ScenarioResult[] {
  const ages = p1HasRetired(I) ? [I.p1RetireAge] : openRetireAges(I, [-5, -2, 0, 2, 5])
  const defaultDefs = ages.map((age): ScenarioDef => {
    const by = age - I.p1RetireAge
    return by === 0 ? { label: 'Current', overrides: {} }
      : { label: `Retire ${by > 0 ? '+' : '−'}${Math.abs(by)}`, overrides: { p1RetireAge: age, p2RetireAge: I.p2RetireAge } }
  })
  const defs = scenarioDefs ?? defaultDefs

  return defs.map(def => {
    const s: CalcInputs = { ...I, ...def.overrides }
    if ((s.p1RetireAge || 0) <= 0 || (s.p2Enabled !== 0 && (s.p2RetireAge || 0) <= 0)) return null
    const proj   = calcProjection(s, s.p1RetireAge, s.p2RetireAge)
    const retRow = retirementRow(proj, s.p1RetireAge)
    const age90  = rowAtAge(proj, 90)
    const coast  = planCoastFIRE(s, proj)
    const p1hc   = s.p1RetireAge < 65 ? s.p1HCCost : s.p1MedicareCost
    const p2hc   = s.p2Enabled === 0 ? 0 : s.p2RetireAge < 65 ? s.p2HCCost : s.p2MedicareCost
    return {
      label: def.label,
      p1Age: s.p1RetireAge, p2Age: s.p2RetireAge,
      portfolio: retRow.combined,
      pctFunded: retRow.pctFunded,
      surplusOverFire: retRow.combined - retRow.fireTarget,
      coastToday: proj[0].combined >= coast,
      netDrawPreSS:  r2(s.annualSpend + p1hc + p2hc),
      netDrawPostSS: r2(steadyStateNetDraw(proj, s)),
      portfolioAt90: age90.combined,
      at90Age: age90.p1age,
      isCurrent: s.p1RetireAge === I.p1RetireAge && s.p2RetireAge === I.p2RetireAge
                 && !def.overrides.annualSpend && !def.overrides.returnRetire,
    }
  }).filter((v): v is ScenarioResult => v !== null)
}
