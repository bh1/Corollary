import React, { useState, useEffect } from 'react'
import { ToggleRow as UIToggleRow } from '@corollary/ui'
import { getSetupMissing, getSetupWarning, gapItemText, gapItemImplication } from '../utils/planWarnings'
import { KeyListView } from '../tabs/inputs/SectionView'
import { ValidationWarning } from '../tabs/inputs/shared'
import { INPUT_GROUPS, enabledPersons, personKey, type InputKey, type PersonSuffix } from '../tabs/inputs/sections'
import { fmtApprox, fmtK, fmtWholePct } from '../format/index'
import { atRate } from '../utils/targetText'
import { BEFORE_SS } from '../utils/terms'
import type { FireInputs } from '../types/index'
import type { FireStore } from '../types/index'
import { AVERAGE_COUPLE_PRESET } from '../state/defaults'
import { isSampleDerived } from '../state/replacePlan'
import { useInputsStore } from '../state/store'
import { personsWithGaps, type GapSectionId } from '../utils/planGaps'
import { fireTargetToday, sumAllAccounts } from '../calc/engine'
import { seppIsOn } from '../calc/tax'
import { yearOf } from '../utils/calendar'
import { visibleTourSteps } from './tourSteps'
import { hasEnteredPlan } from '../tabs/inputs/shared'
import { WIZARD_STEP_KEY, clearSetupProgress, markSetupComplete, setupProgress } from '../utils/setupProgress'
import { SetupBenefits } from './SetupBenefits'
import { Dialog, StepDots, StepFooter } from './Dialog'

interface StepProps {
  inputs: FireInputs
  update: FireStore['update']
}

interface SetupWizardProps extends StepProps {
  onComplete: () => void
  onCompleteToTab: (tab: string, targetId?: string) => void
  onDismiss: () => void
  onGoToInputs: () => void
  onOpenInputsSection: (sectionId: string) => void
  onStartTour: () => void
  loadPreset: FireStore['loadPreset']
  reset: FireStore['reset']
}

// ── Step manifest ─────────────────────────────────────────────────────────────

interface CoreStepMeta {
  id: string
  title: string
  household?: InputKey[]
  /** One row each, with a column per person. */
  person?: PersonSuffix[]
  /** More person rows, behind a button until one holds a value. */
  moreRows?: { label: string; keys: PersonSuffix[] }
  intro: string
  warningKey?: string
}

// The same five steps with or without a partner: person keys get a column
// for each person when p2Enabled is on. Everything else lives in the Inputs tab.
export const CORE_STEPS: CoreStepMeta[] = [
  { id: 'about-you', title: 'You & your partner',
    household: ['p2Enabled'],
    person: ['Name', 'BirthYear', 'RetireAge', 'LifeExp'],
    intro: "Starting with who's in the plan. Your age and target retirement age set how many years you have left to save; life expectancy sets how many years the money has to last. Planning with a partner? Their details go in the column with their name.",
    warningKey: 'about-you' },
  { id: 'your-income', title: 'Income',
    person: ['Salary'],
    intro: "Salary sets how much you can put away each year, and the 401(k) rate on the next step is a share of it. If it varies a lot, a middle estimate works fine." },
  { id: 'your-savings', title: 'Savings',
    person: ['Trad401kBalance', 'TradIraBalance', 'RothIraBalance', 'TaxableBalance', 'CashBalance', 'ContribRate', 'Match'],
    moreRows: { label: 'Add Roth 401(k) or HSA', keys: ['Roth401kBalance', 'HsaBalance'] },
    intro: "Where are you right now, savings-wise? Ballpark balances beat blanks: the projection compounds forward from whatever you enter. Your 401(k) rate and employer match set how fast those balances grow until you retire.",
    warningKey: 'savings' },
  { id: 'retirement-target', title: 'Spending, target & state',
    household: ['currentAnnualSpend', 'annualSpend', 'swr', 'stateTaxSelection'],
    intro: 'What you spend now, what you expect to spend once retired, and your state.',
    warningKey: 'fire-target' },
  { id: 'benefits', title: 'Social Security & healthcare',
    intro: 'What comes in from Social Security, and what health insurance costs. Rough figures are fine, and you can skip either.',
    warningKey: 'benefits' },
]

