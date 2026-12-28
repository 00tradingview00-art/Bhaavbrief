import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'

const redisCommand = vi.fn()
vi.mock('@/lib/redis', () => ({ redisCommand: (...a: unknown[]) => redisCommand(...a) }))

import { cacheOptionsChain } from './optionsChainCache'

const MIN = 60_000

beforeEach(() => {
  vi.useFakeTimers()
  redisCommand.mockReset().mockResolvedValue('OK')
})
afterEach(() => {
  vi.useRealTimers()
  vi.restoreAllMocks()
})

// Each test uses its own instrument: the save times live in module state.
describe('cacheOptionsChain', () => {
  it('saves a chain once per 30 minutes, then saves again', async () => {
    await cacheOptionsChain('GOLD', { n: 1 })
    await cacheOptionsChain('GOLD', { n: 2 })
    vi.advanceTimersByTime(29 * MIN)
    await cacheOptionsChain('GOLD', { n: 3 })
    expect(redisCommand).toHaveBeenCalledTimes(1)

    vi.advanceTimersByTime(1 * MIN)
    await cacheOptionsChain('GOLD', { n: 4 })
    expect(redisCommand).toHaveBeenCalledTimes(2)
    expect(redisCommand.mock.calls[1]).toEqual(['SET', 'options-chain-cache:GOLD', '{"n":4}', 'EX', '86400'])
  })

  it('makes only one save for concurrent requests', async () => {
    await Promise.all([cacheOptionsChain('SILVER', {}), cacheOptionsChain('SILVER', {}), cacheOptionsChain('SILVER', {})])
    expect(redisCommand).toHaveBeenCalledTimes(1)
  })

  it('tracks each instrument separately', async () => {
    await cacheOptionsChain('COPPER', {})
    await cacheOptionsChain('CRUDEOIL', {})
    expect(redisCommand).toHaveBeenCalledTimes(2)
  })

  it('retries a failed save after a minute instead of waiting 30, and never throws', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    redisCommand.mockRejectedValueOnce(new Error('down'))
    await expect(cacheOptionsChain('GOLDM', {})).resolves.toBeUndefined()
    await cacheOptionsChain('GOLDM', {})
    expect(redisCommand).toHaveBeenCalledTimes(1)
    vi.advanceTimersByTime(1 * MIN)
    await cacheOptionsChain('GOLDM', {})
    expect(redisCommand).toHaveBeenCalledTimes(2)
  })
})
