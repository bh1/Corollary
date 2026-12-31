import { describe, it, expect } from 'vitest'

// The src/ program has no Node types, so the guides are read through Vite's raw glob instead of fs.
const guides = import.meta.glob('../../../docs/guide/*.md', {
  query: '?raw',
  import: 'default',
  eager: true,
}) as Record<string, string>

const guide = (name: string): string => {
  const text = guides[`../../../docs/guide/${name}`]
  expect(text, name).toBeDefined()
  return text!
}

describe('user guides no longer describe a user-run annual update', () => {
  it('maintenance.md does not say a reminder fires when a new year starts', () => {
    expect(guide('maintenance.md')).not.toMatch(/when a new year starts/i)
  })

  it('settings-and-data.md has no annual update action', () => {
    expect(guide('settings-and-data.md')).not.toMatch(/annual update/i)
  })

  it('warnings.md does not list the Annual Update reminder', () => {
    expect(guide('warnings.md')).not.toMatch(/Annual Update reminder/i)
  })
})
