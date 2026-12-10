/**
 * scripts/lib/priceParityCheck.mjs — M-09: diffs the live-serving price path
 * (lib/prices.ts, read externally via /api/prices) against the canonical
 * snapshot path (lib/snapshot.ts, read externally via /api/health's
 * checks.snapshot.instruments) per instrument.
 *
 * lib/snapshot.ts's own header comment documents why this gap exists: both
 * paths derive from the same underlying feeds but compute independently, so
 * they CAN disagree in production — the ticker (lib/prices.ts) showing a
 * different number than the brief text (lib/snapshot.ts) generated minutes
 * earlier. M-06 in synthetic-monitor.mjs already catches this for MCX Gold
 * by scraping rendered HTML across pages; this check covers every
 * instrument both paths share, read directly from each path's own JSON
 * response instead of scraping markup.
 *
 * Only meaningful when /api/prices actually served the live path — when the
 * live Kite call fails, /api/prices falls back to snapshot-derived prices
 * (X-Price-Source: snapshot-fallback), and diffing a snapshot against itself
 * would always "pass" without checking anything.
 */

// Tighter band for precious metals and USDINR (same underlying feed on both
// sides, so a real divergence is a real bug, not quote timing); wider for
// the more volatile MCX/COMEX energy contracts, which can legitimately move
// this much in the minutes between a cron-refreshed snapshot and a live quote.
export const PRICE_PARITY_TOLERANCE_PCT = {
  gold:        1,
  silver:      1,
  comexGold:   1,
  comexSilver: 1,
  usdinr:      0.5,
  copper:      2,
  comexCopper: 2,
  crude:       3,
  wti:         3,
  brent:       3,
  natgas:      3,
  henryHub:    3,
}

// [live PriceData key, snapshot.instruments key, tolerance key]
const INSTRUMENT_MAP = [
  ['gold',        'MCX_GOLD',     'gold'],
  ['silver',      'MCX_SILVER',   'silver'],
  ['crude',       'MCX_CRUDE',    'crude'],
  ['copper',      'MCX_COPPER',   'copper'],
  ['natgas',      'MCX_NATGAS',   'natgas'],
  ['usdinr',      'USDINR',       'usdinr'],
  ['comexGold',   'COMEX_GOLD',   'comexGold'],
  ['comexSilver', 'COMEX_SILVER', 'comexSilver'],
  ['wti',         'WTI',          'wti'],
  ['brent',       'BRENT',        'brent'],
  ['comexCopper', 'COMEX_COPPER', 'comexCopper'],
  ['henryHub',    'HENRY_HUB',    'henryHub'],
]

// The five MCX futures fields (gold/silver/crude/copper/natgas) nest their
// live price under .mcx (lib/prices.ts's MCXData shape); everything else
// (usdinr, comex*, wti, brent, henryHub) is a bare top-level number.
const MCX_KEYS = new Set(['gold', 'silver', 'crude', 'copper', 'natgas'])

function readLivePrice(live, liveKey) {
  const v = MCX_KEYS.has(liveKey) ? live?.[liveKey]?.mcx : live?.[liveKey]
  return typeof v === 'number' ? v : null
}

/**
 * @param {object} live - PriceData from /api/prices (lib/prices.ts shape)
 * @param {Record<string, {price?: number, stale?: boolean}>} snapshotInstruments - snapshot.instruments (lib/snapshot.ts shape)
 * @param {Record<string, number>} toleranceOverridesPct - optional per-key overrides, same keys as PRICE_PARITY_TOLERANCE_PCT
 * @returns {string[]} issue messages, empty if everything's within tolerance
 */
export function checkPriceParity(live, snapshotInstruments, toleranceOverridesPct = {}) {
  const issues = []
  if (!live || !snapshotInstruments) return issues

  for (const [liveKey, snapKey, toleranceKey] of INSTRUMENT_MAP) {
    const livePrice = readLivePrice(live, liveKey)
    const snapEntry = snapshotInstruments[snapKey]
    const snapPrice = snapEntry?.price

    if (!Number.isFinite(livePrice) || livePrice <= 0) continue
    if (!Number.isFinite(snapPrice) || snapPrice <= 0) continue
    // A snapshot already flagged stale (carried-forward after a failed Kite
    // fetch) is expected to disagree with a fresh live quote — that's the
    // staleness itself, which staleInstrumentCheck.mjs already covers
    // against brief citations; it's not a parity bug between two live reads.
    if (snapEntry?.stale) continue

    const tolerancePct = toleranceOverridesPct[toleranceKey] ?? PRICE_PARITY_TOLERANCE_PCT[toleranceKey] ?? 1.5
    const diffPct = (Math.abs(livePrice - snapPrice) / snapPrice) * 100
    if (diffPct > tolerancePct) {
      issues.push(
        `M-09: ${snapKey} live/snapshot parity diverges ${diffPct.toFixed(2)}% (tolerance ${tolerancePct}%) — live=${livePrice}, snapshot=${snapPrice}`
      )
    }
  }

  return issues
}
