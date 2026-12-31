import { calcMonteCarloRate } from './montecarlo.js'
import { calcEarliestFIREMC, earliestSearchHorizon } from './analysis.js'
import { calcProjection, withScaledSpend } from './projection.js'
import { retirementRow } from './fire.js'
import { ssClaimSet } from './optimizer/space.js'
import { withDerivedTaxRates } from './tax.js'
import { earliestOpenClaim } from './ss.js'
import { fmt$ } from '../format/index.js'
import {
  MC_DEFAULT_ITERATIONS, MC_DEFAULT_SEED,
  SENSITIVITY_RATE_SWING, SENSITIVITY_STD_DEV_SWING, SENSITIVITY_PCT_SWING,
  SENSITIVITY_AGE_SWING, SENSITIVITY_LIFE_SWING, SENSITIVITY_LIFE_MAX,
} from '../constants/financial.js'
import type {
  CalcInputs, MonteCarloMode, SensitivityDriverOutcome, SensitivityMetric, SensitivityResult, SensitivityRow,
} from '../types/index.js'

type Side = 'down' | 'up'

interface SensitivityDriver {
  id: string
  label: string
  applies: (I: CalcInputs, metric: SensitivityMetric) => boolean
  /** The inputs with this driver moved one way. Derived tax rates are re-derived by the caller. */
  change: (I: CalcInputs, side: Side) => CalcInputs
  /** What the input became, for the row's caption. */
  describe: (I: CalcInputs, next: CalcInputs, side: Side) => string
}

const dir = (side: Side): 1 | -1 => (side === 'up' ? 1 : -1)
const r4 = (v: number): number => Math.round(v * 1e4) / 1e4
const p2On = (I: CalcInputs): boolean => I.p2Enabled !== 0

const pctLabel = (v: number): string => `${+(v * 100).toFixed(2)}%`
const signed = (n: number, unit: string): string =>
  n === 0 ? 'no change' : `${n > 0 ? '+' : '−'}${Math.abs(+n.toFixed(2))} ${unit}`

// A partner who has already retired (or started claiming) is left where they are: moving that
// date would put them back to work or rewrite benefits already being paid.
const p1Retired = (I: CalcInputs): boolean => (I.p1Age || 0) >= (I.p1RetireAge || 0)
const p2Retired = (I: CalcInputs): boolean => !p2On(I) || (I.p2Age || 0) >= (I.p2RetireAge || 0)
const p1Claiming = (I: CalcInputs): boolean => (I.p1Age || 0) >= (I.p1SSAge || 0)
const p2Claiming = (I: CalcInputs): boolean => !p2On(I) || (I.p2Age || 0) >= (I.p2SSAge || 0)

// The statutory claiming window, as in the claim-age sweep in ss.ts.
const clampClaim = (age: number): number => Math.min(70, Math.max(62, age))

// The claim moved by `years`, never to before today, with the stored benefit restated for the new age.
const shiftClaim = (I: CalcInputs, who: 'p1' | 'p2', years: number): Partial<CalcInputs> => {
  const claimAge = who === 'p1' ? I.p1SSAge : I.p2SSAge
  const earliest = earliestOpenClaim(I, who)
  return earliest === null ? {} : ssClaimSet(I, who, clampClaim(Math.max(earliest, claimAge + years)))
}

