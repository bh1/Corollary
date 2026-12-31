// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { Dialog, StepFooter } from './Dialog'

afterEach(cleanup)

describe('Dialog', () => {
  it('has its title and one Close button at the top, and holds focus', () => {
    const onClose = vi.fn()
    render(<Dialog title="Scenarios" sub="Saved plans" onClose={onClose}><p>Body</p></Dialog>)
    const dialog = screen.getByRole('dialog', { name: 'Scenarios' })
    expect(within(dialog).getByRole('heading', { name: 'Scenarios' })).toBeTruthy()
    const close = within(dialog).getByRole('button', { name: 'Close' })
    expect(document.activeElement).toBe(close)
    fireEvent.click(close)
    expect(onClose).toHaveBeenCalledOnce()
  })

  it('closes on Escape and on a click outside, not on one inside', () => {
    const onClose = vi.fn()
    render(<Dialog title="Compare" onClose={onClose}><p>Body</p></Dialog>)
    fireEvent.mouseDown(screen.getByText('Body'))
    expect(onClose).not.toHaveBeenCalled()
    fireEvent.keyDown(document.body, { key: 'Escape' })
    fireEvent.mouseDown(screen.getByRole('dialog').parentElement!)
    expect(onClose).toHaveBeenCalledTimes(2)
  })

  it('lets Escape cancel something smaller first, and can ignore a stray click outside', () => {
    const onClose = vi.fn(), onEscape = vi.fn()
    render(<Dialog title="Setup" onClose={onClose} onEscape={onEscape} outsideCloses={false}><p>Body</p></Dialog>)
    fireEvent.keyDown(document.body, { key: 'Escape' })
    fireEvent.mouseDown(screen.getByRole('dialog').parentElement!)
    expect(onEscape).toHaveBeenCalledOnce()
    expect(onClose).not.toHaveBeenCalled()
  })

  it('takes focus back when the focused control is gone after a step change', () => {
    const view = (step: number) => <Dialog title="Guide" onClose={() => {}}>{step === 0 ? <button key="a">First</button> : <p>Done</p>}</Dialog>
    const { rerender } = render(view(0))
    screen.getByRole('button', { name: 'First' }).focus()
    rerender(view(1))
    expect(screen.getByRole('dialog').contains(document.activeElement)).toBe(true)
  })
})

describe('StepFooter', () => {
  it('puts Back first when there is a step to go back to, and always offers a way out', () => {
    const { rerender } = render(<StepFooter onCancel={() => {}}><button>Next →</button></StepFooter>)
    const names = () => screen.getAllByRole('button').map(b => b.textContent)
    expect(names()).toEqual(['Cancel', 'Next →'])
    rerender(<StepFooter onBack={() => {}} onCancel={() => {}} cancelLabel="Finish later"><button>Next →</button></StepFooter>)
    expect(names()).toEqual(['← Back', 'Finish later', 'Next →'])
  })
})
