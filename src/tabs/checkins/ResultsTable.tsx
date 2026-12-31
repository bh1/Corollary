import React from 'react'
import type { CheckIn, CheckInResults } from '../../types/index'
import { resultsInYear } from '../../calc/checkIns'
import { MC_OK_THRESHOLD } from '../../constants/financial'
import { fmtApprox, fmtPts, fmtSuccess, successPercent } from '../../format/index'
import { CardTitle } from '../../components/CardTitle'
import { PLAN_SUCCESS_RATE } from '../../utils/terms'
import { fmtDate } from './fields'

interface Row { label: string; show: (r: CheckInResults) => string | null; change: (from: CheckInResults, to: CheckInResults) => string | null }

const ROWS: readonly Row[] = [
  {
    label: PLAN_SUCCESS_RATE,
    show: r => (r.successRate === undefined ? null : fmtSuccess(r.successRate)),
    change: (a, b) => {
      if (a.successRate === undefined || b.successRate === undefined) return null
      const points = successPercent(b.successRate) - successPercent(a.successRate)
      return points === 0 ? 'Same' : fmtPts(points / 100)
    },
  },
  {
    label: `Can retire at (${Math.round(MC_OK_THRESHOLD * 100)}% success)`,
    show: r => (r.earliestAge === undefined ? null : r.earliestAge === null ? 'No age' : String(r.earliestAge)),
    change: (a, b) => {
      if (a.earliestAge == null || b.earliestAge == null) return a.earliestAge === null && b.earliestAge === null ? 'Same' : null
      const years = Math.abs(b.earliestAge - a.earliestAge)
      return years === 0 ? 'Same' : `${years} year${years === 1 ? '' : 's'} ${b.earliestAge < a.earliestAge ? 'earlier' : 'later'}`
    },
  },
  {
    label: 'Portfolio at retirement',
    show: r => (r.portfolioAtRetirement === undefined ? null : fmtApprox(r.portfolioAtRetirement)),
    change: (a, b) => {
      if (a.portfolioAtRetirement === undefined || b.portfolioAtRetirement === undefined) return null
      if (fmtApprox(a.portfolioAtRetirement) === fmtApprox(b.portfolioAtRetirement)) return 'Same'
      const by = b.portfolioAtRetirement - a.portfolioAtRetirement
      return `${by > 0 ? '+' : ''}${fmtApprox(by)}`
    },
  },
]

const sameResults = (a: CheckInResults, b: CheckInResults): boolean => a.year === b.year && ROWS.every(r => r.show(a) === r.show(b))

/** Then and now: the plan's results after each of the last two check-ins that kept them, beside the plan as it stands. */
export function ResultsTable({ checkIns, now, year, inflation }: {
  checkIns: readonly CheckIn[]
  /** Null while they are being worked out. */
  now: CheckInResults | null
  /** The year the plan starts in: every column is in its dollars. */
  year: number
  inflation: number
}): React.JSX.Element | null {
  const kept = checkIns.filter((c): c is CheckIn & { results: CheckInResults } => c.results !== undefined).slice(-2)
  const latest = kept[kept.length - 1]
  // Until the plan is edited, "now" is the latest check-in over again.
  const then = latest && now && sameResults(latest.results, now) ? kept.slice(0, -1) : kept
  if (then.length === 0) return null
  const columns = then.map(c => ({ c, r: resultsInYear(c.results, year, inflation) }))
  const since = columns[columns.length - 1]!
  const rows = ROWS.filter(row => columns.some(({ r }) => row.show(r) !== null) || (now && row.show(now) !== null))
  const restated = then.some(c => c.results.year !== year && c.results.portfolioAtRetirement !== undefined)
  const otherVersion = then.some(c => c.results.appVersion !== __APP_VERSION__)
  return (
    <div className="ci-results">
      <CardTitle level={3}>Your plan, then and now</CardTitle>
      <table className="ci-table">
        <thead><tr><th aria-label="Result" />{columns.map(({ c }) => <th key={c.id}>{fmtDate(c.date)}</th>)}<th>Now</th><th>{`Since ${fmtDate(since.c.date)}`}</th></tr></thead>
        <tbody>
          {rows.map(row => (
            <tr key={row.label}>
              <th scope="row">{row.label}</th>
              {columns.map(({ c, r }) => <td key={c.id}>{row.show(r) ?? '—'}</td>)}
              <td>{now ? row.show(now) ?? '—' : 'Calculating…'}</td>
              <td>{(now && row.change(since.r, now)) ?? '—'}</td>
            </tr>
          ))}
        </tbody>
      </table>
      <div className="note">{`Each date shows your plan right after that check-in, counting any update it made to the plan. Always with Assumed returns.${restated ? ` Earlier portfolios are in ${year} dollars.` : ''}${otherVersion ? ' Some of these results came from an earlier version of Corollary, so part of a change may come from the app, not your plan.' : ''}`}</div>
    </div>
  )
}
