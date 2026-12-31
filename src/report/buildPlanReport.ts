import type { FireInputs, ProjectionRow, MonteCarloResult, EarliestFireResult, SsDismissed } from '../types/index'
import { calcProjection, fireNum, calcBridgeAdjustedFireTarget, planCoastFIRE, steadyStateNetDraw, calcCashFlow, calcNetWorth, everyoneRetired, p1HasRetired, retirementRow, retirementDrawPreSS, rowAtAge, withSpendRule, SPEND_RULE_NAMES } from '../calc/engine'
import { fmt$, fmtApprox, fmtK, fmtPct, fmtRate, fmtSuccess, fmtWholePct, FILING_STATUS_LABELS } from '../format/index'
import { MC_OK_THRESHOLD, MC_DEFAULT_ITERATIONS } from '../constants/financial'
import { getPlanAlerts } from '../utils/planWarnings'
import { ageReaching, ageReachingBeforeSS, atRate, targetLabel } from '../utils/targetText'
import { AFTER_SS, BEFORE_SS, COAST_NUMBER, FIRE_TARGET, PLAN_SUCCESS_RATE, PORTFOLIO_TODAY, YEARLY_DRAW, YEARLY_NEED, noAgeReaches, reachedAt } from '../utils/terms'
import { CHIP_TONE, fundedTone } from '../utils/fundedTone'
import { successTone } from '../utils/successTone'
import { assumedSwings } from '../tabs/returnModelFacts'
import { FLAGS } from '../flags'
import { stateMoveLabel } from '../state/stateTaxSnapshot'
import { INPUT_GROUPS, PERSON_PREFIXES, VEHICLE_PREFIXES, personKey, type InputKey, type PersonPrefix } from '../tabs/inputs/sections'
import { lookupFieldDef } from '../tabs/inputFields'
import { withPersonNames } from '../tabs/inputs/shared'
import { ACCOUNT_KINDS, type AccountKind } from '../calc/accounts'
import { DEF, dollarYear } from '../state/defaults'
import { seppIsOn, taggedPerson } from '../calc/tax'

export type Tone = 'good' | 'warn' | 'bad'

export interface ReportStat { label: string; value: string; tone?: Tone; sub?: string }
export type ReportKpi = ReportStat

export interface ReportTrajectory {
  ages: number[]
  portfolio: number[]
  target: number[]
  retireAge: number
  /** Age of the earliest retirement that clears the Monte Carlo bar; null until the search has run or when none does. */
  earliestAge: number | null
}

export interface ReportBands {
  ages: number[]
  p10: number[]
  p25: number[]
  p50: number[]
  p75: number[]
  p90: number[]
}

export interface ReportProjectionRow {
  year: number
  age: string
  phase: string
  portfolio: string
  target: string
  funded: string
  netDraw: string
  income: string
}

export interface ReportPhaseRow {
  phase: string
  ages: string
  /** Yearly average of spend, healthcare, housing and long-term care before any income. */
  need: string
  /** Yearly average of Social Security plus pensions. */
  income: string
  netDraw: string
  years: number
}

export interface ReportInputRow {
  label: string
  /** One value for a household row; one per column (person or vehicle) for a per-column row. */
  values: string[]
  perColumn: boolean
}

export interface ReportInputSection {
  id: string
  group: string
  label: string
  advanced: boolean
  /** A reference table the reader rarely edits: printed as a compact label/value list after the main sections. */
  compact: boolean
  columns: string[]
  rows: ReportInputRow[]
}

export interface PlanReportModel {
  title: string
  household: string
  generated: string
  currentYear: number
  headline: ReportKpi[]
  alerts: string[]
  targets: ReportStat[]
  income: ReportStat[]
  assumptions: ReportStat[]
  trajectory: ReportTrajectory
  bands: ReportBands | null
  mcNote: string
  phases: ReportPhaseRow[]
  projection: ReportProjectionRow[]
  inputSections: ReportInputSection[]
}

