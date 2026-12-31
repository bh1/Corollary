import React from 'react'
import { Switch } from '@corollary/ui'
import { StateMoveSelect, StateTaxSelect } from '../../components/StateTaxSelect'
import { rmdStartAge } from '../../calc/rmd'
import { calcCashFlow } from '../../calc/cashflow'
import { fireTargetToday } from '../../calc/fire'
import { isRetiredAt, seppIsOn, taggedPerson, usesSingleThresholds } from '../../calc/tax'
import {
  ROTH_PHASEOUT_SINGLE_LO, ROTH_PHASEOUT_SINGLE_HI, ROTH_PHASEOUT_MFJ_LO, ROTH_PHASEOUT_MFJ_HI,
} from '../../constants/financial'
import { BEFORE_SS, FIRE_TARGET } from '../../utils/terms'
import { ownedHomeLoan, retirementHousing, type RetirementHousingStage } from '../../calc/debt'
import { ALL_ACCOUNT_KINDS, ACCOUNT_KINDS, type AccountKind } from '../../calc/accounts'
import { FLAGS } from '../../flags'
import { FILING_STATUS_LABELS, fmt$, fmtApprox } from '../../format/index'
import type { TabProps, FireInputs } from '../../types/index'
import { lookupFieldDef, type FieldDef, FILING_STATUS_FIELD, HSA_COVERAGE_FIELD, SEPP_SOURCE_FIELD, BRIDGE_TYPE_FIELD, SEPP_PERSON_FIELD, IRS_LIMIT_FIELDS } from '../inputFields'
import { inputsPath, personKey, VEHICLE_PREFIXES, type InputKey, type PersonPrefix, type PersonSuffix, type VehicleSuffix } from './sections'
import { fmtDollar, num, personName, withPersonNames } from './shared'
import { FieldControl, LedgerRow, LedgerTextRow, SelectControl, SwitchControl, cellName, planPersons, type Column, type RowLevel } from './ledger/LedgerRow'
import { CURRENT_YEAR_DEFAULTS, dollarYear } from '../../state/defaults'
import { partnerSwitchUpdates } from '../../state/partnerSwitch'
import { useInputsStore } from '../../state/store'
import { LedgerList, type ListSpec } from './ledger/LedgerList'
import * as lists from './lists'

export interface KeyContext {
  inputs: FireInputs
  update: TabProps['update']
  onNav: TabProps['onNav']
  /** Set by the wizard's KeyListView, which shows neither spending phases nor a second FIRE number. */
  wizard?: boolean
}

/** Where one manifest entry goes in the table: the inputs it edits, each with its column. */
export interface EntryCells {
  cells: { at: Column; key: InputKey }[]
  level?: RowLevel
  /** Added to a household control's name when the same label is used more than once, such as a vehicle's name. */
  of?: string
}

interface KeyRenderer {
  label: string
  rows: (ctx: KeyContext, entry: EntryCells) => React.ReactNode
}

const nameOf = (ctx: KeyContext, label: string, at: Column, of?: string): string => (of ? `${label}, ${of}` : cellName(label, at, ctx.inputs))

/** The row of an input that has a FieldDef and no renderer of its own. */
function fieldRow(ctx: KeyContext, { cells, level, of }: EntryCells, over: { label?: string; tip?: string; empty?: string; under?: (p: PersonPrefix) => CellNotes } = {}): React.ReactNode {
  const def = lookupFieldDef(cells[0].key)
  if (!def || (def.flag && !FLAGS[def.flag])) return null
  const label = over.label ?? withPersonNames(def.label, ctx.inputs)
  const rawTip = over.tip ?? def.tip
  const tip = rawTip && withPersonNames(rawTip, ctx.inputs)
  return (
    <LedgerRow label={label} tip={tip} level={level} inputs={ctx.inputs} cells={cells.map(({ at, key }) => {
      const under = at === 'all' ? undefined : over.under?.(at)
      return {
        at,
        field: key,
        node: (
          <>
            <FieldControl fieldKey={key} type={def.type} per={def.per} empty={over.empty ?? def.empty} tip={tip} ariaLabel={nameOf(ctx, label, at, of)} error={under?.error} inputs={ctx.inputs} update={ctx.update} />
            {under?.note && <div className="lg-cell-note">{under.note}</div>}
          </>
        ),
      }
    })} />
  )
}

