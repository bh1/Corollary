import React from 'react'
import { TipIcon } from '../../../components/Tooltip'
import { dollarYear } from '../../../state/defaults'
import { getInputWarnings } from '../../../utils/planWarnings'
import type { FireInputs, TabProps } from '../../../types/index'
import { VEHICLE_PREFIXES, isUnderSwitch, type InputsSection } from '../sections'
import { SECTION_DECORATIONS } from '../SectionView'
import { householdRows, personRows, vehicleRows, type KeyContext } from '../keyRenderers'
import { ValidationWarning, personName } from '../shared'
import { LedgerNames, gridColumns, planPersons } from './LedgerRow'
import { sectionBlocks, type Reveal } from './rowBlocks'
import { sectionSummary } from './summary'

/** The rows of one section: the people's, then the household's, unless a household row decides what the people's are. */
function Body({ section, ctx, reveal, onShowMore }: { section: InputsSection; ctx: KeyContext; reveal: Reveal; onShowMore: () => void }): React.JSX.Element {
  const blocks = sectionBlocks(section, ctx.inputs, reveal)
  const household = (entries: typeof blocks.household) =>
    entries.filter(e => !e.inRowOf).map(e => <React.Fragment key={e.key}>{householdRows(ctx, e.key, isUnderSwitch(e) ? 'sub' : undefined, e.owner?.(ctx.inputs))}</React.Fragment>)

  return (
    <>
      {household(blocks.household.filter(e => e.first))}
      {blocks.personRows.map(({ entry, persons }) => (
        <React.Fragment key={entry.key}>{personRows(ctx, entry.key, persons, isUnderSwitch(entry) ? 'sub' : undefined)}</React.Fragment>
      ))}
      {household(blocks.household.filter(e => !e.first))}
      {blocks.vehicles.length > 0 && VEHICLE_PREFIXES.map((v, i) => <React.Fragment key={v}>{vehicleRows(ctx, i, blocks.vehicles.map(e => e.key))}</React.Fragment>)}
      {blocks.hiddenCount > 0 && (
        <div className="lg-more">
          <button type="button" onClick={onShowMore}>Show {blocks.hiddenCount} more {blocks.hiddenCount === 1 ? 'field' : 'fields'}</button>
        </div>
      )}
      {SECTION_DECORATIONS[section.id]?.bottom?.(ctx)}
    </>
  )
}

function Chevron({ open }: { open: boolean }): React.JSX.Element {
  return (
    <span className={`lg-chevron${open ? ' open' : ''}`} aria-hidden="true">
      <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round">
        <path d="M6 9l6 6 6-6" />
      </svg>
    </span>
  )
}

/** One Inputs manifest section as a band of its group's table: its main figure in the columns when closed, its rows when open. */
export function SectionBand({ section, inputs, update, onNav, reveal, onShowMore, open, onToggle }: {
  section: InputsSection
  inputs: FireInputs
  update: TabProps['update']
  onNav: TabProps['onNav']
  reveal: Reveal
  onShowMore: () => void
  open: boolean
  onToggle: () => void
}): React.JSX.Element {
  const { tip, setup } = SECTION_DECORATIONS[section.id] ?? {}
  const warnings = getInputWarnings(inputs).filter(w => w.section === section.id).map(w => w.message)
  const summary = open ? null : sectionSummary(section, inputs)
  const bodyId = `inputs-${section.id}-body`
  const persons = planPersons(inputs)
  const ctx = { inputs, update, onNav }
  return (
    <div id={`inputs-${section.id}`} className="lg-section">
      <div className="lg-band" style={gridColumns(persons.length)}>
        <div className="lg-band-head">
          <button type="button" className="lg-band-toggle" aria-expanded={open} aria-controls={bodyId} onClick={onToggle}>
            <Chevron open={open} />
            <span className="lg-band-title">{section.label}</span>
            {warnings.length > 0 && <span className="lg-chip">Needs a look</span>}
          </button>
          {tip && <TipIcon text={tip} />}
          {open && setup?.(ctx)}
          {summary?.label && <span className="lg-band-label">{summary.label}</span>}
        </div>
        {summary && (summary.cells.length > 0
          ? summary.cells.map(c => (
            <span key={c.at} className={`lg-band-figure${c.at === 'all' && persons.length > 1 ? ' lg-cell-all' : ''}`} data-column={c.at}>
              {c.at !== 'all' && <span className="sr-only">{personName(inputs, c.at)}: </span>}{c.text}
            </span>
          ))
          : <span className={`lg-band-figure lg-band-unused${persons.length > 1 ? ' lg-cell-all' : ''}`} data-column="all">Not used</span>)}
      </div>
      {open && (
        <div id={bodyId} className="lg-band-body">
          {warnings.length > 0 && <div className="lg-band-warnings"><ValidationWarning warnings={warnings} /></div>}
          <Body section={section} ctx={ctx} reveal={reveal} onShowMore={onShowMore} />
        </div>
      )}
    </div>
  )
}

/** One table: each person's name over their column, then the sections as bands. */
export function LedgerTable({ inputs, children }: { inputs: FireInputs; children: React.ReactNode }): React.JSX.Element {
  return (
    <div className="lg-table">
      <LedgerNames inputs={inputs}>Item<span> · amounts in {dollarYear(inputs)} dollars</span></LedgerNames>
      {children}
    </div>
  )
}
