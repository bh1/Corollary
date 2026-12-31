import React, { useCallback, useMemo, useRef, useEffect } from 'react'
import { useStickyState } from '../hooks/useStickyState'
import type { TabProps, FireInputs } from '../types/index'
import { Chart, BarController, BarElement, CategoryScale, LinearScale, Tooltip } from 'chart.js'
import { getCC } from '../components/ChartCanvas'
import { activeTheme } from '../hooks/useTheme'
import { CardTitle } from '../components/CardTitle'
import { calcCashFlow, calcProjection, buildCashFlowSankey, buildRetiredSankey, retiredCashFlow, contributionParts, p1HasRetired, p2HasRetired } from '../calc/engine'
import type { CashFlowResult, CashFlowSankeyModel, RetiredCashFlow } from '../calc/cashflow'
import { fmt$, fmtAxis, fmtLess$, fmtPct, fmtK, fmtSavingsRate } from '../format/index'
import { KPI } from '../components/KPI'
import { StatRow, Divider } from '../components/StatRow'
import { TabDescription } from '../components/TabDescription'
import { FLAGS } from '../flags'
import { SAVINGS_GAP_MIN } from '../constants/financial'
import { TraceValue } from '../trace/TraceValue'
import { GAP } from '../utils/terms'
import { inputsPath } from './inputs/sections'

Chart.register(BarController, BarElement, CategoryScale, LinearScale, Tooltip)

interface WaterfallStep { label: string; bar: number[]; color: string; parts?: [string, number][] }

/** Pay either leaves something over or falls short of the year's costs. */
const leftOverLabel = (n: number): string => (n >= 0 ? 'Left over' : GAP)

function workingSteps(cf: CashFlowResult): WaterfallStep[] {
  const cc = getCC()
  let run = cf.householdGross
  const steps: WaterfallStep[] = [{ label: 'Gross Income', bar: [0, run], color: cc.green }]

  const deduct = (label: string, amt: number, color: string, parts?: [string, number][]) => {
    const prev = run; run -= amt
    steps.push({ label, bar: [run, prev], color, parts })
  }

  const { pretax, posttax } = contributionParts(cf)

  deduct('Pre-tax contributions', cf.p1PreTax + cf.p2PreTax, cc.amber, pretax)
  deduct('Est. Taxes', cf.p1Taxes + cf.p2Taxes, cc.red)
  deduct('Housing',    cf.annualHousing,   cc.accent)
  deduct('Lifestyle',  cf.lifestyleSpend,  cc.purple)
  if (cf.loanPayments > 0) deduct('Loan payments', cf.loanPayments, cc.amber)
  deduct('Post-tax contributions', cf.p1PostTax + cf.p2PostTax, cc.blue, posttax)

  steps.push({ label: leftOverLabel(run), bar: [0, run], color: run >= 0 ? cc.green : cc.red })
  return steps
}

function retiredSteps(rc: RetiredCashFlow): WaterfallStep[] {
  const cc = getCC()
  const color: Record<string, string> = { spending: cc.purple, healthcare: cc.blue, housing: cc.accent, care: cc.accent2, loans: cc.amber, taxes: cc.red, pretax: cc.amber, roth: cc.blue, invested: cc.green, paytax: cc.red }
  let run = rc.totalIncome
  const steps: WaterfallStep[] = [{ label: 'Income', bar: [0, run], color: cc.green, parts: rc.income.map(l => [l.label, l.value]) }]
  for (const l of rc.costs) {
    steps.push({ label: l.label, bar: [run - l.value, run], color: color[l.id], parts: l.parts })
    run -= l.value
  }
  steps.push(rc.netDraw > 0
    ? { label: 'From the portfolio', bar: [-rc.netDraw, 0], color: cc.accent }
    : { label: 'Left over', bar: [0, rc.leftOver], color: cc.green })
  return steps
}