/** A yes-or-no question: asked once, with a switch in each column it applies to. */
function toggle(label: string, question: string, tip?: string | ((inputs: FireInputs) => string)): KeyRenderer {
  return {
    label,
    rows: (ctx, { cells, level }) => {
      const text = typeof tip === 'function' ? tip(ctx.inputs) : tip
      return (
        <LedgerRow label={question} tip={text} level={level} inputs={ctx.inputs} cells={cells.map(({ at, key }) => ({
          at, field: key, node: <SwitchControl fieldKey={key} ariaLabel={nameOf(ctx, question, at)} tip={text} inputs={ctx.inputs} update={ctx.update} />,
        }))} />
      )
    },
  }
}

/** A choice from a short list, with a select in each column it applies to. */
function choice(label: string, row: { question?: string; tip?: string; id?: (key: InputKey) => string; value: (inputs: FireInputs, key: InputKey) => string; parse?: (v: string) => unknown; options: readonly (readonly [string, string])[] }): KeyRenderer {
  const question = row.question ?? label
  return {
    label,
    rows: (ctx, { cells, level }) => (
      <LedgerRow label={question} tip={row.tip} level={level} inputs={ctx.inputs} cells={cells.map(({ at, key }) => ({
        at,
        field: key,
        node: (
          <SelectControl id={row.id?.(key)} value={row.value(ctx.inputs, key)} ariaLabel={nameOf(ctx, question, at)} tip={row.tip} onChange={v => ctx.update(key, (row.parse ? row.parse(v) : v) as never)}>
            {row.options.map(([value, text]) => <option key={value} value={value}>{text}</option>)}
          </SelectControl>
        ),
      }))} />
    ),
  }
}

function list<T extends object>(label: string, spec: (inputs: FireInputs) => ListSpec<T>): KeyRenderer {
  return { label, rows: (ctx, { cells }) => <LedgerList spec={spec(ctx.inputs)} cells={cells} inputs={ctx.inputs} update={ctx.update} /> }
}

const HOUSING_STAGE_TEXT: Record<RetirementHousingStage['kind'], string> = {
  none: 'no home owned',
  mortgagePmi: 'home with mortgage and PMI',
  mortgage: 'home with mortgage',
  paidOff: 'home, mortgage paid off',
  sold: 'home sold',
}

export function RetirementHousingRows({ inputs }: { inputs: FireInputs }): React.JSX.Element {
  return (
    <>
      {retirementHousing(inputs).map(s => (
        <LedgerTextRow
          key={s.p1Age}
          label={`Housing added in retirement, from ${personName(inputs, 'p1')}’s age ${s.p1Age} (${HOUSING_STAGE_TEXT[s.kind]})`}
          inputs={inputs}
          cells={[{ at: 'all', text: s.kind === 'none' || s.kind === 'sold' ? '$0, rent not included' : `${fmtDollar(s.annual)}/yr` }]}
        />
      ))}
    </>
  )
}

const PARTNER_QUESTION = 'Planning with a partner?'

function PartnerRow({ inputs, update }: { inputs: FireInputs; update: TabProps['update'] }): React.JSX.Element {
  // Trying a partner on and off again must not turn head of household into single.
  const soloStatus = React.useRef<FireInputs['filingStatus']>('single')
  return (
    <LedgerRow label={PARTNER_QUESTION} inputs={inputs} cells={[{
      at: 'all',
      field: 'p2Enabled',
      node: (
        <Switch
          ariaLabel={PARTNER_QUESTION}
          offLabel="No — solo plan"
          checked={Number(inputs.p2Enabled) !== 0}
          onChange={on => {
            if (on && inputs.filingStatus === 'hoh') soloStatus.current = 'hoh'
            for (const [key, value] of Object.entries(partnerSwitchUpdates(inputs, on, soloStatus.current))) update(key as InputKey, value as never)
          }}
        />
      ),
    }]} />
  )
}

