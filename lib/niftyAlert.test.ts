import { describe, it, expect, vi } from 'vitest'
import {
  lastFinishedCandle, candleIdOf, checkedKey, sentKey, runNiftyAlert, buildEmail, alertRecipients, type AlertDeps,
} from './niftyAlert'
import type { NiftyAtmReading, LegReading, HourCandle } from './niftyAtm'

const ist = (hhmm: string, date = '2026-12-11') => new Date(`${date}T${hhmm}:00+05:30`)

describe('lastFinishedCandle', () => {
  it('is null before the first hour ends at 10:15 IST', () => {
    expect(lastFinishedCandle(ist('10:14'))).toBeNull()
  })
  it('picks the hour that just ended at each main and backup run', () => {
    expect(lastFinishedCandle(ist('10:17'))).toEqual({ date: '2026-12-11', hhmm: '0915' })
    expect(lastFinishedCandle(ist('10:22'))).toEqual({ date: '2026-12-11', hhmm: '0915' })
    expect(lastFinishedCandle(ist('11:17'))).toEqual({ date: '2026-12-11', hhmm: '1015' })
    expect(lastFinishedCandle(ist('15:17'))).toEqual({ date: '2026-12-11', hhmm: '1415' })
  })
  it('treats the 15:15 candle as finished at the 15:30 close', () => {
    expect(lastFinishedCandle(ist('15:29'))).toEqual({ date: '2026-12-11', hhmm: '1415' })
    expect(lastFinishedCandle(ist('15:32'))).toEqual({ date: '2026-12-11', hhmm: '1515' })
    expect(lastFinishedCandle(ist('15:37'))).toEqual({ date: '2026-12-11', hhmm: '1515' })
  })
})

describe('vercel.json schedule', () => {
  it('runs a main and a backup a few minutes after every candle ends (UTC)', async () => {
    const { default: cfg } = await import('../vercel.json')
    const schedules = cfg.crons.filter((c: { path: string }) => c.path === '/api/cron/nifty-atm-alert').map((c: { schedule: string }) => c.schedule)
    expect(schedules).toEqual(['47,52 4-9 * * 1-5', '2,7 10 * * 1-5'])
    // 04:47 UTC = 10:17 IST ... 09:47 UTC = 15:17 IST; 10:02 UTC = 15:32 IST
    const runs = ['04:47', '04:52', '09:47', '10:02', '10:07'].map(t => new Date(`2026-12-11T${t}:00Z`))
    expect(runs.map(r => lastFinishedCandle(r)!.hhmm)).toEqual(['0915', '0915', '1415', '1515', '1515'])
  })
})

describe('candleIdOf', () => {
  it('reads a Kite candle start', () => {
    expect(candleIdOf('2026-12-11T10:15:00+0530')).toEqual({ date: '2026-12-11', hhmm: '1015' })
  })
})

// ── runNiftyAlert ─────────────────────────────────────────────────────────────

const candle = (start: string, close: number): HourCandle =>
  ({ start, open: close, high: close, low: close, close, volume: 1, complete: true })

function leg(token: number, sym: string, opts: Partial<LegReading> = {}): LegReading {
  return {
    tradingsymbol: sym, token, ltp: 140,
    lastHour: candle('2026-12-11T10:15:00+0530', 130),
    prevHour: candle('2026-12-11T09:15:00+0530', 100),
    hourChangePct: 30, liveChangePct: 7.69, lastHourFresh: true, signal: false,
    recentCandles: [], ...opts,
  }
}

function reading(callSignal: boolean, putSignal: boolean, extra: Partial<LegReading> = {}): NiftyAtmReading {
  return {
    asOf: '2026-12-11T05:47:30.000Z', spot: 25940, expiry: '2026-12-15', strike: 25950, lotSize: 75, thresholdPct: 30,
    call: leg(1003, 'NIFTY26D1525950CE', { signal: callSignal, ...extra }),
    put: leg(1004, 'NIFTY26D1525950PE', { signal: putSignal, hourChangePct: putSignal ? 31 : -20, ...extra }),
    signal: callSignal || putSignal, errors: [],
  }
}

function fakeRedis() {
  const store = new Map<string, string>()
  const fn = vi.fn(async (cmd: string, ...args: string[]) => {
    if (cmd === 'GET') return store.get(args[0]) ?? null
    if (cmd === 'DEL') return store.delete(args[0]) ? 1 : 0
    if (cmd === 'SET') {
      if (args.includes('NX') && store.has(args[0])) return null
      store.set(args[0], args[1])
      return 'OK'
    }
    throw new Error(`unexpected ${cmd}`)
  })
  return { store, fn }
}

function deps(r: NiftyAtmReading, redis = fakeRedis(), at = ist('11:17')) {
  const send = vi.fn(async () => undefined)
  const read = vi.fn(async () => r)
  const d: AlertDeps = { read, redis: redis.fn, send, now: () => at }
  return { d, send, read, redis }
}

const C1015 = { date: '2026-12-11', hhmm: '1015' }

