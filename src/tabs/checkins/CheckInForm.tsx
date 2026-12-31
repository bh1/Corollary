import React, { useEffect, useMemo, useRef, useState } from 'react'
import { FieldInput, commitOpenDrafts } from '@corollary/ui'
import type { CheckIn, CheckInBalances, FieldType, FireInputs } from '../../types/index'
import { balancesFromPlan, isIsoDate, planChangedSince } from '../../state/checkInHistory'
import { MAX_LABEL_CHARS } from '../../constants/financial'
import { displayValue, tryParseValue } from '../../format/index'
import { CardTitle } from '../../components/CardTitle'
import { TipIcon } from '../../components/Tooltip'
import { personName } from '../inputs/shared'
import { inputsPath } from '../inputs/sections'
import { checkInFields, fmtDate, fundedSoon, localToday, planUpdateFields, someoneRetired } from './fields'

const UNIT = { dollar: 'dollar', pct: 'percent', num: 'none', text: 'none' } as const
/** 'raw' is a date or a rate: kept as typed and checked on saving. */
type Kind = FieldType | 'raw'

const parse = (raw: string, kind: Kind): number | null => {
  if (kind === 'text' || kind === 'raw') return null
  const n = tryParseValue(raw, kind)
  return typeof n === 'number' && n >= 0 ? n : null
}
/** What the field shows once the edit is confirmed: the amount with its commas, or the text as typed when it isn't one. */
const tidy = (raw: string, kind: Kind): string => {
  const n = raw.trim() === '' ? null : parse(raw, kind)
  return n === null ? raw.trim() : String(displayValue(n, kind as FieldType))
}

function Row({ name, label, ariaLabel = label, value, kind, bad, placeholder, tip, onCommit }: {
  name: string
  label: string
  ariaLabel?: string
  value: string
  kind: Kind
  bad?: boolean
  placeholder?: string
  tip?: string
  onCommit: (raw: string) => void
}): React.JSX.Element {
  return (
    <div className="fr">
      <label htmlFor={`ci-${name}`}>{label}{tip && <TipIcon text={tip} inField />}</label>
      <FieldInput id={`ci-${name}`} ariaLabel={ariaLabel} value={value} onCommit={onCommit} error={bad} placeholder={placeholder} tip={tip}
        unit={kind === 'raw' ? 'none' : UNIT[kind]} inputMode={kind === 'text' ? undefined : kind === 'raw' ? 'numeric' : 'decimal'} maxLength={kind === 'text' ? MAX_LABEL_CHARS : undefined} />
    </div>
  )
}

/** Worded like the plan's own spending field for the same people, since that is the figure it is compared with. */
const spendTip = (inputs: FireInputs): string => `What you spent on living in the last 12 months, ${someoneRetired(inputs)
  ? 'without healthcare or the costs of a home you own'
  : 'including your rent or mortgage payment'}. It is compared with your plan's spending for the same stretch, and doesn't change it.`

export interface CheckInFormResult {
  checkIn: Omit<CheckIn, 'id'>
  /** The plan fields the user changed, or null when the plan is to be left alone. */
  plan: Partial<FireInputs> | null
}

/** One form for the yearly visit: balances as the statements show them and, with the box ticked, the rest of the plan's
 *  "as of today" figures. `start` is the form before a baseline is frozen: it only brings the plan up to date, and holds its button's words. */
