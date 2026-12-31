import React, { useMemo, useState } from 'react'
import { createPortal } from 'react-dom'
import { fraFor, ownBenefitFactor, rescaleSSBenefit } from '../calc/engine'
import { fmt$ } from '../format/index'
import { openExternal } from '../trace/sources'
import { SS_STATEMENT_NOTE } from '../tabs/inputFields'
import { toAnnual, toMonthly } from '../utils/monthly'
import { ItemField } from './ItemField'
import type { FireInputs, FireStore } from '../types/index'
import { Dialog, StepDots, StepFooter } from './Dialog'

const STEPS = ['Estimate', 'Benefits', 'Review'] as const

export const SSA_LINKS = {
  myAccount: 'https://www.ssa.gov/myaccount/',
  quickCalc: 'https://www.ssa.gov/OACT/quickcalc/',
}

const MIN_CLAIM_AGE = 62
const MAX_CLAIM_AGE = 70

const clampAge = (n: number): number => Math.min(MAX_CLAIM_AGE, Math.max(MIN_CLAIM_AGE, Math.round(n) || MIN_CLAIM_AGE))

/** A yearly benefit and the claiming age it was entered for. */
interface Entered { annual: number; age: number }
/** The entered benefit restated for the age now on screen; unchanged at the age it was entered for. */
const annualAt = (e: Entered, age: number, fra: number): number =>
  age === e.age ? e.annual : rescaleSSBenefit(e.annual, e.age, age, fra)

function ExternalLink({ url, children }: { url: string; children: React.ReactNode }): React.JSX.Element {
  return (
    <button type="button" className="btn sm" onClick={() => openExternal(url)}>{children}</button>
  )
}

export function SsSetupButton({ inputs, update }: { inputs: FireInputs; update: FireStore['update'] }): React.JSX.Element {
  const [open, setOpen] = useState(false)
  return (
    <>
      <button type="button" className="btn sm lg-setup" onClick={() => setOpen(true)}>Guided Social Security setup</button>
      {open && createPortal(<SsSetup inputs={inputs} update={update} onClose={() => setOpen(false)} />, document.body)}
    </>
  )
}

