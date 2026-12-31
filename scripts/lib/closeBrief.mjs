/**
 * scripts/lib/closeBrief.mjs — the evening MCX brief: its facts and its text.
 *
 * No AI writes any part of it. The old version gave a model the % moves and
 * asked for the rest, so it worked out rupee moves itself and got them wrong,
 * named causes it had no source for, and was given the day's own close under
 * the label "prev close".
 *
 * Prices, previous closes and moves come from data/market-snapshot.json, the
 * same file the publish gate checks against. Kite's live quote supplies only
 * the day's high and low, and must agree with the snapshot to be used.
 */

import { isMcxOpen } from './mcxSession.js'
import { isWithinMcxHours, mcxCloseLabelIST } from './mcxHours.js'
import { isWorldPriceCurrent } from './worldQuotes.mjs'
import { slugDateToken, sessionAnchorISO, closeBriefSlug } from './closeBriefDates.mjs'

// `decimals` is how MCX quotes the price.
export const CLOSE_COMMODITIES = [
  { key: 'gold',   mcxKey: 'MCX_GOLD',   name: 'Gold',        per: '10 grams', decimals: 0, worldKey: 'COMEX_GOLD',   worldName: 'COMEX gold',      worldPer: 'oz' },
  { key: 'silver', mcxKey: 'MCX_SILVER', name: 'Silver',      per: 'kg',       decimals: 0, worldKey: 'COMEX_SILVER', worldName: 'COMEX silver',    worldPer: 'oz' },
  { key: 'crude',  mcxKey: 'MCX_CRUDE',  name: 'Crude',       per: 'barrel',   decimals: 0, worldKey: 'WTI',          worldName: 'WTI crude',       worldPer: 'bbl' },
  { key: 'copper', mcxKey: 'MCX_COPPER', name: 'Copper',      per: 'kg',       decimals: 2, worldKey: 'COMEX_COPPER', worldName: 'COMEX copper',    worldPer: 'lb' },
  { key: 'natgas', mcxKey: 'MCX_NATGAS', name: 'Natural Gas', per: 'mmBtu',    decimals: 1, worldKey: 'HENRY_HUB',    worldName: 'Henry Hub gas',   worldPer: 'mmBtu' },
]

export const MAX_SNAPSHOT_AGE_MIN = 20 // the publish gate's own limit
const MIN_COMMODITIES = 3
const MAX_QUOTE_GAP_PCT = 1 // the quote is taken seconds after the snapshot

/** Why a commodity can't be stated, or null when its two readings agree. */
export function quoteProblem(inst, quote, session) {
  if (!inst || inst.stale || !(inst.price > 0) || !(inst.prevClose > 0)) return 'no live price in the snapshot'
  if (Math.abs((inst.price / inst.prevClose - 1) * 100 - inst.changePct) > 0.02) return 'its move does not fit its own prices'
  if (!quote) return 'no Kite quote for the day range'
  if (String(quote.last_trade_time ?? '').slice(0, 10) !== session) return `last traded ${quote.last_trade_time ?? 'at an unknown time'}, not in this session`
  if (quote.ohlc?.close !== inst.prevClose) return `two previous closes: ${inst.prevClose} and ${quote.ohlc?.close}`
  if (!(Math.abs(quote.last_price / inst.price - 1) * 100 <= MAX_QUOTE_GAP_PCT)) return `two prices: ${inst.price} and ${quote.last_price}`
  if (!(quote.ohlc.low > 0 && quote.ohlc.low <= inst.price && inst.price <= quote.ohlc.high)) return 'its price is outside its own day range'
  return null
}

/** Why a world price can't be stated, or null. The brief goes out without it. */
function worldProblem(inst, time, at) {
  if (!(inst?.price > 0) || inst.stale) return 'no live price'
  if (inst.moveUnconfirmed) return 'MCX does not support its move'
  if (!isWorldPriceCurrent(time, at)) return `last moved ${time ?? 'at an unknown time'}`
  return null
}

/**
 * Every fact the brief may state. Throws when there is not enough confirmed
 * data to write one: an incomplete brief is not published.
 * @param {{snapshot: object, quotes: Record<string, object>, session: string, now: Date, releases: {name: string, at: Date, today: boolean}[], expiries: Record<string, string>}} input
 */