const LEGACY_STEP_IDS: Record<string, string> = {
  'add-partner': 'about-you',
  'partner-income': 'your-income',
  'partner-savings': 'your-savings',
  'your-contributions': 'your-savings',
  'partner-contributions': 'your-savings',
  'investment-assumptions': 'retirement-target',
}

/** Maps a saved `setupWizardStep`, possibly from the older 10-step Core, to a current step id. */
export function resolveSavedStep(saved: string | null): string | null {
  if (saved === null) return null
  const id = LEGACY_STEP_IDS[saved] ?? saved
  return CORE_STEPS.some(s => s.id === id) ? id : CORE_STEPS[0].id
}

interface HubCard {
  title: string
  sectionId: string
  /** What to open instead of the section itself: an advanced field key, so its hidden fields show. */
  target?: string
  seppOnly?: true
  doneKeys: (keyof FireInputs)[]
}

// Each card closes the wizard and opens its Inputs section. A card with a `target` opens an
// advanced field instead, so the fields hidden behind "Show more" (Balances' four extra accounts) appear.
export const HUB_CARDS: HubCard[] = [
  { title: 'Social Security', sectionId: 'social-security', doneKeys: ['p1SS', 'p1SSAge', 'p2SS', 'p2SSAge'] },
  { title: 'Healthcare costs', sectionId: 'healthcare', doneKeys: ['p1HCCost', 'p1MedicareCost', 'p2HCCost', 'p2MedicareCost'] },
  { title: 'Life events', sectionId: 'life-expenses',
    doneKeys: ['p1BreakEnabled', 'p2BreakEnabled', 'p1BreakStartAge', 'p2BreakStartAge', 'lifeExpenses', 'windfalls', 'longTermCareEvents', 'p1LifeInsEnabled', 'p2LifeInsEnabled', 'p1LifeInsuranceBenefit', 'p2LifeInsuranceBenefit'] },
  { title: 'Debt & vehicles', sectionId: 'debts', doneKeys: ['p1DebtBalance', 'p2DebtBalance', 'v1LoanBalance'] },
  { title: 'Other retirement accounts', sectionId: 'balances', target: 'p1457bBalance',
    doneKeys: ['p1457bBalance', 'p1Solo401kBalance', 'p1SepIraBalance', 'p1SimpleIraBalance', 'p2457bBalance', 'p2Solo401kBalance', 'p2SepIraBalance', 'p2SimpleIraBalance'] },
  { title: 'Inherited IRAs & deferred comp', sectionId: 'inherited',
    doneKeys: ['p1NqdcDeferrals', 'p1InheritedIraEntries', 'p2NqdcDeferrals', 'p2InheritedIraEntries'] },
  { title: 'Spending phases', sectionId: 'spending', doneKeys: ['spendPhases'] },
  { title: 'Home', sectionId: 'home', doneKeys: ['homeEnabled'] },
  { title: 'Advanced strategies', sectionId: 'roth-strategy', doneKeys: [] },
  { title: '72(t) SEPP', sectionId: 'sepp', seppOnly: true, doneKeys: ['sepp72tEnabled'] },
]

function hasAnyValue(inputs: FireInputs, keys: (keyof FireInputs)[]): boolean {
  return keys.some(k => {
    const v = inputs[k]
    return Array.isArray(v) ? v.length > 0 : Number(v) !== 0
  })
}

// ── Step intro ────────────────────────────────────────────────────────────────

export function StepIntro({ children }: { children: React.ReactNode }): React.JSX.Element {
  return <p className="wz-intro">{children}</p>
}

// ── Helpers ──────────────────────────────────────────────────────────────────

function SectionTitle({ children }: { children: React.ReactNode }): React.JSX.Element {
  return (
    <div style={{
      fontSize: 12,
      fontWeight: 700,
      textTransform: 'uppercase',
      letterSpacing: '.07em',
      color: 'var(--text3)',
      padding: '14px 0 6px',
      borderBottom: '1px solid var(--border)',
      marginBottom: 2,
    }}>
      {children}
    </div>
  )
}

