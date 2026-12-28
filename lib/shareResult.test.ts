import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { shareResult } from './shareResult'

const opts = { freshMs: 30_000, staleOnErrorMs: 60_000, retryAfterMs: 5_000 }

beforeEach(() => { vi.useFakeTimers() })
afterEach(() => { vi.useRealTimers() })

describe('shareResult', () => {
  it('concurrent calls share one upstream call', async () => {
    const fn = vi.fn(async (_i: string) => ({ n: 1 }))
    const shared = shareResult(fn, opts)
    await Promise.all([shared('GOLD'), shared('GOLD'), shared('GOLD')])
    expect(fn).toHaveBeenCalledTimes(1)
  })

  it('reuses a result while fresh, then fetches again', async () => {
    let n = 0
    const fn = vi.fn(async (_i: string) => ++n)
    const shared = shareResult(fn, opts)
    expect(await shared('GOLD')).toBe(1)
    vi.advanceTimersByTime(29_999)
    expect(await shared('GOLD')).toBe(1)
    vi.advanceTimersByTime(1)
    expect(await shared('GOLD')).toBe(2)
  })

  it('keeps different arguments apart, and treats a missing one as null', async () => {
    const fn = vi.fn(async (i: string, e?: string | null) => `${i}:${e ?? 'default'}`)
    const shared = shareResult(fn, opts)
    expect(await shared('GOLD', '2026-12-31')).toBe('GOLD:2026-12-31')
    expect(await shared('SILVER')).toBe('SILVER:default')
    expect(await shared('SILVER', null)).toBe('SILVER:default')
    expect(fn).toHaveBeenCalledTimes(2)
  })

  it('serves the last good result when a refresh fails, but only until it is too old', async () => {
    const fn = vi.fn(async (_i: string) => 'good')
    const shared = shareResult(fn, opts)
    await shared('GOLD')
    fn.mockRejectedValue(new Error('Kite quote API: 429'))
    vi.advanceTimersByTime(45_000)
    expect(await shared('GOLD')).toBe('good')
    vi.advanceTimersByTime(15_000)
    await expect(shared('GOLD')).rejects.toThrow('429')
  })

  it('waits before retrying after a failure, then recovers', async () => {
    const fn = vi.fn(async (_i: string) => 'good').mockRejectedValueOnce(new Error('down'))
    const shared = shareResult(fn, opts)
    await expect(shared('GOLD')).rejects.toThrow('down')
    vi.advanceTimersByTime(4_999)
    await expect(shared('GOLD')).rejects.toThrow('down')
    expect(fn).toHaveBeenCalledTimes(1)
    vi.advanceTimersByTime(1)
    expect(await shared('GOLD')).toBe('good')
    expect(fn).toHaveBeenCalledTimes(2)
  })

  it('drops the oldest result once full', async () => {
    const fn = vi.fn(async (i: string) => i)
    const shared = shareResult(fn, { ...opts, maxEntries: 2 })
    await shared('a'); await shared('b'); await shared('c')
    await shared('c')
    expect(fn).toHaveBeenCalledTimes(3)
    await shared('a')
    expect(fn).toHaveBeenCalledTimes(4)
  })
})
