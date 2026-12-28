import { unstable_cache } from 'next/cache'
import { redisCommand } from '@/lib/redis'

export interface OIHistoryPoint {
  date: string
  ceOI: number
  peOI: number
}

export interface OISnapshotRow {
  strike: number
  ceOI: number
  peOI: number
}

interface ChainRowForSnapshot {
  strike: number
  isATM?: boolean
  CE: { oi: number }
  PE: { oi: number }
}

// The cron (app/api/cron/oi-snapshot/route.ts) can only afford to persist a
// handful of strikes per instrument per day (Upstash free-tier budget), so it
// keeps the top-10 by combined OI. But getOIHistory() below always looks up
// the ATM strike, which is purely price-driven (lib/options.ts) and has no
// relation to OI ranking — nothing guaranteed ATM was ever among that day's
// top-10, so the strike the UI actually queries could permanently never
// accumulate history. Always including today's ATM strike (in addition to
// the top-10) fixes that without giving up the top-10 list. Fixed 2026-09-03.
export function buildOiSnapshotRows(chain: ChainRowForSnapshot[]): OISnapshotRow[] {
  const top = chain
    .map(r => ({ strike: r.strike, ceOI: r.CE.oi, peOI: r.PE.oi, total: r.CE.oi + r.PE.oi }))
    .sort((a, b) => b.total - a.total)
    .slice(0, 10)
    .map(({ strike, ceOI, peOI }) => ({ strike, ceOI, peOI }))

  const atm = chain.find(r => r.isATM)
  if (atm && !top.some(r => r.strike === atm.strike)) {
    top.push({ strike: atm.strike, ceOI: atm.CE.oi, peOI: atm.PE.oi })
  }
  return top
}

// IST-anchored, matching todayIST() (lib/redis.ts -> lib/tradingCalendar.ts
// -> scripts/lib/holidays.js) rather than a plain UTC Date walk, so this
// window can't silently drift out of sync with the IST calendar dates the
// cron writes under if its schedule ever moves closer to the UTC/IST
// boundary (currently 18:10 UTC / 23:40 IST, comfortably clear of it).
export function istDateWindow(days: number): string[] {
  const IST_OFFSET_MS = 5.5 * 60 * 60 * 1000
  const nowIST = Date.now() + IST_OFFSET_MS
  return Array.from({ length: days }, (_, i) => new Date(nowIST - i * 86400000).toISOString().slice(0, 10))
}

export const SNAPSHOT_WINDOW_DAYS = 90

// One MGET for the whole window (one Redis command, where a GET per day cost
// 90), kept for an hour in Next's shared data cache. New data arrives once a
// day (the oi-snapshot cron, after the close), so an hour is recent enough.
// `newestDate` is part of the cache key, so the window rolls over at IST
// midnight. A failed read throws inside the cached function, so a Redis outage
// is never cached as "no history".
const readSnapshotWindow = unstable_cache(
  async (instrument: string, newestDate: string): Promise<(string | null)[]> => {
    const keys = datesBackFrom(newestDate, SNAPSHOT_WINDOW_DAYS).map(d => `oi-snap:${instrument}:${d}`)
    return await redisCommand('MGET', ...keys) as (string | null)[]
  },
  ['oi-snap-window'],
  { revalidate: 3600 },
)

function datesBackFrom(newestDate: string, days: number): string[] {
  const newest = Date.parse(`${newestDate}T00:00:00Z`)
  return Array.from({ length: days }, (_, i) => new Date(newest - i * 86400000).toISOString().slice(0, 10))
}

/**
 * Raw oi-snap JSON for the last 90 IST dates, newest first (null = no snapshot
 * that day). The single reader of that window, shared by the OI Buildup chart
 * and the PCR trend (lib/pcrAnalysis.ts). Empty, never a throw, if Redis is down.
 */
export async function getSnapshotWindow(instrument: string): Promise<{ date: string; raw: string | null }[]> {
  const newestDate = istDateWindow(1)[0]
  try {
    const raws = await readSnapshotWindow(instrument, newestDate)
    return datesBackFrom(newestDate, SNAPSHOT_WINDOW_DAYS).map((date, i) => ({ date, raw: raws[i] ?? null }))
  } catch (err) {
    console.error('[oi-snap] failed to read history for', instrument, err)
    return []
  }
}

// Shared by app/api/options/oi-history/route.ts and any server component that
// wants to seed OIBuildupChart's initial render (e.g. app/tools/mcx-iv-rank,
// app/tools/mcx-open-interest) — mirrors lib/options.ts's getOptionsChain()
// being reused by both the API route and app/options/page.tsx. Returns full,
// untruncated history; free/Pro slicing is a presentation concern the caller
// decides, not this function's job.
export async function getOIHistory(instrument: string, strike: number): Promise<OIHistoryPoint[]> {
  const history: OIHistoryPoint[] = []
  for (const { date, raw } of await getSnapshotWindow(instrument)) {
    if (!raw) continue
    try {
      const { chain } = JSON.parse(raw) as { expiry: string; chain: { strike: number; ceOI: number; peOI: number }[] }
      const row = chain.find(r => r.strike === strike)
      if (row) history.push({ date, ceOI: row.ceOI, peOI: row.peOI })
    } catch {
      // skip malformed entries
    }
  }

  history.sort((a, b) => a.date.localeCompare(b.date))
  return history
}
