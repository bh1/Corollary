import React, { useState } from 'react'
import type { TraceNode } from '../calc/trace/types'
import type { FireInputs } from '../types/index'
import { describeKey, type DriverLabel } from './labels'
import { BADGE_LABEL, badgeFor, describeConstant, fillFormula, formatNodeValue, goKeyFor, isConstant, legalFor, openExternal } from './sources'

interface Props {
  root: TraceNode
  inputs: FireInputs
  onGo: (to: DriverLabel) => void
  /** False for a trace that cannot fold into the live strip, so its rows offer no Edit link. */
  canEdit?: boolean
  /** The same calculation on the other return model: a row that differs there is tagged and shows that value. */
  compare?: { name: string; root: TraceNode }
}

const byId = (root: TraceNode, into: Map<string, TraceNode> = new Map()): Map<string, TraceNode> => {
  into.set(root.id, root)
  ;(root.children ?? []).forEach(c => byId(c, into))
  return into
}

/** A row the other model has and this one does not, placed where the other model lists it, so every input shows. */
const withGhosts = (node: TraceNode, other: ReadonlyMap<string, TraceNode> | undefined): { node: TraceNode; ghost: boolean }[] => {
  const own = (node.children ?? []).map(n => ({ node: n, ghost: false }))
  const theirs = other?.get(node.id)?.children ?? []
  if (!theirs.length) return own
  const ids = new Set(own.map(o => o.node.id))
  const merged = [...own]
  theirs.forEach((t, i) => {
    if (ids.has(t.id)) return
    const prev = theirs.slice(0, i).reverse().find(p => merged.some(m => m.node.id === p.id))
    const at = prev ? merged.findIndex(m => m.node.id === prev.id) + 1 : 0
    merged.splice(at, 0, { node: t, ghost: true })
  })
  return merged
}

interface RowProps extends Omit<Props, 'root' | 'compare'> {
  node: TraceNode
  other?: ReadonlyMap<string, TraceNode>
  otherName?: string
  /** Only the other model has this row: it shows as not used here, with the other model's value beneath. */
  ghost?: boolean
  depth: number
  open: ReadonlySet<string>
  toggle: (id: string) => void
}

// The first two layers are always open. A deeper group starts closed behind one link on its own row.
function Row({ node, depth, inputs, open, toggle, onGo, canEdit = true, other, otherName, ghost = false }: RowProps): React.JSX.Element {
  const twin = other?.get(node.id)
  const differs = ghost || (!!other && (!twin || twin.value !== node.value))
  const kids = ghost ? [] : withGhosts(node, other)
  const has = kids.length > 0 && !ghost
  const expanded = has && (depth === 0 || open.has(node.id))
  const details = !has || expanded
  const badge = badgeFor(node)
  const formula = details ? fillFormula(node) : null
  const goKey = goKeyFor(node)
  const go = goKey && canEdit && !ghost ? describeKey(inputs, goKey) : null
  const legal = details ? (node.alsoUses ?? []).filter(isConstant) : []
  const showSub = differs || badge !== 'calc' || !!formula || (details && !!node.note) || !!go || (has && depth > 0)

  return (
    <>
      <div className="trace-row" style={{ paddingLeft: depth * 18 }} data-node={node.id}>
        <div className="trace-row-m">
          <span>{node.label}</span>
          <span className="trace-row-v">{ghost ? 'not used' : formatNodeValue(node.value, node.format)}</span>
        </div>
        {showSub && (
          <div className="trace-row-s">
            {differs && <span className="trace-badge differs">differs</span>}
            {badge !== 'calc' && <span className={`trace-badge ${badge}`}>{BADGE_LABEL[badge]}</span>}
            {formula && <span className="trace-formula">{formula}</span>}
            {details && node.note && <span>{node.note}</span>}
            {(node.source?.kind === 'derived' || node.source?.kind === 'simulation' || node.source?.kind === 'assumption') && <span>{node.source.note}</span>}
            {node.source?.kind === 'fallback' && <span>Using {node.source.fallback.replace(/^DEFAULT_/, '').toLowerCase().replace(/_/g, ' ')} default</span>}
            {go && (
              <button type="button" className="trace-link trace-edit" aria-label={`Edit in ${go.sectionLabel}`} onClick={() => onGo(go)}>Edit →</button>
            )}
            {has && depth > 0 && (
              <button type="button" className="trace-link trace-edit" aria-expanded={expanded} onClick={() => toggle(node.id)}>
                {expanded ? 'Hide breakdown' : `Show breakdown (${kids.length})`}
              </button>
            )}
          </div>
        )}
        {differs && (
          <div className="trace-row-s" data-testid="trace-other">
            <span className="trace-other-name">{otherName}:</span>
            <span className="trace-row-v">{ghost ? formatNodeValue(node.value, node.format) : twin ? formatNodeValue(twin.value, twin.format) : 'not used'}</span>
          </div>
        )}
        {legal.map(s => {
          const ref = legalFor(s.name)
          const info = describeConstant(s.name)
          return (
            <div className="trace-row-s" key={s.name}>
              <span className="trace-badge constant">{BADGE_LABEL.constant}</span>
              <span>{info.label} {info.value}{ref ? ` · ${ref.citation}` : ''}</span>
              {ref && <button type="button" className="trace-link" onClick={() => openExternal(ref.documentUrl ?? ref.sourceUrl)}>Source ↗</button>}
            </div>
          )
        })}
      </div>
      {expanded && kids.map(k => <Row key={k.node.id} node={k.node} ghost={k.ghost} depth={depth + 1} inputs={inputs} open={open} toggle={toggle} onGo={onGo} canEdit={canEdit} other={other} otherName={otherName} />)}
    </>
  )
}

/** The number's parts, without the number itself (the header and the formula line already show it). */
export function TraceTree({ root, inputs, onGo, canEdit = true, compare }: Props): React.JSX.Element {
  const [open, setOpen] = useState<ReadonlySet<string>>(new Set())
  const toggle = (id: string): void => setOpen(prev => {
    const next = new Set(prev)
    if (!next.delete(id)) next.add(id)
    return next
  })
  const other = compare ? byId(compare.root) : undefined
  return (
    <div className="trace-tree" role="group" aria-label="The calculation, step by step">
      {withGhosts(root, other).map(k => <Row key={k.node.id} node={k.node} ghost={k.ghost} depth={0} inputs={inputs} open={open} toggle={toggle} onGo={onGo} canEdit={canEdit} other={other} otherName={compare?.name} />)}
    </div>
  )
}