export interface ReportContext {
  mc: MonteCarloResult | null
  /** The simulation behind `mc` is still running. */
  mcPending?: boolean
  earliestFire: EarliestFireResult | null
  ssDismissed?: SsDismissed
  planName?: string | null
  now?: Date
}

const personName = (I: FireInputs, p: PersonPrefix): string =>
  String(I[`${p}Name`] || (p === 'p1' ? 'Person 1' : 'Person 2'))

const yesNo = (v: unknown): string => (Number(v) ? 'Yes' : 'No')
const taggedName = (I: FireInputs, tag: 'p1' | 'p2' | undefined): string =>
  taggedPerson(I.p2Enabled !== 0, tag) === 'p2' ? I.p2Name || 'Person 2' : I.p1Name || 'Person 1'

const sumDollars = (items: { amount: number }[] | undefined): number => (items ?? []).reduce((s, x) => s + (Number(x.amount) || 0), 0)

const count = (n: number, noun: string): string => `${n} ${noun}${n === 1 ? '' : 's'}`


type Formatter = { label: string; format: (I: FireInputs, key: InputKey) => string }

/** Inputs with no scalar FieldDef (toggles, selects, lists), keyed by name without the p1/p2/v1/v2
 *  prefix. Each summarizes to one line. buildPlanReport.test.ts fails when a key in sections.ts is
 *  neither here, nor a FieldDef, nor in REPORT_SKIP — so a new input can't silently miss the PDF. */