function filingStatusRow({ inputs, update }: KeyContext): React.ReactNode {
  const partner = Number(inputs.p2Enabled) !== 0
  const value = inputs.filingStatus === 'single' || inputs.filingStatus === 'hoh' ? inputs.filingStatus : 'mfj'
  const unsupported = partner && value !== 'mfj'
  return (
    <LedgerRow label={FILING_STATUS_FIELD.label} tip={FILING_STATUS_FIELD.tip} inputs={inputs} cells={[{
      at: 'all',
      field: 'filingStatus',
      node: (
        <>
          <SelectControl id="filing-status-select" ariaLabel={FILING_STATUS_FIELD.label} tip={FILING_STATUS_FIELD.tip} value={value} onChange={v => update('filingStatus', v)}>
            <option value="mfj">Married filing jointly</option>
            {!partner && <option value="single">Single</option>}
            {!partner && <option value="hoh">Head of household</option>}
            {unsupported && <option value={value} disabled>{FILING_STATUS_LABELS[value]} (not supported with a partner)</option>}
          </SelectControl>
          {unsupported && <button type="button" className="btn sm" onClick={() => update('filingStatus', 'mfj')}>Switch to Married filing jointly</button>}
        </>
      ),
    }]} />
  )
}

/** A statutory figure each release sets, shown as text. A value changed in an earlier version is kept until the user drops it. */
function legalFigure(def: FieldDef): KeyRenderer {
  const key = def.key as InputKey
  return {
    label: def.label,
    rows: ({ inputs, update }) => {
      const legal = Number(CURRENT_YEAR_DEFAULTS[key])
      const value = num(inputs, key)
      return (
        <LedgerRow label={def.label} tip={def.tip} level="calc" inputs={inputs} cells={[{
          at: 'all',
          node: (
            <>
              <span className="lg-text legal-figure">{fmt$(value)}</span>
              {value !== legal && (
                <div className="lg-cell-note">
                  This is a value you entered. The legal figure is {fmt$(legal)}.{' '}
                  <button type="button" className="btn-link" onClick={() => update(key, legal as never)}>Use the legal figure</button>
                </div>
              )}
            </>
          ),
        }]} />
      )
    },
  }
}

const LEGAL_FIGURE_RENDERERS: Record<string, KeyRenderer> = Object.fromEntries(IRS_LIMIT_FIELDS.map(def => [def.key, legalFigure(def)]))

const forBoth = (inputs: FireInputs, text: (p: PersonPrefix) => string | number): string =>
  Number(inputs.p2Enabled) === 0 ? String(text('p1')) : `${text('p1')} for ${personName(inputs, 'p1')} and ${text('p2')} for ${personName(inputs, 'p2')}`

const SEPP_QUESTION = 'Take 72(t) payments?'

/** One switch each, though the plan holds one series: turning a person's on makes it theirs. */
function seppRow({ inputs, update }: KeyContext): React.ReactNode {
  const persons = planPersons(inputs)
  const owner = taggedPerson(persons.length > 1, inputs.sepp72tPerson)
  const tip = persons.length > 1 ? `${SEPP_PERSON_FIELD.tip} The plan models one series, so turning it on for one person turns it off for the other.` : undefined
  return (
    <LedgerRow label={SEPP_QUESTION} tip={tip} inputs={inputs} cells={persons.map(p => ({
      at: p,
      field: p === owner ? 'sepp72tEnabled' : 'sepp72tPerson',
      node: (
        <Switch ariaLabel={cellName(SEPP_QUESTION, p, inputs)} tip={tip} checked={p === owner && seppIsOn(inputs)} onChange={on => {
          if (on) update('sepp72tPerson', p)
          update('sepp72tEnabled', on ? 1 : 0)
        }} />
      ),
    }))} />
  )
}