const DRIVERS: readonly SensitivityDriver[] = [
  {
    id: 'inflation', label: 'Inflation',
    applies: () => true,
    change: (I, s) => ({ ...I, inflation: Math.max(0, r4(I.inflation + dir(s) * SENSITIVITY_RATE_SWING)) }),
    describe: (_I, N) => pctLabel(N.inflation),
  },
  {
    id: 'return', label: 'Investment return',
    applies: () => true,
    change: (I, s) => ({
      ...I,
      returnAccum: r4(I.returnAccum + dir(s) * SENSITIVITY_RATE_SWING),
      returnRetire: r4(I.returnRetire + dir(s) * SENSITIVITY_RATE_SWING),
    }),
    describe: (_I, N) => `${pctLabel(N.returnAccum)} / ${pctLabel(N.returnRetire)}`,
  },
  {
    id: 'retireAge', label: 'Retirement age',
    // Earliest-age already searches over the retirement age.
    applies: (I, m) => m !== 'earliestAge' && !(p1Retired(I) && p2Retired(I)),
    change: (I, s) => {
      const d = dir(s) * SENSITIVITY_AGE_SWING
      return {
        ...I,
        p1RetireAge: p1Retired(I) ? I.p1RetireAge : Math.max(I.p1Age, I.p1RetireAge + d),
        p2RetireAge: p2Retired(I) ? I.p2RetireAge : Math.max(I.p2Age, I.p2RetireAge + d),
      }
    },
    describe: (I, N) => signed(p1Retired(I) ? N.p2RetireAge - I.p2RetireAge : N.p1RetireAge - I.p1RetireAge, 'yrs'),
  },
  {
    id: 'volatility', label: 'Return volatility',
    applies: (_I, m) => m !== 'portfolio',
    change: (I, s) => ({ ...I, returnStdDev: Math.max(0, r4(I.returnStdDev + dir(s) * SENSITIVITY_STD_DEV_SWING)) }),
    describe: (_I, N) => pctLabel(N.returnStdDev),
  },
  {
    id: 'lifeExp', label: 'Life expectancy',
    applies: (_I, m) => m !== 'portfolio',
    change: (I, s) => {
      const move = (exp: number, age: number, retire: number): number => {
        // Never below five years past today or retirement, where the plan would simply end.
        const floor = Math.max(age, retire) + 5
        return s === 'up'
          ? Math.min(SENSITIVITY_LIFE_MAX, exp + SENSITIVITY_LIFE_SWING)
          : exp < floor ? exp : Math.max(floor, exp - SENSITIVITY_LIFE_SWING)
      }
      return {
        ...I,
        p1LifeExp: move(I.p1LifeExp, I.p1Age, I.p1RetireAge),
        p2LifeExp: p2On(I) ? move(I.p2LifeExp, I.p2Age, I.p2RetireAge) : I.p2LifeExp,
      }
    },
    describe: (I, N) => signed(N.p1LifeExp - I.p1LifeExp, 'yrs'),
  },
  {
    id: 'healthcare', label: 'Healthcare cost growth',
    applies: () => true,
    change: (I, s) => ({ ...I, healthcareInflationExcess: Math.max(0, r4(I.healthcareInflationExcess + dir(s) * SENSITIVITY_RATE_SWING)) }),
    describe: (I, N) => signed(r4((N.healthcareInflationExcess - I.healthcareInflationExcess) * 100), 'pt'),
  },
  {
    id: 'spend', label: 'Annual spending',
    applies: I => (I.annualSpend || 0) > 0,
    change: (I, s) => withScaledSpend(I, Math.round(I.annualSpend * (1 + dir(s) * SENSITIVITY_PCT_SWING))),
    describe: (_I, N) => fmt$(N.annualSpend),
  },
  {
    id: 'ssAge', label: 'SS claim age',
    applies: I => !(p1Claiming(I) && p2Claiming(I)),
    change: (I, s) => {
      const d = dir(s) * SENSITIVITY_AGE_SWING
      return { ...I, ...shiftClaim(I, 'p1', d), ...shiftClaim(I, 'p2', d) }
    },
    describe: (I, N) => `age ${N.p2SSAge !== I.p2SSAge && N.p1SSAge === I.p1SSAge ? N.p2SSAge : N.p1SSAge}`,
  },
  {
    id: 'salary', label: 'Salary',
    applies: I => !(p1Retired(I) && p2Retired(I)),
    change: (I, s) => ({
      ...I,
      p1Salary: Math.round(I.p1Salary * (1 + dir(s) * SENSITIVITY_PCT_SWING)),
      p2Salary: p2On(I) ? Math.round(I.p2Salary * (1 + dir(s) * SENSITIVITY_PCT_SWING)) : I.p2Salary,
    }),
    describe: (_I, _N, s) => `${s === 'up' ? '+' : '−'}${+(SENSITIVITY_PCT_SWING * 100).toFixed(2)}%`,
  },
]

export const SENSITIVITY_DRIVER_IDS: readonly string[] = DRIVERS.map(d => d.id)

/** Every driver's id and name, for a chart that draws rows before the results arrive. */
export const SENSITIVITY_DRIVER_LABELS: readonly { id: string; label: string }[] = DRIVERS.map(({ id, label }) => ({ id, label }))

