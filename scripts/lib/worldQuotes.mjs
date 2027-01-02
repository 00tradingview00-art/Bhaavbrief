/**
 * scripts/lib/worldQuotes.mjs — the one reader of a Yahoo chart quote for
 * COMEX/NYMEX prices, used by the snapshot, the live ticker and the engine.
 *
 * The day's move must come from regularMarketChangePercent, which Yahoo works
 * out for the exact contract month being quoted. `chartPreviousClose` is NOT
 * the previous close: it is the close before the first bar of the requested
 * range, on the rolling series. It was often one session too old, and when
 * the front month changed it compared two different contracts. On 23 Dec 2026
 * that published "Henry Hub -11.8%" while each contract had barely moved.
 */

import { isUsDst } from './mcxHours.js'

export const WORLD_SYMBOLS = {
  COMEX_GOLD: 'GC=F',
  COMEX_SILVER: 'SI=F',
  WTI: 'CL=F',
  BRENT: 'BZ=F',
  HENRY_HUB: 'NG=F',
  COMEX_COPPER: 'HG=F',
  USDINR: 'USDINR=X',
}

export const yahooChartUrl = (symbol) =>
  `https://query2.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(symbol)}?interval=1d&range=2d`

/**
 * @param {object | null | undefined} meta - chart.result[0].meta
 * @returns {{price: number, prevClose: number, changePct: number, contract: string | null} | null}
 *   null when Yahoo gives no price or no move of its own. A missing move is
 *   never reported as 0%: that reads as "flat".
 */
export function parseWorldQuote(meta) {
  const price = meta?.regularMarketPrice
  const changePct = meta?.regularMarketChangePercent
  if (!(price > 0) || !Number.isFinite(changePct) || changePct <= -100) return null
  return {
    price,
    prevClose: price / (1 + changePct / 100),
    changePct,
    contract: meta.shortName ?? null,
  }
}

const HOUR = 3_600_000
const addDays = (date, n) => new Date(Date.parse(`${date}T12:00:00Z`) + n * 24 * HOUR).toISOString().slice(0, 10)
const etToUtcHours = date => (isUsDst(date) ? 4 : 5)

// COMEX and NYMEX shut all day on New Year's Day and Christmas, moved to the
// Monday from a Sunday, and for Christmas to the Friday from a Saturday. On
// other US holidays they open and Yahoo gives a move. Good Friday is not here
// because MCX is shut too, so nothing runs.
function isUsTradingDay(date) {
  const weekday = new Date(`${date}T12:00:00Z`).getUTCDay()
  const day = date.slice(5)
  if (weekday === 0 || weekday === 6 || day === '01-01' || day === '12-25') return false
  if (weekday === 1 && (day === '01-02' || day === '12-26')) return false
  return !(weekday === 5 && day === '12-24')
}

/** When COMEX and NYMEX last shut, or null while they are open. A trading day runs 6 PM to 5 PM New York time. */
export function lastUsClose(now) {
  const et = new Date(now - etToUtcHours(now.toISOString().slice(0, 10)) * HOUR)
  const date = et.toISOString().slice(0, 10)
  const hour = et.getUTCHours()
  if (hour !== 17 && isUsTradingDay(hour >= 18 ? addDays(date, 1) : date)) return null
  let day = hour >= 17 ? date : addDays(date, -1)
  while (!isUsTradingDay(day)) day = addDays(day, -1)
  return new Date(Date.parse(`${day}T17:00:00Z`) + etToUtcHours(day) * HOUR)
}

const MAX_ROUNDING_PCT = 0.05 // saved closes have 2 decimals: too coarse for gas and copper

/**
 * A world price while its market is shut. Yahoo then gives the last price but
 * leaves the day's move out, which on 1 January 2027 made all six prices look
 * missing and stopped the morning brief. The move comes from the previous
 * close we saved for the same contract during that same US trading day.
 * `chartPreviousClose` adds decimals only where it agrees with the saved one:
 * that morning it was wrong for silver, Brent and copper.
 * @param {object | null | undefined} meta  chart.result[0].meta
 * @param {object | null | undefined} saved  this price in the last saved snapshot
 * @param {string | null | undefined} savedAt  that snapshot's generatedAt
 * @param {Date} now
 * @returns {object | null} null when any part can't be confirmed
 */
