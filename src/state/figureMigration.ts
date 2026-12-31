import type { FireInputs, StateCode, StateTaxSnapshot } from '../types/index'
import { CURRENT_YEAR_DEFAULTS, DEFAULTS_BY_YEAR, DEFAULTS_VINTAGE, LEGALLY_SOURCED_DEFAULT_KEYS, valuesEqual } from './defaults'
import { adoptBundledYear, isStateTaxEdited, isStateTaxSnapshot, isStateTaxStale, materializeStateSnapshot } from './stateTaxSnapshot'
import { STATE_INCOME_TAX_TABLE, STATE_TAX_TABLE_YEAR, type StateTaxRow } from '../constants/stateIncomeTax'
import { RULE_CHANGE_NOTES } from './ruleChangeNotes'
import { displayValue, fmt$ } from '../format/index'

export type FigureValue = number | number[]

export interface FigureEntry {
  key: keyof FireInputs
  oldValue: FigureValue | null
  newValue: FigureValue
  replacedCustom: boolean
}

export interface FigureMigrationContext {
  defaultsByYear: Record<number, Partial<FireInputs>>
  vintage: number
  currentDefaults: Partial<FireInputs>
  stateTable: Record<StateCode, Pick<StateTaxRow, 'figures'>>
  stateTableYear: number
}

export interface FigureMigrationOptions {
  figures: boolean
  baselineVintage: number | null
}

const REAL_CONTEXT: FigureMigrationContext = {
  defaultsByYear: DEFAULTS_BY_YEAR,
  vintage: DEFAULTS_VINTAGE,
  currentDefaults: CURRENT_YEAR_DEFAULTS,
  stateTable: STATE_INCOME_TAX_TABLE,
  stateTableYear: STATE_TAX_TABLE_YEAR,
}

const copyValue = (v: unknown): FigureValue | null =>
  Array.isArray(v) ? [...(v as number[])] : typeof v === 'number' ? v : null

function resolveBaseline(
  defaultsByYear: Record<number, Partial<FireInputs>>,
  baselineVintage: number | null,
): Partial<FireInputs> | null {
  if (baselineVintage === null) return null
  const years = Object.keys(defaultsByYear).map(Number).sort((a, b) => a - b)
  if (years.length === 0) return null
  const atOrBelow = years.filter(y => y <= baselineVintage)
  return defaultsByYear[atOrBelow.length > 0 ? atOrBelow[atOrBelow.length - 1]! : years[0]!]!
}

// A hand-edited file can carry an unknown state code, which would make adoptBundledYear throw;
// such a snapshot is left as it is.
// An unedited snapshot whose bundled row has since changed within the same table year (a credit or exclusion added
// before the next yearly bump) adopts the row too; swapping the row in makes isStateTaxEdited answer "does the row differ from base?".
function bundledRowDiffers(sel: StateTaxSnapshot, ctx: FigureMigrationContext): boolean {
  const row = ctx.stateTable[sel.state]
  return row !== undefined && isStateTaxEdited({ ...sel, figures: row.figures })
}

function isUsableSnapshot(
  sel: unknown,
  table: FigureMigrationContext['stateTable'],
): sel is StateTaxSnapshot {
  return isStateTaxSnapshot(sel) && Object.prototype.hasOwnProperty.call(table, sel.state)
}

export function migrateFigures(
  inputs: FireInputs,
  opts: FigureMigrationOptions,
  ctx: FigureMigrationContext = REAL_CONTEXT,
): { inputs: FireInputs; entries: FigureEntry[] } {
  const patch: Partial<Record<keyof FireInputs, unknown>> = {}
  const entries: FigureEntry[] = []

  if (opts.figures) {
    const baseline = resolveBaseline(ctx.defaultsByYear, opts.baselineVintage)
    for (const key of LEGALLY_SOURCED_DEFAULT_KEYS) {
      const value = ctx.currentDefaults[key]
      if (value === undefined) continue
      const old = inputs[key]
      if (valuesEqual(old, value)) continue
      patch[key] = copyValue(value)
      entries.push({
        key,
        oldValue: copyValue(old),
        newValue: copyValue(value)!,
        replacedCustom: baseline !== null && baseline[key] !== undefined && !valuesEqual(old, baseline[key]),
      })
    }
    if (inputs.lastAnnualUpdateYear !== ctx.vintage) patch.lastAnnualUpdateYear = ctx.vintage
  }

  // adoptBundledYear re-stamps and re-bases an edited snapshot; the migration must leave it untouched.
  // The moved-to state of a planned move follows the same rule as the home state.
  for (const key of ['stateTaxSelection', 'stateMoveSelection'] as const) {
    const sel = inputs[key]
    if (isUsableSnapshot(sel, ctx.stateTable) && !isStateTaxEdited(sel)) {
      if (isStateTaxStale(sel, ctx.stateTableYear)) patch[key] = adoptBundledYear(sel, ctx.stateTable, ctx.stateTableYear)
      else if (bundledRowDiffers(sel, ctx)) patch[key] = materializeStateSnapshot(sel.state, ctx.stateTable, ctx.stateTableYear)
    }
  }

  if (Object.keys(patch).length === 0) return { inputs, entries }
  return { inputs: { ...inputs, ...patch } as FireInputs, entries }
}