const KEY_RENDERERS: Record<string, KeyRenderer> = {
  ...LEGAL_FIGURE_RENDERERS,
  BridgeType: choice(BRIDGE_TYPE_FIELD.label, {
    tip: BRIDGE_TYPE_FIELD.tip,
    id: key => `bridge-type-select-${key}`,
    value: (inputs, key) => (inputs[key as 'p1BridgeType'] === 'wage' ? 'wage' : 'selfEmployed'),
    options: [['selfEmployed', 'Self-employment'], ['wage', 'Wages']],
  }),
  rothMode: choice('How conversions are sized', {
    question: "How each year's conversion is sized",
    tip: "Fixed amounts converts each person's own amount in their own window. Fill to a target solves one household conversion each year to bring ordinary income up to the target, then the person with the larger pre-tax 401(k) converts first, up to their balance, and the other takes the rest.",
    id: () => 'roth-mode-select',
    value: inputs => (inputs.rothMode === 'fill' ? 'fill' : 'fixed'),
    options: [['fixed', 'Fixed amount per person'], ['fill', 'Fill to a target income']],
  }),
  spendRule: choice('Spending rule', {
    question: 'Flexible spending rule',
    tip: "Which rule the flexible-spending results use. Guardrails (Guyton-Klinger) cuts or raises lifestyle spending 10% when the withdrawal rate crosses a band. Amortization re-solves each year the spending that runs the portfolio down to your bequest target by the plan's end. Vanguard dynamic spends a fixed share of the portfolio, with yearly raises and cuts capped. Every rule moves lifestyle spending only, within 75%–150% of the plan's. The plan success rate never uses a rule.",
    id: () => 'spend-rule-select',
    value: inputs => inputs.spendRule,
    options: [['guytonKlinger', 'Guardrails (Guyton-Klinger)'], ['abw', 'Amortization (ABW)'], ['vanguard', 'Vanguard dynamic']],
  }),
  RothConvertOn: toggle('Roth conversions', 'Convert pre-tax 401(k) to Roth?',
    `Off keeps the ages and amount you typed but the plan makes no 401(k) conversions for this person. Only the pre-tax 401(k)/403(b) converts here. Traditional IRA money converts through its own yearly amount in ${inputsPath('iras')}.`),
  p2Enabled: {
    label: 'Partner',
    rows: ({ inputs, update }) => <PartnerRow inputs={inputs} update={update} />,
  },
  filingStatus: {
    label: FILING_STATUS_FIELD.label,
    rows: filingStatusRow,
  },
  stateTaxSelection: {
    label: 'State income tax',
    rows: ({ inputs, update }) => <StateTaxSelect inputs={inputs} update={update} />,
  },
  stateMoveSelection: {
    label: 'Move to another state',
    rows: ({ inputs, update }) => <StateMoveSelect inputs={inputs} update={update} />,
  },
  hsaCoverageType: choice(HSA_COVERAGE_FIELD.label, {
    tip: HSA_COVERAGE_FIELD.tip,
    id: () => 'hsa-coverage-select',
    value: inputs => inputs.hsaCoverageType || 'self',
    options: [['self', 'Self-only HDHP coverage'], ['family', 'Family HDHP coverage']],
  }),
  sepp72tSourceKind: choice(SEPP_SOURCE_FIELD.label, {
    tip: SEPP_SOURCE_FIELD.tip,
    id: () => 'sepp-source-select',
    value: inputs => inputs.sepp72tSourceKind || 'trad401k',
    options: ALL_ACCOUNT_KINDS.filter(k => ACCOUNT_KINDS[k].seppEligible).map((k: AccountKind) => [k, ACCOUNT_KINDS[k].label] as const),
  }),
  BreakEnabled: toggle('Career break', 'Career break, sabbatical or school period?',
    "Off keeps the ages and income you typed but the plan ignores them. On, salary drops to the break income and contributions stop for the window."),
  BridgeEnabled: toggle('Bridge income', 'Bridge income (part-time or consulting) in retirement?',
    "Off keeps the amount and ages you typed but the plan counts no bridge income. On, it is earned between the start and end ages below."),
  LifeInsEnabled: toggle('Life insurance', 'Life insurance on this person?',
    "Off keeps the benefit you typed but no payout is modelled. On, the benefit is paid to the survivor when this person dies while covered."),
  ssCutEnabled: toggle('Social Security benefit cut', 'Model a Social Security benefit cut?',
    "Off keeps the year and share you typed but the plan applies no cut. On, every payment is cut from the year below."),
  acaMagiAuto: toggle('Estimate ACA income from the plan', 'Estimate MAGI from the plan?',
    "On, the ACA tab uses your plan's own income for each year. Off, it uses the MAGI you type below for the first ACA year."),
  sepp72tEnabled: { label: 'SEPP enabled', rows: seppRow },
  acaStateExpanded: toggle('Expanded-Medicaid state', 'State with expanded Medicaid?',
    "In an expansion state, income below 138% of the poverty line qualifies for Medicaid instead of marketplace coverage. Elsewhere that range is the coverage gap with no subsidy. Picking your state sets this; change it if you know better."),
  coveredYearsRothFirst: toggle("Draw Roth first while on a partner's plan", "While on a partner's plan, draw Roth before taxable and 401(k)?",
    "Applies in a year a retired person under 65 is covered by their working partner's employer plan, so nobody is on a marketplace plan. Roth money is spent first and nothing is sold from taxable. Needs the partner-plan setting under Healthcare costs."),
  rothConvertIrmaaCap: toggle('Keep conversions under the first IRMAA tier', "Keep each year's income under the first IRMAA tier?",
    "Applies only with a fill-to-target income set. Also stops each year's conversion short of the income where Medicare adds its first surcharge. Medicare prices a year's surcharge from your income two years earlier, so this takes effect in any year someone will be 65 or older two years on. Income already over the tier with no conversion gets no conversion. Off by default."),
  retirementPretaxFirst: toggle('Draw pre-tax accounts before taxable', 'Draw pre-tax accounts before taxable and Roth?',
    "Changes the order retirement withdrawals come from: every 401(k), Traditional IRA and 457(b) first, then taxable, then Roth, then HSA. Off draws taxable first. Years the ACA draw order or the partner-plan Roth-first option applies keep that order. Drawing pre-tax money early fills low brackets and shrinks later required distributions, but before 59½ it can trigger the 10% penalty. The Withdrawal Sequencing tab compares the orders for your plan."),
  gainHarvestOn: toggle('Harvest gains at 0%', 'Harvest gains at 0%?',
    "In retired years, sell and rebuy taxable shares to realise gain up to the top of the 0% long-term gains band. This resets cost basis, so later sales owe less. No cash moves. Roth conversions fill the band first. In a year on a marketplace plan it stops at the ACA subsidy cliff. It can make Social Security taxable and costs state tax in most states. The Withdrawal Sequencing tab shows what it saves against harvesting off."),
  irmaaLifeChangeAppeal: toggle('File the SSA-44 appeal at retirement', 'File Form SSA-44 when you retire?',
    "Medicare prices the IRMAA surcharge from your income two years earlier. Retiring, or losing a spouse, cuts your income, so for the retirement year and the year after (and the two years after a death) that older figure is too high. Form SSA-44 asks Medicare to use your current income instead. On: those years use this year's income. Off: strict two-year lookback."),
  acaTaxFreeFirst: choice('Withdrawal order in ACA years', {
    tip: "Applies only in a year someone is on a marketplace plan and income before withdrawals is under the 400% FPL cliff. Normal draws taxable, then 401(k), then Roth. Roth first adds nothing to MAGI. Taxable, then Roth, counts only the gain share of a taxable sale and keeps the 401(k) for last. Needs a benchmark premium.",
    id: () => 'aca-draw-order',
    value: inputs => String(inputs.acaTaxFreeFirst || 0),
    parse: Number,
    options: [['0', 'Normal (taxable, 401(k), Roth)'], ['1', 'Roth first'], ['2', 'Taxable, then Roth']],
  }),
  acaQuoteP1: {
    label: 'Benchmark quote today',
    rows: ctx => fieldRow(ctx, { cells: planPersons(ctx.inputs).map(at => ({ at, key: at === 'p1' ? 'acaQuoteP1' : 'acaQuoteP2' })) }, {
      label: 'Benchmark quote today',
      tip: "Each person's own second-lowest-cost Silver premium at their age today, as healthcare.gov shows it, times 12. Guided ACA setup ages it to the year they enroll and adds the quotes into the Silver plan price above.",
    }),
  },
  homeEnabled: toggle('Own or buying a home', 'Own a home, or plan to buy one?'),
  homeOwnedNow: toggle('Own it now', 'Do you own it now?',
    "On asks what the home is worth today, what you owe, your payment and the years left. Off asks for the purchase: price, down payment, loan terms and your age when you buy. Each side keeps its own figures, so you can switch back. An owned home already entered as a past purchase works as before with this off."),
  homePurchasePrice: {
    label: 'Purchase price',
    rows: (ctx, entry) => fieldRow(ctx, entry, Number(ctx.inputs.homeOwnedNow) === 1 ? {
      empty: 'Not entered',
      tip: "Optional. What you paid, plus major improvements. It is the tax basis when the home sells, so it changes only the tax on the gain. Inflation shrinks it in today's dollars, because the tax law does not adjust it. Blank treats today's value as what you paid, so only growth from now on counts as gain. A warning shows if that could understate the tax. It is also the price that decides when PMI ends.",
    } : {}),
  },
  homeKeepAtRetire: toggle('Keep house at retirement', 'Keep house at retirement?', inputs => withPersonNames("Off sells the home the year Person 1 retires and moves the equity, less tax on any gain above the §121 exclusion, to the taxable account. Home costs end then, and no rent replaces them, so include your new rent in your retirement spending. A home bought at or after retirement is always kept. So is the home of someone already retired.", inputs)),
  inflation: {
    label: 'Long-run inflation rate',
    rows: (ctx, entry) => fieldRow(ctx, entry, {
      tip: `Assumed annual inflation. All projections are in constant ${dollarYear(ctx.inputs)} real dollars. Higher inflation shrinks real returns — check sensitivity in the Inflation tab.`,
    }),
  },
  RothConvertEndAge: {
    label: 'Stop converting at age',
    rows: (ctx, entry) => fieldRow(ctx, entry, {
      tip: `The last conversion is the year before this age. Stop before required withdrawals begin, at ${forBoth(ctx.inputs, p => rmdStartAge(ctx.inputs[`${p}BirthYear`]))}. Or stop when Social Security income, from age ${forBoth(ctx.inputs, p => Number(ctx.inputs[`${p}SSAge`]) || 67)}, pushes you into a higher bracket.`,
    }),
  },
  pensions: list('Pensions', lists.pensions),
  spendPhases: list('Spending phases', lists.spendPhases),
  lifeExpenses: list('One-time life expenses', lists.lifeExpenses),
  windfalls: list('One-time windfalls', lists.windfalls),
  longTermCareEvents: list('Long-term care', lists.longTermCareEvents),
  CoveredByPartnerPlan: toggle("Covered by partner's employer plan", 'On their partner’s employer plan while the partner works?',
    'Once retired and until the partner retires, there is no marketplace premium and no Medicare cost. After that, an ACA plan applies until Medicare. Needs the partner still working when this person retires. If the employer has fewer than 20 staff, Medicare usually pays first from 65: enter its cost for those years as life expenses.'),
  CoveredByWorkplacePlan: toggle('Covered by a workplace plan', 'Covered by a workplace retirement plan?',
    "Whether this person is an active participant in a 401(k)/403(b) or similar this year. It gates the Traditional IRA deduction phase-out. With neither of you covered, a Traditional contribution is fully deductible at any income. Not covered but with a covered spouse uses a separate, higher phase-out band."),
  Rule55: toggle('Rule of 55', 'Leaving their employer in or after the year they turn 55 (Rule of 55)?',
    'Turn on if this person will leave the employer that sponsors their 401(k) in or after the year they turn 55. Draws from that 401(k) then skip the 10% penalty before 59½. It needs a retirement age of 55 or later. It does not cover an IRA or a 401(k) rolled into one.'),
  RsuGrants: list('RSU grants', lists.rsuGrants),
  RothConversions: list('Roth conversion ledger', lists.rothConversions),
  InheritedIraEntries: list('Inherited IRAs', lists.inheritedIras),
  NqdcDeferrals: list('Deferred comp (NQDC)', lists.nqdcDeferrals),
}

