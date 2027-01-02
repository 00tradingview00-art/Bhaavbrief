import { describe, test, expect, afterEach } from 'vitest'
import { classifyQuote, pickDefaultExpiry, timeToExpiryYears, underlyingChange, computeFeedFreshness, oiSinceDayLow, sumOiChange } from './options'
import { black76, calculateIV } from './black76'

describe('timeToExpiryYears', () => {
  const YEAR_MS = 365 * 24 * 3600 * 1000

  test('measures to the 23:30 IST close of expiry day, not 05:30 IST', () => {
    const now = Date.parse('2026-10-23T18:00:00Z') // 3 days before, at close
    expect(timeToExpiryYears('2026-10-26', now) * YEAR_MS / 86400000).toBeCloseTo(3, 5)
  })

  test('measures to the 23:55 IST close in winter', () => {
    const now = Date.parse('2026-11-23T18:25:00Z') // 3 days before, at 23:55 IST
    expect(timeToExpiryYears('2026-11-26', now) * YEAR_MS / 86400000).toBeCloseTo(3, 5)
  })

  test('counts the real hours left on expiry day itself', () => {
    const now = Date.parse('2026-10-26T12:00:00Z') // 17:30 IST, six hours before the close
    expect(timeToExpiryYears('2026-10-26', now) * YEAR_MS / 3600000).toBeCloseTo(6, 5)
  })

  test('never goes below one hour, including after the close', () => {
    expect(timeToExpiryYears('2026-10-26', Date.parse('2026-10-26T17:50:00Z')) * YEAR_MS / 3600000).toBeCloseTo(1, 5)
    expect(timeToExpiryYears('2026-10-26', Date.parse('2026-10-26T18:20:00Z')) * YEAR_MS / 3600000).toBeCloseTo(1, 5)
  })

  // Live Gold Mini chain on its expiry day, 29 Dec 2026 14:19 IST. Gold's own
  // 31 Dec options read 20.9% at the same moment; the old one-day floor gave
  // 12.5% for these.
  test('expiry-day IV agrees with the next expiry', () => {
    const now = Date.parse('2026-12-29T08:49:56Z')
    const F = 124770, K = 125000, r = 0.06
    const price = black76(F, K, 9.584 / 24 / 365, r, 0.20, 'CE').price
    const iv = calculateIV(price, F, K, timeToExpiryYears('2026-12-29', now), r, 'CE')
    expect(iv).toBeCloseTo(0.20, 3)
  })
})

describe('pickDefaultExpiry', () => {
  test('picks the nearest expiry that is today or later, skipping already-passed ones', () => {
    // Reproduces the live bug: Kite's instrument master still listed
    // 2026-09-25 the Saturday after it expired, alongside real upcoming
    // expiries — the default must skip the dead one.
    const expiries = ['2026-09-25', '2026-10-30', '2026-11-27']
    expect(pickDefaultExpiry(expiries, '2026-09-26')).toBe('2026-10-30')
  })

  test("today's own expiry is still picked (not skipped) on expiry day itself", () => {
    const expiries = ['2026-09-25', '2026-10-30']
    expect(pickDefaultExpiry(expiries, '2026-09-25')).toBe('2026-09-25')
  })

  test('falls back to the last entry instead of throwing if every expiry has passed', () => {
    const expiries = ['2026-01-01', '2026-02-01']
    expect(pickDefaultExpiry(expiries, '2026-09-26')).toBe('2026-02-01')
  })

  test('returns the only expiry when there is just one, whether past or future', () => {
    expect(pickDefaultExpiry(['2026-12-31'], '2026-09-26')).toBe('2026-12-31')
    expect(pickDefaultExpiry(['2026-01-01'], '2026-09-26')).toBe('2026-01-01')
  })
})

// Regression tests for the D-06 no-arbitrage/liquidity filter. Every case
// below (except the synthetic NaN/crossed-market ones) is a real row pulled
// from the live MCX GOLD chain on 2026-07-17 during the audit that motivated
// this filter — see lib/options.ts's classifyQuote for the full writeup.
// futurePrice was ~140020 that day; intrinsic/upperBound below are computed
// the same way getOptionsChain does (discounted, df ≈ 0.998 for ~11 days to
// expiry — close enough to 1 that the undiscounted approximation used here
// doesn't change any of these verdicts).