export function buildCloseFacts({ snapshot, quotes, session, now, releases = [], expiries = {} }) {
  const age = (now - new Date(snapshot?.generatedAt ?? NaN)) / 60_000
  if (!(age >= 0 && age <= MAX_SNAPSHOT_AGE_MIN)) throw new Error('The saved prices are not from this run')

  const at = new Date(snapshot.generatedAt)
  const rows = []
  const leftOut = []
  const worldLeftOut = []
  for (const c of CLOSE_COMMODITIES) {
    const inst = snapshot.instruments?.[c.mcxKey]
    const quote = quotes[c.key]
    const problem = quoteProblem(inst, quote, session)
    if (problem) { leftOut.push({ key: c.key, problem }); continue }
    const world = snapshot.instruments[c.worldKey]
    const noWorld = worldProblem(world, snapshot.worldPriceTimes?.[c.worldKey], at)
    if (noWorld) worldLeftOut.push({ key: c.worldKey, problem: noWorld })
    rows.push({
      ...c,
      price: inst.price, prevClose: inst.prevClose, pct: inst.changePct, change: inst.price - inst.prevClose,
      high: quote.ohlc.high, low: quote.ohlc.low, open: quote.ohlc.open,
      expiry: expiries[c.key] ?? null,
      world: noWorld ? null : { price: world.price, pct: world.changePct },
    })
  }
  if (rows.length < MIN_COMMODITIES) {
    throw new Error(`Only ${rows.length} confirmed MCX prices: ${leftOut.map(l => `${l.key} (${l.problem})`).join(', ')}`)
  }
  rows.sort((a, b) => Math.abs(b.pct) - Math.abs(a.pct))

  const rupee = snapshot.instruments.USDINR
  return {
    session, at, rows, leftOut, worldLeftOut, releases,
    isOpen: isMcxOpen(at),
    // Only a normal evening ends at the usual time; a special session does not.
    closesAt: isMcxOpen(at) && isWithinMcxHours(at) ? mcxCloseLabelIST(session) : null,
    rupee: rupee?.price > 0 && !rupee.stale ? { price: rupee.price, pct: rupee.changePct } : null,
  }
}

/** The day's highs and lows, in the file the publish gate reads. */
export function dayRanges(facts) {
  return Object.fromEntries(facts.rows.map(r => [r.mcxKey, { dayHigh: r.high, dayLow: r.low, dayOpen: r.open }]))
}

const FLAT = 0.05 // %: smaller than this is "little changed"
const inr = (n, d) => `₹${Math.abs(n).toLocaleString('en-IN', { minimumFractionDigits: d, maximumFractionDigits: d })}`
const usd = n => `$${n.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`
const move = n => (Math.abs(n) < FLAT ? 'little changed' : `${n > 0 ? 'up' : 'down'} ${Math.abs(n).toFixed(2)}%`)
const moveBy = r => (Math.abs(r.pct) < FLAT ? 'little changed' : `${move(r.pct)} (${inr(r.change, r.decimals)})`)

const ist = (date, opts) => date.toLocaleString('en-IN', { timeZone: 'Asia/Kolkata', ...opts })
const time = date => ist(date, { hour: 'numeric', minute: '2-digit', hour12: true }).toUpperCase()
const day = date => ist(date, { weekday: 'long', day: 'numeric', month: 'long' }).replace(',', '')
const noon = session => new Date(`${session}T12:00:00+05:30`)

function whereInRange(r) {
  const position = (r.price - r.low) / (r.high - r.low)
  if (!Number.isFinite(position)) return null
  if (position >= 0.8) return "near the day's high"
  if (position <= 0.2) return "near the day's low"
  return position >= 0.5 ? "in the upper half of the day's range" : "in the lower half of the day's range"
}

function comingUp(f) {
  const lines = f.releases.map(e => (e.at <= f.at
    ? `- ${e.name}: was due ${day(e.at)}, ${time(e.at)} IST`
    : `- ${e.name}: ${e.today ? 'today' : day(e.at)}, ${time(e.at)} IST`))
  for (const r of f.rows) {
    if (r.expiry && r.expiry >= f.session && noon(r.expiry) - noon(f.session) <= 5 * 86_400_000) {
      lines.push(`- This MCX ${r.name} contract expires on ${day(noon(r.expiry))}`)
    }
  }
  return lines
}

