/**
 * scripts/lib/feedFacts.mjs — the facts a price alert may state, and whether
 * two separate sources agree on them.
 *
 * Everything comes from data/market-snapshot.json (the owner of prices). MCX
 * prices there are from Kite and world prices from Yahoo, so each can be used
 * to check the other: an MCX move has to match the world move once the rupee
 * is added. A wrong previous close, a stale price, or a contract change on
 * either side breaks the match, and the alert is blocked instead of published.
 *
 * Between June and December 2026 the feed had no such check and published
 * weeks of drift as one day's move, and false world moves with it.
 */

import { applyComputedDates, RULES } from './eventRules.mjs'
import { istDate, tradingSessionDate } from './mcxSession.js'
import { MOVE_THRESHOLD_HARD, HAWK_SCAN_THRESHOLD } from './flashMoves.mjs'

// `decimals` is how MCX quotes the price. `lot` reads the size from data/commodity-constants.json: [price units in one lot, how to say it]
export const FEED_COMMODITIES = [
  { key: 'gold',   mcxKey: 'MCX_GOLD',   name: 'MCX Gold',        per: '10g',   perWord: '10 grams', worldKey: 'COMEX_GOLD',   worldName: 'COMEX gold',   worldPer: 'oz',    page: 'gold', decimals: 0,        lot: c => [c.gold.mcxContractSizeGrams / 10, `${c.gold.mcxContractSizeGrams / 1000} kg`] },
  { key: 'silver', mcxKey: 'MCX_SILVER', name: 'MCX Silver',      per: 'kg',    perWord: 'kg',       worldKey: 'COMEX_SILVER', worldName: 'COMEX silver', worldPer: 'oz',    page: 'silver', decimals: 0,      lot: c => [c.silver.mcxLotSizeKg, `${c.silver.mcxLotSizeKg} kg`] },
  { key: 'crude',  mcxKey: 'MCX_CRUDE',  name: 'MCX Crude',       per: 'bbl',   perWord: 'barrel',   worldKey: 'WTI',          worldName: 'WTI crude',    worldPer: 'bbl',   page: 'crude-oil', decimals: 0,   lot: c => [c.crude.mcxLotSizeBarrels, `${c.crude.mcxLotSizeBarrels} barrels`] },
  { key: 'copper', mcxKey: 'MCX_COPPER', name: 'MCX Copper',      per: 'kg',    perWord: 'kg',       worldKey: 'COMEX_COPPER', worldName: 'COMEX copper', worldPer: 'lb',    page: 'copper', decimals: 2,      lot: c => [c.copper.mcxLotSizeKg, `${c.copper.mcxLotSizeKg.toLocaleString('en-IN')} kg`] },
  { key: 'natgas', mcxKey: 'MCX_NATGAS', name: 'MCX Natural Gas', per: 'mmBtu', perWord: 'mmBtu',    worldKey: 'HENRY_HUB',    worldName: 'Henry Hub gas', worldPer: 'mmBtu', page: 'natural-gas', decimals: 1, lot: c => [c.natgas.mcxLotSizeMMBtu, `${c.natgas.mcxLotSizeMMBtu.toLocaleString('en-IN')} mmBtu`] },
]

// Replayed on every saved hour from June to December 2026: on days when MCX
// moved 2% or more, the two sides were usually within 0.6 points of each other
// (1.0 for silver). The false moves that were published were 2 to 14 apart.
export const MAX_SOURCE_GAP_PTS = 1.5
export const MAX_SNAPSHOT_AGE_MIN = 20
const MAX_QUOTE_AGE_MIN = 30
const MAX_RUPEE_GAP_PCT = 0.75

const minutesOld = (iso, now) => (now - new Date(iso ?? NaN)) / 60_000
export const isFresh = (iso, now, max) => minutesOld(iso, now) <= max // false for a missing or bad time

/**
 * @returns {{status: 'quiet'} | {status: 'blocked', pct: number, reasons: string[]} | {status: 'ok', pct: number, worldInRupeesPct: number, gapPts: number}}
 *   quiet: nothing to write about. blocked: a big move that the sources don't support.
 */
export function checkSources(commodity, snapshot, { now, expiry }) {
  const mcx = snapshot.instruments?.[commodity.mcxKey]
  const world = snapshot.instruments?.[commodity.worldKey]
  const rupee = snapshot.instruments?.USDINR
  if (!mcx || !(Math.abs(mcx.changePct) >= MOVE_THRESHOLD_HARD)) return { status: 'quiet' }
  // Before the day's first trade Kite still shows yesterday's price and move.
  if (mcx.asOf && istDate(new Date(mcx.asOf)) !== istDate(now)) return { status: 'quiet' }

  const reasons = []
  if (!isFresh(snapshot.generatedAt, now, MAX_SNAPSHOT_AGE_MIN)) reasons.push('Our saved prices are not from this run.')
  if (mcx.stale || !isFresh(mcx.asOf, now, MAX_QUOTE_AGE_MIN)) reasons.push('The MCX price is not live.')
  if (Math.abs((mcx.price / mcx.prevClose - 1) * 100 - mcx.changePct) > 0.02) reasons.push('The MCX move does not fit its own price and previous close.')
  if (!expiry) reasons.push('The MCX contract and its expiry date are not known.')
  else if (expiry <= istDate(now)) reasons.push('The MCX contract expires today, so its price can move on its own.')

  if (!world || world.stale || !isFresh(world.asOf, now, MAX_QUOTE_AGE_MIN)) {
    reasons.push(`There is no live ${commodity.worldName} price to check against (a US holiday, or the source is down).`)
  }
  if (!rupee || rupee.stale || !(rupee.second > 0)) reasons.push('There is only one source for the rupee.')
  // Currency trading stops at 5 PM, so an evening price is a few hours old. But on a
  // currency holiday Kite shows the last session's move, which is not today's.
  else if (!rupee.asOf || istDate(new Date(rupee.asOf)) !== istDate(now)) reasons.push('The rupee has not traded today, so its move is from an earlier day.')
  else if (Math.abs(rupee.price / rupee.second - 1) * 100 > MAX_RUPEE_GAP_PCT) reasons.push(`Two sources disagree on the rupee: ${rupee.price} and ${rupee.second}.`)

  if (reasons.length) return { status: 'blocked', pct: mcx.changePct, reasons }

  const worldInRupeesPct = ((1 + world.changePct / 100) * (1 + rupee.changePct / 100) - 1) * 100
  const gapPts = mcx.changePct - worldInRupeesPct
  // Smaller than the smallest move we write about, so opposite directions never pass.
  if (Math.abs(gapPts) > MAX_SOURCE_GAP_PTS) {
    return {
      status: 'blocked',
      pct: mcx.changePct,
      reasons: [`MCX says ${mcx.changePct.toFixed(2)}% but ${commodity.worldName} in rupees says ${worldInRupeesPct.toFixed(2)}%. One of them may be wrong.`],
    }
  }
  return { status: 'ok', pct: mcx.changePct, worldInRupeesPct, gapPts }
}