interface CellNotes {
  /** Marks the input as wrong. */
  error?: string
  /** What the plan does with the value, when that isn't what was typed. */
  note?: string
}

export function rothPhaseoutNote(inputs: FireInputs, p: PersonPrefix): string | undefined {
  const single = usesSingleThresholds(inputs.filingStatus)
  const lo = single ? inputs.rothPhaseoutSingleLo || ROTH_PHASEOUT_SINGLE_LO : inputs.rothPhaseoutMFJLo || ROTH_PHASEOUT_MFJ_LO
  const hi = single ? inputs.rothPhaseoutSingleHi || ROTH_PHASEOUT_SINGLE_HI : inputs.rothPhaseoutMFJHi || ROTH_PHASEOUT_MFJ_HI
  if (isRetiredAt(num(inputs, `${p}Age`), num(inputs, `${p}RetireAge`))) return undefined
  const cf = calcCashFlow(inputs)
  const entered = num(inputs, `${p}RothContrib`)
  const allowed = Math.round(cf[`${p}RothRoom`])
  if (cf.iraIncome <= lo || allowed >= entered) return undefined
  return allowed <= 0
    ? `None allowed: income of ${fmt$(cf.iraIncome)} is over the Roth phase-out limit of ${fmt$(hi)}.`
    : `Only ${fmt$(allowed)} allowed: income of ${fmt$(cf.iraIncome)} is in the Roth phase-out range (${fmt$(lo)}–${fmt$(hi)}).`
}