export const REPORT_VALUE_FORMATTERS: Record<string, Formatter> = {
  p2Enabled: { label: 'Planning with a partner', format: I => yesNo(I.p2Enabled) },
  filingStatus: { label: 'Filing status', format: I => FILING_STATUS_LABELS[I.filingStatus] ?? String(I.filingStatus) },
  stateTaxSelection: {
    label: 'State income tax',
    format: I => {
      const s = I.stateTaxSelection
      if (s && typeof s === 'object') return `${s.state} (${s.tableYear} table)`
      return `Flat rate ${fmtPct(I.stateTaxRate)}`
    },
  },
  stateMoveSelection: { label: 'Move to another state', format: I => stateMoveLabel(I) },
  hsaCoverageType: { label: 'HSA coverage', format: I => (I.hsaCoverageType === 'family' ? 'Family' : 'Self-only') },
  sepp72tSourceKind: {
    label: 'SEPP source account',
    format: I => ACCOUNT_KINDS[(I.sepp72tSourceKind || 'trad401k') as AccountKind]?.label ?? String(I.sepp72tSourceKind),
  },
  sepp72tEnabled: { label: 'SEPP enabled', format: I => yesNo(seppIsOn(I) ? 1 : 0) },
  ssCutEnabled: { label: 'Social Security benefit cut', format: I => yesNo(I.ssCutEnabled) },
  acaMagiAuto: { label: 'Estimate ACA income from the plan', format: I => yesNo(I.acaMagiAuto) },
  p1BreakEnabled: { label: 'Career break', format: I => yesNo(I.p1BreakEnabled) },
  p2BreakEnabled: { label: 'Career break', format: I => yesNo(I.p2BreakEnabled) },
  p1LifeInsEnabled: { label: 'Life insurance', format: I => yesNo(I.p1LifeInsEnabled) },
  p2LifeInsEnabled: { label: 'Life insurance', format: I => yesNo(I.p2LifeInsEnabled) },
  LifeInsEndAge: { label: 'Cover ends at age', format: (I, key) => (I[key] ? String(I[key]) : 'Retirement age') },
  p1BridgeEnabled: { label: 'Bridge income', format: I => yesNo(I.p1BridgeEnabled) },
  p2BridgeEnabled: { label: 'Bridge income', format: I => yesNo(I.p2BridgeEnabled) },
  p1BridgeType: { label: 'Kind of bridge income', format: I => (I.p1BridgeType === 'wage' ? 'Wages' : 'Self-employment') },
  p2BridgeType: { label: 'Kind of bridge income', format: I => (I.p2BridgeType === 'wage' ? 'Wages' : 'Self-employment') },
  rothMode: { label: 'How conversions are sized', format: I => (I.rothMode === 'fill' ? 'Fill to a target' : 'Fixed amounts') },
  p1RothConvertOn: { label: 'Roth conversions', format: I => yesNo(I.p1RothConvertOn) },
  p2RothConvertOn: { label: 'Roth conversions', format: I => yesNo(I.p2RothConvertOn) },
  sepp72tPerson: { label: 'Whose SEPP', format: I => taggedName(I, I.sepp72tPerson) },
  acaStateExpanded: { label: 'Expanded-Medicaid state', format: I => yesNo(I.acaStateExpanded) },
  rothConvertIrmaaCap: { label: 'Keep conversions under the first IRMAA tier', format: I => yesNo(I.rothConvertIrmaaCap) },
  irmaaLifeChangeAppeal: { label: 'File the SSA-44 appeal at retirement', format: I => yesNo(I.irmaaLifeChangeAppeal) },
  gainHarvestOn: { label: 'Harvest long-term gains at 0%', format: I => yesNo(I.gainHarvestOn) },
  spendRule: { label: 'Flexible spending rule', format: I => SPEND_RULE_NAMES[I.spendRule]?.name ?? 'Guardrails' },
  retirementPretaxFirst: { label: 'Draw pre-tax accounts before taxable', format: I => yesNo(I.retirementPretaxFirst) },
  coveredYearsRothFirst: { label: "Draw Roth first on a partner's plan", format: I => yesNo(I.coveredYearsRothFirst) },
  acaTaxFreeFirst: { label: 'Withdrawal order in ACA years', format: I => ['Normal', 'Roth first', 'Taxable, then Roth'][I.acaTaxFreeFirst || 0] ?? 'Normal' },
  homeEnabled: { label: 'Own or buying a home', format: I => yesNo(I.homeEnabled) },
  homeOwnedNow: { label: 'Own it now', format: I => yesNo(I.homeOwnedNow) },
  homePurchasePrice: { label: 'Purchase price', format: I => (!I.homePurchasePrice && I.homeOwnedNow ? 'Not entered' : fmt$(I.homePurchasePrice)) },
  homeKeepAtRetire: { label: 'Keep house at retirement', format: I => yesNo(I.homeKeepAtRetire) },
  CoveredByWorkplacePlan: { label: 'Covered by workplace plan', format: (I, k) => yesNo(I[k]) },
  Rule55: { label: 'Rule of 55 (401(k) penalty exception)', format: (I, k) => yesNo(I[k]) },
  CoveredByPartnerPlan: { label: "Covered by partner's employer plan", format: (I, k) => yesNo(I[k]) },
  pensions: {
    label: 'Pensions',
    format: I => {
      const list = I.pensions ?? []
      const yearly = list.reduce((s, p) => s + (Number(p.monthlyAmount) || 0) * 12, 0)
      return list.length ? `${count(list.length, 'pension')}, ${fmt$(yearly)}/yr` : 'None'
    },
  },
  spendPhases: {
    label: 'Spending phases',
    format: I => {
      const list = I.spendPhases ?? []
      return list.length ? list.map(p => `${p.label || 'Phase'} ${fmt$(p.amount)}/yr (${p.startAge}–${p.endAge})`).join('; ') : 'None'
    },
  },
  lifeExpenses: {
    label: 'One-time life expenses',
    format: I => {
      const list = I.lifeExpenses ?? []
      return list.length ? `${count(list.length, 'expense')}, ${fmt$(sumDollars(list))} total` : 'None'
    },
  },
  windfalls: {
    label: 'One-time windfalls',
    format: I => {
      const list = I.windfalls ?? []
      return list.length ? `${count(list.length, 'windfall')}, ${fmt$(sumDollars(list))} total` : 'None'
    },
  },
  longTermCareEvents: {
    label: 'Long-term care',
    format: I => {
      const list = I.longTermCareEvents ?? []
      return list.length ? count(list.length, 'episode') : 'None'
    },
  },
  RsuGrants: {
    label: 'RSU grants',
    format: (I, k) => {
      const list = (I[k] ?? []) as { annualVestValue: number }[]
      const yearly = list.reduce((s, g) => s + (Number(g.annualVestValue) || 0), 0)
      return list.length ? `${count(list.length, 'grant')}, ${fmt$(yearly)}/yr vesting` : 'None'
    },
  },
  RothConversions: {
    label: 'Roth conversion ledger',
    format: (I, k) => {
      const list = (I[k] ?? []) as { amount: number }[]
      return list.length ? `${count(list.length, 'conversion')}, ${fmt$(sumDollars(list))} total` : 'None'
    },
  },
  InheritedIraEntries: {
    label: 'Inherited IRAs',
    format: (I, k) => {
      const list = (I[k] ?? []) as { balance: number }[]
      const total = list.reduce((s, e) => s + (Number(e.balance) || 0), 0)
      return list.length ? `${count(list.length, 'account')}, ${fmt$(total)}` : 'None'
    },
  },
  NqdcDeferrals: {
    label: 'Deferred compensation',
    format: (I, k) => {
      const list = (I[k] ?? []) as { amount: number }[]
      return list.length ? `${count(list.length, 'election')}, ${fmt$(sumDollars(list))} total` : 'None'
    },
  },
}