/** The trading session that follows `date`. */
function sessionAfter(date) {
  for (let d = 1; d <= 10; d++) {
    const session = tradingSessionDate(new Date(new Date(`${date}T12:00:00+05:30`).getTime() + d * 86_400_000))
    if (session) return session
  }
  return null
}

/**
 * Each session's full-day move, newest last, from the official closes: the
 * previous close in one day's file against the previous close in the next. The
 * price in a day's own file is not used, because some files were saved before
 * the session ended. A step across a contract change is left out.
 * @param {{date: string, snapshot: object}[]} history  sessions in date order
 */
export function closeMoves(history, mcxKey, expiries = []) {
  const out = []
  for (let i = 1; i < history.length; i++) {
    const [a, b] = [history[i - 1], history[i]]
    const from = a.snapshot.instruments?.[mcxKey]
    const to = b.snapshot.instruments?.[mcxKey]
    if (!(from?.prevClose > 0) || !(to?.prevClose > 0) || from.stale || to.stale) continue
    // A missing file would turn two sessions' moves into one.
    if (sessionAfter(a.date) !== b.date) continue
    if (expiries.some(e => e >= a.date && e < b.date)) continue
    out.push((to.prevClose / from.prevClose - 1) * 100)
  }
  return out
}

const COMPARE_SESSIONS = 60
const MIN_COMPARE_SESSIONS = 40

/** How today's move ranks among recent full-day moves, or null with too few to say. */
export function rankMove(pct, moves) {
  const recent = moves.slice(-COMPARE_SESSIONS)
  if (recent.length < MIN_COMPARE_SESSIONS) return null
  return { sessions: recent.length, bigger: recent.filter(m => Math.abs(m) > Math.abs(pct)).length }
}

const LOOK_AHEAD_DAYS = 7

/**
 * High-impact releases for this commodity: already due today, and in the next week.
 * Only what the calendar can date. A past date typed in by hand never appears.
 */
export function calendarFor(key, events, now) {
  const dayStart = new Date(`${istDate(now)}T00:00:00+05:30`)
  const relevant = events.filter(e => e.impact_tier === 'high' && e.affected_contracts?.includes(key))
  // The saved date of a weekly release may already be next week's, which would hide today's.
  const undated = relevant.map(e => (e.cadence_type === 'rule_based' && RULES[e.id] ? { ...e, next_release_utc: '1970-01-01T00:00:00Z' } : e))
  const list = from => applyComputedDates(undated, from, null).map(e => ({ id: e.id, name: e.name, at: new Date(e.next_release_utc) }))
  const until = now.getTime() + LOOK_AHEAD_DAYS * 86_400_000
  return {
    dueToday: list(dayStart).filter(e => e.at >= dayStart && e.at <= now),
    next: list(now).filter(e => e.at > now && e.at.getTime() <= until).sort((a, b) => a.at - b.at),
  }
}

/** Every fact an alert may state. Call only after checkSources() says ok. */
export function buildFacts(commodity, snapshot, { now, expiry, sources, moves, events, constants }) {
  const mcx = snapshot.instruments[commodity.mcxKey]
  const world = snapshot.instruments[commodity.worldKey]
  const rupee = snapshot.instruments.USDINR
  const [lotUnits, lotName] = commodity.lot(constants)
  if (!(lotUnits > 0)) throw new Error(`No lot size for ${commodity.key} in data/commodity-constants.json`)
  const change = mcx.price - mcx.prevClose
  return {
    key: commodity.key, name: commodity.name, per: commodity.per, perWord: commodity.perWord, page: commodity.page, decimals: commodity.decimals,
    price: mcx.price, prevClose: mcx.prevClose, pct: mcx.changePct, change,
    lotName, perLot: change * lotUnits,
    world: { name: commodity.worldName, per: commodity.worldPer, price: world.price, pct: world.changePct },
    rupee: { price: rupee.price, pct: rupee.changePct },
    worldInRupeesPct: sources.worldInRupeesPct, gapPts: sources.gapPts,
    isHawk: Math.abs(mcx.changePct) >= HAWK_SCAN_THRESHOLD,
    rank: rankMove(mcx.changePct, moves),
    expiry,
    calendar: calendarFor(commodity.key, events, now),
    at: new Date(mcx.asOf),
  }
}
