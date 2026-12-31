import React, { useMemo, useState } from 'react'
import { calcProjection, coastCrossing, p1HasRetired, p2HasRetired } from '../calc/engine'
import { fmt$, fmtApprox, fmtK, fmtPct, fmtWholePct, projectionToCSV } from '../format/index'
import { TraceValue } from '../trace/TraceValue'
import { KPI } from '../components/KPI'
import { CardTitle } from '../components/CardTitle'
import { personColumn } from './inputs/shared'
import { TabDescription } from '../components/TabDescription'
import { ChartCanvas, chartDefaults, makeGradient, getCC } from '../components/ChartCanvas'
import type { AnyChartConfig } from '../components/ChartCanvas'
import { activeTheme } from '../hooks/useTheme'
import type { TabProps, FireInputs, ProjectionRow } from '../types/index'
import { yearOf } from '../utils/calendar'
import { buildTimelineMilestones, buildLifeEventMilestones } from '../utils/timeline'
import { storage } from '../state/storage'
import { useInputsStore } from '../state/store'
import { dollarYear } from '../state/defaults'
import { ageReachingBeforeSS, atRate } from '../utils/targetText'
import { BEFORE_SS, FIRE_TARGET, PORTFOLIO_TODAY, reachedAt } from '../utils/terms'

interface MilestoneMark {
  /** Person 1's age, the chart's axis. */
  age: number
  label: string
  color: string
  /** The owner's own age, where the milestone belongs to one person. */
  ownAge: number
  year: number
}

export async function exportProjectionCSV(rows: ProjectionRow[], currentYear: number): Promise<void> {
  const filename = `corollary-projection-${currentYear}.csv`
  try {
    const csv = projectionToCSV(rows)
    // Excel on Windows reads a BOM-less CSV as the legacy code page, which garbles any non-ASCII text (a plan name with an accent).
    await storage.exportTextFile(csv === '' ? csv : `\uFEFF${csv}`, filename, { name: 'CSV', extensions: ['csv'] })
  } catch (err) {
    useInputsStore.getState().setStorageNotice(`Couldn’t export the projection CSV: ${err instanceof Error ? err.message : String(err)}`)
  }
}

function groupByFiveYears(rows: ProjectionRow[]): ProjectionRow[][] {
  const groups: ProjectionRow[][] = []
  for (let i = 0; i < rows.length; i += 5) {
    groups.push(rows.slice(i, i + 5))
  }
  return groups
}

/** Personal debts and vehicle loans together, as Life Events totals them. */
const owedIn = (r: ProjectionRow): number => (r.totalDebt || 0) + (r.totalVehicleDebt || 0)

/** Which partners retire in these rows. Someone already retired is left out: their retirement is not a year to come. */
function retiringIn(I: FireInputs, rows: ProjectionRow[]): { p1: boolean; p2: boolean } {
  return {
    p1: !p1HasRetired(I) && rows.some(r => r.p1age === I.p1RetireAge),
    p2: I.p2Enabled !== 0 && !p2HasRetired(I) && rows.some(r => r.p2age === I.p2RetireAge),
  }
}

function PhaseCell({ I, phase, retiring }: { I: FireInputs; phase: string; retiring: { p1: boolean; p2: boolean } }): React.JSX.Element {
  return (
    <td style={{ textAlign: 'left', fontFamily: 'var(--font)', color: 'var(--text3)', fontSize: 12, whiteSpace: 'normal', minWidth: 190 }}>
      {retiring.p1 && <span className="badge person-1" style={{ marginRight: 6 }}>{I.p1Name || 'Person 1'} retires</span>}
      {retiring.p2 && <span className="badge person-2" style={{ marginRight: 6 }}>{I.p2Name || 'Person 2'} retires</span>}
      {personColumn(phase, I)}
    </td>
  )
}

/** This year's money is shown exactly, later years to three figures. The CSV export keeps every digit. */
const moneyIn = (I: FireInputs, r: ProjectionRow): ((v: number) => string) => (r.year === yearOf(I) ? fmtK : fmtApprox)

const COLUMNS_KEY = 'corollary_projection_all_columns'

