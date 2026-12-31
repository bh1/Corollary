// @vitest-environment jsdom
import { describe, it, expect, afterEach, vi } from 'vitest'
import React from 'react'
import { render, screen, fireEvent, cleanup } from '@testing-library/react'
import { DrawdownGuide } from './DrawdownGuide'
import { calcProjection } from '../../calc/engine'
import { BASE } from '../../calc/__fixtures__/baseInputs'
import type { FireInputs } from '../../types/index'

afterEach(cleanup)

const I: FireInputs = { ...BASE, p1RetireAge: 50, p2RetireAge: 50, benchmarkPremium: 20000 }

describe('DrawdownGuide', () => {
  it('sets the withdrawal order from an option card', () => {
    const update = vi.fn()
    render(<DrawdownGuide inputs={I} update={update} proj={calcProjection(I)} />)
    fireEvent.click(screen.getAllByRole('button', { name: 'Use this' })[0]!)
    expect(update).toHaveBeenCalledWith('acaTaxFreeFirst', 1)
  })
})
