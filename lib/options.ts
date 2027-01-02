import { cache } from 'react'
import { shareResult } from './shareResult'
import { KiteClient, getFullMCXInstrumentsCached, type MCXInstrument } from '@/lib/kite'
import { black76, calculateIV, calculateMaxPain, type Greeks } from '@/lib/black76'
import { computeIVIX, computeAAV }                from '@/lib/vix'
import { REPO_RATE_PCT, REPO_RATE_ASOF }         from '@/lib/rbiRepoRate'
import { isWithinMcxHours, mcxCloseMinutesIST }  from '../scripts/lib/mcxHours.js'
import { buildCurve, adjacentSpreads, hasLiveFuturesPrice } from '@/lib/spreads'

// Code-review follow-up: these were all bare constants requiring a code
// review + deploy to adjust, even though they're tuning knobs calibrated
// against one live spot-check (2026-07-17), not facts about the world.
// Env-overridable with the same defaults, so a threshold can be loosened at
// 9:05 AM without a hotfix deploy.
function envNumber(name: string, fallback: number): number {
  const raw = process.env[name]
  if (raw == null || raw === '') return fallback
  const n = Number(raw)
  return Number.isFinite(n) ? n : fallback
}

// Deliberately NOT importing scripts/lib/holidays.js's todayIST() (the
// canonical source — see lib/tradingCalendar.ts) here: this file's
// client-safe exports (MCX_INSTRUMENTS, classifyQuote, pickDefaultExpiry)
// are imported into client bundles (lib/terminalData.ts ->
// components/terminal/IVTermStructureChart.tsx), and holidays.js has a
// top-level `fs` import that breaks that build the moment anything in this
// file references it, even from a function only ever called server-side.
// This is the exact same formula as todayIST() — keep in sync with it if
// that ever changes; it's duplicated only because of this bundling
// constraint, not because the logic needed reinventing.
function todayIST(): string {
  return new Date(Date.now() + 5.5 * 3600000).toISOString().slice(0, 10)
}

// Single source of truth for the risk-free rate — read by the chain response
// below so the UI (components/mcx/OptionChain.tsx) can display the same value
// instead of an independently hardcoded string that can drift out of sync.
// TODO: replace with a daily-fetched 91-day T-bill / MIBOR rate (D-11). Until
// then it defaults to the RBI repo rate from lib/rbiRepoRate.js — the one
// rate this repo keeps updated after each MPC decision — instead of a second,
// independently hardcoded 6.5% that had drifted from it (repo: 5.25%).
const RISK_FREE_RATE = envNumber('OPTIONS_RISK_FREE_RATE', REPO_RATE_PCT / 100)
const RISK_FREE_RATE_ASOF = process.env.OPTIONS_RISK_FREE_RATE_ASOF ?? REPO_RATE_ASOF

// ── Quote quality tiering (D-06) ────────────────────────────────────────────
// Verified live 2026-07-17 against the real GOLD chain: zero-OI/zero-volume
// strikes carry stale LTPs that violate Black-76 no-arbitrage bounds (e.g.
// strike 143500 PE priced BELOW its own intrinsic value) and get solved into
// garbage IVs (0.1% floor, 100%+ readings) with zero filtering today. Genuine
// liquid strikes (OI>0, traded today, tight bid-ask) show sane, matched IVs.
const SPREAD_LIVE_MAX_RATIO = envNumber('OPTIONS_SPREAD_LIVE_MAX_RATIO', 0.15)  // LIVE requires spread <= 15% of mid
const SPREAD_JUNK_MAX_RATIO = envNumber('OPTIONS_SPREAD_JUNK_MAX_RATIO', 0.40)  // spread > 40% of mid is JUNK regardless of liquidity
const IV_PARITY_TOLERANCE_VOL_PTS = envNumber('OPTIONS_IV_PARITY_TOLERANCE_VOL_PTS', 5)  // CE/PE IV mismatch beyond this at the same strike demotes both

// `marketOpen` is a clock check (isWithinMcxHours) — it says nothing about
// whether Kite's own feed is actually current. A quote's `timestamp` field
// is fetched but was never read anywhere, so the chain could report
// marketOpen:true (and the UI show "Live") over a feed frozen for hours.
// This threshold is how old the underlying future's own quote timestamp may
// be, during market hours, before that counts as stale rather than live.
const MAX_LIVE_QUOTE_AGE_SECONDS = envNumber('OPTIONS_MAX_LIVE_QUOTE_AGE_SECONDS', 120)

