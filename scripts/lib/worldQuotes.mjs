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
 * @returns {{price: number, prevClose: number, changePct: number, contract: string | null, time: string | null} | null}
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
    time: meta.regularMarketTime > 0 ? new Date(meta.regularMarketTime * 1000).toISOString() : null,
  }
}

// Yahoo's futures prices normally run about 10 minutes behind.
export const MAX_WORLD_AGE_MIN = 30

/**
 * Whether a world price was still moving at `at`. On 31 Dec 2026 Yahoo's
 * futures feed stopped and kept answering with a normal-looking old price; the
 * price's own time is the only sign. No time means it can't be confirmed.
 * @param {string | null | undefined} time  parseWorldQuote's `time`
 * @param {Date} at
 */
export function isWorldPriceCurrent(time, at) {
  const age = (at - new Date(time ?? NaN)) / 60_000
  return age >= -5 && age <= MAX_WORLD_AGE_MIN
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