function WaterfallChart({ title, tip, steps: buildSteps }: { title: string; tip: string; steps: () => WaterfallStep[] }): React.JSX.Element {
  const canvasRef = useRef<HTMLCanvasElement>(null)
  const theme = activeTheme()
  const chartRef  = useRef<Chart<'bar', number[][], string> | null>(null)

  useEffect(() => {
    if (!canvasRef.current) return

    const cc = getCC()
    const steps = buildSteps()

    if (chartRef.current) { chartRef.current.destroy(); chartRef.current = null }

    chartRef.current = new Chart(canvasRef.current.getContext('2d')!, {
      type: 'bar',
      data: {
        labels: steps.map(s => s.label),
        datasets: [{
          data:            steps.map(s => s.bar),
          backgroundColor: steps.map(s => s.color + 'bb'),
          borderColor:     steps.map(s => s.color),
          borderWidth: 1,
          borderRadius: 4,
        }],
      },
      options: {
        responsive: true,
        maintainAspectRatio: true,
        plugins: {
          legend: { display: false },
          tooltip: {
            callbacks: {
              label: (item: { raw: unknown }) => {
                const [lo, hi] = item.raw as [number, number]
                const amt = Math.abs(hi - lo)
                return ` $${(amt / 1000).toFixed(1)}k`
              },
              afterBody: (items: { dataIndex: number }[]) =>
                (steps[items[0].dataIndex]?.parts ?? [])
                  .filter(([, amt]) => amt > 0)
                  .map(([name, amt]) => `${name}: ${fmt$(amt)}`),
            },
          },
        },
        scales: {
          x: { grid: { color: cc.grid }, ticks: { color: cc.text, font: { size: 13 } } },
          y: {
            grid: { color: cc.grid },
            ticks: { color: cc.text, callback: (v: string | number) => fmtAxis(Number(v)) },
          },
        },
      },
    })

    return () => { if (chartRef.current) { chartRef.current.destroy(); chartRef.current = null } }
  }, [buildSteps, theme])

  return (
    <div className="card sec">
      <CardTitle tip={tip}>{title}</CardTitle>
      <canvas ref={canvasRef} style={{ maxHeight: 300 }} />
    </div>
  )
}

const WORKING_TIP = 'Follows one year of household gross income down to what is left. Each floating bar is a deduction: pre-tax contributions, estimated taxes, housing, lifestyle spending, any loan payments and post-tax contributions. The last bar is what is left over. It turns red and reads Gap if you spend more than you earn. Hover a bar for its amount; the contribution bars also list the accounts that make them up.'

const SANKEY_W = 760
const SANKEY_H = 360
const SANKEY_NODE_W = 13
const SANKEY_GAP_Y = 8

interface SankeyRibbon { d: string; fill: string }
interface SankeyRect {
  id: string
  x: number
  y: number
  h: number
  fill: string
  label: string
  amount: string
  place: 'above' | 'left' | 'right'
}

function layoutCashFlowSankey(
  model: CashFlowSankeyModel,
  color: Record<string, string>,
  fallback: string,
): { ribbons: SankeyRibbon[]; rects: SankeyRect[] } {
  const sources = model.nodes.filter(n => n.side === 'source')
  const trunk = model.nodes.find(n => n.side === 'trunk')!
  const sinks = model.nodes.filter(n => n.side === 'sink')

  const columns = sources.length ? [sources, [trunk], sinks] : [[trunk], sinks]
  const colX = columns.length === 3
    ? [96, SANKEY_W / 2 - SANKEY_NODE_W / 2, SANKEY_W - SANKEY_NODE_W - 96]
    : [96, SANKEY_W - SANKEY_NODE_W - 96]

  const maxTotal = Math.max(...columns.map(col => col.reduce((s, n) => s + n.value, 0)))
  const maxCount = Math.max(...columns.map(col => col.length))
  const scale = (SANKEY_H - SANKEY_GAP_Y * (maxCount - 1)) / (maxTotal || 1)

  const box = new Map<string, { y: number; h: number }>()
  for (const col of columns) {
    const colH = col.reduce((s, n) => s + n.value * scale, 0) + SANKEY_GAP_Y * (col.length - 1)
    let y = (SANKEY_H - colH) / 2
    for (const n of col) {
      const h = Math.max(1, n.value * scale)
      box.set(n.id, { y, h })
      y += h + SANKEY_GAP_Y
    }
  }

  const trunkBox = box.get(trunk.id)!
  const offsets = { left: trunkBox.y, right: trunkBox.y }

  const ribbons: SankeyRibbon[] = model.links.map(lk => {
    const isInflow = lk.target === trunk.id
    const other = isInflow ? lk.source : lk.target
    const otherBox = box.get(other)!
    const h = Math.max(1, lk.value * scale)

    let x0: number, x1: number, y0: number, y1: number
    if (isInflow) {
      x0 = colX[0] + SANKEY_NODE_W
      x1 = colX[1]
      y0 = otherBox.y
      y1 = offsets.left
      offsets.left += h
    } else {
      x0 = colX[columns.length - 2] + SANKEY_NODE_W
      x1 = colX[columns.length - 1]
      y0 = offsets.right
      y1 = otherBox.y
      offsets.right += h
    }
    const xm = (x0 + x1) / 2
    const d = `M ${x0} ${y0} C ${xm} ${y0}, ${xm} ${y1}, ${x1} ${y1} L ${x1} ${y1 + h} C ${xm} ${y1 + h}, ${xm} ${y0 + h}, ${x0} ${y0 + h} Z`
    return { d, fill: (color[other] || fallback) + '44' }
  })

  const rects: SankeyRect[] = model.nodes.map(n => {
    const b = box.get(n.id)!
    const x = colX[n.side === 'source' ? 0 : n.side === 'trunk' ? (sources.length ? 1 : 0) : columns.length - 1]
    return {
      id: n.id,
      x,
      y: b.y,
      h: b.h,
      fill: color[n.id] || fallback,
      label: n.label,
      amount: `$${(n.value / 1000).toFixed(0)}k`,
      place: n.side === 'trunk' ? 'above' : n.side === 'sink' ? 'left' : 'right',
    }
  })

  return { ribbons, rects }
}