type FigureUnit = 'dollar' | 'pct' | 'monthly'

export interface FigureLabel {
  label: string
  unit: FigureUnit
  positions?: readonly string[]
}

const FEDERAL_BRACKETS = ['10%→12% bracket', '12%→22% bracket', '22%→24% bracket', '24%→32% bracket', '32%→35% bracket', '35%→37% bracket'] as const
const LTCG_BREAKPOINTS = ['0%→15% breakpoint', '15%→20% breakpoint'] as const
const IRMAA_TIER_STARTS = ['Tier 1 start', 'Tier 2 start', 'Tier 3 start', 'Tier 4 start', 'Tier 5 start'] as const
const IRMAA_LEVELS = ['Base', 'Tier 1', 'Tier 2', 'Tier 3', 'Tier 4', 'Tier 5'] as const

export const FIGURE_LABELS: Partial<Record<keyof FireInputs, FigureLabel>> = {
  irs401kLimit: { label: '401(k) limit', unit: 'dollar' },
  irs401kCatchupLimit: { label: '401(k) catch-up limit, age 50+', unit: 'dollar' },
  irs401kSuperCatchupLimit: { label: '401(k) super catch-up limit, age 60–63', unit: 'dollar' },
  irsIraLimit: { label: 'IRA (Traditional + Roth) limit', unit: 'dollar' },
  irsIraCatchupLimit: { label: 'IRA catch-up limit, age 50+', unit: 'dollar' },
  irs415cLimit: { label: '§415(c) annual-additions limit', unit: 'dollar' },
  irsHsaSelfLimit: { label: 'HSA self-only limit', unit: 'dollar' },
  irsHsaFamilyLimit: { label: 'HSA family limit', unit: 'dollar' },
  irsHsaCatchupLimit: { label: 'HSA catch-up limit, age 55+', unit: 'dollar' },
  irsSimpleLimit: { label: 'SIMPLE IRA limit', unit: 'dollar' },
  irsSimpleCatchupLimit: { label: 'SIMPLE IRA catch-up limit, age 50+', unit: 'dollar' },
  irsSimpleSuperCatchupLimit: { label: 'SIMPLE IRA super catch-up limit, age 60–63', unit: 'dollar' },
  irs401aSeventeenLimit: { label: '§401(a)(17) compensation limit', unit: 'dollar' },
  rothPhaseoutSingleLo: { label: 'Roth IRA phase-out start (single)', unit: 'dollar' },
  rothPhaseoutSingleHi: { label: 'Roth IRA phase-out end (single)', unit: 'dollar' },
  rothPhaseoutMFJLo: { label: 'Roth IRA phase-out start (married filing jointly)', unit: 'dollar' },
  rothPhaseoutMFJHi: { label: 'Roth IRA phase-out end (married filing jointly)', unit: 'dollar' },
  iraDeductionPhaseoutSingleLo: { label: 'Traditional IRA deduction phase-out start (single)', unit: 'dollar' },
  iraDeductionPhaseoutSingleHi: { label: 'Traditional IRA deduction phase-out end (single)', unit: 'dollar' },
  iraDeductionPhaseoutMFJLo: { label: 'Traditional IRA deduction phase-out start (married filing jointly)', unit: 'dollar' },
  iraDeductionPhaseoutMFJHi: { label: 'Traditional IRA deduction phase-out end (married filing jointly)', unit: 'dollar' },
  iraDeductionPhaseoutSpousalMFJLo: { label: 'Traditional IRA deduction phase-out start (spouse covered, owner not)', unit: 'dollar' },
  iraDeductionPhaseoutSpousalMFJHi: { label: 'Traditional IRA deduction phase-out end (spouse covered, owner not)', unit: 'dollar' },
  stdDeductionMFJ: { label: 'Standard deduction (married filing jointly)', unit: 'dollar' },
  stdDeductionSingle: { label: 'Standard deduction (single)', unit: 'dollar' },
  stdDeductionHoH: { label: 'Standard deduction (head of household)', unit: 'dollar' },
  stdDeductionAgedAddlMFJ: { label: 'Additional standard deduction per spouse age 65+ (married filing jointly)', unit: 'dollar' },
  stdDeductionAgedAddlSingle: { label: 'Additional standard deduction age 65+ (single)', unit: 'dollar' },
  ssWageBase: { label: 'Social Security wage base', unit: 'dollar' },
  ssEarningsTestLower: { label: 'Social Security earnings-test limit (before the full-retirement-age year)', unit: 'dollar' },
  ssEarningsTestHigher: { label: 'Social Security earnings-test limit (full-retirement-age year)', unit: 'dollar' },
  taxBracketsMFJ: { label: 'Federal tax brackets (married filing jointly)', unit: 'dollar', positions: FEDERAL_BRACKETS },
  taxBracketsSingle: { label: 'Federal tax brackets (single)', unit: 'dollar', positions: FEDERAL_BRACKETS },
  taxBracketsHoH: { label: 'Federal tax brackets (head of household)', unit: 'dollar', positions: FEDERAL_BRACKETS },
  ltcgBracketsMFJ: { label: 'Long-term capital gains brackets (married filing jointly)', unit: 'dollar', positions: LTCG_BREAKPOINTS },
  ltcgBracketsSingle: { label: 'Long-term capital gains brackets (single)', unit: 'dollar', positions: LTCG_BREAKPOINTS },
  ltcgBracketsHoH: { label: 'Long-term capital gains brackets (head of household)', unit: 'dollar', positions: LTCG_BREAKPOINTS },
  acaFPLBase: { label: 'ACA poverty level, 1-person household', unit: 'dollar' },
  acaFPLPerPerson: { label: 'ACA poverty level, each additional person', unit: 'dollar' },
  acaCapPcts: {
    label: 'ACA applicable percentages',
    unit: 'pct',
    positions: ['Below 100% FPL', '100–133% FPL', '133% FPL', '150% FPL', '200% FPL', '250% FPL', '300–400% FPL', 'Above 400% FPL'],
  },
  irmaaMFJThresholds: { label: 'IRMAA income thresholds (married filing jointly)', unit: 'dollar', positions: IRMAA_TIER_STARTS },
  irmaaSingleThresholds: { label: 'IRMAA income thresholds (single)', unit: 'dollar', positions: IRMAA_TIER_STARTS },
  irmaaPartBSurcharges: { label: 'Medicare Part B IRMAA surcharges', unit: 'monthly', positions: IRMAA_LEVELS },
  irmaaPartDSurcharges: { label: 'Medicare Part D IRMAA surcharges', unit: 'monthly', positions: IRMAA_LEVELS },
}

