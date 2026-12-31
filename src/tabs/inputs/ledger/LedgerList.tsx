import React, { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { FieldInput, Switch } from '@corollary/ui'
import { useItemInput } from '../../../components/ItemField'
import { MAX_LIST_ENTRIES } from '../../../constants/financial'
import type { FieldType, FireInputs, TabProps } from '../../../types/index'
import type { InputKey, PersonPrefix } from '../sections'
import { personName } from '../shared'
import { LedgerRow, SelectControl, cellName, planPersons, type Column, type LedgerCell } from './LedgerRow'

type Entry = Record<string, unknown>

/** One value of a list entry, a row of its own. */
export interface ListField<T> {
  key: keyof T & string
  label: string
  tip?: string
  kind: FieldType | 'switch' | 'choice'
  /** A unit after the value, e.g. "/mo". */
  suffix?: string
  options?: readonly (readonly [string, string])[]
  /** Leaves the field out of an entry it does not apply to. */
  shown?: (entry: T) => boolean
  /** A line under the value that says what the plan makes of it. */
  under?: (entry: T) => string | undefined
}

export interface ListSpec<T> {
  /** One entry, e.g. "RSU grant"; its rows read "RSU grant 1". */
  entry: string
  add: string
  tip?: string
  blank: () => T
  /** The first field sits in the entry's own row, beside its menu. */
  fields: readonly [ListField<T>, ...ListField<T>[]]
  /** Earlier entries win, so the menu can move one up or down. */
  ordered?: boolean
  /** The entries sit in one household list and each names its person. */
  owned?: boolean
}

/** An entry of one column: `index` is its place in the stored list, which can also hold the other person's. */
interface Placed { entry: Entry; index: number }

interface ListColumn { at: Column; key: InputKey; entries: Placed[] }

function EntryControl({ field, value, ariaLabel, onChange }: { field: ListField<Entry>; value: string | number; ariaLabel: string; onChange: (next: string | number) => void }): React.JSX.Element {
  const { note, input } = useItemInput(value, field.kind as FieldType, onChange)
  return (
    <>
      <FieldInput ariaLabel={ariaLabel} tip={field.tip} suffix={field.suffix} placeholder={field.kind === 'text' ? field.label : undefined} {...input} />
      {note && <div className="fr-note" role="status">{note}</div>}
    </>
  )
}

function control(field: ListField<Entry>, entry: Entry, ariaLabel: string, patch: (fields: Entry) => void): React.ReactNode {
  const value = entry[field.key] as string | number
  const set = (next: unknown): void => patch({ [field.key]: next })
  const note = field.under?.(entry)
  return (
    <>
      {field.kind === 'switch'
        ? <Switch checked={Number(value) === 1} ariaLabel={ariaLabel} tip={field.tip} onChange={on => set(on ? 1 : 0)} />
        : field.kind === 'choice'
          ? <SelectControl value={String(value)} ariaLabel={ariaLabel} tip={field.tip} onChange={set}>{field.options?.map(([v, text]) => <option key={v} value={v}>{text}</option>)}</SelectControl>
          : <EntryControl field={field} value={value} ariaLabel={ariaLabel} onChange={set} />}
      {note && <div className="lg-cell-under">{note}</div>}
    </>
  )
}

interface MenuItem { label: string; go: () => void; off?: boolean; title?: string; danger?: boolean }

function EntryMenu({ name, items }: { name: string; items: MenuItem[] }): React.JSX.Element {
  const [open, setOpen] = useState(false)
  const root = useRef<HTMLDivElement>(null)
  const button = useRef<HTMLButtonElement>(null)
  const enabled = (): HTMLButtonElement[] => [...root.current?.querySelectorAll<HTMLButtonElement>('[role="menuitem"]:not(:disabled)') ?? []]

  useEffect(() => {
    if (!open) return
    enabled()[0]?.focus()
    const onDown = (e: MouseEvent): void => { if (!root.current?.contains(e.target as Node)) setOpen(false) }
    document.addEventListener('mousedown', onDown)
    return () => document.removeEventListener('mousedown', onDown)
  }, [open])

  function onKey(e: React.KeyboardEvent): void {
    if (e.key === 'Escape' || e.key === 'Tab') {
      if (e.key === 'Escape') e.preventDefault()
      setOpen(false)
      button.current?.focus()
      return
    }
    const step = { ArrowDown: 1, ArrowUp: -1 }[e.key]
    if (!step) return
    e.preventDefault()
    const all = enabled()
    all[(all.indexOf(document.activeElement as HTMLButtonElement) + step + all.length) % all.length]?.focus()
  }

  return (
    <div className="lg-menu" ref={root}>
      <button ref={button} type="button" className="lg-menu-button" aria-label={`Options for ${name}`} aria-haspopup="menu" aria-expanded={open} onClick={() => setOpen(o => !o)}>⋯</button>
      {open && (
        <div className="lg-menu-items" role="menu" aria-label={name} onKeyDown={onKey}>
          {items.map(({ label, go, off, title, danger }) => (
            <button key={label} type="button" role="menuitem" tabIndex={-1} className={danger ? 'danger' : undefined} disabled={off} title={title} onClick={() => { setOpen(false); go() }}>{label}</button>
          ))}
        </div>
      )}
    </div>
  )
}

const insert = <U,>(list: readonly U[], at: number, value: U): U[] => [...list.slice(0, at), value, ...list.slice(at)]
const without = <U,>(list: readonly U[], at: number): U[] => list.filter((_, i) => i !== at)
const swapped = <U,>(list: readonly U[], a: number, b: number): U[] => list.map((v, i) => (i === a ? list[b] : i === b ? list[a] : v))

type Lists = Partial<Record<InputKey, Entry[]>>

/** A stable id per stored entry. With the position as the key, a half-typed draft would stay behind when the list shifts
 *  and show against whichever entry took its place. */
function useEntryIds(lists: Lists) {
  const [state, setState] = useState<{ ids: Partial<Record<string, number[]>>; next: number }>({ ids: {}, next: 0 })
  let { ids, next } = state
  for (const [key, list] of Object.entries(lists)) {
    // A length nothing here caused means the caller replaced the list: a scenario load, an undo, a reset.
    if (ids[key]?.length === list.length) continue
    const from = next
    ids = { ...ids, [key]: list.map((_, i) => from + i) }
    next = from + list.length
  }
  if (ids !== state.ids) setState({ ids, next })
  const change = (key: string, edit: (ids: number[], fresh: number) => number[]): void =>
    setState(prev => ({ ids: { ...prev.ids, [key]: edit(prev.ids[key] ?? [], prev.next) }, next: prev.next + 1 }))
  return { ids, change }
}

/**
 * A list of entries as rows of the table. Entry 1 of each person shares its rows, so a value is always under its owner;
 * a household list spans the columns. An empty place holds a dash, and the last row adds an entry in either column.
 */
export function LedgerList<T extends object>({ spec: typed, cells, inputs, update }: {
  spec: ListSpec<T>
  /** The stored lists: one for each person, or the household's one. */
  cells: { at: Column; key: InputKey }[]
  inputs: FireInputs
  update: TabProps['update']
}): React.JSX.Element {
  const spec = typed as unknown as ListSpec<Entry>
  const persons = planPersons(inputs)
  const lists: Lists = Object.fromEntries(cells.map(c => [c.key, (inputs[c.key] as unknown as Entry[] | undefined) ?? []]))
  const { ids, change } = useEntryIds(lists)

  const placed = (key: InputKey): Placed[] => (lists[key] ?? []).map((entry, index) => ({ entry, index }))
  const columns: ListColumn[] = spec.owned
    ? persons.map(at => ({ at, key: cells[0].key, entries: placed(cells[0].key).filter(e => (e.entry.person === 'p2' ? 'p2' : 'p1') === at) }))
    : cells.map(({ at, key }) => ({ at, key, entries: placed(key) }))

  // A field commits its draft on blur, and clicking a button blurs it first, so an edit can land between this render and
  // the click: read the freshest lists, not the ones this render saw.
  const latest = useRef(lists)
  useLayoutEffect(() => { latest.current = lists })
  const stored = (key: InputKey): Entry[] => latest.current[key] ?? []
  const write = (key: InputKey, list: Entry[]): void => {
    latest.current = { ...latest.current, [key]: list }
    update(key, list as never)
  }

  // Where the focus goes once the change is on screen: an entry's first field, else that column's Add button.
  const root = useRef<HTMLDivElement>(null)
  const focusNext = useRef<{ at: Column; row: number } | null>(null)
  const [, afterChange] = useState(0)
  const focusOn = (at: Column, row: number): void => {
    focusNext.current = { at, row }
    afterChange(n => n + 1)
  }
  useLayoutEffect(() => {
    const to = focusNext.current
    if (!to) return
    focusNext.current = null
    const cell = root.current?.querySelector<HTMLElement>(`[data-row="${to.row}"] > [data-column="${to.at}"][data-entry]`)
      ?? root.current?.querySelector<HTMLElement>(`[data-add] > [data-column="${to.at}"]`)
    cell?.querySelector<HTMLElement>('input, select, [role="switch"], button')?.focus({ preventScroll: true })
    cell?.scrollIntoView?.({ block: 'nearest' })
  })

  const isFull = (key: InputKey): boolean => (lists[key] ?? []).length >= MAX_LIST_ENTRIES
  const full = (key: InputKey) => (isFull(key) ? { off: true, title: `Maximum of ${MAX_LIST_ENTRIES} reached` } : {})
  const insertInto = (key: InputKey, index: number, entry: Entry): void => {
    write(key, insert(stored(key), index, entry))
    change(key, (list, fresh) => insert(list, index, fresh))
  }
  const removeFrom = (key: InputKey, index: number): void => {
    write(key, without(stored(key), index))
    change(key, list => without(list, index))
  }
  const add = ({ at, key, entries }: ListColumn): void => {
    insertInto(key, stored(key).length, { ...spec.blank(), ...(spec.owned ? { person: at } : {}) })
    focusOn(at, entries.length)
  }

  function menuFor(column: ListColumn, row: number): MenuItem[] {
    const { at, key, entries } = column
    const { index } = entries[row]
    const other = persons.find(p => p !== at) as PersonPrefix | undefined
    const swapWith = (to: number): void => {
      const target = entries[to].index
      write(key, swapped(stored(key), index, target))
      change(key, list => swapped(list, index, target))
      focusOn(at, to)
    }
    const moveOver = (to: ListColumn): void => {
      const entry = stored(key)[index]
      if (spec.owned) {
        write(key, stored(key).map((e, i) => (i === index ? { ...e, person: to.at } : e)))
        focusOn(to.at, to.entries.filter(e => e.index < index).length)
      } else {
        removeFrom(key, index)
        insertInto(to.key, stored(to.key).length, entry)
        focusOn(to.at, to.entries.length)
      }
    }
    const toColumn = at === 'all' ? undefined : columns.find(c => c.at === other)
    return [
      ...(spec.ordered ? [
        { label: 'Move up', off: row === 0, go: () => swapWith(row - 1) },
        { label: 'Move down', off: row === entries.length - 1, go: () => swapWith(row + 1) },
      ] : []),
      { label: 'Duplicate', ...full(key), go: () => { insertInto(key, index + 1, { ...stored(key)[index] }); focusOn(at, row + 1) } },
      ...(toColumn && other ? [{ label: `Move to ${personName(inputs, other)}`, ...(spec.owned ? {} : full(toColumn.key)), go: () => moveOver(toColumn) }] : []),
      { label: 'Remove', danger: true, go: () => { removeFrom(key, index); focusOn(at, row) } },
    ]
  }

  const rowCount = Math.max(0, ...columns.map(c => c.entries.length))
  const fieldRow = (row: number, field: ListField<Entry>, head: boolean): React.ReactNode => {
    const title = `${spec.entry} ${row + 1}`
    const rowCells = columns.flatMap((column): LedgerCell[] => {
      const { at, key, entries } = column
      const slot = entries[row]
      if (!slot || (field.shown && !field.shown(slot.entry))) return []
      const patch = (fields: Entry): void => write(key, stored(key).map((e, i) => (i === slot.index ? { ...e, ...fields } : e)))
      const input = control(field, slot.entry, cellName(`${title}, ${field.label}`, at, inputs), patch)
      return [{
        at,
        ...(head ? { field: key, entry: slot.index } : {}),
        node: (
          <React.Fragment key={ids[key]?.[slot.index]}>
            {head ? <div className="lg-entry-head"><div>{input}</div><EntryMenu name={cellName(title, at, inputs)} items={menuFor(column, row)} /></div> : input}
          </React.Fragment>
        ),
      }]
    })
    return rowCells.length > 0 && (
      <LedgerRow key={field.key} row={head ? row : undefined} label={head ? title : field.label} tip={field.tip} level={head ? 'head' : 'sub'} inputs={inputs} cells={rowCells} />
    )
  }

  return (
    <div className="lg-list" ref={root}>
      {/* The handlers built here read `latest` only when called from an event, never during render. */}
      {/* eslint-disable-next-line react-hooks/refs */}
      {Array.from({ length: rowCount }, (_, row) => (
        <React.Fragment key={row}>{spec.fields.map((field, i) => fieldRow(row, field, i === 0))}</React.Fragment>
      ))}
      <LedgerRow add label={spec.add} tip={spec.tip} inputs={inputs} cells={columns.map(column => {
        const { off, title } = full(column.key)
        return {
          at: column.at,
          field: column.key,
          node: <button type="button" className="lg-add" aria-label={column.at === 'all' || persons.length === 1 ? spec.add : `${spec.add} for ${personName(inputs, column.at)}`} disabled={off} title={title} onClick={() => add(column)}>+ Add</button>,
        }
      })} />
    </div>
  )
}