// The Dashboard's own target and balances, so both screens show one funded figure.
function wizardTarget(inputs: FireInputs) {
  const p2on = Number(inputs.p2Enabled) !== 0
  const target = fireTargetToday(inputs)
  const total = sumAllAccounts(inputs, 'p1') + (p2on ? sumAllAccounts(inputs, 'p2') : 0)
  const complete = inputs.swr > 0 && inputs.annualSpend > 0 && inputs.p1RetireAge > 0
  return { target: complete ? target : null, total, pct: complete && total ? total / target : null }
}

function FirePreview({ inputs }: { inputs: FireInputs }): React.JSX.Element | null {
  const { target, total, pct } = wizardTarget(inputs)
  if (target === null) return null

  return (
    <div style={{ textAlign: 'center', margin: '14px 0' }}>
      <div style={{ fontSize: 12, color: 'var(--text3)', textTransform: 'uppercase', letterSpacing: '.07em', marginBottom: 4 }}>Your Retirement Target</div>
      <div className="wizard-fire-number">{fmtApprox(target)}</div>
      <div style={{ fontSize: 12, color: 'var(--text3)', marginTop: 6 }}>
        {BEFORE_SS}, {atRate(inputs)}
      </div>
      {pct !== null && (
        <>
          <div style={{ fontSize: 13, color: 'var(--text2)', marginTop: 8 }}>
            {fmtWholePct(pct)} funded ({fmtK(total)} saved)
          </div>
          <div className="pb" style={{ maxWidth: 280, margin: '8px auto 0' }}>
            <div className="pf" style={{ width: `${Math.min(pct * 100, 100)}%` }} />
          </div>
        </>
      )}
    </div>
  )
}

function RefineCardGrid({
  inputs,
  showSEPP,
  onOpenSection,
}: {
  inputs: FireInputs
  showSEPP: boolean
  onOpenSection: (sectionId: string) => void
}): React.JSX.Element {
  const visible = HUB_CARDS.filter(c => !c.seppOnly || showSEPP)

  function open(card: HubCard) {
    onOpenSection(card.target ?? card.sectionId)
  }

  return (
    <div style={{ textAlign: 'left', marginTop: 28 }}>
      <SectionTitle>Refine your plan</SectionTitle>
      {INPUT_GROUPS.map(group => {
        const order = group.sections.map(s => s.id)
        const cards = visible
          .filter(c => order.includes(c.sectionId))
          .sort((a, b) => order.indexOf(a.sectionId) - order.indexOf(b.sectionId))
        if (cards.length === 0) return null
        return (
          <div key={group.id} style={{ marginBottom: 14 }}>
            <div style={{ fontSize: 12, fontWeight: 600, color: 'var(--text3)', margin: '10px 0 6px' }}>
              {group.label}
            </div>
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(150px, 1fr))', gap: 8 }}>
              {cards.map(card => (
                <button
                  key={card.title}
                  className="btn"
                  style={{ textAlign: 'left', padding: '10px 12px', display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8 }}
                  onClick={() => open(card)}
                >
                  <span style={{ fontSize: 13 }}>
                    {card.title}
                  </span>
                  {hasAnyValue(inputs, card.doneKeys) && <span style={{ fontSize: 11, color: 'var(--accent)' }}>✓</span>}
                </button>
              ))}
            </div>
          </div>
        )
      })}
    </div>
  )
}

// What was skipped on the last step, or left blank: the one place on the hub that says so.
function WorthAddingNext({ inputs, onOpenSection }: { inputs: FireInputs; onOpenSection: (sectionId: string) => void }): React.JSX.Element | null {
  const dismissed = useInputsStore(s => s.ssDismissed)
  const setSsDismissed = useInputsStore(s => s.setSsDismissed)
  const gaps = personsWithGaps(inputs, dismissed)
  if (gaps.length === 0) return null

  return (
    <div style={{ textAlign: 'left', marginTop: 28 }} data-testid="worth-adding-next">
      <SectionTitle>Worth adding next</SectionTitle>
      {gaps.map(g => (
        <div key={g.person} data-person={g.person} style={{ marginTop: 10 }}>
          <div style={{ fontSize: 13, fontWeight: 600, color: 'var(--text2)', marginBottom: 4 }}>{g.name}</div>
          {g.items.map(item => (
            <div key={item.sectionId} data-gap={item.sectionId} style={{ padding: '6px 0 8px', borderBottom: '1px solid var(--border)' }}>
              <button
                className="btn"
                style={{ fontSize: 13, padding: '4px 10px' }}
                onClick={() => onOpenSection(item.sectionId)}
              >
                Add {gapItemText(item)} →
              </button>
              <div style={{ fontSize: 12, color: 'var(--text3)', marginTop: 4, lineHeight: 1.5 }}>{gapItemImplication(item)}</div>
              {item.sectionId === 'social-security' && !item.claimingAgeOnly && (
                <UIToggleRow label="I have no Social Security benefit" checked={false} onChange={next => setSsDismissed(g.person, next)} />
              )}
            </div>
          ))}
        </div>
      ))}
    </div>
  )
}

