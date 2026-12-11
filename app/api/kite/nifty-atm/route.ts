import { NextRequest, NextResponse } from 'next/server'
import crypto from 'crypto'
import { readNiftyAtm } from '@/lib/niftyAtm'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'
export const maxDuration = 60

// GET /api/kite/nifty-atm[?threshold=30]
// Private feed for the owner's hourly Nifty weekly ATM option alert: spot,
// current weekly expiry, ATM strike, call/put last prices and their last two
// completed 60-minute candles, with `signal` true when either leg's last hour
// closed at least `threshold`% (default 30) above the hour before.
//
// Kite Connect data may not be shown publicly, so this route is not linked
// from the site, needs its own bearer secret (NIFTY_ALERT_SECRET — not
// CRON_SECRET or KITE_DISCOVER_SECRET, same separation-of-secrets rule as
// app/api/kite/discover), and is never cached.

const NO_STORE = { 'Cache-Control': 'private, no-store, max-age=0' }

function authorised(req: NextRequest): boolean {
  const secret = process.env.NIFTY_ALERT_SECRET
  if (!secret) return false
  const given = Buffer.from(req.headers.get('authorization') ?? '')
  const expected = Buffer.from(`Bearer ${secret}`)
  return given.length === expected.length && crypto.timingSafeEqual(given, expected)
}

export async function GET(req: NextRequest) {
  if (!authorised(req)) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401, headers: NO_STORE })
  }

  const apiKey = process.env.KITE_API_KEY
  const accessToken = process.env.KITE_ACCESS_TOKEN
  if (!apiKey || !accessToken) {
    return NextResponse.json({ error: 'Kite credentials not configured' }, { status: 503, headers: NO_STORE })
  }

  const raw = req.nextUrl.searchParams.get('threshold')
  const thresholdPct = raw == null ? 30 : Number(raw)
  if (!Number.isFinite(thresholdPct) || thresholdPct <= 0 || thresholdPct > 1000) {
    return NextResponse.json({ error: 'threshold must be a positive percentage' }, { status: 400, headers: NO_STORE })
  }

  try {
    const reading = await readNiftyAtm({ apiKey, accessToken, thresholdPct })
    return NextResponse.json({ ok: true, ...reading }, { headers: NO_STORE })
  } catch (err) {
    return NextResponse.json({ ok: false, error: String((err as Error).message ?? err) }, { status: 502, headers: NO_STORE })
  }
}
