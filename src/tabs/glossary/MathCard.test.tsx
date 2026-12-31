// @vitest-environment jsdom
import { describe, it, expect, afterEach, vi } from 'vitest'
import React, { useState } from 'react'
import { renderToString } from 'react-dom/server'
import { render, screen, cleanup, fireEvent } from '@testing-library/react'
import { BASE } from '../../calc/__fixtures__/baseInputs'
import { withDerivedTaxRates } from '../../calc/tax'
import { TRACES } from '../../trace/registry'
import { formatNodeValue } from '../../trace/sources'
import { TraceProvider } from '../../trace/TraceContext'
import type { FireInputs } from '../../types/index'
import { MathCard } from './MathCard'
import type { EntryMath, MathSection } from './mathModel'

afterEach(cleanup)

const I = withDerivedTaxRates(BASE)
const FULL: EntryMath = {
  formulas: [{ label: 'Payment', f: 'M = P · r(1 + r)^{n}', where: [['P', 'loan principal']], note: 'Paid monthly.' }],
  rules: ['A rule.'],
  limits: ['A limit.'],
  traces: ['fireTarget', 'coastFire'],
  engineRef: ['calcThing'],
}

function Host({ calc, inputs = I, onNav = () => {} }: { calc?: EntryMath; inputs?: FireInputs; onNav?: (t: string) => void }) {
  const [tab, setTab] = useState<MathSection | null>(null)
  return <MathCard entry={{ calc }} entryId="e" homeTab="fire" inputs={inputs} tab={tab} onTab={setTab} onNav={onNav} />
}

describe('MathCard sections', () => {
  it('draws nothing for an entry with no math', () => {
    const { container } = render(<Host />)
    expect(container.innerHTML).toBe('')
  })

  it('draws a single section without a tab strip', () => {
    render(<Host calc={{ formulas: FULL.formulas }} />)
    expect(screen.queryByRole('tablist')).toBeNull()
    expect(screen.getByText('Payment')).toBeTruthy()
  })

  it('opens on With your numbers when the entry has one, then switches tabs', () => {
    render(<Host calc={FULL} />)
    const tabs = screen.getAllByRole('tab')
    expect(tabs.map(t => t.textContent)).toEqual(['With your numbers', 'Formulas1', 'Rules1', 'Limits1'])
    expect(tabs[0].getAttribute('aria-selected')).toBe('true')
    fireEvent.click(screen.getByRole('tab', { name: /Formulas/ }))
    expect(screen.getByText('Paid monthly.')).toBeTruthy()
    expect(screen.getByText('loan principal', { exact: false })).toBeTruthy()
    fireEvent.click(screen.getByRole('tab', { name: /Limits/ }))
    expect(screen.getByText('A limit.')).toBeTruthy()
  })

  it('renders superscripts and the engine footer', () => {
    const { container } = render(<Host calc={{ formulas: FULL.formulas, engineRef: ['calcThing'] }} />)
    expect(container.querySelector('.gm-eq sup')?.textContent).toBe('n')
    expect(container.querySelector('.gm-ref code')?.textContent).toBe('calcThing')
  })

  it('falls back to the first section when the remembered tab is missing', () => {
    function Stuck() {
      return <MathCard entry={{ calc: { formulas: FULL.formulas, rules: ['r'] } }} entryId="e" homeTab="fire" inputs={I} tab="limits" onTab={() => {}} onNav={() => {}} />
    }
    render(<Stuck />)
    expect(screen.getByRole('tab', { name: /Formulas/ }).getAttribute('aria-selected')).toBe('true')
  })
})

describe('MathCard keyboard', () => {
  it('moves with the arrow keys, wraps, and uses a roving tabindex', () => {
    render(<Host calc={FULL} />)
    const list = screen.getByRole('tablist')
    const sel = () => screen.getAllByRole('tab').findIndex(t => t.getAttribute('aria-selected') === 'true')
    expect(screen.getAllByRole('tab').map(t => t.getAttribute('tabindex'))).toEqual(['0', '-1', '-1', '-1'])
    fireEvent.keyDown(list, { key: 'ArrowRight' })
    expect(sel()).toBe(1)
    fireEvent.keyDown(list, { key: 'End' })
    expect(sel()).toBe(3)
    fireEvent.keyDown(list, { key: 'ArrowRight' })
    expect(sel()).toBe(0)
    fireEvent.keyDown(list, { key: 'ArrowLeft' })
    expect(sel()).toBe(3)
    fireEvent.keyDown(list, { key: 'Home' })
    expect(sel()).toBe(0)
  })

  it('wires each tab to the panel it controls', () => {
    render(<Host calc={FULL} />)
    const panel = screen.getByRole('tabpanel')
    expect(screen.getByRole('tab', { selected: true }).getAttribute('aria-controls')).toBe(panel.id)
    expect(panel.getAttribute('aria-labelledby')).toBe(screen.getByRole('tab', { selected: true }).id)
  })
})

describe('MathCard example tab', () => {
  it("shows the plan's own number from the trace tree", () => {
    const { container } = render(<Host calc={{ formulas: [], traces: ['fireTarget'] }} />)
    const want = formatNodeValue(TRACES.fireTarget.compute(I), TRACES.fireTarget.format)
    expect(container.querySelector('.gm-eq strong')?.textContent).toBe(want)
    expect(container.querySelector('.trace-tree')).toBeTruthy()
  })

  it('switches between numbers with the chips', () => {
    const { container } = render(<Host calc={{ formulas: [], traces: ['fireTarget', 'coastFire'] }} />)
    fireEvent.click(screen.getByRole('button', { name: TRACES.coastFire.label }))
    const want = formatNodeValue(TRACES.coastFire.compute(I), TRACES.coastFire.format)
    expect(container.querySelector('.gm-eq strong')?.textContent).toBe(want)
  })

  it('offers no inline tree for a simulation number and points to its tab', () => {
    const onNav = vi.fn()
    const { container } = render(<Host calc={{ formulas: [], traces: ['earliestFire'] }} onNav={onNav} />)
    expect(container.querySelector('.trace-tree')).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: /Open the tab/ }))
    expect(onNav).toHaveBeenCalledWith('fire')
  })

  it('says so, instead of drawing dashes, when the plan cannot produce the number', () => {
    render(<Host calc={{ formulas: [], traces: ['fireTarget'] }} inputs={{} as FireInputs} />)
    expect(screen.getByText(/blank on your plan so far/)).toBeTruthy()
  })

  it('opens the full trace in the side panel when a provider is present', () => {
    render(
      <TraceProvider inputs={I} onNav={() => {}}>
        <Host calc={{ formulas: [], traces: ['fireTarget'] }} />
      </TraceProvider>,
    )
    expect(screen.getByRole('button', { name: /Open the full trace/ })).toBeTruthy()
  })

  it('renders on the server without a trace provider', () => {
    const html = renderToString(<Host calc={FULL} />)
    expect(html).toContain('With your numbers')
    expect(html).not.toContain('Open the full trace')
  })
})