function SankeyChart({ model, title, tip }: { model: CashFlowSankeyModel; title: string; tip: string }): React.JSX.Element {
  const cc = getCC()
  const color: Record<string, string> = {
    p1: cc['person-1'], p2: cc['person-2'], income: cc.green, draw: cc.red, household: cc.accent,
    pretax: cc.amber, taxes: cc.red, housing: cc.accent2, lifestyle: cc.purple,
    roth: cc.blue, surplus: cc.green,
    p1pay: cc['person-1'], p2pay: cc['person-2'], invested: cc.green, paytax: cc.red,
    p1ss: cc['person-1'], p2ss: cc['person-2'], pension: cc.purple, nqdc: cc.accent2, inherited: cc.amber, bridge: cc.accent2,
    spending: cc.purple, healthcare: cc.blue, care: cc.accent2, loans: cc.amber,
  }
  const { ribbons, rects } = layoutCashFlowSankey(model, color, cc.text)

  return (
    <div className="card sec">
      <CardTitle tip={tip}>{title}</CardTitle>
      <svg
        viewBox={`0 0 ${SANKEY_W} ${SANKEY_H}`}
        width="100%"
        role="img"
        aria-label="Sankey diagram of annual household cash flow from income sources to taxes, savings, housing and spending"
        style={{ maxHeight: 380, overflow: 'visible' }}
      >
        {ribbons.map((r, i) => <path key={i} d={r.d} fill={r.fill} />)}
        {rects.map(r => (
          <g key={r.id}>
            <rect x={r.x} y={r.y} width={SANKEY_NODE_W} height={r.h} rx={2} fill={r.fill} />
            <text
              x={r.place === 'above' ? r.x + SANKEY_NODE_W / 2 : r.place === 'left' ? r.x - 8 : r.x + SANKEY_NODE_W + 8}
              y={r.place === 'above' ? r.y - 8 : r.y + r.h / 2}
              fill={cc.text1}
              fontSize={12}
              textAnchor={r.place === 'above' ? 'middle' : r.place === 'left' ? 'end' : 'start'}
              dominantBaseline={r.place === 'above' ? 'auto' : 'middle'}
            >
              {r.label} <tspan fill={cc.text} fontSize={11}>{r.amount}</tspan>
            </text>
          </g>
        ))}
      </svg>
    </div>
  )
}

function Waterfall({ title, rows }: { title: string; rows: { label: string; value: string; color?: string }[] }): React.JSX.Element {
  return (
    <div className="card">
      <CardTitle>{title}</CardTitle>
      {rows.map((r, i) => (
        <StatRow key={i} label={r.label} value={r.value} color={r.color} />
      ))}
    </div>
  )
}

