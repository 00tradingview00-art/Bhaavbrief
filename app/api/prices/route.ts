import { NextRequest, NextResponse } from 'next/server'
import { getPrices } from '@/lib/prices'
import { loadSnapshot, snapshotToPriceData } from '@/lib/snapshot'
import { checkFixedWindowRateLimit, getClientIp } from '@/lib/rateLimit'

export const runtime  = 'nodejs'
export const dynamic  = 'force-dynamic'
export const revalidate = 0

// Generous enough for many concurrent visitors behind one IP polling every
// 10s (the frontend's own cadence during market hours) — only a real flood
// of distinct requests exceeds this.
const RATE_LIMIT = Number(process.env.PRICES_RATE_LIMIT ?? 750)

// Edge cache window. The client polls every 10s during MCX hours
// (components/LivePricesProvider.tsx), so a visitor sees a quote at most
// ~20s old. Each CDN region then invokes this route at most ~6 times a
// minute however many visitors are polling.
const CDN_CACHE = 'public, s-maxage=10, stale-while-revalidate=5'

// Kite's /quote endpoint allows 1 request a second per API key, shared with
// every other route and job using the same key; a 429 from Kite silently
// drops MCX to last-known prices (mcxStale). Concurrent misses on a warm
// instance share one getPrices() call, and its result is reused for 3s.
const SERVER_REUSE_MS = 3_000
let lastLive: { at: number; data: NonNullable<Awaited<ReturnType<typeof getPrices>>> } | null = null
let liveInFlight: ReturnType<typeof getPrices> | null = null

async function getPricesShared() {
  if (lastLive && Date.now() - lastLive.at < SERVER_REUSE_MS) return lastLive.data
  if (!liveInFlight) {
    liveInFlight = getPrices()
      .then(data => {
        if (data) lastLive = { at: Date.now(), data }
        return data
      })
      .finally(() => { liveInFlight = null })
  }
  return liveInFlight
}

export async function GET(req: NextRequest) {
  const ip = getClientIp(req)
  if (!(await checkFixedWindowRateLimit(`rl:prices:${ip}`, RATE_LIMIT, 60))) {
    return NextResponse.json({ error: 'Too many requests' }, { status: 429 })
  }

  // Live Kite path — full OHLC + volume + OI, all 9 MCX + 4 CDS pairs
  const live = await getPricesShared()
  if (live) {
    return NextResponse.json(live, {
      headers: {
        'Cache-Control':  CDN_CACHE,
        'X-Price-Source': live.source,
        'X-Market-Open':  String(live.marketOpen),
      },
    })
  }

  // Snapshot fallback — when Kite token is expired or API is down
  const snap = await loadSnapshot()
  if (snap) {
    const prices = snapshotToPriceData(snap)
    return NextResponse.json(prices, {
      headers: {
        'Cache-Control':  'public, s-maxage=15, stale-while-revalidate=5',
        'X-Price-Source': 'snapshot-fallback',
        'X-Market-Open':  String(prices.marketOpen),
        'X-Snapshot-Age': String(Math.round((Date.now() - new Date(snap.generatedAt).getTime()) / 60000)) + 'min',
      },
    })
  }

  return NextResponse.json({ error: 'snapshot_unavailable' }, { status: 503 })
}