/** What a person's cell says under its input. */
const CELL_NOTES: Record<string, (inputs: FireInputs, p: PersonPrefix) => CellNotes> = {
  LifeExp: (inputs, p) => {
    const retire = num(inputs, `${p}RetireAge`)
    const life = num(inputs, `${p}LifeExp`)
    return retire > 0 && life > 0 && life < retire ? { error: `Should be later than ${retire}, the retirement age` } : {}
  },
  RothContrib: (inputs, p) => ({ note: rothPhaseoutNote(inputs, p) }),
}

const NO_BENEFIT = 'No Social Security benefit?'

/** Says that a person with no benefit entered has none, so the plan stops asking for one. */
export function NoBenefitRow({ inputs }: { inputs: FireInputs }): React.JSX.Element | null {
  const dismissed = useInputsStore(s => s.ssDismissed)
  const setSsDismissed = useInputsStore(s => s.setSsDismissed)
  const without = planPersons(inputs).filter(p => num(inputs, `${p}SS`) === 0)
  if (without.length === 0) return null
  return (
    <LedgerRow label={NO_BENEFIT} inputs={inputs} cells={without.map(p => ({
      at: p, node: <Switch ariaLabel={cellName(NO_BENEFIT, p, inputs)} checked={dismissed[p]} onChange={next => setSsDismissed(p, next)} />,
    }))} />
  )
}

