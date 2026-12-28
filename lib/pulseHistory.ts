import { unstable_cache } from 'next/cache'
import { KiteClient, getFullMCXInstrumentsCached } from './kite'
import { optionSeriesFuture, pickDefaultExpiry } from './options'
import { computeRollingAAV } from './vix'
import { CORE_INSTRUMENTS } from './terminalData'
import { getCompositeHistory, priorSessionReading, type HistoryPoint } from './compositeHistory'
import { getDailyCloses } from './history'
import { isTradingDay, todayIST, tradingSessionDate } from './tradingCalendar'

// History behind the three Market Pulse tiles. Composites only: each
// commodity's own volatility history is a Pro feature (/api/options/aav-history
// and iv-history), so per-commodity series must not leave this module.

const MAX_POINTS = 60

/** `gapBefore`: a trading day is missing before this point, so don't join them. */
export interface PulsePoint extends HistoryPoint { gapBefore?: true }

export interface PulseHistory {
  ivix:      PulsePoint[]
  delivered: PulsePoint[]
  usdinr:    PulsePoint[]
  priorIvix: HistoryPoint | null
}

const nextDay = (date: string) => new Date(Date.parse(`${date}T00:00:00Z`) + 86_400_000).toISOString().slice(0, 10)

export function markGaps(points: HistoryPoint[]): PulsePoint[] {
  return points.map((point, i) => {
    if (i === 0) return point
    for (let d = nextDay(points[i - 1].date); d < point.date; d = nextDay(d)) {
      if (isTradingDay(d)) return { ...point, gapBefore: true }
    }
    return point
  })
}

/** Average of the series on each date that every one of them has. */
export function averageByDate(series: HistoryPoint[][]): HistoryPoint[] {
  const totals = new Map<string, { sum: number; n: number }>()
  for (const { date, value } of series.flat()) {
    const t = totals.get(date) ?? { sum: 0, n: 0 }
    totals.set(date, { sum: t.sum + value, n: t.n + 1 })
  }
  return [...totals]
    .filter(([, t]) => t.n === series.length)
    .map(([date, t]) => ({ date, value: t.sum / t.n }))
    .sort((a, b) => a.date.localeCompare(b.date))
}

// The same 20-day figure as the tile, for every past day: same futures contract,
// same daily candles, same formula (lib/options.ts). A failure for any commodity
// fails the whole read, so an average over fewer commodities is never cached.
const readDeliveredHistory = unstable_cache(
  async (): Promise<HistoryPoint[]> => {
    if (!process.env.KITE_API_KEY || !process.env.KITE_ACCESS_TOKEN) throw new Error('Kite credentials not configured')
    const kc = new KiteClient(process.env.KITE_API_KEY, process.env.KITE_ACCESS_TOKEN)
    const instruments = await getFullMCXInstrumentsCached()
    const day = (daysAgo: number) => new Date(Date.now() - daysAgo * 86_400_000).toISOString().slice(0, 10)

    const series: HistoryPoint[][] = []
    // One at a time: Kite limits historical requests to a few per second.
    for (const instrument of CORE_INSTRUMENTS) {
      const expiries = [...new Set(instruments
        .filter(i => i.name.toUpperCase() === instrument && (i.instrument_type === 'CE' || i.instrument_type === 'PE'))
        .map(i => i.expiry))].sort()
      const future = expiries.length ? optionSeriesFuture(instruments, instrument, pickDefaultExpiry(expiries, todayIST())) : undefined
      if (!future) throw new Error(`No future found for ${instrument}`)
      const candles = await kc.getHistorical(future.instrument_token, 'day', day(130), day(1))
      series.push(computeRollingAAV(candles, 20).map(p => ({ date: p.date, value: p.aav })))
    }
    return averageByDate(series)
  },
  ['composite-delivered-history'],
  { revalidate: 3600 },
)

export async function getPulseHistory(now = new Date()): Promise<PulseHistory> {
  const [ivix, delivered] = await Promise.all([
    getCompositeHistory(),
    readDeliveredHistory().catch((e: Error) => {
      console.error('[pulseHistory] delivered volatility history failed:', e.message)
      return [] as HistoryPoint[]
    }),
  ])
  // Today's price file is a mid-session reading, not a close.
  const session = tradingSessionDate(now)
  const usdinr = getDailyCloses('usdinr', MAX_POINTS + 1).filter(c => c.date !== session)
  const recent = (points: HistoryPoint[]) => markGaps(points.slice(-MAX_POINTS))
  return { ivix: recent(ivix), delivered: recent(delivered), usdinr: recent(usdinr), priorIvix: priorSessionReading(ivix, now) }
}
