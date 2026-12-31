import React from 'react'
import { AcaSetupButton } from '../../components/AcaSetup'
import { SsSetupButton } from '../../components/SsSetup'
import type { TabProps, FireInputs } from '../../types/index'
import { inputsPath, type InputKey, type PersonSuffix } from './sections'
import { RetirementHousingRows, householdRows, personRows, type KeyContext } from './keyRenderers'
import { LedgerNames, planPersons } from './ledger/LedgerRow'

export interface SectionDecoration {
  tip?: string
  /** The section's guided setup, offered beside its title while open. */
  setup?: (ctx: KeyContext) => React.ReactNode
  /** Rows of worked-out figures after the section's own. */
  bottom?: (ctx: KeyContext) => React.ReactNode
}

export const SECTION_DECORATIONS: Record<string, SectionDecoration> = {
  people: {
    tip: 'Names and birth years label the plan and set each person’s age, which advances each January.',
  },
  'social-security': {
    setup: ({ inputs, update }) => <SsSetupButton inputs={inputs} update={update} />,
  },
  workplace: {
    tip: '401(k)/403(b) contributions and employer match, plus the Mega Backdoor Roth and 457(b) options.',
  },
  iras: {
    tip: 'Traditional and Roth IRA annual contributions — subject to one combined limit and income phase-outs. Whether a Traditional contribution is deductible depends on workplace-plan coverage and a separate deduction phase-out; a nondeductible contribution (added to basis) converted to Roth (e.g. backdoor Roth) is then tax-free.',
  },
  hsa: {
    tip: 'HSA contributions — triple tax-advantaged, restricted to qualified medical use.',
  },
  'self-employed-plans': {
    tip: 'Solo 401(k), SEP-IRA, and SIMPLE IRA — retirement plans for self-employment income. All three compute their contribution ceilings from net self-employment earnings, not salary.',
  },
  balances: {
    tip: 'Every account balance today. Balances compound forward from today through the full projection.',
  },
  'ira-exceptions': {
    tip: 'Ways to take money before 59½ without the 10% penalty, besides a 72(t) SEPP series. The Rule of 55 covers a 401(k). The rest cover a Traditional IRA. See the Early Withdrawal Penalties tab.',
  },
  timing: {
    tip: 'Retirement age and life expectancy set the projection window and the number of years to accumulate vs. draw.',
  },
  spending: {
    tip: 'Your FIRE target and what you spend today — the two ends of the timeline every other tab draws from. The target is before Social Security, the same one the Dashboard shows.',
  },
  healthcare: {
    tip: 'Healthcare is often the largest early retirement expense. ACA premiums cover the gap from retirement to Medicare at 65.',
    setup: ({ inputs, update }) => <AcaSetupButton inputs={inputs} update={update} />,
  },
  assumptions: {
    tip: 'These rates drive all projections. All values are nominal (before inflation); real return = nominal − inflation.',
  },
  home: {
    tip: `Renting in retirement: the plan does not add rent once someone retires. Include it in your retirement spending (${inputsPath('spending')}). Owning in retirement: the mortgage, property tax, insurance and upkeep are added on top of that spending, so leave them out of it. The mortgage ends at payoff and the rest continues. While you work: home costs come out of salary, not your accounts. Property tax stays based on the purchase price, or on today's value for a home you own now, which understates it where homes are reassessed.`,
    bottom: ({ inputs }) => <RetirementHousingRows inputs={inputs} />,
  },
  debts: {
    tip: 'Everything except the mortgage and vehicle loans, combined for each person. The plan tracks it through payoff and takes the payments out of investable cash. Set the balance to 0 to turn it off.',
  },
  'roth-strategy': {
    tip: 'Converting pre-tax 401(k) money to Roth during low-income years reduces future RMDs and provides tax-free withdrawals in retirement.',
  },
  'spend-rule': {
    tip: 'How flexible spending moves with the market: guardrails, amortization or Vanguard dynamic. Each rule has its own fields. See the Variable Spending tab.',
  },
  bridge: {
    tip: "Part-time work or consulting income between one partner's early retirement and the other's, dramatically reducing early sequence-of-returns risk.",
  },
  sepp: {
    tip: 'Substantially Equal Periodic Payments allow penalty-free pre-59½ withdrawals from pre-tax accounts. Payments must continue for 5 years or until age 59½, whichever is later. Changing the annual payment once they start brings back the penalty on every earlier payment, plus interest, so ask a tax advisor first. See the Early Withdrawal Penalties tab for method comparison and schedule.',
  },
  aca: {
    tip: 'MAGI determines your ACA subsidy tier. Roth conversions, bridge income, and capital gains all count toward MAGI. Premium amounts per person are in Healthcare costs on the Inputs tab.',
    setup: ({ inputs, update }) => <AcaSetupButton inputs={inputs} update={update} />,
  },
  'irs-limits': {
    tip: 'The IRS dollar limits everything else in the app is bounded by. Each app release updates them to the new year\'s figures, so they are shown here and not edited. A limit you changed in an earlier version keeps your value until you use the legal figure or a release updates it.',
  },
}

/** The rows of an ad-hoc key list (the wizard's steps): household keys, then each person's in their column. No card, title
 *  or decorations. */
export function KeyListView({ household = [], person = [], inputs, update, onNav }: {
  household?: InputKey[]
  person?: PersonSuffix[]
  inputs: FireInputs
  update: TabProps['update']
  onNav: TabProps['onNav']
}): React.JSX.Element {
  const ctx: KeyContext = { inputs, update, onNav, wizard: true }
  return (
    <>
      {person.length > 0 && <LedgerNames inputs={inputs} />}
      {household.map(k => <React.Fragment key={k}>{householdRows(ctx, k)}</React.Fragment>)}
      {person.map(k => <React.Fragment key={k}>{personRows(ctx, k, planPersons(inputs))}</React.Fragment>)}
    </>
  )
}
