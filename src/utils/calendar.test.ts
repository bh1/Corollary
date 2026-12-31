import { describe, it, expect } from 'vitest'

// calendarYear() is the one wall-clock year read, so year-boundary behaviour stays in one
// place. Anything else must go through it (or yearOf(inputs)).
const sources = import.meta.glob(['../**/*.ts', '../**/*.tsx', '!../**/*.test.*', '!../**/*.d.ts'], {
  query: '?raw',
  import: 'default',
  eager: true,
}) as Record<string, string>

const RAW_YEAR_READ = /new Date\(\)\.getFullYear\(\)/

describe('wall-clock year reads', () => {
  it('scans the shipped sources', () => {
    expect(Object.keys(sources).length).toBeGreaterThan(50)
  })

  it('reads the year only through calendarYear()', () => {
    const offenders = Object.entries(sources)
      .filter(([file, text]) => file !== './calendar.ts' && RAW_YEAR_READ.test(text))
      .map(([file]) => file)
    expect(offenders).toEqual([])
  })
})
