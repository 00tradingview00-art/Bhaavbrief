import { describe, test, expect, vi, beforeEach, afterEach } from 'vitest'

vi.mock('./redis', () => ({
  redisCommand: vi.fn(),
}))
// No Next request context in a unit test: run the cached function directly.
vi.mock('next/cache', () => ({ unstable_cache: (fn: unknown) => fn }))

import { redisCommand } from './redis'
import { getPCRHistory } from './pcrAnalysis'

const mockRedis = vi.mocked(redisCommand)

// MGET mock: `days` maps an oi-snap key to its stored JSON.
function mockDays(days: Record<string, string>) {
  mockRedis.mockImplementation(async (_cmd: string, ...keys: string[]) => keys.map(k => days[k] ?? null))
}

beforeEach(() => {
  vi.clearAllMocks()
})

afterEach(() => {
  vi.useRealTimers()
})

describe('getPCRHistory', () => {
  test('reads all 90 days with one Redis command', async () => {
    mockDays({})
    await getPCRHistory('GOLD')
    expect(mockRedis).toHaveBeenCalledTimes(1)
    expect(mockRedis.mock.calls[0]).toHaveLength(91) // MGET + 90 keys
  })

  test('sorts ascending by date and skips days with no pcr field', async () => {
    vi.useFakeTimers()
    vi.setSystemTime(new Date('2026-09-03T10:00:00.000Z'))

    mockDays({
      'oi-snap:GOLD:2026-09-03': JSON.stringify({ pcr: 1.3 }),
      'oi-snap:GOLD:2026-09-02': JSON.stringify({ expiry: '2026-10-05' }), // no pcr yet
      'oi-snap:GOLD:2026-09-01': JSON.stringify({ pcr: 0.9 }),
    })

    const history = await getPCRHistory('GOLD')
    expect(history).toEqual([
      { date: '2026-09-01', pcr: 0.9 },
      { date: '2026-09-03', pcr: 1.3 },
    ])
  })

  test('skips malformed JSON instead of throwing', async () => {
    vi.useFakeTimers()
    vi.setSystemTime(new Date('2026-09-02T10:00:00.000Z'))
    mockDays({ 'oi-snap:GOLD:2026-09-02': 'not-json' })

    await expect(getPCRHistory('GOLD')).resolves.toEqual([])
  })

  test('IST-anchored date window matches lib/oiHistory.ts (same key namespace)', () => {
    // 21:00 UTC = 02:30 IST the next calendar day.
    vi.useFakeTimers()
    vi.setSystemTime(new Date('2026-09-02T21:00:00.000Z'))
    mockDays({})

    void getPCRHistory('GOLD')

    const queriedKeys = mockRedis.mock.calls[0].slice(1)
    expect(queriedKeys).toContain('oi-snap:GOLD:2026-09-03')
    expect(queriedKeys).not.toContain('oi-snap:GOLD:2026-09-04')
  })
})
