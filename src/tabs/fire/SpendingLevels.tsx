import React, { useMemo } from 'react'
import { calcCashFlow, conservativeSwr, p1HasRetired, potAt, realRet } from '../../calc/engine'
import { healthcareToday, variantFunded, variantTarget, VARIANT_NAME, type VariantKey } from '../../calc/trace/variantParts'
import { CardTitle } from '../../components/CardTitle'
import { Tooltip, TipIcon } from '../../components/Tooltip'
import { BARISTA_FIRE_INCOME, CHUBBY_FIRE_SPEND_MULT, FAT_FIRE_SPEND_MULT, LEAN_FIRE_SPEND_MULT, MC_OK_THRESHOLD } from '../../constants/financial'
import { fmt$, fmtApprox, fmtK, fmtPct, fmtRate, fmtSuccess, fmtWholePct } from '../../format/index'
import { useSpectrumFireWorker } from '../../hooks/useSpectrumFireWorker'
import { useReturnModel } from '../../state/returnModel'
import { TraceValue } from '../../trace/TraceValue'
import type { EarliestFireResult, FireInputs, ProjectionRow } from '../../types/index'
import { FUNDED_TONE_TIP, fundedTone } from '../../utils/fundedTone'
import { atRate } from '../../utils/targetText'
import { BEFORE_SS, canRetireAt, noAgeReaches, reachedAt } from '../../utils/terms'

// Flamingo and Conservative change the target rather than the spend, so the Monte Carlo search
// can't test them. They keep the first year the projection covers the target.
type CrossingKey = Extract<VariantKey, 'flamingo' | 'conservative'>

export function variantCrossing(proj: readonly ProjectionRow[], I: FireInputs, key: CrossingKey): ProjectionRow | undefined {
  const target = variantTarget(I, key)
  return target > 0 ? proj.find(r => r.p1age >= (I.p1Age || 0) && r.combined >= target) : undefined
}

export function buildVariantNote(I: FireInputs, proj: readonly ProjectionRow[], key: CrossingKey): string {
  if (variantTarget(I, key) <= 0) return ''
  const row = variantCrossing(proj, I, key)
  const when = !row ? 'The projection never reaches this target.'
    : row === proj[0] ? `Your portfolio already covers it, at age ${row.p1age}.`
      : `The projection first covers it at age ${row.p1age}.`
  return `${when} This only asks when the portfolio reaches the target, with no market-risk test, so it can be earlier than the age you can retire at.`
}

export function buildSpectrumMcNote(result: EarliestFireResult | null | undefined): string {
  if (!result) return 'Calculating the earliest age you can retire at on this spending…'
  const bar = Math.round(result.threshold * 100)
  if (result.age === null || result.successRate === null) return `${noAgeReaches(result.threshold)} at this spending.`
  return `${canRetireAt(result.age, result.threshold)} at this spending. That is the earliest age where at least ${bar}% of simulated markets work; ${fmtSuccess(result.successRate)} do.`
}

/** The success test at one level's spending, under a column title that already names the bar. */
export function levelAge(earliest: EarliestFireResult | null | undefined, currentAge: number): string {
  if (!earliest) return '…'
  if (earliest.retired) return earliest.plannedRate === null ? '—' : earliest.age !== null ? 'Clears it' : 'Below it'
  if (earliest.age === null) return 'No age'
  return earliest.age <= currentAge ? 'Now' : `${earliest.age}`
}

const LEFT: React.CSSProperties = { textAlign: 'left' }
const NAME: React.CSSProperties = { ...LEFT, fontFamily: 'var(--font)', whiteSpace: 'normal', color: 'var(--text)' }

function LevelName({ name, nickname, tip }: { name: string; nickname?: string; tip?: string }): React.JSX.Element {
  return (
    <td style={NAME}>
      <div style={{ fontWeight: 600 }}>{name}</div>
      {nickname && <div style={{ fontSize: 'var(--fs-sm)', color: 'var(--text3)' }}>{tip ? <Tooltip text={tip}>{nickname}</Tooltip> : nickname}</div>}
    </td>
  )
}