/** Keys deliberately left off the report. Empty today; add a key (with a reason) rather than
 *  letting a section entry go unlisted. */
export const REPORT_SKIP: ReadonlySet<string> = new Set<string>()

const stripPrefix = (key: string): string => (/^(p[12]|v[12])/.test(key) ? key.slice(2) : key)

/** Whether the report has any way to print this section key. The guard test walks sections.ts with it. */
export function isReportable(key: string): boolean {
  const bare = stripPrefix(key)
  if (REPORT_SKIP.has(key) || REPORT_SKIP.has(bare)) return true
  return key in REPORT_VALUE_FORMATTERS || bare in REPORT_VALUE_FORMATTERS || lookupFieldDef(key) !== undefined
}

interface Formatted { label: string; value: string; blank: boolean; isDefault: boolean }

const sameAsDefault = (I: FireInputs, key: InputKey): boolean => JSON.stringify(I[key]) === JSON.stringify(DEF[key])

/** Reference tables a reader wants to see even when untouched. */
const ALWAYS_SHOW_SECTIONS: ReadonlySet<string> = new Set(['irs-limits'])

/** Labels like "Est. MAGI in retirement ($/yr, 0 = auto)": a stored 0 means the named thing, so print that word. */
const ZERO_SENTINELS: readonly (readonly [RegExp, string])[] = [
  [/0 ?= ?none/i, 'None'],
  [/0 ?= ?auto/i, 'Auto'],
  [/0 ?= ?skip/i, 'Skipped'],
  [/0 ?= ?use fixed/i, 'Fixed amount'],
]

/** One input as the Plan Summary and Compare print it: its label and its value in words. */
export function formatInput(I: FireInputs, key: InputKey): Formatted | null {
  const bare = stripPrefix(key)
  const custom = REPORT_VALUE_FORMATTERS[key] ?? REPORT_VALUE_FORMATTERS[bare]
  if (custom) {
    const value = custom.format(I, key)
    return { label: custom.label, value, blank: value === 'None' || value === 'No', isDefault: sameAsDefault(I, key) }
  }
  const def = lookupFieldDef(key)
  if (!def || (def.flag && !FLAGS[def.flag])) return null
  const raw = I[key]
  const label = withPersonNames(def.label, I)
  if (def.type === 'text') {
    const value = String(raw ?? '')
    return { label, value: value || '—', blank: value === '', isDefault: sameAsDefault(I, key) }
  }
  const n = typeof raw === 'number' ? raw : parseFloat(raw as string) || 0
  if (n === 0) {
    const sentinel = ZERO_SENTINELS.find(([re]) => re.test(def.label))
    if (sentinel) return { label, value: sentinel[1], blank: true, isDefault: sameAsDefault(I, key) }
  }
  const value = def.type === 'dollar' ? fmt$(n) : def.type === 'pct' ? `${+(n * 100).toFixed(2)}%` : String(n)
  return { label, value, blank: n === 0, isDefault: sameAsDefault(I, key) }
}

