/**
 * lib/snapshot.ts — reader for data/market-snapshot.json
 *
 * Only scripts/fetch-snapshot.mjs may WRITE the file.
 *
 * C-01 honesty note (Part 6 audit, 2026-07-18): this is NOT actually the
 * only place UI code reads price data, despite what an earlier version of
 * this comment claimed. lib/prices.ts is a second, independent live-fetch
 * module (Kite + Twelve Data + Alpha Vantage + Stooq + Frankfurter) still
 * directly imported by app/page.tsx, app/api/prices/route.ts,
 * components/TickerStrip.tsx, and components/markets/MarketsClient.tsx —
 * it's the actual live-serving path for the ticker, with this module
 * (server-side snapshot, cron-refreshed) used for SSR's `initialPrices`
 * and as /api/prices's fallback when the live Kite call fails. Both derive
 * from the same underlying feeds but compute independently, so they CAN
 * disagree in principle (M-06's cross-page consistency check exists partly
 * to catch that in production). Consolidating them into one module is a
 * real architectural improvement but a large, risky change to the app's
 * core live-serving path — deliberately deferred rather than attempted as
 * a side effect of a data-architecture audit. Brief generators, the
 * publish gate, and the email template DO exclusively read this module.
 */

import fs from 'fs'
import path from 'path'
import type { PriceData } from './prices'
import { isMcxOpen, getSessionNote } from './tradingCalendar'
import { redisCommand } from './redis'

const REDIS_SNAPSHOT_KEY = 'market-snapshot:latest'

export interface SnapshotInstrument {
  price:     number
  prevClose: number
  changePct: number
  unit:      string
  stale?:    boolean
  // Set only on a periodic (non-live) report, e.g. INDIAN_BASKET_CRUDE —
  // the date the figure is *for* (PPAC's own reporting lag), not this
  // snapshot's generatedAt. Absent on every live-quote instrument.
  asOfDate?: string
  contract?: string          // world prices: exact contract month
  moveUnconfirmed?: boolean  // MCX does not support this world move
  marketShut?: boolean       // US futures are shut: last price, and the move of the day it is from
}

export interface Snapshot {
  generatedAt:    string
  generatedAtIST: string
  source:         string
  instruments: {
    MCX_GOLD:    SnapshotInstrument
    MCX_SILVER:  SnapshotInstrument
    MCX_CRUDE:   SnapshotInstrument
    MCX_COPPER:  SnapshotInstrument
    MCX_NATGAS:  SnapshotInstrument
    USDINR:      SnapshotInstrument
    COMEX_GOLD:  SnapshotInstrument
    COMEX_SILVER:SnapshotInstrument
    WTI:         SnapshotInstrument
    BRENT:       SnapshotInstrument
    HENRY_HUB:   SnapshotInstrument
    COMEX_COPPER:SnapshotInstrument
    [key: string]: SnapshotInstrument
  }
  derived: {
    importParityGoldINR:    number
    mcxComexGoldSpreadPct:  number
    importParitySilverINR?: number
    mcxComexSilverSpreadPct?: number
    goldSilverRatio:        number
  }
}

async function readRedisSnapshot(): Promise<Snapshot | null> {
  try {
    const cached = await redisCommand('GET', REDIS_SNAPSHOT_KEY)
    return typeof cached === 'string' ? JSON.parse(cached) as Snapshot : null
  } catch { return null }
}

function readFileSnapshot(): Snapshot | null {
  try {
    const file = path.join(process.cwd(), 'data/market-snapshot.json')
    if (!fs.existsSync(file)) return null
    return JSON.parse(fs.readFileSync(file, 'utf8')) as Snapshot
  } catch { return null }
}

// Returns whichever copy is newer. scripts/fetch-snapshot.mjs writes both on
// every successful run. Redis is normally ahead, because the file only updates
// with a deploy. But when Redis refuses writes and still answers reads, its copy
// stops moving: from 2026-12-21 pages showed a week-old snapshot this way while
// the file was current. Never throws; null when neither copy is readable.
export async function loadSnapshot(): Promise<Snapshot | null> {
  const fromRedis = await readRedisSnapshot()
  const fromFile  = readFileSnapshot()
  if (!fromRedis || !fromFile) return fromRedis ?? fromFile
  return Date.parse(fromFile.generatedAt) > Date.parse(fromRedis.generatedAt) ? fromFile : fromRedis
}

export function snapshotAgeMinutes(snap: Snapshot): number {
  return (Date.now() - new Date(snap.generatedAt).getTime()) / 60000
}

// Delegates to the single DST-aware, holiday-aware market clock
// (scripts/lib/mcxSession.js) — this used to hard-code a 23:30 close.
export function isMCXOpenNow(): boolean {
  return isMcxOpen()
}