// Kite's quote timestamp is "yyyy-MM-dd HH:mm:ss" with no offset, always IST.
function parseKiteQuoteTimestamp(ts: string | undefined): number | null {
  if (!ts) return null
  const ms = Date.parse(`${ts.replace(' ', 'T')}+05:30`)
  return Number.isFinite(ms) ? ms : null
}

// Exported for lib/options.test.ts. Outside market hours a quote legitimately
// stops updating — that's the exchange being closed, not staleness, so this
// only ever flags a feed as stale while the market is supposed to be live.
export function computeFeedFreshness(
  timestamp: string | undefined,
  marketOpen: boolean,
  now: number = Date.now(),
): { feedAgeSeconds: number | null; feedStale: boolean } {
  const quoteMs = parseKiteQuoteTimestamp(timestamp)
  const feedAgeSeconds = quoteMs != null ? Math.max(0, Math.round((now - quoteMs) / 1000)) : null
  const feedStale = marketOpen && feedAgeSeconds != null && feedAgeSeconds > MAX_LIVE_QUOTE_AGE_SECONDS
  return { feedAgeSeconds, feedStale }
}

/**
 * Open interest added since the day's low, or null when Kite has no day low.
 * Once the day is over Kite resets the day fields to 0 and keeps the open
 * interest, so subtracting gave the whole open interest as the day's change
 * (crude 7600 CE on Sat 2 January 2027: 5,410 of 5,410). A low of 0 is real
 * only for a strike first traded today: the market is open and the day high
 * covers the current figure.
 */
export function oiSinceDayLow(
  quote: { oi: number; oi_day_low?: number; oi_day_high?: number } | null | undefined,
  marketOpen: boolean,
): number | null {
  if (!quote) return null
  const low = quote.oi_day_low ?? 0
  if (low > 0) return quote.oi - low
  return marketOpen && (quote.oi_day_high ?? 0) > 0 && quote.oi_day_high! >= quote.oi ? quote.oi : null
}

/** Sum over a chain, leaving out unknown strikes; null when none is known. */
export function sumOiChange(chain: { CE: { oiChange: number | null }; PE: { oiChange: number | null } }[]): number | null {
  const known = chain.flatMap(r => [r.CE?.oiChange, r.PE?.oiChange]).filter((v): v is number => v != null)
  return known.length ? known.reduce((a, b) => a + b, 0) : null
}

export type Tier = 'LIVE' | 'STALE' | 'JUNK'

// Exported for lib/options.test.ts. Kite's instrument master can still list
// a just-expired options series for a day or more after its actual expiry
// (settlement/reporting lag) — confirmed live 2026-09-26: Gold's Sep-25
// options were still present the Saturday after expiry. Picking expiries[0]
// unconditionally would default every visitor to a dead contract instead of
// the next live one. Falls back to the last (most recent) entry only if
// every expiry has already passed, which shouldn't happen in practice but
// must never throw. `expiries` must be sorted ascending and non-empty —
// the one call site already guarantees this before calling in.
// Time to expiry in years, measured to the close of the expiry session.
// `new Date('YYYY-MM-DD')` is UTC midnight = 05:30 IST on expiry day, which
// understated T by ~18 hours. The close is DST-aware (23:30 or 23:55 IST).
// The floor is one hour, only to keep the solver finite around the close: a
// one-day floor (until 2026-12) read expiry-day IV far too low, e.g. 12.5%
// against a true ~20% on Gold Mini with ten hours left.
const MIN_TIME_TO_EXPIRY_YEARS = 1 / (365 * 24)

// Under a day out, iVIX is dominated by stale far-strike last prices divided
// by almost no time left (52.8% against a ~20% ATM IV on the same chain), so
// it is reported as unavailable rather than as a number.
export const MIN_IVIX_TIME_YEARS = 1 / 365

export function timeToExpiryYears(expiry: string, now: number = Date.now()): number {
  const closeUtcMs = Date.parse(`${expiry}T00:00:00Z`) + (mcxCloseMinutesIST(expiry) - 330) * 60 * 1000
  return Math.max((closeUtcMs - now) / (365 * 24 * 60 * 60 * 1000), MIN_TIME_TO_EXPIRY_YEARS)
}

