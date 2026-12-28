import { NextResponse } from 'next/server'
import { getOptionsChain, MCX_INSTRUMENTS } from '@/lib/options'
import { redisCommand } from '@/lib/redis'
import { dispatchWorkflow } from '@/lib/githubDispatch'
import { tradingSessionDate } from '@/lib/tradingCalendar'
import { CORE_INSTRUMENTS, type CoreInstrument } from '@/lib/terminalData'
import { implausibleIVReason, snapshotExpiry, carryForwardTooOld } from '@/lib/ivSnapshotRules'

// A composite value only gets written once at least this many of the 5 core
// instruments produced a real ivix/volPremium today — avoids a "composite"
// that's really just 1-2 commodities on a bad-data day.
const MIN_COMPOSITE_CONTRIBUTORS = 3

export const runtime  = 'nodejs'
export const dynamic  = 'force-dynamic'

/**
 * Daily EOD snapshot of ATM implied volatility, per MCX instrument.
 * ATM IV = average of the nearest qualifying strike's Call IV and Put IV
 * (nearest-expiry chain). Written to a Redis hash `iv-hist:{instrument}` keyed
 * by IST trading date, so /api/options/iv-history can serve a 5/10/30/60-day
 * series with zero backfill lag. `iv-hist-meta:{instrument}` (same key shape)
 * records *why* each day's value is what it is ('live' | 'stale-traded' | a
 * carry-forward/error reason) — purely a founder-facing diagnostic, not
 * exposed via the public /api/options/iv-history response — because Vercel's
 * own function-log retention for this project turned out to hold only a
 * couple of minutes of history, nowhere near enough to debug a multi-day
 * freeze after the fact.
 *
 * Also persists a 5-commodity composite — `iv-hist:COMPOSITE` /
 * `volpremium-hist:COMPOSITE` — of the full-chain `ivix`/`volPremium` values
 * `getOptionsChain()` already computes (a different metric from the
 * single-strike ATM IV above; this is the number the free Market Pulse panel
 * displays live, now given a real history). The history the site reads is
 * data/market-pulse-history.json: this route hands the same values to
 * save-market-pulse.yml, which commits them. The Redis copy is a backup; it
 * lost every session from 2026-12-21 while the monthly request limit was hit.
 */

type ATMSource = 'live' | 'stale-traded'

// Mirrors the client-side fallback in components/mcx/OptionChain.tsx
// (IVHistoryChart): the ATM strike's own IV is only trustworthy when at least
// one side classified LIVE (traded today, tight two-sided spread) — a
// STALE-tier side still gets a Black-76 IV computed from a thin/stale quote
// and can be wildly wrong (2026-07-21, Silver: a clean 37% LIVE call averaged
// with a stale ~95% put read as "66%"). This route previously averaged
// CE.iv/PE.iv straight off the ATM row with no tier check at all, so a bad
// ATM print could get written into Redis permanently rather than just
// flashing on one page load. Walk outward from the ATM row to the nearest
// strike with a LIVE side instead of averaging non-LIVE data.
//
// Second pass: for the less-liquid MCX commodities (gold/silver/copper/
// nat-gas, as opposed to crude oil), it's common for NO strike to have a
// live two-sided quote left by the 23:35 IST snapshot moment even on a day
// with real trading earlier — confirmed against MCX's own Bhavcopy, which
// shows meaningful daily volume scattered across several strikes rather
// than concentrated tightly at the money. Without this, those instruments'
// EOD series just repeats the last LIVE read indefinitely. This pass is
// narrower than "accept any STALE tier": it requires oi>0 && volume>0 on
// that specific side — a real print from today, not leftover open interest
// with no trade today (which could be a stale price from days/weeks ago).
function nearestTradedATMIV(
  chain: Awaited<ReturnType<typeof getOptionsChain>>['chain'],
): { iv: number; source: ATMSource } | null {
  const atmIdx = chain.findIndex(r => r.isATM)
  if (atmIdx === -1) return null

  const order = chain.map((_, i) => i).sort((a, b) => Math.abs(a - atmIdx) - Math.abs(b - atmIdx))

  for (const idx of order) {
    const row = chain[idx]
    const ivs = [row.CE, row.PE]
      .filter(side => side.tier === 'LIVE' && side.iv != null && side.iv > 0)
      .map(side => side.iv as number)
    if (ivs.length) {
      return { iv: parseFloat((ivs.reduce((s, v) => s + v, 0) / ivs.length).toFixed(2)), source: 'live' }
    }
  }

  for (const idx of order) {
    const row = chain[idx]
    const ivs = [row.CE, row.PE]
      .filter(side => side.tier === 'STALE' && side.oi > 0 && side.volume > 0 && side.iv != null && side.iv > 0)
      .map(side => side.iv as number)
    if (ivs.length) {
      return { iv: parseFloat((ivs.reduce((s, v) => s + v, 0) / ivs.length).toFixed(2)), source: 'stale-traded' }
    }
  }

  return null
}