const SANKEY_TIP = "The same year as the waterfall, drawn as flows. Income on the left splits into pre-tax saving, taxes, housing, lifestyle, any loan payments, Roth saving and what is left over on the right, and each ribbon's thickness is its dollar amount. If spending exceeds income, the gap is covered by drawing from the portfolio."
const RETIRED_TIP = 'Starts with this year\'s income, such as Social Security and pensions. Each floating bar is a cost taken off it. The last bar is what the portfolio pays. Hover the income bar for its sources.'
const PART_RETIRED_TIP = 'Starts with this year\'s income: pay, Social Security, pensions and the rest. Each floating bar is a cost taken off it. The last bar is what the portfolio pays, or what is left over. Hover the income bar for its sources, or a contributions bar for its accounts.'
const RETIRED_SANKEY_TIP = 'The same year as the waterfall, drawn as flows. Income and the portfolio draw come in on the left and the year\'s costs go out on the right. Each ribbon\'s thickness is its dollar amount.'

function ChartPicker({ view, onPick }: { view: 'waterfall' | 'sankey'; onPick: (v: 'waterfall' | 'sankey') => void }): React.JSX.Element | null {
  if (!FLAGS.cashflowSankeyChart) return null
  return (
    <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginTop: 16, marginBottom: -4 }}>
      <span style={{ fontSize: 12, color: 'var(--text3)' }}>Chart:</span>
      <button
        className={`btn pill${view === 'waterfall' ? ' active' : ''}`}
        style={{ fontSize: 12, padding: '3px 12px' }}
        onClick={() => onPick('waterfall')}
      >
        Waterfall
      </button>
      <button
        className={`btn pill${view === 'sankey' ? ' active' : ''}`}
        style={{ fontSize: 12, padding: '3px 12px' }}
        onClick={() => onPick('sankey')}
      >
        Sankey
      </button>
    </div>
  )
}

const savingsRateTip = (cf: CashFlowResult): string => `${fmt$(cf.totalContribs)} contributions ÷ ${fmt$(cf.householdGross)} gross = ${fmtPct(cf.savingsRate)}`

