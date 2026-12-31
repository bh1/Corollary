import React, { useState, useEffect } from 'react'
import { FieldRow } from './FieldRow'
import { fmt$ } from '../format/index'
import { StepIntro } from './SetupWizard'
import { StateTaxSelect } from './StateTaxSelect'
import { computeSmartPrefillUpdates, DEFAULTS_VINTAGE } from '../state/defaults'
import { STATE_INCOME_TAX_TABLE, STATE_TAX_TABLE_YEAR } from '../constants/stateIncomeTax'
import {
  adoptBundledYear,
  editStateTaxFigure,
  isStateTaxEdited,
  isStateTaxSnapshot,
  isStateTaxStale,
  restoreBundledState,
  type StateTaxFigureTarget,
  type StateTaxFilingStatus,
} from '../state/stateTaxSnapshot'
import type { FireInputs, FireStore, StateTaxSnapshot } from '../types/index'

interface Props {
  inputs: FireInputs
  update: FireStore['update']
  onDismiss: () => void
}

interface StepDef {
  label: string
  intro: string
  sources: { label: string; url: string }[]
  headerNote?: string
}

const STEPS: StepDef[] = [
  {
    label: 'IRS Contribution Limits',
    intro: "The IRS announces new contribution limits each October. If you haven't updated these since last year, your 401(k), IRA and Roth contribution projections may be slightly off.",
    sources: [
      { label: 'IRS — 401k contribution limits', url: 'https://www.irs.gov/retirement-plans/plan-participant-employee/retirement-topics-401k-and-profit-sharing-plan-contribution-limits' },
      { label: 'IRS — IRA contribution limits', url: 'https://www.irs.gov/retirement-plans/ira-deduction-limits' },
    ],
  },
  {
    label: 'Roth Phase-Out Bands',
    intro: "Roth phase-out bands adjust with inflation each year. If you're near the income threshold, a stale value here quietly reduces your projected Roth contributions.",
    sources: [
      { label: 'IRS — Roth IRA income limits', url: 'https://www.irs.gov/retirement-plans/roth-iras' },
    ],
  },
  {
    label: 'Standard Deduction & SS Wage Base',
    intro: "The standard deduction and Social Security wage base both get inflation adjustments. These drive your federal tax and FICA calculations throughout the projection.",
    sources: [
      { label: 'IRS — Standard deduction', url: 'https://www.irs.gov/taxtopics/tc501' },
      { label: 'SSA — Contribution and benefit base', url: 'https://www.ssa.gov/oact/cola/cbb.html' },
      { label: 'SSA — Annual COLA fact sheet', url: 'https://www.ssa.gov/cola/' },
    ],
  },
  {
    label: 'Tax Brackets — Married (MFJ)',
    intro: "Each bracket ceiling is indexed for inflation, and so are the LTCG breakpoints just below. Even a small shift can move your projected retirement draws into a lower bracket, which changes the Roth conversion math.",
    sources: [
      { label: 'IRS — Annual inflation adjustments (Rev. Proc.)', url: 'https://www.irs.gov/newsroom' },
      { label: 'IRS — Federal income tax rates and brackets', url: 'https://www.irs.gov/filing/federal-income-tax-rates-and-brackets' },
    ],
  },
  {
    label: 'Tax Brackets — Single',
    intro: "If you're planning as a single filer, or modeling survivor scenarios, these thresholds — including the LTCG breakpoints — matter. Keep them in sync with the MFJ update.",
    sources: [
      { label: 'IRS — Annual inflation adjustments (Rev. Proc.)', url: 'https://www.irs.gov/newsroom' },
      { label: 'IRS — Federal income tax rates and brackets', url: 'https://www.irs.gov/filing/federal-income-tax-rates-and-brackets' },
    ],
  },
  {
    label: 'ACA & IRMAA',
    intro: "The ACA Federal Poverty Level base resets each year and directly sets your subsidy eligibility, and so does the contribution percentage table below it — easy to miss since it's not a single number like the others. IRMAA thresholds shift too — these matter the moment you hit Medicare.",
    sources: [
      { label: 'HHS / ASPE — Poverty guidelines (FPL)', url: 'https://aspe.hhs.gov/topics/poverty-economic-mobility/poverty-guidelines' },
      { label: 'IRS — Applicable Percentage Table (Rev. Proc.)', url: 'https://www.irs.gov/newsroom' },
      { label: 'Medicare.gov — IRMAA surcharges', url: 'https://www.medicare.gov/basics/costs/medicare-costs/costs' },
    ],
  },
  {
    label: 'Investment Assumptions',
    intro: "Return and inflation assumptions don't change by law, but your view of them should evolve. If your asset allocation shifted over the past year, consider whether the return assumption still fits.",
    sources: [
      { label: 'Shiller — long-run historical S&P 500 real returns', url: 'https://shillerdata.com/' },
      { label: 'Federal Reserve — long-run inflation target (FAQ)', url: 'https://www.federalreserve.gov/faqs/economy_14400.htm' },
    ],
  },
  {
    label: 'State Income Tax',
    intro: "State tax tables are published mid-February, after most people's January update. This step shows the figures saved in your plan, and Next adopts the newest bundled table if it is newer (edits you made are kept). If you haven't picked a state yet, you can pick one here. If your state changed its rates or deduction this year, its Social Security treatment page is linked below; check the rates and deduction against your state's revenue department and edit the figures here. Everything you change flows straight into your projections.",
    sources: [
      { label: 'Tax Foundation — State individual income tax rates and brackets', url: 'https://taxfoundation.org/data/all/state/state-income-tax-rates-2026/' },
    ],
    headerNote: 'State figures come from the bundled table, which is refreshed after Tax Foundation publishes in mid-February — they may lag your state\'s official rates.',
  },
  {
    label: 'HSA Contribution Limits',
    intro: "HSA limits get their own Rev. Proc. from the IRS, separate from the retirement-account limits — easy to miss if you only update the 401(k)/IRA limits on the first step.",
    sources: [
      { label: 'IRS — HSA contribution limits (Rev. Proc.)', url: 'https://www.irs.gov/newsroom' },
    ],
  },
  {
    label: 'Self-Employed Plan Limits',
    intro: "SIMPLE IRA's deferral and catch-up figures, and the §401(a)(17) compensation cap that bounds SEP-IRA and Solo 401(k) contributions, are announced alongside the other retirement-account limits — but SIMPLE's own numbers are statutorily distinct from the 401(k) figures on step 1, not a reuse.",
    sources: [
      { label: 'IRS — SIMPLE IRA contribution limits', url: 'https://www.irs.gov/retirement-plans/plan-participant-employee/simple-ira-plan-contribution-limits' },
      { label: 'IRS — Retirement topics: SEP contribution limits', url: 'https://www.irs.gov/retirement-plans/plan-participant-employee/retirement-topics-simplified-employee-pension-plan-sep' },
    ],
  },
  {
    label: 'Done',
    intro: "That's it for this year's update. Your projections will use the new values immediately. Come back each January, once the IRS has announced the following year's numbers.",
    sources: [],
  },
]
const TOTAL = STEPS.length

