import { describe, it, expect, vi, beforeEach } from 'vitest'
import { NextRequest } from 'next/server'

const checkFixedWindowRateLimit = vi.fn()
vi.mock('@/lib/rateLimit', () => ({
  checkFixedWindowRateLimit: (...a: unknown[]) => checkFixedWindowRateLimit(...a),
  getClientIp: () => '1.2.3.4',
}))
const getPrices = vi.fn()
vi.mock('@/lib/prices', () => ({ getPrices: (...a: unknown[]) => getPrices(...a) }))
vi.mock('@/lib/snapshot', () => ({ loadSnapshot: vi.fn().mockReturnValue(null), snapshotToPriceData: vi.fn() }))

let GET: typeof import('./route').GET

const req = () => new NextRequest('https://bhaavbrief.in/api/prices')

beforeEach(async () => {
  vi.clearAllMocks()
  getPrices.mockResolvedValue(null)
  // Fresh module per test, so the route's shared 3s result doesn't leak.
  vi.resetModules()
  GET = (await import('./route')).GET
})

describe('/api/prices rate limiting', () => {
  it('returns 429 once the per-IP limit is exceeded', async () => {
    checkFixedWindowRateLimit.mockResolvedValue(false)
    const res = await GET(req())
    expect(res.status).toBe(429)
  })

  it('falls through to the normal response when under the limit', async () => {
    checkFixedWindowRateLimit.mockResolvedValue(true)
    const res = await GET(req())
    expect(res.status).not.toBe(429)
  })
})

describe('/api/prices upstream sharing', () => {
  const live = { source: 'kite+twelvedata', marketOpen: true, updatedAt: '2026-12-11T08:30:00Z' }

  it('serves concurrent requests from one Kite fetch', async () => {
    checkFixedWindowRateLimit.mockResolvedValue(true)
    getPrices.mockResolvedValue(live)
    const [a, b, c] = await Promise.all([GET(req()), GET(req()), GET(req())])
    expect([a.status, b.status, c.status]).toEqual([200, 200, 200])
    expect(getPrices).toHaveBeenCalledTimes(1)
  })

  it('reuses a live result for 3 seconds, then fetches again', async () => {
    vi.useFakeTimers()
    try {
      checkFixedWindowRateLimit.mockResolvedValue(true)
      getPrices.mockResolvedValue(live)
      await GET(req())
      await GET(req())
      expect(getPrices).toHaveBeenCalledTimes(1)
      vi.advanceTimersByTime(3_001)
      await GET(req())
      expect(getPrices).toHaveBeenCalledTimes(2)
    } finally {
      vi.useRealTimers()
    }
  })

  it('caches at the edge for 10 seconds', async () => {
    checkFixedWindowRateLimit.mockResolvedValue(true)
    getPrices.mockResolvedValue(live)
    const res = await GET(req())
    expect(res.headers.get('Cache-Control')).toBe('public, s-maxage=10, stale-while-revalidate=5')
  })

  it('does not reuse a failed fetch', async () => {
    checkFixedWindowRateLimit.mockResolvedValue(true)
    getPrices.mockResolvedValueOnce(null).mockResolvedValueOnce(live)
    await GET(req())
    await GET(req())
    expect(getPrices).toHaveBeenCalledTimes(2)
  })
})
