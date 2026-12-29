/**
 * How far each MCX contract has moved today, and whether the feed may write
 * about it (used by the intelligence engine).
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

export const MOVE_THRESHOLD       = 1.0  // % — detection threshold (not trigger)
export const MOVE_THRESHOLD_HARD  = 2.0  // % — triggers article (live Kite only)
export const HAWK_SCAN_THRESHOLD  = 3.0  // % — triggers Hawk-Scan (highest urgency)
export const MAX_ARTICLES_PER_DAY = 4    // hard daily cap — quality over quantity
export const MIN_MINUTES_BETWEEN  = 90   // minimum gap between any two articles
// A second article on the same commodity the same day needs the day's move to
// have changed by at least this much since the first one.
export const REPEAT_MOVE_POINTS   = 2.0

const INSTRUMENTS = [
  { key: 'gold',   price: 'mcxGold',   label: 'MCX Gold',    unit: '₹', per: '/10g'   },
  { key: 'silver', price: 'mcxSilver', label: 'MCX Silver',  unit: '₹', per: '/kg'    },
  { key: 'crude',  price: 'mcxCrude',  label: 'MCX Crude',   unit: '₹', per: '/bbl'   },
  { key: 'copper', price: 'mcxCopper', label: 'MCX Copper',  unit: '₹', per: '/kg'    },
  { key: 'natgas', price: 'mcxNatGas', label: 'MCX Nat Gas', unit: '₹', per: '/mmBtu' },
]

/**
 * Today's % move of one Kite quote from its own previous close, or null when
 * the quote can't support one: no previous close, or no trade yet today (before
 * the first trade, Kite still shows yesterday's price, so the % is yesterday's).
 */
export function dayChangePct(quote, now = new Date()) {
  const last = quote?.last_price
  const prev = quote?.ohlc?.close
  if (!(last > 0) || !(prev > 0)) return null
  // "2026-12-28 17:23:04", in IST
  const tradedOn = String(quote.last_trade_time ?? '').slice(0, 10)
  if (tradedOn !== istDate(now)) return null
  return ((last - prev) / prev) * 100
}

/** Moves of at least MOVE_THRESHOLD, biggest first. No % means no move. */
export function detectMoves(prices) {
  const moves = []
  for (const { key, price, label, unit, per } of INSTRUMENTS) {
    const curr = prices[price]
    const pct  = prices.mcxDayPct?.[key]
    if (!(curr > 0) || !Number.isFinite(pct)) continue
    const absPct = Math.abs(pct)
    if (absPct < MOVE_THRESHOLD) continue
    moves.push({
      key, label, price: curr, pct, absPct, unit, per,
      isHard: absPct >= MOVE_THRESHOLD_HARD,
      direction: pct > 0 ? 'surged' : 'fell',
      directionShort: pct > 0 ? '▲' : '▼',
    })
  }
  return moves.sort((a, b) => b.absPct - a.absPct)
}

/**
 * Add the engine's own record to an article's front matter. The model writes
 * the `date` field and sometimes puts IST time in it marked as UTC, so it can't
 * be used to work out when an article really went out.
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
