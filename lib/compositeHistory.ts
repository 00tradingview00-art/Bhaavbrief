import history from '@/data/market-pulse-history.json'
import { tradingSessionDate } from './tradingCalendar'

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
