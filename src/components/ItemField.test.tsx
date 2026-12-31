// @vitest-environment jsdom
import { describe, it, expect, afterEach } from 'vitest'
import React from 'react'
import { render, screen, fireEvent, cleanup } from '@testing-library/react'
import { ItemField } from './ItemField'
import { MAX_LABEL_CHARS } from '../constants/financial'

afterEach(cleanup)

describe('ItemField length limit', () => {
  it('limits a text field to MAX_LABEL_CHARS and leaves a number field unlimited', () => {
    const { container } = render(
      <>
        <ItemField label="Label" value="" type="text" onChange={() => {}} />
        <ItemField label="Amount" value={5} type="dollar" onChange={() => {}} />
      </>,
    )
    const inputs = container.querySelectorAll('input')
    expect(inputs[0].getAttribute('maxlength')).toBe(String(MAX_LABEL_CHARS))
    expect(inputs[1].hasAttribute('maxlength')).toBe(false)
  })
})

describe('ItemField', () => {
  it('commits on Enter, and says when the text was not a number', () => {
    const seen: (string | number)[] = []
    render(<ItemField label="Amount" value={500} type="dollar" onChange={(v) => seen.push(v)} />)
    const box = screen.getByLabelText('Amount') as HTMLInputElement
    fireEvent.focus(box)
    fireEvent.change(box, { target: { value: '1.5x' } })
    fireEvent.keyDown(box, { key: 'Enter' })
    expect(seen).toEqual([])
    expect(box.value).toBe('500')
    expect(screen.getByRole('status').textContent).toMatch(/not a number/)
    fireEvent.change(box, { target: { value: '1,500' } })
    fireEvent.keyDown(box, { key: 'Enter' })
    expect(seen).toEqual([1500])
    expect(screen.queryByRole('status')).toBeNull()
  })

  it('holds a percentage to 0–100% and says so', () => {
    const seen: (string | number)[] = []
    render(<ItemField label="Survivor keeps" value={0.5} type="pct" onChange={(v) => seen.push(v)} />)
    const box = screen.getByLabelText('Survivor keeps') as HTMLInputElement
    fireEvent.change(box, { target: { value: '750' } })
    fireEvent.keyDown(box, { key: 'Enter' })
    expect(seen).toEqual([1])
    expect(screen.getByRole('status').textContent).toBe('Held to 100% — this field takes 0% to 100%.')
    fireEvent.change(box, { target: { value: '100' } })
    fireEvent.keyDown(box, { key: 'Enter' })
    expect(screen.queryByRole('status')).toBeNull()
  })
})
