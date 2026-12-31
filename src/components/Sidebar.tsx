import React, { useState } from 'react'
import { TAB_QUESTIONS, TAB_TITLES, isTabEnabled } from '../tabsManifest'
import logoUrl from '../../src-tauri/icons/icon-source.svg?url'

interface NavItem {
  id: string
  icon: string
}

interface NavSection {
  label: string
  primary?: boolean
  hideLabel?: boolean
  collapsible?: boolean
  items: NavItem[]
}

export const navGroupAnchor = (label: string): string =>
  `nav-group-${label.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '')}`

// Exported so Sidebar.test.tsx can assert every enabled MANIFEST route is reachable.
export const NAV: NavSection[] = [
  {
    label: 'Dashboard',
    primary: true,
    hideLabel: true,
    items: [
      { id: 'dashboard', icon: '◈' },
    ],
  },
  {
    label: 'Your Plan',
    collapsible: true,
    items: [
      { id: 'cashflow',   icon: '⇄' },
      { id: 'rsu',        icon: '◫' },
      { id: 'realestate', icon: '⌂' },
      { id: 'lifeevents', icon: '◉' },
      { id: 'networth',   icon: '≡' },
    ],
  },
  {
    label: 'FIRE Readiness',
    collapsible: true,
    items: [
      { id: 'projection', icon: '↗' },
      { id: 'fire',      icon: '⊕' },
      { id: 'coast',     icon: '⇢' },
      { id: 'scenarios', icon: '⚖' },
      { id: 'bullbear',  icon: '⇅' },
      { id: 'timeline',  icon: '⚑' },
    ],
  },
  {
    label: 'Optimization',
    collapsible: true,
    items: [
      { id: 'contrib',     icon: '⬆' },
      { id: 'roth',            icon: '↺' },
      { id: 'earlywithdrawal', icon: '⏏' },
      { id: 'tax',             icon: '$' },
      { id: 'aca',         icon: '♥' },
      { id: 'ssoptimizer', icon: '◑' },
      { id: 'optimizer',   icon: '✧' },
    ],
  },
  {
    label: 'Risk & Longevity',
    collapsible: true,
    items: [
      { id: 'sequence',  icon: '〜' },
      { id: 'variable',  icon: '±' },
      { id: 'inflation', icon: '△' },
      { id: 'rmd',       icon: '⏱' },
      { id: 'survivor',  icon: '◎' },
    ],
  },
]

interface HoverState {
  id: string
  top: number
}

interface SidebarProps {
  activeTab: string
  onNav: (tab: string) => void
  onStartHere: () => void
  setupInProgress?: boolean
  /** Setup was finished, or the plan already holds data. */
  setupComplete?: boolean
}

export function Sidebar({ activeTab, onNav, onStartHere, setupInProgress, setupComplete }: SidebarProps): React.JSX.Element {
  const [hover, setHover] = useState<HoverState | null>(null)
  // Not saved: every section is open each time the app starts.
  const [collapsed, setCollapsed] = useState<Set<string>>(new Set())
  const revise = !setupInProgress && !!setupComplete
  const visibleNav = NAV
    .map(section => ({ ...section, items: section.items.filter(item => isTabEnabled(item.id)) }))
    .filter(section => section.items.length > 0)

  function toggleSection(label: string) {
    setCollapsed(prev => {
      const next = new Set(prev)
      if (next.has(label)) next.delete(label)
      else next.add(label)
      return next
    })
  }

  return (
    <aside className="sidebar" aria-label="Main navigation">
      <div className="logo">
        <div className="logo-row">
          <img className="logo-mark" src={logoUrl} width={22} height={22} alt="" />
          <div className="wm">Corollary</div>
        </div>
        <div className="sub">Financial Planning</div>
      </div>
      <button className="sidebar-cta" onClick={onStartHere} aria-label={setupInProgress ? 'Resume setup' : revise ? 'Revise setup' : 'Start here'}>
        {setupInProgress ? '✦ Resume Setup ✦' : revise ? 'Revise setup' : '✦ Start Here ✦'}
      </button>
      <nav role="navigation" aria-label="App sections" data-tour="sidebar-nav">
      {visibleNav.map(section => {
        const hasActiveItem = section.items.some(item => item.id === activeTab)
        const isCollapsed = !!section.collapsible && collapsed.has(section.label) && !hasActiveItem
        return (
        <div className={`nav-sec${section.primary ? ' nav-sec-primary' : ''}`} key={section.label} role="group" aria-label={section.label}>
          {!section.hideLabel && (
            section.collapsible ? (
              <button
                type="button"
                className="nav-group-head"
                data-tour={navGroupAnchor(section.label)}
                onClick={() => toggleSection(section.label)}
                aria-expanded={!isCollapsed}
              >
                <span className="nav-lbl" style={{ marginBottom: 0 }}>{section.label}</span>
                <span className="chev" aria-hidden="true">{isCollapsed ? '▸' : '▾'}</span>
              </button>
            ) : (
              <div className="nav-lbl" aria-hidden="true">{section.label}</div>
            )
          )}
          {!isCollapsed && section.items.map(item => (
            <button
              key={item.id}
              data-tour={`nav-${item.id}`}
              className={`ni${section.primary ? ' ni-primary ni-pill' : ''}${activeTab === item.id ? ' active' : ''}`}
              onClick={() => onNav(item.id)}
              aria-current={activeTab === item.id ? 'page' : undefined}
              onMouseEnter={e => {
                const rect = e.currentTarget.getBoundingClientRect()
                setHover({ id: item.id, top: rect.top })
              }}
              onMouseLeave={() => setHover(null)}
            >
              <span className="ic" aria-hidden="true">{item.icon}</span>
              <span>{TAB_TITLES[item.id]}</span>
              {section.primary && <span className="ic" aria-hidden="true">{item.icon}</span>}
            </button>
          ))}
        </div>
        )
      })}
      {isTabEnabled('glossary') && (
        <div className="nav-sec" style={{ marginTop: 'auto', borderTop: '1px solid var(--border)', paddingTop: 8 }} role="group" aria-label="Help">
          <div className="nav-lbl" aria-hidden="true">Help</div>
          <button
            className={`ni${activeTab === 'glossary' ? ' active' : ''}`}
            data-tour="nav-glossary"
            onClick={() => onNav('glossary')}
            aria-current={activeTab === 'glossary' ? 'page' : undefined}
          >
            <span className="ic" aria-hidden="true">?</span>
            <span>{TAB_TITLES.glossary}</span>
          </button>
        </div>
      )}
      </nav>
      {hover && TAB_QUESTIONS[hover.id] && (
        <div className="sidebar-preview" style={{ top: hover.top }}>
          <div className="sp-text">{TAB_QUESTIONS[hover.id]}</div>
        </div>
      )}
    </aside>
  )
}
