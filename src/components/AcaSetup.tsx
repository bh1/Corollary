import React, { useMemo, useState } from 'react'
import { createPortal } from 'react-dom'
import { acaFirstYearIndex, acaStateCodeOf, acaSuggest, calcACASubsidy, calcFPL, calcProjection, acaHouseholdSizeFor, acaMagiIsManual, partnerPlanCanCover, taxableYieldOn, taxableYieldRates, withStateAt } from '../calc/engine'
import { ACA_MEDICAID_FPL, ACA_FPL_CLIFF, MEDICARE_ELIGIBLE_AGE } from '../constants/financial'
import { STATE_INCOME_TAX_TABLE } from '../constants/stateIncomeTax'
import { isCommunityRatedState, isMedicaidExpansionState } from '../constants/acaMedicaidExpansion'
import { checkInputValue } from '../state/sanitize'
import { selectedStateCode } from '../state/stateTaxSnapshot'
import { fmt$, fmtPct } from '../format/index'
import { FieldRow } from './FieldRow'
import { ItemField, ItemToggle } from './ItemField'
import { StateTaxSelect } from './StateTaxSelect'
import { getInputWarnings } from '../utils/planWarnings'
import { householdRows, personRows, type KeyContext } from '../tabs/inputs/keyRenderers'
import { LedgerNames, planPersons } from '../tabs/inputs/ledger/LedgerRow'
import { describeChange } from '../tabs/inputs/ledger/lastChange'
import { REVEAL_ALL, sectionBlocks } from '../tabs/inputs/ledger/rowBlocks'
import { ValidationWarning } from '../tabs/inputs/shared'
import { getSection, isUnderSwitch } from '../tabs/inputs/sections'
import type { BoolNum, FireInputs, FireStore } from '../types/index'
import { Dialog, StepDots, StepFooter } from './Dialog'

const STEPS = ['Household', 'Income', 'Benchmark', 'Review'] as const

const INCOME_SECTIONS = ['roth-strategy', 'bridge'] as const
const INCOME_WINDOWS = [
  ['RothConvertOn', 'RothConvertStartAge', 'RothConvertEndAge'],
  ['BridgeEnabled', 'BridgeStartAge', 'BridgeEndAge'],
] as const

const LINKS = {
  healthcareGov: 'https://www.healthcare.gov/see-plans/',
  kff: 'https://www.kff.org/interactive/subsidy-calculator/',
}

async function openExternal(url: string): Promise<void> {
  try {
    const { openUrl } = await import('@tauri-apps/plugin-opener')
    await openUrl(url)
  } catch {
    window.open(url, '_blank', 'noopener')
  }
}

function ExternalLink({ url, children }: { url: string; children: React.ReactNode }): React.JSX.Element {
  return (
    <button type="button" className="btn sm" onClick={() => void openExternal(url)}>{children}</button>
  )
}

const monthly = (annual: number): number => Math.round((annual || 0) / 12 * 100) / 100
const annual = (perMonth: number): number => perMonth * 12
/** Monthly quotes are held to the cent, so annual figures that differ by less than 6 cents are the same. */
const sameAmount = (a: number, b: number): boolean => Math.abs(a - b) < 0.06

export function AcaSetupButton({ inputs, update }: { inputs: FireInputs; update: FireStore['update'] }): React.JSX.Element {
  const [open, setOpen] = useState(false)
  return (
    <>
      <button type="button" className="btn sm lg-setup" onClick={() => setOpen(true)}>Guided ACA setup</button>
      {open && createPortal(<AcaSetup inputs={inputs} update={update} onClose={() => setOpen(false)} />, document.body)}
    </>
  )
}