function TourButton({ onStartTour, hint }: { onStartTour: () => void; hint?: boolean }): React.JSX.Element {
  return (
    <>
      <button
        className="btn"
        style={{ padding: '8px 24px', fontSize: 13, width: '100%', maxWidth: 280, color: 'var(--text2)' }}
        onClick={onStartTour}
      >
        Take a quick tour
      </button>
      {hint && (
        <div style={{ fontSize: 12, color: 'var(--text3)', maxWidth: 280, lineHeight: 1.5 }}>
          {visibleTourSteps().length} short stops showing where things live.
        </div>
      )}
    </>
  )
}

function HubScreen({
  inputs,
  showSEPP,
  onOpenSection,
  onComplete,
  onGoToInputs,
  onStartTour,
}: {
  inputs: FireInputs
  showSEPP: boolean
  onOpenSection: (sectionId: string) => void
  onComplete: () => void
  onGoToInputs: () => void
  onStartTour: () => void
}): React.JSX.Element {
  const cy = yearOf(inputs)
  const { target, total, pct } = wizardTarget(inputs)
  const p1Age = inputs.p1BirthYear > 0 ? cy - inputs.p1BirthYear : 0
  const ytr = p1Age > 0 && inputs.p1RetireAge > 0 ? inputs.p1RetireAge - p1Age : null

  return (
    <div>
      <div style={{ textAlign: 'center' }}>
        {target !== null ? (
          <>
            <div style={{ fontSize: 12, color: 'var(--text3)', textTransform: 'uppercase', letterSpacing: '.07em', marginBottom: 4 }}>
              Your Retirement Target
            </div>
            <div className="wizard-fire-number">{fmtApprox(target)}</div>
            <div style={{ fontSize: 12, color: 'var(--text3)', marginTop: 6 }}>
              {BEFORE_SS}, {atRate(inputs)}
            </div>

            {pct !== null && (
              <div style={{ marginTop: 14 }}>
                <div style={{ fontSize: 13, color: 'var(--text2)', marginBottom: 6 }}>
                  {fmtWholePct(pct)} funded — {fmtK(total)} saved
                </div>
                <div className="pb" style={{ maxWidth: 320, margin: '0 auto' }}>
                  <div className="pf" style={{ width: `${Math.min(pct * 100, 100)}%` }} />
                </div>
              </div>
            )}

            {ytr !== null && (
              <div style={{ marginTop: 10, fontSize: 13, color: 'var(--text2)' }}>
                Target retirement age: {inputs.p1RetireAge}
                {Number(inputs.p2Enabled) !== 0 && inputs.p2Name && inputs.p2RetireAge > 0 && (
                  <span> · {inputs.p2Name} at {inputs.p2RetireAge}</span>
                )}
              </div>
            )}
          </>
        ) : (
          <p style={{ color: 'var(--text3)', fontSize: 13, marginBottom: 12 }}>
            Enter a retirement age, annual spend and withdrawal rate to see your retirement target.
          </p>
        )}
      </div>

      <WorthAddingNext inputs={inputs} onOpenSection={onOpenSection} />

      <RefineCardGrid inputs={inputs} showSEPP={showSEPP} onOpenSection={onOpenSection} />

      <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 10, marginTop: 28 }}>
        <button
          className="btn primary"
          style={{ padding: '10px 32px', fontSize: 14, width: '100%', maxWidth: 280 }}
          onClick={onComplete}
        >
          Go to Dashboard →
        </button>
            <button
              className="btn"
              style={{ padding: '8px 24px', fontSize: 13, width: '100%', maxWidth: 280, color: 'var(--text2)' }}
              onClick={onGoToInputs}
            >
              Review & edit inputs
            </button>
            <div style={{ fontSize: 12, color: 'var(--text3)', maxWidth: 280, lineHeight: 1.5 }}>
              The Inputs tab lets you add more detail or adjust anything you skipped.
            </div>
            <TourButton onStartTour={onStartTour} hint />
      </div>
    </div>
  )
}

