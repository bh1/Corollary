import React, { useEffect, useMemo } from 'react'
import { useMonteCarloWorker } from '../hooks/useMonteCarloWorker'
import { useInputsStore } from '../state/store'
import { MC_DEFAULT_ITERATIONS } from '../constants/financial'
import type { EarliestFireResult, FireInputs } from '../types/index'
import { buildPlanReport, reportFileTitle, type ReportStat, type ReportInputSection } from './buildPlanReport'
import { TrajectoryChart, BandsChart } from './ReportCharts'
import { Dialog } from '../components/Dialog'

interface PlanReportProps {
  inputs: FireInputs
  earliestFire: EarliestFireResult | null
  earliestSettled: boolean
  planName?: string | null
  onClose: () => void
}

function Footer({ title, household, generated, className = 'report-footer' }: { title: string; household: string; generated: string; className?: string }): React.JSX.Element {
  return (
    <footer className={className}>
      <span>{title} · {household}</span>
      <span>Estimates only — not financial or tax advice</span>
      <span>Generated {generated} · Corollary</span>
    </footer>
  )
}

function Stats({ rows }: { rows: ReportStat[] }): React.JSX.Element {
  return (
    <table className="report-stats">
      <tbody>
        {rows.map(r => (
          <tr key={r.label}>
            <th scope="row">{r.label}{r.sub && <span className="report-stat-sub"> · {r.sub}</span>}</th>
            <td className={r.tone ? `tone-${r.tone}` : undefined}>{r.value}</td>
          </tr>
        ))}
      </tbody>
    </table>
  )
}

function CompactSection({ s }: { s: ReportInputSection }): React.JSX.Element {
  return (
    <>
      <h3>{s.label}{s.advanced ? ' (Advanced)' : ''}</h3>
      <dl className="report-compact">
        {s.rows.map(r => (
          <div key={r.label}><dt>{r.label}</dt><dd>{r.values[0]}</dd></div>
        ))}
      </dl>
    </>
  )
}

function InputSection({ s }: { s: ReportInputSection }): React.JSX.Element {
  const wide = s.columns.length > 1
  return (
    <table className="report-inputs-table">
      <thead>
        <tr>
          <th scope="col">{s.label}{s.advanced ? ' (Advanced)' : ''}</th>
          {s.rows.some(r => r.perColumn) && s.columns.map(c => <th key={c} scope="col" className="num">{c}</th>)}
          {!s.rows.some(r => r.perColumn) && wide && <th scope="col" />}
        </tr>
      </thead>
      <tbody>
        {s.rows.map(r => (
          <tr key={r.label}>
            <th scope="row">{r.label}</th>
            {r.perColumn
              ? r.values.map((v, i) => <td key={i} className="num">{v}</td>)
              : <td className="num" colSpan={wide && s.rows.some(x => x.perColumn) ? s.columns.length : 1}>{r.values[0]}</td>}
          </tr>
        ))}
      </tbody>
    </table>
  )
}

