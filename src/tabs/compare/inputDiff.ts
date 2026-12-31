import { seppIsOn } from '../../calc/tax'
import type { FireInputs } from '../../types/index'
import { formatInput } from '../../report/buildPlanReport'
import { fmtPct } from '../../format/index'
import { isStateTaxEdited, isStateTaxSnapshot, stateMoveLabel } from '../../state/stateTaxSnapshot'
import { INPUT_GROUPS, PERSON_PREFIXES, VEHICLE_PREFIXES, personKey, type InputKey, type PersonPrefix } from '../inputs/sections'

export interface DiffLine {
  key: InputKey
  label: string
  section: string
  cells: string[]
}

const NONE = '—'

const sortedKeys = (_k: string, v: unknown): unknown =>
  v && typeof v === 'object' && !Array.isArray(v)
    ? Object.fromEntries(Object.entries(v).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)))
    : v

/** Custom and unset compute the same, but read differently here: one is a choice, the other a gap. */
export function stateSelectionLabel(I: FireInputs): string {
  const sel = I.stateTaxSelection
  if (isStateTaxSnapshot(sel)) return `${sel.state} · ${sel.tableYear}${isStateTaxEdited(sel) ? ' · edited' : ''}`
  const rate = fmtPct(I.stateTaxRate || 0)
  return sel === 'custom' ? `Custom ${rate}` : `Not set (${rate})`
}

/** What has to be equal for two plans to agree on an input; the text shown can be equal when this is not. */
function identity(I: FireInputs, key: InputKey): string {
  if (key === 'stateTaxSelection' && !isStateTaxSnapshot(I.stateTaxSelection)) return stateSelectionLabel(I)
  if (key === 'sepp72tEnabled') return String(seppIsOn(I))
  if (key === 'stateMoveSelection') return JSON.stringify([I.stateMoveAge, I.stateMoveSelection], sortedKeys)
  return JSON.stringify(I[key] ?? null, sortedKeys)
}

function textOf(I: FireInputs, key: InputKey): string {
  if (key === 'stateTaxSelection') return stateSelectionLabel(I)
  if (key === 'stateMoveSelection') return stateMoveLabel(I)
  return formatInput(I, key)?.value ?? NONE
}

/** When each entry of a list happens, for two lists with the same count and total. */
function timing(I: FireInputs, key: InputKey): string {
  const list = I[key] as unknown
  if (!Array.isArray(list)) return ''
  return (list as Record<string, unknown>[]).map((e) => {
    const when = e.startAge && e.endAge ? `${e.startAge}–${e.endAge}` : e.age ?? e.startAge ?? e.onsetAge ?? e.payoutYear ?? e.year ?? e.decedentDeathYear
    return [e.label, when].filter(Boolean).join(' ')
  }).join(', ')
}

/** The name the plans share for a person, or "Person 1" / "Person 2" when they differ or have none. */
export const personLabel = (plans: readonly FireInputs[], p: PersonPrefix): string => {
  const names = new Set(plans.filter((I) => p === 'p1' || I.p2Enabled !== 0).map((I) => I[`${p}Name`] || ''))
  const [only] = names
  return names.size === 1 && only ? only : p === 'p1' ? 'Person 1' : 'Person 2'
}

/** Every input the plans disagree on, in Inputs order. It walks the Inputs manifest, so a new input is covered as soon
 *  as it is added there. An input that is switched off in a plan, or belongs to a partner it doesn't have, shows "—". */
export function inputDiffLines(plans: readonly FireInputs[]): DiffLine[] {
  const out: DiffLine[] = []
  const seen = new Set<InputKey>()
  const add = (section: string, key: InputKey, owner: string | null, active: (I: FireInputs) => boolean): void => {
    if (seen.has(key)) return
    seen.add(key)
    const on = plans.map(active)
    if (!on.some(Boolean) || new Set(plans.map((I, i) => (on[i] ? identity(I, key) : NONE))).size < 2) return
    const label = formatInput(plans[on.indexOf(true)], key)?.label
    if (!label) return
    let cells = plans.map((I, i) => (on[i] ? textOf(I, key) : NONE))
    if (new Set(cells).size === 1) {
      const when = plans.map((I) => timing(I, key))
      cells = cells.map((c, i) => (new Set(when).size > 1 ? `${c} (${when[i]})` : `${c} (details differ)`))
    }
    out.push({ key, label: owner && !label.includes(owner) ? `${owner}: ${label}` : label, section, cells })
  }

  for (const s of INPUT_GROUPS.flatMap((g) => g.sections)) {
    for (const e of s.household) {
      add(s.label, e.key, null, (I) => !e.visible || e.visible(I))
      if (e.extraKeys?.includes('filingStatus')) add(s.label, 'filingStatus', null, () => true)
    }
    for (const e of s.person) {
      if (e.key === 'Name') continue
      for (const p of PERSON_PREFIXES) {
        add(s.label, personKey(p, e.key), personLabel(plans, p), (I) => (p === 'p1' || I.p2Enabled !== 0) && (!e.visible || e.visible(I, p)))
      }
    }
    for (const e of s.vehicle) VEHICLE_PREFIXES.forEach((v, i) => add(s.label, `${v}${e.key}` as InputKey, `Vehicle ${i + 1}`, () => true))
  }
  return out
}
