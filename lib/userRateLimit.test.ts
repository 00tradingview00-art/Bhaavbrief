import { describe, it, expect, vi, beforeEach } from 'vitest'

vi.mock('./redis', () => ({ redisCommand: vi.fn() }))

import { redisCommand } from './redis'
import { incrementWindow } from './userRateLimit'
import { INCR_WITH_TTL_SCRIPT } from './rateLimit'

const mockRedis = vi.mocked(redisCommand)

beforeEach(() => vi.clearAllMocks())

describe('incrementWindow', () => {
  it('increments and sets the TTL in one atomic script call', async () => {
    mockRedis.mockResolvedValueOnce(1)
    expect(await incrementWindow('rl:cancel:u1', 3600)).toBe(1)
    expect(mockRedis.mock.calls).toEqual([
      ['EVAL', INCR_WITH_TTL_SCRIPT, '1', 'rl:cancel:u1', '3600'],
    ])
  })

  it('never splits the counter update across separate SET, INCR or EXPIRE calls', async () => {
    mockRedis.mockResolvedValueOnce(4)
    expect(await incrementWindow('rl:cancel:u1', 3600)).toBe(4)
    expect(mockRedis).toHaveBeenCalledTimes(1)
    expect(mockRedis.mock.calls.map(c => c[0])).toEqual(['EVAL'])
  })
})

describe('INCR_WITH_TTL_SCRIPT', () => {
  it('sets a TTL whenever the key has none, so a stuck key heals on its next request', () => {
    expect(INCR_WITH_TTL_SCRIPT).toContain("redis.call('INCR', KEYS[1])")
    expect(INCR_WITH_TTL_SCRIPT).toContain("redis.call('TTL', KEYS[1]) < 0")
    expect(INCR_WITH_TTL_SCRIPT).toContain("redis.call('EXPIRE', KEYS[1], ARGV[1])")
  })
})