// Up to `n` most recent stored IVs for an instrument, newest first.
async function recentIVs(instrument: string, n: number): Promise<number[]> {
  const raw = await redisCommand('hgetall', `iv-hist:${instrument}`) as string[] | null
  if (!raw) return []
  const entries: { date: string; iv: number }[] = []
  for (let i = 0; i < raw.length; i += 2) {
    const iv = parseFloat(raw[i + 1])
    if (!isNaN(iv)) entries.push({ date: raw[i], iv })
  }
  return entries.sort((a, b) => b.date.localeCompare(a.date)).slice(0, n).map(e => e.iv)
}

// Most recent stored IV for an instrument, or null if none exists yet.
// `sessionDate` bounds how far a stored value may be carried forward (see
// carryForwardTooOld) — without it, a feed that stayed broken for months
// would keep re-stamping one old value onto every new day forever, never
// re-checked by implausibleIVReason() against a fresh reading.
async function mostRecentIV(instrument: string, sessionDate: string): Promise<number | null> {
  const raw = await redisCommand('hgetall', `iv-hist:${instrument}`) as string[] | null
  if (!raw) return null
  const entries: { date: string; iv: number }[] = []
  for (let i = 0; i < raw.length; i += 2) {
    const iv = parseFloat(raw[i + 1])
    if (!isNaN(iv)) entries.push({ date: raw[i], iv })
  }
  if (!entries.length) return null
  entries.sort((a, b) => b.date.localeCompare(a.date))
  const latest = entries[0]
  if (carryForwardTooOld(latest.date, sessionDate)) return null
  return latest.iv
}

