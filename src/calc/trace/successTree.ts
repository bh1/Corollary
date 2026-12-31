import { PLAN_SUCCESS_RATE } from '../../utils/terms.js'
import type { CalcInputs, MonteCarloResult } from '../../types/index.js'
import { DEFAULT_STD_DEV, VANGUARD_CUT_CAP_DEFAULT, VANGUARD_RAISE_CAP_DEFAULT, GK_MAX_SPEND_MULTIPLE, GK_MIN_SPEND_MULTIPLE, GK_SPEND_CUT, GK_SPEND_RAISE, GUARD_CEILING_DEFAULT, GUARD_FLOOR_DEFAULT, MC_BOOTSTRAP_BLOCK_LENGTH } from '../../constants/financial.js'
import { monteCarloRows, spendRulePath } from '../montecarlo.js'
import { guardrailBands, selectedSpendRuleId, splitDraw, vanguardCap, withSpendRule, type SpendRuleId } from '../spending.js'
import { calcProjection } from '../projection.js'
import { realReturnNode } from './parts.js'
import type { TraceNode } from './types.js'

type Summary = Pick<MonteCarloResult, 'successRate' | 'startVal' | 'mode' | 'rows'>

/**
 * The Plan Success Rate as paths that covered every year and ended above the target out of all paths, with the settings
 * the simulation ran on. The count of surviving paths is the simulation's own output, so it is
 * marked `opaque`: its settings are listed, but the numbers behind them (the balance at
 * retirement, each year's draw) come out of the projection.
 */
export function tracePlanSuccess(I: CalcInputs, mc: Summary, iterations: number): TraceNode {
  const proj = calcProjection(I)
  const found = proj.findIndex(r => r.p1age >= I.p1RetireAge)
  const startIdx = found > 0 ? found - 1 : Math.max(0, found)
  const startRow = proj[startIdx]
  const firstAge = mc.rows[0]?.p1age ?? startRow?.p1age ?? 0
  const survived = Math.round(mc.successRate * iterations)
  const blank = I.returnStdDev === undefined || I.returnStdDev === null
  const historical = mc.mode === 'historicalBlock'

  const settings: TraceNode[] = [
    {
      id: 'start', label: 'Portfolio the year before retirement', value: mc.startVal, format: 'dollar',
      source: { kind: 'projection', rowIndex: startIdx, rowAge: startRow?.p1age ?? firstAge, column: 'combined' },
      note: found > 0 ? 'Read from the projection. The first retirement year\'s own return is random too' : 'Already retired, so today\'s balance is the starting point',
    },
    {
      id: 'years', label: 'Years simulated', value: mc.rows.length, format: 'years',
      source: { kind: 'derived', from: ['p1LifeExp', 'p2LifeExp', 'p1RetireAge', 'p1BirthYear', 'p2BirthYear', 'p2Enabled'], note: `From age ${firstAge} until the last of you reaches life expectancy` },
    },
  ]
  if (historical) {
    settings.push({
      id: 'history', label: 'Return history', value: MC_BOOTSTRAP_BLOCK_LENGTH, format: 'years',
      source: { kind: 'simulation', note: `Real S&P 500 returns since 1872, drawn in blocks of ${MC_BOOTSTRAP_BLOCK_LENGTH} years in a row` },
    })
  } else {
    settings.push(
      realReturnNode(I, 'retire'),
      {
        id: 'std', label: 'Yearly return volatility', value: I.returnStdDev ?? DEFAULT_STD_DEV, format: 'pct',
        source: blank ? { kind: 'fallback', key: 'returnStdDev', fallback: 'DEFAULT_STD_DEV' } : { kind: 'input', key: 'returnStdDev' },
        note: blank ? 'Blank, so the app default is used' : 'How far a year\'s return typically strays from the average',
      },
    )
  }
  settings.push({
    id: 'target', label: 'Money left at the end must exceed', value: I.bequestTarget || 0, format: 'dollar',
    source: { kind: 'input', key: 'bequestTarget' },
    note: I.bequestTarget ? 'Your bequest target' : 'No bequest target, so any money left counts',
  })

  return {
    id: 'planSuccess', label: PLAN_SUCCESS_RATE, value: mc.successRate, format: 'pct',
    formula: '{0} ÷ {1}',
    compute: ([k, n]) => (n > 0 ? k / n : 0),
    tolerance: 1e-9,
    note: historical
      ? 'Each path replays blocks of real historical returns while you draw what the projection says the plan needs each year'
      : 'Each path draws a random real return every year around your retirement return while you draw what the projection says the plan needs',
    children: [
      {
        id: 'survived', label: 'Paths that covered every year and ended above the target', value: survived, format: 'count',
        source: { kind: 'simulation', note: 'Counted from the simulation. The balance each path ends with depends on every return it drew' },
        opaque: true,
        children: settings,
      },
      {
        id: 'paths', label: 'Simulated paths', value: iterations, format: 'count',
        source: { kind: 'simulation', note: 'Fixed by the app, with a fixed seed, so the same plan always gives the same rate' },
      },
    ],
  }
}