export function pickDefaultExpiry(expiries: string[], today: string): string {
  const liveExpiries = expiries.filter(e => e >= today)
  return liveExpiries.length > 0 ? liveExpiries[0] : expiries[expiries.length - 1]
}

// Today's move of the underlying future vs the previous session's close
// (Kite's ohlc.close — the same reference the CE/PE Chng columns use).
// Returns null rather than 0 when either side is missing, so a missing close
// hides the change instead of rendering a fake "0.00%".
export function underlyingChange(
  ltp: number, prevClose: number | null | undefined,
): { change: number; changePct: number } | null {
  if (!Number.isFinite(ltp) || ltp <= 0) return null
  if (prevClose == null || !Number.isFinite(prevClose) || prevClose <= 0) return null
  const change = ltp - prevClose
  return {
    change:    parseFloat(change.toFixed(2)),
    changePct: parseFloat(((change / prevClose) * 100).toFixed(2)),
  }
}

// Exported for lib/options.test.ts — this is the financially-consequential
// no-arbitrage/liquidity filter (D-06), it should not be tested only by
// manual live-data spot-checks that don't survive the next refactor.
export function classifyQuote(
  ltp: number, oi: number, volume: number,
  bid: number | null, ask: number | null,
  intrinsic: number, upperBound: number,
): { tier: Tier; validForSolve: boolean } {
  // Code-review finding: NaN/non-finite comparisons are always false in JS
  // (`NaN <= 0`, `NaN < x` both evaluate false), so a malformed upstream Kite
  // value would silently skip every check below instead of being caught by
  // them — reject it explicitly, up front, before it can slip through.
  if (!Number.isFinite(ltp) || !Number.isFinite(oi) || !Number.isFinite(volume)) {
    return { tier: 'JUNK', validForSolve: false }
  }

  // No-arbitrage bound violation — never feed to the solver regardless of
  // liquidity; this is the source of the 0.1%/66%+ IV readings today.
  const tolerance = Math.max(intrinsic, upperBound, 1) * 0.001
  if (ltp <= 0 || ltp < intrinsic - tolerance || ltp > upperBound + tolerance) {
    return { tier: 'JUNK', validForSolve: false }
  }

  const hasTwoSidedQuote =
    bid != null && ask != null && Number.isFinite(bid) && Number.isFinite(ask) && bid > 0 && ask > 0
  const tradedToday = oi > 0 && volume > 0

  if (!hasTwoSidedQuote) {
    // No live market at all — the LTP may be a leftover print from whenever
    // this contract last traded, not a current tradeable price. Some open
    // interest with no current quote is still worth showing as STALE; truly
    // dead strikes (no OI, no volume, no quote) are JUNK.
    return tradedToday || oi > 0
      ? { tier: 'STALE', validForSolve: true }
      : { tier: 'JUNK', validForSolve: false }
  }

  // A crossed market (ask < bid) is a data-quality fault in its own right —
  // Kite depth-data glitches can produce one — and must be caught explicitly:
  // a negative (ask-bid) makes the spread-ratio check below pass trivially
  // (a negative number is never > SPREAD_JUNK_MAX_RATIO), so without this it
  // would sail through as if it were a suspiciously tight spread.
  if (ask < bid) {
    return { tier: 'JUNK', validForSolve: false }
  }

  const mid = (bid + ask) / 2
  const spreadRatio = mid > 0 ? (ask - bid) / mid : Infinity
  if (spreadRatio > SPREAD_JUNK_MAX_RATIO) {
    return { tier: 'JUNK', validForSolve: false }
  }

  if (tradedToday && spreadRatio <= SPREAD_LIVE_MAX_RATIO) {
    return { tier: 'LIVE', validForSolve: true }
  }

  return { tier: 'STALE', validForSolve: true }
}

