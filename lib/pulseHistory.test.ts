import { afterEach, describe, expect, test, vi } from 'vitest'

vi.mock('next/cache', () => ({ unstable_cache: (fn: unknown) => fn }))
const redis = vi.hoisted(() => ({ redisCommand: vi.fn() }))
vi.mock('./redis', () => redis)

import { averageByDate, getPulseHistory, markGaps } from './pulseHistory'

afterEach(() => { vi.unstubAllEnvs(); vi.restoreAllMocks() })

describe('markGaps', () => {
  const at = (...dates: string[]) => markGaps(dates.map(date => ({ date, value: 1 }))).map(p => p.gapBefore ?? false)

  test('a weekend or holiday is not a gap', () => {
    expect(at('2026-12-18', '2026-12-21')).toEqual([false, false])
    expect(at('2026-12-24', '2026-12-28')).toEqual([false, false]) // Christmas, then a weekend
  })
  test('a missing trading day is', () => {
    expect(at('2026-12-18', '2026-12-22', '2026-12-23')).toEqual([false, true, false])
  })
})

describe('averageByDate', () => {
  test('uses only dates every series has, so the mix never changes along the line', () => {
    expect(averageByDate([
      [{ date: '2026-12-21', value: 10 }, { date: '2026-12-22', value: 20 }],
      [{ date: '2026-12-22', value: 40 }, { date: '2026-12-23', value: 50 }],
    ])).toEqual([{ date: '2026-12-22', value: 30 }])
  })
})

describe('getPulseHistory', () => {
  // 12:00 IST on Wed 23 Dec 2026.
  const now = new Date('2026-12-23T06:30:00Z')

  test('with Redis and Kite unreachable, only the USD/INR series is left', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    vi.stubEnv('KITE_API_KEY', '')
    redis.redisCommand.mockRejectedValue(new Error('max requests limit exceeded'))
    const h = await getPulseHistory(now)
    expect(h.ivix).toEqual([])
    expect(h.delivered).toEqual([])
    expect(h.priorIvix).toBeNull()
    expect(h.usdinr.length).toBeGreaterThan(5)
    expect(h.usdinr.length).toBeLessThanOrEqual(60)
    expect(h.usdinr.some(p => p.date === '2026-12-23')).toBe(false) // session still open
  })

  test('one Redis command gives both the iVIX series and the previous close', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    vi.stubEnv('KITE_API_KEY', '')
    redis.redisCommand.mockReset().mockResolvedValue(['2026-12-22', '41.5', '2026-12-21', '40.2'])
    const h = await getPulseHistory(now)
    expect(h.ivix.map(p => p.value)).toEqual([40.2, 41.5])
    expect(h.priorIvix).toEqual({ date: '2026-12-22', value: 41.5 })
    expect(redis.redisCommand).toHaveBeenCalledTimes(1)
  })
})
