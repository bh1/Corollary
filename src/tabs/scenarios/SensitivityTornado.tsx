import React from 'react'
import { useStickyState } from '../../hooks/useStickyState'
import type { FireInputs, OnNav, SensitivityMetric, SensitivityResult } from '../../types/index'
import { SENSITIVITY_DRIVER_LABELS, p1HasRetired } from '../../calc/engine'
import { useSensitivityWorker } from '../../hooks/useSensitivityWorker'
import { useReturnModel } from '../../state/returnModel'
import type { SwingRequest } from '../../trace/TraceContext'
import { buildScale, driverNote, histCellText, histNoticeable, historicalHeadline, isNotUsed, mergeRows, noEffectNames, position, tornadoModels, valueOf, type Scale, type TornadoLane, type TornadoMode, type TornadoRowSet } from './tornadoModel'
import { fmtApprox, fmtK, fmtSuccess } from '../../format/index'
import { isTabEnabled } from '../../tabsManifest'
import { MC_OK_THRESHOLD } from '../../constants/financial'
import { PLAN_SUCCESS_RATE } from '../../utils/terms'
import { TraceValue } from '../../trace/TraceValue'
import { inputsPath, inputsTargetFor, keyHome } from '../inputs/sections'
import { CardTitle } from '../../components/CardTitle'

const METRICS: readonly { id: SensitivityMetric; label: string }[] = [
  { id: 'successRate', label: PLAN_SUCCESS_RATE },
  { id: 'earliestAge', label: `Can retire at (${Math.round(MC_OK_THRESHOLD * 100)}% success)` },
  { id: 'portfolio', label: 'Portfolio at retirement' },
]

const LEGEND: Record<SensitivityMetric, { worse: string; better: string }> = {
  successRate: { worse: 'lower success', better: 'higher success' },
  earliestAge: { worse: 'a later age', better: 'an earlier age' },
  portfolio: { worse: 'a smaller portfolio', better: 'a larger portfolio' },
}

// The Inputs field that owns each driver, so its row name can open the section to change it.
const DRIVER_KEY: Record<string, keyof FireInputs> = {
  inflation: 'inflation', return: 'returnAccum', retireAge: 'p1RetireAge', volatility: 'returnStdDev',
  lifeExp: 'p1LifeExp', healthcare: 'healthcareInflationExcess', spend: 'annualSpend',
  ssAge: 'p1SSAge', salary: 'p1Salary',
}

function format(v: number | null, metric: SensitivityMetric, result: SensitivityResult): string {
  switch (metric) {
    case 'successRate': return fmtSuccess(v ?? 0)
    case 'portfolio': return fmtApprox(v ?? 0)
    case 'earliestAge': return v === null || v > result.horizonAge ? `none by ${result.horizonAge}` : `Age ${v}`
  }
}

const tickLabel = (v: number, metric: SensitivityMetric): string =>
  metric === 'successRate' ? `${+(v * 100).toFixed(1)}%` : metric === 'portfolio' ? fmtK(v) : String(v)

const better = (v: number, base: number, metric: SensitivityMetric): boolean =>
  metric === 'earliestAge' ? v < base : v > base

const MC_MODE = { assumed: 'normal', historical: 'historicalBlock' } as const

/** The chart's own results for this input, one per return model, for its trace to show. */
const swingFor = (set: TornadoRowSet): SwingRequest => ({
  driverId: set.id, label: set.label, metric: set.lanes[0].result.metric,
  results: Object.fromEntries(set.lanes.map(l => [MC_MODE[l.mode], l.result])),
})

interface RowName { id: string; label: string; sub?: string[] }

function Name({ row, onNav }: { row: RowName; onNav: OnNav }): React.JSX.Element {
  const key = DRIVER_KEY[row.id]
  const home = key ? keyHome(key) : undefined
  const target = key ? inputsTargetFor(key) : undefined
  return (
    <div className="tn-name">
      {home && target && isTabEnabled('inputs') ? (
        <button type="button" className="tn-link n" title={`Open ${inputsPath(home.sectionId)}`} onClick={() => onNav('inputs', target, key)}>{row.label}</button>
      ) : (
        <div className="n">{row.label}</div>
      )}
      {row.sub?.map((line, i) => <div key={i} className="s">{line}</div>)}
    </div>
  )
}