// Mini contracts (GOLDM/SILVERM/CRUDEOILM) share their parent's quoting unit —
// same underlying commodity, smaller lot — confirmed against MCX's live
// instrument master (real listed CE/PE chains, not futures-only) and this
// site's own published lot sizes (/learn/mcx-lot-sizes, /learn/mcx-margin-calculator):
// Gold Mini 100g (10 x 10g), Silver Mini 5kg, Crude Oil Mini 10 barrels.
// Silver Micro (SILVERMIC) was checked too and excluded — futures only, MCX
// lists no options on it.
export const MCX_INSTRUMENTS: Record<string, { label: string; unit: string; lotSize: number }> = {
  GOLD:        { label: 'Gold',           unit: '10g',   lotSize: 100  },
  GOLDM:       { label: 'Gold Mini',      unit: '10g',   lotSize: 10   },
  SILVER:      { label: 'Silver',         unit: '1kg',   lotSize: 30   },
  SILVERM:     { label: 'Silver Mini',    unit: '1kg',   lotSize: 5    },
  CRUDEOIL:    { label: 'Crude Oil',      unit: 'bbl',   lotSize: 100  },
  CRUDEOILM:   { label: 'Crude Oil Mini', unit: 'bbl',   lotSize: 10   },
  NATURALGAS:  { label: 'Natural Gas',    unit: 'mmBtu', lotSize: 1250 },
  COPPER:      { label: 'Copper',         unit: 'kg',    lotSize: 2500 },
}

// Weekday + DST-aware hours (scripts/lib/mcxHours.js). Holidays aren't known
// here — this file is also bundled for the browser (StrategyBuilder imports
// MCX_INSTRUMENTS) and the holiday calendar is read from disk; server routes
// wanting holiday awareness use isMcxOpen() from lib/tradingCalendar.
// Previously this checked Sunday only (Saturday read as open) and closed at
// 23:30 year-round.
export function isMCXMarketOpen(): boolean {
  return isWithinMcxHours()
}

// The future behind an option series: the first one still alive through the
// options' expiry, not simply the nearest one (see getOptionsChainUncached).
export function optionSeriesFuture(instruments: MCXInstrument[], instrument: string, optionExpiry: string): MCXInstrument | undefined {
  const optionExpiryDate = new Date(optionExpiry)
  return instruments
    .filter(i => i.name.toUpperCase() === instrument && i.instrument_type === 'FUT' && new Date(i.expiry) >= optionExpiryDate)
    .sort((a, b) => new Date(a.expiry).getTime() - new Date(b.expiry).getTime())[0]
}