export function buildInputSections(I: FireInputs): ReportInputSection[] {
  const p2 = Number(I.p2Enabled) !== 0
  const persons = (p2 ? PERSON_PREFIXES : PERSON_PREFIXES.slice(0, 1)) as readonly PersonPrefix[]
  const out: ReportInputSection[] = []

  for (const group of INPUT_GROUPS) {
    for (const s of group.sections) {
      const advancedSection = s.tier === 'A'
      const rows: ReportInputRow[] = []
      // An Advanced entry hides when empty, and an Advanced section also when untouched, so a plan
      // that doesn't use them isn't padded with zeros and placeholder defaults.
      const hideUntouched = advancedSection && !ALWAYS_SHOW_SECTIONS.has(s.id)
      const skip = (cells: (Formatted | null)[], advancedEntry: boolean): boolean => {
        const used = cells.filter((c): c is Formatted => c !== null)
        if (hideUntouched) return used.every(c => c.blank || c.isDefault)
        return advancedEntry && used.every(c => c.blank)
      }

      for (const e of s.household) {
        if (e.visible && !e.visible(I)) continue
        const f = formatInput(I, e.key)
        if (f && !skip([f], e.tier === 'A')) rows.push({ label: f.label, values: [f.value], perColumn: false })
      }

      for (const e of s.person) {
        const cells = persons.map(p => {
          if (e.visible && !e.visible(I, p)) return null
          return formatInput(I, personKey(p, e.key))
        })
        const first = cells.find(c => c !== null)
        if (!first) continue
        if (skip(cells, e.tier === 'A')) continue
        rows.push({ label: first.label, values: cells.map(c => c?.value ?? '—'), perColumn: true })
      }

      const vehicleColumns: string[] = []
      if (s.vehicle.length) {
        const vehicleRows = s.vehicle.map(e => VEHICLE_PREFIXES.map(v => formatInput(I, `${v}${e.key}` as InputKey)))
        const used = VEHICLE_PREFIXES.map((_, i) => vehicleRows.some(r => r[i] && !r[i]!.blank))
        VEHICLE_PREFIXES.forEach((v, i) => { if (used[i]) vehicleColumns.push(String(I[`${v}Label` as InputKey] || `Vehicle ${i + 1}`)) })
        s.vehicle.forEach((e, ri) => {
          const cells = vehicleRows[ri].filter((_, i) => used[i])
          const first = cells[0]
          if (first) rows.push({ label: first.label, values: cells.map(c => c?.value ?? '—'), perColumn: true })
        })
      }

      if (rows.length === 0) continue
      const columns = s.vehicle.length && !s.person.length ? vehicleColumns : persons.map(p => personName(I, p))
      out.push({ id: s.id, group: group.label, label: s.label, advanced: advancedSection, compact: ALWAYS_SHOW_SECTIONS.has(s.id), columns, rows })
    }
  }
  return out
}

const namedPhase = (I: FireInputs, phase: string): string =>
  phase.replace(/\bP([12])\b/g, (_, n: string) => personName(I, n === '1' ? 'p1' : 'p2'))

/** Retirement years grouped into runs of the same household phase ("Both Retired", then "Retired"
 *  after a first death, ...), with yearly averages, so spend and guaranteed income read side by side. */