export function closeTitle(f) {
  const [y, , d] = f.session.split('-')
  const date = `${Number(d)} ${ist(noon(f.session), { month: 'short' }).slice(0, 3)} ${y}`
  const top = f.rows.slice(0, 2).map(r => `${r.name} ${move(r.pct)}`).join(', ')
  return `${f.isOpen ? `MCX at ${time(f.at)}, ${date}` : `MCX close ${date}`}: ${top}`
}

/** @returns {{slug: string, mdx: string}} the complete article */
export function writeCloseBrief(f) {
  const [top] = f.rows
  const verb = f.isOpen ? 'is at' : 'last traded at'
  const world = f.rows.filter(r => r.world)
  const next = comingUp(f)
  const word = r => `${r.name} ${Math.abs(r.pct) < FLAT ? 'flat' : r.pct > 0 ? 'up' : 'down'}`
  const slug = closeBriefSlug(`mcx-close-${slugDateToken(f.session)}-${f.rows.slice(0, 2).map(word).join(' ')}`, f.session)
  const description = `MCX ${f.isOpen ? `prices at ${time(f.at)}` : 'last traded prices'} for ${day(noon(f.session))}: ${f.rows.map(r => `${r.name} ${inr(r.price, r.decimals)}`).slice(0, 4).join(', ')}.`

  const mdx = `---
title: "${closeTitle(f)}"
description: "${description}"
date: "${sessionAnchorISO(f.session)}"
time: "${time(f.at).toLowerCase()}"
edition: "evening-brief"
commodity: "multi"
tags: ["MCX Close", "Evening Brief", ${f.rows.slice(0, 2).map(r => `"MCX ${r.name}"`).join(', ')}]
---

MCX ${top.name} had the biggest move of the ${f.rows.length} contracts we track. It ${verb} **${inr(top.price, top.decimals)}** per ${top.per}, **${moveBy(top)}** from its previous close of ${inr(top.prevClose, top.decimals)}.
${f.isOpen ? `\nThese are prices at ${time(f.at)} IST on ${day(noon(f.session))}. MCX is still open${f.closesAt ? ` and closes at ${f.closesAt} IST` : ''}, so they can change.\n` : ''}
## ${f.isOpen ? 'Prices now' : 'Last traded prices'}

${f.rows.map(r => `- **MCX ${r.name}**: ${inr(r.price, r.decimals)} per ${r.per}, ${moveBy(r)}`).join('\n')}
${f.leftOut.length ? '\nWe leave out any contract whose price we could not confirm.\n' : ''}
## The day's range

${f.rows.map(r => `- **MCX ${r.name}**: ${inr(r.low, r.decimals)} to ${inr(r.high, r.decimals)}, a range of ${inr(r.high - r.low, r.decimals)}.${whereInRange(r) ? ` It ${f.isOpen ? 'is' : 'ended'} ${whereInRange(r)}.` : ''}`).join('\n')}
${world.length || f.rupee ? `
## ${world.length ? 'World prices and the rupee' : 'The rupee'}

${[
    ...world.map(r => `- ${r.worldName}: ${usd(r.world.price)}/${r.worldPer}, ${move(r.world.pct)}`),
    ...(f.rupee ? [`- US dollar: ${inr(f.rupee.price, 2)}, ${move(f.rupee.pct)} against the rupee`] : []),
  ].join('\n')}
${f.worldLeftOut.length ? '\nWe leave out any world price we could not confirm.\n' : ''}` : ''}
## Why prices moved

We have not confirmed what caused the day's moves, so we are not naming a cause.
${next.length ? `\n## What comes next\n\n${next.join('\n')}\n` : ''}
[See live MCX prices](/markets)

*Prices at ${time(f.at)} IST. ${f.isOpen ? '' : 'MCX sets its official closing price separately, so it can differ slightly. '}MCX moves are measured from the previous session's close. This is information, not advice.*
`
  return { slug, mdx }
}