// Deduped per-request via React's cache() — a single page render can call
// this more than once for the same instrument (e.g. app/tools/mcx-iv-rank
// fetches the same instrument's chain twice, once for its IV Rank listing
// and again to seed the default volatility view), and each call is a real
// Kite round-trip plus a full Black-76 solve across the strike chain, not a
// cheap read. cache() only dedupes within one server render; sharing across
// requests is getOptionsChainShared's job, below.
async function getOptionsChainUncached(instrument: string, requestedExpiry: string | null = null) {
  if (!MCX_INSTRUMENTS[instrument]) {
    throw new Error(`Invalid instrument. Valid: ${Object.keys(MCX_INSTRUMENTS).join(', ')}`)
  }
  if (!process.env.KITE_API_KEY || !process.env.KITE_ACCESS_TOKEN) {
    throw new Error('Kite credentials not configured')
  }

  const kc = new KiteClient(process.env.KITE_API_KEY, process.env.KITE_ACCESS_TOKEN)

  // Fetch all MCX instruments (FUT + CE + PE) — cached, changes rarely intraday
  const allInstruments = await getFullMCXInstrumentsCached()

  // Filter options for this instrument
  const allOptions = allInstruments.filter(
    i => i.name.toUpperCase() === instrument && (i.instrument_type === 'CE' || i.instrument_type === 'PE'),
  )
  const expiries = [...new Set(allOptions.map(i => i.expiry))].sort()
  if (!expiries.length) {
    throw new Error(`No options found for ${instrument}`)
  }

  const activeExpiry  = requestedExpiry ?? pickDefaultExpiry(expiries, todayIST())
  const activeOptions = allOptions.filter(i => i.expiry === activeExpiry)

  // Future matching this option series' own cycle — must still be alive
  // through activeExpiry, not simply the nearest calendar future for the
  // instrument overall. MCX options settle against a specific same-cycle
  // futures contract (its expiry always falls a few days after the option's
  // own), so "nearest to today" is only a proxy for that and breaks the day
  // a nearer, unrelated future is mid-expiry while the currently-served
  // option series belongs to a later contract — confirmed live 2026-09-25:
  // Nat Gas's Sep future expired today with no Sep options series, so
  // "nearest to today" fed the Oct options a forward ~3.3% off the true one
  // (parity-implied from live CE/PE prices), enough to solve Call IV to
  // ~77% against Put IV ~47% at the same strike — a mismatch the put-call
  // parity check downstream correctly refused to trust, hiding the chain's
  // live IV entirely. Requiring expiry >= activeExpiry picks Oct instead.
  const nearFut = optionSeriesFuture(allInstruments, instrument, activeExpiry)

  // Fetch quotes (future + active-expiry options, up to 500). The AAV
  // historical-candles fetch below only depends on `nearFut` (already
  // resolved above), not on `quotes` — kick it off in parallel instead of
  // waiting for the quotes round-trip to finish first.
  const optionTokens = activeOptions.map(i => i.instrument_token)
  const allTokens    = nearFut ? [nearFut.instrument_token, ...optionTokens] : optionTokens
  const toDate       = new Date(); toDate.setDate(toDate.getDate() - 1)
  const fromDate     = new Date(); fromDate.setDate(fromDate.getDate() - 75)
  const fmtDate      = (d: Date) => d.toISOString().slice(0, 10)
  const historicalPromise = nearFut
    ? kc.getHistorical(nearFut.instrument_token, 'day', fmtDate(fromDate), fmtDate(toDate)).catch(() => null)
    : Promise.resolve(null)
  const [quotes, historical] = await Promise.all([
    kc.getQuotes(allTokens.slice(0, 500)),
    historicalPromise,
  ])

  const futQuote    = nearFut ? quotes[String(nearFut.instrument_token)] : undefined
  const futurePrice = futQuote?.last_price ?? 0
  const futChange   = underlyingChange(futurePrice, futQuote?.ohlc?.close)

  const marketOpen = isMCXMarketOpen()
  const { feedAgeSeconds, feedStale } = computeFeedFreshness(futQuote?.timestamp, marketOpen)

  const T = timeToExpiryYears(activeExpiry)

  // Build chain rows grouped by strike
  const strikeMap: Record<number, { CE?: typeof activeOptions[0]; PE?: typeof activeOptions[0] }> = {}
  activeOptions.forEach(opt => {
    const k = opt.strike
    if (!strikeMap[k]) strikeMap[k] = {}
    strikeMap[k][opt.instrument_type as 'CE' | 'PE'] = opt
  })

  const df = Math.exp(-RISK_FREE_RATE * T)

  const chain = Object.entries(strikeMap)
    .map(([strikeStr, opts]) => {
      const strike = parseFloat(strikeStr)
      const ceOpt  = opts['CE']
      const peOpt  = opts['PE']
      const ceQ    = ceOpt ? quotes[String(ceOpt.instrument_token)] : null
      const peQ    = peOpt ? quotes[String(peOpt.instrument_token)] : null
      const ceLTP  = ceQ?.last_price ?? 0
      const peLTP  = peQ?.last_price ?? 0
      const ceOI     = ceQ?.oi ?? 0
      const peOI     = peQ?.oi ?? 0
      const ceVolume = ceQ?.volume ?? 0
      const peVolume = peQ?.volume ?? 0
      const ceBid = ceQ?.depth?.buy?.[0]?.price  || null
      const ceAsk = ceQ?.depth?.sell?.[0]?.price || null
      const peBid = peQ?.depth?.buy?.[0]?.price  || null
      const peAsk = peQ?.depth?.sell?.[0]?.price || null

      // No-arbitrage bounds (D-06): max(0, discounted intrinsic) <= price <= discounted upper bound.
      const ceIntrinsic   = df * Math.max(futurePrice - strike, 0)
      const ceUpperBound  = df * futurePrice
      const peIntrinsic   = df * Math.max(strike - futurePrice, 0)
      const peUpperBound  = df * strike

      let ce = classifyQuote(ceLTP, ceOI, ceVolume, ceBid, ceAsk, ceIntrinsic, ceUpperBound)
      let pe = classifyQuote(peLTP, peOI, peVolume, peBid, peAsk, peIntrinsic, peUpperBound)

      const ceIV = ce.validForSolve && ceLTP > 0 ? calculateIV(ceLTP, futurePrice, strike, T, RISK_FREE_RATE, 'CE') : null
      const peIV = pe.validForSolve && peLTP > 0 ? calculateIV(peLTP, futurePrice, strike, T, RISK_FREE_RATE, 'PE') : null

      // Per-strike put-call parity check: two LIVE-tier quotes at the same
      // strike/expiry whose IVs diverge sharply mean one side's quote is off
      // even though it individually passed the liquidity/spread bar — demote
      // both rather than render one as trustworthy and the other not.
      if (ce.tier === 'LIVE' && pe.tier === 'LIVE' && ceIV !== null && peIV !== null && ceIV > 0 && peIV > 0) {
        const ivGapPts = Math.abs(ceIV - peIV) * 100
        if (ivGapPts > IV_PARITY_TOLERANCE_VOL_PTS) {
          ce = { ...ce, tier: 'STALE' }
          pe = { ...pe, tier: 'STALE' }
        }
      }

      const ceGreeks: Partial<Greeks> = ceIV !== null && ceIV > 0 ? black76(futurePrice, strike, T, RISK_FREE_RATE, ceIV, 'CE') : {}
      const peGreeks: Partial<Greeks> = peIV !== null && peIV > 0 ? black76(futurePrice, strike, T, RISK_FREE_RATE, peIV, 'PE') : {}

      return {
        strike,
        isATM:    false,  // set in post-pass below
        isITM_CE: strike < futurePrice,
        isITM_PE: strike > futurePrice,
        CE: {
          symbol:   ceOpt?.tradingsymbol ?? null,
          ltp:      ceLTP,
          absChng:  ceQ ? parseFloat((ceLTP - (ceQ.ohlc?.close ?? ceLTP)).toFixed(2)) : 0,
          oi:       ceOI,
          oiChange: oiSinceDayLow(ceQ, marketOpen),
          volume:   ceVolume,
          iv:       ceIV !== null && ceIV > 0 ? parseFloat((ceIV * 100).toFixed(2)) : null,
          bid:      ceBid,
          ask:      ceAsk,
          tier:     ce.tier,
          delta:    ceGreeks.delta ?? null,
          gamma:    ceGreeks.gamma ?? null,
          theta:    ceGreeks.theta ?? null,
          vega:     ceGreeks.vega  ?? null,
        },
        PE: {
          symbol:   peOpt?.tradingsymbol ?? null,
          ltp:      peLTP,
          absChng:  peQ ? parseFloat((peLTP - (peQ.ohlc?.close ?? peLTP)).toFixed(2)) : 0,
          oi:       peOI,
          oiChange: oiSinceDayLow(peQ, marketOpen),
          volume:   peVolume,
          iv:       peIV !== null && peIV > 0 ? parseFloat((peIV * 100).toFixed(2)) : null,
          bid:      peBid,
          ask:      peAsk,
          tier:     pe.tier,
          delta:    peGreeks.delta ?? null,
          gamma:    peGreeks.gamma ?? null,
          theta:    peGreeks.theta ?? null,
          vega:     peGreeks.vega  ?? null,
        },
      }
    })
    .sort((a, b) => a.strike - b.strike)

  // Mark exactly one row as ATM: the one with minimum |strike − futurePrice|.
  // A percentage-band threshold (e.g. < 0.5%) fails for wide strike steps
  // (NATURALGAS ₹5 increments → max gap 0.95%, COPPER ₹10 → 0.56%) and can
  // mark zero or two rows. Minimum-distance always marks exactly one.
  if (futurePrice > 0 && chain.length > 0) {
    let minDist = Infinity, atmRowIdx = 0
    chain.forEach((row, i) => {
      const d = Math.abs(row.strike - futurePrice)
      if (d < minDist) { minDist = d; atmRowIdx = i }
    })
    chain.forEach((row, i) => { row.isATM = (i === atmRowIdx) })
  }

  // Analytics
  const totalCEOI = chain.reduce((s, r) => s + r.CE.oi, 0)
  const totalPEOI = chain.reduce((s, r) => s + r.PE.oi, 0)
  const maxPain   = calculateMaxPain(chain)
  const pcr       = totalCEOI > 0 ? parseFloat((totalPEOI / totalCEOI).toFixed(3)) : 0
  const ivix      = T < MIN_IVIX_TIME_YEARS ? null : computeIVIX(chain, futurePrice, T, RISK_FREE_RATE)

  // AAV — 75 calendar days of daily closes, fetched in parallel with quotes above
  let aav: ReturnType<typeof computeAAV> = { '5d': null, '10d': null, '20d': null, '40d': null, '60d': null }
  if (historical && historical.length >= 6) aav = computeAAV(historical.map(h => h.price))

  const volPremium = ivix != null && aav['20d'] != null
    ? parseFloat((ivix - aav['20d']).toFixed(2))
    : null

  const result = {
    instrument,
    meta:        MCX_INSTRUMENTS[instrument],
    expiry:      activeExpiry,
    expiries,
    futurePrice,
    futureChange:    futChange?.change    ?? null,
    futureChangePct: futChange?.changePct ?? null,
    maxPain,
    pcr,
    ivix,
    aav,
    volPremium,
    marketOpen,
    feedAgeSeconds,
    feedStale,
    riskFreeRate:      RISK_FREE_RATE,
    riskFreeRateAsOf:  RISK_FREE_RATE_ASOF,
    chain,
    lastUpdated: new Date().toISOString(),
  }

  return result
}

