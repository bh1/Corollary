import type { CalcInputs, ProjectionRow } from '../../types/index.js'
import { rothLadder } from '../roth.js'
import type { TraceNode } from './types.js'

const sum = (v: number[]): number => v.reduce((a, b) => a + b, 0)
const WINDOW_KEYS: (keyof CalcInputs)[] = ['rothMode', 'rothConvertFillTarget', 'p1RothConvertOn', 'p1RothConvertAmt', 'p1RothConvertStartAge', 'p1RothConvertEndAge', 'p2RothConvertOn', 'p2RothConvertAmt', 'p2RothConvertStartAge', 'p2RothConvertEndAge']
const COLUMN_NOTE = 'Built year by year from your other income that year, so its inputs are not listed here'

type Ladder = ReturnType<typeof rothLadder>

function yearLeaves(proj: readonly ProjectionRow[], L: Ladder, prefix: string, pick: (r: ProjectionRow) => number, column: keyof ProjectionRow, label: string, note: string): TraceNode[] {
  return L.rows.filter(r => pick(r) !== 0).map(r => ({
    id: `${prefix}${r.year}`, label: `${label}, ${r.year} (${L.converters.length > 1 ? `ages ${r.p1age} / ${r.p2age}` : `age ${L.owner === 'p2' ? r.p2age : r.p1age}`})`, value: pick(r), format: 'dollar' as const,
    source: { kind: 'projection' as const, rowIndex: proj.indexOf(r), rowAge: r.p1age, column },
    note, opaque: true,
  }))
}

function sumNode(id: string, label: string, value: number, kids: TraceNode[], empty: string, tolerance: number, note?: string): TraceNode {
  if (kids.length === 0) {
    return { id, label, value, format: 'dollar', source: { kind: 'derived', from: WINDOW_KEYS, note: empty }, opaque: true }
  }
  return {
    id, label, value, format: 'dollar',
    formula: `Sum of the ${kids.length} year${kids.length === 1 ? '' : 's'} below`, compute: sum, tolerance, note, children: kids,
  }
}

/** The amount converted, added up over the ladder's years. */
export function rothTotalConvNode(I: CalcInputs, proj: readonly ProjectionRow[]): TraceNode {
  const L = rothLadder(I, proj)
  return sumNode('totalConv', 'Total converted', L.totalConv, yearLeaves(proj, L, 'conv', r => r.rothConvAmt, 'rothConvAmt', 'Converted', COLUMN_NOTE),
    'No year in the ladder converts anything', 0.01, 'Years from two before the window opens, up to 25 years')
}

/** Federal and state tax on each year's conversion, added up and rounded to the dollar. */
export function rothTotalTaxNode(I: CalcInputs, proj: readonly ProjectionRow[]): TraceNode {
  const L = rothLadder(I, proj)
  return sumNode('totalTax', 'Total tax cost', L.totalTax, yearLeaves(proj, L, 'tax', L.cost, 'convTaxCost', 'Tax on the conversion', 'Federal tax on top of that year\'s other income and withdrawals, plus state tax once a state is selected'),
    'No year in the ladder converts anything, so there is no tax', 0.51, 'Rounded to the whole dollar')
}

/** Tax over the amount converted. */
export function rothEffectiveTaxNode(I: CalcInputs, proj: readonly ProjectionRow[]): TraceNode {
  const L = rothLadder(I, proj)
  return {
    id: 'rothRate', label: 'Effective tax rate', value: L.effRate, format: 'pct',
    formula: '{0} ÷ {1}', compute: ([tax, conv]) => (conv > 0 ? tax / conv : 0), tolerance: 1e-6,
    note: L.totalConv > 0 ? 'Blended across the ladder: the rate can differ from year to year as other income changes' : 'Nothing is converted, so there is no rate',
    children: [rothTotalTaxNode(I, proj), rothTotalConvNode(I, proj)],
  }
}

/** The headline conversion: the amount you set, or the average over converting years in fill-to-target mode. */
export function rothAnnualConversionNode(I: CalcInputs, proj: readonly ProjectionRow[]): TraceNode {
  const L = rothLadder(I, proj)
  if (!L.fillTargetActive) {
    return {
      id: 'annualConv', label: 'Annual conversion', value: L.headlineConvAmt, format: 'dollar',
      source: { kind: 'derived', from: ['p1RothConvertAmt', 'p2RothConvertAmt'], note: 'The fixed amounts you set, added up' },
      dependsOn: ['rothMode', 'rothConvertFillTarget', 'p1RothConvertOn', 'p2RothConvertOn', 'p1RothConvertStartAge', 'p1RothConvertEndAge', 'p2RothConvertStartAge', 'p2RothConvertEndAge'],
    }
  }
  return {
    id: 'annualConv', label: 'Annual conversion (average)', value: L.headlineConvAmt, format: 'dollar',
    formula: '{0} ÷ {1}', compute: ([total, years]) => (years > 0 ? total / years : 0), tolerance: 1e-6 * Math.max(1, L.headlineConvAmt),
    note: 'Fill-to-target mode converts a different amount each year, so the average over the years that convert is shown',
    children: [
      rothTotalConvNode(I, proj),
      {
        id: 'convYears', label: 'Years that convert', value: L.convertingYears, format: 'count',
        source: { kind: 'derived', from: WINDOW_KEYS, note: 'The years in the ladder where the conversion is above zero' }, opaque: true,
      },
    ],
  }
}