function RetiredCashFlowView({ inputs: I }: { inputs: FireInputs }): React.JSX.Element {
  const rc = useMemo(() => retiredCashFlow(I, calcProjection(I)[0]), [I])
  const cf = useMemo(() => (rc.working ? calcCashFlow(I) : null), [I, rc.working])
  const steps = useCallback(() => retiredSteps(rc), [rc])
  const sankeyModel = useMemo(() => buildRetiredSankey(rc), [rc])
  const [chartView, setChartView] = useStickyState<'waterfall' | 'sankey'>('cashflow.chart', 'waterfall')
  const list = (lines: { label: string; value: number }[]) => lines.map(l => `${l.label} ${fmt$(l.value)}`).join(' + ')
  const tipIncome = rc.income.length > 0 ? `${list(rc.income)} = ${fmt$(rc.totalIncome)}, before tax.` : 'No Social Security, pension or other income this year.'
  const retiredName = p1HasRetired(I) ? I.p1Name || 'Person 1' : I.p2Name || 'Person 2'
  const tipCosts = `${list(rc.costs)} = ${fmt$(rc.totalCosts)}.`
  const tipDraw = `${fmt$(rc.totalCosts)} costs − ${fmt$(rc.totalIncome)} income. This is the yearly draw the Projection shows for this year.`

  return (
    <div>
      <TabDescription tab="cashflow" />
      <div className="sec kpis">
        <KPI label="Income this year" value={fmtK(rc.totalIncome)} color="accent" sub={rc.income.length > 0 ? 'before tax' : 'no income this year'} tip={tipIncome} />
        <KPI label="Costs this year" value={fmtK(rc.totalCosts)} sub={cf ? 'saving, spending, healthcare, home and tax' : 'spending, healthcare, home and tax'} tip={tipCosts} />
        <KPI label="Paid from the portfolio" value={fmtK(rc.netDraw)} sub={!cf ? 'everyone has retired' : rc.leftOver > 0 ? `${fmtK(rc.leftOver)} of income left over` : `${retiredName} has retired`} tip={tipDraw} />
        {cf && cf.householdGross > 0
          ? <KPI label="Retirement savings rate" value={<TraceValue id="savingsRate" inputs={I} displayed={cf.savingsRate}>{fmtSavingsRate(cf)}</TraceValue>} color="green" sub="contributions ÷ pay" tip={savingsRateTip(cf)} />
          : <KPI label="Retirement savings rate" value="—" sub={cf ? 'no pay this year' : 'Retired · no earned income'} />}
      </div>
      <ChartPicker view={chartView} onPick={setChartView} />
      {FLAGS.cashflowSankeyChart && chartView === 'sankey'
        ? <SankeyChart model={sankeyModel} title="Household cash-flow Sankey (this year)" tip={RETIRED_SANKEY_TIP} />
        : <WaterfallChart title="Household income waterfall (this year)" tip={cf ? PART_RETIRED_TIP : RETIRED_TIP} steps={steps} />}
      <div className="card sec">
        <CardTitle>This year</CardTitle>
        {rc.income.map(l => <StatRow key={l.id} label={l.label} value={fmt$(l.value)} color="green" />)}
        {rc.income.length !== 1 && <StatRow label="Total income" value={fmt$(rc.totalIncome)} />}
        <Divider />
        {rc.costs.map(l => <StatRow key={l.id} label={l.label} value={fmtLess$(l.value)} />)}
        <Divider />
        <StatRow label="Paid from the portfolio" value={fmt$(rc.netDraw)} color="accent" tip={tipDraw} />
        {rc.leftOver > 0 && <StatRow label={cf ? rc.leftOverLabel : 'Income left over, before tax'} value={fmt$(rc.leftOver)} color="green" />}
        {rc.oneTime > 0 && <StatRow label="One-time expenses this year, on top" value={fmt$(rc.oneTime)} color="amber" />}
        <div className="note" style={{ marginTop: 12 }}>
          Spending is your annual spending in retirement, or the spending phase you are in. Healthcare is the cost the year is planned on.
          {cf && ` Tax on pay uses the effective rate (${(cf.taxRate * 100).toFixed(1)}%).`}
          {rc.costs.some(l => l.id === 'invested') && ' Bonuses and RSUs are invested, as the Projection does.'}
          {' '}Tax on the withdrawals themselves comes on top and is taken from the accounts in the Projection.
          {rc.loansFromNextYear && ' Loan payments are not in this figure: the Projection starts them next year, from today\'s balances.'}
        </div>
      </div>
    </div>
  )
}

export function CashFlow(props: TabProps): React.JSX.Element {
  return p1HasRetired(props.inputs) || p2HasRetired(props.inputs) ? <RetiredCashFlowView inputs={props.inputs} /> : <WorkingCashFlow {...props} />
}

/** What the projection does with pay left over while everyone works: only bonuses and vests are saved. */
function leftOverFate(leftOver: number, investedPay: number): string {
  if (leftOver < 1) return ''
  if (investedPay < 1) return 'The projection treats what is left over as spent, not saved.'
  const invested = `The projection invests bonuses and vested RSUs after tax (${fmt$(investedPay)})`
  return leftOver - investedPay < 1 ? `${invested}.` : `${invested} and treats the other ${fmt$(leftOver - investedPay)} left over as spent, not saved.`
}