// Kite allows about one quote request a second for the whole API key. Without
// sharing, every visitor (or script) asking for a chain cost its own Kite call,
// and on 2026-12-25 Kite refused 12,009 of them with a 429. One fetch per
// instrument and expiry now serves everyone on this instance for 30s; if a
// refresh fails, the last good chain is served until it is a minute old, and Kite
// is left alone for 5s. After that minute the caller sees the error and uses its
// own fallback, as before.
const getOptionsChainShared = shareResult(getOptionsChainUncached, { freshMs: 30_000, staleOnErrorMs: 60_000, retryAfterMs: 5_000 })

export const getOptionsChain = cache(getOptionsChainShared)

// ── Futures-only instruments (no options chain) ─────────────────────────────
// Deliberately NOT added to MCX_INSTRUMENTS above — that registry feeds 11
// options-only consumers (OI/PCR/IV-rank/max-pain/Greeks tool pages, the
// oi-snapshot/iv-snapshot crons, and the options history/margin routes), all
// of which are concepts that don't exist for a futures-only instrument. This
// parallel, minimal path exists solely so the Strategy Builder can show a
// live futures price and let a user model a plain long/short position —
// see components/mcx/StrategyBuilder.tsx's Futures Position panel.
export const FUTURES_ONLY_INSTRUMENTS: Record<string, { label: string; unit: string; lotSize: number }> = {
  ELECTRICITY: { label: 'Electricity', unit: 'MWh', lotSize: 50 },
}

