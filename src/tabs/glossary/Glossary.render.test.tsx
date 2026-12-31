import { describe, it, expect } from 'vitest'
import { renderToString } from 'react-dom/server'
import { createElement } from 'react'
import { Glossary, SECTIONS } from '../Glossary'
import { DEF } from '../../state/defaults'
import type { TabProps } from '../../types/index'
import { FLAGS } from '../../flags'

const noop = () => {}
const render = (glossaryTarget?: string | null, inputs = DEF) =>
  renderToString(createElement(Glossary, {
    inputs, update: noop, onNav: noop, reset: noop, onLaunchWizard: noop, loadPreset: noop, glossaryTarget,
  } as TabProps))

const pressedGroup = (html: string) =>
  html.match(/class="glossary-group[^"]*" aria-pressed="true"><span[^>]*>[^<]*<\/span><span class="glossary-group-label">([^<]*)</)?.[1]

describe('Glossary tab', () => {
  it('opens on the first entry of the first group, with that group selected', () => {
    const html = render()
    expect(pressedGroup(html)).toBe('Start Here')
    expect(html).toContain('id="glossary-dashboard"')
    expect(html).toMatch(/aria-current="true"[^>]*>.*?Dashboard/)
  })

  it('leads the open entry with its plain-English line and shows it as the list subtitle', () => {
    const dashboard = SECTIONS[0].tabs.find(t => t.id === 'dashboard')!
    const html = render()
    const plain = dashboard.plain.replace(/'/g, '&#x27;')
    expect(html).toContain(`<p class="glossary-plain">${plain}</p>`)
    expect(html).toContain(`glossary-entry-sub">${plain}<`)
    expect(html).toContain('>In Detail<')
  })

  it('lists every group plus an All entries row, each with its count', () => {
    const html = render()
    expect(html).toContain(`>All entries</span><span class="glossary-group-count">${59 + (FLAGS.tabPlanOptimizer ? 1 : 0)}<`)
    for (const s of SECTIONS) {
      expect(html).toContain(`>${s.label.replace(/&/g, '&amp;')}</span><span class="glossary-group-count">${s.tabs.length}<`)
    }
  })

  it('opens a deep-linked entry in its own group', () => {
    const html = render('term-magi')
    expect(pressedGroup(html)).toBe('Terms')
    expect(html).toContain('id="glossary-term-magi"')
    expect(html).toContain(`<span>Terms</span><span>23</span>`)
  })

  it('falls back to the first entry for an unknown deep-link id', () => {
    const html = render('not-an-entry')
    expect(html).toContain('id="glossary-dashboard"')
    expect(pressedGroup(html)).toBe('Start Here')
  })

  it('tells a solo household that partner content is hidden, and a couple nothing', () => {
    expect(render(null, { ...DEF, p2Enabled: 0 })).toContain('Your plan is currently solo')
    expect(render(null, { ...DEF, p2Enabled: 1 })).not.toContain('Your plan is currently solo')
  })
})