function StepDots({ current }: { current: number }): React.JSX.Element {
  return (
    <div style={{ display: 'flex', gap: 6, justifyContent: 'center', marginBottom: 6 }}>
      {STEPS.map((_, i) => (
        <span key={i} className={`wz-dot${i < current ? ' done' : i === current ? ' active' : ''}`} />
      ))}
    </div>
  )
}

function Hint({ children }: { children: React.ReactNode }): React.JSX.Element {
  return (
    <div style={{ fontSize: 12, color: 'var(--text3)', marginTop: 6, lineHeight: 1.5 }}>{children}</div>
  )
}

function Source({ href, children }: { href: string; children: React.ReactNode }): React.JSX.Element {
  return (
    <a
      href={href}
      onClick={e => {
        e.preventDefault()
        import('@tauri-apps/plugin-opener').then(m => m.openUrl(href)).catch(() => {})
      }}
      style={{ fontSize: 12, color: 'var(--accent)', display: 'block', marginTop: 10 }}
    >
      {children} ↗
    </a>
  )
}

function SectionLabel({ children }: { children: React.ReactNode }): React.JSX.Element {
  return (
    <div style={{ fontWeight: 600, fontSize: 15, marginBottom: 12 }}>{children}</div>
  )
}

// Renders a single bracket ceiling/breakpoint field. Calls update with the full updated array.
function BracketField({
  label,
  value,
  index,
  array,
  fieldKey,
  update,
}: {
  label: string
  value: number
  index: number
  array: readonly number[]
  fieldKey: 'taxBracketsMFJ' | 'taxBracketsSingle' | 'ltcgBracketsMFJ' | 'ltcgBracketsSingle'
  update: FireStore['update']
}): React.JSX.Element {
  const [local, setLocal] = useState(String(value))
  return (
    <div style={{ display: 'flex', alignItems: 'center', gap: 12, marginBottom: 8 }}>
      <div style={{ flex: 1, fontSize: 13, color: 'var(--text2)' }}>{label}</div>
      <input
        type="text"
        value={local}
        onChange={e => setLocal(e.target.value)}
        onBlur={() => {
          const num = parseFloat(local.replace(/[^0-9.]/g, ''))
          if (!isNaN(num) && num > 0) {
            const next = [...array]
            next[index] = num
            ;(update as (key: string, value: number[]) => void)(fieldKey, next)
            setLocal(String(num))
          }
        }}
        style={{
          width: 120,
          padding: '5px 8px',
          fontSize: 13,
          background: 'var(--bg3)',
          border: '1px solid var(--border)',
          borderRadius: 4,
          color: 'var(--text)',
          textAlign: 'right',
        }}
      />
    </div>
  )
}

const STATE_FIELD_INPUT_STYLE: React.CSSProperties = {
  padding: '5px 8px',
  fontSize: 13,
  background: 'var(--bg3)',
  border: '1px solid var(--border)',
  borderRadius: 4,
  color: 'var(--text)',
  textAlign: 'right',
}

const STATE_FIELD_REJECTION: Record<StateTaxFigureTarget['kind'], string> = {
  rate: 'Enter a rate from 0% up to (not including) 100%.',
  over: 'Enter an amount that keeps the brackets in ascending order.',
  deduction: 'Enter an amount of $0 or more.',
}

// Rates are stored as fractions but typed as percents; toPrecision keeps 9.3 / 100 from drifting to
// 0.09300000000000001, which would make an untouched field look edited.
const rateToPercent = (rate: number): number => Number((rate * 100).toPrecision(10))
const percentToRate = (pct: number): number => Number((pct / 100).toPrecision(10))

// Keyed on the displayed value so an external change (Restore bundled, an adopted year) resets the
// text box without an effect.
function StateFigureField(props: StateFigureFieldProps): React.JSX.Element {
  const shown = props.target.kind === 'rate' ? rateToPercent(props.value) : props.value
  return <StateFigureInput key={shown} {...props} shown={shown} />
}

interface StateFigureFieldProps {
  ariaLabel: string
  value: number
  target: StateTaxFigureTarget
  status: StateTaxFilingStatus
  selection: StateTaxSnapshot
  update: FireStore['update']
  width: number
}

function StateFigureInput({
  ariaLabel,
  target,
  status,
  selection,
  update,
  width,
  shown,
}: StateFigureFieldProps & { shown: number }): React.JSX.Element {
  const [local, setLocal] = useState(String(shown))
  const [rejected, setRejected] = useState(false)

  function commit() {
    const entered = parseFloat(local.replace(/[^0-9.-]/g, ''))
    const raw = target.kind === 'rate' ? percentToRate(entered) : entered
    const next = editStateTaxFigure(selection, status, target, raw)
    if (next !== selection) {
      setRejected(false)
      update('stateTaxSelection', next)
      return
    }
    setRejected(entered !== shown)
    setLocal(String(shown))
  }

  return (
    <div>
      <input
        type="text"
        aria-label={ariaLabel}
        value={local}
        onChange={e => setLocal(e.target.value)}
        onBlur={commit}
        style={{ ...STATE_FIELD_INPUT_STYLE, width }}
      />
      {rejected && (
        <div style={{ fontSize: 11, color: 'var(--red)', marginTop: 2, maxWidth: 220, textAlign: 'right' }}>{STATE_FIELD_REJECTION[target.kind]}</div>
      )}
    </div>
  )
}

