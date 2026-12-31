import type { CalcInputs, ProjectionRow } from '../../types/index.js'
import { ACA_CAP_PCTS, ACA_INDEXING_INCOME_GROWTH_DEFAULT } from '../../constants/financial.js'
import { acaContribCapPct, form8962FplPct, acaHeadline, acaMagiIsManual, calcFPL, povertyGuidelineOf, acaHouseholdSizeOf } from '../aca.js'
import { bridgeIncomeAt } from '../tax.js'
import type { TraceNode, TraceSource } from './types.js'

type Headline = ReturnType<typeof acaHeadline>
const sum = (v: number[]): number => v.reduce((a, b) => a + b, 0)
const OPAQUE_NOTE = 'Built year by year from your income, savings and balances, so its inputs are not listed here'
const FPL_LEGAL: TraceSource = { kind: 'constant', name: 'acaFPLBase' }
const CAP_LEGAL: TraceSource = { kind: 'constant', name: 'ACA_CAP_PCTS' }
const CLIFF_LEGAL: TraceSource = { kind: 'constant', name: 'ACA_FPL_CLIFF' }
const MAGI_KEYS: (keyof CalcInputs)[] = [
  'acaMAGI', 'acaMagiAuto', 'p1BridgeEnabled', 'p2BridgeEnabled', 'p1BridgeIncome', 'p1BridgeType', 'p1BridgeStartAge', 'p1BridgeEndAge', 'p2BridgeIncome', 'p2BridgeType', 'p2BridgeStartAge', 'p2BridgeEndAge', 'ssWageBase', 'rothMode', 'p1RothConvertOn', 'p1RothConvertAmt', 'p2RothConvertOn', 'p2RothConvertAmt', 'p1TradIraConvertAmt', 'p2TradIraConvertAmt', 'p1TradIraBalance', 'p2TradIraBalance', 'p1TradIraBasis', 'p2TradIraBasis', 'p1SS', 'p2SS', 'p1SSAge', 'p2SSAge', 'p2Enabled', 'acaCapitalGains', 'taxableQualifiedYield', 'taxableOrdinaryYield', 'p1TaxableBalance', 'p2TaxableBalance', 'p1Salary', 'p2Salary', 'p1RetireAge', 'p2RetireAge',
]

const bandNote = (fplPct: number): string =>
  fplPct < 1.0 ? 'Below 100% of the poverty level: the table\'s lowest rate, and no credit' :
  fplPct < 1.33 ? '100–133% of the poverty level: a flat rate' :
  fplPct < 1.5 ? '133–150%: the rate rises along a line' :
  fplPct < 2.0 ? '150–200%: the rate rises along a line' :
  fplPct < 2.5 ? '200–250%: the rate rises along a line' :
  fplPct < 3.0 ? '250–300%: the rate rises along a line' :
  fplPct <= 4.0 ? '300–400%: a flat rate' : 'Above 400% of the poverty level: no credit'

