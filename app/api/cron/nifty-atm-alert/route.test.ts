import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'

const runNiftyAlert = vi.fn()
vi.mock('@/lib/redis', () => ({ redisCommand: vi.fn() }))
vi.mock('@/lib/niftyAlert', async (orig) => {
  const actual = await orig<typeof import('@/lib/niftyAlert')>()
  return {
    ...actual,
    runNiftyAlert: (...a: unknown[]) => runNiftyAlert(...a),
    sendBrevoText: vi.fn(),
    productionReader: vi.fn(() => vi.fn()),
  }
})

import { GET } from './route'

const req = (bearer?: string) =>
  new Request('https://bhaavbrief.in/api/cron/nifty-atm-alert', {
    headers: bearer ? { authorization: `Bearer ${bearer}` } : {},
  })

beforeEach(() => {
  vi.clearAllMocks()
  process.env.CRON_SECRET = 'cron-secret'
  process.env.NIFTY_ALERT_SECRET = 'nifty-secret'
  process.env.ALERT_EMAIL_TO = 'owner@example.com'
  process.env.KITE_API_KEY = 'k'
  process.env.KITE_ACCESS_TOKEN = 't'
})
afterEach(() => {
  for (const k of ['CRON_SECRET', 'NIFTY_ALERT_SECRET', 'ALERT_EMAIL_TO']) delete process.env[k]
})

describe('/api/cron/nifty-atm-alert', () => {
  it('rejects a request without the cron secret', async () => {
    expect((await GET(req())).status).toBe(401)
    expect((await GET(req('nifty-secret'))).status).toBe(401)
    expect(runNiftyAlert).not.toHaveBeenCalled()
  })

  it('fails closed when CRON_SECRET is unset', async () => {
    delete process.env.CRON_SECRET
    expect((await GET(req('undefined'))).status).toBe(401)
  })

  it('reports a missing recipient instead of running', async () => {
    delete process.env.ALERT_EMAIL_TO
    const res = await GET(req('cron-secret'))
    expect(res.status).toBe(503)
    expect((await res.json()).error).toContain('ALERT_EMAIL_TO')
    expect(runNiftyAlert).not.toHaveBeenCalled()
  })

  it('runs the alert and returns its outcome, never cached', async () => {
    runNiftyAlert.mockResolvedValue({ status: 'checked', candle: { date: '2026-12-11', hhmm: '1015' }, alerted: [], duplicate: [] })
    const res = await GET(req('cron-secret'))
    expect(res.status).toBe(200)
    expect(await res.json()).toMatchObject({ ok: true, status: 'checked' })
    expect(res.headers.get('cache-control')).toContain('no-store')
  })

  it('returns 500 with the reason when a run fails', async () => {
    runNiftyAlert.mockRejectedValue(new Error('Kite access token expired or invalid'))
    const res = await GET(req('cron-secret'))
    expect(res.status).toBe(500)
    expect((await res.json()).error).toContain('Kite')
  })
})
