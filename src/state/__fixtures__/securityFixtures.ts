import { DEF, AVERAGE_COUPLE_PRESET } from '../defaults'
import { BASE } from '../../calc/__fixtures__/baseInputs'
import { STATE_INCOME_TAX_TABLE } from '../../constants/stateIncomeTax'
import { materializeStateSnapshot } from '../stateTaxSnapshot'
import type { FireInputs, StateCode } from '../../types/index'

const MAXIMAL_LIST_LENGTH = 200
const MAXIMAL_LABEL_LENGTH = 200

type RawPlan = Record<string, unknown>

const text = (overrides: RawPlan): string => JSON.stringify({ ...(DEF as unknown as RawPlan), ...overrides })

const rep = (n: number, make: (i: number) => unknown): unknown[] => Array.from({ length: n }, (_, i) => make(i))

/** Hostile plan files, as the raw text a user would import or find in active.json. Text, not
 *  objects: JSON.stringify drops a literal `__proto__` key, and the 100k-entry lists are only
 *  built when asked for. Each id is what a later phase's acceptance test is named after. */
const HOSTILE_BUILDERS = {
  hugeLifeExpectancy: () => text({ p1LifeExp: 1e9 }),
  hugeP2LifeExpectancy: () => text({ p2LifeExp: 1e9, p2Enabled: 1 }),
  hugeNegativeAge: () => text({ p1Age: -1e9, p1BirthYear: 0 }),
  hugeRetireAge: () => text({ p1RetireAge: 1e9 }),
  hugeMortgageTerm: () => text({ homeEnabled: true, homePurchasePrice: 400000, homeMortgageTerm: 1e9 }),
  nullListElement: () => text({ lifeExpenses: [null] }),
  numberListElement: () => text({ windfalls: [1] }),
  pensionAgeOverflow: () => text({ pensions: [{ label: 'x', person: 'p1', monthlyAmount: 1000, startAge: 1e9, colaPct: 0, survivorContinuationPct: 0 }] }),
  nonFiniteListAmount: () => '{"lifeExpenses":[{"label":"a","amount":1e999,"p1Age":50},{"label":"b","amount":500,"p1Age":55}]}',
  bracketArrayOfStrings: () => text({ taxBracketsMFJ: ['x'] }),
  hugeSpendPhaseList: () => text({ spendPhases: rep(100_000, (i) => ({ label: `p${i}`, amount: 1000, startAge: 60 + (i % 30), endAge: 61 + (i % 30) })) }),
  hugeLabel: () => text({ lifeExpenses: [{ label: 'A'.repeat(6_000_000), amount: 1000, person: 'p1', age: 50 }] }),
  hugeBracketList: () => text({ taxBracketsMFJ: rep(50_000, (i) => ({ over: i, rate: 0.1 })) }),
  stateSnapshotWithoutBase: () => {
    const { figures } = materializeStateSnapshot('CA')
    return text({ stateTaxSelection: { state: 'CA', tableYear: 2026, figures } })
  },
  stateSnapshotUnknownState: () => text({ stateTaxSelection: { ...materializeStateSnapshot('CA'), state: 'ZZ' } }),
  stateSnapshotNonStringState: () => text({ stateTaxSelection: { ...materializeStateSnapshot('CA'), state: { x: 1 } } }),
  protoPollutesStamp: () => '{"stdDeductionMFJ":1,"__proto__":{"lastAnnualUpdateYear":9999}}',
  protoOnlyKey: () => '{"constructor":1,"toString":2}',
  protoInsideListElement: () => '{"lifeExpenses":[{"label":"a","amount":100,"p1Age":50,"__proto__":{"amount":1e9}}]}',
  deeplyNested: () => text({ lifeExpenses: [JSON.parse('['.repeat(200) + ']'.repeat(200))] }),
  oversizeText: () => text({ p1Name: 'x'.repeat(6 * 1024 * 1024) }),
  unknownEnumValues: () => text({ filingStatus: 'zzz', hsaCoverageType: 'zzz', rothMode: 'zzz' }),
}

export type HostileId = keyof typeof HOSTILE_BUILDERS
export const HOSTILE_IDS = Object.keys(HOSTILE_BUILDERS) as HostileId[]
export const hostilePlanText = (id: HostileId): string => HOSTILE_BUILDERS[id]()

/** Hostile scenarios.json contents: a bad record must not make every scenario operation throw. */
const SCENARIO_RECORD = { id: 1, name: 'ok', updatedAt: '2026-01-01T00:00:00.000Z', createdAt: '2026-01-01T00:00:00.000Z', data: DEF }
const HOSTILE_SCENARIO_BUILDERS = {
  nullRecord: () => JSON.stringify({ nextId: 2, records: [null] }),
  missingUpdatedAt: () => JSON.stringify({ nextId: 3, records: [{ ...SCENARIO_RECORD, updatedAt: undefined }, { ...SCENARIO_RECORD, id: 2 }] }),
  nonObjectData: () => JSON.stringify({ nextId: 2, records: [{ ...SCENARIO_RECORD, data: 'x' }] }),
  nonFiniteId: () => JSON.stringify({ nextId: 2, records: [{ ...SCENARIO_RECORD, id: null }] }),
  hugeName: () => JSON.stringify({ nextId: 2, records: [{ ...SCENARIO_RECORD, name: 'N'.repeat(2_000_000) }] }),
}
export type HostileScenarioId = keyof typeof HOSTILE_SCENARIO_BUILDERS
export const HOSTILE_SCENARIO_IDS = Object.keys(HOSTILE_SCENARIO_BUILDERS) as HostileScenarioId[]
export const hostileScenarioFileText = (id: HostileScenarioId): string => HOSTILE_SCENARIO_BUILDERS[id]()