function HistCell({ set, lane, order }: { set: TornadoRowSet; lane: TornadoLane; order: ('down' | 'up')[] }): React.JSX.Element {
  const text = isNotUsed(set.id, lane.mode) ? 'not used' : histCellText(lane, order)
  const note = driverNote(set.id, lane.mode)
  return (
    <div className={`tn-hist-cell${histNoticeable(lane) ? ' big' : ''}`} aria-label={`${set.label} on historical returns: ${text}${note ? `, ${note}` : ''}`} title={note ?? undefined}>
      <span>{text}</span>
      {note && !isNotUsed(set.id, lane.mode) && <span className="tn-hist-note">{note}</span>}
    </div>
  )
}

function Row({ set, scale, mode, hist, onNav, inputs }: {
  inputs: FireInputs
  set: TornadoRowSet
  scale: Scale
  mode: TornadoMode
  hist?: TornadoLane
  onNav: OnNav
}): React.JSX.Element | null {
  const lane = set.lanes[0] as TornadoLane
  const row = lane.row
  if (!row) {
    return hist ? (
      <div className="tn-row">
        <Name row={{ id: set.id, label: set.label }} onNav={onNav} />
        <div className="tn-track"><div className="tn-empty">No effect on assumed returns</div></div>
        <HistCell set={set} lane={hist} order={['down', 'up']} />
      </div>
    ) : null
  }
  const { result } = lane
  const { metric } = result
  const base = valueOf(result.baseline, metric, result)
  const baseP = position(base, scale)
  const sides = [
    { v: valueOf(row.down, metric, result), raw: row.down, caption: row.downLabel, side: 'down' as const },
    { v: valueOf(row.up, metric, result), raw: row.up, caption: row.upLabel, side: 'up' as const },
  ].map(s => ({ ...s, p: position(s.v, scale) }))
  // Captions follow the bars, so the left caption names the left bar.
  const ordered = [...sides].sort((a, b) => a.p - b.p)
  const aria = `${row.label}: ${sides.map(s => `${s.caption} gives ${format(s.raw, metric, result)}`).join('; ')}`
  const note = driverNote(set.id, mode)

  return (
    <div className="tn-row">
      <Name row={{ id: row.id, label: row.label, sub: [`${ordered[0].caption} ↔ ${ordered[1].caption}`, ...(note ? [note] : [])] }} onNav={onNav} />
      <div className="tn-track" role="group" aria-label={aria}>
        {scale.ticks.map(t => <div key={t} className="tn-grid-line" style={{ left: `${position(t, scale)}%` }} />)}
        <div className="tn-base-line" style={{ left: `${baseP}%` }} />
        {ordered.map((s, i) => {
          const isLeft = i === 0
          const width = Math.abs(s.p - baseP)
          return (
            <React.Fragment key={i}>
              {width > 0 && (
                <div
                  className={`tn-bar ${better(s.v, base, metric) ? 'good' : 'bad'} ${s.p < baseP ? 'l' : 'r'}`}
                  style={{ left: `${Math.min(s.p, baseP)}%`, width: `${width}%` }}
                />
              )}
              <div
                className="tn-val"
                style={isLeft ? { right: `${100 - s.p}%`, paddingRight: 6 } : { left: `${s.p}%`, paddingLeft: 6 }}
              >
                <TraceValue id="swing" inputs={inputs} displayed={row.swing} extras={{ swing: swingFor(set) }}>{format(s.raw, metric, result)}</TraceValue>
              </div>
            </React.Fragment>
          )
        })}
      </div>
      {hist ? <HistCell set={set} lane={hist} order={ordered.map(o => o.side)} /> : <div className="tn-pad" />}
    </div>
  )
}

