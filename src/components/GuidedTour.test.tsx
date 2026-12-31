// @vitest-environment jsdom
import { describe, it, expect, afterEach, vi } from 'vitest'
import React from 'react'
import { render, screen, fireEvent, cleanup } from '@testing-library/react'
import { GuidedTour, placeTile, type Box } from './GuidedTour'
import { TOUR_STEPS, visibleTourSteps } from './tourSteps'
import { NAV, navGroupAnchor } from './Sidebar'

const anchorFiles = import.meta.glob(
  ['./Sidebar.tsx', './TopBar.tsx', '../tabs/dashboard/FIREHero.tsx', '../tabs/checkins/LastCheckInCard.tsx', '../components/ReturnModelSwitch.tsx', '../trace/TabInputsPanel.tsx'],
  { query: '?raw', import: 'default', eager: true },
) as Record<string, string>

const flags = vi.hoisted(() => ({ disabled: new Set<string>() }))
vi.mock('../tabsManifest', async (orig) => {
  const actual = await orig<typeof import('../tabsManifest')>()
  return { ...actual, isTabEnabled: (route: string) => !flags.disabled.has(route) && actual.isTabEnabled(route) }
})

afterEach(() => {
  cleanup()
  flags.disabled.clear()
  document.body.innerHTML = ''
})

const counter = () => document.querySelector('.tour-count')?.textContent
const title = () => document.getElementById('tour-title')?.textContent
const nextBtn = () => screen.getByRole('button', { name: /Next →|Finish/ }) as HTMLButtonElement
const backBtn = () => screen.getByRole('button', { name: 'Back' }) as HTMLButtonElement

function addAnchor(id: string) {
  const el = document.createElement('div')
  el.setAttribute('data-tour', id)
  document.body.appendChild(el)
  return el
}