export function SsSetup({ inputs, update, onClose }: { inputs: FireInputs; update: FireStore['update']; onClose: () => void }): React.JSX.Element {
  const p2on = inputs.p2Enabled !== 0
  const [step, setStep] = useState(0)
  const [age1, setAge1] = useState(inputs.p1SSAge || 67)
  const [age2, setAge2] = useState(inputs.p2SSAge || 67)
  const [entered1, setEntered1] = useState<Entered>({ annual: inputs.p1SS || 0, age: inputs.p1SSAge || 67 })
  const [entered2, setEntered2] = useState<Entered>({ annual: inputs.p2SS || 0, age: inputs.p2SSAge || 67 })

  const people = useMemo(() => [
    { key: 'p1' as const, name: inputs.p1Name, age: age1, setAge: setAge1, annual: annualAt(entered1, age1, fraFor(inputs, 'p1')), setMo: (mo: number) => setEntered1({ annual: toAnnual(mo), age: age1 }), fra: fraFor(inputs, 'p1'), nowAge: inputs.p1SSAge, nowAnnual: inputs.p1SS },
    ...(p2on ? [{ key: 'p2' as const, name: inputs.p2Name, age: age2, setAge: setAge2, annual: annualAt(entered2, age2, fraFor(inputs, 'p2')), setMo: (mo: number) => setEntered2({ annual: toAnnual(mo), age: age2 }), fra: fraFor(inputs, 'p2'), nowAge: inputs.p2SSAge, nowAnnual: inputs.p2SS }] : []),
  ], [inputs, p2on, age1, age2, entered1, entered2])

  function apply() {
    // Only what was edited is written, so applying an unchanged screen leaves the plan as it was
    // (no cents drift from the monthly rounding, and a claiming age stays unset while there is no benefit).
    for (const p of people) {
      // A benefit with no claiming age would be paid from today, so the age on screen is saved with it.
      const ageMoved = p.age !== (p.nowAge || 67) || (!p.nowAge && p.annual > 0)
      // The age goes first: saving it rescales the stored benefit, and the amount on screen then replaces that.
      if (ageMoved) update(`${p.key}SSAge`, clampAge(p.age))
      if (p.annual !== (p.nowAnnual || 0) || (ageMoved && p.annual > 0)) update(`${p.key}SS`, p.annual)
    }
    onClose()
  }

  return (
    <Dialog title="Guided Social Security setup" sub={`Step ${step + 1} of ${STEPS.length} — ${STEPS[step]}`} label="Guided Social Security setup" maxWidth={560} onClose={onClose}>
        <StepDots count={STEPS.length} step={step} />

        <div className="wizard-modal-body" style={{ overflowY: 'auto', flex: 1 }}>
          {step === 0 && (
            <div>
              <p className="wz-intro">Your Social Security Statement shows the monthly benefit at each claiming age, worked out from your own earnings record. That is the one number to look up.</p>
              <ol style={{ fontSize: 13, color: 'var(--text2)', lineHeight: 1.6, margin: '0 0 12px', paddingLeft: 20 }}>
                <li>Sign in to your <strong>my Social Security</strong> account on ssa.gov and open <strong>Your Social Security Statement</strong>.</li>
                <li>Find the monthly amount for the age you plan to claim: 62, your full retirement age, or 70.</li>
                <li>Each person needs their own account. No account? The quick calculator gives a rough figure from your earnings.</li>
              </ol>
              <div style={{ display: 'flex', gap: 8, marginBottom: 12 }}>
                <ExternalLink url={SSA_LINKS.myAccount}>my Social Security account</ExternalLink>
                <ExternalLink url={SSA_LINKS.quickCalc}>SSA Quick Calculator</ExternalLink>
              </div>
              <div className="note">The statement's dollars are in today's terms, which is what this plan uses. {SS_STATEMENT_NOTE}</div>
            </div>
          )}

          {step === 1 && (
            <div>
              <p className="wz-intro">Enter each person's monthly benefit at the age they plan to claim. Your own worker benefit only: a spousal top-up is worked out for you.</p>
              {people.map(p => {
                const age = clampAge(p.age)
                const factor = ownBenefitFactor(age, p.fra)
                return (
                  <div key={p.key} style={{ marginBottom: 14 }}>
                    <ItemField label={`${p.name} — claiming age`} type="num" value={p.age} onChange={v => p.setAge(clampAge(Number(v)))}
                      tip="When you start collecting, from 62 to 70. Not necessarily your Full Retirement Age." />
                    <ItemField label={`${p.name} — monthly benefit at that age ($)`} type="dollar" value={toMonthly(p.annual)} onChange={v => p.setMo(Math.max(0, Number(v) || 0))}
                      tip="The monthly amount your statement shows for the claiming age above. Changing the age rescales it." />
                    <div className="wz-preview">
                      <div>{`${fmt$(p.annual)}/yr`}</div>
                      <div>{`Full retirement age ${p.fra} · claiming at ${age} pays ${Math.round(factor * 1000) / 10}% of the age-${p.fra} amount`}</div>
                    </div>
                  </div>
                )
              })}
            </div>
          )}

          {step === 2 && (
            <div>
              <p className="wz-intro">These values will be written to your plan. Nothing changes until you apply.</p>
              <div style={{ display: 'grid', gridTemplateColumns: '1fr auto auto', gap: '4px 16px', fontSize: 13, marginBottom: 12 }}>
                <span style={{ color: 'var(--text3)' }}>Field</span><span style={{ color: 'var(--text3)', textAlign: 'right' }}>Now</span><span style={{ color: 'var(--text3)', textAlign: 'right' }}>After</span>
                {people.flatMap(p => [
                  { label: `${p.name} annual benefit`, now: fmt$(p.nowAnnual || 0), next: fmt$(p.annual) },
                  { label: `${p.name} claiming age`, now: String(p.nowAge || '—'), next: String(clampAge(p.age)) },
                ]).map(r => (
                  <React.Fragment key={r.label}>
                    <span>{r.label}</span>
                    <span style={{ textAlign: 'right', fontFamily: 'var(--mono)', color: 'var(--text3)' }}>{r.now}</span>
                    <span style={{ textAlign: 'right', fontFamily: 'var(--mono)', color: r.now === r.next ? 'var(--text)' : 'var(--accent2)', fontWeight: 600 }}>{r.next}</span>
                  </React.Fragment>
                ))}
              </div>
            </div>
          )}
        </div>

        <StepFooter onBack={step > 0 ? () => setStep(step - 1) : undefined} onCancel={onClose}>
          {step < STEPS.length - 1
            ? <button type="button" className="btn primary" onClick={() => setStep(step + 1)}>Next →</button>
            : <button type="button" className="btn primary" onClick={apply}>Apply</button>}
        </StepFooter>
    </Dialog>
  )
}
