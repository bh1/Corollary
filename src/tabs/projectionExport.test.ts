import { describe, it, expect, vi, beforeEach } from 'vitest'
import type { ProjectionRow } from '../types/index'

const exportTextFile = vi.fn()
vi.mock('../state/storage', async (orig) => {
  const actual = await orig<typeof import('../state/storage')>()
  return { ...actual, storage: { ...actual.storage, exportTextFile: (...args: unknown[]) => exportTextFile(...args) } }
})

const { exportProjectionCSV } = await import('./Projection')
const { useInputsStore } = await import('../state/store')

describe('Projection CSV export', () => {
  beforeEach(() => {
    exportTextFile.mockReset()
    useInputsStore.getState().setStorageNotice(null)
  })

  it('goes through storage with a CSV filter', async () => {
    exportTextFile.mockResolvedValue('saved')
    await exportProjectionCSV([], 2026)
    expect(exportTextFile).toHaveBeenCalledWith('', 'corollary-projection-2026.csv', { name: 'CSV', extensions: ['csv'] })
    expect(useInputsStore.getState().storageNotice).toBeNull()
  })

  it('starts a non-empty CSV with a UTF-8 BOM so Excel on Windows reads accents, and keeps the formula guard', async () => {
    exportTextFile.mockResolvedValue('saved')
    await exportProjectionCSV([{ year: 2026, label: 'Zoë’s plan', formula: '=SUM(A1)' } as unknown as ProjectionRow], 2026)
    const text = exportTextFile.mock.calls[0][0] as string
    expect(text.charCodeAt(0)).toBe(0xfeff)
    expect(text.slice(1).split('\n')[0]).toBe('year,label,formula')
    expect(text).toContain("Zoë’s plan,'=SUM(A1)")
  })

  it('shows a failed write instead of swallowing it', async () => {
    exportTextFile.mockRejectedValue(new Error('disk full'))
    await exportProjectionCSV([], 2026)
    expect(useInputsStore.getState().storageNotice).toBe('Couldn’t export the projection CSV: disk full')
  })

  it('says nothing when the dialog is cancelled', async () => {
    exportTextFile.mockResolvedValue('cancelled')
    await exportProjectionCSV([], 2026)
    expect(useInputsStore.getState().storageNotice).toBeNull()
  })
})
