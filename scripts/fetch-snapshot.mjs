#!/usr/bin/env node
/**
 * scripts/fetch-snapshot.mjs — single-source-of-truth market data writer
 *
 * Runs ONCE per pipeline cycle, before the brief generator.
 * Writes data/market-snapshot.json. All brief generators, the publish
 * gate, and the email template read exclusively from here via
 * lib/snapshot.ts. UI pages also read it (SSR initialPrices), but
 * app/api/prices/route.ts's primary path is a second, independent live
 * fetch (lib/prices.ts) with this snapshot only as its fallback — see the
 * C-01 note atop lib/snapshot.ts for the full honest picture.
 *
 * Exit 0 = snapshot written cleanly (or with acceptable stale count).
 * Exit 1 = a core instrument's cached contract has expired (needs
 *          kite-morning-auth.yml to roll it), OR >3 instruments have no
 *          data at all, OR the assembled snapshot fails its C-02
 *          schema/plausible-range contract (scripts/lib/snapshotSchema.mjs)
 *          — the bad payload is saved to data/quarantine/ and the last good
 *          snapshot is left untouched.
 * Exit 3 = Kite refused the access token (HTTP 403) in the window where that
 *          is normal (after the token expires at ~03:30-04:40 IST, before the
 *          owner's morning login; or on a non-trading day) and that is the
 *          only reason the stale limit tripped. Still a stop — nothing stale
 *          is published — but not a fault: workflows must not send a
 *          "pipeline failed" alert for it. See scripts/lib/kiteSession.mjs.
 *
 * Stale handling (rule 3 of the spec):
 *   - If a live fetch fails, carry forward the last good value and mark stale:true.
 *   - Never write 0 or null into price. Never fall back to a hardcoded constant.
 */

import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import {
  computeImportParityGoldINR,
  computeImportParitySilverINR,
  computeSpreadPct,
  computeGoldSilverRatio,
  checkParityWedge,
} from '../lib/parity.mjs'
import { fetchIndianBasketCrude } from '../lib/indianBasketCrude.mjs'
import { buildIndianBasketInstrument } from './lib/buildIndianBasketInstrument.mjs'
import { resolveUsdinr } from './lib/resolveUsdinr.mjs'
import { WORLD_SYMBOLS, yahooChartUrl, parseWorldQuote, worldQuoteWhenShut, markIfShut, unconfirmedWorldMoves } from './lib/worldQuotes.mjs'
import { validateSnapshot } from './lib/snapshotSchema.mjs'
import { appendDailySnapshot } from './lib/historicalStore.mjs'
import { redisSetJSON } from './lib/redisClient.js'
import { todayIST, isTradingHoliday } from './lib/holidays.js'
import { isMcxOpen, tradingSessionDate } from './lib/mcxSession.js'
import { getExpiredCoreInstruments } from './lib/instrumentExpiryCheck.mjs'
import { decideStaleOutcome, isKiteAuthStatus } from './lib/kiteSession.mjs'
import { fetchKiteHistorical } from './lib/technicals.js'
import { quoteCloseMayBeReplaced, closeBefore } from './lib/previousClose.mjs'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const ROOT = path.join(__dirname, '..')
const SNAPSHOT_FILE = path.join(ROOT, 'data/market-snapshot.json')
const MCX_CACHE_FILE = path.join(ROOT, 'data/mcx-last-prices.json')
const INSTRUMENTS_FILE = path.join(ROOT, 'data/kite-instruments.json')
const REDIS_SNAPSHOT_KEY = 'market-snapshot:latest'

// Additive freshness layer on top of the git-committed file: lets app/ pages
// (via lib/snapshot.ts) show the latest prices without waiting for a Vercel
// deploy. Never fails the pipeline — the file remains the source of truth
// this script's own in-job downstream consumers (generate-brief.js,
// validate-brief.mjs, etc.) read directly, unaffected by a Redis outage.
async function writeSnapshotToRedis(snapshot) {
  try {
    await redisSetJSON(REDIS_SNAPSHOT_KEY, snapshot)
    console.log(`  Redis: wrote ${REDIS_SNAPSHOT_KEY}`)
  } catch (e) {
    console.warn(`  Redis write failed (non-fatal): ${e.message}`)
  }
}