const personText = (cells: EntryCells['cells'], text: (p: PersonPrefix) => string | null) =>
  cells.flatMap(({ at }) => {
    const shown = at === 'all' ? null : text(at)
    return shown === null || at === 'all' ? [] : [{ at, text: shown }]
  })

/** Rows the app works out from an entry, right under it. */
const ROWS_AFTER: Record<string, (ctx: KeyContext, entry: EntryCells) => React.ReactNode> = {
  homeYearsLeft: ({ inputs }) => {
    const loan = ownedHomeLoan(inputs)
    // When no rate fits, the section's warning says so instead.
    if (!(inputs.homeMonthlyPI > 0 && inputs.homeYearsLeft > 0) || loan.termYrs !== loan.yearsLeft) return null
    return <LedgerTextRow label="Interest rate these imply" inputs={inputs} cells={[{ at: 'all', text: `${(loan.rate * 100).toFixed(2)}%` }]} />
  },
  BirthYear: ({ inputs }, { cells }) => {
    const ages = personText(cells, p => (num(inputs, `${p}BirthYear`) > 0 ? String(num(inputs, `${p}Age`)) : null))
    return ages.length > 0 && <LedgerTextRow label="Current age" inputs={inputs} cells={ages} />
  },
  LifeExp: ({ inputs, wizard }, { cells }) => {
    if (wizard) return null
    const years = personText(cells, p => {
      const left = num(inputs, `${p}RetireAge`) - num(inputs, `${p}Age`)
      if (!(num(inputs, `${p}RetireAge`) > 0 && num(inputs, `${p}Age`) > 0)) return null
      return left >= 0 ? `${left} yrs` : `${-left} yrs ago`
    })
    return years.length > 0 && <LedgerTextRow label="Years to retirement" inputs={inputs} cells={years} />
  },
  SSAge: ({ inputs }) => <NoBenefitRow inputs={inputs} />,
  annualSpend: ({ inputs, wizard }) => !wizard && <RetirementHousingRows inputs={inputs} />,
  swr: ({ inputs, wizard }) => {
    const target = fireTargetToday(inputs)
    if (wizard || !(num(inputs, 'annualSpend') > 0 && num(inputs, 'swr') > 0 && target > 0)) return null
    return <LedgerTextRow label={`${FIRE_TARGET} today, ${BEFORE_SS}`} inputs={inputs} cells={[{ at: 'all', text: fmtApprox(target) }]} />
  },
}

