// @vitest-environment jsdom
import { afterEach, expect, it, vi } from 'vitest'
import { cleanup, renderHook, waitFor } from '@testing-library/react'
import { emptyHistory } from '../state/checkInHistory'

const loadHistory = vi.hoisted(() => vi.fn())
vi.mock('../state/storage', async (orig) => ({ ...(await orig<typeof import('../state/storage')>()), storage: { loadHistory } }))
const { useCheckInHistory, resetCheckInHistoryCache } = await import('./useCheckInHistory')

afterEach(() => { cleanup(); resetCheckInHistoryCache() })

it('tries again on the next screen after a failed read, and reads only once after a good one', async () => {
  loadHistory.mockRejectedValueOnce(new Error('locked')).mockResolvedValue(emptyHistory())
  const first = renderHook(() => useCheckInHistory())
  await waitFor(() => expect(first.result.current.error).toBe('locked'))
  const second = renderHook(() => useCheckInHistory())
  await waitFor(() => expect(second.result.current.history).toEqual(emptyHistory()))
  expect(second.result.current.error).toBeNull()
  renderHook(() => useCheckInHistory())
  expect(loadHistory).toHaveBeenCalledTimes(2)
})
