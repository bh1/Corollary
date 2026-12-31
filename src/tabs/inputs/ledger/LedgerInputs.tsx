import React, { useEffect, useMemo, useState } from 'react'
import { TabDescription } from '../../../components/TabDescription'
import { useStickyState } from '../../../hooks/useStickyState'
import type { TabProps } from '../../../types/index'
import { paletteShortcut } from '../../../utils/platform'
import { hasNonDefaultData } from '../../inputFields'
import { INPUT_GROUPS, getGroupOfSection, resolveSectionTarget, sectionKeys, type InputsSection } from '../sections'
import { GROUP_ICON, isGroupDone } from '../groupStatus'
import { GroupTabs } from './GroupTabs'
import { LastChangeCard } from './LastChangeCard'
import { LedgerTable, SectionBand } from './SectionBand'
import { StarterBanner } from './StarterBanner'

const GROUPS = INPUT_GROUPS
  .map(g => ({ ...g, visible: g.sections.filter(s => !s.host) }))
  .filter(g => g.visible.length > 0)

const NONE: ReadonlySet<string> = new Set()
const GROUP_KEY = 'corollary_inputs_group'

const lastGroup = (): string => {
  const id = localStorage.getItem(GROUP_KEY)
  return GROUPS.some(g => g.id === id) ? id! : GROUPS[0].id
}

const scrollToTop = (): void => { document.querySelector<HTMLElement>('.content')?.scrollTo?.({ top: 0 }) }

function addTo(set: ReadonlySet<string>, id: string): Set<string> {
  return new Set(set).add(id)
}

export function LedgerInputs({ inputs, update, loadPreset, onNav, inputsTarget, onOpenSearch }: TabProps): React.JSX.Element {
  const target = inputsTarget ? resolveSectionTarget(inputsTarget.sectionId) : undefined
  const targetGroup = target ? getGroupOfSection(target.sectionId) : undefined
  const p2on = Number(inputs.p2Enabled) !== 0

  // Leaving the tab keeps the group, the open sections and the fields shown; the group also survives a restart.
  const [groupId, setGroupId] = useStickyState('inputs.group', lastGroup)
  const [closed, setClosed] = useStickyState('inputs.closed', NONE, { perPlan: true })
  const [opened, setOpened] = useStickyState('inputs.opened', NONE, { perPlan: true })
  // Advanced fields show once they hold a value, were edited this session, or their section's "Show N more fields" is on.
  const [touched, setTouched] = useStickyState('inputs.touched', NONE, { perPlan: true })
  const [more, setMore] = useStickyState('inputs.more', NONE, { perPlan: true })
  const [scrollTo, setScrollTo] = useState<{ id: string } | null>(null)

  const [prevTarget, setPrevTarget] = useState<TabProps['inputsTarget']>(null)
  if (prevTarget !== inputsTarget) {
    setPrevTarget(inputsTarget)
    if (targetGroup && target) {
      setGroupId(targetGroup.id)
      setOpened(s => addTo(s, target.sectionId))
      setClosed(s => {
        const next = new Set(s)
        next.delete(target.sectionId)
        return next
      })
      if (target.reveal) setMore(s => addTo(s, target.sectionId))
      setScrollTo({ id: target.sectionId })
    }
  }

  const trackedUpdate = useMemo(
    () => ((key, value) => {
      setTouched(s => addTo(s, String(key)))
      update(key, value)
    }) as TabProps['update'],
    [update, setTouched],
  )

  const active = GROUPS.find(g => g.id === groupId) ?? GROUPS[0]
  const activeIndex = GROUPS.indexOf(active)
  const next = GROUPS[activeIndex + 1]

  const inUse = (section: InputsSection) =>
    section.tier === 'S'
    || sectionKeys(section, p2on).some(k => touched.has(k))
    || hasNonDefaultData(inputs, sectionKeys(section, p2on))

  // The first section of a group starts open unless nobody has used it; the rest show their main figure until opened.
  const isOpen = (section: InputsSection, index: number) =>
    !closed.has(section.id) && (opened.has(section.id) || (index === 0 && inUse(section)))

  useEffect(() => {
    if (!scrollTo) return
    // The first section sits under the page's own heading and notices, so it opens from the top.
    if (GROUPS.some(g => g.visible[0].id === scrollTo.id)) scrollToTop()
    else document.getElementById(`inputs-${scrollTo.id}`)?.scrollIntoView?.({ block: 'start' })
  }, [scrollTo])

  useEffect(() => { localStorage.setItem(GROUP_KEY, active.id) }, [active.id])

  function selectGroup(id: string) {
    setGroupId(id)
    scrollToTop()
  }

  function toggle(section: InputsSection, index: number) {
    const sectionId = section.id
    const open = isOpen(section, index)
    setOpened(s => {
      const nextSet = new Set(s)
      if (open) nextSet.delete(sectionId)
      else nextSet.add(sectionId)
      return nextSet
    })
    setClosed(s => {
      const nextSet = new Set(s)
      if (open) nextSet.add(sectionId)
      else nextSet.delete(sectionId)
      return nextSet
    })
  }

  const allOpen = active.visible.every(isOpen)
  function setAll(open: boolean) {
    const ids = active.visible.map(s => s.id)
    setOpened(s => {
      const nextSet = new Set(s)
      ids.forEach(id => (open ? nextSet.add(id) : nextSet.delete(id)))
      return nextSet
    })
    setClosed(s => {
      const nextSet = new Set(s)
      ids.forEach(id => (open ? nextSet.delete(id) : nextSet.add(id)))
      return nextSet
    })
  }

  return (
    <div>
      <TabDescription tab="inputs" />

      <div className="lg-layout">
        <aside className="lg-rail">
          {onOpenSearch && (
            <button type="button" className="lg-search" onClick={onOpenSearch} aria-label="Search the inputs">
              <span aria-hidden="true">⌕</span><span>Search the inputs</span><span className="pal-kbd" aria-hidden="true">{paletteShortcut()}</span>
            </button>
          )}
          <GroupTabs
            groups={GROUPS.map(g => ({ id: g.id, label: g.label, icon: GROUP_ICON[g.id] ?? '•', done: isGroupDone(g, inputs, p2on) }))}
            active={active.id}
            onSelect={selectGroup}
          />
          <LastChangeCard inputs={inputs} />
        </aside>

        <div className="lg-main" role="tabpanel" id="inputs-group-panel" aria-labelledby={`inputs-group-${active.id}`}>
          <StarterBanner inputs={inputs} loadPreset={loadPreset} />
          <div className="lg-group-head">
            <h2 className="lg-group-title">{active.label}</h2>
            <button type="button" className="btn sm" onClick={() => setAll(!allOpen)}>
              {allOpen ? 'Collapse all' : 'Expand all'}
            </button>
          </div>
          <LedgerTable inputs={inputs}>
            {active.visible.map((section, i) => (
              <SectionBand
                key={section.id}
                section={section}
                inputs={inputs}
                update={trackedUpdate}
                onNav={onNav}
                reveal={{ touched, expanded: more.has(section.id) }}
                onShowMore={() => setMore(s => addTo(s, section.id))}
                open={isOpen(section, i)}
                onToggle={() => toggle(section, i)}
              />
            ))}
          </LedgerTable>
          {next && (
            <button type="button" className="btn lg-next" onClick={() => selectGroup(next.id)}>
              Next: {next.label} →
            </button>
          )}
        </div>
      </div>
    </div>
  )
}