// Maps snapshot to the PriceData shape that existing components expect.
// changePct is read from snapshot as-is — never recomputed here.
export function snapshotToPriceData(snap: Snapshot): PriceData {
  const i = snap.instruments
  const ageMin      = snapshotAgeMinutes(snap)
  const marketOpen  = isMCXOpenNow()
  const holidayNote = getSessionNote()
  // delayed = >2h during market hours (amber badge); grey = >12h (stop showing)
  const snapshotStale = marketOpen ? ageMin > 120 : ageMin > 720

  function mcxRow(key: string) {
    const d = i[key] ?? { price: 0, prevClose: 0, changePct: 0, stale: true }
    return {
      mcx:          d.price,
      mcxChangePct: d.changePct,
      mcxChange:    d.price > 0 && d.prevClose > 0 ? d.price - d.prevClose : 0,
      mcxOpen:      0,
      mcxHigh:      0,
      mcxLow:       0,
      mcxPrevClose: d.prevClose,
      mcxVolume:    0,
      mcxOI:        0,
      mcxSymbol:    '',
      mcxExpiry:    '',
      // scripts/fetch-snapshot.mjs never writes 0/null on a failed live fetch — it
      // carries forward the last good value and marks it stale instead (see that
      // script's header comment). Propagate that flag rather than dropping it, so
      // a carried-forward price doesn't get narrated with the same confidence as
      // a fresh one. A genuinely missing instrument key (shouldn't happen given
      // Snapshot's required fields, but defensive) is treated as stale too.
      mcxStale:     d.stale ?? false,
    }
  }

  // While the US market is shut its move is from an earlier session than MCX's,
  // so the live feed (readWorldQuote in lib/prices.ts) leaves it out; so does this.
  const worldMove = (key: string) =>
    i[key] && !i[key].marketShut && !i[key].moveUnconfirmed ? i[key].changePct : null

  return {
    source:          (snap.source?.includes('kite') ? 'kite+twelvedata' : 'stooq') as PriceData['source'],
    updatedAt:       snap.generatedAt,
    generatedAtIST:  snap.generatedAtIST,
    snapshotStale,
    marketOpen,
    holidayNote,

    usdinr:          i.USDINR?.price          ?? 0,
    usdinrChangePct: i.USDINR?.changePct       ?? 0,

    comexGold:       i.COMEX_GOLD?.price       ?? 0,
    comexSilver:     i.COMEX_SILVER?.price     ?? 0,
    wti:             i.WTI?.price              ?? 0,
    brent:           i.BRENT?.price            ?? 0,
    comexCopper:     i.COMEX_COPPER?.price     ?? 0,
    henryHub:        i.HENRY_HUB?.price        ?? 0,
    goldComexPct:    worldMove('COMEX_GOLD'),
    silverComexPct:  worldMove('COMEX_SILVER'),
    crudePct:        worldMove('WTI'),
    brentPct:        worldMove('BRENT'),
    copperComexPct:  worldMove('COMEX_COPPER'),
    gasPct:          worldMove('HENRY_HUB'),

    gold: {
      ...mcxRow('MCX_GOLD'),
      comex:          i.COMEX_GOLD?.price     ?? 0,
      comexChangePct: worldMove('COMEX_GOLD'),
    },
    silver: {
      ...mcxRow('MCX_SILVER'),
      comex:          i.COMEX_SILVER?.price     ?? 0,
      comexChangePct: worldMove('COMEX_SILVER'),
    },
    crude: {
      ...mcxRow('MCX_CRUDE'),
      wti:            i.WTI?.price       ?? 0,
      wtiChangePct:   worldMove('WTI'),
      brent:          i.BRENT?.price     ?? 0,
      brentChangePct: worldMove('BRENT'),
    },
    copper:    mcxRow('MCX_COPPER'),
    natgas:    mcxRow('MCX_NATGAS'),
    ...(i.MCX_ZINC      ? { zinc:      mcxRow('MCX_ZINC')      } : {}),
    ...(i.MCX_LEAD      ? { lead:      mcxRow('MCX_LEAD')      } : {}),
    ...(i.MCX_ALUMINIUM ? { aluminium: mcxRow('MCX_ALUMINIUM') } : {}),
    ...(i.MCX_NICKEL    ? { nickel:    mcxRow('MCX_NICKEL')    } : {}),
    ...(i.MCX_ELECTRICITY ? { electricity: mcxRow('MCX_ELECTRICITY') } : {}),

    currencies: {
      usdinr: { ltp: i.USDINR?.price ?? 0,  changePct: i.USDINR?.changePct  ?? 0, change: 0, open: 0, high: 0, low: 0, prevClose: i.USDINR?.prevClose  ?? 0, volume: 0, symbol: '', expiry: '' },
      eurinr: { ltp: i.EURINR?.price ?? 0,  changePct: i.EURINR?.changePct  ?? 0, change: 0, open: 0, high: 0, low: 0, prevClose: i.EURINR?.prevClose  ?? 0, volume: 0, symbol: '', expiry: '' },
      gbpinr: { ltp: i.GBPINR?.price ?? 0,  changePct: i.GBPINR?.changePct  ?? 0, change: 0, open: 0, high: 0, low: 0, prevClose: i.GBPINR?.prevClose  ?? 0, volume: 0, symbol: '', expiry: '' },
      jpyinr: { ltp: i.JPYINR?.price ?? 0,  changePct: i.JPYINR?.changePct  ?? 0, change: 0, open: 0, high: 0, low: 0, prevClose: i.JPYINR?.prevClose  ?? 0, volume: 0, symbol: '', expiry: '' },
    },
  }
}
