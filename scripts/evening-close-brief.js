#!/usr/bin/env node
/**
 * BhaavBrief — Evening MCX brief
 *
 * Reports the session's prices, day ranges, world prices and the next US oil
 * and gas reports. Written by code from checked prices: see
 * scripts/lib/closeBrief.mjs. Run after the close it gives the last
 * traded prices; run while MCX is open it says so and gives the time.
 *
 * Needs data/market-snapshot.json from fetch-snapshot.mjs in the same job.
 */

import fs from 'fs'
import path from 'path'
import { fileURLToPath } from 'url'
import { tradingSessionDate } from './lib/mcxSession.js'
import { eiaReleases } from './lib/upcomingEvents.mjs'
import { isInEveningWindow, isCloseBriefFile } from './lib/closeBriefDates.mjs'
import { CLOSE_COMMODITIES, buildCloseFacts, dayRanges, writeCloseBrief } from './lib/closeBrief.mjs'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const ROOT = path.join(__dirname, '..')

const ARTICLES_DIR    = path.join(ROOT, 'content/articles')
const STATE_FILE      = path.join(ROOT, 'data/evening-brief-state.json')
const TECHNICALS_FILE = path.join(ROOT, 'data/brief-technicals.json') // the day ranges, for the publish gate

function loadState() {
  try { return JSON.parse(fs.readFileSync(STATE_FILE, 'utf8')) }
  catch { return { lastEveningDate: null } }
}

function saveState(state) {
  fs.writeFileSync(STATE_FILE, JSON.stringify(state, null, 2), 'utf8')
}

const readJson = file => JSON.parse(fs.readFileSync(path.join(ROOT, file), 'utf8'))

/** Kite's live quote for each commodity, keyed by our short name. */
async function fetchQuotes(instruments) {
  const { KITE_API_KEY, KITE_ACCESS_TOKEN } = process.env
  if (!KITE_API_KEY || !KITE_ACCESS_TOKEN) throw new Error('KITE_API_KEY or KITE_ACCESS_TOKEN not set')
  const wanted = CLOSE_COMMODITIES.filter(c => instruments[c.key]?.symbol)
  const qs = wanted.map(c => `i=MCX:${instruments[c.key].symbol}`).join('&')
  const res = await fetch(`https://api.kite.trade/quote?${qs}`, {
    headers: { 'X-Kite-Version': '3', Authorization: `token ${KITE_API_KEY}:${KITE_ACCESS_TOKEN}` },
    signal: AbortSignal.timeout(8000),
  })
  if (!res.ok) throw new Error(`Kite quote failed (${res.status})`)
  const { data } = await res.json()
  return Object.fromEntries(wanted.map(c => [c.key, data?.[`MCX:${instruments[c.key].symbol}`]]))
}

// ── Main ──────────────────────────────────────────────────────────────────────
async function main() {
  console.log(`\nBhaavBrief Evening Close Brief — ${new Date().toISOString()}\n`)

  // Guard: evening/close window, 21:00–06:00 IST (late GitHub runs included)
  if (!isInEveningWindow()) {
    console.log('Outside evening brief window (21:00–06:00 IST) — skipping')
    return
  }

  // The session this brief reports on: a run at 01:30 IST on Saturday is
  // Friday's close. null = no session (weekend/exchange holiday).
  const today = tradingSessionDate()
  if (!today) {
    console.log('No MCX trading session to report on (weekend/holiday) — skipping evening brief')
    return
  }

  // Prevent double-publish: check state AND file existence
  const state = loadState()
  const existingFile = fs.existsSync(ARTICLES_DIR)
    ? fs.readdirSync(ARTICLES_DIR).find(f => isCloseBriefFile(f, today))
    : null
  if (existingFile || state.lastEveningDate === today) {
    if (!existingFile && state.lastEveningDate === today) {
      console.log(`State says published but no file found — regenerating`)
    } else {
      console.log(`Evening brief already published for ${today} — skipping`)
      return
    }
  }

  const instruments = readJson('data/kite-instruments.json')
  const quotes = await fetchQuotes(instruments)
  const facts = buildCloseFacts({
    snapshot: readJson('data/market-snapshot.json'),
    quotes,
    session: today,
    now: new Date(),
    releases: eiaReleases(today),
    expiries: Object.fromEntries(CLOSE_COMMODITIES.map(c => [c.key, instruments[c.key]?.expiry])),
  })
  for (const r of facts.rows) console.log(`  ${r.mcxKey}: ${r.price} (previous close ${r.prevClose}, day ${r.low} to ${r.high})`)
  for (const l of [...facts.leftOut, ...facts.worldLeftOut]) console.warn(`  Left out ${l.key}: ${l.problem}`)

  fs.writeFileSync(TECHNICALS_FILE, JSON.stringify(dayRanges(facts), null, 2), 'utf8')

  const { slug, mdx } = writeCloseBrief(facts)
  fs.mkdirSync(ARTICLES_DIR, { recursive: true })
  fs.writeFileSync(path.join(ARTICLES_DIR, `${slug}.mdx`), mdx, 'utf8')
  saveState({ lastEveningDate: today })
  console.log(`BRIEF_FILE=content/articles/${slug}.mdx`)
}

main().catch(err => { console.error('Fatal:', err.message); process.exit(1) })