describe('runNiftyAlert', () => {
  it('emails once when the call rose 30% and marks the candle checked', async () => {
    const { d, send, redis } = deps(reading(true, false))
    const out = await runNiftyAlert(d)
    expect(out).toMatchObject({ status: 'checked', candle: C1015, alerted: ['CE'] })
    expect(send).toHaveBeenCalledTimes(1)
    expect(send.mock.calls[0][0]).toContain('Call up 30%')
    expect(redis.store.has(sentKey(C1015, 'CE'))).toBe(true)
    expect(redis.store.has(checkedKey(C1015))).toBe(true)
  })

  it('puts both legs in one email when both rose', async () => {
    const { d, send } = deps(reading(true, true))
    const out = await runNiftyAlert(d)
    expect(out).toMatchObject({ alerted: ['CE', 'PE'] })
    expect(send).toHaveBeenCalledTimes(1)
    expect(send.mock.calls[0][1]).toContain('NIFTY26D1525950PE')
  })

  it('backup run exits without calling Kite once the main run checked the candle', async () => {
    const redis = fakeRedis()
    await runNiftyAlert(deps(reading(true, false), redis).d)
    const backup = deps(reading(true, false), redis, ist('11:22'))
    const out = await runNiftyAlert(backup.d)
    expect(out).toEqual({ status: 'already-checked', candle: C1015 })
    expect(backup.read).not.toHaveBeenCalled()
    expect(backup.send).not.toHaveBeenCalled()
  })

  it('two overlapping runs send only one email for the same candle', async () => {
    const redis = fakeRedis()
    const a = deps(reading(true, false), redis)
    const b = deps(reading(true, false), redis)
    const [ra, rb] = await Promise.all([runNiftyAlert(a.d), runNiftyAlert(b.d)])
    expect(a.send.mock.calls.length + b.send.mock.calls.length).toBe(1)
    expect([ra, rb].some(r => r.status === 'checked' && r.duplicate.includes('CE'))).toBe(true)
  })

  it('no signal: no email, candle still marked checked', async () => {
    const { d, send, redis } = deps(reading(false, false))
    expect(await runNiftyAlert(d)).toMatchObject({ status: 'checked', alerted: [] })
    expect(send).not.toHaveBeenCalled()
    expect(redis.store.has(checkedKey(C1015))).toBe(true)
  })

  it('leaves the candle unchecked and releases the claim when the email fails, so the backup retries', async () => {
    const redis = fakeRedis()
    const first = deps(reading(true, false), redis)
    first.send.mockRejectedValueOnce(new Error('Brevo send failed: 500'))
    await expect(runNiftyAlert(first.d)).rejects.toThrow('Brevo')
    expect(redis.store.has(sentKey(C1015, 'CE'))).toBe(false)
    expect(redis.store.has(checkedKey(C1015))).toBe(false)

    const backup = deps(reading(true, false), redis, ist('11:22'))
    expect(await runNiftyAlert(backup.d)).toMatchObject({ status: 'checked', alerted: ['CE'] })
    expect(backup.send).toHaveBeenCalledTimes(1)
  })

  it('leaves the candle unchecked when Kite fails, so the backup retries', async () => {
    const redis = fakeRedis()
    const { d } = deps(reading(false, false), redis)
    ;(d.read as ReturnType<typeof vi.fn>).mockRejectedValueOnce(new Error('Kite access token expired or invalid'))
    await expect(runNiftyAlert(d)).rejects.toThrow('Kite')
    expect(redis.store.size).toBe(0)
  })

  it('retries later when Kite has not published the newest hour yet, without repeating an old alert', async () => {
    const redis = fakeRedis()
    // At 12:17 the 11:15 candle should be done, but the reading still ends at 10:15.
    const r = reading(true, false)
    const first = deps(r, redis, ist('12:17'))
    const out = await runNiftyAlert(first.d)
    expect(out).toMatchObject({ status: 'retry-later', candle: { hhmm: '1115' }, alerted: ['CE'] })
    expect(redis.store.has(checkedKey({ date: '2026-12-11', hhmm: '1115' }))).toBe(false)
    // The 10:15 alert was already claimed, so a backup reading the same data doesn't email again.
    const backup = deps(r, redis, ist('12:22'))
    await runNiftyAlert(backup.d)
    expect(backup.send).not.toHaveBeenCalled()
  })

  it('on a holiday (no fresh candle) checks and exits quietly', async () => {
    const { d, send, redis } = deps(reading(false, false, { lastHourFresh: false }))
    expect(await runNiftyAlert(d)).toMatchObject({ status: 'checked', alerted: [] })
    expect(send).not.toHaveBeenCalled()
    expect(redis.store.has(checkedKey(C1015))).toBe(true)
  })

  it('does nothing before the first hour ends', async () => {
    const { d, read } = deps(reading(true, false), fakeRedis(), ist('09:50'))
    expect(await runNiftyAlert(d)).toEqual({ status: 'before-first-candle' })
    expect(read).not.toHaveBeenCalled()
  })
})

describe('buildEmail', () => {
  it('names the strike, leg, candle and both closes', () => {
    const r = reading(true, false)
    const { subject, text } = buildEmail(r, [r.call])
    expect(subject).toBe('Nifty 25950 Call up 30% in the 10:15 IST candle')
    expect(text).toContain('closed 130 in the 10:15 IST candle, 30% above the previous hour\'s close of 100')
    expect(text).toContain('2026-12-15 expiry')
  })
})

describe('alertRecipients', () => {
  it('reads comma-separated addresses and drops anything that is not an address', () => {
    process.env.ALERT_EMAIL_TO = ' a@example.com, not-an-email ,b@example.org '
    expect(alertRecipients()).toEqual(['a@example.com', 'b@example.org'])
    delete process.env.ALERT_EMAIL_TO
    expect(alertRecipients()).toEqual([])
  })
})
