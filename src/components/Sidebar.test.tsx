// @vitest-environment jsdom
import { afterEach, describe, it, expect } from 'vitest'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { NAV, Sidebar } from './Sidebar'
import { MANIFEST, TAB_TITLES, isTabEnabled } from '../tabsManifest'
import { SECTIONS } from '../tabs/Glossary'

// dashboard/inputs are always-on fallback/home targets with their own pinned pill;
// glossary has its own pinned Help footer entry; compare opens from the top bar's
// ⇌ Compare button — none of the four live in NAV's collapsible groups. Every other enabled route must be reachable from somewhere.
const PINNED_ELSEWHERE = new Set(['dashboard', 'inputs', 'glossary', 'compare'])

afterEach(cleanup)

describe('Sidebar nav coverage', () => {
  it('every enabled MANIFEST route is reachable from NAV or pinned elsewhere', () => {
    const navIds = new Set(NAV.flatMap(section => section.items.map(item => item.id)))
    const missing = MANIFEST
      .filter(t => !PINNED_ELSEWHERE.has(t.route))
      .filter(t => isTabEnabled(t.route))
      .map(t => t.route)
      .filter(route => !navIds.has(route))
    expect(missing).toEqual([])
  })
})

describe('tab names', () => {
  it('the sidebar and the Glossary use the page title itself', () => {
    render(<Sidebar activeTab="dashboard" onNav={() => {}} onStartHere={() => {}} setupInProgress={false} setupComplete />)
    const missing = NAV.flatMap(s => s.items).filter(i => isTabEnabled(i.id)).filter(i => !screen.queryByRole('button', { name: TAB_TITLES[i.id] })).map(i => i.id)
    expect(missing).toEqual([])
    const glossary = SECTIONS.flatMap(s => s.tabs).filter(t => t.id && t.id in TAB_TITLES).map(t => [t.id!, t.name] as const)
    expect(glossary.length).toBeGreaterThan(20)
    expect(glossary.filter(([id, name]) => name !== TAB_TITLES[id])).toEqual([])
  })
})

describe('sidebar sections', () => {
  const heads = () => NAV.filter(s => s.collapsible).map(s => screen.getByRole('button', { name: s.label }))
  const open = () => render(<Sidebar activeTab="dashboard" onNav={() => {}} onStartHere={() => {}} />)

  it('all start open, whatever an older version saved', () => {
    localStorage.setItem('sidebarCollapsedSections', '["Your Plan","Optimization","Risk & Longevity"]')
    open()
    expect(heads().map(h => h.getAttribute('aria-expanded'))).toEqual(heads().map(() => 'true'))
    localStorage.clear()
  })

  it('fold on a click, and are open again on the next start', () => {
    const first = open()
    fireEvent.click(heads()[0])
    expect(heads()[0].getAttribute('aria-expanded')).toBe('false')
    first.unmount()
    open()
    expect(heads()[0].getAttribute('aria-expanded')).toBe('true')
  })
})