const stripPrefix = (key: string): string => (/^(p[12]|v[12])/.test(key) ? key.slice(2) : key)

export function findKeyRenderer(key: string): KeyRenderer | undefined {
  return KEY_RENDERERS[key] ?? KEY_RENDERERS[stripPrefix(key)]
}

export function hasKeyRenderer(entryKey: string): boolean {
  return entryKey in KEY_RENDERERS
}

/** The rows of one manifest entry. `entryKey` is the key as the manifest stores it: a person or vehicle suffix, or a full
 *  household key. */
function entryRows(ctx: KeyContext, entryKey: string, entry: EntryCells): React.ReactNode {
  const custom = KEY_RENDERERS[entryKey]
  const notes = CELL_NOTES[entryKey]
  return (
    <>
      {custom ? custom.rows(ctx, entry) : fieldRow(ctx, entry, notes && { under: p => notes(ctx.inputs, p) })}
      {ROWS_AFTER[entryKey]?.(ctx, entry)}
    </>
  )
}

/** A household entry: across the columns, or in the column of the one person it is about. */
export const householdRows = (ctx: KeyContext, key: InputKey, level?: RowLevel, owner?: PersonPrefix): React.ReactNode =>
  entryRows(ctx, key, { cells: [{ at: owner ?? 'all', key }], level })

/** A person entry: one row, with a cell for each person it is shown for. */
export const personRows = (ctx: KeyContext, suffix: PersonSuffix, shownFor: readonly PersonPrefix[], level?: RowLevel): React.ReactNode =>
  entryRows(ctx, suffix, { cells: shownFor.map(p => ({ at: p, key: personKey(p, suffix) })), level })

/** A plain per-person field on its own, without the rows the Inputs tab adds under it. */
export function PersonFieldRow({ suffix, shownFor, inputs, update }: {
  suffix: PersonSuffix
  shownFor: readonly PersonPrefix[]
  inputs: FireInputs
  update: TabProps['update']
}): React.JSX.Element {
  return <>{fieldRow({ inputs, update, onNav: () => {} }, { cells: shownFor.map(p => ({ at: p, key: personKey(p, suffix) })) })}</>
}

/** One vehicle: its name, then its figures under it. Vehicles are the household's, so every cell spans the columns. */
export function vehicleRows(ctx: KeyContext, index: number, suffixes: readonly VehicleSuffix[]): React.ReactNode {
  const v = VEHICLE_PREFIXES[index]
  const title = `Vehicle ${index + 1}`
  const name = String(ctx.inputs[`${v}Label`] || title)
  return suffixes.map(suffix => {
    const head = suffix === 'Label'
    return (
      <React.Fragment key={suffix}>
        {fieldRow(ctx, { cells: [{ at: 'all', key: `${v}${suffix}` as InputKey }], level: head ? 'head' : 'sub', of: head ? undefined : name }, head ? { label: title } : {})}
      </React.Fragment>
    )
  })
}