// ── Splash screen ─────────────────────────────────────────────────────────────

function StepSplash({
  needsSampleConfirm,
  onLoadSample,
  offerBlank,
  onStartBlank,
  onContinueGuided,
  onContinueAlone,
  onStartTour,
  resumeStepTitle,
  onResume,
  onOpenPlan,
  coreCount,
}: {
  needsSampleConfirm: boolean
  onLoadSample: () => void
  /** The plan is still mostly the sample, so guided setup asks whether to clear it first. */
  offerBlank: boolean
  onStartBlank: () => void
  onContinueGuided: () => void
  onContinueAlone: () => void
  onStartTour: () => void
  resumeStepTitle: string | null
  onResume: () => void
  /** Set once setup is complete: opens Your Plan again. */
  onOpenPlan?: () => void
  coreCount: number
}): React.JSX.Element {
  const [confirmingSample, setConfirmingSample] = useState(false)
  const [askingBlank, setAskingBlank] = useState(false)
  const primaryTaken = !!resumeStepTitle || !!onOpenPlan
  return (
    <div style={{ textAlign: 'center', padding: '8px 0 4px' }}>
      <div style={{ fontSize: 15, fontWeight: 600, color: 'var(--text)', marginBottom: 6 }}>
        Set up your plan
      </div>
      <div style={{ fontSize: 13, color: 'var(--text3)', marginBottom: 20, lineHeight: 1.6 }}>
        {resumeStepTitle
          ? `Welcome back — you left off at "${resumeStepTitle}". Pick up where you stopped, or start over.`
          : onOpenPlan ? 'Your Plan shows your target, what is still blank and what you can refine.'
          : `${coreCount} quick steps get you a real retirement number. Everything else is optional, and you can dig into it afterward.`}
      </div>

      <div style={{ display: 'flex', flexDirection: 'column', gap: 10, maxWidth: 280, margin: '0 auto' }}>
        {resumeStepTitle && (
          <button
            className="btn primary"
            style={{ padding: '10px 0', fontSize: 14, width: '100%' }}
            onClick={onResume}
          >
            Resume where you left off →
          </button>
        )}
        {onOpenPlan && (
          <button className="btn primary" style={{ padding: '10px 0', fontSize: 14, width: '100%' }} onClick={onOpenPlan}>
            Open Your Plan →
          </button>
        )}
        <button
          className={primaryTaken ? 'btn' : 'btn primary'}
          style={{ padding: primaryTaken ? '9px 0' : '10px 0', fontSize: primaryTaken ? 13 : 14, width: '100%' }}
          onClick={() => { if (offerBlank) setAskingBlank(true); else onContinueGuided() }}
        >
          {resumeStepTitle ? 'Start over' : 'Walk me through it'}
        </button>
        {askingBlank && (
          <div role="alertdialog" aria-label="Start with a blank plan" style={{ fontSize: 12, color: 'var(--text2)', lineHeight: 1.5 }}>
            <div style={{ marginBottom: 8 }}>This plan is still mostly the sample. Start with a blank plan? A backup copy of this one is kept.</div>
            <div style={{ display: 'flex', gap: 8 }}>
              <button className="btn primary" style={{ flex: 1, padding: '7px 0', fontSize: 12 }} onClick={onStartBlank}>Start blank</button>
              <button className="btn" style={{ flex: 1, padding: '7px 0', fontSize: 12 }} onClick={onContinueGuided}>Keep these values</button>
            </div>
          </div>
        )}
        <button
          className="btn"
          style={{ padding: '9px 0', fontSize: 13, width: '100%' }}
          onClick={onContinueAlone}
        >
          Just the inputs, please
        </button>
        <TourButton onStartTour={onStartTour} />
        <button
          className="btn"
          style={{ padding: '8px 0', fontSize: 12, width: '100%', color: 'var(--text3)' }}
          onClick={() => { if (needsSampleConfirm) setConfirmingSample(true); else onLoadSample() }}
        >
          Load sample &amp; go to dashboard →
        </button>
        {confirmingSample && (
          <div role="alertdialog" aria-label="Confirm loading the sample" style={{ fontSize: 12, color: 'var(--text2)', lineHeight: 1.5 }}>
            <div style={{ marginBottom: 8 }}>Replace your current plan with the sample scenario? A backup copy of your plan is kept.</div>
            <div style={{ display: 'flex', gap: 8 }}>
              <button className="btn primary" style={{ flex: 1, padding: '7px 0', fontSize: 12 }} onClick={onLoadSample}>Replace my plan</button>
              <button className="btn" style={{ flex: 1, padding: '7px 0', fontSize: 12 }} onClick={() => setConfirmingSample(false)}>Cancel</button>
            </div>
          </div>
        )}
        <div style={{ fontSize: 12, color: 'var(--text3)', lineHeight: 1.5, marginTop: 8 }}>
          Corollary is a planning tool, not financial or tax advice. Projections are estimates; consult a qualified professional before making decisions.
        </div>
      </div>
    </div>
  )
}