function WorkingCashFlow({ inputs: I }: TabProps): React.JSX.Element {
  const cf   = useMemo(() => calcCashFlow(I), [I])
  const p2on = I.p2Enabled !== 0
  const steps = useCallback(() => workingSteps(cf), [cf])
  const [chartView, setChartView] = useStickyState<'waterfall' | 'sankey'>('cashflow.chart', 'waterfall')
  const sankeyModel = useMemo(
    () => buildCashFlowSankey(cf, { p2on, p1Name: I.p1Name, p2Name: I.p2Name }),
    [cf, p2on, I.p1Name, I.p2Name],
  )

  const taxPct      = `${(cf.taxRate * 100).toFixed(1)}%`
  const hasLoans    = cf.loanPayments > 0
  const loanWord    = hasLoans ? ', loans' : ''
  const homeLabel   = cf.alreadyHaveHome ? 'Mortgage P&I + tax + ins/maint' : 'Rent / housing'
  const totalSurplus = cf.p1Net + cf.p2Net
  const netLabel = (n: number): string => `= ${leftOverLabel(n)}`
  const netColor = (n: number) => (n >= 0 ? 'green' : 'red')

  const tipGross       = p2on
    ? `${I.p1Name} ${fmt$(cf.p1Gross)} + ${I.p2Name} ${fmt$(cf.p2Gross)} = ${fmt$(cf.householdGross)}`
    : `${I.p1Name} ${fmt$(cf.p1Gross)}`
  const tipContribs    = p2on
    ? `Pre-tax contributions: ${fmt$(cf.p1PreTax + cf.p2PreTax)} + post-tax contributions: ${fmt$(cf.p1PostTax + cf.p2PostTax)} = ${fmt$(cf.totalContribs)}`
    : `Pre-tax contributions: ${fmt$(cf.p1PreTax)} + post-tax contributions: ${fmt$(cf.p1PostTax)} = ${fmt$(cf.totalContribs)}`
  const tipSavingsRate = savingsRateTip(cf)
  const fate = leftOverFate(totalSurplus, cf.investedPay)
  const tipSurplus     = (p2on
    ? `${I.p1Name} ${fmt$(cf.p1Net)} + ${I.p2Name} ${fmt$(cf.p2Net)} after tax, housing, lifestyle${loanWord} & Roth`
    : `${I.p1Name} ${fmt$(cf.p1Net)} after tax, housing, lifestyle${loanWord} & Roth`) + (fate && `. ${fate}`)

  const spendLabel = p2on ? '  − Lifestyle, excl. housing (½)' : '  − Lifestyle, excl. housing'

  const p1rows = [
    { label: 'Salary + bonus + RSU (gross)',               value: fmt$(cf.p1Gross) },
    { label: '  − Pre-tax contributions',                 value: fmtLess$(cf.p1PreTax) },
    { label: `  − Est. income tax (${taxPct} eff. rate)`, value: fmtLess$(cf.p1Taxes) },
    { label: `  − ${homeLabel}`,                          value: fmtLess$(cf.annualHousing) },
    { label: spendLabel,                                  value: fmtLess$(cf.spendHalf) },
    ...(cf.p1Loans > 0 ? [{ label: '  − Loan payments', value: fmtLess$(cf.p1Loans) }] : []),
    { label: '  − Post-tax contributions',                value: fmtLess$(cf.p1PostTax) },
    { label: netLabel(cf.p1Net),                          value: fmt$(cf.p1Net), color: netColor(cf.p1Net) },
  ]

  const p2rows = p2on ? [
    { label: 'Salary + bonus + RSU (gross)',               value: fmt$(cf.p2Gross) },
    { label: '  − Pre-tax contributions',                 value: fmtLess$(cf.p2PreTax) },
    { label: `  − Est. income tax (${taxPct} eff. rate)`, value: fmtLess$(cf.p2Taxes) },
    { label: '  − Lifestyle, excl. housing (½)',          value: fmtLess$(cf.spendHalf) },
    ...(cf.p2Loans > 0 ? [{ label: '  − Loan payments', value: fmtLess$(cf.p2Loans) }] : []),
    { label: '  − Post-tax contributions',                value: fmtLess$(cf.p2PostTax) },
    { label: netLabel(cf.p2Net),                          value: fmt$(cf.p2Net), color: netColor(cf.p2Net) },
  ] : null

  return (
    <div>
      <TabDescription tab="cashflow" />
      <div className="sec kpis">
        <KPI label={p2on ? 'Household gross income' : 'Gross income'} value={fmtK(cf.householdGross)} color="accent" sub="salary + bonuses + RSUs" tip={tipGross} />
        <KPI label="Total contributions"     value={fmtK(cf.totalContribs)}  color="green"  sub="pre-tax + post-tax" tip={tipContribs} />
        <KPI label="Retirement savings rate"            value={cf.householdGross > 0 ? <TraceValue id="savingsRate" inputs={I} displayed={cf.savingsRate}>{fmtSavingsRate(cf)}</TraceValue> : fmtSavingsRate(cf)}   color="green" sub="contributions ÷ gross" tip={tipSavingsRate} />
        <KPI label={leftOverLabel(totalSurplus)} value={fmtK(totalSurplus)}      color={totalSurplus >= 0 ? 'green' : 'red'} sub={`after tax, housing, spend${loanWord} & Roth`} tip={tipSurplus} />
      </div>
      {cf.savingsGap >= SAVINGS_GAP_MIN && (
        <div className="card sec" style={{ borderColor: 'var(--red)', background: 'var(--red-bg)' }}>
          <CardTitle style={{ color: 'var(--red)' }}>Gap in this year's pay</CardTitle>
          <p style={{ margin: '6px 0 0', fontSize: 13 }}>
            This year’s pay falls <strong>{fmt$(cf.savingsGap)}</strong> short of taxes, housing, spending{hasLoans && ', loan payments'} and planned contributions. The projection does not take the shortfall out of your savings, so the plan looks better than it is.
          </p>
        </div>
      )}
      <ChartPicker view={chartView} onPick={setChartView} />
      {FLAGS.cashflowSankeyChart && chartView === 'sankey'
        ? <SankeyChart model={sankeyModel} title={`Household cash-flow Sankey (annual)${sankeyModel.deficit > 0 ? ' — gap covered by the portfolio' : ''}`} tip={SANKEY_TIP} />
        : <WaterfallChart title="Household income waterfall (annual)" tip={WORKING_TIP} steps={steps} />}
      <div className={p2on ? 'g2 sec' : 'sec'}>
        <Waterfall title={`${I.p1Name} — annual cash flow`} rows={p1rows} />
        {p2rows && <Waterfall title={`${I.p2Name} — annual cash flow`} rows={p2rows} />}
      </div>
      <div className="card sec">
        <CardTitle>{p2on ? 'Household summary' : 'Summary'}</CardTitle>
        <StatRow label="Gross income"           value={fmt$(cf.householdGross)} tip={tipGross} />
        <StatRow label="Pre-tax deductions"     value={fmtLess$(cf.p1PreTax + cf.p2PreTax)}
          tip={p2on ? `${I.p1Name} ${fmt$(cf.p1PreTax)} + ${I.p2Name} ${fmt$(cf.p2PreTax)}` : undefined} />
        <StatRow label={`Estimated taxes (${taxPct})`} value={fmtLess$(cf.p1Taxes + cf.p2Taxes)}
          tip={p2on ? `${taxPct} eff. rate: ${I.p1Name} ${fmt$(cf.p1Taxes)} + ${I.p2Name} ${fmt$(cf.p2Taxes)}` : undefined} />
        <StatRow label="Annual housing cost"    value={fmtLess$(cf.annualHousing)} color="amber" />
        <StatRow label="Annual lifestyle"       value={fmtLess$(cf.lifestyleSpend)} color="amber"
          tip={`${fmt$(cf.currentAnnualSpend || 0)} current spend − ${fmt$(cf.annualHousing)} housing`} />
        {hasLoans && <StatRow label="Loan payments" value={fmtLess$(cf.loanPayments)} color="amber" tip={`A year of the payments in ${inputsPath('debts')} and ${inputsPath('vehicles')}.`} />}
        <StatRow label="Roth contributions"     value={fmtLess$(cf.p1PostTax + cf.p2PostTax)}
          tip={p2on ? `${I.p1Name} ${fmt$(cf.p1PostTax)} + ${I.p2Name} ${fmt$(cf.p2PostTax)}` : undefined} />
        <Divider />
        <StatRow label={leftOverLabel(totalSurplus)} value={fmt$(totalSurplus)} color={netColor(totalSurplus)} tip={tipSurplus} />
        <StatRow label="Total retirement contributions" value={fmt$(cf.totalContribs)} color="green" tip={tipContribs} />
        <StatRow label="Retirement savings rate"           value={cf.householdGross > 0 ? <TraceValue id="savingsRate" inputs={I} displayed={cf.savingsRate}>{fmtSavingsRate(cf)}</TraceValue> : fmtSavingsRate(cf)} color="green" tip={tipSavingsRate} />
        <div className="note" style={{ marginTop: 12 }}>
          Tax estimate uses the effective rate ({taxPct}) on gross income.
          Current spending ({fmt$(cf.currentAnnualSpend)}/yr) is your total household budget including housing.
          {p2on && ` Lifestyle${hasLoans ? ' and vehicle loans are' : ' is'} split equally between both people.`}
          {fate && ` ${fate}`}
        </div>
      </div>
    </div>
  )
}
