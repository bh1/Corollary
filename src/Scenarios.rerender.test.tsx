// @vitest-environment jsdom
import { describe, it, expect, vi, afterEach } from 'vitest'
import React from 'react'
import { render, cleanup } from '@testing-library/react'
import { Scenarios } from './tabs/Scenarios'
import { deriveAges } from './state/store'
import { DEF, AVERAGE_COUPLE_PRESET } from './state/defaults'
import type { FireInputs, TabProps } from './types/index'

vi.mock('./components/ChartCanvas', () => ({
  ChartCanvas: () => null,
  chartDefaults: () => ({ plugins: { tooltip: {} }, scales: {} }),
  getCC: () => ({}),
}))

const noop = () => {}
const tab = (inputs: FireInputs): React.JSX.Element => {
  const props: TabProps = {
    inputs, update: noop, onNav: noop, reset: noop, onLaunchWizard: noop, loadPreset: noop,
  }
  return <Scenarios {...props} />
}

afterEach(cleanup)

describe('Scenarios cards', () => {
  it('recompute when an input outside the old hand-listed dependency set changes', () => {
    const before = deriveAges({ ...DEF, ...AVERAGE_COUPLE_PRESET })
    const after: FireInputs = { ...before, p1ContribRate: Math.min(0.5, (before.p1ContribRate || 0) + 0.15), p1Salary: before.p1Salary * 1.3 }

    const first = render(tab(before))
    const initialText = first.container.textContent
    first.rerender(tab(after))
    const rerenderedText = first.container.textContent
    cleanup()

    const fresh = render(tab(after))
    expect(rerenderedText).not.toBe(initialText)
    expect(rerenderedText).toBe(fresh.container.textContent)
  })
})