export function SensitivityTornado({ inputs, onNav }: {
  inputs: FireInputs
  onNav: OnNav
}): React.JSX.Element {
  const [picked, setMetric] = useStickyState<SensitivityMetric>('tornado.metric', 'successRate')
  // Once P1 has retired there is no earliest age to measure (nothing models going back to work), and the
  // portfolio at retirement is today's balance, which no assumption moves.
  const retired = p1HasRetired(inputs)
  const metric: SensitivityMetric = retired && picked !== 'successRate' ? 'successRate' : picked
  const metrics = retired ? METRICS.filter(m => m.id === 'successRate') : METRICS
  const [model] = useReturnModel()
  const models = tornadoModels(model)
  const both = models.length > 1
  const first = useSensitivityWorker(inputs, metric, true, models[0] === 'historical' ? 'historicalBlock' : 'normal')
  // A second call with the same arguments shares the first run, so a single model costs nothing extra.
  const second = useSensitivityWorker(inputs, metric, true, models[both ? 1 : 0] === 'historical' ? 'historicalBlock' : 'normal')
  const loading = first.loading || (both && second.loading)
  const error = first.error ?? (both ? second.error : null)
  const runs = [{ mode: models[0], result: first.result }, ...(both ? [{ mode: models[1], result: second.result }] : [])]
  const ready = runs.every(r => r.result !== null)
  const results = ready ? runs.map(r => ({ mode: r.mode, result: r.result as SensitivityResult })) : null
  const result = results ? results[0].result : null
  const sets = results ? mergeRows(results) : []
  const scale = results && sets.length > 0 ? buildScale([results[0].result]) : null
  const legend = LEGEND[metric]
  const primary = models[0]
  const names = result ? noEffectNames(result.noEffect, primary) : null
  const histResult = results ? results.find(r => r.mode === 'historical')?.result : undefined
  const headline = histResult && !loading ? historicalHeadline(histResult) : null

  return (
    <div className={`card sec${primary === 'historical' && !both ? ' tn-hist' : ''}`}>
      <CardTitle>What moves your plan most</CardTitle>
      <div className="tn-head">
        <div className="tn-pills">
          <span className="lbl">Measure:</span>
          {metrics.map(m => (
            <button
              key={m.id}
              type="button"
              className={`btn pill${metric === m.id ? ' active' : ''}`}
              style={{ fontSize: 12, padding: '3px 12px' }}
              aria-pressed={metric === m.id}
              onClick={() => setMetric(m.id)}
            >
              {m.label}
            </button>
          ))}
        </div>
        <div className="tn-base">
          {loading ? 'Running simulations…' : results ? (
            both ? (
              <>Baseline <b>{format(results[0].result.baseline, metric, results[0].result)}</b></>
            ) : (
              <>Baseline <b>{format(results[0].result.baseline, metric, results[0].result)}</b>{primary === 'historical' ? ' on historical returns' : ''}</>
            )
          ) : null}
        </div>
      </div>

      {headline && <p className="tn-headline">{headline}</p>}

      {error ? (
        <div role="alert" className="tn-foot" style={{ color: 'var(--red)' }}>
          The analysis could not run ({error}). The rest of this tab is unaffected; try switching the measure or restarting the app.
        </div>
      ) : loading || !results || !result ? (
        <div className="tn-grid" aria-busy="true" aria-label="Running the sensitivity analysis">
          {SENSITIVITY_DRIVER_LABELS.map(({ id, label }, i) => (
            <div key={id} className="tn-row">
              <Name row={{ id, label }} onNav={onNav} />
              <div className="tn-track"><div className="tn-skel" style={{ left: `${50 - (60 - i * 5) / 2}%`, width: `${60 - i * 5}%` }} /></div>
              <div className="tn-pad" />
            </div>
          ))}
        </div>
      ) : scale ? (
        <>
          <div className={`tn-grid${both ? ' tn-grid-hist' : ''}`}>
            {both && (
              <div className="tn-row">
                <div /><div />
                <div className="tn-colhead">On historical returns<span>baseline {format(results[1].result.baseline, metric, results[1].result)}</span></div>
              </div>
            )}
            {sets.map(set => <Row key={set.id} set={set} scale={scale} mode={primary} hist={both ? set.lanes[1] : undefined} onNav={onNav} inputs={inputs} />)}
          </div>
          <div className={`tn-axis${both ? ' tn-grid-hist' : ''}`}>
            <div />
            <div className="scale">
              {scale.ticks.map(t => <span key={t} style={{ left: `${position(t, scale)}%` }}>{tickLabel(t, metric)}</span>)}
            </div>
            <div />
          </div>
          <div className="tn-legend">
            <span><i className="bad" />Input change that gives {legend.worse}</span>
            <span><i className="good" />Input change that gives {legend.better}</span>
            <span><i className={`base${primary === 'historical' ? ' m-h' : ''}`} />Your plan today</span>
            {both && <span>Right column: the same changes on historical returns, in the same left-to-right order.</span>}
          </div>
        </>
      ) : (
        <div className="tn-foot">No input moves this measure, so there is nothing to rank.</div>
      )}

      {result && names && !loading && names.noEffect.length > 0 && (
        <div className="tn-foot">No effect on this measure: {names.noEffect.join(', ')}.</div>
      )}
      {result && names && !loading && names.notUsed.length > 0 && (
        <div className="tn-foot">Not used by this model: {names.notUsed.join(', ')}.</div>
      )}
      {result && !loading && result.notApplicable.length > 0 && (
        <div className="tn-foot">Not applicable to this measure or plan: {result.notApplicable.join(', ')}.</div>
      )}
      <div className="tn-note">
        Each input is changed on its own with everything else held at your plan. Every run uses the same random draws, so differences come from the input, not luck.
        {primary === 'historical' && ' Historical returns are resampled from real history, so the return input only changes growth before retirement.'}
      </div>
    </div>
  )
}
