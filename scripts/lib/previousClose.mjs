/**
 * scripts/lib/previousClose.mjs — the previous session's close, for a run that
 * reports on a day that has already ended.
 *
 * Kite's quote calls it `ohlc.close`. During the night Kite replaces it with
 * the close of the day just ended, one contract at a time and at no fixed
 * hour. A brief written at 2:59 AM on 1 January 2027 said crude rose 0.24%
 * when it rose 5.08%: the day had been compared with itself. Two quotes taken
 * a minute apart agree with each other and are both wrong, so the close has to
 * come from a dated source: Kite's daily history for the same contract.
 */

import { istDate } from './mcxSession.js'

const MAX_GAP_PCT = 3 // between the day's own candle and the quote's last price

/** True once midnight (IST) has passed on the session being reported. */
export function quoteCloseMayBeReplaced(session, now = new Date()) {
  return !!session && istDate(now) !== session
}

/**
 * @param {Array[] | null} candles  Kite daily candles, oldest first: [time, open, high, low, close, ...]
 * @param {string} session  the day being reported, YYYY-MM-DD
 * @param {number} price    the quote's last price
 * @returns {number | null} the close before `session`. null when the history
 *   does not hold that day, or its price does not fit the quote: without it
 *   nothing shows that the row before is the right one.
 */
export function closeBefore(candles, session, price) {
  const i = candles?.findIndex(c => String(c[0]).slice(0, 10) === session) ?? -1
  if (i < 1) return null
  if (!(Math.abs(candles[i][4] / price - 1) * 100 <= MAX_GAP_PCT)) return null
  const close = candles[i - 1][4]
  return close > 0 ? close : null
}