interface Column {
  id: string
  head: string
  /** Shown before "All columns" is pressed. */
  core?: true
  value: (r: ProjectionRow) => number
  /** Money unless the column says otherwise; zero shows as a dash. */
  text?: (r: ProjectionRow) => string
  color?: (r: ProjectionRow) => string
  /** Balances, targets and shares read as $0 or 0%, not as nothing there. */
  showZero?: true
  title?: (r: ProjectionRow) => string | undefined
}

const pretaxOf = (r: ProjectionRow, p: 'p1' | 'p2'): number =>
  r[`${p}k401`] + (r[`${p}457b`] || 0) + (r[`${p}TradIra`] || 0) + (r[`${p}Solo401k`] || 0) + (r[`${p}SepIra`] || 0) + (r[`${p}SimpleIra`] || 0)

const funded = (yes: string, no: string) => (r: ProjectionRow): string => (r.pctFunded >= 1 ? yes : no)

function projectionColumns(I: FireInputs): Column[] {
  const people: ('p1' | 'p2')[] = I.p2Enabled !== 0 ? ['p1', 'p2'] : ['p1']
  const named = (p: 'p1' | 'p2', what: string): string => personColumn(`${p.toUpperCase()} ${what}`, I)
  return [
    { id: 'pay', head: 'Pay', core: true, value: r => r.p1Salary + r.p2Salary },
    { id: 'ss', head: 'SS', core: true, value: r => r.p1ss + r.p2ss,
      title: r => (r.p1ssWithheld + r.p2ssWithheld > 0 ? `${fmt$(r.p1ssWithheld + r.p2ssWithheld)} withheld by the earnings test` : undefined) },
    { id: 'draw', head: 'Yearly draw', core: true, value: r => r.netDraw },
    { id: 'portfolio', head: 'Portfolio', core: true, showZero: true, value: r => r.combined, color: funded('var(--green)', 'var(--text)') },
    { id: 'funded', head: 'Funded, before SS', core: true, showZero: true, value: r => r.pctFunded, text: r => fmtWholePct(r.pctFunded), color: funded('var(--green)', 'var(--amber)') },
    { id: 'target', head: 'FIRE target, before SS', showZero: true, value: r => r.fireTarget },
    { id: 'need', head: 'Yearly need, before SS', value: r => r.grossNeed },
    ...(people.length > 1 ? people.map((p): Column => ({ id: `${p}-pay`, head: named(p, 'Salary'), value: r => r[`${p}Salary`] })) : []),
    ...people.flatMap((p): Column[] => [
      { id: `${p}-pretax`, head: named(p, 'Pre-tax'), showZero: true, value: r => pretaxOf(r, p) },
      { id: `${p}-roth`, head: named(p, 'Roth'), showZero: true, value: r => r[`${p}Roth`] },
      { id: `${p}-hsa`, head: named(p, 'HSA'), showZero: true, value: r => r[`${p}HSA`] },
      { id: `${p}-total`, head: named(p, 'Total'), showZero: true, value: r => r[`${p}Total`] },
    ]),
    { id: 'taxable', head: 'HH Taxable', showZero: true, value: r => r.p1Taxable + r.p2Taxable },
    { id: 'debt', head: 'Debt', value: owedIn, color: r => (owedIn(r) > 0 ? 'var(--amber)' : 'var(--text3)') },
    { id: 'debt-pmt', head: 'Debt payments', value: r => r.totalDebtPmt + r.totalVehiclePmt },
    { id: 'expense', head: 'Life expense', value: r => r.expThisYear, color: () => 'var(--red)' },
    { id: 'healthcare', head: 'Healthcare', value: r => r.totalHC },
    { id: 'yield', head: 'Dividends & interest', value: r => (r.qualifiedDividends ?? 0) + (r.ordinaryYield ?? 0) },
    { id: 'harvested', head: 'Gains harvested', value: r => r.gainHarvested ?? 0 },
  ]
}

function ValueCells({ I, r, columns }: { I: FireInputs; r: ProjectionRow; columns: Column[] }): React.JSX.Element {
  const money = moneyIn(I, r)
  return (
    <>
      {columns.map(c => (
        <td key={c.id} title={c.title?.(r)} style={{ color: c.color?.(r) }}>
          {c.value(r) || c.showZero ? (c.text ?? (x => money(c.value(x) || 0)))(r) : '—'}
        </td>
      ))}
    </>
  )
}