function phaseRows(I: FireInputs, proj: ProjectionRow[]): ReportPhaseRow[] {
  const retIdx = proj.findIndex(r => r.p1age >= I.p1RetireAge)
  if (retIdx < 0) return []
  const groups: { phase: string; rows: ProjectionRow[] }[] = []
  for (const r of proj.slice(retIdx)) {
    const phase = namedPhase(I, r.phase).split(' + ')[0]
    const last = groups[groups.length - 1]
    if (last && last.phase === phase) last.rows.push(r)
    else groups.push({ phase, rows: [r] })
  }
  const avg = (rows: ProjectionRow[], f: (r: ProjectionRow) => number): number => rows.reduce((t, r) => t + f(r), 0) / rows.length
  return groups.map(({ phase, rows }) => ({
    phase,
    ages: rows.length === 1 ? String(rows[0].p1age) : `${rows[0].p1age}–${rows[rows.length - 1].p1age}`,
    need: fmtApprox(avg(rows, r => r.grossNeed)),
    income: fmtApprox(avg(rows, r => (r.p1ss || 0) + (r.p2ss || 0) + (r.pensionIncome || 0))),
    netDraw: fmtApprox(avg(rows, r => r.netDraw)),
    years: rows.length,
  }))
}

function projectionRows(I: FireInputs, proj: ProjectionRow[]): ReportProjectionRow[] {
  const p2 = Number(I.p2Enabled) !== 0
  const retIdx = proj.findIndex(r => r.p1age >= I.p1RetireAge)
  const picked = proj.filter((r, i) => i % 5 === 0 || (retIdx >= 0 && i >= retIdx) || i === proj.length - 1)
  return picked.map(r => {
    const money = r === proj[0] ? fmtK : fmtApprox
    return {
      year: r.year,
      age: p2 ? `${r.p1age} / ${r.p2age}` : String(r.p1age),
      phase: namedPhase(I, r.phase),
      portfolio: money(r.combined),
      target: money(r.fireTarget),
      funded: fmtWholePct(r.pctFunded),
      netDraw: money(r.netDraw),
      income: money((r.p1ss || 0) + (r.p2ss || 0) + (r.pensionIncome || 0)),
    }
  })
}

