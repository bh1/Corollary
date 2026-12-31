// @vitest-environment jsdom
import { afterEach, describe, expect, it } from 'vitest'
import { cleanup, render, screen } from '@testing-library/react'
import { CardTitle } from './CardTitle'

afterEach(cleanup)

describe('CardTitle', () => {
  it('is a heading named by the title alone, with the tip and any extra beside it', () => {
    const { container } = render(<CardTitle tip="What it means." extra={<button>View all</button>}>Funded today</CardTitle>)
    const heading = screen.getByRole('heading', { level: 2 })
    expect(heading.textContent).toBe('Funded today')
    expect(screen.getByRole('img', { name: 'What it means.' })).toBeTruthy()
    expect(screen.getByRole('button', { name: 'View all' })).toBeTruthy()
    expect(container.firstElementChild!.className).toBe('ct')
  })

  it('is a level 3 heading inside a card that already has a title', () => {
    render(<CardTitle level={3}>The math</CardTitle>)
    expect(screen.getByRole('heading', { level: 3, name: 'The math' })).toBeTruthy()
  })

  it('every card title in shipped code is one', () => {
    const sources = import.meta.glob(['../**/*.tsx', '!../**/*.test.tsx'], { query: '?raw', import: 'default', eager: true }) as Record<string, string>
    const plain = Object.entries(sources).filter(([, s]) => /<div className="ct["\s]/.test(s)).map(([p]) => p)
    // The Inputs cards' sub-headings are labels within a card, under that tab's own headings.
    expect(plain).toEqual(['../tabs/inputs/shared.tsx'])
  })
})
