import React, { useCallback, useMemo, useState } from 'react'
import { useStickyState } from '../../hooks/useStickyState'
import type { FireInputs, MonteCarloMode, TabProps } from '../../types/index'
import {
  afterTaxWealth, calcProjection, columnLeader, dollarMargin, strategyOutcome, strategyVerdict,
  SUCCESS_MARGIN, type ScoredStrategy, type StrategyOutcome, type StrategyVariant,
} from '../../calc/engine'
import { fmtK, fmtPct } from '../../format/index'
import { MC_DEFAULT_ITERATIONS } from '../../constants/financial'
import { useMonteCarloWorker } from '../../hooks/useMonteCarloWorker'
import { singleModeFor, useReturnModel } from '../../state/returnModel'
import { useInputsStore } from '../../state/store'
import { TipIcon, useFieldTip } from '../../components/Tooltip'
import { CardTitle } from '../../components/CardTitle'
import { dollarYear } from '../../state/defaults'

type SuccessState = number | 'failed' | 'none'

const DEFAULT_HEIR_PCT = 22

const TIP_HEIRS = "Money still in a 401(k) or Traditional IRA at the end is taxed to whoever inherits it, so it is worth less than the same amount in Roth or taxable accounts. This is the rate that tax is taken at when ranking strategies by after-tax wealth. It is a comparison setting, not part of your plan."
const TIP_SUCCESS = 'Share of simulated market paths the plan survives with this strategy, on the same paths for every row. It follows the Returns setting (Show both uses assumed returns here). Rows run one at a time, so it fills in down the column.'
const TIP_TAX = 'Income, capital-gains, Social Security, NIIT, Roth-conversion and state tax over the whole projection. Wage tax and FICA are not included. Medicare IRMAA is counted under healthcare instead.'
const TIP_TAX_PEN = `${TIP_TAX} The 10% early-withdrawal penalty is added, since drawing pre-tax money before 59½ is where draw orders differ most.`
const TIP_HC = 'ACA premiums, Medicare costs and the Medicare IRMAA surcharge, summed over the projection. Converting more can raise income enough to trigger IRMAA two years later, or to lose the ACA subsidy.'
const TIP_WEALTH = "The balance at the end of the plan, with pre-tax money counted net of the heirs' tax rate above."

/** Runs one strategy's simulation and reports it; mounted for one row at a time so the workers are not all busy at once. */
function SuccessRunner({ inputs, mode, onResult }: { inputs: FireInputs; mode: MonteCarloMode; onResult: (value: SuccessState) => void }): null {
  const { result, loading, error } = useMonteCarloWorker(inputs, MC_DEFAULT_ITERATIONS, undefined, mode)
  React.useEffect(() => {
    if (loading) return
    onResult(error ? 'failed' : result ? result.successRate : 'none')
  }, [loading, error, result, onResult])
  return null
}

export interface StrategyTableProps extends Pick<TabProps, 'inputs'> {
  title: string
  variants: StrategyVariant[]
  /** What "Use this" will set, in words, for the confirmation. */
  describeSet: (v: StrategyVariant) => string
  /** The line shown beside the heirs' rate control. */
  context: string
  /** Count early-withdrawal penalties with tax (the draw-order comparison, where they decide the answer). */
  includePenalties?: boolean
  /** Shown instead of a table when there is nothing to compare. */
  empty?: React.ReactNode
}

