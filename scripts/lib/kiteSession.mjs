/**
 * Kite login-session awareness for scripts/fetch-snapshot.mjs.
 *
 * The Kite access token is replaced by the owner's morning login
 * (scripts/kite-morning-auth.js). From 17 Dec 2026's reading of 203 run logs it
 * stops working between about 03:30 and 04:40 IST and stays dead until that
 * login (08:07-09:30 IST on trading days; all weekend). A run that lands in that
 * gap gets HTTP 403 from Kite, falls back to a cache more than 2 h old, marks all
 * five core MCX instruments stale and used to exit 1 with "Check Yahoo Finance /
 * Kite connectivity" — 17 runs in 27 days, each one emailing "pipeline failed".
 *
 * This module turns that situation into its own outcome. It never relaxes the
 * stale limit and never lets stale prices through: the run still stops. The only
 * thing it changes is WHICH exit code and message the stop carries:
 *
 *   exit 3  Kite refused the token inside the window where that is normal.
 *           Nothing is broken; the workflows stay silent (the 09:45 IST
 *           watchdog "Kite login not done today" check owns the real alert).
 *   exit 1  everything else, with a message that says what actually happened.
 *
 * Pure functions, no I/O: the calendar is injected, so this is testable without
 * the holiday file or the clock.
 */

import { istParts } from './mcxHours.js'

/** Last minute-of-day (IST) at which a previous login's token was still seen working. */
export const KITE_TOKEN_SEEN_VALID_UNTIL_MIN = 3 * 60 + 30
/** The morning login is expected done by the time the 09:30 IST brief cron fires. */
export const KITE_LOGIN_DEADLINE_MIN = 9 * 60 + 30

/** Kite reports an invalid/expired access token as HTTP 403 (401 treated the same). */
export function isKiteAuthStatus(status) {
  return status === 401 || status === 403
}

function previousDate(dateStr) {
  const d = new Date(`${dateStr}T00:00:00Z`)
  d.setUTCDate(d.getUTCDate() - 1)
  return d.toISOString().slice(0, 10)
}

/**
 * Is a Kite auth rejection at `now` the normal state of the day?
 *
 *  - No login is due on a weekend or holiday: expected.
 *  - On a trading day before the login deadline: expected once the previous
 *    token has expired (from 03:30). Earlier than that the previous day's
 *    login should still be valid — unless it was not a trading day, in which
 *    case there was no login and the token has been dead since the weekend.
 *  - On a trading day from 09:30 on: unexpected. The login is overdue, or the
 *    token was invalidated mid-day. A human has to act.
 */
export function isExpectedKiteExpiry(now, isTradingDay) {
  const { date, minutes } = istParts(now)
  if (!isTradingDay(date)) return true
  if (minutes >= KITE_LOGIN_DEADLINE_MIN) return false
  if (minutes >= KITE_TOKEN_SEEN_VALID_UNTIL_MIN) return true
  return !isTradingDay(previousDate(date))
}

/**
 * What to do when the snapshot has been assembled.
 *
 * @param {object}   p
 * @param {number}   p.staleCount        count as kept by fetch-snapshot (a missing instrument counts 2)
 * @param {string[]} p.staleKeys         instrument keys that were stale
 * @param {boolean}  p.kiteAuthRejected  Kite answered 401/403 on any quote call
 * @param {Date}     p.now
 * @param {(dateStr: string) => boolean} p.isTradingDay
 * @param {number}   [p.limit=3]         pipeline blocks when staleCount exceeds this
 * @returns {{ exitCode: 0|1|3, message: string | null }}
 */
export function decideStaleOutcome({ staleCount, staleKeys, kiteAuthRejected, now, isTradingDay, limit = 3 }) {
  if (staleCount <= limit) return { exitCode: 0, message: null }

  const onlyMcxStale = staleKeys.length > 0 && staleKeys.every(k => k.startsWith('MCX_'))

  // A rejected token explains the stale count only if Kite is the sole thing
  // that failed. Any non-MCX instrument being stale means Yahoo (or something
  // else) is also failing, and that must stay a loud failure.
  if (kiteAuthRejected && onlyMcxStale) {
    if (isExpectedKiteExpiry(now, isTradingDay)) {
      return {
        exitCode: 3,
        message:
          `Kite session expired (HTTP 403) — expected before the morning login, not a data outage. ` +
          `${staleCount} MCX instruments are stale because the live Kite quotes are unavailable. ` +
          `Nothing published; the next run after "node scripts/kite-morning-auth.js" will work.`,
      }
    }
    return {
      exitCode: 1,
      message:
        `Kite rejected the access token (HTTP 403) when it should be valid — the morning login is overdue ` +
        `or the token was invalidated. Run "node scripts/kite-morning-auth.js". ` +
        `${staleCount} MCX instruments are stale, blocking the pipeline.`,
    }
  }

  return {
    exitCode: 1,
    message: `${staleCount} instruments stale — blocking pipeline. Check Yahoo Finance / Kite connectivity.`,
  }
}