describe('GuidedTour', () => {
  it('opens on step 1 with Back disabled, a centered tile and no nub', () => {
    render(<GuidedTour onClose={() => {}} />)
    const n = visibleTourSteps().length
    expect(counter()).toBe(`1 of ${n}`)
    expect(title()).toBe(TOUR_STEPS[0].title)
    expect(backBtn().disabled).toBe(true)
    expect(screen.getByRole('dialog').getAttribute('data-side')).toBeNull()
  })

  it('Next, Back and the arrow keys move between steps', () => {
    render(<GuidedTour onClose={() => {}} />)
    fireEvent.click(nextBtn())
    expect(counter()?.startsWith('2 of')).toBe(true)
    expect(backBtn().disabled).toBe(false)
    fireEvent.keyDown(document, { key: 'ArrowRight' })
    expect(counter()?.startsWith('3 of')).toBe(true)
    fireEvent.keyDown(document, { key: 'ArrowLeft' })
    fireEvent.click(backBtn())
    expect(counter()?.startsWith('1 of')).toBe(true)
  })

  it('ArrowLeft on step 1 stays put', () => {
    render(<GuidedTour onClose={() => {}} />)
    fireEvent.keyDown(document, { key: 'ArrowLeft' })
    expect(counter()?.startsWith('1 of')).toBe(true)
  })

  it('closes from ✕, Esc and Finish on the last step', () => {
    const onClose = vi.fn()
    render(<GuidedTour onClose={onClose} />)
    fireEvent.click(screen.getByRole('button', { name: 'Close tour' }))
    fireEvent.keyDown(document, { key: 'Escape' })
    expect(onClose).toHaveBeenCalledTimes(2)
    const n = visibleTourSteps().length
    for (let i = 1; i < n; i++) fireEvent.click(nextBtn())
    expect(counter()).toBe(`${n} of ${n}`)
    expect(nextBtn().textContent).toBe('Finish')
    fireEvent.click(nextBtn())
    expect(onClose).toHaveBeenCalledTimes(3)
  })

  it('shows the dots for every step and marks the current one', () => {
    render(<GuidedTour onClose={() => {}} />)
    fireEvent.click(nextBtn())
    const dots = document.querySelectorAll('.tour-dots .wz-dot')
    expect(dots.length).toBe(visibleTourSteps().length)
    expect(dots[0].classList.contains('done')).toBe(true)
    expect(dots[1].classList.contains('active')).toBe(true)
  })

  it('drops a step whose tab is disabled and shrinks the counter', () => {
    const all = visibleTourSteps().length
    flags.disabled.add('sequence')
    flags.disabled.add('optimizer')
    render(<GuidedTour onClose={() => {}} />)
    expect(counter()).toBe(`1 of ${all - 2}`)
    expect(visibleTourSteps().some(s => s.id === 'stress' || s.id === 'optimizer')).toBe(false)
  })

  it('uses the fallback anchor when the first target is missing', () => {
    addAnchor('nav-group-optimization')
    render(<GuidedTour onClose={() => {}} />)
    const idx = visibleTourSteps().findIndex(s => s.id === 'optimizer')
    for (let i = 0; i < idx; i++) fireEvent.click(nextBtn())
    expect(title()).toBe('Let it search for you')
    expect(document.querySelector('.tour-spot')?.classList.contains('tour-spot-none')).toBe(false)
  })

  it('spotlights the check-in line when it exists and the Net Worth sidebar item when it does not', () => {
    addAnchor('nav-networth')
    render(<GuidedTour onClose={() => {}} />)
    const idx = visibleTourSteps().findIndex(s => s.id === 'checkins')
    for (let i = 0; i < idx; i++) fireEvent.click(nextBtn())
    expect(title()).toBe('Start tracking today')
    expect(document.querySelector('.tour-spot')?.classList.contains('tour-spot-none')).toBe(false)
  })

  it('centers the tile when no anchor exists', () => {
    render(<GuidedTour onClose={() => {}} />)
    fireEvent.click(nextBtn())
    expect(document.querySelector('.tour-spot')?.classList.contains('tour-spot-none')).toBe(true)
    expect(screen.getByRole('dialog').getAttribute('data-side')).toBeNull()
  })

  it('puts scrolled containers back where they were when it closes', () => {
    const container = document.createElement('div')
    container.scrollTop = 40
    document.body.appendChild(container)
    const hero = document.createElement('div')
    hero.setAttribute('data-tour', 'dash-hero')
    hero.getBoundingClientRect = () => ({ top: 2000, bottom: 2100, left: 0, right: 100, width: 100, height: 100, x: 0, y: 2000, toJSON: () => ({}) })
    hero.scrollIntoView = vi.fn(() => { container.scrollTop = 500 })
    container.appendChild(hero)
    const { unmount } = render(<GuidedTour onClose={() => {}} />)
    const trace = visibleTourSteps().findIndex(s => s.id === 'trace')
    for (let i = 0; i < trace; i++) fireEvent.click(nextBtn())
    expect(hero.scrollIntoView).toHaveBeenCalledOnce()
    expect(container.scrollTop).toBe(500)
    unmount()
    expect(container.scrollTop).toBe(40)
  })

  it('does not scroll a target that is already in view', () => {
    const hero = addAnchor('dash-hero')
    hero.getBoundingClientRect = () => ({ top: 100, bottom: 200, left: 10, right: 110, width: 100, height: 100, x: 10, y: 100, toJSON: () => ({}) })
    hero.scrollIntoView = vi.fn()
    render(<GuidedTour onClose={() => {}} />)
    const trace = visibleTourSteps().findIndex(s => s.id === 'trace')
    for (let i = 0; i < trace; i++) fireEvent.click(nextBtn())
    expect(hero.scrollIntoView).not.toHaveBeenCalled()
  })

  it('keeps Tab inside the tile', () => {
    render(<GuidedTour onClose={() => {}} />)
    fireEvent.keyDown(document, { key: 'Tab' })
    expect(screen.getByRole('dialog').contains(document.activeElement)).toBe(true)
  })
})