// Load .env.local for local dev runs
const envFile = path.join(ROOT, '.env.local')
if (fs.existsSync(envFile)) {
  for (const line of fs.readFileSync(envFile, 'utf8').split('\n')) {
    const [k, ...v] = line.split('=')
    if (k?.trim() && v.length && !process.env[k.trim()])
      process.env[k.trim()] = v.join('=').trim()
  }
}

function loadJSON(file) {
  try { return JSON.parse(fs.readFileSync(file, 'utf8')) }
  catch { return null }
}

// Set when either Kite quote call answers 401/403 (expired or invalid access
// token), so the end of the run can tell "Kite session expired" from "a data
// source is down" when the stale limit trips.
let kiteAuthRejected = false

// Once the session has ended the quote's own previous close can't be used: see previousClose.mjs.
const SESSION = tradingSessionDate()
const USE_HISTORY = quoteCloseMayBeReplaced(SESSION)

/** One quote as price, previous close and move. null when the previous close can't be confirmed. */
async function readKiteQuote(name, q) {
  const price = q.last_price
  let prevClose = q.ohlc?.close ?? 0
  if (USE_HISTORY) {
    prevClose = null
    for (let attempt = 0; attempt < 2 && prevClose === null; attempt++) {
      await new Promise(resolve => setTimeout(resolve, 400)) // Kite allows 3 history requests a second
      prevClose = closeBefore(await fetchKiteHistorical(q.instrument_token, 14), SESSION, price)
    }
    if (prevClose === null) { console.warn(`  ${name}: previous close not confirmed`); return null }
    if (prevClose !== q.ohlc?.close) console.log(`  ${name}: previous close ${prevClose} from history, the quote now says ${q.ohlc?.close}`)
  }
  return {
    price,
    prevClose: prevClose > 0 ? prevClose : price,
    changePct: prevClose > 0 ? ((price - prevClose) / prevClose) * 100 : 0,
  }
}

// ── Kite live MCX quotes ──────────────────────────────────────────────────────

async function fetchKiteMCX() {
  const apiKey = process.env.KITE_API_KEY
  const accessToken = process.env.KITE_ACCESS_TOKEN
  const instruments = loadJSON(INSTRUMENTS_FILE)
  if (!apiKey || !accessToken || !instruments) return null

  const keys = ['gold', 'silver', 'crude', 'copper', 'natgas', 'zinc', 'lead', 'aluminium', 'nickel', 'electricity']
  const qs = keys
    .filter(k => instruments[k]?.symbol)
    .map(k => `i=MCX:${instruments[k].symbol}`)
    .join('&')
  if (!qs) return null

  try {
    const res = await fetch(`https://api.kite.trade/quote?${qs}`, {
      headers: {
        'X-Kite-Version': '3',
        Authorization: `token ${apiKey}:${accessToken}`,
      },
      signal: AbortSignal.timeout(8000),
    })
    if (!res.ok) { if (isKiteAuthStatus(res.status)) kiteAuthRejected = true; console.warn(`  Kite ${res.status}`); return null }
    const { data } = await res.json()
    const result = {}
    for (const key of keys) {
      const sym = instruments[key]?.symbol
      const q = data?.[`MCX:${sym}`]
      if (!q?.last_price) continue
      result[key] = await readKiteQuote(sym, q)
    }
    const n = Object.keys(result).length
    console.log(`  Kite: ${n}/${keys.filter(k => instruments[k]?.symbol).length} instruments`)
    return n >= 3 ? result : null
  } catch (e) {
    console.warn(`  Kite failed: ${e.message}`)
    return null
  }
}

// ── Kite CDS — currency futures (EUR/INR, GBP/INR, JPY/INR) ─────────────────