/** The FIRE styles as one table: what each costs a year, what it needs, and when it works. */
export function SpendingLevels({ inputs: I, proj, earliestFire }: { inputs: FireInputs; proj: readonly ProjectionRow[]; earliestFire?: EarliestFireResult | null }): React.JSX.Element {
  const age = I.p1Age || 0
  const retired = p1HasRetired(I)
  const now = proj[0]
  // Assumed returns, like the rest of FIRE Summary, so the plan's own row and the levels around it are one test.
  const { result: spectrum } = useSpectrumFireWorker(I)
  const [returnModel] = useReturnModel()
  const target = now.fireTarget
  const targets = useMemo(() => ({
    lean: variantTarget(I, 'lean'), barista: variantTarget(I, 'barista'), chubby: variantTarget(I, 'chubby'), fat: variantTarget(I, 'fat'),
    flamingo: variantTarget(I, 'flamingo'), conservative: variantTarget(I, 'conservative'),
  }), [I])
  const contribs = useMemo(() => calcCashFlow(I).totalContribs, [I])

  const hc = healthcareToday(I)
  const bar = Math.round((earliestFire?.threshold ?? MC_OK_THRESHOLD) * 100)
  const omyInvested = potAt(now).invested
  const omyGrowth = omyInvested * realRet(I, 'accum')
  const omyTotal = omyGrowth + contribs
  const tipOMY = `One more work year adds: ${fmtK(omyGrowth)} portfolio growth (${fmtPct(realRet(I, 'accum'))} after inflation, on ${fmtK(omyInvested)} invested) + ${fmtK(contribs)} contributions = ${fmtK(omyTotal)} total. This is the financial cost of retiring one year earlier.`

  const targetAndFunded = (key: VariantKey) => {
    const pct = variantFunded(I, proj, key)
    return (
      <>
        <td><TraceValue id={`${key}Target`} inputs={I} displayed={targets[key]}>{fmtApprox(targets[key])}</TraceValue></td>
        <td style={{ color: `var(--${fundedTone(pct)})` }}><TraceValue id={`${key}Funded`} inputs={I} displayed={pct}>{fmtWholePct(pct)}</TraceValue></td>
      </>
    )
  }

  const scaled = (key: 'lean' | 'chubby' | 'fat', mult: number, about: string) => {
    const annual = I.annualSpend * mult + hc
    return (
      <tr key={key}>
        <LevelName name={`${fmtRate(mult)} of your spending`} nickname={VARIANT_NAME[key]}
          tip={`Retire on ${fmtRate(mult)} of your planned spend (${fmtK(I.annualSpend * mult)}/yr) plus healthcare (${fmtK(hc)}/yr today). ${about} ${buildSpectrumMcNote(spectrum?.[key])}`} />
        <td><TraceValue id={`${key}Annual`} inputs={I} displayed={annual}>{fmtK(annual)}</TraceValue></td>
        {targetAndFunded(key)}
        <td>{levelAge(spectrum?.[key], age)}</td>
      </tr>
    )
  }

  const crossing = (key: CrossingKey, name: string, tip: string) => (
    <tr key={key}>
      <LevelName name={name} nickname={VARIANT_NAME[key]} tip={`${tip} ${buildVariantNote(I, proj, key)}`} />
      {targetAndFunded(key)}
      <td>{targets[key] > 0 ? reachedAt(variantCrossing(proj, I, key)?.p1age, age, retired) : '—'}</td>
    </tr>
  )

  const fundedNow = now.pctFunded
  return (
    <div className="card sec">
      <CardTitle tip={`The same plan at other spending levels. Each row compares today's portfolio with that level's target before Social Security, worked out the same way as your plan's own target. Healthcare is the same at every level. The last column is a different test: the earliest age that works on that spending in at least ${bar}% of simulated markets. ${FUNDED_TONE_TIP}`}>If you spent more or less</CardTitle>
      <div className="tw" tabIndex={0} role="region" aria-label="Spending levels table">
        <table>
          <thead><tr>
            <th style={LEFT}>Level</th><th>Spending a year</th><th>Target today</th><th>Funded today</th>
            <th style={{ whiteSpace: 'normal' }}>{retired ? `${bar}% success` : `Can retire at (${bar}% success)`}</th>
          </tr></thead>
          <tbody>
            {scaled('lean', LEAN_FIRE_SPEND_MULT, 'Covers essentials only, with no luxuries or discretionary travel.')}
            <tr>
              <LevelName name={`Your spending, with ${fmt$(BARISTA_FIRE_INCOME)} a year of part-time pay`} nickname={VARIANT_NAME.barista}
                tip={`Semi-retire, with ${fmt$(BARISTA_FIRE_INCOME)}/yr of part-time income paying part of your spending. That income is held flat in today's dollars. ${buildSpectrumMcNote(spectrum?.barista)}`} />
              <td>{fmtK(I.annualSpend + hc)}</td>
              {targetAndFunded('barista')}
              <td>{levelAge(spectrum?.barista, age)}</td>
            </tr>
            <tr className="hl">
              <LevelName name="★ Your plan" />
              <td>{fmtK(I.annualSpend + hc)}</td>
              <td><TraceValue id="fireTarget" inputs={I} displayed={target}>{fmtApprox(target)}</TraceValue></td>
              <td style={{ color: `var(--${fundedTone(fundedNow)})` }}><TraceValue id="fundedNow" inputs={I} displayed={fundedNow}>{fmtWholePct(fundedNow)}</TraceValue></td>
              <td>{levelAge(earliestFire, age)}</td>
            </tr>
            {scaled('chubby', CHUBBY_FIRE_SPEND_MULT, 'A comfortable lifestyle, with more room than your planned spend.')}
            {scaled('fat', FAT_FIRE_SPEND_MULT, 'Full discretionary spending.')}
          </tbody>
        </table>
      </div>
      <div className="tw" tabIndex={0} role="region" aria-label="Two other targets table" style={{ marginTop: 'var(--sp-4)' }}>
        <table>
          <thead><tr><th style={LEFT}>Two other targets</th><th>Target today</th><th>Funded today</th><th>When</th></tr></thead>
          <tbody>
            {crossing('flamingo', 'Half your target', `A halfway marker: half of your plan's own target (${fmtK(target)} ÷ 2 = ${fmtK(targets.flamingo)}). Flamingo FIRE means saving to this point, then letting the portfolio grow with no more contributions. It does not model the coasting.`)}
            {crossing('conservative', I.swr > conservativeSwr(I) ? `A ${fmtRate(conservativeSwr(I))} withdrawal rate instead of ${fmtRate(I.swr)}` : `Your ${fmtRate(I.swr)} withdrawal rate`,
              `Use a ${fmtRate(conservativeSwr(I))} withdrawal rate instead of your ${fmtRate(I.swr)}. That leaves more room for retirements of 40 years or more and deep market downturns.`)}
          </tbody>
        </table>
      </div>
      <p style={{ fontSize: 'var(--fs-sm)', color: 'var(--text3)', margin: '12px 0 0' }}>
        Targets are {BEFORE_SS}, {atRate(I)} unless the row says otherwise. Spending includes today&rsquo;s healthcare.{returnModel !== 'assumed' && ' Ages use assumed returns.'}
        {!retired && <> One more year of work adds about <TraceValue id="omyTotal" inputs={I} displayed={omyTotal}>{fmtApprox(omyTotal)}</TraceValue>: {fmtApprox(omyGrowth)} of growth and {fmtApprox(contribs)} of contributions. <TipIcon text={tipOMY} /></>}
      </p>
    </div>
  )
}