// Kite's own `name` field can differ from MCX's public product name and our
// registry key above — verified against a live instruments/MCX dump on
// 2026-09-08: Electricity's Kite `name` is "ELECDMBL" (tradingsymbol e.g.
// ELECDMBL26SEPFUT), not "ELECTRICITY". Falls back to the registry key
// itself for any future futures-only instrument whose Kite name happens to
// match it directly.
export const KITE_NAME_OVERRIDE: Record<string, string> = {
  ELECTRICITY: 'ELECDMBL',
}

async function getFuturesOnlyChainUncached(instrument: string, requestedExpiry: string | null = null) {
  if (!FUTURES_ONLY_INSTRUMENTS[instrument]) {
    throw new Error(`Invalid instrument. Valid: ${Object.keys(FUTURES_ONLY_INSTRUMENTS).join(', ')}`)
  }
  if (!process.env.KITE_API_KEY || !process.env.KITE_ACCESS_TOKEN) {
    throw new Error('Kite credentials not configured')
  }

  const kc = new KiteClient(process.env.KITE_API_KEY, process.env.KITE_ACCESS_TOKEN)
  const allInstruments = await getFullMCXInstrumentsCached()

  const kiteName = KITE_NAME_OVERRIDE[instrument] ?? instrument
  const today = new Date(); today.setHours(0, 0, 0, 0)
  const futures = allInstruments
    .filter(i => i.name.toUpperCase() === kiteName && i.instrument_type === 'FUT' && new Date(i.expiry) >= today)
    .sort((a, b) => new Date(a.expiry).getTime() - new Date(b.expiry).getTime())

  if (!futures.length) {
    throw new Error(`No futures contracts found for ${instrument}`)
  }

  const expiries   = futures.map(f => f.expiry)
  const activeFut  = (requestedExpiry ? futures.find(f => f.expiry === requestedExpiry) : null) ?? futures[0]

  const quotes = await kc.getQuotes(futures.map(f => f.instrument_token))
  const futQuote    = quotes[String(activeFut.instrument_token)]
  const futurePrice = futQuote?.last_price ?? 0
  const futChange   = underlyingChange(futurePrice, futQuote?.ohlc?.close)

  return {
    instrument,
    meta:        FUTURES_ONLY_INSTRUMENTS[instrument],
    expiry:      activeFut.expiry,
    expiries,
    futurePrice,
    futureChange:    futChange?.change    ?? null,
    futureChangePct: futChange?.changePct ?? null,
    maxPain:     null,
    pcr:         0,
    ivix:        null,
    aav:         { '5d': null, '10d': null, '20d': null, '40d': null, '60d': null },
    volPremium:  null,
    marketOpen:  isMCXMarketOpen(),
    riskFreeRate:      RISK_FREE_RATE,
    riskFreeRateAsOf:  RISK_FREE_RATE_ASOF,
    chain: [] as never[],
    lastUpdated: new Date().toISOString(),
  }
}

