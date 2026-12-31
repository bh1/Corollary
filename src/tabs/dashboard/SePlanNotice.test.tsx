// @vitest-environment jsdom
import { afterEach, describe, expect, it } from 'vitest'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { SePlanNotice } from './SePlanNotice'
import { useInputsStore } from '../../state/store'
import { inputsPath } from '../inputs/sections'

afterEach(() => { cleanup(); useInputsStore.setState({ sePlanNotice: false }) })

describe('SePlanNotice', () => {
  it('says where to enter a plan, and goes away when dismissed', () => {
    useInputsStore.setState({ sePlanNotice: true })
    render(<SePlanNotice />)
    expect(screen.getByRole('region', { name: 'Self-employment contributions changed' }).textContent).toContain(inputsPath('self-employed-plans'))
    fireEvent.click(screen.getByRole('button', { name: 'Dismiss' }))
    expect(screen.queryByRole('region')).toBeNull()
  })

  it('renders nothing otherwise', () => {
    const { container } = render(<SePlanNotice />)
    expect(container.innerHTML).toBe('')
  })
})