const LIST_ELEMENT_MAKERS: Record<string, (i: number) => unknown> = {
  p1RsuGrants: (i) => ({ label: label('rsu', i), annualVestValue: 10000, startAge: 40, endAge: 44 }),
  p2RsuGrants: (i) => ({ label: label('rsu', i), annualVestValue: 10000, startAge: 40, endAge: 44 }),
  spendPhases: (i) => ({ label: label('phase', i), amount: 1000 + i, startAge: 55 + (i % 40), endAge: 56 + (i % 40) }),
  longTermCareEvents: (i) => ({ label: label('ltc', i), person: i % 2 ? 'p2' : 'p1', onsetAge: 80, durationYears: 2, monthlyCost: 8000, insuranceMonthlyBenefit: 3000 }),
  lifeExpenses: (i) => ({ label: label('exp', i), amount: 5000, person: 'p1', age: 50 + (i % 40) }),
  windfalls: (i) => ({ label: label('windfall', i), amount: 20000, person: 'p1', age: 50 + (i % 40), taxable: i % 2 }),
  pensions: (i) => ({ label: label('pension', i), person: i % 2 ? 'p2' : 'p1', monthlyAmount: 1500, startAge: 62, colaPct: 0.5, survivorContinuationPct: 0.5 }),
  p1RothConversions: (i) => ({ amount: 10000, year: 2000 + (i % 100), taxable: 0 }),
  p2RothConversions: (i) => ({ amount: 10000, year: 2000 + (i % 100), taxable: 0 }),
  p1NqdcDeferrals: (i) => ({ label: label('nqdc', i), amount: 20000, payoutYear: 2030 + (i % 40) }),
  p2NqdcDeferrals: (i) => ({ label: label('nqdc', i), amount: 20000, payoutYear: 2030 + (i % 40) }),
  p1InheritedIraEntries: (i) => ({ label: label('ira', i), balance: 100000, decedentDeathYear: 2020 + (i % 6), sourceType: i % 2 ? 'roth' : 'traditional', rule: i % 2 ? 'stretch' : '10-year', hadBegunRMDs: 0 }),
  p2InheritedIraEntries: (i) => ({ label: label('ira', i), balance: 100000, decedentDeathYear: 2020 + (i % 6), sourceType: i % 2 ? 'roth' : 'traditional', rule: i % 2 ? 'stretch' : '10-year', hadBegunRMDs: 0 }),
}

function label(kind: string, i: number): string {
  return `${kind}-${i}-`.padEnd(MAXIMAL_LABEL_LENGTH, 'x')
}

/** The state whose snapshot is the largest the bundled table can produce, so a cap on bracket
 *  count is tested against what a real plan carries. */
function largestBracketState(): StateCode {
  let best = '' as StateCode
  let bestCount = -1
  for (const [code, row] of Object.entries(STATE_INCOME_TAX_TABLE) as [StateCode, (typeof STATE_INCOME_TAX_TABLE)[StateCode]][]) {
    const count = Math.max(row.figures.mfj.brackets.length, row.figures.single.brackets.length)
    if (count > bestCount) {
      best = code
      bestCount = count
    }
  }
  return best
}

export const MAXIMAL_PLAN_LIST_LENGTH = MAXIMAL_LIST_LENGTH
export const MAXIMAL_PLAN_LABEL_LENGTH = MAXIMAL_LABEL_LENGTH
export const MAXIMAL_PLAN_STATE: StateCode = largestBracketState()

/** Every list at MAXIMAL_PLAN_LIST_LENGTH with MAXIMAL_PLAN_LABEL_LENGTH-character labels, plus
 *  the largest state snapshot: the heaviest plan a legitimate user could build. The caps must
 *  never reject or truncate it. */
export function maximalPlan(): FireInputs {
  const lists: Record<string, unknown> = {}
  for (const [key, make] of Object.entries(LIST_ELEMENT_MAKERS)) lists[key] = rep(MAXIMAL_LIST_LENGTH, make)
  return {
    ...DEF,
    ...AVERAGE_COUPLE_PRESET,
    ...(lists as Partial<FireInputs>),
    p1Name: 'N'.repeat(MAXIMAL_LABEL_LENGTH),
    stateTaxSelection: materializeStateSnapshot(MAXIMAL_PLAN_STATE),
  } as FireInputs
}

/** Plans a real user can have. Sanitizing any of them must change nothing. */
export function legitimatePlans(): Record<string, FireInputs> {
  return {
    DEF,
    BASE,
    averageCouple: { ...DEF, ...AVERAGE_COUPLE_PRESET } as FireInputs,
    maximal: maximalPlan(),
  }
}

export const MAXIMAL_LIST_KEYS = Object.keys(LIST_ELEMENT_MAKERS)