describe('classifyQuote — real rows from the 2026-07-17 audit', () => {
  test('strike 115500 CE: zero OI/volume, no quote at all -> JUNK', () => {
    // ltp=26289 was a leftover print; no live market at all.
    const r = classifyQuote(26289, 0, 0, null, null, 24520 /* F-K */, 140020)
    expect(r.tier).toBe('JUNK')
    expect(r.validForSolve).toBe(false)
  })

  test('strike 143500 PE: LTP below its own intrinsic value -> JUNK (no-arbitrage violation)', () => {
    // K=143500, F=140020 -> intrinsic = K-F = 3480. LTP was 3372, i.e. below intrinsic.
    const r = classifyQuote(3372, 1, 5, 945, 5224, 3480, 143500)
    expect(r.tier).toBe('JUNK')
    expect(r.validForSolve).toBe(false)
  })

  test('strike 146500 PE: bid/ask spread of ~200% of mid -> JUNK', () => {
    const r = classifyQuote(5465.5, 0, 0, 3, 30999.5, 6480, 146500)
    expect(r.tier).toBe('JUNK')
  })

  test('strike 140000 (ATM, real trading both sides) -> LIVE with tight spread', () => {
    const r = classifyQuote(2344, 311, 1077, 2402.5, 2420, 20, 140020)
    expect(r.tier).toBe('LIVE')
    expect(r.validForSolve).toBe(true)
  })

  test('strike 138000 CE (liquid, moderately ITM) -> LIVE', () => {
    const r = classifyQuote(3572.5, 37, 8, 3469, 3732, 2020, 140020)
    expect(r.tier).toBe('LIVE')
  })
})

describe('classifyQuote — code-review findings (NaN guards, crossed market)', () => {
  test('NaN ltp is never LIVE or STALE, regardless of otherwise-healthy OI/volume/spread', () => {
    const r = classifyQuote(NaN, 379, 228, 142, 156, 0, 300000)
    expect(r.tier).toBe('JUNK')
    expect(r.validForSolve).toBe(false)
  })

  test('NaN bid falls back to STALE when there is real OI+volume (same as a null bid)', () => {
    const r = classifyQuote(100, 100, 50, NaN, 156, 0, 300000)
    expect(r.tier).toBe('STALE')
  })

  test('NaN bid with zero OI+volume has nothing to fall back to -> JUNK', () => {
    const r = classifyQuote(100, 0, 0, NaN, 156, 0, 300000)
    expect(r.tier).toBe('JUNK')
  })

  test('crossed market (ask < bid) is JUNK, not a suspiciously tight spread', () => {
    // Without the explicit check, (ask-bid) is negative, which trivially
    // passes "spreadRatio > JUNK_MAX" — this must not slip through as LIVE.
    const r = classifyQuote(100, 100, 50, 200, 50, 0, 300000)
    expect(r.tier).toBe('JUNK')
  })
})

describe('classifyQuote — liquidity tier boundaries', () => {
  test('has OI but did not trade today -> STALE, not LIVE', () => {
    const r = classifyQuote(100, 50, 0, 95, 105, 0, 300000)
    expect(r.tier).toBe('STALE')
    expect(r.validForSolve).toBe(true)
  })

  test('traded today, tight spread (<=15% of mid) -> LIVE', () => {
    const r = classifyQuote(100, 10, 5, 97, 103, 0, 300000) // spread 6/100 = 6%
    expect(r.tier).toBe('LIVE')
  })

  test('traded today, wide but not JUNK-level spread (15-40% of mid) -> STALE', () => {
    const r = classifyQuote(100, 10, 5, 80, 120, 0, 300000) // spread 40/100 = 40%, right at the JUNK boundary
    expect(r.tier).not.toBe('LIVE')
  })
})

