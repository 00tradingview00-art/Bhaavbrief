import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { NextRequest } from 'next/server'

const readNiftyAtm = vi.fn()
vi.mock('@/lib/niftyAtm', () => ({
  readNiftyAtm: (...a: unknown[]) => readNiftyAtm(...a),
}))

import { GET } from './route'

const req = (bearer?: string, query = '') =>
  new NextRequest(`https://bhaavbrief.in/api/kite/nifty-atm${query}`, {
    headers: bearer ? { authorization: `Bearer ${bearer}` } : {},
  })

beforeEach(() => {
  vi.clearAllMocks()
  process.env.NIFTY_ALERT_SECRET = 'nifty-secret'
  process.env.CRON_SECRET = 'cron-secret'
  process.env.KITE_DISCOVER_SECRET = 'discover-secret'
  process.env.KITE_API_KEY = 'k'
  process.env.KITE_ACCESS_TOKEN = 't'
})
afterEach(() => {
  delete process.env.NIFTY_ALERT_SECRET
  delete process.env.CRON_SECRET
  delete process.env.KITE_DISCOVER_SECRET
})

describe('/api/kite/nifty-atm', () => {
  it('rejects a missing bearer token', async () => {
    const res = await GET(req())
    expect(res.status).toBe(401)
    expect(readNiftyAtm).not.toHaveBeenCalled()
  })

  it('rejects other secrets', async () => {
    expect((await GET(req('cron-secret'))).status).toBe(401)
    expect((await GET(req('discover-secret'))).status).toBe(401)
    expect(readNiftyAtm).not.toHaveBeenCalled()
  })

  it('fails closed when NIFTY_ALERT_SECRET is not set', async () => {
    delete process.env.NIFTY_ALERT_SECRET
    expect((await GET(req('undefined'))).status).toBe(401)
    expect((await GET(req(''))).status).toBe(401)
  })

  it('returns the reading, never cached, with the default 30% threshold', async () => {
    readNiftyAtm.mockResolvedValue({ strike: 25950, signal: false })
    const res = await GET(req('nifty-secret'))
    const body = await res.json()
    expect(res.status).toBe(200)
    expect(body).toMatchObject({ ok: true, strike: 25950, signal: false })
    expect(res.headers.get('cache-control')).toContain('no-store')
    expect(readNiftyAtm).toHaveBeenCalledWith(expect.objectContaining({ thresholdPct: 30, apiKey: 'k', accessToken: 't' }))
  })

  it('accepts a custom threshold and rejects a bad one', async () => {
    readNiftyAtm.mockResolvedValue({ signal: false })
    await GET(req('nifty-secret', '?threshold=25'))
    expect(readNiftyAtm).toHaveBeenCalledWith(expect.objectContaining({ thresholdPct: 25 }))
    expect((await GET(req('nifty-secret', '?threshold=abc'))).status).toBe(400)
    expect((await GET(req('nifty-secret', '?threshold=-5'))).status).toBe(400)
  })

  it('reports missing Kite credentials', async () => {
    delete process.env.KITE_ACCESS_TOKEN
    expect((await GET(req('nifty-secret'))).status).toBe(503)
  })

  it('turns a Kite failure into a 502 with the reason', async () => {
    readNiftyAtm.mockRejectedValue(new Error('Kite access token expired or invalid'))
    const res = await GET(req('nifty-secret'))
    expect(res.status).toBe(502)
    expect((await res.json()).error).toContain('expired')
  })
})