/** The year's modified AGI: entered by hand, the first ACA year's income, or a static estimate when nobody is on a marketplace plan. */
export function acaMagiNode(I: CalcInputs, H: Headline, p = ''): TraceNode {
  const id = `${p}magi`
  if (acaMagiIsManual(I)) {
    return { id, label: 'Estimated MAGI', value: H.sub.magi, format: 'dollar', source: { kind: 'input', key: 'acaMAGI' }, dependsOn: ['acaMagiAuto'], note: 'Entered by hand, so the plan\'s own income is not used' }
  }
  const first = H.first
  if (!first) {
    return {
      id, label: 'Estimated MAGI', value: H.sub.magi, format: 'dollar',
      source: { kind: 'derived', from: MAGI_KEYS, note: 'No one is retired and under 65 in any projected year, so this is a static estimate from today\'s plan' },
      opaque: true,
    }
  }
  const idx = H.firstIndex
  const leaf = (key: string, label: string, value: number, column: keyof ProjectionRow, note: string): TraceNode => ({
    id: `${id}_${key}`, label, value, format: 'dollar', source: { kind: 'projection', rowIndex: idx, rowAge: first.p1age, column }, note, opaque: true,
  })
  const bridgeInMagi = bridgeIncomeAt(I, { p1age: first.p1age, p2age: first.p2age, p2on: Number(I.p2Enabled) !== 0 }).taxable
  const converted = first.rothConvAmt + (first.iraConvTaxable ?? 0)
  const other = Math.max(0, first.acaMagi - first.acaWages - converted - bridgeInMagi - first.p1ss - first.p2ss)
  const parts: [string, string, number, keyof ProjectionRow, string][] = [
    ['wages', 'Earnings still counted, after pre-tax deductions', first.acaWages, 'acaWages', 'Pay and self-employment profit still earned that year'],
    ['roth', 'Roth conversions', converted, 'rothConvAmt', first.iraConvTaxable ? 'Converted that year from the 401(k), plus the taxable part of IRA conversions' : 'Converted that year'],
    ['bridge', 'Bridge income', bridgeInMagi, 'bridgeAmt', 'Income you plan to take to stay under the cliff, less half of any self-employment tax'],
    ['ss', 'Social Security', first.p1ss + first.p2ss, 'p1ss', 'The full benefit counts toward ACA income'],
    ['other', 'Other: capital gains, pensions, withdrawals', other, 'acaMagi', 'The rest of that year\'s modified AGI'],
  ]
  const kids = parts.filter(x => x[2] > 0).map(x => leaf(x[0], x[1], x[2], x[3], x[4]))
  if (kids.length === 0) {
    return { id, label: `Estimated MAGI, ${first.year}`, value: H.sub.magi, format: 'dollar', source: { kind: 'projection', rowIndex: idx, rowAge: first.p1age, column: 'acaMagi' }, note: OPAQUE_NOTE, opaque: true }
  }
  return {
    id, label: `Estimated MAGI, ${first.year}`, value: H.sub.magi, format: 'dollar',
    formula: `Sum of the ${kids.length} parts below`, compute: sum, tolerance: 1,
    note: `The first year anyone is on a marketplace plan (${first.year}). Floored at $1`, children: kids,
  }
}

/** The federal poverty level for the household size. */
export function acaFplNode(I: CalcInputs, p = ''): TraceNode {
  const { base, perPerson: per, state } = povertyGuidelineOf(I)
  const baseBlank = !state && !I.acaFPLBase
  const perBlank = !state && !I.acaFPLPerPerson
  const stateNote = state === null ? undefined : `${state === 'AK' ? 'Alaska' : 'Hawaii'} has its own, higher guideline`
  const sizeBlank = !I.acaHouseholdSize
  const size = acaHouseholdSizeOf(I)
  return {
    id: `${p}fpl`, label: 'Federal poverty level', value: calcFPL(I), format: 'dollar',
    formula: '{0} + ({1} − 1) × {2}', compute: ([b, n, e]) => b + (Math.max(1, n) - 1) * e, tolerance: 0.01,
    note: 'The yearly HHS figure for one person, plus the amount for each additional person',
    alsoUses: [FPL_LEGAL],
    children: [
      { id: `${p}fplBase`, label: 'Poverty level, one person', value: base, format: 'dollar', source: FPL_LEGAL, note: stateNote ?? (baseBlank ? 'Blank, so the app\'s fallback figure is used' : 'Carried in your plan and refreshed with each yearly update') },
      {
        id: `${p}size`, label: 'People in the household', value: size, format: 'count',
        source: sizeBlank ? { kind: 'fallback', key: 'acaHouseholdSize', fallback: 'DEFAULT_ACA_HOUSEHOLD_SIZE' } : { kind: 'input', key: 'acaHouseholdSize' },
        note: sizeBlank ? (size === 1 ? 'Blank, so one is used (no partner on the plan)' : 'Blank, so two is used (you and your partner)') : undefined,
      },
      { id: `${p}fplPer`, label: 'Added per additional person', value: per, format: 'dollar', source: FPL_LEGAL, note: stateNote ?? (perBlank ? 'Blank, so the app\'s fallback figure is used' : undefined) },
    ],
  }
}

/** MAGI over the poverty level. */
export function acaFplPctNode(I: CalcInputs, H: Headline, p = ''): TraceNode {
  return {
    id: `${p}fplPct`, label: 'MAGI as a share of the poverty level', value: H.sub.fplPct, format: 'pct',
    formula: '{0} ÷ {1}', compute: ([m, f]) => (f > 0 ? m / f : 0), tolerance: 1e-6,
    children: [acaMagiNode(I, H, `${p}f_`), acaFplNode(H.priced, `${p}f_`)],
  }
}