async function fetchKiteCurrencies() {
  const apiKey = process.env.KITE_API_KEY
  const accessToken = process.env.KITE_ACCESS_TOKEN
  const instruments = loadJSON(INSTRUMENTS_FILE)
  if (!apiKey || !accessToken || !instruments?.currencies) return null

  const pairs = ['usdinr', 'eurinr', 'gbpinr', 'jpyinr']
  const qs = pairs
    .filter(k => instruments.currencies[k]?.symbol)
    .map(k => `i=CDS:${instruments.currencies[k].symbol}`)
    .join('&')
  if (!qs) return null

  try {
    const res = await fetch(`https://api.kite.trade/quote?${qs}`, {
      headers: { 'X-Kite-Version': '3', Authorization: `token ${apiKey}:${accessToken}` },
      signal: AbortSignal.timeout(8000),
    })
    if (!res.ok) { if (isKiteAuthStatus(res.status)) kiteAuthRejected = true; console.warn(`  Kite CDS ${res.status}`); return null }
    const { data } = await res.json()
    const result = {}
    for (const key of pairs) {
      const sym = instruments.currencies[key]?.symbol
      const q = data?.[`CDS:${sym}`]
      if (!q?.last_price) continue
      result[key] = await readKiteQuote(sym, q)
    }
    console.log(`  Kite CDS: ${Object.keys(result).length}/${pairs.length} pairs`)
    return Object.keys(result).length > 0 ? result : null
  } catch (e) {
    console.warn(`  Kite CDS failed: ${e.message}`)
    return null
  }
}

// ── Yahoo Finance v8 — COMEX + USDINR ────────────────────────────────────────

const YAHOO_SYMBOLS = Object.entries(WORLD_SYMBOLS).map(([key, sym]) => ({ key, sym }))

async function fetchYahooSymbol({ key, sym }) {
  try {
    const r = await fetch(yahooChartUrl(sym), {
      headers: { 'User-Agent': 'Mozilla/5.0 BhaavBrief/2.0', Accept: 'application/json' },
      signal: AbortSignal.timeout(9000),
    })
    if (!r.ok) return null
    const { chart } = await r.json()
    const meta = chart?.result?.[0]?.meta
    const saved = loadJSON(SNAPSHOT_FILE)
    const now = new Date()
    const live = parseWorldQuote(meta)
    const quote = (key === 'USDINR' ? live : markIfShut(live, meta, SESSION, now)) // the rupee is not a US future
      ?? worldQuoteWhenShut(meta, saved?.instruments?.[key], saved?.generatedAt, now)
    return quote && { key, ...quote }
  } catch {
    return null
  }
}

// Yahoo sometimes refuses all seven requests for a moment, which on its own is
// enough stale prices to stop the brief.
async function fetchYahooWithRetry(symbol) {
  const first = await fetchYahooSymbol(symbol)
  if (first) return first
  await new Promise(resolve => setTimeout(resolve, 3000))
  return fetchYahooSymbol(symbol)
}

// ── Frankfurter ECB — USDINR fallback ────────────────────────────────────────

async function fetchFrankfurterUSDINR() {
  try {
    const r = await fetch('https://api.frankfurter.app/latest?from=USD&to=INR', {
      signal: AbortSignal.timeout(5000),
    })
    if (!r.ok) return null
    const d = await r.json()
    const rate = d?.rates?.INR ?? 0
    return rate >= 82 && rate <= 110 ? rate : null
  } catch { return null }
}

// ── Main ──────────────────────────────────────────────────────────────────────

function checkExpiredCoreInstruments() {
  // Judged against the trading session this run belongs to, not the IST
  // calendar date: the evening brief routinely runs after midnight (GitHub
  // schedules are hours late), and at 01:42 IST on 30 Sep this flagged
  // COPPER26SEPFUT — still the live contract for the 29 Sep session it was
  // reporting on — as expired, killing that night's close brief. Outside any
  // session (weekend/holiday) fall back to the calendar date.
  return getExpiredCoreInstruments(loadJSON(INSTRUMENTS_FILE), tradingSessionDate() ?? todayIST())
}