const agesIn = (I: FireInputs, first: ProjectionRow, last: ProjectionRow): string => {
  const span = (a: number, b: number): string => (a === b ? `${a}` : `${a}–${b}`)
  return `${span(first.p1age, last.p1age)}${I.p2Enabled !== 0 ? ` / ${span(first.p2age, last.p2age)}` : ''}`
}

function SummaryRow({ I, group, columns, expanded, onToggle }: {
  I: FireInputs
  group: ProjectionRow[]
  columns: Column[]
  expanded: boolean
  onToggle: () => void
}): React.JSX.Element {
  const first = group[0]
  const last  = group[group.length - 1]
  const retiring = retiringIn(I, group)
  return (
    <tr
      className={retiring.p1 ? 'hl-p1' : retiring.p2 ? 'hl-p2' : ''}
      style={{ cursor: 'pointer', userSelect: 'none' }}
      onClick={onToggle}
    >
      <td style={{ whiteSpace: 'nowrap' }}>
        <span style={{ marginRight: 6, fontSize: 12, color: 'var(--text3)', display: 'inline-block', width: 10 }}>
          {expanded ? '▼' : '▶'}
        </span>
        {first.year}{group.length > 1 ? `–${last.year}` : ''}
      </td>
      <td>{agesIn(I, first, last)}</td>
      <PhaseCell I={I} phase={last.phase} retiring={retiring} />
      <ValueCells I={I} r={last} columns={columns} />
    </tr>
  )
}

function DetailRow({ I, r, columns }: { I: FireInputs; r: ProjectionRow; columns: Column[] }): React.JSX.Element {
  const retiring = retiringIn(I, [r])
  return (
    <tr className={retiring.p1 ? 'hl-p1' : retiring.p2 ? 'hl-p2' : ''} style={{ opacity: 0.85 }}>
      <td style={{ paddingLeft: 24 }}>{r.year}</td>
      <td>{agesIn(I, r, r)}</td>
      <PhaseCell I={I} phase={r.phase} retiring={retiring} />
      <ValueCells I={I} r={r} columns={columns} />
    </tr>
  )
}

export function extractMilestones(proj: ProjectionRow[], I: TabProps['inputs']): MilestoneMark[] {
  const cc = getCC()
  const p2on = I.p2Enabled !== 0
  const now = proj[0]
  const last = proj[proj.length - 1]
  const mark = (age: number, label: string, color: string, ownAge = age): MilestoneMark =>
    ({ age, label, color, ownAge, year: now.year + (age - now.p1age) })
  const ms: MilestoneMark[] = []

  const debtFree = proj.find((r, i) => i > 0 && owedIn(proj[i - 1]) > 0 && owedIn(r) === 0)
  if (debtFree) ms.push(mark(debtFree.p1age, 'Debt Free', cc['milestone-reached']))

  const fundedRow = proj.find(r => r.pctFunded >= 1)
  if (fundedRow) ms.push(mark(fundedRow.p1age, `${FIRE_TARGET} ${BEFORE_SS} reached`, cc['milestone-reached']))

  const color: Record<string, string> = { done: cc['milestone-reached'], soon: cc['milestone-retire'], ss: cc['milestone-ss'], rmd: cc['milestone-rmd'] }
  const shared = [
    ...buildTimelineMilestones({
      p1Age: now.p1age, p1RetireAge: I.p1RetireAge,
      p2RetireAge: p2on ? I.p2RetireAge : undefined, p2Age: p2on ? I.p2Age : undefined,
      p1Name: I.p1Name, p2Name: I.p2Name, earliestFIRE: null,
      coastAge: I.p1RetireAge > 0 ? coastCrossing(I, proj)?.p1age : null,
    }).filter(m => m.type !== 'now' && m.sub !== 'Age 90' && m.age > 0),
    ...buildLifeEventMilestones(I),
  ]
  for (const m of shared) {
    if (m.age <= last.p1age) ms.push(mark(m.age, m.sub.replace(/ · age \d+$/, ''), color[m.type], m.ownAge))
  }

  return ms.sort((a, b) => a.age - b.age)
}