function yearsOutNode(H: Headline, id: string): TraceNode {
  return {
    id, label: 'Years until the first marketplace year', value: H.firstIndex, format: 'years',
    source: { kind: 'derived', from: ['p1RetireAge', 'p2RetireAge', 'p1BirthYear', 'p2BirthYear'], note: H.first ? `The first year anyone is retired and under 65 is ${H.first.year}` : 'No marketplace year, so today' },
    opaque: true,
  }
}

function capIndexNode(I: CalcInputs, H: Headline, p: string): TraceNode {
  const growthBlank = I.acaIndexingIncomeGrowth === undefined || I.acaIndexingIncomeGrowth === null
  const incomeGrowth = I.acaIndexingIncomeGrowth ?? ACA_INDEXING_INCOME_GROWTH_DEFAULT
  return {
    id: `${p}capIndex`, label: 'Indexing of the table since today', value: H.capIndex, format: 'factor',
    formula: '((1 + {0}) ÷ (1 + {1})) ^ {2}', compute: ([ex, g, y]) => Math.pow((1 + ex) / (1 + g), y), tolerance: 1e-6,
    note: 'The table\'s rates are re-indexed for premium growth over income growth',
    children: [
      { id: `${p}ex`, label: 'Healthcare inflation above general', value: I.healthcareInflationExcess || 0, format: 'pct', source: { kind: 'input', key: 'healthcareInflationExcess' } },
      {
        id: `${p}ig`, label: 'Income growth used for indexing', value: incomeGrowth, format: 'pct',
        source: growthBlank ? { kind: 'fallback', key: 'acaIndexingIncomeGrowth', fallback: 'DEFAULT_ACA_INDEXING_INCOME_GROWTH' } : { kind: 'input', key: 'acaIndexingIncomeGrowth' },
        note: growthBlank ? 'Blank, so the app default is used' : undefined,
      },
      yearsOutNode(H, `${p}capYears`),
    ],
  }
}

/** The most you are asked to pay, as a share of MAGI. */
export function acaMaxContribPctNode(I: CalcInputs, H: Headline, p = ''): TraceNode {
  const base = I.acaCapPcts || ACA_CAP_PCTS
  return {
    id: `${p}capPct`, label: 'Required contribution as a share of MAGI', value: H.sub.maxContribPct, format: 'pct',
    formula: 'The table\'s rate at {0} of the poverty level (decimals dropped, as on Form 8962), with its rates times {1}',
    compute: ([fplPct, idx]) => acaContribCapPct(form8962FplPct(fplPct), base.map(r => r * idx)), tolerance: 1e-6,
    note: bandNote(H.sub.fplPct),
    alsoUses: [CAP_LEGAL, CLIFF_LEGAL],
    children: [acaFplPctNode(I, H, `${p}c_`), capIndexNode(I, H, `${p}c_`)],
  }
}

/** The most you pay a year: MAGI times that share. */
export function acaMaxContribNode(I: CalcInputs, H: Headline, p = ''): TraceNode {
  return {
    id: `${p}maxOop`, label: 'Maximum annual out-of-pocket', value: H.sub.maxContrib, format: 'dollar',
    formula: '{0} × {1}', compute: ([m, c]) => m * c, tolerance: 0.01,
    children: [acaMagiNode(I, H, `${p}o_`), acaMaxContribPctNode(I, H, `${p}o_`)],
  }
}

/** The benchmark (second-lowest silver) premium, scaled to who is enrolled and grown to the first marketplace year. */
export function acaBenchmarkNode(I: CalcInputs, H: Headline, p = ''): TraceNode {
  return {
    id: `${p}bench`, label: 'Second-cheapest Silver plan (benchmark)', value: H.sub.benchmarkPremium, format: 'dollar',
    formula: '{0} × {1} × {2}', compute: ([b, share, g]) => b * share * g, tolerance: 0.01,
    note: 'Priced for whoever is enrolled that year, and grown with premiums',
    children: [
      { id: `${p}benchIn`, label: 'Second-cheapest Silver plan as entered', value: I.benchmarkPremium || 0, format: 'dollar', source: { kind: 'input', key: 'benchmarkPremium' } },
      {
        id: `${p}share`, label: 'Share for those enrolled', value: H.share, format: 'pct',
        source: { kind: 'derived', from: ['p2Enabled', 'p1HCCost', 'p2HCCost'], note: 'One when both are enrolled; otherwise the enrolled person\'s share of the two healthcare estimates' },
        opaque: true,
      },
      {
        id: `${p}growth`, label: 'Premium growth to that year', value: H.healthcareGrowth, format: 'factor',
        formula: '(1 + {0}) ^ {1}', compute: ([ex, y]) => Math.pow(1 + ex, y), tolerance: 1e-6,
        children: [
          { id: `${p}gex`, label: 'Healthcare inflation above general', value: I.healthcareInflationExcess || 0, format: 'pct', source: { kind: 'input', key: 'healthcareInflationExcess' } },
          yearsOutNode(H, `${p}benchYears`),
        ],
      },
    ],
  }
}