export interface FigureEntryText {
  label: string
  changes: string[]
  replacedCustom: boolean
}

// IRMAA surcharges carry cents (e.g. $81.20/mo); fmt$ would round a real change away.
function formatFigure(unit: FigureUnit, v: number | undefined): string {
  if (typeof v !== 'number' || !Number.isFinite(v)) return '—'
  if (unit === 'pct') return `${displayValue(v, 'pct')}%`
  if (unit === 'monthly') return `$${v.toFixed(2)}/mo`
  return fmt$(v)
}

export function describeEntry(entry: FigureEntry): FigureEntryText {
  const def = FIGURE_LABELS[entry.key] ?? { label: String(entry.key), unit: 'dollar' as const }
  const { oldValue, newValue } = entry
  const diff = (a: number | undefined, b: number | undefined) =>
    `${formatFigure(def.unit, a)} → ${formatFigure(def.unit, b)}`

  if (!Array.isArray(newValue)) {
    return { label: def.label, changes: [diff(typeof oldValue === 'number' ? oldValue : undefined, newValue)], replacedCustom: entry.replacedCustom }
  }
  const old = Array.isArray(oldValue) ? oldValue : []
  const changes: string[] = []
  for (let i = 0; i < Math.max(old.length, newValue.length); i++) {
    if (old[i] === newValue[i]) continue
    changes.push(`${def.positions?.[i] ?? `#${i + 1}`} ${diff(old[i], newValue[i])}`)
  }
  return { label: def.label, changes, replacedCustom: entry.replacedCustom }
}

export function dueRuleNotes(
  baselineVintage: number | null,
  vintage: number,
  notes: Record<number, string[]> = RULE_CHANGE_NOTES,
): string[] {
  if (baselineVintage === null) return []
  return Object.keys(notes)
    .map(Number)
    .filter(y => y > baselineVintage && y <= vintage)
    .sort((a, b) => a - b)
    .flatMap(y => notes[y]!)
}

export function stateLine(
  before: FireInputs['stateTaxSelection'] | undefined,
  previousTableYear: number | null,
  ctx: FigureMigrationContext = REAL_CONTEXT,
): string | null {
  if (previousTableYear === null) return null
  if (ctx.stateTableYear < previousTableYear) return null
  if (ctx.stateTableYear === previousTableYear) {
    if (!isUsableSnapshot(before, ctx.stateTable) || isStateTaxEdited(before) || !bundledRowDiffers(before, ctx)) return null
    return `${STATE_INCOME_TAX_TABLE[before.state]?.name ?? before.state}'s state income tax figures were updated to the current table.`
  }
  const generic = `Some state income tax tables changed for ${ctx.stateTableYear}.`
  if (!isUsableSnapshot(before, ctx.stateTable)) return generic
  const row = ctx.stateTable[before.state]
  // Swapping the bundled figures in makes isStateTaxEdited answer "does the bundled row differ from base?".
  const rowDiffers = row !== undefined && isStateTaxEdited({ ...before, figures: row.figures })
  const name = STATE_INCOME_TAX_TABLE[before.state]?.name ?? before.state
  const line = rowDiffers
    ? `Some state income tax tables changed for ${ctx.stateTableYear}, including ${name}'s.`
    : generic
  return isStateTaxEdited(before) ? `${line} Your edited state tax figures were left as they are.` : line
}