function buildSalaryConfig(proj: ProjectionRow[], p1Name: string, p2Name: string, p2on: boolean): AnyChartConfig {
  const d = chartDefaults()
  const cc = getCC()
  ;(d.scales!['x']!.ticks as Record<string, unknown>).callback = (val: unknown) => proj[val as number]?.p1age
  d.scales!['x']!.ticks!.maxTicksLimit = 10
  ;(d.plugins!.tooltip as Record<string, unknown>).callbacks = {
    title: (items: { dataIndex: number }[]) => {
      const r = proj[items[0].dataIndex]
      return `Age ${r?.p1age}  ·  ${r?.year}`
    },
    label: (c: { dataset: { label: string }; raw: number | null }) =>
      c.raw != null ? ` ${c.dataset.label}: ${fmtK(c.raw)}` : ` ${c.dataset.label}: —`,
  }

  const p1Data = proj.map(r => (r.p1Salary > 0 ? r.p1Salary : null))
  const p2Data = proj.map(r => (r.p2Salary > 0 ? r.p2Salary : null))

  return {
    type: 'line',
    data: {
      labels: proj.map((_, i) => i),
      datasets: [
        {
          label: p1Name,
          data: p1Data,
          borderColor: cc['person-1'],
          backgroundColor: 'transparent',
          borderWidth: 2,
          pointRadius: 0,
          tension: 0.2,
          spanGaps: false,
        },
        ...(p2on ? [{
          label: p2Name,
          data: p2Data,
          borderColor: cc['person-2'],
          backgroundColor: 'transparent',
          borderWidth: 2,
          pointRadius: 0,
          tension: 0.2,
          spanGaps: false,
        }] : []),
      ],
    },
    options: d,
  }
}

function buildTimelineConfig(I: FireInputs, proj: ProjectionRow[], milestones: MilestoneMark[], canvas: HTMLCanvasElement) {
  const portfolioData = proj.map(r => r.combined)

  const milestonePlugin = {
    id: 'milestoneLines',
    afterDraw(chart: { ctx: CanvasRenderingContext2D; scales: { x: { top: number; bottom: number; getPixelForValue: (v: number) => number }; y: { top: number; bottom: number; getPixelForValue: (v: number) => number } } }) {
      const { ctx, scales: { x, y } } = chart
      let lastLabelPx = -Infinity
      milestones.forEach(m => {
        const idx = proj.findIndex(r => r.p1age === m.age)
        if (idx < 0) return
        const px = x.getPixelForValue(idx)

        ctx.save()
        ctx.strokeStyle = m.color
        ctx.globalAlpha = 0.5
        ctx.lineWidth = 1.5
        ctx.setLineDash([4, 3])
        ctx.beginPath()
        ctx.moveTo(px, y.top)
        ctx.lineTo(px, y.bottom)
        ctx.stroke()

        ctx.globalAlpha = 1
        ctx.setLineDash([])
        ctx.fillStyle = m.color
        ctx.beginPath()
        ctx.arc(px, y.getPixelForValue(portfolioData[idx]), 4, 0, Math.PI * 2)
        ctx.fill()

        if (px - lastLabelPx >= 18) {
          ctx.fillStyle = m.color
          ctx.globalAlpha = 0.85
          ctx.font = `11px ${getComputedStyle(document.documentElement).getPropertyValue('--mono').trim() || 'monospace'}`
          ctx.translate(px + 3, y.top + 6)
          ctx.rotate(Math.PI / 2)
          ctx.fillText(m.label, 0, 0)
          ctx.setTransform(1, 0, 0, 1, 0, 0)
          lastLabelPx = px
        }
        ctx.restore()
      })
    },
  }

  const d = chartDefaults()
  d.scales!['x']!.ticks!.maxTicksLimit = 10
  ;(d.scales!['x']!.ticks as Record<string, unknown>).callback = (val: unknown) => proj[val as number]?.p1age
  ;(d.plugins!.tooltip as Record<string, unknown>).callbacks = {
    title: (items: { dataIndex: number }[]) => {
      const r = proj[items[0].dataIndex]
      return `Age ${r?.p1age}  ·  ${r?.year}  ·  ${personColumn(r?.phase || '', I)}`
    },
    label: (c: { dataset: { label: string }; raw: number }) => ` ${c.dataset.label}: ${fmtK(c.raw)}`,
    afterBody: (items: { dataIndex: number }[]) => {
      const r = proj[items[0].dataIndex]
      if (!r) return []
      const gap = (r.fireTarget || 0) - r.combined
      return [
        ` Funded before Social Security: ${fmtPct(r.pctFunded)}`,
        gap > 0 ? ` Still needed: ${fmtK(gap)}` : ` Above target: ${fmtK(-gap)}`,
      ]
    },
  }

  const cc = getCC()
  const fill = makeGradient(canvas, cc.accent)

  return {
    type: 'line',
    data: {
      labels: proj.map((_, i) => i),
      datasets: [
        {
          label: 'Portfolio',
          data: portfolioData,
          borderColor: cc.accent,
          backgroundColor: fill,
          fill: true,
          borderWidth: 2,
          pointRadius: 0,
          tension: 0.2,
        },
        {
          label: `${FIRE_TARGET}, ${BEFORE_SS}`,
          data: proj.map(r => r.fireTarget),
          borderColor: cc.amber,
          borderDash: [6, 4],
          borderWidth: 1.5,
          pointRadius: 0,
          fill: false,
        },
      ],
    },
    options: d,
    plugins: [milestonePlugin],
  }
}

