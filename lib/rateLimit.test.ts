import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { getClientIp, checkRateLimit, checkFixedWindowRateLimit, rateLimitStatus } from './rateLimit'

const fetchMock = vi.fn()

beforeEach(() => {
  process.env.UPSTASH_REDIS_REST_URL = 'https://redis.example'
  process.env.UPSTASH_REDIS_REST_TOKEN = 'token'
  fetchMock.mockReset()
  vi.stubGlobal('fetch', fetchMock)
})
afterEach(() => {
  vi.unstubAllGlobals()
  delete process.env.UPSTASH_REDIS_REST_URL
  delete process.env.UPSTASH_REDIS_REST_TOKEN
})

function jsonRes(result: unknown) {
  return new Response(JSON.stringify({ result }), { status: 200 })
}

// What Upstash sends once a database is over its monthly command quota.
function upstashError(status = 400) {
  return new Response(JSON.stringify({ error: 'ERR max requests limit exceeded' }), { status })
}

describe('getClientIp', () => {
  it('takes the last x-forwarded-for entry (Vercel-appended, not client-spoofable)', () => {
    const req = { headers: { get: (n: string) => (n === 'x-forwarded-for' ? '1.2.3.4, 9.9.9.9' : null) } }
    expect(getClientIp(req)).toBe('9.9.9.9')
  })

  it('falls back to x-real-ip, then unknown', () => {
    const noXff = { headers: { get: (n: string) => (n === 'x-real-ip' ? '5.5.5.5' : null) } }
    expect(getClientIp(noXff)).toBe('5.5.5.5')
    const neither = { headers: { get: () => null } }
    expect(getClientIp(neither)).toBe('unknown')
  })
})

describe('checkRateLimit (sliding window)', () => {
  it('fails open when Redis env is unset', async () => {
    delete process.env.UPSTASH_REDIS_REST_URL
    expect(await checkRateLimit('k', 3, 1000)).toBe(true)
  })

  it('fails open on a Redis error', async () => {
    fetchMock.mockRejectedValue(new Error('down'))
    expect(await checkRateLimit('k', 3, 1000)).toBe(true)
  })

  it('reports an Upstash error reply as unknown (fails open), not as limited', async () => {
    fetchMock.mockImplementation(async () => upstashError())
    expect(await rateLimitStatus('k', 3, 1000)).toBe('unknown')
    expect(await checkRateLimit('k', 3, 1000)).toBe(true)
    fetchMock.mockImplementation(async () => new Response(JSON.stringify({ error: 'WRONGPASS' }), { status: 200 }))
    expect(await rateLimitStatus('k', 3, 1000)).toBe('unknown')
  })

  it('allows under the limit, blocks over it', async () => {
    fetchMock.mockResolvedValue(jsonRes(2))
    expect(await checkRateLimit('k', 3, 1000)).toBe(true)
    fetchMock.mockResolvedValue(jsonRes(4))
    expect(await checkRateLimit('k', 3, 1000)).toBe(false)
  })
})

describe('checkFixedWindowRateLimit (in-memory)', () => {
  afterEach(() => { vi.useRealTimers() })

  it('never calls Redis', async () => {
    expect(await checkFixedWindowRateLimit('no-redis', 10, 60)).toBe(true)
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it('allows up to the limit, then blocks', async () => {
    for (let i = 0; i < 3; i++) expect(await checkFixedWindowRateLimit('block', 3, 60)).toBe(true)
    expect(await checkFixedWindowRateLimit('block', 3, 60)).toBe(false)
  })

  it('counts each key separately', async () => {
    expect(await checkFixedWindowRateLimit('a', 1, 60)).toBe(true)
    expect(await checkFixedWindowRateLimit('a', 1, 60)).toBe(false)
    expect(await checkFixedWindowRateLimit('b', 1, 60)).toBe(true)
  })

  it('starts a new window once the old one ends', async () => {
    vi.useFakeTimers()
    expect(await checkFixedWindowRateLimit('reset', 1, 60)).toBe(true)
    expect(await checkFixedWindowRateLimit('reset', 1, 60)).toBe(false)
    vi.advanceTimersByTime(60_000)
    expect(await checkFixedWindowRateLimit('reset', 1, 60)).toBe(true)
  })

  it('stays bounded under a flood of distinct addresses, and keeps limiting recent ones', async () => {
    for (let i = 0; i < 6_000; i++) await checkFixedWindowRateLimit(`flood:${i}`, 1, 60)
    expect(await checkFixedWindowRateLimit('flood:5999', 1, 60)).toBe(false) // still tracked
    expect(await checkFixedWindowRateLimit('flood:0', 1, 60)).toBe(true)     // evicted
  })
})
