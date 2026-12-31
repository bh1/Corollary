// @vitest-environment jsdom
import { describe, it, expect, vi, afterEach } from 'vitest'
import { render, screen, fireEvent, cleanup } from '@testing-library/react'
import { DEF } from '../state/defaults'
import CommandPalette from './CommandPalette'

const ACTIONS = [{ id: 'report' as const, label: 'Plan summary report', sub: 'Settings' }]
const setup = () => {
  const onNav = vi.fn(), onAction = vi.fn(), onClose = vi.fn()
  render(<CommandPalette inputs={DEF} actions={ACTIONS} onNav={onNav} onAction={onAction} onClose={onClose} />)
  return { onNav, onAction, onClose, box: screen.getByRole('combobox') }
}

describe('CommandPalette', () => {
  afterEach(cleanup)

  it('focuses the search box and opens the best match on Enter', () => {
    const { onNav, onClose, box } = setup()
    expect(document.activeElement).toBe(box)
    fireEvent.change(box, { target: { value: 'roth conv' } })
    expect(screen.getAllByRole('option')[0]!.getAttribute('aria-selected')).toBe('true')
    fireEvent.keyDown(box, { key: 'Enter' })
    expect(onClose).toHaveBeenCalled()
    expect(onNav).toHaveBeenCalledWith('roth')
  })

  it('moves with the arrow keys, keeps the active option announced, and opens an Inputs field in its section', () => {
    const { onNav, box } = setup()
    fireEvent.change(box, { target: { value: 'roth ira' } })
    const options = screen.getAllByRole('option')
    const firstInput = options.findIndex(o => o.textContent?.includes('Inputs →'))
    for (let i = 0; i < firstInput; i++) fireEvent.keyDown(box, { key: 'ArrowDown' })
    expect(box.getAttribute('aria-activedescendant')).toBe(options[firstInput]!.id)
    fireEvent.keyDown(box, { key: 'Enter' })
    expect(onNav.mock.calls[0]![0]).toBe('inputs')
    expect(onNav.mock.calls[0]![2]).toMatch(/^p1.*Roth/)
  })

  it('takes typing before the Glossary has loaded, then adds its entries', async () => {
    const { box } = setup()
    fireEvent.change(box, { target: { value: 'roth ladder' } })
    expect((box as HTMLInputElement).value).toBe('roth ladder')
    expect(await screen.findByText('Glossary', {}, { timeout: 15_000 })).toBeTruthy()
    expect((box as HTMLInputElement).value).toBe('roth ladder')
  })

  it('runs an action, and Escape closes without running anything', () => {
    const { onAction, onNav, box } = setup()
    fireEvent.change(box, { target: { value: 'plan summary' } })
    fireEvent.keyDown(box, { key: 'Enter' })
    expect(onAction).toHaveBeenCalledWith('report')
    cleanup()
    const second = setup()
    fireEvent.keyDown(second.box, { key: 'Escape' })
    expect(second.onClose).toHaveBeenCalled()
    expect(onNav).not.toHaveBeenCalled()
  })

  it('keeps Escape from reaching a dialog underneath', () => {
    const outer = vi.fn()
    document.addEventListener('keydown', outer)
    const { box } = setup()
    fireEvent.keyDown(box, { key: 'Escape' })
    document.removeEventListener('keydown', outer)
    expect(outer).not.toHaveBeenCalled()
  })

  it('says so when nothing matches', () => {
    const { box } = setup()
    fireEvent.change(box, { target: { value: 'qqqqzzzz' } })
    expect(screen.getByText('No matches')).toBeTruthy()
  })
})
