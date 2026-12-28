import { afterEach, describe, expect, test, vi } from 'vitest'

vi.mock('next/cache', () => ({ unstable_cache: (fn: unknown) => fn }))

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

  test('with Kite unreachable, the iVIX and USD/INR series are still there', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    vi.stubEnv('KITE_API_KEY', '')
    const h = await getPulseHistory(now)
    expect(h.delivered).toEqual([])
    expect(h.ivix.length).toBeGreaterThan(5)
    expect(h.priorIvix).toBeNull() // 22 Dec was never saved
    expect(h.usdinr.length).toBeGreaterThan(5)
    expect(h.usdinr.length).toBeLessThanOrEqual(60)
    expect(h.usdinr.some(p => p.date === '2026-12-23')).toBe(false) // session still open
  })
})
