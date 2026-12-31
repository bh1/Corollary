import React from 'react'
import type { FireInputs, FireStore } from '../types/index'
import { useInputsStore } from '../state/store'
import { needsCoverBefore65, planGaps, type GapSectionId } from '../utils/planGaps'
import { enabledPersons, type PersonPrefix } from '../tabs/inputs/sections'
import { SS_STATEMENT_NOTE } from '../tabs/inputFields'
import { NoBenefitRow, PersonFieldRow } from '../tabs/inputs/keyRenderers'
import { FieldControl, LedgerNames, LedgerRow, cellName } from '../tabs/inputs/ledger/LedgerRow'
import { SS_LATEST_CLAIM_AGE } from '../calc/ss'
import { openExternal } from '../trace/sources'
import { SSA_LINKS } from './SsSetup'

const MONTHLY_LABEL = 'Monthly benefit at claiming age'
const MONTHLY_TIP = 'The monthly amount your ssa.gov statement shows for the claiming age below. Your own worker benefit only: a spousal top-up is worked out for you.'

const SKIPPED_TEXT: Record<GapSectionId, string> = {
  'social-security': 'Skipped. The plan counts no Social Security income until you add it.',
  healthcare: 'Skipped. The plan counts no healthcare costs until you add them.',
}

function Group({ id, title, skippable, skipped, onSkip, children }: {
  id: GapSectionId
  title: string
  /** Nothing is entered yet, so there is something to skip. */
  skippable: boolean
  skipped: boolean
  onSkip: (skip: boolean) => void
  children: React.ReactNode
}): React.JSX.Element {
  return (
    <section data-group={id} style={{ marginBottom: 18 }}>
      <div style={{ display: 'flex', alignItems: 'baseline', justifyContent: 'space-between', gap: 12 }}>
        <h3 className="ct" style={{ margin: 0 }}>{title}</h3>
        {skippable && !skipped && <button type="button" className="btn-link" aria-label={`Not sure, skip ${title}`} onClick={() => onSkip(true)}>Not sure, skip</button>}
      </div>
      {skipped && skippable
        ? <div className="note">{SKIPPED_TEXT[id]} <button type="button" className="btn-link" aria-label={`Enter ${title} now`} onClick={() => onSkip(false)}>Enter it now</button></div>
        : children}
    </section>
  )
}

/** The wizard's last step: each person's Social Security and healthcare costs, asking only for what still lies ahead of them. */
export function SetupBenefits({ inputs, update, skipped, onSkip }: {
  inputs: FireInputs
  update: FireStore['update']
  skipped: ReadonlySet<GapSectionId>
  onSkip: (id: GapSectionId, skip: boolean) => void
}): React.JSX.Element {
  const dismissed = useInputsStore(s => s.ssDismissed)
  const persons = enabledPersons(Number(inputs.p2Enabled) !== 0)
  const has = (p: PersonPrefix, ...keys: string[]) => keys.some(k => Number(inputs[`${p}${k}` as keyof FireInputs]) > 0)
  const gaps = planGaps(inputs, dismissed).flatMap(g => g.items)
  const blank = (id: GapSectionId, ...keys: string[]) => gaps.some(g => g.sectionId === id) && !persons.some(p => has(p, ...keys))

  const claimants = persons.filter(p => !dismissed[p] || has(p, 'SS'))
  const buyers = persons.filter(p => needsCoverBefore65(inputs, p))
  const stillToClaim = claimants.some(p => inputs[`${p}Age`] < (inputs[`${p}SSAge`] || SS_LATEST_CLAIM_AGE))
  const row = { inputs, update }

  return (
    <>
      <Group id="social-security" title="Social Security" skippable={blank('social-security', 'SS', 'SSAge')} skipped={skipped.has('social-security')} onSkip={s => onSkip('social-security', s)}>
        <LedgerNames inputs={inputs} />
        {claimants.length > 0 && (
          <>
            <LedgerRow label={MONTHLY_LABEL} tip={MONTHLY_TIP} inputs={inputs} cells={claimants.map(p => ({
              at: p,
              field: `${p}SS` as const,
              node: <FieldControl fieldKey={`${p}SS`} type="dollar" per="mo" monthly tip={MONTHLY_TIP} ariaLabel={cellName(MONTHLY_LABEL, p, inputs)} {...row} />,
            }))} />
            <PersonFieldRow suffix="SSAge" shownFor={claimants} {...row} />
          </>
        )}
        <NoBenefitRow inputs={inputs} />
        {stillToClaim && (
          <div className="note">
            {SS_STATEMENT_NOTE}{' '}
            <button type="button" className="btn-link" onClick={() => openExternal(SSA_LINKS.myAccount)}>Open my Social Security</button>
          </div>
        )}
      </Group>
      <Group id="healthcare" title="Healthcare" skippable={blank('healthcare', 'HCCost', 'MedicareCost')} skipped={skipped.has('healthcare')} onSkip={s => onSkip('healthcare', s)}>
        <LedgerNames inputs={inputs} />
        {buyers.length > 0 && <PersonFieldRow suffix="HCCost" shownFor={buyers} {...row} />}
        <PersonFieldRow suffix="MedicareCost" shownFor={persons} {...row} />
      </Group>
    </>
  )
}