/** The credit: the benchmark premium less the most you are asked to pay. Not available outside 100–400% of the poverty level. */
export function acaSubsidyNode(I: CalcInputs, H: Headline): TraceNode {
  if (H.sub.subsidy === null) {
    return {
      id: 'subsidy', label: 'Estimated subsidy', value: NaN, format: 'dollar',
      source: { kind: 'derived', from: ['benchmarkPremium', 'acaMAGI'], note: H.sub.benchmarkPremium > 0 ? 'Income is outside 100–400% of the poverty level, so there is no credit' : 'No benchmark premium is entered, so no subsidy is modeled' },
      alsoUses: [CLIFF_LEGAL], opaque: true,
    }
  }
  return {
    id: 'subsidy', label: 'Estimated subsidy', value: H.sub.subsidy, format: 'dollar',
    formula: 'max(0, {0} − {1})', compute: ([b, m]) => Math.max(0, b - m), tolerance: 0.01,
    alsoUses: [CLIFF_LEGAL],
    children: [acaBenchmarkNode(I, H, 's_'), acaMaxContribNode(I, H, 's_')],
  }
}

/** What you pay after the subsidy; with no subsidy, the full benchmark premium (what the tab shows). */
export function acaNetPremiumNode(I: CalcInputs, H: Headline): TraceNode {
  const value = H.sub.netPremium === null ? H.sub.benchmarkPremium : H.sub.netPremium
  if (H.sub.netPremium === null) {
    return {
      id: 'net', label: 'Net premium', value, format: 'dollar',
      formula: '{0}', compute: ([b]) => b, tolerance: 0.01,
      note: 'No subsidy applies, so the full benchmark premium is owed',
      children: [acaBenchmarkNode(I, H, 'n_')],
    }
  }
  return {
    id: 'net', label: 'Net premium', value, format: 'dollar',
    formula: 'max(0, {0} − {1})', compute: ([b, s]) => Math.max(0, b - s), tolerance: 0.01,
    children: [acaBenchmarkNode(I, H, 'n_'), acaSubsidyNode(I, H)],
  }
}

/** Healthcare cost across the years each person is on a marketplace plan. */
export function acaBridgeTotalNode(I: CalcInputs, H: Headline, proj: readonly ProjectionRow[]): TraceNode {
  const name = (p: 'p1' | 'p2'): string => (p === 'p1' ? I.p1Name : I.p2Name) || (p === 'p1' ? 'Person 1' : 'Person 2')
  const person = (p: 'p1' | 'p2'): TraceNode => {
    const years = H.acaRows.filter(r => (p === 'p1' ? r.p1OnAca : H.p2on && r.p2OnAca)).length
    const first = H.first
    return {
      id: `${p}Bridge`, label: `${name(p)}'s marketplace healthcare`, value: p === 'p1' ? H.p1Total : H.p2Total, format: 'dollar',
      source: first
        ? { kind: 'projection', rowIndex: proj.indexOf(first), rowAge: first.p1age, column: p === 'p1' ? 'p1hc' : 'p2hc' }
        : { kind: 'derived', from: ['p1RetireAge', 'p2RetireAge'], note: 'No one is on a marketplace plan in any projected year' },
      note: `Added over the ${years} year${years === 1 ? '' : 's'} ${name(p)} is on a marketplace plan`, opaque: true,
    }
  }
  return {
    id: 'bridge', label: 'Premiums before Medicare', value: H.totalBridge, format: 'dollar',
    formula: H.p2on ? '{0} + {1}' : '{0}', compute: sum, tolerance: 0.01,
    note: 'Cost before Medicare, over every year someone is on a marketplace plan',
    dependsOn: ['p2Enabled'], children: H.p2on ? [person('p1'), person('p2')] : [person('p1')],
  }
}
