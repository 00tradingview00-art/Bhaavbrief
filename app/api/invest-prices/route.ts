import { NextResponse } from 'next/server'
import { yahooChartUrl, parseWorldQuote } from '@/scripts/lib/worldQuotes.mjs'

// Cache route for 60s — removes force-dynamic so individual fetch caches work,
// and avoids firing 26 Yahoo requests on every single page load.
export const revalidate = 60

// ── NSE symbols for Kite ──────────────────────────────────────────────────────
const NSE_SYMBOLS = [
  'GOLDBEES', 'SETFGOLD', 'HDFCGOLD', 'AXISGOLD',
  'SILVERBEES', 'SILVERIETF',
  'HINDALCO', 'VEDL', 'HINDCOPPER', 'HINDZINC',
  'NMDC', 'COALINDIA', 'SAIL', 'JSWSTEEL', 'MOIL',
  'ONGC', 'GAIL',
]

// ── Global ETFs/stocks ───────────────────────────────────────────────────────
// Barrick is 'B'. Its old ticker, 'GOLD', now belongs to Gold.com, Inc.
const GLOBAL_SYMBOLS = [
  'GLD', 'IAU', 'IAUM', 'SLV', 'SIVR', 'GDX', 'GDXJ', 'COPX', 'USO',
  'BNO', 'XME', 'PICK', 'LIT', 'REMX', 'B', 'NEM', 'WPM', 'FCX',
  'BHP', 'RIO', 'VALE', 'GLNCY', 'ALB', 'AA', 'TECK', 'AEM',
]

interface KiteQuoteRaw {
  last_price: number
  net_change:  number
  change:      number
  ohlc: { open: number; high: number; low: number; close: number }
}

async function fetchKiteNSE(): Promise<Record<string, { price: number; open: number; change: number; changePct: number }>> {
  const API_KEY      = process.env.KITE_API_KEY
  const ACCESS_TOKEN = process.env.KITE_ACCESS_TOKEN
  if (!API_KEY || !ACCESS_TOKEN) return {}

  try {
    const qs  = NSE_SYMBOLS.map(s => `i=NSE:${s}`).join('&')
    const res = await fetch(`https://api.kite.trade/quote?${qs}`, {
      headers: { 'X-Kite-Version': '3', Authorization: `token ${API_KEY}:${ACCESS_TOKEN}` },
      signal: AbortSignal.timeout(8000),
      // No next.revalidate — revalidate is controlled at route level
    })
    if (!res.ok) {
      console.warn('[invest-prices] Kite NSE fetch failed:', res.status)
      return {}
    }
    const { data } = await res.json() as { data: Record<string, KiteQuoteRaw> }
    const out: Record<string, { price: number; open: number; change: number; changePct: number }> = {}
    for (const [key, val] of Object.entries(data ?? {})) {
      const sym      = key.replace('NSE:', '')
      const prevClose = val.ohlc?.close ?? 0
      const changePct = prevClose > 0 ? ((val.last_price - prevClose) / prevClose) * 100 : 0
      out[sym] = {
        price:     val.last_price,
        open:      val.ohlc?.open ?? val.last_price,
        change:    val.last_price - prevClose,
        changePct,
      }
    }
    return out
  } catch (e) {
    console.warn('[invest-prices] Kite NSE error:', (e as Error).message)
    return {}
  }
}

async function fetchGlobalOne(symbol: string): Promise<{ price: number; changePct: number } | null> {
  try {
    const res = await fetch(yahooChartUrl(symbol), {
      headers: { 'User-Agent': 'Mozilla/5.0 BhaavBrief/2.0', Accept: 'application/json' },
      signal: AbortSignal.timeout(10000),
      next: { revalidate: 900 },
    })
    if (!res.ok) return null
    const quote = parseWorldQuote((await res.json())?.chart?.result?.[0]?.meta)
    return quote && { price: quote.price, changePct: quote.changePct }
  } catch { return null }
}

export async function GET() {
  const [nse, globalResults] = await Promise.all([
    fetchKiteNSE(),
    Promise.all(GLOBAL_SYMBOLS.map(async (ticker) => [ticker, await fetchGlobalOne(ticker)] as const)),
  ])
  const global = Object.fromEntries(globalResults.filter(([, quote]) => quote !== null))

  console.log(`[invest-prices] NSE: ${Object.keys(nse).length}, Global: ${Object.keys(global).length}`)

  return NextResponse.json(
    { nse, global, fetchedAt: new Date().toISOString() },
    { headers: { 'Cache-Control': 'public, s-maxage=60, stale-while-revalidate=30' } }
  )
}