export function AcaSetup({ inputs, update, onClose }: { inputs: FireInputs; update: FireStore['update']; onClose: () => void }): React.JSX.Element {
  const p2on = inputs.p2Enabled !== 0
  const [covered1, setCovered1] = useState<BoolNum>(inputs.p1CoveredByPartnerPlan)
  const [covered2, setCovered2] = useState<BoolNum>(inputs.p2CoveredByPartnerPlan)
  const covered = { ...inputs, p1CoveredByPartnerPlan: covered1, p2CoveredByPartnerPlan: covered2 }
  const stateCode = acaStateCodeOf(covered)
  const moved = stateCode !== selectedStateCode(inputs.stateTaxSelection)
  const stateName = stateCode ? STATE_INCOME_TAX_TABLE[stateCode].name : null
  const ageRated = !(stateCode && isCommunityRatedState(stateCode))

  const [step, setStep] = useState(0)
  const [reached, setReached] = useState(0)
  const [showStateToggle, setShowStateToggle] = useState(false)
  const goTo = (n: number) => { setStep(n); setReached(r => Math.max(r, n)) }
  // A switch already on stays visible, so one that can never act can still be turned off here.
  const askCovered1 = p2on && (partnerPlanCanCover(inputs, 'p1') || inputs.p1CoveredByPartnerPlan === 1)
  const askCovered2 = p2on && (partnerPlanCanCover(inputs, 'p2') || inputs.p2CoveredByPartnerPlan === 1)
  const hohAlone = inputs.filingStatus === 'hoh' && !p2on
  const [dependents, setDependents] = useState(Math.max(hohAlone ? 1 : 0, (inputs.acaHouseholdSize || 0) - (p2on ? 2 : 1)))
  const [expanded, setExpanded] = useState<BoolNum>(stateCode ? (isMedicaidExpansionState(stateCode) ? 1 : 0) : inputs.acaStateExpanded)
  // The state can be picked inside this dialog, after `expanded` was first set; follow it so the
  // toggle never disagrees with the note above it.
  const [seenState, setSeenState] = useState(stateCode)
  if (stateCode !== seenState) {
    setSeenState(stateCode)
    if (stateCode) setExpanded(isMedicaidExpansionState(stateCode) ? 1 : 0)
  }
  const [quoteP1, setQuoteP1] = useState(monthly(inputs.acaQuoteP1))
  const [quoteP2, setQuoteP2] = useState(monthly(inputs.acaQuoteP2))
  const [quoteOther, setQuoteOther] = useState(monthly(inputs.acaQuoteOther))
  const [yields, setYields] = useState({ taxableQualifiedYield: inputs.taxableQualifiedYield, taxableOrdinaryYield: inputs.taxableOrdinaryYield })
  const [income, setIncome] = useState<Partial<FireInputs>>({})
  const [hcOverride, setHcOverride] = useState<{ p1?: number; p2?: number }>({})

  const size = acaHouseholdSizeFor(p2on, dependents)
  // The typed quote stays in the form, so adding the dependent back brings it back.
  const quoteOtherUsed = dependents > 0 ? annual(quoteOther) : 0
  const draft: FireInputs = useMemo(() => ({
    ...inputs,
    ...income,
    acaHouseholdSize: size,
    acaStateExpanded: expanded,
    ...yields,
    acaQuoteP1: annual(quoteP1),
    acaQuoteP2: annual(quoteP2),
    acaQuoteOther: quoteOtherUsed,
    p1CoveredByPartnerPlan: covered1,
    p2CoveredByPartnerPlan: covered2,
  }), [inputs, income, size, expanded, yields, quoteP1, quoteP2, quoteOtherUsed, covered1, covered2])

  const manualMagi = acaMagiIsManual(draft)
  // The projection is the expensive part and the first step doesn't read it, so it waits until the second is reached.
  const firstAcaRow = useMemo(
    () => (reached >= 1 && !manualMagi
      ? calcProjection({ ...inputs, ...income, ...yields, acaHouseholdSize: size, acaStateExpanded: expanded, p1CoveredByPartnerPlan: covered1, p2CoveredByPartnerPlan: covered2 }).find(r => r.acaApplies)
      : undefined),
    [inputs, income, yields, size, expanded, covered1, covered2, reached, manualMagi],
  )
  const pricedDraft = useMemo(() => withStateAt(draft, acaFirstYearIndex(draft) ?? 0), [draft])
  const fpl = useMemo(() => calcFPL(pricedDraft), [pricedDraft])
  const yieldInPlan = taxableYieldOn(inputs)
  const yieldModelled = taxableYieldOn(yields)
  const estimate = inputs.acaCapitalGains || 0
  const yieldRates = taxableYieldRates(yields)
  const yieldToday = (yieldRates.qualified + yieldRates.ordinary) * ((inputs.p1TaxableBalance || 0) + (p2on ? inputs.p2TaxableBalance || 0 : 0))
  const magi = useMemo(() => manualMagi
    ? inputs.acaMAGI
    : firstAcaRow?.acaMagi ?? calcACASubsidy(draft).magi, [manualMagi, inputs.acaMAGI, firstAcaRow, draft])
  const fplPct = fpl > 0 ? magi / fpl : 0
  const sug = useMemo(() => acaSuggest(pricedDraft, magi, ageRated), [pricedDraft, magi, ageRated])
  const hasQuotes = sug.benchmarkPremium > 0
  const p1Hc = hcOverride.p1 ?? sug.p1HCCost
  const p2Hc = hcOverride.p2 ?? sug.p2HCCost

  const updateYield: FireStore['update'] = (key, value) => {
    const check = checkInputValue(key, Number(value))
    if (check.outcome !== 'rejected') setYields(y => ({ ...y, [key]: check.value }))
  }

  const updateIncome: FireStore['update'] = (key, value) => {
    const check = typeof value === 'number' ? checkInputValue(key, value) : null
    if (check?.outcome === 'rejected') return
    setIncome(prev => {
      const next: Partial<FireInputs> = { ...prev, [key]: check ? check.value : value }
      const plan = { ...inputs, ...next }
      // Switched on with no ages yet: the years this setup is about, from retirement to Medicare.
      for (const p of ['p1', 'p2'] as const) {
        const from = Math.max(plan[`${p}Age`] || 0, plan[`${p}RetireAge`] || 0)
        for (const [on, start, end] of INCOME_WINDOWS) {
          if (key !== `${p}${on}` || value !== 1 || plan[`${p}${start}`] || plan[`${p}${end}`] || from >= MEDICARE_ELIGIBLE_AGE) continue
          next[`${p}${start}`] = from
          next[`${p}${end}`] = MEDICARE_ELIGIBLE_AGE
        }
      }
      return next
    })
  }
  const incomeKeys = (Object.keys(income) as (keyof FireInputs)[]).filter(k => income[k] !== inputs[k])
  const incomeWarnings = getInputWarnings(draft).filter(w => (INCOME_SECTIONS as readonly string[]).includes(w.section)).map(w => w.message)
  const iraConverters = planPersons(inputs).filter(p => (inputs[`${p}TradIraBalance`] || 0) > 0 || (inputs[`${p}TradIraConvertAmt`] || 0) > 0)

  function apply() {
    // Only what changed is written, so applying an unchanged screen leaves the plan as it was.
    const set = <K extends keyof FireInputs>(key: K, value: FireInputs[K]) => {
      const cur = inputs[key]
      const same = typeof cur === 'number' && typeof value === 'number' ? sameAmount(cur, value) : cur === value
      if (!same) update(key, value)
    }
    set('acaHouseholdSize', size)
    set('acaStateExpanded', expanded)
    for (const key of incomeKeys) set(key, draft[key])
    // Yields are fractions, so the cent tolerance above would swallow them.
    for (const key of ['taxableQualifiedYield', 'taxableOrdinaryYield'] as const) {
      if (yields[key] !== inputs[key]) update(key, yields[key])
    }
    if (yieldModelled) set('acaCapitalGains', 0)
    set('p1CoveredByPartnerPlan', covered1)
    set('p2CoveredByPartnerPlan', covered2)
    set('acaQuoteP1', annual(quoteP1))
    set('acaQuoteP2', annual(quoteP2))
    set('acaQuoteOther', quoteOtherUsed)
    if (hasQuotes) {
      set('benchmarkPremium', sug.benchmarkPremium)
      if (sug.enrollAge.p1 !== null) set('p1HCCost', p1Hc)
      if (sug.enrollAge.p2 !== null) set('p2HCCost', p2Hc)
    }
    onClose()
  }

  const rows: { label: string; now: string; next: string }[] = [
    { label: 'Household size', now: String(inputs.acaHouseholdSize || '—'), next: String(size) },
    { label: 'Expanded-Medicaid state', now: inputs.acaStateExpanded ? 'Yes' : 'No', next: expanded ? 'Yes' : 'No' },
    ...(yieldInPlan ? [] : [
      { label: 'Qualified dividend yield', now: fmtPct(inputs.taxableQualifiedYield), next: fmtPct(yields.taxableQualifiedYield) },
      { label: 'Interest and other dividend yield', now: fmtPct(inputs.taxableOrdinaryYield), next: fmtPct(yields.taxableOrdinaryYield) },
    ]),
    ...(yieldModelled && estimate > 0 ? [{ label: 'Dividend estimate, replaced by the yields', now: fmt$(estimate), next: fmt$(0) }] : []),
    ...(askCovered1 ? [{ label: `${inputs.p1Name} on ${inputs.p2Name}'s plan`, now: inputs.p1CoveredByPartnerPlan ? 'Yes' : 'No', next: covered1 ? 'Yes' : 'No' }] : []),
    ...(askCovered2 ? [{ label: `${inputs.p2Name} on ${inputs.p1Name}'s plan`, now: inputs.p2CoveredByPartnerPlan ? 'Yes' : 'No', next: covered2 ? 'Yes' : 'No' }] : []),
    ...(sameAmount(inputs.acaQuoteOther || 0, quoteOtherUsed) ? [] : [{ label: "Dependents' benchmark, yearly", now: fmt$(inputs.acaQuoteOther || 0), next: fmt$(quoteOtherUsed) }]),
    ...(hasQuotes ? [
      { label: 'Second-cheapest Silver plan, yearly', now: fmt$(inputs.benchmarkPremium || 0), next: fmt$(sug.benchmarkPremium) },
      ...(sug.enrollAge.p1 !== null ? [{ label: `${inputs.p1Name} ACA premium`, now: fmt$(inputs.p1HCCost || 0), next: fmt$(p1Hc) }] : []),
      ...(sug.enrollAge.p2 !== null ? [{ label: `${inputs.p2Name} ACA premium`, now: fmt$(inputs.p2HCCost || 0), next: fmt$(p2Hc) }] : []),
    ] : []),
  ]

  const nobodyOnAca = sug.enrollAge.p1 === null && sug.enrollAge.p2 === null
  const noQuoteNeeded = [
    ...(sug.enrollAge.p1 === null ? [inputs.p1Name] : []),
    ...(p2on && sug.enrollAge.p2 === null ? [inputs.p2Name] : []),
  ]

  const incomeCtx: KeyContext = { inputs: draft, update: updateIncome, onNav: () => {} }
  const incomeSummary = (
    <>
      <div className="wz-preview">
        <div>{`${firstAcaRow ? `First ACA year (${firstAcaRow.year}) MAGI` : 'Estimated MAGI'}: ${fmt$(magi)}${manualMagi ? ' (your manual override)' : ''}`}</div>
        <div>{`${fmtPct(fplPct)} of FPL`}</div>
        {fplPct <= ACA_FPL_CLIFF / 100 && fplPct > 0 && <div>{`${fmt$(ACA_FPL_CLIFF / 100 * fpl - magi)} below the 400% subsidy cliff`}</div>}
      </div>
      {expanded === 1 && fplPct < ACA_MEDICAID_FPL && fplPct > 0 && (
        <div className="note">{`Under ${fmtPct(ACA_MEDICAID_FPL)} of FPL in an expansion state means Medicaid, not a marketplace plan. Net premium is $0.`}</div>
      )}
      {fplPct >= 4 && <div className="note">Above 400% of FPL there is no subsidy, so you pay the full benchmark.</div>}
    </>
  )

  return (
    <Dialog title="Guided ACA setup" sub={`Step ${step + 1} of ${STEPS.length} — ${STEPS[step]}`} label="Guided ACA setup" maxWidth={660} onClose={onClose}>
        <StepDots count={STEPS.length} step={step} />

        <div className="wizard-modal-body" style={{ overflowY: 'auto', flex: 1 }}>
          {step === 0 && (
            <div>
              <p className="wz-intro">Household size sets your poverty line (FPL), and the Medicaid rule for your state decides whether low income gets you Medicaid or a subsidy.</p>
              <ItemField label="Dependents on your tax return" type="num" value={dependents} onChange={v => setDependents(Math.max(0, Math.floor(Number(v) || 0)))}
                tip="Children or other dependents you claim. Your partner, if you have one, is counted for you." />
              <div className="note">{`Household size ${size} (${p2on ? 'you and your partner' : 'you'}${dependents > 0 ? ` plus ${dependents} dependent${dependents === 1 ? '' : 's'}` : ''}). FPL ${fmt$(fpl)}.${hohAlone && dependents === 1 && (inputs.acaHouseholdSize || 0) < 2 ? ' Started at 1 dependent because you file as head of household.' : ''}`}</div>
              {stateCode ? (
                <div className="note">{`${stateName}${moved ? ', your state by the first ACA year' : ''}: ${isMedicaidExpansionState(stateCode) ? 'expanded' : 'did not expand'} Medicaid.${isCommunityRatedState(stateCode) ? ' Premiums there do not vary by age.' : ''} Change it if you know better.`}</div>
              ) : (
                <StateTaxSelect inputs={inputs} update={update} />
              )}
              {(!stateCode || showStateToggle || expanded !== (isMedicaidExpansionState(stateCode) ? 1 : 0)) ? (
                <ItemToggle label="State with expanded Medicaid?" checked={expanded} onChange={setExpanded} onLabel="Yes" offLabel="No" />
              ) : (
                <button type="button" className="btn sm" style={{ marginBottom: 8 }} onClick={() => setShowStateToggle(true)}>Change the Medicaid setting</button>
              )}
              {askCovered1 && <ItemToggle label={`${inputs.p1Name} is on ${inputs.p2Name}'s employer plan while ${inputs.p2Name} works?`} checked={covered1} onChange={setCovered1} />}
              {askCovered2 && <ItemToggle label={`${inputs.p2Name} is on ${inputs.p1Name}'s employer plan while ${inputs.p1Name} works?`} checked={covered2} onChange={setCovered2} />}
            </div>
          )}

          {step === 1 && (
            <div>
              <p className="wz-intro">{`Subsidy depends on modified AGI (MAGI) in the year you buy the plan. Wages, Social Security, withdrawals and gains from selling${yieldInPlan ? ', dividends and interest' : ''} are already in your plan. Add what else you will use until Medicare at ${MEDICARE_ELIGIBLE_AGE}.`}</p>
              {acaMagiIsManual(inputs) && householdRows(incomeCtx, 'acaMagiAuto')}
              {manualMagi && <div className="note">{`You typed a MAGI of ${fmt$(inputs.acaMAGI)}, so the income below does not change it. Turn the switch on to use your plan's income.`}</div>}
              <LedgerNames inputs={draft} />
              {INCOME_SECTIONS.map(id => {
                const blocks = sectionBlocks(getSection(id)!, draft, REVEAL_ALL)
                return (
                  <React.Fragment key={id}>
                    {blocks.household.map(e => <React.Fragment key={e.key}>{householdRows(incomeCtx, e.key)}</React.Fragment>)}
                    {blocks.personRows.map(({ entry, persons }) => (
                      <React.Fragment key={entry.key}>{personRows(incomeCtx, entry.key, persons, isUnderSwitch(entry) ? 'sub' : undefined)}</React.Fragment>
                    ))}
                    {id === 'roth-strategy' && iraConverters.length > 0 && personRows(incomeCtx, 'TradIraConvertAmt', iraConverters)}
                  </React.Fragment>
                )
              })}
              {!yieldInPlan && (
                <>
                  <FieldRow fieldKey="taxableQualifiedYield" label="Qualified dividend yield" type="pct" inputs={draft} update={updateYield} />
                  <FieldRow fieldKey="taxableOrdinaryYield" label="Interest and other dividend yield" type="pct" inputs={draft} update={updateYield} />
                  <div className="note">
                    {yieldModelled
                      ? `About ${fmt$(yieldToday)} a year on today's brokerage balance, more as it grows. The plan taxes it every year, not only in ACA years.${estimate > 0 ? ` It replaces the ${fmt$(estimate)} dividend estimate in the ACA inputs.` : ''}`
                      : `A share of your brokerage balance. Leave both at 0% if you hold none.${estimate > 0 ? ` Until you set one, the plan keeps the ${fmt$(estimate)} a year dividend estimate in the ACA inputs.` : ''}`}
                  </div>
                </>
              )}
              {incomeSummary}
            </div>
          )}

          {step === 2 && (
            <div>
              <p className="wz-intro">The benchmark is the second-lowest-cost Silver plan in your area. Your subsidy is the benchmark minus a share of your income, so this is the one number you have to look up.</p>
              {!nobodyOnAca && <>
              <ol style={{ fontSize: 13, color: 'var(--text2)', lineHeight: 1.6, margin: '0 0 12px', paddingLeft: 20 }}>
                <li>Open healthcare.gov plan shopping (no account needed) and enter {moved ? `a ZIP code in ${stateName}, where you will live by your first ACA year` : 'your ZIP code'}.</li>
                <li>Add each person on the plan with their age <strong>today</strong>.</li>
                <li>For household income, enter <strong>{fmt$(magi)}</strong>, {manualMagi ? 'the MAGI you typed in the ACA inputs' : firstAcaRow ? `your plan's income in ${firstAcaRow.year}, the first ACA year` : "your plan's estimated income"}. Household size is {size}.</li>
                <li>Filter to Silver plans and sort by premium, lowest first. Take the <strong>second</strong> plan's full monthly premium, before the tax credit.</li>
                <li>Do this once per person, or for one person at a time, so each age is priced separately.</li>
              </ol>
              <div style={{ display: 'flex', gap: 8, marginBottom: 12 }}>
                <ExternalLink url={LINKS.healthcareGov}>healthcare.gov plan shopping</ExternalLink>
                <ExternalLink url={LINKS.kff}>KFF subsidy calculator</ExternalLink>
              </div>
              {sug.enrollAge.p1 !== null && <ItemField label={`${inputs.p1Name} (age ${inputs.p1Age}) — benchmark, monthly ($)`} type="dollar" value={quoteP1} onChange={v => setQuoteP1(Number(v) || 0)}
                tip="Monthly premium of the second-lowest-cost Silver plan for this person alone, at their age today." />}
              {sug.enrollAge.p2 !== null && <ItemField label={`${inputs.p2Name} (age ${inputs.p2Age}) — benchmark, monthly ($)`} type="dollar" value={quoteP2} onChange={v => setQuoteP2(Number(v) || 0)}
                tip="Monthly premium of the second-lowest-cost Silver plan for this person alone, at their age today." />}
              {dependents > 0 && <ItemField label="Dependents — benchmark, monthly ($)" type="dollar" value={quoteOther} onChange={v => setQuoteOther(Number(v) || 0)}
                tip="Combined monthly premium for the dependents on the plan. Added as entered, with no age adjustment." />}
              {noQuoteNeeded.map(name => <div key={name} className="note">{`${name} never needs a marketplace plan before Medicare at 65, so no quote is needed.`}</div>)}
              {hasQuotes && (
                <div className="wz-preview">
                  {sug.enrollAge.p1 !== null && <div>{`${inputs.p1Name} at ${sug.enrollAge.p1}: ${fmt$(sug.benchmarkP1)}/yr`}</div>}
                  {sug.enrollAge.p2 !== null && <div>{`${inputs.p2Name} at ${sug.enrollAge.p2}: ${fmt$(sug.benchmarkP2)}/yr`}</div>}
                  <div>{`Benchmark premium: ${fmt$(sug.benchmarkPremium)}/yr`}</div>
                </div>
              )}
              <div className="note">
                {ageRated
                  ? 'Quotes are scaled from your age today to the age you first enroll, using the federal age curve. Some states use their own curve, so treat the aged figure as an estimate.'
                  : `${stateName} does not vary premiums by age, so quotes are used as entered.`}
                {' The projection holds the benchmark at this first-enrollment age; it does not keep raising it as you get older.'}
              </div>
              </>}
              {nobodyOnAca && <div className="note">No one in this plan is under 65 and retired, so no marketplace premium applies yet. Check the retirement ages.</div>}
            </div>
          )}

          {step === 3 && (
            <div>
              {incomeSummary}
              <p className="wz-intro" style={{ marginTop: 16 }}>These values will be written to your plan. Nothing changes until you apply.</p>
              <div style={{ display: 'grid', gridTemplateColumns: '1fr auto auto', gap: '4px 16px', fontSize: 13, marginBottom: 12 }}>
                <span style={{ color: 'var(--text3)' }}>Field</span><span style={{ color: 'var(--text3)', textAlign: 'right' }}>Now</span><span style={{ color: 'var(--text3)', textAlign: 'right' }}>After</span>
                {rows.map(r => (
                  <React.Fragment key={r.label}>
                    <span>{r.label}</span>
                    <span style={{ textAlign: 'right', fontFamily: 'var(--mono)', color: 'var(--text3)' }}>{r.now}</span>
                    <span style={{ textAlign: 'right', fontFamily: 'var(--mono)', color: r.now === r.next ? 'var(--text)' : 'var(--accent2)', fontWeight: 600 }}>{r.next}</span>
                  </React.Fragment>
                ))}
              </div>
              {incomeKeys.length > 0 && (
                <ul style={{ fontSize: 13, lineHeight: 1.6, margin: '0 0 12px', paddingLeft: 20 }}>
                  {incomeKeys.map(k => <li key={k}>{describeChange(inputs, draft, k)}</li>)}
                </ul>
              )}
              <ValidationWarning warnings={incomeWarnings} />
              {!hasQuotes && <div className="note">No benchmark quotes entered, so the benchmark and ACA premiums are left as they are.</div>}
              {hasQuotes && (
                <>
                  <div className="wz-preview">{`Estimated net premium in the first ACA year: ${fmt$(sug.netPremium)}/yr after subsidy`}</div>
                  {sug.enrollAge.p1 !== null && <ItemField label={`${inputs.p1Name} ACA premium ($ / yr)`} type="dollar" value={p1Hc} onChange={v => setHcOverride(o => ({ ...o, p1: Number(v) || 0 }))}
                    tip="Net of subsidy. Used for the FIRE target and to split the benchmark between you. The split follows the age curve unless you change it here." />}
                  {sug.enrollAge.p2 !== null && <ItemField label={`${inputs.p2Name} ACA premium ($ / yr)`} type="dollar" value={p2Hc} onChange={v => setHcOverride(o => ({ ...o, p2: Number(v) || 0 }))}
                    tip="Net of subsidy. Used for the FIRE target and to split the benchmark between you. The split follows the age curve unless you change it here." />}
                </>
              )}
            </div>
          )}
        </div>

        <StepFooter onBack={step > 0 ? () => setStep(step - 1) : undefined} onCancel={onClose}>
          {step < STEPS.length - 1
            ? <button type="button" className="btn primary" onClick={() => goTo(step + 1)}>Next →</button>
            : <button type="button" className="btn primary" onClick={apply}>Apply</button>}
        </StepFooter>
    </Dialog>
  )
}