describe('placeTile', () => {
  const tile = { width: 320, height: 140 }
  const view = { width: 1440, height: 900 }
  const box = (left: number, top: number, width: number, height: number): Box => ({ left, top, width, height })

  it('centers with no target', () => {
    expect(placeTile(null, tile, view)).toEqual({ left: 560, top: 380, side: null, offset: 0 })
  })

  it('puts a sidebar target\'s tile to its right, with the nub on its left', () => {
    const p = placeTile(box(10, 400, 190, 30), tile, view, 'right')
    expect(p.left).toBe(10 + 190 + 14)
    expect(p.side).toBe('left')
    expect(p.top).toBeGreaterThanOrEqual(12)
    expect(p.offset).toBeGreaterThanOrEqual(18)
  })

  it('puts a top-bar target\'s tile below it and clamps it inside the right edge', () => {
    const p = placeTile(box(1300, 10, 100, 34), tile, view, 'below')
    expect(p.side).toBe('top')
    expect(p.top).toBe(10 + 34 + 14)
    expect(p.left).toBe(1440 - 320 - 12)
    expect(p.offset).toBeLessThanOrEqual(320 - 18)
  })

  it('falls back to below when there is no room on the right, and above when there is none below', () => {
    expect(placeTile(box(1300, 300, 100, 30), tile, view, 'right').side).toBe('top')
    expect(placeTile(box(1300, 850, 100, 30), tile, view, 'below').side).toBe('bottom')
  })

  it('clamps a tall target\'s tile inside the viewport', () => {
    const p = placeTile(box(10, 0, 190, 880), tile, view, 'right')
    expect(p.top).toBeGreaterThanOrEqual(12)
    expect(p.top + tile.height).toBeLessThanOrEqual(900 - 12)
  })

  it.each([[1440, 900], [1024, 700]])('keeps the tile fully on screen over a target that fills the view (%i×%i)', (w, h) => {
    const p = placeTile(box(260, 10, w - 270, h - 20), tile, { width: w, height: h }, 'below')
    expect(p.side).toBeNull()
    expect(p.left).toBeGreaterThanOrEqual(12)
    expect(p.left + tile.width).toBeLessThanOrEqual(w - 12)
    expect(p.top).toBeGreaterThanOrEqual(12)
    expect(p.top + tile.height).toBeLessThanOrEqual(h - 12)
  })

  it('pins a prefer-right tile inside the view when nothing fits', () => {
    const p = placeTile(box(10, 5, 1420, 890), tile, view, 'right')
    expect(p.left + tile.width).toBeLessThanOrEqual(1440 - 12)
    expect(p.side).toBeNull()
  })
})

describe('tour anchors', () => {
  const source = Object.values(anchorFiles).join('\n')
  const literal = new Set([...source.matchAll(/data-tour="([a-z0-9-]+)"/g)].map(m => m[1]))
  const available = new Set<string>([
    ...literal,
    ...NAV.flatMap(sec => [navGroupAnchor(sec.label), ...sec.items.map(i => `nav-${i.id}`)]),
  ])

  it('every step target exists as a data-tour anchor in the source', () => {
    for (const step of TOUR_STEPS) for (const id of step.targets ?? []) expect(available.has(id), `${step.id}: ${id}`).toBe(true)
  })

  it('the dynamic anchors are really wired onto the sidebar', () => {
    expect(anchorFiles['./Sidebar.tsx']).toContain('data-tour={`nav-${item.id}`}')
    expect(anchorFiles['./Sidebar.tsx']).toContain('data-tour={navGroupAnchor(section.label)}')
  })

  it('points every sidebar-group step at a sidebar item too, so a renamed group cannot center the tile', () => {
    for (const s of TOUR_STEPS) {
      if ((s.targets ?? []).some(t => t.startsWith('nav-group-'))) expect((s.targets ?? []).some(t => !t.startsWith('nav-group-') && t.startsWith('nav-')), s.id).toBe(true)
    }
  })

  it('lists the group heading for any sidebar item inside a collapsible group, since a collapsed group hides its items', () => {
    for (const s of TOUR_STEPS) {
      for (const sec of NAV.filter(n => n.collapsible)) {
        if (sec.items.some(i => (s.targets ?? []).includes(`nav-${i.id}`))) expect(s.targets, s.id).toContain(navGroupAnchor(sec.label))
      }
    }
  })

  it('opens with the welcome tile, closes with the sidebar tile and stays within 10 to 12 steps', () => {
    expect(TOUR_STEPS[0].id).toBe('welcome')
    expect(TOUR_STEPS[TOUR_STEPS.length - 1].id).toBe('find')
    expect(TOUR_STEPS.length).toBeGreaterThanOrEqual(10)
  })

  it('has at most 12 steps, each with a title and body', () => {
    expect(TOUR_STEPS.length).toBeLessThanOrEqual(12)
    for (const s of TOUR_STEPS) { expect(s.title.length).toBeGreaterThan(0); expect(s.body.length).toBeGreaterThan(0) }
    expect(new Set(TOUR_STEPS.map(s => s.id)).size).toBe(TOUR_STEPS.length)
  })
})