export async function GET(req: Request) {
  const auth = req.headers.get('authorization')
  if (!process.env.CRON_SECRET || auth !== `Bearer ${process.env.CRON_SECRET}`) {
    // A rejected invocation here writes nothing to Redis and returns before
    // the results-logging line below ever runs, so this was previously the
    // one failure mode in this route with zero trace in Vercel function logs
    // — a missing/rotated CRON_SECRET could silently blank out days of IV
    // history with nothing to grep for.
    console.error('[cron/iv-snapshot] Unauthorized —', process.env.CRON_SECRET ? 'bearer token mismatch' : 'CRON_SECRET not set')
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  }

  // Dated by the trading session the run belongs to, not the IST calendar
  // date: this cron fires anywhere in 00:30–01:29 IST (after the 23:30/23:55
  // close, see vercel.json), and a post-midnight
  // run used to file Friday's data under Saturday. On a weekend/holiday
  // there is no session — write nothing rather than a copied-forward value
  // that would later read as a real observation.
  const session = tradingSessionDate()
  if (!session) {
    console.log('[cron/iv-snapshot] skipped — not a trading session')
    return NextResponse.json({ ok: true, skipped: 'not a trading session' })
  }
  const date: string = session
  const results: Record<string, number | string> = {}
  const compositeIvixValues: number[] = []
  const compositeVolPremiumValues: number[] = []

  async function writeMeta(instrument: string, reason: string): Promise<void> {
    await redisCommand('hset', `iv-hist-meta:${instrument}`, date, reason).catch(() => {})
  }

  for (const instrument of Object.keys(MCX_INSTRUMENTS)) {
    try {
      // Never snapshot a series in (or one day from) its expiry session: its
      // options stop trading during that session, and pricing the leftover
      // quotes with almost no time left produced the near-zero IVs found in
      // iv-hist:* (all on/right after each commodity's option expiry).
      let snap = await getOptionsChain(instrument)
      const target = snapshotExpiry(snap.expiries, date)
      if (!target) {
        results[instrument] = 'skipped (no expiry with 2+ days left)'
        await writeMeta(instrument, 'skipped: no expiry with 2+ days left')
        continue
      }
      if (target !== snap.expiry) snap = await getOptionsChain(instrument, target)
      const { chain, futurePrice, ivix, volPremium } = snap

      // Full-chain ivix/volPremium succeed or fail independently of the
      // ATM-tier read below — accumulate before any of that logic's early
      // continues, so a core instrument's contribution isn't silently
      // dropped on a day its (unrelated) ATM-tier read fails.
      if (CORE_INSTRUMENTS.includes(instrument as CoreInstrument)) {
        if (ivix != null) compositeIvixValues.push(ivix)
        if (volPremium != null) compositeVolPremiumValues.push(volPremium)
      }

      if (!(futurePrice > 0)) {
        const carried = await mostRecentIV(instrument, date)
        if (carried != null) {
          await redisCommand('hset', `iv-hist:${instrument}`, date, String(carried))
          results[instrument] = `carried-forward: ${carried} (no futures price today)`
          await writeMeta(instrument, 'carried-forward: no futures price today')
        } else {
          results[instrument] = 'skipped (no futures price, no prior history to carry forward)'
          await writeMeta(instrument, 'skipped: no futures price, no prior history')
        }
        continue
      }

      const atm = nearestTradedATMIV(chain)

      if (atm == null) {
        const carried = await mostRecentIV(instrument, date)
        if (carried != null) {
          await redisCommand('hset', `iv-hist:${instrument}`, date, String(carried))
          results[instrument] = `carried-forward: ${carried} (no live/stale-traded ATM IV today)`
          await writeMeta(instrument, 'carried-forward: no live/stale-traded quote today')
        } else {
          results[instrument] = 'skipped (no live/stale-traded ATM IV, no prior history to carry forward)'
          await writeMeta(instrument, 'skipped: no live/stale-traded quote, no prior history')
        }
        continue
      }

      // Last line of defence: an implausible reading is left as an honest gap
      // (charts and IV Rank already handle missing days) rather than stored,
      // where it would distort IV Rank/percentile for the next 90 days.
      const rejection = implausibleIVReason(atm.iv, await recentIVs(instrument, 20))
      if (rejection) {
        results[instrument] = `rejected: ${atm.iv} (${atm.source}) — ${rejection}`
        await writeMeta(instrument, `rejected: ${atm.iv} (${atm.source}) — ${rejection}`)
        continue
      }

      await redisCommand('hset', `iv-hist:${instrument}`, date, String(atm.iv))
      results[instrument] = `${atm.iv} (${atm.source})`
      await writeMeta(instrument, atm.source)
    } catch (e) {
      // Same silent-gap problem as the skip branches above (e.g. an expired
      // Kite session throws here rather than returning futurePrice = 0) —
      // carry the last known value forward instead of losing the day.
      const carried = await mostRecentIV(instrument, date).catch(() => null)
      if (carried != null) {
        await redisCommand('hset', `iv-hist:${instrument}`, date, String(carried)).catch(() => {})
        results[instrument] = `carried-forward: ${carried} (error: ${(e as Error).message})`
        await writeMeta(instrument, `carried-forward: error: ${(e as Error).message}`)
      } else {
        results[instrument] = `error: ${(e as Error).message}`
        await writeMeta(instrument, `error: ${(e as Error).message}`)
      }
    }
  }

  let compositeReading: { ivix: string; volPremium: string } | null = null
  if (compositeIvixValues.length >= MIN_COMPOSITE_CONTRIBUTORS) {
    const compositeIvix = compositeIvixValues.reduce((s, v) => s + v, 0) / compositeIvixValues.length
    compositeReading = { ivix: String(compositeIvix), volPremium: '' }
    await redisCommand('hset', 'iv-hist:COMPOSITE', date, String(compositeIvix)).catch(() => {})
    results.COMPOSITE_IVIX = `${compositeIvix.toFixed(2)} (${compositeIvixValues.length}/${CORE_INSTRUMENTS.length} contributors)`
  } else {
    results.COMPOSITE_IVIX = `skipped (only ${compositeIvixValues.length}/${CORE_INSTRUMENTS.length} contributors, need ${MIN_COMPOSITE_CONTRIBUTORS})`
  }

  if (compositeVolPremiumValues.length >= MIN_COMPOSITE_CONTRIBUTORS) {
    const compositeVolPremium = compositeVolPremiumValues.reduce((s, v) => s + v, 0) / compositeVolPremiumValues.length
    if (compositeReading) compositeReading.volPremium = String(compositeVolPremium)
    await redisCommand('hset', 'volpremium-hist:COMPOSITE', date, String(compositeVolPremium)).catch(() => {})
    results.COMPOSITE_VOL_PREMIUM = `${compositeVolPremium.toFixed(2)} (${compositeVolPremiumValues.length}/${CORE_INSTRUMENTS.length} contributors)`
  } else {
    results.COMPOSITE_VOL_PREMIUM = `skipped (only ${compositeVolPremiumValues.length}/${CORE_INSTRUMENTS.length} contributors, need ${MIN_COMPOSITE_CONTRIBUTORS})`
  }

  if (compositeReading) {
    const saved = await dispatchWorkflow(req, 'save-market-pulse.yml', 'iv-snapshot', {
      date, ivix: compositeReading.ivix, vol_premium: compositeReading.volPremium,
    }).then(res => res.ok, (e: Error) => {
      console.error('[cron/iv-snapshot] could not start save-market-pulse.yml:', e.message)
      return false
    })
    results.COMPOSITE_FILE = saved ? 'save started' : 'save NOT started'
  }

  console.log('[cron/iv-snapshot]', date, results)
  return NextResponse.json({ ok: true, date, results })
}
