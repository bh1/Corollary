import React, { useState } from 'react'
import type { FireInputs, MonteCarloMode } from '../../types/index'
import type { AttributionMetricId, Contribution } from '../../calc/attribution'
import { attributionGroups } from '../../utils/attributionGroups'
import { findKeyRenderer } from '../inputs/keyRenderers'
import { useAttributionWorker } from '../../hooks/useAttributionWorker'
import { lookupFieldDef } from '../inputFields'
import { withPersonNames } from '../inputs/shared'
import { displayValue, fmtSuccess } from '../../format/index'
import { PLAN_SUCCESS_RATE } from '../../utils/terms'
import { PLAN_LETTERS } from './rows'
import type { PlanData } from './rows'
import { CardTitle } from '../../components/CardTitle'

interface MetricDef { id: AttributionMetricId; label: string; higherIsBetter: boolean; fmt: (v: number) => string; delta: (v: number) => string }

const signed = (s: string, v: number): string => (v > 0 ? `+${s}` : v < 0 ? `−${s.replace(/^−/, '')}` : s)
// One compact scale for every amount on the card, so "$1.27M" never sits beside "$822,879".
const compact = (v: number): string => {
  const a = Math.abs(v)
  const s = a >= 1e6 ? `$${(a / 1e6).toFixed(2)}M` : a >= 1e3 ? `$${Math.round(a / 1e3).toLocaleString('en-US')}k` : `$${Math.round(a)}`
  return v < 0 ? `−${s}` : s
}
const money = (v: number): string => compact(v)
const moneyDelta = (v: number): string => signed(compact(Math.abs(v)), v)
const pts = (v: number): string => signed(`${Math.abs(v * 100).toFixed(1)} pts`, v)

const METRICS: readonly MetricDef[] = [
  { id: 'portfolioAt90', label: 'Portfolio at age 90', higherIsBetter: true, fmt: money, delta: moneyDelta },
  { id: 'portfolioAtRetirement', label: 'Portfolio at retirement', higherIsBetter: true, fmt: money, delta: moneyDelta },
  { id: 'lifetimeTax', label: 'Lifetime taxes', higherIsBetter: false, fmt: money, delta: moneyDelta },
  { id: 'successRate', label: PLAN_SUCCESS_RATE, higherIsBetter: true, fmt: fmtSuccess, delta: pts },
]

const PERSON = /^(p1|p2)(.+)$/

function shown(v: unknown, key: string): string {
  if (v === null || v === undefined || typeof v === 'object') return 'changed'
  if (typeof v === 'string') return v
  const type = lookupFieldDef(key)?.type ?? 'num'
  const d = displayValue(v, type)
  return type === 'dollar' ? `$${d}` : type === 'pct' ? `${Number(d).toFixed(1)}%` : String(d)
}

/** "Retirement age 64 / 62 → 61 / 59": the group's first changed inputs, a person pair on one line. */
export function describeGroupChange(keys: readonly string[], a: FireInputs, b: FireInputs, max = 2): string {
  const bySuffix = new Map<string, string[]>()
  for (const k of keys) {
    const s = PERSON.exec(k)?.[2] ?? k
    bySuffix.set(s, [...(bySuffix.get(s) ?? []), k])
  }
  const parts = [...bySuffix.values()].slice(0, max).map(ks => {
    const def = lookupFieldDef(ks[0]!)
    const label = withPersonNames(def?.label ?? findKeyRenderer(ks[0]!)?.label ?? ks[0]!, a)
    const side = (I: FireInputs) => ks.map(k => shown(I[k as keyof FireInputs], k)).join(' / ')
    const objects = ks.some(k => typeof a[k as keyof FireInputs] === 'object' || typeof b[k as keyof FireInputs] === 'object')
    return objects ? `${label} changed` : `${label} ${side(a)} → ${side(b)}`
  })
  const more = bySuffix.size - parts.length
  return parts.join('; ') + (more > 0 ? `; ${more} more` : '')
}

function Bar({ c, scale, good }: { c: Contribution; scale: number; good: boolean }): React.JSX.Element {
  const width = scale > 0 ? Math.min(50, (Math.abs(c.value) / scale) * 50) : 0
  return (
    <div className="wd-track" aria-hidden="true">
      <div className="wd-axis" />
      <div className={`wd-bar ${c.value < 0 ? 'neg' : 'pos'} ${good ? 'good' : 'bad'}`} style={{ width: `${width}%` }} />
    </div>
  )
}

/** Compare's "Why these differ" card: the A → B change in one metric, split per Inputs section. */
type ReadyPlan = PlanData & { inputs: FireInputs }
const isReady = (p: PlanData | undefined): p is ReadyPlan => !!p && p.inputs !== null && p.load === 'ready'