function StateTaxEditor({ snapshot, update }: { snapshot: StateTaxSnapshot; update: FireStore['update'] }): React.JSX.Element {
  const row = STATE_INCOME_TAX_TABLE[snapshot.state]
  const edited = isStateTaxEdited(snapshot)
  const stale = isStateTaxStale(snapshot)
  const usesFederal = snapshot.figures.usesFederalStdDeduction
  const statuses: { status: StateTaxFilingStatus; label: string }[] = [
    { status: 'mfj', label: 'Married Filing Jointly' },
    { status: 'single', label: 'Single' },
  ]
  return (
    <div style={{ marginTop: 16 }}>
      {(stale || edited) && (
        <div style={{ fontSize: 12, color: 'var(--accent)', background: 'var(--bg3)', border: '1px solid var(--border)', borderRadius: 6, padding: '8px 10px', marginBottom: 16, lineHeight: 1.5 }}>
          {stale && edited && `Your ${row.name} figures are ${snapshot.tableYear} figures that you've edited, and the bundled table is newer (${STATE_TAX_TABLE_YEAR}). Next keeps your edits and marks them against the newer table; Restore bundled replaces them with the ${STATE_TAX_TABLE_YEAR} figures.`}
          {stale && !edited && `The bundled table is newer: it has ${STATE_TAX_TABLE_YEAR} figures for ${row.name} and yours are ${snapshot.tableYear}. Next adopts the newer figures.`}
          {!stale && edited && `You've edited these ${row.name} figures away from the bundled ${snapshot.tableYear} table.`}
          {' '}
          <button className="btn" style={{ marginTop: 6, fontSize: 12 }} onClick={() => update('stateTaxSelection', restoreBundledState(snapshot))}>
            Restore bundled
          </button>
        </div>
      )}
      {statuses.map(({ status, label }, si) => {
        const schedule = snapshot.figures[status]
        return (
          <div key={status} style={{ marginTop: si === 0 ? 0 : 20 }}>
            <SectionLabel>{label}</SectionLabel>
            {schedule.brackets.length === 0 ? (
              <div style={{ fontSize: 13, color: 'var(--text3)', marginBottom: 8 }}>{row.name} has no state income tax on wages.</div>
            ) : (
              <>
                <div style={{ display: 'flex', gap: 12, fontSize: 11, color: 'var(--text3)', marginBottom: 4 }}>
                  <div style={{ flex: 1 }}>Bracket</div>
                  <div style={{ width: 110, textAlign: 'right' }}>Starts at ($)</div>
                  <div style={{ width: 70, textAlign: 'right' }}>Rate (%)</div>
                </div>
                {schedule.brackets.map((b, i) => (
                  <div key={i} style={{ display: 'flex', alignItems: 'flex-start', gap: 12, marginBottom: 8 }}>
                    <div style={{ flex: 1, fontSize: 13, color: 'var(--text2)', paddingTop: 6 }}>Bracket {i + 1}</div>
                    <StateFigureField ariaLabel={`${label} bracket ${i + 1} starts at`} value={b.over} target={{ kind: 'over', index: i }} status={status} selection={snapshot} update={update} width={110} />
                    <StateFigureField ariaLabel={`${label} bracket ${i + 1} rate`} value={b.rate} target={{ kind: 'rate', index: i }} status={status} selection={snapshot} update={update} width={70} />
                  </div>
                ))}
              </>
            )}
            {usesFederal ? (
              <div style={{ fontSize: 13, color: 'var(--text3)', lineHeight: 1.5 }}>{row.name} uses the federal standard deduction, so there is no separate state deduction to edit.</div>
            ) : (
              <div style={{ display: 'flex', alignItems: 'flex-start', gap: 12, marginBottom: 8 }}>
                <div style={{ flex: 1, fontSize: 13, color: 'var(--text2)', paddingTop: 6 }}>Deduction ($)</div>
                <StateFigureField ariaLabel={`${label} deduction`} value={schedule.deduction} target={{ kind: 'deduction' }} status={status} selection={snapshot} update={update} width={110} />
              </div>
            )}
          </div>
        )
      })}
      <Hint>Deductions combine the standard deduction and personal exemption. Bracket thresholds must stay in ascending order; the number of brackets can't be changed here — a state that adds one arrives with the next bundled-table refresh.</Hint>
    </div>
  )
}

const BRACKET_RATE_LABELS = ['10%', '12%', '22%', '24%', '32%', '35%']