function MilestoneStrip({ milestones }: { milestones: MilestoneMark[] }): React.JSX.Element | null {
  if (!milestones.length) return null
  return (
    <div style={{ display: 'flex', flexWrap: 'wrap', gap: '6px 20px', marginTop: 12, paddingTop: 10, borderTop: '1px solid var(--border)' }}>
      {milestones.map((m, i) => (
        <div key={i} style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
          <span style={{ width: 8, height: 8, borderRadius: '50%', background: m.color, display: 'inline-block', flexShrink: 0 }} />
          <span style={{ fontSize: 12, color: m.color, fontFamily: 'var(--mono)' }}>{m.label}</span>
          <span style={{ fontSize: 12, color: 'var(--text3)', fontFamily: 'var(--mono)' }}>age {m.ownAge} · {m.year}</span>
        </div>
      ))}
    </div>
  )
}

export function Projection({ inputs: I }: TabProps): React.JSX.Element {
  const p2on       = I.p2Enabled !== 0
  const proj       = useMemo(() => calcProjection(I), [I])
  const now        = proj[0]
  const groups     = useMemo(() => groupByFiveYears(proj), [proj])
  const theme = activeTheme()
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const milestones = useMemo(() => extractMilestones(proj, I), [proj, I, theme])

  const [expanded, setExpanded] = useState<Set<number>>(new Set())
  const [allColumns, setAllColumns] = useState(() => localStorage.getItem(COLUMNS_KEY) === '1')
  const inUse   = useMemo(() => projectionColumns(I).filter(c => c.core || proj.some(r => c.value(r))), [I, proj])
  const columns = allColumns ? inUse : inUse.filter(c => c.core)

  function toggleColumns() {
    localStorage.setItem(COLUMNS_KEY, allColumns ? '0' : '1')
    setAllColumns(!allColumns)
  }

  function toggle(idx: number) {
    setExpanded(prev => {
      const next = new Set(prev)
      if (next.has(idx)) next.delete(idx)
      else next.add(idx)
      return next
    })
  }

  const p1Row = proj.find(r => retiringIn(I, [r]).p1)
  const p2Row = proj.find(r => retiringIn(I, [r]).p2)
  const p1Name = I.p1Name || 'Person 1'
  const p2Name = I.p2Name || 'Person 2'
  const rowKey = p1Row && p1Row === p2Row
    ? `Blue row = ${p1Name} and ${p2Name} retire · `
    : `${p1Row ? `Blue row = ${p1Name} retires · ` : ''}${p2Row ? `Green row = ${p2Name} retires · ` : ''}`

  function expandAll()   { setExpanded(new Set(groups.map((_, i) => i))) }
  function collapseAll() { setExpanded(new Set()) }

  return (
    <div>
      <TabDescription tab="projection" />
      <div className="sec kpis">
        <KPI label={PORTFOLIO_TODAY} value={<TraceValue id="portfolioNow" inputs={I} displayed={now.combined}>{fmtK(now.combined)}</TraceValue>} color="accent" sub={<><TraceValue id="fundedNow" inputs={I} displayed={now.pctFunded}>{fmtWholePct(now.pctFunded)}</TraceValue> funded {BEFORE_SS}, {atRate(I)}</>} />
        <KPI label={`${FIRE_TARGET} today, ${BEFORE_SS}`} value={<TraceValue id="fireTarget" inputs={I} displayed={now.fireTarget}>{fmtApprox(now.fireTarget)}</TraceValue>} sub={`${reachedAt(ageReachingBeforeSS(proj), I.p1Age, p1HasRetired(I))}, ${atRate(I)}`} />
        <KPI label={p2on ? `${I.p1Name} retirement year` : 'Retirement year'} value={I.p1RetireAge > 0 ? yearOf(I) + (I.p1RetireAge - I.p1Age) : '—'} sub={`age ${I.p1RetireAge}`} />
        {p2on && <KPI label={`${I.p2Name} retirement year`} value={I.p2RetireAge > 0 ? yearOf(I) + (I.p2RetireAge - I.p2Age) : '—'} sub={`age ${I.p2RetireAge}`} />}
      </div>
      <div className="card sec">
        <CardTitle tip="Your combined portfolio (solid line) against each year's FIRE target before Social Security (dashed line), in today's dollars. Vertical lines mark milestones: debt free, CoastFIRE, the first year the portfolio reaches that target, each partner's retirement, Social Security start and RMD start. The list under the chart gives each one's age and year, including those already behind you. Hover the chart for year-by-year values.">Your portfolio and FIRE target before Social Security, with key milestones</CardTitle>
        <ChartCanvas
          buildConfig={canvas => buildTimelineConfig(I, proj, milestones, canvas)}
          deps={[proj]}
          height={260}
          ariaLabel="Portfolio value vs FIRE target before Social Security over time with key life milestones"
        />
        <MilestoneStrip milestones={milestones} />
      </div>
      {proj.some(r => r.p1Salary > 0 || (p2on && r.p2Salary > 0)) && (
        <div className="card sec">
          <CardTitle tip="Each partner's modeled salary by year. A line stops at retirement and breaks during a career break, so gaps mean no salary that year.">Salary Trajectory · income phase with career break gaps</CardTitle>
          <ChartCanvas
            buildConfig={() => buildSalaryConfig(proj, I.p1Name || 'P1', I.p2Name || 'P2', p2on)}
            deps={[proj, I.p1Name, I.p2Name, p2on]}
            height={200}
            ariaLabel={p2on ? 'Salary trajectory for both partners including career break gaps' : 'Salary trajectory including career break gaps'}
          />
        </div>
      )}
      <div className="card sec">
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 8 }}>
          <CardTitle>Year-by-year · constant {dollarYear(I)} dollars · 5-year groups</CardTitle>
          <div style={{ display: 'flex', gap: 8 }}>
            <button onClick={toggleColumns} className="btn sm">
              {allColumns ? 'Main columns' : `All columns (${inUse.length + 3})`}
            </button>
            <button
              onClick={() => exportProjectionCSV(proj, I.currentYear)}
              className="btn sm"
            >
              Export CSV
            </button>
            <button
              onClick={expandAll}
              className="btn sm"
            >
              Expand all
            </button>
            <button
              onClick={collapseAll}
              className="btn sm"
            >
              Collapse all
            </button>
          </div>
        </div>
        <div tabIndex={0} role="region" aria-label="Year-by-year projection table" className="tw" style={{ maxHeight: '60vh', overflowY: 'auto' }}>
          <table className="sticky-first wrap-head">
            <thead>
              <tr>
                <th>Year</th><th>{p2on ? 'Ages' : 'Age'}</th><th style={{ textAlign: 'left' }}>Phase</th>
                {columns.map(c => <th key={c.id}>{c.head}</th>)}
              </tr>
            </thead>
            <tbody>
              {groups.map((group, idx) => (
                <React.Fragment key={idx}>
                  <SummaryRow
                    I={I}
                    group={group}
                    columns={columns}
                    expanded={expanded.has(idx)}
                    onToggle={() => toggle(idx)}
                  />
                  {expanded.has(idx) && group.map(r => (
                    <DetailRow key={r.year} I={I} r={r} columns={columns} />
                  ))}
                </React.Fragment>
              ))}
            </tbody>
          </table>
        </div>
      </div>
      <div className="note sec">{rowKey}All in constant {dollarYear(I)} purchasing power · Click a row to expand individual years · The FIRE target here is that year's spend and healthcare ÷ your withdrawal rate, before Social Security, as on the Dashboard</div>
    </div>
  )
}