export function worldQuoteWhenShut(meta, saved, savedAt, now) {
  const close = lastUsClose(now)
  const price = meta?.regularMarketPrice
  if (!close || !(price > 0) || !(Math.abs(close - meta.regularMarketTime * 1000) <= 2 * HOUR)) return null
  if (!saved || saved.stale || !(saved.prevClose > 0) || !saved.contract || saved.contract !== meta.shortName) return null
  const at = Date.parse(savedAt)
  if (!(at > close - 20 * HOUR && at <= now)) return null

  const exact = Math.abs(meta.chartPreviousClose - saved.prevClose) <= 0.0051
  const prevClose = exact ? meta.chartPreviousClose : saved.prevClose
  const confirmed = !saved.moveUnconfirmed && (exact || (0.005 / prevClose) * 100 <= MAX_ROUNDING_PCT)
  return {
    price, prevClose,
    changePct: (price / prevClose - 1) * 100,
    contract: saved.contract,
    marketShut: true,
    ...(confirmed ? {} : { moveUnconfirmed: true }),
  }
}

/**
 * Marks a price from before the MCX session being reported, on a day the US is
 * shut. Yahoo leaves the move out for only part of such a day: at 3:16 AM on
 * 2 January 2027 it sent one, and the evening brief gave 31 December's moves
 * as 1 January's. So this goes by the US calendar, not by what Yahoo sends.
 * The usual daily close and the weekend come after the session, and are not marked.
 * @param {object | null} quote  from parseWorldQuote
 * @param {object | null | undefined} meta  chart.result[0].meta
 * @param {string | null} session  the MCX session, YYYY-MM-DD
 * @param {Date} now
 */
export function markIfShut(quote, meta, session, now) {
  const close = quote && session ? lastUsClose(now) : null
  if (!close || close >= Date.parse(`${session}T09:00:00+05:30`)) return quote
  if (meta.regularMarketTime * 1000 > close.getTime() + 2 * HOUR) return quote // it did trade
  return { ...quote, marketShut: true }
}

// Each world price and the MCX contract that follows it. Brent is left out:
// MCX crude follows WTI, and the Brent-WTI spread moves on its own.
const MCX_COUNTERPART = {
  COMEX_GOLD: 'MCX_GOLD',
  COMEX_SILVER: 'MCX_SILVER',
  WTI: 'MCX_CRUDE',
  HENRY_HUB: 'MCX_NATGAS',
  COMEX_COPPER: 'MCX_COPPER',
}

// Measured on every snapshot from June to December 2026 with corrected world
// moves: gold and copper never came this far apart from MCX, silver and WTI
// did on 2 days each. The false gas moves were 9 to 19 points apart.
export const MAX_MOVE_GAP_PTS = 5

/**
 * World moves that MCX, a separate source (Kite), does not support. Only
 * meaningful while MCX is trading: when it is shut, the world moves alone.
 * @param {Record<string, {changePct?: number, stale?: boolean}>} instruments
 * @returns {{key: string, mcxKey: string, worldPct: number, mcxPct: number}[]}
 */
export function unconfirmedWorldMoves(instruments) {
  const out = []
  for (const [key, mcxKey] of Object.entries(MCX_COUNTERPART)) {
    const world = instruments?.[key]
    const mcx = instruments?.[mcxKey]
    if (!world || !mcx || world.stale || mcx.stale) continue
    if (world.marketShut) continue // its move is from an earlier day than MCX's
    if (!Number.isFinite(world.changePct) || !Number.isFinite(mcx.changePct)) continue
    if (Math.abs(world.changePct - mcx.changePct) > MAX_MOVE_GAP_PTS) {
      out.push({ key, mcxKey, worldPct: world.changePct, mcxPct: mcx.changePct })
    }
  }
  return out
}

/** Instruments as given to a writer: an unconfirmed move is left out, not shown as 0. */
export function withoutUnconfirmedMoves(instruments) {
  return Object.fromEntries(Object.entries(instruments).map(([key, inst]) => {
    if (!inst?.moveUnconfirmed) return [key, inst]
    const { prevClose, changePct, ...rest } = inst
    return [key, rest]
  }))
}

const MOVE_NAMES = {
  COMEX_GOLD: 'COMEX Gold', COMEX_SILVER: 'COMEX Silver', WTI: 'WTI', HENRY_HUB: 'Henry Hub', COMEX_COPPER: 'COMEX Copper',
}

/** Publish-gate check: a brief may not print a move the snapshot marked unconfirmed. */
export function checkUnconfirmedMoves(brief, instruments) {
  const text = brief.replace(/[*_]/g, '')
  const issues = []
  for (const [key, name] of Object.entries(MOVE_NAMES)) {
    const inst = instruments?.[key]
    if (!inst?.moveUnconfirmed) continue
    const printed = [...text.matchAll(/(\d+(?:\.\d+)?)\s?%/g)].some((m) => Math.abs(Number(m[1]) - Math.abs(inst.changePct)) < 0.051)
    if (printed) issues.push(`UNCONFIRMED-MOVE: brief prints ${name}'s ${inst.changePct.toFixed(2)}% move, which MCX does not support. One of the two feeds is wrong.`)
  }
  return issues
}