describe('underlyingChange', () => {
  test('up day', () => {
    expect(underlyingChange(150499, 149265)).toEqual({ change: 1234, changePct: 0.83 })
  })
  test('down day, rounds to 2 decimals', () => {
    expect(underlyingChange(312.4, 318.15)).toEqual({ change: -5.75, changePct: -1.81 })
  })
  test('flat', () => {
    expect(underlyingChange(1000, 1000)).toEqual({ change: 0, changePct: 0 })
  })
  test('missing or invalid previous close → null, never a fake 0', () => {
    expect(underlyingChange(150499, 0)).toBeNull()
    expect(underlyingChange(150499, undefined)).toBeNull()
    expect(underlyingChange(150499, null)).toBeNull()
    expect(underlyingChange(150499, NaN)).toBeNull()
  })
  test('missing LTP → null', () => {
    expect(underlyingChange(0, 149265)).toBeNull()
  })
})

describe('computeFeedFreshness', () => {
  afterEach(() => { delete process.env.OPTIONS_MAX_LIVE_QUOTE_AGE_SECONDS })

  const now = Date.parse('2026-10-23T10:00:00Z') // 15:30 IST

  test('a fresh quote during market hours is live, not stale', () => {
    const ts = '2026-10-23 15:29:30' // 30s old, IST
    expect(computeFeedFreshness(ts, true, now)).toEqual({ feedAgeSeconds: 30, feedStale: false })
  })

  test('a quote older than the threshold during market hours is flagged stale', () => {
    const ts = '2026-10-23 15:27:00' // 180s old, IST — past the 120s default
    expect(computeFeedFreshness(ts, true, now)).toEqual({ feedAgeSeconds: 180, feedStale: true })
  })

  test('the same old quote is not flagged stale when the market is closed — a closed exchange legitimately stops updating', () => {
    const ts = '2026-10-23 15:27:00'
    expect(computeFeedFreshness(ts, false, now)).toEqual({ feedAgeSeconds: 180, feedStale: false })
  })

  test('a missing or unparseable timestamp reports null age, never stale', () => {
    expect(computeFeedFreshness(undefined, true, now)).toEqual({ feedAgeSeconds: null, feedStale: false })
    expect(computeFeedFreshness('not-a-timestamp', true, now)).toEqual({ feedAgeSeconds: null, feedStale: false })
  })
})

describe('oiSinceDayLow', () => {
  test('open interest added since the day low', () => {
    expect(oiSinceDayLow({ oi: 5410, oi_day_low: 5000, oi_day_high: 5600 }, true)).toBe(410)
    expect(oiSinceDayLow({ oi: 5000, oi_day_low: 5000, oi_day_high: 5600 }, true)).toBe(0)
  })

  test('still known after the close, until Kite resets the day fields', () => {
    expect(oiSinceDayLow({ oi: 5410, oi_day_low: 5000, oi_day_high: 5600 }, false)).toBe(410)
  })

  test('market shut and the day low reset to 0: unknown, not the whole open interest', () => {
    expect(oiSinceDayLow({ oi: 5410, oi_day_low: 0, oi_day_high: 0 }, false)).toBeNull()
    expect(oiSinceDayLow({ oi: 5410, oi_day_low: 0, oi_day_high: 5600 }, false)).toBeNull()
  })

  test('market open but no day figures yet: unknown', () => {
    expect(oiSinceDayLow({ oi: 5410, oi_day_low: 0, oi_day_high: 0 }, true)).toBeNull()
    expect(oiSinceDayLow({ oi: 5410 }, true)).toBeNull()
  })

  test('a strike first traded today really did start from 0', () => {
    expect(oiSinceDayLow({ oi: 12, oi_day_low: 0, oi_day_high: 15 }, true)).toBe(12)
  })

  test('no quote is unknown', () => {
    expect(oiSinceDayLow(null, true)).toBeNull()
  })
})

describe('sumOiChange', () => {
  const row = (ce: number | null, pe: number | null) => ({ CE: { oiChange: ce }, PE: { oiChange: pe } })

  test('adds the known strikes', () => {
    expect(sumOiChange([row(10, null), row(-4, 3)])).toBe(9)
  })

  test('null when no strike is known, so the card shows a dash and not 0', () => {
    expect(sumOiChange([row(null, null), row(null, null)])).toBeNull()
    expect(sumOiChange([])).toBeNull()
  })
})