export function AnnualUpdateWizard({ inputs, update, onDismiss }: Props): React.JSX.Element {
  const [step, setStep] = useState(0)
  const [started, setStarted] = useState(false)
  const [autoAdvancedCount, setAutoAdvancedCount] = useState(0)
  const year = DEFAULTS_VINTAGE

  const isSplash = !started
  const advance = () => setStep(s => Math.min(s + 1, TOTAL - 1))
  const back    = () => setStep(s => Math.max(s - 1, 0))
  const next    = () => {
    if (step === 7) {
      const adopted = adoptBundledYear(inputs.stateTaxSelection)
      if (adopted !== inputs.stateTaxSelection) update('stateTaxSelection', adopted)
    }
    advance()
  }

  // Smart pre-fill: a field the user never customized (still equal to whatever was the
  // default as of their last annual update) silently advances to this year's default the
  // moment the wizard opens — so a user who skipped several years only has to actually
  // review the fields they'd deliberately set away from default. A field that doesn't match
  // that snapshot (customized, or no snapshot exists for that year) is left untouched. Runs
  // once, against the pre-update `inputs` snapshot captured in this closure when the effect
  // was scheduled — not on every step change, and not recomputed after `update()` below
  // changes `inputs`, which would otherwise make the count collapse to 0 on the next render.
  useEffect(() => {
    // The one-shot pre-fill pushes into the store and records its count; it has no
    // render-time equivalent because it must read the pre-update snapshot exactly once.
    /* eslint-disable react-hooks/set-state-in-effect */
    const rawUpdate = update as unknown as (key: string, value: unknown) => void
    const updates = Object.entries(computeSmartPrefillUpdates(inputs))
    for (const [key, value] of updates) rawUpdate(key, value)
    setAutoAdvancedCount(updates.length)
    /* eslint-enable react-hooks/set-state-in-effect */
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  const stateRow = isStateTaxSnapshot(inputs.stateTaxSelection) ? STATE_INCOME_TAX_TABLE[inputs.stateTaxSelection.state] : null
  const stateSource = stateRow && { label: `${stateRow.name} — state page for Social Security treatment`, url: stateRow.sourceUrl }
  const stepSources = step === 7 && stateSource && !STEPS[step].sources.some(x => x.url === stateSource.url)
    ? [...STEPS[step].sources, stateSource]
    : STEPS[step].sources

  const mfjBrackets = inputs.taxBracketsMFJ as [number, number, number, number, number, number]
  const singleBrackets = inputs.taxBracketsSingle as [number, number, number, number, number, number]
  const ltcgMfjBrackets = inputs.ltcgBracketsMFJ as [number, number]
  const ltcgSingleBrackets = inputs.ltcgBracketsSingle as [number, number]

  return (
    <div className="wizard-overlay" onClick={e => e.target === e.currentTarget && onDismiss()}>
      <div className="wizard-modal" style={{ maxWidth: 520 }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', marginBottom: isSplash ? 8 : 20 }}>
          <div>
            {!isSplash && (
              <>
                <div style={{ fontSize: 13, fontWeight: 700, color: 'var(--accent)', marginBottom: 2 }}>
                  {year} Annual Update
                </div>
                <div style={{ fontSize: 12, color: 'var(--text3)' }}>Step {step + 1} of {TOTAL} — {STEPS[step].label}</div>
                {STEPS[step].sources.length > 0 && (
                  <div style={{ fontSize: 11, color: 'var(--text3)', marginTop: 4, fontStyle: 'italic' }}>
                    {STEPS[step].headerNote ?? `Official ${year} figures — applicable as of January 1, ${year}.`}
                  </div>
                )}
              </>
            )}
          </div>
          <button
            onClick={onDismiss}
            style={{ background: 'none', border: 'none', color: 'var(--text3)', cursor: 'pointer', fontSize: 16, lineHeight: 1 }}
            aria-label="Close"
          >✕</button>
        </div>

        {!isSplash && <StepDots current={step} />}

        <div className="wizard-modal-body" style={{ overflowY: 'auto', flex: 1, paddingTop: 8 }}>

          {/* ── Splash ── */}
          {isSplash && (
            <div style={{ textAlign: 'center', padding: '8px 0 4px' }}>
              <div style={{ fontSize: 15, fontWeight: 600, color: 'var(--text)', marginBottom: 6 }}>
                Time for your {year} annual update
              </div>
              <div style={{ fontSize: 13, color: 'var(--text3)', marginBottom: 20, lineHeight: 1.6 }}>
                This walks through every figure in your plan that changes yearly — contribution limits, tax brackets, standard deductions and the Social Security wage base, Roth phase-outs, ACA and IRMAA, HSA and self-employed limits, and your state's income tax. All in one place, no code edits required.
              </div>
              <div style={{ display: 'flex', flexDirection: 'column', gap: 10, maxWidth: 280, margin: '0 auto' }}>
                <button className="btn primary" style={{ padding: '10px 0', fontSize: 14, width: '100%' }}
                  onClick={() => setStarted(true)}>
                  Start the update
                </button>
              </div>
            </div>
          )}

          {/* ── Step 0: IRS contribution limits ── */}
          {!isSplash && step === 0 && (
            <div>
              <StepIntro>{STEPS[0].intro}</StepIntro>
              {autoAdvancedCount > 0 && (
                <div style={{ fontSize: 12, color: 'var(--accent)', background: 'var(--bg3)', border: '1px solid var(--border)', borderRadius: 6, padding: '8px 10px', marginBottom: 16, lineHeight: 1.5 }}>
                  ✓ {autoAdvancedCount} field{autoAdvancedCount === 1 ? '' : 's'} you hadn't customized {autoAdvancedCount === 1 ? 'has' : 'have'} already been updated to the {year} default below — review them like any other field, or move on if they look right. Anything you'd customized was left exactly as you set it.
                </div>
              )}
              <SectionLabel>IRS contribution limits</SectionLabel>
              <FieldRow label="401k annual limit ($)"              fieldKey="irs401kLimit"            type="dollar" inputs={inputs} update={update} />
              <Hint>Standard 401k/403b elective deferral limit. Announced by the IRS each October.</Hint>
              <FieldRow label="401k catch-up limit, age 50–59 ($)" fieldKey="irs401kCatchupLimit"      type="dollar" inputs={inputs} update={update} />
              <Hint>Additional deferral allowed for participants aged 50–59 and 64+. Replaced (not stacked) by the ages-60-63 super catch-up below for that age band.</Hint>
              <FieldRow label="401k super catch-up, age 60–63 ($)" fieldKey="irs401kSuperCatchupLimit" type="dollar" inputs={inputs} update={update} />
              <Hint>SECURE 2.0 enhanced catch-up for ages 60–63 only — replaces the standard catch-up above rather than adding to it. Also applies to 457(b) plans, which reuse these same 401(k) figures.</Hint>
              <FieldRow label="IRA (Trad + Roth) annual limit ($)" fieldKey="irsIraLimit"             type="dollar" inputs={inputs} update={update} />
              <Hint>Combined traditional + Roth IRA contribution limit. Subject to income phase-outs.</Hint>
              <FieldRow label="IRA catch-up limit, age 50+ ($)" fieldKey="irsIraCatchupLimit" type="dollar" inputs={inputs} update={update} />
              <Hint>Additional IRA room for savers age 50+, layered on top of the combined limit above.</Hint>
              <FieldRow label="§415(c) combined annual-additions limit ($)" fieldKey="irs415cLimit" type="dollar" inputs={inputs} update={update} />
              <Hint>Elective deferral + employer match + after-tax contributions combined — bounds Mega Backdoor Roth headroom. Larger than the 401k limit above.</Hint>
              <div style={{ marginTop: 16 }} />
              <SectionLabel>Traditional IRA deduction phase-out (covered by a workplace plan)</SectionLabel>
              <div style={{ fontSize: 13, color: 'var(--text3)', marginBottom: 12 }}>Single filer</div>
              <FieldRow label="Phase-out start ($)" fieldKey="iraDeductionPhaseoutSingleLo" type="dollar" inputs={inputs} update={update} />
              <FieldRow label="Phase-out end ($)"   fieldKey="iraDeductionPhaseoutSingleHi" type="dollar" inputs={inputs} update={update} />
              <div style={{ fontSize: 13, color: 'var(--text3)', marginTop: 16, marginBottom: 12 }}>Married Filing Jointly</div>
              <FieldRow label="Phase-out start ($)" fieldKey="iraDeductionPhaseoutMFJLo" type="dollar" inputs={inputs} update={update} />
              <FieldRow label="Phase-out end ($)"   fieldKey="iraDeductionPhaseoutMFJHi" type="dollar" inputs={inputs} update={update} />
              <div style={{ fontSize: 13, color: 'var(--text3)', marginTop: 16, marginBottom: 12 }}>Married Filing Jointly — spouse covered, owner not</div>
              <FieldRow label="Phase-out start ($)" fieldKey="iraDeductionPhaseoutSpousalMFJLo" type="dollar" inputs={inputs} update={update} />
              <FieldRow label="Phase-out end ($)"   fieldKey="iraDeductionPhaseoutSpousalMFJHi" type="dollar" inputs={inputs} update={update} />
              <Hint>Only applies when the IRA owner is covered by a workplace retirement plan (set per-person on the Inputs tab) — a separate rule from the Roth phase-out bands on the next step. An owner who is not covered but whose spouse is uses the separate, higher spousal band above; neither spouse covered is fully deductible at any income.</Hint>
            </div>
          )}

          {/* ── Step 1: Roth phase-out bands ── */}
          {!isSplash && step === 1 && (
            <div>
              <StepIntro>{STEPS[1].intro}</StepIntro>
              <SectionLabel>Roth IRA income phase-out bands</SectionLabel>
              <div style={{ fontSize: 13, color: 'var(--text3)', marginBottom: 12 }}>Single filer</div>
              <FieldRow label="Phase-out start ($)" fieldKey="rothPhaseoutSingleLo" type="dollar" inputs={inputs} update={update} />
              <FieldRow label="Phase-out end ($)"   fieldKey="rothPhaseoutSingleHi" type="dollar" inputs={inputs} update={update} />
              <div style={{ fontSize: 13, color: 'var(--text3)', marginTop: 16, marginBottom: 12 }}>Married Filing Jointly</div>
              <FieldRow label="Phase-out start ($)" fieldKey="rothPhaseoutMFJLo" type="dollar" inputs={inputs} update={update} />
              <FieldRow label="Phase-out end ($)"   fieldKey="rothPhaseoutMFJHi" type="dollar" inputs={inputs} update={update} />
              <Hint>Income is pro-rated between start and end. Above the end, Roth contributions are $0.</Hint>
            </div>
          )}

          {/* ── Step 2: Standard deduction & SS wage base ── */}
          {!isSplash && step === 2 && (
            <div>
              <StepIntro>{STEPS[2].intro}</StepIntro>
              <SectionLabel>Standard deduction & SS wage base</SectionLabel>
              <FieldRow label="Standard deduction — MFJ ($)"    fieldKey="stdDeductionMFJ"    type="dollar" inputs={inputs} update={update} />
              <FieldRow label="Standard deduction — Single ($)" fieldKey="stdDeductionSingle" type="dollar" inputs={inputs} update={update} />
              <FieldRow label="Additional deduction age 65+, per spouse — MFJ ($)" fieldKey="stdDeductionAgedAddlMFJ" type="dollar" inputs={inputs} update={update} />
              <FieldRow label="Additional deduction age 65+ — Single ($)" fieldKey="stdDeductionAgedAddlSingle" type="dollar" inputs={inputs} update={update} />
              <Hint>Subtracted from AGI before applying tax brackets. Usually increases with inflation each year.</Hint>
              <div style={{ marginTop: 16 }} />
              <FieldRow label="SS wage base ($)" fieldKey="ssWageBase" type="dollar" inputs={inputs} update={update} />
              <Hint>The maximum earnings subject to Social Security payroll tax (6.2%). Announced each October.</Hint>
            </div>
          )}

          {/* ── Step 3: MFJ tax brackets ── */}
          {!isSplash && step === 3 && (
            <div>
              <StepIntro>{STEPS[3].intro}</StepIntro>
              <SectionLabel>Federal tax brackets — Married Filing Jointly</SectionLabel>
              <div style={{ fontSize: 13, color: 'var(--text3)', marginBottom: 14, lineHeight: 1.5 }}>
                Enter the upper income threshold for each rate (where that bracket ends). The 37% bracket has no ceiling.
              </div>
              {BRACKET_RATE_LABELS.map((label, i) => (
                <BracketField
                  key={i}
                  label={`${label} bracket ceiling ($)`}
                  value={mfjBrackets[i]}
                  index={i}
                  array={mfjBrackets}
                  fieldKey="taxBracketsMFJ"
                  update={update}
                />
              ))}
              <div style={{ fontSize: 12, color: 'var(--text3)', marginTop: 8 }}>37% bracket — no ceiling (applies to all income above the 35% threshold)</div>

              <div style={{ marginTop: 20 }} />
              <SectionLabel>LTCG breakpoints — Married Filing Jointly</SectionLabel>
              <div style={{ fontSize: 13, color: 'var(--text3)', marginBottom: 14, lineHeight: 1.5 }}>
                Long-term capital gains stack on top of ordinary income and are taxed 0/15/20% depending on where they land.
              </div>
              {(['0%→15% breakpoint ($)', '15%→20% breakpoint ($)'] as const).map((label, i) => (
                <BracketField
                  key={i}
                  label={label}
                  value={ltcgMfjBrackets[i]}
                  index={i}
                  array={ltcgMfjBrackets}
                  fieldKey="ltcgBracketsMFJ"
                  update={update}
                />
              ))}
            </div>
          )}

          {/* ── Step 4: Single tax brackets ── */}
          {!isSplash && step === 4 && (
            <div>
              <StepIntro>{STEPS[4].intro}</StepIntro>
              <SectionLabel>Federal tax brackets — Single</SectionLabel>
              <div style={{ fontSize: 13, color: 'var(--text3)', marginBottom: 14, lineHeight: 1.5 }}>
                Enter the upper income threshold for each rate. Single ceilings are roughly half the MFJ values.
              </div>
              {BRACKET_RATE_LABELS.map((label, i) => (
                <BracketField
                  key={i}
                  label={`${label} bracket ceiling ($)`}
                  value={singleBrackets[i]}
                  index={i}
                  array={singleBrackets}
                  fieldKey="taxBracketsSingle"
                  update={update}
                />
              ))}
              <div style={{ fontSize: 12, color: 'var(--text3)', marginTop: 8 }}>37% bracket — no ceiling</div>

              <div style={{ marginTop: 20 }} />
              <SectionLabel>LTCG breakpoints — Single</SectionLabel>
              <div style={{ fontSize: 13, color: 'var(--text3)', marginBottom: 14, lineHeight: 1.5 }}>
                Single breakpoints are roughly half the MFJ values.
              </div>
              {(['0%→15% breakpoint ($)', '15%→20% breakpoint ($)'] as const).map((label, i) => (
                <BracketField
                  key={i}
                  label={label}
                  value={ltcgSingleBrackets[i]}
                  index={i}
                  array={ltcgSingleBrackets}
                  fieldKey="ltcgBracketsSingle"
                  update={update}
                />
              ))}
            </div>
          )}

          {/* ── Step 5: ACA & IRMAA ── */}
          {!isSplash && step === 5 && (
            <div>
              <StepIntro>{STEPS[5].intro}</StepIntro>
              <SectionLabel>ACA Federal Poverty Level</SectionLabel>
              <FieldRow label="FPL base — 1-person household ($)"       fieldKey="acaFPLBase"      type="dollar" inputs={inputs} update={update} />
              <FieldRow label="FPL increment per additional person ($)"  fieldKey="acaFPLPerPerson" type="dollar" inputs={inputs} update={update} />
              <Hint>FPL = base + (household size − 1) × increment. Sets your subsidy eligibility thresholds.</Hint>

              <div style={{ marginTop: 20 }} />
              <SectionLabel>ACA Applicable Percentage Table</SectionLabel>
              <div style={{ fontSize: 13, color: 'var(--text3)', marginBottom: 14, lineHeight: 1.5 }}>
                Maximum share of income a household pays toward the benchmark premium, by FPL band. The four interior bands ramp linearly between the values you enter here.
              </div>
              {([
                'Below 100% FPL', '100–133% FPL (flat)', '133% FPL (ramp start)', '150% FPL (ramp end)',
                '200% FPL (ramp end)', '250% FPL (ramp end)', '300–400% FPL (flat)', 'Above 400% FPL',
              ] as const).map((label, i) => (
                <div key={i} style={{ display: 'flex', alignItems: 'center', gap: 12, marginBottom: 8 }}>
                  <div style={{ flex: 1, fontSize: 13, color: 'var(--text2)' }}>{label}</div>
                  <input
                    type="text"
                    defaultValue={(inputs.acaCapPcts[i] * 100).toFixed(2)}
                    onBlur={e => {
                      const num = parseFloat(e.target.value)
                      if (!isNaN(num) && num >= 0) {
                        const next = [...inputs.acaCapPcts] as typeof inputs.acaCapPcts
                        next[i] = num / 100
                        update('acaCapPcts', next)
                      }
                    }}
                    style={{ width: 120, padding: '5px 8px', fontSize: 13, background: 'var(--bg3)', border: '1px solid var(--border)', borderRadius: 4, color: 'var(--text)', textAlign: 'right' }}
                  />
                </div>
              ))}
              <Hint>Enter as a percent (e.g. 2.10 for 2.10%). IRS Rev. Proc. — re-indexed every year regardless of whether ARP-style enhancements are in effect.</Hint>
              <SectionLabel>IRMAA thresholds — Married Filing Jointly</SectionLabel>
              {([0, 1, 2, 3, 4] as const).map(i => (
                <div key={i} style={{ display: 'flex', alignItems: 'center', gap: 12, marginBottom: 8 }}>
                  <div style={{ flex: 1, fontSize: 13, color: 'var(--text2)' }}>Tier {i + 1} threshold ($)</div>
                  <input
                    type="text"
                    defaultValue={inputs.irmaaMFJThresholds[i]}
                    onBlur={e => {
                      const num = parseFloat(e.target.value.replace(/[^0-9.]/g, ''))
                      if (!isNaN(num)) {
                        const next = [...inputs.irmaaMFJThresholds] as [number, number, number, number, number]
                        next[i] = num
                        update('irmaaMFJThresholds', next)
                      }
                    }}
                    style={{ width: 120, padding: '5px 8px', fontSize: 13, background: 'var(--bg3)', border: '1px solid var(--border)', borderRadius: 4, color: 'var(--text)', textAlign: 'right' }}
                  />
                </div>
              ))}

              <div style={{ marginTop: 16 }} />
              <SectionLabel>IRMAA thresholds — Single</SectionLabel>
              {([0, 1, 2, 3, 4] as const).map(i => (
                <div key={i} style={{ display: 'flex', alignItems: 'center', gap: 12, marginBottom: 8 }}>
                  <div style={{ flex: 1, fontSize: 13, color: 'var(--text2)' }}>Tier {i + 1} threshold ($)</div>
                  <input
                    type="text"
                    defaultValue={inputs.irmaaSingleThresholds[i]}
                    onBlur={e => {
                      const num = parseFloat(e.target.value.replace(/[^0-9.]/g, ''))
                      if (!isNaN(num)) {
                        const next = [...inputs.irmaaSingleThresholds] as [number, number, number, number, number]
                        next[i] = num
                        update('irmaaSingleThresholds', next)
                      }
                    }}
                    style={{ width: 120, padding: '5px 8px', fontSize: 13, background: 'var(--bg3)', border: '1px solid var(--border)', borderRadius: 4, color: 'var(--text)', textAlign: 'right' }}
                  />
                </div>
              ))}

              <div style={{ marginTop: 16 }} />
              <SectionLabel>IRMAA Part B surcharges (monthly per person)</SectionLabel>
              {(['Base', 'Tier 1', 'Tier 2', 'Tier 3', 'Tier 4', 'Tier 5'] as const).map((label, i) => (
                <div key={i} style={{ display: 'flex', alignItems: 'center', gap: 12, marginBottom: 8 }}>
                  <div style={{ flex: 1, fontSize: 13, color: 'var(--text2)' }}>{label} ($)</div>
                  <input
                    type="text"
                    defaultValue={inputs.irmaaPartBSurcharges[i]}
                    onBlur={e => {
                      const num = parseFloat(e.target.value.replace(/[^0-9.]/g, ''))
                      if (!isNaN(num)) {
                        const next = [...inputs.irmaaPartBSurcharges] as [number, number, number, number, number, number]
                        next[i] = num
                        update('irmaaPartBSurcharges', next)
                      }
                    }}
                    style={{ width: 120, padding: '5px 8px', fontSize: 13, background: 'var(--bg3)', border: '1px solid var(--border)', borderRadius: 4, color: 'var(--text)', textAlign: 'right' }}
                  />
                </div>
              ))}

              <div style={{ marginTop: 16 }} />
              <SectionLabel>IRMAA Part D surcharges (monthly per person)</SectionLabel>
              {(['Base', 'Tier 1', 'Tier 2', 'Tier 3', 'Tier 4', 'Tier 5'] as const).map((label, i) => (
                <div key={i} style={{ display: 'flex', alignItems: 'center', gap: 12, marginBottom: 8 }}>
                  <div style={{ flex: 1, fontSize: 13, color: 'var(--text2)' }}>{label} ($)</div>
                  <input
                    type="text"
                    defaultValue={inputs.irmaaPartDSurcharges[i]}
                    onBlur={e => {
                      const num = parseFloat(e.target.value.replace(/[^0-9.]/g, ''))
                      if (!isNaN(num)) {
                        const next = [...inputs.irmaaPartDSurcharges] as [number, number, number, number, number, number]
                        next[i] = num
                        update('irmaaPartDSurcharges', next)
                      }
                    }}
                    style={{ width: 120, padding: '5px 8px', fontSize: 13, background: 'var(--bg3)', border: '1px solid var(--border)', borderRadius: 4, color: 'var(--text)', textAlign: 'right' }}
                  />
                </div>
              ))}
            </div>
          )}

          {/* ── Step 6: Investment assumptions ── */}
          {!isSplash && step === 6 && (
            <div>
              <StepIntro>{STEPS[6].intro}</StepIntro>
              <SectionLabel>Investment assumptions</SectionLabel>
              <div style={{ fontSize: 13, color: 'var(--text3)', marginBottom: 12 }}>
                These don't change annually by law, but are worth reviewing each year.
              </div>
              <FieldRow label="Nominal return — accumulation (%)"  fieldKey="returnAccum"  type="pct" inputs={inputs} update={update} />
              <FieldRow label="Nominal return — retirement (%)"    fieldKey="returnRetire" type="pct" inputs={inputs} update={update} />
              <FieldRow label="Long-run inflation rate (%)"        fieldKey="inflation"    type="pct" inputs={inputs} update={update} />
              <Hint>LTCG is no longer a flat assumed rate — it's computed automatically from the real 0/15/20% breakpoints set in the tax bracket steps above, stacked on top of that year's ordinary income.</Hint>
            </div>
          )}

          {/* ── Step 7: State income tax ── */}
          {!isSplash && step === 7 && (
            <div>
              <StepIntro>{STEPS[7].intro}</StepIntro>
              <SectionLabel>State income tax</SectionLabel>
              {!isStateTaxSnapshot(inputs.stateTaxSelection) && (
                <div style={{ fontSize: 13, color: 'var(--text3)', marginBottom: 12, lineHeight: 1.5 }}>
                  {inputs.stateTaxSelection === 'custom'
                    ? 'You are on a flat rate. Pick your state to tax income by its actual brackets and deduction, and to tax Roth conversions and capital gains.'
                    : 'Pick your state to tax income by its actual brackets and deduction. Until you do, income is taxed at the flat rate shown below.'}
                </div>
              )}
              <StateTaxSelect inputs={inputs} update={update} />
              {isStateTaxSnapshot(inputs.stateTaxSelection) && (
                <StateTaxEditor snapshot={inputs.stateTaxSelection} update={update} />
              )}
            </div>
          )}

          {/* ── Step 8: HSA Contribution Limits ── */}
          {!isSplash && step === 8 && (
            <div>
              <StepIntro>{STEPS[8].intro}</StepIntro>
              <SectionLabel>HSA contribution limits</SectionLabel>
              <FieldRow label="HSA self-only annual limit ($)" fieldKey="irsHsaSelfLimit" type="dollar" inputs={inputs} update={update} />
              <FieldRow label="HSA family annual limit ($)" fieldKey="irsHsaFamilyLimit" type="dollar" inputs={inputs} update={update} />
              <FieldRow label="HSA catch-up limit, age 55+ ($)" fieldKey="irsHsaCatchupLimit" type="dollar" inputs={inputs} update={update} />
              <Hint>Self-only coverage is never shared between spouses — each gets their own independent limit. Family coverage is one shared pool, split however you choose, plus each spouse's own (non-transferable) catch-up. Coverage type itself is set on the Inputs tab, alongside your HSA contributions.</Hint>
            </div>
          )}

          {/* ── Step 9: Self-Employed Plan Limits ── */}
          {!isSplash && step === 9 && (
            <div>
              <StepIntro>{STEPS[9].intro}</StepIntro>
              <SectionLabel>SIMPLE IRA contribution limits</SectionLabel>
              <FieldRow label="SIMPLE IRA base limit ($)" fieldKey="irsSimpleLimit" type="dollar" inputs={inputs} update={update} />
              <Hint>Standard SIMPLE IRA elective-deferral limit. Statutorily distinct from the 401(k) limit on step 1 — not the same figure.</Hint>
              <FieldRow label="SIMPLE IRA catch-up, age 50+ ($)" fieldKey="irsSimpleCatchupLimit" type="dollar" inputs={inputs} update={update} />
              <Hint>Standard age-50+ catch-up. Replaced (not stacked) by the ages-60-63 catch-up below for that age band.</Hint>
              <FieldRow label="SIMPLE IRA super catch-up, age 60–63 ($)" fieldKey="irsSimpleSuperCatchupLimit" type="dollar" inputs={inputs} update={update} />
              <Hint>SECURE 2.0 enhanced catch-up for ages 60–63 only — replaces the standard catch-up above rather than adding to it.</Hint>
              <div style={{ marginTop: 16 }} />
              <SectionLabel>§401(a)(17) annual compensation limit</SectionLabel>
              <FieldRow label="Compensation limit ($)" fieldKey="irs401aSeventeenLimit" type="dollar" inputs={inputs} update={update} />
              <Hint>Caps the net self-employment earnings figure a SEP-IRA's (and Solo 401(k) profit-sharing's) contribution percentage is applied to, before the §415(c) dollar limit (step 1) is applied a second time.</Hint>
            </div>
          )}

          {/* ── Step 10: Done ── */}
          {!isSplash && step === 10 && (
            <div style={{ textAlign: 'center', padding: '24px 0' }}>
              <div style={{ fontSize: 32, marginBottom: 12 }}>✓</div>
              <div style={{ fontWeight: 600, fontSize: 16, marginBottom: 8 }}>{year} update complete</div>
              <div style={{ fontSize: 13, color: 'var(--text3)', lineHeight: 1.9, maxWidth: 360, margin: '0 auto', textAlign: 'left' }}>
                <div>401k limit: <span style={{ color: 'var(--accent)', fontFamily: 'var(--mono)' }}>{fmt$(inputs.irs401kLimit)}</span></div>
                <div>IRA (Trad + Roth) limit: <span style={{ color: 'var(--accent)', fontFamily: 'var(--mono)' }}>{fmt$(inputs.irsIraLimit)}</span></div>
                <div>Standard deduction (MFJ): <span style={{ color: 'var(--accent)', fontFamily: 'var(--mono)' }}>{fmt$(inputs.stdDeductionMFJ)}</span></div>
                <div>SS wage base: <span style={{ color: 'var(--accent)', fontFamily: 'var(--mono)' }}>{fmt$(inputs.ssWageBase)}</span></div>
                <div>Roth phase-out (MFJ): <span style={{ color: 'var(--accent)', fontFamily: 'var(--mono)' }}>{fmt$(inputs.rothPhaseoutMFJLo)} – {fmt$(inputs.rothPhaseoutMFJHi)}</span></div>
                <div>ACA FPL base: <span style={{ color: 'var(--accent)', fontFamily: 'var(--mono)' }}>{fmt$(inputs.acaFPLBase)}</span></div>
                <div>HSA family limit: <span style={{ color: 'var(--accent)', fontFamily: 'var(--mono)' }}>{fmt$(inputs.irsHsaFamilyLimit)}</span></div>
                <div>SIMPLE IRA limit: <span style={{ color: 'var(--accent)', fontFamily: 'var(--mono)' }}>{fmt$(inputs.irsSimpleLimit)}</span></div>
              </div>
              <div style={{ marginTop: 20, fontSize: 12, color: 'var(--text3)', lineHeight: 1.7 }}>
                All projections will reflect these values immediately.
              </div>
              <div style={{ marginTop: 20 }}>
                <StepIntro>{STEPS[TOTAL - 1].intro}</StepIntro>
              </div>
            </div>
          )}

          {/* ── Official sources for the current step ── */}
          {!isSplash && stepSources.length > 0 && (
            <div style={{ marginTop: 16, paddingTop: 10, borderTop: '1px solid var(--border)' }}>
              <div style={{ fontSize: 11, fontWeight: 600, color: 'var(--text3)', textTransform: 'uppercase', letterSpacing: '0.05em' }}>
                Where to find the official numbers
              </div>
              {stepSources.map(s => (
                <Source key={s.url} href={s.url}>{s.label}</Source>
              ))}
            </div>
          )}
        </div>

        {/* ── Navigation ── */}
        {!isSplash && (
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginTop: 24, paddingTop: 16, borderTop: '1px solid var(--border)' }}>
            <button
              onClick={step === 0 ? () => setStarted(false) : back}
              className="btn"
              style={{ opacity: 0.7 }}
            >
              ← Back
            </button>
            {step < TOTAL - 1
              ? <button onClick={next} className="btn primary">Next →</button>
              : <button onClick={() => { update('lastAnnualUpdateYear', year); onDismiss() }} className="btn primary">Done</button>
            }
          </div>
        )}
      </div>
    </div>
  )
}