export const getFuturesOnlyChain = cache(getFuturesOnlyChainUncached)

// ── Futures curve (calendar spreads) ────────────────────────────────────────
// Every listed futures expiry for one commodity, priced from a single quote
// call. Works for both registries: options-listed commodities and the
// futures-only ones (Electricity). A month without a live price comes back with
// price null — see hasLiveFuturesPrice in lib/spreads.ts for what "live" means.
async function getFuturesCurveUncached(instrument: string) {
  const meta = MCX_INSTRUMENTS[instrument] ?? FUTURES_ONLY_INSTRUMENTS[instrument]
  if (!meta) {
    throw new Error(`Invalid instrument. Valid: ${[...Object.keys(MCX_INSTRUMENTS), ...Object.keys(FUTURES_ONLY_INSTRUMENTS)].join(', ')}`)
  }
  if (!process.env.KITE_API_KEY || !process.env.KITE_ACCESS_TOKEN) {
    throw new Error('Kite credentials not configured')
  }

  const kc = new KiteClient(process.env.KITE_API_KEY, process.env.KITE_ACCESS_TOKEN)
  const allInstruments = await getFullMCXInstrumentsCached()

  const kiteName = KITE_NAME_OVERRIDE[instrument] ?? instrument
  const today = new Date(); today.setHours(0, 0, 0, 0)
  const futures = allInstruments
    .filter(i => i.name.toUpperCase() === kiteName && i.instrument_type === 'FUT' && new Date(i.expiry) >= today)
    .sort((a, b) => new Date(a.expiry).getTime() - new Date(b.expiry).getTime())

  if (!futures.length) {
    throw new Error(`No futures contracts found for ${instrument}`)
  }

  const quotes = await kc.getQuotes(futures.map(f => f.instrument_token))
  const curve = buildCurve(futures.map(f => {
    const q = quotes[String(f.instrument_token)]
    const live = q != null && hasLiveFuturesPrice({
      price:  q.last_price,
      volume: q.volume,
      bid:    q.depth ? (q.depth.buy?.[0]?.price  ?? 0) : null,
      ask:    q.depth ? (q.depth.sell?.[0]?.price ?? 0) : null,
    })
    return { expiry: f.expiry, tradingsymbol: f.tradingsymbol, price: live ? q.last_price : null }
  }))

  return {
    instrument,
    label:       meta.label,
    unit:        meta.unit,
    lotSize:     meta.lotSize,
    curve,
    spreads:     adjacentSpreads(curve),
    marketOpen:  isMCXMarketOpen(),
    lastUpdated: new Date().toISOString(),
  }
}

export const getFuturesCurve = cache(getFuturesCurveUncached)
export const SPREAD_INSTRUMENTS = [...Object.keys(MCX_INSTRUMENTS), ...Object.keys(FUTURES_ONLY_INSTRUMENTS)]