async function main() {
  console.log(`\nBhaavBrief fetch-snapshot — ${new Date().toISOString()}\n`)

  const expired = checkExpiredCoreInstruments()
  if (expired.length) {
    console.error(`\nFATAL: expired instrument contract(s) — run kite-morning-auth.yml to roll to the next front-month contract, then retry:`)
    for (const { key, symbol, expiry } of expired) {
      console.error(`  - ${key}: ${symbol ?? '(unknown symbol)'} expired ${expiry}`)
    }
    process.exit(1)
  }

  const existing = loadJSON(SNAPSHOT_FILE)  // last good snapshot for stale fallback
  const mcxCache = loadJSON(MCX_CACHE_FILE)  // intelligence-engine cache (refreshes every 15 min)

  // Fetch all external data in parallel
  const [[kiteMCX, kiteCDS], indianBasketCrude, ...yahooResults] = await Promise.all([
    // One after the other: both may read Kite's history, which limits requests.
    fetchKiteMCX().then(async mcx => [mcx, await fetchKiteCurrencies()]),
    fetchIndianBasketCrude(),
    ...YAHOO_SYMBOLS.map(fetchYahooWithRetry),
    fetchFrankfurterUSDINR(),
  ])
  const frankfurterUSDINR = yahooResults[yahooResults.length - 1]  // last item
  const yahooMap = {}
  for (let i = 0; i < YAHOO_SYMBOLS.length; i++) {
    if (yahooResults[i] && typeof yahooResults[i] === 'object' && 'price' in yahooResults[i]) {
      yahooMap[YAHOO_SYMBOLS[i].key] = yahooResults[i]
    }
  }
  console.log(`  Yahoo: ${Object.keys(yahooMap).length}/${YAHOO_SYMBOLS.length} symbols`)
  console.log(`  PPAC Indian Basket crude: ${indianBasketCrude ? `$${indianBasketCrude.usdPerBbl}/bbl as on ${indianBasketCrude.date}` : 'fetch failed'}`)

  // MCX: Kite preferred, cache fallback.
  // Cache age matters: if Kite is down and cache is >2h old, mark stale.
  const cacheAgeHours = mcxCache?.ts
    ? (Date.now() - new Date(mcxCache.ts).getTime()) / 3600000
    : 999

  function getMCX(key) {
    // null: Kite has a price but no confirmed previous close. The cache can't fix that.
    if (kiteMCX && key in kiteMCX) return kiteMCX[key]
    const cachePrice = mcxCache?.[key]
    const cachePct = mcxCache?.[`${key}Pct`] ?? 0
    if (cachePrice > 0) {
      const prevClose = cachePct !== 0 ? cachePrice / (1 + cachePct / 100) : cachePrice
      return {
        price: cachePrice,
        prevClose,
        changePct: cachePct,
        stale: cacheAgeHours > 2 || USE_HISTORY, // its move came from the same quote field
      }
    }
    return null
  }

  // USDINR: Kite CDS preferred (see resolveUsdinr.mjs header for the
  // 2026-08-27 Yahoo range=2d incident this replaces as primary), Yahoo then
  // Frankfurter as fallbacks.
  function getUSDINR() {
    return resolveUsdinr(
      kiteCDS?.usdinr,
      yahooMap.USDINR,
      frankfurterUSDINR,
      existing?.instruments?.USDINR?.price
    )
  }
  console.log(`  USDINR source: ${kiteCDS?.usdinr?.price > 0 ? 'kite' : yahooMap.USDINR ? 'yahoo' : (typeof frankfurterUSDINR === 'number' ? 'frankfurter' : 'none')}`)

  let staleCount = 0
  const staleKeys = []  // which instruments, so a Kite-only outage can be told apart from a Yahoo one

  function buildInstrument(key, data, unit) {
    if (data && data.price > 0) {
      if (data.stale) { staleCount++; staleKeys.push(key) }
      return {
        price:     roundTo(data.price, 2),
        prevClose: roundTo(data.prevClose, 2),
        changePct: roundTo(data.changePct, 4),
        unit,
        ...(data.contract ? { contract: data.contract } : {}),
        ...(data.marketShut ? { marketShut: true } : {}),
        ...(data.moveUnconfirmed ? { moveUnconfirmed: true } : {}),
        ...(data.stale ? { stale: true } : {}),
      }
    }
    // No live data — try last snapshot
    const prev = existing?.instruments?.[key]
    if (prev && prev.price > 0) {
      console.warn(`  ${key}: stale — carrying last good value (${existing.generatedAtIST ?? existing.generatedAt})`)
      staleCount++
      staleKeys.push(key)
      return { ...prev, unit, stale: true }
    }
    // No data at all
    console.warn(`  ${key}: no data, no fallback — writing zero`)
    staleCount += 2
    staleKeys.push(key)
    return { price: 0, prevClose: 0, changePct: 0, unit, stale: true }
  }

  const MCX_UNITS = {
    gold: 'INR/10g', silver: 'INR/kg', crude: 'INR/bbl',
    copper: 'INR/kg', natgas: 'INR/mmBtu',
    zinc: 'INR/kg', lead: 'INR/kg', aluminium: 'INR/kg', nickel: 'INR/kg',
    electricity: 'INR/MWh',
  }

  // Optional minor metals — prefer live Kite data, fall back to last snapshot, never block pipeline
  function optionalMCX(key, snapshotKey, unit) {
    const data = getMCX(key)
    if (data && data.price > 0) {
      return {
        price:     roundTo(data.price, 2),
        prevClose: roundTo(data.prevClose, 2),
        changePct: roundTo(data.changePct, 4),
        unit,
        ...(data.stale ? { stale: true } : {}),
      }
    }
    // Fall back to last snapshot value (so the card is never blank once it was ever populated)
    const prev = existing?.instruments?.[snapshotKey]
    if (prev && prev.price > 0) {
      console.warn(`  ${snapshotKey}: stale — carrying last good snapshot value`)
      return { ...prev, unit, stale: true }
    }
    return null
  }

  const rawIndianBasket = buildIndianBasketInstrument(indianBasketCrude, existing?.instruments?.INDIAN_BASKET_CRUDE)
  const indianBasketInstrument = rawIndianBasket && {
    ...rawIndianBasket,
    price:     roundTo(rawIndianBasket.price, 2),
    prevClose: roundTo(rawIndianBasket.prevClose, 2),
    changePct: roundTo(rawIndianBasket.changePct, 4),
  }
  if (rawIndianBasket?.stale) console.warn('  INDIAN_BASKET_CRUDE: fetch failed — carrying last known PPAC report')

  const instruments = {
    MCX_GOLD:    buildInstrument('MCX_GOLD',    getMCX('gold'),    MCX_UNITS.gold),
    MCX_SILVER:  buildInstrument('MCX_SILVER',  getMCX('silver'),  MCX_UNITS.silver),
    MCX_CRUDE:   buildInstrument('MCX_CRUDE',   getMCX('crude'),   MCX_UNITS.crude),
    MCX_COPPER:  buildInstrument('MCX_COPPER',  getMCX('copper'),  MCX_UNITS.copper),
    MCX_NATGAS:  buildInstrument('MCX_NATGAS',  getMCX('natgas'),  MCX_UNITS.natgas),
    USDINR:      buildInstrument('USDINR',      getUSDINR(),       'INR'),
    COMEX_GOLD:  buildInstrument('COMEX_GOLD',  yahooMap.COMEX_GOLD,   'USD/oz'),
    COMEX_SILVER:buildInstrument('COMEX_SILVER',yahooMap.COMEX_SILVER, 'USD/oz'),
    WTI:         buildInstrument('WTI',         yahooMap.WTI,      'USD/bbl'),
    BRENT:       buildInstrument('BRENT',       yahooMap.BRENT,    'USD/bbl'),
    HENRY_HUB:   buildInstrument('HENRY_HUB',  yahooMap.HENRY_HUB,'USD/mmBtu'),
    COMEX_COPPER:buildInstrument('COMEX_COPPER',yahooMap.COMEX_COPPER,'USD/lb'),
  }
  const zincInst      = optionalMCX('zinc',      'MCX_ZINC',      MCX_UNITS.zinc)
  const leadInst      = optionalMCX('lead',      'MCX_LEAD',      MCX_UNITS.lead)
  const aluminiumInst = optionalMCX('aluminium', 'MCX_ALUMINIUM', MCX_UNITS.aluminium)
  const nickelInst    = optionalMCX('nickel',    'MCX_NICKEL',    MCX_UNITS.nickel)
  const electricityInst = optionalMCX('electricity', 'MCX_ELECTRICITY', MCX_UNITS.electricity)
  if (zincInst)      instruments.MCX_ZINC      = zincInst
  if (leadInst)      instruments.MCX_LEAD      = leadInst
  if (aluminiumInst) instruments.MCX_ALUMINIUM = aluminiumInst
  if (nickelInst)    instruments.MCX_NICKEL    = nickelInst
  if (electricityInst) instruments.MCX_ELECTRICITY = electricityInst
  if (indianBasketInstrument) instruments.INDIAN_BASKET_CRUDE = indianBasketInstrument

  // Optional CDS currency pairs — carry forward last good value when NSE is closed
  for (const key of ['eurinr', 'gbpinr', 'jpyinr']) {
    const snapshotKey = key.toUpperCase()
    const d = kiteCDS?.[key]
    if (d?.price > 0) {
      instruments[snapshotKey] = {
        price:     roundTo(d.price, 4),
        prevClose: roundTo(d.prevClose, 4),
        changePct: roundTo(d.changePct, 4),
        unit:      'INR',
      }
    } else {
      const prev = existing?.instruments?.[snapshotKey]
      if (prev?.price > 0) {
        instruments[snapshotKey] = { ...prev, unit: 'INR', stale: true }
        console.warn(`  ${snapshotKey}: stale — carrying last good value`)
      }
    }
  }

  // Derived values — computed from the same numbers shown in the brief.
  // These can never disagree with the prices next to them. C-04: the actual
  // conversion math lives in lib/parity.mjs (single tested module), not
  // inline here — this is the ingestion call site, not the implementation.
  const goldUSD  = instruments.COMEX_GOLD.price
  const usdinr   = instruments.USDINR.price
  const mcxGold  = instruments.MCX_GOLD.price
  const silverUSD = instruments.COMEX_SILVER.price
  const mcxSilver = instruments.MCX_SILVER.price

  const importParityGoldINR = computeImportParityGoldINR(goldUSD, usdinr)
  const mcxComexGoldSpreadPct = computeSpreadPct(mcxGold, importParityGoldINR)

  // Silver's equivalent of the gold pair above — added for D-02 (17-Jul audit:
  // gold and silver wedges diverged ~11pts with nothing cross-checking them).
  const importParitySilverINR = computeImportParitySilverINR(silverUSD, usdinr)
  const mcxComexSilverSpreadPct = computeSpreadPct(mcxSilver, importParitySilverINR)

  const goldSilverRatio = computeGoldSilverRatio(goldUSD, silverUSD)

  // Parity cross-check (G-01, D-02): gold and silver carry a similar import
  // duty/GST structure, so their MCX-vs-import-parity spreads should track
  // each other within a few points. A wide divergence means one metal's feed
  // (or the other's) has drifted — surface it as a warning rather than
  // silently publishing a Price Bridge that doesn't reconcile.
  // Env-overridable — a tuning knob calibrated against one live spot-check
  // (2026-07-17), not a fact about the world; a code-review follow-up.
  const WEDGE_DELTA_TOLERANCE_PTS = Number(process.env.WEDGE_DELTA_TOLERANCE_PTS ?? 2)
  const warnings = []
  const wedgeWarning = checkParityWedge(mcxComexGoldSpreadPct, mcxComexSilverSpreadPct, WEDGE_DELTA_TOLERANCE_PTS)
  if (wedgeWarning) warnings.push(wedgeWarning)

  if (isMcxOpen()) {
    for (const { key, mcxKey, worldPct, mcxPct } of unconfirmedWorldMoves(instruments)) {
      instruments[key].moveUnconfirmed = true
      warnings.push({
        type: 'WORLD_MOVE_UNCONFIRMED',
        detail: `${key} ${worldPct}% vs ${mcxKey} ${mcxPct}%. One feed is likely wrong, so the ${key} move must not be published.`,
      })
    }
  }

  // IST timestamp
  const now = new Date()
  const generatedAtIST = now.toLocaleString('en-CA', {
    timeZone: 'Asia/Kolkata', hour12: false,
    year: 'numeric', month: '2-digit', day: '2-digit',
    hour: '2-digit', minute: '2-digit',
  }).replace(',', '') + ' IST'

  const snapshot = {
    generatedAt:    now.toISOString(),
    generatedAtIST,
    source: kiteMCX ? 'kite+yahoo' : (cacheAgeHours < 2 ? 'cache+yahoo' : 'stale-cache+yahoo'),
    instruments,
    derived: { importParityGoldINR, mcxComexGoldSpreadPct, importParitySilverINR, mcxComexSilverSpreadPct, goldSilverRatio },
    ...(warnings.length ? { warnings } : {}),
  }

  // C-02: contract violation quarantines the write instead of silently
  // publishing garbage a brief could cite as fact — the last good snapshot
  // stays on disk untouched, and the bad one is saved for inspection.
  const { valid, errors } = validateSnapshot(snapshot)
  if (!valid) {
    fs.mkdirSync(path.join(ROOT, 'data/quarantine'), { recursive: true })
    const quarantinePath = path.join(ROOT, 'data/quarantine', `snapshot-${now.toISOString().replace(/[:.]/g, '-')}.json`)
    fs.writeFileSync(quarantinePath, JSON.stringify({ snapshot, errors }, null, 2), 'utf8')
    console.error(`\nSNAPSHOT QUARANTINED — ${errors.length} contract violation(s), last good snapshot left untouched:`)
    for (const e of errors) console.error(`  - ${e}`)
    console.error(`\nQuarantined payload: ${quarantinePath}`)
    process.exit(1)
  }

  fs.mkdirSync(path.dirname(SNAPSHOT_FILE), { recursive: true })
  fs.writeFileSync(SNAPSHOT_FILE, JSON.stringify(snapshot, null, 2), 'utf8')

  await writeSnapshotToRedis(snapshot)

  // C-05: archive today's canonical values — only ever overwrites *today's*
  // file (this script runs several times a day); a prior day's file is
  // never touched again once the date rolls over. Powers claims-ledger
  // verification and Yesterday's-Edge resolution without depending on a
  // live re-fetch from Kite's historical API each time.
  //
  // Keyed by trading session, not the IST calendar date: a post-midnight
  // evening run used to write Friday's close into a Saturday file, and
  // weekend runs wrote Saturday/Sunday files repeating Friday's prices —
  // fake zero-change days in every return-based stat (e.g. correlations).
  // Outside a session there is nothing new to record.
  const historySession = tradingSessionDate()
  if (historySession) {
    appendDailySnapshot(path.join(ROOT, 'data/history'), historySession, snapshot)
  } else {
    console.log('  History: not a trading session — daily history file not written')
  }

  // Log summary table
  console.log('\n  Instrument        Price          Chg%    Stale')
  for (const [k, v] of Object.entries(instruments)) {
    const price = v.unit.includes('INR')
      ? `₹${v.price.toLocaleString('en-IN')}`
      : `$${v.price.toFixed(2)}`
    const pctStr = (v.changePct >= 0 ? '+' : '') + v.changePct.toFixed(2) + '%'
    console.log(`  ${k.padEnd(16)} ${price.padStart(12)}  ${pctStr.padStart(7)}  ${v.stale ? '⚠' : '✓'}`)
  }

  console.log(`\n  Stale instruments: ${staleCount}`)
  console.log(`  Written: ${SNAPSHOT_FILE}`)
  console.log(`  As of:   ${generatedAtIST}`)
  if (warnings.length) {
    console.warn(`\n  ⚠ ${warnings.length} data-quality warning(s):`)
    for (const w of warnings) console.warn(`    - [${w.type}] ${w.detail}`)
  }

  const outcome = decideStaleOutcome({
    staleCount, staleKeys, kiteAuthRejected, now: new Date(),
    isTradingDay: d => !isTradingHoliday(d),
  })
  if (outcome.exitCode === 3) {
    console.error(`\nKITE_SESSION_EXPIRED: ${outcome.message}`)
    process.exit(3)
  }
  if (outcome.exitCode !== 0) {
    console.error(`\nFATAL: ${outcome.message}`)
    process.exit(outcome.exitCode)
  }

  console.log('\nSnapshot OK.\n')
}

function roundTo(n, decimals) {
  return Math.round(n * 10 ** decimals) / 10 ** decimals
}

main().catch(err => {
  console.error('fetch-snapshot fatal:', err)
  process.exit(1)
})