export function StrategyTable({ inputs: I, title, variants, describeSet, context, includePenalties = false, empty }: StrategyTableProps): React.JSX.Element {
  const applyMany = useInputsStore(s => s.applyMany)
  const [model] = useReturnModel()
  const mode = singleModeFor(model)
  const [heirPct, setHeirPct] = useStickyState('strategy.heirPct', DEFAULT_HEIR_PCT)
  const [pending, setPending] = useState<StrategyVariant | null>(null)
  const [applied, setApplied] = useState<string | null>(null)

  const outcomes = useMemo<StrategyOutcome[]>(() => variants.map(v => strategyOutcome(calcProjection(v.inputs))), [variants])

  // A result is only good for the plan it ran on, so it is stored with the plan's signature and ignored once that changes.
  const heirTip = useFieldTip(TIP_HEIRS)
  const signature = useMemo(() => `${mode}|${JSON.stringify(I)}`, [mode, I])
  const [store, setStore] = useState<{ sig: string; results: Record<string, SuccessState> }>({ sig: '', results: {} })
  const results = store.sig === signature ? store.results : {}
  const nextToRun = variants.find(v => results[v.id] === undefined)
  const record = useCallback((id: string, value: SuccessState) => {
    setStore(prev => ({ sig: signature, results: { ...(prev.sig === signature ? prev.results : {}), [id]: value } }))
  }, [signature])

  if (empty) return <Shell I={I} title={title}><div className="note" style={{ marginTop: 0 }}>{empty}</div></Shell>

  const rate = heirPct / 100
  const successOf = (id: string): number | null => (typeof results[id] === 'number' ? (results[id] as number) : null)
  const wealth = outcomes.map(o => afterTaxWealth(o, rate))
  const taxOf = (o: StrategyOutcome): number => o.lifetimeTaxes + (includePenalties ? o.penalties : 0)
  const leaders = {
    tax: columnLeader(outcomes.map(taxOf), 'lower', dollarMargin),
    hc: columnLeader(outcomes.map(o => o.lifetimeHealthcare), 'lower', dollarMargin),
    wealth: columnLeader(wealth, 'higher', dollarMargin),
    success: columnLeader(variants.map(v => successOf(v.id)), 'higher', () => SUCCESS_MARGIN),
  }
  const scored: ScoredStrategy[] = variants.map((v, i) => ({ id: v.id, label: v.label, outcome: outcomes[i] as StrategyOutcome, success: successOf(v.id) }))
  const verdict = strategyVerdict(scored, rate)
  const best = (col: keyof typeof leaders, i: number): string | undefined => (leaders[col] === i ? 'strat-best' : undefined)

  const successCell = (v: StrategyVariant): React.ReactNode => {
    const r = results[v.id]
    if (typeof r === 'number') return fmtPct(r)
    if (r === 'failed' || r === 'none') return 'n/a'
    return <span className="strat-pend">{nextToRun?.id === v.id ? 'running…' : 'waiting'}</span>
  }

  const apply = (v: StrategyVariant): void => {
    applyMany(v.set, `Strategy “${v.label}” applied`)
    setPending(null)
    setApplied(v.label)
  }

  return (
    <Shell I={I} title={title}>
      <div className="strat-ctl">
        <label htmlFor="strat-heir">Heirs’ tax rate on pre-tax money <TipIcon text={TIP_HEIRS} inField /></label>
        <input id="strat-heir" type="range" min={0} max={40} step={1} value={heirPct} onChange={e => setHeirPct(Number(e.target.value))} aria-valuetext={`${heirPct}%`} {...heirTip.control} />
        {heirTip.node}
        <span className="strat-v">{heirPct}%</span>
        <span className="strat-win">{context}</span>
      </div>
      <div tabIndex={0} role="region" aria-label="Strategy comparison table" className="tw">
        <table className="strat-table">
          <thead>
            <tr>
              <th>Strategy</th>
              <th className="num">{includePenalties ? 'Tax + penalties' : 'Lifetime tax'} <TipIcon text={includePenalties ? TIP_TAX_PEN : TIP_TAX} /></th>
              <th className="num">Healthcare <TipIcon text={TIP_HC} /></th>
              <th className="num">After-tax wealth <TipIcon text={TIP_WEALTH} /></th>
              <th className="num">Plan success rate <TipIcon text={TIP_SUCCESS} /></th>
              <th />
            </tr>
          </thead>
          <tbody>
            {variants.map((v, i) => {
              const o = outcomes[i] as StrategyOutcome
              const isCurrent = v.id === 'current'
              return (
                <tr key={v.id} className={isCurrent ? 'strat-you' : undefined}>
                  <td>
                    {isCurrent && <span className="badge accent">Your plan</span>} {v.label}
                    <span className="strat-sub">{[v.detail, o.converted > 0 ? `converts ${fmtK(o.converted)}` : null, `${fmtK(o.pretaxLeft)} pre-tax left at ${o.endAge}`].filter(Boolean).join(' · ')}</span>
                  </td>
                  <td className="num"><span className={best('tax', i)}>{fmtK(taxOf(o))}</span></td>
                  <td className="num"><span className={best('hc', i)}>{fmtK(o.lifetimeHealthcare)}</span></td>
                  <td className="num"><span className={best('wealth', i)}>{fmtK(wealth[i] as number)}</span></td>
                  <td className="num"><span className={best('success', i)}>{successCell(v)}</span></td>
                  <td className="act">{isCurrent ? null : <button type="button" className="btn sm" onClick={() => { setApplied(null); setPending(v) }}>Use this</button>}</td>
                </tr>
              )
            })}
          </tbody>
        </table>
      </div>
      {verdict && <div className="note">{verdict}</div>}
      {pending && (
        <div className="note strat-confirm" role="alertdialog" aria-label="Confirm the strategy change">
          <span>Use “{pending.label}”? This sets {describeSet(pending)}. It replaces {variants[0]?.label.toLowerCase()}.</span>
          <span className="strat-confirm-btns">
            <button type="button" className="btn sm" onClick={() => apply(pending)}>Apply to plan</button>
            <button type="button" className="btn sm" onClick={() => setPending(null)}>Cancel</button>
          </span>
        </div>
      )}
      {applied && <div className="note" role="status">Plan updated to “{applied}”. The table now shows it as your plan.</div>}
      {nextToRun && <SuccessRunner key={nextToRun.id + signature} inputs={nextToRun.inputs} mode={mode} onResult={value => record(nextToRun.id, value)} />}
    </Shell>
  )
}

function Shell({ I, title, children }: { I: FireInputs; title: string; children: React.ReactNode }): React.JSX.Element {
  return (
    <div className="card">
      <CardTitle>{title} ({dollarYear(I)} $)</CardTitle>
      {children}
    </div>
  )
}