type FlexSummary = Summary & Pick<MonteCarloResult, 'flexSuccessRate' | 'medianCutYears'> & Partial<Pick<MonteCarloResult, 'spendRule'>>

const prefixed = (n: TraceNode, p: string): TraceNode => ({ ...n, id: p + n.id, children: n.children?.map(c => prefixed(c, p)) })

/**
 * The rate with Guyton-Klinger guardrails on: the same simulated paths, with lifestyle spending cut
 * 10% when the withdrawal rate runs above the upper line and raised 10% when it falls below the lower
 * one. Like the rigid rate, the surviving count is the simulation's own output (`opaque`); the
 * guardrail settings and the median cut-year count are listed beneath it.
 */
export function traceFlexSuccess(I: CalcInputs, mc: FlexSummary, iterations: number): TraceNode {
  const rows = monteCarloRows(I)
  const spend = rows?.[0] ? splitDraw(rows[0]).discretionary : I.annualSpend || 0
  const bands = guardrailBands(spend, mc.startVal, I)
  const floorBlank = !I.guardFloor
  const ceilBlank = !I.guardCeiling
  const mult = (id: 'guardFloor' | 'guardCeiling', blank: boolean, value: number, label: string): TraceNode => ({
    id: id === 'guardFloor' ? 'floorMult' : 'ceilMult', label, value, format: 'pct',
    source: blank ? { kind: 'fallback', key: id, fallback: id === 'guardFloor' ? 'GUARD_FLOOR_DEFAULT' : 'GUARD_CEILING_DEFAULT' } : { kind: 'input', key: id },
    note: blank ? 'Blank, so the app default is used' : undefined,
  })
  const initial = (id: string): TraceNode => ({
    id, label: 'Starting withdrawal rate', value: bands.initialRate, format: 'pct',
    source: { kind: 'derived', from: ['annualSpend', 'swr'], note: 'First retirement year’s lifestyle spend ÷ the portfolio the year before retirement' },
  })
  const line = (id: string, label: string, value: number, base: string, m: TraceNode, note: string): TraceNode => ({
    id, label, value, format: 'pct', formula: '{0} × {1}', compute: ([a, b]) => a * b, note,
    children: [initial(base), m],
  })

  const rule: SpendRuleId = mc.spendRule ?? selectedSpendRuleId(I)
  const flexed: TraceNode = {
    id: 'flexed', label: 'What flexes', value: rule === 'guytonKlinger' ? GK_SPEND_CUT : GK_MIN_SPEND_MULTIPLE, format: 'pct',
    source: { kind: 'assumption', note: `Only lifestyle spending moves. Healthcare, home costs and taxes stay put, and the cumulative change stays between ${Math.round(GK_MIN_SPEND_MULTIPLE * 100)}% and ${Math.round(GK_MAX_SPEND_MULTIPLE * 100)}% of plan` },
  }
  const target: TraceNode = {
    id: 'target', label: 'Money left at the end must exceed', value: I.bequestTarget || 0, format: 'dollar',
    source: { kind: 'input', key: 'bequestTarget' },
    note: I.bequestTarget ? 'Your bequest target' : 'No bequest target, so any money left counts',
  }
  const fell: TraceNode = {
    id: 'cuts', label: 'Years spending fell on a median path', value: mc.medianCutYears, format: 'years',
    source: { kind: 'simulation', note: 'Any drop counts, so a rule that adjusts a little each year counts more of them' },
  }
  const ruleSettings: Partial<Record<SpendRuleId, TraceNode[]>> = {
    abw: [
      I.abwReturn
        ? { id: 'abwReturn', label: 'Assumed real return', value: I.abwReturn, format: 'pct', source: { kind: 'input', key: 'abwReturn' } }
        : { ...realReturnNode(I, 'retire'), note: 'No assumed return entered, so each year’s expected return from the plan' },
      { ...target, id: 'spendTo', label: 'Spends down to', note: 'Each year re-solves the lifestyle spending that reaches this by the plan’s end, counting later income and fixed costs' },
      flexed, fell,
    ],
    vanguard: [
      {
        id: 'rate', label: 'Target withdrawal rate', value: spendRulePath(I, 'vanguard').startRate, format: 'pct',
        source: { kind: 'derived', from: ['annualSpend'], note: 'The whole draw in the first year everyone is retired ÷ the portfolio before that year' },
      },
      { id: 'raise', label: 'Largest yearly raise', value: vanguardCap(I.vanguardRaiseCap, VANGUARD_RAISE_CAP_DEFAULT), format: 'pct', source: I.vanguardRaiseCap > 0 ? { kind: 'input', key: 'vanguardRaiseCap' } : { kind: 'fallback', key: 'vanguardRaiseCap', fallback: 'VANGUARD_RAISE_CAP_DEFAULT' } },
      { id: 'cut', label: 'Largest yearly cut', value: vanguardCap(I.vanguardCutCap, VANGUARD_CUT_CAP_DEFAULT), format: 'pct', source: I.vanguardCutCap > 0 ? { kind: 'input', key: 'vanguardCutCap' } : { kind: 'fallback', key: 'vanguardCutCap', fallback: 'VANGUARD_CUT_CAP_DEFAULT' } },
      flexed, fell, target,
    ],
  }

  const settings: TraceNode[] = ruleSettings[rule] ?? [
    line('upper', 'Upper guardrail: cut spending above', bands.upper, 'ceilBase', mult('guardCeiling', ceilBlank, I.guardCeiling || GUARD_CEILING_DEFAULT, 'Upper guardrail multiple'), `Spending is cut ${Math.round((1 - GK_SPEND_CUT) * 100)}% in a year the withdrawal rate is above this`),
    line('lower', 'Lower guardrail: raise spending below', bands.lower, 'floorBase', mult('guardFloor', floorBlank, I.guardFloor || GUARD_FLOOR_DEFAULT, 'Lower guardrail multiple'), `Spending is raised ${Math.round((GK_SPEND_RAISE - 1) * 100)}% in a year the withdrawal rate is below this`),
    flexed,
    {
      id: 'cuts', label: 'Years of cuts on a median path', value: mc.medianCutYears, format: 'years',
      source: { kind: 'simulation', note: 'Counted across all simulated paths; the middle path is shown' },
    },
    target,
  ]
  const ruleName = rule === 'guytonKlinger' ? 'guardrail rule' : withSpendRule(rule).slice(5) + ' rule'
  return {
    id: 'flexSuccess', label: `Success ${withSpendRule(rule)}`, value: mc.flexSuccessRate, format: 'pct',
    formula: '{0} ÷ {1}',
    compute: ([k, n]) => (n > 0 ? k / n : 0),
    tolerance: 1e-9,
    note: `The same simulated paths as the rigid plan, with the ${ruleName} changing lifestyle spending each year`,
    children: [
      {
        id: 'survived', label: 'Paths that covered every year and ended above the target', value: Math.round(mc.flexSuccessRate * iterations), format: 'count',
        source: { kind: 'simulation', note: `Counted from the simulation, with the ${ruleName} applied along each path` },
        opaque: true,
        children: settings,
      },
      {
        id: 'paths', label: 'Simulated paths', value: iterations, format: 'count',
        source: { kind: 'simulation', note: 'Fixed by the app, with a fixed seed, so the same plan always gives the same rate' },
      },
    ],
  }
}

/** What flexibility is worth: the guardrail rate less the rigid rate, each shown as its own trace. */
export function traceFlexGain(I: CalcInputs, mc: FlexSummary, iterations: number): TraceNode {
  return {
    id: 'flexGain', label: 'Flexibility is worth', value: mc.flexSuccessRate - mc.successRate, format: 'pct',
    formula: '{0} − {1}',
    compute: ([a, b]) => a - b,
    tolerance: 1e-9,
    note: `Both rates run on the same simulated paths, so the gap is what the ${mc.spendRule && mc.spendRule !== 'guytonKlinger' ? withSpendRule(mc.spendRule).slice(5) : 'guardrail'} rule alone adds`,
    children: [prefixed(traceFlexSuccess(I, mc, iterations), 'flex:'), { ...prefixed(tracePlanSuccess(I, mc, iterations), 'rigid:'), label: `Success without ${mc.spendRule && mc.spendRule !== 'guytonKlinger' ? 'a spending rule' : 'guardrails'} (rigid plan)` }],
  }
}
