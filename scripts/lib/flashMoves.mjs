/**
 * How big a move has to be, and whether the feed may write about it now
 * (used by the intelligence engine). Which facts it may state, and whether two
 * sources agree on them, is in feedFacts.mjs.
 *
 * A move is always measured from the contract's OWN previous close, which Kite
 * sends with every quote. It used to be measured from a price saved by the last
 * run. When Redis hit its limit (22 Dec 2026) that price went stale, or came from
 * a 10 Dec copy in the repo, and the feed published weeks of drift as one day's
 * move: silver "-8.52%" on a day it was -1.68%. A remembered price is also wrong
 * when the contract rolls: nat gas "-16.24%" on 28 Dec compared January's price
 * with December's; the real move was -6.45%.
 *
 * The limits (articles per day, gap between articles, repeats) are read from
 * the published articles, not from Redis, for the same reason.
 */

import { istDate } from './mcxSession.js'

export const MOVE_THRESHOLD_HARD  = 2.0  // % — triggers an alert
export const HAWK_SCAN_THRESHOLD  = 3.0  // % — triggers Hawk-Scan (highest urgency)
export const MAX_ARTICLES_PER_DAY = 4    // hard daily cap — quality over quantity
export const MIN_MINUTES_BETWEEN  = 90   // minimum gap between any two articles
// A second article on the same commodity the same day needs the day's move to
// have changed by at least this much since the first one.
export const REPEAT_MOVE_POINTS   = 2.0

/**
 * Add the engine's own record to an article's front matter, which the limits below read back.
 */
export function stampArticle(mdx, { move, now = new Date() }) {
  const lines = [`engineRunAt: "${now.toISOString()}"`]
  if (move) lines.push(`engineMoveKey: "${move.key}"`, `engineMovePct: ${move.pct.toFixed(2)}`)
  return mdx.replace(/^(---\n[\s\S]*?)\n---(?=\n|$)/, (_, head) => `${head}\n${lines.join('\n')}\n---`)
}

/** Today's (IST) engine articles, oldest first, from raw article files. */
export function todaysArticles(rawFiles, now = new Date()) {
  const today = istDate(now)
  const out = []
  for (const raw of rawFiles) {
    const head = raw.match(/^---\n([\s\S]*?)\n---/)?.[1] ?? ''
    const at = new Date(head.match(/^engineRunAt:\s*"([^"]+)"/m)?.[1] ?? NaN)
    if (Number.isNaN(at.getTime()) || istDate(at) !== today) continue
    const pct = head.match(/^engineMovePct:\s*(-?[\d.]+)/m)?.[1]
    out.push({
      at,
      key: head.match(/^engineMoveKey:\s*"([^"]+)"/m)?.[1] ?? null,
      pct: pct == null ? null : Number(pct),
    })
  }
  return out.sort((a, b) => a.at - b.at)
}

/** Why nothing may be published right now, or null when publishing is allowed. */
export function publishBlock(articles, now = new Date()) {
  if (articles.length >= MAX_ARTICLES_PER_DAY) return `Daily cap reached (${MAX_ARTICLES_PER_DAY} articles)`
  const last = articles.at(-1)
  if (!last) return null
  const mins = (now - last.at) / 60_000
  return mins < MIN_MINUTES_BETWEEN
    ? `Too soon since last article (${mins.toFixed(1)} min ago, min: ${MIN_MINUTES_BETWEEN})`
    : null
}

/**
 * Drop moves already written about today. A day's move stays large for the rest
 * of the session, so without this a -6% day would be published every 90 minutes.
 */
export function newMoves(moves, articles) {
  return moves.filter(m => {
    const last = articles.filter(a => a.key === m.key && a.pct != null).at(-1)
    return !last || Math.abs(m.pct - last.pct) >= REPEAT_MOVE_POINTS
  })
}
