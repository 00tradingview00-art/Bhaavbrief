/**
 * scripts/lib/eventReaction.mjs — the price move on an event's reaction day.
 *
 * Kite's continuous candles join one contract to the next with no adjustment.
 * On the first session after an expiry the close is the new contract's and the
 * close before it is the old one's, so the difference is a gap between two
 * contracts, not a move (natural gas "+14.18%" on 28 Oct 2026). Those days are
 * left out. A fall on the expiry day itself is one contract's own move.
 */

/** True when an expiry separates the two closes. */
export function spansExpiry(priorDate, reactionDate, expiries = []) {
  return expiries.some((expiry) => priorDate <= expiry && expiry < reactionDate)
}

/** Drops today's candle: until the close it is only part of a day's move. */
export function completedCandles(candles, todayIST) {
  return candles.filter((c) => c.date < todayIST)
}

/** Absolute % move on the first session on or after the event, or null. */
export function reactionMove(candles, eventDate, expiries = []) {
  const eventStr = eventDate.toISOString().slice(0, 10)
  const idx = candles.findIndex((c) => c.date >= eventStr)
  if (idx <= 0) return null
  const prior = candles[idx - 1]
  const reaction = candles[idx]
  if (!prior.close || !reaction.close) return null
  if (spansExpiry(prior.date, reaction.date, expiries)) return null
  return Math.abs((reaction.close - prior.close) / prior.close) * 100
}

/** Adds each current front contract's expiry to the recorded ones. */
export function recordExpiries(recorded, instruments) {
  return Object.fromEntries(Object.entries(recorded).map(([key, dates]) => {
    const expiry = instruments[key]?.expiry
    return [key, expiry ? [...new Set([...dates, expiry])].sort() : dates]
  }))
}