export function CheckInForm({ inputs, last, earliest, baselineFrom, nameBaseline = false, start, onSave, onCancel }: {
  inputs: FireInputs
  last?: CheckIn
  /** No check-in before the first baseline: there is nothing to measure it against, so no table would show it. */
  earliest?: string
  /** The date of the baseline a typed inflation figure is measured from. */
  baselineFrom?: string
  /** Names that baseline in the label too: there is more than one. */
  nameBaseline?: boolean
  start?: string
  /** Resolves to a message when the check-in could not be saved; the form then stays open. */
  onSave: (r: CheckInFormResult) => Promise<string | null>
  onCancel: () => void
}): React.JSX.Element {
  const fields = useMemo(() => checkInFields(inputs, last, fundedSoon(inputs)), [inputs, last])
  const planFields = useMemo(() => planUpdateFields(inputs, fields), [inputs, fields])
  const [initial] = useState<Record<string, string>>(() => {
    const plan = balancesFromPlan(inputs)
    // The later of the two: balances changed on Inputs since the last check-in are the ones to start from, and an account
    // recorded then that the plan no longer holds has been emptied.
    const emptied = Object.fromEntries(Object.keys(last?.balances ?? {}).map(k => [k, 0]))
    const from: CheckInBalances = !last || planChangedSince(inputs, last) ? { ...emptied, ...plan } : last.balances
    return {
      ...Object.fromEntries(fields.map(f => [f.key, from[f.key] !== undefined ? tidy(String(Math.round(from[f.key]!)), 'dollar') : ''])),
      ...Object.fromEntries(planFields.map(f => [f.key, f.empty && !inputs[f.key] ? '' : String(displayValue(inputs[f.key], f.type))])),
      date: localToday(), spend: '', inflation: '', note: '',
    }
  })
  const [values, setValues] = useState(initial)
  // Saving confirms the field still being typed in, then reads every value at once, before the next render.
  const latest = useRef(initial)
  const [updatePlan, setUpdatePlan] = useState(true)
  const [saving, setSaving] = useState(false)
  const [problem, setProblem] = useState<string | null>(null)

  const set = (key: string, kind: Kind, raw: string) => {
    latest.current = { ...latest.current, [key]: tidy(raw, kind) }
    setValues(latest.current)
    setProblem(null)
  }
  const kinds: Record<string, Kind> = {
    ...Object.fromEntries(fields.map(f => [f.key, 'dollar'])), ...Object.fromEntries(planFields.map(f => [f.key, f.type])), spend: 'dollar',
  }
  const badAmount = (key: string, v = values) => v[key] !== '' && parse(v[key]!, kinds[key]!) === null
  // The same range sanitizeHistory keeps (−50% … +500%), so a saved figure is never silently dropped.
  const badInflation = (v = values) => v.inflation !== '' && !(Number(v.inflation) > -50 && Number(v.inflation) < 500)
  const tooEarly = (v = values) => earliest !== undefined && isIsoDate(v.date) && v.date! < earliest
  const badDate = (v = values) => !isIsoDate(v.date) || tooEarly(v)
  const older = !!last && isIsoDate(values.date) && values.date < last.date

  const formRef = useRef<HTMLFormElement>(null)
  useEffect(() => { formRef.current?.querySelector<HTMLInputElement>('.ci-form-grid input')?.focus() }, [])

  const refuse = (key: string, why: string) => {
    // Focus first: leaving a field confirms it, which clears the last message.
    formRef.current?.querySelector<HTMLInputElement>(`#ci-${key}`)?.focus()
    setProblem(why)
  }

  async function submit(e: React.FormEvent) {
    e.preventDefault()
    if (saving) return
    commitOpenDrafts()
    const v = latest.current
    if (badDate(v)) return refuse('date', tooEarly(v) ? `A check-in can't be dated before tracking started (${fmtDate(earliest!)}).` : 'Enter the date as YYYY-MM-DD.')
    const intoPlan = !!start || (updatePlan && !(last && v.date! < last.date))
    const amounts = [
      ...fields.map(f => ({ key: String(f.key), label: `${f.label}, ${personName(inputs, f.person)}` })),
      { key: 'spend', label: 'Spending last year' },
      ...(intoPlan ? planFields.map(f => ({ key: String(f.key), label: f.label })) : []),
    ]
    const wrong = amounts.find(f => badAmount(f.key, v))
    if (wrong) return refuse(wrong.key, `“${wrong.label}” isn’t an amount.`)
    if (badInflation(v)) return refuse('inflation', 'Inflation has to be between −50% and 500%.')
    const balances: CheckInBalances = {}
    for (const f of fields) if (v[f.key] !== '') balances[f.key] = parse(v[f.key]!, 'dollar')!
    const plan = Object.fromEntries(planFields.filter(f => v[f.key] !== '' && v[f.key] !== initial[f.key]).map(f => [f.key, parse(v[f.key]!, f.type)!]))
    setSaving(true)
    const failed = await onSave({
      checkIn: {
        date: v.date!, balances,
        ...(v.spend !== '' ? { spendLastYear: parse(v.spend!, 'dollar')! } : {}),
        ...(v.inflation !== '' ? { inflationSinceBaseline: Number(v.inflation) / 100 } : {}),
        ...(v.note ? { note: v.note } : {}),
      },
      plan: intoPlan ? plan : null,
    })
    // Saved, the form is gone; only a failure leaves it here.
    if (failed) {
      setSaving(false)
      setProblem(failed)
    }
  }

  const people = [...new Set(fields.map(f => f.person))]
  const showPlanFields = planFields.length > 0 && (start || (updatePlan && !older))
  const inherited = (inputs.p1InheritedIraEntries ?? []).length + (inputs.p2Enabled ? (inputs.p2InheritedIraEntries ?? []).length : 0) > 0
  return (
    <form ref={formRef} data-own-undo="" className="ci-form" aria-label={start ? 'Your balances today' : 'New check-in'} onSubmit={e => void submit(e)} noValidate>
      <CardTitle>{start ? 'Your balances today' : 'New check-in'}</CardTitle>
      {!start && <Row name="date" label="Date" value={values.date!} kind="raw" bad={badDate()} placeholder="YYYY-MM-DD" onCommit={raw => set('date', 'raw', raw)} />}
      <div className="ci-form-grid">
        {people.map(p => (
          <div key={p}>
            <div className="ci-person">{personName(inputs, p)}</div>
            {fields.filter(f => f.person === p).map(f => (
              <Row key={f.key} name={f.key} label={f.label} ariaLabel={`${f.label}, ${personName(inputs, p)}`} value={values[f.key] ?? ''} kind="dollar" bad={badAmount(f.key)} onCommit={raw => set(f.key, 'dollar', raw)} />
            ))}
          </div>
        ))}
      </div>
      {!start && (
        <>
          <div className="ci-form-grid">
            <Row name="spend" label="Spending last year (optional)" value={values.spend!} kind="dollar" bad={badAmount('spend')} tip={spendTip(inputs)} onCommit={raw => set('spend', 'dollar', raw)} />
            <Row name="inflation" label={`Inflation since ${nameBaseline && baselineFrom ? `the ${fmtDate(baselineFrom)} baseline` : 'baseline'}, % (optional)`}
              tip={`The total rise in prices since ${baselineFrom ? fmtDate(baselineFrom) : 'the baseline'}, not a yearly rate. Leave it blank to use your plan's rate.`} value={values.inflation!} kind="raw" bad={badInflation()} placeholder="plan’s rate" onCommit={raw => set('inflation', 'raw', raw)} />
          </div>
          <Row name="note" label="Note (optional)" value={values.note!} kind="text" onCommit={raw => set('note', 'text', raw)} />
          <div className="ci-tick">
            <label>
              <input type="checkbox" checked={updatePlan && !older} disabled={older} onChange={e => setUpdatePlan(e.target.checked)} />
              <span>Also update my plan</span>
            </label>
            <TipIcon text="Puts these balances and the figures below into your plan as one change, with one Undo. Untick it to record the check-in only." />
          </div>
          {older && <div className="note">{`This is dated before your last check-in (${fmtDate(last.date)}), so your plan stays as it is.`}</div>}
        </>
      )}
      {showPlanFields && (
        <>
          <div className="ci-person">Changed since last time? (optional)</div>
          <div className="ci-form-grid">
            {planFields.map(f => <Row key={f.key} name={f.key} label={f.label} value={values[f.key] ?? ''} kind={f.type} bad={badAmount(f.key)} placeholder={f.empty} tip={f.tip} onCommit={raw => set(f.key, f.type, raw)} />)}
          </div>
        </>
      )}
      {inherited && (start || updatePlan) && !older && <div className="note">{`Update inherited IRA balances in ${inputsPath('inherited')}.`}</div>}
      <div className="ci-actions">
        {problem && <span className="ci-problem" role="alert">{problem}</span>}
        <button type="button" className="btn sm" onClick={onCancel}>Cancel</button>
        <button type="submit" className="btn sm primary" disabled={saving}>{start ?? 'Save check-in'}</button>
      </div>
    </form>
  )
}
