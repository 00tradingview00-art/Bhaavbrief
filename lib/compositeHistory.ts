import { unstable_cache } from 'next/cache'
import { redisCommand } from './redis'
import { tradingSessionDate } from './tradingCalendar'

// Sole reader of the composite history hashes written by
// app/api/cron/iv-snapshot/route.ts: `iv-hist:COMPOSITE` and
// `volpremium-hist:COMPOSITE`, the 5-commodity composites of the full-chain
// ivix/volPremium that Market Pulse renders live. NOT the same series as the
// per-instrument `iv-hist:{instrument}` keys behind the Pro-gated IV Rank
// feature — those are a single-strike ATM IV, a different metric.
//
// The store is nowhere near long enough for a regime label or a percentile
// claim (see MarketPulsePanel's own comment on why those stay off a free
// page), but a day-over-day read needs exactly ONE prior session, which has
// existed since 2026-09-26. Hence `priorSessionReading` below: the previous
// session's close, and nothing derived from the distribution.

export interface HistoryPoint { date: string; value: number }

function parseHistHash(raw: string[] | null): HistoryPoint[] {
  const points: HistoryPoint[] = []
  if (!raw) return points
  for (let i = 0; i < raw.length; i += 2) {
    const value = parseFloat(raw[i + 1])
    if (!isNaN(value)) points.push({ date: raw[i], value })
  }
  points.sort((a, b) => a.date.localeCompare(b.date))
  return points
}

// Kept for an hour in Next's shared data cache: the cron adds one value a day,
// and the homepage re-renders every minute. A failed read throws inside the
// cached function, so an outage is never cached as "no history" and the last
// good copy keeps being served while Redis is refusing requests.
const readIvixHistory = unstable_cache(
  async (): Promise<HistoryPoint[]> => parseHistHash(await redisCommand('hgetall', 'iv-hist:COMPOSITE') as string[] | null),
  ['composite-ivix-history'],
  { revalidate: 3600 },
)

// Composite iVIX closes, oldest first. Never throws: with Redis unreachable and
// nothing cached, the panel renders as it does before any history exists.
// `volpremium-hist:COMPOSITE` is still written daily (it is the only record of
// that series) but nothing displays it, so it isn't read here.
export async function getCompositeHistory(): Promise<HistoryPoint[]> {
  try {
    return await readIvixHistory()
  } catch (e) {
    console.error('[compositeHistory] iv-hist:COMPOSITE read failed:', (e as Error).message)
    return []
  }
}

// The newest stored session STRICTLY BEFORE the session the live panel
// numbers belong to — never the live session's own close, which would read
// as a ~0 change against itself.
//
// On a weekend/holiday tradingSessionDate() is null and the live chain is
// serving the last trading day's closing values, so the newest stored entry
// IS the live session: fall back to it as the cutoff and compare against the
// day before, rather than against itself.
export function priorSessionReading(
  entries: HistoryPoint[],
  now = new Date(),
): HistoryPoint | null {
  if (entries.length === 0) return null
  const cutoff = tradingSessionDate(now) ?? entries[entries.length - 1].date
  const prior = entries.filter(e => e.date < cutoff)
  return prior.length ? prior[prior.length - 1] : null
}