export function PlanReport({ inputs, earliestFire, earliestSettled, planName, onClose }: PlanReportProps): React.JSX.Element {
  const { result: mc, loading: mcLoading } = useMonteCarloWorker(inputs, MC_DEFAULT_ITERATIONS)
  const ssDismissed = useInputsStore(s => s.ssDismissed)
  const ready = !mcLoading && earliestSettled

  const report = useMemo(
    () => buildPlanReport(inputs, { mc, mcPending: mcLoading, earliestFire, ssDismissed, planName }),
    [inputs, mc, mcLoading, earliestFire, ssDismissed, planName],
  )

  const fileTitle = reportFileTitle(report)
  useEffect(() => {
    const previous = document.title
    document.title = fileTitle
    return () => { document.title = previous }
  }, [fileTitle])

  const mainSections = report.inputSections.filter(s => !s.compact)
  const compactSections = report.inputSections.filter(s => s.compact)

  const footer = <Footer title={report.title} household={report.household} generated={report.generated} />

  return (
    <Dialog
      title="Plan summary"
      sub={ready ? 'US Letter. In the print dialog choose “Save as PDF” to get a file.' : 'Running the simulated markets…'}
      frame="page"
      onClose={onClose}
      extra={
        <button type="button" className="btn primary" disabled={!ready} onClick={() => window.print()}>
          {ready ? 'Print / Save as PDF' : 'Preparing…'}
        </button>
      }
    >
      <div className="report-scroll" tabIndex={0} role="region" aria-label="Report preview">
        <article className="plan-report">
          <Footer className="report-footer report-print-footer" title={report.title} household={report.household} generated={report.generated} />
          <section className="report-page">
            <header className="report-header">
              <div className="report-kicker">Retirement plan summary</div>
              <h1>{report.title === 'Retirement plan summary' ? report.household : report.title}</h1>
              <div className="report-meta">{report.household} · {report.generated} · constant {report.currentYear} dollars</div>
            </header>

            <div className="report-kpis">
              {report.headline.map(k => (
                <div key={k.label} className="report-kpi">
                  <div className="report-kpi-label">{k.label}</div>
                  <div className={`report-kpi-value${k.tone ? ` tone-${k.tone}` : ''}`}>{k.value}</div>
                  {k.sub && <div className="report-kpi-sub">{k.sub}</div>}
                </div>
              ))}
            </div>

            <dl className="report-assumptions">
              {report.assumptions.map(a => (
                <div key={a.label}><dt>{a.label}</dt><dd>{a.value}</dd></div>
              ))}
            </dl>

            <h2>Needs attention</h2>
            {report.alerts.length === 0
              ? <p className="report-note">No outstanding warnings.</p>
              : <ul className="report-alerts">{report.alerts.map((a, i) => <li key={i}>{a}</li>)}</ul>}

            <h2>Portfolio and FIRE target before Social Security</h2>
            <TrajectoryChart data={report.trajectory} />
            {footer}
          </section>

          <section className="report-page">
            <h2>Targets and funding</h2>
            <Stats rows={report.targets} />
            <h2>Retirement income</h2>
            <Stats rows={report.income} />
            <h2>Range across simulated markets</h2>
            {report.bands ? <BandsChart data={report.bands} /> : <p className="report-note">The simulation result is not available.</p>}
            {report.mcNote && <p className="report-note">{report.mcNote}</p>}
            {footer}
          </section>

          <section className="report-page">
            {report.phases.length > 0 && (
              <>
                <h2>Spending and income by phase</h2>
                <table className="report-phases">
                  <thead>
                    <tr>
                      <th>Phase</th><th>Age</th>
                      <th className="num">Spend + healthcare</th><th className="num">SS + pensions</th><th className="num">Yearly draw</th>
                    </tr>
                  </thead>
                  <tbody>
                    {report.phases.map(p => (
                      <tr key={`${p.phase}-${p.ages}`}>
                        <td>{p.phase}</td><td>{p.ages}</td>
                        <td className="num">{p.need}</td><td className="num">{p.income}</td><td className="num">{p.netDraw}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
                <p className="report-note">Yearly averages over each phase, in constant {report.currentYear} dollars. Ages are the first person's.</p>
              </>
            )}
            <h2>Year-by-year projection</h2>
            <table className="report-projection">
              <thead>
                <tr>
                  <th>Year</th><th>Age</th><th>Phase</th>
                  <th className="num">Portfolio</th><th className="num">FIRE target, before Social Security</th><th className="num">Funded, before Social Security</th>
                  <th className="num">Yearly draw</th><th className="num">SS + pensions</th>
                </tr>
              </thead>
              <tbody>
                {report.projection.map(r => (
                  <tr key={r.year}>
                    <td>{r.year}</td><td>{r.age}</td><td>{r.phase}</td>
                    <td className="num">{r.portfolio}</td><td className="num">{r.target}</td><td className="num">{r.funded}</td>
                    <td className="num">{r.netDraw}</td><td className="num">{r.income}</td>
                  </tr>
                ))}
              </tbody>
            </table>
            {footer}
          </section>

          <section className="report-page report-appendix">
            <h2>Assumptions and inputs</h2>
            <div className="report-inputs">
              {mainSections.map((s, i) => (
                <React.Fragment key={s.id}>
                  {(i === 0 || mainSections[i - 1].group !== s.group) && <h3>{s.group}</h3>}
                  <InputSection s={s} />
                </React.Fragment>
              ))}
            </div>
            {compactSections.map(s => <CompactSection key={s.id} s={s} />)}
            {footer}
          </section>
        </article>
      </div>
    </Dialog>
  )
}