/** The inputs with one driver moved down or up, before tax rates are re-derived. */
export function applySensitivityDriver(I: CalcInputs, driverId: string, side: 'down' | 'up'): CalcInputs {
  const driver = DRIVERS.find(d => d.id === driverId)
  if (!driver) throw new Error(`Unknown sensitivity driver: ${driverId}`)
  return driver.change(I, side)
}

// A difference smaller than this is rounding, not an effect: success and earliest age are exact
// for a fixed seed; a portfolio is in dollars.
const EPSILON: Record<SensitivityMetric, number> = { successRate: 0, earliestAge: 0, portfolio: 1 }

function measure(I: CalcInputs, metric: SensitivityMetric, mode: MonteCarloMode): number | null {
  switch (metric) {
    case 'successRate':
      return calcMonteCarloRate(I, MC_DEFAULT_ITERATIONS, MC_DEFAULT_SEED, mode)
    case 'earliestAge':
      return calcEarliestFIREMC(I, { mode }).age
    case 'portfolio':
      return retirementRow(calcProjection(I, I.p1RetireAge, I.p2RetireAge), I.p1RetireAge).combined
  }
}

/** The plan's own value of the metric. Pass the same inputs the Dashboard uses, so the baseline
 *  matches the number it shows. */
export function sensitivityBaseline(I: CalcInputs, metric: SensitivityMetric, mode: MonteCarloMode = 'normal'): number | null {
  return measure(I, metric, mode)
}

/** One driver, moved down and up. Split from calcSensitivity so the drivers can run in separate workers. */
export function calcSensitivityDriver(
  I: CalcInputs, metric: SensitivityMetric, driverId: string, baseline: number | null, mode: MonteCarloMode = 'normal',
): SensitivityDriverOutcome {
  const driver = DRIVERS.find(d => d.id === driverId)
  if (!driver) throw new Error(`Unknown sensitivity driver: ${driverId}`)
  const base = { id: driver.id, label: driver.label }
  // Nothing to simulate: the whole chart has no meaning, not just this row.
  if (!driver.applies(I, metric) || (metric === 'successRate' && baseline === null)) {
    return { ...base, status: 'notApplicable' }
  }

  const horizon = earliestSearchHorizon(I)
  // A plan where no age works reads as one year past the search, so its swing still sorts.
  const asNumber = (v: number | null): number => v ?? horizon + 1
  const run = (side: Side) => {
    const next = withDerivedTaxRates(driver.change(I, side))
    // A variant that cannot simulate has no survivors.
    const value = measure(next, metric, mode) ?? (metric === 'successRate' ? 0 : null)
    return { value, label: driver.describe(I, next, side) }
  }
  const down = run('down')
  const up = run('up')
  const swing = Math.abs(asNumber(up.value) - asNumber(down.value))
  if (swing <= EPSILON[metric]) return { ...base, status: 'noEffect' }

  const row: SensitivityRow = {
    id: driver.id, label: driver.label,
    downLabel: down.label, upLabel: up.label,
    down: down.value, up: up.value, swing,
  }
  return { ...base, status: 'row', row }
}

/** Sorts the per-driver outcomes into the chart's rows and the two footnote lists. */
export function assembleSensitivity(
  I: CalcInputs, metric: SensitivityMetric, baseline: number | null, outcomes: readonly SensitivityDriverOutcome[],
): SensitivityResult {
  const ordered = [...outcomes].sort((a, b) => SENSITIVITY_DRIVER_IDS.indexOf(a.id) - SENSITIVITY_DRIVER_IDS.indexOf(b.id))
  return {
    metric,
    baseline,
    rows: ordered.filter(o => o.status === 'row').map(o => o.row!).sort((a, b) => b.swing - a.swing),
    noEffect: ordered.filter(o => o.status === 'noEffect').map(o => o.label),
    notApplicable: ordered.filter(o => o.status === 'notApplicable').map(o => o.label),
    horizonAge: earliestSearchHorizon(I),
  }
}

/** Every driver, in this thread. The app runs the same steps across workers (useSensitivityWorker). */
export function calcSensitivity(I: CalcInputs, metric: SensitivityMetric, mode: MonteCarloMode = 'normal'): SensitivityResult {
  const baseline = sensitivityBaseline(I, metric, mode)
  return assembleSensitivity(I, metric, baseline, SENSITIVITY_DRIVER_IDS.map(id => calcSensitivityDriver(I, metric, id, baseline, mode)))
}
