import history from '@/data/market-pulse-history.json'
import { todayIST, tradingSessionDate } from './tradingCalendar'

// Sole reader of data/market-pulse-history.json, the 5-commodity composite iVIX
// that Market Pulse renders live, one close per trading day. NOT the same series
// as the per-instrument `iv-hist:{instrument}` keys behind the Pro-gated IV Rank
// feature — those are a single-strike ATM IV, a different metric.
//
// save-market-pulse.yml adds a day each night with the values from
// app/api/cron/iv-snapshot. A committed file rather than Redis: it is one public
// number a day, and Redis lost every session from 2026-12-21 at its request
// limit. Entries also carry the composite vol premium, which nothing displays.
//
// The series is not long enough for a regime label or a percentile claim (see
// MarketPulsePanel's own comment on why those stay off a free page).

export interface HistoryPoint { date: string; value: number }

/** Composite iVIX closes, oldest first. */
export function getCompositeHistory(): HistoryPoint[] {
  return history.map(({ date, ivix }) => ({ date, value: ivix }))
}

// The last session before `date` (YYYY-MM-DD), half-holidays included.
function previousSession(date: string): string {
  let noonIST = Date.parse(`${date}T06:30:00Z`)
  for (;;) {
    noonIST -= 86_400_000
    const session = tradingSessionDate(new Date(noonIST))
    if (session) return session
  }
}

// The close of the session just before the one the live panel numbers belong to,
// or null when that day was never saved: an older close would make "Down from
// 41.8%" a ten-day change that reads like yesterday's (28 Dec 2026).
//
// On a weekend/holiday tradingSessionDate() is null and the live chain is
// serving the last trading day's closing values, so that day is the live session.
export function priorSessionReading(
  entries: HistoryPoint[],
  now = new Date(),
): HistoryPoint | null {
  const live = tradingSessionDate(now) ?? previousSession(todayIST(now.getTime()))
  const previous = previousSession(live)
  return entries.find(e => e.date === previous) ?? null
}