export function WhyTheyDiffer({ plans }: { plans: readonly PlanData[] }): React.JSX.Element | null {
  const [metricId, setMetricId] = useState<AttributionMetricId>('portfolioAt90')
  const [otherIdx, setOtherIdx] = useState(1)
  // Letters follow each plan's place in `plans`, as everywhere else on Compare; a plan still loading or failed is skipped, never relettered.
  const others = plans.map((p, i) => ({ p, i })).filter(({ p, i }) => i > 0 && isReady(p))
  const A = isReady(plans[0]) ? plans[0] : null
  const pick = others.find(o => o.i === otherIdx) ?? others[0] ?? null
  const B = pick && isReady(pick.p) ? pick.p : null
  const bIdx = pick?.i ?? 1
  const sameModel = (A?.mode ?? 'assumed') === (B?.mode ?? 'assumed')
  const mode: MonteCarloMode = sameModel && A?.mode === 'historical' ? 'historicalBlock' : 'normal'
  const metric = METRICS.find(m => m.id === metricId)!
  const { result, loading, error, progress } = useAttributionWorker(A?.inputs ?? null, B?.inputs ?? null, metricId, mode)

  // The worker returns contributions only; the same grouping here names what changed in each.
  const groupKeys = new Map(A && B ? attributionGroups(A.inputs, B.inputs).map(g => [g.id, g.keys as string[]]) : [])
  const rows = result?.contributions ?? []
  const scale = Math.max(Math.abs(result?.total ?? 0), ...rows.map(c => Math.abs(c.value)))
  if (!A || !B) return null
  const earliestA = A.earliest?.result?.age ?? null
  const earliestB = B.earliest?.result?.age ?? null
  const isGood = (v: number) => (metric.higherIsBetter ? v > 0 : v < 0)

  return (
    <div className="card sec wd" aria-busy={loading}>
      <CardTitle extra={
        <span className="wd-pair">
          <span className={`cmp-pl cmp-pl-0`}>{PLAN_LETTERS[0]}</span> → <span className={`cmp-pl cmp-pl-${bIdx}`}>{PLAN_LETTERS[bIdx]}</span>
        </span>
      }>Why these differ</CardTitle>
      <div className="wd-metrics" role="group" aria-label="Metric">
        {METRICS.map(m => (
          <button key={m.id} type="button" className={`btn pill${m.id === metricId ? ' active' : ''}`} aria-pressed={m.id === metricId} onClick={() => setMetricId(m.id)}>{m.label}</button>
        ))}
        {others.length > 1 && (
          <span className="wd-others" role="group" aria-label="Compare A with">
            {others.map(({ p, i }) => (
              <button key={p.id} type="button" className={`btn sm${bIdx === i ? ' primary' : ''}`} aria-pressed={bIdx === i} onClick={() => setOtherIdx(i)}>
                A → {PLAN_LETTERS[i]}
              </button>
            ))}
          </span>
        )}
      </div>

      {error && <div className="note">{`The change couldn't be split: ${error}`}</div>}
      {loading && <div className="wd-loading" role="status">{progress !== null ? `Splitting the change… ${Math.round(progress * 100)}%` : 'Splitting the change…'}</div>}

      {result && (
        <>
          <div className="wd-head">
            <span className="wd-metric">{metric.label}</span>
            <span className="wd-big">{metric.fmt(result.base)} → {metric.fmt(result.target)}</span>
            <span className={`wd-delta ${isGood(result.total) ? 'good' : result.total === 0 ? '' : 'bad'}`}>{metric.delta(result.total)}</span>
            {result.method === 'sampled' && <span className="wd-approx">approximate · {mode === 'historicalBlock' ? 'Historical' : 'Assumed'} returns</span>}
          </div>
          {rows.length === 0 && <div className="note">These plans have the same inputs, so there is nothing to split.</div>}
          {rows.map(c => (
            <div className="wd-row" key={c.id}>
              <div className="wd-label"><b>{c.label}</b><small>{describeGroupChange(groupKeys.get(c.id) ?? [], A.inputs, B.inputs)}</small></div>
              <Bar c={c} scale={scale} good={isGood(c.value)} />
              <div className={`wd-val ${isGood(c.value) ? 'good' : c.value === 0 ? '' : 'bad'}`}>{metric.delta(c.value)}</div>
            </div>
          ))}
          {rows.length > 0 && (
            <div className="wd-total"><div>Total</div><div /><div className={`wd-val ${isGood(result.total) ? 'good' : 'bad'}`}>{metric.delta(result.total)}</div></div>
          )}
          {result.interacts && <div className="note">These changes interact, so each share includes part of their combined effect.</div>}
          <div className="note">
            {result.method === 'sampled'
              ? `Approximate: estimated from random orders of the changes, each within about ±${metric.delta(Math.max(...rows.map(r => r.se), 0)).replace(/^[+−]/, '')}. Taxes are computed on the average-return path.${sameModel ? '' : ' These plans use different return models, so this uses Assumed returns.'}`
              : 'Each bar is that group’s share of the change: its effect averaged over every order the changes could be made in, so the bars add up to the total exactly.'}
            {earliestA !== null && earliestB !== null && earliestA !== earliestB && ` The age you can retire at moves ${earliestA} → ${earliestB}; whole years can't be split fairly, so it is shown as a total only.`}
            {' A model result for comparison, not tax or legal advice.'}
          </div>
        </>
      )}
    </div>
  )
}