// ── Main component ────────────────────────────────────────────────────────────

export function SetupWizard({ inputs, update, onComplete, onCompleteToTab, onDismiss, onGoToInputs, onOpenInputsSection, onStartTour, loadPreset, reset }: SetupWizardProps): React.JSX.Element {
  const [view, setView] = useState<'splash' | 'core' | 'hub'>('splash')
  const [stepIdx, setStepIdx] = useState(0)
  // The step whose blanks have been pointed out: a second Next goes on without them.
  const [askedStep, setAskedStep] = useState<string | null>(null)

  const [moreShown, setMoreShown] = useState(false)
  const [skipped, setSkipped] = useState<ReadonlySet<GapSectionId>>(new Set())
  const ssDismissed = useInputsStore(s => s.ssDismissed)

  const showSEPP = (inputs.p1RetireAge > 0 && inputs.p1RetireAge < 60) || seppIsOn(inputs)

  async function loadSample() {
    try {
      await loadPreset(AVERAGE_COUPLE_PRESET)
    } catch {
      // The banner says why the plan was kept; close the wizard so it can be read.
      onDismiss()
      return
    }
    markSetupComplete()
    onComplete()
  }

  const TOTAL = CORE_STEPS.length
  const meta = CORE_STEPS[stepIdx] ?? null

  function scrollTop() {
    const el = document.querySelector('.wizard-modal-body')
    if (el) (el as HTMLElement).scrollTop = 0
  }

  function goToStep(n: number) {
    setStepIdx(n)
    setAskedStep(null)
    localStorage.setItem(WIZARD_STEP_KEY, CORE_STEPS[n].id)
    scrollTop()
  }

  // Saved progress: only offered while setup is incomplete.
  const progress = setupProgress()
  const savedStep = resolveSavedStep(progress.step)
  const savedStepTitle = CORE_STEPS.find(s => s.id === savedStep)?.title ?? null

  function resumeSaved() {
    setView('core')
    goToStep(Math.max(0, CORE_STEPS.findIndex(s => s.id === savedStep)))
  }

  function startOver() {
    localStorage.removeItem(WIZARD_STEP_KEY)
    setView('core')
    goToStep(0)
  }

  async function startBlank() {
    try {
      await reset()
    } catch {
      // The banner says why the plan was kept; close the wizard so it can be read.
      onDismiss()
      return
    }
    clearSetupProgress()
    setSkipped(new Set())
    setMoreShown(false)
    startOver()
  }

  const missing = meta ? getSetupMissing(meta.id, inputs, { ssDismissed, skipped }) : null
  const showMore = !!meta?.moreRows && (moreShown || hasAnyValue(inputs, meta.moreRows.keys.flatMap(k => enabledPersons(Number(inputs.p2Enabled) !== 0).map(p => personKey(p, k)))))
  const showMissing = missing !== null && askedStep === meta?.id

  function advance() {
    if (missing && !showMissing) {
      setAskedStep(meta!.id)
      return
    }
    if (stepIdx < TOTAL - 1) {
      goToStep(stepIdx + 1)
      return
    }
    markSetupComplete()
    setView('hub')
    scrollTop()
  }

  function back() {
    if (stepIdx > 0) goToStep(stepIdx - 1)
  }

  useEffect(() => {
    const el = document.querySelector('.wizard-modal-body') as HTMLElement | null
    if (!el) return
    const check = () => {
      el.classList.toggle('has-more', el.scrollHeight > el.clientHeight + el.scrollTop + 2)
    }
    check()
    el.addEventListener('scroll', check, { passive: true })
    const ro = new ResizeObserver(check)
    ro.observe(el)
    return () => { el.removeEventListener('scroll', check); ro.disconnect() }
  }, [stepIdx, view])

  return (
    <Dialog
      title={view === 'core' && meta ? meta.title : view === 'hub' ? 'Your Plan' : ''}
      sub={view === 'core' && meta ? `Step ${stepIdx + 1} of ${TOTAL}` : undefined}
      label="Guided setup"
      outsideCloses={false}
      onClose={onDismiss}
    >
        {view === 'core' && <StepDots count={TOTAL} step={stepIdx} />}

        <div className="wizard-modal-body" style={{ overflowY: 'auto', maxHeight: '52vh', paddingRight: 4 }}>
          {view === 'splash' && (
            <StepSplash
              needsSampleConfirm={hasEnteredPlan(inputs)}
              onLoadSample={() => { void loadSample() }}
              offerBlank={isSampleDerived(inputs)}
              onStartBlank={() => { void startBlank() }}
              onContinueGuided={startOver}
              onContinueAlone={() => { markSetupComplete(); onGoToInputs() }}
              onStartTour={onStartTour}
              resumeStepTitle={savedStepTitle}
              onResume={resumeSaved}
              onOpenPlan={progress.complete ? () => setView('hub') : undefined}
              coreCount={CORE_STEPS.length}
            />
          )}
          {view === 'core' && meta && (
            <>
              <StepIntro>{meta.intro}</StepIntro>
              <KeyListView
                household={meta.household}
                person={[...(meta.person ?? []), ...(showMore ? meta.moreRows!.keys : [])]}
                inputs={inputs}
                update={update}
                onNav={(tab, targetId) => { markSetupComplete(); onCompleteToTab(tab, targetId) }}
              />
              {meta.moreRows && !showMore && (
                <button type="button" className="btn" style={{ marginTop: 12 }} onClick={() => setMoreShown(true)}>{meta.moreRows.label}</button>
              )}
              {meta.id === 'benefits' && (
                <SetupBenefits inputs={inputs} update={update} skipped={skipped} onSkip={(id, skip) => setSkipped(prev => {
                  const next = new Set(prev)
                  if (skip) next.add(id)
                  else next.delete(id)
                  return next
                })} />
              )}
              {/* The first target shown waits for the two answers that move it most. */}
              {meta.id === 'benefits' && !missing && <FirePreview inputs={inputs} />}
              {meta.warningKey && !showMissing && (() => {
                const warning = getSetupWarning(meta.warningKey, inputs)
                return warning ? <ValidationWarning warnings={[warning]} /> : null
              })()}
            </>
          )}
          {view === 'hub' && (
            <HubScreen
              inputs={inputs}
              showSEPP={showSEPP}
              onOpenSection={onOpenInputsSection}
              onComplete={onComplete}
              onGoToInputs={onGoToInputs}
              onStartTour={onStartTour}
            />
          )}
        </div>

        {/* Outside the scrolling fields, so it is seen whatever is on screen. */}
        {view === 'core' && showMissing && <div role="status"><ValidationWarning warnings={[missing]} /></div>}
        {view === 'core' && (
          <StepFooter onBack={stepIdx > 0 ? back : undefined} onCancel={onDismiss} cancelLabel="Finish later">
            <button className="btn primary" onClick={advance}>
              {showMissing ? 'Continue anyway →' : stepIdx === TOTAL - 1 ? 'See your plan →' : 'Next →'}
            </button>
          </StepFooter>
        )}
    </Dialog>
  )
}