/** Document title used as the saved PDF's filename: the print dialog names the file after it. */
export function reportFileTitle(report: Pick<PlanReportModel, 'title' | 'household'>, date: Date = new Date()): string {
  const name = report.title === 'Retirement plan summary' ? report.household : report.title
  const iso = `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`
  return `${name} – Retirement plan summary – ${iso}`.replace(/[/\\:*?"<>|]/g, '')
}

export function buildPlanReport(I: FireInputs, ctx: ReportContext): PlanReportModel {
  const { mc, earliestFire } = ctx
  const proj = calcProjection(I)
  const fnNet = fireNum(I)
  const bridge = calcBridgeAdjustedFireTarget(I)
  const coast = planCoastFIRE(I, proj)
  const cash = calcCashFlow(I)
  const now = proj[0]
  const retRow = retirementRow(proj, I.p1RetireAge)
  const age90 = rowAtAge(proj, 90)
  const p2on = Number(I.p2Enabled) !== 0
  const netDrawPostSS = steadyStateNetDraw(proj, I)
  const mcBar = `${Math.round(MC_OK_THRESHOLD * 100)}% bar`
  const retired = !!earliestFire?.retired
  const earliest = retired ? null : earliestFire?.age ?? null
  const bar = Math.round((earliestFire?.threshold ?? MC_OK_THRESHOLD) * 100)
  const date = ctx.now ?? new Date()

  const reached = (age: number | undefined): string => reachedAt(age, I.p1Age, p1HasRetired(I))

  const retDraw = retirementDrawPreSS(I)

  const fundedNow = now.pctFunded
  const headline: ReportKpi[] = [
    {
      label: PLAN_SUCCESS_RATE,
      value: mc ? fmtSuccess(mc.successRate) : '—',
      sub: mc ? `${mc.successRate >= MC_OK_THRESHOLD ? 'clears' : 'below'} the ${mcBar}; assumes ${assumedSwings(I)}; ${fmtSuccess(mc.flexSuccessRate)} ${withSpendRule(mc.spendRule)}` : 'not calculated',
      tone: mc ? CHIP_TONE[successTone(mc.successRate)] : undefined,
    },
    retired && earliestFire ? {
      label: 'Retirement age',
      value: `Retired (since ${I.p1RetireAge})`,
      sub: earliestFire.plannedRate === null ? 'no portfolio to simulate' : `${fmtSuccess(earliestFire.plannedRate)} success; ${earliestFire.age !== null ? 'clears' : 'below'} the ${bar}% bar`,
      tone: earliestFire.plannedRate === null ? undefined : earliestFire.age !== null ? 'good' : CHIP_TONE[successTone(earliestFire.plannedRate)],
    } : {
      label: `Can retire at (${bar}% success)`,
      value: earliest !== null ? String(earliest) : '—',
      sub: earliest !== null ? `planned ${I.p1RetireAge}` : earliestFire ? noAgeReaches(earliestFire.threshold) : 'not calculated',
      tone: earliest !== null && earliest <= I.p1RetireAge ? 'good' : earliest === null && earliestFire ? 'bad' : 'warn',
    },
    {
      label: p1HasRetired(I) ? PORTFOLIO_TODAY : 'Portfolio at retirement',
      value: p1HasRetired(I) ? fmtK(retRow.combined) : fmtApprox(retRow.combined),
      sub: `${fmtWholePct(retRow.pctFunded)} of the ${fmtApprox(retRow.fireTarget)} FIRE target ${BEFORE_SS}, ${atRate(I)}`,
      tone: CHIP_TONE[fundedTone(retRow.pctFunded)],
    },
    ...(p1HasRetired(I) ? [] : [{
      label: 'Funded today',
      value: now.fireTarget > 0 ? fmtWholePct(fundedNow) : '—',
      sub: `${fmtK(now.combined)} of ${fmtApprox(now.fireTarget)}, ${BEFORE_SS}, ${atRate(I)}`,
      tone: CHIP_TONE[fundedTone(fundedNow)],
    }]),
    { label: 'Net worth today', value: fmtK(calcNetWorth(now)), sub: `real ${dollarYear(I)} dollars` },
    { label: 'Retirement savings rate', value: cash.householdGross > 0 ? fmtWholePct(cash.savingsRate) : '—', sub: everyoneRetired(I) ? 'retired, no earned income' : `${fmtK(cash.totalContribs)}/yr contributed` },
  ]

  const targets: ReportStat[] = [
    { label: PORTFOLIO_TODAY, value: fmtK(now.combined) },
    { label: `${FIRE_TARGET} today, ${BEFORE_SS}`, value: fmtApprox(now.fireTarget), sub: reached(ageReachingBeforeSS(proj)) },
    ...(p1HasRetired(I) ? [] : [{ label: `${FIRE_TARGET} at ${retRow.p1age}, ${BEFORE_SS}`, value: fmtApprox(retRow.fireTarget) }]),
    { label: `${targetLabel(I)}, ${AFTER_SS}`, value: fmtApprox(bridge.target), sub: reached(ageReaching(proj, bridge.target)) },
    { label: 'Once Social Security and Medicare have started', value: fmtApprox(fnNet) },
    ...(bridge.bridgePremium > 0 ? [{ label: `For the ${bridge.bridgeYears === 1 ? 'year' : `${bridge.bridgeYears} years`} before that`, value: fmtApprox(bridge.bridgePremium) }] : []),
    ...(p1HasRetired(I) ? [] : [{ label: `${COAST_NUMBER}, ${BEFORE_SS}`, value: fmtApprox(coast), tone: now.combined >= coast ? 'good' as const : 'warn' as const }]),
    { label: 'Withdrawal rate', value: fmtRate(I.swr) },
    { label: `Portfolio at age ${age90.p1age}`, value: fmtApprox(age90.combined), tone: age90.combined > 0 ? 'good' : 'bad' },
  ]

  const income: ReportStat[] = [
    { label: `Annual spend (${dollarYear(I)} $)`, value: fmt$(I.annualSpend) },
    { label: `${personName(I, 'p1')} healthcare`, value: fmt$(retDraw.p1hc) },
    ...(p2on ? [{ label: `${personName(I, 'p2')} healthcare`, value: fmt$(retDraw.p2hc) }] : []),
    { label: YEARLY_NEED, value: fmt$(retDraw.total) },
    { label: `${personName(I, 'p1')} Social Security${I.p1SSAge > 0 ? ` at ${I.p1SSAge}` : ' (no claiming age set)'}`, value: `${fmt$(I.p1SS)}/yr` },
    ...(p2on ? [{ label: `${personName(I, 'p2')} Social Security${I.p2SSAge > 0 ? ` at ${I.p2SSAge}` : ' (no claiming age set)'}`, value: `${fmt$(I.p2SS)}/yr` }] : []),
    { label: YEARLY_DRAW, value: fmtApprox(netDrawPostSS) },
    {
      label: p1HasRetired(I) ? 'Effective withdrawal rate this year' : 'Effective withdrawal rate at retirement',
      value: retRow.combined > 0 ? fmtPct(retRow.netDraw / retRow.combined) : '—',
      tone: retRow.combined > 0 && retRow.netDraw / retRow.combined <= I.swr ? 'good' : 'warn',
    },
  ]

  const assumptions: ReportStat[] = [
    { label: 'Return, accumulation', value: fmtPct(I.returnAccum) },
    { label: 'Return, retirement', value: fmtPct(I.returnRetire) },
    { label: 'Inflation', value: fmtPct(I.inflation) },
    { label: 'Withdrawal rate', value: fmtRate(I.swr) },
    { label: 'Plan runs to', value: p2on ? `age ${I.p1LifeExp} / ${I.p2LifeExp}` : `age ${I.p1LifeExp}` },
    { label: 'Simulated markets', value: mc ? `${mc.mode === 'historicalBlock' ? 'Historical blocks' : 'Normal returns'}, ${MC_DEFAULT_ITERATIONS.toLocaleString('en-US')} runs` : 'Not calculated' },
    { label: 'Tax figures', value: `${I.lastAnnualUpdateYear} IRS limits` },
  ]

  const bands: ReportBands | null = mc && mc.rows.length > 0
    ? {
        ages: mc.rows.map(r => r.p1age),
        p10: mc.bands.p10, p25: mc.bands.p25, p50: mc.bands.p50, p75: mc.bands.p75, p90: mc.bands.p90,
      }
    : null

  const names = p2on ? `${personName(I, 'p1')} & ${personName(I, 'p2')}` : personName(I, 'p1')

  return {
    title: ctx.planName || 'Retirement plan summary',
    household: names,
    generated: date.toLocaleDateString('en-US', { year: 'numeric', month: 'long', day: 'numeric' }),
    currentYear: dollarYear(I),
    headline,
    alerts: getPlanAlerts(I, { mc, mcPending: ctx.mcPending, ssDismissed: ctx.ssDismissed, earliestFire }).map(a => a.message),
    targets,
    income,
    assumptions,
    trajectory: {
      ages: proj.map(r => r.p1age),
      portfolio: proj.map(r => r.combined),
      target: proj.map(r => r.fireTarget),
      retireAge: I.p1RetireAge,
      earliestAge: earliest,
    },
    bands,
    mcNote: mc
      ? `${fmtSuccess(mc.successRate)} of simulated markets leave money through life expectancy on assumed returns; the bands show the 10th–90th percentile of portfolio balance from retirement.`
      : '',
    phases: phaseRows(I, proj),
    projection: projectionRows(I, proj),
    inputSections: buildInputSections(I),
  }
}
